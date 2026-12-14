CREATE TABLE IF NOT EXISTS patient_access_grants (
  id CHAR(36) NOT NULL PRIMARY KEY,
  patient_id CHAR(36) NOT NULL,
  granted_user_id CHAR(36) NOT NULL,
  grant_type ENUM('view','manage','family') NOT NULL DEFAULT 'family',
  expires_at DATETIME NULL,
  revoked_at DATETIME NULL,
  created_by CHAR(36) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_patient_user_grant (patient_id, granted_user_id, grant_type),
  CONSTRAINT fk_patient_access_patient FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE,
  CONSTRAINT fk_patient_access_user FOREIGN KEY (granted_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_patient_access_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS patient_medical_history (
  patient_id CHAR(36) NOT NULL PRIMARY KEY,
  chronic_conditions TEXT NOT NULL,
  past_surgeries TEXT NOT NULL,
  hospitalizations TEXT NOT NULL,
  family_history TEXT NOT NULL,
  social_history TEXT NOT NULL,
  current_summary TEXT NOT NULL,
  updated_by CHAR(36) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_patient_history_patient FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE,
  CONSTRAINT fk_patient_history_updater FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE otp_verifications
  ADD INDEX idx_otp_target_created (target_type, target_value, purpose, created_at);

ALTER TABLE appointments
  ADD COLUMN patient_id CHAR(36) NULL AFTER guest_session_id,
  ADD INDEX idx_appointments_patient_date (patient_id, appointment_date),
  ADD CONSTRAINT fk_appointments_patient
    FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE SET NULL;
