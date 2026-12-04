import { pool } from "../db/pool.js";
import { HttpError, positiveId, requiredText } from "../http.js";
import { calculateTermGrade, finalGrade, reportAverages } from "../services/grades.js";

import { hasAcademicCorrection } from "../db/academicSchema.js";

const legacyAdvisory = "JOIN public.sections s USING (section_id)";
const yearlyAdvisory = `JOIN academic.section_offerings s USING (section_id, school_year_id)
                         JOIN academic.advisories a USING (section_id, school_year_id)`;

export async function getReportOptions(req, res) {
  const corrected = await hasAcademicCorrection(pool);
  // The year belongs to the adviser even before its first learner enrolls.
  const scope = corrected
    ? "FROM academic.advisories a JOIN public.school_years y USING (school_year_id)"
    : `FROM public.enrollments e ${legacyAdvisory} JOIN public.school_years y USING (school_year_id)`;
  const { rows } = await pool.query(
    `SELECT DISTINCT y.school_year_id, y.year_label
     ${scope}
     WHERE to_jsonb(y)->>'archived_at' IS NULL AND ${corrected ? "a" : "s"}.adviser_user_id = $1 ORDER BY y.year_label DESC`,
    [req.user.user_id],
  );
  res.json(rows);
}

export async function getAdvisoryStudents(req, res) {
  const yearId = positiveId(req.query.yearId, "school year");
  const page = positiveId(req.query.page ?? 1, "page");
  const search = req.query.search === undefined ? null : requiredText(req.query.search, 120, "learner search");
  const limit = search === null ? 25 : 8;
  const corrected = await hasAcademicCorrection(pool);
  const { rows } = await pool.query(
    `SELECT st.student_number, st.first_name, st.last_name, s.section_name
     FROM public.enrollments e JOIN public.students st USING (student_number)
     ${corrected ? yearlyAdvisory : legacyAdvisory}
     JOIN public.school_years y USING (school_year_id)
     WHERE to_jsonb(y)->>'archived_at' IS NULL AND ${corrected ? "a" : "s"}.adviser_user_id = $1 AND e.school_year_id = $2
       AND ($5::text IS NULL OR strpos(lower(st.student_number), lower($5)) > 0
         OR strpos(lower(st.first_name || ' ' || st.last_name), lower($5)) > 0
         OR strpos(lower(st.last_name || ' ' || st.first_name), lower($5)) > 0)
     ORDER BY st.student_number LIMIT $3 OFFSET $4`,
    [req.user.user_id, yearId, limit + 1, (page - 1) * limit, search],
  );
  res.json({ data: rows.slice(0, limit), page, hasNext: rows.length > limit });
}

export async function getReport(req, res) {
  const studentNumber = requiredText(req.params.studentNumber, 15, "student number");
  const yearId = positiveId(req.query.yearId, "school year");
  const corrected = await hasAcademicCorrection(pool);
  const { rows: enrollments } = await pool.query(
    `SELECT st.student_number, st.first_name, st.last_name, s.section_name, s.grade_level,
            s.section_id, y.year_label, coalesce((to_jsonb(y)->>'period_count')::int, 3) AS period_count
     FROM public.enrollments e JOIN public.students st USING (student_number)
     ${corrected ? yearlyAdvisory : legacyAdvisory} JOIN public.school_years y USING (school_year_id)
     WHERE to_jsonb(y)->>'archived_at' IS NULL AND e.school_year_id = $2 AND ${corrected ? "a" : "s"}.adviser_user_id = $3
       AND (st.student_number = $1 ${corrected ?
         "OR st.student_id = (SELECT student_id FROM academic.student_number_aliases WHERE previous_number = $1)" : ""})
     ORDER BY (st.student_number = $1) DESC LIMIT 1`,
    [studentNumber, yearId, req.user.user_id],
  );
  const student = enrollments[0];
  if (!student) throw new HttpError(404, "Student not found in your advisory roster for this year.");

  if (corrected) {
    const publishedSubjects = await loadPublishedSubjects(pool, student, yearId);
    if (publishedSubjects) {
      return res.json({ student, subjects: publishedSubjects, ...reportAverages(publishedSubjects) });
    }
  }

  const match = /^(\d{4})\s*[-–]\s*(\d{4})$/.exec(student.year_label);
  const year = Number(match?.[1]);
  if (!(year >= 2026) || Number(match?.[2]) !== year + 1 ||
      !/^grade\s+[456]$/i.test(student.grade_level.trim())) {
    throw new HttpError(409, "This report supports Grades 4–6 from SY 2026–2027 onward.");
  }

  const [gradeData, shares, bands, descriptors] = await Promise.all([
    pool.query(
      `SELECT b.subject_name, b.subject_id, p.term_number, p.is_open,
              coalesce(p.start_date > (now() AT TIME ZONE 'Asia/Manila')::date, false) AS upcoming,
              g.written_work_weight, g.performance_task_weight, g.examination_weight,
              i.item_id, i.component_code, i.exam_part_code, i.max_score, ss.score
       FROM public.class_assignments a
       JOIN public.subjects b USING (subject_id)
       JOIN public.subject_groups g USING (subject_group_id)
       JOIN public.grading_periods p ON p.school_year_id = a.school_year_id
       LEFT JOIN public.assessment_items i ON i.assignment_id = a.assignment_id
         AND i.grading_period_id = p.grading_period_id
       LEFT JOIN public.student_scores ss ON ss.item_id = i.item_id AND ss.student_number = $1
       WHERE a.section_id = $2 AND a.school_year_id = $3
       ORDER BY b.subject_name, p.term_number, i.item_order`,
      [student.student_number, student.section_id, yearId],
    ),
    pool.query("SELECT exam_part_code, share_percent FROM public.examination_parts"),
    pool.query("SELECT initial_grade_from, initial_grade_to, transmuted_grade FROM public.transmutation_table"),
    pool.query("SELECT descriptor_name, min_grade, max_grade FROM public.grade_descriptors"),
  ]);

  const subjects = buildLegacySubjects(gradeData.rows, shares.rows, bands.rows, descriptors.rows, year);
  res.json({ student, subjects, ...reportAverages(subjects) });
}


