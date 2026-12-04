BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='013-academic-relationships') AS migrate \gset
\if :migrate
ALTER TABLE public.enrollments ADD UNIQUE(enrollment_id,section_id,school_year_id,student_number);
ALTER TABLE public.class_assignments ADD UNIQUE(assignment_id,section_id,school_year_id);
ALTER TABLE public.grading_periods ADD UNIQUE(grading_period_id,school_year_id);
ALTER TABLE public.assessment_items ADD COLUMN school_year_id integer, ADD COLUMN section_id integer;
UPDATE public.assessment_items i SET school_year_id=a.school_year_id,section_id=a.section_id
 FROM public.class_assignments a WHERE a.assignment_id=i.assignment_id;
ALTER TABLE public.assessment_items ALTER COLUMN school_year_id SET NOT NULL,ALTER COLUMN section_id SET NOT NULL,
 DROP CONSTRAINT assessment_items_assignment_id_fkey,
 ADD FOREIGN KEY(assignment_id,section_id,school_year_id) REFERENCES public.class_assignments(assignment_id,section_id,school_year_id),
 ADD FOREIGN KEY(grading_period_id,school_year_id) REFERENCES public.grading_periods(grading_period_id,school_year_id),
 ADD UNIQUE(item_id,section_id,school_year_id);
CREATE FUNCTION academic.assessment_context() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 SELECT section_id,school_year_id INTO STRICT NEW.section_id,NEW.school_year_id
 FROM public.class_assignments WHERE assignment_id=NEW.assignment_id;
 RETURN NEW;
END $$;
CREATE TRIGGER assessment_context BEFORE INSERT OR UPDATE OF assignment_id ON public.assessment_items
 FOR EACH ROW EXECUTE FUNCTION academic.assessment_context();

ALTER TABLE public.student_scores ADD COLUMN enrollment_id integer,ADD COLUMN section_id integer,ADD COLUMN school_year_id integer;
UPDATE public.student_scores s SET enrollment_id=e.enrollment_id,section_id=e.section_id,school_year_id=e.school_year_id
FROM public.assessment_items i JOIN public.enrollments e USING(section_id,school_year_id)
WHERE s.item_id=i.item_id AND s.student_number=e.student_number;
ALTER TABLE public.student_scores ALTER COLUMN enrollment_id SET NOT NULL, ALTER COLUMN section_id SET NOT NULL,
 ALTER COLUMN school_year_id SET NOT NULL, DROP CONSTRAINT student_scores_item_id_fkey,
 ADD FOREIGN KEY(enrollment_id,section_id,school_year_id,student_number)
   REFERENCES public.enrollments(enrollment_id,section_id,school_year_id,student_number),
 ADD FOREIGN KEY(item_id,section_id,school_year_id) REFERENCES public.assessment_items(item_id,section_id,school_year_id),
 ADD UNIQUE(enrollment_id,item_id);
CREATE FUNCTION academic.score_context() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 SELECT e.enrollment_id,e.section_id,e.school_year_id INTO STRICT NEW.enrollment_id,NEW.section_id,NEW.school_year_id
 FROM public.assessment_items i JOIN public.enrollments e USING(section_id,school_year_id)
 WHERE i.item_id=NEW.item_id AND e.student_number=NEW.student_number;
 RETURN NEW;
END $$;
CREATE TRIGGER score_context BEFORE INSERT OR UPDATE OF student_number,item_id ON public.student_scores
 FOR EACH ROW EXECUTE FUNCTION academic.score_context();

ALTER TABLE warehouse.readiness ADD FOREIGN KEY(section_id) REFERENCES warehouse.sections,
 ADD FOREIGN KEY(period_id) REFERENCES warehouse.periods;
ALTER TABLE warehouse.learners ADD COLUMN source_student_id bigint;
UPDATE warehouse.learners w SET source_student_id=s.student_id
 FROM public.students s WHERE w.source_number=s.student_number;
ALTER TABLE warehouse.learners ALTER COLUMN source_student_id SET NOT NULL,ADD UNIQUE(source_student_id);
CREATE OR REPLACE PROCEDURE staging.refresh() LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE started timestamptz:=clock_timestamp(); source_rows bigint; loaded bigint; source_points numeric; target_points numeric;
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
 INSERT INTO warehouse.opportunities SELECT l.learner_key,o.item_id,o.section_id,o.subject_id,o.grading_period_id,o.max_score,o.score
 FROM academic.opportunities o JOIN public.students s USING(student_number)
 JOIN warehouse.learners l ON l.source_student_id=s.student_id;
 SELECT count(*),coalesce(sum(score),0) INTO source_rows,source_points FROM academic.opportunities;
 SELECT count(*),coalesce(sum(score),0) INTO loaded,target_points FROM warehouse.opportunities;
 IF (loaded,target_points) IS DISTINCT FROM (source_rows,source_points) THEN RAISE EXCEPTION 'Reconciliation failed'; END IF;
 DELETE FROM warehouse.readiness;
 INSERT INTO warehouse.readiness SELECT section_id,grading_period_id,count(*),count(*) FILTER(WHERE complete)
 FROM (SELECT section_id,grading_period_id,student_number,bool_and(grade IS NOT NULL) complete FROM academic.quarter_results GROUP BY 1,2,3) q GROUP BY 1,2;
 INSERT INTO warehouse.loads(started_at,finished_at,source_count,loaded_count,points) VALUES(started,clock_timestamp(),source_rows,loaded,target_points);
END $$;
INSERT INTO public.schema_migrations(version) VALUES('013-academic-relationships');
\endif
COMMIT;
