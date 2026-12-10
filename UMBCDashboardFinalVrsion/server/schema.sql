-- Run automatically when the server starts (safe to run again). Works on MySQL 5.7+, 8.x and MariaDB 10.3+.
-- Passwords are stored as salted scrypt hashes, session tokens as SHA-256 hashes, never in plain text.

CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  username VARCHAR(64) NOT NULL,
  username_key VARCHAR(64) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(32) NOT NULL DEFAULT 'department_worker',
  full_name VARCHAR(100) NULL,
  department VARCHAR(255) NULL,
  requested_role VARCHAR(32) NULL,
  -- Email confirmation. An account with an email and no email_verified_at can't log in yet.
  -- The emailed token is stored only as a SHA-256 hash.
  email VARCHAR(191) NULL,
  email_verified_at DATETIME NULL,
  verify_token_hash CHAR(64) NULL,
  verify_expires_at DATETIME NULL,
  verify_sent_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_key (username_key),
  UNIQUE KEY uq_users_email (email),
  KEY idx_users_verify (verify_token_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64) NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  expires_at DATETIME NOT NULL,
  PRIMARY KEY (token_hash),
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per uploaded file.
CREATE TABLE IF NOT EXISTS documents (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(255) NOT NULL,
  file_type VARCHAR(16) NOT NULL,
  size_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  scan_mode VARCHAR(16) NULL,
  scan_model VARCHAR(64) NULL,
  warnings TEXT NULL,
  department VARCHAR(120) NOT NULL DEFAULT 'General',
  uploaded_by INT UNSIGNED NULL,
  uploaded_at DATETIME NOT NULL,
  edited_by INT UNSIGNED NULL,
  edited_at DATETIME NULL,
  -- Who the data is about, not who uploaded it: a student's name and a short code
  -- (e.g. the last 5 digits of their ID) they give when a staff member enters their data.
  student_name VARCHAR(255) NULL,
  student_code CHAR(6) NULL,
  PRIMARY KEY (id),
  FOREIGN KEY (uploaded_by) REFERENCES users (id) ON DELETE SET NULL,
  FOREIGN KEY (edited_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Exactly what the scanner returned, before any cleanup (admins only).
CREATE TABLE IF NOT EXISTS doc_raw (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  document_id INT UNSIGNED NOT NULL,
  position SMALLINT UNSIGNED NOT NULL,
  label VARCHAR(255) NOT NULL,
  ms INT UNSIGNED NOT NULL DEFAULT 0,
  content MEDIUMTEXT NOT NULL,
  PRIMARY KEY (id),
  FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Each table found in a document (one scanned page can hold several).
CREATE TABLE IF NOT EXISTS doc_tables (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  document_id INT UNSIGNED NOT NULL,
  position SMALLINT UNSIGNED NOT NULL,
  title VARCHAR(255) NOT NULL,
  row_count INT UNSIGNED NOT NULL DEFAULT 0,
  warnings TEXT NULL,
  PRIMARY KEY (id),
  FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Column names plus the detected type: text, number or date (and a unit like % or $).
CREATE TABLE IF NOT EXISTS doc_columns (
  table_id INT UNSIGNED NOT NULL,
  col_index SMALLINT UNSIGNED NOT NULL,
  name VARCHAR(255) NOT NULL,
  data_type VARCHAR(8) NOT NULL DEFAULT 'text',
  unit VARCHAR(8) NULL,
  PRIMARY KEY (table_id, col_index),
  FOREIGN KEY (table_id) REFERENCES doc_tables (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per cell. value_text is what was read; value_num / value_date hold the same value
-- as a real number or date so charts can SUM, AVG and sort it in SQL ("$1,299.50" -> 1299.5).
CREATE TABLE IF NOT EXISTS doc_cells (
  table_id INT UNSIGNED NOT NULL,
  row_index INT UNSIGNED NOT NULL,
  col_index SMALLINT UNSIGNED NOT NULL,
  value_text TEXT NOT NULL,
  value_num DOUBLE NULL,
  value_date DATE NULL,
  PRIMARY KEY (table_id, row_index, col_index),
  FOREIGN KEY (table_id) REFERENCES doc_tables (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per unique student (name + 5-digit code). Filled automatically when a document is
-- uploaded: if that name and code pair isn't here yet it is added, otherwise nothing changes.
-- name_key is the lower-cased name (extra spaces removed) so "Jane  Doe" and "jane doe" match.
CREATE TABLE IF NOT EXISTS students (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(255) NOT NULL,
  name_key VARCHAR(191) NOT NULL,
  code CHAR(6) NOT NULL,
  gpa DECIMAL(3,2) NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_students_name_code (name_key, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Bring in students from documents uploaded before this table existed (safe to run again).
INSERT IGNORE INTO students (name, name_key, code, created_at)
  SELECT MIN(TRIM(student_name)), LEFT(LOWER(TRIM(student_name)), 191), student_code, MIN(uploaded_at)
    FROM documents
   WHERE student_name IS NOT NULL AND TRIM(student_name) <> '' AND student_code IS NOT NULL
   GROUP BY LEFT(LOWER(TRIM(student_name)), 191), student_code;

-- Which students appear in which document. One document can cover many students (a class list),
-- and one student can appear in many documents.
CREATE TABLE IF NOT EXISTS document_students (
  document_id INT UNSIGNED NOT NULL,
  student_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (document_id, student_id),
  KEY idx_document_students_student (student_id),
  FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE CASCADE,
  FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Link documents uploaded before this table existed (safe to run again).
INSERT IGNORE INTO document_students (document_id, student_id)
  SELECT d.id, s.id
    FROM documents d
    JOIN students s ON s.name_key = LEFT(LOWER(TRIM(d.student_name)), 191) AND s.code = d.student_code;

-- Small settings the server keeps for itself (e.g. catalog_seeded: when catalog.js was copied in).
CREATE TABLE IF NOT EXISTS app_meta (
  k VARCHAR(64) NOT NULL,
  v VARCHAR(255) NULL,
  PRIMARY KEY (k)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Departments and resources. Filled from server/catalog.js the first time the server starts; after that
-- admins manage them (and each resource's cost per use) on the Catalog page.
-- active = 0: deactivated (left out of the pick lists, but its past data still counts in reports).
CREATE TABLE IF NOT EXISTS departments (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(255) NOT NULL,
  name_key VARCHAR(191) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_departments_key (name_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS resources (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(255) NOT NULL,
  name_key VARCHAR(191) NOT NULL,
  price DECIMAL(10,2) NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_resources_key (name_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Old names of renamed departments and resources. Uploaded files keep the names they were written with,
-- so reports, scoping and upload checks read an old name as the department or resource it now belongs to.
-- kind is 'department' or 'resource'; target_id is that table's id. A name (ignoring case) means one thing.
CREATE TABLE IF NOT EXISTS catalog_aliases (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  kind VARCHAR(16) NOT NULL,
  name VARCHAR(255) NOT NULL,
  name_key VARCHAR(191) NOT NULL,
  target_id INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_catalog_alias (kind, name_key),
  KEY idx_catalog_alias_target (kind, target_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Budget per department per period, set on the Budgeting page by an admin or that department's head.
-- period_type is month, quarter or year; period is its code (see server/periods.js): 2026-11 (a month),
-- AY2026-27-Q2 (Oct-Dec 2026; quarters follow the July-June academic year) or AY2026-27 (Jul 2026-Jun 2027).
-- Spending against it comes from the Finances numbers (each resource's cost per use).
CREATE TABLE IF NOT EXISTS department_budgets (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  department VARCHAR(191) NOT NULL,
  period_type VARCHAR(8) NOT NULL DEFAULT 'month',
  period VARCHAR(12) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  set_by INT UNSIGNED NULL,
  updated_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_budget_dept_type_period (department, period_type, period),
  FOREIGN KEY (set_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT chk_budget_amount CHECK (amount >= 0),
  CONSTRAINT chk_budget_period_v2 CHECK (
    (period_type = 'month' AND period REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$')
    OR (period_type = 'quarter' AND period REGEXP '^AY[0-9]{4}-[0-9]{2}-Q[1-4]$')
    OR (period_type = 'year' AND period REGEXP '^AY[0-9]{4}-[0-9]{2}$'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The activity log (admin-only Activity page): uploads, document deletes and edits, role and
-- department changes, head approvals and declines, password resets, budget changes, resource cost
-- changes and catalog changes (departments and resources added, renamed, deactivated, reactivated).
-- user_id is who did it (NULL for the command-line scripts). Never holds a password or a hash.
CREATE TABLE IF NOT EXISTS audit_log (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT UNSIGNED NULL,
  action VARCHAR(64) NOT NULL,
  detail VARCHAR(1000) NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  KEY idx_audit_created (created_at),
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Collaboration (messages between people who may collaborate: admins and department heads).
-- A channel message has a channel ("General" or a department name) and no recipient; a direct
-- message has a recipient and no channel. Only the two people in a direct message can read it.
-- sender_id becomes NULL if the sender's account is removed (the text stays, shown as "Deleted user").
CREATE TABLE IF NOT EXISTS messages (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  sender_id INT UNSIGNED NULL,
  channel VARCHAR(255) NULL,
  recipient_id INT UNSIGNED NULL,
  body VARCHAR(2000) NOT NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  KEY idx_messages_channel (channel, id),
  KEY idx_messages_direct (sender_id, recipient_id, id),
  FOREIGN KEY (sender_id) REFERENCES users (id) ON DELETE SET NULL,
  FOREIGN KEY (recipient_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
