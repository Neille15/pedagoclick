import { useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { ErrorMessage, Field } from "../../components/UiControls.jsx";
import { api } from "../../lib/httpClient.js";

export default function AssessmentForm({ assignmentId, termId, token, onCreated }) {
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
        token,
        method: "POST",
        body: {
          termId,
          name: values.get("name"),
          component,
          examPart: values.get("examPart"),
          maxScore: Number(values.get("maxScore")),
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
    <details className="panel assessment-disclosure">
      <summary>
        <span>
          <Plus size={18} aria-hidden="true" />
          Add an assessment
        </span>
        <ChevronDown className="assessment-chevron" size={18} aria-hidden="true" />
      </summary>
      <form className="form-grid mt-4" onSubmit={submit}>
        <Field label="Assessment name">
          <input name="name" maxLength={60} required />
        </Field>
        <Field label="Component">
          <select value={component} onChange={(event) => setComponent(event.target.value)}>
            <option value="WW">Written or oral work</option>
            <option value="PT">Performance task</option>
            <option value="EX">Examination</option>
          </select>
        </Field>
        {component === "EX" && (
          <Field label="Exam part">
            <select name="examPart">
              <option value="ST1">Summative test 1</option>
              <option value="ST2">Summative test 2</option>
              <option value="TE">Term examination</option>
            </select>
          </Field>
        )}
        <Field label="Maximum score">
          <input type="number" name="maxScore" min="1" max="9999" required />
        </Field>
        <button className="primary" disabled={pending}>
          Add assessment
        </button>
        <ErrorMessage error={error} />
      </form>
    </details>
  );
}
