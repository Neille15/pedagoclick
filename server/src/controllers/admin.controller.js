import { recordAdminAudit } from "../db/adminAudit.js";
import { hasAcademicCorrection, hasStaffingRoster } from "../db/academicSchema.js";
import bcrypt from "bcrypt";
import { pool } from "../db/pool.js";
import { transaction } from "../db/transaction.js";
import { HttpError, positiveId, requiredChoice, requiredText, validatePassword } from "../http.js";

const ACCOUNT_ROLES = ["Admin", "SubjectTeacher", "Adviser"];

async function accountTransaction(actorId, work) {
  return transaction(async (db) => {
    // Serialize account administration so concurrent requests cannot disable the last Admin.
    await db.query("SELECT pg_advisory_xact_lock($1)", [48923]);
    const { rowCount } = await db.query(
      `SELECT 1 FROM public.users
       WHERE user_id = $1 AND user_role = 'Admin' AND account_status = 'Active'`,
      [actorId],
    );
    if (!rowCount) throw new HttpError(403, "An active Admin is required.");
    return work(db);
  });
}

export async function listUsers(req, res) {
  const { page, search, accountId } = req.query;
  const pageNumber = page === undefined ? null : positiveId(page, "page");
  const searchText = search === undefined ? null : requiredText(search, 100, "staff search");
  const userId = accountId === undefined ? null : positiveId(accountId, "account");
  const pageSize = 20;
  const { rows } = await pool.query(
    `SELECT user_id, username, full_name, user_role, job_title, account_status
     FROM public.users
     WHERE ($1::text IS NULL OR strpos(lower(full_name || ' ' || username || ' ' || user_role), lower($1)) > 0
          OR strpos(lower(CASE user_role
            WHEN 'Admin' THEN 'Administrator'
            WHEN 'SubjectTeacher' THEN 'Subject teacher'
            ELSE user_role::text
          END), lower($1)) > 0)
       AND ($2::int IS NULL OR user_id = $2)
     ORDER BY username, user_id LIMIT $3 OFFSET $4`,
    [
      searchText,
      userId,
      pageNumber === null ? (searchText === null ? null : 8) : pageSize + 1,
      pageNumber === null ? 0 : (pageNumber - 1) * pageSize,
    ],
  );
  res.json(
    pageNumber === null
      ? rows
      : { data: rows.slice(0, pageSize), page: pageNumber, hasNext: rows.length > pageSize },
  );
}

export async function createUser(req, res) {
  const { username: input, fullName, jobTitle, role, password } = req.body ?? {};
  const username = requiredText(input, 50, "username");
  const name = requiredText(fullName, 100, "full name");
  const title = requiredText(jobTitle, 100, "job title");
  if (!ACCOUNT_ROLES.includes(role)) {
    throw new HttpError(400, "Choose an allowed account role.");
  }
  const hash = await bcrypt.hash(validatePassword(password), 10);
  const actorId = req.user.user_id;
  const user = await accountTransaction(actorId, async (db) => {
    const { rows } = await db.query(
      `INSERT INTO public.users (username, full_name, job_title, user_role, password_hash,
                                 account_status, approved_by_user_id, approved_at)
       VALUES ($1, $2, $3, $4, $5, 'Active', $6, LOCALTIMESTAMP)
       ON CONFLICT (username) DO NOTHING
       RETURNING user_id, username, full_name, user_role, job_title, account_status`,
      [username, name, title, role, hash, actorId],
    );
    if (!rows[0]) throw new HttpError(409, "That username is already in use.");
    await recordAdminAudit(db, actorId, "user.create", rows[0].user_id, { username, role });
    return rows[0];
  });
  res.status(201).json(user);
}

