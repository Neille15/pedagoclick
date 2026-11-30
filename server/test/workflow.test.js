import assert from "node:assert/strict";
import test from "node:test";
import { performance } from "node:perf_hooks";
import { randomBytes } from "node:crypto";

const api = process.env.TEST_API_URL;
const password = process.env.TEST_LOGIN_PASSWORD;
const frontend = process.env.TEST_CLIENT_ORIGIN ?? "http://localhost:5173";
assert.ok(api && password, "Start the isolated fixture API and set TEST_API_URL and TEST_LOGIN_PASSWORD.");

async function request(path, { token, method = "GET", body, origin } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (origin) headers.Origin = origin;
  const start = performance.now();
  const response = await fetch(`${api}/api${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json();
  return { status: response.status, headers: response.headers, data, ms: performance.now() - start };
}

async function login(username, secret = password) {
  return request("/auth/login", { method: "POST", body: { username, password: secret } });
}

test("authenticated school workflow and hardening", async (t) => {
  const teacher = await login("test_teacher");
  const adviser = await login("test_adviser");
  const admin = await login("test_admin");
  assert.deepEqual([teacher.status, adviser.status, admin.status], [200, 200, 200]);
  const teacherToken = teacher.data.token;
  const adviserToken = adviser.data.token;
  const adminToken = admin.data.token;

  assert.equal((await request("/students")).status, 401);
  assert.equal((await request("/admin/users", { token: teacherToken })).status, 403);
  assert.equal((await request("/students", { token: teacherToken })).status, 403);
  assert.equal((await request("/auth/me", { token: "invalid" })).status, 401);
  const missing = await login("invalid-user");
  const wrong = await login("test_admin", "incorrect-password");
  assert.equal(missing.status, 401);
  assert.equal(wrong.status, 401);
  assert.deepEqual(missing.data, wrong.data);

  const allowed = await request("/health", { origin: frontend });
  assert.equal(allowed.headers.get("access-control-allow-origin"), frontend);
  assert.equal(allowed.headers.get("x-content-type-options"), "nosniff");
  assert.ok(allowed.headers.get("content-security-policy"));
  assert.equal(allowed.headers.get("cache-control"), "no-store");
  assert.equal((await request("/health", { origin: "https://other.example" })).headers.has("access-control-allow-origin"), false);

  const measurements = {};
  for (const [name, path, total, rows, token] of [
    ["students first", "/students?page=1&limit=3", 10000, 3, adminToken],
    ["students last", "/students?page=3334&limit=3", 10000, 1, adminToken],
    ["gradebook first", "/my-classes/1/grades?termId=1&page=1", 9000, 25, teacherToken],
    ["gradebook last", "/my-classes/1/grades?termId=1&page=360", 9000, 25, teacherToken],
  ]) {
    const times = [];
    for (let round = 0; round < 6; round += 1) {
      const result = await request(path, { token });
      assert.equal(result.status, 200);
      assert.equal(result.data.total, total);
      assert.equal((result.data.data ?? result.data.students).length, rows);
      if (round) times.push(result.ms);
    }
    measurements[name] = Number(times.sort((a, b) => a - b)[2].toFixed(1));
  }
  t.diagnostic(`Warm median API response, 5 requests each (ms): ${JSON.stringify(measurements)}`);

  const mine = await request("/my-classes?teacherId=3", { token: teacherToken });
  assert.deepEqual(mine.data.map((item) => item.assignment_id), [1]);
  assert.equal((await request("/my-classes/2/grades?termId=1", { token: teacherToken })).status, 403);
  assert.equal((await request("/students/TEST-09001/report?yearId=1", { token: adviserToken })).status, 404);

  const put = (body) => request("/grades", { token: teacherToken, method: "PUT", body });
  const score = { assignmentId: 1, itemId: 1, studentNumber: "TEST-00001", score: 15 };
  assert.equal((await put({ ...score, score: 105 })).status, 400);
  assert.equal((await put({ ...score, score: -1 })).status, 400);
  assert.equal((await put({ ...score, score: "abc" })).status, 400);
  assert.equal((await put({ ...score, studentNumber: "TEST-09001" })).status, 403);
  assert.equal((await put({ ...score, itemId: 6 })).status, 409);
  const saveTimes = [];
  for (const value of [15, 16, 15, 14]) {
    const saved = await put({ ...score, score: value });
    assert.equal(saved.status, 200);
    assert.equal(Number(saved.data.score), value);
    saveTimes.push(Number(saved.ms.toFixed(1)));
  }
  assert.equal((await put({ ...score, score: 14 })).status, 200);
  t.diagnostic(`Authenticated score saves (ms): ${saveTimes.join(", ")}`);
  const audit = await request("/admin/audit", { token: adminToken });
  assert.deepEqual(audit.data.scores.map((item) => [Number(item.old_score), Number(item.new_score)]),
    [[15, 14], [16, 15], [15, 16], [14, 15]]);

  let report = await request("/students/TEST-00001/report?yearId=1", { token: adviserToken });
  assert.equal(report.status, 200);
  assert.equal(report.data.subjects[0].terms[0].grade, 75);
  assert.equal(report.data.subjects[0].final, null);
  const close = await request("/admin/terms/1", { token: adminToken, method: "PATCH", body: { isOpen: false } });
  assert.equal(close.status, 200);
  report = await request("/students/TEST-00001/report?yearId=1", { token: adviserToken });
  assert.equal(report.data.subjects[0].final, 75);
  assert.equal(report.data.average, 75);
  assert.equal((await put(score)).status, 409);
  assert.equal((await request("/admin/terms/1", {
    token: adminToken, method: "PATCH", body: { isOpen: true },
  })).status, 200);
  assert.equal((await request("/admin/assignments/1", { token: adminToken, method: "DELETE" })).status, 409);

  const options = await request("/admin/options", { token: adminToken });
  const testTeacher = options.data.teachers.find((item) => item.user_role === "SubjectTeacher");
  const testAdviser = options.data.teachers.find((item) => item.user_role === "Adviser");
  const create = (body) => request("/admin/assignments", { token: adminToken, method: "POST", body });
  const assignment = { teacherId: testTeacher.user_id, yearId: 1, subjectId: 3, sectionId: 2 };
  assert.equal((await create({ ...assignment, subjectId: 9999 })).status, 400);
  const created = await create(assignment);
  assert.equal(created.status, 201);
  assert.equal((await create(assignment)).status, 409);
  const newId = created.data.assignment_id;
  assert.equal((await request(`/admin/assignments/${newId}/teacher`, {
    token: adminToken, method: "PATCH", body: { teacherId: testAdviser.user_id },
  })).status, 200);
  assert.equal((await request("/my-classes", { token: adviserToken })).data.some((item) => item.assignment_id === newId), true);
  assert.equal((await request(`/admin/assignments/${newId}`, { token: adminToken, method: "DELETE" })).status, 204);

  const extra = await create({ ...assignment, subjectId: 2, sectionId: 1 });
  assert.equal(extra.status, 201);
  const newAssessment = await request(`/my-classes/${extra.data.assignment_id}/assessments`, {
    token: teacherToken, method: "POST",
    body: { termId: 1, name: "Synthetic assessment", component: "WW", maxScore: 20 },
  });
  assert.equal(newAssessment.status, 201);
  assert.equal((await put({ ...score, assignmentId: extra.data.assignment_id,
    itemId: newAssessment.data.item_id, score: 12.5 })).status, 200);

  const createdUser = await request("/admin/users", {
    token: adminToken, method: "POST",
    body: { username: "temporary_teacher", fullName: "Temporary Teacher", jobTitle: "Teacher",
      role: "SubjectTeacher", password },
  });
  assert.equal(createdUser.status, 201);
  assert.equal(Object.hasOwn(createdUser.data, "password_hash"), false);

  const oldSession = await login("temporary_teacher");
  const tempPath = `/admin/users/${createdUser.data.user_id}`;
  const newPassword = randomBytes(18).toString("hex");
  assert.equal((await request(`${tempPath}/password`, {
    token: adminToken, method: "PUT", body: { password: newPassword },
  })).status, 204);
  assert.equal((await request("/auth/me", { token: oldSession.data.token })).status, 401);
  assert.equal((await login("temporary_teacher", newPassword)).status, 200);

  const stage = (id, status) => request(`/admin/users/${id}/status`, {
    token: adminToken, method: "PATCH", body: { status, reason: "Local workflow test" },
  });
  const adminUser = await request("/auth/me", { token: adminToken });
  assert.equal((await stage(adminUser.data.user_id, "Locked")).status, 409);
  assert.equal((await stage(testTeacher.user_id, "Locked")).status, 200);
  assert.equal((await request("/auth/me", { token: teacherToken })).status, 401);
  assert.equal((await login("test_teacher")).status, 401);
  assert.equal((await stage(testTeacher.user_id, "Active")).status, 200);
  assert.equal((await request("/auth/me", { token: teacherToken })).status, 401);
  const reactivated = await login("test_teacher");
  assert.equal(reactivated.status, 200);
  const data = await request("/my-classes/1/grades?termId=1", { token: reactivated.data.token });
  assert.equal(Number(data.data.scores.find((item) => item.item_id === 1).score), 14);

  let attempts = 0;
  let limited;
  do {
    limited = await login("invalid-user");
    attempts += 1;
  } while (limited.status === 401 && attempts <= 11);
  assert.equal(limited.status, 429);
});
