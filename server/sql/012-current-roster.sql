BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='012-current-roster') AS migrate \gset
\if :migrate
CREATE TEMP TABLE current_year ON COMMIT DROP AS SELECT school_year_id FROM public.school_years WHERE year_label='2026-2027' AND period_count=3;
DO $$ BEGIN
 IF (SELECT count(*) FROM current_year)<>1 OR (SELECT count(*) FROM public.enrollments JOIN current_year USING(school_year_id))<>8
 THEN RAISE EXCEPTION 'Current roster baseline changed'; END IF;
END $$;
INSERT INTO academic.section_offerings(school_year_id,section_id,grade_level,section_name)
SELECT y.school_year_id,s.section_id,s.grade_level,s.section_name
FROM current_year y CROSS JOIN public.sections s JOIN academic.section_names n ON (n.grade_level,n.display_name)=(s.grade_level,s.section_name)
WHERE NOT EXISTS(SELECT FROM academic.section_offerings o WHERE o.school_year_id=y.school_year_id AND o.normalized_name=n.normalized_name);
WITH available AS (
 SELECT l.user_id,row_number() OVER(ORDER BY l.previous_username) pos
 FROM academic.username_aliases l JOIN public.users u USING(user_id)
 WHERE l.previous_username LIKE 'pc24-%' AND u.user_role='Adviser' AND u.account_status='Active'
 AND NOT EXISTS(SELECT FROM academic.advisories a JOIN current_year USING(school_year_id) WHERE a.adviser_user_id=l.user_id)
), vacancy AS (
 SELECT o.*,row_number() OVER(ORDER BY o.grade_level,o.section_name) pos
 FROM academic.section_offerings o JOIN current_year USING(school_year_id)
 WHERE NOT EXISTS(SELECT FROM academic.advisories a WHERE (a.school_year_id,a.section_id)=(o.school_year_id,o.section_id))
)
INSERT INTO academic.advisories(school_year_id,section_id,adviser_user_id)
SELECT v.school_year_id,v.section_id,a.user_id FROM vacancy v JOIN available a USING(pos);
INSERT INTO public.students(student_number,first_name,last_name,entry_year,fixture_key)
SELECT academic.next_student_number(2026::smallint),
 (ARRAY['Althea','Anton','Bea','Celine','Dante','Enzo','Fatima','Hana','Inez','Jose','Karina','Lucia','Marco','Nico','Olivia','Ramon','Sara','Teresa','Victor','Yana'])[(n%20)+1],
 (ARRAY['Aguilar','Balagtas','Cruz','De Leon','Estrella'])[(n/20)+1],
 2026,'school-2026-intake:'||n FROM generate_series(0,91) n;
WITH intake AS (
 SELECT student_number,'Grade 1' AS grade_level FROM public.students WHERE fixture_key LIKE 'school-2026-intake:%'
 UNION ALL
 SELECT e.student_number,'Grade '||(g.grade_number+1)
 FROM academic.annual_outcomes a JOIN public.enrollments e USING(enrollment_id)
 JOIN public.school_years y USING(school_year_id) JOIN public.sections s USING(section_id)
 JOIN academic.grade_levels g USING(grade_level)
 WHERE y.year_label='2025-2026' AND a.outcome='Promoted' AND g.grade_number<6
), ordered AS (
 SELECT *,row_number() OVER(PARTITION BY grade_level ORDER BY md5('roster-2026/'||student_number),student_number) pos FROM intake
), capacities AS (
 SELECT o.*,
 sum(CASE WHEN o.section_name='Bayanihan' THEN 26 WHEN o.grade_level='Grade 6' THEN 33
 WHEN o.section_name IN ('Sampaguita','Mangga','Tariktik','Narra','Rubi') THEN 30 ELSE 31 END)
 OVER(PARTITION BY o.grade_level ORDER BY o.section_name COLLATE "C") maximum
 FROM academic.section_offerings o JOIN current_year USING(school_year_id)
)
INSERT INTO public.enrollments(student_number,section_id,school_year_id)
SELECT i.student_number,c.section_id,c.school_year_id FROM ordered i
CROSS JOIN LATERAL (SELECT * FROM capacities c WHERE c.grade_level=i.grade_level AND i.pos<=c.maximum ORDER BY c.maximum LIMIT 1) c;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.enrollments JOIN current_year USING(school_year_id))<>560 OR
 (SELECT count(*) FROM academic.advisories JOIN current_year USING(school_year_id))<>18
 THEN RAISE EXCEPTION 'Current roster distribution failed'; END IF;
END $$;
INSERT INTO public.schema_migrations(version) VALUES('012-current-roster');
\endif
COMMIT;