export async function changeStatus(req, res) {
  const id = positiveId(req.params.userId, "account");
  const actorId = req.user.user_id;
  const { status, reason } = req.body ?? {};
  if (!["Active", "Locked"].includes(status)) throw new HttpError(400, "Choose Active or Locked.");
  const note = requiredText(reason, 250, "reason");
  if (id === actorId && status === "Locked")
    throw new HttpError(409, "Another Admin must lock your account.");

  const result = await accountTransaction(actorId, async (db) => {
    const current = await db.query(
      "SELECT account_status, user_role FROM public.users WHERE user_id = $1 FOR UPDATE",
      [id],
    );
    const user = current.rows[0];
    if (!user) throw new HttpError(404, "Account not found.");
    if (user.account_status === status) return { user_id: id, account_status: status };

    if (user.user_role === "Admin" && user.account_status === "Active" && status === "Locked") {
      const others = await db.query(
        `SELECT 1 FROM public.users
         WHERE user_role = 'Admin' AND account_status = 'Active' AND user_id <> $1 LIMIT 1`,
        [id],
      );
      if (!others.rowCount) throw new HttpError(409, "Keep at least one active Admin.");
    }

    const updated = await db.query(
      `UPDATE public.users SET account_status = $2::varchar, token_version = token_version + 1,
         approved_by_user_id = CASE WHEN $2::varchar = 'Active' THEN $3 ELSE approved_by_user_id END,
         approved_at = CASE WHEN $2::varchar = 'Active' THEN LOCALTIMESTAMP ELSE approved_at END
       WHERE user_id = $1 RETURNING user_id, account_status`,
      [id, status, actorId],
    );
    await recordAdminAudit(db, actorId, "user.status", id, {
      from: user.account_status,
      to: status,
      reason: note,
    });
    return updated.rows[0];
  });
  res.json(result);
}

async function checkRoleAssignments(db, userId, role) {
  if (role !== "Adviser") {
    const corrected = await hasAcademicCorrection(db);
    const advisory = await db.query(
      corrected
        ? `SELECT 1 FROM academic.advisories a JOIN public.school_years y USING (school_year_id)
           WHERE a.adviser_user_id=$1 AND to_jsonb(y)->>'archived_at' IS NULL LIMIT 1`
        : "SELECT 1 FROM public.sections WHERE adviser_user_id=$1 LIMIT 1",
      [userId],
    );
    if (advisory.rowCount) {
      throw new HttpError(
        409,
        "Reassign this account's advisory sections before changing its role.",
      );
    }
  }
  if (role === "Admin") {
    const teaching = await db.query(
      `SELECT 1 FROM public.class_assignments a JOIN public.school_years y USING (school_year_id)
       WHERE a.teacher_user_id=$1 AND to_jsonb(y)->>'archived_at' IS NULL LIMIT 1`,
      [userId],
    );
    if (teaching.rowCount) {
      throw new HttpError(
        409,
        "Reassign this account's teaching classes before making it an administrator.",
      );
    }
    const {
      rows: [schema],
    } = await db.query(
      "SELECT to_regclass('academic.teaching_specializations') IS NOT NULL AS has_specializations",
    );
    if (schema.has_specializations) {
      const specialization = await db.query(
        `SELECT 1 FROM academic.teaching_specializations s JOIN public.school_years y USING (school_year_id)
         WHERE s.teacher_user_id=$1 AND to_jsonb(y)->>'archived_at' IS NULL LIMIT 1`,
        [userId],
      );
      if (specialization.rowCount) {
        throw new HttpError(
          409,
          "Reassign this account's teaching specialization before making it an administrator.",
        );
      }
    }
  }
}

export async function changeRole(req, res) {
  const userId = positiveId(req.params.userId, "account");
  const actorId = req.user.user_id;
  const role = requiredChoice(req.body?.role, ACCOUNT_ROLES, "account role");
  const reason = requiredText(req.body?.reason, 250, "reason");
  if (userId === actorId) throw new HttpError(409, "Another administrator must change your role.");

  const result = await accountTransaction(actorId, async (db) => {
    const {
      rows: [current],
    } = await db.query("SELECT user_id, user_role FROM public.users WHERE user_id=$1 FOR UPDATE", [
      userId,
    ]);
    if (!current) throw new HttpError(404, "Account not found.");
    if (current.user_role === role) return current;

    await checkRoleAssignments(db, userId, role);
    const {
      rows: [updated],
    } = await db.query(
      `UPDATE public.users SET user_role=$2, token_version=token_version+1
       WHERE user_id=$1 RETURNING user_id, user_role`,
      [userId, role],
    );
    await recordAdminAudit(db, actorId, "user.role", userId, {
      from: current.user_role,
      to: role,
      reason,
    });
    return updated;
  });
  res.json(result);
}

