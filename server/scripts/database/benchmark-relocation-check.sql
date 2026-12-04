\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
WITH legacy AS (
  SELECT student_number FROM public.students WHERE student_number NOT LIKE 'PC24-%'
), candidates AS (
  SELECT s.student_number FROM public.students s
  WHERE s.student_number ~ '^TEST-[0-9]{5}$'
    AND NOT EXISTS (SELECT FROM public.enrollments e WHERE e.student_number=s.student_number)
)
SELECT (SELECT count(*) FROM legacy) AS legacy_total,
       count(*) AS benchmark_only,
       count(*) FILTER (WHERE EXISTS (SELECT FROM public.student_scores s WHERE s.student_number=c.student_number)
                  OR EXISTS (SELECT FROM public.score_audit_log a WHERE a.student_number=c.student_number)
                  OR EXISTS (SELECT FROM academic.sync_receipts r WHERE r.learner=c.student_number)
                  OR EXISTS (SELECT FROM warehouse.learners l WHERE l.source_number=c.student_number)) AS dependent
FROM candidates c;
ROLLBACK;
