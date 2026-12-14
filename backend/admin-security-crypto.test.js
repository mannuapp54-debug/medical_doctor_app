const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  createRecoveryCodes,
  getAdminSecurityKey,
  hashRecoveryCode,
} = require('./admin-security-crypto');

const key = crypto.randomBytes(32);

test('reads the legacy security-key environment variable during migration', () => {
  const originalKey = process.env.ADMIN_SECURITY_KEY;
  const originalLegacyKey = process.env.ADMIN_TOTP_ENCRYPTION_KEY;
  delete process.env.ADMIN_SECURITY_KEY;
  process.env.ADMIN_TOTP_ENCRYPTION_KEY = key.toString('base64');
  try {
    assert.deepEqual(getAdminSecurityKey(), key);
  } finally {
    if (originalKey === undefined) delete process.env.ADMIN_SECURITY_KEY;
    else process.env.ADMIN_SECURITY_KEY = originalKey;
    if (originalLegacyKey === undefined) delete process.env.ADMIN_TOTP_ENCRYPTION_KEY;
    else process.env.ADMIN_TOTP_ENCRYPTION_KEY = originalLegacyKey;
  }
});

test('recovery codes are random and stored as keyed hashes', () => {
  const [first, second] = createRecoveryCodes(2);
  assert.notEqual(first, second);
  assert.notEqual(hashRecoveryCode(first, key), first);
  assert.equal(hashRecoveryCode(first, key), hashRecoveryCode(first.toLowerCase(), key));
});
