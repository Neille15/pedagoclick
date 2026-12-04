# Pedagoclick database operations

Run from the repository root. The active project database is `pedagoclick_test` on PostgreSQL 18. The retired `pedagoclick` database has a final logical backup named `pedagoclick.retired.dump` in the rollout directory. Keep backup files, manifests, runtime credentials and schema dumps in the ignored, owner-only `.database-local` directory. Use an independent encrypted volume for off-host retention when available.

## Upgrade and verify

1. Use `pg.mjs <database> pg_dump -Fc -f <private-file>` with Node to back up `pedagoclick_test`. Record its hash. Restore the custom archive with `pg_restore --exit-on-error` into an isolated cluster of the same major version. Record the legacy fingerprints from the restored database. The deployment script expects these in the rollout directory named by `.database-local/current`.
2. Run `migrate.sql` through psql in the restored database. The runner applies the legacy workflow migration when needed. It never executes the empty-database baseline. Run `cohort.sql` exclusively in the restored test database. Capture baseline plans before applying `006-indexes.sql`. Run `007-roster.sql` and the security and behavior tests. Both tests roll back their fixtures. Benchmark evidence contains parameters for synthetic records.
3. Run `deploy.sh pedagoclick_test` and verify enrollment, score and warehouse counts. Each execution takes a fresh dump, compares legacy fingerprints, applies numbered migrations, refreshes analytics, and checks invariants. The test seed is atomic and versioned. Keep the checkout and backup directory on disk until validation completes.
4. Use `verify.sql` for ordinary checks. Run `refresh.sql` in a fresh transaction for each ETL refresh. Results appear in `warehouse.loads`. A failed refresh rolls back; scheduler failures appear in the service journal. Direct aggregate readers need only the `pc_analytics` role. Readiness currently covers the historical quarterly policy.
5. If a migration fails, inspect its error and the migration ledger. Earlier committed versions remain recorded. Rehearse corrective migrations on a restored copy. A restore that discards newer committed work requires an explicit recovery decision.

## Identity and reports

Map a dedicated SQL login to its business user in `academic.db_actors`, then grant the appropriate no-login group. Database routines use `session_user` to identify callers. Use `pc_subject_teacher`, `pc_adviser`, or `pc_administrator` for their documented academic interfaces. Use separate credentials for migration and service operations. Superusers bypass grants. The existing HTTP backend uses its prior credentials and workflow; its shared login does not impersonate individual database actors.

`academic.quarter_results` and `academic.final_results` compute historical grades from the curriculum and roster. MAPEH averages its component grades (four legacy or two revised). The three-term application calculation remains separate. Curriculum weights for integrated learning areas are a synthetic-fixture mapping pending school validation. References: DepEd Order 8 s. 2015 Appendix B; DepEd Order 10 s. 2024 and implementation guidance; revised Music and Arts curriculum guide, computation of enhanced MAPEH. Annual outcomes are year-end records. Review outcomes after any authorized reopening of a finalized year. Retention fixtures fail at least three learning areas; remediation is outside this dataset.

## Local standby and backups

`local-standby.mjs` creates the independent, read-only instance on socket port 55485, a least-privilege replication login and a verified initial physical base backup. The local data and password file are private to the OS user. `install-services.sh` installs user services for standby startup and WAL streaming, plus timers for a nightly physical backup and warehouse refresh. User services depend on the user manager running. Inspect status with `systemctl --user status pedagoclick-wal.service` and `systemctl --user list-timers`. Logs are available through `journalctl --user -u <unit>`. Monitor free disk, archive age, pg_stat_replication and backup verification. This same-host topology does not survive loss of the disk. Physical backups cover the PostgreSQL cluster, including `pedagoclick_test`. Keep OS-managed primary configuration and keys separately for a full host rebuild.

`drill.sh` is restricted to the isolated rehearsal cluster identified by `show data_directory`. It verifies a physical backup, replays two committed markers, fences the rehearsal primary, promotes the standby, attaches a new standby, and restores a separate instance to a named recovery point. Never promote the live standby while the primary can accept writes. During an actual outage fence the primary, confirm the expected replay position and data loss, promote, verify a write, redirect the application and rebuild the former primary from the new timeline.

The scheduled ETL worker has a dedicated login with only the ETL group role. It reads its locally protected password file and executes the refresh procedure. The application DSN still identifies the pre-existing privileged development login. The new database-role boundaries apply to restricted callers; replacing the API credential requires a separate integration rollout.

After the index migration, also apply `008-integrity.sql` for history protection and scoped enrollment. Run `cohort-operations.sql` only in test to create the two real correction receipts and participant messages. The correction exercise returns the score to its initial value. Reruns are detected by the fixture ledger. Use `cohort-fingerprint.sql` to compare independent runs by learner, academic year, subject, quarter, item and points.

## Automatic failover

The [failover controller and cutover guide](failover/README.md) describe the tested gateway, promotion, and rejoin workflow. The existing system PostgreSQL service continues to host the live database until the managed pair is commissioned.

## SY 2026–2027 teacher staffing

`018-teacher-staffing.sql` is part of the corrected fixture runner. It retains the 18 advisory assignments, creates eight teaching-only accounts and profiles, and covers 30 specialist posts in Grades 3–6. Each Grade 1–2 adviser teaches the subjects in their own section. MAPEH keeps both curriculum components under the same teacher per grade. The current-year specializations are separate from advisory assignments and the historical teaching records.

The new accounts can appear in the roster immediately. An administrator sets each new teacher's password through the existing account management endpoint before first sign-in. The assignment endpoint returns HTTP 409 for a staffing-rule conflict. Use a coordinated school-year staffing update when changing specialization ownership or the adviser of a self-contained section. Run `staffing-verify.sql` for current coverage and rollback-only constraint checks.

## Visible school years and grading terms

The corrected fixture runner applies `019-visible-years-and-terms.sql` and `020-warehouse-observations.sql`.
The 2024–2025 year remains stored with an archive timestamp. Routine APIs filter it out, including direct assignment and year filters. Grades 3–6 in 2025–2026 use the matched 2026–2027 staffing while preserving their historical curriculum and assessments.

For 2026–2027, Term 1 is closed, Term 2 is open, and Term 3 keeps its assessment setup and awaits assessment. The migration checks fixture provenance before deleting Term 3 results and aborts if any candidate differs. Grade 1 uses observations and Grades 2–6 use numeric scores. The warehouse refresh copies observation levels so completion includes Grade 1.

The fixture runner also applies `024-term2-demo-completion.sql`. It leaves reproducible gaps in Term 2 across every section and subject so the dashboards show varied entry completion and pending learner results. It removes only verified generated results and preserves entered or audited results.

Run `verify-visible-years.sql` to check roster results, staffing, and report readiness. Run `years-preservation.sql` before and after migration and compare its output to confirm protected records are unchanged. Use `verify-visible-years-api.mjs` with a local fixture API and its database settings to verify visibility and report behavior. Its optional `--write-on-restored-copy` checks term edit permissions and audit logs using the isolated `years_rehearsal` database.
