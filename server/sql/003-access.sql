BEGIN;
SELECT pg_advisory_xact_lock(1608123);
SELECT NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='003-access') AS migrate \gset
\if :migrate
DO $$DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['pc_subject_teacher','pc_adviser','pc_administrator','pc_etl','pc_analytics'] LOOP
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname=r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN',r); END IF;
 END LOOP;
END $$;
CREATE TABLE academic.db_actors(login_name name PRIMARY KEY, user_id integer NOT NULL REFERENCES public.users);
CREATE FUNCTION academic.actor() RETURNS integer STABLE LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT u.user_id FROM academic.db_actors d JOIN public.users u USING(user_id)
 WHERE d.login_name=session_user AND u.account_status='Active'
$$;
CREATE VIEW academic.teacher_sheet WITH(security_barrier=true) AS
 SELECT o.* FROM academic.opportunities o JOIN public.class_assignments a USING(assignment_id)
 WHERE a.teacher_user_id=academic.actor();
CREATE VIEW academic.adviser_roster WITH(security_barrier=true) AS
 SELECT e.* FROM public.enrollments e JOIN academic.advisories a USING(section_id,school_year_id)
 WHERE a.adviser_user_id=academic.actor();
CREATE FUNCTION academic.save_score(op uuid, learner varchar, item integer, expected bigint, points numeric)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE who integer:=academic.actor(); prev student_scores%ROWTYPE; receipt academic.sync_receipts%ROWTYPE; v bigint; opened boolean;
BEGIN
 IF who IS NULL OR points IS NULL OR points!=round(points,2) THEN RAISE EXCEPTION 'Invalid identity or score'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(who::text||op::text,0));
 SELECT p.is_open INTO STRICT opened FROM assessment_items i JOIN class_assignments a USING(assignment_id)
 JOIN grading_periods p USING(grading_period_id) JOIN users u ON u.user_id=a.teacher_user_id
 JOIN enrollments e ON (e.section_id,e.school_year_id)=(a.section_id,a.school_year_id)
 WHERE i.item_id=item AND e.student_number=learner AND a.teacher_user_id=who AND u.user_role IN ('Adviser','SubjectTeacher')
 AND u.account_status='Active' FOR UPDATE OF a FOR SHARE OF p,u,e,i;
 SELECT * INTO receipt FROM academic.sync_receipts WHERE actor=who AND operation_id=op;
 IF FOUND THEN
 IF (receipt.item_id,receipt.learner,receipt.points,receipt.expected_version) IS DISTINCT FROM (item,learner,points,expected)
 THEN RAISE EXCEPTION 'Operation ID reused with different input'; END IF;
 RETURN receipt.result_version;
 END IF;
 IF NOT opened THEN RAISE EXCEPTION 'Closed period'; END IF;
 SELECT * INTO prev FROM student_scores WHERE student_number=learner AND item_id=item FOR UPDATE;
 IF expected IS DISTINCT FROM coalesce(prev.revision,0) THEN RAISE EXCEPTION 'Stale score'; END IF;
 INSERT INTO student_scores(student_number,item_id,score) VALUES(learner,item,points)
 ON CONFLICT(student_number,item_id) DO UPDATE SET score=excluded.score,recorded_at=localtimestamp RETURNING revision INTO v;
 IF prev.score IS DISTINCT FROM points THEN
 INSERT INTO score_audit_log(actor_user_id,student_number,item_id,old_score,new_score) VALUES(who,learner,item,prev.score,points);
 END IF;
 INSERT INTO academic.sync_receipts VALUES(who,op,item,learner,expected,points,v);
 RETURN v;
END $$;
CREATE TABLE academic.messages(
 message_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, assignment_id integer NOT NULL REFERENCES public.class_assignments,
 sender integer NOT NULL REFERENCES public.users, recipient integer NOT NULL REFERENCES public.users,
 body text NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 2000), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION academic.send_message(assignment integer, message text) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE who integer:=academic.actor(); dest integer; id bigint;
BEGIN
 SELECT CASE WHEN who=a.teacher_user_id THEN d.adviser_user_id ELSE a.teacher_user_id END INTO STRICT dest
 FROM public.class_assignments a JOIN academic.advisories d USING(section_id,school_year_id)
 WHERE a.assignment_id=assignment AND who IN (a.teacher_user_id,d.adviser_user_id);
 INSERT INTO academic.messages(assignment_id,sender,recipient,body) VALUES(assignment,who,dest,message) RETURNING message_id INTO id;
 RETURN id;
END $$;
CREATE VIEW academic.inbox WITH(security_barrier=true) AS SELECT * FROM academic.messages WHERE academic.actor() IN(sender,recipient);
CREATE FUNCTION academic.set_account_status(target_id integer, new_status text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE who integer:=academic.actor(); previous text;
BEGIN
 IF NOT EXISTS(SELECT FROM users WHERE user_id=who AND user_role='Admin' AND account_status='Active') OR target_id=who OR new_status NOT IN ('Active','Locked') THEN RAISE EXCEPTION 'Unauthorized account change'; END IF;
 SELECT account_status INTO STRICT previous FROM users WHERE user_id=target_id AND user_role<>'Admin' FOR UPDATE;
 IF previous<>new_status THEN
 UPDATE users SET account_status=new_status,token_version=token_version+1 WHERE user_id=target_id;
 INSERT INTO admin_audit_log(actor_user_id,action,target,details) VALUES(who,'account.status',target_id::text,jsonb_build_object('from',previous,'to',new_status));
 END IF;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA academic FROM PUBLIC;
GRANT USAGE ON SCHEMA academic TO pc_subject_teacher,pc_adviser,pc_administrator;
GRANT EXECUTE ON FUNCTION academic.actor() TO pc_subject_teacher,pc_adviser,pc_administrator;
GRANT SELECT ON academic.teacher_sheet,academic.inbox TO pc_subject_teacher,pc_adviser;
GRANT SELECT ON academic.adviser_roster TO pc_adviser;
GRANT EXECUTE ON FUNCTION academic.save_score(uuid,varchar,integer,bigint,numeric),academic.send_message(integer,text) TO pc_subject_teacher,pc_adviser;
GRANT EXECUTE ON FUNCTION academic.set_account_status(integer,text) TO pc_administrator;
GRANT SELECT ON public.admin_audit_log,public.score_audit_log TO pc_administrator;
INSERT INTO public.schema_migrations(version) VALUES('003-access');
\endif
COMMIT;
