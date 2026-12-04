import { useState } from "react";
import { GraduationCap, Users } from "lucide-react";
import { useApi } from "../hooks/useApi.js";
import { Feedback, Filter } from "../components/UiControls.jsx";
import DashboardChart from "../components/DashboardChart.jsx";
import {
  DashboardFilters,
  DashboardHeader,
  DashboardMetric,
  DashboardMetrics,
} from "../components/DashboardLayout.jsx";
import { componentNames, count, ratio, sumChartRows } from "../lib/dashboardMetrics.js";
import { useAcademicParams } from "../hooks/useAcademicParams.js";

const filterNames = ["yearId", "periodId", "grade", "sectionId", "subjectId", "missingOnly"];
const clearFilters = Object.fromEntries(filterNames.map((name) => [name, null]));

function gradeChartRows(rows, field) {
  return Array.from(
    Map.groupBy(rows, (row) => row.grade),
    ([grade, sections]) => ({
      key: grade,
      label: grade,
      ...sumChartRows(sections.map((row) => ({ value: row[field], total: row.eligible }))),
    }),
  );
}

export default function AnalyticsPage({ token, admin }) {
  const { params, update } = useAcademicParams();
  const [revision, setRevision] = useState(0);
  const filters = new URLSearchParams();
  for (const name of filterNames) {
    if (params.has(name) && (!admin || !["subjectId", "missingOnly"].includes(name))) {
      filters.set(name, params.get(name));
    }
  }
  const path = `/analytics?${filters}`;
  const missingOnly = params.get("missingOnly") === "true";
  const state = useApi(path, token, revision);
  const { data, previousData, loading, error } = state;
  const options = data ?? previousData;
  const grade = filters.get("grade") ?? "";
  const yearId = options?.yearId;
  const periodId = options?.periodId;

  function filter(changes) {
    update({ yearId, periodId, ...changes });
  }

  const completion = data?.completion ?? [];
  const completionRows = admin
    ? gradeChartRows(completion, "encoded")
    : completion.map((row) => ({
        key: `${row.section_id}-${row.subject_id}`,
        label: `${row.grade} · ${row.section} · ${row.subject}`,
        value: row.encoded,
        total: row.eligible,
      }));

  const readinessRows = data?.canSeeReadiness ? gradeChartRows(data.readiness, "ready") : [];
  const readiness = sumChartRows(readinessRows);
  const sectionCount = new Set(data?.completion.map((row) => row.section_id)).size;
  const hasSnapshot = data?.refreshedAt && data.periodId;

  return (
    <div className="stack">
      <DashboardHeader
        title={admin ? "Analysis Dashboard" : "My Teaching Dashboard"}
        description={
          admin
            ? "Monitor score entry and learner readiness by grade level."
            : "Track score-entry progress for the classes you teach."
        }
        snapshot={options?.refreshedAt ? options : null}
      />
      {options && options.years.length > 0 && (
        <DashboardFilters onReset={() => update(clearFilters)} disabled={loading || !filters.size}>
          <fieldset className="analytics-filter-grid" disabled={loading || Boolean(error)}>
            <Filter
              label="School year"
              value={yearId}
              options={options.years}
              onChange={(yearId) =>
                filter({ yearId, periodId: null, grade: null, sectionId: null, subjectId: null })
              }
            />
            <Filter
              label="Grading period"
              value={periodId}
              options={options.periods}
              placeholder={options.periods.length ? undefined : "No periods"}
              onChange={(periodId) => filter({ periodId })}
            />
            <Filter
              label="Grade level"
              value={grade}
              placeholder="All grade levels"
              options={[...new Set(options.sections.map((section) => section.grade))].map(
                (label) => ({ id: label, label }),
              )}
              onChange={(grade) => filter({ grade, sectionId: null, subjectId: null })}
            />
            <Filter
              label="Section"
              value={filters.get("sectionId")}
              placeholder="All sections"
              options={options.sections
                .filter((section) => !grade || section.grade === grade)
                .map((section) => ({ ...section, label: `${section.grade} · ${section.label}` }))}
              onChange={(sectionId) => filter({ sectionId, subjectId: null })}
            />
            {!admin && (
              <Filter
                label="Subject"
                value={filters.get("subjectId")}
                options={options.subjects}
                placeholder="All subjects"
                onChange={(subjectId) => filter({ subjectId })}
              />
            )}
            {!admin && (
              <label className="analytics-missing-only">
                <input
                  className="size-4 min-h-0"
                  type="checkbox"
                  checked={missingOnly}
                  onChange={(event) =>
                    filter({ missingOnly: event.target.checked ? "true" : null })
                  }
                />
                Only classes with missing scores
              </label>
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
      {data && (
        <div className="stack filter-results">
          {!data.years.length && (
            <p className="panel">No school years with classes are available for your account.</p>
          )}
          {data.years.length > 0 && (
            <>
              {!data.refreshedAt && (
                <p className="notice" role="status">
                  No successful warehouse refresh is available.
                </p>
              )}
              {data.stale && (
                <p className="notice" role="status">
                  This snapshot is older than 26 hours.
                </p>
              )}
              {data.periodId === null && (
                <p className="notice" role="status">
                  This year has no configured grading periods.
                </p>
              )}
              {data.upcoming && (
                <p className="notice" role="status">
                  The selected period has yet to start.
                </p>
              )}
              <DashboardMetrics scores={hasSnapshot ? completionRows : []}>
                {admin ? (
                  <DashboardMetric
                    label="Learner readiness"
                    value={ratio(readiness.value, readiness.total)}
                    detail={
                      readiness.total
                        ? `${count.format(readiness.value)} of ${count.format(readiness.total)} learners ready`
                        : "No eligible learners"
                    }
                    icon={Users}
                    tone="ready"
                  />
                ) : (
                  <DashboardMetric
                    label="Sections represented"
                    value={hasSnapshot ? count.format(sectionCount) : "—"}
                    detail="Assigned sections in this view"
                    icon={GraduationCap}
                  />
                )}
              </DashboardMetrics>
            </>
          )}
          {hasSnapshot && (
            <div className="analytics-chart-grid" key={path}>
              <DashboardChart
                id="score-completion"
                title="Score-entry completion"
                unit="scores entered"
                paginate={!admin}
                description={
                  admin
                    ? "Encoded scores out of assessment opportunities across all subjects in each grade level."
                    : "Encoded scores out of assessment opportunities for each subject you teach in a section."
                }
                empty={
                  missingOnly
                    ? "No assigned classes have missing scores for these filters."
                    : "No assessment opportunities are available for these filters."
                }
                rows={completionRows}
              />
              <DashboardChart
                id="missing-scores"
                title="Missing scores by assessment component"
                unit="scores missing"
                tone="attention"
                description="Missing scores out of assessment opportunities. Use this to see which type of assessment still needs encoding."
                empty="No assessment components are available for these filters."
                rows={data.components.map((row) => ({
                  key: row.component,
                  label: componentNames[row.component] ?? row.component,
                  value: row.missing,
                  total: row.eligible,
                }))}
              />
              {admin && (
                <DashboardChart
                  id="missing-by-grade"
                  title="Missing scores by grade level"
                  unit="scores missing"
                  tone="attention"
                  description="Unentered scores across all subjects in each grade level."
                  empty="No assessment opportunities are available for the selected grade levels."
                  rows={completionRows.map((row) => ({ ...row, value: row.total - row.value }))}
                />
              )}
              {data.canSeeReadiness && (
                <DashboardChart
                  id="learner-readiness"
                  title="Learner readiness"
                  unit="learners ready"
                  tone="ready"
                  description="Learners with all tracked reporting results available, out of eligible learners in each grade level."
                  empty="No learner readiness data is available for the selected grade levels and period."
                  rows={readinessRows}
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
