import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { pool } from "../../src/db/pool.js";

const baseUrl = process.env.TEST_API_URL;
const secret = process.env.JWT_SECRET;
assert.ok(new URL(baseUrl).hostname === "127.0.0.1" && secret);
const writeTests = process.argv.includes("--write-on-restored-copy");

function token(user) {
  return jwt.sign({ version: user.token_version }, secret, {
    subject: String(user.user_id), algorithm: "HS256", expiresIn: "5m",
  });
}

async function request(path, user, expected = 200, body) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method: body ? "PUT" : "GET",
    headers: { Authorization: `Bearer ${token(user)}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const data = await response.json();
  assert.equal(response.status, expected, `${path}: ${data.error ?? response.statusText}`);
  return data;
}

try {
  if (writeTests) {
    const { rows } = await pool.query("SELECT current_database() AS name");
    assert.equal(rows[0].name, "years_rehearsal", "Write checks use the rehearsal database only.");
  }
  const { rows: [admin] } = await pool.query(
    "SELECT user_id,token_version FROM public.users WHERE user_role='Admin' AND account_status='Active' LIMIT 1",
  );
  const { rows: years } = await pool.query(
    "SELECT school_year_id,year_label FROM public.school_years ORDER BY year_label DESC",
  );
  const [current, prior, archived] = years.map((y) => y.school_year_id);
  assert.deepEqual((await request("/admin/options", admin)).years.map((y) => y.school_year_id), [current, prior]);
  assert.deepEqual(await request(`/admin/assignments?yearId=${archived}`, admin), []);
  assert.ok((await request("/students", admin)).total < 742);
  const { rows: [{ varied }] } = await pool.query(
    "SELECT EXISTS (SELECT FROM public.schema_migrations WHERE version='024-term2-demo-completion') AS varied",
  );
  const analytics = await request("/analytics", admin);
  assert.deepEqual(analytics.years.map((y) => y.id), [current, prior]);
  assert.equal(analytics.periodId, analytics.periods.find((p) => p.term_number === 2).id);
  assert.equal(analytics.completion.length, 18);
  assert.ok(analytics.completion.every((c) => c.encoded > 0 &&
    (varied ? c.encoded < c.eligible : c.encoded === c.eligible)));
  await request(`/analytics?yearId=${archived}`, admin, 404);
  console.log("Admin and analytics expose two years and Term 2 results for all 18 sections.");

  const { rows: examples } = await pool.query(
    `SELECT DISTINCT ON (a.grade_level) a.assignment_id,a.section_id,a.grade_level,
       u.user_id,u.token_version,d.adviser_user_id,ad.token_version AS adviser_version
     FROM public.class_assignments a JOIN public.users u ON u.user_id=a.teacher_user_id
     JOIN academic.advisories d USING (school_year_id,section_id)
     JOIN public.users ad ON ad.user_id=d.adviser_user_id
     WHERE a.school_year_id=$1 AND a.grade_level IN ('Grade 1','Grade 4')
     ORDER BY a.grade_level,a.assignment_id`, [current],
  );
  assert.equal(examples.length, 2);

  for (const classroom of examples) {
    const id = classroom.assignment_id;
    const classes = await request("/my-classes", classroom);
    assert.ok(classes.length > 0 && classes.every((c) => [current, prior].includes(c.school_year_id)));
    const adviser = { user_id: classroom.adviser_user_id, token_version: classroom.adviser_version };
    const reportYears = await request("/advisory/years", adviser);
    assert.deepEqual(reportYears.map((y) => y.school_year_id), [current, prior]);
    assert.deepEqual((await request(`/advisory/students?yearId=${archived}`, adviser)).data, []);
    await request(`/analytics/advisory?yearId=${archived}`, adviser, 404);

    if (varied) {
      const teaching = await request("/analytics", classroom);
      const advisory = await request("/analytics/advisory?view=summary", adviser);
      const pending = await request("/analytics/advisory?view=pending", adviser);
      for (const rows of [teaching.completion, advisory.scoreCharts.completion]) {
        assert.ok(rows.every((row) => row.encoded > 0 && row.encoded < row.eligible));
        assert.ok(new Set(rows.map((row) => Math.round(100 * row.encoded / row.eligible))).size > 1);
      }
      assert.ok(pending.pending.length > 0);
    }

    const terms = await request(`/my-classes/${id}/terms`, classroom);
    assert.deepEqual(terms.map((t) => t.is_open), [false, true, false]);
    const books = [];
    for (const term of terms) {
      books.push(await request(`/my-classes/${id}/grades?termId=${term.grading_period_id}`, classroom));
    }
    const student = books[0].students[0].student_number;
    const reports = await request(`/students/${student}/report?yearId=${current}`, adviser);
    assert.ok(reports.subjects.length > 0);
    assert.ok(reports.subjects.every(({ terms: [first, second, third] }) =>
      (first.grade ?? first.descriptor) != null && (varied || (second.grade ?? second.descriptor) != null) &&
        (third.grade ?? third.descriptor) == null && !third.open && third.pending));
    const descriptive = classroom.grade_level === "Grade 1";
    const results = (book) => descriptive ? book.observations : book.scores;
    assert.ok(books.every((book) => book.items.length > 0));
    assert.equal(results(books[0]).length, books[0].items.length * books[0].students.length);
    if (varied) assert.ok(results(books[1]).length < books[1].items.length * books[1].students.length);
    else assert.equal(results(books[1]).length, books[1].items.length * books[1].students.length);
    assert.equal(results(books[2]).length, 0);

    if (writeTests) {
      function updated(book) {
        const itemId = book.items[0].item_id;
        const existing = results(book).find((r) => r.student_number === student && r.item_id === itemId);
        const result = descriptive ? { level: existing?.level === "A" ? "B" : "A" }
          : { score: Number(existing?.score) === 0 ? 1 : 0 };
        return { assignmentId: id, itemId, studentNumber: student, ...result };
      }
      await request("/grades", classroom, 409, updated(books[0]));
      const change = updated(books[1]);
      const audit = descriptive
        ? "SELECT count(*) FROM academic.descriptive_observation_audit WHERE actor_user_id=$1 AND item_id=$2"
        : "SELECT count(*) FROM public.score_audit_log WHERE actor_user_id=$1 AND item_id=$2";
      const auditParams = [classroom.user_id, change.itemId];
      const before = Number((await pool.query(audit, auditParams)).rows[0].count);
      const saved = await request("/grades", classroom, 200, change);
      if (descriptive) assert.equal(saved.level, change.level);
      else assert.equal(Number(saved.score), change.score);
      assert.equal(Number((await pool.query(audit, auditParams)).rows[0].count), before + 1);
    }
    console.log(`${classroom.grade_level}: Term 1 complete, Term 2 ${varied ? 'varied across both dashboards' : 'complete'}, Term 3 pending, archived year excluded${writeTests ? ", closed write rejected and open write audited" : ""}.`);
  }
} finally {
  await pool.end();
}
