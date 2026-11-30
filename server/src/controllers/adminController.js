import bcrypt from "bcrypt";
import { pool } from "../db/pool.js";
import { transaction } from "../db/transaction.js";
import { HttpError, positiveId, requiredText, validatePassword } from "../http.js";

async function audit(db, actorId, action, target, details) {
  await db.query(
    `INSERT INTO public.admin_audit_log (actor_user_id, action, target, details)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [actorId, action, String(target), JSON.stringify(details)],
  );
}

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
  const { rows } = await pool.query(
    `SELECT user_id, username, full_name, user_role, job_title, account_status
     FROM public.users ORDER BY username`,
  );
  res.json(rows);
}

export async function createUser(req, res) {
  const { username: input, fullName, jobTitle, role, password } = req.body ?? {};
  const username = requiredText(input, 50, "username");
  const name = requiredText(fullName, 100, "full name");
  const title = requiredText(jobTitle, 100, "job title");
  if (!["Admin", "SubjectTeacher", "Adviser"].includes(role)) {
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
    await audit(db, actorId, "user.create", rows[0].user_id, { username, role });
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
  if (id === actorId && status === "Locked") throw new HttpError(409, "Another Admin must lock your account.");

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
    await audit(db, actorId, "user.status", id, { from: user.account_status, to: status, reason: note });
    return updated.rows[0];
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
    await audit(db, actorId, "user.password-reset", id, {});
  });
  res.status(204).end();
}

export async function getOptions(req, res) {
  const [teachers, sections, subjects, years, terms] = await Promise.all([
    pool.query(`SELECT user_id, full_name, user_role FROM public.users
                WHERE account_status = 'Active' AND user_role IN ('SubjectTeacher', 'Adviser')
                ORDER BY full_name`),
    pool.query("SELECT section_id, section_name, grade_level FROM public.sections ORDER BY grade_level, section_name"),
    pool.query("SELECT subject_id, subject_name FROM public.subjects ORDER BY subject_name"),
    pool.query("SELECT school_year_id, year_label FROM public.school_years ORDER BY year_label DESC"),
    pool.query(`SELECT p.grading_period_id, p.term_name, p.is_open, y.year_label
                FROM public.grading_periods p JOIN public.school_years y USING (school_year_id)
                ORDER BY y.year_label DESC, p.term_number`),
  ]);
  res.json({
    teachers: teachers.rows, sections: sections.rows, subjects: subjects.rows,
    years: years.rows, terms: terms.rows,
  });
}

export async function listAssignments(req, res) {
  const { rows } = await pool.query(
    `SELECT a.assignment_id, y.year_label, s.grade_level, s.section_name,
            b.subject_name, u.full_name, a.teacher_user_id, u.account_status AS teacher_status
     FROM public.class_assignments a
     JOIN public.school_years y USING (school_year_id)
     JOIN public.sections s USING (section_id)
     JOIN public.subjects b USING (subject_id)
     JOIN public.users u ON u.user_id = a.teacher_user_id
     ORDER BY y.year_label DESC, s.section_name, b.subject_name`,
  );
  res.json(rows);
}

export async function addAssignment(req, res) {
  const body = req.body ?? {};
  const section = positiveId(body.sectionId, "section");
  const subject = positiveId(body.subjectId, "subject");
  const teacher = positiveId(body.teacherId, "teacher");
  const year = positiveId(body.yearId, "school year");
  const actor = req.user.user_id;

  const assignment = await transaction(async (db) => {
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
    if (!rows[0]) throw new HttpError(409, "This subject already has a teacher for this section and year.");
    await audit(db, actor, "assignment.create", rows[0].assignment_id, { section, subject, teacher, year });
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
      "SELECT teacher_user_id FROM public.class_assignments WHERE assignment_id = $1 FOR UPDATE",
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
    await audit(db, actor, "assignment.reassign", id, { from: old.rows[0].teacher_user_id, to: teacher });
    return rows[0];
  });
  res.json(assignment);
}

export async function removeAssignment(req, res) {
  const id = positiveId(req.params.assignmentId, "assignment");
  await transaction(async (db) => {
    const { rowCount } = await db.query(
      "SELECT 1 FROM public.class_assignments WHERE assignment_id = $1 FOR UPDATE",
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
    await audit(db, req.user.user_id, "assignment.remove", id, {});
  });
  res.status(204).end();
}

export async function changeTerm(req, res) {
  const id = positiveId(req.params.termId, "term");
  const { isOpen } = req.body ?? {};
  if (typeof isOpen !== "boolean") throw new HttpError(400, "Choose whether the term is open.");
  const term = await transaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE public.grading_periods SET is_open = $2 WHERE grading_period_id = $1
       RETURNING grading_period_id, is_open`,
      [id, isOpen],
    );
    if (!rows[0]) throw new HttpError(404, "Grading period not found.");
    await audit(db, req.user.user_id, "term.status", id, { isOpen });
    return rows[0];
  });
  res.json(term);
}

export async function getAudit(req, res) {
  const [scores, administration] = await Promise.all([
    pool.query(`SELECT a.audit_id, u.username, a.student_number, i.item_name,
                       a.old_score, a.new_score, a.created_at
                FROM public.score_audit_log a JOIN public.users u ON u.user_id = a.actor_user_id
                JOIN public.assessment_items i USING (item_id)
                ORDER BY a.audit_id DESC LIMIT 50`),
    pool.query(`SELECT a.audit_id, u.username, a.action, a.target, a.details, a.created_at
                FROM public.admin_audit_log a JOIN public.users u ON u.user_id = a.actor_user_id
                ORDER BY a.audit_id DESC LIMIT 50`),
  ]);
  res.json({ scores: scores.rows, administration: administration.rows });
}
