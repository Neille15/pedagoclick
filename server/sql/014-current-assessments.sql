BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='014-current-assessments') AS migrate \gset
\if :migrate
ALTER TABLE academic.curriculum ADD COLUMN result_kind text NOT NULL DEFAULT 'quarter'
 CHECK(result_kind IN ('quarter','term','descriptive'));
ALTER TABLE public.assessment_items ADD COLUMN assessment_domain text
 CHECK(assessment_domain IN ('cognitive','affective','behavioral'));
ALTER TABLE public.assessment_items ADD COLUMN fixture_simulation boolean NOT NULL DEFAULT false;
CREATE TEMP TABLE current_year ON COMMIT DROP AS
 SELECT school_year_id FROM public.school_years WHERE year_label='2026-2027' AND period_count=3;
UPDATE public.grading_periods p SET start_date=dates.start_date,end_date=dates.end_date
FROM current_year y CROSS JOIN (VALUES (1,date '2026-06-08',date '2026-09-15'),
 (2,date '2026-09-16',date '2026-12-18'),(3,date '2027-01-04',date '2027-04-08')) dates(n,start_date,end_date)
WHERE p.school_year_id=y.school_year_id AND p.term_number=dates.n;
-- 2026–2027 transition, DO 015, paragraphs 55–56 and Annexes C–D.
WITH areas AS (
 SELECT g.*,unnest(CASE grade_number
  WHEN 1 THEN ARRAY['Language','Reading and Literacy','Mathematics','Makabansa','GMRC']
  WHEN 2 THEN ARRAY['English','Filipino','Mathematics','Makabansa','GMRC']
  WHEN 3 THEN ARRAY['English','Filipino','Mathematics','Science','Makabansa','GMRC']
  WHEN 6 THEN ARRAY['English','Filipino 6','Mathematics 6','Science','Araling Panlipunan','EPP','GMRC','Music and Arts','PE and Health']
  ELSE ARRAY['English','Filipino','Mathematics','Science','Araling Panlipunan','EPP','GMRC','Music and Arts','PE and Health'] END) AS name
 FROM academic.grade_levels g
)
INSERT INTO academic.curriculum(school_year_id,grade_level,subject_id,reporting_area,ww,pt,qa,result_kind)
SELECT y.school_year_id,a.grade_level,s.subject_id,
 CASE WHEN a.name IN('Music and Arts','PE and Health') THEN 'MAPEH' ELSE regexp_replace(a.name,' 6$','') END,
 20,CASE WHEN a.name IN('EPP','Music and Arts','PE and Health') THEN 60 ELSE 50 END,
 CASE WHEN a.name IN('EPP','Music and Arts','PE and Health') THEN 20 ELSE 30 END,
 CASE WHEN a.grade_number=1 THEN 'descriptive' ELSE 'term' END
FROM areas a JOIN public.subjects s ON s.subject_name=a.name CROSS JOIN current_year y;
DO $$BEGIN
 IF (SELECT count(*) FROM academic.curriculum JOIN current_year USING(school_year_id))<>43
 THEN RAISE EXCEPTION 'Current curriculum is incomplete'; END IF;
END $$;
WITH specialists AS (
 SELECT array_agg(u.user_id ORDER BY a.previous_username) ids FROM public.users u JOIN academic.username_aliases a USING(user_id)
 WHERE u.user_role='SubjectTeacher' AND u.account_status='Active' AND a.previous_username LIKE 'pc24-%'
), options AS (
 SELECT o.school_year_id,o.section_id,g.grade_number,c.subject_id,a.adviser_user_id,c.reporting_area,
 count(*) OVER(PARTITION BY o.grade_level,c.subject_id ORDER BY o.section_name) section_position
 FROM academic.section_offerings o JOIN current_year USING(school_year_id) JOIN academic.grade_levels g USING(grade_level)
 JOIN academic.advisories a USING(school_year_id,section_id)
 JOIN academic.curriculum c USING(school_year_id,grade_level)
)
INSERT INTO public.class_assignments(school_year_id,section_id,subject_id,teacher_user_id,assigned_by_user_id)
SELECT o.school_year_id,o.section_id,o.subject_id,
 CASE WHEN o.grade_number>=4 AND o.reporting_area IN('English','Science','MAPEH','EPP')
 THEN t.ids[1+((o.grade_number+o.subject_id+o.section_position)%cardinality(t.ids))] ELSE o.adviser_user_id END,
 (SELECT user_id FROM public.users WHERE username='pc24-01')
FROM options o CROSS JOIN specialists t ON CONFLICT(section_id,subject_id,school_year_id) DO NOTHING;
ALTER TABLE public.class_assignments ADD COLUMN grade_level varchar(20);
UPDATE public.class_assignments a SET grade_level=o.grade_level FROM academic.section_offerings o
WHERE (o.school_year_id,o.section_id)=(a.school_year_id,a.section_id);
ALTER TABLE public.class_assignments ALTER COLUMN grade_level SET NOT NULL,
 ADD FOREIGN KEY(school_year_id,section_id,grade_level) REFERENCES academic.section_offerings(school_year_id,section_id,grade_level),
 ADD FOREIGN KEY(school_year_id,grade_level,subject_id) REFERENCES academic.curriculum;
CREATE FUNCTION academic.assignment_grade() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 SELECT grade_level INTO STRICT NEW.grade_level FROM academic.section_offerings
 WHERE (school_year_id,section_id)=(NEW.school_year_id,NEW.section_id);
 RETURN NEW;
END $$;
CREATE TRIGGER assignment_grade BEFORE INSERT OR UPDATE OF school_year_id,section_id ON public.class_assignments
 FOR EACH ROW EXECUTE FUNCTION academic.assignment_grade();

