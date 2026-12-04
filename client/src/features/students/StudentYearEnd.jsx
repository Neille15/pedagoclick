import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { ErrorMessage, Filter } from "../../components/UiControls.jsx";
import { api } from "../../lib/httpClient.js";
import {
  ARCHIVE_LABELS,
  formatStudentName,
  getSectionOptions,
  isSameId,
} from "./studentOptions.js";

function yearEndReason(student, source) {
  if (student.exit_type) return ARCHIVE_LABELS[student.exit_type];
  if (student.has_later_enrollment) return "Already enrolled in a later school year";
  if (student.outcome === "Completed") return "Graduation already recorded";
  if (student.outcome === "Retained") return "Retained";
  if (student.outcome === "Incomplete") return "Incomplete";
  if (!source?.yearEndReady) return "Grading periods are still open or have yet to finish";
  return null;
}

export default function StudentYearEnd({ data, filters, yearId, sectionId, token, onSaved }) {
  const [selection, setSelection] = useState({});
  const [review, setReview] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const source = filters.years.find((year) => isSameId(yearId, year.school_year_id));
  const nextStart = Number(source?.year_label.slice(0, 4)) + 1;
  const nextYear = filters.years.find(
    (year) => !year.archived && year.year_label === `${nextStart}-${nextStart + 1}`,
  );
  const selected = Object.values(selection);
  const destinations = (student) =>
    nextYear
      ? getSectionOptions(filters.sections, nextYear.school_year_id, student.grade_number + 1)
      : [];
  const incomplete = selected.some(
    ({ student, outcome, section }) =>
      !outcome ||
      (outcome === "Promoted" && !destinations(student).some(({ id }) => isSameId(id, section))),
  );

  function setEntry(student, change) {
    setSelection((previous) => ({
      ...previous,
      [student.enrollment_id]: {
        ...previous[student.enrollment_id],
        ...change,
        student,
      },
    }));
  }

  function remove(student) {
    setSelection((previous) => {
      const next = { ...previous };
      delete next[student.enrollment_id];
      return next;
    });
  }

  async function confirm() {
    setPending(true);
    setError(null);
    try {
      const result = await api("/students/year-end", {
        token,
        method: "POST",
        body: {
          yearId,
          sectionId,
          nextYearId: nextYear?.school_year_id,
          entries: selected.map(({ student, outcome, section }) => ({
            enrollmentId: student.enrollment_id,
            outcome,
            destinationSectionId: section || undefined,
          })),
        },
      });
      setSelection({});
      setReview(false);
      onSaved(
        `Year-end actions saved for ${result.results.length} ${result.results.length === 1 ? "student" : "students"}.`,
      );
    } catch (err) {
      setError(err);
    } finally {
      setPending(false);
    }
  }

  if (!sectionId) return <p>Select the source section to review year-end outcomes.</p>;
  return (
    <div className="stack">
      {review ? (
        <section className="panel stack" aria-label="Year-end preview">
          <h2>Review year-end actions</h2>
          <ul className="stack">
            {selected.map(({ student, outcome, section }) => (
              <li key={student.enrollment_id} className="student-card">
                <strong>
                  {formatStudentName(student)} · {student.student_number}
                </strong>
                <span>
                  {outcome === "Promoted"
                    ? `Promote to Grade ${student.grade_number + 1} · ${destinations(student).find(({ id }) => isSameId(id, section))?.label ?? "Section unavailable"} · ${nextYear?.year_label ?? "Following school year"}`
                    : outcome === "Completed"
                      ? "Graduate from Grade 6"
                      : `Record ${outcome.toLowerCase()}`}
                </span>
              </li>
            ))}
          </ul>
          <ErrorMessage error={error} />
          <div className="actions">
            <button className="primary" disabled={pending || incomplete} onClick={confirm}>
              {pending ? "Saving…" : "Confirm year-end actions"}
            </button>
            <button className="back-button" disabled={pending} onClick={() => setReview(false)}>
              <ArrowLeft size={18} aria-hidden="true" /> Back to selection
            </button>
          </div>
        </section>
      ) : (
        <>
          {selected.length > 0 && (
            <div className="actions">
              <span>{selected.length} selected</span>
              <button
                className="primary"
                disabled={incomplete}
                onClick={() => {
                  setReview(true);
                  setError(null);
                }}
              >
                Review actions
              </button>
              <button onClick={() => setSelection({})}>Clear selection</button>
            </div>
          )}
          {data && (
            <div className="stack filter-results">
              {data.map((student) => {
                const entry = selection[student.enrollment_id];
                const reason = yearEndReason(student, source);
                const possible = destinations(student);
                const eligibleOutcome = student.grade_number === 6 ? "Completed" : "Promoted";
                return (
                  <article className="student-card" key={student.enrollment_id}>
                    <div className="stack">
                      <label className="actions">
                        <input
                          type="checkbox"
                          checked={Boolean(entry)}
                          disabled={
                            Boolean(reason) ||
                            (student.outcome === "Promoted" && possible.length === 0) ||
                            (!entry && selected.length >= 40)
                          }
                          onChange={(event) =>
                            event.target.checked
                              ? setEntry(student, {
                                  outcome: student.outcome ?? "",
                                  section: "",
                                })
                              : remove(student)
                          }
                        />
                        <strong>{formatStudentName(student)}</strong>
                      </label>
                      <span className="muted">
                        {student.student_number} · {student.grade_level}
                      </span>
                      {reason && <p className="muted">{reason}</p>}
                      {!reason && student.grade_number < 6 && !possible.length && (
                        <p className="muted">
                          {nextYear
                            ? "The next grade has no section offerings."
                            : "The following school year is unavailable."}
                        </p>
                      )}
                    </div>
                    {entry && (
                      <div className="stack">
                        {student.outcome ? (
                          <p>Recorded outcome · {student.outcome}</p>
                        ) : (
                          <Filter
                            label="Official annual outcome"
                            value={entry.outcome}
                            placeholder="Choose an outcome"
                            options={[eligibleOutcome, "Retained", "Incomplete"].map((outcome) => ({
                              id: outcome,
                              label: outcome,
                              disabled: outcome === "Promoted" && !possible.length,
                            }))}
                            onChange={(outcome) => setEntry(student, { outcome, section: "" })}
                          />
                        )}
                        {entry.outcome === "Promoted" && (
                          <Filter
                            label="Destination section"
                            value={entry.section}
                            options={possible}
                            placeholder="Choose a section"
                            onChange={(section) => setEntry(student, { section })}
                          />
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
