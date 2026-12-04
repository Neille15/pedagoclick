BEGIN;
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='005-warehouse') AS migrate \gset
\if :migrate
CREATE SCHEMA staging;
CREATE SCHEMA warehouse;
CREATE TABLE warehouse.learners(learner_key bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, source_number varchar(15) UNIQUE NOT NULL);
CREATE TABLE warehouse.sections(section_id integer PRIMARY KEY,grade_level text NOT NULL, section_name text NOT NULL);
CREATE TABLE warehouse.subjects(subject_id integer PRIMARY KEY, subject_name text NOT NULL);
CREATE TABLE warehouse.periods(period_id integer PRIMARY KEY,year_label text NOT NULL,period_number integer NOT NULL);
CREATE TABLE warehouse.assessments(item_id integer PRIMARY KEY,component text NOT NULL);
CREATE TABLE warehouse.opportunities(
 learner_key bigint REFERENCES warehouse.learners, item_id integer REFERENCES warehouse.assessments,
 section_id integer NOT NULL REFERENCES warehouse.sections,subject_id integer NOT NULL REFERENCES warehouse.subjects,
 period_id integer NOT NULL REFERENCES warehouse.periods,max_score integer NOT NULL,score numeric,
 PRIMARY KEY(learner_key,item_id)
);
CREATE TABLE warehouse.loads(run_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 started_at timestamptz NOT NULL,finished_at timestamptz NOT NULL, source_count bigint NOT NULL, loaded_count bigint NOT NULL, points numeric NOT NULL);
CREATE TABLE warehouse.readiness(section_id integer,period_id integer,eligible bigint NOT NULL,ready bigint NOT NULL, PRIMARY KEY(section_id,period_id));
CREATE VIEW warehouse.completion AS SELECT section_id,subject_id,period_id,count(*) eligible,count(score) encoded FROM warehouse.opportunities GROUP BY 1,2,3;
CREATE VIEW warehouse.missing_by_component AS SELECT section_id,period_id,component,count(*) FILTER(WHERE score IS NULL) missing
 FROM warehouse.opportunities JOIN warehouse.assessments USING(item_id) GROUP BY 1,2,3;
CREATE PROCEDURE staging.refresh() LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE started timestamptz:=clock_timestamp(); source_rows bigint; loaded bigint; source_points numeric; target_points numeric;
BEGIN
 IF current_setting('transaction_isolation') NOT IN ('repeatable read','serializable') THEN RAISE EXCEPTION 'Refresh requires repeatable-read transaction'; END IF;
 IF NOT pg_try_advisory_xact_lock(1608124) THEN RAISE EXCEPTION 'Refresh already active'; END IF;
 INSERT INTO warehouse.learners(source_number) SELECT DISTINCT student_number FROM public.enrollments ORDER BY 1 ON CONFLICT DO NOTHING;
 INSERT INTO warehouse.sections SELECT section_id,grade_level,section_name FROM public.sections ON CONFLICT(section_id) DO UPDATE SET grade_level=excluded.grade_level,section_name=excluded.section_name;
 INSERT INTO warehouse.subjects SELECT subject_id,subject_name FROM public.subjects ON CONFLICT(subject_id) DO UPDATE SET subject_name=excluded.subject_name;
 INSERT INTO warehouse.periods SELECT grading_period_id,year_label,term_number FROM public.grading_periods JOIN public.school_years USING(school_year_id)
 ON CONFLICT(period_id) DO UPDATE SET year_label=excluded.year_label,period_number=excluded.period_number;
 INSERT INTO warehouse.assessments SELECT item_id,component_code FROM public.assessment_items ON CONFLICT(item_id) DO UPDATE SET component=excluded.component;
 DELETE FROM warehouse.opportunities;
 INSERT INTO warehouse.opportunities SELECT l.learner_key,o.item_id,o.section_id,o.subject_id,o.grading_period_id,o.max_score,o.score
 FROM academic.opportunities o JOIN warehouse.learners l ON l.source_number=o.student_number;
 SELECT count(*),coalesce(sum(score),0) INTO source_rows,source_points FROM academic.opportunities;
 SELECT count(*),coalesce(sum(score),0) INTO loaded,target_points FROM warehouse.opportunities;
 IF (loaded,target_points) IS DISTINCT FROM (source_rows,source_points) THEN RAISE EXCEPTION 'Reconciliation failed'; END IF;
 DELETE FROM warehouse.readiness;
 INSERT INTO warehouse.readiness SELECT section_id,grading_period_id,count(*),count(*) FILTER(WHERE complete)
 FROM (SELECT section_id,grading_period_id,student_number,bool_and(grade IS NOT NULL) complete FROM academic.quarter_results GROUP BY 1,2,3) q GROUP BY 1,2;
 INSERT INTO warehouse.loads(started_at,finished_at,source_count,loaded_count,points) VALUES(started,clock_timestamp(),source_rows,loaded,target_points);
END $$;
REVOKE ALL ON PROCEDURE staging.refresh() FROM PUBLIC;
GRANT USAGE ON SCHEMA staging TO pc_etl;
GRANT EXECUTE ON PROCEDURE staging.refresh() TO pc_etl;
GRANT USAGE ON SCHEMA warehouse TO pc_analytics;
GRANT SELECT ON warehouse.completion,warehouse.missing_by_component,warehouse.readiness,warehouse.periods,warehouse.subjects,warehouse.sections,warehouse.loads TO pc_analytics;
INSERT INTO public.schema_migrations(version) VALUES('005-warehouse');
\endif
COMMIT;
