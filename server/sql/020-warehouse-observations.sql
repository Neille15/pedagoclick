BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='020-warehouse-observations') AS migrate \gset
\if :migrate
ALTER TABLE warehouse.opportunities ADD COLUMN observation_level char(1)
 CHECK(observation_level IS NULL OR (score IS NULL AND observation_level IN ('A','B','C','D','E')));

CREATE OR REPLACE PROCEDURE staging.refresh() LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE started timestamptz:=clock_timestamp(); source_rows bigint; loaded bigint; source_points numeric; target_points numeric; source_observations bigint; loaded_observations bigint;
BEGIN
 IF current_setting('transaction_isolation') NOT IN ('repeatable read','serializable') THEN RAISE EXCEPTION 'Refresh requires repeatable-read transaction'; END IF;
 IF NOT pg_try_advisory_xact_lock(1608124) THEN RAISE EXCEPTION 'Refresh already active'; END IF;
 INSERT INTO warehouse.learners(source_number,source_student_id)
 SELECT DISTINCT student_number,student_id FROM public.enrollments ORDER BY 1
 ON CONFLICT(source_student_id) DO UPDATE SET source_number=excluded.source_number;
 INSERT INTO warehouse.sections SELECT DISTINCT ON (section_id) section_id,grade_level,section_name FROM academic.section_offerings
 ORDER BY section_id,school_year_id DESC ON CONFLICT(section_id) DO UPDATE SET grade_level=excluded.grade_level,section_name=excluded.section_name;
 INSERT INTO warehouse.subjects SELECT subject_id,subject_name FROM public.subjects ON CONFLICT(subject_id) DO UPDATE SET subject_name=excluded.subject_name;
 INSERT INTO warehouse.periods SELECT grading_period_id,year_label,term_number FROM public.grading_periods JOIN public.school_years USING(school_year_id)
 ON CONFLICT(period_id) DO UPDATE SET year_label=excluded.year_label,period_number=excluded.period_number;
 INSERT INTO warehouse.assessments SELECT item_id,component_code FROM public.assessment_items ON CONFLICT(item_id) DO UPDATE SET component=excluded.component;
 DELETE FROM warehouse.opportunities;
 INSERT INTO warehouse.opportunities
 SELECT l.learner_key,o.item_id,o.section_id,o.subject_id,o.grading_period_id,o.max_score,o.score,d.level
 FROM academic.opportunities o JOIN public.students s USING(student_number)
 JOIN warehouse.learners l ON l.source_student_id=s.student_id
 LEFT JOIN academic.descriptive_observations d USING(student_number,item_id);
 SELECT count(*),coalesce(sum(score),0) INTO source_rows,source_points FROM academic.opportunities;
 SELECT count(*),coalesce(sum(score),0) INTO loaded,target_points FROM warehouse.opportunities;
 SELECT count(*) INTO source_observations FROM academic.descriptive_observations;
 SELECT count(observation_level) INTO loaded_observations FROM warehouse.opportunities;
 IF (loaded,target_points,loaded_observations) IS DISTINCT FROM (source_rows,source_points,source_observations) THEN RAISE EXCEPTION 'Reconciliation failed'; END IF;
 DELETE FROM warehouse.readiness;
 INSERT INTO warehouse.readiness SELECT section_id,grading_period_id,count(*),count(*) FILTER(WHERE complete)
 FROM (SELECT section_id,grading_period_id,student_number,bool_and(grade IS NOT NULL OR descriptor IS NOT NULL) complete FROM academic.reporting_period_results GROUP BY 1,2,3) q GROUP BY 1,2;
 INSERT INTO warehouse.loads(started_at,finished_at,source_count,loaded_count,points) VALUES(started,clock_timestamp(),source_rows,loaded,target_points);
END $$;
INSERT INTO public.schema_migrations(version) VALUES('020-warehouse-observations');
\endif
COMMIT;
