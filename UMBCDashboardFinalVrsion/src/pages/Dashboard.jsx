import { useState, useEffect } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth, ROLES } from "../AuthContext";
import { api } from "../lib/api";
import UsersPanel from "../components/UsersPanel";
import DocumentsPanel from "../components/DocumentsPanel";
import StudentsPanel from "../components/StudentsPanel";
import GpaPanel from "../components/GpaPanel";
import SuccessPanel from "../components/SuccessPanel";
import ReportsPanel from "../components/ReportsPanel";
import BudgetingPanel from "../components/BudgetingPanel";
import ActivityPanel from "../components/ActivityPanel";
import CatalogPanel from "../components/CatalogPanel";
import DepartmentsPanel from "../components/DepartmentsPanel";
import DepartmentPage from "../components/DepartmentPage";
import FinancesPanel from "../components/FinancesPanel";
import DashboardHome from "../components/DashboardHome";
import CollaborationPanel from "../components/CollaborationPanel";
import AccessDenied from "../components/AccessDenied";
import GuestPreview from "../components/GuestPreview";
import umbcLogo from "../assets/umbc-wordmark.png";
import "./Dashboard.css";

const MAIN_PAGES = ["Dashboard", "Documents", "Students", "Student GPA", "Student Success", "Departments", "Finances", "Reports"];
const DEPT = "dept:"; // a department's page id is "dept:" + its name

