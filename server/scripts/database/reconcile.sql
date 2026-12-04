\set ON_ERROR_STOP on
-- Run immediately after refresh while no academic writes are in progress.
DO $$
BEGIN
 IF EXISTS(
  WITH src AS (
   SELECT section_id,subject_id,grading_period_id AS period_id,count(*) AS opportunities,count(score) AS encoded,
    sum(score) AS earned,sum(max_score) AS possible FROM academic.opportunities GROUP BY 1,2,3
  ), dst AS (
   SELECT section_id,subject_id,period_id,count(*) AS opportunities,count(score) AS encoded,
    sum(score) AS earned,sum(max_score) AS possible FROM warehouse.opportunities GROUP BY 1,2,3
  )
  (SELECT * FROM src EXCEPT ALL SELECT * FROM dst) UNION ALL
  (SELECT * FROM dst EXCEPT ALL SELECT * FROM src)
 ) THEN RAISE EXCEPTION 'Warehouse section/subject/period mismatch'; END IF;
END $$;
