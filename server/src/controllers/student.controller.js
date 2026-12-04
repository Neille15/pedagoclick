import { recordAdminAudit } from "../db/adminAudit.js";
import { pool } from "../db/pool.js";
import { hasStudentManagement } from "../db/academicSchema.js";
import { transaction } from "../db/transaction.js";
import { HttpError, positiveId, requiredChoice, requiredText } from "../http.js";
import {
  insertEnrollment,
  lockEnrollment,
  MANILA_CURRENT_DATE_SQL,
  requireSectionOffering,
} from "../db/studentEnrollments.js";
import {
  loadLegacyStudentPage,
  loadRosterOptions,
  loadStudentPage,
} from "../db/studentRosterQueries.js";
import { processStudentYearEnd } from "../services/studentYearEnd.service.js";

const ARCHIVE_EXIT_TYPES = ["transfer_out", "dropout", "unspecified"];
const DEFAULT_STUDENT_PAGE_SIZE = 20;
const MAX_STUDENT_PAGE_SIZE = 100;
const STUDENT_ADMIN_LOCK_ID = 48924;

function optionalId(value, label) {
  return value === undefined ? null : positiveId(value, label);
}

function parseEffectiveDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, "Enter a valid effective date.");
  }
  const date = new Date(value + "T00:00:00Z");
  if (
    !Number.isFinite(+date) ||
    value.startsWith("0000") ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new HttpError(400, "Enter a valid effective date.");
  }
  return value;
}

export async function getStudents(req, res) {
  const page = positiveId(req.query.page ?? 1, "page");
  const limit = Math.min(
    positiveId(req.query.limit ?? DEFAULT_STUDENT_PAGE_SIZE, "limit"),
    MAX_STUDENT_PAGE_SIZE,
  );
  if (!(await hasStudentManagement(pool))) {
    if (req.query.view !== undefined)
      throw new HttpError(503, "Student management requires the database migration.");
    const result = await loadLegacyStudentPage(pool, page, limit);
    return res.json({ ...result, page, limit });
  }
  const view = requiredChoice(
    req.query.view ?? "roster",
    ["roster", "archive", "year_end"],
    "student view",
  );
  const isArchive = view === "archive";
  const grade = optionalId(req.query.grade, "grade");
  if (grade > 6) throw new HttpError(400, "Choose a grade from 1 to 6.");
  const sectionId = optionalId(req.query.sectionId, "section");
  const search =
    req.query.search === undefined || req.query.search === ""
      ? ""
      : requiredText(req.query.search, 130, "search");
  if (req.query.exitType !== undefined && !isArchive)
    throw new HttpError(400, "Exit type is an archive filter.");
  const exitType =
    req.query.exitType === undefined
      ? null
      : requiredChoice(req.query.exitType, [...ARCHIVE_EXIT_TYPES, "graduated"], "archive type");
  const requestedYear = optionalId(req.query.yearId, "school year");
  const filters = await loadRosterOptions(pool);
  const yearId = requestedYear ?? (isArchive ? null : filters.currentYearId);
  if (
    requestedYear &&
    !filters.years.some(
      (year) => year.school_year_id === requestedYear && (isArchive || !year.archived),
    )
  ) {
    throw new HttpError(400, "That school year is unavailable for this view.");
  }
  const result = await loadStudentPage(pool, {
    yearId,
    grade,
    sectionId,
    search,
    limit,
    view,
    exitType,
    page,
  });
  return res.json({ ...result, page, limit, yearId, filters });
}

function readStudentNameFields(body) {
  return [
    requiredText(body.firstName, 80, "first name"),
    requiredText(body.lastName, 50, "last name"),
  ];
}

function adminWrite(work) {
  return async (req, res) => {
    if (!(await hasStudentManagement(pool)))
      throw new HttpError(503, "Student management requires the database migration.");
    const result = await transaction(async (db) => {
      // Serialize student-admin actions, including duplicate checks and multi-student changes.
      await db.query("SELECT pg_advisory_xact_lock($1)", [STUDENT_ADMIN_LOCK_ID]);
      const actor = req.user.user_id;
      const active = await db.query(
        `SELECT FROM public.users WHERE user_id=$1
        AND user_role='Admin' AND account_status='Active' FOR SHARE`,
        [actor],
      );
      if (!active.rowCount) throw new HttpError(403, "An active Admin is required.");
      return work(db, actor, req.body ?? {}, req.params);
    });
    res.status(result.status ?? 200).json(result.data);
  };
}

