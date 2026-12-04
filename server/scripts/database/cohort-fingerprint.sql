SELECT count(*),md5(string_agg(concat_ws('|',student_number,year_label,subject_name,term_number,item_order,score),
 ',' ORDER BY student_number COLLATE "C",year_label COLLATE "C",subject_name COLLATE "C",term_number,item_order))
FROM academic.opportunities o JOIN public.school_years y USING(school_year_id)
JOIN public.subjects s USING(subject_id) JOIN public.grading_periods p USING(grading_period_id)
JOIN public.assessment_items i USING(item_id) WHERE student_number LIKE 'PC24-%';
