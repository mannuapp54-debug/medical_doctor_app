const crypto = require('node:crypto');

function getAdminSecurityKey(
  value = process.env.ADMIN_SECURITY_KEY || process.env.ADMIN_TOTP_ENCRYPTION_KEY,
) {
  if (!value) {
    throw new Error('ADMIN_SECURITY_KEY must be configured before using Admin email verification.');
  }
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) {
    throw new Error('ADMIN_SECURITY_KEY must be a base64-encoded 32-byte key.');
  }
  return key;
}

function hashRecoveryCode(code, key = getAdminSecurityKey()) {
  const normalized = String(code || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return crypto.createHmac('sha256', key).update(normalized).digest('hex');
}

function createRecoveryCodes(count = 10) {
  return Array.from({ length: count }, () =>
    crypto.randomBytes(12).toString('base64url').toUpperCase(),
  );
}

module.exports = {
  createRecoveryCodes,
  getAdminSecurityKey,
  hashRecoveryCode,
};
