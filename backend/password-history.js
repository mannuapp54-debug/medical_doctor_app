const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');

class PasswordReuseError extends Error {
  constructor() {
    super('Choose a password that has not been used recently.');
    this.name = 'PasswordReuseError';
    this.status = 400;
  }
}

async function assertPasswordNotReused(connection, accountType, accountId, candidate, currentHash) {
  if (currentHash && await bcrypt.compare(candidate, currentHash)) {
    throw new PasswordReuseError();
  }

  const [history] = await connection.execute(
    `SELECT password_hash AS passwordHash
     FROM password_history
     WHERE account_type = ? AND account_id = ?
     ORDER BY changed_at DESC, id DESC
     LIMIT 5`,
    [accountType, accountId],
  );
  for (const entry of history) {
    if (await bcrypt.compare(candidate, entry.passwordHash)) {
      throw new PasswordReuseError();
    }
  }
}

async function rememberPreviousPassword(connection, accountType, accountId, passwordHash) {
  if (!passwordHash) return;
  await connection.execute(
    `INSERT INTO password_history (id, account_type, account_id, password_hash)
     VALUES (?, ?, ?, ?)`,
    [randomUUID(), accountType, accountId, passwordHash],
  );
  await connection.execute(
    `DELETE FROM password_history
     WHERE account_type = ? AND account_id = ?
       AND id NOT IN (
         SELECT id FROM (
           SELECT id
           FROM password_history
           WHERE account_type = ? AND account_id = ?
           ORDER BY changed_at DESC, id DESC
           LIMIT 5
         ) AS recent_passwords
       )`,
    [accountType, accountId, accountType, accountId],
  );
}

module.exports = {
  assertPasswordNotReused,
  PasswordReuseError,
  rememberPreviousPassword,
};
