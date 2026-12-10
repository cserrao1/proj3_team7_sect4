import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../AuthContext";

// Merged from Charles's version (v24), adapted to this project's rules: student codes are 2 letters +
// 4 digits, departments and resources come only from the server's catalog, and the department is
// limited to your own unless you're an admin. Each record is saved as one row in that department's
// "Manual entries" document, so it counts in the charts like a row from an uploaded file.

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// Same rule as the code box on the upload form: 2 letters, then 4 digits (AB1234).
const cleanCode = (value) => {
  const v = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const letters = v.slice(0, 2).replace(/[^A-Z]/g, "");
  const digits = letters.length === 2 ? v.slice(2).replace(/\D/g, "").slice(0, 4) : "";
  return letters + digits;
};

// After saving, the name and code clear so the next student can be entered; department, resource and date stay.
export default function ManualEntry({ onSaved, onToast }) {
  const { role, profile } = useAuth();
  const isAdmin = role === "admin";
  const [catalog, setCatalog] = useState({ departments: [], resources: [] });
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [department, setDepartment] = useState(isAdmin ? "" : profile?.department || "");
  const [resource, setResource] = useState("");
  const [date, setDate] = useState(today());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const nameRef = useRef(null);

  useEffect(() => {
    api.get("/api/catalog")
      .then((r) => setCatalog({ departments: r.departments || [], resources: r.resources || [] }))
      .catch(() => {});
  }, []);

  // Admins pick any department; heads and workers only their own.
  const departments = isAdmin ? catalog.departments : catalog.departments.filter((d) => d === profile?.department);

  async function submit(e) {
    e.preventDefault();
    if (!name.trim()) return setError("Enter the student's name.");
    if (!/^[A-Z]{2}\d{4}$/.test(code)) return setError("The student code must be 2 letters followed by 4 numbers (e.g. AB1234).");
    if (!department) return setError(isAdmin ? "Choose a department." : "Your account has no department. Ask an admin to set one.");
    if (!resource) return setError("Choose a resource.");
    setBusy(true);
    setError("");
    try {
      const res = await api.post("/api/entries", { studentName: name, studentCode: code, department, resource, date });
      onToast?.(res?.newStudent ? `Record saved · ${name.trim()} added as a new student` : "Record saved");
      onSaved?.();
      setName("");
      setCode("");
      nameRef.current?.focus();
    } catch (err) {
      setError(err.message || "Couldn't save that record.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card entry">
      <div className="card__head"><h2>Enter a record by hand</h2></div>
      <p className="users__note">
        Fill in who used which resource. Each record counts in the charts the same way a row in an uploaded file does.
      </p>
      <form onSubmit={submit} className="entry__form">
        <label>
          Student name
          <input ref={nameRef} type="text" value={name} disabled={busy} placeholder="Jane Doe" autoComplete="off"
            onChange={(e) => { setName(e.target.value); setError(""); }} />
        </label>
        <label>
          Student code (e.g. AB1234)
          <input type="text" inputMode="text" autoCapitalize="characters" maxLength={6} value={code} disabled={busy}
            placeholder="AB1234" autoComplete="off" onChange={(e) => { setCode(cleanCode(e.target.value)); setError(""); }} />
        </label>
        <label>
          Department
          <select value={department} disabled={busy || !isAdmin} onChange={(e) => { setDepartment(e.target.value); setError(""); }}>
            {isAdmin && <option value="">Choose a department</option>}
            {!isAdmin && !department && <option value="">No department on your account</option>}
            {departments.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label>
          Resource
          <select value={resource} disabled={busy} onChange={(e) => { setResource(e.target.value); setError(""); }}>
            <option value="">Choose a resource</option>
            {catalog.resources.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label>
          Date
          <input type="date" value={date} disabled={busy} onChange={(e) => setDate(e.target.value)} />
        </label>
        <button type="submit" className="btn-accent entry__save" disabled={busy}>{busy ? "Saving…" : "Save record"}</button>
      </form>
      {error && <p className="docs__warn" role="alert">{error}</p>}
    </div>
  );
}
