const crypto = require('node:crypto');
const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const { pool } = require('./db');
const {
  notifyAdminSecurityEvent,
  sendAdminTwoFactorCode,
} = require('./security-notifications');
const {
  createRecoveryCodes,
  getAdminSecurityKey,
  hashRecoveryCode,
} = require('./admin-security-crypto');

const challengeLifetimeMinutes = 5;
const maxChallengeAttempts = 5;

class AdminSecurityError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function hashEmailCode(code, challengeToken) {
  return crypto.createHmac('sha256', getAdminSecurityKey())
    .update(`admin-email-2fa:${hashToken(challengeToken)}:${code}`)
    .digest('hex');
}

function isMatchingHash(left, right) {
  if (!left || !right) return false;
  const leftBuffer = Buffer.from(left, 'hex');
  const rightBuffer = Buffer.from(right, 'hex');
  return leftBuffer.length === rightBuffer.length
    && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

async function getAccountEmail(connection, accountType, accountId) {
  const [accounts] = await connection.execute(
    accountType === 'legacy_admin'
      ? 'SELECT email FROM admins WHERE id = ? AND is_active = TRUE LIMIT 1'
      : `SELECT users.email
         FROM users
         WHERE users.id = ? AND users.is_active = TRUE
           AND EXISTS (
             SELECT 1 FROM user_roles
             JOIN roles ON roles.id = user_roles.role_id
             WHERE user_roles.user_id = users.id
               AND roles.is_active = TRUE
               AND roles.name IN ('admin','super_admin')
           )
         LIMIT 1`,
    [accountId],
  );
  const email = accounts[0]?.email?.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AdminSecurityError(400, 'Add a valid email address to this Admin account before enabling email verification.');
  }
  return email;
}

