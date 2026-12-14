CREATE TABLE IF NOT EXISTS patient_medical_history_history (
  id CHAR(36) NOT NULL PRIMARY KEY,
  patient_id CHAR(36) NOT NULL,
  changed_by CHAR(36) NULL,
  change_type ENUM('baseline','created','updated') NOT NULL,
  snapshot JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_patient_medical_history_history (patient_id, created_at),
  CONSTRAINT fk_patient_medical_history_history_patient
    FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE,
  CONSTRAINT fk_patient_medical_history_history_user
    FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO patient_medical_history_history (
  id, patient_id, changed_by, change_type, snapshot, created_at
)
SELECT UUID(), history.patient_id, history.updated_by, 'baseline',
       JSON_OBJECT(
         'chronicConditions', history.chronic_conditions,
         'pastSurgeries', history.past_surgeries,
         'hospitalizations', history.hospitalizations,
         'familyHistory', history.family_history,
         'socialHistory', history.social_history,
         'currentSummary', history.current_summary
       ),
       history.updated_at
FROM patient_medical_history AS history
WHERE NOT EXISTS (
  SELECT 1
  FROM patient_medical_history_history AS previous
  WHERE previous.patient_id = history.patient_id
    AND previous.change_type = 'baseline'
);
