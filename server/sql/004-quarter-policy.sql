BEGIN;
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='004-quarter-policy') AS migrate \gset
\if :migrate
INSERT INTO public.school_years(year_label,period_count) VALUES('2024-2025',4),('2025-2026',4);
INSERT INTO public.grading_periods(school_year_id,period_count,term_number,term_name)
 SELECT school_year_id,4,n,'Quarter '||n FROM public.school_years CROSS JOIN generate_series(1,4) n
 WHERE year_label IN ('2024-2025','2025-2026');
-- Separate entries for each scored MAPEH component; reporting_area combines them.
CREATE TEMP TABLE course ON COMMIT DROP AS
WITH grades AS (
 SELECT y.school_year_id,y.year_label,g, (g IN (1,4) OR (y.year_label='2025-2026' AND g IN (2,3,5))) revised
 FROM public.school_years y CROSS JOIN generate_series(1,6) g WHERE y.period_count=4
), areas AS (
 SELECT *,unnest(CASE
 WHEN g=1 THEN ARRAY['Language','Reading and Literacy','Mathematics','Makabansa','GMRC']
 WHEN revised AND g=2 THEN ARRAY['English','Filipino','Mathematics','Makabansa','GMRC']
 WHEN revised AND g=3 THEN ARRAY['English','Filipino','Mathematics','Science','Makabansa','GMRC']
 WHEN g<=3 THEN ARRAY['English','Filipino','Mathematics','Araling Panlipunan','EsP','Music','Arts','PE','Health'] ||
   CASE WHEN g=3 THEN ARRAY['Science'] ELSE ARRAY[]::text[] END
 ELSE ARRAY['English','Filipino','Mathematics','Science','Araling Panlipunan','EPP'] ||
 CASE WHEN revised THEN ARRAY['GMRC','Music and Arts','PE and Health'] ELSE ARRAY['EsP','Music','Arts','PE','Health'] END END) subject FROM grades
)
SELECT *,subject IN ('Music','Arts','PE','Health','Music and Arts','PE and Health') mapeh,
 CASE WHEN subject IN ('Mathematics','Science') THEN 40 WHEN subject IN ('EPP','Music','Arts','PE','Health','Music and Arts','PE and Health') THEN 20 ELSE 30 END ww
 FROM areas;
INSERT INTO public.subject_groups(group_name,written_work_weight,performance_task_weight,examination_weight)
 SELECT DISTINCT 'Quarter policy WW '||ww,ww,80-ww,20 FROM course;
INSERT INTO public.subjects(subject_name,subject_group_id)
 SELECT DISTINCT c.subject,g.subject_group_id FROM course c JOIN public.subject_groups g ON g.group_name='Quarter policy WW '||c.ww
 ON CONFLICT(subject_name) DO NOTHING;
INSERT INTO academic.curriculum
 SELECT c.school_year_id,'Grade '||c.g,s.subject_id,CASE WHEN mapeh THEN 'MAPEH' ELSE subject END,ww,80-ww,20
 FROM course c JOIN public.subjects s ON s.subject_name=c.subject;
INSERT INTO public.schema_migrations(version) VALUES('004-quarter-policy');
\endif
COMMIT;
