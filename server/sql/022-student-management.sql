BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS (SELECT FROM public.schema_migrations WHERE version = '022-student-management') AS migrate \gset
\if :migrate
ALTER TABLE academic.roster_exits ADD COLUMN exit_type text NOT NULL DEFAULT 'unspecified'
  CHECK (exit_type IN ('unspecified', 'transfer_out', 'dropout'));

CREATE TABLE academic.roster_events (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  enrollment_id integer NOT NULL REFERENCES public.enrollments,
  section_id integer NOT NULL REFERENCES public.sections,
  event_type text NOT NULL CHECK (event_type IN ('unspecified', 'transfer_out', 'dropout', 'readmission')),
  effective_on date NOT NULL,
  actor_user_id integer NOT NULL REFERENCES public.users,
  source_event_id bigint REFERENCES academic.roster_events(event_id),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX roster_events_enrollment_idx ON academic.roster_events(enrollment_id, event_id DESC);
CREATE UNIQUE INDEX roster_events_readmitted_once ON academic.roster_events(source_event_id)
  WHERE source_event_id IS NOT NULL;

INSERT INTO academic.roster_events(enrollment_id,section_id,event_type,effective_on,actor_user_id)
SELECT e.enrollment_id,e.section_id,x.exit_type,x.ended_on,x.changed_by
FROM academic.roster_exits x JOIN public.enrollments e USING(enrollment_id);

CREATE FUNCTION academic.record_roster_exit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO academic.roster_events(enrollment_id,section_id,event_type,effective_on,actor_user_id)
  SELECT e.enrollment_id,e.section_id,NEW.exit_type,NEW.ended_on,NEW.changed_by
  FROM public.enrollments e WHERE e.enrollment_id=NEW.enrollment_id;
  RETURN NEW;
END $$;
CREATE TRIGGER record_roster_exit AFTER INSERT OR UPDATE ON academic.roster_exits
FOR EACH ROW EXECUTE FUNCTION academic.record_roster_exit();

CREATE OR REPLACE FUNCTION academic.end_participation(enrollment integer, ended date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE who integer:=academic.actor(); existing academic.roster_exits%ROWTYPE;
BEGIN
  PERFORM 1 FROM enrollments e JOIN academic.advisories d USING(section_id,school_year_id)
  JOIN users u ON u.user_id=d.adviser_user_id
  WHERE e.enrollment_id=enrollment AND u.user_id=who AND u.user_role='Adviser'
    AND u.account_status='Active' FOR UPDATE OF e FOR SHARE OF d,u;
  IF NOT FOUND THEN RAISE EXCEPTION 'Outside advisory roster'; END IF;
  IF EXISTS (SELECT FROM academic.annual_outcomes WHERE enrollment_id=enrollment) THEN
    RAISE EXCEPTION 'An annual outcome has already been recorded';
  END IF;
  SELECT * INTO existing FROM academic.roster_exits WHERE enrollment_id=enrollment;
  IF existing.exit_type IN ('transfer_out','dropout') THEN
    RAISE EXCEPTION 'An administrator has recorded this exit';
  END IF;
  IF existing.ended_on=ended THEN RETURN; END IF;
  INSERT INTO academic.roster_exits(enrollment_id,ended_on,changed_by) VALUES(enrollment,ended,who)
    ON CONFLICT(enrollment_id) DO UPDATE SET ended_on=excluded.ended_on,changed_by=who;
  INSERT INTO admin_audit_log(actor_user_id,action,target,details)
  VALUES(who,'roster.end',enrollment::text,jsonb_build_object('from',existing.ended_on,'to',ended));
END $$;

CREATE FUNCTION academic.participation_closed(enrollment integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM academic.roster_exits x WHERE x.enrollment_id=enrollment
      AND x.ended_on <= (now() AT TIME ZONE 'Asia/Manila')::date
  ) OR EXISTS (
    SELECT FROM academic.annual_outcomes a JOIN public.enrollments e USING(enrollment_id)
    JOIN academic.section_offerings s USING(school_year_id,section_id)
    WHERE a.enrollment_id=enrollment AND a.outcome='Completed' AND s.grade_level='Grade 6'
  );
$$;

CREATE OR REPLACE VIEW academic.current_adviser_roster WITH(security_barrier=true) AS
SELECT e.* FROM academic.adviser_roster e
JOIN academic.section_offerings s USING(school_year_id,section_id)
LEFT JOIN academic.roster_exits x USING(enrollment_id)
LEFT JOIN academic.annual_outcomes a USING(enrollment_id)
WHERE (x.ended_on IS NULL OR x.ended_on>(now() AT TIME ZONE 'Asia/Manila')::date)
  AND (s.grade_level<>'Grade 6' OR a.outcome IS DISTINCT FROM 'Completed');

CREATE OR REPLACE FUNCTION academic.validate_roster_score() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE enrollment integer;
BEGIN
  -- Match on the assessment because its section keys are filled by another trigger.
  SELECT e.enrollment_id INTO enrollment FROM public.assessment_items i
  JOIN public.enrollments e USING(section_id,school_year_id)
  WHERE i.item_id=NEW.item_id AND e.student_number=NEW.student_number FOR SHARE OF e;
  IF academic.participation_closed(enrollment) THEN
    RAISE EXCEPTION USING ERRCODE='23514', CONSTRAINT='roster_participation_closed',
      MESSAGE='Roster participation has ended.';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION academic.validate_roster_observation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM FROM public.enrollments e WHERE e.enrollment_id=NEW.enrollment_id FOR SHARE;
  IF academic.participation_closed(NEW.enrollment_id) THEN
    RAISE EXCEPTION USING ERRCODE='23514', CONSTRAINT='roster_participation_closed',
      MESSAGE='Roster participation has ended.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_roster_observation BEFORE INSERT OR UPDATE ON academic.descriptive_observations
FOR EACH ROW EXECUTE FUNCTION academic.validate_roster_observation();

REVOKE ALL ON academic.roster_events FROM PUBLIC;
REVOKE ALL ON FUNCTION academic.record_roster_exit(), academic.participation_closed(integer),
  academic.validate_roster_observation() FROM PUBLIC;
INSERT INTO public.schema_migrations(version) VALUES ('022-student-management');
\endif
COMMIT;
