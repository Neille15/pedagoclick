import pg from 'pg';
import { mkdir, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';

const directory = process.argv[2];
if (!directory || !process.env.PGHOST?.endsWith('/socket') || process.env.PGPORT !== '55487') {
  throw new Error('Provide an evidence directory and use the isolated rehearsal socket on port 55487.');
}

const baseline = new pg.Client({ database: 'pc_restore' });
const corrected = new pg.Client({ database: 'pedagoclick_test' });
await baseline.connect();
await corrected.connect();
try {
  const { rows: [fixture] } = await baseline.query(`
    SELECT s.student_number, i.assignment_id, i.grading_period_id, a.section_id
    FROM public.student_scores s
    JOIN public.assessment_items i USING (item_id)
    JOIN public.class_assignments a USING (assignment_id)
    WHERE s.student_number LIKE 'PC24-%' ORDER BY s.score_id LIMIT 1
  `);
  const { rows: [identity] } = await corrected.query(`
    SELECT student_number FROM public.students JOIN academic.student_number_aliases USING(student_id)
    WHERE previous_number=$1
  `, [fixture.student_number]);
  const workloads = [
    ['grade-sheet', `SELECT item_id,score FROM academic.opportunities
      WHERE assignment_id=$1 AND grading_period_id=$2 ORDER BY item_id,score`,
    [fixture.assignment_id, fixture.grading_period_id]],
    ['section-readiness', `SELECT count(*) FILTER(WHERE grade IS NOT NULL) AS computed, count(*) AS total
      FROM academic.quarter_results WHERE section_id=$1 AND grading_period_id=$2`,
    [fixture.section_id, fixture.grading_period_id]],
    ['learner-history', `SELECT school_year_id,reporting_area,grade FROM academic.final_results
      WHERE student_number=$1 ORDER BY 1,2`, [fixture.student_number], [identity.student_number]],
  ];
  await mkdir(directory, { recursive: true, mode: 0o700 });
  for (const [name, sql, oldArgs, newArgs = oldArgs] of workloads) {
    const runs = {};
    for (const [phase, client, params] of [['before', baseline, oldArgs], ['after', corrected, newArgs]]) {
      await client.query("SET statement_timeout='30s'");
      const start = performance.now();
      const { rows } = await client.query(sql, params);
      const warmupMs = performance.now() - start;
      const timings = [];
      for (let run = 0; run < 5; run++) {
        const started = performance.now();
        await client.query(sql, params);
        timings.push(performance.now() - started);
      }
      const { rows: plan } = await client.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + sql, params);
      runs[phase] = { rows, warmupMs, timings, median: timings.toSorted((a, b) => a - b)[2], plan };
    }
    assert.deepEqual(runs.before.rows, runs.after.rows, name);
    await writeFile(`${directory}/${name}.json`, JSON.stringify({ sql, ...runs }, null, 2), { mode: 0o600 });
    console.log(name, runs.before.median.toFixed(2), runs.after.median.toFixed(2));
  }
} finally {
  await Promise.all([baseline.end(), corrected.end()]);
}