export async function resetPassword(req, res) {
  const id = positiveId(req.params.userId, "account");
  const actorId = req.user.user_id;
  const hash = await bcrypt.hash(validatePassword(req.body?.password), 10);
  await accountTransaction(actorId, async (db) => {
    const { rowCount } = await db.query(
      `UPDATE public.users SET password_hash = $2, token_version = token_version + 1
       WHERE user_id = $1`,
      [id, hash],
    );
    if (!rowCount) throw new HttpError(404, "Account not found.");
    await recordAdminAudit(db, actorId, "user.password-reset", id, {});
  });
  res.status(204).end();
}

export async function getOptions(req, res) {
  const corrected = await hasAcademicCorrection(pool);
  const staffing = corrected && (await hasStaffingRoster(pool));
  const [teachers, sections, subjects, years, terms, offerings, curriculum, specialists] =
    await Promise.all([
      pool.query(`SELECT user_id, full_name, user_role FROM public.users
                WHERE account_status = 'Active' AND user_role IN ('SubjectTeacher', 'Adviser')
                ORDER BY full_name`),
      pool.query(
        "SELECT section_id, section_name, grade_level FROM public.sections ORDER BY grade_level, section_name",
      ),
      pool.query("SELECT subject_id, subject_name FROM public.subjects ORDER BY subject_name"),
      pool.query(
        "SELECT school_year_id, year_label, is_current FROM public.school_years y WHERE to_jsonb(y)->>'archived_at' IS NULL ORDER BY year_label DESC",
      ),
      pool.query(`SELECT p.grading_period_id, p.school_year_id, p.term_name, p.is_open,
                       p.start_date::text, p.end_date::text, y.year_label
                FROM public.grading_periods p JOIN public.school_years y USING (school_year_id)
                WHERE to_jsonb(y)->>'archived_at' IS NULL ORDER BY y.year_label DESC, p.term_number`),
      pool.query(
        corrected
          ? `SELECT o.school_year_id, o.section_id, o.section_name, o.grade_level, g.grade_number,
             a.adviser_user_id, u.full_name AS adviser_name,
             ${staffing ? "s.school_year_id IS NOT NULL" : "FALSE"} AS staffing_managed
           FROM academic.section_offerings o JOIN academic.grade_levels g USING (grade_level)
           JOIN public.school_years y USING (school_year_id)
           LEFT JOIN academic.advisories a USING (school_year_id, section_id)
           LEFT JOIN public.users u ON u.user_id = a.adviser_user_id
           ${staffing ? "LEFT JOIN academic.staffing_years s USING (school_year_id)" : ""}
           WHERE to_jsonb(y)->>'archived_at' IS NULL ORDER BY g.grade_number, o.section_name`
          : `SELECT y.school_year_id, s.section_id, s.section_name, s.grade_level,
             s.adviser_user_id, u.full_name AS adviser_name, FALSE AS staffing_managed
           FROM public.school_years y CROSS JOIN public.sections s
           LEFT JOIN public.users u ON u.user_id = s.adviser_user_id
           WHERE to_jsonb(y)->>'archived_at' IS NULL ORDER BY s.grade_level, s.section_name`,
      ),
      corrected
        ? pool.query(`
      SELECT c.school_year_id,c.grade_level,c.subject_id,c.reporting_area
      FROM academic.curriculum c JOIN public.school_years y USING (school_year_id)
      WHERE y.is_current AND to_jsonb(y)->>'archived_at' IS NULL
    `)
        : null,
      staffing
        ? pool.query(`
      SELECT t.school_year_id, t.teacher_user_id, t.grade_level, t.reporting_area
      FROM academic.teaching_specializations t JOIN public.school_years y USING (school_year_id)
      WHERE y.is_current AND to_jsonb(y)->>'archived_at' IS NULL
    `)
        : null,
    ]);
  res.json({
    teachers: teachers.rows,
    sections: sections.rows,
    subjects: subjects.rows,
    years: years.rows,
    terms: terms.rows,
    sectionOfferings: offerings.rows,
    currentCurriculum: curriculum?.rows ?? null,
    currentSpecializations: specialists?.rows ?? [],
    advisoryAssignmentsAvailable: corrected,
  });
}

