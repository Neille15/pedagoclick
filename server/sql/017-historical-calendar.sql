BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='017-historical-calendar') AS migrate \gset
\if :migrate
-- DepEd DO 009 s. 2024 and DO 012 s. 2025, enclosures on monthly activities.
-- Quarter 4 is bounded by the respective end-of-school-year date.
UPDATE public.grading_periods p SET start_date=d.starts,end_date=d.ends
FROM public.school_years y JOIN (VALUES
 ('2024-2025',1,date '2024-07-29',date '2024-09-24'),
 ('2024-2025',2,date '2024-09-25',date '2024-12-03'),
 ('2024-2025',3,date '2024-12-04',date '2025-02-10'),
 ('2024-2025',4,date '2025-02-11',date '2025-04-15'),
 ('2025-2026',1,date '2025-06-16',date '2025-08-22'),
 ('2025-2026',2,date '2025-08-26',date '2025-10-24'),
 ('2025-2026',3,date '2025-11-03',date '2026-01-23'),
 ('2025-2026',4,date '2026-01-26',date '2026-03-31')
) d(sy,period,starts,ends) ON y.year_label=d.sy
WHERE y.school_year_id=p.school_year_id AND p.term_number=d.period;
INSERT INTO public.schema_migrations(version) VALUES('017-historical-calendar');
\endif
COMMIT;
