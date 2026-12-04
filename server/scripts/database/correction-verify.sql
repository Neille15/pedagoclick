\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT y.year_label,count(DISTINCT e.section_id) sections,count(*) enrollments
FROM public.enrollments e JOIN public.school_years y USING(school_year_id) GROUP BY 1 ORDER BY 1;
SELECT y.year_label,o.grade_level,o.section_name,count(e.enrollment_id) students
FROM academic.section_offerings o JOIN public.school_years y USING(school_year_id)
LEFT JOIN public.enrollments e USING(school_year_id,section_id)
GROUP BY 1,2,3 ORDER BY 1,2,3;
DO $$ BEGIN
 IF EXISTS (SELECT FROM academic.section_offerings o LEFT JOIN academic.advisories a USING(school_year_id,section_id)
            WHERE a.adviser_user_id IS NULL) THEN RAISE EXCEPTION 'Missing adviser'; END IF;
 IF EXISTS (SELECT FROM public.enrollments e JOIN public.students s USING(student_id)
            WHERE s.entry_year IS NULL OR e.student_number<>s.student_number) THEN RAISE EXCEPTION 'Invalid student identity'; END IF;
 IF EXISTS (SELECT FROM public.student_scores s JOIN public.assessment_items i USING(item_id)
            WHERE s.score<0 OR s.score>i.max_score) THEN RAISE EXCEPTION 'Invalid score'; END IF;
 IF EXISTS (SELECT FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
            WHERE n.nspname IN ('public','academic','warehouse') AND c.contype='f' AND NOT c.convalidated)
 THEN RAISE EXCEPTION 'Unvalidated foreign key'; END IF;
END $$;
ROLLBACK;