export async function listAssignments(req, res) {
  const corrected = await hasAcademicCorrection(pool);
  const { page, teacher, yearId, grade, sectionId, subjectId } = req.query;
  const pageNumber = page === undefined ? null : positiveId(page, "page");
  const pageSize = 20;
  const teacherSearch = teacher === undefined ? null : requiredText(teacher, 100, "teacher search");
  const { rows } = await pool.query(
    `SELECT a.assignment_id, a.subject_id, y.year_label, s.grade_level, s.section_name,
            b.subject_name, u.full_name, u.username, a.teacher_user_id, u.account_status AS teacher_status
     FROM public.class_assignments a
     JOIN public.school_years y USING (school_year_id)
     JOIN ${corrected ? "academic.section_offerings s USING (section_id, school_year_id)" : "public.sections s USING (section_id)"}
     JOIN public.subjects b USING (subject_id)
     JOIN public.users u ON u.user_id = a.teacher_user_id
     WHERE y.is_current AND to_jsonb(y)->>'archived_at' IS NULL
       AND ($1::text IS NULL OR strpos(lower(u.full_name), lower($1)) > 0 OR strpos(lower(u.username), lower($1)) > 0)
       AND ($2::int IS NULL OR a.school_year_id = $2)
       AND ($3::text IS NULL OR s.grade_level = $3)
       AND ($4::int IS NULL OR a.section_id = $4)
       AND ($5::int IS NULL OR a.subject_id = $5)
     ORDER BY y.year_label DESC, s.grade_level, s.section_name, b.subject_name, a.assignment_id
     LIMIT $6 OFFSET $7`,
    [
      teacherSearch,
      yearId === undefined ? null : positiveId(yearId, "school year"),
      grade === undefined ? null : requiredText(grade, 20, "grade level"),
      sectionId === undefined ? null : positiveId(sectionId, "section"),
      subjectId === undefined ? null : positiveId(subjectId, "subject"),
      pageNumber === null ? null : pageSize + 1,
      pageNumber === null ? 0 : (pageNumber - 1) * pageSize,
    ],
  );
  res.json(
    pageNumber === null
      ? rows
      : { data: rows.slice(0, pageSize), page: pageNumber, hasNext: rows.length > pageSize },
  );
}

