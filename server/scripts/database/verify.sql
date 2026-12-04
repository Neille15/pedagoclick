\set ON_ERROR_STOP on
SELECT current_database(),year_label,count(*) enrollments,count(DISTINCT student_number) learners
 FROM public.enrollments JOIN public.school_years USING(school_year_id) GROUP BY 2 ORDER BY 2;
SELECT year_label,outcome,count(*) FROM academic.annual_outcomes JOIN public.enrollments USING(enrollment_id)
 JOIN public.school_years USING(school_year_id) GROUP BY 1,2 ORDER BY 1,2;
SELECT count(*) cohort_scores FROM public.student_scores WHERE student_number LIKE 'PC24-%';
DO $$BEGIN
 IF EXISTS(SELECT FROM public.student_scores s JOIN public.assessment_items i USING(item_id) JOIN public.class_assignments a USING(assignment_id)
 LEFT JOIN public.enrollments e ON (e.school_year_id,e.section_id,e.student_number)=(a.school_year_id,a.section_id,s.student_number)
 WHERE e.enrollment_id IS NULL OR s.score>i.max_score OR s.score<0) THEN RAISE EXCEPTION 'Invalid scores'; END IF;
 IF EXISTS(SELECT FROM public.assessment_items i JOIN public.grading_periods p USING(grading_period_id) JOIN public.class_assignments a USING(assignment_id)
 WHERE p.school_year_id<>a.school_year_id) THEN RAISE EXCEPTION 'Mismatched years'; END IF;
 IF academic.transmute_2015(60)<>75 OR academic.transmute_2015(98.40)<>99 OR academic.transmute_2015(100)<>100 THEN RAISE EXCEPTION 'Grade boundary mismatch'; END IF;
END $$;
