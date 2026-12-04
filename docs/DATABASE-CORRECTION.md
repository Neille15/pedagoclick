# Database correction rehearsal

The database correction was rehearsed using a private PostgreSQL 18 instance. The active application still points to its existing `pedagoclick_test` database. The untouched backup restore is named `pc_restore`. A separate restored database was used for migration and deletion rehearsal. The private connection settings and evidence directory are referenced in `.database-local/correction-current`.

## Measured counts

| Record | Snapshot | Corrected rehearsal |
|---|---:|---:|
| Students | 10,642 | 742 |
| Enrollments | 1,100 | 1,652 |
| 2024–2025 roster | 540 | 540 |
| 2025–2026 roster | 552 | 552 |
| 2026–2027 roster | 8 | 560 |
| Year-specific offerings | 0 | 54 |
| Teacher profiles | 0 | 28 |
| Teaching assignments | 302 | 429 |
| Assessment items | 7,216 | 10,413 |
| Numeric scores | 218,211 | 314,496 |
| Grade 1 observations | 0 | 4,140 |
| Historical annual outcomes | 1,092 | 1,092 |
| Warehouse learner keys | 650 | 742 |

The `academic.before` and `academic.after` files compare stable fingerprints for all original assessment scores, enrollments, accounts, and outcomes. The rehearsal passed and the files match. It also verified the selected benchmark candidates have no dependencies. The backup restore contains all 10,000 legacy identities, including the eight enrolled learners that remain in the school.

## Relationships

```mermaid
erDiagram
    USERS ||--o| TEACHER_PROFILES : profiles
    USERS ||--o{ CLASS_ASSIGNMENTS : teaches
    USERS ||--o{ ADVISORIES : advises
    GRADE_LEVELS ||--o{ SECTION_NAMES : defines
    SECTIONS ||--o{ SECTION_OFFERINGS : schedules
    SECTION_NAMES ||--o{ SECTION_OFFERINGS : names
    SCHOOL_YEARS ||--o{ SECTION_OFFERINGS : contains
    SCHOOL_YEARS ||--o{ GRADING_PERIODS : contains
    SECTION_OFFERINGS ||--o| ADVISORIES : assigned
    SECTION_OFFERINGS ||--o{ ENROLLMENTS : contains
    SECTION_OFFERINGS ||--o{ CLASS_ASSIGNMENTS : offers
    STUDENTS ||--o{ ENROLLMENTS : attends
    CURRICULUM ||--o{ CLASS_ASSIGNMENTS : permits
    CLASS_ASSIGNMENTS ||--o{ ASSESSMENT_ITEMS : defines
    GRADING_PERIODS ||--o{ ASSESSMENT_ITEMS : schedules
    ENROLLMENTS ||--o{ STUDENT_SCORES : receives
    ASSESSMENT_ITEMS ||--o{ STUDENT_SCORES : records
    ENROLLMENTS ||--o{ DESCRIPTIVE_OBSERVATIONS : receives
    ASSESSMENT_ITEMS ||--o{ DESCRIPTIVE_OBSERVATIONS : records
    ENROLLMENTS ||--o| ANNUAL_OUTCOMES : records
```

The enrollment-to-offering key includes the year and section. Assignments also reference the approved grade/subject/year curriculum record. Items carry the section and year of their assignment and reference a grading period from that year. Scores and observations reference an enrollment and item with the same academic context. Restrictive constraints protect scored records. The warehouse refresh preserves existing learner dimension keys while switching its source match to the stable internal student ID.

The rehearsal rolls out catalog names, such as `Bayanihan` for the current offering previously labeled `Rizal`. An anchored learner keeps the newly assigned cohort number when they advance. Existing valid identifiers for academic objects remain available, and protected aliases resolve previous login names and learner numbers. The migration replaces confirmed synthetic placeholders. It preserves names and logins for staff whose origin is outside the known fixture.

## Running and interpreting evidence

- `correct.sql` runs migrations 009–017 on a restored copy of the deployed baseline. The existing `cohort.sql` remains the initial two-year historical fixture. The correction runner upgrades its data and adds the current school-year fixture.
- `correction-verify.sql` prints each offering and its roster and checks identity, score, adviser, and constraint invariants. `correction-negative-tests.sql` exercises cross-roster score rejection, maxima, immutable learner numbers and grade-policy examples under rollback.
- The isolated API check returned the themed Grade 6 report to its assigned adviser, denied an unknown learner, and kept future-term finals pending. The existing grading unit suite also passed.
- `academic.term_results` computes numerical results for the current Grade 2–6 sample. Its component weights follow the numerical and transitional provisions in DepEd Order 015 s. 2026. `academic.descriptive_results` summarizes synthetic evidence using letter levels for Grade 1. The teacher's professional judgment is required for an official descriptive rating. Existing historical raw scores and progressions were preserved. This rehearsal does not certify the earlier years' full grade-policy coverage or school-specific teaching-load assignments.
- The live cutover requires explicit approval for the 9,992-row deletion, a fresh restore-tested backup, and a write pause. Run the approved deletion only after confirming the count and dependencies. Run and verify warehouse refresh, compare fingerprints, and confirm the standby replays through the migration before reopening writes. Frontend readiness remains pending live cutover and validation.

## Reconciliation and query measurements

Two consecutive refreshes loaded and reconciled 318,636 opportunities and 7,075,477.00 earned points. The warehouse reported 198 readiness rows. The scheduled period inventory had zero undated periods after rehearsal, and 65 foreign keys were validated in the application schemas. The live standby and WAL receiver were streaming during the read-only pre-cutover check.

| Rehearsal query | Baseline median | Corrected median |
|---|---:|---:|
| Teacher grade sheet | 5.21 ms | 3.31 ms |
| Section readiness | 15.37 ms | 12.10 ms |
| Learner history | 5.78 ms | 4.39 ms |

These are local rehearsal measurements. Each query returned identical results before and after correction. Each phase used one warm-up and five timed runs. Full timings and plans are in the protected rehearsal directory under `benchmarks/`.

Calendar sources are DepEd [Order 009 s. 2024](https://www.deped.gov.ph/wp-content/uploads/DO_s2024_009.pdf), [Order 012 s. 2025](https://www.deped.gov.ph/wp-content/uploads/DO_s2025_012.pdf), and [the three-term calendar order](https://ozamiz.deped.gov.ph/wp-content/uploads/2026/04/DM-208-S.-2026.pdf). The Grade 1 descriptive and Grade 2–6 numeric transition rules come from [Order 015 s. 2026](https://www.deped.gov.ph/2026/06/04/june-4-2026-do-015-s-2026-revised-guidelines-on-classroom-assessment-grading-system-and-awards-and-recognition-for-the-k-to-12-basic-education-program/), paragraphs 55–56 and Annexes C–D.

## Active database cutover

The live `pedagoclick_test` cutover committed after a fresh backup was restored and its academic fingerprints matched the live baseline. The cutover transaction relocated the 9,992 benchmark-only rows and verified every original score, enrollment, account credential and role, and annual outcome before commit. The isolated benchmark restore retains all 10,000 legacy identities.

The live counts match the corrected roster and assessment counts above. Live warehouse reconciliation matched 318,636 assessment opportunities and 7,075,504.00 earned points. The latter is 27 points above the earlier rehearsal result. The simulated scores were generated again during deployment, and every original score passed the preservation check. The read-only standby caught up to WAL position `0/3A436000` and returned matching learner, score, and fact counts. The live-data API smoke test passed for the assigned Grade 6 adviser. Evidence and the restore-tested pre-cutover backup are under the private cutover directory referenced by `.database-local/correction-current`.
