import { useState } from "react";
import { Feedback, Filter, Pagination, SearchField } from "../components/UiControls.jsx";
import { useApi } from "../hooks/useApi.js";
import StudentDetailsForm from "../features/students/StudentDetailsForm.jsx";
import StudentYearEnd from "../features/students/StudentYearEnd.jsx";
import {
  ARCHIVE_LABELS, ARCHIVE_TYPES, GRADE_OPTIONS, INITIAL_STUDENT_FILTERS, formatStudentName, getSectionOptions,
} from "../features/students/studentOptions.js";

export default function StudentsPage({ token }) {
  const [view, setView] = useState("roster");
  const [filters, setFilters] = useState(INITIAL_STUDENT_FILTERS);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [form, setForm] = useState(null);
  const [status, setStatus] = useState("");
  const query = new URLSearchParams({ view, page, limit: 20 });
  for (const [key, value] of Object.entries(filters)) {
    if (value.trim()) query.set(key, value.trim());
  }
  const students = useApi(`/students?${query}`, token, revision);
  const result = students.data;
  const metadata = result?.filters ?? students.previousData?.filters;
  const yearId =
    filters.yearId || (view === "archive" ? "" : metadata?.currentYearId);
  const archive = view === "archive";

  function update(changes) {
    setFilters((current) => ({ ...current, ...changes }));
    setPage(1);
    setForm(null);
    setStatus("");
  }

  function onSaved(message) {
    setForm(null);
    setRevision((current) => current + 1);
    if (form?.mode !== "edit") setPage(1);
    setStatus(message);
  }

  return (
    <section className="panel stack">
      <h1>Students</h1>
      <nav aria-label="Student management" className="page-tabs">
        {[
          ["roster", "Roster"],
          ["archive", "Archives"],
          ["year_end", "Year-end"],
        ].map(([key, label]) => (
          <button
            key={key}
            aria-pressed={view === key}
            onClick={() => {
              setView(key);
              update(INITIAL_STUDENT_FILTERS);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {view === "roster" && metadata?.currentYearId && (
        <button className="primary" aria-haspopup="dialog" onClick={() => setForm({ mode: "new" })}>New enrollee</button>
      )}
      {status && (
        <p className="notice" role="status">
          {status}
        </p>
      )}
      {form && metadata && (
        <StudentDetailsForm
          key={`${form.mode}-${form.student?.enrollment_id ?? ""}`}
          {...form}
          token={token}
          filters={metadata}
          onSaved={onSaved}
          onCancel={() => setForm(null)}
        />
      )}
      {metadata && (
        <div className="filter-bar" role="group" aria-label="Student filters">
          <Filter
            label="School year"
            value={yearId}
            options={metadata.years
              .filter((year) => archive || !year.archived)
              .map((year) => ({
                id: year.school_year_id,
                label: year.year_label,
              }))}
            placeholder={archive ? "All school years" : undefined}
            onChange={(value) =>
              update({ yearId: value, grade: "", sectionId: "" })
            }
          />
          <Filter
            label="Grade level"
            options={GRADE_OPTIONS}
            value={filters.grade}
            placeholder="All grades"
            onChange={(grade) => update({ grade, sectionId: "" })}
          />
          <Filter
            label="Section"
            options={getSectionOptions(metadata.sections, yearId, filters.grade)}
            value={filters.sectionId}
            placeholder="All sections"
            onChange={(sectionId) => update({ sectionId })}
          />
          <SearchField
            label="Search by name or student number"
            placeholder="Name or student number"
            maxLength={130}
            value={filters.search}
            onChange={(event) => update({ search: event.target.value })}
          />
          {archive && (
            <Filter
              label="Archive type"
              options={ARCHIVE_TYPES}
              value={filters.exitType}
              placeholder="All types"
              onChange={(exitType) => update({ exitType })}
            />
          )}
        </div>
      )}
      <Feedback state={students} />
      {result && (
        <p>
          {result.total.toLocaleString()}{" "}
          {archive ? "archive records" : "student enrollments"}
        </p>
      )}
      {result?.data.length === 0 && <p className="filter-results">No records match these filters.</p>}
      {view === "year_end" && metadata && (
        <StudentYearEnd
          key={`${yearId}-${filters.sectionId}`}
          data={result?.data}
          filters={metadata}
          yearId={yearId}
          sectionId={filters.sectionId}
          token={token}
          onSaved={onSaved}
        />
      )}
      {view !== "year_end" && result && (
        <div className="workspace-table-wrap filter-results" tabIndex={0} role="region" aria-label={archive ? "Student archives" : "Student roster"}>
          <table className="workspace-table">
            <thead><tr><th scope="col">Learner</th><th scope="col">Placement and status</th><th scope="col">Actions</th></tr></thead>
            <tbody>
          {result.data.map((student) => (
            <tr
              key={
                archive
                  ? (student.event_id ?? `graduate-${student.enrollment_id}`)
                  : student.enrollment_id
              }
            >
              <th scope="row">{formatStudentName(student)}<small>{student.student_number}</small></th>
              <td><div className="space-y-1">
                <span className="muted">
                  {student.grade_level} · {" "}
                  {student.section_name} · {student.year_label} · {" "}
                </span>
                {student.exit_type && (
                  <span>
                    {ARCHIVE_LABELS[student.exit_type]}
                    {student.effective_on && ` · ${student.effective_on}`}
                  </span>
                )}
                {student.readmitted_on && (
                  <span>
                    Readmitted {student.readmitted_on} ·{" "}
                    {student.readmitted_section} · {student.readmitted_year}
                  </span>
                )}
                {!archive && (student.has_grades || student.outcome) && (
                  <small className="muted">
                    Recorded grades, observations, or an outcome lock the
                    section.
                  </small>
                )}
              </div></td>
              <td><div className="actions">
                {!archive && (
                  <>
                    <button
                      aria-haspopup="dialog"
                      onClick={() => setForm({ mode: "edit", student })}
                    >
                      Edit info
                    </button>
                    <button
                      disabled={
                        student.has_grades ||
                        Boolean(student.outcome || student.exit_type) ||
                        !getSectionOptions(
                          metadata.sections,
                          student.school_year_id,
                          student.grade_number,
                          student.section_id,
                        ).length
                      }
                      onClick={() => setForm({ mode: "move", student })}
                    >
                      Change section
                    </button>
                    <button
                      disabled={Boolean(
                        student.exit_type ||
                        student.outcome ||
                        student.has_later_enrollment,
                      )}
                      onClick={() => setForm({ mode: "exit", student })}
                    >
                      Transfer or drop
                    </button>
                  </>
                )}
                {archive &&
                  student.can_readmit &&
                  metadata.years.some(
                    (year) =>
                      year.school_year_id === metadata.currentYearId &&
                      year.year_label >= student.year_label,
                  ) && (
                    <button
                      onClick={() => setForm({ mode: "readmit", student })}
                    >
                      Readmit
                    </button>
                  )}
              </div></td>
            </tr>
          ))}
            </tbody>
          </table>
        </div>
      )}
      {result && (page > 1 || result.total > result.limit) && (
        <Pagination
          page={page}
          hasNext={page * result.limit < result.total}
          onChange={setPage}
        />
      )}
    </section>
  );
}
