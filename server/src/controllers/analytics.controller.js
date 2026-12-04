import { pool } from "../db/pool.js";
import { HttpError, positiveId, requiredText } from "../http.js";

const dashboardQuery = `
  WITH offerings AS (
    SELECT s.school_year_id, s.section_id, s.grade_level, s.section_name
    FROM academic.section_offerings s
    WHERE $2 = 'Admin' OR EXISTS (
      SELECT 1 FROM public.class_assignments ca
      WHERE (ca.school_year_id, ca.section_id) = (s.school_year_id, s.section_id)
        AND ca.teacher_user_id = $1
    )
  ),
  years AS (
    SELECT y.school_year_id AS id, y.year_label AS label, y.is_current
    FROM public.school_years y
    WHERE to_jsonb(y)->>'archived_at' IS NULL AND EXISTS (SELECT 1 FROM offerings WHERE school_year_id = y.school_year_id)
  ),
  selected_year AS (
    SELECT id FROM years WHERE $3::int IS NULL OR id = $3
    ORDER BY is_current DESC, label DESC, id DESC LIMIT 1
  ),
  periods AS (
    SELECT p.grading_period_id AS id, p.term_name AS label, p.term_number, p.is_open,
           p.start_date > (now() AT TIME ZONE 'Asia/Manila')::date AS upcoming
    FROM public.grading_periods p JOIN selected_year y ON y.id = p.school_year_id
  ),
  selected_period AS (
    SELECT id, upcoming FROM periods WHERE $4::int IS NULL OR id = $4
    ORDER BY is_open DESC, term_number, id LIMIT 1
  ),
  sections AS (
    SELECT section_id AS id, section_name AS label, grade_level AS grade
    FROM offerings JOIN selected_year y ON y.id = school_year_id
  ),
  scoped_sections AS (
    SELECT * FROM sections
    WHERE ($5::text IS NULL OR grade = $5) AND ($6::int IS NULL OR id = $6)
  ),
  class_subjects AS (
    SELECT s.id AS section_id, s.label AS section, s.grade, ca.subject_id, sub.subject_name AS subject
    FROM scoped_sections s
    JOIN public.class_assignments ca ON ca.section_id = s.id
    JOIN selected_year y ON y.id = ca.school_year_id
    JOIN public.subjects sub USING (subject_id)
    WHERE $2 = 'Admin' OR ca.teacher_user_id = $1
  ),
  subjects AS (
    SELECT DISTINCT subject_id AS id, subject AS label FROM class_subjects
  ),
  latest AS (
    SELECT finished_at FROM warehouse.loads ORDER BY finished_at DESC, run_id DESC LIMIT 1
  ),
  counts AS (
    SELECT c.section_id, c.section, c.grade, c.subject_id, c.subject, a.component,
           count(*) AS eligible, count(*) FILTER (WHERE f.score IS NOT NULL OR to_jsonb(f)->>'observation_level' IS NOT NULL) AS encoded,
           sum(f.score) AS points_earned, sum(f.max_score) FILTER (WHERE f.score IS NOT NULL) AS points_possible
    FROM selected_period p
    JOIN warehouse.opportunities f ON f.period_id = p.id
    JOIN class_subjects c USING (section_id, subject_id)
    JOIN warehouse.assessments a USING (item_id)
    WHERE ($7::int IS NULL OR c.subject_id = $7) AND EXISTS (SELECT 1 FROM latest)
    GROUP BY c.section_id, c.section, c.grade, c.subject_id, c.subject, a.component
  ),
  teaching_classes AS (
    SELECT c.section_id, c.section, c.grade, c.subject_id, c.subject,
           coalesce(sum(n.eligible), 0) AS eligible, coalesce(sum(n.encoded), 0) AS encoded,
           sum(n.points_earned) AS points_earned, sum(n.points_possible) AS points_possible
    FROM class_subjects c
    LEFT JOIN counts n USING (section_id, subject_id)
    WHERE $7::int IS NULL OR c.subject_id = $7
    GROUP BY c.section_id, c.section, c.grade, c.subject_id, c.subject
    HAVING NOT $8::boolean OR sum(n.eligible - n.encoded) > 0
  ),
  completion AS (
    SELECT section_id, section, grade, subject_id, subject, eligible, encoded, points_earned, points_possible
    FROM teaching_classes WHERE $2 <> 'Admin'
    UNION ALL
    SELECT s.id, s.label, s.grade, NULL, NULL, coalesce(sum(t.eligible), 0), coalesce(sum(t.encoded), 0),
           sum(t.points_earned), sum(t.points_possible)
    FROM scoped_sections s LEFT JOIN teaching_classes t ON t.section_id = s.id
    WHERE $2 = 'Admin' GROUP BY s.id, s.label, s.grade
  ),
  readiness AS (
    SELECT s.id AS section_id, s.label AS section, s.grade, w.eligible, w.ready
    FROM selected_period p
    JOIN warehouse.readiness w ON w.period_id = p.id
    JOIN scoped_sections s ON s.id = w.section_id
    WHERE $2 = 'Admin' AND EXISTS (SELECT 1 FROM latest)
  ),
  components AS (
    SELECT n.component, sum(n.eligible) AS eligible, sum(n.eligible - n.encoded) AS missing
    FROM counts n JOIN teaching_classes c USING (section_id, subject_id)
    GROUP BY n.component
  )
  SELECT
    (SELECT id FROM selected_year) AS "yearId",
    (SELECT id FROM selected_period) AS "periodId",
    (SELECT upcoming FROM selected_period) AS upcoming,
    (SELECT finished_at FROM latest) AS "refreshedAt",
    (SELECT now() - finished_at > interval '26 hours' FROM latest) AS stale,
    ($2 = 'Admin') AS "canSeeReadiness",
    (($3::int IS NULL OR EXISTS (SELECT 1 FROM selected_year))
      AND ($4::int IS NULL OR EXISTS (SELECT 1 FROM selected_period))
      AND (($5::text IS NULL AND $6::int IS NULL) OR EXISTS (SELECT 1 FROM scoped_sections))
      AND ($7::int IS NULL OR EXISTS (SELECT 1 FROM subjects WHERE id = $7))) AS valid,
    ARRAY(SELECT row_to_json(y) FROM years y ORDER BY y.label DESC) AS years,
    ARRAY(SELECT row_to_json(p) FROM periods p ORDER BY p.term_number) AS periods,
    ARRAY(SELECT row_to_json(s) FROM sections s ORDER BY s.grade, s.label) AS sections,
    ARRAY(SELECT row_to_json(s) FROM subjects s ORDER BY s.label) AS subjects,
    ARRAY(SELECT row_to_json(c) FROM completion c ORDER BY c.grade, c.section, c.subject) AS completion,
    ARRAY(SELECT row_to_json(r) FROM readiness r ORDER BY r.grade, r.section) AS readiness,
    ARRAY(SELECT row_to_json(c) FROM components c ORDER BY c.missing DESC, c.component) AS components
`;

