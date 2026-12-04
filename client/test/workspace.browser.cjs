const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const origin = new URL(process.env.TEST_WEB_URL || "http://127.0.0.1:55537").origin;
const screenshotDir = process.env.TEST_SCREENSHOTS_DIR || mkdtempSync(join(tmpdir(), "pedagoclick-browser-"));
const study = { enrollment_id: 1, school_year_id: 1, section_id: 2, section_name: "Bayanihan", grade_number: 6,
  grade_level: "Grade 6", year_label: "2026-2027", student_number: "26-000001", first_name: "Sample", last_name: "Learner" };
const filters = { currentYearId: 1, years: [{ school_year_id: 1, year_label: "2026-2027" }],
  sections: [study, { school_year_id: 1, section_id: 3, section_name: "Rosal", grade_level: "Grade 1", grade_number: 1 }] };
const attentionContext = { yearId: 2, periodId: 3, years: [{ id: 2, label: "2025-2026", is_current: false, teaches: true }],
  periods: [{ id: 3, yearId: 2, label: "Term 1", open: true }] };
const analyticsFixture = {
  yearId: 1, periodId: 1, years: [{ id: 1, label: "2026-2027" }],
  periods: [{ id: 1, label: "Term 1" }], sections: [{ id: 2, grade: "Grade 6", label: "Bayanihan" }],
  subjects: [{ id: 8, label: "Mathematics" }], refreshedAt: "2026-12-01T14:00:00.000Z",
  completion: [{ section_id: 2, section: "Bayanihan", grade: "Grade 6", subject_id: 8,
    subject: "Mathematics", encoded: 90, eligible: 120 }],
  components: [{ component: "WW", missing: 30, eligible: 120 }],
};

