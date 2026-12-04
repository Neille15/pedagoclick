-- The import runs this alongside the restored objects in the same transaction.
REVOKE ALL ON SCHEMA academic,staging,warehouse FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public,academic,staging,warehouse FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public,academic,staging,warehouse FROM PUBLIC,anon,authenticated,service_role;
REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA public,academic,staging,warehouse FROM PUBLIC,anon,authenticated,service_role;

GRANT USAGE ON SCHEMA public,academic,warehouse TO pc_cloud_api;
GRANT SELECT ON ALL TABLES IN SCHEMA public,academic,warehouse TO pc_cloud_api;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public,academic TO pc_cloud_api;
GRANT INSERT,UPDATE ON public.users,public.student_scores,public.students,public.enrollments,
 public.class_assignments,public.assessment_items,public.school_years,public.grading_periods TO pc_cloud_api;
GRANT DELETE ON public.class_assignments TO pc_cloud_api;
GRANT DELETE ON academic.roster_exits TO pc_cloud_api;
GRANT INSERT,UPDATE ON academic.advisories,academic.section_offerings,academic.curriculum TO pc_cloud_api;
GRANT INSERT ON public.score_audit_log,public.admin_audit_log TO pc_cloud_api;
GRANT INSERT,UPDATE ON academic.descriptive_observations,academic.teacher_profiles,
 academic.roster_exits,academic.annual_outcomes TO pc_cloud_api;
GRANT INSERT ON academic.descriptive_observation_audit,academic.grade_entry_receipts,
 academic.roster_events TO pc_cloud_api;
GRANT EXECUTE ON FUNCTION academic.participation_closed(integer),academic.transmute_2015(numeric),
 academic.login_user_id(text),academic.next_student_number(smallint) TO pc_cloud_api;
GRANT USAGE ON SCHEMA staging TO pc_cloud_etl;
GRANT EXECUTE ON PROCEDURE staging.refresh() TO pc_cloud_etl;
