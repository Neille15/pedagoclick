import pg from 'pg';
import assert from 'node:assert/strict';
import {loadEnvFile} from 'node:process';
import {fileURLToPath} from 'node:url';
loadEnvFile(fileURLToPath(new URL('../../.env',import.meta.url)));
const config={connectionString:process.env.DATABASE_URL};
const writer=new pg.Client(config),closer=new pg.Client(config);
await writer.connect();await closer.connect();
try{
  assert.equal((await writer.query('SELECT current_database() db')).rows[0].db,'pedagoclick_test');
  await writer.query('BEGIN');
  await closer.query('BEGIN');
  const {rows:[fixture]}=await writer.query(`SELECT p.grading_period_id,a.teacher_user_id,e.student_number,i.item_id
    FROM public.grading_periods p JOIN public.assessment_items i USING(grading_period_id)
    JOIN public.class_assignments a USING(assignment_id) JOIN public.enrollments e ON
    (e.section_id,e.school_year_id)=(a.section_id,a.school_year_id)
    WHERE e.student_number LIKE 'PC24-%' ORDER BY i.item_id,e.student_number LIMIT 1`);
  await writer.query('CREATE ROLE pc_concurrency_test');
  await writer.query('GRANT pc_subject_teacher TO pc_concurrency_test');
  await writer.query("INSERT INTO academic.db_actors VALUES('pc_concurrency_test',$1)",[fixture.teacher_user_id]);
  await writer.query('UPDATE public.grading_periods SET is_open=true WHERE grading_period_id=$1',[fixture.grading_period_id]);
  await writer.query('SET LOCAL SESSION AUTHORIZATION pc_concurrency_test');
  await writer.query('SELECT academic.save_score(gen_random_uuid(),$1,$2,1,0)',[fixture.student_number,fixture.item_id]);
  await closer.query("SET LOCAL lock_timeout='200ms'");
  await assert.rejects(closer.query('UPDATE public.grading_periods SET is_open=false WHERE grading_period_id=$1',[fixture.grading_period_id]),{code:'55P03'});
  console.log('Conflicting period close waited on the active transaction; both test transactions rolled back.');
}finally{
  await Promise.all([writer.query('ROLLBACK'),closer.query('ROLLBACK')]);
  await Promise.all([writer.end(),closer.end()]);
}
