import { Link, Navigate, useParams } from "react-router-dom";
import { BackLink, Feedback, Filter } from "../components/UiControls.jsx";
import {
  getAttentionGroups,
  missingGradebookPath,
  overviewQuery,
} from "../features/overview/attention.js";
import { useAcademicParams } from "../hooks/useAcademicParams.js";

export default function NeedsAttentionPage({ state, onRetry }) {
  const { category } = useParams();
  const { params, update } = useAcademicParams();
  const { data } = state;
  const classes = data?.classes ?? [];
  const group = getAttentionGroups(classes).find((item) => item.id === category);
  const academicQuery = data
    ? overviewQuery(data)
    : overviewQuery({
        yearId: params.get("yearId"),
        periodId: params.get("periodId"),
      });
  const overview = { pathname: "/overview", search: academicQuery.toString() };
  if (!group) return <Navigate to={overview} replace />;

  const sections = Array.from(
    Map.groupBy(classes, (row) => row.sectionId),
    ([id, [row]]) => ({
      id,
      label: `${row.grade} · ${row.section}`,
    }),
  );
  const section = sections.find(({ id }) => String(id) === params.get("sectionId"));
  const entries = section
    ? group.entries.filter((item) => item.row.sectionId === section.id)
    : group.entries;
  const missing = section
    ? entries.reduce((total, item) => total + item.missing, 0)
    : group.missing;

  return (
    <section className="stack">
      <BackLink to={overview}>Back to Overview</BackLink>
      <header>
        <h1>{group.label}</h1>
        <p className="muted">Assessments with missing scores in the classes you teach.</p>
      </header>
      <Feedback state={state} />
      {state.error && (
        <button type="button" onClick={onRetry}>
          Try again
        </button>
      )}
      {data && (
        <section className="panel stack" aria-label={`${group.label} with missing scores`}>
          {sections.length > 0 && (
            <div className="filter-bar">
              <Filter
                label="Section"
                value={section?.id}
                options={sections}
                placeholder="All assigned sections"
                onChange={(sectionId) => update({ sectionId })}
              />
            </div>
          )}
          <div className="stack filter-results" key={section?.id ?? "all"}>
            {entries.length ? (
              <>
                <p className="muted" role="status">
                  {missing.toLocaleString()} missing {missing === 1 ? "score" : "scores"}
                </p>
                <ul className="overview-queue">
                  {entries.map((item) => (
                    <li key={item.id}>
                      <Link to={missingGradebookPath(item, data)}>
                        <span>
                          <strong>{item.name}</strong>
                          <small>
                            {item.row.grade} · {item.row.section} · {item.row.subject}
                          </small>
                        </span>
                        <span className="status-badge attention">
                          {item.missing.toLocaleString()} missing
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="muted">
                No missing scores for this assessment type in the selected period and section.
              </p>
            )}
          </div>
        </section>
      )}
    </section>
  );
}
