import { recordAdminAudit } from "../db/adminAudit.js";
import { hasAcademicCorrection } from "../db/academicSchema.js";
import { transaction } from "../db/transaction.js";
import { HttpError, positiveId } from "../http.js";

const SCHOOL_YEAR_LOCK = 48925;
const TERM_COUNT = 3;

function readYearLabel(value) {
  const match = typeof value === "string" && /^(\d{4})-(\d{4})$/.exec(value.trim());
  if (!match || Number(match[1]) < 1000 || Number(match[2]) !== Number(match[1]) + 1) {
    throw new HttpError(400, "Enter consecutive years in YYYY-YYYY format.");
  }
  return match[0];
}

async function copyAcademicOfferings(db, destinationYearId) {
  const { rows: [template] } = await db.query(`
    SELECT y.school_year_id FROM public.school_years y
    WHERE y.school_year_id <> $1 AND y.period_count = 3 AND to_jsonb(y)->>'archived_at' IS NULL
      AND EXISTS (SELECT FROM academic.section_offerings o WHERE o.school_year_id=y.school_year_id)
      AND EXISTS (SELECT FROM academic.curriculum c WHERE c.school_year_id=y.school_year_id)
    ORDER BY y.is_current DESC, y.year_label DESC, y.school_year_id DESC LIMIT 1 FOR SHARE
  `, [destinationYearId]);
  if (!template) return;
  await db.query(`
    INSERT INTO academic.section_offerings (school_year_id,section_id,grade_level,section_name)
    SELECT $1,section_id,grade_level,section_name FROM academic.section_offerings WHERE school_year_id=$2
  `, [destinationYearId, template.school_year_id]);
  await db.query(`
    INSERT INTO academic.curriculum (school_year_id,grade_level,subject_id,reporting_area,ww,pt,qa,result_kind)
    SELECT $1,grade_level,subject_id,reporting_area,ww,pt,qa,result_kind
    FROM academic.curriculum WHERE school_year_id=$2
  `, [destinationYearId, template.school_year_id]);
}

export async function createSchoolYear(req, res) {
  const yearLabel = readYearLabel(req.body?.yearLabel);
  const result = await transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock($1)", [SCHOOL_YEAR_LOCK]);
    const { rows: [year] } = await db.query(`
      INSERT INTO public.school_years (year_label) VALUES ($1)
      ON CONFLICT (year_label) DO NOTHING RETURNING school_year_id, year_label, is_current
    `, [yearLabel]);
    if (!year) throw new HttpError(409, "This school year already exists.");

    const { rows: terms } = await db.query(`
      INSERT INTO public.grading_periods (school_year_id,term_number,term_name)
      SELECT $1, term_number, 'Term ' || term_number FROM generate_series(1,$2::int) AS term_number
      RETURNING grading_period_id, term_number, term_name, is_open
    `, [year.school_year_id, TERM_COUNT]);
    if (await hasAcademicCorrection(db)) await copyAcademicOfferings(db, year.school_year_id);
    await recordAdminAudit(db, req.user.user_id, "school_year.create", year.school_year_id, {
      yearLabel, termCount: TERM_COUNT,
    });
    return { ...year, terms: terms.sort((a, b) => a.term_number - b.term_number) };
  });
  res.status(201).json(result);
}

export async function setCurrentSchoolYear(req, res) {
  const yearId = positiveId(req.params.yearId, "school year");
  const result = await transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock($1)", [SCHOOL_YEAR_LOCK]);
    const { rows: currentYears } = await db.query(
      "SELECT school_year_id FROM public.school_years WHERE is_current ORDER BY school_year_id FOR UPDATE",
    );
    const { rows: [target] } = await db.query(`
      SELECT school_year_id,year_label,is_current FROM public.school_years y
      WHERE school_year_id=$1 AND to_jsonb(y)->>'archived_at' IS NULL FOR UPDATE
    `, [yearId]);
    if (!target) throw new HttpError(404, "School year not found.");
    if (target.is_current && currentYears.length === 1) return target;
    await db.query("UPDATE public.school_years SET is_current=(school_year_id=$1) WHERE is_current OR school_year_id=$1", [yearId]);
    await recordAdminAudit(db, req.user.user_id, "school_year.current", yearId, {
      from: currentYears.map((year) => year.school_year_id), to: yearId,
    });
    return { ...target, is_current: true };
  });
  res.json(result);
}