async function mockPage(browser, viewport, role, dark, reducedMotion = "reduce", advisoryYears = filters.years) {
  const page = await browser.newPage({ viewport, reducedMotion, colorScheme: dark ? "dark" : "light" });
  const errors = [];
  let expired = false;
  let staleRequest;
  let releaseStale;
  const staleStarted = new Promise((resolve) => { staleRequest = resolve; });
  const stalePaused = new Promise((resolve) => { releaseStale = resolve; });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => sessionStorage.setItem("pedagoclick.session", "mock-session"));
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const headers = { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "authorization,content-type" };
    const send = (json, status = 200) => route.fulfill({ headers, status, json });
    switch (url.pathname) {
      case "/api/auth/me": return send({ user_role: role, username: "fixture", full_name: "Test Account" });
      case "/api/advisory/years": return send(advisoryYears);
      case "/api/admin/options":
        return send({
          years: [{ ...filters.years[0], is_current: true }],
          sectionOfferings: [
            { school_year_id: 1, section_id: 3, grade_level: "Grade 1", grade_number: 1,
              section_name: "Rosal", staffing_managed: true, adviser_user_id: 4, adviser_name: "Annie Reyes" },
            { school_year_id: 1, section_id: 4, grade_level: "Grade 3", grade_number: 3, section_name: "Maya" },
          ],
          subjects: [{ subject_id: 1, subject_name: "Mathematics" }],
          teachers: [], currentCurriculum: null, currentSpecializations: [], advisoryAssignmentsAvailable: true,
        });
      case "/api/admin/assignments": return send([]);
      case "/api/analytics": {
        if (role !== "Admin") return send({ ...analyticsFixture, canSeeReadiness: false, readiness: [] });
        const completion = [
          { section_id: 4, section: "Rubi", grade: "Grade 5", encoded: 9, eligible: 10 },
          ...analyticsFixture.completion,
          { section_id: 5, section: "Katapatan", grade: "Grade 6", encoded: 40, eligible: 80 },
        ];
        const inScope = row => (!url.searchParams.has("grade") || row.grade === url.searchParams.get("grade"))
          && (!url.searchParams.has("sectionId") || String(row.section_id) === url.searchParams.get("sectionId"));
        return send({ ...analyticsFixture, canSeeReadiness: true, completion: completion.filter(inScope),
          sections: completion.map(row => ({ id: row.section_id, label: row.section, grade: row.grade })),
          readiness: [
            { section_id: 4, section: "Rubi", grade: "Grade 5", ready: 8, eligible: 10 },
            { section_id: 2, section: "Bayanihan", grade: "Grade 6", ready: 26, eligible: 32 },
            { section_id: 5, section: "Katapatan", grade: "Grade 6", ready: 12, eligible: 18 },
          ].filter(inScope),
        });
      }
      case "/api/analytics/advisory":
        if (!advisoryYears.length) return send({ yearId: null, periodId: null, years: [], periods: [], sections: [], subjects: [] });
        if (url.searchParams.get("view") === "pending") return send({
          pending: [{ section_id: 2, section: "Bayanihan", grade: "Grade 6",
            reporting_area: "Mathematics", pending: 6, ready: 26, total: 32 }],
        });
        return send({ ...analyticsFixture, subjects: ["Mathematics"], hasLearners: true, hasCurriculum: true,
          scoreCharts: { ...analyticsFixture,
            completion: analyticsFixture.completion.map(row => ({ ...row, reporting_area: row.subject })),
            components: analyticsFixture.components.map(row => ({ ...row, reporting_area: "Mathematics" })),
          } });
      case "/api/workspace":
        if (role === "Admin") return send({ ...attentionContext, activity: [], activeAccounts: 3, lockedAccounts: 0, assignments: 2 });
        return send({ ...attentionContext, classes: [
          { id: 9, sectionId: 2, section: "Bayanihan", grade: "Grade 6", subject: "Mathematics", assessments: [
            { id: 5, name: "Number patterns", component_code: "WW", total: 10, entered: 8 },
            { id: 6, name: "Model project", component_code: "PT", total: 10, entered: 7 },
            { id: 7, name: "First summative", component_code: "EX", exam_part_code: "ST1", total: 10, entered: 9 },
            { id: 8, name: "Second summative", component_code: "EX", exam_part_code: "ST2", total: 10, entered: 8 },
            { id: 9, name: "Final exam", component_code: "EX", exam_part_code: "TE", total: 10, entered: 6 },
            { id: 10, name: "Quarter assessment", component_code: "QA", total: 10, entered: 9 },
          ] },
          { id: 10, sectionId: 3, section: "Rosal", grade: "Grade 6", subject: "Mathematics", assessments: [
            { id: 11, name: "Other section quiz", component_code: "WW", total: 10, entered: 9 },
          ] },
        ] });
      case "/api/my-classes":
        return send([
          { assignment_id: 8, school_year_id: 1, year_label: "2026-2027", is_current: true,
            subject_name: "Science", grade_level: "Grade 6", section_name: "Bayanihan" },
          { assignment_id: 9, school_year_id: 2, year_label: "2025-2026", is_current: false,
            subject_name: "Mathematics", grade_level: "Grade 6", section_name: "Bayanihan" },
        ]);
      case "/api/my-classes/9/terms":
        return send([{ grading_period_id: 3, term_name: "Term 1", is_open: true }]);
      case "/api/my-classes/9/grades": {
        const filtered = url.searchParams.get("search") === "waiting";
        if (filtered) {
          staleRequest();
          await stalePaused;
        }
        return send({
          term: { grading_period_id: 3, is_open: true },
          items: [{ item_id: 5, item_name: "Number patterns", max_score: 10, component_code: "WW" }],
          students: [filtered ? { ...study, first_name: "Filtered" } : study], scores: [],
          total: 1, page: 1, limit: 25,
        });
      }
      case "/api/students":
        if (expired) return send({ error: "Account or session is unavailable." }, 401);
        if (url.searchParams.get("search") === "stale") {
          staleRequest();
          await stalePaused;
          return send({ data: [{ ...study, first_name: "Stale" }], filters, total: 1, page: 1, limit: 20 }).catch(() => {});
        }
        return send({ data: [study], filters, total: 1, page: 1, limit: 20 });
      case "/api/students/26-000001/report":
        return send({ student: { ...study, period_count: 3 }, complete: true, average: 82,
          subjects: [{ name: "Mathematics", final: 82, terms: [{ grade: 80 }, { grade: 82 }, { grade: 84 }] }] });
      default: throw Error("Unexpected fixture route " + url.pathname);
    }
  });
  return { page, errors, expire: () => { expired = true; }, staleStarted, releaseStale };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
  try {
    for (const viewport of [{ width: 360, height: 800 }, { width: 1280, height: 900 }]) {
      const { page, errors, expire, staleStarted, releaseStale } = await mockPage(browser, viewport, "Admin", viewport.width === 1280);
      await page.goto(origin + "/students");
      const launch = page.getByRole("button", { name: "New enrollee", exact: true });
      await launch.click();
      const drawer = page.getByRole("dialog", { name: "Enroll a new student" });
      assert.equal(await drawer.evaluate((node) => getComputedStyle(node).transitionDuration), "0s");
      const dialogBounds = await drawer.evaluate((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return { x, y, width, height, screenWidth: innerWidth, screenHeight: innerHeight,
          documentWidth: document.documentElement.getBoundingClientRect().width };
      });
      assert(dialogBounds.x >= 10 && dialogBounds.y >= 10 &&
        Math.abs(dialogBounds.x + dialogBounds.width / 2 - dialogBounds.documentWidth / 2) < 2 &&
        Math.abs(dialogBounds.y + dialogBounds.height / 2 - dialogBounds.screenHeight / 2) < 2,
        JSON.stringify(dialogBounds));
      const section = drawer.getByLabel("Section", { exact: true });
      const grade = drawer.getByLabel("Grade level", { exact: true });
      await section.selectOption("2");
      assert.equal(await grade.inputValue(), "6");
      await page.evaluate(() => document.fonts.ready);
      const photo = await page.screenshot({ animations: "disabled", caret: "hide", path: join(screenshotDir, `students-drawer-${viewport.width}.png`) });
      console.log("Student drawer", viewport.width, createHash("sha256").update(photo).digest("hex"));
      await page.keyboard.press("Escape");
      await drawer.waitFor({ state: "hidden" });
      assert.equal(await launch.evaluate(button => button === document.activeElement), true);
      const search = page.getByRole("searchbox", { name: "Search by name or student number" });
      await search.fill("stale");
      await staleStarted;
      const loading = page.getByRole("status").filter({ hasText: "Loading results" });
      await loading.waitFor();
      assert.equal(await loading.locator(".loading-spinner").evaluate((node) => getComputedStyle(node).animationName), "none");
      const aborted = page.waitForEvent("requestfailed", {
        predicate: (request) => new URL(request.url()).searchParams.get("search") === "stale",
      });
      await search.fill("fresh");
      await aborted;
      await page.getByText("Sample Learner").waitFor();
      releaseStale();
      assert.equal(await page.getByText("Stale Learner").count(), 0);
      expire();
      await search.fill("expire");
      await page.waitForURL("**/login");
      await page.getByText("Your session ended. Sign in again to continue.").waitFor();
      assert.deepEqual(errors, []);
      await page.close();
    }
    const teacher = await mockPage(browser, { width: 360, height: 800 }, "SubjectTeacher", false, "no-preference");
    const gradebook = teacher.page;
    await gradebook.goto(origin + "/classes/9?view=archive&yearId=2");
    const roster = gradebook.getByRole("region", { name: "Assessment roster" });
    await roster.getByText("Sample Learner").waitFor();
    await gradebook.evaluate(() => {
      window.popupTransitions = [];
      document.addEventListener("transitionrun", (event) => {
        if (event.propertyName !== "opacity" || !(event.target instanceof HTMLDialogElement)) return;
        const dialog = event.target;
        window.popupTransitions.push({
          title: document.getElementById(dialog.getAttribute("aria-labelledby")).textContent,
          closing: dialog.hasAttribute("data-closing"),
          pseudo: event.pseudoElement,
          open: dialog.open,
        });
      });
    });
    const edit = roster.getByRole("button", { name: "Edit score for Sample Learner" });
    await edit.click();
    const editor = gradebook.getByRole("dialog", { name: "Sample Learner" });
    await gradebook.waitForFunction(() => window.popupTransitions.some(
      ({ title, closing, pseudo }) => title === "Sample Learner" && !closing && !pseudo,
    ));
    await editor.getByRole("button", { name: "Cancel" }).click();
    await gradebook.waitForFunction(() => window.popupTransitions.some(
      ({ title, closing, pseudo, open }) =>
        title === "Sample Learner" && closing && pseudo === "::backdrop" && open,
    ));
    await editor.waitFor({ state: "hidden" });
    assert.equal(await edit.evaluate((button) => button === document.activeElement), true);

    await gradebook.getByRole("button", { name: "Search workspace" }).click();
    const finder = gradebook.getByRole("dialog", { name: "Search workspace" });
    await finder.getByRole("searchbox").waitFor();
    await gradebook.waitForFunction(() => window.popupTransitions.some(
      ({ title, closing, pseudo }) => title === "Search workspace" && !closing && !pseudo,
    ));
    await finder.evaluate((dialog) => Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished)));
    await gradebook.keyboard.press("Escape");
    await gradebook.waitForFunction(() => window.popupTransitions.some(
      ({ title, closing, pseudo, open }) => title === "Search workspace" && closing && !pseudo && open,
    ));
    await finder.waitFor({ state: "hidden" });

    assert.equal(await gradebook.getByRole("combobox", { name: "Class", exact: true }).count(), 0);
    assert.equal(await gradebook.getByLabel("Assessment", { exact: true })
      .locator("option:checked").textContent(), "Number patterns");
    const disclosure = gradebook.locator(".assessment-disclosure");
    await disclosure.getByText("Add an assessment", { exact: true }).click();
    const name = disclosure.getByLabel("Assessment name");
    await name.fill("Assessment draft");
    assert.equal(await disclosure.locator("form").evaluate((node) => getComputedStyle(node).animationName), "enter-workspace-page");
    await gradebook.getByRole("searchbox", { name: "Search students" }).fill("waiting");
    await teacher.staleStarted;
    const gradebookLoading = gradebook.getByRole("status").filter({ hasText: "Loading results" });
    await gradebookLoading.waitFor();
    assert.equal(await gradebookLoading.locator(".loading-spinner").evaluate((node) => getComputedStyle(node).animationName), "spin-loading-status");
    assert.equal(await name.inputValue(), "Assessment draft");
    teacher.releaseStale();
    await roster.getByText("Filtered Learner").waitFor();
    assert.equal(await roster.locator("xpath=..").evaluate((node) => getComputedStyle(node).animationName), "enter-workspace-page");
    assert.equal(await name.inputValue(), "Assessment draft");
    assert(await gradebook.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await gradebook.getByRole("link", { name: "Back to My classes" }).click();
    await gradebook.waitForURL("**/classes?view=archive&yearId=2");
    const archive = gradebook.getByRole("button", { name: "Previous school year" });
    assert.equal(await archive.getAttribute("aria-pressed"), "true");
    assert.deepEqual(teacher.errors, []);
    await gradebook.close();

    for (const role of ["SubjectTeacher", "Adviser"]) {
      const { page, errors } = await mockPage(browser, { width: 360, height: 800 }, role, false);
      await page.goto(origin + "/overview");
      const attention = page.getByRole("region", { name: "Needs attention" });
      for (const [label, total, title] of [
        ["Summative tests", 3, "Second summative"],
        ["Performance tasks", 3, "Model project"],
        ["Term examination", 4, "Final exam"],
        ["Quarterly assessments", 1, "Quarter assessment"],
      ]) {
        await attention.locator("summary").filter({ hasText: label }).click();
        await attention.getByRole("link", { name: `View ${label.toLowerCase()}` }).click();
        await page.getByRole("heading", { name: label, exact: true }).waitFor();
        await page.getByText(`${total} missing ${total === 1 ? "score" : "scores"}`, { exact: true }).waitFor();
        await page.getByRole("link", { name: new RegExp(title) }).waitFor();
        await page.getByRole("link", { name: "Back to Overview" }).click();
        await page.waitForURL("**/overview?yearId=2&periodId=3");
      }
      const written = attention.locator("details").filter({ hasText: "Written works" });
      await written.locator("summary").getByText("3 missing").waitFor();
      await written.locator("summary").click();
      await written.getByRole("link", { name: /Bayanihan/ }).click();
      const section = page.getByRole("combobox", { name: "Section", exact: true });
      assert.equal(await section.inputValue(), "2");
      await page.getByRole("link", { name: /Number patterns/ }).waitFor();
      assert.equal(await page.getByRole("link", { name: /Other section quiz/ }).count(), 0);
      await section.selectOption("3");
      await page.getByRole("link", { name: /Other section quiz/ }).waitFor();
      await section.selectOption("2");
      const review = page.getByRole("link", { name: /Number patterns/ });
      await review.click();
      await page.waitForURL((url) => url.pathname === "/classes/9" && url.searchParams.get("itemId") === "5"
        && url.searchParams.get("view") === "archive" && url.searchParams.get("status") === "missing");
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
      await page.close();
    }

    const admin = await mockPage(browser, { width: 1280, height: 800 }, "Admin", false);
    await admin.page.goto(origin + "/overview/needs-attention/written-works");
    await admin.page.getByRole("heading", { name: "School administration" }).waitFor();
    assert.equal(await admin.page.getByRole("region", { name: "Needs attention" }).count(), 0);
    await admin.page.goto(origin + "/admin?tab=assignments");
    const grade = admin.page.getByRole("combobox", { name: "Grade level", exact: true });
    await grade.selectOption("Grade 1");
    assert.equal(await admin.page.getByRole("button", { name: /Assign subject teacher for/ }).count(), 0);
    await admin.page.getByRole("button", { name: "Assign adviser for Rosal" }).click();
    const locked = admin.page.getByRole("dialog", { name: "Assign adviser" });
    await locked.getByText(/coordinated school-year staffing update/).waitFor();
    await locked.getByRole("button", { name: "Done" }).click();
    await grade.selectOption("Grade 3");
    await admin.page.getByRole("button", { name: "Assign subject teacher for Maya" }).click();
    const subjectAssignment = admin.page.getByRole("dialog", { name: "Assign subject teacher" });
    await subjectAssignment.getByText(/Grade 3 · Maya · SY 2026-2027/).waitFor();
    await subjectAssignment.getByRole("combobox", { name: "Subject" }).selectOption("1");
    await subjectAssignment.getByText(/No other eligible teachers/).waitFor();
    const bounds = await subjectAssignment.boundingBox();
    const documentWidth = await admin.page.evaluate(() => document.documentElement.getBoundingClientRect().width);
    assert(bounds.width <= 464 && Math.abs(bounds.x + bounds.width / 2 - documentWidth / 2) < 2);
    const cancel = await subjectAssignment.getByRole("button", { name: "Cancel" }).boundingBox();
    const save = await subjectAssignment.getByRole("button", { name: "Save assignment" }).boundingBox();
    assert(cancel.x < save.x && Math.abs(cancel.y - save.y) < 1);
    assert.deepEqual(admin.errors, []);
    await admin.page.close();

    for (const role of ["Admin", "SubjectTeacher", "Adviser"]) {
      const { page, errors } = await mockPage(browser, { width: role === "Admin" ? 1280 : 360, height: 800 }, role, false);
      await page.goto(origin + (role === "Adviser" ? "/advisory-dashboard" : "/analytics"));
      const metrics = page.getByRole("region", { name: "Results at a glance" });
      await metrics.getByText(role === "Admin" ? "66.2%" : "75%", { exact: true }).waitFor();
      await metrics.getByText(role === "Admin" ? "71" : "30", { exact: true }).waitFor();
      const chartName = role === "Adviser" ? "Pending grades by subject" : "Score-entry completion";
      const chart = page.getByRole("region", { name: chartName, exact: true });
      const row = role === "Admin" ? chart.getByRole("button", { name: /Grade 6.*130 \/ 200.*65%/ }) : chart.locator(".analytics-row").first();
      if (role === "Admin") {
        assert.deepEqual(await chart.locator(".analytics-row-label").allTextContents(), ["Grade 5", "Grade 6"]);
        await page.getByRole("region", { name: "Missing scores by grade level" })
          .getByRole("button", { name: /Grade 6.*70 \/ 200.*35%/ }).waitFor();
        await page.getByRole("region", { name: "Learner readiness", exact: true })
          .getByRole("button", { name: /Grade 6.*38 \/ 50.*76%/ }).waitFor();
      }
      await row.click();
      const details = page.getByRole("dialog");
      await details.getByText(role === "Adviser" ? "6 grades pending" : role === "Admin" ? "130 scores entered" : "90 scores entered",
        { exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await details.waitFor({ state: "hidden" });
      assert.equal(await row.evaluate((button) => button === document.activeElement), true);
      if (role === "Admin") {
        await page.getByRole("combobox", { name: "Grade level", exact: true }).selectOption("Grade 6");
        await row.waitFor();
        assert.deepEqual(await chart.locator(".analytics-row-label").allTextContents(), ["Grade 6"]);
        await page.getByRole("combobox", { name: "Section", exact: true }).selectOption("2");
        await chart.getByRole("button", { name: /Grade 6.*90 \/ 120.*75%/ }).waitFor();
      }
      assert.equal(await page.getByText("AI interpretation", { exact: true }).count(), 0);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
      await page.close();
    }

    const unassigned = await mockPage(browser, { width: 1280, height: 900 }, "Adviser", false, "reduce", []);
    await unassigned.page.goto(origin + "/reports");
    const navigation = unassigned.page.getByRole("navigation", { name: "Main navigation" });
    await navigation.getByRole("link", { name: "Advisory report cards" }).waitFor();
    await unassigned.page.getByText("No advisory section is assigned to your account.").waitFor();
    await navigation.getByRole("link", { name: "Advisory Dashboard" }).click();
    await unassigned.page.getByRole("heading", { name: "Advisory Dashboard" }).waitFor();
    await unassigned.page.getByText("No advisory section is assigned to your account.").waitFor();
    assert.deepEqual(unassigned.errors, []);
    await unassigned.page.close();

    const { page, errors } = await mockPage(browser, { width: 1280, height: 900 }, "Adviser", false);
    await page.goto(origin + "/reports/26-000001?yearId=1");
    await page.getByRole("heading", { name: "Learner progress report" }).waitFor();
    const print = page.getByRole("button", { name: "Print report" });
    await print.waitFor();
    const back = page.getByRole("link", { name: "Back to report cards" });
    await back.waitFor();
    await page.emulateMedia({ media: "print" });
    assert.equal(await print.isVisible(), false);
    assert.equal(await back.isVisible(), false);
    await page.getByRole("heading", { name: "Learner progress report" }).waitFor();
    assert.deepEqual(errors, []);
    console.log("Popup motion, student workflows, grading, category pages for both teaching roles, overview authorization, and print media passed.");
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
