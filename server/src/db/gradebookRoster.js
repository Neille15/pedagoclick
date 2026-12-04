// Keep the count and rows aligned for every search and score-status filter.
export async function loadGradebookRoster(
  db, { sectionId, schoolYearId, search, status, selectedItem, descriptive, managed, page, limit },
) {
  const rosterParams = [sectionId, schoolYearId];
  const rosterFrom = `FROM public.enrollments e JOIN public.students s USING (student_number)
     WHERE e.section_id = $1 AND e.school_year_id = $2`;
  const searchFilter = search ? `
       AND (strpos(lower(s.student_number), lower($3)) > 0
         OR strpos(lower(s.first_name || ' ' || s.last_name), lower($3)) > 0
         OR strpos(lower(s.last_name || ' ' || s.first_name), lower($3)) > 0)` : "";
  if (search) rosterParams.push(search);
  let statusFilter = "";
  if (status !== "all" && selectedItem) {
    rosterParams.push(selectedItem);
    const table = descriptive ? "academic.descriptive_observations" : "public.student_scores";
    statusFilter = ` AND ${status === "missing" ? "NOT " : ""}EXISTS (
      SELECT 1 FROM ${table} result
      WHERE result.student_number=e.student_number AND result.item_id=$${rosterParams.length}
    )`;
    if (managed && status === "missing") statusFilter += " AND NOT academic.participation_closed(e.enrollment_id)";
  }
  if (status !== "all" && !selectedItem) statusFilter = " AND FALSE";
  const limitParam = rosterParams.length + 1;
  const count = await db.query(
    search || statusFilter ? `SELECT COUNT(*) AS total ${rosterFrom}${searchFilter}${statusFilter}`
      : "SELECT COUNT(*) AS total FROM public.enrollments WHERE section_id = $1 AND school_year_id = $2",
    rosterParams,
  );
  const roster = await db.query(
    `SELECT s.student_number, s.first_name, s.last_name
       ${managed ? ", academic.participation_closed(e.enrollment_id) AS participation_closed" : ""}
     ${rosterFrom}${searchFilter}${statusFilter}
     ORDER BY s.student_number LIMIT $${limitParam} OFFSET $${limitParam + 1}`,
    [...rosterParams, limit, (page - 1) * limit],
  );
  return { students: roster.rows, total: Number(count.rows[0].total) };
}
