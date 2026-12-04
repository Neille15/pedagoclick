# Pedagoclick database verification

Verified on December 1, 2026 using PostgreSQL 18.6 on the project laptop. The existing application points to `pedagoclick_test`. The main and test databases share a PostgreSQL cluster. A separate same-host server receives physical WAL. A separate receiver archives WAL locally.

| Measure | Main | Test |
|---|---:|---:|
| Original learners | 8 | 10,000 |
| Total learners after rollout | 8 | 10,642 |
| Total enrollments after rollout | 8 | 1,100 |
| Total encoded scores after rollout | 51 | 218,211 |
| Warehouse assessment opportunities | 128 | 218,288 |
| Source and warehouse sum of encoded points | 1,058.00 | 5,229,112.00 |

Fingerprints of original learners, enrollments, scores and account identity fields matched before and after promotion. The main received quarter-policy references and schema changes. Synthetic people, assignments and scores were loaded in test only. The protected rollout evidence is in the directory named by `.database-local/current`.

## Synthetic cohort

| School year | Learners | Sections | Promoted | Retained | Completed Grade 6 |
|---|---:|---:|---:|---:|---:|
| 2024–2025 | 540 | 18 | 445 | 5 | 90 |
| 2025–2026 | 552 | 18 | 460 | 0 | 92 |

The two years share 450 learner identities. The second year adds 91 new Grade 1 pupils and 11 incoming transferees. Two administrators and 24 teaching personnel support the cohort. The 218,160 synthetic scores matched across independent rehearsal and live-test generation using bytewise ordering of business keys. The four-quarter model records 642 distinct synthetic learners. Rounded grade computation and promotion fixtures are suitable for testing. School policy review remains necessary for official reports.

## Performance and recovery

| SQL use case | Baseline median | Indexed median |
|---|---:|---:|
| Teacher grading sheet | 2.52 ms | 2.23 ms |
| Advisory readiness | 33.97 ms | 15.54 ms |
| Two-year learner history | 3.75 ms | 3.14 ms |

Each query had two warm-ups and ten timed executions per variant. Result digests matched. Complete SQL, parameters, plans and timings are in `before.json` and `after.json` in the protected rollout directory. The additional five-client run and the controlled LLVM JIT comparison are recorded in `experiments.json`. For the tested warehouse aggregation the median was 29.83 ms with JIT disabled and 42.68 ms with compilation forced. The experiment used session-local settings.

Both original logical backups restored successfully. In the isolated physical recovery drill the script fenced the primary, promoted the standby, accepted a new write and attached a rebuilt standby. Measured service recovery was one second with both previously acknowledged markers present. An independent restore to a named recovery point took two seconds and excluded the later marker. These are small local drill measurements. The live primary continued serving throughout. The live standby was checked in recovery mode with zero measured replay lag at verification.

## Application and operational checks

The grading unit suite and authenticated workflow integration suite passed. The integration suite ran against a dedicated upgraded rehearsal fixture. Database tests exercised score rollback, missing-grade propagation, stale writes, authorized score correction, replay deduplication, account locking, advisory separation, messaging, and conflicting period closure. Two committed test messages and two committed sync receipts demonstrate the collaboration and audit path.

The user services schedule physical backup at 01:00 and warehouse refresh at 02:00 Asia/Manila. Local user-manager availability and sufficient free disk are operating dependencies. The API continues to use its existing privileged development credential. Explicit SQL identities and restricted analytical and ETL roles exercise the new database controls. Four-quarter results are available at the database interface; the existing API serves its original three-term reports.

See the [database operations guide](../server/scripts/database/README.md) for migrations, configuration, test entry points and recovery procedures.

The first run of the daily backup job completed and published a verified physical backup after the live migrations. Both warehouses also passed a section-by-subject-by-period comparison of eligible rows, encoded rows, earned points and possible points. The restricted ETL login completed the scheduled refresh. One same-host standby and one independent WAL receiver were streaming at verification.
