import { useState } from "react";
import Drawer from "../../components/Drawer.jsx";
import { ErrorMessage, Feedback, Filter } from "../../components/UiControls.jsx";
import { useApi } from "../../hooks/useApi.js";
import { api } from "../../lib/httpClient.js";

function gradeNumber(section) {
  return section.grade_number ?? Number(section.grade_level.match(/\d+$/)?.[0]);
}

function AssignmentDialog({ year, options, section, type, token, onClose, onSaved }) {
  const [subjectId, setSubjectId] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const adviser = type === "adviser";
  const primary = gradeNumber(section) <= 2;
  const query = new URLSearchParams({ yearId: year.school_year_id, sectionId: section.section_id });
  const assignments = useApi(adviser ? null : `/admin/assignments?${query}`, token);
  const managed = section.staffing_managed;
  const curriculum = options.currentCurriculum?.filter(
    (row) => row.grade_level === section.grade_level && row.school_year_id === year.school_year_id,
  );
  const subjects = options.subjects.filter(
    (row) => !curriculum || curriculum.some((offered) => offered.subject_id === row.subject_id),
  );
  const current = adviser
    ? section.adviser_user_id
    : assignments.data?.find((row) => String(row.subject_id) === subjectId);
  const duty = curriculum?.find((row) => String(row.subject_id) === subjectId);
  const specialists = options.currentSpecializations;
  const eligible = options.teachers.filter((teacher) => {
    if (adviser) {
      return (
        teacher.user_role === "Adviser" &&
        teacher.user_id !== current &&
        !options.sectionOfferings.some(
          (offering) =>
            offering.school_year_id === year.school_year_id &&
            offering.section_id !== section.section_id &&
            offering.adviser_user_id === teacher.user_id,
        ) &&
        !(primary && managed && specialists.some((row) => row.teacher_user_id === teacher.user_id))
      );
    }
    return (
      teacher.user_id !== current?.teacher_user_id &&
      (!managed ||
        specialists.some(
          (row) =>
            row.teacher_user_id === teacher.user_id &&
            row.grade_level === section.grade_level &&
            row.reporting_area === duty?.reporting_area,
        ))
    );
  });
  const locked =
    adviser && (!options.advisoryAssignmentsAvailable || (managed && primary && current != null));
  const canChooseTeacher = adviser || (Boolean(subjectId) && Boolean(assignments.data));
  const selectedTeacher = eligible.find((teacher) => String(teacher.user_id) === teacherId);

  async function save(event) {
    event.preventDefault();
    if (locked || !selectedTeacher || busy || !canChooseTeacher) return;
    const context = { yearId: year.school_year_id, sectionId: section.section_id };
    setBusy(true);
    setError(null);
    try {
      if (adviser) {
        await api("/admin/adviser-assignments", {
          token,
          method: "PUT",
          body: { ...context, adviserId: teacherId, expectedAdviserId: current ?? null },
        });
      } else if (current) {
        await api(`/admin/assignments/${current.assignment_id}/teacher`, {
          token,
          method: "PATCH",
          body: { teacherId },
        });
      } else {
        await api("/admin/assignments", {
          token,
          method: "POST",
          body: { ...context, teacherId, subjectId },
        });
      }
      onSaved(adviser ? "Adviser assignment saved." : "Subject teacher assignment saved.");
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <Drawer
      title={adviser ? "Assign adviser" : "Assign subject teacher"}
      onClose={onClose}
      busy={busy}
    >
      {(dismiss) => (
        <>
          <p className="muted">
            {section.grade_level} · {section.section_name} · SY {year.year_label}
          </p>
          {adviser && section.adviser_name && <p>Current adviser · {section.adviser_name}</p>}
          {locked ? (
            <>
              <p className="notice">
                {options.advisoryAssignmentsAvailable
                  ? "Changing this adviser requires a coordinated school-year staffing update."
                  : "Year-specific adviser assignment requires the corrected academic database."}
              </p>
              <button type="button" onClick={dismiss}>
                Done
              </button>
            </>
          ) : (
            <form className="stack" onSubmit={save}>
              {!adviser && (
                <>
                  <Filter
                    label="Subject"
                    value={subjectId}
                    placeholder="Choose a subject"
                    required
                    disabled={busy}
                    options={subjects.map((row) => ({
                      id: row.subject_id,
                      label: row.subject_name,
                    }))}
                    onChange={(value) => {
                      setSubjectId(value);
                      setTeacherId("");
                      setError(null);
                    }}
                  />
                  {!subjects.length && (
                    <p className="muted">
                      No subjects are configured for this grade and school year.
                    </p>
                  )}
                  <Feedback state={assignments} />
                  {current && <p>Current teacher · {current.full_name}</p>}
                </>
              )}
              {adviser && primary && (
                <p className="muted">
                  The adviser also teaches the subjects offered in this section.
                </p>
              )}
              {canChooseTeacher && (
                <>
                  <Filter
                    label={adviser ? "Adviser" : "Teacher"}
                    value={teacherId}
                    placeholder={adviser ? "Choose an adviser" : "Choose a teacher"}
                    required
                    disabled={busy || !eligible.length}
                    options={eligible.map((teacher) => ({
                      id: teacher.user_id,
                      label: teacher.full_name,
                    }))}
                    onChange={setTeacherId}
                  />
                  {!eligible.length && (
                    <p className="muted">
                      {adviser
                        ? "No eligible advisers are available."
                        : "No other eligible teachers are available for this subject."}
                    </p>
                  )}
                </>
              )}
              <ErrorMessage error={error} />
              <div className="dialog-actions">
                <button type="button" disabled={busy} onClick={dismiss}>
                  Cancel
                </button>
                <button
                  className="primary"
                  disabled={busy || !canChooseTeacher || !selectedTeacher}
                >
                  {busy ? "Saving…" : "Save assignment"}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </Drawer>
  );
}

export default function AssignmentSections({ options, year, token, onSaved }) {
  const [grade, setGrade] = useState("");
  const [selection, setSelection] = useState(null);
  const offerings = options.sectionOfferings.filter(
    (row) => row.school_year_id === year.school_year_id,
  );
  const byGrade = Map.groupBy(offerings, (row) => row.grade_level);
  const grades = [...byGrade.keys()];
  const selectedGrade = byGrade.has(grade) ? grade : grades[0];
  const sections = byGrade.get(selectedGrade) ?? [];

  return (
    <>
      <p>Choose a grade level to see its sections for SY {year.year_label}.</p>
      {sections.length ? (
        <div className="assignment-workspace">
          <div className="assignment-grade">
            <Filter
              label="Grade level"
              value={selectedGrade}
              options={grades.map((label) => ({ id: label, label }))}
              onChange={setGrade}
            />
          </div>
          <section
            className="assignment-sections filter-results"
            key={selectedGrade}
            aria-label={`${selectedGrade} sections`}
          >
            <header>
              <h3>{selectedGrade} sections</h3>
              <span className="muted">
                {sections.length} {sections.length === 1 ? "section" : "sections"}
              </span>
            </header>
            <ul className="assignment-section-list">
              {sections.map((section) => (
                <li className="assignment-section" key={section.section_id}>
                  <div>
                    <strong>{section.section_name}</strong>
                    <p className="muted">
                      {section.adviser_name
                        ? `Adviser: ${section.adviser_name}`
                        : "No adviser assigned"}
                    </p>
                  </div>
                  <div className="assignment-actions">
                    {gradeNumber(section) >= 3 && (
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        aria-label={`Assign subject teacher for ${section.section_name}`}
                        onClick={() => setSelection({ section, type: "subject" })}
                      >
                        Assign subject teacher
                      </button>
                    )}
                    <button
                      type="button"
                      className="primary"
                      aria-haspopup="dialog"
                      aria-label={`Assign adviser for ${section.section_name}`}
                      onClick={() => setSelection({ section, type: "adviser" })}
                    >
                      Assign adviser
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : (
        <p className="notice">No sections are configured for the current school year.</p>
      )}
      {selection && (
        <AssignmentDialog
          {...selection}
          options={options}
          year={year}
          token={token}
          onClose={() => setSelection(null)}
          onSaved={(message) => {
            setSelection(null);
            onSaved(message);
          }}
        />
      )}
    </>
  );
}
