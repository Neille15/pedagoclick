import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, useApi } from "./api.js";
import { ErrorMessage, Feedback, Field, Pagination } from "./ui.jsx";

export function Classes({ token }) {
  const classes = useApi("/my-classes", token);
  return (
    <section className="stack">
      <h1>My classes</h1>
      <Feedback state={classes} />
      {classes.data?.length === 0 && <p>You have no class assignments yet.</p>}
      <div className="card-grid">
        {classes.data?.map((item) => (
          <Link className="panel class-card" key={item.assignment_id} to={`/classes/${item.assignment_id}`}>
            <h2>{item.subject_name}</h2>
            <p>{item.grade_level} · {item.section_name}</p>
            <p className="muted">SY {item.year_label}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}

function ScoreRow({ student, item, score, open, assignmentId, token }) {
  const [value, setValue] = useState(score ?? "");
  const [status, setStatus] = useState("");
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setStatus("");
    try {
      const result = await api("/grades", {
        token, method: "PUT",
        body: { assignmentId, itemId: item.item_id, studentNumber: student.student_number, score: Number(value) },
      });
      setValue(result.score);
      setStatus("Saved");
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="student-card score-row" onSubmit={save}>
      <div><strong>{student.first_name} {student.last_name}</strong>
        <p className="muted">{student.student_number}</p></div>
      <Field label={`Score out of ${item.max_score}`}>
        <input type="number" inputMode="decimal" step="0.01" min="0" max={item.max_score}
          required disabled={!open || saving} value={value}
          onChange={(event) => { setValue(event.target.value); setStatus(""); }} />
      </Field>
      <button className="primary" disabled={!open || saving || value === ""}>
        {saving ? "Saving…" : "Save"}
      </button>
      {status && <span role="status">{status}</span>}
      <ErrorMessage error={error} />
    </form>
  );
}

function AssessmentForm({ assignmentId, termId, token, onCreated }) {
  const [component, setComponent] = useState("WW");
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setPending(true);
    setError(null);
    try {
      await api(`/my-classes/${assignmentId}/assessments`, {
        token, method: "POST",
        body: {
          termId, name: values.get("name"), component,
          examPart: values.get("examPart"), maxScore: Number(values.get("maxScore")),
        },
      });
      form.reset();
      setComponent("WW");
      onCreated();
    } catch (err) {
      setError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <details className="panel">
      <summary>Add an assessment</summary>
      <form className="form-grid mt-4" onSubmit={submit}>
        <Field label="Assessment name"><input name="name" maxLength={60} required /></Field>
        <Field label="Component">
          <select value={component} onChange={(event) => setComponent(event.target.value)}>
            <option value="WW">Written or oral work</option><option value="PT">Performance task</option>
            <option value="EX">Examination</option>
          </select>
        </Field>
        {component === "EX" && <Field label="Exam part">
          <select name="examPart"><option value="ST1">Summative test 1</option>
            <option value="ST2">Summative test 2</option><option value="TE">Term examination</option></select>
        </Field>}
        <Field label="Maximum score"><input type="number" name="maxScore" min="1" max="9999" required /></Field>
        <button className="primary" disabled={pending}>Add assessment</button>
        <ErrorMessage error={error} />
      </form>
    </details>
  );
}

function GradebookContent({ token, assignmentId }) {
  const [selectedTerm, setSelectedTerm] = useState("");
  const [selectedItem, setSelectedItem] = useState("");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);

  const terms = useApi(`/my-classes/${assignmentId}/terms`, token);
  const termId = selectedTerm || terms.data?.[0]?.grading_period_id;
  const book = useApi(termId ? `/my-classes/${assignmentId}/grades?termId=${termId}&page=${page}` : null, token, revision);
  const item = book.data?.items.find((row) => String(row.item_id) === selectedItem) ?? book.data?.items[0];
  const currentScores = new Map(
    book.data?.scores.filter((score) => score.item_id === item?.item_id)
      .map((score) => [score.student_number, score.score]),
  );

  return (
    <section className="stack">
      <Link to="/classes">← My classes</Link>
      <h1>Grade entry</h1>
      <Feedback state={terms} />
      {terms.data?.length === 0 && <p>No grading periods are configured for this class.</p>}
      {terms.data?.length > 0 && <Field label="Grading period">
        <select value={termId ?? ""} onChange={(event) => {
          setSelectedTerm(event.target.value); setSelectedItem(""); setPage(1);
        }}>
          {terms.data.map((term) => <option key={term.grading_period_id} value={term.grading_period_id}>
            {term.term_name} · {term.is_open ? "Open" : "Closed"}
          </option>)}
        </select>
      </Field>}
      <Feedback state={book} />
      {book.data && <>
        {!book.data.term.is_open && <p className="notice">This term is closed. Scores are read-only.</p>}
        {book.data.term.is_open && <AssessmentForm token={token} assignmentId={assignmentId}
          termId={termId} onCreated={() => setRevision((value) => value + 1)} />}
        {!item ? <p>No assessments have been added for this term.</p> : <>
          <Field label="Assessment">
            <select value={item.item_id} onChange={(event) => setSelectedItem(event.target.value)}>
              {book.data.items.map((row) => <option key={row.item_id} value={row.item_id}>
                {row.item_name} · {row.component_code} · {row.max_score} points
              </option>)}
            </select>
          </Field>
          {book.data.students.length === 0 && <p>No enrolled students on this page.</p>}
          {book.data.students.map((student) => (
            <ScoreRow key={`${item.item_id}-${student.student_number}`} student={student} item={item}
              score={currentScores.get(student.student_number)} open={book.data.term.is_open}
              assignmentId={assignmentId} token={token} />
          ))}
          <Pagination page={page} hasNext={page * book.data.limit < book.data.total} onChange={setPage} />
        </>}
      </>}
    </section>
  );
}

export function Gradebook({ token }) {
  const { assignmentId } = useParams();
  return <GradebookContent key={assignmentId} assignmentId={assignmentId} token={token} />;
}
