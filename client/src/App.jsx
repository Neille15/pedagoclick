import { useEffect, useState } from "react";
import { NavLink, Navigate, Outlet, Route, Routes } from "react-router-dom";
import { useApi } from "./api.js";
import { Feedback } from "./ui.jsx";
import Login from "./Login.jsx";
import StudentList from "./StudentList.jsx";
import { Classes, Gradebook } from "./Classes.jsx";
import { Advisory, Report } from "./Reports.jsx";
import Admin from "./Admin.jsx";

const sessionKey = "pedagoclick.session";

function homeFor(role) {
  return role === "Admin" ? "/admin" : "/classes";
}

function ProtectedRoute({ role, allow }) {
  return allow.includes(role) ? <Outlet /> : <Navigate to={homeFor(role)} replace />;
}

export default function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem(sessionKey));
  const session = useApi(token ? "/auth/me" : null, token);
  const user = session.data;

  useEffect(() => {
    function endExpiredSession(event) {
      if (event.detail === token) {
        sessionStorage.removeItem(sessionKey);
        setToken(null);
      }
    }
    window.addEventListener("pedagoclick:session-ended", endExpiredSession);
    return () => window.removeEventListener("pedagoclick:session-ended", endExpiredSession);
  }, [token]);

  function updateSession(nextToken) {
    if (nextToken) sessionStorage.setItem(sessionKey, nextToken);
    else sessionStorage.removeItem(sessionKey);
    setToken(nextToken);
  }

  return (
    <>
      <header className="topbar no-print">
        <div className="shell bar-content">
          <NavLink className="brand" to="/">Pedagoclick</NavLink>
          {user && (
            <>
              <nav aria-label="Main navigation" className="actions">
                {user.user_role === "Admin" ? (
                  <><NavLink to="/admin">Admin tools</NavLink><NavLink to="/students">Students</NavLink></>
                ) : (
                  <><NavLink to="/classes">My classes</NavLink>
                    {user.user_role === "Adviser" && <NavLink to="/reports">Report cards</NavLink>}</>
                )}
              </nav>
              <div className="actions"><span>{user.full_name}</span>
                <button onClick={() => updateSession(null)}>Sign out</button></div>
            </>
          )}
        </div>
      </header>
      <main className="shell content">
        {!token ? <Routes>
          <Route path="/login" element={<Login onLogin={updateSession} />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes> : !user ? (
          <section className="panel stack">
            <Feedback state={session} />
            {session.error && <button onClick={() => updateSession(null)}>Back to sign in</button>}
          </section>
        ) : (
          <Routes>
            <Route element={<ProtectedRoute role={user.user_role} allow={["Admin"]} />}>
              <Route path="/admin" element={<Admin token={token} user={user} />} />
              <Route path="/students" element={<StudentList token={token} />} />
            </Route>
            <Route element={<ProtectedRoute role={user.user_role} allow={["SubjectTeacher", "Adviser"]} />}>
              <Route path="/classes" element={<Classes token={token} />} />
              <Route path="/classes/:assignmentId" element={<Gradebook token={token} />} />
            </Route>
            <Route element={<ProtectedRoute role={user.user_role} allow={["Adviser"]} />}>
              <Route path="/reports" element={<Advisory token={token} />} />
              <Route path="/reports/:studentNumber" element={<Report token={token} />} />
            </Route>
            <Route path="*" element={<Navigate to={homeFor(user.user_role)} replace />} />
          </Routes>
        )}
      </main>
    </>
  );
}
