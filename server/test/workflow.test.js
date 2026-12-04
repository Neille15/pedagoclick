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

  const findStudent = (search, page = 1) =>
    request(`/my-classes/1/grades?${new URLSearchParams({ termId: 1, page, search })}`, { token: teacherToken });
  for (const search of ["student 9000", "Synthetic  Student 9000", "test-09000"]) {
    const result = await findStudent(search);
    assert.equal(result.status, 200);
    assert.equal(result.data.total, 1);
    assert.equal(result.data.students[0].student_number, "TEST-09000");
  }
  const matchingPage = await findStudent("test-000", 2);
  assert.equal(matchingPage.data.total, 99);
  assert.equal(matchingPage.data.students[0].student_number, "TEST-00026");
  assert.deepEqual((await findStudent("test-09001")).data.students, []);
  assert.deepEqual((await findStudent("%")).data.students, []);

  const mine = await request("/my-classes?teacherId=3", { token: teacherToken });
  assert.deepEqual(mine.data.map((item) => item.assignment_id), [1]);
  assert.equal(mine.data[0].is_current, true);
  const teachingOverview = await request("/workspace", { token: teacherToken });
  assert.equal(teachingOverview.status, 200);
  assert.deepEqual(teachingOverview.data.classes.map((row) => row.id), [1]);
  assert.equal(teachingOverview.data.classes[0].sectionId, 1);
  assert.deepEqual(teachingOverview.data.classes[0].assessments.map(({ component_code, exam_part_code }) =>
    [component_code, exam_part_code]), [["WW", null], ["PT", null], ["EX", "ST1"], ["EX", "ST2"], ["EX", "TE"]]);
  assert.equal(teachingOverview.data.classes[0].assessments[0].total, 9000);
  assert.equal(teachingOverview.data.classes[0].assessments[0].entered, 1);
  const adviserOverview = await request("/workspace", { token: adviserToken });
  assert.equal(adviserOverview.status, 200);
  assert.deepEqual(adviserOverview.data.classes.map(({ id, sectionId }) => [id, sectionId]), [[2, 2]]);
  const adminOverview = await request("/workspace", { token: adminToken });
  assert.equal(adminOverview.status, 200);
  assert.equal(adminOverview.data.assignments, 2);
  assert.equal(adminOverview.data.activeAccounts, 3);
  const enteredRoster = await request("/my-classes/1/grades?termId=1&itemId=1&status=entered", { token: teacherToken });
  assert.equal(enteredRoster.data.total, 1);
  const missingRoster = await request("/my-classes/1/grades?termId=1&itemId=1&status=missing&search=test-000", { token: teacherToken });
  assert.equal(missingRoster.data.total, 98);
  assert.equal(missingRoster.data.students[0].student_number, "TEST-00002");
  assert.equal((await request("/my-classes/1/grades?termId=1&itemId=6&status=missing", { token: teacherToken })).status, 404);
  const advisoryLookup = await request("/advisory/students?yearId=1&search=test-09000", { token: adviserToken });
  assert.deepEqual(advisoryLookup.data.data.map((student) => student.student_number), ["TEST-09000"]);
  assert.deepEqual((await request("/advisory/students?yearId=1&search=test-09001", { token: adviserToken })).data.data, []);
  const filteredAssignments = await request(
    "/admin/assignments?page=1&teacher=TEST_TEACHER&yearId=1&grade=Grade%206&sectionId=1&subjectId=1",
    { token: adminToken },
  );
  assert.equal(filteredAssignments.status, 200);
  assert.deepEqual(filteredAssignments.data.data.map((item) => item.assignment_id), [1]);
  assert.equal(filteredAssignments.data.hasNext, false);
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
  let report = await request("/students/TEST-00001/report?yearId=1", { token: adviserToken });
  assert.equal(report.status, 200);
  assert.equal(report.data.subjects[0].terms[0].grade, 75);
  assert.equal(report.data.subjects[0].final, null);
  assert.equal(report.data.average, null);
  assert.equal(report.data.provisionalAverage, 75);
  const close = await request("/admin/terms/1", { token: adminToken, method: "PATCH", body: { isOpen: false } });
  assert.equal(close.status, 200);
  const audit = await request("/admin/audit", { token: adminToken });
  assert.equal(audit.status, 200);
  assert.deepEqual(Object.keys(audit.data), ["administration"]);
  assert.equal(audit.data.administration[0].action, "term.status");
  const auditPage = await request("/admin/audit?page=1", { token: adminToken });
  assert.deepEqual(auditPage.data, { administration: audit.data.administration, page: 1, hasNext: false });
  assert.equal((await request("/analytics/advisory", { token: teacherToken })).status, 403);
  assert.equal((await request("/admin/audit", { token: teacherToken })).status, 403);
  report = await request("/students/TEST-00001/report?yearId=1", { token: adviserToken });
  assert.equal(report.data.subjects[0].final, 75);
  assert.equal(report.data.average, 75);
  assert.equal(report.data.provisionalAverage, null);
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
    body: { termId: 1, name: "Written Work Practice", component: "WW", maxScore: 20 },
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
  const setRole = (id, role, token = adminToken) => request(`/admin/users/${id}/role`, {
    token, method: "PATCH", body: { role, reason: "Local workflow test" },
  });
  assert.equal((await setRole(createdUser.data.user_id, "Adviser", teacherToken)).status, 403);
  assert.equal((await setRole(createdUser.data.user_id, "Unknown")).status, 400);
  assert.equal((await setRole(testAdviser.user_id, "SubjectTeacher")).status, 409);
  assert.equal((await setRole(testTeacher.user_id, "Admin")).status, 409);
  const roleChange = await setRole(createdUser.data.user_id, "Adviser");
  assert.equal(roleChange.status, 200);
  assert.deepEqual(roleChange.data, { user_id: createdUser.data.user_id, user_role: "Adviser" });
  assert.equal((await request("/auth/me", { token: oldSession.data.token })).status, 401);
  const reassigned = await login("temporary_teacher");
  assert.equal(reassigned.data.role, "Adviser");
  assert.equal((await request("/advisory/years", { token: reassigned.data.token })).status, 200);
  const roleAudit = await request("/admin/audit", { token: adminToken });
  assert.equal(roleAudit.data.administration[0].action, "user.role");
  assert.deepEqual(roleAudit.data.administration[0].details, {
    from: "SubjectTeacher", to: "Adviser", reason: "Local workflow test",
  });
  const newPassword = randomBytes(18).toString("hex");
  assert.equal((await request(`${tempPath}/password`, {
    token: adminToken, method: "PUT", body: { password: newPassword },
  })).status, 204);
  assert.equal((await request("/auth/me", { token: reassigned.data.token })).status, 401);
  assert.equal((await login("temporary_teacher", newPassword)).status, 200);

  const stage = (id, status) => request(`/admin/users/${id}/status`, {
    token: adminToken, method: "PATCH", body: { status, reason: "Local workflow test" },
  });
  const adminUser = await request("/auth/me", { token: adminToken });
  assert.equal((await setRole(adminUser.data.user_id, "SubjectTeacher")).status, 409);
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

  const addYear = (yearLabel, token = adminToken) => request("/admin/school-years", {
    token, method: "POST", body: { yearLabel },
  });
  assert.equal((await addYear("2027-2028", reactivated.data.token)).status, 403);
  assert.equal((await addYear("2027-2029")).status, 400);
  const newYear = await addYear("2027-2028");
  assert.equal(newYear.status, 201);
  assert.equal(newYear.data.is_current, false);
  assert.deepEqual(newYear.data.terms.map((term) => [term.term_name, term.is_open]),
    [["Term 1", false], ["Term 2", false], ["Term 3", false]]);
  assert.equal((await addYear("2027-2028")).status, 409);
  assert.equal((await create({ ...assignment, yearId: newYear.data.school_year_id })).status, 409);
  const changePeriod = (term, body) => request(`/admin/terms/${term.grading_period_id}`, {
    token: adminToken, method: "PATCH", body,
  });
  assert.equal((await changePeriod(newYear.data.terms[0], {
    startDate: "2027-06-01", endDate: "2027-09-01",
  })).status, 200);
  assert.equal((await changePeriod(newYear.data.terms[1], {
    startDate: "2027-08-01", endDate: "2027-12-01",
  })).status, 409);
  assert.equal((await changePeriod(newYear.data.terms[0], { isOpen: true })).data.is_open, true);
  assert.equal((await changePeriod(newYear.data.terms[0], { isOpen: false })).data.is_open, false);
  assert.equal((await request(`/admin/school-years/${newYear.data.school_year_id}/current`, {
    token: adminToken, method: "PATCH",
  })).data.is_current, true);
  assert.deepEqual((await request("/admin/assignments", { token: adminToken })).data, []);
  assert.equal((await create(assignment)).status, 409);
  assert.equal((await request("/admin/assignments/1/teacher", {
    token: adminToken, method: "PATCH", body: { teacherId: testAdviser.user_id },
  })).status, 404);
  assert.equal((await create({ ...assignment, yearId: newYear.data.school_year_id })).status, 201);

  let attempts = 0;
  let limited;
  do {
    limited = await login("invalid-user");
    attempts += 1;
  } while (limited.status === 401 && attempts <= 11);
  assert.equal(limited.status, 429);
});
