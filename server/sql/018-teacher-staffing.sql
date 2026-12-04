BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS (
  SELECT FROM public.schema_migrations WHERE version = '018-teacher-staffing'
) AS apply_staffing \gset
\if :apply_staffing
LOCK TABLE public.users, public.class_assignments, academic.advisories, academic.curriculum
  IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE academic.staffing_years (
  school_year_id integer PRIMARY KEY REFERENCES public.school_years
);
CREATE TABLE academic.teaching_posts (
  school_year_id integer REFERENCES academic.staffing_years,
  grade_level varchar(20) REFERENCES academic.grade_levels,
  reporting_area text,
  PRIMARY KEY (school_year_id, grade_level, reporting_area)
);
CREATE TABLE academic.teaching_specializations (
  school_year_id integer,
  teacher_user_id integer REFERENCES academic.teacher_profiles(user_id),
  grade_level varchar(20) NOT NULL,
  reporting_area text NOT NULL,
  PRIMARY KEY (school_year_id, teacher_user_id),
  UNIQUE (school_year_id, grade_level, reporting_area),
  FOREIGN KEY (school_year_id, grade_level, reporting_area) REFERENCES academic.teaching_posts
);
ALTER TABLE academic.advisories ADD UNIQUE (school_year_id, adviser_user_id);

INSERT INTO academic.staffing_years
SELECT school_year_id FROM public.school_years WHERE year_label = '2026-2027' AND is_current;

INSERT INTO academic.teaching_posts
SELECT DISTINCT c.school_year_id, c.grade_level, c.reporting_area
FROM academic.curriculum c
JOIN academic.staffing_years USING (school_year_id)
JOIN academic.grade_levels USING (grade_level)
WHERE grade_number >= 3;

CREATE TEMP TABLE incoming_staff ON COMMIT DROP AS
SELECT * FROM (VALUES
  ('Grade 3', 'Makabansa', 'Luningning', 'Bautista'),
  ('Grade 3', 'GMRC', 'Marcelo', 'Villanueva'),
  ('Grade 4', 'EPP', 'Teresa', 'Manalo'),
  ('Grade 4', 'MAPEH', 'Gabriel', 'Soriano'),
  ('Grade 5', 'EPP', 'Maribel', 'Navarro'),
  ('Grade 5', 'MAPEH', 'Joaquin', 'Flores'),
  ('Grade 6', 'EPP', 'Elena', 'Santiago'),
  ('Grade 6', 'MAPEH', 'Rafael', 'Mendoza')
) AS teachers(grade_level, reporting_area, first_name, last_name);

CREATE TEMP TABLE eligible_staff ON COMMIT DROP AS
SELECT u.user_id, o.grade_level AS advisory_grade
FROM public.users u JOIN academic.teacher_profiles p USING (user_id)
CROSS JOIN academic.staffing_years y
LEFT JOIN academic.advisories a ON (a.school_year_id, a.adviser_user_id) = (y.school_year_id, u.user_id)
LEFT JOIN academic.section_offerings o ON (o.school_year_id, o.section_id) = (a.school_year_id, a.section_id)
WHERE u.account_status = 'Active' AND u.user_role IN ('Adviser', 'SubjectTeacher')
  AND o.grade_level IS DISTINCT FROM 'Grade 1'
  AND o.grade_level IS DISTINCT FROM 'Grade 2';

DO $$
DECLARE
  year_id integer;
  administrator integer;
  staff record;
  match record;
  username_base text;
  chosen_username text;
  suffix integer;
  new_user integer;
