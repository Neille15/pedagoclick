-- Compact, stable fingerprints containing no names, credentials, or student numbers.
WITH historical AS (
 SELECT school_year_id,year_label FROM public.school_years WHERE year_label IN ('2024-2025','2025-2026')
), rows AS (
 SELECT 'students' AS object,student_id AS id,to_jsonb(s) AS row FROM public.students s
 UNION ALL SELECT 'enrollments',enrollment_id,to_jsonb(e) FROM public.enrollments e
 UNION ALL SELECT 'outcomes',enrollment_id,to_jsonb(a) FROM academic.annual_outcomes a
 UNION ALL SELECT 'scores '||y.year_label,s.score_id,to_jsonb(s) FROM public.student_scores s JOIN historical y USING(school_year_id)
 UNION ALL SELECT 'assessments',item_id,to_jsonb(i) FROM public.assessment_items i
 UNION ALL SELECT 'curriculum',subject_id,to_jsonb(c) FROM academic.curriculum c
 UNION ALL SELECT 'protected scores',s.score_id,to_jsonb(s) FROM public.student_scores s
  JOIN public.assessment_items i USING(item_id) WHERE NOT i.fixture_simulation OR EXISTS(
    SELECT FROM public.score_audit_log a WHERE (a.student_number,a.item_id)=(s.student_number,s.item_id)
  ) OR EXISTS(SELECT FROM academic.sync_receipts a WHERE (a.learner,a.item_id)=(s.student_number,s.item_id))
 UNION ALL SELECT 'score audit',audit_id,to_jsonb(a) FROM public.score_audit_log a
 UNION ALL SELECT 'sync receipts',item_id,to_jsonb(s) FROM academic.sync_receipts s
 UNION ALL SELECT 'historical period settings',grading_period_id,to_jsonb(p) FROM public.grading_periods p JOIN historical USING(school_year_id)
 UNION ALL SELECT 'archive assignments',assignment_id,to_jsonb(a) FROM public.class_assignments a JOIN historical y USING(school_year_id)
  WHERE y.year_label='2024-2025'
 UNION ALL SELECT 'archive advisories',section_id,to_jsonb(a) FROM academic.advisories a JOIN historical y USING(school_year_id)
  WHERE y.year_label='2024-2025'
 UNION ALL SELECT 'archive derived grades',r.grading_period_id,to_jsonb(r) FROM academic.reporting_period_results r
  JOIN historical y USING(school_year_id) WHERE y.year_label='2024-2025'
 UNION ALL SELECT 'prior derived grades',r.grading_period_id,to_jsonb(r) FROM academic.reporting_period_results r
  JOIN historical y USING(school_year_id) WHERE y.year_label='2025-2026'
)
SELECT object,count(*) AS records,md5(string_agg(md5(row::text),'' ORDER BY id,md5(row::text))) AS fingerprint
FROM rows GROUP BY object ORDER BY object;