export async function assignAdviser(req, res) {
  const { yearId, sectionId, adviserId, expectedAdviserId } = req.body ?? {};
  const year = positiveId(yearId, "school year");
  const section = positiveId(sectionId, "section");
  const adviser = positiveId(adviserId, "adviser");
  const expected =
    expectedAdviserId === null ? null : positiveId(expectedAdviserId, "current adviser");
  const actor = req.user.user_id;
  await accountTransaction(actor, async (db) => {
    if (!(await hasAcademicCorrection(db))) {
      throw new HttpError(
        409,
        "Year-specific adviser assignment requires the corrected academic database.",
      );
    }
    const staffing = await hasStaffingRoster(db);
    const {
      rows: [offering],
    } = await db.query(
      `SELECT y.is_current, g.grade_number, a.adviser_user_id,
              ${staffing ? "EXISTS (SELECT FROM academic.staffing_years WHERE school_year_id = $1)" : "FALSE"} AS managed
       FROM academic.section_offerings o JOIN public.school_years y USING (school_year_id)
       JOIN academic.grade_levels g USING (grade_level)
       LEFT JOIN academic.advisories a USING (school_year_id, section_id)
       WHERE o.school_year_id = $1 AND o.section_id = $2
         AND to_jsonb(y)->>'archived_at' IS NULL
       FOR SHARE OF y, o`,
      [year, section],
    );
    if (!offering)
      throw new HttpError(404, "This section is unavailable in the selected school year.");
    if (!offering.is_current)
      throw new HttpError(
        409,
        "Adviser assignments can only be changed for the current school year.",
      );
    if (offering.adviser_user_id !== expected) {
      throw new HttpError(
        409,
        "This adviser assignment changed. Reopen the section and try again.",
      );
    }
    if (adviser === expected) return;
    const isPrimary = offering.grade_number <= 2;
    if (isPrimary && offering.managed && expected !== null) {
      throw new HttpError(
        409,
        "Changing this adviser requires a coordinated school-year staffing update.",
      );
    }

    const eligible = await db.query(
      `SELECT 1 FROM public.users WHERE user_id = $1 AND user_role = 'Adviser'
       AND account_status = 'Active' FOR SHARE`,
      [adviser],
    );
    if (!eligible.rowCount) throw new HttpError(400, "Choose an active adviser.");
    const alreadyAssigned = await db.query(
      `SELECT 1 FROM academic.advisories WHERE school_year_id = $1 AND adviser_user_id = $2
       AND section_id <> $3`,
      [year, adviser, section],
    );
    if (alreadyAssigned.rowCount) {
      throw new HttpError(409, "This adviser already has a section in the current school year.");
    }
    if (isPrimary && offering.managed) {
      const specialist = await db.query(
        "SELECT 1 FROM academic.teaching_specializations WHERE school_year_id = $1 AND teacher_user_id = $2",
        [year, adviser],
      );
      if (specialist.rowCount) {
        throw new HttpError(
          409,
          "Choose an adviser without a teaching specialization for Grades 1 and 2.",
        );
      }
    }

    const changed = await db.query(
      `INSERT INTO academic.advisories (school_year_id, section_id, adviser_user_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (school_year_id, section_id) DO UPDATE SET adviser_user_id = EXCLUDED.adviser_user_id
       WHERE academic.advisories.adviser_user_id = $4`,
      [year, section, adviser, expected],
    );
    if (!changed.rowCount) {
      throw new HttpError(
        409,
        "This adviser assignment changed. Reopen the section and try again.",
      );
    }
    const teaching = isPrimary
      ? await db.query(
          `INSERT INTO public.class_assignments
         (school_year_id, section_id, subject_id, teacher_user_id, assigned_by_user_id)
       SELECT o.school_year_id, o.section_id, c.subject_id, $3, $4
       FROM academic.section_offerings o JOIN academic.curriculum c USING (school_year_id, grade_level)
       WHERE o.school_year_id = $1 AND o.section_id = $2
       ORDER BY c.subject_id
       ON CONFLICT (section_id, subject_id, school_year_id) DO UPDATE
       SET teacher_user_id = EXCLUDED.teacher_user_id, assigned_by_user_id = EXCLUDED.assigned_by_user_id,
           assigned_at = LOCALTIMESTAMP
       WHERE class_assignments.teacher_user_id IS DISTINCT FROM EXCLUDED.teacher_user_id`,
          [year, section, adviser, actor],
        )
      : null;
    await recordAdminAudit(
      db,
      actor,
      expected === null ? "advisory.assign" : "advisory.reassign",
      section,
      {
        year,
        from: expected,
        to: adviser,
        teachingAssignmentsChanged: teaching?.rowCount ?? 0,
      },
    );
  });
  res.status(204).end();
}

