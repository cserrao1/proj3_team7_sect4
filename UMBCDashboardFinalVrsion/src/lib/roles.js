export const ROLES = {
GUEST: "guest",
DEPARTMENT_WORKER: "department_worker",
DEPARTMENT_HEAD: "department_head",
ADMIN: "admin",
};

export const ROLE_LABELS = {
guest: "Guest",
department_worker: "Department Worker",
department_head: "Department Head",
admin: "Admin",
};

export function normalizeRole(role) {
if (role === "viewer") return ROLES.DEPARTMENT_WORKER;
if (role === "editor") return ROLES.DEPARTMENT_HEAD;
return role;
}

export function canManageOrEdit(role) {
const normalized = normalizeRole(role);
return normalized === ROLES.DEPARTMENT_HEAD || normalized === ROLES.ADMIN;
}

export function isAdmin(role) {
return normalizeRole(role) === ROLES.ADMIN;
}