async function sendChallengeEmailCode(token, accountType, purpose, req) {
  const connection = await pool.getConnection();
  let email;
  let code;
  try {
    await connection.beginTransaction();
    const challenge = await findChallenge(connection, token, accountType, purpose);
    if (challenge.emailCodeSentAt) {
      throw new AdminSecurityError(429, 'A code was already sent for this sign-in. Start again to request a new code.');
    }
    email = await getAccountEmail(connection, accountType, challenge.accountId);
    code = String(crypto.randomInt(100000, 1000000));
    await connection.execute(
      `UPDATE admin_auth_challenges
       SET email_code_hash = ?, email_code_sent_at = UTC_TIMESTAMP()
       WHERE id = ? AND consumed_at IS NULL`,
      [hashEmailCode(code, token), challenge.id],
    );
    await writeSecurityAudit(connection, accountType, challenge.accountId, 'admin.2fa.email_code.sent', true, req);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  try {
    await sendAdminTwoFactorCode(email, code);
  } catch (error) {
    await pool.execute(
      `UPDATE admin_auth_challenges
       SET consumed_at = UTC_TIMESTAMP(), email_code_hash = NULL
       WHERE token_hash = ? AND account_type = ? AND consumed_at IS NULL`,
      [hashToken(token), accountType],
    );
    console.error('Admin two-factor email delivery failed:', error);
    throw new AdminSecurityError(503, 'Unable to send the verification code. Check the backend SMTP settings and try again.');
  }
  return { emailSent: true };
}

async function sendSensitiveActionEmailCode(accountType, accountId, req) {
  const connection = await pool.getConnection();
  let email;
  let code;
  let token;
  try {
    await connection.beginTransaction();
    const [securityRows] = await connection.execute(
      `SELECT id FROM admin_security_accounts
       WHERE account_type = ? AND account_id = ? AND enabled_at IS NOT NULL
       LIMIT 1 FOR UPDATE`,
      [accountType, accountId],
    );
    if (!securityRows.length) {
      throw new AdminSecurityError(401, 'Admin two-factor protection is not enabled.');
    }
    email = await getAccountEmail(connection, accountType, accountId);
    const [recentCodes] = await connection.execute(
      `SELECT id FROM admin_auth_challenges
       WHERE account_type = ? AND account_id = ? AND purpose = 'sensitive'
         AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE)
       LIMIT 1`,
      [accountType, accountId],
    );
    if (recentCodes.length) {
      throw new AdminSecurityError(429, 'Wait one minute before requesting another security code.');
    }
    token = crypto.randomBytes(32).toString('base64url');
    code = String(crypto.randomInt(100000, 1000000));
    await connection.execute(
      `INSERT INTO admin_auth_challenges (
        id, token_hash, account_type, account_id, purpose, email_code_hash,
        email_code_sent_at, expires_at, ip_address, user_agent
      ) VALUES (?, ?, ?, ?, 'sensitive', ?, UTC_TIMESTAMP(),
                DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE), ?, ?)`,
      [
        randomUUID(),
        hashToken(token),
        accountType,
        accountId,
        hashEmailCode(code, token),
        challengeLifetimeMinutes,
        req.ip?.slice(0, 45) || null,
        (req.get('user-agent') || '').slice(0, 255),
      ],
    );
    await writeSecurityAudit(connection, accountType, accountId, 'admin.sensitive_action.email_code.sent', true, req);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  try {
    await sendAdminTwoFactorCode(email, code);
  } catch (error) {
    await pool.execute(
      `UPDATE admin_auth_challenges
       SET consumed_at = UTC_TIMESTAMP(), email_code_hash = NULL
       WHERE token_hash = ? AND account_type = ? AND purpose = 'sensitive'`,
      [hashToken(token), accountType],
    );
    console.error('Admin security verification email delivery failed:', error);
    throw new AdminSecurityError(503, 'Unable to send the verification code. Check the backend SMTP settings and try again.');
  }
  return { emailSent: true };
}

async function writeSecurityAudit(connection, accountType, accountId, action, success, req) {
  await connection.execute(
    `INSERT INTO audit_logs (
      id, actor_user_id, action, entity_type, entity_id, after_state, ip_address, request_id, user_agent
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      randomUUID(),
      accountType === 'portal_user' ? accountId : null,
      action,
      accountType === 'portal_user' ? 'user' : 'admin',
      accountId,
      JSON.stringify({ success }),
      req.ip?.slice(0, 45) || null,
      req.requestId || null,
      (req.get('user-agent') || '').slice(0, 255),
    ],
  );
}

async function createLoginChallenge(accountType, accountId, req) {
  const connection = await pool.getConnection();
  const token = crypto.randomBytes(32).toString('base64url');
  try {
    await connection.beginTransaction();
    const securityId = randomUUID();
    await connection.execute(
      `INSERT INTO admin_security_accounts (id, account_type, account_id)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE account_id = VALUES(account_id)`,
      [securityId, accountType, accountId],
    );
    const [securityRows] = await connection.execute(
      `SELECT id, enabled_at
       FROM admin_security_accounts
       WHERE account_type = ? AND account_id = ?
       LIMIT 1 FOR UPDATE`,
      [accountType, accountId],
    );
    const security = securityRows[0];
    await connection.execute(
      `INSERT INTO admin_auth_challenges (
        id, token_hash, account_type, account_id, purpose, expires_at, ip_address, user_agent
      ) VALUES (?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE), ?, ?)`,
      [
        randomUUID(),
        hashToken(token),
        accountType,
        accountId,
        security.enabled_at ? 'login' : 'enroll',
        challengeLifetimeMinutes,
        req.ip?.slice(0, 45) || null,
        (req.get('user-agent') || '').slice(0, 255),
      ],
    );
    await connection.commit();
    return {
      requiresTwoFactor: true,
      enrollmentRequired: !security.enabled_at,
      challengeToken: token,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function findChallenge(connection, token, accountType, purpose) {
  const [rows] = await connection.execute(
    `SELECT id, account_id AS accountId, purpose, attempts,
            email_code_hash AS emailCodeHash,
            email_code_sent_at AS emailCodeSentAt,
            consumed_at AS consumedAt,
            expires_at > UTC_TIMESTAMP() AS isLive
     FROM admin_auth_challenges
     WHERE token_hash = ? AND account_type = ?
     LIMIT 1 FOR UPDATE`,
    [hashToken(token), accountType],
  );
  const challenge = rows[0];
  if (
    !challenge ||
    !challenge.isLive ||
    challenge.consumedAt ||
    Number(challenge.attempts) >= maxChallengeAttempts ||
    challenge.purpose !== purpose
  ) {
    throw new AdminSecurityError(401, 'The verification session is invalid or expired. Sign in again.');
  }
  return challenge;
}

async function recordChallengeFailure(connection, challenge, accountType, req) {
  await connection.execute(
    `UPDATE admin_auth_challenges
     SET attempts = attempts + 1
     WHERE id = ? AND consumed_at IS NULL`,
    [challenge.id],
  );
  await connection.execute(
    `UPDATE admin_auth_challenges
     SET consumed_at = UTC_TIMESTAMP()
     WHERE id = ? AND attempts >= ? AND consumed_at IS NULL`,
    [challenge.id, maxChallengeAttempts],
  );
  await writeSecurityAudit(
    connection,
    accountType,
    challenge.accountId,
    'admin.2fa.failed',
    false,
    req,
  );
}

async function startEnrollment(token, accountType, req) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const challenge = await findChallenge(connection, token, accountType, 'enroll');
    const [securityRows] = await connection.execute(
      `SELECT id, enabled_at AS enabledAt
       FROM admin_security_accounts
       WHERE account_type = ? AND account_id = ?
       LIMIT 1 FOR UPDATE`,
      [accountType, challenge.accountId],
    );
    const security = securityRows[0];
    if (!security || security.enabledAt) {
      throw new AdminSecurityError(409, 'Two-factor enrollment is not available for this account.');
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return sendChallengeEmailCode(token, accountType, 'enroll', req);
}

async function issueSession(connection, accountType, accountId, req) {
  const [accounts] = await connection.execute(
    accountType === 'legacy_admin'
      ? 'SELECT id, email FROM admins WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE'
      : `SELECT users.id, users.email
         FROM users
         WHERE users.id = ?
           AND users.is_active = TRUE
           AND EXISTS (
             SELECT 1
             FROM user_roles
             JOIN roles ON roles.id = user_roles.role_id
             WHERE user_roles.user_id = users.id
               AND roles.is_active = TRUE
               AND roles.name IN ('admin','super_admin')
           )
         LIMIT 1 FOR UPDATE`,
    [accountId],
  );
  if (!accounts.length) {
    throw new AdminSecurityError(401, 'This administrator account is no longer active. Sign in again.');
  }

  const token = crypto.randomBytes(32).toString('base64url');
  const userAgent = (req.get('user-agent') || '').slice(0, 255);
  const sessionId = randomUUID();
  if (accountType === 'legacy_admin') {
    const [knownDevices] = await connection.execute(
      `SELECT id FROM admin_sessions
       WHERE admin_id = ? AND ip_address <=> ? AND user_agent = ?
       LIMIT 1`,
      [accountId, req.ip?.slice(0, 45) || null, userAgent],
    );
    await connection.execute(
      `INSERT INTO admin_sessions (
        id, admin_id, token_hash, device_name, ip_address, user_agent, last_activity_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR))`,
      [
        sessionId,
        accountId,
        hashToken(token),
        userAgent.slice(0, 120),
        req.ip?.slice(0, 45) || null,
        userAgent,
      ],
    );
    return {
      token,
      sessionType: 'admin',
      newDevice: knownDevices.length === 0,
      accountType,
      accountId,
    };
  }

  const [knownDevices] = await connection.execute(
    `SELECT id FROM user_sessions
     WHERE user_id = ? AND ip_address <=> ? AND user_agent = ?
     LIMIT 1`,
    [accountId, req.ip?.slice(0, 45) || null, userAgent],
  );
  await connection.execute(
    `INSERT INTO user_sessions (
      id, user_id, token_hash, device_name, ip_address, user_agent, last_activity_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 8 HOUR))`,
    [
      sessionId,
      accountId,
      hashToken(token),
      userAgent.slice(0, 120),
      req.ip?.slice(0, 45) || null,
      userAgent,
    ],
  );
  await connection.execute('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = ?', [accountId]);
  return {
    token,
    sessionType: 'portal',
    newDevice: knownDevices.length === 0,
    accountType,
    accountId,
  };
}

function notifyNewAdminDevice(session, req) {
  if (!session.newDevice) return;
  notifyAdminSecurityEvent(
    pool,
    session.accountType,
    session.accountId,
    'New Admin device login',
    [
      `Login time: ${new Date().toISOString()}`,
      `Approximate IP address: ${req.ip?.slice(0, 45) || 'unavailable'}`,
      `User agent: ${(req.get('user-agent') || 'unavailable').slice(0, 255)}`,
      'Device and network details are informational and do not establish identity.',
    ],
  );
}

async function completeEnrollment(token, code, accountType, req) {
  const connection = await pool.getConnection();
  let committed = false;
  try {
    await connection.beginTransaction();
    const challenge = await findChallenge(connection, token, accountType, 'enroll');
    const [rows] = await connection.execute(
      `SELECT id, enabled_at AS enabledAt
       FROM admin_security_accounts
       WHERE account_type = ? AND account_id = ?
       LIMIT 1 FOR UPDATE`,
      [accountType, challenge.accountId],
    );
    const security = rows[0];
    if (!security || security.enabledAt || !challenge.emailCodeSentAt) {
      throw new AdminSecurityError(409, 'Start email two-factor enrollment again.');
    }
    if (!isMatchingHash(hashEmailCode(code, token), challenge.emailCodeHash)) {
      await recordChallengeFailure(connection, challenge, accountType, req);
      await connection.commit();
      committed = true;
      throw new AdminSecurityError(401, 'The email verification code is invalid or expired.');
    }

    const recoveryCodes = createRecoveryCodes();
    await connection.execute(
      `UPDATE admin_security_accounts
       SET enabled_at = UTC_TIMESTAMP()
       WHERE id = ?`,
      [security.id],
    );
    for (const recoveryCode of recoveryCodes) {
      await connection.execute(
        `INSERT INTO admin_recovery_codes (id, security_account_id, code_hash)
         VALUES (?, ?, ?)`,
        [randomUUID(), security.id, hashRecoveryCode(recoveryCode)],
      );
    }
    await connection.execute(
      'UPDATE admin_auth_challenges SET consumed_at = UTC_TIMESTAMP() WHERE id = ?',
      [challenge.id],
    );
    const session = await issueSession(connection, accountType, challenge.accountId, req);
    await writeSecurityAudit(connection, accountType, challenge.accountId, 'admin.2fa.enabled', true, req);
    await connection.commit();
    committed = true;
    notifyNewAdminDevice(session, req);
    notifyAdminSecurityEvent(
      pool,
      accountType,
      challenge.accountId,
      'Admin two-factor authentication enabled',
      [`Time: ${new Date().toISOString()}`],
    );
    return {
      token: session.token,
      sessionType: session.sessionType,
      recoveryCodes,
    };
  } catch (error) {
    if (!committed) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function verifyRecoveryCode(connection, securityId, code) {
  const suppliedHash = Buffer.from(hashRecoveryCode(code), 'hex');
  const [codes] = await connection.execute(
    `SELECT id, code_hash AS codeHash
     FROM admin_recovery_codes
     WHERE security_account_id = ? AND consumed_at IS NULL`,
    [securityId],
  );
  const match = codes.find((entry) => {
    const storedHash = Buffer.from(entry.codeHash, 'hex');
    return storedHash.length === suppliedHash.length && crypto.timingSafeEqual(storedHash, suppliedHash);
  });
  if (!match) return false;
  const [result] = await connection.execute(
    `UPDATE admin_recovery_codes
     SET consumed_at = UTC_TIMESTAMP()
     WHERE id = ? AND consumed_at IS NULL`,
    [match.id],
  );
  return result.affectedRows === 1;
}

async function consumeSensitiveEmailCode(connection, accountType, accountId, code, req) {
  const normalizedCode = String(code || '').trim();
  if (!/^\d{6}$/.test(normalizedCode)) return false;
  const [challenges] = await connection.execute(
    `SELECT id, token_hash AS tokenHash, email_code_hash AS emailCodeHash
     FROM admin_auth_challenges
     WHERE account_type = ? AND account_id = ? AND purpose = 'sensitive'
       AND consumed_at IS NULL AND expires_at > UTC_TIMESTAMP() AND attempts < ?
     ORDER BY created_at DESC
     LIMIT 1 FOR UPDATE`,
    [accountType, accountId, maxChallengeAttempts],
  );
  const challenge = challenges[0];
  if (!challenge) return false;
  const suppliedHash = crypto.createHmac('sha256', getAdminSecurityKey())
    .update(`admin-email-2fa:${challenge.tokenHash}:${normalizedCode}`)
    .digest('hex');
  if (!isMatchingHash(suppliedHash, challenge.emailCodeHash)) {
    await connection.execute(
      `UPDATE admin_auth_challenges
       SET attempts = attempts + 1,
           consumed_at = IF(attempts + 1 >= ?, UTC_TIMESTAMP(), consumed_at)
       WHERE id = ? AND consumed_at IS NULL`,
      [maxChallengeAttempts, challenge.id],
    );
    await writeSecurityAudit(
      connection,
      accountType,
      accountId,
      'admin.sensitive_action.reauthentication.failed',
      false,
      req,
    );
    return false;
  }
  await connection.execute(
    `UPDATE admin_auth_challenges SET consumed_at = UTC_TIMESTAMP()
     WHERE id = ? AND consumed_at IS NULL`,
    [challenge.id],
  );
  return true;
}

async function verifySecondFactor(connection, security, accountType, accountId, code, req) {
  if (await consumeSensitiveEmailCode(connection, accountType, accountId, code, req)) {
    return true;
  }
  return verifyRecoveryCode(connection, security.id, code);
}

async function disableTwoFactor(accountType, accountId, code, req) {
  const connection = await pool.getConnection();
  let committed = false;
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      `SELECT id
       FROM admin_security_accounts
       WHERE account_type = ? AND account_id = ? AND enabled_at IS NOT NULL
       LIMIT 1 FOR UPDATE`,
      [accountType, accountId],
    );
    if (!rows.length) {
      throw new AdminSecurityError(409, 'Two-factor authentication is not enabled.');
    }
    const security = rows[0];
    if (!(await verifySecondFactor(connection, security, accountType, accountId, code, req))) {
      await writeSecurityAudit(connection, accountType, accountId, 'admin.2fa.disable.failed', false, req);
      await connection.commit();
      committed = true;
      throw new AdminSecurityError(401, 'The email or recovery code is invalid or expired.');
    }

    await connection.execute(
      `UPDATE admin_security_accounts
       SET enabled_at = NULL
       WHERE id = ?`,
      [security.id],
    );
    await connection.execute(
      'DELETE FROM admin_recovery_codes WHERE security_account_id = ?',
      [security.id],
    );
    await connection.execute(
      'DELETE FROM admin_auth_challenges WHERE account_type = ? AND account_id = ?',
      [accountType, accountId],
    );
    if (accountType === 'legacy_admin') {
      await connection.execute('DELETE FROM admin_sessions WHERE admin_id = ?', [accountId]);
    } else {
      await connection.execute(
        'UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL',
        [accountId],
      );
      await connection.execute(
        `DELETE admin_sessions
         FROM admin_sessions
         JOIN admins ON admins.id = admin_sessions.admin_id
         JOIN users ON users.id = ?
         WHERE LOWER(admins.email) = LOWER(users.email)`,
        [accountId],
      );
    }
    await writeSecurityAudit(connection, accountType, accountId, 'admin.2fa.disabled', true, req);
    await connection.commit();
    committed = true;
    notifyAdminSecurityEvent(
      pool,
      accountType,
      accountId,
      'Admin two-factor authentication disabled',
      [`Time: ${new Date().toISOString()}`],
    );
  } catch (error) {
    if (!committed) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function regenerateRecoveryCodes(accountType, accountId, code, req) {
  const connection = await pool.getConnection();
  let committed = false;
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      `SELECT id
       FROM admin_security_accounts
       WHERE account_type = ? AND account_id = ? AND enabled_at IS NOT NULL
       LIMIT 1 FOR UPDATE`,
      [accountType, accountId],
    );
    if (!rows.length) {
      throw new AdminSecurityError(409, 'Two-factor authentication is not enabled.');
    }
    if (!(await verifySecondFactor(connection, rows[0], accountType, accountId, code, req))) {
      await writeSecurityAudit(connection, accountType, accountId, 'admin.recovery_codes.regenerate.failed', false, req);
      await connection.commit();
      committed = true;
      throw new AdminSecurityError(401, 'The email or recovery code is invalid or expired.');
    }

    const recoveryCodes = createRecoveryCodes();
    await connection.execute(
      'DELETE FROM admin_recovery_codes WHERE security_account_id = ?',
      [rows[0].id],
    );
    for (const recoveryCode of recoveryCodes) {
      await connection.execute(
        `INSERT INTO admin_recovery_codes (id, security_account_id, code_hash)
         VALUES (?, ?, ?)`,
        [randomUUID(), rows[0].id, hashRecoveryCode(recoveryCode)],
      );
    }
    await writeSecurityAudit(
      connection,
      accountType,
      accountId,
      'admin.recovery_codes.regenerated',
      true,
      req,
    );
    await connection.commit();
    committed = true;
    notifyAdminSecurityEvent(
      pool,
      accountType,
      accountId,
      'Admin recovery codes regenerated',
      [`Time: ${new Date().toISOString()}`],
    );
    return recoveryCodes;
  } catch (error) {
    if (!committed) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function verifyLogin(token, code, accountType, req) {
  const connection = await pool.getConnection();
  let committed = false;
  try {
    await connection.beginTransaction();
    const challenge = await findChallenge(connection, token, accountType, 'login');
    const [rows] = await connection.execute(
      `SELECT id
       FROM admin_security_accounts
       WHERE account_type = ? AND account_id = ? AND enabled_at IS NOT NULL
       LIMIT 1 FOR UPDATE`,
      [accountType, challenge.accountId],
    );
    const security = rows[0];
    if (!security) {
      throw new AdminSecurityError(401, 'The verification session is invalid or expired. Sign in again.');
    }

    const normalizedCode = String(code || '').trim();
    const verifiedEmailCode = challenge.emailCodeSentAt && isMatchingHash(
      hashEmailCode(normalizedCode, token),
      challenge.emailCodeHash,
    );
    const verified = verifiedEmailCode
      || await verifyRecoveryCode(connection, security.id, normalizedCode);

    if (!verified) {
      await recordChallengeFailure(connection, challenge, accountType, req);
      await connection.commit();
      committed = true;
      throw new AdminSecurityError(401, 'The email or recovery code is invalid or expired.');
    }
    await connection.execute(
      'UPDATE admin_auth_challenges SET consumed_at = UTC_TIMESTAMP() WHERE id = ?',
      [challenge.id],
    );
    const session = await issueSession(connection, accountType, challenge.accountId, req);
    await writeSecurityAudit(connection, accountType, challenge.accountId, 'admin.2fa.login', true, req);
    await connection.commit();
    committed = true;
    notifyNewAdminDevice(session, req);
    return { token: session.token, sessionType: session.sessionType };
  } catch (error) {
    if (!committed) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function verifySensitiveAction(connection, accountType, accountId, currentPassword, code, req) {
  const [accounts] = await connection.execute(
    accountType === 'legacy_admin'
      ? 'SELECT password_hash AS passwordHash FROM admins WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE'
      : 'SELECT password_hash AS passwordHash FROM users WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE',
    [accountId],
  );
  if (
    !accounts.length ||
    !(await bcrypt.compare(currentPassword, accounts[0].passwordHash || ''))
  ) {
    throw new AdminSecurityError(401, 'Current password or verification code is incorrect.');
  }
  const [securityRows] = await connection.execute(
    `SELECT id
     FROM admin_security_accounts
     WHERE account_type = ? AND account_id = ? AND enabled_at IS NOT NULL
     LIMIT 1 FOR UPDATE`,
    [accountType, accountId],
  );
  if (
    !securityRows.length ||
    !(await verifySecondFactor(connection, securityRows[0], accountType, accountId, code, req))
  ) {
    throw new AdminSecurityError(401, 'Current password or email/recovery code is incorrect.');
  }
  await writeSecurityAudit(
    connection,
    accountType,
    accountId,
    'admin.sensitive_action.reauthenticated',
    true,
    req,
  );
}

module.exports = {
  AdminSecurityError,
  createLoginChallenge,
  completeEnrollment,
  disableTwoFactor,
  hashToken,
  issueSession,
  regenerateRecoveryCodes,
  sendChallengeEmailCode,
  sendSensitiveActionEmailCode,
  startEnrollment,
  verifySensitiveAction,
  verifyLogin,
};