export const createStudent = adminWrite(async (db, actor, body) => {
  const [first, last] = readStudentNameFields(body);
  const yearId = positiveId(body.yearId, "school year");
  const sectionId = positiveId(body.sectionId, "section");
  const placement = await requireSectionOffering(db, yearId, sectionId, {
    current: true,
    grade: positiveId(body.grade, "grade"),
  });
  const { rows: matches } = await db.query(
    `
    SELECT student_number,first_name,last_name FROM public.students
    WHERE lower(regexp_replace(first_name,'[[:space:]]+',' ','g'))=lower(regexp_replace($1,'[[:space:]]+',' ','g'))
      AND lower(regexp_replace(last_name,'[[:space:]]+',' ','g'))=lower(regexp_replace($2,'[[:space:]]+',' ','g'))
    ORDER BY student_number`,
    [first, last],
  );
  const confirmed = body.confirmedMatches;
  if (
    matches.length &&
    (!Array.isArray(confirmed) ||
      confirmed.length !== matches.length ||
      matches.some((match, index) => match.student_number !== confirmed[index]))
  ) {
    return {
      status: 409,
      data: {
        error: "Check these matching names before creating a new student.",
        matches,
      },
    };
  }
  const entryYear = Number(placement.year_label.slice(0, 4)) - placement.grade_number + 1;
  const {
    rows: [student],
  } = await db.query(
    `
    INSERT INTO public.students(student_number,first_name,last_name,entry_year)
    VALUES (academic.next_student_number($3::smallint),$1,$2,$3) RETURNING student_number,first_name,last_name`,
    [first, last, entryYear],
  );
  const enrollmentId = await insertEnrollment(db, student.student_number, yearId, sectionId);
  await recordAdminAudit(db, actor, "student.enroll", student.student_number, {
    enrollmentId,
    yearId,
    sectionId,
  });
  return { status: 201, data: { ...student, enrollment_id: enrollmentId } };
});

export const updateStudent = adminWrite(async (db, actor, body, params) => {
  const studentNumber = requiredText(params.studentNumber, 15, "student number");
  const [first, last] = readStudentNameFields(body);
  const expected = readStudentNameFields({
    firstName: body.expectedFirstName,
    lastName: body.expectedLastName,
  });
  const {
    rows: [row],
  } = await db.query(
    `
    SELECT first_name,last_name FROM public.students WHERE student_number=$1 FOR UPDATE`,
    [studentNumber],
  );
  if (!row) throw new HttpError(404, "Student not found.");
  if (row.first_name === first && row.last_name === last) return { data: row };
  if (row.first_name !== expected[0] || row.last_name !== expected[1]) {
    return {
      status: 409,
      data: {
        error: "Another admin changed this name. Review the saved name and try again.",
        current: row,
      },
    };
  }
  await db.query("UPDATE public.students SET first_name=$2,last_name=$3 WHERE student_number=$1", [
    studentNumber,
    first,
    last,
  ]);
  await recordAdminAudit(db, actor, "student.edit", studentNumber, {
    from: row,
    to: { first_name: first, last_name: last },
  });
  return { data: { first_name: first, last_name: last } };
});

export const changeSection = adminWrite(async (db, actor, body, params) => {
  const yearId = positiveId(body.yearId, "school year");
  const sectionId = positiveId(body.sectionId, "section");
  const expected = positiveId(body.expectedSectionId, "original section");
  const row = await lockEnrollment(db, positiveId(params.enrollmentId, "enrollment"), yearId);
  if (row.section_id === sectionId)
    return {
      data: { enrollment_id: row.enrollment_id, section_id: sectionId },
    };
  if (row.archived_at || row.exit_type || row.section_id !== expected) {
    throw new HttpError(409, "The placement has changed or is unavailable. Refresh the roster.");
  }
  await requireSectionOffering(db, yearId, sectionId, { grade: row.grade_number });
  const {
    rows: [history],
  } = await db.query(
    `
    SELECT EXISTS (SELECT FROM public.student_scores WHERE enrollment_id=$1)
      OR EXISTS (SELECT FROM academic.descriptive_observations WHERE enrollment_id=$1)
      OR EXISTS (SELECT FROM academic.annual_outcomes WHERE enrollment_id=$1)
      OR EXISTS (SELECT FROM academic.descriptive_observation_audit WHERE enrollment_id=$1)
      OR EXISTS (SELECT FROM public.score_audit_log l JOIN public.assessment_items i USING(item_id)
         WHERE l.student_number=$2 AND (i.school_year_id,i.section_id)=($3,$4)) AS recorded`,
    [row.enrollment_id, row.student_number, yearId, row.section_id],
  );
  if (history.recorded)
    throw new HttpError(
      409,
      "This placement has recorded grades, observations, or an annual outcome.",
    );
  await db.query("UPDATE public.enrollments SET section_id=$2 WHERE enrollment_id=$1", [
    row.enrollment_id,
    sectionId,
  ]);
  await recordAdminAudit(db, actor, "student.section", row.enrollment_id, {
    yearId,
    from: row.section_id,
    to: sectionId,
  });
  return { data: { enrollment_id: row.enrollment_id, section_id: sectionId } };
});