CREATE TABLE academic.descriptive_observations (
 enrollment_id integer NOT NULL,student_number varchar(15) NOT NULL,section_id integer NOT NULL,school_year_id integer NOT NULL,
 item_id integer NOT NULL,level char(1) NOT NULL CHECK(level IN ('A','B','C','D','E')),
 PRIMARY KEY(enrollment_id,item_id),
 FOREIGN KEY(enrollment_id,section_id,school_year_id,student_number)
   REFERENCES public.enrollments(enrollment_id,section_id,school_year_id,student_number),
 FOREIGN KEY(item_id,section_id,school_year_id) REFERENCES public.assessment_items(item_id,section_id,school_year_id)
);
-- Existing items remain the authority for each category and period they cover.
WITH expected AS (
 SELECT a.assignment_id,p.grading_period_id,c.result_kind,c.reporting_area,a.grade_level,
 k.pos,k.component,k.part,k.max_score,k.title,
 CASE WHEN c.reporting_area='GMRC' AND a.grade_level IN ('Grade 4','Grade 5','Grade 6') THEN k.domain END domain
 FROM public.class_assignments a JOIN current_year USING(school_year_id)
 JOIN academic.curriculum c USING(school_year_id,grade_level,subject_id)
 JOIN public.grading_periods p USING(school_year_id)
 CROSS JOIN (VALUES
   (1,'WW',NULL::text,20,'cognitive','Written Work 1'),
   (2,'WW',NULL,20,'affective','Written Work 2'),
   (3,'WW',NULL,20,'cognitive','Written Work 3'),
   (4,'PT',NULL,30,'cognitive','Performance Task 1'),
   (5,'PT',NULL,30,'affective','Performance Task 2'),
   (6,'PT',NULL,30,'behavioral','Performance Task 3'),
   (7,'EX','ST1',20,NULL,'Summative Test 1'),
   (8,'EX','ST2',20,NULL,'Summative Test 2'),
   (9,'EX','TE',40,NULL,'Term Examination')
 ) k(pos,component,part,max_score,domain,title)
 WHERE c.result_kind='term' OR (c.result_kind='descriptive' AND k.component='PT')
), missing AS (
 SELECT t.*,row_number() OVER(PARTITION BY assignment_id,grading_period_id ORDER BY pos) next_position
 FROM expected t WHERE NOT EXISTS(SELECT FROM public.assessment_items i WHERE
  (i.assignment_id,i.grading_period_id,i.component_code)=(t.assignment_id,t.grading_period_id,t.component)
  AND i.exam_part_code IS NOT DISTINCT FROM t.part AND (
   t.component='EX' OR (t.domain IS NOT NULL AND i.assessment_domain=t.domain) OR
   (t.domain IS NULL AND i.item_order=t.pos)))
)
INSERT INTO public.assessment_items(assignment_id,grading_period_id,component_code,exam_part_code,item_name,item_order,max_score,assessment_domain,fixture_simulation)
SELECT m.assignment_id,m.grading_period_id,m.component,m.part,
 CASE WHEN m.result_kind='descriptive' THEN 'Observation '||m.pos ELSE m.title END,
 coalesce((SELECT max(item_order) FROM public.assessment_items i
 WHERE (i.assignment_id,i.grading_period_id)=(m.assignment_id,m.grading_period_id)),0)+m.next_position,
 m.max_score,m.domain,true FROM missing m;

CREATE OR REPLACE FUNCTION academic.validate_roster_score() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF EXISTS(SELECT FROM public.assessment_items i
 JOIN public.enrollments e ON (e.section_id,e.school_year_id)=(i.section_id,i.school_year_id)
 JOIN academic.roster_exits x USING(enrollment_id)
 WHERE i.item_id=NEW.item_id AND e.student_number=NEW.student_number AND NEW.recorded_at::date>=x.ended_on)
 THEN RAISE EXCEPTION 'Roster participation has ended'; END IF;
 RETURN NEW;
END $$;
INSERT INTO public.student_scores(student_number,item_id,score,recorded_at)
SELECT e.student_number,i.item_id,round(i.max_score*(0.60+get_byte(decode(md5(concat_ws('/',202627,e.fixture_order,i.item_id)),'hex'),0)/850.0)),
 p.start_date+least(p.end_date-p.start_date,3+i.item_order*3)
FROM (
 SELECT e.*,s.student_id AS fixture_order FROM public.enrollments e JOIN public.students s USING(student_number) JOIN current_year USING(school_year_id)
) e JOIN public.assessment_items i USING(section_id,school_year_id)
JOIN public.class_assignments a USING(assignment_id)
JOIN academic.curriculum c ON(c.school_year_id,c.grade_level,c.subject_id)=(a.school_year_id,a.grade_level,a.subject_id)
JOIN public.grading_periods p USING(grading_period_id)
WHERE c.result_kind='term'
ON CONFLICT(student_number,item_id) DO NOTHING;
INSERT INTO academic.descriptive_observations
SELECT e.enrollment_id,e.student_number,e.section_id,e.school_year_id,i.item_id,
 CASE WHEN right(e.student_number,2)::int%10=0 THEN 'A' WHEN right(e.student_number,2)::int%10=1 THEN 'D'
 WHEN right(e.student_number,2)::int%3=0 THEN 'C' ELSE 'B' END
FROM public.enrollments e JOIN current_year USING(school_year_id)
JOIN public.assessment_items i USING(section_id,school_year_id)
JOIN public.class_assignments a USING(assignment_id)
WHERE a.grade_level='Grade 1' AND i.fixture_simulation;
INSERT INTO public.schema_migrations(version) VALUES('014-current-assessments');
\endif
COMMIT;