export default function Dashboard() {
  const { user, profile, role, can, logout } = useAuth();
  const navigate = useNavigate();
  // A guest only gets the preview page; everyone else starts on the Dashboard.
  const [page, setPage] = useState(role === "guest" ? "Preview" : "Dashboard");
  const [dark, setDark] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [openDoc, setOpenDoc] = useState(null);
  const [toast, setToast] = useState("");
  const [departments, setDepartments] = useState([]); // names from the server's list; each gets a page
  const [sampleData, setSampleData] = useState(false); // SAMPLE_DATA in server/catalog.js

  useEffect(() => {
    if (!user || !can("view")) return; // only people who can see data get department pages
    api.get("/api/catalog").then((r) => { setDepartments(r.departments); setSampleData(r.sampleData === true); }).catch(() => setDepartments([]));
  }, [user]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  if (!user) return <Navigate to="/login" replace />;

  // What each role sees in the sidebar: a guest gets one preview page; everyone else gets the data pages
  // (workers see their own department's, with student names and codes hidden; admins also get the Admin section).
  const canView = can("view");
  const isGuest = !canView && !can("upload");
  const menu = isGuest
    ? [{ title: "Menu", items: [{ id: "Preview", label: "Preview" }] }]
    : [
    // "Budgeting" sits under Finances: admins and heads can set budgets there, workers only see their own department's.
    { title: "Menu", items: [...MAIN_PAGES.flatMap((id) => (id === "Finances" ? [id, "Budgeting"] : [id])), ...(can("collaborate") ? ["Collaboration"] : [])].map((id) => ({ id, label: id })) },
    ...(departments.length ? [{ title: "Departments", items: departments.map((n) => ({ id: DEPT + n, label: n })) }] : []),
    ...(can("manage_users") ? [{ title: "Admin", items: [{ id: "Users", label: "Users" }, ...(can("manage_catalog") ? [{ id: "Catalog", label: "Catalog" }] : []), { id: "Activity", label: "Activity" }] }] : can("manage_catalog") ? [{ title: "Admin", items: [{ id: "Catalog", label: "Catalog" }] }] : []),
  ];
  const pageTitle = isGuest ? "Preview" : page.startsWith(DEPT) ? page.slice(DEPT.length) : page;
  const roleLabel = ROLES[role]?.label ?? role;

  function go(item) {
    setOpenDoc(null);
    setPage(item);
    setMenuOpen(false);
  }

  function openDocument(id) {
    setOpenDoc(id);
    setPage("Documents");
  }

  function handleLogout() {
    logout();
    navigate("/login");
  }

  return (
    <div className={`dash ${dark ? "dark" : ""}`}>
    <div className="dash__shell">
    <aside className={`side ${menuOpen ? "side--open" : ""}`}>
    <div className="side__brand"><img src={umbcLogo} alt="UMBC" /></div>
    {menu.map((group) => (
      <nav key={group.title} aria-label={group.title}>
      <h3>{group.title}</h3>
      {group.items.map((item) => (
        <button key={item.id} className={`side__item ${item.id === "Students" || item.id === "Budgeting" ? "side__item--sub" : ""} ${page === item.id ? "is-active" : ""}`} onClick={() => go(item.id)}>
        {item.label}
        </button>
      ))}
      </nav>
    ))}
    <div className="side__profile">
    <span className="avatar">{user[0].toUpperCase()}</span>
    <div><strong>{profile?.fullName || user}</strong><small>{roleLabel}{profile?.department ? ` · ${profile.department}` : ""}{profile?.requestedRole === "department_head" ? " · head request pending" : ""}</small></div>
    </div>
    </aside>

    <section className="main">
    <header className="top">
    <button className="icon-btn menu-btn" onClick={() => setMenuOpen(!menuOpen)} aria-label="Toggle menu">☰</button>
    <h1 className="top__title">{pageTitle}</h1>
    <button className="icon-btn" onClick={() => setDark(!dark)} aria-label="Toggle dark mode">{dark ? "☀" : "☾"}</button>
    <button className="logout" onClick={handleLogout}>↪ Log Out</button>
    </header>

    {sampleData && (page === "Dashboard" || page === "Reports" || page === "Budgeting" || page.startsWith(DEPT)) && (
      <div className="sample-banner" role="note">Sample data - not real results</div>
    )}

    {/* key={page}: opening a different page remounts this wrapper, which replays the entrance animation */}
    <div className="page-enter" key={page}>
    {isGuest ? (
      <GuestPreview />
    ) : page === "Users" && can("manage_users") ? (
      <UsersPanel onToast={setToast} />
    ) : page === "Catalog" && can("manage_catalog") ? (
      <CatalogPanel onToast={setToast} />
    ) : page === "Activity" && can("manage_users") ? (
      <ActivityPanel />
    ) : page === "Collaboration" && can("collaborate") ? (
      <CollaborationPanel />
    ) : page === "Documents" ? (
      <DocumentsPanel key={openDoc ?? "list"} initialOpenId={openDoc} onToast={setToast} />
    ) : page === "Students" ? (
      <StudentsPanel onOpenDocument={openDocument} />
    ) : page === "Student GPA" ? (
      <GpaPanel />
    ) : page === "Student Success" ? (
      <SuccessPanel />
    ) : page === "Departments" ? (
      <DepartmentsPanel onOpenDepartment={(n) => go(DEPT + n)} />
    ) : page.startsWith(DEPT) ? (
      <DepartmentPage name={page.slice(DEPT.length)} onToast={setToast} />
    ) : (page === "Budgeting" || page === "Finances") && !can("budget_view") ? (
      // Money pages are for admins and department heads; everyone else is told who to ask.
      <AccessDenied page={page} onGoCollaboration={can("collaborate") ? () => go("Collaboration") : null} />
    ) : page === "Budgeting" ? (
      <BudgetingPanel onToast={setToast} />
    ) : page === "Finances" ? (
      <FinancesPanel />
    ) : page === "Reports" ? (
      <ReportsPanel />
    ) : page === "Dashboard" ? (
      <DashboardHome onOpenDocument={openDocument} onGoDocuments={() => go("Documents")} onToast={setToast} />
    ) : (
      <div className="panel card empty">
      <h2>{pageTitle}</h2>
      <p>This {pageTitle.toLowerCase()} view isn't built yet. Go back to the Dashboard to see your charts.</p>
      <button className="btn-accent" onClick={() => go("Dashboard")}>Back to Dashboard</button>
      </div>
    )}
    </div>
    </section>
    </div>
    {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
