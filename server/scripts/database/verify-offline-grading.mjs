import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import jwt from "jsonwebtoken";
import pg from "pg";

const api = new URL(process.env.TEST_API_URL);
assert.equal(api.hostname, "127.0.0.1");
const admin = new pg.Client({ connectionString: process.env.REHEARSAL_ADMIN_URL });
await admin.connect();
assert.equal((await admin.query("SELECT current_database() AS name")).rows[0].name, "offline_sync_rehearsal");
let blocked = false;

try {
  const { rows: examples } = await admin.query(`
    SELECT DISTINCT ON (c.result_kind) c.result_kind,u.user_id,u.token_version,a.assignment_id,
      p.grading_period_id,i.item_id,i.max_score,e.student_number,
      coalesce(s.revision,d.revision,0)::text AS revision,s.score,d.level
    FROM public.school_years y JOIN public.grading_periods p USING(school_year_id)
    JOIN public.assessment_items i USING(school_year_id,grading_period_id)
    JOIN public.enrollments e USING(school_year_id,section_id)
    JOIN public.class_assignments a ON a.assignment_id=i.assignment_id
    JOIN academic.curriculum c ON (c.school_year_id,c.grade_level,c.subject_id)=(a.school_year_id,a.grade_level,a.subject_id)
    JOIN public.users u ON u.user_id=a.teacher_user_id
    LEFT JOIN public.student_scores s ON (s.enrollment_id,s.item_id)=(e.enrollment_id,i.item_id)
    LEFT JOIN academic.descriptive_observations d ON (d.enrollment_id,d.item_id)=(e.enrollment_id,i.item_id)
    WHERE y.is_current AND p.is_open AND u.account_status='Active' AND (s.score IS NOT NULL OR d.level IS NOT NULL)
    ORDER BY c.result_kind,i.item_id,e.enrollment_id
  `);
  assert.equal(examples.length, 2);
  function token(row) {
    return jwt.sign({ version: row.token_version }, process.env.JWT_SECRET, {
      subject: String(row.user_id), expiresIn: "30m", algorithm: "HS256",
    });
  }

  async function request(path, row, body) {
    const response = await fetch(new URL(`/api${path}`, api), {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token(row)}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, data: await response.json(), backupAt: response.headers.get("X-Pedagoclick-Backup-At") };
  }

  for (const row of examples) {
    row.draft = {
      assignmentId: row.assignment_id,
      itemId: row.item_id,
      studentNumber: row.student_number,
      expectedRevision: row.revision,
      operationId: randomUUID(),
      ...(row.result_kind === "descriptive" ? { level: row.level === "A" ? "B" : "A" } : { score: Number(row.score) === 0 ? 1 : 0 }),
    };
    const book = await request(`/my-classes/${row.assignment_id}/grades?termId=${row.grading_period_id}`, row);
    assert.equal(book.status, 200, JSON.stringify(book.data));
    assert.equal(book.data.offlineSyncAvailable, true);
  }

  await admin.query("ALTER ROLE pc_cloud_api NOLOGIN");
  blocked = true;
  await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='pc_cloud_api'");
  let fallback;
  for (let i = 0; i < 24; i++) {
    fallback = await request("/auth/me", examples[0]);
    if (fallback.backupAt) break;
    await delay(1000);
  }
  assert.equal(fallback.status, 200, JSON.stringify(fallback.data));
  assert.ok(fallback.backupAt);
  for (const row of examples) {
    const book = await request(`/my-classes/${row.assignment_id}/grades?termId=${row.grading_period_id}`, row);
    assert.equal(book.status, 200, JSON.stringify(book.data));
    const queued = await request("/grades/sync", row, row.draft);
    assert.equal(queued.status, 202, JSON.stringify(queued.data));
    assert.equal(queued.data.pending, true);
  }
  const duplicate = await request("/grades/sync", examples[0], examples[0].draft);
  assert.equal(duplicate.status, 202);
  console.log("Read-only fallback works. Both result types were durably queued.");

  await admin.query("ALTER ROLE pc_cloud_api LOGIN");
  blocked = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    const receipts = await admin.query("SELECT count(*)::int AS count FROM academic.grade_entry_receipts WHERE operation_id=ANY($1::uuid[])",
      [examples.map((row) => row.draft.operationId)]);
    if (receipts.rows[0].count === examples.length) break;
    assert.ok(attempt < 29, "The local worker did not finish syncing.");
    await delay(1000);
  }

  for (const row of examples) {
    const replay = await request("/grades/sync", row, row.draft);
    assert.equal(replay.status, 200, JSON.stringify(replay.data));
    const stale = await request("/grades/sync", row, { ...row.draft, operationId: randomUUID() });
    assert.equal(stale.status, 409);
    const changed = await request("/grades/sync", row, { ...row.draft, expectedRevision: "0" });
    assert.equal(changed.status, 409);
    const descriptive = row.result_kind === "descriptive";
    const { rows: [audit] } = await admin.query(descriptive
      ? `SELECT count(*)::int AS count FROM academic.descriptive_observation_audit d
         JOIN public.enrollments e USING(enrollment_id)
         WHERE d.item_id=$1 AND d.actor_user_id=$2 AND e.student_number=$3 AND d.new_level=$4`
      : `SELECT count(*)::int AS count FROM public.score_audit_log
         WHERE item_id=$1 AND actor_user_id=$2 AND student_number=$3 AND new_score=$4`,
      [row.item_id, row.user_id, row.student_number, row.draft.level ?? row.draft.score]);
    assert.equal(audit.count, 1, "The sync and retry should produce one audit record.");
  }
  console.log("Queued edits synced once for both result types. Stale versions and conflicting operation IDs were rejected.");

  if (process.env.TEST_PLAYWRIGHT_MODULE) {
    const { chromium } = await import(process.env.TEST_PLAYWRIGHT_MODULE);
    const browser = await chromium.launch({
      executablePath: process.env.TEST_CHROMIUM, headless: true, args: ["--no-sandbox"],
    });
    try {
      const row = examples.find((example) => example.result_kind === "term");
      const probe = await browser.newContext();
      const page = await probe.newPage();
      await page.addInitScript((value) => sessionStorage.setItem("pedagoclick.session", value), token(row));
      await page.goto(new URL(`/classes/${row.assignment_id}`, api).href);
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await page.getByRole("button", { name: "Prepare gradebook for offline use" }).click();
      await page.getByText("This gradebook is available offline for this session.").waitFor();
      await probe.setOffline(true);
      await page.reload();
      await page.getByText(/Showing the downloaded gradebook/).waitFor();
      await page.getByRole("button", { name: /Edit score for/ }).first().click();
      await page.getByRole("spinbutton").fill("1");
      await page.getByRole("button", { name: "Save score" }).click();
      await page.getByText("Saved locally · Pending sync").waitFor();
      await page.getByText(/1 saved grade draft/).waitFor();
      await probe.setOffline(false);
      await page.getByText(/1 saved grade draft/).waitFor({ state: "hidden" });
      console.log("Chromium reopened the gradebook offline, saved an IndexedDB draft, and synced it after reconnect.");
    } finally {
      await browser.close();
    }
  }
} finally {
  if (blocked) await admin.query("ALTER ROLE pc_cloud_api LOGIN");
  await admin.end();
}
