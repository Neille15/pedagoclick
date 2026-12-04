BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS (
 SELECT FROM public.schema_migrations WHERE version='024-term2-demo-completion'
) AS migrate \gset
\if :migrate
LOCK TABLE public.grading_periods, public.assessment_items, public.enrollments,
 public.student_scores, academic.descriptive_observations, public.score_audit_log,
 academic.descriptive_observation_audit, academic.sync_receipts IN SHARE ROW EXCLUSIVE MODE;

-- Select complete learner/subject groups only when all their results match the fixture.
-- Removing those groups creates both missing score entries and pending report grades.
CREATE TEMP TABLE term2_candidates ON COMMIT DROP AS
WITH current_sections AS (
 SELECT o.school_year_id,o.section_id,o.grade_level,o.section_name,
        row_number() OVER (PARTITION BY o.grade_level ORDER BY o.section_name) AS section_position
 FROM academic.section_offerings o JOIN public.school_years y USING(school_year_id)
 WHERE y.year_label='2026-2027' AND y.is_current
), expected AS (
 SELECT a.assignment_id,e.enrollment_id,e.student_number,i.item_id,o.grade_level,o.section_name,
        b.subject_name,c.result_kind,i.fixture_simulation,i.max_score,
        s.score_id,s.score,s.revision,s.recorded_at,d.level,
        p.start_date+least(p.end_date-p.start_date,3+i.item_order*3) AS fixture_date,
        concat_ws('/',o.grade_level,o.section_name,b.subject_name,i.component_code,
                  i.exam_part_code,i.assessment_domain,i.item_order) AS assessment_key,
        2 + (o.section_position-1)*3 +
          get_byte(decode(md5('term2-coverage-v1/'||b.subject_name),'hex'),0)%3 AS target
 FROM current_sections o
 JOIN public.class_assignments a USING(school_year_id,section_id)
 JOIN public.subjects b USING(subject_id)
 JOIN academic.curriculum c
   ON (c.school_year_id,c.grade_level,c.subject_id)=(a.school_year_id,a.grade_level,a.subject_id)
 JOIN public.grading_periods p ON p.school_year_id=o.school_year_id AND p.term_number=2 AND p.is_open
 JOIN public.assessment_items i ON (i.assignment_id,i.grading_period_id)=(a.assignment_id,p.grading_period_id)
 JOIN public.enrollments e ON (e.school_year_id,e.section_id)=(o.school_year_id,o.section_id)
 LEFT JOIN public.student_scores s ON (s.enrollment_id,s.item_id)=(e.enrollment_id,i.item_id)
 LEFT JOIN academic.descriptive_observations d ON (d.enrollment_id,d.item_id)=(e.enrollment_id,i.item_id)
 WHERE NOT academic.participation_closed(e.enrollment_id)
), calculated AS (
 SELECT e.*,
   greatest(0.35,least(1.0,0.535+
    get_byte(decode(md5('pc-terms-v2/learner/'||student_number),'hex'),0)/255.0*0.43+
    (get_byte(decode(md5('pc-terms-v2/assessment/'||student_number||'/'||assessment_key||'/2'),'hex'),0)/255.0-0.5)*0.16
   )) AS performance
 FROM expected e
)
SELECT f.*,
 coalesce(f.fixture_simulation AND CASE f.result_kind
 WHEN 'term' THEN f.revision IN(2,3) AND f.recorded_at=f.fixture_date
   AND f.score=round(round(f.max_score*f.performance)*0.92,2)
   AND NOT EXISTS(SELECT FROM public.score_audit_log l
                  WHERE (l.student_number,l.item_id)=(f.student_number,f.item_id))
   AND NOT EXISTS(SELECT FROM academic.sync_receipts r
                  WHERE (r.learner,r.item_id)=(f.student_number,f.item_id))
 WHEN 'descriptive' THEN f.level=CASE
   WHEN f.performance>=0.90 THEN 'A' WHEN f.performance>=0.80 THEN 'B' WHEN f.performance>=0.70 THEN 'C'
   WHEN f.performance>=0.58 THEN 'D' ELSE 'E' END
   AND NOT EXISTS(SELECT FROM academic.descriptive_observation_audit l
                  WHERE (l.enrollment_id,l.item_id)=(f.enrollment_id,f.item_id))
 ELSE false END,false) AS removable
FROM calculated f;

CREATE TEMP TABLE term2_selected ON COMMIT DROP AS
WITH selection AS (
 SELECT assignment_id,enrollment_id,
   row_number() OVER (
     PARTITION BY assignment_id
     ORDER BY md5(concat_ws('/','term2-coverage-v1',grade_level,section_name,subject_name,student_number)),enrollment_id
   ) AS position, min(target) AS target
 FROM term2_candidates
 GROUP BY assignment_id,enrollment_id,grade_level,section_name,subject_name,student_number
 HAVING bool_and(removable)
)
SELECT c.* FROM term2_candidates c JOIN selection s USING (assignment_id,enrollment_id)
WHERE s.position<=s.target;

DO $$
BEGIN
 IF EXISTS (SELECT FROM pg_constraint WHERE contype='f' AND confrelid IN
    ('public.student_scores'::regclass,'academic.descriptive_observations'::regclass))
 THEN RAISE EXCEPTION 'Review unexpected database references to assessment results'; END IF;
 IF (SELECT count(DISTINCT (grade_level,section_name)) FROM term2_selected)<>18 OR EXISTS (
   (SELECT DISTINCT assignment_id,target FROM term2_candidates)
   EXCEPT
   (SELECT assignment_id,count(DISTINCT enrollment_id) FROM term2_selected GROUP BY assignment_id)
 ) THEN RAISE EXCEPTION 'Could not verify the requested fixture coverage'; END IF;
END $$;

WITH removed AS (
 DELETE FROM public.student_scores s USING term2_selected t
 WHERE t.result_kind='term' AND s.score_id=t.score_id
 RETURNING s.score_id
)
SELECT count(*) AS removed_numeric_scores FROM removed;

WITH removed AS (
 DELETE FROM academic.descriptive_observations d USING term2_selected t
 WHERE t.result_kind='descriptive' AND (d.enrollment_id,d.item_id)=(t.enrollment_id,t.item_id)
 RETURNING d.item_id
)
SELECT count(*) AS removed_descriptive_observations FROM removed;

INSERT INTO public.schema_migrations(version) VALUES('024-term2-demo-completion');
\endif
COMMIT;