BEGIN
  SELECT school_year_id INTO STRICT year_id FROM academic.staffing_years;
  SELECT user_id INTO STRICT administrator FROM public.users
  WHERE username = 'pc24-01' AND user_role = 'Admin' AND account_status = 'Active';
  IF (SELECT count(*) FROM academic.advisories WHERE school_year_id = year_id) <> 18 OR
     (SELECT count(*) FROM eligible_staff) <> 22 OR
     (SELECT count(*) FROM academic.teaching_posts) <> 30 THEN
    RAISE EXCEPTION 'Current staffing baseline differs from the approved roster';
  END IF;

  FOR staff IN SELECT * FROM incoming_staff ORDER BY grade_level, reporting_area LOOP
    username_base := lower(staff.first_name || '.' || staff.last_name);
    chosen_username := username_base;
    suffix := 1;
    WHILE EXISTS (SELECT FROM public.users WHERE lower(username) = chosen_username) OR
          EXISTS (SELECT FROM academic.username_aliases WHERE lower(previous_username) = chosen_username) LOOP
      suffix := suffix + 1;
      chosen_username := username_base || suffix;
    END LOOP;
    INSERT INTO public.users(username, full_name, job_title, user_role, password_hash, account_status, approved_by_user_id, approved_at)
    VALUES(chosen_username, staff.first_name || ' ' || staff.last_name, 'Subject Teacher',
           'SubjectTeacher', '!requires-password-reset', 'Active', administrator, LOCALTIMESTAMP)
    RETURNING user_id INTO new_user;
    INSERT INTO academic.teacher_profiles(user_id, first_name, last_name)
    VALUES(new_user, staff.first_name, staff.last_name);
    INSERT INTO academic.teaching_specializations
    VALUES(year_id, new_user, staff.grade_level, staff.reporting_area);
    INSERT INTO public.admin_audit_log(actor_user_id, action, target, details)
    VALUES(administrator, 'user.create', new_user::text,
      jsonb_build_object('username', chosen_username, 'role', 'SubjectTeacher', 'grade', staff.grade_level,
        'subject', staff.reporting_area, 'migration', '018-teacher-staffing'));
  END LOOP;

  -- Match to existing subject ownership first. Advisory grade and user ID break ties.
  WHILE EXISTS (SELECT FROM eligible_staff) LOOP
    SELECT e.user_id, p.grade_level, p.reporting_area INTO STRICT match
    FROM eligible_staff e CROSS JOIN academic.teaching_posts p
    LEFT JOIN academic.curriculum c ON (c.school_year_id, c.grade_level, c.reporting_area) =
      (p.school_year_id, p.grade_level, p.reporting_area)
    LEFT JOIN public.class_assignments a ON (a.school_year_id, a.grade_level, a.subject_id, a.teacher_user_id) =
      (p.school_year_id, p.grade_level, c.subject_id, e.user_id)
    WHERE NOT EXISTS (
      SELECT FROM academic.teaching_specializations t WHERE (t.school_year_id, t.grade_level, t.reporting_area) =
        (p.school_year_id, p.grade_level, p.reporting_area)
    )
    GROUP BY e.user_id, e.advisory_grade, p.grade_level, p.reporting_area
    ORDER BY count(a.assignment_id) DESC, (e.advisory_grade = p.grade_level) DESC NULLS LAST,
      e.user_id, p.grade_level, p.reporting_area
    LIMIT 1;
    INSERT INTO academic.teaching_specializations VALUES(year_id, match.user_id, match.grade_level, match.reporting_area);
    DELETE FROM eligible_staff WHERE user_id = match.user_id;
  END LOOP;

  WITH target AS (
    SELECT a.assignment_id, a.teacher_user_id AS previous_teacher,
      CASE WHEN g.grade_number <= 2 THEN d.adviser_user_id ELSE t.teacher_user_id END AS teacher
    FROM public.class_assignments a
    JOIN academic.grade_levels g USING (grade_level)
    JOIN academic.curriculum c USING (school_year_id, grade_level, subject_id)
    JOIN academic.advisories d USING (school_year_id, section_id)
    LEFT JOIN academic.teaching_specializations t ON (t.school_year_id, t.grade_level, t.reporting_area) =
      (a.school_year_id, a.grade_level, c.reporting_area)
    WHERE a.school_year_id = year_id
  ), changed AS (
    UPDATE public.class_assignments a
    SET teacher_user_id = target.teacher, assigned_by_user_id = administrator, assigned_at = LOCALTIMESTAMP
    FROM target WHERE a.assignment_id = target.assignment_id AND a.teacher_user_id IS DISTINCT FROM target.teacher
    RETURNING a.assignment_id, target.previous_teacher, target.teacher
  )
  INSERT INTO public.admin_audit_log(actor_user_id, action, target, details)
  SELECT administrator, 'assignment.reassign', assignment_id::text,
    jsonb_build_object('from', previous_teacher, 'to', teacher, 'migration', '018-teacher-staffing')
  FROM changed;
