import { pool } from "../db/pool.js";
import { HttpError, positiveId, requiredText } from "../http.js";
import { transaction } from "../db/transaction.js";
import { queueGrade } from "../services/offlineGradeQueue.js";
import { loadGradebookRoster } from "../db/gradebookRoster.js";

import { hasAcademicCorrection, hasStudentManagement } from "../db/academicSchema.js";

const GRADEBOOK_PAGE_SIZE = 25;

export async function listClasses(req, res) {
  const corrected = await hasAcademicCorrection(pool);
  const { rows } = await pool.query(
    `SELECT a.assignment_id, a.school_year_id, y.year_label, y.is_current, s.section_name,
            (SELECT max(year_label) FROM public.school_years WHERE is_current) AS current_year_label,
            s.grade_level, b.subject_name
     FROM public.class_assignments a
     JOIN ${corrected ? "academic.section_offerings s USING (section_id, school_year_id)" : "public.sections s USING (section_id)"}
     JOIN public.subjects b USING (subject_id)
     JOIN public.school_years y USING (school_year_id)
     WHERE a.teacher_user_id = $1 AND to_jsonb(y)->>'archived_at' IS NULL
     ORDER BY y.year_label DESC, s.section_name, b.subject_name`,
    [req.user.user_id],
  );
  res.json(rows);
}

async function requireOwnedClass(db, assignmentId, userId, lock = false) {
  const query = `SELECT assignment_id, school_year_id, section_id
                 FROM public.class_assignments a
                 WHERE assignment_id = $1 AND teacher_user_id = $2
                   AND EXISTS (SELECT 1 FROM public.school_years y
                     WHERE y.school_year_id = a.school_year_id AND to_jsonb(y)->>'archived_at' IS NULL)`;
  const { rows } = await db.query(lock ? query + " FOR UPDATE" : query, [assignmentId, userId]);
  if (!rows[0]) throw new HttpError(403, "You are not assigned to this class.");
  return rows[0];
}

export async function getClassTerms(req, res) {
  const assignmentId = positiveId(req.params.assignmentId, "class");
  const { school_year_id: yearId } = await requireOwnedClass(pool, assignmentId, req.user.user_id);
  const { rows } = await pool.query(
    `SELECT grading_period_id, term_name, term_number, is_open
     FROM public.grading_periods WHERE school_year_id = $1 ORDER BY term_number`,
    [yearId],
  );
  res.json(rows);
}

async function getTerm(db, yearId, termId, lock = false) {
  const query = `SELECT grading_period_id, term_name, is_open FROM public.grading_periods
                 WHERE school_year_id = $1 AND grading_period_id = $2`;
  const { rows } = await db.query(lock ? query + " FOR SHARE" : query, [yearId, termId]);
  if (!rows[0]) throw new HttpError(400, "The term does not belong to this class year.");
  return rows[0];
}

async function isDescriptive(db, assignmentId) {
  if (!await hasAcademicCorrection(db)) return false;
  const { rows } = await db.query(
    `SELECT c.result_kind FROM public.class_assignments a
     JOIN academic.curriculum c USING (school_year_id, grade_level, subject_id)
     WHERE a.assignment_id = $1`, [assignmentId],
  );
  return rows[0]?.result_kind === "descriptive";
}

