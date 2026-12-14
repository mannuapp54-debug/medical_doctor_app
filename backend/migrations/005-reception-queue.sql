ALTER TABLE appointments
  MODIFY COLUMN guest_session_id CHAR(36) NULL,
  MODIFY COLUMN phone VARCHAR(15) NOT NULL,
  ADD COLUMN created_by CHAR(36) NULL AFTER patient_id,
  ADD COLUMN is_walk_in BOOLEAN NOT NULL DEFAULT FALSE AFTER created_by,
  ADD INDEX idx_appointments_creator_date (created_by, appointment_date),
  ADD CONSTRAINT fk_appointments_creator
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE appointment_queue
  MODIFY COLUMN status ENUM('waiting','called','with_doctor','completed','cancelled','no_show')
    NOT NULL DEFAULT 'waiting',
  ADD COLUMN checked_in_at DATETIME NULL AFTER called_at,
  ADD COLUMN reception_note VARCHAR(500) NOT NULL DEFAULT '' AFTER completed_at,
  ADD COLUMN updated_by CHAR(36) NULL,
  ADD CONSTRAINT fk_appointment_queue_updater
    FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE appointment_queue_daily_counters (
  queue_date DATE NOT NULL PRIMARY KEY,
  last_sequence INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
