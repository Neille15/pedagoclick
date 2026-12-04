import { useState } from "react";
import Drawer from "../../components/Drawer.jsx";
import { ErrorMessage, Field } from "../../components/UiControls.jsx";
import { savePreparedGrade } from "../../lib/offlineGrades.js";
import { api } from "../../lib/httpClient.js";

export default function ScoreEditor({
  student,
  item,
  score,
  descriptive,
  open,
  assignmentId,
  termId,
  revision,
  token,
  onClose,
  onSaved,
}) {
  const [value, setValue] = useState(score ?? "");
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const canEdit = open && !student.participation_closed;

  async function save(event) {
    event.preventDefault();
    if (!canEdit || saving || value === "") return;
    setSaving(true);
    setError(null);
    try {
      const result = await savePreparedGrade(api, token, {
        assignmentId,
        itemId: item.item_id,
        studentNumber: student.student_number,
        ...(descriptive ? { level: value } : { score: Number(value) }),
      }, { termId, revision });
      onSaved(result);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  return (
    <Drawer title={`${student.first_name} ${student.last_name}`} onClose={onClose} busy={saving}>
      {(dismiss) => (
        <>
          <p className="muted">
            {student.student_number} · {item.item_name}
          </p>
          {canEdit ? (
            <form className="stack" onSubmit={save}>
              {descriptive ? (
                <Field label="Observation level">
                  <select
                    autoFocus
                    required
                    disabled={saving}
                    value={value}
                    onChange={(event) => setValue(event.target.value)}
                  >
                    <option value="">Select a level</option>
                    {["A", "B", "C", "D", "E"].map((level) => (
                      <option key={level}>{level}</option>
                    ))}
                  </select>
                </Field>
              ) : (
                <Field label={`Score out of ${item.max_score}`}>
                  <input
                    autoFocus
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    max={item.max_score}
                    required
                    disabled={saving}
                    value={value}
                    onChange={(event) => setValue(event.target.value)}
                  />
                </Field>
              )}
              <ErrorMessage error={error} />
              <div className="dialog-actions">
                <button type="button" disabled={saving} onClick={dismiss}>
                  Cancel
                </button>
                <button className="primary" disabled={saving || value === ""}>
                  {saving ? "Saving…" : "Save score"}
                </button>
              </div>
            </form>
          ) : (
            <div className="stack">
              <p>
                {student.participation_closed
                  ? "Participation ended"
                  : "This grading period is closed"}
                . Read-only.
              </p>
              <p>
                <strong>{descriptive ? "Observation" : "Recorded score"}:</strong>{" "}
                {score ?? "Missing"}
              </p>
            </div>
          )}
        </>
      )}
    </Drawer>
  );
}
