-- Pass corrected=true for the migrated snapshot and corrected=false for its source.
\set ON_ERROR_STOP on
\if :corrected
CREATE TEMP VIEW preserved_scores AS
SELECT s.score_id,coalesce(a.previous_number,s.student_number) student_number,s.item_id,s.score,s.recorded_at,s.revision
FROM public.student_scores s LEFT JOIN public.students st USING(student_number)
LEFT JOIN academic.student_number_aliases a USING(student_id)
WHERE s.score_id<=:last_original_score;
CREATE TEMP VIEW preserved_enrollments AS
SELECT e.enrollment_id,coalesce(a.previous_number,e.student_number) student_number,e.section_id,e.school_year_id
FROM public.enrollments e LEFT JOIN academic.student_number_aliases a USING(student_id)
WHERE EXISTS (SELECT FROM public.school_years y WHERE y.school_year_id=e.school_year_id AND period_count=4)
 OR e.enrollment_id<=:last_original_enrollment;
\else
CREATE TEMP VIEW preserved_scores AS SELECT score_id,student_number,item_id,score,recorded_at,revision FROM public.student_scores;
CREATE TEMP VIEW preserved_enrollments AS SELECT enrollment_id,student_number,section_id,school_year_id FROM public.enrollments;
\endif
SELECT 'scores',count(*),md5(string_agg(to_jsonb(s)::text,'|' ORDER BY score_id)) FROM preserved_scores s;
SELECT 'enrollments',count(*),md5(string_agg(to_jsonb(e)::text,'|' ORDER BY enrollment_id)) FROM preserved_enrollments e;
SELECT 'accounts',count(*),md5(string_agg(concat_ws('|',user_id,password_hash,user_role,account_status,token_version),'|' ORDER BY user_id)) FROM public.users;
SELECT 'outcomes',count(*),md5(string_agg(to_jsonb(o)::text,'|' ORDER BY enrollment_id)) FROM academic.annual_outcomes o;
