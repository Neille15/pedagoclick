import { useState } from "react";
import { api } from "./api.js";
import { ErrorMessage, Field } from "./ui.jsx";

export default function Login({ onLogin }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);

  async function submit(event) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const result = await api("/auth/login", { method: "POST", body: { username, password } });
      setPassword("");
      onLogin(result.token);
    } catch (err) {
      setError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="login panel">
      <h1>Sign in to Pedagoclick</h1>
      <form onSubmit={submit} className="stack">
        <Field label="Username">
          <input required autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} />
        </Field>
        <Field label="Password">
          <input required type="password" autoComplete="current-password" value={password}
            onChange={(event) => setPassword(event.target.value)} />
        </Field>
        <ErrorMessage error={error} />
        <button className="primary" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
      </form>
    </section>
  );
}
