import { useState } from "react";
import { FileText } from "lucide-react";
import { useApi } from "../hooks/useApi.js";
import { Feedback, Filter } from "../components/UiControls.jsx";
import { useAcademicParams } from "../hooks/useAcademicParams.js";
import DashboardChart from "../components/DashboardChart.jsx";
import {
  DashboardFilters,
  DashboardHeader,
  DashboardMetric,
  DashboardMetrics,
} from "../components/DashboardLayout.jsx";
import { componentNames, count, sumChartRows } from "../lib/dashboardMetrics.js";

const clearFilters = { yearId: null, periodId: null, sectionId: null, subject: null };

function emptyMessage(data, selectedSubject) {
  if (!data.periodId) return "This school year has no configured grading periods.";
  if (!data.hasLearners) return "No learners are enrolled in the selected sections.";
  if (!data.hasCurriculum) return "No reporting subjects are configured for the selected sections.";
  return selectedSubject
    ? "No learner results are pending for this subject."
    : "All expected learner results are available.";
}

function advisoryScoreRows(scoreCharts, subject) {
  if (!scoreCharts?.refreshedAt) return { completion: [], missing: [] };

  const selected = scoreCharts.completion.filter(
    (row) => !subject || row.reporting_area === subject,
  );
  const completion = selected.map((row) => ({
    key: `${row.section_id}-${row.reporting_area}`,
    label: `${row.grade} ${row.section} · ${row.reporting_area}`,
    value: row.encoded,
    total: row.eligible,
  }));
  const components = new Map();
  for (const row of scoreCharts.components) {
    if (subject && row.reporting_area !== subject) continue;
    const previous = components.get(row.component);
    components.set(row.component, {
      key: row.component,
      label: componentNames[row.component] ?? row.component,
      value: (previous?.value ?? 0) + row.missing,
      total: (previous?.total ?? 0) + row.eligible,
    });
  }
  const missing = [...components.values()].sort(
    (a, b) => b.value - a.value || a.label.localeCompare(b.label),
  );

  return { completion, missing };
}

