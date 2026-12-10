import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";

// "Continue as guest" on the Log in and Create Account pages. Hidden when GUEST_VIEW is false
// in server/catalog.js (the server reports it as guestView in /api/catalog).
export default function GuestButton() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    api.get("/api/catalog").then((r) => setOn(r.guestView === true)).catch(() => setOn(false));
  }, []);
  if (!on) return null;
  return (
    <p className="form-alt">
      <Link to="/guest" className="btn btn--ghost">Continue as guest</Link>
      <span className="hint"> Totals only, no login needed.</span>
    </p>
  );
}
