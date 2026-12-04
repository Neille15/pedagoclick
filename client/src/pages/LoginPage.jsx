import { useState } from "react";
import { ArrowRight, BookOpen, ClipboardCheck } from "lucide-react";
import Appearance from "../components/Appearance.jsx";
import { api } from "../lib/httpClient.js";
import { ErrorMessage, Field } from "../components/UiControls.jsx";

export default function LoginPage({ onLogin, message }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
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

  return <div className="login-page">
    <header className="login-header">
      <div className="shell workspace-topbar">
        <div className="brand">
          <span className="workspace-logo"><BookOpen size={21} aria-hidden="true" /></span>
          <span>Pedago<span className="brand-accent">click</span></span>
        </div>
        <Appearance />
      </div>
    </header>
    <main className="shell login-layout">
      <div className="login-intro">
        <div>
          <p className="login-eyebrow">School workspace</p>
          <p className="login-tagline">Class records in one place.</p>
          <p className="login-description">Manage grades, review learner progress, and keep grading periods on track.</p>
        </div>
        <div className="login-illustration" aria-hidden="true">
          <span className="login-record"><ClipboardCheck size={82} strokeWidth={1.5} /></span>
        </div>
      </div>
      <section className="panel login-panel" aria-labelledby="sign-in-title">
        <h1 id="sign-in-title">Sign in to Pedagoclick</h1>
        <p className="muted">Use your school account to open your workspace.</p>
        {message && <p className="notice mt-4" role="status">{message}</p>}
        <form onSubmit={submit} className="login-form">
          <Field label="Username">
            <input required autoComplete="username" autoCapitalize="none" spellCheck={false}
              value={username} onChange={(event) => setUsername(event.target.value)} />
          </Field>
          <div className="field">
            <label className="mb-1 block" htmlFor="login-password">Password</label>
            <div className="flex gap-2">
              <input id="login-password" required type={passwordVisible ? "text" : "password"}
                autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
              <button type="button" className="min-w-16 shrink-0" aria-controls="login-password"
                aria-label={passwordVisible ? "Hide password" : "Show password"}
                onClick={() => setPasswordVisible((visible) => !visible)}>
                {passwordVisible ? "Hide" : "Show"}
              </button>
            </div>
          </div>
          <ErrorMessage error={error} />
          <button type="submit" className="primary justify-between" disabled={pending}>
            {pending ? "Signing in…" : "Sign in"} <ArrowRight size={18} aria-hidden="true" />
          </button>
        </form>
      </section>
    </main>
  </div>;
}