export default function AdvisoryDashboardPage({ token }) {
  const { params, update } = useAcademicParams();
  const [revision, setRevision] = useState(0);
  const [pendingAttempt, setPendingAttempt] = useState(0);
  const filters = new URLSearchParams();
  for (const name of ["yearId", "periodId", "sectionId"]) {
    if (params.has(name)) filters.set(name, params.get(name));
  }
  const state = useApi(`/analytics/advisory?view=summary&${filters}`, token, revision);
  const { data, previousData, loading, error } = state;
  const options = data ?? previousData;
  const yearId = options?.yearId;
  const periodId = options?.periodId;
  const subjects = options?.subjects ?? [];
  const selectedSubject = subjects.find((subject) => subject === params.get("subject")) ?? "";
  const canLoadPending = data?.periodId && data.hasLearners && data.hasCurriculum;
  const pendingFilters = new URLSearchParams(filters);
  if (canLoadPending) {
    pendingFilters.set("yearId", data.yearId);
    pendingFilters.set("periodId", data.periodId);
  }
  const pendingPath = canLoadPending ? `/analytics/advisory?view=pending&${pendingFilters}` : null;
  const pending = useApi(pendingPath, token, `${revision}:${pendingAttempt}`);
  const rows = (pending.data?.pending ?? [])
    .filter((row) => !selectedSubject || row.reporting_area === selectedSubject)
    .map((row) => ({
      key: `${row.section_id}-${row.reporting_area}`,
      label: `${row.grade} ${row.section} · ${row.reporting_area}`,
      value: row.pending,
      total: row.total,
      detail: `${count.format(row.ready)} ready`,
    }));

  const { completion, missing } = advisoryScoreRows(data?.scoreCharts, selectedSubject);
  const pendingTotal = sumChartRows(rows).value;
  const snapshot = options?.scoreCharts?.refreshedAt ? options.scoreCharts : null;

  return (
    <div className="stack">
      <DashboardHeader
        title="Advisory Dashboard"
        description="Monitor score entry and live reporting results for your advisory sections."
        snapshot={snapshot}
      />
      {options && options.years.length > 0 && (
        <DashboardFilters
          onReset={() => update(clearFilters)}
          disabled={loading || !(filters.size || params.has("subject"))}
          actions={
            <button
              type="button"
              disabled={loading}
              onClick={() => setRevision((value) => value + 1)}
            >
              Refresh results
            </button>
          }
        >
          <fieldset className="analytics-filter-grid" disabled={loading || Boolean(error)}>
            <Filter
              label="School year"
              value={yearId}
              options={options.years}
              onChange={(yearId) =>
                update({ yearId, periodId: null, sectionId: null, subject: null })
              }
            />
            <Filter
              label="Grading period"
              value={periodId}
              options={options.periods}
              placeholder={options.periods.length ? undefined : "No periods"}
              onChange={(periodId) => update({ yearId, periodId })}
            />
            <Filter
              label="Advisory section"
              value={filters.get("sectionId")}
              placeholder="All advisory sections"
              options={options.sections.map((section) => ({
                ...section,
                label: `${section.grade} · ${section.label}`,
              }))}
              onChange={(sectionId) => update({ yearId, periodId, sectionId, subject: null })}
            />
            {subjects.length > 0 && (
              <Filter
                label="Subject"
                value={selectedSubject}
                placeholder="All subjects"
                options={subjects.map((subject) => ({ id: subject, label: subject }))}
                onChange={(subject) => update({ subject })}
              />
            )}
          </fieldset>
        </DashboardFilters>
      )}
      <Feedback state={state} />
      {error && (
        <div className="actions">
          <button onClick={() => setRevision((value) => value + 1)}>Try again</button>
          {!options?.years.length && filters.size > 0 && (
            <button onClick={() => update(clearFilters)}>Reset filters</button>
          )}
        </div>
      )}
      {data?.years.length === 0 && (
        <p className="notice">No advisory section is assigned to your account.</p>
      )}
      {data?.years.length > 0 && (
        <>
          {data.upcoming && (
            <p className="notice" role="status">
              The selected grading period has yet to start.
            </p>
          )}
          {data.periodId && !data.scoreCharts?.refreshedAt && (
            <p className="notice" role="status">
              No successful warehouse refresh is available for the score charts.
            </p>
          )}
          {data.scoreCharts?.stale && (
            <p className="notice" role="status">
              This score snapshot is older than 26 hours.
            </p>
          )}
          <DashboardMetrics scores={completion}>
            <DashboardMetric
              label="Pending grades"
              value={pending.data ? count.format(pendingTotal) : "—"}
              detail={
                pending.loading ? "Loading live reporting results…" : "Live reporting results"
              }
              icon={FileText}
              tone="attention"
            />
          </DashboardMetrics>
          <div
            className="analytics-chart-grid filter-results"
            key={`${filters}:${selectedSubject}:${revision}`}
          >
            {data.periodId && data.scoreCharts?.refreshedAt && (
              <>
                <DashboardChart
                  id="advisory-score-completion"
                  title="Score-entry completion"
                  unit="scores entered"
                  paginate
                  description="Entered scores and observations by advisory section and reporting subject."
                  rows={completion}
                  empty="No assessment opportunities are available for these filters."
                />
                <DashboardChart
                  id="advisory-missing-scores"
                  title="Missing scores by assessment component"
                  unit="scores missing"
                  tone="attention"
                  description="Unentered scores and observations for the selected advisory sections and subject."
                  rows={missing}
                  empty="No assessment components are available for these filters."
                />
              </>
            )}
            <div className="analytics-full-row">
              {canLoadPending && (pending.loading || pending.error) ? (
                <section className="panel stack" aria-labelledby="advisory-pending-grades">
                  <h2 id="advisory-pending-grades">Pending grades by subject</h2>
                  <Feedback state={pending} loadingMessage="Loading live pending grades…" />
                  {pending.error && (
                    <button onClick={() => setPendingAttempt((value) => value + 1)}>
                      Retry pending grades
                    </button>
                  )}
                </section>
              ) : (
                <DashboardChart
                  id="advisory-pending-grades"
                  title="Pending grades by subject"
                  unit="grades pending"
                  tone="attention"
                  description="Live pending results out of enrolled learners. Subjects appear while they have pending grades."
                  rows={rows}
                  empty={emptyMessage(data, selectedSubject)}
                  paginate
                />
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
