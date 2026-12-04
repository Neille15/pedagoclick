function termValue(term) {
  if (term?.upcoming) return "Pending";
  const value = term?.grade ?? term?.descriptor;
  return value == null ? (term?.pending ? "Pending" : "—") : `${value}${term.open ? "*" : ""}`;
}

export default function ReportContent({ data, preview = false }) {
  const periodCount = data.student.period_count ?? 3;
  const periods = Array.from({ length: periodCount }, (_, index) => index + 1);
  return (
    <article className={preview ? "stack report" : "panel stack report"}>
      <div>
        <p className="muted">Panghulo Elementary School · SY {data.student.year_label}</p>
        {preview ? <h3>Learner progress report</h3> : <h1>Learner progress report</h1>}
        <p>
          <strong>
            {data.student.first_name} {data.student.last_name}
          </strong>
        </p>
        <p>
          {data.student.student_number} · {data.student.grade_level} {data.student.section_name}
        </p>
      </div>
      <p className="muted">
        School review copy. An asterisk marks an open period. A dash means a grade is unavailable.
      </p>
      <div className={preview ? "workspace-table-wrap" : undefined}>
        <table>
          <thead>
            <tr>
              <th scope="col">Learning area</th>
              {periods.map((period) => (
                <th scope="col" key={period}>
                  {periodCount === 4 ? "Q" : "T"}
                  {period}
                </th>
              ))}
              <th scope="col">Final</th>
            </tr>
          </thead>
          <tbody>
            {data.subjects.map((subject) => (
              <tr key={subject.name}>
                <th scope="row">
                  {subject.name}
                  {subject.needsDomains && <small> — domain scores required</small>}
                </th>
                {periods.map((period) => (
                  <td key={period}>
                    {termValue(
                      subject.terms.find(
                        (term, index) => (term.termNumber ?? index + 1) === period,
                      ),
                    )}
                  </td>
                ))}
                <td>
                  {subject.final ?? "—"}
                  {subject.descriptor && <small className="block">{subject.descriptor}</small>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.subjects.length === 0 && <p>No learning areas have been assigned.</p>}
      {data.average == null && data.provisionalAverage != null ? (
        <div>
          <p>
            <strong>Provisional final average:</strong> {data.provisionalAverage}
          </p>
          <p className="muted">
            Based on available numeric grades from terms that have started. The average may change
            as more grades become available.
          </p>
        </div>
      ) : (
        <p>
          <strong>Average of listed final grades:</strong> {data.average ?? "Pending"}
        </p>
      )}
    </article>
  );
}
