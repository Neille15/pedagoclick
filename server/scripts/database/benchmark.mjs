import pg from 'pg';
import {performance} from 'node:perf_hooks';
import {writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const db = new pg.Client();
await db.connect();
try {
  const {rows:[first]} = await db.query(`SELECT a.section_id,a.assignment_id,a.school_year_id,i.grading_period_id
    FROM public.class_assignments a JOIN public.assessment_items i USING(assignment_id)
    JOIN public.sections s USING(section_id) WHERE s.section_name LIKE 'PC24-%' ORDER BY i.item_id LIMIT 1`);
  const workloads=[
    ['grading-sheet','SELECT student_number,item_id,score FROM academic.opportunities WHERE assignment_id=$1 AND grading_period_id=$2 ORDER BY 1,2',[first.assignment_id,first.grading_period_id]],
    ['readiness','SELECT student_number,bool_and(grade IS NOT NULL) ready FROM academic.quarter_results WHERE section_id=$1 AND grading_period_id=$2 GROUP BY 1 ORDER BY 1',[first.section_id,first.grading_period_id]],
    ['history','SELECT school_year_id,reporting_area,grade FROM academic.final_results WHERE student_number=$1 ORDER BY 1,2',['PC24-0002']]
  ];
  const results=[];
  for(const [name,sql,params] of workloads){
    const {rows:plan}=await db.query('EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) '+sql,params);
    const ms=[]; let digest;
    for(let n=0;n<12;n++){
      const start=performance.now();
      const {rows}=await db.query(sql,params);
      const elapsed=performance.now()-start;
      if(n>=2) ms.push(elapsed);
      digest=createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    }
    const sorted=ms.toSorted((a,b)=>a-b);
    results.push({name,sql,params,ms,median:(sorted[4]+sorted[5])/2,digest,plan});
  }
  writeFileSync(process.argv[2],JSON.stringify(results,null,2),{mode:0o600});
  console.log(results.map(({name,median,digest})=>({name,median,digest})));
} finally {await db.end();}
