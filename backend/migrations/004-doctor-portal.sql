CREATE TABLE IF NOT EXISTS doctor_user_accounts (
  doctor_id VARCHAR(64) NOT NULL PRIMARY KEY,
  user_id CHAR(36) NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_by CHAR(36) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_doctor_accounts_doctor FOREIGN KEY (doctor_id) REFERENCES doctors(id),
  CONSTRAINT fk_doctor_accounts_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_doctor_accounts_creator FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE doctor_schedules
  ADD COLUMN break_start TIME NULL,
  ADD COLUMN break_end TIME NULL,
  ADD COLUMN capacity SMALLINT UNSIGNED NOT NULL DEFAULT 1;

ALTER TABLE consultations
  ADD COLUMN symptoms MEDIUMTEXT NULL,
  ADD COLUMN treatment_plan MEDIUMTEXT NULL,
  ADD COLUMN follow_up_date DATE NULL;

CREATE TABLE IF NOT EXISTS consultation_amendments (
  id CHAR(36) NOT NULL PRIMARY KEY,
  consultation_id CHAR(36) NOT NULL,
  amended_by CHAR(36) NULL,
  reason VARCHAR(1000) NOT NULL,
  previous_snapshot JSON NOT NULL,
  new_snapshot JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_consultation_amendments_consultation (consultation_id, created_at),
  CONSTRAINT fk_consultation_amendments_consultation
    FOREIGN KEY (consultation_id) REFERENCES consultations(id),
  CONSTRAINT fk_consultation_amendments_user
    FOREIGN KEY (amended_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE prescription_items
  ADD COLUMN strength VARCHAR(120) NOT NULL DEFAULT '',
  ADD COLUMN food_instruction ENUM('before_food','after_food','with_food','any')
    NOT NULL DEFAULT 'any';

ALTER TABLE follow_ups
  ADD COLUMN appointment_id CHAR(36) NULL,
  ADD INDEX idx_follow_ups_appointment (appointment_id),
  ADD CONSTRAINT fk_follow_ups_appointment
    FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE SET NULL;

ALTER TABLE appointment_slots
  DROP PRIMARY KEY,
  ADD INDEX idx_appointment_slots_doctor_time (doctor_id, appointment_date, appointment_time);

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT roles.id, permissions.id
FROM roles
JOIN permissions ON permissions.name IN (
  'appointments.edit','appointments.check_in','schedules.manage','leaves.manage'
)
WHERE roles.name = 'doctor';
