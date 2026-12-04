import { pool } from "../db/pool.js";
import { transaction } from "../db/transaction.js";
import { HttpError, positiveId } from "../http.js";

const scoreChartsQuery = `
  , latest_load AS (
    SELECT finished_at FROM warehouse.loads ORDER BY finished_at DESC, run_id DESC LIMIT 1
  ),
  assessment_counts AS (
    SELECT s.id AS section_id, s.label AS section, s.grade, c.reporting_area, a.component,
           count(*) AS eligible,
           count(*) FILTER (WHERE f.score IS NOT NULL OR to_jsonb(f)->>'observation_level' IS NOT NULL) AS encoded,
           sum(f.score) AS points_earned, sum(f.max_score) FILTER (WHERE f.score IS NOT NULL) AS points_possible
    FROM selected_period p
    JOIN warehouse.opportunities f ON f.period_id = p.id
    JOIN selected_sections s ON s.id = f.section_id
    JOIN academic.curriculum c ON (c.school_year_id, c.grade_level, c.subject_id) = (s.school_year_id, s.grade, f.subject_id)
    JOIN warehouse.assessments a USING (item_id)
    WHERE EXISTS (SELECT 1 FROM latest_load)
    GROUP BY s.id, s.label, s.grade, c.reporting_area, a.component
  ),
  score_completion AS (
    SELECT section_id, section, grade, reporting_area, sum(eligible) AS eligible, sum(encoded) AS encoded,
           sum(points_earned) AS points_earned, sum(points_possible) AS points_possible
    FROM assessment_counts GROUP BY section_id, section, grade, reporting_area
  ),
  score_components AS (
    SELECT reporting_area, component, sum(eligible) AS eligible, sum(eligible - encoded) AS missing
    FROM assessment_counts GROUP BY reporting_area, component
  )
`;

const scoreChartsResult = `
  json_build_object(
    'refreshedAt', (SELECT finished_at FROM latest_load),
    'stale', (SELECT now() - finished_at > interval '26 hours' FROM latest_load),
    'completion', ARRAY(SELECT row_to_json(c) FROM score_completion c ORDER BY c.grade, c.section, c.reporting_area),
    'components', ARRAY(SELECT row_to_json(c) FROM score_components c ORDER BY c.reporting_area, c.component)
  )
`;

const pendingGradesQuery = `
  , results AS (
    SELECT r.school_year_id, r.section_id, r.student_number, r.reporting_area,
           bool_and(r.grade IS NOT NULL OR r.descriptor IS NOT NULL) AS ready
    FROM selected_sections s CROSS JOIN selected_period p
    CROSS JOIN LATERAL (
      SELECT school_year_id, section_id, student_number, reporting_area, grade, descriptor
      FROM academic.reporting_period_results
      WHERE school_year_id = s.school_year_id AND section_id = s.id AND grading_period_id = p.id
      -- Keep filters inside the reporting view instead of flattening this join.
      OFFSET 0
    ) r
    GROUP BY r.school_year_id, r.section_id, r.student_number, r.reporting_area
  ),
  pending_grades AS (
    SELECT a.section_id, a.section, a.grade, a.reporting_area, count(*) AS total,
           count(*) FILTER (WHERE r.ready) AS ready,
           count(*) FILTER (WHERE r.ready IS NOT TRUE) AS pending
    FROM areas a
    JOIN public.enrollments e USING (school_year_id, section_id)
    LEFT JOIN results r USING (school_year_id, section_id, student_number, reporting_area)
    WHERE EXISTS (SELECT 1 FROM selected_period)
    GROUP BY a.section_id, a.section, a.grade, a.reporting_area
    HAVING count(*) FILTER (WHERE r.ready IS NOT TRUE) > 0
  )
`;

