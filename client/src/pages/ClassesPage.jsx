import { Link } from "react-router-dom";
import { Feedback } from "../components/UiControls.jsx";
import { useAcademicParams } from "../hooks/useAcademicParams.js";
import { useApi } from "../hooks/useApi.js";

function ClassCards({ rows, search = "", progress }) {
  return <div className="card-grid">
    {rows.map((item) => {
      const entry = progress?.classes.find((row) => row.id === item.assignment_id);
      const entered = entry?.assessments.reduce((sum, row) => sum + row.entered, 0) ?? 0;
      const total = entry?.assessments.reduce((sum, row) => sum + row.total, 0) ?? 0;
      const next = new URLSearchParams(search);
      if (progress?.periodId) next.set("termId", progress.periodId);
      return <Link className="panel class-card" key={item.assignment_id}
        to={{ pathname: `/classes/${item.assignment_id}`, search: next.toString() }}>
        <h2>{item.subject_name}</h2>
        <p>{item.grade_level} · {item.section_name}</p>
        <p className="muted">SY {item.year_label}</p>
        {total > 0 && <p className="muted mt-2">{entered} of {total} scores entered</p>}
      </Link>;
    })}
  </div>;
}

export default function ClassesPage({ token }) {
  const classes = useApi("/my-classes", token);
  const { params, update } = useAcademicParams();
  const yearId = params.get("yearId");
  const rows = classes.data ?? [];
  const current = rows.filter((row) => row.is_current);
  const historical = Map.groupBy(rows.filter((row) => !row.is_current &&
    (!row.current_year_label || row.year_label < row.current_year_label)), (row) => row.school_year_id);
  const archive = params.get("view") === "archive" || historical.has(Number(yearId));
  const progress = useApi(!archive && current[0] ? `/workspace?yearId=${current[0].school_year_id}` : null, token);
  const upcoming = rows.filter((row) => !row.is_current && row.year_label > row.current_year_label);
  return <section className="stack">
    <h1>My classes</h1>
    <nav className="page-tabs" aria-label="Class views">
      <button aria-pressed={!archive} onClick={() => update({ view: null, yearId: null })}>Current school year</button>
      <button aria-pressed={archive} onClick={() => update({ view: "archive", yearId: null })}>Previous school year</button>
    </nav>
    <Feedback state={classes} />
    {classes.data && <div className="stack filter-results" key={archive ? "archive" : "current"}>{archive ? <>
      {!historical.size && <p>No past classes are available.</p>}
      {Array.from(historical, ([id, group]) => <section key={id} className="stack">
        <h2>SY {group[0].year_label}</h2>
        <ClassCards rows={group} search={new URLSearchParams({ view: "archive", yearId: id }).toString()} />
      </section>)}
    </> : <>
      {current.length ? <ClassCards rows={current} progress={progress.data} /> : <p>You have no assignments in the current school year.</p>}
      {upcoming.length > 0 && <section className="stack">
        <h2>Upcoming school years</h2><ClassCards rows={upcoming} />
      </section>}
    </>}</div>}
  </section>;
}
