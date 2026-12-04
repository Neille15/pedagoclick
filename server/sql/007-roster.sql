BEGIN;
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='007-roster') AS migrate \gset
\if :migrate
-- End participation without moving or deleting historical grades.
CREATE TABLE academic.roster_exits(
 enrollment_id integer PRIMARY KEY REFERENCES public.enrollments, ended_on date NOT NULL,
 changed_by integer NOT NULL REFERENCES public.users
);
CREATE FUNCTION academic.end_participation(enrollment integer, ended date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE who integer:=academic.actor(); existing date;
BEGIN
 PERFORM 1 FROM enrollments e JOIN academic.advisories d USING(section_id,school_year_id) JOIN users u ON u.user_id=d.adviser_user_id
 WHERE e.enrollment_id=enrollment AND u.user_id=who AND u.user_role='Adviser' AND u.account_status='Active' FOR UPDATE OF e FOR SHARE OF d,u;
 IF NOT FOUND THEN RAISE EXCEPTION 'Outside advisory roster'; END IF;
 SELECT ended_on INTO existing FROM academic.roster_exits WHERE enrollment_id=enrollment;
 IF existing=ended THEN RETURN; END IF;
 INSERT INTO academic.roster_exits VALUES(enrollment,ended,who) ON CONFLICT(enrollment_id) DO UPDATE SET ended_on=excluded.ended_on,changed_by=who;
 INSERT INTO admin_audit_log(actor_user_id,action,target,details) VALUES(who,'roster.end',enrollment::text,jsonb_build_object('from',existing,'to',ended));
END $$;
CREATE VIEW academic.current_adviser_roster WITH(security_barrier=true) AS
 SELECT e.* FROM academic.adviser_roster e LEFT JOIN academic.roster_exits x USING(enrollment_id)
 WHERE x.ended_on IS NULL OR x.ended_on>current_date;
CREATE FUNCTION academic.validate_roster_score() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF EXISTS(SELECT FROM public.assessment_items i JOIN public.class_assignments a USING(assignment_id)
 JOIN public.enrollments e USING(section_id,school_year_id) JOIN academic.roster_exits x USING(enrollment_id)
 WHERE i.item_id=NEW.item_id AND e.student_number=NEW.student_number AND NEW.recorded_at::date>=x.ended_on)
 THEN RAISE EXCEPTION 'Roster participation has ended'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_roster_score BEFORE INSERT OR UPDATE OF score,item_id,student_number ON public.student_scores FOR EACH ROW EXECUTE FUNCTION academic.validate_roster_score();
CREATE FUNCTION academic.check_teaching_role() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM public.users WHERE user_id=NEW.teacher_user_id AND user_role IN ('SubjectTeacher','Adviser') AND account_status='Active' FOR SHARE) THEN
 RAISE EXCEPTION 'An active teacher is required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER valid_assignment BEFORE INSERT OR UPDATE OF teacher_user_id ON public.class_assignments FOR EACH ROW EXECUTE FUNCTION academic.check_teaching_role();
CREATE FUNCTION academic.check_advisory_role() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM public.users WHERE user_id=NEW.adviser_user_id AND user_role='Adviser' AND account_status='Active' FOR SHARE) THEN RAISE EXCEPTION 'An active adviser is required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER valid_advisory BEFORE INSERT OR UPDATE OF adviser_user_id ON academic.advisories FOR EACH ROW EXECUTE FUNCTION academic.check_advisory_role();
REVOKE ALL ON FUNCTION academic.end_participation(integer,date),academic.validate_roster_score(),academic.check_teaching_role(),academic.check_advisory_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION academic.end_participation(integer,date) TO pc_adviser;
GRANT SELECT ON academic.current_adviser_roster TO pc_adviser;
INSERT INTO public.schema_migrations(version) VALUES('007-roster');
\endif
COMMIT;
