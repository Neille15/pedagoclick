BEGIN;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.score_audit_log (
  audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id integer NOT NULL REFERENCES public.users(user_id),
  student_number varchar(15) NOT NULL REFERENCES public.students(student_number),
  item_id integer NOT NULL REFERENCES public.assessment_items(item_id),
  old_score numeric(6,2),
  new_score numeric(6,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_audit_log (
  audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id integer NOT NULL REFERENCES public.users(user_id),
  action text NOT NULL,
  target text NOT NULL,
  details jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS assignment_teacher_year_idx
  ON public.class_assignments (teacher_user_id, school_year_id, assignment_id);
CREATE INDEX IF NOT EXISTS enrollment_section_year_idx
  ON public.enrollments (section_id, school_year_id, student_number);
CREATE OR REPLACE FUNCTION public.enforce_assessment_score_max() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE maximum integer;
BEGIN
  SELECT max_score INTO maximum FROM public.assessment_items WHERE item_id = NEW.item_id;
  IF NEW.score IS NOT NULL AND NEW.score > maximum THEN
    RAISE EXCEPTION 'Score exceeds the assessment maximum' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER student_scores_max
BEFORE INSERT OR UPDATE OF item_id, score ON public.student_scores
FOR EACH ROW EXECUTE FUNCTION public.enforce_assessment_score_max();
COMMIT;
