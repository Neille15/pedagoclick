import { useState } from "react";
import Drawer from "../../components/Drawer.jsx";
import { ErrorMessage, Field, Filter } from "../../components/UiControls.jsx";
import { api } from "../../lib/httpClient.js";
import { GRADE_OPTIONS, formatStudentName, getSectionOptions, isSameId } from "./studentOptions.js";

function PlacementFields({ sections, yearId, grade, section, onChange }) {
  const offerings = sections.filter((item) => isSameId(item.school_year_id, yearId));
  const sectionChoices = offerings
    .filter((item) => !grade || isSameId(item.grade_number, grade))
    .map((item) => ({
      id: item.section_id,
      label: item.section_name,
    }));

  return (
    <div className="form-grid">
      <Filter
        label="Grade level"
        value={grade}
        options={GRADE_OPTIONS}
        placeholder="Choose a grade"
        onChange={(value) => onChange(value, "")}
        required
      />
      <Filter
        label="Section"
        value={section}
        disabled={!sectionChoices.length}
        required
        options={sectionChoices}
        placeholder={sectionChoices.length ? "Choose a section" : "No sections available"}
        onChange={(value) => {
          const offering = offerings.find((item) => isSameId(item.section_id, value));
          onChange(offering ? String(offering.grade_number) : grade, value);
        }}
      />
    </div>
  );
}

