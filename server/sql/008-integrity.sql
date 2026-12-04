BEGIN;
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='008-integrity') AS migrate \gset
\if :migrate
-- Guard relationship edits that would invalidate previously recorded grades.
CREATE FUNCTION academic.keep_grade_history() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_TABLE_NAME='enrollments' THEN
   IF EXISTS(SELECT FROM student_scores sc JOIN assessment_items i USING(item_id) JOIN class_assignments a USING(assignment_id)
   WHERE sc.student_number=OLD.student_number AND (a.school_year_id,a.section_id)=(OLD.school_year_id,OLD.section_id))
   THEN RAISE EXCEPTION 'Enrollment has grade history'; END IF;
 ELSIF TG_TABLE_NAME='class_assignments' THEN
   IF EXISTS(SELECT FROM assessment_items WHERE assignment_id=OLD.assignment_id) THEN RAISE EXCEPTION 'Assignment has assessment history'; END IF;
 ELSIF TG_TABLE_NAME='assessment_items' THEN
   IF EXISTS(SELECT FROM student_scores WHERE item_id=OLD.item_id) THEN RAISE EXCEPTION 'Assessment has grade history'; END IF;
 ELSIF EXISTS(SELECT FROM assessment_items WHERE grading_period_id=OLD.grading_period_id) THEN RAISE EXCEPTION 'Period has assessment history';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER keep_scored_enrollment BEFORE DELETE OR UPDATE OF student_number,school_year_id,section_id ON public.enrollments
 FOR EACH ROW EXECUTE FUNCTION academic.keep_grade_history();
CREATE TRIGGER keep_assessed_assignment BEFORE DELETE OR UPDATE OF school_year_id,section_id,subject_id ON public.class_assignments
 FOR EACH ROW EXECUTE FUNCTION academic.keep_grade_history();
CREATE TRIGGER keep_scored_item BEFORE DELETE OR UPDATE OF assignment_id,grading_period_id ON public.assessment_items
 FOR EACH ROW EXECUTE FUNCTION academic.keep_grade_history();
CREATE TRIGGER keep_assessed_period BEFORE UPDATE OF school_year_id ON public.grading_periods FOR EACH ROW EXECUTE FUNCTION academic.keep_grade_history();
CREATE OR REPLACE TRIGGER student_scores_max BEFORE INSERT OR UPDATE OF item_id,student_number,score ON public.student_scores
 FOR EACH ROW EXECUTE FUNCTION public.enforce_assessment_score_max();
CREATE VIEW academic.admin_events WITH(security_barrier=true) AS SELECT l.* FROM public.admin_audit_log l
 WHERE EXISTS(SELECT FROM public.users WHERE user_id=academic.actor() AND user_role='Admin');
CREATE VIEW academic.score_events WITH(security_barrier=true) AS SELECT l.* FROM public.score_audit_log l
 WHERE EXISTS(SELECT FROM public.users WHERE user_id=academic.actor() AND user_role='Admin');
REVOKE SELECT ON public.admin_audit_log,public.score_audit_log FROM pc_administrator;
GRANT SELECT ON academic.admin_events,academic.score_events TO pc_administrator;
CREATE FUNCTION academic.enroll_learner(yr integer,section integer,learner varchar,given_name text,family_name text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE who integer:=academic.actor(); result integer; person students%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT FROM academic.advisories d JOIN users u ON u.user_id=d.adviser_user_id
 WHERE d.school_year_id=yr AND d.section_id=section AND u.user_id=who AND u.user_role='Adviser' AND u.account_status='Active' FOR SHARE OF d,u)
 THEN RAISE EXCEPTION 'Outside advisory roster'; END IF;
 IF length(trim(learner))=0 OR length(trim(given_name))=0 OR length(trim(family_name))=0 THEN RAISE EXCEPTION 'Required learner fields'; END IF;
 INSERT INTO students(student_number,first_name,last_name) VALUES(learner,trim(given_name),trim(family_name)) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT person FROM students WHERE student_number=learner FOR SHARE;
 IF (person.first_name,person.last_name) IS DISTINCT FROM (trim(given_name),trim(family_name)) THEN RAISE EXCEPTION 'Learner identity mismatch'; END IF;
 INSERT INTO enrollments(student_number,school_year_id,section_id) VALUES(learner,yr,section) RETURNING enrollment_id INTO result;
 INSERT INTO admin_audit_log(actor_user_id,action,target,details) VALUES(who,'roster.enroll',result::text,jsonb_build_object('year',yr,'section',section));
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION academic.enroll_learner(integer,integer,varchar,text,text),academic.keep_grade_history() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION academic.enroll_learner(integer,integer,varchar,text,text) TO pc_adviser;
INSERT INTO public.schema_migrations(version) VALUES('008-integrity');
\endif
COMMIT;
