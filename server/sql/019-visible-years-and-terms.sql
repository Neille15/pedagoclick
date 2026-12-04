BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(
 SELECT FROM public.schema_migrations WHERE version='019-visible-years-and-terms'
) AS migrate \gset
\if :migrate
LOCK TABLE public.school_years, public.class_assignments, academic.advisories,
 public.grading_periods, public.assessment_items, public.student_scores,
 academic.descriptive_observations, public.score_audit_log, academic.sync_receipts
 IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE public.school_years ADD COLUMN archived_at timestamptz,
 ADD CHECK (NOT is_current OR archived_at IS NULL);
CREATE TABLE academic.descriptive_observation_audit (
 audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_user_id integer NOT NULL REFERENCES public.users,
 enrollment_id integer NOT NULL REFERENCES public.enrollments,
 item_id integer NOT NULL REFERENCES public.assessment_items,
 old_level char(1) CHECK(old_level IN ('A','B','C','D','E')),
 new_level char(1) NOT NULL CHECK(new_level IN ('A','B','C','D','E')),
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TEMP TABLE demo_years ON COMMIT DROP AS
SELECT
 (SELECT school_year_id FROM public.school_years WHERE year_label='2026-2027' AND is_current) AS current_id,
 (SELECT school_year_id FROM public.school_years WHERE year_label='2025-2026' AND period_count=4) AS previous_id,
 (SELECT user_id FROM public.users WHERE username='pc24-01' AND user_role='Admin') AS actor;
DO $$ BEGIN
 IF EXISTS (SELECT FROM demo_years WHERE current_id IS NULL OR previous_id IS NULL OR actor IS NULL)
 THEN RAISE EXCEPTION 'Required school years or maintenance account are missing'; END IF;
END $$;
UPDATE public.school_years SET archived_at=now() WHERE year_label='2024-2025';

CREATE TEMP TABLE section_pair ON COMMIT DROP AS
SELECT prior.section_id AS prior_section, current.section_id AS current_section,
 prior.grade_level, d.adviser_user_id AS desired_adviser
FROM demo_years y JOIN academic.section_offerings prior ON prior.school_year_id=y.previous_id
JOIN academic.section_offerings current ON current.school_year_id=y.current_id
 AND (current.grade_level,current.section_name)=(prior.grade_level,prior.section_name)
JOIN academic.grade_levels g ON g.grade_level=prior.grade_level
JOIN academic.advisories d ON (d.school_year_id,d.section_id)=(y.current_id,current.section_id)
WHERE g.grade_number BETWEEN 3 AND 6;

CREATE TEMP TABLE advisor_snapshot ON COMMIT DROP AS
SELECT d.section_id,d.school_year_id,d.adviser_user_id AS previous_adviser,p.desired_adviser
FROM academic.advisories d JOIN section_pair p ON p.prior_section=d.section_id
JOIN demo_years y ON d.school_year_id=y.previous_id;

CREATE TEMP TABLE teaching_copy ON COMMIT DROP AS
SELECT a.assignment_id,a.teacher_user_id AS previous_teacher,t.teacher_user_id AS desired_teacher
FROM demo_years y JOIN public.class_assignments a ON a.school_year_id=y.previous_id
JOIN section_pair p ON p.prior_section=a.section_id
JOIN academic.curriculum c ON (c.school_year_id,c.grade_level,c.subject_id)=(a.school_year_id,a.grade_level,a.subject_id)
JOIN academic.teaching_specializations t ON (t.school_year_id,t.grade_level,t.reporting_area)=
 (y.current_id,a.grade_level,CASE WHEN a.grade_level='Grade 6' AND c.reporting_area='EsP' THEN 'GMRC' ELSE c.reporting_area END)
WHERE EXISTS (
 SELECT FROM public.class_assignments b WHERE (b.section_id,b.school_year_id,b.teacher_user_id)=
 (p.current_section,y.current_id,t.teacher_user_id)
);
DO $$ BEGIN
 IF (SELECT count(*) FROM section_pair)<>12 OR (SELECT count(*) FROM advisor_snapshot)<>12 OR
    (SELECT count(*) FROM teaching_copy)<>(
     SELECT count(*) FROM public.class_assignments a JOIN demo_years y ON a.school_year_id=y.previous_id
     WHERE a.grade_level IN ('Grade 3','Grade 4','Grade 5','Grade 6')
    )
 THEN RAISE EXCEPTION 'Could not match every previous-year advisory and teaching assignment'; END IF;
END $$;
-- Remove only the previous advisory links being copied inside this transaction;
-- a simultaneous 3-person rotation would otherwise violate the immediate unique key.
DELETE FROM academic.advisories d USING advisor_snapshot s
WHERE (d.school_year_id,d.section_id)=(s.school_year_id,s.section_id)
  AND s.previous_adviser<>s.desired_adviser;
INSERT INTO academic.advisories(school_year_id,section_id,adviser_user_id)
SELECT school_year_id,section_id,desired_adviser FROM advisor_snapshot
WHERE previous_adviser<>desired_adviser;
INSERT INTO public.admin_audit_log(actor_user_id,action,target,details)
SELECT y.actor,'advisory.reassign',s.section_id::text,
 jsonb_build_object('year',s.school_year_id,'from',s.previous_adviser,'to',s.desired_adviser,'migration','019')
FROM demo_years y CROSS JOIN advisor_snapshot s WHERE s.previous_adviser<>s.desired_adviser;
WITH changed AS (
 UPDATE public.class_assignments a SET teacher_user_id=c.desired_teacher,assigned_by_user_id=y.actor,assigned_at=LOCALTIMESTAMP
 FROM teaching_copy c CROSS JOIN demo_years y
 WHERE a.assignment_id=c.assignment_id AND c.previous_teacher<>c.desired_teacher
 RETURNING a.assignment_id,c.previous_teacher,c.desired_teacher,y.actor
)
INSERT INTO public.admin_audit_log(actor_user_id,action,target,details)
SELECT actor,'assignment.reassign',assignment_id::text,
 jsonb_build_object('from',previous_teacher,'to',desired_teacher,'migration','019') FROM changed;

CREATE TEMP TABLE fixture_results ON COMMIT DROP AS
SELECT e.enrollment_id,e.student_number,e.section_id,e.school_year_id,i.item_id,s.student_id,p.term_number,p.start_date,p.end_date,
 i.item_order,i.max_score,i.fixture_simulation,c.result_kind,
 concat_ws('/',o.grade_level,o.section_name,b.subject_name,i.component_code,i.exam_part_code,i.assessment_domain,i.item_order) AS assessment_key
FROM demo_years y JOIN public.enrollments e ON e.school_year_id=y.current_id
JOIN academic.section_offerings o USING(school_year_id,section_id)
JOIN public.assessment_items i USING(school_year_id,section_id)
JOIN public.class_assignments a ON a.assignment_id=i.assignment_id
JOIN public.subjects b ON b.subject_id=a.subject_id
JOIN public.grading_periods p ON p.grading_period_id=i.grading_period_id
JOIN academic.curriculum c ON (c.school_year_id,c.grade_level,c.subject_id)=(a.school_year_id,a.grade_level,a.subject_id)
JOIN public.students s ON s.student_id=e.student_id;
CREATE UNIQUE INDEX ON fixture_results(enrollment_id,item_id);
ANALYZE fixture_results;

CREATE TEMP TABLE proven_scores ON COMMIT DROP AS
SELECT s.score_id,f.*
FROM public.student_scores s JOIN fixture_results f USING(enrollment_id,item_id)
WHERE f.result_kind='term' AND f.fixture_simulation AND s.revision=1
 AND s.score=round(f.max_score*(0.60+get_byte(decode(md5(concat_ws('/',202627,f.student_id,f.item_id)),'hex'),0)/850.0))
 AND s.recorded_at=f.start_date+least(f.end_date-f.start_date,3+f.item_order*3)
 AND NOT EXISTS (SELECT FROM public.score_audit_log a WHERE (a.item_id,a.student_number)=(f.item_id,f.student_number))
 AND NOT EXISTS (SELECT FROM academic.sync_receipts r WHERE (r.item_id,r.learner)=(f.item_id,f.student_number));

CREATE TEMP TABLE proven_observations ON COMMIT DROP AS
SELECT f.* FROM academic.descriptive_observations d JOIN fixture_results f USING(enrollment_id,item_id)
WHERE f.result_kind='descriptive' AND f.fixture_simulation
 AND NOT EXISTS(SELECT FROM academic.descriptive_observation_audit a
   WHERE (a.enrollment_id,a.item_id)=(f.enrollment_id,f.item_id))
 AND d.level=CASE WHEN right(f.student_number,2)::int%10=0 THEN 'A' WHEN right(f.student_number,2)::int%10=1 THEN 'D'
 WHEN right(f.student_number,2)::int%3=0 THEN 'C' ELSE 'B' END;
CREATE UNIQUE INDEX ON proven_scores(score_id);
CREATE UNIQUE INDEX ON proven_observations(enrollment_id,item_id);
ANALYZE proven_scores;
ANALYZE proven_observations;
DO $$ BEGIN
 -- A new direct dependency on a result needs review even if it cascades.
 IF EXISTS(SELECT FROM pg_constraint WHERE contype='f' AND confrelid IN
    ('public.student_scores'::regclass,'academic.descriptive_observations'::regclass))
 THEN RAISE EXCEPTION 'Unexpected dependency on result rows; review before removal'; END IF;
 IF (SELECT count(*) FROM proven_scores WHERE term_number=3)<>32112 OR
    (SELECT count(*) FROM proven_observations WHERE term_number=3)<>1380 OR
    EXISTS(SELECT FROM public.student_scores s
      JOIN public.assessment_items i USING(item_id) JOIN public.grading_periods p USING(grading_period_id)
      JOIN demo_years y ON y.current_id=p.school_year_id
      WHERE p.term_number=3 AND NOT EXISTS(SELECT FROM proven_scores v WHERE v.score_id=s.score_id)) OR
    EXISTS(SELECT FROM academic.descriptive_observations d
      JOIN public.assessment_items i USING(item_id) JOIN public.grading_periods p USING(grading_period_id)
      JOIN demo_years y ON y.current_id=p.school_year_id
      WHERE p.term_number=3 AND NOT EXISTS(SELECT FROM proven_observations v WHERE (v.enrollment_id,v.item_id)=(d.enrollment_id,d.item_id)))
 THEN RAISE EXCEPTION 'Term 3 results differ from the verified fixture; review before removal'; END IF;
END $$;
DELETE FROM public.student_scores s USING proven_scores f WHERE s.score_id=f.score_id AND f.term_number=3;
DELETE FROM academic.descriptive_observations d USING proven_observations f
WHERE (d.enrollment_id,d.item_id)=(f.enrollment_id,f.item_id) AND f.term_number=3;

-- A persistent learner effect plus separate subject/item and term effects.
CREATE TEMP TABLE revised_fixture ON COMMIT DROP AS
SELECT f.*,
 greatest(0.35,least(1.0,0.52+
   get_byte(decode(md5('pc-terms-v2/learner/'||f.student_number),'hex'),0)/255.0*0.43+
   (get_byte(decode(md5('pc-terms-v2/assessment/'||f.student_number||'/'||f.assessment_key||'/'||f.term_number),'hex'),0)/255.0-0.5)*0.16+
   0.015*(f.term_number-1))) AS performance
FROM fixture_results f WHERE f.term_number IN(1,2);
ANALYZE revised_fixture;
UPDATE public.student_scores s SET score=round(f.max_score*f.performance)
FROM revised_fixture f JOIN proven_scores p USING(enrollment_id,item_id)
WHERE s.score_id=p.score_id AND s.score IS DISTINCT FROM round(f.max_score*f.performance);
INSERT INTO public.student_scores(student_number,item_id,score,recorded_at)
SELECT f.student_number,f.item_id,round(f.max_score*f.performance),
 f.start_date+least(f.end_date-f.start_date,3+f.item_order*3)
FROM revised_fixture f WHERE f.result_kind='term' AND f.fixture_simulation
ON CONFLICT(student_number,item_id) DO NOTHING;
UPDATE academic.descriptive_observations d SET level=CASE
 WHEN f.performance>=0.90 THEN 'A' WHEN f.performance>=0.80 THEN 'B' WHEN f.performance>=0.70 THEN 'C'
 WHEN f.performance>=0.58 THEN 'D' ELSE 'E' END
FROM revised_fixture f JOIN proven_observations p USING(enrollment_id,item_id)
WHERE (d.enrollment_id,d.item_id)=(f.enrollment_id,f.item_id);
INSERT INTO academic.descriptive_observations(enrollment_id,student_number,section_id,school_year_id,item_id,level)
SELECT f.enrollment_id,f.student_number,f.section_id,f.school_year_id,f.item_id,
 CASE WHEN f.performance>=0.90 THEN 'A' WHEN f.performance>=0.80 THEN 'B' WHEN f.performance>=0.70 THEN 'C'
 WHEN f.performance>=0.58 THEN 'D' ELSE 'E' END
FROM revised_fixture f WHERE f.result_kind='descriptive' AND f.fixture_simulation
ON CONFLICT(enrollment_id,item_id) DO NOTHING;

WITH changed AS (
 UPDATE public.grading_periods p SET is_open=(p.term_number=2)
 FROM demo_years y WHERE p.school_year_id=y.current_id AND p.is_open IS DISTINCT FROM (p.term_number=2)
 RETURNING p.grading_period_id,p.is_open,y.actor
)
INSERT INTO public.admin_audit_log(actor_user_id,action,target,details)
SELECT actor,'term.status',grading_period_id::text,jsonb_build_object('isOpen',is_open,'migration','019') FROM changed;
INSERT INTO public.schema_migrations(version) VALUES('019-visible-years-and-terms');
\endif
COMMIT;