export const recordExit = adminWrite(async (db, actor, body, params) => {
  const yearId = positiveId(body.yearId, "school year");
  const effective = parseEffectiveDate(body.effectiveOn);
  const exitType = requiredChoice(body.exitType, ["transfer_out", "dropout"], "exit type");
  const row = await lockEnrollment(db, positiveId(params.enrollmentId, "enrollment"), yearId);
  if (row.exit_type === exitType && row.ended_on === effective)
    return { data: { enrollment_id: row.enrollment_id } };
  if (
    row.archived_at ||
    row.exit_type ||
    row.closed ||
    row.has_later_enrollment ||
    row.outcome ||
    row.section_id !== positiveId(body.expectedSectionId, "original section")
  ) {
    throw new HttpError(409, "This enrollment changed or already has an exit or year-end outcome.");
  }
  const {
    rows: [valid],
  } = await db.query(
    `
    SELECT coalesce($2::date BETWEEN min(start_date) AND max(end_date),false) AS ok
    FROM public.grading_periods WHERE school_year_id=$1`,
    [yearId, effective],
  );
  if (!valid.ok)
    throw new HttpError(
      400,
      "The effective date must be within the school year's grading calendar.",
    );
  await db.query(
    `INSERT INTO academic.roster_exits(enrollment_id,ended_on,changed_by,exit_type)
    VALUES ($1,$2,$3,$4)`,
    [row.enrollment_id, effective, actor, exitType],
  );
  await recordAdminAudit(db, actor, "student.exit", row.enrollment_id, {
    yearId,
    sectionId: row.section_id,
    effective,
    exitType,
  });
  return { data: { enrollment_id: row.enrollment_id } };
});

export const readmitStudent = adminWrite(async (db, actor, body, params) => {
  const fromYearId = positiveId(body.fromYearId, "original school year");
  const yearId = positiveId(body.yearId, "destination school year");
  const sectionId = positiveId(body.sectionId, "section");
  const eventId = String(body.eventId ?? "");
  if (!/^[1-9]\d{0,18}$/.test(eventId) || BigInt(eventId) > 9223372036854775807n) {
    throw new HttpError(400, "Invalid archive entry.");
  }
  const row = await lockEnrollment(db, positiveId(params.enrollmentId, "enrollment"), fromYearId);
  const {
    rows: [event],
  } = await db.query(
    `
    SELECT h.event_id, h.effective_on::text, h.event_type, r.enrollment_id AS readmitted_enrollment,
      re.school_year_id AS readmitted_year, r.section_id AS readmitted_section
    FROM academic.roster_events h LEFT JOIN academic.roster_events r ON r.source_event_id=h.event_id
    LEFT JOIN public.enrollments re ON re.enrollment_id=r.enrollment_id
    WHERE h.event_id=$1 AND h.enrollment_id=$2
      AND h.event_type<>'readmission'
      AND h.event_id=(SELECT max(event_id) FROM academic.roster_events WHERE enrollment_id=$2 AND event_type<>'readmission')
  `,
    [eventId, row.enrollment_id],
  );
  if (
    event?.readmitted_enrollment &&
    event.readmitted_year === yearId &&
    event.readmitted_section === sectionId
  ) {
    return { data: { enrollment_id: event.readmitted_enrollment } };
  }
  if (
    !event ||
    !row.exit_type ||
    !row.closed ||
    row.outcome === "Completed" ||
    row.has_later_enrollment ||
    event.effective_on !== row.ended_on ||
    event.event_type !== row.exit_type
  ) {
    throw new HttpError(409, "This archive entry is no longer eligible for readmission.");
  }
  const placement = await requireSectionOffering(db, yearId, sectionId, {
    current: true,
    grade: positiveId(body.grade, "grade"),
  });
  let enrollmentId = row.enrollment_id;
  if (yearId === fromYearId) {
    if (sectionId !== row.section_id)
      throw new HttpError(409, "Same-year readmission uses the original section.");
    await db.query("DELETE FROM academic.roster_exits WHERE enrollment_id=$1", [enrollmentId]);
  } else {
    if (placement.year_label <= row.year_label)
      throw new HttpError(409, "Choose a later school year.");
    enrollmentId = await insertEnrollment(db, row.student_number, yearId, sectionId);
  }
  await db.query(
    `INSERT INTO academic.roster_events(enrollment_id,section_id,event_type,effective_on,actor_user_id,source_event_id)
    VALUES ($1,$2,'readmission',${MANILA_CURRENT_DATE_SQL},$3,$4)`,
    [enrollmentId, sectionId, actor, eventId],
  );
  await recordAdminAudit(db, actor, "student.readmit", enrollmentId, {
    yearId,
    sectionId,
    fromYearId,
    eventId,
  });
  return { data: { enrollment_id: enrollmentId } };
});

export const confirmYearEnd = adminWrite(async (db, actor, body) => ({
  data: await processStudentYearEnd(db, actor, body),
}));
