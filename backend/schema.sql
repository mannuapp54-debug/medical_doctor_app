CREATE TABLE IF NOT EXISTS guest_sessions (
  id CHAR(36) NOT NULL PRIMARY KEY,
  token_hash CHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  INDEX idx_guest_sessions_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admins (
  id CHAR(36) NOT NULL PRIMARY KEY,
  email VARCHAR(254) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_sessions (
  id CHAR(36) NOT NULL PRIMARY KEY,
  admin_id CHAR(36) NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  INDEX idx_admin_sessions_expiry (expires_at),
  CONSTRAINT fk_admin_sessions_admin
    FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_password_resets (
  admin_id CHAR(36) NOT NULL PRIMARY KEY,
  token_hash CHAR(64) NOT NULL,
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  INDEX idx_admin_password_resets_expiry (expires_at),
  CONSTRAINT fk_admin_password_resets_admin
    FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS doctors (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  specialty VARCHAR(80) NOT NULL,
  qualification VARCHAR(160) NOT NULL,
  experience TINYINT UNSIGNED NOT NULL,
  rating DECIMAL(2,1) NOT NULL,
  reviews INT UNSIGNED NOT NULL DEFAULT 0,
  fee DECIMAL(10,2) NOT NULL,
  location VARCHAR(180) NOT NULL,
  next_available VARCHAR(40) NOT NULL DEFAULT 'Today',
  avatar VARCHAR(16) NOT NULL DEFAULT 'Doctor',
  image_url VARCHAR(1000) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_doctors_active_name (is_active, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS specialties (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  image_url VARCHAR(1000) NULL,
  tint CHAR(7) NOT NULL DEFAULT '#E4F3F0',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_specialties_active_name (is_active, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO specialties (id, name, tint) VALUES
  ('cardiologist', 'Cardiologist', '#FCE9E8'),
  ('dentist', 'Dentist', '#EAF0F8'),
  ('dermatologist', 'Dermatologist', '#FFF1D8'),
  ('endocrinologist', 'Endocrinologist', '#F0EAF8'),
  ('ent-specialist', 'ENT Specialist', '#E8F1F7'),
  ('gastroenterologist', 'Gastroenterologist', '#FCEAF0'),
  ('general-physician', 'General Physician', '#E4F3F0'),
  ('gynecologist', 'Gynecologist', '#F5EAF3'),
  ('neurologist', 'Neurologist', '#F0EAF8'),
  ('oncologist', 'Oncologist', '#FCE9E8'),
  ('ophthalmologist', 'Ophthalmologist', '#EAF0F8'),
  ('orthopedic', 'Orthopedic', '#E8F1F7'),
  ('pediatrician', 'Pediatrician', '#FCEAF0'),
  ('psychiatrist', 'Psychiatrist', '#E4F3F0'),
  ('pulmonologist', 'Pulmonologist', '#FFF1D8'),
  ('urologist', 'Urologist', '#F5EAF3');

CREATE TABLE IF NOT EXISTS home_banners (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  eyebrow VARCHAR(80) NOT NULL,
  title VARCHAR(120) NOT NULL,
  button_text VARCHAR(40) NOT NULL,
  image_url VARCHAR(1000) NULL,
  background_color CHAR(7) NOT NULL DEFAULT '#087D73',
  sort_order INT UNSIGNED NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_home_banners_active_order (is_active, sort_order, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO home_banners (
  id, eyebrow, title, button_text, background_color, sort_order, is_active
) VALUES
  ('clinic-appointment', 'CLINIC APPOINTMENT', 'Care from 100+ trusted doctors', 'Find a doctor', '#087D73', 1, TRUE),
  ('same-day-care', 'SAME-DAY CARE', 'Easy booking at Mannu Clinic', 'Book now', '#F97360', 2, TRUE),
  ('clinic-support', '24/7 SUPPORT', 'Health help is always nearby', 'View doctors', '#5B67C8', 3, TRUE);

CREATE TABLE IF NOT EXISTS appointments (
  id CHAR(36) NOT NULL PRIMARY KEY,
  guest_session_id CHAR(36) NOT NULL,
  doctor_id VARCHAR(64) NOT NULL,
  doctor_name VARCHAR(120) NOT NULL,
  specialty VARCHAR(80) NOT NULL,
  appointment_date DATE NOT NULL,
  appointment_time VARCHAR(8) NOT NULL,
  patient_name VARCHAR(120) NOT NULL,
  phone VARCHAR(10) NOT NULL,
  reason VARCHAR(1000) NOT NULL DEFAULT '',
  fee DECIMAL(10,2) NOT NULL,
  location VARCHAR(180) NOT NULL,
  status ENUM('confirmed', 'cancelled', 'visited') NOT NULL DEFAULT 'confirmed',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_appointments_guest_date (guest_session_id, appointment_date),
  INDEX idx_appointments_date_doctor_status (appointment_date, doctor_id, status),
  INDEX idx_appointments_created_at (created_at, id),
  CONSTRAINT fk_appointments_guest_session
    FOREIGN KEY (guest_session_id) REFERENCES guest_sessions(id),
  CONSTRAINT fk_appointments_doctor
    FOREIGN KEY (doctor_id) REFERENCES doctors(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS appointment_slots (
  doctor_id VARCHAR(64) NOT NULL,
  appointment_date DATE NOT NULL,
  appointment_time VARCHAR(8) NOT NULL,
  appointment_id CHAR(36) NOT NULL UNIQUE,
  PRIMARY KEY (doctor_id, appointment_date, appointment_time),
  CONSTRAINT fk_appointment_slots_doctor
    FOREIGN KEY (doctor_id) REFERENCES doctors(id),
  CONSTRAINT fk_appointment_slots_appointment
    FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
