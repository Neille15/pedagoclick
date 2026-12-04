import { BarChart3, ClipboardCheck, Clock } from "lucide-react";
import { count, dateTime, ratio, sumChartRows } from "../lib/dashboardMetrics.js";

export function DashboardHeader({ title, description, snapshot }) {
  return (
    <header className="analytics-heading">
      <div className="analytics-intro">
        <span className="analytics-icon">
          <BarChart3 size={24} aria-hidden="true" />
        </span>
        <div>
          <h1>{title}</h1>
          <p className="muted">{description}</p>
        </div>
      </div>
      {snapshot && (
        <div className="analytics-source" role="status">
          <span className={`status-badge${snapshot.stale ? " attention" : ""}`}>
            {snapshot.stale ? "Stale snapshot" : "Published snapshot"}
          </span>
          <time className="muted" dateTime={snapshot.refreshedAt}>
            {dateTime.format(new Date(snapshot.refreshedAt))} Manila time
          </time>
        </div>
      )}
    </header>
  );
}

export function DashboardFilters({ onReset, disabled, actions, children }) {
  return (
    <section className="panel stack" aria-labelledby="analytics-filters">
      <div className="section-actions">
        <h2 id="analytics-filters">Academic filters</h2>
        <div className="actions">
          {actions}
          <button type="button" disabled={disabled} onClick={onReset}>
            Reset filters
          </button>
        </div>
      </div>
      {children}
    </section>
  );
}

export function DashboardMetric({ label, value, detail, icon: Icon, tone = "" }) {
  return (
    <article className="panel analytics-metric" data-tone={tone}>
      <div>
        <span className="analytics-icon">
          <Icon size={17} aria-hidden="true" />
        </span>
        <h2>{label}</h2>
      </div>
      <strong>{value}</strong>
      <p className="muted">{detail}</p>
    </article>
  );
}

export function DashboardMetrics({ scores, children }) {
  const { value, total } = sumChartRows(scores);
  const missing = total - value;
  return (
    <section className="analytics-metrics" aria-label="Results at a glance">
      <DashboardMetric
        label="Score-entry completion"
        value={ratio(value, total)}
        detail={
          total
            ? `${count.format(value)} of ${count.format(total)} scores entered`
            : "No eligible assessment opportunities"
        }
        icon={ClipboardCheck}
      />
      <DashboardMetric
        label="Missing scores"
        value={total ? count.format(missing) : "—"}
        detail={
          total
            ? `${ratio(missing, total)} of assessment opportunities`
            : "No eligible assessment opportunities"
        }
        icon={Clock}
        tone="attention"
      />
      {children}
    </section>
  );
}
