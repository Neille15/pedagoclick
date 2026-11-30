import { useState } from "react";
import { useApi } from "./api.js";
import { Feedback, Pagination } from "./ui.jsx";

export default function StudentList({ token }) {
  const [page, setPage] = useState(1);
  const students = useApi(`/students?page=${page}&limit=20`, token);
  const result = students.data;

  return (
    <section className="panel stack">
      <h1>Students</h1>
      <Feedback state={students} />
      {result && <p>{result.total.toLocaleString()} enrolled records</p>}
      {result?.data.length === 0 && <p>No students on this page.</p>}
      {result && (
        <>
          <ul className="stack">
            {result.data.map((student) => (
              <li className="student-card" key={student.student_number}>
                <span className="muted">{student.student_number}</span>
                <strong>{student.first_name} {student.last_name}</strong>
              </li>
            ))}
          </ul>
          <Pagination page={page} hasNext={page * result.limit < result.total} onChange={setPage} />
        </>
      )}
    </section>
  );
}
