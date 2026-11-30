import { useState } from "react";
import { api, useApi } from "./api.js";
import { ErrorMessage, Feedback, Field } from "./ui.jsx";

const tabs = ["Accounts", "Assignments", "Grading periods", "Audit log"];

function AccountControls({ account, currentId, mutate, busy }) {
  const [action, setAction] = useState("");
  const active = account.account_status === "Active";

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const value = new FormData(form);
    const prefix = `/admin/users/${account.user_id}`;
    const ok = action === "password"
      ? await mutate(`${prefix}/password`, "PUT", { password: value.get("password") }, "Password reset. Existing sessions expired.")
      : await mutate(`${prefix}/status`, "PATCH", {
        status: active ? "Locked" : "Active", reason: value.get("reason"),
      }, active ? "Account locked." : "Account activated.");
    if (ok) { form.reset(); setAction(""); }
  }

  return (
    <li className="student-card">
      <div className="stack">
        <div><strong>{account.full_name}</strong>
          <p className="muted">{account.username} · {account.user_role} · {account.account_status}</p></div>
        <div className="actions">
          {account.user_id !== currentId && <button onClick={() => setAction(action === "status" ? "" : "status")}>
            {active ? "Lock account" : "Activate account"}
          </button>}
          <button onClick={() => setAction(action === "password" ? "" : "password")}>Reset password</button>
        </div>
        {action && (
          <form className="form-grid" onSubmit={submit}>
            {action === "password" ? <Field label="New password">
              <input type="password" name="password" autoComplete="new-password" minLength={12} maxLength={72} required />
            </Field> : <Field label="Reason">
              <input name="reason" maxLength={250} required />
            </Field>}
            <button className="primary" disabled={busy}>Confirm {action === "password" ? "reset" : "status change"}</button>
          </form>
        )}
      </div>
    </li>
  );
}

function Accounts({ users, user, mutate, busy }) {
  async function create(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    if (await mutate("/admin/users", "POST", body, "Account created.")) form.reset();
  }

  return (
    <>
      <h2>Staff accounts</h2>
      <details className="panel">
        <summary>Create an account</summary>
        <form className="form-grid mt-4" onSubmit={create}>
          <Field label="Username"><input name="username" maxLength={50} required /></Field>
          <Field label="Full name"><input name="fullName" maxLength={100} required /></Field>
          <Field label="Job title"><input name="jobTitle" maxLength={100} required /></Field>
          <Field label="Role"><select name="role">
            <option value="SubjectTeacher">Subject teacher</option><option>Adviser</option><option>Admin</option>
          </select></Field>
          <Field label="Initial password"><input type="password" name="password" autoComplete="new-password"
            minLength={12} maxLength={72} required /></Field>
          <button className="primary" disabled={busy}>Create account</button>
        </form>
      </details>
      <Feedback state={users} />
      <ul className="stack">
        {users.data?.map((account) => <AccountControls key={account.user_id} account={account}
          currentId={user.user_id} mutate={mutate} busy={busy} />)}
      </ul>
    </>
  );
}

function SelectField({ label, name, rows, id, display }) {
  return <Field label={label}><select name={name} defaultValue="" required>
    <option value="" disabled>Choose {label.toLowerCase()}</option>
    {rows.map((row) => <option key={row[id]} value={row[id]}>{display(row)}</option>)}
  </select></Field>;
}

function Assignments({ options, assignments, mutate, busy }) {
  async function create(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    if (await mutate("/admin/assignments", "POST", body, "Assignment created.")) form.reset();
  }

  return (
    <>
      <h2>Teaching assignments</h2>
      <Feedback state={options} />
      {options.data && <form className="form-grid" onSubmit={create}>
        <SelectField label="Teacher" name="teacherId" rows={options.data.teachers} id="user_id" display={(x) => x.full_name} />
        <SelectField label="Section" name="sectionId" rows={options.data.sections} id="section_id"
          display={(x) => `${x.grade_level} · ${x.section_name}`} />
        <SelectField label="Subject" name="subjectId" rows={options.data.subjects} id="subject_id" display={(x) => x.subject_name} />
        <SelectField label="School year" name="yearId" rows={options.data.years} id="school_year_id" display={(x) => x.year_label} />
        <button className="primary" disabled={busy}>Save assignment</button>
      </form>}
      <Feedback state={assignments} />
      {assignments.data?.length === 0 && <p>No assignments yet.</p>}
      <ul className="stack">{assignments.data?.map((row) => (
        <li className="student-card" key={row.assignment_id}>
          <div><strong>{row.subject_name} · {row.section_name}</strong>
            <p className="muted">{row.full_name} · SY {row.year_label} · {row.teacher_status}</p></div>
          {options.data && <form className="actions" onSubmit={(event) => {
            event.preventDefault();
            const teacherId = new FormData(event.currentTarget).get("teacherId");
            void mutate(`/admin/assignments/${row.assignment_id}/teacher`, "PATCH", { teacherId }, "Teacher reassigned.");
          }}>
            <SelectField label="New teacher" name="teacherId" id="user_id" display={(teacher) => teacher.full_name}
              rows={options.data.teachers.filter((teacher) => teacher.user_id !== row.teacher_user_id)} />
            <button disabled={busy}>Reassign</button>
          </form>}
          <button disabled={busy} onClick={() => {
            if (window.confirm("Remove this teaching assignment?")) {
              void mutate(`/admin/assignments/${row.assignment_id}`, "DELETE", undefined, "Assignment removed.");
            }
          }}>Remove</button>
        </li>
      ))}</ul>
    </>
  );
}

