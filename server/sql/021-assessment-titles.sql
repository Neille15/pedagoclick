BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(
 SELECT FROM public.schema_migrations WHERE version='021-assessment-titles'
) AS migrate \gset
\if :migrate
LOCK TABLE public.assessment_items IN SHARE ROW EXCLUSIVE MODE;

WITH titles(old_title,new_title,component,exam_part) AS (
 VALUES ('Synthetic assessment 1','Written Work 1','WW',NULL::text),
        ('Synthetic assessment 2','Written Work 2','WW',NULL),
        ('Synthetic assessment 3','Written Work 3','WW',NULL),
        ('Synthetic assessment 4','Performance Task 1','PT',NULL),
        ('Synthetic assessment 5','Performance Task 2','PT',NULL),
        ('Synthetic assessment 6','Performance Task 3','PT',NULL),
        ('Synthetic assessment 7','Summative Test 1','EX','ST1'),
        ('Synthetic assessment 8','Summative Test 2','EX','ST2'),
        ('Synthetic assessment 9','Term Examination','EX','TE')
)
UPDATE public.assessment_items i SET item_name=t.new_title
FROM titles t
WHERE i.fixture_simulation AND i.item_name=t.old_title AND i.component_code=t.component
 AND i.exam_part_code IS NOT DISTINCT FROM t.exam_part;

DO $$
BEGIN
 IF EXISTS (SELECT FROM public.assessment_items WHERE item_name ILIKE '%synthetic%')
 THEN RAISE EXCEPTION 'Unmapped assessment title contains synthetic; review before renaming'; END IF;
END $$;
INSERT INTO public.schema_migrations(version) VALUES('021-assessment-titles');
\endif
COMMIT;
