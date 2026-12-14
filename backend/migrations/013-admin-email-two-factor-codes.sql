ALTER TABLE admin_auth_challenges
  MODIFY purpose ENUM('login','enroll','sensitive') NOT NULL,
  ADD COLUMN email_code_hash CHAR(64) NULL AFTER purpose,
  ADD COLUMN email_code_sent_at DATETIME NULL AFTER email_code_hash;
