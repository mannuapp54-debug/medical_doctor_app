const { after, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { config, pool } = require('./db');
const {
  assertPasswordNotReused,
  PasswordReuseError,
  rememberPreviousPassword,
} = require('./password-history');
const { archiveExpiredAuditEvents } = require('./audit-retention');

after(async () => pool.end());

function assertLocalTestDatabase() {
  assert.ok(
    ['127.0.0.1', 'localhost', '::1'].includes(config.host),
    'security integration tests require local MySQL',
  );
}

test('password history persists only hashes and rejects recent password reuse', {
  skip: process.env.RUN_DB_SECURITY_TESTS !== '1',
}, async () => {
  assertLocalTestDatabase();
  const accountId = crypto.randomUUID();
  const currentPassword = `Current-${crypto.randomUUID()}-!Aa9`;
  const previousPassword = `Previous-${crypto.randomUUID()}-!Aa9`;
  const currentHash = await bcrypt.hash(currentPassword, 4);
  const previousHash = await bcrypt.hash(previousPassword, 4);

  try {
    await rememberPreviousPassword(pool, 'admin', accountId, previousHash);
    await assert.rejects(
      assertPasswordNotReused(pool, 'admin', accountId, previousPassword, currentHash),
      PasswordReuseError,
    );
    await assert.doesNotReject(
      assertPasswordNotReused(
        pool,
        'admin',
        accountId,
        `New-${crypto.randomUUID()}-!Aa9`,
        currentHash,
      ),
    );

    const [rows] = await pool.execute(
      `SELECT password_hash AS passwordHash
       FROM password_history
       WHERE account_type = 'admin' AND account_id = ?`,
      [accountId],
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].passwordHash, previousHash);
    assert.notEqual(rows[0].passwordHash, previousPassword);
  } finally {
    await pool.execute(
      `DELETE FROM password_history
       WHERE account_type = 'admin' AND account_id = ?`,
      [accountId],
    );
  }
});

test('audit retention archives eligible old events and keeps security events live', {
  skip: process.env.RUN_DB_SECURITY_TESTS !== '1',
}, async (context) => {
  assertLocalTestDatabase();
  const [existingEligibleEvents] = await pool.execute(
    `SELECT COUNT(*) AS count
     FROM audit_logs
     WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)
       AND action NOT LIKE 'admin.%'
       AND action NOT LIKE 'user.login%'
       AND action NOT LIKE 'user.password.%'
       AND action <> 'user.status'
       AND action NOT LIKE 'doctor.medical_report.%'`,
  );
  if (Number(existingEligibleEvents[0].count) > 0) {
    context.skip('avoid archiving unrelated existing audit events in the local database');
    return;
  }

  const archivedId = crypto.randomUUID();
  const retainedId = crypto.randomUUID();
  try {
    await pool.execute(
      `INSERT INTO audit_logs (id, action, entity_type, entity_id, created_at)
       VALUES (?, 'test.retention.expired', 'retention_test', ?, DATE_SUB(UTC_TIMESTAMP(), INTERVAL 31 DAY)),
              (?, 'admin.login.failed', 'retention_test', ?, DATE_SUB(UTC_TIMESTAMP(), INTERVAL 31 DAY))`,
      [archivedId, archivedId, retainedId, retainedId],
    );

    const result = await archiveExpiredAuditEvents(pool, 30);
    assert.ok(result.archived >= 1);
    assert.ok(result.removed >= 1);

    const [archiveRows] = await pool.execute(
      'SELECT id FROM audit_logs_archive WHERE id = ?',
      [archivedId],
    );
    const [liveArchivedRows] = await pool.execute(
      'SELECT id FROM audit_logs WHERE id = ?',
      [archivedId],
    );
    const [liveSecurityRows] = await pool.execute(
      'SELECT id FROM audit_logs WHERE id = ? AND action = ?',
      [retainedId, 'admin.login.failed'],
    );
    const [archivedSecurityRows] = await pool.execute(
      'SELECT id FROM audit_logs_archive WHERE id = ?',
      [retainedId],
    );
    assert.equal(archiveRows.length, 1);
    assert.equal(liveArchivedRows.length, 0);
    assert.equal(liveSecurityRows.length, 1);
    assert.equal(archivedSecurityRows.length, 0);
  } finally {
    await pool.execute('DELETE FROM audit_logs WHERE id IN (?, ?)', [archivedId, retainedId]);
    await pool.execute('DELETE FROM audit_logs_archive WHERE id IN (?, ?)', [archivedId, retainedId]);
  }
});
