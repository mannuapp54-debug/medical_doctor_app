const { after, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { config, pool } = require('./db');
const {
  getProgressiveLoginDelay,
  MysqlRateLimitStore,
} = require('./mysql-rate-limit-store');

after(async () => pool.end());

test('progressive login delays increase after repeated attempts and remain capped', () => {
  assert.equal(getProgressiveLoginDelay(0), 0);
  assert.equal(getProgressiveLoginDelay(2), 0);
  assert.equal(getProgressiveLoginDelay(3), 250);
  assert.equal(getProgressiveLoginDelay(4), 500);
  assert.equal(getProgressiveLoginDelay(6), 2000);
  assert.equal(getProgressiveLoginDelay(8), 5000);
  assert.equal(getProgressiveLoginDelay(Number.NaN), 0);
});

test('MySQL rate-limit counters are shared across store instances', {
  skip: process.env.RUN_DB_SECURITY_TESTS !== '1',
}, async () => {
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(config.host), 'security integration tests require local MySQL');
  const namespace = `test_${crypto.randomBytes(6).toString('hex')}`;
  const firstStore = new MysqlRateLimitStore(namespace, pool);
  const secondStore = new MysqlRateLimitStore(namespace, pool);
  firstStore.init({ windowMs: 60000 });
  secondStore.init({ windowMs: 60000 });
  const key = crypto.randomUUID();

  try {
    assert.equal((await firstStore.increment(key)).totalHits, 1);
    assert.equal((await secondStore.increment(key)).totalHits, 2);
    await secondStore.decrement(key);
    assert.equal((await firstStore.increment(key)).totalHits, 2);
    await firstStore.resetKey(key);
    assert.equal((await secondStore.increment(key)).totalHits, 1);
  } finally {
    firstStore.shutdown();
    secondStore.shutdown();
    await pool.execute('DELETE FROM auth_rate_limit_windows WHERE namespace = ?', [namespace]);
  }
});
