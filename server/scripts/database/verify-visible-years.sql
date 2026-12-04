\set ON_ERROR_STOP on
DO $$
DECLARE current_year integer; prior_year integer;
 term2_demo boolean := EXISTS (
  SELECT FROM public.schema_migrations WHERE version='024-term2-demo-completion'
 );
BEGIN
 SELECT school_year_id INTO STRICT current_year FROM public.school_years WHERE year_label='2026-2027';
 SELECT school_year_id INTO STRICT prior_year FROM public.school_years WHERE year_label='2025-2026';
 IF (SELECT array_agg(year_label::text ORDER BY year_label) FROM public.school_years WHERE archived_at IS NULL)
      IS DISTINCT FROM ARRAY['2025-2026','2026-2027']
    OR NOT EXISTS(SELECT FROM public.school_years WHERE year_label='2024-2025' AND archived_at IS NOT NULL)
    OR (SELECT array_agg(is_open ORDER BY term_number) FROM public.grading_periods WHERE school_year_id=current_year)
      IS DISTINCT FROM ARRAY[false,true,false]
 THEN RAISE EXCEPTION 'Unexpected school-year visibility or period status'; END IF;

 IF (SELECT count(*) FROM academic.section_offerings WHERE school_year_id=prior_year
      AND grade_level IN ('Grade 3','Grade 4','Grade 5','Grade 6'))<>12
   OR EXISTS(
    SELECT FROM academic.section_offerings o
    LEFT JOIN academic.section_offerings c ON (c.school_year_id,c.grade_level,c.section_name)=(current_year,o.grade_level,o.section_name)
    LEFT JOIN academic.advisories a ON (a.school_year_id,a.section_id)=(o.school_year_id,o.section_id)
    LEFT JOIN academic.advisories b ON (b.school_year_id,b.section_id)=(c.school_year_id,c.section_id)
    WHERE o.school_year_id=prior_year AND o.grade_level IN ('Grade 3','Grade 4','Grade 5','Grade 6')
      AND (a.adviser_user_id IS NULL OR a.adviser_user_id IS DISTINCT FROM b.adviser_user_id)
   ) OR EXISTS(
    SELECT FROM public.class_assignments a JOIN academic.curriculum p USING(school_year_id,grade_level,subject_id)
    JOIN academic.section_offerings o USING(school_year_id,section_id)
    WHERE a.school_year_id=prior_year AND a.grade_level IN ('Grade 3','Grade 4','Grade 5','Grade 6')
      AND NOT EXISTS(
       SELECT FROM academic.section_offerings n
       JOIN public.class_assignments b USING(school_year_id,section_id)
       JOIN academic.curriculum c ON (c.school_year_id,c.grade_level,c.subject_id)=(b.school_year_id,b.grade_level,b.subject_id)
       WHERE (n.school_year_id,n.grade_level,n.section_name)=(current_year,o.grade_level,o.section_name)
         AND b.teacher_user_id=a.teacher_user_id
         AND c.reporting_area=CASE WHEN a.grade_level='Grade 6' AND p.reporting_area='EsP' THEN 'GMRC' ELSE p.reporting_area END
      )
   ) THEN RAISE EXCEPTION 'Staffing does not match across years'; END IF;

 IF EXISTS (
   SELECT FROM academic.opportunities o JOIN public.class_assignments a USING (assignment_id)
   JOIN academic.curriculum c ON (c.school_year_id,c.grade_level,c.subject_id)=(a.school_year_id,a.grade_level,a.subject_id)
   JOIN public.grading_periods p ON p.grading_period_id=o.grading_period_id
   LEFT JOIN academic.descriptive_observations d ON (d.student_number,d.item_id)=(o.student_number,o.item_id)
   WHERE o.school_year_id=current_year
    AND CASE WHEN p.term_number=3 THEN o.score IS NOT NULL OR d.level IS NOT NULL
             WHEN c.result_kind='descriptive' THEN
               (d.level IS NULL AND (p.term_number=1 OR NOT term2_demo)) OR o.score IS NOT NULL
             WHEN c.result_kind='term' THEN
               (o.score IS NULL AND (p.term_number=1 OR NOT term2_demo))
               OR o.score<0 OR o.score>o.max_score OR d.level IS NOT NULL
             ELSE true END
 ) THEN RAISE EXCEPTION 'Missing, out-of-range, or unexpected raw results'; END IF;

 IF EXISTS (
  SELECT FROM public.enrollments e JOIN academic.section_offerings o USING (school_year_id,section_id)
  JOIN (SELECT DISTINCT school_year_id,grade_level,reporting_area FROM academic.curriculum) c
    ON (c.school_year_id,c.grade_level)=(o.school_year_id,o.grade_level)
  JOIN public.grading_periods p ON p.school_year_id=e.school_year_id
  LEFT JOIN academic.reporting_period_results r
    ON (r.student_number,r.school_year_id,r.section_id,r.reporting_area,r.grading_period_id)=
       (e.student_number,e.school_year_id,e.section_id,c.reporting_area,p.grading_period_id)
  WHERE e.school_year_id=current_year
    AND (r.student_number IS NULL OR ((p.term_number<>2 OR NOT term2_demo)
      AND (p.term_number=3) IS DISTINCT FROM (r.grade IS NULL AND r.descriptor IS NULL)))
 ) THEN RAISE EXCEPTION 'Unexpected report readiness'; END IF;
END $$;

SELECT a.grade_level,p.term_number,count(*) AS expected,count(o.score) AS numeric,
 count(d.level) AS descriptive
FROM academic.opportunities o JOIN public.grading_periods p ON p.grading_period_id=o.grading_period_id
JOIN public.school_years y ON y.school_year_id=o.school_year_id
JOIN public.class_assignments a USING (assignment_id)
LEFT JOIN academic.descriptive_observations d ON (d.student_number,d.item_id)=(o.student_number,o.item_id)
WHERE y.year_label='2026-2027'
GROUP BY a.grade_level,p.term_number ORDER BY 1,2;