export default function StudentDetailsForm({ mode, student, token, filters, onSaved, onCancel }) {
  const [first, setFirst] = useState(student?.first_name ?? "");
  const [last, setLast] = useState(student?.last_name ?? "");
  const [expected, setExpected] = useState(student);
  const [grade, setGrade] = useState(student?.grade_number ?? "");
  const [section, setSection] = useState("");
  const [exitType, setExitType] = useState("");
  const [date, setDate] = useState("");
  const [matches, setMatches] = useState([]);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const newStudent = mode === "new";
  const edit = mode === "edit";
  const move = mode === "move";
  const exit = mode === "exit";
  const readmit = mode === "readmit";
  const yearId = newStudent || readmit ? filters.currentYearId : student.school_year_id;
  const sameYear = readmit && yearId === student.school_year_id;
  const choosePlacement = newStudent || (readmit && !sameYear);
  const currentYear = filters.years.find((year) => year.school_year_id === yearId);
  const label = {
    new: "Enroll a new student",
    edit: "Edit student information",
    move: "Change section",
    exit: "Record transfer or dropout",
    readmit: "Readmit student",
  }[mode];

  function updateName(setter, value) {
    setter(value);
    setMatches([]);
    setConfirmed(false);
  }

  function cancel() {
    if (pending) return;
    onCancel();
  }

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    const base = student && `/students/enrollments/${student.enrollment_id}`;
    const profile = { firstName: first, lastName: last };
    let path = "/students";
    let method = "POST";
    let body = {
      ...profile,
      yearId,
      grade,
      sectionId: section,
      confirmedMatches: confirmed ? matches.map((match) => match.student_number) : undefined,
    };
    if (edit) {
      path = `/students/${encodeURIComponent(student.student_number)}`;
      method = "PATCH";
      body = {
        ...profile,
        expectedFirstName: expected.first_name,
        expectedLastName: expected.last_name,
      };
    } else if (move) {
      path = base + "/section";
      method = "PATCH";
      body = {
        yearId,
        sectionId: section,
        expectedSectionId: student.section_id,
      };
    } else if (exit) {
      path = base + "/exit";
      body = {
        yearId,
        effectiveOn: date,
        exitType,
        expectedSectionId: student.section_id,
      };
    } else if (readmit) {
      path = base + "/readmission";
      body = {
        yearId,
        fromYearId: student.school_year_id,
        eventId: student.event_id,
        grade,
        sectionId: sameYear ? student.section_id : section,
      };
    }
    try {
      const result = await api(path, { token, method, body });
      onSaved(
        newStudent
          ? `Student enrolled · ${result.student_number}`
          : {
              edit: "Student information saved.",
              move: "Section changed.",
              exit: "Exit recorded.",
              readmit: "Student readmitted.",
            }[mode],
      );
    } catch (err) {
      if (err.details?.matches) {
        setMatches(err.details.matches);
        setConfirmed(false);
      }
      setError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <Drawer wide title={label} onClose={cancel} busy={pending}>
      {(dismiss) => (
        <>
          <form className="stack" onSubmit={submit} aria-label={label}>
            {edit ? (
              <div className="student-modal-summary">
                <p className="font-semibold">{formatStudentName(student)}</p>
                <p className="muted">
                  {student.student_number} · {student.section_name}
                </p>
              </div>
            ) : (
              student && (
                <p>
                  {formatStudentName(student)} · {student.student_number} · {student.section_name}
                </p>
              )
            )}
            {currentYear && !edit && (
              <p className={newStudent ? "student-modal-summary muted" : "muted"}>
                School year {currentYear.year_label}
              </p>
            )}
            {(newStudent || edit) && (
              <div className="form-grid">
                <Field label="First name">
                  <input
                    autoFocus
                    required
                    disabled={pending}
                    maxLength={80}
                    value={first}
                    onChange={(event) => updateName(setFirst, event.target.value)}
                  />
                </Field>
                <Field label="Last name">
                  <input
                    required
                    disabled={pending}
                    maxLength={50}
                    value={last}
                    onChange={(event) => updateName(setLast, event.target.value)}
                  />
                </Field>
              </div>
            )}
            {matches.length > 0 && (
              <div className="notice stack">
                <ul>
                  {matches.map((match) => (
                    <li key={match.student_number}>
                      {formatStudentName(match)} · {match.student_number}
                    </li>
                  ))}
                </ul>
                <label className="actions">
                  <input
                    required
                    type="checkbox"
                    checked={confirmed}
                    onChange={(event) => setConfirmed(event.target.checked)}
                  />{" "}
                  I verified that this is a different student.
                </label>
              </div>
            )}
            {error?.details?.current && (
              <div className="notice stack">
                <p>Saved name · {formatStudentName(error.details.current)}</p>
                <button
                  type="button"
                  onClick={() => {
                    const current = error.details.current;
                    setExpected(current);
                    setFirst(current.first_name);
                    setLast(current.last_name);
                    setError(null);
                  }}
                >
                  Load saved name
                </button>
              </div>
            )}
            {choosePlacement && (
              <PlacementFields
                sections={filters.sections}
                yearId={yearId}
                grade={grade}
                section={section}
                onChange={(selectedGrade, selectedSection) => {
                  setGrade(selectedGrade);
                  setSection(selectedSection);
                }}
              />
            )}
            {sameYear && <p>This reopens the original enrollment in {student.section_name}.</p>}
            {move && (
              <Filter
                label="New section"
                value={section}
                required
                placeholder="Choose a section"
                options={getSectionOptions(filters.sections, yearId, grade, student.section_id)}
                onChange={setSection}
              />
            )}
            {exit && (
              <div className="form-grid">
                <Filter
                  label="Exit type"
                  value={exitType}
                  required
                  placeholder="Choose an exit type"
                  options={[
                    { id: "transfer_out", label: "Transfer out" },
                    { id: "dropout", label: "Dropout" },
                  ]}
                  onChange={setExitType}
                />
                <Field label="Effective date">
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                  />
                </Field>
              </div>
            )}
            {exit && <p>Grades already recorded remain available for review.</p>}
            <ErrorMessage error={error} />
            <div className="dialog-actions">
              <button type="button" onClick={dismiss} disabled={pending}>
                Cancel
              </button>
              <button
                className="primary"
                disabled={pending || !yearId || (choosePlacement && !section)}
              >
                {pending
                  ? "Saving…"
                  : edit
                    ? "Save changes"
                    : newStudent
                      ? "Enroll student"
                      : "Confirm"}
              </button>
            </div>
          </form>
        </>
      )}
    </Drawer>
  );
}
