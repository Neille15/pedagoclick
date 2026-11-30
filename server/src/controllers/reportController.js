import { pool } from "../db/pool.js";
import { HttpError, positiveId, requiredText } from "../http.js";
import { calculateTermGrade, finalGrade } from "../services/grades.js";

export async function getReportOptions(req, res) {
  const { rows } = await pool.query(
    `SELECT DISTINCT y.school_year_id, y.year_label
     FROM public.sections s JOIN public.enrollments e USING (section_id)
     JOIN public.school_years y USING (school_year_id)
     WHERE s.adviser_user_id = $1 ORDER BY y.year_label DESC`,
    [req.user.user_id],
  );
  res.json(rows);
}

export async function getAdvisoryStudents(req, res) {
  const yearId = positiveId(req.query.yearId, "school year");
  const page = positiveId(req.query.page ?? 1, "page");
  const limit = 25;
  const { rows } = await pool.query(
    `SELECT st.student_number, st.first_name, st.last_name, s.section_name
     FROM public.enrollments e JOIN public.students st USING (student_number)
     JOIN public.sections s USING (section_id)
     WHERE s.adviser_user_id = $1 AND e.school_year_id = $2
     ORDER BY st.student_number LIMIT $3 OFFSET $4`,
    [req.user.user_id, yearId, limit + 1, (page - 1) * limit],
  );
  res.json({ data: rows.slice(0, limit), page, hasNext: rows.length > limit });
}

export async function getReport(req, res) {
  const studentNumber = requiredText(req.params.studentNumber, 15, "student number");
  const yearId = positiveId(req.query.yearId, "school year");
  const { rows: enrollments } = await pool.query(
    `SELECT st.student_number, st.first_name, st.last_name, s.section_name, s.grade_level,
            s.section_id, y.year_label
     FROM public.enrollments e JOIN public.students st USING (student_number)
     JOIN public.sections s USING (section_id) JOIN public.school_years y USING (school_year_id)
     WHERE st.student_number = $1 AND e.school_year_id = $2 AND s.adviser_user_id = $3`,
    [studentNumber, yearId, req.user.user_id],
  );
  const student = enrollments[0];
  if (!student) throw new HttpError(404, "Student not found in your advisory roster for this year.");

  const match = /^(\d{4})\s*[-–]\s*(\d{4})$/.exec(student.year_label);
  const year = Number(match?.[1]);
  if (!(year >= 2026) || Number(match?.[2]) !== year + 1 ||
      !/^grade\s+[456]$/i.test(student.grade_level.trim())) {
    throw new HttpError(409, "This report supports Grades 4–6 from SY 2026–2027 onward.");
  }

  const [gradeData, shares, bands, descriptors] = await Promise.all([
    pool.query(
      `SELECT b.subject_name, b.subject_id, p.term_number, p.is_open,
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
      [studentNumber, student.section_id, yearId],
    ),
    pool.query("SELECT exam_part_code, share_percent FROM public.examination_parts"),
    pool.query("SELECT initial_grade_from, initial_grade_to, transmuted_grade FROM public.transmutation_table"),
    pool.query("SELECT descriptor_name, min_grade, max_grade FROM public.grade_descriptors"),
  ]);

  const grouped = Map.groupBy(gradeData.rows, (row) => row.subject_id);
  const subjects = Array.from(grouped.values(), (rows) => {
    const name = rows[0].subject_name;
    const needsDomains = /\b(?:GMRC|VE|Values Education|Good Manners)\b/i.test(name);
    const terms = [1, 2, 3].map((term) => {
      const all = rows.filter((row) => row.term_number === term);
      if (!all.length || needsDomains) return { initial: null, grade: null, open: false };
      const grade = calculateTermGrade(
        all.filter((row) => row.item_id !== null), all[0], shares.rows, year, bands.rows,
      );
      return { ...grade, open: all[0].is_open };
    });

    // Open terms are previews. Compute a final grade only after all terms close and are complete.
    const final = finalGrade(terms.map((term) => term.open ? null : term.grade));
    const descriptor = final === null ? null : descriptors.rows.find(
      (row) => final >= row.min_grade && final <= row.max_grade,
    )?.descriptor_name ?? null;
    return { name, terms, final, descriptor, needsDomains };
  });

  const complete = subjects.length > 0 && subjects.every((subject) => subject.final !== null);
  const average = complete ? Math.round(subjects.reduce((total, s) => total + s.final, 0) / subjects.length) : null;
  res.json({ student, subjects, average, complete });
}
