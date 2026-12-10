import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import umbcLogo from "../assets/umbc-wordmark.png";
import "./Pages.css";

// Where the emailed link lands. Confirming takes a button press, so a mail scanner that only opens
// links can't confirm an account by itself.
export default function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(""); // the username, once done

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const d = await api.post("/api/auth/verify-email", { token });
      setConfirmed(d.username);
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  }

  return (
    <main className="page page--login">
      <div className="auth-card">
      <div className="auth-card__brand"><img src={umbcLogo} alt="UMBC" /></div>
      <div className="auth-card__body">
      {confirmed ? (
        <>
          <h1>Email Confirmed</h1>
          <p className="lead">The account <strong>{confirmed}</strong> is ready. You can log in now.</p>
          <p className="form-alt"><Link to="/login">Log in</Link></p>
        </>
      ) : (
        <>
          <h1>Confirm Your Email</h1>
          <p className="lead">
            {token ? "Press the button to finish setting up your account." : "This link is incomplete. Open the full link from your email."}
          </p>
          <div className="form">
            {error && <p className="form-error" role="alert">{error}</p>}
            {token && (
              <button type="button" className="btn" disabled={busy} onClick={confirm}>
                {busy ? "Confirming…" : "Confirm my email"}
              </button>
            )}
          </div>
          <p className="form-alt"><Link to="/login">Back to log in</Link></p>
        </>
      )}
      </div>
      </div>
    </main>
  );
}