function dashboardQuery({ includeSummary, includePending, hasWarehouse }) {
  const summary = `
    ${hasWarehouse ? scoreChartsResult : "NULL"} AS "scoreCharts",
    (SELECT upcoming FROM selected_period) AS upcoming,
    EXISTS (SELECT 1 FROM selected_sections s JOIN public.enrollments e
      ON (e.school_year_id, e.section_id) = (s.school_year_id, s.id)) AS "hasLearners",
    EXISTS (SELECT 1 FROM areas) AS "hasCurriculum",
    ARRAY(SELECT row_to_json(y) FROM years y ORDER BY y.label DESC) AS years,
    ARRAY(SELECT row_to_json(p) FROM periods p ORDER BY p.term_number) AS periods,
    ARRAY(SELECT row_to_json(s) FROM sections s ORDER BY s.grade, s.label) AS sections,
    ARRAY(SELECT DISTINCT reporting_area FROM areas ORDER BY reporting_area) AS subjects
  `;
  const pending = "ARRAY(SELECT row_to_json(g) FROM pending_grades g ORDER BY g.grade, g.section, g.pending DESC, g.reporting_area) AS pending";
  return `
  WITH offerings AS (
    SELECT s.school_year_id, s.section_id AS id, s.section_name AS label, s.grade_level AS grade
    FROM academic.advisories a
    JOIN academic.section_offerings s USING (school_year_id, section_id)
    WHERE a.adviser_user_id = $1
  ),
  years AS (
    SELECT school_year_id AS id, year_label AS label, is_current
    FROM public.school_years y WHERE to_jsonb(y)->>'archived_at' IS NULL AND EXISTS (SELECT 1 FROM offerings WHERE school_year_id = y.school_year_id)
  ),
  selected_year AS (
    SELECT id FROM years WHERE $2::int IS NULL OR id = $2
    ORDER BY is_current DESC, label DESC, id DESC LIMIT 1
  ),
  periods AS (
    SELECT grading_period_id AS id, term_name AS label, term_number, is_open,
           start_date > (now() AT TIME ZONE 'Asia/Manila')::date AS upcoming
    FROM public.grading_periods JOIN selected_year y ON y.id = school_year_id
  ),
  selected_period AS (
    SELECT id, upcoming FROM periods WHERE $3::int IS NULL OR id = $3
    ORDER BY is_open DESC, term_number, id LIMIT 1
  ),
  sections AS (
    SELECT o.* FROM offerings o JOIN selected_year y ON y.id = o.school_year_id
  ),
  selected_sections AS (
    SELECT * FROM sections WHERE $4::int IS NULL OR id = $4
  ),
  areas AS (
    SELECT DISTINCT s.id AS section_id, s.school_year_id, s.label AS section, s.grade, c.reporting_area
    FROM selected_sections s JOIN academic.curriculum c
      ON (c.school_year_id, c.grade_level) = (s.school_year_id, s.grade)
  )
  ${hasWarehouse ? scoreChartsQuery : ""}
  ${includePending ? pendingGradesQuery : ""}
  SELECT (SELECT id FROM selected_year) AS "yearId", (SELECT id FROM selected_period) AS "periodId",
    (($2::int IS NULL OR EXISTS (SELECT 1 FROM selected_year))
      AND ($3::int IS NULL OR EXISTS (SELECT 1 FROM selected_period))
      AND ($4::int IS NULL OR EXISTS (SELECT 1 FROM selected_sections))) AS valid
    ${includeSummary ? `, ${summary}` : ""}
    ${includePending ? `, ${pending}` : ""}
  `;
}

export async function getAdvisoryAnalytics(req, res) {
  const { yearId, periodId, sectionId, view } = req.query;
  if (view !== undefined && view !== "summary" && view !== "pending") {
    throw new HttpError(400, "Invalid advisory dashboard view.");
  }
  const includeSummary = view !== "pending";
  const includePending = view !== "summary";
  const filters = [
    req.user.user_id, yearId === undefined ? null : positiveId(yearId, "school year"),
    periodId === undefined ? null : positiveId(periodId, "grading period"),
    sectionId === undefined ? null : positiveId(sectionId, "section"),
  ];
  const { rows: [availability] } = await pool.query(
    `SELECT to_regclass('academic.advisories') IS NOT NULL
        AND to_regclass('academic.section_offerings') IS NOT NULL
        AND to_regclass('academic.curriculum') IS NOT NULL AS scope,
      to_regclass('academic.reporting_period_results') IS NOT NULL AS ready,
      to_regclass('warehouse.loads') IS NOT NULL AND to_regclass('warehouse.opportunities') IS NOT NULL
        AND to_regclass('warehouse.assessments') IS NOT NULL AS warehouse`,
  );
  if (!availability.scope) throw new HttpError(503, "Advisory analytics is unavailable.");
  if (includePending && !availability.ready) throw new HttpError(503, "Live advisory reporting is unavailable.");
  const sql = dashboardQuery({ includeSummary, includePending, hasWarehouse: includeSummary && availability.warehouse });
  const result = includePending ? await transaction(async (db) => {
    await db.query("SET TRANSACTION READ ONLY");
    await db.query("SET LOCAL jit = off");
    return db.query(sql, filters);
  }) : await pool.query(sql, filters);
  const [{ valid, ...dashboard }] = result.rows;
  if (!valid) throw new HttpError(404, "These advisory filters are unavailable for your account.");
  res.json(dashboard);
}
