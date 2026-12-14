CREATE TABLE IF NOT EXISTS password_history (
  id CHAR(36) NOT NULL PRIMARY KEY,
  account_type ENUM('user','admin') NOT NULL,
  account_id CHAR(36) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  changed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  INDEX idx_password_history_recent (account_type, account_id, changed_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs_archive LIKE audit_logs;
