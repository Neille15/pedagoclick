import { useEffect, useState } from "react";
import { api } from "../lib/httpClient.js";
import { discardOfflineGrade, pendingGrades, syncPendingGrades } from "../lib/offlineGrades.js";

export default function OfflineGradeStatus({ token }) {
  const [drafts, setDrafts] = useState([]);
  const [backup, setBackup] = useState(null);

  useEffect(() => {
    let active = true;
    function updateBackup(event) {
      setBackup(event.detail);
    }
    async function refresh() {
      try {
        await syncPendingGrades(api, token);
        const pending = await pendingGrades(token);
        if (active) setDrafts(pending);
      } catch { /* Browsers that disable local storage can still use online grade entry. */ }
    }
    window.addEventListener("pedagoclick:backup", updateBackup);
    window.addEventListener("pedagoclick:grades-updated", refresh);
    window.addEventListener("online", refresh);
    const timer = setInterval(refresh, 12000);
    void refresh();
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("pedagoclick:backup", updateBackup);
      window.removeEventListener("pedagoclick:grades-updated", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [token]);

  const conflicts = drafts.filter((entry) => entry.error);
  return <>
    {backup && <p className="notice" role="status">
      Using the school database copy from {new Date(backup).toLocaleString("en-PH")}.
      Grade edits will sync when the main database returns.
    </p>}
    {drafts.length > 0 && <details className="notice">
      <summary>{drafts.length} saved grade {drafts.length === 1 ? "draft" : "drafts"} · {conflicts.length} need review</summary>
      <ul className="stack">{drafts.map((entry) => (
        <li key={entry.id}>
          {entry.draft.studentNumber} · Assessment {entry.draft.itemId} · {entry.draft.level ?? entry.draft.score}
          {entry.error ? <>
            <p>{entry.error}</p>
            <button type="button" onClick={async () => {
              await discardOfflineGrade(entry);
              setDrafts((current) => current.filter((draft) => draft.id !== entry.id));
            }}>Discard draft</button>
          </> : <p>Pending sync</p>}
        </li>
      ))}</ul>
    </details>}
  </>;
}
