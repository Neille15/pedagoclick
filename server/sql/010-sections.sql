BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='010-sections') AS migrate \gset
\if :migrate
CREATE TABLE academic.grade_levels (
 grade_level varchar(20) PRIMARY KEY,
 grade_number smallint NOT NULL UNIQUE CHECK(grade_number BETWEEN 1 AND 6),
 theme text NOT NULL UNIQUE
);
INSERT INTO academic.grade_levels VALUES
 ('Grade 1',1,'Flowers'),('Grade 2',2,'Fruits'),('Grade 3',3,'Birds'),
 ('Grade 4',4,'Trees'),('Grade 5',5,'Gemstones'),('Grade 6',6,'Filipino Values');
CREATE TABLE academic.section_names (
 grade_level varchar(20) REFERENCES academic.grade_levels,
 display_name varchar(50) NOT NULL,
 normalized_name text GENERATED ALWAYS AS (lower(btrim(display_name))) STORED,
 PRIMARY KEY(grade_level,display_name), UNIQUE(normalized_name),
 CHECK(display_name=btrim(display_name) AND display_name<>'')
);
INSERT INTO academic.section_names(grade_level,display_name) VALUES
 ('Grade 1','Ilang-Ilang'),('Grade 1','Rosal'),('Grade 1','Sampaguita'),
 ('Grade 2','Bayabas'),('Grade 2','Guyabano'),('Grade 2','Mangga'),
 ('Grade 3','Kalapati'),('Grade 3','Maya'),('Grade 3','Tariktik'),
 ('Grade 4','Acacia'),('Grade 4','Mahogany'),('Grade 4','Narra'),
 ('Grade 5','Ametista'),('Grade 5','Esmeralda'),('Grade 5','Rubi'),
 ('Grade 6','Bayanihan'),('Grade 6','Katapatan'),('Grade 6','Paggalang');
WITH current_counts AS (
 SELECT s.section_id,s.grade_level,s.section_name,count(e.enrollment_id) n
 FROM public.sections s LEFT JOIN public.enrollments e ON e.section_id=s.section_id AND
 e.school_year_id=(SELECT school_year_id FROM public.school_years WHERE year_label='2025-2026')
 WHERE s.section_name LIKE 'PC24-%' GROUP BY s.section_id
), ranked AS (
 SELECT *,row_number() OVER(PARTITION BY grade_level ORDER BY n DESC,section_name COLLATE "C") pos FROM current_counts
), desired AS (
 SELECT *,row_number() OVER(PARTITION BY grade_level ORDER BY display_name COLLATE "C") pos FROM academic.section_names
)
UPDATE public.sections s SET section_name=d.display_name
FROM ranked r JOIN desired d USING(grade_level,pos) WHERE s.section_id=r.section_id;
-- The legacy current-year Grade 6 group uses its own section identity. Its
-- historical definition remains intact while the current offering has a canonical name.
ALTER TABLE public.sections ADD FOREIGN KEY(grade_level) REFERENCES academic.grade_levels;
ALTER TABLE academic.curriculum ADD FOREIGN KEY(grade_level) REFERENCES academic.grade_levels;
CREATE TABLE academic.section_offerings (
 school_year_id integer NOT NULL REFERENCES public.school_years,
 section_id integer NOT NULL REFERENCES public.sections,
 grade_level varchar(20) NOT NULL,
 section_name varchar(50) NOT NULL,
 normalized_name text GENERATED ALWAYS AS (lower(btrim(section_name))) STORED,
 PRIMARY KEY(school_year_id,section_id), UNIQUE(school_year_id,normalized_name),
 UNIQUE(school_year_id,section_id,grade_level),
 FOREIGN KEY(grade_level,section_name) REFERENCES academic.section_names(grade_level,display_name)
);
ALTER TABLE public.sections ADD UNIQUE(section_id,grade_level);
ALTER TABLE academic.section_offerings ADD FOREIGN KEY(section_id,grade_level) REFERENCES public.sections(section_id,grade_level);
INSERT INTO academic.section_offerings(school_year_id,section_id,grade_level,section_name)
 SELECT a.school_year_id,a.section_id,s.grade_level,
 CASE WHEN y.year_label='2026-2027' AND s.grade_level='Grade 6' THEN 'Bayanihan' ELSE s.section_name END
 FROM academic.advisories a JOIN public.sections s USING(section_id) JOIN public.school_years y USING(school_year_id);
ALTER TABLE public.enrollments ADD FOREIGN KEY(school_year_id,section_id) REFERENCES academic.section_offerings;
ALTER TABLE academic.advisories ADD FOREIGN KEY(school_year_id,section_id) REFERENCES academic.section_offerings;
ALTER TABLE public.class_assignments ADD FOREIGN KEY(school_year_id,section_id) REFERENCES academic.section_offerings;
INSERT INTO public.schema_migrations(version) VALUES('010-sections');
\endif
COMMIT;
