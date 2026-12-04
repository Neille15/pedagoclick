-- Run after explicit approval and verification of the isolated benchmark restore.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(1608123);
DO $$ BEGIN
 IF current_database()<>'pedagoclick_test' THEN RAISE EXCEPTION 'Wrong target'; END IF;
END $$;
LOCK TABLE public.students,public.enrollments,public.student_scores,public.score_audit_log,
 academic.sync_receipts,warehouse.learners IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE removal_candidates ON COMMIT DROP AS
 SELECT student_id,student_number FROM public.students
 WHERE fixture_key='legacy-benchmark:'||student_number AND student_number ~ '^TEST-[0-9]{5}$';
DO $$ BEGIN
 IF (SELECT count(*) FROM removal_candidates)<>9992 THEN RAISE EXCEPTION 'Unexpected benchmark row count'; END IF;
 IF EXISTS(SELECT FROM removal_candidates c WHERE
  EXISTS(SELECT FROM public.enrollments e WHERE e.student_id=c.student_id)
  OR EXISTS(SELECT FROM public.student_scores s WHERE s.student_number=c.student_number)
  OR EXISTS(SELECT FROM public.score_audit_log a WHERE a.student_number=c.student_number)
  OR EXISTS(SELECT FROM academic.sync_receipts r WHERE r.learner=c.student_number)
  OR EXISTS(SELECT FROM warehouse.learners l WHERE l.source_student_id=c.student_id))
 THEN RAISE EXCEPTION 'Found a dependent record'; END IF;
END $$;
DELETE FROM public.students s USING removal_candidates c WHERE s.student_id=c.student_id;
COMMIT;
