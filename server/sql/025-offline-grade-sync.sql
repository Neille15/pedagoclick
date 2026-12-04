BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(1608123);
ALTER TABLE academic.descriptive_observations ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 1;
DROP TRIGGER IF EXISTS descriptive_revision ON academic.descriptive_observations;
CREATE OR REPLACE FUNCTION academic.observation_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.revision := OLD.revision + (NEW.level IS DISTINCT FROM OLD.level)::integer;
  RETURN NEW;
END $$;
CREATE TRIGGER descriptive_revision BEFORE UPDATE ON academic.descriptive_observations
FOR EACH ROW EXECUTE FUNCTION academic.observation_revision();

CREATE TABLE IF NOT EXISTS academic.grade_entry_receipts (
  actor_user_id integer NOT NULL REFERENCES public.users,
  operation_id uuid NOT NULL,
  request jsonb NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_user_id, operation_id)
);
REVOKE ALL ON academic.grade_entry_receipts FROM PUBLIC;
INSERT INTO public.schema_migrations(version) VALUES ('025-offline-grade-sync') ON CONFLICT DO NOTHING;
COMMIT;
