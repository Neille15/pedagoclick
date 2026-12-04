\set ON_ERROR_STOP on
BEGIN;
SELECT pg_advisory_xact_lock(1608125);
DO $$BEGIN IF current_database()<>'pedagoclick_test' THEN RAISE EXCEPTION 'Test database only'; END IF; END $$;
SELECT NOT EXISTS(SELECT FROM academic.fixture_runs WHERE fixture='school-2024-operations-v1') AS replay \gset
\if :replay
CREATE ROLE pc_cohort_teacher_demo;
CREATE ROLE pc_cohort_adviser_demo;
GRANT pc_subject_teacher TO pc_cohort_teacher_demo;
GRANT pc_adviser TO pc_cohort_adviser_demo;
SELECT i.item_id,i.grading_period_id,e.student_number learner,a.assignment_id,a.teacher_user_id,d.adviser_user_id,ss.revision,ss.score prior,ss.score-1 corrected
 FROM public.assessment_items i JOIN public.class_assignments a USING(assignment_id) JOIN academic.advisories d USING(section_id,school_year_id)
 JOIN public.enrollments e USING(section_id,school_year_id) JOIN public.student_scores ss ON(ss.item_id,ss.student_number)=(i.item_id,e.student_number)
 WHERE e.student_number LIKE 'PC24-%' AND a.teacher_user_id<>d.adviser_user_id AND ss.score>1
 ORDER BY i.item_id,e.student_number LIMIT 1 \gset
INSERT INTO academic.db_actors VALUES('pc_cohort_teacher_demo',:teacher_user_id),('pc_cohort_adviser_demo',:adviser_user_id);
UPDATE public.grading_periods SET is_open=true WHERE grading_period_id=:grading_period_id AND NOT is_open;
SET SESSION AUTHORIZATION pc_cohort_adviser_demo;
SELECT academic.send_message(:assignment_id,'Please verify the encoded assessment score.');
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION pc_cohort_teacher_demo;
SELECT academic.save_score('00000000-0000-4000-8000-000000001101',:'learner',:item_id,:revision,:corrected) AS revised \gset
SELECT academic.save_score('00000000-0000-4000-8000-000000001101',:'learner',:item_id,:revision,:corrected);
SELECT academic.save_score('00000000-0000-4000-8000-000000001102',:'learner',:item_id,:revised,:prior);
SELECT academic.send_message(:assignment_id,'Verified the source entry and restored the original points.');
RESET SESSION AUTHORIZATION;
UPDATE public.grading_periods SET is_open=false WHERE grading_period_id=:grading_period_id;
DELETE FROM academic.db_actors WHERE login_name IN ('pc_cohort_teacher_demo','pc_cohort_adviser_demo');
DROP ROLE pc_cohort_teacher_demo,pc_cohort_adviser_demo;
INSERT INTO academic.fixture_runs(fixture,seed) VALUES('school-2024-operations-v1',20171819);
\endif
COMMIT;
