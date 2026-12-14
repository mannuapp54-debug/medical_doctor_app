CREATE TABLE IF NOT EXISTS auth_rate_limit_windows (
  namespace VARCHAR(48) NOT NULL,
  key_hash CHAR(64) NOT NULL,
  hit_count BIGINT UNSIGNED NOT NULL DEFAULT 0,
  window_ends_at DATETIME(3) NOT NULL,
  PRIMARY KEY (namespace, key_hash),
  INDEX idx_auth_rate_limit_expiry (window_ends_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
