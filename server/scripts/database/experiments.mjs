import pg from 'pg';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {performance} from 'node:perf_hooks';
import {loadEnvFile} from 'node:process';
import {fileURLToPath} from 'node:url';
loadEnvFile(fileURLToPath(new URL('../../.env',import.meta.url)));
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:5});
const query='SELECT section_id,period_id,sum(score) AS points,count(score) AS entered FROM warehouse.opportunities GROUP BY 1,2 ORDER BY 1,2';
async function sample(client,sql,params=[]){
  const timings=[];let rows;
  for(let i=0;i<12;i++){
    const start=performance.now();({rows}=await client.query(sql,params));
    if(i>=2)timings.push(performance.now()-start);
  }
  const sorted=timings.toSorted((a,b)=>a-b);
  return {timings,median:(sorted[4]+sorted[5])/2,rows};
}
try{
  assert.equal((await pool.query('SELECT current_database() db')).rows[0].db,'pedagoclick_test');
  const evidence={};
  const client=await pool.connect();
  try{
    await client.query('SET jit=off');
    const baseline=await sample(client,query);
    await client.query('SET jit=on');await client.query('SET jit_above_cost=0');
    const enabled=await sample(client,query);
    const {rows:plan}=await client.query('EXPLAIN(ANALYZE,BUFFERS,FORMAT JSON) '+query);
    assert.deepEqual(baseline.rows,enabled.rows);
    const active=Boolean(plan[0]['QUERY PLAN'][0].JIT);
    evidence.jit={active,sql:query,off:baseline.timings,on:enabled.timings,offMedian:baseline.median,onMedian:enabled.median,plan};
    console.log({jitActive:active,offMedian:baseline.median,onMedian:enabled.median});
    await client.query('RESET ALL');
  }finally{client.release();}
  const runs=JSON.parse(fs.readFileSync(process.argv[2]));
  evidence.concurrent=await Promise.all(Array.from({length:5},async(_,i)=>{
    const c=await pool.connect();
    try{const q=runs[i%runs.length];const {timings,median}=await sample(c,q.sql,q.params);return {name:q.name,timings,median};}
    finally{c.release();}
  }));
  fs.writeFileSync(process.argv[3],JSON.stringify(evidence,null,2),{mode:0o600});
}finally{await pool.end();}
