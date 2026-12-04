import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useApi } from "../hooks/useApi.js";
import Drawer from "./Drawer.jsx";
import { Feedback, LoadingStatus } from "./UiControls.jsx";

export default function WorkspaceFinder({ token, role, destinations, advisoryYear, periodId, onClose }) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setQuery(input.trim().toLowerCase()), 250);
    return () => clearTimeout(id);
  }, [input]);
  const activeQuery = query === input.trim().toLowerCase() ? query : "";
  const isStaffSearch = role === "Admin" && activeQuery;
  const isAdvisorySearch = role === "Adviser" && advisoryYear && activeQuery;
  const classes = useApi(role !== "Admin" ? "/my-classes" : null, token);
  const staff = useApi(isStaffSearch ? `/admin/users?${new URLSearchParams({ search: activeQuery })}` : null, token);
  const learners = useApi(isAdvisorySearch ? `/advisory/students?${new URLSearchParams({
    yearId: advisoryYear, search: activeQuery,
  })}` : null, token);
  const search = input.trim().toLowerCase();
  const states = [classes, staff, learners];
  const searching = search && (search !== activeQuery || states.some((state) => state.loading));
  const results = [
    ...destinations.filter(({ label }) => label.toLowerCase().includes(search))
      .map(({ label, path }) => ({ label, to: path, kind: "Page" })),
    ...(search ? (classes.data ?? []).filter((row) =>
      `${row.subject_name} ${row.section_name} ${row.grade_level} ${row.year_label}`.toLowerCase().includes(search))
      .map((row) => ({ label: `${row.subject_name} · ${row.section_name}`, kind: "Class",
        to: `/classes/${row.assignment_id}?${new URLSearchParams({
          yearId: row.school_year_id,
          ...(row.is_current ? {} : { view: "archive" }),
          ...(periodId?.yearId === row.school_year_id ? { termId: periodId.id } : {}),
        })}` })) : []),
    ...(staff.data ?? []).map((row) => ({ label: row.full_name, kind: "Staff account",
      to: `/admin?${new URLSearchParams({ tab: "accounts", account: row.user_id })}` })),
    ...(learners.data?.data ?? []).map((row) => ({ label: `${row.first_name} ${row.last_name}`, kind: "Advisory learner",
      to: `/reports/${encodeURIComponent(row.student_number)}?yearId=${advisoryYear}` })),
  ].slice(0, 8);

  return <Drawer title="Search workspace" onClose={onClose}>
    <label className="field"><span className="sr-only">Search workspace</span>
      <input type="search" placeholder="Search pages or records" autoFocus maxLength={100}
        value={input} onChange={(event) => setInput(event.target.value)} />
    </label>
    {searching && <LoadingStatus />}
    {search && states.map((state, index) => state.error && <Feedback key={index} state={state} />)}
    {results.length > 0 ? <ul className="finder-results filter-results" key={results.map((result) => result.to).join("|")}>
      {results.map((result) => <li key={result.to}>
        <Link to={result.to} onClick={onClose}><strong>{result.label}</strong><small>{result.kind}</small></Link>
      </li>)}
    </ul> : search && !searching && !states.some((state) => state.error) && <p className="filter-results">No matches found.</p>}
  </Drawer>;
}
