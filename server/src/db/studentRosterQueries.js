import { ENROLLMENT_JOINS_SQL, MANILA_CURRENT_DATE_SQL } from "./studentEnrollments.js";

const ROSTER_SQL = `
  SELECT e.enrollment_id, e.school_year_id, y.year_label, e.section_id, s.section_name,
         s.grade_level, g.grade_number, st.student_number, st.first_name, st.last_name,
         a.outcome, x.exit_type, x.ended_on::text AS effective_on,
         EXISTS (SELECT FROM public.student_scores sc WHERE sc.enrollment_id=e.enrollment_id)
           OR EXISTS (SELECT FROM academic.descriptive_observations d WHERE d.enrollment_id=e.enrollment_id)
           OR EXISTS (SELECT FROM public.score_audit_log l JOIN public.assessment_items i USING(item_id)
                      WHERE l.student_number=e.student_number AND (i.school_year_id,i.section_id)=(e.school_year_id,e.section_id))
           OR EXISTS (SELECT FROM academic.descriptive_observation_audit d WHERE d.enrollment_id=e.enrollment_id)
           AS has_grades,
         EXISTS (SELECT FROM public.enrollments n JOIN public.school_years ny USING(school_year_id)
                 WHERE n.student_id=e.student_id AND left(ny.year_label,4)>left(y.year_label,4)) AS has_later_enrollment
  ${ENROLLMENT_JOINS_SQL}
  WHERE e.school_year_id=$1 AND y.archived_at IS NULL
    AND ($6='year_end' OR NOT academic.participation_closed(e.enrollment_id))`;

const ARCHIVE_SQL = `
  SELECT e.enrollment_id, e.school_year_id, y.year_label, h.section_id, s.section_name, s.grade_level,
         g.grade_number, st.student_number, st.first_name, st.last_name, h.event_type AS exit_type,
         h.effective_on::text, h.event_id::text, h.event_id AS event_order,
         r.effective_on::text AS readmitted_on, ry.year_label AS readmitted_year,
         rs.section_name AS readmitted_section,
         r.event_id IS NULL AND h.event_id=(SELECT max(event_id) FROM academic.roster_events
             WHERE enrollment_id=e.enrollment_id AND event_type<>'readmission')
           AND x.ended_on=h.effective_on AND x.ended_on<=${MANILA_CURRENT_DATE_SQL}
           AND NOT EXISTS (SELECT FROM public.enrollments n JOIN public.school_years ny USING(school_year_id)
                  WHERE n.student_id=e.student_id AND left(ny.year_label,4)>left(y.year_label,4))
           AND NOT EXISTS (SELECT FROM academic.annual_outcomes a WHERE a.enrollment_id=e.enrollment_id AND a.outcome='Completed')
           AS can_readmit
  FROM academic.roster_events h JOIN public.enrollments e USING(enrollment_id)
  JOIN public.students st USING(student_id,student_number)
  JOIN public.school_years y USING(school_year_id)
  JOIN academic.section_offerings s ON (s.school_year_id,s.section_id)=(e.school_year_id,h.section_id)
  JOIN academic.grade_levels g USING(grade_level)
  LEFT JOIN academic.roster_exits x USING(enrollment_id)
  LEFT JOIN academic.roster_events r ON r.source_event_id=h.event_id
  LEFT JOIN public.enrollments re ON re.enrollment_id=r.enrollment_id
  LEFT JOIN public.school_years ry ON ry.school_year_id=re.school_year_id
  LEFT JOIN academic.section_offerings rs ON (rs.school_year_id,rs.section_id)=(re.school_year_id,r.section_id)
  WHERE h.event_type<>'readmission' AND ($1::int IS NULL OR e.school_year_id=$1)
  UNION ALL
  SELECT e.enrollment_id, e.school_year_id, y.year_label, e.section_id, s.section_name, s.grade_level,
         g.grade_number, st.student_number, st.first_name, st.last_name, 'graduated',
         (SELECT max(end_date)::text FROM public.grading_periods p WHERE p.school_year_id=e.school_year_id),
         NULL, NULL, NULL, NULL, NULL, false
  ${ENROLLMENT_JOINS_SQL}
  WHERE a.outcome='Completed' AND g.grade_number=6 AND ($1::int IS NULL OR e.school_year_id=$1)`;

