-- Academic records whose identity and contents must survive a staffing change.
SELECT 'scores', count(*), md5(string_agg(to_jsonb(s)::text, '|' ORDER BY score_id)) FROM public.student_scores s;
SELECT 'assessments', count(*), md5(string_agg(to_jsonb(i)::text, '|' ORDER BY item_id)) FROM public.assessment_items i;
SELECT 'assignment context', count(*), md5(string_agg(
  (to_jsonb(a) - ARRAY['teacher_user_id','assigned_by_user_id','assigned_at'])::text, '|' ORDER BY assignment_id))
FROM public.class_assignments a;
SELECT 'advisories', count(*), md5(string_agg(to_jsonb(a)::text, '|' ORDER BY school_year_id,section_id))
FROM academic.advisories a;
SELECT 'historical teaching', count(*), md5(string_agg(to_jsonb(a)::text, '|' ORDER BY assignment_id))
FROM public.class_assignments a JOIN public.school_years y USING(school_year_id) WHERE y.year_label <> '2026-2027';
