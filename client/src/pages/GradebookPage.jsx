import { useEffect, useEffectEvent, useState } from "react";
import { useParams } from "react-router-dom";
import { BackLink, Feedback, Filter, Pagination, SearchField } from "../components/UiControls.jsx";
import AssessmentForm from "../features/gradebook/AssessmentForm.jsx";
import ScoreEditor from "../features/gradebook/ScoreEditor.jsx";
import { useAcademicParams } from "../hooks/useAcademicParams.js";
import { useApi } from "../hooks/useApi.js";
import { api } from "../lib/httpClient.js";
import { prepareGradebook } from "../lib/offlineGrades.js";
import { componentNames } from "../lib/dashboardMetrics.js";

function GradebookContent({ token, assignmentId }) {
  const { params, page, update } = useAcademicParams();
  const selectedItem = params.get("itemId");
  const statusFilter = ["missing", "entered"].includes(params.get("status"))
    ? params.get("status")
    : "all";
  const [editing, setEditing] = useState(null);
  const [feedback, setFeedback] = useState("");
  const [preparing, setPreparing] = useState(false);
  const [revision, setRevision] = useState(0);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [searchPage, setSearchPage] = useState(1);
  const searchText = searchInput.trim().replace(/\s+/g, " ");
  const rosterPage = search ? searchPage : page;

  const classes = useApi("/my-classes", token);
  const classroom = classes.data?.find((row) => String(row.assignment_id) === assignmentId);
  const terms = useApi(`/my-classes/${assignmentId}/terms`, token);
  const termId =
    terms.data?.find((term) => String(term.grading_period_id) === params.get("termId"))
      ?.grading_period_id ??
    terms.data?.find((term) => term.is_open)?.grading_period_id ??
    terms.data?.[0]?.grading_period_id;
  const gradebookQuery = new URLSearchParams({ termId, page: rosterPage });
  if (search) gradebookQuery.set("search", search);
  if (selectedItem) gradebookQuery.set("itemId", selectedItem);
  if (statusFilter !== "all") gradebookQuery.set("status", statusFilter);
  const book = useApi(
    termId ? `/my-classes/${assignmentId}/grades?${gradebookQuery}` : null,
    token,
    revision,
  );
  const filterBook =
    book.data ?? (book.previousData?.term?.grading_period_id === termId ? book.previousData : null);
  const filterItems = filterBook?.items ?? [];
  const filterItem =
    filterItems.find((row) => String(row.item_id) === selectedItem) ?? filterItems[0];
  const item =
    book.data?.items.find((row) => String(row.item_id) === selectedItem) ?? book.data?.items[0];
  const descriptive = book.data?.resultKind === "descriptive";
  const archived =
    params.get("view") === "archive" || (params.has("yearId") && classroom?.is_current === false);
  const classView = new URLSearchParams(archived ? { view: "archive" } : {});
  if (archived && params.has("yearId")) classView.set("yearId", params.get("yearId"));
  const results = descriptive ? book.data.observations : book.data?.scores;
  const currentScores = new Map(
    results
      ?.filter((score) => score.item_id === item?.item_id)
      .map((score) => [score.student_number, descriptive ? score.level : score.score]),
  );

  function filterScores(changes) {
    setSearchPage(1);
    setFeedback("");
    update({ page: null, ...changes });
  }

  async function prepare() {
    setPreparing(true);
    try {
      await prepareGradebook(api, token, assignmentId, termId);
      setFeedback("This gradebook is available offline for this session.");
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setPreparing(false);
    }
  }

  function scoreSaved(result) {
    setEditing(null);
    setFeedback(result?.pending ? "Saved locally · Pending sync" : "Score saved.");
    window.dispatchEvent(new Event("pedagoclick:grades-updated"));
    if (result?.pending) return;
    if (statusFilter === "missing" && rosterPage > 1 && book.data.students.length === 1) {
      if (search) setSearchPage((value) => value - 1);
      else update({ page: rosterPage - 1 });
    }
    setRevision((value) => value + 1);
  }

  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener("pedagoclick:drafts-synced", refresh);
    return () => window.removeEventListener("pedagoclick:drafts-synced", refresh);
  }, []);

  function searchRoster(value) {
    setSearch(value);
    setSearchPage(1);
    if (page > 1) update({ page: null });
  }

  const applyTypedSearch = useEffectEvent(searchRoster);
  useEffect(() => {
    if (searchText === search) return;
    const timeout = setTimeout(() => applyTypedSearch(searchText), 250);
    return () => clearTimeout(timeout);
  }, [searchText, search]);

  return (
    <section className="stack">
      <BackLink to={{ pathname: "/classes", search: classView.toString() }}>
        Back to My classes
      </BackLink>
      <h1>Grade entry</h1>
      {book.data?.term.is_open && book.data.offlineSyncAvailable && !book.data.offline && (
        <button type="button" disabled={preparing} onClick={prepare}>
          {preparing ? "Preparing…" : "Prepare gradebook for offline use"}
        </button>
      )}
      {book.data?.offline && <p className="notice">Showing the downloaded gradebook. Changes are pending until synced.</p>}
      {feedback && (
        <p className="notice" role="status">
          {feedback}
        </p>
      )}
      {classroom && (
        <p>
          {classroom.subject_name} · {classroom.grade_level} {classroom.section_name} · SY{" "}
          {classroom.year_label}
        </p>
      )}
      <Feedback state={terms} />
      {terms.data?.length === 0 && <p>No grading periods are configured for this class.</p>}
      {termId && (
        <form
          role="search"
          aria-label="Class roster"
          className="filter-bar gradebook-filters"
          onSubmit={(event) => {
            event.preventDefault();
            searchRoster(searchText);
          }}
        >
          <Filter
            label="Grading period"
            value={termId}
            options={terms.data.map((term) => ({
              id: term.grading_period_id,
              label: term.term_name,
            }))}
            onChange={(termId) => filterScores({ termId, itemId: null, status: null })}
          />
          <Filter
            label="Assessment"
            value={filterItem?.item_id}
            disabled={!filterItems.length}
            placeholder={
              filterItems.length
                ? undefined
                : book.loading
                  ? "Loading assessments…"
                  : "No assessments"
            }
            options={filterItems.map((row) => ({ id: row.item_id, label: row.item_name }))}
            onChange={(itemId) => filterScores({ termId, itemId })}
          />
          <Filter
            label="Score status"
            value={statusFilter}
            options={[
              { id: "all", label: "All scores" },
              { id: "missing", label: "Missing" },
              { id: "entered", label: "Entered" },
            ]}
            onChange={(status) =>
              filterScores({
                termId,
                itemId: filterItem?.item_id ?? selectedItem,
                status: status === "all" ? null : status,
              })
            }
          />
          <div className="gradebook-search">
            <SearchField
              label="Search students"
              placeholder="Student name or number"
              maxLength={120}
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
            <div className="filter-actions">
              <button type="submit">Search</button>
              {(search || searchInput) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput("");
                    searchRoster("");
                  }}
                >
                  Clear search
                </button>
              )}
            </div>
          </div>
        </form>
      )}
      {filterItem && filterBook.resultKind !== "descriptive" && (
        <p className="muted">
          {componentNames[filterItem.component_code] ?? filterItem.component_code} ·{" "}
          {filterItem.max_score} points possible
        </p>
      )}
      {filterBook?.term.is_open === false && (
        <p className="notice">This term is closed. Results are read-only.</p>
      )}
      {filterBook?.term.is_open && filterBook.resultKind !== "descriptive" && !filterBook.offline && (
        <AssessmentForm
          key={termId}
          token={token}
          assignmentId={assignmentId}
          termId={termId}
          onCreated={() => setRevision((value) => value + 1)}
        />
      )}
      <Feedback state={book} />
      {book.data && (
        <div className="stack filter-results">
          {!item && <p>No assessments have been added for this term.</p>}
          {search && (
            <p role="status">
              {book.data.total.toLocaleString()} matching{" "}
              {book.data.total === 1 ? "student" : "students"}
            </p>
          )}
          {(item || search) && book.data.students.length === 0 && (
            <p>
              {search
                ? "No students match your search and score filters."
                : statusFilter !== "all"
                  ? "No students match this score status."
                  : "No enrolled students on this page."}
            </p>
          )}
          {item && book.data.students.length > 0 && (
            <div
              className="panel workspace-table-wrap"
              role="region"
              tabIndex={0}
              aria-label="Assessment roster"
            >
              <table className="workspace-table">
                <thead>
                  <tr>
                    <th scope="col">Learner</th>
                    <th scope="col">{descriptive ? "Observation" : "Score"}</th>
                    <th scope="col">Status</th>
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {book.data.students.map((student) => {
                    const score = currentScores.get(student.student_number);
                    const canEdit = book.data.term.is_open && !student.participation_closed;
                    return (
                      <tr key={student.student_number}>
                        <th scope="row">
                          {student.first_name} {student.last_name}
                          <small>{student.student_number}</small>
                        </th>
                        <td>
                          {score == null
                            ? "—"
                            : descriptive
                              ? score
                              : `${score} / ${item.max_score}`}
                        </td>
                        <td>
                          <span
                            className={`status-badge ${score == null ? "attention" : "success"}`}
                          >
                            {score == null ? "Missing" : "Entered"}
                          </span>
                          {student.participation_closed && <small>Participation ended</small>}
                        </td>
                        <td>
                          <button
                            type="button"
                            aria-haspopup="dialog"
                            onClick={() => setEditing(student)}
                            aria-label={`${canEdit ? "Edit" : "View"} score for ${student.first_name} ${student.last_name}`}
                          >
                            {canEdit ? "Edit score" : "View score"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {item && editing && (
            <ScoreEditor
              key={`${item.item_id}-${editing.student_number}`}
              student={editing}
              item={item}
              score={currentScores.get(editing.student_number)}
              descriptive={descriptive}
              open={book.data.term.is_open}
              assignmentId={assignmentId}
              termId={termId}
              revision={results?.find((result) => result.item_id === item.item_id &&
                result.student_number === editing.student_number)?.revision}
              token={token}
              onClose={() => setEditing(null)}
              onSaved={scoreSaved}
            />
          )}
          {!item && search && book.data.students.length > 0 && (
            <ul className="stack">
              {book.data.students.map((student) => (
                <li key={student.student_number} className="student-card">
                  <strong>
                    {student.first_name} {student.last_name}
                  </strong>
                  <span>{student.student_number}</span>
                </li>
              ))}
            </ul>
          )}
          {(item || search) && (
            <Pagination
              page={rosterPage}
              hasNext={rosterPage * book.data.limit < book.data.total}
              onChange={(nextPage) =>
                search
                  ? setSearchPage(nextPage)
                  : update({ termId, itemId: item.item_id, page: nextPage })
              }
            />
          )}
        </div>
      )}
    </section>
  );
}

export default function GradebookPage({ token }) {
  const { assignmentId } = useParams();
  return <GradebookContent key={assignmentId} assignmentId={assignmentId} token={token} />;
}