function Terms({ options, mutate, busy }) {
  return (
    <>
      <h2>Grading periods</h2>
      <Feedback state={options} />
      <ul className="stack">{options.data?.terms.map((term) => (
        <li className="student-card" key={term.grading_period_id}>
          <div><strong>{term.term_name} · SY {term.year_label}</strong><p>{term.is_open ? "Open" : "Closed"}</p></div>
          <button disabled={busy} onClick={() => {
            void mutate(`/admin/terms/${term.grading_period_id}`, "PATCH", { isOpen: !term.is_open }, "Grading period updated.");
          }}>{term.is_open ? "Close term" : "Open term"}</button>
        </li>
      ))}</ul>
    </>
  );
}

function Audit({ audit }) {
  return (
    <>
      <h2>Recent score changes</h2>
      <Feedback state={audit} />
      {audit.data && <>
        {audit.data.scores.length === 0 && <p>No score changes recorded yet.</p>}
        <ul className="stack">{audit.data.scores.map((entry) => (
          <li className="student-card" key={entry.audit_id}>
            <div><strong>{entry.item_name} · {entry.student_number}</strong>
              <p>{entry.old_score ?? "Blank"} → {entry.new_score} · {entry.username}</p>
              <small>{new Date(entry.created_at).toLocaleString()}</small></div>
          </li>
        ))}</ul>
        <h2>Recent account and class changes</h2>
        {audit.data.administration.length === 0 && <p>No administrative changes recorded yet.</p>}
        <ul className="stack">{audit.data.administration.map((entry) => (
          <li className="student-card" key={entry.audit_id}>
            <div><strong>{entry.action} · {entry.target}</strong><p>{entry.username} · {new Date(entry.created_at).toLocaleString()}</p>
              {entry.details.reason && <p className="muted">{entry.details.reason}</p>}</div>
          </li>
        ))}</ul>
      </>}
    </>
  );
}

export default function Admin({ token, user }) {
  const [tab, setTab] = useState(tabs[0]);
  const [revision, setRevision] = useState(0);
  const [feedback, setFeedback] = useState(null);
  const [busy, setBusy] = useState(false);
  const users = useApi(tab === "Accounts" ? "/admin/users" : null, token, revision);
  const options = useApi(["Assignments", "Grading periods"].includes(tab) ? "/admin/options" : null, token, revision);
  const assignments = useApi(tab === "Assignments" ? "/admin/assignments" : null, token, revision);
  const audit = useApi(tab === "Audit log" ? "/admin/audit" : null, token, revision);

  async function mutate(path, method, body, message) {
    setBusy(true);
    setFeedback(null);
    try {
      await api(path, { token, method, body });
      setFeedback({ message });
      setRevision((value) => value + 1);
      return true;
    } catch (error) {
      setFeedback({ error });
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel stack">
      <h1>Admin tools</h1>
      <nav className="actions" aria-label="Admin sections">
        {tabs.map((name) => <button key={name} aria-pressed={tab === name} disabled={busy}
          onClick={() => { setTab(name); setFeedback(null); }}>{name}</button>)}
      </nav>
      <ErrorMessage error={feedback?.error} />
      {feedback?.message && <p className="notice" role="status">{feedback.message}</p>}
      {tab === "Accounts" && <Accounts users={users} user={user} mutate={mutate} busy={busy} />}
      {tab === "Assignments" && <Assignments options={options} assignments={assignments} mutate={mutate} busy={busy} />}
      {tab === "Grading periods" && <Terms options={options} mutate={mutate} busy={busy} />}
      {tab === "Audit log" && <Audit audit={audit} />}
    </section>
  );
}
