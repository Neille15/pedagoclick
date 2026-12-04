-- Run with psql -X -v ON_ERROR_STOP=1 after 001-workflow.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(1608123);
CREATE TABLE IF NOT EXISTS public.schema_migrations(version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='002-academic') AS migrate \gset
\if :migrate
CREATE SCHEMA academic;
ALTER TABLE public.school_years ADD COLUMN period_count integer NOT NULL DEFAULT 3 CHECK(period_count IN (3,4)),
  ADD UNIQUE(school_year_id,period_count);
ALTER TABLE public.grading_periods DROP CONSTRAINT grading_periods_term_number_check,
  ADD COLUMN period_count integer NOT NULL DEFAULT 3,
  ADD CHECK(term_number BETWEEN 1 AND period_count),
  ADD FOREIGN KEY(school_year_id,period_count) REFERENCES public.school_years(school_year_id,period_count),
  ADD CHECK(end_date >= start_date);
CREATE TABLE academic.advisories(
  school_year_id integer REFERENCES public.school_years, section_id integer REFERENCES public.sections,
  adviser_user_id integer NOT NULL REFERENCES public.users, PRIMARY KEY(school_year_id,section_id)
);
-- Only current-year ownership is evidenced by the legacy section pointer.
INSERT INTO academic.advisories
SELECT DISTINCT e.school_year_id,s.section_id,s.adviser_user_id FROM public.sections s
JOIN public.enrollments e USING(section_id) JOIN public.school_years y USING(school_year_id)
WHERE y.is_current AND s.adviser_user_id IS NOT NULL;
CREATE TABLE academic.curriculum(
  school_year_id integer REFERENCES public.school_years, grade_level text, subject_id integer REFERENCES public.subjects,
  reporting_area text NOT NULL, ww integer NOT NULL CHECK(ww BETWEEN 0 AND 100),
  pt integer NOT NULL CHECK(pt BETWEEN 0 AND 100), qa integer NOT NULL CHECK(qa BETWEEN 0 AND 100),
  PRIMARY KEY(school_year_id,grade_level,subject_id),CHECK(ww+pt+qa=100)
);
CREATE TABLE academic.annual_outcomes(
  enrollment_id integer PRIMARY KEY REFERENCES public.enrollments,
  outcome text NOT NULL CHECK(outcome IN ('Promoted','Completed','Retained','Incomplete'))
);
CREATE TABLE academic.sync_receipts(
  actor integer REFERENCES public.users, operation_id uuid, item_id integer NOT NULL REFERENCES public.assessment_items,
  learner varchar(15) NOT NULL REFERENCES public.students, expected_version bigint NOT NULL,
  points numeric(6,2) NOT NULL, result_version bigint NOT NULL, PRIMARY KEY(actor,operation_id)
);
ALTER TABLE public.student_scores ADD COLUMN revision bigint NOT NULL DEFAULT 1;
CREATE FUNCTION academic.score_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.revision := OLD.revision + (NEW.score IS DISTINCT FROM OLD.score)::integer;
 RETURN NEW;
END $$;
CREATE TRIGGER revision BEFORE UPDATE ON public.student_scores FOR EACH ROW EXECUTE FUNCTION academic.score_revision();
INSERT INTO public.grade_components VALUES ('QA','Quarterly Assessment');
CREATE FUNCTION academic.check_item() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE assignment_year integer; periods integer;
BEGIN
 SELECT school_year_id INTO STRICT assignment_year FROM class_assignments WHERE assignment_id=NEW.assignment_id;
 SELECT period_count INTO STRICT periods FROM grading_periods WHERE grading_period_id=NEW.grading_period_id AND school_year_id=assignment_year;
 IF (periods=3 AND NEW.component_code='QA') OR (periods=4 AND NEW.component_code='EX') THEN
   RAISE EXCEPTION 'Assessment component incompatible with calendar';
 END IF;
 IF TG_OP='UPDATE' AND NEW.max_score<OLD.max_score AND EXISTS(SELECT FROM student_scores WHERE item_id=OLD.item_id AND score>NEW.max_score) THEN
   RAISE EXCEPTION 'Existing score exceeds revised maximum';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_item BEFORE INSERT OR UPDATE ON public.assessment_items FOR EACH ROW EXECUTE FUNCTION academic.check_item();
