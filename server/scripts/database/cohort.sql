\set ON_ERROR_STOP on
BEGIN;
SET LOCAL jit=off;
SELECT pg_advisory_xact_lock(1608125);
DO $$BEGIN IF current_database()<>'pedagoclick_test' THEN RAISE EXCEPTION 'Test database only'; END IF; END $$;
CREATE TABLE IF NOT EXISTS academic.fixture_runs(
 fixture text PRIMARY KEY, seed integer NOT NULL, loaded_at timestamptz NOT NULL DEFAULT now()
);
SELECT NOT EXISTS(SELECT FROM academic.fixture_runs WHERE fixture='school-2024-v1') AS load \gset
\if :load
DO $$BEGIN
 IF EXISTS(SELECT FROM public.students WHERE student_number LIKE 'PC24-%')
 OR EXISTS(SELECT FROM public.users WHERE username LIKE 'pc24-%')
 OR EXISTS(SELECT FROM public.sections WHERE section_name LIKE 'PC24-%')
 OR EXISTS(SELECT FROM public.enrollments JOIN public.school_years USING(school_year_id) WHERE year_label IN('2024-2025','2025-2026'))
 THEN RAISE EXCEPTION 'Cohort namespace or historical enrollment collision'; END IF;
END $$;
CREATE TEMP TABLE staff ON COMMIT DROP AS SELECT n, 'pc24-'||lpad(n::text,2,'0') username FROM generate_series(1,26) n;
INSERT INTO public.users(username,password_hash,full_name,user_role,job_title,account_status)
 SELECT username,'!synthetic-no-login','Demo Educator '||n,
 CASE WHEN n<=2 THEN 'Admin' WHEN n<=20 THEN 'Adviser' ELSE 'SubjectTeacher' END,
 CASE WHEN n<=2 THEN 'School administrator' ELSE 'Classroom teacher' END,'Active' FROM staff ORDER BY n;
INSERT INTO public.sections(grade_level,section_name)
 SELECT 'Grade '||g,'PC24-'||s FROM generate_series(1,6) g CROSS JOIN unnest(ARRAY['Ilang-Ilang','Rosal','Sampaguita']) s;
INSERT INTO public.students(student_number,first_name,last_name)
 SELECT 'PC24-'||lpad(n::text,4,'0'),
 (ARRAY['Amihan','Bituin','Dalisay','Hiraya','Isagani','Ligaya','Mayumi','Tala'])[(n%8)+1],
 'Demo-'||(ARRAY['Agila','Bughaw','Dahon','Ilog','Luntian','Sinag','Ulap'])[(n%7)+1]
 FROM generate_series(1,642) n;
