// Every SQL statement in the app lives here. All values go in as ? parameters (never pasted into
// the SQL text), so uploaded text can't change what a query does. Works with a mysql2 pool.

const BATCH = 1000; // cells inserted per statement

// "  Jane   Doe " -> "Jane Doe" for display; the lower-cased form is what makes two names match.
// A random GPA from 2.00 to 4.00, given once to each new student (it is never typed in).
export const randomGpa = () => Math.round((2 + Math.random() * 2) * 100) / 100;

export const cleanName = (n) => String(n ?? "").trim().replace(/\s+/g, " ");
export const nameKey = (n) => cleanName(n).toLowerCase().slice(0, 191);

export function createRepo(pool) {
  const q = async (sql, params = []) => (await pool.query(sql, params))[0];

  // Runs fn(query) inside one transaction: everything saves, or nothing does.
  async function tx(fn) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const out = await fn(async (sql, params = []) => (await conn.query(sql, params))[0]);
      await conn.commit();
      return out;
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  }

  // Like tx(), but holds a named lock (per database) from before the transaction starts until after it
  // commits or rolls back, so the next caller only begins once this one's changes are saved and visible.
  async function lockedTx(lockName, fn) {
    const conn = await pool.getConnection();
    const t = async (sql, params = []) => (await conn.query(sql, params))[0];
    let locked = false;
    let broken = false;
    try {
      const got = await t("SELECT GET_LOCK(CONCAT(DATABASE(), '.', ?), 10) AS ok", [lockName]);
      if (Number(got[0].ok) !== 1) throw Object.assign(new Error(`Timed out waiting for the ${lockName} lock.`), { code: "LOCK_TIMEOUT" });
      locked = true;
      await conn.beginTransaction();
      try {
        const out = await fn(t);
        await conn.commit();
        return out;
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      }
    } finally {
      if (locked) await t("SELECT RELEASE_LOCK(CONCAT(DATABASE(), '.', ?))", [lockName]).catch(() => { broken = true; });
      // A connection that couldn't release its lock is thrown away (closing it frees the lock) instead of
      // going back to the pool still holding it.
      broken ? conn.destroy() : conn.release();
    }
  }

  async function insertColumnsAndCells(t, tableId, table) {
    for (const [c, col] of table.columns.entries()) {
      await t(
        "INSERT INTO doc_columns (table_id, col_index, name, data_type, unit) VALUES (?, ?, ?, ?, ?)",
        [tableId, c, col.name, col.type, col.unit || null]
      );
    }
    let batch = [];
    const flush = async () => {
      if (!batch.length) return;
      await t("INSERT INTO doc_cells (table_id, row_index, col_index, value_text, value_num, value_date) VALUES ?", [batch]);
      batch = [];
    };
    for (const [r, row] of table.rows.entries()) {
      for (const [c, cell] of row.entries()) {
        batch.push([tableId, r, c, cell.text, cell.num, cell.date]);
        if (batch.length >= BATCH) await flush();
      }
    }
    await flush();
  }

  return {
    ping: () => q("SELECT 1 AS ok"),

    // ---------- users and sessions ----------
    async countUsers() {
      return Number((await q("SELECT COUNT(*) AS n FROM users"))[0].n);
    },
    async countAdmins() {
      return Number((await q("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'"))[0].n);
    },
    async createUser({ name, key, hash, role, fullName = null, department = null, requestedRole = null, email = null, verifyTokenHash = null, verifyExpiresAt = null, verifySentAt = null }) {
      try {
        const r = await q(
          "INSERT INTO users (username, username_key, password_hash, role, full_name, department, requested_role, email, verify_token_hash, verify_expires_at, verify_sent_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [name, key, hash, role, fullName, department, requestedRole, email, verifyTokenHash, verifyExpiresAt, verifySentAt, new Date()]
        );
        return r.insertId;
      } catch (err) {
        if (err.code === "ER_DUP_ENTRY") return null; // username (or email) already taken
        throw err;
      }
    },
    async findUserByKey(key) {
      const r = await q("SELECT id, username AS name, role, full_name AS fullName, department, requested_role AS requestedRole, password_hash AS hash, email, email_verified_at AS emailVerifiedAt, verify_expires_at AS verifyExpiresAt, verify_sent_at AS verifySentAt FROM users WHERE username_key = ?", [key]);
      return r[0] || null;
    },
    async findUserByEmail(email) {
      const r = await q("SELECT id, username AS name, role, email, email_verified_at AS emailVerifiedAt, verify_expires_at AS verifyExpiresAt FROM users WHERE email = ?", [email]);
      return r[0] || null;
    },
    async findUserByVerifyToken(tokenHash) {
      const r = await q("SELECT id, username AS name, role, email, email_verified_at AS emailVerifiedAt, verify_expires_at AS verifyExpiresAt FROM users WHERE verify_token_hash = ?", [tokenHash]);
      return r[0] || null;
    },
    // A new confirmation link (and possibly a corrected address). Any older link stops working.
    async setVerification(id, { email, tokenHash, expiresAt, sentAt }) {
      await q("UPDATE users SET email = ?, verify_token_hash = ?, verify_expires_at = ?, verify_sent_at = ? WHERE id = ?", [email, tokenHash, expiresAt, sentAt, id]);
    },
    async markEmailVerified(id) {
      await q("UPDATE users SET email_verified_at = ? WHERE id = ?", [new Date(), id]);
    },
    listUsers: () => q("SELECT id, username AS name, role, full_name AS fullName, department, requested_role AS requestedRole, email, email_verified_at AS emailVerifiedAt FROM users ORDER BY username_key"),
    // Sets an account's role, department and pending role request together (the route decides all three).
    async updateUser(key, { role, department, requestedRole }) {
      await q("UPDATE users SET role = ?, department = ?, requested_role = ? WHERE username_key = ?", [role, department, requestedRole, key]);
    },
    async deleteUserByKey(key) {
      await q("DELETE FROM users WHERE username_key = ?", [key]);
    },
    async createSession(tokenHash, userId, expiresAt) {
      await q("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)", [tokenHash, userId, expiresAt]);
    },
    async findSession(tokenHash) {
      const r = await q(
        "SELECT u.id, u.username AS name, u.role, u.full_name AS fullName, u.department, u.requested_role AS requestedRole FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
        [tokenHash, new Date()]
      );
      return r[0] || null;
    },
    async deleteSession(tokenHash) {
      await q("DELETE FROM sessions WHERE token_hash = ?", [tokenHash]);
    },
    async purgeSessions() {
      await q("DELETE FROM sessions WHERE expires_at <= ?", [new Date()]);
    },

    // ---------- documents ----------
    listDocuments: (department = null) =>
      q(`SELECT d.id, d.name, d.file_type, d.size_bytes, d.scan_mode, d.scan_model, d.warnings,
                d.department, d.student_name, d.student_code,
                (SELECT COUNT(*) FROM document_students ds WHERE ds.document_id = d.id) AS student_count,
                d.uploaded_at, d.edited_at, u.username AS uploaded_by, e.username AS edited_by,
                (SELECT COUNT(*) FROM doc_tables t WHERE t.document_id = d.id) AS table_count,
                (SELECT COALESCE(SUM(t.row_count), 0) FROM doc_tables t WHERE t.document_id = d.id) AS row_count
           FROM documents d
           LEFT JOIN users u ON u.id = d.uploaded_by
           LEFT JOIN users e ON e.id = d.edited_by
          WHERE (? IS NULL OR d.department = ?)
          ORDER BY d.uploaded_at DESC, d.id DESC`, [department, department]),

    async getDocument(id) {
      const r = await q(
        `SELECT d.id, d.name, d.file_type, d.size_bytes, d.scan_mode, d.scan_model, d.warnings,
                d.department, d.student_name, d.student_code,
                (SELECT COUNT(*) FROM document_students ds WHERE ds.document_id = d.id) AS student_count,
                d.uploaded_at, d.edited_at, u.username AS uploaded_by, e.username AS edited_by
           FROM documents d
           LEFT JOIN users u ON u.id = d.uploaded_by
           LEFT JOIN users e ON e.id = d.edited_by
          WHERE d.id = ?`,
        [id]
      );
      return r[0] || null;
    },

    insertDocument(doc, userId) {
      return tx(async (t) => {
        // Unique students in this upload (same name + code listed twice counts once).
        const seen = new Map();
        for (const s of doc.students) {
          const name = cleanName(s.name);
          if (!name) continue;
          const key = nameKey(name);
          if (!seen.has(`${key}|${s.code}`)) seen.set(`${key}|${s.code}`, { name, key, code: s.code });
        }
        const list = [...seen.values()];
        const single = list.length === 1 ? list[0] : null; // a one-student document keeps the name on the row

        // Save any student whose name + code pair isn't in the students table yet. INSERT IGNORE plus
        // the unique key skips existing pairs (and stays safe if two uploads arrive at once).
        let added = 0;
        const now = new Date();
        for (let i = 0; i < list.length; i += 500) {
          const r = await t(
            "INSERT IGNORE INTO students (name, name_key, code, gpa, created_at) VALUES ?",
            [list.slice(i, i + 500).map((s) => [s.name, s.key, s.code, randomGpa(), now])]
          );
          added += r.affectedRows;
        }
        doc.newStudents = added;
        doc.studentCount = list.length;

        const d = await t(
          `INSERT INTO documents (name, file_type, size_bytes, scan_mode, scan_model, warnings, student_name, student_code, uploaded_by, uploaded_at, department)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [doc.name, doc.type, doc.size, doc.scan?.mode || null, doc.scan?.model || null, JSON.stringify(doc.warnings), single?.name ?? null, single?.code ?? null, userId, now, doc.department]
        );
        // Link this document to each of its students.
        for (let i = 0; i < list.length; i += 500) {
          await t(
            `INSERT IGNORE INTO document_students (document_id, student_id)
             SELECT ?, s.id FROM students s WHERE (s.name_key, s.code) IN (?)`,
            [d.insertId, list.slice(i, i + 500).map((s) => [s.key, s.code])]
          );
        }
        for (const [i, r] of doc.raw.entries()) {
          await t("INSERT INTO doc_raw (document_id, position, label, ms, content) VALUES (?, ?, ?, ?, ?)", [d.insertId, i, r.label, r.ms, r.text]);
        }
        for (const [i, table] of doc.tables.entries()) {
          const tr = await t(
            "INSERT INTO doc_tables (document_id, position, title, row_count, warnings) VALUES (?, ?, ?, ?, ?)",
            [d.insertId, i, table.title, table.rows.length, JSON.stringify(table.warnings)]
          );
          await insertColumnsAndCells(t, tr.insertId, table);
        }
        return d.insertId;
      });
    },

    // ---------- students (unique name + code) ----------
    // department: only students in that department's documents, with counts from those documents only
    // (a department worker's view); null = everyone (admins and heads).
    listStudents: (department = null) =>
      department !== null
        ? q(`SELECT s.id, s.name, s.code, s.gpa, s.created_at,
                    COUNT(d.id) AS document_count,
                    MAX(d.uploaded_at) AS last_upload_at
               FROM students s
               JOIN document_students ds ON ds.student_id = s.id
               JOIN documents d ON d.id = ds.document_id AND d.department = ?
              GROUP BY s.id, s.name, s.code, s.gpa, s.created_at
              ORDER BY s.name_key, s.code`, [department])
        : q(`SELECT s.id, s.name, s.code, s.gpa, s.created_at,
                COUNT(ds.document_id) AS document_count,
                MAX(d.uploaded_at) AS last_upload_at
           FROM students s
           LEFT JOIN document_students ds ON ds.student_id = s.id
           LEFT JOIN documents d ON d.id = ds.document_id
          GROUP BY s.id, s.name, s.code, s.gpa, s.created_at
          ORDER BY s.name_key, s.code`),

    // Which students appear in a document, and which documents a student appears in.
    listDocumentStudents: (docId) =>
      q(`SELECT s.id, s.name, s.code
           FROM document_students ds JOIN students s ON s.id = ds.student_id
          WHERE ds.document_id = ? ORDER BY s.name_key, s.code`, [docId]),

    // department: only that department's documents; null = all of them.
    listStudentDocuments: (studentId, department = null) =>
      q(`SELECT d.id, d.name, d.file_type, d.uploaded_at
           FROM document_students ds JOIN documents d ON d.id = ds.document_id
          WHERE ds.student_id = ? AND (? IS NULL OR d.department = ?)
          ORDER BY d.uploaded_at DESC, d.id DESC`, [studentId, department, department]),

    // Every student's GPA, keyed the way the reports match students (lower-cased name | code).
    listGpas: () => q("SELECT name_key, code, gpa FROM students WHERE gpa IS NOT NULL"),

    // Departments and resources (oldest first), active or not. Admins manage them on the Catalog page.
    listDepartments: () => q("SELECT id, name, active FROM departments ORDER BY id"),
    listResources: () => q("SELECT id, name, price, active FROM resources ORDER BY id"),
    // Old names of renamed departments and resources: [{ kind, name, target_id }].
    listAliases: () => q("SELECT kind, name, target_id FROM catalog_aliases ORDER BY id"),

    // Add a department or resource. Returns { id } or { conflict: "name" | "alias" } if the name (ignoring case
    // and extra spaces) is already a department/resource or an old name of one.
    addCatalogItem(kind, name, price = 0) {
      const table = kind === "resource" ? "resources" : "departments";
      return tx(async (t) => {
        const key = nameKey(name);
        if ((await t(`SELECT id FROM ${table} WHERE name_key = ? FOR UPDATE`, [key])).length) return { conflict: "name" };
        if ((await t("SELECT id FROM catalog_aliases WHERE kind = ? AND name_key = ?", [kind, key])).length) return { conflict: "alias" };
        const r = kind === "resource"
          ? await t("INSERT INTO resources (name, name_key, price, active) VALUES (?, ?, ?, 1)", [cleanName(name), key, price])
          : await t("INSERT INTO departments (name, name_key, active) VALUES (?, ?, 1)", [cleanName(name), key]);
        return { id: r.insertId };
      });
    },

    // Rename a department or resource, all in one transaction:
    //   - the old name is kept as an alias, so uploaded data written with it still counts under this record;
    //   - renaming back to one of its own old names just removes that alias;
    //   - a department's name is also changed where it is stored as text: accounts, documents and budgets
    //     (uploaded cells are never rewritten).
    // Returns { before, after, moved } or { missing: true } / { conflict: "name" | "alias" }.
    renameCatalogItem(kind, id, newName) {
      const table = kind === "resource" ? "resources" : "departments";
      return tx(async (t) => {
        const cur = await t(`SELECT id, name, name_key FROM ${table} WHERE id = ? FOR UPDATE`, [id]);
        if (!cur.length) return { missing: true };
        const before = cur[0].name;
        const after = cleanName(newName);
        const key = nameKey(after);
        const moved = { users: 0, documents: 0, budgets: 0 };
        if (before === after) return { before, after, moved };
        if (key !== cur[0].name_key) {
          if ((await t(`SELECT id FROM ${table} WHERE name_key = ? AND id <> ?`, [key, id])).length) return { conflict: "name" };
          const alias = await t("SELECT target_id FROM catalog_aliases WHERE kind = ? AND name_key = ? FOR UPDATE", [kind, key]);
          if (alias.length && Number(alias[0].target_id) !== Number(id)) return { conflict: "alias" };
          await t("DELETE FROM catalog_aliases WHERE kind = ? AND name_key = ?", [kind, key]); // renaming back
          await t("INSERT INTO catalog_aliases (kind, name, name_key, target_id, created_at) VALUES (?, ?, ?, ?, ?)",
            [kind, before, cur[0].name_key, id, new Date()]);
        }
        await t(`UPDATE ${table} SET name = ?, name_key = ? WHERE id = ?`, [after, key, id]);
        if (kind === "department") {
          // Stored names are matched ignoring case and extra spaces at the ends, like the rest of the app.
          const old = before.trim().toLowerCase();
          moved.users = (await t("UPDATE users SET department = ? WHERE LOWER(TRIM(department)) = ?", [after, old])).affectedRows;
          moved.documents = (await t("UPDATE documents SET department = ? WHERE LOWER(TRIM(department)) = ?", [after.slice(0, 120), old])).affectedRows;
          moved.budgets = (await t("UPDATE department_budgets SET department = ? WHERE LOWER(TRIM(department)) = ?", [after.slice(0, 191), old])).affectedRows;
        }
        return { before, after, moved };
      });
    },

    // Deactivate (false) or reactivate (true). Returns { name, before } or null if there's no such record.
    setCatalogActive(kind, id, active) {
      const table = kind === "resource" ? "resources" : "departments";
      return tx(async (t) => {
        const cur = await t(`SELECT name, active FROM ${table} WHERE id = ? FOR UPDATE`, [id]);
        if (!cur.length) return null;
        await t(`UPDATE ${table} SET active = ? WHERE id = ?`, [active ? 1 : 0, id]);
        return { name: cur[0].name, before: Number(cur[0].active) === 1 };
      });
    },

    // A resource's cost per use. Returns { name, before } (the old price), or null if there's no such resource.
    // The row is locked while it changes, so two admins saving at once each log the right "before".
    setResourcePrice(id, price) {
      return tx(async (t) => {
        const r = await t("SELECT name, price FROM resources WHERE id = ? FOR UPDATE", [id]);
        if (!r.length) return null;
        await t("UPDATE resources SET price = ? WHERE id = ?", [price, id]);
        return { name: r[0].name, before: Number(r[0].price) };
      });
    },

    // Column names of every table, and the cells of chosen columns (used by the Reports page).
    listAllColumns: () =>
      q("SELECT table_id, col_index, name FROM doc_columns ORDER BY table_id, col_index"),

    // ---------- manual entries (merged from Charles's v24, adapted) ----------
    // One record typed in by hand. Records go into a running "Manual entries - <department>" document
    // (made the first time for that department), one row each, so the charts count them like rows from an
    // uploaded file and department scoping works as for uploads. The student is saved too if their
    // name + code is new (with a GPA the same way an upload's new students get one).
    // One entry at a time (lockedTx), so row numbers never clash and the "Manual entries" document is only
    // made once: the lock is released after COMMIT, so the next entry always sees this one.
    addManualEntry({ name, code, resource, department, date }, userId) {
      return lockedTx("manual_entries", async (t) => {
        const now = new Date();
        const clean = cleanName(name);
        const key = nameKey(clean);
        const added = await t(
          "INSERT IGNORE INTO students (name, name_key, code, gpa, created_at) VALUES (?, ?, ?, ?, ?)",
          [clean, key, code, randomGpa(), now]
        );

        let docId;
        let tableId;
        const found = await t(
          `SELECT d.id AS doc_id, t.id AS table_id FROM documents d JOIN doc_tables t ON t.document_id = d.id
            WHERE d.file_type = 'manual' AND d.department = ? ORDER BY d.id, t.position LIMIT 1`,
          [department]
        );
        if (found.length) {
          docId = found[0].doc_id;
          tableId = found[0].table_id;
        } else {
          const d = await t(
            "INSERT INTO documents (name, file_type, size_bytes, warnings, uploaded_by, uploaded_at, department) VALUES (?, 'manual', 0, '[]', ?, ?, ?)",
            [`Manual entries - ${department}`.slice(0, 255), userId, now, department]
          );
          docId = d.insertId;
          const tr = await t(
            "INSERT INTO doc_tables (document_id, position, title, row_count, warnings) VALUES (?, 0, 'Manual entries', 0, '[]')",
            [docId]
          );
          tableId = tr.insertId;
          await insertColumnsAndCells(t, tableId, {
            columns: [
              { name: "Student Name", type: "text" },
              { name: "Student Code", type: "text" },
              { name: "Resource", type: "text" },
              { name: "Department", type: "text" },
              { name: "Date", type: "date" },
            ],
            rows: [],
          });
        }

        const row = Number((await t("SELECT row_count FROM doc_tables WHERE id = ?", [tableId]))[0].row_count);
        await t("INSERT INTO doc_cells (table_id, row_index, col_index, value_text, value_num, value_date) VALUES ?", [[
          [tableId, row, 0, clean, null, null],
          [tableId, row, 1, code, null, null],
          [tableId, row, 2, resource, null, null],
          [tableId, row, 3, department, null, null],
          [tableId, row, 4, date, null, date],
        ]]);
        await t("UPDATE doc_tables SET row_count = row_count + 1 WHERE id = ?", [tableId]);
        await t("UPDATE documents SET edited_by = ?, edited_at = ? WHERE id = ?", [userId, now, docId]);
        await t(
          "INSERT IGNORE INTO document_students (document_id, student_id) SELECT ?, s.id FROM students s WHERE s.name_key = ? AND s.code = ?",
          [docId, key, code]
        );
        return { newStudent: added.affectedRows === 1, documentId: docId };
      });
    },

    // ---------- activity log ----------
    addAudit: ({ userId, action, detail }) =>
      q("INSERT INTO audit_log (user_id, action, detail, created_at) VALUES (?, ?, ?, ?)", [userId, action, detail, new Date()]),

    // The latest entries, newest first; q searches the action, the detail and the username.
    listAudit: ({ q: search = "", limit = 200 }) => {
      const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      return q(
        `SELECT a.id, a.user_id, a.action, a.detail, a.created_at, u.username
           FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
          WHERE ? = '' OR a.action LIKE ? OR a.detail LIKE ? OR u.username LIKE ?
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT ?`,
        [search, like, like, like, Number(limit)]
      );
    },

    // ---------- collaboration (messages) ----------
    // A channel message (channel set) or a direct message (recipientId set). Returns the new id.
    async addMessage({ senderId, channel = null, recipientId = null, body }) {
      const r = await q(
        "INSERT INTO messages (sender_id, channel, recipient_id, body, created_at) VALUES (?, ?, ?, ?, ?)",
        [senderId, channel, recipientId, body, new Date()]
      );
      return r.insertId;
    },
    // Messages in a channel, oldest first: the newest `limit`, or only those after `afterId`.
    listChannelMessages: ({ channel, afterId = 0, limit = 100 }) =>
      afterId
        ? q(
            `SELECT m.id, m.sender_id, u.username, u.full_name, m.body, m.created_at
               FROM messages m LEFT JOIN users u ON u.id = m.sender_id
              WHERE m.channel = ? AND m.id > ? ORDER BY m.id ASC LIMIT ?`,
            [channel, Number(afterId), Number(limit)]
          )
        : q(
            `SELECT * FROM (
               SELECT m.id, m.sender_id, u.username, u.full_name, m.body, m.created_at
                 FROM messages m LEFT JOIN users u ON u.id = m.sender_id
                WHERE m.channel = ? ORDER BY m.id DESC LIMIT ?) t ORDER BY id ASC`,
            [channel, Number(limit)]
          ),
    // The conversation between two people (both directions), oldest first. Nobody else's messages.
    listDirectMessages: ({ userA, userB, afterId = 0, limit = 100 }) =>
      afterId
        ? q(
            `SELECT m.id, m.sender_id, u.username, u.full_name, m.body, m.created_at
               FROM messages m LEFT JOIN users u ON u.id = m.sender_id
              WHERE ((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?)) AND m.id > ?
              ORDER BY m.id ASC LIMIT ?`,
            [userA, userB, userB, userA, Number(afterId), Number(limit)]
          )
        : q(
            `SELECT * FROM (
               SELECT m.id, m.sender_id, u.username, u.full_name, m.body, m.created_at
                 FROM messages m LEFT JOIN users u ON u.id = m.sender_id
                WHERE (m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?)
                ORDER BY m.id DESC LIMIT ?) t ORDER BY id ASC`,
            [userA, userB, userB, userA, Number(limit)]
          ),

    // ---------- budgets ----------
    // departments: the names to include (an admin's whole list, or a head's own department).
    listBudgets: (departments) =>
      departments.length
        ? q(`SELECT b.department, b.period_type, b.period, b.amount, b.updated_at, u.username AS set_by
               FROM department_budgets b LEFT JOIN users u ON u.id = b.set_by
              WHERE b.department IN (?) ORDER BY b.period_type, b.period, b.department`, [departments])
        : Promise.resolve([]),

    // periodType: month | quarter | year (period is that type's code, checked by the route).
    upsertBudget: ({ department, periodType = "month", period, amount, userId }) =>
      q(`INSERT INTO department_budgets (department, period_type, period, amount, set_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE amount = VALUES(amount), set_by = VALUES(set_by), updated_at = VALUES(updated_at)`,
        [department, periodType, period, amount, userId, new Date()]),

    // Which department each uploaded table's document belongs to (for scoping reports to a worker's department).
    listTableDepartments: () =>
      q("SELECT t.id AS table_id, d.department FROM doc_tables t JOIN documents d ON d.id = t.document_id"),

    listCells: (tableId, cols) =>
      q(`SELECT row_index, col_index, value_text, DATE_FORMAT(value_date, '%Y-%m-%d') AS value_date
           FROM doc_cells WHERE table_id = ? AND col_index IN (?) ORDER BY row_index, col_index`, [tableId, cols]),

    deleteDocument: async (id) => {
      await q("DELETE FROM documents WHERE id = ?", [id]);
    },

    getRaw: (docId) => q("SELECT label, ms, content AS text FROM doc_raw WHERE document_id = ? ORDER BY position", [docId]),

    listTables: (docId) =>
      q("SELECT id, title, row_count, warnings FROM doc_tables WHERE document_id = ? ORDER BY position", [docId]),

    getColumns: (tableId) =>
      q("SELECT col_index, name, data_type AS type, unit FROM doc_columns WHERE table_id = ? ORDER BY col_index", [tableId]),

    // The grid as text, ready to show. Typed values stay in the database for charts.
    async getRows(tableId, rowCount, width) {
      const rows = Array.from({ length: rowCount }, () => Array(width).fill(""));
      const cells = await q("SELECT row_index, col_index, value_text FROM doc_cells WHERE table_id = ? ORDER BY row_index, col_index", [tableId]);
      for (const c of cells) if (rows[c.row_index] && c.col_index < width) rows[c.row_index][c.col_index] = c.value_text;
      return rows;
    },

    // Replace one table's contents (an edit). Returns false if the table isn't in that document.
    replaceTable(docId, tableId, table, userId) {
      return tx(async (t) => {
        const own = await t("SELECT id FROM doc_tables WHERE id = ? AND document_id = ?", [tableId, docId]);
        if (!own.length) return false;
        await t("DELETE FROM doc_cells WHERE table_id = ?", [tableId]);
        await t("DELETE FROM doc_columns WHERE table_id = ?", [tableId]);
        await t("UPDATE doc_tables SET row_count = ? WHERE id = ?", [table.rows.length, tableId]);
        await insertColumnsAndCells(t, tableId, table);
        await t("UPDATE documents SET edited_by = ?, edited_at = ? WHERE id = ?", [userId, new Date(), docId]);
        return true;
      });
    },

    // ---------- chart data, computed in SQL ----------
    // agg: "none" keeps one point per row; "sum" / "avg" combine rows that share a label.
    series(tableId, xCol, yCol, agg) {
      const join = `FROM doc_cells xc
                    JOIN doc_cells yc ON yc.table_id = xc.table_id AND yc.row_index = xc.row_index AND yc.col_index = ?
                   WHERE xc.table_id = ? AND xc.col_index = ? AND yc.value_num IS NOT NULL`;
      const fn = { sum: "SUM", avg: "AVG" }[agg]; // whitelisted, never user text
      if (!fn) {
        return q(`SELECT xc.value_text AS label, yc.value_num AS value, xc.row_index AS first_row ${join} ORDER BY xc.row_index LIMIT 500`, [yCol, tableId, xCol]);
      }
      return q(
        `SELECT xc.value_text AS label, ${fn}(yc.value_num) AS value, MIN(xc.row_index) AS first_row ${join}
          GROUP BY xc.value_text ORDER BY first_row LIMIT 500`,
        [yCol, tableId, xCol]
      );
    },

    // Scatter plot: two numeric columns against each other, optionally labelled by a third column.
    // labelCol = -1 means "no label column" (the LEFT JOIN then simply finds nothing).
    points(tableId, xCol, yCol, labelCol) {
      return q(
        `SELECT xc.value_num AS x, yc.value_num AS y, lc.value_text AS label
           FROM doc_cells xc
           JOIN doc_cells yc ON yc.table_id = xc.table_id AND yc.row_index = xc.row_index AND yc.col_index = ?
           LEFT JOIN doc_cells lc ON lc.table_id = xc.table_id AND lc.row_index = xc.row_index AND lc.col_index = ?
          WHERE xc.table_id = ? AND xc.col_index = ? AND xc.value_num IS NOT NULL AND yc.value_num IS NOT NULL
          ORDER BY xc.row_index LIMIT 500`,
        [yCol, labelCol, tableId, xCol]
      );
    },

  };
}
