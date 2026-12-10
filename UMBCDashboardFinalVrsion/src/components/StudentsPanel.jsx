import { Fragment, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../AuthContext";

// Every unique student (name + student code) saved from document uploads, and the documents each one is in.
export default function StudentsPanel({ onOpenDocument }) {
  const { seesStudents } = useAuth(); // admins and department heads only
  const [students, setStudents] = useState(null); // null = still loading
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState(null); // student whose documents are showing
  const [docsByStudent, setDocsByStudent] = useState({}); // id -> list of documents, or "error"

  useEffect(() => {
    api
      .get("/api/students")
      .then((r) => setStudents(r.students))
      .catch((e) => {
        setError(e.message);
        setStudents([]);
      });
  }, []);

  function toggle(id) {
    if (openId === id) return setOpenId(null);
    setOpenId(id);
    if (docsByStudent[id]) return;
    api
      .get(`/api/students/${id}/documents`)
      .then((r) => setDocsByStudent((m) => ({ ...m, [id]: r.documents })))
      .catch(() => setDocsByStudent((m) => ({ ...m, [id]: "error" })));
  }

  const shown = useMemo(() => {
    const term = seesStudents ? search.trim().toLowerCase() : "";
    if (!term || !students) return students || [];
    return students.filter((s) => s.name.toLowerCase().includes(term) || s.code.toLowerCase().includes(term));
  }, [students, search]);

  return (
    <div className="card">
      <div className="card__head">
        <h2>Students</h2>
        <span className="pill pill--shipped">{students ? students.length : "…"} unique</span>
      </div>

      <p className="users__note">
        Each student appears once, identified by their name and student code. New students are added automatically
        the first time a document is uploaded for them. Click "View documents" to see which data each student is in.
      </p>

      {error && <p className="docs__warn">{error}</p>}

      <div className="docs__bar">
        <label className="docs__scan">
          Search{" "}
          {seesStudents && <input type="text" value={search} placeholder="Name or code" onChange={(e) => setSearch(e.target.value)} />}
        </label>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Student name</th><th>Code</th><th>Documents</th><th>First added</th><th>Last upload</th><th></th></tr>
          </thead>
          <tbody>
            {students === null && <tr><td colSpan="6" className="none">Loading…</td></tr>}
            {shown.map((s) => {
              const docs = docsByStudent[s.id];
              return (
                <Fragment key={s.id}>
                  <tr>
                    <td>{seesStudents ? s.name : "[Redacted]"}</td>
                    <td>{seesStudents ? s.code : "[Redacted]"}</td>
                    <td>{s.documentCount}</td>
                    <td>{s.addedAt ? new Date(s.addedAt).toLocaleDateString() : "—"}</td>
                    <td>{s.lastUploadAt ? new Date(s.lastUploadAt).toLocaleDateString() : <span className="users__muted">none</span>}</td>
                    <td>
                      <button className="link" onClick={() => toggle(s.id)}>
                        {openId === s.id ? "Hide documents" : "View documents"}
                      </button>
                    </td>
                  </tr>
                  {openId === s.id && (
                    <tr>
                      <td colSpan="6">
                        {!docs && "Loading…"}
                        {docs === "error" && <span className="docs__warn">Couldn't load this student's documents.</span>}
                        {Array.isArray(docs) && docs.length === 0 && <span className="users__muted">No documents.</span>}
                        {Array.isArray(docs) && docs.length > 0 && (
                          <ul className="students__docs">
                            {docs.map((d) => (
                              <li key={d.id}>
                                <button className="link" onClick={() => onOpenDocument?.(d.id)}>{d.name}</button>{" "}
                                <span className="users__muted">{d.uploadedAt ? new Date(d.uploadedAt).toLocaleDateString() : ""}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {students && shown.length === 0 && (
              <tr>
                <td colSpan="6" className="none">
                  {students.length === 0
                    ? "No students yet. Upload a document with a student name and code to add one."
                    : "No students match that search."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
