BEGIN;
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='006-indexes') AS migrate \gset
\if :migrate
CREATE INDEX assessment_sheet_lookup ON public.assessment_items(assignment_id,grading_period_id,item_id) INCLUDE(component_code,max_score);
CREATE INDEX score_item_learner_cover ON public.student_scores(item_id,student_number) INCLUDE(score);
INSERT INTO public.schema_migrations(version) VALUES('006-indexes');
\endif
COMMIT;