export async function addAssignment(req, res) {
  const body = req.body ?? {};
  const section = positiveId(body.sectionId, "section");
  const subject = positiveId(body.subjectId, "subject");
  const teacher = positiveId(body.teacherId, "teacher");
  const year = positiveId(body.yearId, "school year");
  const actor = req.user.user_id;

  const assignment = await transaction(async (db) => {
    const available = await db.query(
      "SELECT is_current FROM public.school_years y WHERE school_year_id = $1 AND to_jsonb(y)->>'archived_at' IS NULL FOR SHARE",
      [year],
    );
    if (!available.rowCount) throw new HttpError(404, "School year not found.");
    if (!available.rows[0].is_current)
      throw new HttpError(
        409,
        "Teaching assignments can only be changed for the current school year.",
      );
    const eligible = await db.query(
      `SELECT 1 FROM public.users WHERE user_id = $1 AND account_status = 'Active'
       AND user_role IN ('SubjectTeacher', 'Adviser') FOR SHARE`,
      [teacher],
    );
    if (!eligible.rowCount) throw new HttpError(400, "Choose an active teacher or adviser.");

    const { rows } = await db.query(
      `INSERT INTO public.class_assignments
        (section_id, subject_id, teacher_user_id, school_year_id, assigned_by_user_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (section_id, subject_id, school_year_id) DO NOTHING
       RETURNING assignment_id`,
      [section, subject, teacher, year, actor],
    );
    if (!rows[0])
      throw new HttpError(409, "This subject already has a teacher for this section and year.");
    await recordAdminAudit(db, actor, "assignment.create", rows[0].assignment_id, {
      section,
      subject,
      teacher,
      year,
    });
    return rows[0];
  });
  res.status(201).json(assignment);
}

export async function reassign(req, res) {
  const id = positiveId(req.params.assignmentId, "assignment");
  const teacher = positiveId(req.body?.teacherId, "teacher");
  const actor = req.user.user_id;
  const assignment = await transaction(async (db) => {
    const old = await db.query(
      `SELECT a.teacher_user_id FROM public.class_assignments a
       JOIN public.school_years y USING (school_year_id)
       WHERE a.assignment_id = $1 AND y.is_current AND to_jsonb(y)->>'archived_at' IS NULL FOR UPDATE OF a FOR SHARE OF y`,
      [id],
    );
    if (!old.rows[0]) throw new HttpError(404, "Assignment not found.");
    const eligible = await db.query(
      `SELECT 1 FROM public.users WHERE user_id = $1 AND account_status = 'Active'
       AND user_role IN ('SubjectTeacher', 'Adviser') FOR SHARE`,
      [teacher],
    );
    if (!eligible.rowCount) throw new HttpError(400, "Choose an active teacher or adviser.");

    const { rows } = await db.query(
      `UPDATE public.class_assignments SET teacher_user_id = $2, assigned_by_user_id = $3,
         assigned_at = LOCALTIMESTAMP WHERE assignment_id = $1 RETURNING assignment_id`,
      [id, teacher, actor],
    );
    await recordAdminAudit(db, actor, "assignment.reassign", id, {
      from: old.rows[0].teacher_user_id,
      to: teacher,
    });
    return rows[0];
  });
  res.json(assignment);
}

export async function removeAssignment(req, res) {
  const id = positiveId(req.params.assignmentId, "assignment");
  await transaction(async (db) => {
    const { rowCount } = await db.query(
      `SELECT 1 FROM public.class_assignments a
       JOIN public.school_years y USING (school_year_id)
       WHERE a.assignment_id = $1 AND y.is_current AND to_jsonb(y)->>'archived_at' IS NULL FOR UPDATE OF a FOR SHARE OF y`,
      [id],
    );
    if (!rowCount) throw new HttpError(404, "Assignment not found.");
    const assessments = await db.query(
      "SELECT 1 FROM public.assessment_items WHERE assignment_id = $1 LIMIT 1",
      [id],
    );
    if (assessments.rowCount) {
      throw new HttpError(409, "This assignment has assessment history and cannot be removed.");
    }
    await db.query("DELETE FROM public.class_assignments WHERE assignment_id = $1", [id]);
    await recordAdminAudit(db, req.user.user_id, "assignment.remove", id, {});
  });
  res.status(204).end();
}

