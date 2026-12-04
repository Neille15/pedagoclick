BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(
 SELECT FROM public.schema_migrations WHERE version='023-term2-demo-scores'
) AS migrate \gset
\if :migrate
LOCK TABLE public.student_scores, public.score_audit_log, academic.sync_receipts IN SHARE ROW EXCLUSIVE MODE;

-- Preserve entered results. Reduce only unchanged scores from the Term 2 fixture.
CREATE TEMP TABLE term2_demo_scores ON COMMIT DROP AS
WITH eligible AS (
 SELECT e.enrollment_id,e.student_number,i.item_id,i.max_score,s.score_id,s.score,a.assignment_id,
        o.grade_level,o.section_name,b.subject_name,
        concat_ws('/',o.grade_level,o.section_name,b.subject_name,i.component_code,
                  i.exam_part_code,i.assessment_domain,i.item_order) AS assessment_key
 FROM public.school_years y
 JOIN public.grading_periods p USING(school_year_id)
 JOIN public.assessment_items i USING(grading_period_id,school_year_id)
 JOIN public.class_assignments a ON a.assignment_id=i.assignment_id
 JOIN academic.section_offerings o ON (o.school_year_id,o.section_id)=(i.school_year_id,i.section_id)
 JOIN public.subjects b ON b.subject_id=a.subject_id
 JOIN public.enrollments e ON (e.school_year_id,e.section_id)=(i.school_year_id,i.section_id)
 JOIN public.student_scores s ON (s.enrollment_id,s.item_id)=(e.enrollment_id,i.item_id)
 WHERE y.year_label='2026-2027' AND y.is_current AND p.term_number=2 AND p.is_open
   AND i.fixture_simulation AND NOT academic.participation_closed(e.enrollment_id)
   AND s.score IS NOT NULL
   AND NOT EXISTS(SELECT FROM public.score_audit_log l
                  WHERE (l.student_number,l.item_id)=(e.student_number,i.item_id))
   AND NOT EXISTS(SELECT FROM academic.sync_receipts r
                  WHERE (r.learner,r.item_id)=(e.student_number,i.item_id))
   AND s.revision IN (1,2)
        AND s.recorded_at=p.start_date+least(p.end_date-p.start_date,3+i.item_order*3)
), generated AS (
 SELECT e.*,
   greatest(0.35,least(1.0,0.535+
    get_byte(decode(md5('pc-terms-v2/learner/'||student_number),'hex'),0)/255.0*0.43+
    (get_byte(decode(md5('pc-terms-v2/assessment/'||student_number||'/'||assessment_key||'/2'),'hex'),0)/255.0-0.5)*0.16
   )) AS performance
 FROM eligible e
)
SELECT score_id,score,round(score*0.92,2) AS new_score,grade_level,section_name
FROM generated
WHERE score=round(max_score*performance) AND score>0;

DO $$
BEGIN
 IF (SELECT count(DISTINCT grade_level) FROM term2_demo_scores)<>5
    OR (SELECT count(DISTINCT section_name) FROM term2_demo_scores)<>15
 THEN RAISE EXCEPTION 'Verified Term 2 fixture coverage is incomplete; no results changed'; END IF;
END $$;

UPDATE public.student_scores s SET score=p.new_score
FROM term2_demo_scores p WHERE s.score_id=p.score_id;
SELECT grade_level,count(*) AS adjusted,round(avg(score),2) AS before_points,
 round(avg(new_score),2) AS after_points
FROM term2_demo_scores GROUP BY 1 ORDER BY 1;

INSERT INTO public.schema_migrations(version) VALUES('023-term2-demo-scores');
\endif
COMMIT;
