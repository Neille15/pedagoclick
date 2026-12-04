BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS (SELECT FROM public.schema_migrations WHERE version='009-learner-identity') AS migrate \gset
\if :migrate
ALTER TABLE public.students ADD COLUMN student_id bigint GENERATED ALWAYS AS IDENTITY,
    ADD COLUMN entry_year smallint, ADD COLUMN fixture_key text;
ALTER TABLE public.students ADD UNIQUE(student_id), ADD UNIQUE(fixture_key);
CREATE TABLE academic.student_number_aliases (
    previous_number varchar(15) PRIMARY KEY,
    student_id bigint NOT NULL REFERENCES public.students(student_id)
);
REVOKE ALL ON academic.student_number_aliases FROM PUBLIC;
CREATE TEMP TABLE learner_identity ON COMMIT DROP AS
SELECT st.student_number AS previous_number, st.student_id,
  min(left(y.year_label,4)::integer - substring(s.grade_level FROM '[1-6]$')::integer + 1) AS inferred_year
FROM public.students st LEFT JOIN public.enrollments e USING(student_number)
LEFT JOIN public.sections s USING(section_id)
LEFT JOIN public.school_years y USING(school_year_id)
GROUP BY st.student_number,st.student_id;
-- Determine the cohort from the first enrollment. A subsequent repetition cannot change it.
UPDATE learner_identity m SET inferred_year=first_year.cohort
FROM (
  SELECT DISTINCT ON (e.student_number) e.student_number,
    left(y.year_label,4)::integer - substring(s.grade_level FROM '[1-6]$')::integer + 1 AS cohort
  FROM public.enrollments e JOIN public.school_years y USING(school_year_id)
  JOIN public.sections s USING(section_id) ORDER BY e.student_number,y.year_label
) first_year WHERE m.previous_number=first_year.student_number;
-- Unenrolled benchmark identities keep a reversible fixture key pending their separate relocation.
UPDATE public.students st SET fixture_key=CASE WHEN m.previous_number LIKE 'PC24-%' THEN 'school-2024:'||m.previous_number
   WHEN m.previous_number ~ '^TEST-[0-9]{5}$' AND inferred_year IS NULL THEN 'legacy-benchmark:'||m.previous_number END,
   entry_year=m.inferred_year
FROM learner_identity m WHERE st.student_id=m.student_id;
CREATE SEQUENCE academic.student_number_sequence AS integer MINVALUE 1 MAXVALUE 999999;
CREATE FUNCTION academic.next_student_number(year smallint) RETURNS varchar
LANGUAGE sql VOLATILE STRICT SET search_path=pg_catalog AS $$
 SELECT lpad((year%100)::text,2,'0')||'-'||lpad(nextval('academic.student_number_sequence')::text,6,'0')
$$;
ALTER TABLE learner_identity ADD COLUMN new_number varchar(15);
WITH ordered AS (
 SELECT student_id,inferred_year,row_number() OVER(ORDER BY previous_number COLLATE "C") n
 FROM learner_identity WHERE inferred_year IS NOT NULL
)
UPDATE learner_identity m SET new_number=lpad((o.inferred_year%100)::text,2,'0')||'-'||lpad(o.n::text,6,'0')
FROM ordered o WHERE m.student_id=o.student_id;
SELECT setval('academic.student_number_sequence',greatest(1,count(*)), count(*)>0) FROM learner_identity WHERE new_number IS NOT NULL;
DO $$ BEGIN
 IF EXISTS(SELECT FROM learner_identity m JOIN public.students s ON s.student_number=m.new_number WHERE m.student_id<>s.student_id)
 THEN RAISE EXCEPTION 'Student number collision'; END IF;
END $$;

