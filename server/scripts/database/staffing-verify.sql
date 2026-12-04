\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE year_id integer;
DECLARE example record;
BEGIN
  SELECT school_year_id INTO STRICT year_id
  FROM public.school_years JOIN academic.staffing_years USING (school_year_id) WHERE year_label='2026-2027';

  IF (SELECT count(*) FROM academic.section_offerings WHERE school_year_id=year_id)<>18 OR
     (SELECT count(*) FROM academic.advisories WHERE school_year_id=year_id)<>18 OR
     (SELECT count(*) FROM academic.teaching_specializations WHERE school_year_id=year_id)<>30 OR
     (SELECT count(DISTINCT teacher_user_id) FROM public.class_assignments WHERE school_year_id=year_id)<>36
  THEN RAISE EXCEPTION 'Unexpected staffing totals'; END IF;

  IF EXISTS (
    SELECT FROM academic.section_offerings o JOIN academic.curriculum c USING (school_year_id,grade_level)
    JOIN academic.grade_levels g USING(grade_level)
    LEFT JOIN academic.advisories d USING(section_id,school_year_id)
    LEFT JOIN public.class_assignments a USING (school_year_id,section_id,subject_id,grade_level)
    LEFT JOIN academic.teaching_specializations t ON (t.school_year_id,t.grade_level,t.reporting_area)=
      (o.school_year_id,o.grade_level,c.reporting_area)
    WHERE o.school_year_id=year_id AND (
      d.adviser_user_id IS NULL OR a.assignment_id IS NULL OR
      a.teacher_user_id IS DISTINCT FROM CASE WHEN g.grade_number<=2 THEN d.adviser_user_id ELSE t.teacher_user_id END
    )
  ) THEN RAISE EXCEPTION 'Missing or invalid class coverage'; END IF;

  IF (SELECT count(*) FROM public.admin_audit_log log JOIN public.users u ON u.user_id::text=log.target
      JOIN academic.teacher_profiles p USING(user_id) JOIN academic.teaching_specializations t ON t.teacher_user_id=u.user_id
      WHERE log.action='user.create' AND log.details->>'migration'='018-teacher-staffing'
      AND u.user_role='SubjectTeacher' AND u.username ~ '^[a-z]+[.][a-z]+[0-9]*$'
      AND btrim(p.first_name)<>'' AND btrim(p.last_name)<>'' AND t.school_year_id=year_id
      AND NOT EXISTS(SELECT FROM academic.advisories d WHERE d.adviser_user_id=u.user_id AND d.school_year_id=year_id))<>8
    THEN RAISE EXCEPTION 'The eight subject-teacher profiles are incomplete'; END IF;

  SELECT a.assignment_id,a.teacher_user_id,t.teacher_user_id AS wrong_teacher INTO STRICT example
  FROM public.class_assignments a CROSS JOIN academic.teaching_specializations t
  WHERE a.school_year_id=year_id AND t.school_year_id=year_id AND a.grade_level='Grade 1'
  ORDER BY a.assignment_id,t.teacher_user_id LIMIT 1;
  BEGIN
    UPDATE public.class_assignments SET teacher_user_id=example.wrong_teacher WHERE assignment_id=example.assignment_id;
    RAISE EXCEPTION 'Allowed another teacher into a self-contained section';
  EXCEPTION WHEN check_violation THEN NULL; END;

  SELECT a.assignment_id,t.teacher_user_id AS wrong_teacher INTO STRICT example
  FROM public.class_assignments a CROSS JOIN academic.teaching_specializations t
  WHERE a.school_year_id=year_id AND t.school_year_id=year_id
    AND a.grade_level='Grade 4' AND t.grade_level='Grade 5'
  ORDER BY a.assignment_id,t.teacher_user_id LIMIT 1;
  BEGIN
    UPDATE public.class_assignments SET teacher_user_id=example.wrong_teacher WHERE assignment_id=example.assignment_id;
    RAISE EXCEPTION 'Allowed a teacher into another grade';
  EXCEPTION WHEN check_violation THEN NULL; END;

  SELECT d.section_id,a.adviser_user_id INTO STRICT example
  FROM academic.advisories a JOIN academic.advisories d USING(school_year_id)
  JOIN academic.section_offerings o ON (d.school_year_id,d.section_id)=(o.school_year_id,o.section_id)
  WHERE a.school_year_id=year_id AND a.section_id<>d.section_id AND o.grade_level='Grade 4'
  ORDER BY d.section_id,a.adviser_user_id LIMIT 1;
  BEGIN
    UPDATE academic.advisories SET adviser_user_id=example.adviser_user_id
    WHERE (school_year_id,section_id)=(year_id,example.section_id);
    RAISE EXCEPTION 'Allowed a second advisory section';
  EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;

SELECT o.grade_level,count(DISTINCT o.section_id) AS sections,count(DISTINCT d.adviser_user_id) AS advisers,
  count(DISTINCT a.teacher_user_id) AS teachers,count(*) AS subject_assignments
FROM academic.section_offerings o JOIN academic.advisories d USING(school_year_id,section_id)
JOIN public.class_assignments a USING(school_year_id,section_id,grade_level)
JOIN academic.staffing_years USING(school_year_id) GROUP BY o.grade_level ORDER BY o.grade_level;

SELECT t.grade_level,t.reporting_area,p.first_name,p.last_name,u.username
FROM academic.teaching_specializations t JOIN academic.teacher_profiles p ON p.user_id=t.teacher_user_id
JOIN public.users u USING(user_id)
JOIN public.admin_audit_log l ON l.target=u.user_id::text AND l.action='user.create'
WHERE l.details->>'migration'='018-teacher-staffing' ORDER BY t.grade_level,t.reporting_area;
ROLLBACK;
