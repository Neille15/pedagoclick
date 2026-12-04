import { useState } from "react";
import Drawer from "../../components/Drawer.jsx";
import { ErrorMessage, Field } from "../../components/UiControls.jsx";
import { api } from "../../lib/httpClient.js";
import { roleNames } from "../../lib/roles.js";

export function AdminStatusBadge({ children, tone = "" }) {
  return <span className={`status-badge ${tone}`}>{children}</span>;
}

function SelectField({ label, name, rows, id, display }) {
  return (
    <Field label={label}>
      <select name={name} defaultValue="" required>
        <option value="" disabled>
          Choose {label.toLowerCase()}
        </option>
        {rows.map((row) => (
          <option key={row[id]} value={row[id]}>
            {display(row)}
          </option>
        ))}
      </select>
    </Field>
  );
}

export default function AdminAction({ selection, options, currentUser, token, onSaved, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [accountAction, setAccountAction] = useState("");
  const [editTermDates, setEditTermDates] = useState(false);
  const [remove, setRemove] = useState(false);
  const { type, row } = selection;
  const active = row?.account_status === "Active";
  const actionTitles = {
    "new-account": "Create an account",
    "new-school-year": "Add a school year",
    "current-school-year": "Set current school year",
  };
  const title =
    type === "account"
      ? row.full_name
      : type === "assignment"
        ? `${row.subject_name} · ${row.section_name}`
        : type === "period"
          ? `${row.term_name} · SY ${row.year_label}`
          : actionTitles[type];
  const submitLabel =
    type === "period"
      ? editTermDates
        ? "Save dates"
        : row.is_open
          ? "Confirm close"
          : "Confirm open"
      : type === "current-school-year"
        ? "Set as current"
        : remove
          ? "Confirm removal"
          : accountAction
            ? "Confirm change"
            : "Save";

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    let path;
    let method;
    let body;
    let message;
    if (type === "new-account") {
      path = "/admin/users";
      method = "POST";
      body = fields;
      message = "Account created.";
    } else if (type === "account" && accountAction === "password") {
      path = `/admin/users/${row.user_id}/password`;
      method = "PUT";
      body = fields;
      message = "Password reset.";
    } else if (type === "account" && accountAction === "status") {
      path = `/admin/users/${row.user_id}/status`;
      method = "PATCH";
      body = { reason: fields.reason, status: active ? "Locked" : "Active" };
      message = active ? "Account locked." : "Account activated.";
    } else if (type === "account" && accountAction === "role") {
      path = `/admin/users/${row.user_id}/role`;
      method = "PATCH";
      body = { role: fields.role, reason: fields.reason };
      message = "Account role updated.";
    } else if (type === "assignment") {
      path = `/admin/assignments/${row.assignment_id}${remove ? "" : "/teacher"}`;
      method = remove ? "DELETE" : "PATCH";
      body = remove ? undefined : fields;
      message = remove ? "Assignment removed." : "Teacher reassigned.";
    } else if (type === "period") {
      path = `/admin/terms/${row.grading_period_id}`;
      method = "PATCH";
      body = editTermDates
        ? { startDate: fields.startDate, endDate: fields.endDate }
        : { isOpen: !row.is_open };
      message = editTermDates ? "Grading dates saved." : "Grading period updated.";
    } else if (type === "new-school-year") {
      path = "/admin/school-years";
      method = "POST";
      body = { yearLabel: fields.yearLabel };
      message = "School year added with three closed terms.";
    } else if (type === "current-school-year") {
      path = `/admin/school-years/${row.school_year_id}/current`;
      method = "PATCH";
      message = `School year ${row.year_label} is now current.`;
    } else return;
    setBusy(true);
    setError(null);
    try {
      const result = await api(path, { token, method, body });
      onSaved(message, remove, result);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <Drawer title={title} busy={busy} onClose={onClose}>
      {(dismiss) => (
        <>
          {type === "account" && (
            <>
              <p className="muted">
                {row.username} · {roleNames[row.user_role] ?? row.user_role}
              </p>
              <AdminStatusBadge tone={active ? "success" : "attention"}>
                {row.account_status}
              </AdminStatusBadge>
              <div className="actions">
                {row.user_id !== currentUser && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setAccountAction("role");
                    }}
                  >
                    Change role
                  </button>
                )}
                {row.user_id !== currentUser && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setAccountAction("status");
                    }}
                  >
                    {active ? "Lock account" : "Activate account"}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setAccountAction("password");
                  }}
                >
                  Reset password
                </button>
              </div>
            </>
          )}
          {type === "assignment" && (
            <>
              <p className="muted">
                {row.grade_level} · SY {row.year_label} · {row.full_name}
              </p>
              <button
                type="button"
                aria-pressed={remove}
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setRemove((value) => !value);
                }}
              >
                {remove ? "Keep assignment" : "Remove assignment"}
              </button>
            </>
          )}
          {(type !== "account" || accountAction) && (
            <form key={`${accountAction}:${remove}`} className="stack" onSubmit={submit}>
              {type === "new-account" && (
                <>
                  <Field label="Username">
                    <input name="username" maxLength={50} required />
                  </Field>
                  <Field label="Full name">
                    <input name="fullName" maxLength={100} required />
                  </Field>
                  <Field label="Job title">
                    <input name="jobTitle" maxLength={100} required />
                  </Field>
                  <Field label="Role">
                    <select name="role">
                      <option value="SubjectTeacher">Subject teacher</option>
                      <option>Adviser</option>
                      <option>Admin</option>
                    </select>
                  </Field>
                </>
              )}
              {(type === "new-account" || accountAction === "password") && (
                <Field label={type === "new-account" ? "Initial password" : "New password"}>
                  <input
                    type="password"
                    name="password"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={72}
                    required
                  />
                </Field>
              )}
              {accountAction === "role" && (
                <Field label="New role">
                  <select name="role" required defaultValue="">
                    <option value="" disabled>
                      Choose a role
                    </option>
                    {Object.entries(roleNames)
                      .filter(([role]) => role !== row.user_role)
                      .map(([role, name]) => (
                        <option key={role} value={role}>
                          {name}
                        </option>
                      ))}
                  </select>
                </Field>
              )}
              {["status", "role"].includes(accountAction) && (
                <Field label="Reason">
                  <input name="reason" maxLength={250} required />
                </Field>
              )}
              {accountAction === "role" && (
                <p className="muted">
                  The account holder will need to sign in again after the role changes.
                </p>
              )}
              {type === "new-school-year" && (
                <>
                  <Field label="School year">
                    <input
                      name="yearLabel"
                      placeholder="2027-2028"
                      pattern="[0-9]{4}-[0-9]{4}"
                      maxLength={9}
                      required
                    />
                  </Field>
                  <p className="muted">
                    Term 1, Term 2 and Term 3 will be created in the Closed archive. Set their dates
                    or open them there.
                  </p>
                </>
              )}
              {type === "current-school-year" && (
                <p>
                  Set SY {row.year_label} as current? Teaching assignments will switch to this
                  school year.
                </p>
              )}
              {type === "assignment" &&
                (remove ? (
                  <p className="notice">Confirm removal of this teaching assignment.</p>
                ) : (
                  <SelectField
                    label="New teacher"
                    name="teacherId"
                    id="user_id"
                    display={(teacher) => teacher.full_name}
                    rows={options.teachers.filter(
                      (teacher) => teacher.user_id !== row.teacher_user_id,
                    )}
                  />
                ))}
              {type === "period" && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={editTermDates}
                    onClick={() => {
                      setError(null);
                      setEditTermDates((value) => !value);
                    }}
                  >
                    {editTermDates ? "Back to term status" : "Edit dates"}
                  </button>
                  {editTermDates ? (
                    <div className="form-grid">
                      <Field label="Start date">
                        <input
                          type="date"
                          name="startDate"
                          defaultValue={row.start_date ?? ""}
                          required
                        />
                      </Field>
                      <Field label="End date">
                        <input
                          type="date"
                          name="endDate"
                          defaultValue={row.end_date ?? ""}
                          required
                        />
                      </Field>
                    </div>
                  ) : (
                    <p className="notice">
                      {row.is_open
                        ? "Closing this period makes its gradebooks read-only and moves it to the Closed archive."
                        : "Opening this period enables score entry for assigned teachers."}
                    </p>
                  )}
                </>
              )}
              <ErrorMessage error={error} />
              <div className="dialog-actions">
                <button type="button" disabled={busy} onClick={dismiss}>
                  Cancel
                </button>
                <button className="primary" disabled={busy}>
                  {busy ? "Saving…" : submitLabel}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </Drawer>
  );
}
