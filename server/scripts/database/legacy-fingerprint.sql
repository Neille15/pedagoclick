-- Prefix exclusions identify only the synthetic cohort; new columns are excluded.
SELECT count(*),md5(string_agg(to_jsonb(s)::text,'|' ORDER BY student_number)) FROM public.students s WHERE student_number NOT LIKE 'PC24-%';
SELECT count(*),md5(string_agg(to_jsonb(e)::text,'|' ORDER BY enrollment_id)) FROM public.enrollments e WHERE student_number NOT LIKE 'PC24-%';
SELECT count(*),md5(string_agg((to_jsonb(s)-'revision')::text,'|' ORDER BY score_id)) FROM public.student_scores s WHERE student_number NOT LIKE 'PC24-%';
SELECT count(*),md5(string_agg((to_jsonb(u)-'token_version')::text,'|' ORDER BY user_id)) FROM public.users u WHERE username NOT LIKE 'pc24-%';
