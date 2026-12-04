# Pedagoclick refactoring log

## Checkpoint and scope

The starting point was the working tree based on `c32d1ba`, including the pre-existing uncommitted files. The private source-only checkpoint was recorded before editing. Its SHA-256 is `5bf85dc0990095ec5f54ae105572dd36455ec9c2e587a5cc93f703433f1b3489`.

The work moved through module naming, backend extraction, frontend extraction, cleanup, and final regression checks. Sixteen backend route and controller file names were standardized, along with the advisory analytics controller and auth middleware. The route inventory matched all 32 method and path declarations. All 64 SQL and database operations files in the checkpoint matched the final files byte for byte. Tests that write used disposable PostgreSQL databases.

## Significant changes

| File or module | Original issue | Refactoring applied | Technical justification | Behavior preserved | Verification result |
|---|---|---|---|---|---|
| Express entry point, `error.middleware.js`, `adminAudit.js` | Startup was mixed with error mapping, and both Admin and student code implemented the audit insert. | Extracted the error middleware and shared the audit insert using the caller's database connection. | Each function has a focused responsibility. Keeping the caller's connection makes the audit write part of the same transaction. | Security middleware order, HTTP status and message mapping, actor attribution, and audit payloads. | HTTP characterization and legacy workflow passed before and after extraction. |
| `student.controller.js`, student query helpers, `studentYearEnd.service.js` | One 748-line controller contained roster SQL, enrollment writes, and the full year-end batch. | Roster reads and enrollment persistence moved to database modules. The year-end service records one student outcome at a time within the existing batch. The controller now has 407 lines. | The controller coordinates HTTP work, while the names of the extracted functions describe the operations they perform. | Roster filters and pagination, enrollment numbering, stale edits, academic history, deterministic lock order, and full-batch rollback. | Corrected student-management suite passed after extraction. |
| `class.controller.js`, `gradebookRoster.js`, `report.controller.js` | Gradebook count and list query construction or report assembly sat inside long HTTP handlers. | Paired roster count and list in one database helper. Named the published and legacy report assembly paths. | Count and page filters can be reviewed together. The two reporting policies are easier to follow. | Existing query parameters, missing and zero values, descriptive observations, response ordering, and grade rules. | Grade unit tests and legacy workflow passed. |
| `App.jsx`, `httpClient.js`, `useApi.js` | Transport and React read state shared one file. | Separated fetch and error parsing from React state and effects. Shared the session-expiry event name. | Readers can follow HTTP handling without reading React lifecycle code. | Cancellation, stale-response handling, 401 session expiry, and loading and error state. | Browser characterization passed. |
| Student, Admin, gradebook, and report pages | Large files combined unrelated screens and form details. | Moved routes under `pages/` and feature-specific forms and content under `features/`. The student page fell from 828 to 251 lines. | A student can find the route in `pages/` and then follow the import to the relevant form or report. | Route URLs, section-first enrollment, drawer focus, the printable report, and existing component layout. | Client lint and production build passed. Light mobile and dark desktop enrollment screenshots matched byte for byte. |
| Styles, tooling, and documentation | The stylesheet lacked navigation headings, unused starter files remained, and lint only covered the client via a package script. | Added stylesheet section comments, removed four unreferenced source starter files, and added Node lint and a shared formatting configuration. Kept the existing public asset URLs. | Contributors can find style rules and run the same JavaScript lint rules in the right environment. | Cascade order, fonts, theme, responsive rules, public assets, and runtime dependencies. | Lint, build, and screenshot comparisons passed. |

## Before and after

**Request handling.** Previously, the student controller embedded a roster query between validation and the response. It now passes the same filters to a query function. This separates the job of accepting a request from the job of retrieving its rows.

```js
// Before, inside the controller
const { rows: [result] } = await pool.query(rosterSql, params);
return res.json({ ...result, page, limit, yearId, filters });

// After, with the query and its parameter order kept together
const result = await loadStudentPage(pool, {
  yearId, grade, sectionId, search, limit, view, exitType, page,
});
return res.json({ ...result, page, limit, yearId, filters });
```

