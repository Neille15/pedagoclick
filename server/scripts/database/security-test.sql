\set ON_ERROR_STOP on
BEGIN;
CREATE ROLE pc_verify_teacher;
CREATE ROLE pc_verify_adviser;
CREATE ROLE pc_verify_admin;
GRANT pc_subject_teacher TO pc_verify_teacher;
GRANT pc_adviser TO pc_verify_adviser;
GRANT pc_administrator TO pc_verify_admin;
SELECT i.item_id,e.student_number AS learner,a.assignment_id,d.adviser_user_id,a.teacher_user_id,e.enrollment_id
 FROM public.assessment_items i JOIN public.class_assignments a USING(assignment_id)
 JOIN academic.advisories d USING(section_id,school_year_id) JOIN public.enrollments e USING(section_id,school_year_id)
 WHERE e.student_number LIKE 'PC24-%' AND d.adviser_user_id<>a.teacher_user_id ORDER BY i.item_id,e.student_number LIMIT 1 \gset
INSERT INTO academic.db_actors VALUES('pc_verify_teacher',:teacher_user_id),('pc_verify_adviser',:adviser_user_id),
 ('pc_verify_admin',(SELECT user_id FROM public.users WHERE username='pc24-01'));
UPDATE public.grading_periods SET is_open=true WHERE grading_period_id=(SELECT grading_period_id FROM public.assessment_items WHERE item_id=:item_id);
SELECT revision AS prior_revision FROM public.student_scores WHERE item_id=:item_id AND student_number=:'learner' \gset
SET SESSION AUTHORIZATION pc_verify_teacher;
SELECT academic.save_score('00000000-0000-4000-8000-000000000001',:'learner',:item_id,:prior_revision,0);
SELECT academic.save_score('00000000-0000-4000-8000-000000000001',:'learner',:item_id,:prior_revision,0);
SELECT academic.send_message(:assignment_id,'Please verify the quarterly score.');
DO $$BEGIN
 BEGIN PERFORM 1 FROM public.student_scores; RAISE EXCEPTION 'Unexpected access'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
SELECT count(*)=1 AS audit_ok FROM public.score_audit_log WHERE student_number=:'learner' AND item_id=:item_id AND new_score=0 \gset
\if :audit_ok
\else
 DO $$BEGIN RAISE EXCEPTION 'Incorrect audit count'; END$$;
\endif
SET SESSION AUTHORIZATION pc_verify_adviser;
SELECT academic.send_message(:assignment_id,'Score verified.');
SELECT academic.end_participation(:enrollment_id,current_date);
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION pc_verify_admin;
SELECT academic.set_account_status(:teacher_user_id,'Locked');
DO $$BEGIN
 BEGIN UPDATE public.score_audit_log SET new_score=0 WHERE false; RAISE EXCEPTION 'Unexpected audit write'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
ROLLBACK;
