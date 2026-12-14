CREATE TABLE IF NOT EXISTS admin_security_accounts (
  id CHAR(36) NOT NULL PRIMARY KEY,
  account_type ENUM('legacy_admin','portal_user') NOT NULL,
  account_id CHAR(36) NOT NULL,
  totp_secret_ciphertext VARCHAR(512) NULL,
  pending_secret_ciphertext VARCHAR(512) NULL,
  enabled_at DATETIME NULL,
  last_totp_step BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_admin_security_account (account_type, account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_auth_challenges (
  id CHAR(36) NOT NULL PRIMARY KEY,
  token_hash CHAR(64) NOT NULL UNIQUE,
  account_type ENUM('legacy_admin','portal_user') NOT NULL,
  account_id CHAR(36) NOT NULL,
  purpose ENUM('login','enroll') NOT NULL,
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expires_at DATETIME NOT NULL,
  consumed_at DATETIME NULL,
  ip_address VARCHAR(45) NULL,
  user_agent VARCHAR(255) NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_admin_auth_challenges_expiry (expires_at, consumed_at),
  INDEX idx_admin_auth_challenges_account (account_type, account_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_recovery_codes (
  id CHAR(36) NOT NULL PRIMARY KEY,
  security_account_id CHAR(36) NOT NULL,
  code_hash CHAR(64) NOT NULL,
  consumed_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_admin_recovery_hash (security_account_id, code_hash),
  INDEX idx_admin_recovery_available (security_account_id, consumed_at),
  CONSTRAINT fk_admin_recovery_security
    FOREIGN KEY (security_account_id) REFERENCES admin_security_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE admin_sessions
  ADD COLUMN device_name VARCHAR(120) NOT NULL DEFAULT '',
  ADD COLUMN ip_address VARCHAR(45) NULL,
  ADD COLUMN user_agent VARCHAR(255) NOT NULL DEFAULT '',
  ADD COLUMN last_activity_at DATETIME NULL;

UPDATE admin_sessions SET last_activity_at = created_at WHERE last_activity_at IS NULL;

ALTER TABLE user_sessions
  ADD COLUMN last_activity_at DATETIME NULL;

UPDATE user_sessions SET last_activity_at = created_at WHERE last_activity_at IS NULL;

DELETE FROM admin_sessions;

UPDATE user_sessions
JOIN user_roles ON user_roles.user_id = user_sessions.user_id
JOIN roles ON roles.id = user_roles.role_id
SET user_sessions.revoked_at = UTC_TIMESTAMP()
WHERE user_sessions.revoked_at IS NULL
  AND roles.name IN ('admin','super_admin');
