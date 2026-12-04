import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import jwt from "jsonwebtoken";
import pg from "pg";

const connectionString = process.env.STUDENT_TEST_DATABASE_URL;
const origin = process.env.STUDENT_TEST_API_URL;
const secret = process.env.STUDENT_TEST_JWT_SECRET;
assert.ok(connectionString && origin && secret, "Run this test against an isolated corrected database and API.");
assert.match(new URL(connectionString).pathname, /^\/(roster|student_management_test)$/,
  "Use a disposable database named roster or student_management_test.");

test("admin roster, grade history, archives, readmission and year-end", async (t) => {
  const db = new pg.Pool({ connectionString });
  t.after(() => db.end());
  const suffix = randomBytes(4).toString("hex");
  const { rows: [admin] } = await db.query("SELECT * FROM public.users WHERE user_role='Admin' AND account_status='Active' ORDER BY user_id LIMIT 1");
  const token = (user) => jwt.sign({ version: user.token_version }, secret, { subject: String(user.user_id) });
  const adminToken = token(admin);
  async function request(path, expected, { body, method = "GET", credential = adminToken } = {}) {
    const response = await fetch(origin + "/api" + path, {
      method, headers: { Authorization: `Bearer ${credential}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(data)}`);
    return data;
  }
  const post = (path, body, expected = 200, credential) => request(path, expected, { method: "POST", body, credential });
  const patch = (path, body, expected = 200) => request(path, expected, { method: "PATCH", body });
  const roster = await request("/students?view=roster&limit=3", 200);
  const { currentYearId: yearId, sections, years } = roster.filters;
  assert.ok(yearId);
  assert.equal(roster.data.length, 3);
  const gradeSections = (grade) => sections.filter((s) => s.school_year_id === yearId && s.grade_number === grade);
  const [first, second] = gradeSections(2).map((s) => s.section_id);
  const [descriptive] = gradeSections(1).map((s) => s.section_id);
  const [sixth] = gradeSections(6).map((s) => s.section_id);
  const sourceYear = years.find((year) => year.school_year_id === yearId);
  const startingYear = Number(sourceYear.year_label.slice(0, 4));
  const plannedYear = await post("/admin/school-years", {
    yearLabel: `${startingYear + 2}-${startingYear + 3}`,
  }, 201);
  assert.equal(plannedYear.terms.length, 3);
  const { rows: [template] } = await db.query(`
    SELECT (SELECT count(*)::int FROM academic.section_offerings WHERE school_year_id=$1) AS offerings,
           (SELECT count(*)::int FROM academic.curriculum WHERE school_year_id=$1) AS subjects,
           (SELECT count(*)::int FROM public.class_assignments WHERE school_year_id=$1) AS assignments
  `, [plannedYear.school_year_id]);
  assert.equal(template.offerings, sections.filter((section) => section.school_year_id === yearId).length);
  assert.ok(template.subjects > 0);
  assert.equal(template.assignments, 0);
  const { rows: [assignedAdviser] } = await db.query(
    "SELECT adviser_user_id FROM academic.advisories WHERE school_year_id=$1 ORDER BY section_id LIMIT 1",
    [yearId],
  );
  await patch(`/admin/users/${assignedAdviser.adviser_user_id}/role`,
    { role: "SubjectTeacher", reason: "Check that the assigned adviser keeps access" }, 409);
  const firstPage = await request(`/students?grade=2&sectionId=${first}&limit=2`, 200);
  const secondPage = await request(`/students?grade=2&sectionId=${first}&limit=2&page=2`, 200);
  assert.equal(firstPage.total, secondPage.total);
  assert.ok(firstPage.data.length && secondPage.data.length);
  assert.ok([...firstPage.data, ...secondPage.data].every((s) => s.section_id === first && s.grade_number === 2));
  assert.notEqual(firstPage.data[0].enrollment_id, secondPage.data[0].enrollment_id);
  await request("/students?grade=7", 400);
  await request("/students?view=archive&exitType=graduated", 200);

  const makeLearner = (firstName, grade, sectionId, expected = 201, extras = {}) =>
    post("/students", { firstName, lastName: suffix, grade, yearId, sectionId, ...extras }, expected);
  await makeLearner("Wrong Grade", 6, first, 409);
  const student = await makeLearner("Numeric", 2, first);
  const matches = await makeLearner("Numeric", 2, first, 409);
  assert.deepEqual(matches.matches.map((match) => match.student_number), [student.student_number]);
  const peer = await makeLearner("Numeric", 2, first, 201, { confirmedMatches: [student.student_number] });
  assert.notEqual(peer.student_number, student.student_number);
  assert.match(student.student_number, new RegExp(`^${String(Number(sourceYear.year_label.slice(0, 4)) - 1).slice(-2)}-\\d{6}$`));
  const studentPath = `/students/enrollments/${student.enrollment_id}`;
  const profile = `/students/${student.student_number}`;
  await patch(profile, { firstName: "Corrected", lastName: suffix, expectedFirstName: "Numeric", expectedLastName: suffix });
  const stale = await patch(profile, { firstName: "Stale", lastName: suffix, expectedFirstName: "Numeric", expectedLastName: suffix }, 409);
  assert.equal(stale.current.first_name, "Corrected");
  await patch(studentPath + "/section", { yearId, sectionId: sixth, expectedSectionId: first }, 409);
  const otherYear = years.find((year) => year.school_year_id !== yearId);
  await patch(studentPath + "/section", { yearId: otherYear.school_year_id, sectionId: second, expectedSectionId: first }, 404);
  await patch(studentPath + "/section", { yearId, sectionId: second, expectedSectionId: first });

  async function getAssessment(sectionId) {
    const { rows: [assignment] } = await db.query(`
      SELECT a.assignment_id, i.item_id, p.grading_period_id, p.start_date::text, u.user_id, u.token_version
      FROM public.class_assignments a JOIN public.users u ON u.user_id=a.teacher_user_id
      JOIN public.assessment_items i USING(assignment_id)
      JOIN public.grading_periods p ON p.grading_period_id=i.grading_period_id
      WHERE a.school_year_id=$1 AND a.section_id=$2 AND p.is_open AND u.account_status='Active'
      ORDER BY i.item_id LIMIT 1`, [yearId, sectionId]);
    assert.ok(assignment, "The corrected test database must have an open grading period.");
    return assignment;
  }
  const numeric = await getAssessment(second);
  const writer = token(numeric);
  await request("/students?view=archive", 403, { credential: writer });
  await post("/students/year-end", {}, 403, writer);
  await post(studentPath + "/exit", {}, 403, writer);
  const { rows: [adviser] } = await db.query("SELECT * FROM public.users WHERE user_role='Adviser' AND account_status='Active' LIMIT 1");
  await post("/students", {}, 403, token(adviser));

  const gradeBody = (a, learner, data) => ({ assignmentId: a.assignment_id,
    itemId: a.item_id, studentNumber: learner.student_number, ...data });
  const numericScore = gradeBody(numeric, student, { score: 1 });
  const exit = { yearId, expectedSectionId: second, effectiveOn: numeric.start_date, exitType: "transfer_out" };
  await request("/grades", 200, { method: "PUT", credential: writer, body: numericScore });
  await patch(studentPath + "/section", { yearId, sectionId: first, expectedSectionId: second }, 409);
  const race = await Promise.allSettled([
    fetch(origin + "/api/grades", { method: "PUT", headers: { Authorization: `Bearer ${writer}`,
      "Content-Type": "application/json" }, body: JSON.stringify({ ...numericScore, score: 2 }) }),
    post(studentPath + "/exit", exit),
  ]);
  assert.equal(race[0].status, "fulfilled");
  assert.ok([200, 409].includes(race[0].value.status));
  assert.equal(race[1].status, "fulfilled");
  await request("/grades", 409, { method: "PUT", credential: writer, body: numericScore });
  await assert.rejects(db.query("UPDATE public.student_scores SET score=1 WHERE enrollment_id=$1",
    [student.enrollment_id]), { constraint: "roster_participation_closed" });
  const historic = await request(`/my-classes/${numeric.assignment_id}/grades?termId=${numeric.grading_period_id}&search=${student.student_number}`,
    200, { credential: writer });
  assert.equal(historic.students[0].participation_closed, true);
  assert.equal(historic.scores.length, 1);
  assert.equal((await request(`/students?search=${student.student_number}`, 200)).total, 0);
  const lookupArchive = async (learner, type) =>
    (await request(`/students?view=archive&search=${learner.student_number}&exitType=${type}`, 200)).data[0];
  const archived = await lookupArchive(student, "transfer_out");
  assert.equal(archived.can_readmit, true);
  const returnToSecond = { fromYearId: yearId, yearId, sectionId: second, grade: 2, eventId: archived.event_id };
  await post(studentPath + "/readmission", { ...returnToSecond, sectionId: first }, 409);
  assert.equal((await post(studentPath + "/readmission", returnToSecond)).enrollment_id, student.enrollment_id);
  assert.equal((await post(studentPath + "/readmission", returnToSecond)).enrollment_id, student.enrollment_id);
  const readmitted = await lookupArchive(student, "transfer_out");
  assert.ok(readmitted.readmitted_on && !readmitted.can_readmit);
  await request("/grades", 200, { method: "PUT", credential: writer, body: numericScore });

  const observationLearner = await makeLearner("Observation", 1, descriptive);
  const observation = await getAssessment(descriptive);
  const observationWriter = token(observation);
  const observationScore = gradeBody(observation, observationLearner, { level: "A" });
  const observationPath = `/students/enrollments/${observationLearner.enrollment_id}`;
  await request("/grades", 200, { method: "PUT", credential: observationWriter, body: observationScore });
  await post(observationPath + "/exit", { yearId, expectedSectionId: descriptive,
    effectiveOn: observation.start_date, exitType: "dropout" });
  await request("/grades", 409, { method: "PUT", credential: observationWriter, body: { ...observationScore, level: "B" } });
  await assert.rejects(db.query("UPDATE academic.descriptive_observations SET level='B' WHERE enrollment_id=$1",
    [observationLearner.enrollment_id]), { constraint: "roster_participation_closed" });
  const dropout = await lookupArchive(observationLearner, "dropout");
  const value = await db.query("SELECT level FROM academic.descriptive_observations WHERE enrollment_id=$1", [observationLearner.enrollment_id]);
  assert.equal(value.rows[0].level, "A");

  const yearEndLearner = await makeLearner("Promote", 2, first);
  const graduate = await makeLearner("Graduate", 6, sixth);
  const promotable = { enrollmentId: peer.enrollment_id, outcome: "Promoted" };
  const nextPromotable = { enrollmentId: yearEndLearner.enrollment_id, outcome: "Promoted" };
  const yearEnd = (entries, expected, nextYearId, sectionId = first) =>
    post("/students/year-end", { yearId, sectionId, nextYearId, entries }, expected);
  await yearEnd([promotable], 409);
  await db.query(`UPDATE public.grading_periods
    SET is_open=false, end_date=least(end_date, current_date-1), start_date=least(start_date,current_date-1)
    WHERE school_year_id=$1`, [yearId]);
  await yearEnd([promotable], 409, yearId);
  const start = Number(sourceYear.year_label.slice(0, 4));
  const { rows: [newYear] } = await db.query(`INSERT INTO public.school_years(year_label) VALUES($1)
    RETURNING school_year_id`, [`${start + 1}-${start + 2}`]);
  const destinationYear = newYear.school_year_id;
  const [target, readmissionSection] = [3, 1].map((grade) => gradeSections(grade)[0].section_id);
  await yearEnd([{ ...promotable, destinationSectionId: target }], 409, destinationYear);
  await db.query(`INSERT INTO academic.section_offerings(school_year_id,section_id,grade_level,section_name)
    SELECT $1,section_id,grade_level,section_name FROM academic.section_offerings
    WHERE school_year_id=$2 AND section_id=ANY($3::int[])`, [destinationYear, yearId, [target, readmissionSection]]);
  await db.query(`INSERT INTO academic.advisories(school_year_id,section_id,adviser_user_id)
    VALUES ($1,$2,$3)`, [destinationYear, readmissionSection, adviser.user_id]);
  const adviserYears = await request("/advisory/years", 200, { credential: token(adviser) });
  assert.ok(adviserYears.some((year) => year.school_year_id === destinationYear));
  const emptyRoster = await request(`/advisory/students?yearId=${destinationYear}`, 200,
    { credential: token(adviser) });
  assert.deepEqual(emptyRoster.data, []);
  await yearEnd([{ ...promotable, destinationSectionId: target }, { ...nextPromotable, destinationSectionId: readmissionSection }], 409, destinationYear);
  const unchanged = await db.query("SELECT * FROM academic.annual_outcomes WHERE enrollment_id=$1", [peer.enrollment_id]);
  assert.equal(unchanged.rowCount, 0);
  const batch = [promotable, nextPromotable].map((entry) => ({ ...entry, destinationSectionId: target }));
  const promoted = await yearEnd(batch, 200, destinationYear);
  assert.equal(promoted.results.length, 2);
  assert.deepEqual((await yearEnd(batch, 200, destinationYear)).results, promoted.results);
  await yearEnd([{ enrollmentId: graduate.enrollment_id, outcome: "Completed" }], 200, undefined, sixth);
  assert.equal((await lookupArchive(graduate, "graduated")).can_readmit, false);

  await db.query("UPDATE public.school_years SET is_current=(school_year_id=$1) WHERE school_year_id IN ($1,$2)",
    [destinationYear, yearId]);
  const later = await post(observationPath + "/readmission", { fromYearId: yearId, yearId: destinationYear,
    grade: 1, sectionId: readmissionSection, eventId: dropout.event_id });
  assert.notEqual(later.enrollment_id, observationLearner.enrollment_id);
  const current = await request(`/students?search=${observationLearner.student_number}`, 200);
  assert.equal(current.data[0].student_number, observationLearner.student_number);
  assert.equal((await lookupArchive(observationLearner, "dropout")).readmitted_year, `${start + 1}-${start + 2}`);
});
