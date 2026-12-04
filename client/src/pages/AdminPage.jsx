import { useEffect, useState } from "react";
import { useApi } from "../hooks/useApi.js";
import AdminAction, { AdminStatusBadge } from "../features/admin/AdminAction.jsx";
import AssignmentSections from "../features/admin/AssignmentSections.jsx";
import { Feedback, Field, Filter, Pagination, SearchField } from "../components/UiControls.jsx";
import { useAcademicParams } from "../hooks/useAcademicParams.js";
import { roleNames } from "../lib/roles.js";

const tabs = {
  accounts: "Accounts",
  assignments: "Assignments",
  periods: "Grading periods",
  audit: "Audit log",
};
const localTime = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Manila",
});

function Table({ label, columns, emptyMessage, children }) {
  return children?.length ? (
    <div
      className="workspace-table-wrap filter-results"
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <table className="workspace-table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  ) : (
    <p className="muted filter-results">{emptyMessage}</p>
  );
}

function AssignmentFilters({ options, filters, onChange }) {
  const [teacher, setTeacher] = useState(filters.teacher ?? "");
  const currentYear = options.years.find((year) => year.is_current);
  const offerings = options.sectionOfferings.filter(
    (row) => row.school_year_id === currentYear?.school_year_id,
  );
  const grades = [...new Set(offerings.map((row) => row.grade_level))];
  const sections = Map.groupBy(
    offerings.filter((row) => !filters.grade || row.grade_level === filters.grade),
    (row) => row.section_id,
  );
  return (
    <form
      className="filter-bar"
      aria-label="Assignment filters"
      onSubmit={(event) => {
        event.preventDefault();
        onChange({ teacher: teacher.trim() });
      }}
    >
      <SearchField
        label="Search teacher"
        value={teacher}
        maxLength={100}
        placeholder="Name or username"
        onChange={(event) => setTeacher(event.target.value)}
      />
      <Field label="Grade level">
        <select
          value={filters.grade ?? ""}
          onChange={(event) =>
            onChange({
              grade: event.target.value,
              sectionId: "",
            })
          }
        >
          <option value="">All grade levels</option>
          {grades.map((grade) => (
            <option key={grade}>{grade}</option>
          ))}
        </select>
      </Field>
      <Field label="Section">
        <select
          value={filters.sectionId ?? ""}
          onChange={(event) => onChange({ sectionId: event.target.value })}
        >
          <option value="">All sections</option>
          {Array.from(sections, ([id, rows]) => (
            <option key={id} value={id}>
              {[...new Set(rows.map((row) => `${row.grade_level} · ${row.section_name}`))].join(
                " / ",
              )}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Subject">
        <select
          value={filters.subjectId ?? ""}
          onChange={(event) => onChange({ subjectId: event.target.value })}
        >
          <option value="">All subjects</option>
          {options.subjects.map((row) => (
            <option key={row.subject_id} value={row.subject_id}>
              {row.subject_name}
            </option>
          ))}
        </select>
      </Field>
      <button type="submit" className="filter-action">
        Search
      </button>
    </form>
  );
}

function GradingPeriods({ options, view, yearId, onChange, openAction }) {
  const selectedYear = options.years.find((year) => String(year.school_year_id) === yearId);
  const isArchive = view === "archive";
  const periods = options.terms.filter(
    (term) => term.is_open !== isArchive && (!yearId || String(term.school_year_id) === yearId),
  );

  return (
    <>
      <div className="section-actions">
        <h2>Grading periods</h2>
        <button
          type="button"
          className="primary"
          aria-haspopup="dialog"
          onClick={() => openAction("new-school-year")}
        >
          Add school year
        </button>
      </div>
      <nav className="page-tabs" aria-label="Grading period views">
        <button
          type="button"
          aria-pressed={!isArchive}
          onClick={() => onChange({ periodView: null, term: null })}
        >
          Open terms
        </button>
        <button
          type="button"
          aria-pressed={isArchive}
          onClick={() => onChange({ periodView: "archive", term: null })}
        >
          Closed archive
        </button>
      </nav>
      <div className="filter-bar">
        <Filter
          label="School year"
          value={yearId}
          placeholder="All school years"
          options={options.years.map((year) => ({
            id: year.school_year_id,
            label: year.year_label + (year.is_current ? " · Current" : ""),
          }))}
          onChange={(periodYear) => onChange({ periodYear, term: null })}
        />
        {selectedYear && !selectedYear.is_current && (
          <button
            type="button"
            className="filter-action"
            aria-haspopup="dialog"
            onClick={() => openAction("current-school-year", selectedYear)}
          >
            Set as current
          </button>
        )}
      </div>
      <Table
        label={isArchive ? "Closed grading terms" : "Open grading terms"}
        columns={["Period", "Dates", "Status", "Action"]}
        emptyMessage={
          isArchive
            ? "No closed terms for this school year."
            : "No open terms for this school year."
        }
      >
        {periods.map((row) => (
          <tr key={row.grading_period_id}>
            <th scope="row">
              {row.term_name}
              <small>SY {row.year_label}</small>
            </th>
            <td>
              {row.start_date && row.end_date
                ? `${row.start_date} to ${row.end_date}`
                : "Dates not set"}
            </td>
            <td>
              <AdminStatusBadge tone={row.is_open ? "success" : ""}>
                {row.is_open ? "Open" : "Closed"}
              </AdminStatusBadge>
            </td>
            <td>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => openAction("period", row)}
              >
                Review
              </button>
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

export default function AdminPage({ token, user }) {
  const { params, update } = useAcademicParams();
  const requestedTab = params.get("tab");
  const tab = Object.hasOwn(tabs, requestedTab) ? requestedTab : "accounts";
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState("");
  const [staffSearch, setStaffSearch] = useState("");
  const [accountFilters, setAccountFilters] = useState({ search: "", page: 1 });
  const [action, setAction] = useState(null);
  const [showAssignmentList, setShowAssignmentList] = useState(false);
  const assignmentPage = Math.max(1, Number(params.get("assignmentPage")) || 1);
  const auditPage = Math.max(1, Number(params.get("auditPage")) || 1);
  const filters = Object.fromEntries(
    ["grade", "sectionId", "subjectId", "teacher"].map((name) => [name, params.get(name) ?? ""]),
  );
  const periodView = params.get("periodView") === "archive" ? "archive" : "open";
  const periodYear = params.get("periodYear") ?? "";
  const assignmentQuery = new URLSearchParams({ page: assignmentPage });
  for (const [name, value] of Object.entries(filters)) if (value) assignmentQuery.set(name, value);
  const accountQuery = new URLSearchParams({ page: accountFilters.page });
  if (accountFilters.search) accountQuery.set("search", accountFilters.search);
  const users = useApi(tab === "accounts" ? `/admin/users?${accountQuery}` : null, token, revision);
  const accountId = params.get("account");
  const accountLookup = useApi(
    tab === "accounts" && accountId ? `/admin/users?${new URLSearchParams({ accountId })}` : null,
    token,
    revision,
  );
  const options = useApi(
    ["assignments", "periods"].includes(tab) ? "/admin/options" : null,
    token,
    revision,
  );
  const currentYear = (options.data ?? options.previousData)?.years.find((year) => year.is_current);
  const assignments = useApi(
    tab === "assignments" && showAssignmentList ? `/admin/assignments?${assignmentQuery}` : null,
    token,
    revision,
  );
  const audit = useApi(tab === "audit" ? `/admin/audit?page=${auditPage}` : null, token, revision);
  const account = accountLookup.data?.[0];
  const period =
    tab === "periods" &&
    options.data?.terms.find((row) => String(row.grading_period_id) === params.get("term"));
  const selected =
    action?.tab === tab
      ? action
      : account
        ? { type: "account", row: account }
        : period
          ? { type: "period", row: period }
          : null;

  useEffect(() => {
    const search = staffSearch.trim();
    const timeout = setTimeout(() => {
      setAccountFilters((current) => (current.search === search ? current : { search, page: 1 }));
    }, 250);
    return () => clearTimeout(timeout);
  }, [staffSearch]);

  function openAction(type, row) {
    setStatus("");
    setAction({ tab, type, row });
  }

  function closeAction(changes = {}) {
    setAction(null);
    if (params.has("account") || params.has("term") || Object.keys(changes).length) {
      update({ account: null, term: null, ...changes });
    }
  }

  return (
    <section className="panel stack">
      <h1>Admin tools</h1>
      <nav className="page-tabs" aria-label="Admin sections">
        {Object.entries(tabs).map(([key, name]) => (
          <button
            type="button"
            key={key}
            aria-pressed={tab === key}
            onClick={() => {
              setAction(null);
              setStatus("");
              update({ tab: key, account: null, term: null });
            }}
          >
            {name}
          </button>
        ))}
      </nav>
      {status && (
        <p className="notice" role="status">
          {status}
        </p>
      )}
      {tab === "accounts" && (
        <>
          <div className="section-actions">
            <h2>Staff accounts</h2>
            <button
              className="primary"
              type="button"
              aria-haspopup="dialog"
              onClick={() => openAction("new-account")}
            >
              Create an account
            </button>
          </div>
          <div className="filter-bar" role="search" aria-label="Staff accounts">
            <SearchField
              label="Find a staff account"
              value={staffSearch}
              maxLength={100}
              placeholder="Name, username, or role"
              onChange={(event) => setStaffSearch(event.target.value)}
            />
          </div>
          <Feedback state={accountLookup} />
          {accountLookup.data?.length === 0 && <p className="notice">Staff account not found.</p>}
          <Feedback state={users} />
          {users.data && (
            <>
              <Table
                label="Staff accounts"
                columns={["Staff member", "Role", "Status", "Action"]}
                emptyMessage="No matching staff accounts."
              >
                {users.data.data.map((row) => (
                  <tr key={row.user_id}>
                    <th scope="row">
                      {row.full_name}
                      <small>{row.username}</small>
                    </th>
                    <td>{roleNames[row.user_role] ?? row.user_role}</td>
                    <td>
                      <AdminStatusBadge
                        tone={row.account_status === "Active" ? "success" : "attention"}
                      >
                        {row.account_status}
                      </AdminStatusBadge>
                    </td>
                    <td>
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        onClick={() => openAction("account", row)}
                      >
                        View account
                      </button>
                    </td>
                  </tr>
                ))}
              </Table>
              {(users.data.page > 1 || users.data.hasNext) && (
                <Pagination
                  page={users.data.page}
                  hasNext={users.data.hasNext}
                  onChange={(page) => setAccountFilters((current) => ({ ...current, page }))}
                />
              )}
            </>
          )}
        </>
      )}
      {tab === "assignments" && (
        <>
          <h2>Teaching assignments</h2>
          <Feedback state={options} />
          {currentYear && (
            <AssignmentSections
              key={currentYear.school_year_id}
              year={currentYear}
              options={options.data ?? options.previousData}
              token={token}
              onSaved={(message) => {
                setStatus(message);
                setRevision((value) => value + 1);
              }}
            />
          )}
          {options.data && !currentYear && (
            <p className="notice">Set a current school year in Grading periods.</p>
          )}
          {currentYear && (
            <details
              className="panel assessment-disclosure"
              open={showAssignmentList}
              onToggle={(event) => setShowAssignmentList(event.currentTarget.open)}
            >
              <summary>Search existing assignments</summary>
              {showAssignmentList && (
                <div className="stack mt-4">
                  <AssignmentFilters
                    options={options.data ?? options.previousData}
                    filters={filters}
                    onChange={(changes) => update({ ...changes, assignmentPage: null })}
                  />
                  <Feedback state={assignments} />
                  {assignments.data && (
                    <>
                      {assignments.data.data.length === 0 && (
                        <p className="muted">No assignments match these filters.</p>
                      )}
                      {Array.from(
                        Map.groupBy(assignments.data.data, (row) => row.grade_level),
                        ([grade, rows]) => (
                          <section key={grade} className="stack">
                            <h3>{grade}</h3>
                            <Table
                              label={`Teaching assignments · ${grade}`}
                              columns={["Class", "Assigned teacher", "Status", "Action"]}
                            >
                              {rows.map((row) => (
                                <tr key={row.assignment_id}>
                                  <th scope="row">
                                    {row.subject_name} · {row.section_name}
                                    <small>
                                      {row.grade_level} · SY {row.year_label}
                                    </small>
                                  </th>
                                  <td>
                                    {row.full_name}
                                    <small>{row.username}</small>
                                  </td>
                                  <td>
                                    <AdminStatusBadge
                                      tone={
                                        row.teacher_status === "Active" ? "success" : "attention"
                                      }
                                    >
                                      {row.teacher_status}
                                    </AdminStatusBadge>
                                  </td>
                                  <td>
                                    {["Grade 1", "Grade 2"].includes(row.grade_level) ? (
                                      <span className="muted">Managed by adviser</span>
                                    ) : (
                                      <button
                                        type="button"
                                        aria-haspopup="dialog"
                                        onClick={() => openAction("assignment", row)}
                                      >
                                        Manage
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </Table>
                          </section>
                        ),
                      )}
                      <Pagination
                        page={assignments.data.page}
                        hasNext={assignments.data.hasNext}
                        onChange={(page) => update({ assignmentPage: page })}
                      />
                    </>
                  )}
                </div>
              )}
            </details>
          )}
        </>
      )}
      {tab === "periods" && (
        <>
          <Feedback state={options} />
          {options.data && (
            <GradingPeriods
              options={options.data}
              view={periodView}
              yearId={periodYear}
              onChange={update}
              openAction={openAction}
            />
          )}
        </>
      )}
      {tab === "audit" && (
        <>
          <h2>Recent administrative changes</h2>
          <Feedback state={audit} />
          {audit.data && (
            <>
              <Table
                label="Administrative changes"
                columns={["Event", "Account", "Date and time"]}
                emptyMessage="No administrative changes recorded yet."
              >
                {audit.data.administration.map((row) => (
                  <tr key={row.audit_id}>
                    <th scope="row">
                      {row.action} · {row.target}
                      {row.details?.reason && <small>{row.details.reason}</small>}
                    </th>
                    <td>{row.username}</td>
                    <td>{localTime.format(new Date(row.created_at))}</td>
                  </tr>
                ))}
              </Table>
              <Pagination
                page={audit.data.page}
                hasNext={audit.data.hasNext}
                onChange={(page) => update({ auditPage: page })}
              />
            </>
          )}
        </>
      )}
      {selected && (selected.type !== "assignment" || options.data) && (
        <AdminAction
          key={selectionKey(selected)}
          selection={selected}
          options={options.data}
          currentUser={user.user_id}
          token={token}
          onClose={() => closeAction()}
          onSaved={(message, removed, result) => {
            const previousPage =
              removed &&
              assignments.data?.data.length === 1 &&
              !assignments.data.hasNext &&
              assignmentPage > 1
                ? { assignmentPage: assignmentPage - 1 }
                : {};
            const changes = { ...previousPage };
            if (selected.type === "new-school-year") {
              changes.periodView = "archive";
              changes.periodYear = result.school_year_id;
            } else if (selected.type === "period" && typeof result?.is_open === "boolean") {
              changes.periodView = result.is_open ? null : "archive";
            }
            closeAction(changes);
            setStatus(message);
            setRevision((value) => value + 1);
          }}
        />
      )}
    </section>
  );
}

function selectionKey({ type, row }) {
  return `${type}:${row?.user_id ?? row?.assignment_id ?? row?.grading_period_id ?? row?.school_year_id ?? ""}`;
}