**React responsibility.** Previously, opening the student file meant reading the form, year-end batch, and roster in one module. The page now imports `StudentDetailsForm` and `StudentYearEnd`. The form still submits through the same API. Only the location of the code changed.

**Audit atomicity.** Both controllers used to construct their own audit INSERT. Both now call `recordAdminAudit(db, actorId, action, target, details)` with the active transaction. If the write fails and the transaction rolls back, its associated audit record rolls back too.

## Regression results

Tests ran on Node.js 24.21.0 and disposable PostgreSQL 18 fixtures. Browser writes used mocked data. The final three-role smoke check on the configured local app made read-only requests.

| Coverage | Procedure | Actual result |
|---|---|---|
| Grading rules | `node server/test/grades.test.js` | Five cases passed for transmutation, exam weighting, incomplete grades and zero scores, final grades, and provisional averages. |
| HTTP error contract | Run `npm run test:http --prefix server` against the legacy fixture API. | Passed for malformed JSON, oversized requests, unauthenticated access, and missing routes, including response headers. |
| Authentication and online grading | Run `npm run test:workflow --prefix server` against the 10,000-learner fixture. | Passed for sign-in, role and class restrictions, account status, gradebook filters, score writes, reports, assignment changes, audit, and rate limiting. |
| Enrollment and administration | Run `npm run test:students --prefix server` against a separately restored corrected fixture. | Passed for filters and pagination, duplicate confirmation, edits, wrong-grade and wrong-year validation, exits, archive history, readmission, and year-end rollback. |
| Corrected reporting and analytics | Run `verify-visible-years.sql`, the warehouse refresh as `pc_etl`, `reconcile.sql`, and `verify-visible-years-api.mjs` against the corrected restore. | All passed. The API reported Term 2 completion across 18 sections. Grade 1 descriptive and Grade 4 numeric reports showed completed Terms 1–2 and pending Term 3. Archived-year exclusions passed. |
| Visual behavior and navigation | Run `npm run test:browser --prefix client` using the [frontend guide](client/README.md) and compare fixture screenshots. Reopen the role-specific routes on the local app. | Both drawer screenshots matched byte for byte at 360px light and 1280px dark. Drawer focus, cancellation, session expiry and print media passed. Admin, SubjectTeacher, and Adviser opened all ten checked routes with no uncaught browser errors. |
| Build and database operations | Run client and server lint, the client production build, and `git diff --check`. Compare the tracked contract and database file sets with the checkpoint. | Passed. The Inter font, all 32 route declarations, and all 64 database schema and operations files were accounted for. |

### Paired request comparison

The checkpoint API and the refactored API ran against the same 10,000-learner fixture. Request order alternated between the two processes. Each median uses nine measured requests per build after two warmups. Every compared response returned HTTP 200 with identical JSON.

| Request | Checkpoint median | Refactored median |
|---|---:|---:|
| First student page | 35.7 ms | 34.7 ms |
| Last student page | 448.9 ms | 449.0 ms |
| First gradebook page | 6.5 ms | 6.7 ms |
| Last gradebook page | 18.8 ms | 18.5 ms |

The last roster page remains the slowest of these local fixture requests. Its optimization is a separate concern.

## Boundaries and readiness

The research brief describes self-registration, browser offline grade entry, automatic synchronization, and collaboration. The current web application supports online grading and Admin-managed accounts. The database-level synchronization and messaging routines remain in the unchanged SQL. These gaps were present before the refactor, so the corresponding browser workflows have no application acceptance result.

The single-machine database credential and failover setup were outside this refactor. The role smoke test used the local app. The corrected data checks and all tests that write used disposable fixtures. Recovery rehearsal, the two database-level collaboration and synchronization routines, and a full accessibility audit were outside the final run. Existing operations references are in the [database guide](server/scripts/database/README.md).