const ROSTER_SEARCH_SQL = `
  ($2::int IS NULL OR grade_number=$2) AND ($3::int IS NULL OR section_id=$3)
  AND ($4='' OR strpos(lower(student_number),lower($4))>0
    OR strpos(lower(first_name || ' ' || last_name),lower($4))>0
    OR strpos(lower(last_name || ' ' || first_name),lower($4))>0)`;

export async function loadRosterOptions(db) {
  const {
    rows: [data],
  } = await db.query(`
    SELECT
      (SELECT school_year_id FROM public.school_years WHERE is_current AND archived_at IS NULL
       ORDER BY year_label DESC LIMIT 1) AS "currentYearId",
      ARRAY(SELECT row_to_json(v) FROM (
        SELECT y.school_year_id, y.year_label, y.archived_at IS NOT NULL AS archived,
               count(p.*)=y.period_count AND bool_and(NOT p.is_open AND p.start_date IS NOT NULL
                 AND p.end_date IS NOT NULL AND p.end_date<${MANILA_CURRENT_DATE_SQL}) AS "yearEndReady"
        FROM public.school_years y LEFT JOIN public.grading_periods p USING(school_year_id)
        GROUP BY y.school_year_id ORDER BY y.year_label DESC
      ) v) AS years,
      ARRAY(SELECT row_to_json(v) FROM (
        SELECT s.school_year_id, s.section_id, s.grade_level, g.grade_number, s.section_name
        FROM academic.section_offerings s JOIN academic.grade_levels g USING(grade_level)
        ORDER BY g.grade_number,s.section_name
      ) v) AS sections`);
  return data;
}

export async function loadLegacyStudentPage(db, page, limit) {
  const visible = `WHERE NOT EXISTS (SELECT FROM public.enrollments e JOIN public.school_years y USING(school_year_id)
     WHERE e.student_number=s.student_number AND to_jsonb(y)->>'archived_at' IS NOT NULL)
     OR EXISTS (SELECT FROM public.enrollments e JOIN public.school_years y USING(school_year_id)
     WHERE e.student_number=s.student_number AND to_jsonb(y)->>'archived_at' IS NULL)`;
  const {
    rows: [result],
  } = await db.query(
    `
    SELECT (SELECT count(*) FROM public.students s ${visible})::int AS total,
      ARRAY(SELECT row_to_json(v) FROM (SELECT student_number, first_name, last_name FROM public.students s
        ${visible} ORDER BY student_number LIMIT $1 OFFSET $2) v) AS data`,
    [limit, (page - 1) * limit],
  );
  return result;
}

export async function loadStudentPage(db, { yearId, grade, sectionId, search, limit, view, exitType, page }) {
  const isArchive = view === "archive";
  const params = [
    yearId,
    grade,
    sectionId,
    search,
    limit,
    isArchive ? exitType : view,
    (page - 1) * limit,
  ];
  const {
    rows: [result],
  } = await db.query(
    `
    WITH candidates AS (${isArchive ? ARCHIVE_SQL : ROSTER_SQL}),
    filtered AS (SELECT * FROM candidates WHERE ${ROSTER_SEARCH_SQL}
      ${isArchive ? "AND ($6::text IS NULL OR exit_type=$6)" : ""})
    SELECT (SELECT count(*) FROM filtered)::int AS total,
      ARRAY(SELECT row_to_json(v) FROM (
        SELECT * FROM filtered
        ORDER BY ${isArchive ? "year_label DESC,effective_on DESC NULLS LAST,event_order DESC NULLS LAST," : ""}
          student_number,enrollment_id LIMIT $5 OFFSET $7
      ) v) AS data`,
    params,
  );
  return result;
}
