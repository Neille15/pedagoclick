import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useApi } from "./api.js";
import { Feedback, Field, Pagination } from "./ui.jsx";

export function Advisory({ token }) {
  const [selectedYear, setSelectedYear] = useState("");
  const [page, setPage] = useState(1);
  const years = useApi("/advisory/years", token);
  const yearId = selectedYear || years.data?.[0]?.school_year_id;
  const roster = useApi(yearId ? `/advisory/students?yearId=${yearId}&page=${page}` : null, token);

  return (
    <section className="panel stack">
      <h1>Advisory report cards</h1>
      <Feedback state={years} />
      {years.data?.length === 0 && <p>No students are assigned to your advisory sections.</p>}
      {years.data?.length > 0 && <Field label="School year">
        <select value={yearId} onChange={(event) => { setSelectedYear(event.target.value); setPage(1); }}>
          {years.data.map((year) => <option key={year.school_year_id} value={year.school_year_id}>{year.year_label}</option>)}
        </select>
      </Field>}
      <Feedback state={roster} />
      {roster.data && <>
        <ul className="stack">
          {roster.data.data.map((student) => (
            <li className="student-card" key={student.student_number}>
              <div><strong>{student.first_name} {student.last_name}</strong>
                <p className="muted">{student.student_number} · {student.section_name}</p></div>
              <Link className="button" to={`/reports/${encodeURIComponent(student.student_number)}?yearId=${yearId}`}>Open report</Link>
            </li>
          ))}
        </ul>
        <Pagination page={page} hasNext={roster.data.hasNext} onChange={setPage} />
      </>}
    </section>
  );
}

export function Report({ token }) {
  const { studentNumber } = useParams();
  const [params] = useSearchParams();
  const yearId = params.get("yearId");
  const report = useApi(yearId
    ? `/students/${encodeURIComponent(studentNumber)}/report?yearId=${encodeURIComponent(yearId)}`
    : null, token);
  const data = report.data;

  return (
    <>
      <div className="actions no-print mb-4">
        <Link to="/reports">← Report cards</Link>
        {data && <button onClick={() => window.print()}>Print report</button>}
      </div>
      {!yearId && <p role="alert">Choose a student from the advisory roster first.</p>}
      <Feedback state={report} />
      {data && <article className="panel stack report">
        <div>
          <p className="muted">Panghulo Elementary School · SY {data.student.year_label}</p>
          <h1>Learner progress report</h1>
          <p><strong>{data.student.first_name} {data.student.last_name}</strong></p>
          <p>{data.student.student_number} · {data.student.grade_level} {data.student.section_name}</p>
        </div>
        <p className="muted">School review copy. An asterisk marks an open term; a dash means a grade is unavailable.</p>
        <table>
          <thead><tr><th scope="col">Learning area</th><th scope="col">T1</th><th scope="col">T2</th>
            <th scope="col">T3</th><th scope="col">Final</th></tr></thead>
          <tbody>
            {data.subjects.map((subject) => <tr key={subject.name}>
              <th scope="row">{subject.name}{subject.needsDomains && <small> — domain scores required</small>}</th>
              {subject.terms.map((term, index) => <td key={index}>
                {term.grade === null ? "—" : `${term.grade}${term.open ? "*" : ""}`}
              </td>)}
              <td>{subject.final ?? "—"}{subject.descriptor && <small className="block">{subject.descriptor}</small>}</td>
            </tr>)}
          </tbody>
        </table>
        {data.subjects.length === 0 && <p>No learning areas have been assigned.</p>}
        <p><strong>Average of listed final grades:</strong> {data.average ?? "Pending"}</p>
      </article>}
    </>
  );
}