export async function changeTerm(req, res) {
  const id = positiveId(req.params.termId, "term");
  const { isOpen, startDate, endDate } = req.body ?? {};
  const hasDates = startDate !== undefined || endDate !== undefined;
  if (!hasDates && typeof isOpen !== "boolean")
    throw new HttpError(400, "Choose whether the term is open.");
  if (hasDates && isOpen !== undefined)
    throw new HttpError(400, "Save the dates separately from the term status.");
  if (hasDates && (!isCalendarDate(startDate) || !isCalendarDate(endDate) || startDate > endDate)) {
    throw new HttpError(400, "Enter a valid start date and an end date on or after it.");
  }
  const term = await transaction(async (db) => {
    if (hasDates) {
      const {
        rows: [period],
      } = await db.query(
        `SELECT p.school_year_id,p.term_number,p.start_date::text,p.end_date::text,y.year_label
         FROM public.grading_periods p JOIN public.school_years y USING (school_year_id)
         WHERE p.grading_period_id=$1 AND to_jsonb(y)->>'archived_at' IS NULL FOR UPDATE OF y`,
        [id],
      );
      if (!period) throw new HttpError(404, "Grading period not found.");
      if (
        /^\d{4}-\d{4}$/.test(period.year_label) &&
        (startDate.slice(0, 4) < period.year_label.slice(0, 4) ||
          endDate.slice(0, 4) > period.year_label.slice(5))
      ) {
        throw new HttpError(400, "The dates must fall within this school year's calendar years.");
      }
      const conflict = await db.query(
        `
        SELECT 1 FROM public.grading_periods WHERE school_year_id=$1 AND
          ((term_number < $2 AND end_date >= $3::date) OR (term_number > $2 AND start_date <= $4::date))
        LIMIT 1
      `,
        [period.school_year_id, period.term_number, startDate, endDate],
      );
      if (conflict.rowCount)
        throw new HttpError(409, "These dates overlap another term or are out of term order.");
      const updated = await db.query(
        `
        UPDATE public.grading_periods SET start_date=$2,end_date=$3 WHERE grading_period_id=$1
        RETURNING grading_period_id,start_date::text,end_date::text
      `,
        [id, startDate, endDate],
      );
      await recordAdminAudit(db, req.user.user_id, "term.dates", id, {
        from: { startDate: period.start_date, endDate: period.end_date },
        to: { startDate, endDate },
      });
      return updated.rows[0];
    }
    const { rows } = await db.query(
      `UPDATE public.grading_periods p SET is_open = $2 FROM public.school_years y
       WHERE p.grading_period_id = $1 AND y.school_year_id = p.school_year_id AND to_jsonb(y)->>'archived_at' IS NULL
       RETURNING grading_period_id, is_open`,
      [id, isOpen],
    );
    if (!rows[0]) throw new HttpError(404, "Grading period not found.");
    await recordAdminAudit(db, req.user.user_id, "term.status", id, { isOpen });
    return rows[0];
  });
  res.json(term);
}

function isCalendarDate(value) {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export async function getAudit(req, res) {
  const page = req.query.page === undefined ? null : positiveId(req.query.page, "page");
  const pageSize = 25;
  const { rows } = await pool.query(
    `SELECT a.audit_id, u.username, a.action, a.target, a.details, a.created_at
     FROM public.admin_audit_log a JOIN public.users u ON u.user_id = a.actor_user_id
     ORDER BY a.audit_id DESC LIMIT $1 OFFSET $2`,
    [page === null ? 50 : pageSize + 1, page === null ? 0 : (page - 1) * pageSize],
  );
  res.json(
    page === null
      ? { administration: rows }
      : { administration: rows.slice(0, pageSize), page, hasNext: rows.length > pageSize },
  );
}
