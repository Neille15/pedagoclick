\set ON_ERROR_STOP on
BEGIN;
CREATE ROLE pc_fixture_actor;
GRANT pc_subject_teacher TO pc_fixture_actor;
SELECT i.item_id,e.student_number learner,a.teacher_user_id,p.grading_period_id,
 s.score prior,s.revision, i.max_score FROM public.assessment_items i JOIN public.class_assignments a USING(assignment_id)
 JOIN public.grading_periods p USING(grading_period_id) JOIN public.enrollments e ON(e.section_id,e.school_year_id)=(a.section_id,a.school_year_id)
 JOIN public.student_scores s ON(s.student_number,s.item_id)=(e.student_number,i.item_id)
 WHERE e.student_number LIKE 'PC24-%' ORDER BY i.item_id,e.student_number LIMIT 1 \gset
INSERT INTO academic.db_actors VALUES('pc_fixture_actor',:teacher_user_id);
SELECT set_config('test.item',:item_id::text,true),set_config('test.learner',:'learner',true),set_config('test.revision',:revision::text,true);
SET SESSION AUTHORIZATION pc_fixture_actor;
DO $$BEGIN
 BEGIN PERFORM academic.save_score(gen_random_uuid(),current_setting('test.learner')::varchar,current_setting('test.item')::int,current_setting('test.revision')::bigint,1);
 RAISE EXCEPTION 'Unexpected success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Closed period' THEN RAISE; END IF; END;
END $$;
RESET SESSION AUTHORIZATION;
UPDATE public.grading_periods SET is_open=true WHERE grading_period_id=:grading_period_id;
SET SESSION AUTHORIZATION pc_fixture_actor;
DO $$BEGIN
 BEGIN PERFORM academic.save_score(gen_random_uuid(),current_setting('test.learner')::varchar,current_setting('test.item')::int,-1,1);
 RAISE EXCEPTION 'Unexpected success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Stale score' THEN RAISE; END IF; END;
END $$;
RESET SESSION AUTHORIZATION;
UPDATE public.student_scores SET score=NULL WHERE student_number=:'learner' AND item_id=:item_id;
DO $$BEGIN
 IF NOT EXISTS(SELECT FROM academic.quarter_results WHERE student_number=current_setting('test.learner') AND grade IS NULL)
 THEN RAISE EXCEPTION 'Missing score did not invalidate grade'; END IF;
END $$;
ROLLBACK;
