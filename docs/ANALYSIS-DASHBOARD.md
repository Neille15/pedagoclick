# Analysis Dashboard

The database implementation plan §12 specifies three visuals. Open **Analysis Dashboard** from the workspace navigation. Choose a school year and grading period, then narrow the results by grade level or section. The teaching dashboard also supports subject and missing-score filters. The dashboard reads the last successful ETL snapshot. The refresh timestamp uses Manila time. A notice appears when the snapshot is more than 26 hours old, allowing two hours beyond the nightly refresh interval.

| Visual | Numerator and denominator | Decision |
|---|---|---|
| Score-entry completion | Entered scores and published descriptive observations / assessment opportunities across all subjects in each section for administrators, or within an assigned section and subject for teaching staff. A recorded zero counts as present. | Prioritize classes that need follow-up. |
| Learner readiness | Learners with all tracked grade or descriptive results available / eligible learners per section and period in warehouse readiness. The subject filter does not change this result. | Prioritize report preparation. Readiness is a snapshot measure of data availability. Official Grade 1 descriptions require teacher judgment. |
| Missing scores by assessment component | Opportunities without a score or published descriptive observation / opportunities in the component for the selected scope. | Identify which kind of assessment still needs encoding. |

## API and access

`GET /api/analytics` accepts optional `yearId`, `periodId`, `grade`, and `sectionId`. The teaching view also accepts `subjectId` and `missingOnly=true`. The response includes the selected year and period, scoped filter choices, publication timestamp and staleness flag, and the three aggregate series. Missing opportunities return an empty series. An invalid filter format returns 400. A selection outside the available combinations returns 404. A warehouse that has not been installed returns 503.

Administrators land on **Overview** after sign-in and open **Analysis Dashboard** for school-wide section aggregates. Teachers and advisers use **My Teaching Dashboard** for their own assignments. **Only classes with missing scores** selects section-and-subject combinations with at least one unentered score, and limits the component breakdown to those combinations.

Advisers have a separate **Advisory Dashboard** backed by `GET /api/analytics/advisory`. It uses live results scoped to the adviser's selected year and advisory section. Pending counts start from the expected reporting areas and enrolled learners, so a subject with no results appears. Numeric grades and descriptive results both count as available. Refreshing checks the operational reporting views again.

The dashboard requests `view=summary` for the filters and warehouse charts, then requests `view=pending` with the resolved year and grading period for live pending grades. The pending panel has a separate loading and retry state. Both views check advisory scope. Omitting `view` returns the combined response for existing callers.

Five warm Chromium loads for the Bayanihan advisory dashboard finished in 713, 544, 540, 526, and 548 ms on the local test environment. The median was 544 ms. Read-only checks covered all 18 current advisory scopes and matched the original counts for Grade 1 descriptive results and Bayanihan Terms 2 and 3.

**My Classes** opens on current-year assignments. The Archive groups previous assignments by school year. **Admin Tools → Assignments** supports teacher name or username search, grade-level, section, subject and year filters, and 20-row pages. **Audit Log** uses 25-row pages and shows administrative events.

The controller reads the published facts, assessment components, readiness and ETL load metadata in a single parameterized SQL statement. It uses operational metadata for access, filter labels and calendar information. The component chart derives its counts by filtering the warehouse facts at the class and subject grain before grouping by component. The existing component rollup omits subject, which would expose other subjects in a shared section. The current implementation uses the project's Express database connection. It requires read access to the warehouse fact and assessment dimension and the cited operational metadata. The existing aggregate-only warehouse role lacks those fact grants.

See `server/src/controllers/analytics.controller.js` for the query and `client/src/pages/AnalyticsPage.jsx` for filter and chart behavior. The score-entry chart paginates aggregate rows in the browser. Percentages are shown alongside exact counts, and a zero denominator renders as no eligible records.

## Verification

Run client lint, a production build, and the server grade suite. With the local API connected to the corrected `pedagoclick_test` warehouse, reconcile the response against `warehouse.opportunities`, `warehouse.assessments`, `warehouse.readiness`, and `warehouse.loads`. Include published descriptive observations when the warehouse provides them. Repeat under a teacher session to reconcile component counts against warehouse facts joined only to that user's assigned subjects. On the live advisory endpoint compare pending counts with reporting areas, roster, and available reporting-period results. Check that a request without a session returns 401 and that a known out-of-scope section returns 404. Use an assigned adviser to verify readiness and an adviser without assignments to verify the empty state. In the browser, switch from the three-term current year to a four-quarter historical year, select a section, and reload to verify filter retention.

The local read-only run matched all three warehouse outputs and the latest load timestamp. It verified unauthenticated and invalid-filter responses, year-specific role scopes, and both three-period and four-period calendars. Chromium passed administrator at 1280px, assigned adviser at 768px, and teacher at 360px. The administrator switched years, selected a section, and retained it after reload. Administrator login used the existing test password. Assigned adviser and teacher checks used short-lived local test sessions. The `test_adviser` login succeeded and returned an empty dashboard because the account had no eligible classes. Client lint, production build, and the server grade suite passed.

For the workspace update, a disposable corrected database confirmed that removing and restoring one assessment score immediately changed the live advisory count. The same fixture verified combined MAPEH results, descriptive readiness, zero scores, classes without assessment opportunities, and distinct audit pages.