CREATE OR REPLACE FUNCTION public.enforce_assessment_score_max() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE maximum integer;
BEGIN
 SELECT i.max_score INTO STRICT maximum FROM assessment_items i JOIN class_assignments a USING(assignment_id)
 JOIN enrollments e ON (e.section_id,e.school_year_id)=(a.section_id,a.school_year_id)
 WHERE i.item_id=NEW.item_id AND e.student_number=NEW.student_number FOR SHARE OF i,a,e;
 IF NEW.score>maximum THEN RAISE EXCEPTION 'Score exceeds the assessment maximum' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE VIEW academic.opportunities AS
SELECT e.student_number,e.section_id,e.school_year_id,a.subject_id,a.assignment_id,p.grading_period_id,
 i.item_id,i.component_code,i.max_score,s.score
FROM public.enrollments e JOIN public.class_assignments a USING(section_id,school_year_id)
JOIN public.assessment_items i USING(assignment_id)
JOIN public.grading_periods p ON (p.grading_period_id,p.school_year_id)=(i.grading_period_id,e.school_year_id)
LEFT JOIN public.student_scores s ON (s.student_number,s.item_id)=(e.student_number,i.item_id);
-- DO 8 s. 2015 Appendix B: 60 maps to 75, 98.40 maps to 99, exactly 100 maps to 100.
CREATE FUNCTION academic.transmute_2015(initial numeric) RETURNS integer IMMUTABLE STRICT LANGUAGE sql AS $$
 SELECT CASE WHEN initial=100 THEN 100 WHEN initial>=60 THEN 75+floor((initial-60)/1.6)::integer
 ELSE 60+floor(initial/4)::integer END
$$;
CREATE VIEW academic.quarter_results AS
WITH scores AS (
 SELECT student_number,school_year_id,section_id,subject_id,grading_period_id,component_code,
 CASE WHEN count(score)=count(*) THEN 100*sum(score)/sum(max_score) END AS pct
 FROM academic.opportunities GROUP BY 1,2,3,4,5,6
), component_grades AS (
 SELECT e.student_number,e.school_year_id,e.section_id,c.reporting_area,p.grading_period_id,c.subject_id,
 academic.transmute_2015(round((c.ww*max(pct) FILTER(WHERE component_code='WW')+
 c.pt*max(pct) FILTER(WHERE component_code='PT')+c.qa*max(pct) FILTER(WHERE component_code='QA'))/100,2)) AS grade
 FROM public.enrollments e JOIN public.sections sec USING(section_id)
 JOIN academic.curriculum c ON c.school_year_id=e.school_year_id AND c.grade_level=sec.grade_level
 JOIN public.grading_periods p ON p.school_year_id=e.school_year_id AND p.period_count=4
 LEFT JOIN scores s ON (s.student_number,s.section_id,s.school_year_id,s.subject_id,s.grading_period_id)=
 (e.student_number,e.section_id,e.school_year_id,c.subject_id,p.grading_period_id)
 GROUP BY e.student_number,e.school_year_id,e.section_id,c.reporting_area,p.grading_period_id,c.subject_id,c.ww,c.pt,c.qa
)
SELECT student_number,school_year_id,section_id,reporting_area,grading_period_id,
 CASE WHEN count(grade)=count(*) THEN round(avg(grade))::integer END AS grade
FROM component_grades GROUP BY 1,2,3,4,5;
CREATE VIEW academic.final_results AS
SELECT student_number,school_year_id,section_id,reporting_area,
 CASE WHEN count(grade)=4 AND NOT bool_or(p.is_open) THEN round(avg(grade))::integer END AS grade
FROM academic.quarter_results q JOIN public.grading_periods p USING(grading_period_id,school_year_id) GROUP BY 1,2,3,4;
INSERT INTO public.schema_migrations(version) VALUES('002-academic');
\endif
COMMIT;
