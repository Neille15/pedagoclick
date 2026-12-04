BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='015-reporting-policy') AS migrate \gset
\if :migrate
CREATE VIEW academic.term_component_weights AS
SELECT c.school_year_id,c.grade_level,c.subject_id,b.component,b.part,b.domain,b.weight
FROM academic.curriculum c CROSS JOIN LATERAL (
 SELECT 'EX' AS component,exam_part_code AS part,NULL::text AS domain,c.qa*share_percent/100 AS weight FROM public.examination_parts
 UNION ALL SELECT 'WW',NULL,NULL,c.ww WHERE NOT (c.reporting_area='GMRC' AND c.grade_level IN('Grade 4','Grade 5','Grade 6'))
 UNION ALL SELECT 'PT',NULL,NULL,c.pt WHERE NOT (c.reporting_area='GMRC' AND c.grade_level IN('Grade 4','Grade 5','Grade 6'))
 UNION ALL SELECT k.component,NULL,k.domain,k.weight
 FROM (VALUES('WW','cognitive',10),('WW','affective',10),('PT','cognitive',10),('PT','affective',10),('PT','behavioral',30)) k(component,domain,weight)
 WHERE c.reporting_area='GMRC' AND c.grade_level IN('Grade 4','Grade 5','Grade 6')
) b WHERE c.result_kind='term';

CREATE VIEW academic.term_results AS
WITH component_results AS (
 SELECT e.enrollment_id,i.assignment_id,i.grading_period_id,i.component_code,i.exam_part_code,i.assessment_domain,
 CASE WHEN count(s.score)=count(*) THEN 100*sum(s.score)/sum(i.max_score) END percentage
 FROM public.assessment_items i JOIN public.class_assignments a USING(assignment_id)
 JOIN academic.curriculum c ON (c.school_year_id,c.grade_level,c.subject_id)=(a.school_year_id,a.grade_level,a.subject_id)
 JOIN public.enrollments e ON (e.school_year_id,e.section_id)=(i.school_year_id,i.section_id)
 LEFT JOIN public.student_scores s ON (s.enrollment_id,s.item_id)=(e.enrollment_id,i.item_id)
 WHERE c.result_kind='term'
 GROUP BY e.enrollment_id,i.assignment_id,i.grading_period_id,i.component_code,i.exam_part_code,i.assessment_domain
), initial AS (
 SELECT e.enrollment_id,e.student_number,a.school_year_id,a.section_id,p.grading_period_id,a.subject_id,c.reporting_area,
 CASE WHEN count(r.percentage)=count(*) THEN round(sum(w.weight*r.percentage)/100,2) END initial
 FROM public.class_assignments a JOIN academic.curriculum c USING(school_year_id,grade_level,subject_id)
 JOIN public.enrollments e USING(section_id,school_year_id) JOIN public.grading_periods p USING(school_year_id)
 JOIN academic.term_component_weights w USING(school_year_id,grade_level,subject_id)
 LEFT JOIN component_results r ON (r.enrollment_id,r.assignment_id,r.grading_period_id,r.component_code)=
   (e.enrollment_id,a.assignment_id,p.grading_period_id,w.component)
   AND r.exam_part_code IS NOT DISTINCT FROM w.part AND r.assessment_domain IS NOT DISTINCT FROM w.domain
 GROUP BY e.enrollment_id,e.student_number,a.school_year_id,a.section_id,p.grading_period_id,a.subject_id,c.reporting_area
)
SELECT x.enrollment_id,x.student_number,x.school_year_id,x.section_id,x.grading_period_id,x.reporting_area,
 CASE WHEN count(t.transmuted_grade)=count(*) THEN round(avg(t.transmuted_grade))::integer END grade
FROM initial x LEFT JOIN public.transmutation_table t ON x.initial BETWEEN t.initial_grade_from AND t.initial_grade_to
GROUP BY 1,2,3,4,5,6;

CREATE VIEW academic.descriptive_results AS
WITH findings AS (
 SELECT e.enrollment_id,e.student_number,a.school_year_id,a.section_id,c.reporting_area,p.grading_period_id,
 count(i.item_id) observations,count(d.level) recorded,
 mode() WITHIN GROUP(ORDER BY d.level) AS fixture_level
 FROM public.class_assignments a JOIN academic.curriculum c USING(school_year_id,grade_level,subject_id)
 JOIN public.enrollments e USING(school_year_id,section_id) JOIN public.grading_periods p USING(school_year_id)
 LEFT JOIN public.assessment_items i ON (i.assignment_id,i.grading_period_id)=(a.assignment_id,p.grading_period_id)
 LEFT JOIN academic.descriptive_observations d ON (d.enrollment_id,d.item_id)=(e.enrollment_id,i.item_id)
 WHERE c.result_kind='descriptive'
 GROUP BY 1,2,3,4,5,6
)
SELECT enrollment_id,student_number,school_year_id,section_id,reporting_area,grading_period_id,
 CASE WHEN observations>0 AND observations=recorded THEN fixture_level END AS suggested_level
FROM findings;
COMMENT ON VIEW academic.descriptive_results IS
 'Synthetic evidence summary for rehearsal. The official descriptive rating requires teacher judgment.';

CREATE VIEW academic.reporting_period_results AS
SELECT q.student_number,q.school_year_id,q.section_id,q.reporting_area,q.grading_period_id,q.grade,NULL::text descriptor
FROM academic.quarter_results q
UNION ALL
SELECT t.student_number,t.school_year_id,t.section_id,t.reporting_area,t.grading_period_id,t.grade,NULL::text
FROM academic.term_results t
UNION ALL
SELECT d.student_number,d.school_year_id,d.section_id,d.reporting_area,d.grading_period_id,NULL::integer,d.suggested_level::text
FROM academic.descriptive_results d;
INSERT INTO public.schema_migrations(version) VALUES('015-reporting-policy');
\endif
COMMIT;
