# Pedagoclick

Pedagoclick is a grade recording prototype for Panghulo Elementary School. React presents the interface, Express checks access and serves JSON, and PostgreSQL stores accounts, class assignments, assessments, scores, and audit entries.

## Start locally

Prerequisites: Node.js 22.12+ (24 LTS recommended), npm, and PostgreSQL 18. The client and server have separate package manifests.

1. In pgAdmin, open **Query Tool** on the database named in your server's `DATABASE_URL`. For this project, use the existing `pedagoclick_test` during development. Run `SELECT current_database();` to confirm the target.
2. **Existing database with the converted schema:** run [001-workflow.sql](server/sql/001-workflow.sql) only. It adds the authentication version, audit tables, validation trigger, and lookup indexes. It preserves existing users, assignments, and grades. **Empty database:** run [000-schema.sql](server/sql/000-schema.sql) first and then run the migration. The baseline includes grading reference data but no user or learner records. Run SQL as the table owner. If your API login is different, grant it appropriate access to the new tables and their identity sequences before using the new features.
3. Keep your existing `server/.env` and `client/.env`. Use [server/.env.example](server/.env.example) and [client/.env.example](client/.env.example) as references. For a new installation, create the two local files and fill in the values. The client URL should match the Express port, and `CLIENT_ORIGIN` should exactly match the Vite URL, without a trailing slash. Keep `JWT_SECRET`, `DATABASE_URL`, and `TEST_LOGIN_PASSWORD` on the server.
4. Run `npm ci` in `server` and in `client`. In separate terminals, run `npm run dev` in each folder. Open Vite's Local URL, normally http://localhost:5173. Express starts on `127.0.0.1` by default.
5. On `pedagoclick_test`, use `node scripts/seedTestUsers.js` from the `server` folder if the three test users are missing. Use your existing `TEST_LOGIN_PASSWORD` with `test_admin`, `test_teacher`, or `test_adviser`. The seed script preserves existing passwords. Older imported ASP.NET Identity hashes will need a bcrypt reset from **Admin tools → Accounts** before those users can sign in.

For a **new, disposable** test database, you can also run [fixtures.sql](server/test/fixtures.sql) after the test users have been seeded. This fixture expects the otherwise empty baseline and creates two sections and 10,000 synthetic learners. Use the existing database and skip the fixture if you already imported your converted schema with sample rows.

## Walk through the features

- **Admin:** manage accounts, teaching assignments, and grading periods. To let `test_teacher` work with a class already present in your imported dataset, use **Assignments → Reassign**. This preserves that class's assessment and score history. The Admin can also open the student directory and review recent changes.
- **SubjectTeacher:** open **My classes**, choose an assigned class and term, add an assessment, choose it, and save student scores. A closed term is read-only. Scores use each assessment's point maximum.
- **Adviser:** teach any classes assigned to the account and open **Report cards** for learners in the adviser's own section. Use the browser's **Print report** button for a review copy.

See the [code walkthrough](docs/WORKFLOW.md) for file responsibilities, the DepEd calculation, and what to verify for each workflow.

## Verification commands

From the repository root:

```bash
npm test --prefix server
npm run lint --prefix client
npm run build --prefix client
```

For API integration tests, use a **fresh disposable** test database loaded with the baseline, migration, test accounts, and fixture described above. Run the API, then run `npm run test:workflow` in `server` with `TEST_API_URL`, `TEST_LOGIN_PASSWORD`, and `TEST_CLIENT_ORIGIN` set. The integration test makes temporary account, assignment, term, and score changes to that fixture, and exercises its login rate limit. Start with a fresh fixture for each run.