END $$;

CREATE FUNCTION academic.require_staffed_assignment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  managed boolean;
  grade smallint;
  area text;
BEGIN
  IF TG_OP <> 'INSERT' AND EXISTS (SELECT FROM academic.staffing_years WHERE school_year_id = OLD.school_year_id) THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'This staffing assignment must retain subject coverage'
        USING ERRCODE = '23514', CONSTRAINT = 'pedagoclick_staffing_rule';
    ELSIF (OLD.school_year_id, OLD.section_id, OLD.subject_id) IS DISTINCT FROM
          (NEW.school_year_id, NEW.section_id, NEW.subject_id) THEN
      RAISE EXCEPTION 'A staffed teaching assignment cannot be moved to another section, subject or year'
        USING ERRCODE = '23514', CONSTRAINT = 'pedagoclick_staffing_rule';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  SELECT EXISTS (SELECT FROM academic.staffing_years WHERE school_year_id = NEW.school_year_id) INTO managed;
  IF NOT managed THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(1608123, NEW.school_year_id);
  SELECT g.grade_number, c.reporting_area INTO grade, area
  FROM academic.section_offerings o JOIN academic.grade_levels g USING (grade_level)
  JOIN academic.curriculum c USING (school_year_id, grade_level)
  WHERE (o.school_year_id, o.section_id, c.subject_id) = (NEW.school_year_id, NEW.section_id, NEW.subject_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Choose a subject offered by this section and school year'
      USING ERRCODE = '23514', CONSTRAINT = 'pedagoclick_staffing_rule';
  END IF;
  IF grade <= 2 THEN
    IF NOT EXISTS (SELECT FROM academic.advisories
      WHERE (school_year_id, section_id, adviser_user_id) = (NEW.school_year_id, NEW.section_id, NEW.teacher_user_id)) THEN
      RAISE EXCEPTION 'The section adviser teaches all Grade 1 and Grade 2 subjects'
        USING ERRCODE = '23514', CONSTRAINT = 'pedagoclick_staffing_rule';
    END IF;
  ELSIF NOT EXISTS (
    SELECT FROM academic.teaching_specializations
    WHERE (school_year_id, teacher_user_id, grade_level, reporting_area) =
      (NEW.school_year_id, NEW.teacher_user_id, NEW.grade_level, area)
  ) THEN
    RAISE EXCEPTION 'Choose the specialist assigned to this subject and grade level'
      USING ERRCODE = '23514', CONSTRAINT = 'pedagoclick_staffing_rule';
  END IF;
  RETURN NEW;
END $$;

-- The existing assignment_grade trigger runs before this trigger by name.
CREATE TRIGGER staffing_assignment BEFORE INSERT OR UPDATE OF teacher_user_id, school_year_id, section_id, subject_id, grade_level OR DELETE
ON public.class_assignments FOR EACH ROW EXECUTE FUNCTION academic.require_staffed_assignment();

CREATE FUNCTION academic.protect_staffing_roster() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM academic.staffing_years WHERE school_year_id = OLD.school_year_id) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(1608123, OLD.school_year_id);
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'advisories' AND TG_OP = 'UPDATE' AND
      (NEW.school_year_id, NEW.section_id) = (OLD.school_year_id, OLD.section_id) AND EXISTS (
        SELECT FROM academic.section_offerings o JOIN academic.grade_levels g USING(grade_level)
        WHERE (o.school_year_id, o.section_id) = (OLD.school_year_id, OLD.section_id) AND g.grade_number >= 3
      ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Adjust the staffing roster in a coordinated school-year update'
    USING ERRCODE = '23514', CONSTRAINT = 'pedagoclick_staffing_rule';
END $$;

CREATE TRIGGER protect_specialization BEFORE UPDATE OR DELETE ON academic.teaching_specializations
FOR EACH ROW EXECUTE FUNCTION academic.protect_staffing_roster();
CREATE TRIGGER protect_managed_advisory BEFORE UPDATE OR DELETE ON academic.advisories
FOR EACH ROW EXECUTE FUNCTION academic.protect_staffing_roster();

INSERT INTO public.schema_migrations(version) VALUES('018-teacher-staffing');
\endif
COMMIT;
