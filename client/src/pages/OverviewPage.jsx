import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, BookOpen, Calendar, ClipboardList, GraduationCap, Users } from "lucide-react";
import { Feedback } from "../components/UiControls.jsx";
import { getAttentionGroups, missingGradebookPath } from "../features/overview/attention.js";
import NeedsAttention from "../features/overview/NeedsAttention.jsx";

function Stat({ label, value, to, Icon, detail }) {
  return (
    <Link className="overview-stat" to={to}>
      <span className="overview-icon">
        <Icon size={20} aria-hidden="true" />
      </span>
      <span>
        <span className="muted">{label}</span>
        <strong>{value}</strong>
        {detail && <small>{detail}</small>}
      </span>
      <ArrowRight size={17} aria-hidden="true" />
    </Link>
  );
}

function TeachingOverview({ data, user }) {
  const [picked, setPicked] = useState(null);
  const period = data.periods.find((period) => period.id === data.periodId);
  const year = data.years.find((row) => row.id === data.yearId);
  const classes = data.classes.map((row) => ({
    ...row,
    entered: row.assessments.reduce((sum, item) => sum + item.entered, 0),
    total: row.assessments.reduce((sum, item) => sum + item.total, 0),
  }));
  const selected = classes.find((row) => row.id === picked) ?? classes[0];
  const entered = classes.reduce((sum, row) => sum + row.entered, 0);
  const total = classes.reduce((sum, row) => sum + row.total, 0);
  const groups = getAttentionGroups(classes);
  const next = groups
    .flatMap((group) => group.entries.slice(0, 1))
    .sort((a, b) => b.missing - a.missing || a.id - b.id)[0];
  const gradebook = next ? missingGradebookPath(next, data) : "/classes";

  return (
    <div className="stack filter-results">
      <header className="overview-hero">
        <div>
          {period && (
            <p>
              {year?.label} · {period.label} · {period.open ? "Open for grading" : "Grading closed"}
            </p>
          )}
          <h1>Hello, {user.full_name}</h1>
          <p>
            {!classes.length
              ? "Your assigned classes will appear here."
              : !period?.open
                ? "Review score entry for the selected period."
                : next
                  ? `You have ${total - entered} scores to enter in this period.`
                  : "Your grading progress for this period."}
          </p>
          <Link className="button" to={gradebook}>
            {next && period.open ? "Resume grading" : "Review gradebook"} <ArrowRight size={16} />
          </Link>
        </div>
        {total > 0 && (
          <div className="overview-progress">
            <strong>{Math.round((entered / total) * 100)}%</strong>
            <span>scores entered</span>
          </div>
        )}
      </header>
      <div className="overview-stats">
        <Stat label="Assigned classes" value={classes.length} to="/classes" Icon={GraduationCap} />
        <Stat label="Scores to enter" value={total - entered} to={gradebook} Icon={ClipboardList} />
        <Stat
          label="Assessments"
          value={classes.reduce((count, row) => count + row.assessments.length, 0)}
          to={gradebook}
          Icon={BookOpen}
        />
      </div>
      {user.user_role === "Adviser" && (
        <div className="actions">
          <Link className="button" to="/advisory-dashboard">
            Advisory Dashboard
          </Link>
          <Link className="button" to="/reports">
            Advisory report cards
          </Link>
        </div>
      )}
      <div className="overview-board">
        <NeedsAttention data={data} groups={groups} />
        <section className="panel stack">
          <h2>Grading progress</h2>
          {classes.length ? (
            <>
              {classes.map((row) => {
                const percent = row.total ? Math.round((row.entered / row.total) * 100) : 0;
                return (
                  <button
                    type="button"
                    className="overview-track"
                    key={row.id}
                    aria-pressed={selected?.id === row.id}
                    onClick={() => setPicked(row.id)}
                  >
                    <span>
                      {row.section} · {row.subject}
                    </span>
                    <progress max="100" value={percent} aria-hidden="true" />
                    <strong>{row.total ? `${percent}%` : "No assessments"}</strong>
                  </button>
                );
              })}
              <p className="muted" role="status">
                {selected.section} · {selected.entered} of {selected.total} scores entered
              </p>
            </>
          ) : (
            <p className="muted">No assigned classes for this school year.</p>
          )}
        </section>
      </div>
    </div>
  );
}

function AdminOverview({ data }) {
  const year = data.years.find((row) => row.id === data.yearId);
  const periods = data.periods.filter((row) => row.yearId === data.yearId);
  const assignments = year ? `/admin?tab=assignments&yearId=${year.id}` : "/admin?tab=assignments";
  return (
    <div className="stack filter-results">
      <header className="overview-hero">
        <div>
          {year && <p>School year {year.label}</p>}
          <h1>School administration</h1>
          <p>Manage staff access, assignments, and grading periods.</p>
          <Link className="button" to="/admin?tab=periods">
            Review grading periods <ArrowRight size={16} />
          </Link>
        </div>
      </header>
      <div className="overview-stats">
        <Stat
          label="Active accounts"
          value={data.activeAccounts}
          detail={`${data.lockedAccounts} locked`}
          to="/admin?tab=accounts"
          Icon={Users}
        />
        <Stat
          label="Teaching assignments"
          value={data.assignments}
          to={assignments}
          Icon={GraduationCap}
        />
        <Stat
          label="Open grading periods"
          value={periods.filter((row) => row.open).length}
          to="/admin?tab=periods"
          Icon={Calendar}
        />
      </div>
      <div className="overview-board">
        <section className="panel stack">
          <h2>Grading periods</h2>
          {periods.length ? (
            <ul className="overview-queue">
              {periods.map((row) => (
                <li key={row.id}>
                  <Link to={`/admin?tab=periods&term=${row.id}`}>
                    <strong>{row.label}</strong>
                    <span className={`status-badge${row.open ? " success" : ""}`}>
                      {row.open ? "Open" : "Closed"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No grading periods for this school year.</p>
          )}
        </section>
        <section className="panel stack">
          <h2>Recent administrative activity</h2>
          {data.activity.length ? (
            <ul className="audit-preview">
              {data.activity.map((row) => (
                <li key={row.audit_id}>
                  <strong>
                    {row.action} · {row.target}
                  </strong>
                  <p className="muted">
                    {row.username} ·{" "}
                    {new Date(row.created_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No administrative changes recorded.</p>
          )}
          <Link to="/admin?tab=audit">View audit log</Link>
        </section>
      </div>
    </div>
  );
}

export default function OverviewPage({ state, user, onRetry }) {
  return state.data ? (
    user.user_role === "Admin" ? (
      <AdminOverview data={state.data} />
    ) : (
      <TeachingOverview data={state.data} user={user} />
    )
  ) : (
    <section className="panel stack">
      <h1>Overview</h1>
      <Feedback state={state} />
      {state.error && <button onClick={onRetry}>Reset overview filters and retry</button>}
    </section>
  );
}
