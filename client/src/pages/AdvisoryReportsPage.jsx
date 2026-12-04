import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAcademicParams } from "../hooks/useAcademicParams.js";
import { useApi } from "../hooks/useApi.js";
import { Feedback, Field, Pagination, SearchField } from "../components/UiControls.jsx";
import Drawer from "../components/Drawer.jsx";

import ReportContent from "../features/reports/ReportContent.jsx";
import { reportPath } from "../features/reports/reportPath.js";

function ReportPreview({ student, yearId, page, token, onClose }) {
  const report = useApi(reportPath(student.student_number, yearId), token);
  return <Drawer wide title={`${student.first_name} ${student.last_name}`} onClose={onClose}>
    <Feedback state={report} />
    {report.data && <>
      <ReportContent data={report.data} preview />
      <div className="dialog-actions">
        <Link className="button primary" onClick={onClose}
          to={`/reports/${encodeURIComponent(student.student_number)}?yearId=${yearId}&page=${page}`}>Open printable report</Link>
      </div>
    </>}
  </Drawer>;
}

export default function AdvisoryReportsPage({ token, years }) {
  const { params, page, update } = useAcademicParams();
  const [preview, setPreview] = useState(null);
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [searchPage, setSearchPage] = useState(1);
  const yearId = years.data?.find((year) => String(year.school_year_id) === params.get("yearId"))?.school_year_id
    ?? years.data?.[0]?.school_year_id;
  const rosterPage = input.trim() ? searchPage : page;
  const query = new URLSearchParams({ yearId, page: rosterPage });
  if (search) query.set("search", search);
  const settled = search === input.trim();
  const roster = useApi(yearId && settled ? `/advisory/students?${query}` : null, token);

  useEffect(() => {
    const id = setTimeout(() => setSearch(input.trim()), 250);
    return () => clearTimeout(id);
  }, [input]);

  return <section className="panel stack">
    <h1>Advisory report cards</h1>
    <Feedback state={years} />
    {years.data?.length === 0 && <p className="notice">No advisory section is assigned to your account.</p>}
    {years.data?.length > 0 && <div className="filter-bar" role="group" aria-label="Advisory learner filters">
      <Field label="School year">
        <select value={yearId} onChange={(event) => {
          setSearchPage(1);
          update({ yearId: event.target.value, page: null });
        }}>
          {years.data.map((year) => <option key={year.school_year_id} value={year.school_year_id}>{year.year_label}</option>)}
        </select>
      </Field>
      <SearchField label="Find a learner" maxLength={120} placeholder="Name or student number"
        value={input} onChange={(event) => {
          setInput(event.target.value);
          setSearchPage(1);
          if (page > 1) update({ page: null });
        }} />
    </div>}
    <Feedback state={settled ? roster : { loading: true }} />
    {roster.data && <div className="stack filter-results">
      {roster.data.data.length ? <div className="workspace-table-wrap" tabIndex={0} role="region" aria-label="Advisory learners">
        <table className="workspace-table">
          <thead><tr><th scope="col">Learner</th><th scope="col">Section</th><th scope="col">Action</th></tr></thead>
          <tbody>{roster.data.data.map((student) => <tr key={student.student_number}>
            <th scope="row">{student.first_name} {student.last_name}<small>{student.student_number}</small></th>
            <td>{student.section_name}</td>
            <td><button type="button" aria-haspopup="dialog" onClick={() => setPreview(student)}>Preview report</button></td>
          </tr>)}</tbody>
        </table>
      </div> : <p>No learners match the selected filters.</p>}
      <Pagination page={rosterPage} hasNext={roster.data.hasNext} onChange={(nextPage) =>
        search ? setSearchPage(nextPage) : update({ yearId, page: nextPage })} />
    </div>}
    {preview && <ReportPreview student={preview} yearId={yearId} page={page} token={token} onClose={() => setPreview(null)} />}
  </section>;
}
