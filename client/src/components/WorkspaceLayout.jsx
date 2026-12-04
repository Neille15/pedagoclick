import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { BarChart3, BookOpen, ChevronDown, ClipboardList, Contact, GraduationCap, LayoutDashboard, Menu, Search, Settings, UserRound } from "lucide-react";
import Appearance from "./Appearance.jsx";
import WorkspaceFinder from "./WorkspaceFinder.jsx";
import { roleNames } from "../lib/roles.js";
import { Filter, LoadingStatus } from "./UiControls.jsx";
import { useAcademicParams } from "../hooks/useAcademicParams.js";

export default function WorkspaceLayout({ token, user, advisoryYears, context, onSignOut, children }) {
  const [open, setOpen] = useState(false);
  const [finder, setFinder] = useState(false);
  const [scrolledDown, setScrolledDown] = useState(false);
  const [hoverReveal, setHoverReveal] = useState(false);
  const brand = useRef(null);
  const menu = useRef(null);
  const content = useRef(null);
  const { pathname } = useLocation();
  const previousPath = useRef(pathname);
  const { params, update } = useAcademicParams();
  const admin = user.user_role === "Admin";
  const adviser = user.user_role === "Adviser";
  const period = context?.periods.find((row) => row.id === context.periodId);
  const year = context?.years.find((row) => row.id === context.yearId);
  const selectedYear = year?.id ?? Number(params.get("yearId"));
  const advisoryYear = advisoryYears?.find((row) => row.school_year_id === selectedYear)?.school_year_id
    ?? advisoryYears?.[0]?.school_year_id;
  const analyticsPath = context?.periodId && (admin || year?.teaches)
    ? `/analytics?yearId=${context.yearId}&periodId=${context.periodId}` : "/analytics";
  const destinations = [
    { path: "/overview", label: "Overview", Icon: LayoutDashboard },
    ...(admin ? [
      { path: analyticsPath, label: "Analysis Dashboard", Icon: BarChart3 },
      { path: "/admin", label: "Admin tools", Icon: Settings },
      { path: "/students", label: "Students", Icon: Contact },
    ] : [
      { path: "/classes", label: "My classes", Icon: GraduationCap },
      { path: analyticsPath, label: "My Teaching Dashboard", Icon: BarChart3 },
      ...(adviser ? [
        { path: "/advisory-dashboard", label: "Advisory Dashboard", Icon: ClipboardList },
        { path: "/reports", label: "Advisory report cards", Icon: BookOpen },
      ] : []),
    ]),
  ];

  useEffect(() => {
    function shortcuts(event) {
      if (event.key === "/" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.defaultPrevented &&
        !document.querySelector("dialog[open]") && !event.target.closest?.("input,select,textarea,[contenteditable]")) {
        event.preventDefault();
        setFinder(true);
      }
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, []);

  useEffect(() => {
    let lastPosition = Math.max(0, window.scrollY);
    function onScroll() {
      const position = Math.max(0, window.scrollY);
      if (position <= 64 || Math.abs(position - lastPosition) >= 8) {
        setScrolledDown(position > 64 && position > lastPosition);
        lastPosition = position;
      }
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useLayoutEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    window.scrollTo({ top: 0, behavior: "instant" });
    content.current?.focus({ preventScroll: true });
  }, [pathname]);

  function focusContent() {
    setOpen(false);
    content.current?.focus({ preventScroll: true });
  }

  const headerAway = scrolledDown && !open && !finder && !hoverReveal;

  return <div className="workspace">
    <a className="skip no-print" href="#workspace-content">Skip to content</a>
    <header className="workspace-header no-print" data-away={headerAway}
      onPointerLeave={(event) => { if (event.pointerType === "mouse") setHoverReveal(false); }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open && !event.defaultPrevented) {
          setOpen(false);
          menu.current?.focus();
        }
      }}>
      <div className="workspace-reveal-edge" aria-hidden="true"
        onPointerEnter={(event) => { if (event.pointerType === "mouse") setHoverReveal(true); }} />
      <button type="button" className="workspace-reveal" aria-label="Show top navigation"
        aria-controls="workspace-header-content" onClick={() => {
          setScrolledDown(false);
          brand.current?.focus({ preventScroll: true });
        }}><ChevronDown size={18} aria-hidden="true" /></button>
      <div className="workspace-header-content" id="workspace-header-content">
        <div className="shell">
          <div className="workspace-topbar">
            <NavLink to="/overview" ref={brand} className="brand" onClick={focusContent}>
              <span className="workspace-logo"><BookOpen size={21} aria-hidden="true" /></span>
              <span>Pedago<span className="brand-accent">click</span></span>
            </NavLink>
            <button type="button" ref={menu} className="workspace-menu" aria-expanded={open} aria-controls="workspace-nav"
              onClick={() => setOpen(!open)}><Menu aria-hidden="true" size={18} />Menu</button>
            <div className="workspace-actions">
              <button type="button" className="workspace-search" aria-haspopup="dialog" onClick={() => setFinder(true)}>
                <Search size={17} aria-hidden="true" /> Search workspace <kbd aria-hidden="true">/</kbd>
              </button>
              <Appearance />
              <details className="workspace-account" onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
              }} onKeyDown={(event) => {
                if (event.key === "Escape" && event.currentTarget.open) {
                  event.preventDefault();
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector("summary")?.focus();
                }
              }}>
                <summary>
                  <UserRound size={17} aria-hidden="true" /><span>{user.full_name}</span>
                  <ChevronDown className="workspace-account-chevron" size={16} aria-hidden="true" />
                </summary>
                <div className="account-menu">
                  <span className="muted">{roleNames[user.user_role]}</span>
                  <NavLink to="/profile" onClick={(event) => {
                    event.currentTarget.closest("details").open = false;
                    focusContent();
                  }}>My profile</NavLink>
                  <button type="button" onClick={onSignOut}>Sign out</button>
                </div>
              </details>
            </div>
          </div>
          <nav id="workspace-nav" className={open ? "workspace-nav expanded" : "workspace-nav"} aria-label="Main navigation">
            {destinations.map(({ path, label, Icon }) => <NavLink key={label} to={path} onClick={focusContent}>
              <Icon size={17} aria-hidden="true" />{label}
            </NavLink>)}
          </nav>
        </div>
      </div>
    </header>
    {year &&
      <section className="shell workspace-context no-print" aria-label="Workspace academic context">
        <div className="filter-bar">
          <Filter label="Workspace school year" value={year.id} options={context.years}
            onChange={(yearId) => update({ yearId, periodId: null, sectionId: null })} />
          <Filter label="Workspace grading period" value={period?.id}
            options={context.periods.filter((row) => row.yearId === year.id)} placeholder={period ? undefined : "No grading periods"}
            onChange={(periodId) => update({ yearId: year.id, periodId })} />
        </div>
      </section>}
    <main id="workspace-content" ref={content} tabIndex={-1} className="shell content">
      <Suspense fallback={<LoadingStatus>Loading page…</LoadingStatus>}>
        <div key={pathname} className="workspace-page">{children}</div>
      </Suspense>
    </main>
    {finder && <WorkspaceFinder token={token} role={user.user_role}
      destinations={[...destinations, { path: "/profile", label: "My profile" }]}
      advisoryYear={advisoryYear} periodId={period} onClose={() => setFinder(false)} />}
  </div>;
}
