\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE item public.assessment_items%ROWTYPE; alice varchar(15); enrollment public.enrollments%ROWTYPE;
BEGIN
 SELECT * INTO STRICT item FROM public.assessment_items ORDER BY item_id LIMIT 1;
 SELECT * INTO STRICT enrollment FROM public.enrollments
 WHERE school_year_id=item.school_year_id AND section_id=item.section_id ORDER BY enrollment_id LIMIT 1;
 SELECT student_number INTO STRICT alice FROM public.enrollments
 WHERE school_year_id<>item.school_year_id
   AND student_number NOT IN(SELECT student_number FROM public.enrollments WHERE school_year_id=item.school_year_id AND section_id=item.section_id)
 ORDER BY enrollment_id LIMIT 1;
 BEGIN
  INSERT INTO public.student_scores(student_number,item_id,score) VALUES(alice,item.item_id,1);
  RAISE EXCEPTION 'Accepted a score outside the enrollment';
 EXCEPTION WHEN no_data_found THEN NULL; END;
 BEGIN
  UPDATE public.student_scores SET score=item.max_score+1 WHERE item_id=item.item_id AND student_number=enrollment.student_number;
  RAISE EXCEPTION 'Accepted an out-of-bounds score';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE public.students SET student_number='26-999999' WHERE student_number=enrollment.student_number;
  RAISE EXCEPTION 'Accepted renumbering a learner';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF (SELECT transmuted_grade FROM public.transmutation_table WHERE 85.8 BETWEEN initial_grade_from AND initial_grade_to)<>88
 THEN RAISE EXCEPTION 'DepEd Annex D Science example did not return 88'; END IF;
 IF (SELECT sum(weight) FROM academic.term_component_weights
   WHERE grade_level='Grade 3' AND subject_id=(SELECT subject_id FROM public.subjects WHERE subject_name='Makabansa'))<>100
 THEN RAISE EXCEPTION 'Grade 3 Makabansa weights did not sum to 100'; END IF;
END $$;
ROLLBACK;
