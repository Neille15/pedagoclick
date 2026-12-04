import { pool } from "../db/pool.js";
import { hasAcademicCorrection, hasStudentManagement } from "../db/academicSchema.js";
import { HttpError, positiveId } from "../http.js";

const calendarQuery = `
  WITH visible_years AS (
    SELECT y.school_year_id AS id, y.year_label AS label, y.is_current, EXISTS (
      SELECT 1 FROM public.class_assignments ca
      WHERE ca.school_year_id=y.school_year_id AND ca.teacher_user_id=$1
    ) AS teaches
    FROM public.school_years y
    WHERE to_jsonb(y)->>'archived_at' IS NULL AND ($2::boolean OR EXISTS (
      SELECT 1 FROM public.class_assignments ca
      WHERE ca.school_year_id=y.school_year_id AND ca.teacher_user_id=$1
    ) %ADVISORY%)
  )
  SELECT ARRAY(SELECT row_to_json(y) FROM visible_years y ORDER BY y.is_current DESC, y.label DESC) AS years,
    ARRAY(SELECT row_to_json(p) FROM (
      SELECT gp.grading_period_id AS id, y.id AS "yearId", gp.term_name AS label, gp.is_open AS open
      FROM public.grading_periods gp JOIN visible_years y ON y.id=gp.school_year_id
      ORDER BY y.is_current DESC, y.label DESC, gp.term_number
    ) p) AS periods
`;

const advisoryYears = `OR EXISTS (SELECT 1 FROM academic.advisories a
  WHERE a.school_year_id=y.school_year_id AND a.adviser_user_id=$1)`;

async function teachingOverview(userId, yearId, periodId, corrected) {
  if (!yearId || !periodId) return [];
  const managed = await hasStudentManagement(pool);
  const { rows } = await pool.query(`
    WITH assignments AS (
      SELECT ca.assignment_id AS id, ca.section_id, ca.school_year_id,
             s.section_name AS section, s.grade_level AS grade, sub.subject_name AS subject
      FROM public.class_assignments ca
      JOIN ${corrected ? "academic.section_offerings s USING (school_year_id, section_id)" : "public.sections s USING (section_id)"}
      JOIN public.subjects sub USING (subject_id)
      WHERE ca.teacher_user_id=$1 AND ca.school_year_id=$2
    )
    SELECT a.id, a.section_id AS "sectionId", a.section, a.grade, a.subject,
      coalesce((SELECT json_agg(row_to_json(i) ORDER BY i.position, i.id) FROM (
        SELECT item.item_id AS id, item.item_name AS name, item.item_order AS position,
          item.component_code, item.exam_part_code,
          count(e.student_number)::int AS total,
          count(*) FILTER (WHERE sc.score IS NOT NULL ${corrected ? "OR d.level IS NOT NULL" : ""})::int AS entered
        FROM public.assessment_items item
        LEFT JOIN public.enrollments e ON (e.school_year_id, e.section_id)=(a.school_year_id,a.section_id)
          ${managed ? "AND NOT academic.participation_closed(e.enrollment_id)" : ""}
        LEFT JOIN public.student_scores sc ON (sc.item_id,sc.student_number)=(item.item_id,e.student_number)
        ${corrected ? "LEFT JOIN academic.descriptive_observations d ON (d.item_id,d.student_number)=(item.item_id,e.student_number)" : ""}
        WHERE item.assignment_id=a.id AND item.grading_period_id=$3
        GROUP BY item.item_id
      ) i), '[]'::json) AS assessments
    FROM assignments a ORDER BY a.grade,a.section,a.subject,a.id
  `, [userId, yearId, periodId]);
  return rows;
}

export async function getWorkspace(req, res) {
  const { yearId: requestedYear, periodId: requestedPeriod } = req.query;
  const userId = req.user.user_id;
  const role = req.user.user_role;
  const admin = role === "Admin";
  const corrected = !admin && await hasAcademicCorrection(pool);
  const { rows: [calendar] } = await pool.query(
    calendarQuery.replace("%ADVISORY%", corrected && role === "Adviser" ? advisoryYears : ""), [userId, admin],
  );
  const year = requestedYear === undefined ? calendar.years[0]
    : calendar.years.find((row) => row.id === positiveId(requestedYear, "school year"));
  if (requestedYear !== undefined && !year) throw new HttpError(404, "This school year is unavailable in your workspace.");
  const periods = calendar.periods.filter((period) => period.yearId === year?.id);
  const period = requestedPeriod === undefined ? periods.find((row) => row.open) ?? periods[0]
    : periods.find((row) => row.id === positiveId(requestedPeriod, "grading period"));
  if (requestedPeriod !== undefined && !period) throw new HttpError(404, "This grading period is unavailable for the selected year.");
  const context = { ...calendar, yearId: year?.id ?? null, periodId: period?.id ?? null };
  if (!admin) {
    const classes = await teachingOverview(userId, context.yearId, context.periodId, corrected);
    return res.json({ ...context, classes });
  }
  const { rows: [overview] } = await pool.query(`
    SELECT (SELECT count(*)::int FROM public.users WHERE account_status='Active') AS "activeAccounts",
           (SELECT count(*)::int FROM public.users WHERE account_status='Locked') AS "lockedAccounts",
           (SELECT count(*)::int FROM public.class_assignments WHERE school_year_id=$1) AS assignments,
           ARRAY(SELECT row_to_json(event) FROM (
             SELECT a.audit_id, a.action, a.target, a.created_at, u.username
             FROM public.admin_audit_log a JOIN public.users u ON u.user_id=a.actor_user_id
             ORDER BY a.audit_id DESC LIMIT 3
           ) event) AS activity
  `, [context.yearId]);
  res.json({ ...context, ...overview });
}
