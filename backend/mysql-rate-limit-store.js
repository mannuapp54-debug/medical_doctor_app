const crypto = require('node:crypto');
const { pool: defaultPool } = require('./db');

class MysqlRateLimitStore {
  constructor(namespace, pool = defaultPool) {
    if (!/^[a-z0-9_-]{1,48}$/i.test(namespace)) {
      throw new TypeError('Rate-limit namespace must be a short identifier.');
    }
    this.namespace = namespace;
    this.prefix = `${namespace}:`;
    this.localKeys = false;
    this.pool = pool;
    this.windowMs = 0;
    this.cleanupTimer = null;
  }

  init(options) {
    this.windowMs = options.windowMs;
    if (!this.cleanupTimer) {
      this.cleanupTimer = setInterval(() => {
        this.pool.execute(
          'DELETE FROM auth_rate_limit_windows WHERE window_ends_at <= UTC_TIMESTAMP(3)',
        ).catch((error) => {
          console.error('Unable to clean expired authentication rate-limit windows.', error);
        });
      }, 15 * 60 * 1000);
      this.cleanupTimer.unref?.();
    }
  }

  createKeyHash(key) {
    return crypto.createHash('sha256').update(`${this.namespace}:${key}`).digest('hex');
  }

  async increment(key) {
    if (!this.windowMs) throw new Error('Rate-limit store must be initialized before use.');
    const keyHash = this.createKeyHash(key);
    await this.pool.execute(
      `INSERT INTO auth_rate_limit_windows (namespace, key_hash, hit_count, window_ends_at)
       VALUES (?, ?, 1, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? MICROSECOND))
       ON DUPLICATE KEY UPDATE
         hit_count = IF(window_ends_at <= UTC_TIMESTAMP(3), 1, hit_count + 1),
         window_ends_at = IF(
           window_ends_at <= UTC_TIMESTAMP(3),
           DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? MICROSECOND),
           window_ends_at
         )`,
      [this.namespace, keyHash, this.windowMs * 1000, this.windowMs * 1000],
    );
    const [rows] = await this.pool.execute(
      `SELECT hit_count AS totalHits,
              GREATEST(TIMESTAMPDIFF(MICROSECOND, UTC_TIMESTAMP(3), window_ends_at), 0)
                AS remainingMicroseconds
       FROM auth_rate_limit_windows
       WHERE namespace = ? AND key_hash = ?
       LIMIT 1`,
      [this.namespace, keyHash],
    );
    if (!rows.length) throw new Error('Rate-limit window was not persisted.');
    const remainingMs = Math.ceil(Number(rows[0].remainingMicroseconds) / 1000);
    return {
      totalHits: Number(rows[0].totalHits),
      resetTime: new Date(Date.now() + remainingMs),
    };
  }

  async decrement(key) {
    await this.pool.execute(
      `UPDATE auth_rate_limit_windows
       SET hit_count = GREATEST(hit_count - 1, 0)
       WHERE namespace = ? AND key_hash = ? AND window_ends_at > UTC_TIMESTAMP(3)`,
      [this.namespace, this.createKeyHash(key)],
    );
  }

  async resetKey(key) {
    await this.pool.execute(
      'DELETE FROM auth_rate_limit_windows WHERE namespace = ? AND key_hash = ?',
      [this.namespace, this.createKeyHash(key)],
    );
  }

  async resetAll() {
    await this.pool.execute(
      'DELETE FROM auth_rate_limit_windows WHERE namespace = ?',
      [this.namespace],
    );
  }

  shutdown() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
  }
}

function getProgressiveLoginDelay(attempts) {
  if (!Number.isFinite(attempts) || attempts < 3) return 0;
  return Math.min(5000, 250 * (2 ** Math.min(Math.floor(attempts) - 3, 5)));
}

function progressiveLoginDelay(req, res, next) {
  const delayMs = getProgressiveLoginDelay(req.rateLimit?.used || 0);
  if (!delayMs) {
    next();
    return;
  }
  setTimeout(next, delayMs);
}

module.exports = {
  getProgressiveLoginDelay,
  MysqlRateLimitStore,
  progressiveLoginDelay,
};