export async function getGradebook(req, res) {
  const assignmentId = positiveId(req.params.assignmentId, "class");
  const termId = positiveId(req.query.termId, "term");
  const page = positiveId(req.query.page ?? 1, "page");
  const search = req.query.search === undefined
    ? "" : requiredText(req.query.search, 120, "student search").replace(/\s+/g, " ");
  const status = req.query.status ?? "all";
  if (!["all", "missing", "entered"].includes(status)) throw new HttpError(400, "Invalid score status.");
  const requestedItem = req.query.itemId === undefined ? null : positiveId(req.query.itemId, "assessment");
  const limit = GRADEBOOK_PAGE_SIZE;
  const classroom = await requireOwnedClass(pool, assignmentId, req.user.user_id);
  const term = await getTerm(pool, classroom.school_year_id, termId);
  const items = await pool.query(
    `SELECT item_id, item_name, max_score, component_code, exam_part_code
     FROM public.assessment_items
     WHERE assignment_id = $1 AND grading_period_id = $2 ORDER BY item_order`,
    [assignmentId, termId],
  );

  const descriptive = await isDescriptive(pool, assignmentId);
  const managed = await hasStudentManagement(pool);
  const selectedItem = requestedItem ?? items.rows[0]?.item_id;
  if (requestedItem !== null && !items.rows.some((item) => item.item_id === requestedItem)) {
    throw new HttpError(404, "This assessment is unavailable for the selected grading period.");
  }
  const { section_id: sectionId, school_year_id: schoolYearId } = classroom;
  const { students, total } = await loadGradebookRoster(pool, {
    sectionId, schoolYearId, search, status, selectedItem, descriptive, managed, page, limit,
  });
  const studentNumbers = students.map((student) => student.student_number);
  const results = await pool.query(descriptive
    ? `SELECT d.student_number, d.item_id, d.level, to_jsonb(d)->>'revision' AS revision
       FROM academic.descriptive_observations d JOIN public.assessment_items i USING (item_id)
       WHERE i.assignment_id = $1 AND i.grading_period_id = $2
         AND d.student_number = ANY($3::varchar[])`
    :
    `SELECT ss.student_number, ss.item_id, ss.score, to_jsonb(ss)->>'revision' AS revision
     FROM public.student_scores ss JOIN public.assessment_items i USING (item_id)
     WHERE i.assignment_id = $1 AND i.grading_period_id = $2
       AND ss.student_number = ANY($3::varchar[])`,
    [assignmentId, termId, studentNumbers],
  );
  const { rows: [offline] } = await pool.query(
    "SELECT to_regclass('academic.grade_entry_receipts') IS NOT NULL AS enabled",
  );
  res.json({
    offlineSyncAvailable: offline.enabled,
    term, items: items.rows, students, scores: descriptive ? [] : results.rows,
    ...(descriptive ? { resultKind: "descriptive", observations: results.rows } : {}),
    page, limit, total,
  });
}

export async function addAssessment(req, res) {
  const assignmentId = positiveId(req.params.assignmentId, "class");
  const { termId: inputTerm, name, component, examPart, maxScore: inputMax } = req.body ?? {};
  const termId = positiveId(inputTerm, "term");
  const itemName = requiredText(name, 60, "assessment name");
  const maxScore = positiveId(inputMax, "maximum score");
  if (maxScore > 9999 || !["WW", "PT", "EX"].includes(component) ||
      (component === "EX" && !["ST1", "ST2", "TE"].includes(examPart))) {
    throw new HttpError(400, "Check the component, exam part, and maximum score (1–9999).");
  }

  const item = await transaction(async (db) => {
    const classroom = await requireOwnedClass(db, assignmentId, req.user.user_id, true);
    const term = await getTerm(db, classroom.school_year_id, termId, true);
    if (!term.is_open) throw new HttpError(409, "This grading period is closed.");
    const { rows } = await db.query(
      `INSERT INTO public.assessment_items
         (assignment_id, grading_period_id, component_code, exam_part_code, item_name, item_order, max_score)
       SELECT $1, $2, $3, $4, $5, COALESCE(MAX(item_order), 0) + 1, $6
       FROM public.assessment_items WHERE assignment_id = $1 AND grading_period_id = $2
       RETURNING item_id, item_name, max_score, component_code, exam_part_code`,
      [assignmentId, termId, component, component === "EX" ? examPart : null, itemName, maxScore],
    );
    return rows[0];
  });
  res.status(201).json(item);
}

function gradeInput(body) {
  const { assignmentId: inputAssignment, itemId: inputItem, studentNumber, score, level } = body ?? {};
  const assignmentId = positiveId(inputAssignment, "class");
  const itemId = positiveId(inputItem, "assessment");
  const requestedNumber = requiredText(studentNumber, 15, "student number");
  const observation = level !== undefined;
  if (observation && (score !== undefined || !["A", "B", "C", "D", "E"].includes(level))) {
    throw new HttpError(400, "Choose one observation level from A to E.");
  }
  if (!observation && (typeof score !== "number" || !Number.isFinite(score) || score < 0 ||
      Math.abs(score * 100 - Math.round(score * 100)) > 1e-7)) {
    throw new HttpError(400, "Enter a non-negative score with at most two decimal places.");
  }

  return { assignmentId, itemId, studentNumber: requestedNumber, ...(observation ? { level } : { score }) };
}

