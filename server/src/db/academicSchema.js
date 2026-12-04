let correctionAvailable = false;
let staffingAvailable = false;

// Keep the API usable during the database-first rollout and on older fixtures.
export async function hasAcademicCorrection(db) {
  if (!correctionAvailable) {
    const { rows: [row] } = await db.query(
      "SELECT to_regprocedure('academic.assignment_grade()') IS NOT NULL AS installed",
    );
    correctionAvailable = row.installed;
  }
  return correctionAvailable;
}

export async function hasStaffingRoster(db) {
  if (!staffingAvailable) {
    const { rows: [row] } = await db.query(
      "SELECT to_regclass('academic.staffing_years') IS NOT NULL AS installed",
    );
    staffingAvailable = row.installed;
  }
  return staffingAvailable;
}

let studentManagementAvailable = false;

export async function hasStudentManagement(db) {
  if (!studentManagementAvailable) {
    const { rows: [row] } = await db.query(
      "SELECT to_regclass('academic.roster_events') IS NOT NULL AS installed",
    );
    studentManagementAvailable = row.installed;
  }
  return studentManagementAvailable;
}