The tested scope is ready for handoff. Runtime dependencies stayed at their existing versions. The backend lint command uses the client tooling installation, and the optional browser test uses Playwright supplied by the test environment. Prettier configuration is available to editors and was kept separate from lint.

## Filtering and Grade Entry interactions

Shared loading feedback shows an accessible status while filters fetch results. Refreshed results use a short transition, and both animations respect reduced motion. Grade Entry keeps the selected class visible as context, uses shorter filter labels, and keeps the assessment form mounted during roster updates in the same grading period. The back link preserves the archive view and selected school year.

The Chromium suite delayed a roster response to verify the loading indicator, replacement results, and preservation of an open assessment draft. It also verified reduced motion, archive navigation, and hiding the report back link in print view. Client and server lint and the client production build passed.

## Popup motion

The shared dialog animates the side drawers, the workspace finder, and their backdrops. Close, Cancel, and Escape keep the dialog modal during the exit transition. Focus returns to the opener after dismissal. Reduced-motion users get immediate dismissal.

The Chromium suite verified drawer and finder motion, the backdrop exit while the dialog is still modal, focus restoration, and the reduced-motion setting. Both reduced-motion enrollment drawer screenshots retained their baseline hashes. Client and server lint and the client production build passed.

## Needs attention categories

The teaching Overview groups missing scores using the stored assessment component and examination part. The existing workspace response now includes those codes and the section ID. Summative tests 1 and 2 share a category. Term examinations and any quarterly assessments remain distinct. Category pages retain the selected year and period, filter by assigned section, and link directly to the corresponding gradebook’s missing scores.

The Chromium suite verified the category and section workflow for advisers and subject teachers, plus redirection for an administrator opening a category URL directly. The disposable PostgreSQL workflow verified assessment codes, score counts, and assignment scoping for each teaching role. Client and server lint and the production build passed.

## Admin assignment sections

Admin Tools loads current-year sections into the grade selector and opens section-specific assignment dialogs. Grades 1–2 offer adviser assignment. Grades 3–6 also offer subject-teacher assignment, with curriculum and staffing data limiting the choices. The existing searchable and paginated assignment list remains available below the grade selector.

The adviser endpoint validates current-year section ownership and account eligibility, rejects stale or conflicting changes, and records successful changes in the administrative audit log. Permitted Grades 1–2 writes update teaching coverage in the same transaction while preserving assignment IDs. Existing adviser assignments for Grades 1–2 in managed staffing years still require the coordinated school-year staffing workflow.

A disposable restore of the corrected PostgreSQL database passed browser and API checks for all six grade layouts, the staffing lock, assignment and reassignment, audit entries, and teacher search. The legacy authenticated workflow also passed on a separate fixture.

## Shared popup layout

The shared dialog uses the reference’s centered card, outlined close button and right-aligned form actions. Enrollment forms and report previews use a wider version of the same card. Both sizes cap their height to the viewport and scroll when needed.

The Chromium suite verified centered placement at mobile and desktop widths, assignment button order, dark-mode enrollment, reduced motion, animated dismissal and focus restoration. Client and server lint and the client production build passed.

## Analytics dashboard layout

The Analysis, My Teaching and Advisory dashboards use the analytics mockup’s filters, source timestamp, summary cards and interactive charts. Summary cards calculate their totals from the scoped API rows. Advisory grade cards use live pending reporting results, while score cards use the published warehouse snapshot.

Chromium checks against a disposable database restore compared the displayed totals with the API for all three roles. They also covered filter reset, chart pagination, dialog details and focus restoration, and mobile layouts. Client and server lint and the client production build passed.

## Administrator analytics by grade level

The administrator’s score-entry completion, missing scores and learner readiness charts combine the section counts for each grade before calculating percentages. Selecting a section limits the contributing counts while the charts keep their grade-level labels.

The browser regression suite verified combined counts from multiple sections in one grade, a second grade, and the grade and section filters. Chromium checks also compared the grade totals to section-level data from a disposable PostgreSQL restore. Client lint and the production build passed.
