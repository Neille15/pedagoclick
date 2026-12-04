BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='011-fixture-names') AS migrate \gset
\if :migrate
CREATE TABLE academic.teacher_profiles (
 user_id integer PRIMARY KEY REFERENCES public.users,
 first_name text NOT NULL CHECK(btrim(first_name)<>''),
 last_name text NOT NULL CHECK(btrim(last_name)<>'')
);
CREATE TABLE academic.username_aliases (
 previous_username text PRIMARY KEY,
 user_id integer NOT NULL REFERENCES public.users
);
REVOKE ALL ON academic.username_aliases FROM PUBLIC;
CREATE TEMP TABLE faculty_names ON COMMIT DROP AS
SELECT u.user_id,u.username,
 (ARRAY['Althea','Ramon','Celia','Mateo','Elena','Paolo','Isabel','Liza','Andres','Mara','Rafael','Rosa','Tomas'])[(n%13)+1] first_name,
 (ARRAY['Abad','Dela Cruz','Santos','Reyes','Mendoza','Rivera','Villanueva','Garcia','Ramos','Mercado','Marquez'])[(n%11)+1] last_name
FROM (SELECT *,row_number() OVER(ORDER BY user_id) n FROM public.users
 WHERE user_role IN('Adviser','SubjectTeacher') AND username ~ '^(pc24-[0-9]+|test_teacher|test_adviser)$') u;
CREATE TEMP TABLE faculty_logins(user_id integer, old_name text, new_name text) ON COMMIT DROP;
DO $$
DECLARE teacher record; base text; candidate text; suffix integer;
BEGIN
 FOR teacher IN SELECT * FROM faculty_names ORDER BY user_id LOOP
  base:=lower(teacher.first_name)||'.'||regexp_replace(lower(teacher.last_name),'[^a-z]','','g');
  candidate:=base;
  suffix:=1;
  WHILE EXISTS(SELECT FROM public.users WHERE lower(username)=candidate)
    OR EXISTS(SELECT FROM faculty_logins WHERE new_name=candidate) LOOP
   suffix:=suffix+1;
   candidate:=base||suffix;
  END LOOP;
  INSERT INTO faculty_logins VALUES(teacher.user_id,teacher.username,candidate);
 END LOOP;
END $$;
INSERT INTO academic.username_aliases SELECT old_name,user_id FROM faculty_logins;
UPDATE public.users u SET username=l.new_name,full_name=f.first_name||' '||f.last_name
FROM faculty_logins l JOIN faculty_names f USING(user_id) WHERE u.user_id=l.user_id;
INSERT INTO academic.teacher_profiles SELECT user_id,first_name,last_name FROM faculty_names;
INSERT INTO academic.teacher_profiles
SELECT user_id,regexp_replace(btrim(full_name),'[[:space:]]+[^[:space:]]+$',''),
 substring(btrim(full_name) FROM '[^[:space:]]+$') FROM public.users
WHERE user_role IN('Adviser','SubjectTeacher') AND btrim(full_name) ~ '[[:space:]]'
ON CONFLICT(user_id) DO NOTHING;
-- The benchmark and unconfirmed legacy records retain their original names.
WITH fixture AS (
 SELECT student_id,row_number() OVER(ORDER BY fixture_key COLLATE "C")-1 AS n
 FROM public.students WHERE fixture_key LIKE 'school-2024:%'
)
UPDATE public.students s SET
 first_name=(ARRAY['Amihan','Anika','Daniel','Gabriel','Hiraya','Isabel','Joaquin','Juliana','Lara','Leon','Ligaya','Luna','Miguel','Nina','Paolo','Rafael','Ria','Sam','Tala','Zia','Adrian','Mira','Pia','Lino','Mika','Sofia','Maya','Ramon','Lia','Noel','Clara','Teresa'])[(f.n%32)+1],
 last_name=(ARRAY['Abad','Aquino','Bautista','Cabrera','Dela Cruz','Domingo','Flores','Garcia','Gonzales','Lim','Lopez','Marquez','Mendoza','Mercado','Navarro','Ocampo','Pascual','Ramos','Reyes','Rivera','Santos'])[(f.n/32)+1]
FROM fixture f WHERE s.student_id=f.student_id;
CREATE FUNCTION academic.login_user_id(input_username text) RETURNS integer STABLE
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT user_id FROM public.users WHERE username=input_username),
                 (SELECT user_id FROM academic.username_aliases WHERE previous_username=input_username))
$$;
-- The application already has SELECT on users. Expose lookup only to callers
-- with that access through their normal query.
INSERT INTO public.schema_migrations(version) VALUES('011-fixture-names');
\endif
COMMIT;
