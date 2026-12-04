# Frontend foundation review — 2 December 2026

## Scope and implementation

Phase 3 covers the authenticated shell, navigation, visual tokens, session feedback and context retention. Research §§5–6 establish role-based access, context filtering and responsive presentation. The frontend brief §§6, 10 and 11 supplies the design and integration requirements. Existing Express paths and payloads are the integration boundary for this phase.

| Requirement | Reference | Page or component | API | Data source | Verification | Evidence | Status |
|---|---|---|---|---|---|---|---|
| Role navigation and session feedback | Research §6, brief §11 | App, Login, Workspace, profile | auth/login, auth/me | users | Sign in, refresh, wrong-role redirect, sign out, expired token | FE3-01 | Passed |
| Current advisory assignment | Brief §§7–8 | Workspace, advisory routes | advisory/years | yearly advisories and enrollments | Empty eligibility hides the link and redirects a direct visit | FE3-02 | Passed for API contract fixture |
| Retain academic context | Brief §6.4 | Classes, Gradebook, Advisory, Report | my-classes, terms, grades, advisory/students, learner report | assignments, periods, enrollment | Change period and refresh. Return from report to roster page and year | FE3-01, FE3-02 | Passed for tested paths |
| Responsive, consistent layout | Brief §§6.1–6.5 | Workspace, shared CSS | existing page APIs | signed-in user and scoped page data | Three viewport widths, mobile menu, Escape, keyboard focus, local font | FE3-01, FE3-02 | Tested subset |
| Preserve online workflows | Brief §17 | Existing client and server workflow | class, grade and admin endpoints | disposable baseline fixture | Existing grade and authenticated workflow suites | FE3-03 | Passed |

## Maintenance guide

The React entry point still mounts the router. App verifies the session before rendering Workspace. The shell shares the adviser-year response with the roster. The server remains responsible for authorizing each report and score operation. My Profile uses the verified session response. Sign-out removes the tab token. A rejected authenticated request returns the user to sign-in with an explanation.

The active stylesheet defines reusable Tailwind theme tokens. Navy identifies navigation and primary actions. Teal marks selected items with a second visible edge. Heading sizes, field labels, notice styles and focus rules apply across pages. The Inter Latin variable font ships in the build, followed by system sans-serif fallbacks. Desktop navigation occupies a dedicated column. The mobile Menu button expands navigation in document flow and Escape returns focus to the button.

The shared useAcademicParams hook records non-sensitive selection state in the URL. Assignment identifies the gradebook. Year filters the class list. Period, assessment and page identify the gradebook view. Returning from a learner report restores the roster year and page. The gradebook displays class context from the authorized assignments endpoint. Score input stays local to its row.

Implementation paths relative to the project root are client/src/App.jsx, Workspace.jsx, roles.js, Login.jsx, Classes.jsx, Reports.jsx, useAcademicParams.js, api.js and index.css (all component and helper names in this list are under client/src). The page title and icon live in client/index.html and client/public/favicon.svg. The dependency versions are in client/package.json and client/package-lock.json.

## Verification and reproduction

Use the frontend and API startup procedure in the project README. Keep the configured Vite origin and the allowed Express origin aligned. For isolated tests, create a fresh disposable PostgreSQL 18 instance, load the baseline and workflow migration, seed the three synthetic accounts, and load server/test/fixtures.sql. This fixture has 10,000 learners. Keep its connection settings separate from the corrected school database.

- FE3-01. With the API serving the disposable fixture, use the subject teacher at 360px, adviser at 768px and administrator at 1280px. Sign in, open My profile, reload, attempt a route belonging to another role, sign out and simulate an expired session. All three roles passed. The two teaching roles retained the selected period after reload. Mobile Menu closed on Escape and restored focus. The profile view fit each tested width.
- FE3-02. A controlled browser fixture returned advisory year 3 and a learner on roster page 2. Opening and returning from the report restored year and page. Returning no eligible years on reload redirected to My classes and removed the advisory link. Inter loaded locally. This check used simulated API responses.
- FE3-03. Client lint and production build passed. Server grade and isolated authenticated workflow tests passed. Five warm fixture requests produced median times of 4.1 and 10.5 ms for the first and last directory pages and 10.7 and 47.4 ms for the first and last gradebook pages. These measure local API requests. Final client assets measured 96.67 kB gzipped JavaScript, 3.85 kB gzipped CSS and 48.25 kB WOFF2.
- During setup the configured school API was stopped. After starting it, the existing test login did not authenticate with the configured fixture password. The browser and write-bearing integration tests therefore ran on the disposable fixture. School accounts and school records were untouched. Full corrected-data browser acceptance and a comprehensive accessibility audit remain open.
- Dependency installation surfaced a critical cross-spawn advisory in the client toolchain. Updating the compatible transitive version completed with zero vulnerabilities reported by npm.

## AI assistance and review record

| Request or finding | Applied change | Verification |
|---|---|---|
| Implement the approved Phase 3 plan | Shared shell, role-aware links, read-only profile, URL-based academic context, local font and central request feedback | FE3-01 to FE3-03 |
| Role alone cannot establish a current advisory assignment | Reuse the existing adviser-year contract for navigation and direct entry | FE3-02 |
| The development fixture password did not authenticate on the active school API | Run against a separate disposable fixture without changing school credentials | FE3-01 and FE3-03 |

Phase 4 begins with academic report correctness and requires review of the ordered period and result-type contracts. Historical four-quarter display, descriptive reporting, offline synchronization and the two unidentified Phase 6 features remain open.
