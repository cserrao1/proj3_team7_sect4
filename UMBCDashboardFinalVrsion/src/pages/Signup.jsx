import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth, ROLES } from "../AuthContext";
import { api } from "../lib/api";
import GuestButton from "../components/GuestButton";
import umbcLogo from "../assets/umbc-wordmark.png";
import "./Pages.css";

// Roles a person can pick when signing up (never Admin). Guest and Department worker apply at once.
// Department head is a request: the account starts as a department worker until an admin approves it.
const SIGNUP_ROLES = ["guest", "department_worker", "department_head"];

export default function Signup() {
  const { user, signup } = useAuth();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [role, setRole] = useState("department_worker");
  const [departments, setDepartments] = useState([]); // the active departments, from the server (admins manage them on the Catalog page)
  const [hasUsers, setHasUsers] = useState(true); // until the server says otherwise, assume this isn't the first account
  const [emailOn, setEmailOn] = useState(false); // the server sends a confirmation link, so ask for an email
  const [sentTo, setSentTo] = useState(""); // set once the link has been sent

  useEffect(() => {
    api
      .get("/api/catalog")
      .then((r) => {
        setDepartments(r.departments || []);
        setHasUsers(r.hasUsers !== false);
        setEmailOn(r.emailVerification === true);
      })
      .catch(() => setDepartments([])); // the form then says it can't load the list
  }, []);

  if (user) return <Navigate to="/dashboard" replace />;

  const first = !hasUsers; // the very first account becomes the admin: no role or department needed

  async function handleSubmit(e) {
    e.preventDefault();
    const form = new FormData(e.target);
    if (form.get("password") !== form.get("confirm")) {
      setError("Passwords don't match.");
      return;
    }
    setBusy(true);
    setError("");
    const result = await signup(
      form.get("username"),
      form.get("password"),
      first ? undefined : role,
      first ? { fullName: form.get("fullName") || "" } : { fullName: form.get("fullName"), department: form.get("department"), email: form.get("email") ?? undefined }
    );
    setBusy(false);
    if (!result.ok) setError(result.error);
    else if (result.needsVerification) setSentTo(result.email);
    // Otherwise you're logged in and sent to the dashboard automatically.
  }

  if (sentTo) {
    return (
      <main className="page page--login">
        <div className="auth-card">
        <div className="auth-card__brand"><img src={umbcLogo} alt="UMBC" /></div>
        <div className="auth-card__body">
        <h1>Check Your Email</h1>
        <p className="lead">
          We sent a confirmation link to <strong>{sentTo}</strong>. Open it within 24 hours, then log in.
        </p>
        <p>Nothing there? Check the spam folder. To send it again or fix a mistyped address, log in with your new username and password.</p>
        <p className="form-alt"><Link to="/login">Go to log in</Link></p>
        </div>
        </div>
      </main>
    );
  }

  return (
    <main className="page page--login">
      <div className="auth-card">
      <div className="auth-card__brand"><img src={umbcLogo} alt="UMBC" /></div>
      <div className="auth-card__body">
      <h1>Create Account</h1>
      <p className="lead">
        {first ? "This is the first account, so it becomes the admin." : "Pick a username and password to get started."}
      </p>

      <form className="form" onSubmit={handleSubmit}>
        {error && <p className="form-error" role="alert">{error}</p>}
        <label>
          Username
          <input name="username" type="text" autoComplete="username" minLength={3} required />
          <span className="hint">At least 3 characters.</span>
        </label>
        {emailOn && !first && (
          <label>
            Email
            <input name="email" type="email" autoComplete="email" maxLength={191} required />
            <span className="hint">We'll send a link you have to open before you can log in.</span>
          </label>
        )}
        <label>
          Password
          <input name="password" type="password" autoComplete="new-password" minLength={8} required />
          <span className="hint">At least 8 characters.</span>
        </label>
        <label>
          Confirm password
          <input name="confirm" type="password" autoComplete="new-password" required />
        </label>
        <label>
          Your name
          <input name="fullName" type="text" autoComplete="name" minLength={2} maxLength={100} required={!first} />
          <span className="hint">{first ? "Your full name (optional for the admin account)." : "Your full name."}</span>
        </label>
        {!first && (
          <>
            <label>
              Role
              <select name="role" value={role} onChange={(e) => setRole(e.target.value)}>
                {SIGNUP_ROLES.map((key) => <option key={key} value={key}>{ROLES[key].label}</option>)}
              </select>
              <span className="hint">
                {role === "department_head"
                  ? "An admin has to approve a Department head request. Until then your account works as a Department worker."
                  : ROLES[role].desc}
              </span>
            </label>
            {role !== "guest" && <label>
              Department
              <select name="department" defaultValue="" required>
                <option value="" disabled>Select your department</option>
                {departments.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
              <span className="hint">{departments.length ? "The department you work in." : "Couldn't load the department list. Check the server is running, then reload this page."}</span>
            </label>}
          </>
        )}
        <button type="submit" className="btn" disabled={busy}>
          {busy ? "Creating account…" : "Sign up"}
        </button>
      </form>

      <p className="form-alt">
        Already have an account? <Link to="/login">Log in</Link>
      </p>
      <GuestButton />
      </div>
      </div>
    </main>
  );
}
