INSERT INTO public.school_years (year_label, is_current) VALUES ('2026-2027', TRUE);
INSERT INTO public.grading_periods (school_year_id, term_number, term_name, is_open)
VALUES (1, 1, 'Term 1', TRUE), (1, 2, 'Term 2', FALSE), (1, 3, 'Term 3', FALSE);

INSERT INTO public.sections (grade_level, section_name, adviser_user_id)
VALUES ('Grade 6', 'Rizal', (SELECT user_id FROM public.users WHERE username = 'test_adviser')),
       ('Grade 6', 'Bonifacio', NULL);
INSERT INTO public.subjects (subject_name, subject_group_id)
VALUES ('Mathematics 6', 1), ('Filipino 6', 1), ('Science 6', 1);

INSERT INTO public.students (student_number, first_name, last_name)
SELECT 'TEST-' || lpad(n::text, 5, '0'), 'Student ' || n, 'Synthetic'
FROM generate_series(1, 10000) AS series(n);

INSERT INTO public.enrollments (student_number, section_id, school_year_id)
SELECT student_number, CASE WHEN student_number < 'TEST-09001' THEN 1 ELSE 2 END, 1
FROM public.students;

INSERT INTO public.class_assignments (section_id, subject_id, teacher_user_id, school_year_id, assigned_by_user_id)
SELECT section_id, 1, u.user_id, 1, a.user_id
FROM (VALUES (1, 'test_teacher'), (2, 'test_adviser')) AS classes(section_id, username)
JOIN public.users u ON u.username = classes.username
JOIN public.users a ON a.username = 'test_admin'
ORDER BY section_id;

INSERT INTO public.assessment_items
  (assignment_id, grading_period_id, item_order, item_name, component_code, exam_part_code, max_score)
SELECT 1, p.grading_period_id, items.item_order, items.name, items.component, items.part, 20
FROM public.grading_periods p
CROSS JOIN (VALUES (1, 'Quiz', 'WW', NULL), (2, 'Project', 'PT', NULL),
                   (3, 'ST1', 'EX', 'ST1'), (4, 'ST2', 'EX', 'ST2'),
                   (5, 'Term exam', 'EX', 'TE')) AS items(item_order, name, component, part)
ORDER BY p.term_number, items.item_order;

INSERT INTO public.student_scores (student_number, item_id, score)
SELECT 'TEST-00001', item_id, 14 FROM public.assessment_items;
