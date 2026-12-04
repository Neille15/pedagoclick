import { HttpError } from "../http.js";

export const MANILA_CURRENT_DATE_SQL = "(now() AT TIME ZONE 'Asia/Manila')::date";
export const ENROLLMENT_JOINS_SQL = `
  FROM public.enrollments e
  JOIN public.students st USING (student_id, student_number)
  JOIN public.school_years y USING (school_year_id)
  JOIN academic.section_offerings s USING (school_year_id, section_id)
  JOIN academic.grade_levels g USING (grade_level)
  LEFT JOIN academic.roster_exits x USING (enrollment_id)
  LEFT JOIN academic.annual_outcomes a USING (enrollment_id)`;


export async function requireSectionOffering(
  db,
  yearId,
  sectionId,
  { current = false, grade } = {},
) {
  const {
    rows: [row],
  } = await db.query(
    `
    SELECT s.section_id,s.grade_level,g.grade_number,y.year_label
    FROM academic.section_offerings s JOIN public.school_years y USING(school_year_id)
    JOIN academic.grade_levels g USING(grade_level)
    WHERE s.school_year_id=$1 AND s.section_id=$2 AND y.archived_at IS NULL
      AND (NOT $3::bool OR y.is_current) FOR SHARE OF y,s`,
    [yearId, sectionId, current],
  );
  if (!row || (grade && row.grade_number !== grade)) {
    throw new HttpError(
      409,
      "That section is unavailable for the selected year and grade.",
    );
  }
  return row;
}

export async function lockEnrollment(db, enrollmentId, yearId) {
  const {
    rows: [locked],
  } = await db.query(
    "SELECT enrollment_id FROM public.enrollments WHERE enrollment_id=$1 AND school_year_id=$2 FOR UPDATE",
    [enrollmentId, yearId],
  );
  if (!locked)
    throw new HttpError(404, "Enrollment not found in that school year.");
  // Read after the lock so a concurrent exit or grade write is visible.
  const {
    rows: [row],
  } = await db.query(
    `
    SELECT e.*,st.first_name,st.last_name,y.year_label,y.archived_at,g.grade_number,a.outcome,
      x.exit_type,x.ended_on::text AS ended_on,academic.participation_closed(e.enrollment_id) AS closed,
      EXISTS (SELECT FROM public.enrollments n JOIN public.school_years ny USING(school_year_id)
              WHERE n.student_id=e.student_id AND left(ny.year_label,4)>left(y.year_label,4)) AS has_later_enrollment
    ${ENROLLMENT_JOINS_SQL} WHERE e.enrollment_id=$1`,
    [enrollmentId],
  );
  return row;
}

export async function insertEnrollment(db, studentNumber, yearId, sectionId) {
  const {
    rows: [row],
  } = await db.query(
    `INSERT INTO public.enrollments(student_number,school_year_id,section_id)
    VALUES ($1,$2,$3) ON CONFLICT (student_number,school_year_id) DO NOTHING RETURNING enrollment_id`,
    [studentNumber, yearId, sectionId],
  );
  if (!row)
    throw new HttpError(
      409,
      `Student ${studentNumber} is already enrolled in that school year.`,
    );
  return row.enrollment_id;
}
