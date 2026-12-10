import { createContext, useContext, useEffect, useState } from "react";
import { api, setUnauthorizedHandler } from "./lib/api";

const AuthContext = createContext(null);

// The four roles and what each may do. The server enforces the same table on every request;
// this copy only decides what the interface shows.
export const ROLES = {
  admin: {
    label: "Admin",
    desc: "Everything, including managing user accounts.",
    can: ["view", "upload", "edit", "view_raw", "manage_users", "budget_view", "budget", "manage_catalog", "collaborate"],
  },
  department_head: {
    label: "Department head",
    desc: "Everything except managing user accounts.",
    can: ["view", "upload", "edit", "view_raw", "budget_view", "budget", "collaborate"],
  },
  department_worker: {
    label: "Department worker",
    desc: "Can view their own department's pages (student names and codes are hidden), upload new documents and message the team, but can't edit or delete anything or open Budgeting and Finances.",
    can: ["view", "upload", "collaborate"],
  },
  guest: {
    label: "Guest",
    desc: "For people outside the organization: sees a preview made of sample data only.",
    can: [],
  },
};

// Who may see students' names and codes (the server applies the same rule and sends "[Redacted]" to
// everyone else). Only admins and department heads: a role added later stays hidden by default.
export const canSeeStudentIdentity = (role) => role === "admin" || role === "department_head";

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null); // { name, role } or null
  const [ready, setReady] = useState(false); // false until the server has said who we are

  useEffect(() => {
    setUnauthorizedHandler(() => setSession(null)); // the server ended our session
    let live = true;
    api
      .get("/api/auth/me")
      .then((d) => {
        if (!live) return;
        setSession(d.user);
      })
      .catch(() => {}) // server down: show the login page, which explains it on the first try
      .finally(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, []);

  // `user` stays a plain string (the display name) so existing pages keep working.
  const user = session?.name ?? null;
  const role = session?.role ?? null;
  const can = (permission) => !!role && !!ROLES[role]?.can.includes(permission);

  // These return { ok: true } or { ok: false, error: "message for the person" }.
  // With email confirmation on, a sign-up returns { ok: true, needsVerification: true, email } (not logged
  // in yet), and logging in before confirming returns { ok: false, needsVerification: true, email, error }.
  async function signup(username, password, chosenRole, profile = {}) {
    try {
      const d = await api.post("/api/auth/signup", { username, password, role: chosenRole, ...profile });
      if (d.needsVerification) return { ok: true, needsVerification: true, email: d.email };
      setSession(d.user);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  async function login(username, password) {
    try {
      const d = await api.post("/api/auth/login", { username, password });
      setSession(d.user);
      return { ok: true };
    } catch (e) {
      if (e.data?.needsVerification) return { ok: false, needsVerification: true, email: e.data.email, error: e.message };
      return { ok: false, error: e.message };
    }
  }

  async function logout() {
    setSession(null);
    try {
      await api.post("/api/auth/logout");
    } catch {}
  }

  // Admin only (the server checks too)
  const listUsers = async () => (await api.get("/api/users")).users;
  const run = async (promise) => {
    try {
      await promise;
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  };
  // changes: { role?, department? }
  const updateUser = (name, changes) => run(api.patch(`/api/users/${encodeURIComponent(name)}`, changes));
  const approveHead = (name) => run(api.post(`/api/users/${encodeURIComponent(name)}/approve-head`));
  const declineHead = (name) => run(api.post(`/api/users/${encodeURIComponent(name)}/decline-head`));
  const confirmEmail = (name) => run(api.post(`/api/users/${encodeURIComponent(name)}/confirm-email`));
  const deleteUser = (name) => run(api.del(`/api/users/${encodeURIComponent(name)}`));

  if (!ready) return null;
  return (
    <AuthContext.Provider
      value={{ user, profile: session, role, can, seesStudents: canSeeStudentIdentity(role), login, signup, logout, listUsers, updateUser, approveHead, declineHead, confirmEmail, deleteUser }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
