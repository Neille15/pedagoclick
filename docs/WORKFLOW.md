# How the Pedagoclick workflows work

This walkthrough starts with the existing Express routers, React student list, connection pool, and bcrypt seed script. It follows the request through each piece added or changed for login, roles, assignments, grade entry, reporting, and administration.

## 1. Login and permissions

- `client/src/pages/LoginPage.jsx`: `useState` holds each input. `onChange` copies the latest field value into state. `event.preventDefault()` stops the browser's default form submission so `fetch` can send JSON. `disabled={pending}` prevents a second click during the request. The success path clears the password field and passes the returned token to the parent.
- `client/src/lib/httpClient.js`: `import.meta.env.VITE_API_URL` provides the Express address. The helper adds `Authorization: Bearer …` only for protected requests, adds `Content-Type` only when sending JSON, and reports HTTP failures separately from successful responses. `client/src/hooks/useApi.js` starts a read in an effect. The dependencies identify which URL, token, and refresh version the result belongs to. Cleanup aborts an obsolete request. This is the same idea as watching `[page]` in the original pagination lesson.
- `client/src/App.jsx` and `main.jsx`: `BrowserRouter` updates the address when you navigate. `sessionStorage` keeps the token when the current tab refreshes. The app calls `/auth/me` to get the verified account. `ProtectedRoute` displays matching screens with `Outlet` or sends the user to their own dashboard with `Navigate`. A protected API `401` clears the matching session.
- `server/src/controllers/auth.controller.js`: the username is the value for SQL placeholder `$1`. Bcrypt compares the submitted password with the stored hash. Only an active account receives a token. `jwt.sign` signs the user's numeric ID as the token subject and includes the account's version number. The signing key stays in the server's environment.
- `server/src/middleware/auth.middleware.js`: `authenticate` extracts the bearer token, verifies its signature and expiration, then checks the current account and token version in PostgreSQL. `req.user` carries the verified identity through Express. `requireRole` takes one or more roles and returns a function that rejects unauthorized requests. A `401` means the request has no usable session. A `403` means the user is signed in but lacks permission. See the [JWT library documentation](https://github.com/auth0/node-jsonwebtoken#jwtverifytoken-secretorpublickey-options-callback).

## 2. Class assignments and grade entry

- `server/src/routes/class.routes.js`: the router connects class URLs to controller functions. Both teachers and advisers may teach. Every grade endpoint still checks that the signed-in person owns that specific assignment.
- `server/src/controllers/class.controller.js`: `listClasses` filters by the verified user ID, not a query-string ID. `getGradebook` uses joins to obtain assessments, the enrolled roster for a section and school year, and scores for the current roster page. `LIMIT` caps the roster at 25 students per page and `OFFSET` skips earlier rows. A single `ANY($3::varchar[])` query finds existing scores for the whole page.
- `client/src/pages/ClassesPage.jsx`: a class card links to its gradebook. Changing the term resets the assessment selection and page. `GradebookPage.jsx` keeps the roster filters and opens `ScoreEditor.jsx` for the selected learner. The input's `min`, `max`, and `step` help the user enter a value. The server repeats validation.
- The score write starts in `saveScore`. It checks teacher ownership, the assessment's class and school year, whether the term is open, the student's enrollment, and the allowed point range. It rejects strings and negatives. `INSERT ... ON CONFLICT DO UPDATE` saves one row per student/assessment, while a repeated save of the same value leaves the audit history alone.
- `server/src/db/transaction.js`: the queries in one change use the same database connection. `BEGIN` starts the transaction. `COMMIT` saves the score and its audit record together. `ROLLBACK` cancels both on an error. The assignment row lock serializes score writes and assignment changes. The shared term lock makes a score save and a term close take effect in a definite order.
- `server/sql/001-workflow.sql`: the original uniqueness rule still prevents duplicate scores. The new trigger checks the item's maximum on database inserts and updates too. An empty score is distinct from zero. Audit rows record who changed the score, when, and the previous and new values; the app has no endpoint to edit audit entries.

## 3. Report grades and printing

The reporting implementation covers Grade 4–6 learning areas whose assessments fit the schema's written work, performance task, and examination components. The reference is **DepEd Order No. 015, s. 2026**, especially paragraphs 48–52 and Annex D, steps 1–5 and Tables 1 and 4. See the [signed order in the Tagbilaran schools division memorandum](https://depedtagbilaran.org/wp-content/uploads/2026/06/DM-NO.-416-s.-2026-REVISED-GUIDELINES-ON-CLASSROOM-ASSESSMENT-GRADING-SYSTEM-AND-AWARDS-AND-RECOGNITION-FOR-THE-K-TO-12-BASIC-EDUCATION-PROGRAM.pdf).

1. Add points earned and maximum points for each group. Divide earned by possible, then multiply by 100 to make a percentage.
2. The examination percentage uses 30% ST1, 30% ST2, and 40% Term Examination. Compute each part's percentage first, so an exam with a larger raw point maximum does not replace its policy weight.
3. Multiply each component percentage by the subject-group weight and add them. The configured groups are 20/50/30 for core subjects such as Mathematics, and 20/60/20 for EPP/TLE and MAPEH. Round the initial grade to two decimals for the lookup from your existing schema.
4. For **SY 2026–2027**, use the matching row in `transmutation_table` to get the term grade. For **SY 2027–2028 onward**, the underlying initial grade is reported directly as a whole-number term grade, following the zero-based rule. The report derives a subject's final grade by averaging its three term grades and rounding to the nearest whole number.
5. The app waits for all required component and exam-part scores before calculating a term grade. It marks an open term as a preview and holds back a final grade until all three terms are complete and closed. These are project safeguards for unfinished records. GMRC/Values Education requires domain-specific recording under Annex D; the app labels that case as unavailable because the imported schema has no domain scores. The printable output is a school review copy and does not certify a complete official SF9 or calculate remediation.

**Worked example:** In Mathematics, written work 14/20 gives 70%, performance tasks 35/50 give 70%, and all three exam parts at 70% give an examination component of `0.30×70 + 0.30×70 + 0.40×70 = 70`. The initial grade is `0.20×70 + 0.50×70 + 0.30×70 = 70.00`. The 2026–2027 table maps that to **75**. Three completed terms of 75, 80, and 87 yield `(75 + 80 + 87) / 3 = 80.67`, rounded to **81**.

- `server/src/services/grades.js` implements the legacy JavaScript report calculation. It converts PostgreSQL numeric strings to JavaScript numbers, treats missing values as incomplete, and leaves the React components to display what the API calculated. Corrected-data reports read the PostgreSQL reporting view.
- `server/src/controllers/report.controller.js` matches the learner, school year, and the adviser's ID before reading scores. A learner from another section returns `404`. `LEFT JOIN` makes absent assessments or scores visible as missing data. `Map.groupBy` groups query rows by subject before calculation.
- `client/src/pages/AdvisoryReportsPage.jsx` lists the adviser's students and displays one report at a time. Query parameters carry the selected year. `window.print()` opens print preview, and the `@media print` CSS hides navigation and printing controls. The displayed average covers the listed final grades only.

## 4. Admin tools and hardening

- `server/src/controllers/admin.controller.js` handles account creation, activation, locks, password resets, assignment changes, grading-period changes, and audit reads. Password resets store a fresh bcrypt hash. Status changes and password resets increase `token_version` so old tokens cannot become valid after reactivation. Accounts with grade history stay in the database. An Admin cannot lock their own account, and account changes are serialized so Admin recovery rules remain consistent.
- Assignments require an active teacher or adviser. The class's section, subject, and school year identify its assignment slot. Removing a class with assessments is refused to prevent loss of historical grades. Reassigning updates its teacher while retaining the assignment ID and attached scores.
- `client/src/pages/AdminPage.jsx` groups the tools into four tabs. `FormData` collects fields from forms. Successful changes increment a revision number so affected data is fetched again. The server checks the Admin role before any of these actions, regardless of whether someone can render the screen.
- `server/src/index.js` puts security headers and CORS before the routers. The configured frontend origin is the only browser origin allowed to read API responses. Express limits JSON body size, prevents caching API data, and passes errors to `server/src/middleware/error.middleware.js`, which sends the established short responses and logs minimal diagnostics. The login route applies an in-memory rate limit. An installation behind a reverse proxy or with multiple app instances would need a deliberate trusted-proxy and shared rate-limit-store configuration. [Helmet documentation](https://helmet.js.org/)
- SQL values use parameters. The only composed SQL in the gradebook appends fixed lock clauses. `server/.env` holds private values and Git ignores it. The example files contain placeholders. The browser uses a tab-scoped bearer token and needs protection against script injection if the app is deployed. Use HTTPS and restrict the database account's privileges before handling real school data.

## 5. A request you can explain at your defense

Saving a grade starts with the row's `onSubmit`. React builds a JSON body and attaches the bearer token. Express verifies the current account and role, then verifies class, term, student, and score. PostgreSQL commits the score and audit entry together. Express returns the saved value, and React updates just that row to show **Saved**. If the term was closed while the page was open, Express returns `409` and the row shows the error.

## Local verification results

PostgreSQL 18, a disposable cluster, 10,000 synthetic students, and bearer authentication enabled. These are local development measurements, not production latency targets.

| API request | Warm median, five requests |
| --- | ---: |
| Student directory, first three rows | 4.6 ms |
| Student directory, last page | 9.1 ms |
| Gradebook roster of 9,000, first page | 10.4 ms |
| Gradebook roster of 9,000, last page | 36.7 ms |

Four authenticated score changes took 7.1–10.1 ms each. The test confirmed the previous and new scores in the audit log, account lock/reactivation and reset invalidation, closed-term write rejection, role and class boundaries, the allowed CORS origin, security headers, and HTTP 429 for excess login attempts. A 360px browser check exercised sign-in, refresh persistence, pagination, grade entry, and the report's print layout.