function syncInput(body) {
  const draft = gradeInput(body);
  const { operationId, expectedRevision } = body;
  if (typeof operationId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId) ||
      typeof expectedRevision !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(expectedRevision)) {
    throw new HttpError(400, "A valid operation ID and result revision are required.");
  }
  return { ...draft, operationId: operationId.toLowerCase(), expectedRevision };
}

function checkRevision(previous, expectedRevision) {
  if (expectedRevision !== undefined && (previous?.revision ?? "0") !== expectedRevision) {
    throw new HttpError(409, "This result changed after you downloaded it. Review the current result before saving again.");
  }
}

async function writeGrade(db, userId, {
  assignmentId, itemId, studentNumber: requestedNumber, score, level, expectedRevision,
}) {
  const observation = level !== undefined;
  const classroom = await requireOwnedClass(db, assignmentId, userId, true);
  const assessment = await db.query(
    `SELECT max_score, grading_period_id FROM public.assessment_items
     WHERE assignment_id = $1 AND item_id = $2 FOR SHARE`,
    [assignmentId, itemId],
  );
  const item = assessment.rows[0];
  if (!item) throw new HttpError(400, "This assessment does not belong to the class.");
  const term = await getTerm(db, classroom.school_year_id, item.grading_period_id, true);
  if (!term.is_open) throw new HttpError(409, "This grading period is closed.");
  if (observation !== await isDescriptive(db, assignmentId)) {
    throw new HttpError(400, "Use the result type configured for this class.");
  }
  if (!observation && score > item.max_score) throw new HttpError(400, `The score cannot exceed ${item.max_score}.`);
  const corrected = await hasAcademicCorrection(db);
  const enrollment = await db.query(
    `SELECT e.student_number ${corrected ? ", e.enrollment_id" : ""} FROM public.enrollments e
     WHERE e.section_id = $2 AND e.school_year_id = $3
       AND (e.student_number = $1 ${corrected ?
         "OR e.student_id = (SELECT a.student_id FROM academic.student_number_aliases a WHERE a.previous_number = $1)" : ""})
     ORDER BY (e.student_number = $1) DESC LIMIT 1 FOR SHARE OF e`,
    [requestedNumber, classroom.section_id, classroom.school_year_id],
  );
  if (!enrollment.rowCount) throw new HttpError(403, "This student is outside your class.");
  const { student_number: student, enrollment_id: enrollmentId } = enrollment.rows[0];
  if (await hasStudentManagement(db)) {
    const { rows: [participation] } = await db.query(
      "SELECT academic.participation_closed($1) AS closed", [enrollmentId],
    );
    if (participation.closed) throw new HttpError(409, "Roster participation has ended.");
  }
  if (observation) {
    const { rows: previous } = await db.query(
      `SELECT level,to_jsonb(descriptive_observations)->>'revision' AS revision FROM academic.descriptive_observations
       WHERE enrollment_id = $1 AND item_id = $2 FOR UPDATE`, [enrollmentId, itemId],
    );
    checkRevision(previous[0], expectedRevision);
    const oldLevel = previous[0]?.level ?? null;
    if (oldLevel === level) return { student_number: student, item_id: itemId, level, revision: previous[0].revision };
    const { rows } = await db.query(
      `INSERT INTO academic.descriptive_observations
         (enrollment_id, student_number, section_id, school_year_id, item_id, level)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (enrollment_id, item_id) DO UPDATE SET level = EXCLUDED.level
       RETURNING student_number, item_id, level, to_jsonb(descriptive_observations)->>'revision' AS revision`,
      [enrollmentId, student, classroom.section_id, classroom.school_year_id, itemId, level],
    );
    await db.query(
      `INSERT INTO academic.descriptive_observation_audit
         (actor_user_id, enrollment_id, item_id, old_level, new_level)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, enrollmentId, itemId, oldLevel, level],
    );
    return rows[0];
  }

  const previous = await db.query(
    "SELECT score,to_jsonb(student_scores)->>'revision' AS revision FROM public.student_scores WHERE student_number = $1 AND item_id = $2 FOR UPDATE",
    [student, itemId],
  );
  checkRevision(previous.rows[0], expectedRevision);
  const oldScore = previous.rows[0]?.score ?? null;
  if (oldScore !== null && Number(oldScore) === score) {
    return { student_number: student, item_id: itemId, score: oldScore, revision: previous.rows[0].revision };
  }

  const saved = await db.query(
    `INSERT INTO public.student_scores (student_number, item_id, score) VALUES ($1, $2, $3)
     ON CONFLICT (student_number, item_id) DO UPDATE
       SET score = EXCLUDED.score, recorded_at = LOCALTIMESTAMP
     RETURNING student_number, item_id, score, to_jsonb(student_scores)->>'revision' AS revision`,
    [student, itemId, score],
  );
  await db.query(
    `INSERT INTO public.score_audit_log (actor_user_id, student_number, item_id, old_score, new_score)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, student, itemId, oldScore, score],
  );
  return saved.rows[0];
}

