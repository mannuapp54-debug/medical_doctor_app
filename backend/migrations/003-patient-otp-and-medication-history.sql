CREATE TABLE IF NOT EXISTS otp_request_limits (
  target_type ENUM('phone','email') NOT NULL,
  target_value VARCHAR(254) NOT NULL,
  purpose VARCHAR(80) NOT NULL,
  window_started_at DATETIME NOT NULL,
  request_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  last_requested_at DATETIME NOT NULL,
  PRIMARY KEY (target_type, target_value, purpose)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS otp_ip_rate_limits (
  ip_address VARCHAR(45) NOT NULL,
  operation ENUM('request','verify') NOT NULL,
  window_started_at DATETIME NOT NULL,
  request_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (ip_address, operation)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS patient_medication_history (
  id CHAR(36) NOT NULL PRIMARY KEY,
  medication_id CHAR(36) NOT NULL,
  patient_id CHAR(36) NOT NULL,
  changed_by CHAR(36) NULL,
  change_type ENUM('created','updated','deactivated','reactivated') NOT NULL,
  snapshot JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_medication_history_item (medication_id, created_at),
  INDEX idx_medication_history_patient (patient_id, created_at),
  CONSTRAINT fk_medication_history_medication FOREIGN KEY (medication_id) REFERENCES patient_medications(id) ON DELETE CASCADE,
  CONSTRAINT fk_medication_history_patient FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE,
  CONSTRAINT fk_medication_history_user FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
