const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  archiveExpiredAuditEvents,
  getAuditRetentionDays,
  importantAuditPredicate,
} = require('./audit-retention');

test('audit retention days use a bounded configurable default', () => {
  assert.equal(getAuditRetentionDays(undefined), 365);
  assert.equal(getAuditRetentionDays('90'), 90);
  assert.throws(() => getAuditRetentionDays('29'), /30 to 3650/);
  assert.throws(() => getAuditRetentionDays('365.5'), /30 to 3650/);
});

test('audit cleanup archives before deleting and retains security events', async () => {
  const calls = [];
  const connection = {
    async beginTransaction() { calls.push('begin'); },
    async execute(sql, parameters) {
      calls.push({ sql, parameters });
      return [{ affectedRows: 2 }];
    },
    async commit() { calls.push('commit'); },
    async rollback() { calls.push('rollback'); },
    release() { calls.push('release'); },
  };
  const result = await archiveExpiredAuditEvents({
    async getConnection() { return connection; },
  }, 90);

  assert.deepEqual(result, { archived: 2, removed: 2 });
  assert.equal(calls[0], 'begin');
  assert.match(calls[1].sql, /INSERT IGNORE INTO audit_logs_archive/);
  assert.match(calls[2].sql, /DELETE audit_logs/);
  assert.equal(calls[1].parameters[0], 90);
  assert.equal(calls[2].parameters[0], 90);
  assert.match(importantAuditPredicate, /audit_logs\.action NOT LIKE 'admin\.%'/);
  assert.equal(calls[3], 'commit');
  assert.equal(calls[4], 'release');
});

test('audit cleanup rolls back if either archival or deletion fails', async () => {
  const calls = [];
  const connection = {
    async beginTransaction() {},
    async execute() { throw new Error('archive unavailable'); },
    async commit() {},
    async rollback() { calls.push('rollback'); },
    release() { calls.push('release'); },
  };
  await assert.rejects(
    archiveExpiredAuditEvents({ async getConnection() { return connection; } }, 90),
    /archive unavailable/,
  );
  assert.deepEqual(calls, ['rollback', 'release']);
});