CREATE TEMP TABLE placement(n integer PRIMARY KEY,g integer) ON COMMIT DROP;
INSERT INTO placement SELECT n,1+(n-1)/90 FROM generate_series(1,540)n;
DO $cohort$
DECLARE y record; n_learners integer;
BEGIN
 FOR y IN SELECT school_year_id,year_label FROM public.school_years WHERE year_label IN ('2024-2025','2025-2026') ORDER BY year_label LOOP
 IF y.year_label='2025-2026' THEN
   DELETE FROM placement;
   INSERT INTO placement
   SELECT right(e.student_number,4)::integer, right(s.grade_level,1)::integer + (r.outcome='Promoted')::integer
   FROM academic.annual_outcomes r JOIN public.enrollments e USING(enrollment_id) JOIN public.sections s USING(section_id)
   JOIN public.school_years yr USING(school_year_id) WHERE yr.year_label='2024-2025' AND r.outcome IN ('Retained','Promoted') AND e.student_number LIKE 'PC24-%';
   INSERT INTO placement SELECT n,CASE WHEN n<=631 THEN 1 WHEN n<=639 THEN 2+(n-632)/2 ELSE 6 END FROM generate_series(541,642)n;
 END IF;
 SELECT count(*) INTO n_learners FROM placement;
 IF n_learners<>(CASE WHEN y.year_label='2024-2025' THEN 540 ELSE 552 END) THEN RAISE EXCEPTION 'Progression count %',n_learners; END IF;
 INSERT INTO public.enrollments(student_number,section_id,school_year_id)
 SELECT 'PC24-'||lpad(p.n::text,4,'0'),s.section_id,y.school_year_id
 FROM (SELECT *,row_number() OVER(PARTITION BY g ORDER BY md5('20171819/'||n||y.year_label)) pos FROM placement) p
 JOIN public.sections s ON s.grade_level='Grade '||p.g AND s.section_name=(ARRAY['PC24-Ilang-Ilang','PC24-Rosal','PC24-Sampaguita'])[1+((p.pos-1)%3)];
 INSERT INTO academic.advisories
 SELECT y.school_year_id,s.section_id,u.user_id FROM
 (SELECT *,row_number() OVER(ORDER BY grade_level,section_name)-1 ordinal FROM public.sections WHERE section_name LIKE 'PC24-%') s
 JOIN staff t ON t.n=3+3*(s.ordinal/3)+(s.ordinal+(y.year_label='2025-2026')::integer)%3 JOIN public.users u USING(username);
 INSERT INTO public.class_assignments(section_id,subject_id,school_year_id,teacher_user_id,assigned_by_user_id)
 SELECT a.section_id,c.subject_id,y.school_year_id,CASE WHEN a.grade_level IN ('Grade 1','Grade 2','Grade 3') THEN a.adviser_user_id ELSE teach.user_id END,
 (SELECT user_id FROM public.users WHERE username='pc24-01')
 FROM (SELECT d.*,s.grade_level,s.section_name FROM academic.advisories d JOIN public.sections s USING(section_id)
 WHERE d.school_year_id=y.school_year_id AND s.section_name LIKE 'PC24-%') a
 JOIN academic.curriculum c ON (c.grade_level,c.school_year_id)=(a.grade_level,a.school_year_id)
 JOIN LATERAL (SELECT count(*) idx FROM academic.curriculum x WHERE x.grade_level=c.grade_level AND x.school_year_id=c.school_year_id AND x.subject_id<c.subject_id) ranking ON true
 JOIN staff t ON t.n=12+((right(a.grade_level,1)::int-4+15)*5+ranking.idx*3+array_position(ARRAY['PC24-Ilang-Ilang','PC24-Rosal','PC24-Sampaguita'],a.section_name)-1)%15
 JOIN public.users teach ON teach.username=t.username;
 INSERT INTO public.assessment_items(assignment_id,grading_period_id,component_code,item_name,item_order,max_score)
 SELECT a.assignment_id,p.grading_period_id,k.component,k.component||' '||k.ord,k.ord,k.maximum
 FROM public.class_assignments a JOIN public.sections s USING(section_id) JOIN public.grading_periods p USING(school_year_id)
 CROSS JOIN (VALUES(1,'WW',15),(2,'WW',20),(3,'WW',25),(4,'PT',30),(5,'PT',40),(6,'QA',50)) k(ord,component,maximum)
 WHERE a.school_year_id=y.school_year_id AND s.section_name LIKE 'PC24-%';
 ANALYZE placement;
 ANALYZE public.class_assignments;
 ANALYZE public.enrollments;
 ANALYZE public.assessment_items;
 INSERT INTO public.student_scores(student_number,item_id,score,recorded_at)
 SELECT e.student_number,i.item_id,round(i.max_score*
 CASE WHEN y.year_label='2024-2025' AND p.g<=5 AND (p.n-1)%90=0 THEN 0.33+noise.item_delta
 ELSE 0.70+noise.aptitude+noise.item_delta END),
 (CASE WHEN y.year_label='2024-2025' THEN date '2024-07-29' ELSE date '2025-06-16' END)+(gp.term_number-1)*64+8*i.item_order
 FROM public.enrollments e JOIN public.class_assignments a USING(section_id,school_year_id)
 JOIN public.assessment_items i USING(assignment_id) JOIN public.grading_periods gp ON gp.grading_period_id=i.grading_period_id
 JOIN placement p ON e.student_number='PC24-'||lpad(p.n::text,4,'0') JOIN public.subjects sub USING(subject_id)
 CROSS JOIN LATERAL(SELECT get_byte(decode(md5('20171819/'||p.n),'hex'),0)/255.0*0.21 aptitude,
 get_byte(decode(md5(concat_ws('/',20171819,p.n,y.year_label,sub.subject_name,gp.term_number,i.item_order)),'hex'),0)/255.0*0.13-0.065 item_delta) noise
 WHERE e.school_year_id=y.school_year_id;
 ANALYZE public.enrollments;
 ANALYZE public.class_assignments;
 ANALYZE public.assessment_items;
 ANALYZE public.student_scores;
 INSERT INTO academic.annual_outcomes
 SELECT e.enrollment_id,CASE WHEN count(f.grade)<>count(*) THEN 'Incomplete' WHEN count(*) FILTER(WHERE f.grade<75)>=3 THEN 'Retained'
 WHEN min(f.grade)<75 THEN 'Incomplete' WHEN s.grade_level='Grade 6' THEN 'Completed' ELSE 'Promoted' END
 FROM academic.final_results f JOIN public.enrollments e USING(student_number,school_year_id,section_id) JOIN public.sections s USING(section_id)
 WHERE e.school_year_id=y.school_year_id AND e.student_number LIKE 'PC24-%' GROUP BY e.enrollment_id,s.grade_level;
 END LOOP;
END $cohort$;
DO $$BEGIN
 IF (SELECT count(*) FROM public.students WHERE student_number LIKE 'PC24-%')<>642 OR
 (SELECT count(*) FROM public.enrollments WHERE student_number LIKE 'PC24-%')<>1092 OR
 (SELECT count(*) FROM public.student_scores WHERE student_number LIKE 'PC24-%')<10000 THEN RAISE EXCEPTION 'Cohort validation failed'; END IF;
END $$;
INSERT INTO academic.fixture_runs(fixture,seed) VALUES('school-2024-v1',20171819);
\endif
COMMIT;
