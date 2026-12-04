import { roleNames } from "./lib/roles.js";
import { lazy, useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import {
  matchPath,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { SESSION_ENDED_EVENT } from "./lib/httpClient.js";
import { forgetOfflineSession } from "./lib/offlineGrades.js";
import OfflineGradeStatus from "./components/OfflineGradeStatus.jsx";
import { useApi } from "./hooks/useApi.js";
import { Feedback } from "./components/UiControls.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import ClassesPage from "./pages/ClassesPage.jsx";
import GradebookPage from "./pages/GradebookPage.jsx";
import AdvisoryReportsPage from "./pages/AdvisoryReportsPage.jsx";
import StudentReportPage from "./pages/StudentReportPage.jsx";
import AnalyticsPage from "./pages/AnalyticsPage.jsx";
import AdvisoryDashboardPage from "./pages/AdvisoryDashboardPage.jsx";
import WorkspaceLayout from "./components/WorkspaceLayout.jsx";
import OverviewPage from "./pages/OverviewPage.jsx";
import NeedsAttentionPage from "./pages/NeedsAttentionPage.jsx";
import { ATTENTION_ROUTE } from "./features/overview/attention.js";

const SESSION_STORAGE_KEY = "pedagoclick.session";
const AdminPage = lazy(() => import("./pages/AdminPage.jsx"));
const StudentsPage = lazy(() => import("./pages/StudentsPage.jsx"));

const DEFAULT_SIGNED_IN_PATH = "/overview";

function ProtectedRoute({ role, allow }) {
  return allow.includes(role) ? <Outlet /> : <Navigate to={DEFAULT_SIGNED_IN_PATH} replace />;
}

export default function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const [overviewAttempt, setOverviewAttempt] = useState(0);
  const [token, setToken] = useState(() => sessionStorage.getItem(SESSION_STORAGE_KEY));
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const session = useApi(token ? "/auth/me" : null, token, sessionAttempt);
  const user = session.data;
  const [message, setMessage] = useState("");
  const [advisoryAccessAttempt, setAdvisoryAccessAttempt] = useState(0);
  const years = useApi(
    user?.user_role === "Adviser" ? "/advisory/years" : null,
    token,
    advisoryAccessAttempt,
  );
  const overviewPage =
    location.pathname === DEFAULT_SIGNED_IN_PATH ||
    (user?.user_role !== "Admin" && matchPath(ATTENTION_ROUTE, location.pathname));
  const contextQuery = new URLSearchParams();
  const routeParams = new URLSearchParams(location.search);
  for (const key of ["yearId", "periodId"]) {
    if (routeParams.has(key)) contextQuery.set(key, routeParams.get(key));
  }
  const workspace = useApi(
    user && overviewPage ? `/workspace?${contextQuery}` : null,
    token,
    overviewAttempt,
  );

  useEffect(() => {
    function endExpiredSession(event) {
      if (event.detail === token) {
        void forgetOfflineSession(token).catch(() => {});
        sessionStorage.removeItem(SESSION_STORAGE_KEY);
        setMessage("Your session ended. Sign in again to continue.");
        setToken(null);
      }
    }
    window.addEventListener(SESSION_ENDED_EVENT, endExpiredSession);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, endExpiredSession);
  }, [token]);

  function updateSession(nextToken) {
    if (nextToken) sessionStorage.setItem(SESSION_STORAGE_KEY, nextToken);
    else {
      if (token) void forgetOfflineSession(token).catch(() => {});
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
    setMessage("");
    setToken(nextToken);
  }

  if (!token)
    return (
      <Routes>
        <Route path="/login" element={<LoginPage onLogin={updateSession} message={message} />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );

  if (!user)
    return (
      <main className="shell content">
        <section className="login panel stack">
          <h1>Opening your workspace</h1>
          <Feedback state={session} loadingMessage="Checking your session…" />
          {session.error && (
            <div className="actions">
              <button onClick={() => setSessionAttempt((value) => value + 1)}>Try again</button>
              <button className="back-button" onClick={() => updateSession(null)}>
                <ArrowLeft size={18} aria-hidden="true" /> Back to sign in
              </button>
            </div>
          )}
        </section>
      </main>
    );

  return (
    <WorkspaceLayout
      token={token}
      user={user}
      advisoryYears={years.data}
      context={workspace.data ?? workspace.previousData}
      onSignOut={() => updateSession(null)}
    >
      {user.user_role !== "Admin" && <OfflineGradeStatus key={token} token={token} />}
      {years.error && (
        <div className="notice no-print" role="alert">
          Advisory access could not be checked.{" "}
          <button onClick={() => setAdvisoryAccessAttempt((value) => value + 1)}>Retry</button>
        </div>
      )}
      <Routes>
        <Route
          path="/overview"
          element={
            <OverviewPage
              state={workspace}
              user={user}
              onRetry={() => {
                navigate(DEFAULT_SIGNED_IN_PATH, { replace: true });
                setOverviewAttempt((value) => value + 1);
              }}
            />
          }
        />
        <Route element={<ProtectedRoute role={user.user_role} allow={["Admin"]} />}>
          <Route path="/admin" element={<AdminPage token={token} user={user} />} />
          <Route path="/students" element={<StudentsPage token={token} />} />
        </Route>
        <Route
          element={<ProtectedRoute role={user.user_role} allow={["SubjectTeacher", "Adviser"]} />}
        >
          <Route path="/classes" element={<ClassesPage token={token} />} />
          <Route path="/classes/:assignmentId" element={<GradebookPage token={token} />} />
          <Route
            path={ATTENTION_ROUTE}
            element={
              <NeedsAttentionPage
                state={workspace}
                onRetry={() => setOverviewAttempt((value) => value + 1)}
              />
            }
          />
        </Route>
        <Route element={<ProtectedRoute role={user.user_role} allow={["Adviser"]} />}>
          <Route path="/reports" element={<AdvisoryReportsPage token={token} years={years} />} />
          <Route path="/reports/:studentNumber" element={<StudentReportPage token={token} />} />
          <Route path="/advisory-dashboard" element={<AdvisoryDashboardPage token={token} />} />
        </Route>
        <Route
          element={
            <ProtectedRoute role={user.user_role} allow={["Admin", "SubjectTeacher", "Adviser"]} />
          }
        >
          <Route
            path="/analytics"
            element={<AnalyticsPage token={token} admin={user.user_role === "Admin"} />}
          />
        </Route>
        <Route
          path="/profile"
          element={
            <section className="panel stack">
              <h1>My profile</h1>
              <dl className="profile">
                {[
                  ["Full name", user.full_name],
                  ["Username", user.username],
                  ["Role", roleNames[user.user_role]],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          }
        />
        <Route path="*" element={<Navigate to={DEFAULT_SIGNED_IN_PATH} replace />} />
      </Routes>
    </WorkspaceLayout>
  );
}
