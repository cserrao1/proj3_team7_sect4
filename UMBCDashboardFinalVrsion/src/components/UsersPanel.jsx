import { useEffect, useState } from "react";
import { useAuth, ROLES } from "../AuthContext";
import { api } from "../lib/api";

// Admin-only page: see every account, change roles and departments, approve head requests, remove users.
// Admins have no department; heads and workers need one of the listed departments.
export default function UsersPanel({ onToast }) {
  const { user, listUsers, updateUser, approveHead, declineHead, confirmEmail, deleteUser } = useAuth();
  const [users, setUsers] = useState(null); // null = still loading
  const [departments, setDepartments] = useState([]);
  // A role picked for someone with no department waits here until a department is chosen.
  const [pendingRole, setPendingRole] = useState({}); // { username: role }

  async function refresh() {
    try {
      setUsers(await listUsers());
    } catch (e) {
      onToast(e.message);
      setUsers((u) => u ?? []);
    }
  }
  useEffect(() => {
    refresh();
    api.get("/api/catalog").then((r) => setDepartments(r.departments || [])).catch(() => setDepartments([]));
  }, []);

  async function run(promise, message) {
    const result = await promise;
    if (result.ok) {
      await refresh();
      onToast(message);
    } else {
      onToast(result.error);
    }
    return result.ok;
  }

  const hasListedDepartment = (u) => !!u.department && departments.includes(u.department);
  const clearPending = (name) => setPendingRole(({ [name]: _, ...rest }) => rest);

  function handleRole(u, newRole) {
    if (newRole === u.role) return clearPending(u.name);
    if (newRole === "admin") {
      clearPending(u.name);
      return run(updateUser(u.name, { role: "admin" }), `${u.name} is now Admin${u.department ? " (department cleared)" : ""}`);
    }
    if (newRole === "guest") {
      clearPending(u.name); // guests aren't part of the organization, so they need no department
      return run(updateUser(u.name, { role: "guest" }), `${u.name} is now Guest`);
    }
    if (!hasListedDepartment(u)) {
      setPendingRole((p) => ({ ...p, [u.name]: newRole })); // ask for a department first
      return;
    }
    run(updateUser(u.name, { role: newRole }), `${u.name} is now ${ROLES[newRole].label}`);
  }

  async function handleDepartment(u, department) {
    if (!department) return;
    const role = pendingRole[u.name];
    const changes = role ? { role, department } : { department };
    const ok = await run(updateUser(u.name, changes), role ? `${u.name} is now ${ROLES[role].label} in ${department}` : `${u.name} moved to ${department}`);
    if (ok) clearPending(u.name);
  }

  function handleDelete(name) {
    if (!window.confirm(`Remove ${name}? They won't be able to log in anymore.`)) return;
    run(deleteUser(name), `${name} was removed`);
  }

  return (
    <div className="card">
      <div className="card__head">
        <h2>Users</h2>
        <span className="pill pill--shipped">{users ? users.length : "…"} total</span>
      </div>
      <p className="users__note">
        Role and department changes apply on that person's very next action. Admins don't belong to a department.
        People who asked to be a Department head work as Department workers until you approve them.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Username</th><th>Name</th><th>Department</th><th>Role</th><th>Request</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {users === null && <tr><td colSpan="6" className="none">Loading…</td></tr>}
            {(users || []).map((u) => {
              const isMe = u.name.toLowerCase() === user.toLowerCase();
              const shownRole = pendingRole[u.name] || u.role;
              const needsDept = !!pendingRole[u.name];
              return (
                <tr key={u.name}>
                  <td>
                    <span className="avatar sm">{u.name[0].toUpperCase()}</span>
                    {u.name} {isMe && <span className="pill pill--paid">You</span>}
                    {u.email && <small className="users__email">{u.email}</small>}
                    {u.emailPending && (
                      <span className="users__request">
                        <span className="pill pill--pending">Email not confirmed</span>
                        <button className="link" onClick={() => {
                          if (window.confirm(`Confirm ${u.name} without the email link? Only do this if you know ${u.email} is theirs.`)) {
                            run(confirmEmail(u.name), `${u.name} can now log in`);
                          }
                        }}>Confirm</button>
                      </span>
                    )}
                  </td>
                  <td>{u.fullName || <span className="users__muted">—</span>}</td>
                  <td>
                    {shownRole === "admin" || shownRole === "guest" ? (
                      <span className="users__muted">—</span>
                    ) : (
                      <>
                        <select
                          value={hasListedDepartment(u) ? u.department : ""}
                          disabled={isMe}
                          onChange={(e) => handleDepartment(u, e.target.value)}
                          aria-label={`Department for ${u.name}`}
                          className={needsDept ? "users__needs" : ""}
                        >
                          <option value="" disabled>{u.department && !hasListedDepartment(u) ? `${u.department} (deactivated or not on the list)` : "Choose a department…"}</option>
                          {departments.map((d) => <option key={d} value={d}>{d}</option>)}
                        </select>
                        {needsDept && <small className="users__hint">Choose a department to finish making them {ROLES[shownRole].label}.</small>}
                      </>
                    )}
                  </td>
                  <td>
                    <select
                      value={shownRole}
                      disabled={isMe}
                      onChange={(e) => handleRole(u, e.target.value)}
                      aria-label={`Role for ${u.name}`}
                    >
                      {Object.entries(ROLES).map(([key, r]) => (
                        <option key={key} value={key}>{r.label}</option>
                      ))}
                    </select>
                    {needsDept && <button className="link" onClick={() => clearPending(u.name)}>Cancel</button>}
                  </td>
                  <td>
                    {u.requestedRole === "department_head" ? (
                      <span className="users__request">
                        <span className="pill pill--pending">Head requested</span>{" "}
                        <button className="btn-accent" onClick={() => run(approveHead(u.name), `${u.name} is now a Department head`)}>Approve</button>
                        <button className="btn-ghost" onClick={() => run(declineHead(u.name), `${u.name}'s head request was declined; they stay a Department worker`)}>Decline</button>
                      </span>
                    ) : (
                      <span className="users__muted">—</span>
                    )}
                  </td>
                  <td>
                    {isMe ? (
                      <span className="users__muted">—</span>
                    ) : (
                      <button className="link" onClick={() => handleDelete(u.name)}>Remove</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