ALTER TABLE public.enrollments DROP CONSTRAINT enrollments_student_number_fkey;
ALTER TABLE public.student_scores DROP CONSTRAINT student_scores_student_number_fkey;
ALTER TABLE public.score_audit_log DROP CONSTRAINT score_audit_log_student_number_fkey;
ALTER TABLE academic.sync_receipts DROP CONSTRAINT sync_receipts_learner_fkey;
-- This transaction locks affected tables and rewrites only identifiers. Semantic guard
-- triggers resume before any changes become visible.
ALTER TABLE public.enrollments DISABLE TRIGGER keep_scored_enrollment;
ALTER TABLE public.student_scores DISABLE TRIGGER student_scores_max;
ALTER TABLE public.student_scores DISABLE TRIGGER check_roster_score;
UPDATE public.enrollments e SET student_number=m.new_number FROM learner_identity m WHERE e.student_number=m.previous_number AND m.new_number IS NOT NULL;
UPDATE public.student_scores s SET student_number=m.new_number FROM learner_identity m WHERE s.student_number=m.previous_number AND m.new_number IS NOT NULL;
UPDATE public.score_audit_log a SET student_number=m.new_number FROM learner_identity m WHERE a.student_number=m.previous_number AND m.new_number IS NOT NULL;
UPDATE academic.sync_receipts r SET learner=m.new_number FROM learner_identity m WHERE r.learner=m.previous_number AND m.new_number IS NOT NULL;
UPDATE warehouse.learners l SET source_number=m.new_number FROM learner_identity m WHERE l.source_number=m.previous_number AND m.new_number IS NOT NULL;
UPDATE public.students s SET student_number=m.new_number FROM learner_identity m WHERE s.student_id=m.student_id AND m.new_number IS NOT NULL;
INSERT INTO academic.student_number_aliases SELECT previous_number,student_id FROM learner_identity WHERE new_number IS NOT NULL AND previous_number<>new_number;
ALTER TABLE public.enrollments ENABLE TRIGGER keep_scored_enrollment;
ALTER TABLE public.student_scores ENABLE TRIGGER student_scores_max;
ALTER TABLE public.student_scores ENABLE TRIGGER check_roster_score;
ALTER TABLE public.enrollments ADD FOREIGN KEY(student_number) REFERENCES public.students(student_number);
ALTER TABLE public.student_scores ADD FOREIGN KEY(student_number) REFERENCES public.students(student_number);
ALTER TABLE public.score_audit_log ADD FOREIGN KEY(student_number) REFERENCES public.students(student_number);
ALTER TABLE academic.sync_receipts ADD FOREIGN KEY(learner) REFERENCES public.students(student_number);
ALTER TABLE public.students ADD CHECK(entry_year IS NULL OR student_number ~ '^[0-9]{2}-[0-9]{6}$'),
 ADD CHECK(entry_year IS NULL OR left(student_number,2)=lpad((entry_year%100)::text,2,'0'));
CREATE UNIQUE INDEX student_number_sequence_unique ON public.students(right(student_number,6)) WHERE entry_year IS NOT NULL;
ALTER TABLE public.enrollments ADD COLUMN student_id bigint;
UPDATE public.enrollments e SET student_id=s.student_id FROM public.students s WHERE s.student_number=e.student_number;
ALTER TABLE public.students ADD UNIQUE(student_id,student_number);
ALTER TABLE public.enrollments ALTER COLUMN student_id SET NOT NULL, ADD UNIQUE(student_id,school_year_id),
 ADD FOREIGN KEY(student_id,student_number) REFERENCES public.students(student_id,student_number);
CREATE FUNCTION academic.enrollment_identity() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 SELECT student_id INTO STRICT NEW.student_id FROM public.students WHERE student_number=NEW.student_number;
 RETURN NEW;
END $$;
CREATE TRIGGER enrollment_identity BEFORE INSERT OR UPDATE OF student_number ON public.enrollments
 FOR EACH ROW EXECUTE FUNCTION academic.enrollment_identity();
CREATE FUNCTION academic.keep_student_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.student_id,NEW.student_number,NEW.entry_year) IS DISTINCT FROM (OLD.student_id,OLD.student_number,OLD.entry_year) THEN
   RAISE EXCEPTION 'Student identity is immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER keep_student_identity BEFORE UPDATE ON public.students FOR EACH ROW EXECUTE FUNCTION academic.keep_student_identity();
INSERT INTO public.schema_migrations(version) VALUES('009-learner-identity');
\endif
COMMIT;