// A corrected schema can exist before the published reporting view is installed.
async function loadPublishedSubjects(db, student, yearId) {
  const { rows: [policy] } = await db.query(
    "SELECT to_regclass('academic.reporting_period_results') IS NOT NULL AS installed",
  );
  if (!policy.installed) return null;
  const { rows } = await db.query(
    `SELECT r.reporting_area, r.grade, r.descriptor, p.term_number, y.period_count,
            p.is_open, coalesce(p.start_date > (now() AT TIME ZONE 'Asia/Manila')::date, false) AS upcoming,
            (p.end_date >= (now() AT TIME ZONE 'Asia/Manila')::date
              OR (p.term_number = 3 AND y.is_current AND y.period_count = 3
                AND r.grade IS NULL AND r.descriptor IS NULL)) AS pending
     FROM academic.reporting_period_results r
     JOIN public.grading_periods p USING(grading_period_id,school_year_id)
     JOIN public.school_years y USING(school_year_id)
     WHERE r.student_number=$1 AND r.school_year_id=$2 AND r.section_id=$3
     ORDER BY r.reporting_area,p.term_number`,
    [student.student_number, yearId, student.section_id],
  );
  const groups = Map.groupBy(rows, (row) => row.reporting_area);
  return Array.from(groups, ([name, periods]) => {
    const terms = periods.map((p) => ({
      initial: null, grade: p.grade, open: p.is_open, descriptor: p.descriptor, termNumber: p.term_number, upcoming: p.upcoming,
      pending: p.grade === null && p.descriptor === null && Boolean(p.pending),
    }));
    const finalized = terms.length === periods[0].period_count &&
      terms.every((p) => !p.open && !p.pending && !p.upcoming && p.grade !== null);
    const final = finalized ? Math.round(terms.reduce((sum, p) => sum + p.grade, 0) / terms.length) : null;
    return { name, terms, final, descriptor: null, needsDomains: false };
  });
}

function buildLegacySubjects(assessmentRows, examShares, transmutationBands, gradeDescriptors, year) {
  const grouped = Map.groupBy(assessmentRows, (row) => row.subject_id);
  return Array.from(grouped.values(), (rows) => {
    const name = rows[0].subject_name;
    const needsDomains = /\b(?:GMRC|VE|Values Education|Good Manners)\b/i.test(name);
    const terms = [1, 2, 3].map((term) => {
      const all = rows.filter((row) => row.term_number === term);
      if (!all.length || needsDomains) return { initial: null, grade: null, open: false, termNumber: term };
      const grade = calculateTermGrade(
        all.filter((row) => row.item_id !== null), all[0], examShares, year, transmutationBands,
      );
      return { ...grade, termNumber: term, open: all[0].is_open, upcoming: all[0].upcoming };
    });

    // Open terms are previews. Compute a final grade only after all terms close and are complete.
    const final = finalGrade(terms.map((term) => term.open || term.upcoming ? null : term.grade));
    const descriptor = final === null ? null : gradeDescriptors.find(
      (row) => final >= row.min_grade && final <= row.max_grade,
    )?.descriptor_name ?? null;
    return { name, terms, final, descriptor, needsDomains };
  });
}