export async function saveScore(req, res) {
  const draft = gradeInput(req.body);
  res.json(await transaction((db) => writeGrade(db, req.user.user_id, draft)));
}

export function commitQueuedGrade(actor, draft) {
  return transaction(async (db) => {
    const { rowCount } = await db.query(
      `SELECT 1 FROM public.users WHERE user_id=$1 AND token_version=$2 AND account_status='Active'
       AND user_role IN ('Adviser','SubjectTeacher') FOR SHARE`,
      [actor.userId, actor.version],
    );
    if (!rowCount) throw new HttpError(403, "School access changed. This draft needs review.");
    await db.query("SELECT pg_advisory_xact_lock($1, hashtext($2))", [actor.userId, draft.operationId]);
    const payload = JSON.stringify(draft);
    const { rows: [receipt] } = await db.query(
      `SELECT result,request=$3::jsonb AS matches FROM academic.grade_entry_receipts
       WHERE actor_user_id=$1 AND operation_id=$2`, [actor.userId, draft.operationId, payload],
    );
    if (receipt) {
      if (!receipt.matches) throw new HttpError(409, "This operation ID belongs to a different grade.");
      return receipt.result;
    }
    const result = await writeGrade(db, actor.userId, draft);
    await db.query(
      `INSERT INTO academic.grade_entry_receipts(actor_user_id,operation_id,request,result)
       VALUES ($1,$2,$3,$4)`, [actor.userId, draft.operationId, payload, JSON.stringify(result)],
    );
    return result;
  });
}

export async function syncGrade(req, res) {
  const draft = syncInput(req.body);
  const actor = { userId: req.user.user_id, version: req.tokenVersion };
  if (req.backupRead) {
    const classroom = await requireOwnedClass(pool, draft.assignmentId, actor.userId);
    const { rows: [item] } = await pool.query(
      `SELECT i.grading_period_id,i.max_score FROM public.assessment_items i
       JOIN public.enrollments e USING (school_year_id, section_id)
       WHERE i.item_id=$1 AND i.assignment_id=$2 AND e.student_number=$3
         AND NOT academic.participation_closed(e.enrollment_id)`,
      [draft.itemId, draft.assignmentId, draft.studentNumber],
    );
    if (!item) throw new HttpError(403, "This learner or assessment is outside your class.");
    const term = await getTerm(pool, classroom.school_year_id, item.grading_period_id);
    if (!term.is_open || ("level" in draft) !== await isDescriptive(pool, draft.assignmentId) ||
        draft.score > item.max_score) {
      throw new HttpError(409, "This grade cannot be entered in the current gradebook.");
    }
    queueGrade(actor, draft);
    return res.status(202).json({ pending: true });
  }
  return res.json(await commitQueuedGrade(actor, draft));
}
