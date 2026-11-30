import { pool } from "../db/pool.js";
import { HttpError, positiveId, requiredText } from "../http.js";
import { transaction } from "../db/transaction.js";

export async function listClasses(req, res) {
  const { rows } = await pool.query(
    `SELECT a.assignment_id, a.school_year_id, y.year_label, s.section_name,
            s.grade_level, b.subject_name
     FROM public.class_assignments a
     JOIN public.sections s USING (section_id)
     JOIN public.subjects b USING (subject_id)
     JOIN public.school_years y USING (school_year_id)
     WHERE a.teacher_user_id = $1
     ORDER BY y.year_label DESC, s.section_name, b.subject_name`,
    [req.user.user_id],
  );
  res.json(rows);
}

export async function getOwnedClass(db, assignmentId, userId, lock = false) {
  const query = `SELECT assignment_id, school_year_id, section_id
                 FROM public.class_assignments
                 WHERE assignment_id = $1 AND teacher_user_id = $2`;
  const { rows } = await db.query(lock ? query + " FOR UPDATE" : query, [assignmentId, userId]);
  if (!rows[0]) throw new HttpError(403, "You are not assigned to this class.");
  return rows[0];
}

export async function getClassTerms(req, res) {
  const assignmentId = positiveId(req.params.assignmentId, "class");
  const { school_year_id: yearId } = await getOwnedClass(pool, assignmentId, req.user.user_id);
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

export async function getGradebook(req, res) {
  const assignmentId = positiveId(req.params.assignmentId, "class");
  const termId = positiveId(req.query.termId, "term");
  const page = positiveId(req.query.page ?? 1, "page");
  const limit = 25;
  const classroom = await getOwnedClass(pool, assignmentId, req.user.user_id);
  const term = await getTerm(pool, classroom.school_year_id, termId);
  const items = await pool.query(
    `SELECT item_id, item_name, max_score, component_code, exam_part_code
     FROM public.assessment_items
     WHERE assignment_id = $1 AND grading_period_id = $2 ORDER BY item_order`,
    [assignmentId, termId],
  );

  const rosterParams = [classroom.section_id, classroom.school_year_id];
  const count = await pool.query(
    `SELECT COUNT(*) AS total FROM public.enrollments
     WHERE section_id = $1 AND school_year_id = $2`,
    rosterParams,
  );
  const roster = await pool.query(
    `SELECT s.student_number, s.first_name, s.last_name
     FROM public.enrollments e JOIN public.students s USING (student_number)
     WHERE e.section_id = $1 AND e.school_year_id = $2
     ORDER BY s.student_number LIMIT $3 OFFSET $4`,
    [...rosterParams, limit, (page - 1) * limit],
  );
  const studentNumbers = roster.rows.map((student) => student.student_number);
  const scores = await pool.query(
    `SELECT ss.student_number, ss.item_id, ss.score
     FROM public.student_scores ss JOIN public.assessment_items i USING (item_id)
     WHERE i.assignment_id = $1 AND i.grading_period_id = $2
       AND ss.student_number = ANY($3::varchar[])`,
    [assignmentId, termId, studentNumbers],
  );
  res.json({
    term, items: items.rows, students: roster.rows, scores: scores.rows,
    page, limit, total: Number(count.rows[0].total),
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
    const classroom = await getOwnedClass(db, assignmentId, req.user.user_id, true);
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

export async function saveScore(req, res) {
  const { assignmentId: inputAssignment, itemId: inputItem, studentNumber, score } = req.body ?? {};
  const assignmentId = positiveId(inputAssignment, "class");
  const itemId = positiveId(inputItem, "assessment");
  const student = requiredText(studentNumber, 15, "student number");
  if (typeof score !== "number" || !Number.isFinite(score) || score < 0 ||
      Math.abs(score * 100 - Math.round(score * 100)) > 1e-7) {
    throw new HttpError(400, "Enter a non-negative score with at most two decimal places.");
  }

  const result = await transaction(async (db) => {
    const classroom = await getOwnedClass(db, assignmentId, req.user.user_id, true);
    const assessment = await db.query(
      `SELECT max_score, grading_period_id FROM public.assessment_items
       WHERE assignment_id = $1 AND item_id = $2 FOR SHARE`,
      [assignmentId, itemId],
    );
    const item = assessment.rows[0];
    if (!item) throw new HttpError(400, "This assessment does not belong to the class.");
    const term = await getTerm(db, classroom.school_year_id, item.grading_period_id, true);
    if (!term.is_open) throw new HttpError(409, "This grading period is closed.");
    if (score > item.max_score) throw new HttpError(400, `The score cannot exceed ${item.max_score}.`);
    const enrollment = await db.query(
      `SELECT 1 FROM public.enrollments
       WHERE student_number = $1 AND section_id = $2 AND school_year_id = $3 FOR SHARE`,
      [student, classroom.section_id, classroom.school_year_id],
    );
    if (!enrollment.rowCount) throw new HttpError(403, "This student is outside your class.");

    const previous = await db.query(
      "SELECT score FROM public.student_scores WHERE student_number = $1 AND item_id = $2",
      [student, itemId],
    );
    const oldScore = previous.rows[0]?.score ?? null;
    if (oldScore !== null && Number(oldScore) === score) {
      return { student_number: student, item_id: itemId, score: oldScore };
    }

    const saved = await db.query(
      `INSERT INTO public.student_scores (student_number, item_id, score) VALUES ($1, $2, $3)
       ON CONFLICT (student_number, item_id) DO UPDATE
         SET score = EXCLUDED.score, recorded_at = LOCALTIMESTAMP
       RETURNING student_number, item_id, score`,
      [student, itemId, score],
    );
    await db.query(
      `INSERT INTO public.score_audit_log (actor_user_id, student_number, item_id, old_score, new_score)
       VALUES ($1, $2, $3, $4, $5)`,
      [req.user.user_id, student, itemId, oldScore, score],
    );
    return saved.rows[0];
  });

  res.json(result);
}