export async function getAnalytics(req, res) {
  const { yearId, periodId, grade, sectionId, subjectId, missingOnly } = req.query;
  const { user_id: userId, user_role: role } = req.user;
  if (missingOnly !== undefined && missingOnly !== "true" && missingOnly !== "false") {
    throw new HttpError(400, "Invalid missing-score filter.");
  }
  const { rows: [availability] } = await pool.query(
    "SELECT to_regclass('warehouse.loads') IS NOT NULL AND to_regclass('academic.section_offerings') IS NOT NULL AS ready",
  );
  if (!availability.ready) throw new HttpError(503, "The analytics warehouse is unavailable.");
  const { rows: [{ valid, ...dashboard }] } = await pool.query(dashboardQuery, [
    userId, role, yearId === undefined ? null : positiveId(yearId, "school year"),
    periodId === undefined ? null : positiveId(periodId, "grading period"),
    grade === undefined ? null : requiredText(grade, 20, "grade level"),
    sectionId === undefined ? null : positiveId(sectionId, "section"),
    role === "Admin" || subjectId === undefined ? null : positiveId(subjectId, "subject"),
    role !== "Admin" && missingOnly === "true",
  ]);
  if (!valid) throw new HttpError(404, "These analytics filters are unavailable for your account. Reset the filters to continue.");
  res.json(dashboard);
}
