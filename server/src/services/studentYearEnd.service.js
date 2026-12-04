import { recordAdminAudit } from "../db/adminAudit.js";
import {
  insertEnrollment, lockEnrollment, MANILA_CURRENT_DATE_SQL, requireSectionOffering,
} from "../db/studentEnrollments.js";
import { HttpError, positiveId, requiredChoice } from "../http.js";

const MAX_YEAR_END_BATCH = 40;
const ANNUAL_OUTCOMES = ["Promoted", "Completed", "Retained", "Incomplete"];

export async function processStudentYearEnd(db, actor, body) {
  const yearId = positiveId(body.yearId, "source school year");
  const originalSection = positiveId(body.sectionId, "source section");
  const entries = body.entries;
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    entries.length > MAX_YEAR_END_BATCH ||
    entries.some((entry) => !entry || typeof entry !== "object")
  ) {
    throw new HttpError(400, "Select between 1 and 40 students.");
  }
  const ids = entries.map((entry) =>
    positiveId(entry.enrollmentId, "enrollment"),
  );
  if (new Set(ids).size !== ids.length)
    throw new HttpError(400, "Select each student only once.");
  const source = await requireSectionOffering(db, yearId, originalSection);
  const { rows: periods } = await db.query(
    `
    SELECT y.period_count,(NOT p.is_open AND p.start_date IS NOT NULL AND p.end_date<${MANILA_CURRENT_DATE_SQL}) AS ready
    FROM public.grading_periods p JOIN public.school_years y USING(school_year_id)
    WHERE p.school_year_id=$1 ORDER BY p.term_number FOR SHARE OF p`,
    [yearId],
  );
  if (
    !periods.length ||
    periods.length !== periods[0].period_count ||
    periods.some((p) => !p.ready)
  ) {
    throw new HttpError(
      409,
      "All scheduled grading periods must have ended and be closed.",
    );
  }
  const grade = source.grade_number;
  const {
    rows: [next],
  } = await db.query(
    `
    SELECT school_year_id FROM public.school_years WHERE archived_at IS NULL
      AND year_label=$1 FOR SHARE`,
    [
      `${Number(source.year_label.slice(0, 4)) + 1}-${Number(source.year_label.slice(0, 4)) + 2}`,
    ],
  );
  const results = [];
  for (const entry of [...entries].sort(
    (a, b) => a.enrollmentId - b.enrollmentId,
  )) {
    results.push(await recordStudentOutcome(db, actor, entry, {
      yearId, originalSection, grade, next, requestedNextYearId: body.nextYearId,
    }));
  }
  return { results };
}

async function recordStudentOutcome(
  db, actor, entry, { yearId, originalSection, grade, next, requestedNextYearId },
) {
  const row = await lockEnrollment(
    db,
    positiveId(entry.enrollmentId, "enrollment"),
    yearId,
  );
  try {
    if (row.section_id !== originalSection || row.exit_type) {
      throw new HttpError(
        409,
        "The learner changed sections or has an exit.",
      );
    }
    const outcome = requiredChoice(entry.outcome, ANNUAL_OUTCOMES, "annual outcome");
    if (row.outcome && row.outcome !== outcome)
      throw new HttpError(409, "The recorded outcome changed.");
    if (
      (outcome === "Completed" && grade !== 6) ||
      (outcome === "Promoted" && grade === 6)
    ) {
      throw new HttpError(400, "That outcome does not apply to this grade.");
    }
    let enrollmentId = row.enrollment_id;
    let yearEndAction = "outcome";
    let destination = null;
    if (outcome === "Promoted") {
      const nextYearId = positiveId(
        requestedNextYearId,
        "destination school year",
      );
      if (next?.school_year_id !== nextYearId)
        throw new HttpError(409, "The following school year is unavailable.");
      const sectionId = positiveId(
        entry.destinationSectionId,
        "destination section",
      );
      await requireSectionOffering(db, nextYearId, sectionId, { grade: grade + 1 });
      const {
        rows: [existing],
      } = await db.query(
        `
        SELECT enrollment_id,section_id FROM public.enrollments WHERE student_id=$1 AND school_year_id=$2`,
        [row.student_id, nextYearId],
      );
      if (
        existing &&
        (existing.section_id !== sectionId || row.outcome !== outcome)
      ) {
        throw new HttpError(409, "A destination enrollment already exists.");
      }
      if (!existing && row.has_later_enrollment)
        throw new HttpError(
          409,
          "The learner already has a later enrollment.",
        );
      enrollmentId =
        existing?.enrollment_id ??
        (await insertEnrollment(
          db,
          row.student_number,
          nextYearId,
          sectionId,
        ));
      yearEndAction = existing ? null : "promote";
      destination = { yearId: nextYearId, sectionId, enrollmentId };
    } else if (outcome === "Completed") {
      if (row.has_later_enrollment)
        throw new HttpError(
          409,
          "The learner already has a later enrollment.",
        );
      yearEndAction = row.outcome ? null : "graduate";
    } else if (row.outcome) {
      yearEndAction = null;
    }
    if (!row.outcome) {
      await db.query(
        "INSERT INTO academic.annual_outcomes(enrollment_id,outcome) VALUES ($1,$2)",
        [row.enrollment_id, outcome],
      );
    }
    if (yearEndAction) {
      await recordAdminAudit(db, actor, `student.${yearEndAction}`, row.enrollment_id, {
        yearId,
        originalSection,
        outcome,
        destination,
      });
    }
    return {
      student_number: row.student_number,
      enrollment_id: enrollmentId,
      outcome,
    };
  } catch (error) {
    if (error instanceof HttpError)
      throw new HttpError(
        error.status,
        `Student ${row.student_number}. ${error.message}`,
      );
    throw error;
  }
}
