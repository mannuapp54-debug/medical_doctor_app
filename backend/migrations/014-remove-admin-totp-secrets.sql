ALTER TABLE admin_security_accounts
  DROP COLUMN totp_secret_ciphertext,
  DROP COLUMN pending_secret_ciphertext,
  DROP COLUMN last_totp_step;
