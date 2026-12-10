import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../AuthContext";
import { api } from "../lib/api";
import GuestButton from "../components/GuestButton";
import umbcLogo from "../assets/umbc-wordmark.png";
import "./Pages.css";

export default function Login() {
  const { user, login } = useAuth();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Set when the password was right but the email isn't confirmed: { username, password, email }.
  const [waiting, setWaiting] = useState(null);
  const [notice, setNotice] = useState("");

  // Already logged in? Go straight to the dashboard.
  if (user) return <Navigate to="/dashboard" replace />;

  async function handleSubmit(e) {
    e.preventDefault();
    const form = new FormData(e.target);
    setBusy(true);
    setError("");
    setNotice("");
    const username = form.get("username");
    const password = form.get("password");
    const result = await login(username, password);
    setBusy(false);
    setWaiting(result.needsVerification ? { username, password, email: result.email } : null);
    if (!result.ok) setError(result.error);
    // On success `user` is set and the redirect above takes over.
  }

  async function handleResend(e) {
    e.preventDefault();
    const email = new FormData(e.target).get("email").trim();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const d = await api.post("/api/auth/resend-verification", { username: waiting.username, password: waiting.password, email });
      setWaiting((w) => ({ ...w, email: d.email }));
      setNotice(`We sent a new link to ${d.email}.`);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  return (
    <main className="page page--login">
      <div className="auth-card">
      <div className="auth-card__brand"><img src={umbcLogo} alt="UMBC" /></div>
      <div className="auth-card__body">
      <h1>Welcome Back</h1>
      <p className="lead">Log in with your username and password to open your dashboard.</p>

      <form className="form" onSubmit={handleSubmit}>
        {error && <p className="form-error" role="alert">{error}</p>}
        <label>
          Username
          <input name="username" type="text" autoComplete="username" required />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        <button type="submit" className="btn" disabled={busy}>
          {busy ? "Logging in…" : "Log in"}
        </button>
      </form>

      {waiting && (
        <form className="form form--resend" onSubmit={handleResend}>
          {notice && <p className="thanks" role="status">{notice}</p>}
          <label>
            Send a new link to
            <input key={waiting.email} name="email" type="email" defaultValue={waiting.email} maxLength={191} required />
            <span className="hint">Mistyped your email? Correct it here.</span>
          </label>
          <button type="submit" className="btn" disabled={busy}>Send a new link</button>
        </form>
      )}

      <p className="form-alt">
        New here? <Link to="/signup">Create an account</Link>
      </p>
      <GuestButton />
      </div>
      </div>
    </main>
  );
}
