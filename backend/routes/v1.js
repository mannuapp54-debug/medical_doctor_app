const crypto = require('node:crypto');
const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { z } = require('zod');
const {
  DEFAULT_APPOINTMENT_TIMES,
  isAppointmentBookable,
  isAppointmentNotPast,
} = require('../appointment-availability');
const { pool } = require('../db');
const {
  assertPasswordNotReused,
  rememberPreviousPassword,
} = require('../password-history');
const { assertPasswordNotCompromised } = require('../password-security');
const {
  notifyAdminSecurityEvent,
  notifyRepeatedFailedLogins,
  notifyStaffDisabled,
} = require('../security-notifications');
const {
  MysqlRateLimitStore,
  progressiveLoginDelay,
} = require('../mysql-rate-limit-store');
const {
  AdminSecurityError,
  completeEnrollment,
  createLoginChallenge,
  hashToken: hashAdminSecurityToken,
  sendChallengeEmailCode,
  sendSensitiveActionEmailCode,
  startEnrollment,
  verifySensitiveAction,
  verifyLogin,
} = require('../admin-security');
const { isValidAdminPassword } = require('../password-policy');
const { verifyAdminCaptcha } = require('../recaptcha');
const {
  createOtpCode,
  getOtpRequestLimitReason,
  hashOtp,
  matchesOtp,
  sendOtpSms,
} = require('../patient-otp');
const {
  canAccessPatientRecord,
  canManagePatientRecord,
  isPatientOnlyAccount,
} = require('../patient-access');
const { createDoctorRouter } = require('../doctor-portal-routes');
const { isOnApprovedLeave, isSessionLive, scheduleContainsTime } = require('../doctor-portal-domain');
const { canTransitionQueueStatus, nextQueueSequence } = require('../queue-domain');
const {
  amountToCents,
  calculateInvoiceAmounts,
  invoiceStatusFromTotals,
} = require('../billing-domain');

const router = express.Router();

const apiLoginIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  store: new MysqlRateLimitStore('portal_login_ip', pool),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please wait before trying again.' },
});

const apiLoginAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  store: new MysqlRateLimitStore('portal_login_account', pool),
  keyGenerator(req) {
    const identifier = String(req.body?.identifier || '').trim().toLowerCase();
    return `user:${tokenHash(identifier || 'invalid-user-login')}`;
  },
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Username or password is incorrect. Please wait before trying again.' },
});

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function tokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function isValidDateOnly(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function dateInClinicTimezone(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

async function allocateQueueSequence(connection, queueDate) {
  await connection.execute(
    'INSERT IGNORE INTO appointment_queue_daily_counters (queue_date, last_sequence) VALUES (?, 0)',
    [queueDate],
  );
  const [rows] = await connection.execute(
    'SELECT last_sequence AS lastSequence FROM appointment_queue_daily_counters WHERE queue_date = ? LIMIT 1 FOR UPDATE',
    [queueDate],
  );
  if (!rows.length) throw new Error('Queue sequence counter could not be locked.');
  const sequence = nextQueueSequence(rows[0].lastSequence);
  await connection.execute(
    'UPDATE appointment_queue_daily_counters SET last_sequence = ? WHERE queue_date = ?',
    [sequence, queueDate],
  );
  return sequence;
}

async function ensureQueueEntry(connection, appointmentId, queueDate, receptionNote, userId) {
  const [existingQueue] = await connection.execute(
    'SELECT id, token FROM appointment_queue WHERE appointment_id = ? LIMIT 1 FOR UPDATE',
    [appointmentId],
  );
  if (existingQueue.length) {
    await connection.execute(
      `UPDATE appointment_queue
       SET checked_in_at = COALESCE(checked_in_at, UTC_TIMESTAMP()),
           reception_note = IF(? = '', reception_note, ?), updated_by = ?
       WHERE id = ?`,
      [receptionNote, receptionNote, userId, existingQueue[0].id],
    );
    return existingQueue[0].token;
  }

  const sequence = await allocateQueueSequence(connection, queueDate);
  const token = `T-${String(sequence).padStart(3, '0')}`;
  await connection.execute(
    `INSERT INTO appointment_queue (
      id, appointment_id, token, queue_date, sequence_number, status,
      checked_in_at, reception_note, updated_by
    ) VALUES (?, ?, ?, ?, ?, 'waiting', UTC_TIMESTAMP(), ?, ?)`,
    [randomUUID(), appointmentId, token, queueDate, sequence, receptionNote, userId],
  );
  return token;
}

async function getInvoicePaymentTotals(connection, invoiceId) {
  const [rows] = await connection.execute(
    `SELECT COALESCE(SUM(CASE WHEN status IN ('succeeded','refunded') THEN amount ELSE 0 END), 0) AS paid,
            (SELECT COALESCE(SUM(refunds.amount), 0)
             FROM refunds
             JOIN payments AS refund_payments ON refund_payments.id = refunds.payment_id
             WHERE refund_payments.invoice_id = ? AND refunds.status = 'succeeded') AS refunded
     FROM payments WHERE invoice_id = ?`,
    [invoiceId, invoiceId],
  );
  return {
    paidCents: amountToCents(Number(rows[0].paid || 0)),
    refundedCents: amountToCents(Number(rows[0].refunded || 0)),
  };
}

const optionalDateOnlySchema = z.string().refine(isValidDateOnly, 'Date must be a valid YYYY-MM-DD value.').optional();

const staffAppointmentSchema = z.object({
  patientId: z.string().uuid(),
  doctorId: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  date: z.string().refine(isValidDateOnly, 'Date must be a valid YYYY-MM-DD value.'),
  time: z.string().regex(/^(?:0?[1-9]|1[0-2]):[0-5]\d (?:AM|PM)$/),
  reason: z.string().trim().max(1000).default(''),
  walkIn: z.boolean().default(false),
  walkInReason: z.string().trim().min(5).max(255).optional(),
  receptionNote: z.string().trim().max(500).default(''),
}).superRefine((appointment, context) => {
  if (appointment.walkIn && !appointment.walkInReason) {
    context.addIssue({
      code: 'custom',
      path: ['walkInReason'],
      message: 'A reason is required when the three-hour booking notice is bypassed for a walk-in.',
    });
  }
});

const patientOtpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many verification requests. Please wait before trying again.' },
});

const patientOtpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many verification attempts. Please wait before trying again.' },
});

async function getSessionUser(req) {
  const match = /^Bearer ([A-Za-z0-9_-]{40,})$/.exec(req.get('authorization') || '');
  if (!match) throw new HttpError(401, 'Login is required.');
  const [rows] = await pool.execute(
    `SELECT sessions.id AS session_id, sessions.revoked_at,
            TIMESTAMPDIFF(MICROSECOND, UTC_TIMESTAMP(6), sessions.expires_at) AS remaining_microseconds,
            COALESCE(sessions.last_activity_at, sessions.created_at) > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 MINUTE) AS active_recently,
            users.id, users.username, users.email,
            users.phone, users.display_name, users.is_active, users.must_change_password
     FROM user_sessions AS sessions
     JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = ?
       AND sessions.revoked_at IS NULL
       AND sessions.expires_at > UTC_TIMESTAMP()
       AND users.is_active = TRUE
     LIMIT 1`,
    [tokenHash(match[1])],
  );
  if (!rows.length || !isSessionLive(rows[0].remaining_microseconds, rows[0].revoked_at)) {
    throw new HttpError(401, 'Session expired or revoked. Please log in again.');
  }
  const user = rows[0];
  const roles = await getUserRoles(user.id);
  if (roles.some((role) => ['super_admin', 'admin'].includes(role))) {
    if (!Number(user.active_recently)) {
      throw new HttpError(401, 'Admin session expired due to inactivity. Please log in again.');
    }
    const [securityRows] = await pool.execute(
      `SELECT id
       FROM admin_security_accounts
       WHERE account_type = 'portal_user' AND account_id = ? AND enabled_at IS NOT NULL
       LIMIT 1`,
      [user.id],
    );
    if (!securityRows.length) {
      throw new HttpError(401, 'Admin two-factor verification is required. Please log in again.');
    }
  }
  await pool.execute(
    `UPDATE user_sessions
     SET last_activity_at = UTC_TIMESTAMP()
     WHERE id = ?
       AND (last_activity_at IS NULL OR last_activity_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE))`,
    [user.session_id],
  );
  return user;
}

async function getUserRoles(userId) {
  const [rows] = await pool.execute(
    `SELECT roles.name
     FROM user_roles
     JOIN roles ON roles.id = user_roles.role_id
     WHERE user_roles.user_id = ? AND roles.is_active = TRUE`,
    [userId],
  );
  return rows.map((row) => row.name);
}

async function getUserPermissions(userId) {
  const [rows] = await pool.execute(
    `SELECT DISTINCT permissions.name
     FROM user_roles
     JOIN role_permissions ON role_permissions.role_id = user_roles.role_id
     JOIN permissions ON permissions.id = role_permissions.permission_id
     WHERE user_roles.user_id = ? AND permissions.is_active = TRUE`,
    [userId],
  );
  return rows.map((row) => row.name);
}

async function getActiveDoctorId(userId) {
  const [rows] = await pool.execute(
    `SELECT accounts.doctor_id AS doctorId
     FROM doctor_user_accounts AS accounts
     JOIN doctors ON doctors.id = accounts.doctor_id
     WHERE accounts.user_id = ? AND accounts.is_active = TRUE AND doctors.is_active = TRUE
     LIMIT 1`,
    [userId],
  );
  return rows[0]?.doctorId || null;
}

async function getDoctorAccountScope(roles, userId) {
  if (!roles.includes('doctor') || roles.some((role) => ['super_admin', 'admin'].includes(role))) return null;
  const doctorId = await getActiveDoctorId(userId);
  if (!doctorId) throw new HttpError(403, 'An active doctor account is required.');
  return doctorId;
}

async function requireApiSession(req, res, next) {
  try {
    const user = await getSessionUser(req);
    if (user.must_change_password) {
      next(new HttpError(403, 'Change your temporary password before using clinic features.'));
      return;
    }
    const roles = await getUserRoles(user.id);
    const permissions = await getUserPermissions(user.id);
    res.locals.apiUser = user;
    res.locals.apiRoles = roles;
    res.locals.apiPermissions = permissions;
    next();
  } catch (error) {
    next(error);
  }
}

async function getOwnPatientId(userId) {
  const [rows] = await pool.execute(
    'SELECT id FROM patients WHERE user_id = ? AND is_active = TRUE LIMIT 1',
    [userId],
  );
  return rows.length ? rows[0].id : null;
}

async function canAccessPatient(userId, roles, permissions, patientId) {
  const ownPatientId = await getOwnPatientId(userId);
  const [grants] = await pool.execute(
    `SELECT id FROM patient_access_grants
     WHERE patient_id = ?
       AND granted_user_id = ?
       AND revoked_at IS NULL
       AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP())
     LIMIT 1`,
    [patientId, userId],
  );
  return canAccessPatientRecord({
    roles,
    permissions,
    isOwner: ownPatientId === patientId,
    hasGrant: grants.length > 0,
  });
}

async function canManagePatient(userId, roles, permissions, patientId) {
  const ownPatientId = await getOwnPatientId(userId);
  const [grants] = await pool.execute(
    `SELECT id FROM patient_access_grants
     WHERE patient_id = ?
       AND granted_user_id = ?
       AND grant_type = 'manage'
       AND revoked_at IS NULL
       AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP())
     LIMIT 1`,
    [patientId, userId],
  );
  return canManagePatientRecord({
    roles,
    permissions,
    isOwner: ownPatientId === patientId,
    hasManageGrant: grants.length > 0,
  });
}

function requirePermission(permission) {
  return async (req, res, next) => {
    try {
      const user = await getSessionUser(req);
      if (user.must_change_password) {
        next(new HttpError(403, 'Change your temporary password before using clinic features.'));
        return;
      }
      const roles = await getUserRoles(user.id);
      const permissions = await getUserPermissions(user.id);
      if (roles.includes('super_admin') || permissions.includes(permission)) {
        res.locals.apiUser = user;
        res.locals.apiRoles = roles;
        res.locals.apiPermissions = permissions;
        next();
        return;
      }
      next(new HttpError(403, 'You do not have permission for this action.'));
    } catch (error) {
      next(error);
    }
  };
}

async function consumeOtpIpQuota(connection, ipAddress, operation) {
  const limit = operation === 'request' ? 10 : 20;
  await connection.execute(
    `INSERT INTO otp_ip_rate_limits (ip_address, operation, window_started_at, request_count)
     VALUES (?, ?, UTC_TIMESTAMP(), 0)
     ON DUPLICATE KEY UPDATE ip_address = VALUES(ip_address)`,
    [ipAddress, operation],
  );
  const [rows] = await connection.execute(
    `SELECT request_count,
            TIMESTAMPDIFF(SECOND, window_started_at, UTC_TIMESTAMP()) AS window_age_seconds
     FROM otp_ip_rate_limits
     WHERE ip_address = ? AND operation = ?
     LIMIT 1 FOR UPDATE`,
    [ipAddress, operation],
  );
  const current = rows[0];
  if (Number(current.window_age_seconds) >= 900) {
    await connection.execute(
      `UPDATE otp_ip_rate_limits
       SET window_started_at = UTC_TIMESTAMP(), request_count = 1
       WHERE ip_address = ? AND operation = ?`,
      [ipAddress, operation],
    );
    return;
  }
  if (Number(current.request_count) >= limit) {
    throw new HttpError(429, 'Too many verification requests. Please wait before trying again.');
  }
  await connection.execute(
    `UPDATE otp_ip_rate_limits SET request_count = request_count + 1
     WHERE ip_address = ? AND operation = ?`,
    [ipAddress, operation],
  );
}

async function writeAudit(connection, actorId, action, entityType, entityId, beforeState, afterState, req) {
  await connection.execute(
    `INSERT INTO audit_logs (
      id, actor_user_id, action, entity_type, entity_id, before_state, after_state,
      ip_address, request_id, user_agent
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      randomUUID(),
      actorId || null,
      action,
      entityType,
      entityId ? String(entityId) : null,
      beforeState ? JSON.stringify(beforeState) : null,
      afterState ? JSON.stringify(afterState) : null,
      req.ip?.slice(0, 45) || null,
      req.requestId || null,
      (req.get('user-agent') || '').slice(0, 255),
    ],
  );
}

router.get('/health', (req, res) => {
  res.json({ status: 'ok', version: 'v1' });
});

const loginSchema = z.object({
  identifier: z.string().trim().min(2).max(254),
  password: z.string().min(1).max(200),
  captchaToken: z.string().min(1).max(4096),
});

router.post(
  '/auth/login',
  apiLoginIpLimiter,
  apiLoginAccountLimiter,
  progressiveLoginDelay,
  async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Enter a valid username or email and password.');
    await verifyAdminCaptcha(parsed.data.captchaToken);
    const identifier = parsed.data.identifier.toLowerCase();
    const [users] = await pool.execute(
      `SELECT id, password_hash, display_name, must_change_password
       FROM users
       WHERE is_active = TRUE
         AND (LOWER(username) = ? OR LOWER(email) = ?)
       LIMIT 1`,
      [identifier, identifier],
    );
    if (!users.length) {
      await writeAudit(pool, null, 'user.login.failed', 'user', null, null, { success: false }, req);
      notifyRepeatedFailedLogins(pool, req);
      throw new HttpError(401, 'Username or password is incorrect.');
    }
    const valid = await bcrypt.compare(parsed.data.password, users[0].password_hash || '');
    if (!valid) {
      await writeAudit(
        pool,
        users[0].id,
        'user.login.failed',
        'user',
        users[0].id,
        null,
        { success: false },
        req,
      );
      notifyRepeatedFailedLogins(pool, req);
      throw new HttpError(401, 'Username or password is incorrect.');
    }

    const roles = await getUserRoles(users[0].id);
    if (roles.some((role) => ['super_admin', 'admin'].includes(role))) {
      const challenge = await createLoginChallenge('portal_user', users[0].id, req);
      res.json(challenge);
      return;
    }

    const token = crypto.randomBytes(32).toString('base64url');
    await pool.execute(
      `INSERT INTO user_sessions (
        id, user_id, token_hash, device_name, ip_address, user_agent, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 8 HOUR))`,
      [
        randomUUID(),
        users[0].id,
        tokenHash(token),
        '',
        (req.ip || '').slice(0, 45),
        (req.get('user-agent') || '').slice(0, 255),
      ],
    );
    await pool.execute('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = ?', [users[0].id]);
    await writeAudit(pool, users[0].id, 'user.login', 'user', users[0].id, null, {
      success: true,
    }, req);
    const permissions = await getUserPermissions(users[0].id);
    res.json({
      token,
      user: {
        id: users[0].id,
        displayName: users[0].display_name,
        mustChangePassword: Boolean(users[0].must_change_password),
      },
      roles,
      permissions,
      },
    );
  } catch (error) {
    next(error);
  }
});

const adminTwoFactorChallengeSchema = z.object({
  challengeToken: z.string().min(40).max(100),
});

async function getPortalChallengeIdentity(challengeToken) {
  const [rows] = await pool.execute(
    `SELECT challenges.account_id AS id, users.display_name AS displayName,
            users.must_change_password AS mustChangePassword
     FROM admin_auth_challenges AS challenges
     JOIN users ON users.id = challenges.account_id
     WHERE challenges.token_hash = ?
       AND challenges.account_type = 'portal_user'
       AND challenges.consumed_at IS NULL
       AND challenges.expires_at > UTC_TIMESTAMP()
       AND users.is_active = TRUE
       AND EXISTS (
         SELECT 1
         FROM user_roles
         JOIN roles ON roles.id = user_roles.role_id
         WHERE user_roles.user_id = users.id
           AND roles.is_active = TRUE
           AND roles.name IN ('admin','super_admin')
       )
     LIMIT 1`,
    [hashAdminSecurityToken(challengeToken)],
  );
  if (!rows.length) throw new HttpError(401, 'The verification session is invalid or expired. Sign in again.');
  return rows[0];
}

router.post('/auth/2fa/enroll/start', async (req, res, next) => {
  try {
    const parsed = adminTwoFactorChallengeSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'A valid verification session is required.');
    await getPortalChallengeIdentity(parsed.data.challengeToken);
    const enrollment = await startEnrollment(
      parsed.data.challengeToken,
      'portal_user',
      req,
    );
    res.json(enrollment);
  } catch (error) {
    next(error);
  }
});

router.post('/auth/2fa/send', async (req, res, next) => {
  try {
    const parsed = adminTwoFactorChallengeSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'A valid verification session is required.');
    await getPortalChallengeIdentity(parsed.data.challengeToken);
    res.json(await sendChallengeEmailCode(
      parsed.data.challengeToken,
      'portal_user',
      'login',
      req,
    ));
  } catch (error) {
    next(error instanceof AdminSecurityError ? new HttpError(error.status, error.message) : error);
  }
});

router.post('/auth/security/email-code', async (req, res, next) => {
  try {
    const user = await getSessionUser(req);
    const roles = await getUserRoles(user.id);
    if (!roles.some((role) => ['admin', 'super_admin'].includes(role))) {
      throw new HttpError(403, 'Only an Admin can request a security verification code.');
    }
    res.json(await sendSensitiveActionEmailCode('portal_user', user.id, req));
  } catch (error) {
    next(error instanceof AdminSecurityError ? new HttpError(error.status, error.message) : error);
  }
});

async function completePortalTwoFactor(req, res, parsed, finishEnrollment) {
  const identity = await getPortalChallengeIdentity(parsed.challengeToken);
  const result = finishEnrollment
    ? await completeEnrollment(parsed.challengeToken, parsed.code, 'portal_user', req)
    : await verifyLogin(parsed.challengeToken, parsed.code, 'portal_user', req);
  const roles = await getUserRoles(identity.id);
  const permissions = await getUserPermissions(identity.id);
  const session = {
    token: result.token,
    user: {
      id: identity.id,
      displayName: identity.displayName,
      mustChangePassword: Boolean(identity.mustChangePassword),
    },
    roles,
    permissions,
    ...(result.recoveryCodes ? { recoveryCodes: result.recoveryCodes } : {}),
  };
  res.json(session);
}

const adminTwoFactorCodeSchema = adminTwoFactorChallengeSchema.extend({
  code: z.string().trim().min(6).max(40),
});

router.post('/auth/2fa/enroll/verify', async (req, res, next) => {
  try {
    const parsed = adminTwoFactorCodeSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Enter a valid six-digit email code.');
    await completePortalTwoFactor(req, res, parsed.data, true);
  } catch (error) {
    next(error instanceof AdminSecurityError ? new HttpError(error.status, error.message) : error);
  }
});

router.post('/auth/2fa/verify', async (req, res, next) => {
  try {
    const parsed = adminTwoFactorCodeSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Enter an email or recovery code.');
    await completePortalTwoFactor(req, res, parsed.data, false);
  } catch (error) {
    next(error instanceof AdminSecurityError ? new HttpError(error.status, error.message) : error);
  }
});

router.get('/auth/me', async (req, res, next) => {
  try {
    const user = await getSessionUser(req);
    const roles = await getUserRoles(user.id);
    const permissions = await getUserPermissions(user.id);
    res.json({
      id: user.id,
      username: user.username,
      email: user.email,
      phone: user.phone,
      displayName: user.display_name,
      mustChangePassword: Boolean(user.must_change_password),
      roles,
      permissions,
    });
  } catch (error) {
    next(error);
  }
});

router.post('/auth/password', async (req, res, next) => {
  const parsed = z.object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().min(14).max(200),
  }).safeParse(req.body);
  if (!parsed.success) {
    next(new HttpError(400, 'Enter your current password and a new password of at least 14 characters.'));
    return;
  }

  let connection;
  try {
    const user = await getSessionUser(req);
    if (!isValidAdminPassword(parsed.data.newPassword)) {
      throw new HttpError(400, 'New password must be at least 14 characters, include 3 character types, and fit within 72 UTF-8 bytes.');
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [users] = await connection.execute(
      'SELECT password_hash FROM users WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE',
      [user.id],
    );
    if (!users.length || !(await bcrypt.compare(parsed.data.currentPassword, users[0].password_hash || ''))) {
      throw new HttpError(400, 'Current password is incorrect.');
    }
    if (await bcrypt.compare(parsed.data.newPassword, users[0].password_hash || '')) {
      throw new HttpError(400, 'Choose a new password that is different from your current password.');
    }
    await assertPasswordNotReused(
      connection,
      'user',
      user.id,
      parsed.data.newPassword,
      users[0].password_hash,
    );
    const [linkedAdmins] = await connection.execute(
      `SELECT admins.id, admins.password_hash AS passwordHash
       FROM admins
       JOIN users ON users.id = ?
       WHERE LOWER(admins.email) = LOWER(users.email)
       FOR UPDATE`,
      [user.id],
    );
    for (const admin of linkedAdmins) {
      await assertPasswordNotReused(
        connection,
        'admin',
        admin.id,
        parsed.data.newPassword,
        admin.passwordHash,
      );
    }
    await assertPasswordNotCompromised(parsed.data.newPassword);

    const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
    await rememberPreviousPassword(connection, 'user', user.id, users[0].password_hash);
    for (const admin of linkedAdmins) {
      await rememberPreviousPassword(connection, 'admin', admin.id, admin.passwordHash);
    }
    await connection.execute(
      'UPDATE users SET password_hash = ?, must_change_password = FALSE WHERE id = ?',
      [passwordHash, user.id],
    );
    await connection.execute(
      `UPDATE admins
       JOIN users ON users.id = ?
       SET admins.password_hash = ?
       WHERE LOWER(admins.email) = LOWER(users.email)`,
      [user.id, passwordHash],
    );
    await connection.execute(
      `UPDATE user_sessions
       SET revoked_at = UTC_TIMESTAMP()
       WHERE user_id = ? AND id <> ? AND revoked_at IS NULL`,
      [user.id, user.session_id],
    );
    await connection.execute(
      `DELETE admin_sessions
       FROM admin_sessions
       JOIN admins ON admins.id = admin_sessions.admin_id
       JOIN users ON users.id = ?
       WHERE LOWER(admins.email) = LOWER(users.email)`,
      [user.id],
    );
    await connection.execute(
      `DELETE FROM admin_auth_challenges
       WHERE account_type = 'portal_user' AND account_id = ?`,
      [user.id],
    );
    await connection.execute(
      `DELETE admin_auth_challenges
       FROM admin_auth_challenges
       JOIN admins ON admins.id = admin_auth_challenges.account_id
       JOIN users ON users.id = ?
       WHERE admin_auth_challenges.account_type = 'legacy_admin'
         AND LOWER(admins.email) = LOWER(users.email)`,
      [user.id],
    );
    await writeAudit(connection, user.id, 'user.password.change', 'user', user.id, null, {
      mustChangePassword: false,
    }, req);
    await connection.commit();
    const roles = await getUserRoles(user.id);
    if (roles.some((role) => ['admin', 'super_admin'].includes(role))) {
      notifyAdminSecurityEvent(
        pool,
        'portal_user',
        user.id,
        'Admin password changed',
        [`Time: ${new Date().toISOString()}`],
      );
    }
    res.status(204).end();
  } catch (error) {
    if (connection) await connection.rollback();
    next(error);
  } finally {
    if (connection) connection.release();
  }
});

router.post('/auth/logout', async (req, res, next) => {
  try {
    const match = /^Bearer ([A-Za-z0-9_-]{40,})$/.exec(req.get('authorization') || '');
    if (match) {
      const hashedToken = tokenHash(match[1]);
      const [sessions] = await pool.execute(
        'SELECT user_id FROM user_sessions WHERE token_hash = ? LIMIT 1',
        [hashedToken],
      );
      await pool.execute(
        'UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE token_hash = ?',
        [hashedToken],
      );
      if (sessions.length) {
        await writeAudit(pool, sessions[0].user_id, 'user.logout', 'user', sessions[0].user_id, null, {
          success: true,
        }, req);
      }
    }
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

const otpRequestSchema = z.object({
  phone: z.string().trim().regex(/^\d{10,15}$/, 'Phone number must contain 10 to 15 digits.'),
  purpose: z.enum(['patient_registration','patient_login']).default('patient_login'),
});

router.post('/auth/patient/otp/request', patientOtpRequestLimiter, async (req, res, next) => {
  try {
    const parsed = otpRequestSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid phone number.');
    const mode = (process.env.SMS_MODE || 'disabled').trim().toLowerCase();
    let code;
    try {
      code = createOtpCode(mode);
    } catch {
      throw new HttpError(503, 'Patient OTP service is not configured.');
    }
    const connection = await pool.getConnection();
    let otpId;
    try {
      await connection.beginTransaction();
      await consumeOtpIpQuota(connection, (req.ip || 'unknown').slice(0, 45), 'request');
      await connection.execute(
        `INSERT INTO otp_request_limits (
          target_type, target_value, purpose, window_started_at, request_count, last_requested_at
        ) VALUES ('phone', ?, ?, UTC_TIMESTAMP(), 0, DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE))
        ON DUPLICATE KEY UPDATE target_value = VALUES(target_value)`,
        [parsed.data.phone, parsed.data.purpose],
      );
      const [limitRows] = await connection.execute(
        `SELECT request_count,
                TIMESTAMPDIFF(SECOND, window_started_at, UTC_TIMESTAMP()) AS window_age_seconds,
                TIMESTAMPDIFF(SECOND, last_requested_at, UTC_TIMESTAMP()) AS cooldown_age_seconds
         FROM otp_request_limits
         WHERE target_type = 'phone' AND target_value = ? AND purpose = ?
         LIMIT 1 FOR UPDATE`,
        [parsed.data.phone, parsed.data.purpose],
      );
      const limitRow = limitRows[0];
      let requestCount = Number(limitRow.request_count);
      const requestLimitReason = getOtpRequestLimitReason({
        requestCount,
        windowAgeSeconds: Number(limitRow.window_age_seconds),
        cooldownAgeSeconds: Number(limitRow.cooldown_age_seconds),
      });
      if (Number(limitRow.window_age_seconds) >= 900) {
        requestCount = 0;
        await connection.execute(
          `UPDATE otp_request_limits
           SET window_started_at = UTC_TIMESTAMP(), request_count = 0
           WHERE target_type = 'phone' AND target_value = ? AND purpose = ?`,
          [parsed.data.phone, parsed.data.purpose],
        );
      } else if (requestLimitReason === 'cooldown') {
        throw new HttpError(429, 'Please wait one minute before requesting another verification code.');
      }
      if (requestLimitReason === 'window_limit' || requestCount >= 3) {
        throw new HttpError(429, 'Too many verification requests for this number. Try again later.');
      }
      await connection.execute(
        `UPDATE otp_request_limits
         SET request_count = request_count + 1, last_requested_at = UTC_TIMESTAMP()
         WHERE target_type = 'phone' AND target_value = ? AND purpose = ?`,
        [parsed.data.phone, parsed.data.purpose],
      );
      await connection.execute(
        `UPDATE otp_verifications
         SET consumed_at = COALESCE(consumed_at, UTC_TIMESTAMP())
         WHERE target_type = 'phone' AND target_value = ? AND purpose = ?
           AND consumed_at IS NULL`,
        [parsed.data.phone, parsed.data.purpose],
      );
      otpId = randomUUID();
      await connection.execute(
        `INSERT INTO otp_verifications (
          id, target_type, target_value, code_hash, purpose, attempts, expires_at
        ) VALUES (?, 'phone', ?, ?, ?, 0, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE))`,
        [otpId, parsed.data.phone, hashOtp(code), parsed.data.purpose],
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    try {
      await sendOtpSms(parsed.data.phone, code);
    } catch {
      await pool.execute(
        `UPDATE otp_verifications
         SET consumed_at = UTC_TIMESTAMP(), expires_at = UTC_TIMESTAMP()
         WHERE id = ?`,
        [otpId],
      );
      throw new HttpError(503, 'Unable to send a verification code. Check SMS provider configuration and try again.');
    }

    res.status(202).json({
      message: 'If the phone number is valid, a verification code has been sent.',
      expiresInSeconds: 600,
    });
  } catch (error) {
    next(error);
  }
});

const patientOtpVerifySchema = z.object({
  phone: z.string().trim().regex(/^\d{10,15}$/),
  code: z.string().trim().regex(/^\d{6}$/),
  purpose: z.enum(['patient_registration','patient_login']).default('patient_login'),
  fullName: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().max(254).optional(),
  dateOfBirth: optionalDateOnlySchema,
  gender: z.enum(['male','female','other','unknown']).optional(),
  bloodGroup: z.string().trim().max(8).optional(),
  address: z.string().trim().max(500).default(''),
  emergencyContact: z.string().trim().max(120).default(''),
});

router.post('/auth/patient/otp/verify', patientOtpVerifyLimiter, async (req, res, next) => {
  try {
    const parsed = patientOtpVerifySchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid OTP details.');

    const connection = await pool.getConnection();
    let transactionStarted = false;
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      await consumeOtpIpQuota(connection, (req.ip || 'unknown').slice(0, 45), 'verify');
      const [otpRows] = await connection.execute(
        `SELECT id, code_hash, attempts, expires_at,
                (expires_at > UTC_TIMESTAMP()) AS is_unexpired
         FROM otp_verifications
         WHERE target_type = 'phone'
           AND target_value = ?
           AND purpose = ?
           AND consumed_at IS NULL
           AND attempts < 5
         ORDER BY created_at DESC
         LIMIT 1
         FOR UPDATE`,
        [parsed.data.phone, parsed.data.purpose],
      );
      if (!otpRows.length || Number(otpRows[0].is_unexpired) !== 1) {
        throw new HttpError(400, 'Verification code is invalid or expired.');
      }

      if (!matchesOtp(otpRows[0].code_hash, parsed.data.code)) {
        await connection.execute(
          'UPDATE otp_verifications SET attempts = attempts + 1 WHERE id = ?',
          [otpRows[0].id],
        );
        await connection.commit();
        transactionStarted = false;
        throw new HttpError(400, 'Verification code is invalid.');
      }

      let patientId;
      let userId;
      const [patientRows] = await connection.execute(
        'SELECT id, user_id FROM patients WHERE phone = ? LIMIT 1 FOR UPDATE',
        [parsed.data.phone],
      );
      if (patientRows.length) {
        patientId = patientRows[0].id;
        userId = patientRows[0].user_id;
      } else {
        if (parsed.data.purpose !== 'patient_registration') {
          throw new HttpError(400, 'No patient account was found. Register before signing in.');
        }
        if (!parsed.data.fullName) {
          throw new HttpError(400, 'Full name is required for new patient registration.');
        }
        patientId = randomUUID();
        const patientCode = `PT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        await connection.execute(
          `INSERT INTO patients (
            id, patient_code, full_name, phone, email, date_of_birth, gender,
            blood_group, address, emergency_contact, is_active
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
          [
            patientId,
            patientCode,
            parsed.data.fullName,
            parsed.data.phone,
            parsed.data.email || null,
            parsed.data.dateOfBirth || null,
            parsed.data.gender || null,
            parsed.data.bloodGroup || null,
            parsed.data.address,
            parsed.data.emergencyContact,
          ],
        );
      }

      if (!userId) {
        const [userRows] = await connection.execute(
          'SELECT id FROM users WHERE phone = ? LIMIT 1 FOR UPDATE',
          [parsed.data.phone],
        );
        if (userRows.length) {
          userId = userRows[0].id;
        } else {
          userId = randomUUID();
          await connection.execute(
            `INSERT INTO users (
              id, username, email, phone, password_hash, display_name, is_active, must_change_password
            ) VALUES (?, ?, ?, ?, NULL, ?, TRUE, FALSE)`,
            [
              userId,
              `patient-${parsed.data.phone}`,
              parsed.data.email || null,
              parsed.data.phone,
              parsed.data.fullName || 'Patient',
            ],
          );
        }
        const [patientRoleRows] = await connection.execute(
          `SELECT id FROM roles WHERE name = 'patient' AND is_active = TRUE LIMIT 1`,
        );
        if (patientRoleRows.length) {
          await connection.execute(
            'INSERT IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)',
            [userId, patientRoleRows[0].id],
          );
        }
        await connection.execute('UPDATE patients SET user_id = ? WHERE id = ?', [userId, patientId]);
      }

      await connection.execute(
        'UPDATE otp_verifications SET consumed_at = UTC_TIMESTAMP() WHERE id = ?',
        [otpRows[0].id],
      );

      const token = crypto.randomBytes(32).toString('base64url');
      await connection.execute(
        `INSERT INTO user_sessions (
          id, user_id, token_hash, device_name, ip_address, user_agent, expires_at
        ) VALUES (?, ?, ?, '', ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 8 HOUR))`,
        [
          randomUUID(),
          userId,
          tokenHash(token),
          (req.ip || '').slice(0, 45),
          (req.get('user-agent') || '').slice(0, 255),
        ],
      );
      await connection.execute(
        `UPDATE users SET
          last_login_at = UTC_TIMESTAMP(),
          display_name = CASE WHEN display_name = 'Patient' THEN ? ELSE display_name END
         WHERE id = ?`,
        [parsed.data.fullName || 'Patient', userId],
      );
      await writeAudit(connection, userId, 'patient.otp_verified', 'patient', patientId, null, {
        phoneVerified: true,
      }, req);
      await connection.commit();
      transactionStarted = false;

      const roles = await getUserRoles(userId);
      const permissions = await getUserPermissions(userId);
      res.status(parsed.data.purpose === 'patient_registration' ? 201 : 200).json({
        token,
        patientId,
        roles,
        permissions,
      });
    } catch (error) {
      if (transactionStarted) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    next(error);
  }
});

router.get('/roles', requirePermission('roles.view'), async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT roles.id, roles.name, roles.description, roles.is_system, roles.is_active,
            COUNT(DISTINCT user_roles.user_id) AS assignedUsers
     FROM roles
     LEFT JOIN user_roles ON user_roles.role_id = roles.id
     GROUP BY roles.id, roles.name, roles.description, roles.is_system, roles.is_active
     ORDER BY roles.name`,
  );
  res.json(rows.map((row) => ({ ...row, assignedUsers: Number(row.assignedUsers), isSystem: Boolean(row.is_system), isActive: Boolean(row.is_active) })));
});

router.get('/permissions', requirePermission('permissions.manage'), async (req, res) => {
  const [rows] = await pool.execute(
    'SELECT id, name, description, is_active AS isActive FROM permissions WHERE is_active = TRUE ORDER BY name',
  );
  res.json(rows);
});

const createUserSchema = z.object({
  username: z.string().trim().min(3).max(80).regex(/^[A-Za-z0-9._-]+$/),
  email: z.string().trim().email().max(254).optional(),
  phone: z.string().trim().regex(/^\d{10,15}$/).optional(),
  displayName: z.string().trim().min(2).max(120),
  roleNames: z.array(z.string().trim().min(2).max(80)).min(1).max(10),
  temporaryPassword: z.string().min(14).max(200).optional(),
  reauthentication: z.object({
    currentPassword: z.string().min(1).max(200),
    code: z.string().trim().min(6).max(40),
  }).optional(),
});

const staffRoleNames = ['receptionist', 'nurse', 'lab_staff', 'pharmacist', 'accountant'];

async function createUserAccount(input, req, res) {
  const temporaryPassword = input.temporaryPassword ||
    `Tmp-${crypto.randomBytes(8).toString('base64url')}!9`;
  if (!isValidAdminPassword(temporaryPassword)) {
    throw new HttpError(400, 'Temporary password must meet the clinic password policy.');
  }
  await assertPasswordNotCompromised(temporaryPassword);

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [roleRows] = await connection.query(
      `SELECT id, name FROM roles
       WHERE is_active = TRUE AND name IN (${input.roleNames.map(() => '?').join(',')})`,
      input.roleNames,
    );
    if (roleRows.length !== input.roleNames.length) {
      throw new HttpError(400, 'One or more selected roles are invalid.');
    }
    if (
      roleRows.some((role) => role.name === 'super_admin') &&
      !res.locals.apiRoles.includes('super_admin')
    ) {
      throw new HttpError(403, 'Only a Super Admin can assign the Super Admin role.');
    }
    if (roleRows.some((role) => role.name === 'super_admin')) {
      if (!input.reauthentication) {
        throw new HttpError(400, 'Creating a Super Admin requires your current password and email or recovery code.');
      }
      await verifySensitiveAction(
        connection,
        'portal_user',
        res.locals.apiUser.id,
        input.reauthentication.currentPassword,
        input.reauthentication.code,
        req,
      );
    }

    const userId = randomUUID();
    await connection.execute(
      `INSERT INTO users (
        id, username, email, phone, password_hash, display_name, is_active, must_change_password
      ) VALUES (?, ?, ?, ?, ?, ?, TRUE, TRUE)`,
      [
        userId,
        input.username,
        input.email || null,
        input.phone || null,
        await bcrypt.hash(temporaryPassword, 12),
        input.displayName,
      ],
    );
    for (const role of roleRows) {
      await connection.execute(
        'INSERT INTO user_roles (user_id, role_id, assigned_by) VALUES (?, ?, ?)',
        [userId, role.id, res.locals.apiUser.id],
      );
    }
    await writeAudit(connection, res.locals.apiUser.id, 'user.create', 'user', userId, null, {
      username: input.username,
      displayName: input.displayName,
      roles: input.roleNames,
    }, req);
    await connection.commit();
    if (roleRows.some((role) => role.name === 'super_admin')) {
      notifyAdminSecurityEvent(
        pool,
        'portal_user',
        userId,
        'Super Admin account created',
        [`Created at: ${new Date().toISOString()}`],
      );
    }
    return {
      id: userId,
      username: input.username,
      displayName: input.displayName,
      temporaryPassword,
      mustChangePassword: true,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

router.get('/staff-users', requirePermission('users.view'), async (req, res) => {
  const rolePlaceholders = staffRoleNames.map(() => '?').join(',');
  const staffOnlyFilter = `EXISTS (
      SELECT 1 FROM user_roles AS staff_user_roles
      JOIN roles AS staff_roles ON staff_roles.id = staff_user_roles.role_id
      WHERE staff_user_roles.user_id = users.id AND staff_roles.name IN (${rolePlaceholders})
    )
    AND NOT EXISTS (
      SELECT 1 FROM user_roles AS other_user_roles
      JOIN roles AS other_roles ON other_roles.id = other_user_roles.role_id
      WHERE other_user_roles.user_id = users.id AND other_roles.name NOT IN (${rolePlaceholders})
    )`;
  const [countRows] = await pool.execute(
    `SELECT COUNT(*) AS total FROM users WHERE ${staffOnlyFilter}`,
    [...staffRoleNames, ...staffRoleNames],
  );
  const [rows] = await pool.execute(
    `SELECT users.id, users.username, users.email, users.phone, users.display_name,
            users.is_active, users.must_change_password, users.archived_at,
            users.created_at,
            (
              SELECT GROUP_CONCAT(DISTINCT roles.name ORDER BY roles.name SEPARATOR ',')
              FROM user_roles
              JOIN roles ON roles.id = user_roles.role_id
              WHERE user_roles.user_id = users.id AND roles.name IN (${rolePlaceholders})
            ) AS roles
     FROM users
     WHERE ${staffOnlyFilter}
     ORDER BY users.created_at DESC, users.display_name ASC
     LIMIT 100`,
    [...staffRoleNames, ...staffRoleNames, ...staffRoleNames],
  );
  res.json({
    users: rows.map((row) => ({ ...row, roles: row.roles ? row.roles.split(',') : [] })),
    total: Number(countRows[0].total),
  });
});

router.post('/staff-users', requirePermission('users.create'), async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid staff account details.');
    }
    if (!parsed.data.roleNames.every((role) => staffRoleNames.includes(role))) {
      throw new HttpError(400, 'Select one of the supported clinic staff roles.');
    }
    res.status(201).json(await createUserAccount(parsed.data, req, res));
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      next(new HttpError(409, 'A user with that username, email or phone already exists.'));
      return;
    }
    next(error);
  }
});

router.patch('/staff-users/:id', requirePermission('users.edit'), async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid staff account details.');
    }
    if (!parsed.data.roleNames.every((role) => staffRoleNames.includes(role))) {
      throw new HttpError(400, 'Select one of the supported clinic staff roles.');
    }
    if (parsed.data.roleNames.length !== 1) {
      throw new HttpError(400, 'Select exactly one clinic staff role.');
    }
    if (
      parsed.data.temporaryPassword &&
      !isValidAdminPassword(parsed.data.temporaryPassword)
    ) {
      throw new HttpError(400, 'Password must meet the clinic password policy.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [users] = await connection.execute(
        `SELECT users.id, users.username, users.email, users.phone,
                users.password_hash AS passwordHash,
                users.display_name AS displayName,
                users.must_change_password AS mustChangePassword
         FROM users
         WHERE users.id = ? AND EXISTS (
           SELECT 1 FROM user_roles
           JOIN roles ON roles.id = user_roles.role_id
           WHERE user_roles.user_id = users.id AND roles.name IN (${staffRoleNames.map(() => '?').join(',')})
         )
         LIMIT 1 FOR UPDATE`,
        [req.params.id, ...staffRoleNames],
      );
      if (!users.length) throw new HttpError(404, 'Clinic staff account not found.');

      const [currentRoles] = await connection.execute(
        `SELECT roles.name
         FROM user_roles
         JOIN roles ON roles.id = user_roles.role_id
         WHERE user_roles.user_id = ?`,
        [req.params.id],
      );
      if (currentRoles.some((role) => !staffRoleNames.includes(role.name))) {
        throw new HttpError(404, 'Clinic staff account not found.');
      }

      const [roleRows] = await connection.execute(
        `SELECT id, name FROM roles
         WHERE is_active = TRUE AND name = ?`,
        [parsed.data.roleNames[0]],
      );
      if (!roleRows.length) throw new HttpError(400, 'The selected staff role is invalid.');

      if (parsed.data.temporaryPassword) {
        await assertPasswordNotReused(
          connection,
          'user',
          req.params.id,
          parsed.data.temporaryPassword,
          users[0].passwordHash,
        );
        await assertPasswordNotCompromised(parsed.data.temporaryPassword);
        await rememberPreviousPassword(
          connection,
          'user',
          req.params.id,
          users[0].passwordHash,
        );
      }

      await connection.execute(
        `UPDATE users
         SET username = ?, email = ?, phone = ?, display_name = ?
             ${parsed.data.temporaryPassword ? ', password_hash = ?, must_change_password = TRUE' : ''}
         WHERE id = ?`,
        parsed.data.temporaryPassword
          ? [
              parsed.data.username,
              parsed.data.email || null,
              parsed.data.phone || null,
              parsed.data.displayName,
              await bcrypt.hash(parsed.data.temporaryPassword, 12),
              req.params.id,
            ]
          : [
              parsed.data.username,
              parsed.data.email || null,
              parsed.data.phone || null,
              parsed.data.displayName,
              req.params.id,
            ],
      );
      if (parsed.data.temporaryPassword) {
        await connection.execute(
          'UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL',
          [req.params.id],
        );
      }

      await connection.execute('DELETE FROM user_roles WHERE user_id = ?', [req.params.id]);
      await connection.execute(
        'INSERT INTO user_roles (user_id, role_id, assigned_by) VALUES (?, ?, ?)',
        [req.params.id, roleRows[0].id, res.locals.apiUser.id],
      );

      const beforeState = {
        username: users[0].username,
        email: users[0].email,
        phone: users[0].phone,
        displayName: users[0].displayName,
        roles: currentRoles.map((role) => role.name),
      };
      const afterState = {
        username: parsed.data.username,
        email: parsed.data.email || null,
        phone: parsed.data.phone || null,
        displayName: parsed.data.displayName,
        roles: [roleRows[0].name],
        passwordReset: Boolean(parsed.data.temporaryPassword),
      };
      await writeAudit(
        connection,
        res.locals.apiUser.id,
        'user.update',
        'user',
        req.params.id,
        beforeState,
        afterState,
        req,
      );
      await connection.commit();
      res.json({
        id: req.params.id,
        username: parsed.data.username,
        displayName: parsed.data.displayName,
        mustChangePassword:
          Boolean(parsed.data.temporaryPassword) || Boolean(users[0].mustChangePassword),
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      next(new HttpError(409, 'A user with that username, email or phone already exists.'));
      return;
    }
    next(error);
  }
});

router.patch('/staff-users/:id/status', requirePermission('users.deactivate'), async (req, res, next) => {
  try {
    const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'isActive must be true or false.');

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [users] = await connection.execute(
        `SELECT users.id, users.is_active AS isActive
         FROM users
         WHERE users.id = ? AND EXISTS (
           SELECT 1 FROM user_roles
           JOIN roles ON roles.id = user_roles.role_id
           WHERE user_roles.user_id = users.id AND roles.name IN (${staffRoleNames.map(() => '?').join(',')})
         )
         LIMIT 1 FOR UPDATE`,
        [req.params.id, ...staffRoleNames],
      );
      if (!users.length) throw new HttpError(404, 'Clinic staff account not found.');
      const [assignedRoles] = await connection.execute(
        `SELECT roles.name
           FROM user_roles
           JOIN roles ON roles.id = user_roles.role_id
           WHERE user_roles.user_id = ?`,
        [req.params.id],
      );
      if (assignedRoles.some((assignedRole) => !staffRoleNames.includes(assignedRole.name))) {
        throw new HttpError(404, 'Clinic staff account not found.');
      }

      await connection.execute(
        'UPDATE users SET is_active = ?, archived_at = ? WHERE id = ?',
        [parsed.data.isActive, parsed.data.isActive ? null : new Date(), req.params.id],
      );
      await connection.execute(
        `UPDATE admins
         JOIN users ON users.id = ?
         SET admins.is_active = ?
         WHERE LOWER(admins.email) = LOWER(users.email)`,
        [req.params.id, parsed.data.isActive],
      );
      if (!parsed.data.isActive) {
        await connection.execute(
          'UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL',
          [req.params.id],
        );
        await connection.execute(
          `DELETE admin_sessions
           FROM admin_sessions
           JOIN admins ON admins.id = admin_sessions.admin_id
           JOIN users ON users.id = ?
           WHERE LOWER(admins.email) = LOWER(users.email)`,
          [req.params.id],
        );
        await connection.execute(
          `DELETE FROM admin_auth_challenges
           WHERE account_type = 'portal_user' AND account_id = ?`,
          [req.params.id],
        );
        await connection.execute(
          `DELETE admin_auth_challenges
           FROM admin_auth_challenges
           JOIN admins ON admins.id = admin_auth_challenges.account_id
           JOIN users ON users.id = ?
           WHERE admin_auth_challenges.account_type = 'legacy_admin'
             AND LOWER(admins.email) = LOWER(users.email)`,
          [req.params.id],
        );
      }
      await writeAudit(connection, res.locals.apiUser.id, 'user.status', 'user', req.params.id, {
        isActive: Boolean(users[0].isActive),
      }, {
        isActive: parsed.data.isActive,
      }, req);
      await connection.commit();
      if (users[0].isActive && !parsed.data.isActive) {
        notifyStaffDisabled(pool, res.locals.apiUser.id, req.params.id, req);
      }
      res.json({ id: req.params.id, isActive: parsed.data.isActive });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    next(error);
  }
});

router.get('/users', requirePermission('users.view'), async (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 20)));
  const offset = (page - 1) * pageSize;
  const search = String(req.query.search || '').trim();
  const conditions = [];
  const parameters = [];
  if (search) {
    conditions.push('(username LIKE ? OR email LIKE ? OR display_name LIKE ?)');
    parameters.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const [countRows] = await pool.execute(`SELECT COUNT(*) AS total FROM users ${where}`, parameters);
  const [rows] = await pool.execute(
    `SELECT users.id, users.username, users.email, users.phone, users.display_name,
            users.is_active, users.must_change_password, users.archived_at,
            users.created_at
     FROM users ${where}
     ORDER BY users.created_at DESC, users.display_name ASC
     LIMIT ? OFFSET ?`,
    [...parameters, pageSize, offset],
  );
  res.json({
    users: rows,
    total: Number(countRows[0].total),
    page,
    pageSize,
  });
});

router.post('/users', requirePermission('users.create'), async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid user details.');
    res.status(201).json(await createUserAccount(parsed.data, req, res));
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      next(new HttpError(409, 'A user with that username, email or phone already exists.'));
      return;
    }
    next(error);
  }
});

router.patch('/users/:id/status', requirePermission('users.deactivate'), async (req, res, next) => {
  try {
    const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'isActive must be true or false.');
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [users] = await connection.execute(
        'SELECT id, is_active AS isActive FROM users WHERE id = ? LIMIT 1 FOR UPDATE',
        [req.params.id],
      );
      if (!users.length) throw new HttpError(404, 'User not found.');
      if (!parsed.data.isActive) {
        const [superAdminRoles] = await connection.execute(
          `SELECT COUNT(*) AS count
           FROM user_roles
           JOIN roles ON roles.id = user_roles.role_id
           WHERE user_roles.user_id = ? AND roles.name = 'super_admin'`,
          [req.params.id],
        );
        if (Number(superAdminRoles[0].count) > 0) {
          const [activeSuperAdmins] = await connection.execute(
            `SELECT COUNT(*) AS count
             FROM user_roles
             JOIN roles ON roles.id = user_roles.role_id
             JOIN users ON users.id = user_roles.user_id
             WHERE roles.name = 'super_admin' AND users.is_active = TRUE`,
          );
          if (Number(activeSuperAdmins[0].count) <= 1) {
            throw new HttpError(409, 'The last active Super Admin cannot be deactivated.');
          }
        }
      }
      await connection.execute(
        'UPDATE users SET is_active = ?, archived_at = ? WHERE id = ?',
        [parsed.data.isActive, parsed.data.isActive ? null : new Date(), req.params.id],
      );
      if (!parsed.data.isActive) {
        await connection.execute(
          'UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL',
          [req.params.id],
        );
      }
      await writeAudit(connection, res.locals.apiUser.id, 'user.status', 'user', req.params.id, null, {
        isActive: parsed.data.isActive,
      }, req);
      const [staffRoles] = await connection.execute(
        `SELECT roles.name
         FROM user_roles
         JOIN roles ON roles.id = user_roles.role_id
         WHERE user_roles.user_id = ? AND roles.name IN (${staffRoleNames.map(() => '?').join(',')})`,
        [req.params.id, ...staffRoleNames],
      );
      await connection.commit();
      if (users[0].isActive && !parsed.data.isActive && staffRoles.length) {
        notifyStaffDisabled(pool, res.locals.apiUser.id, req.params.id, req);
      }
      res.json({ id: req.params.id, isActive: parsed.data.isActive });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    next(error);
  }
});

router.post('/users/:id/reset-password', requirePermission('users.reset_password'), async (req, res, next) => {
  try {
    const connection = await pool.getConnection();
    const temporaryPassword = `Tmp-${crypto.randomBytes(8).toString('base64url')}!9`;
    try {
      await connection.beginTransaction();
      const [users] = await connection.execute(
        `SELECT id, username, email, password_hash AS passwordHash
         FROM users WHERE id = ? LIMIT 1 FOR UPDATE`,
        [req.params.id],
      );
      if (!users.length) throw new HttpError(404, 'User not found.');
      await assertPasswordNotReused(
        connection,
        'user',
        req.params.id,
        temporaryPassword,
        users[0].passwordHash,
      );
      const [linkedAdmins] = await connection.execute(
        `SELECT id, password_hash AS passwordHash FROM admins
         WHERE LOWER(email) = LOWER(?) FOR UPDATE`,
        [users[0].email || ''],
      );
      for (const admin of linkedAdmins) {
        await assertPasswordNotReused(
          connection,
          'admin',
          admin.id,
          temporaryPassword,
          admin.passwordHash,
        );
      }
      await assertPasswordNotCompromised(temporaryPassword);
      const passwordHash = await bcrypt.hash(temporaryPassword, 12);
      await rememberPreviousPassword(
        connection,
        'user',
        req.params.id,
        users[0].passwordHash,
      );
      for (const admin of linkedAdmins) {
        await rememberPreviousPassword(
          connection,
          'admin',
          admin.id,
          admin.passwordHash,
        );
      }
      await connection.execute(
        'UPDATE users SET password_hash = ?, must_change_password = TRUE WHERE id = ?',
        [passwordHash, req.params.id],
      );
      await connection.execute(
        `UPDATE admins
         JOIN users ON users.id = ?
         SET admins.password_hash = ?
         WHERE LOWER(admins.email) = LOWER(users.email)`,
        [req.params.id, passwordHash],
      );
      await connection.execute(
        'UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL',
        [req.params.id],
      );
      await connection.execute(
        `DELETE admin_sessions
         FROM admin_sessions
         JOIN admins ON admins.id = admin_sessions.admin_id
         JOIN users ON users.id = ?
         WHERE LOWER(admins.email) = LOWER(users.email)`,
        [req.params.id],
      );
      await connection.execute(
        `DELETE FROM admin_auth_challenges
         WHERE account_type = 'portal_user' AND account_id = ?`,
        [req.params.id],
      );
      await writeAudit(
        connection,
        res.locals.apiUser.id,
        'user.password.reset',
        'user',
        req.params.id,
        null,
        { mustChangePassword: true },
        req,
      );
      await connection.commit();
      notifyAdminSecurityEvent(
        pool,
        'portal_user',
        req.params.id,
        'Account password reset by an administrator',
        [`Time: ${new Date().toISOString()}`],
      );
      res.json({ temporaryPassword, mustChangePassword: true });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    next(error);
  }
});

router.post('/users/:id/revoke-sessions', requirePermission('users.revoke_sessions'), async (req, res, next) => {
  try {
    await pool.execute(
      'UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL',
      [req.params.id],
    );
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.get('/appointments', requirePermission('appointments.view'), async (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 20)));
  const offset = (page - 1) * pageSize;
  const date = String(req.query.date || '').trim();
  const status = String(req.query.status || 'all').trim();
  const conditions = [];
  const parameters = [];
  const doctorScope = await getDoctorAccountScope(res.locals.apiRoles, res.locals.apiUser.id);
  if (doctorScope) {
    conditions.push('doctor_id = ?');
    parameters.push(doctorScope);
  }
  if (isPatientOnlyAccount(res.locals.apiRoles)) {
    const patientId = await getOwnPatientId(res.locals.apiUser.id);
    if (!patientId) throw new HttpError(404, 'A patient profile is not linked to this account.');
    conditions.push('patient_id = ?');
    parameters.push(patientId);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    conditions.push('appointment_date = ?');
    parameters.push(date);
  }
  if (['pending','confirmed','checked_in','visited','completed','cancelled','no_show'].includes(status)) {
    conditions.push('status = ?');
    parameters.push(status);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const [countRows] = await pool.execute(`SELECT COUNT(*) AS total FROM appointments ${where}`, parameters);
  const [rows] = await pool.execute(
    `SELECT id, doctor_id AS doctorId, doctor_name AS doctorName, specialty,
            DATE_FORMAT(appointment_date, '%Y-%m-%d') AS date,
            appointment_time AS time, patient_name AS patientName, phone, reason,
            fee, location, status, created_at AS bookedAt
     FROM appointments ${where}
     ORDER BY appointment_date DESC, created_at DESC
     LIMIT ? OFFSET ?`,
    [...parameters, pageSize, offset],
  );
  res.json({
    appointments: rows,
    total: Number(countRows[0].total),
    page,
    pageSize,
  });
});

router.get('/appointment-doctors', requirePermission('appointments.create'), async (req, res) => {
  const search = String(req.query.search || '').trim().replace(/[%_]/g, '').slice(0, 80);
  if (search.length < 2) {
    res.json([]);
    return;
  }
  const [rows] = await pool.execute(
    `SELECT id, name, specialty, fee, location
     FROM doctors
     WHERE is_active = TRUE AND (name LIKE ? OR specialty LIKE ?)
     ORDER BY name ASC LIMIT 20`,
    [`%${search}%`, `%${search}%`],
  );
  res.json(rows.map((doctor) => ({ ...doctor, fee: Number(doctor.fee) })));
});

router.post('/appointments', requirePermission('appointments.create'), async (req, res, next) => {
  const parsed = staffAppointmentSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new HttpError(400, parsed.error.issues[0]?.message || 'Enter valid appointment details.'));
    return;
  }
  const input = parsed.data;
  const isReceptionist = res.locals.apiRoles.includes('receptionist');
  if (input.walkIn && !isReceptionist) {
    next(new HttpError(403, 'Only authorized reception staff can create walk-in appointments.'));
    return;
  }
  if (input.walkIn ? !isAppointmentNotPast(input.date, input.time) : !isAppointmentBookable(input.date, input.time)) {
    next(new HttpError(400, input.walkIn
      ? 'Walk-in appointments cannot be created for a past time.'
      : 'Appointments must be booked at least 3 hours ahead. Past time slots are unavailable.'));
    return;
  }

  const doctorScope = await getDoctorAccountScope(res.locals.apiRoles, res.locals.apiUser.id);
  if (doctorScope && doctorScope !== input.doctorId) {
    next(new HttpError(403, 'You can only book appointments with your assigned doctor profile.'));
    return;
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [doctors] = await connection.execute(
      `SELECT id, name, specialty, fee, location FROM doctors
       WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE`,
      [input.doctorId],
    );
    if (!doctors.length) throw new HttpError(404, 'Doctor not found.');
    const doctor = doctors[0];
    const [patients] = await connection.execute(
      `SELECT id, full_name AS fullName, phone FROM patients
       WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE`,
      [input.patientId],
    );
    if (!patients.length) throw new HttpError(404, 'Active patient not found.');
    const patient = patients[0];
    const [leaves] = await connection.execute(
      `SELECT DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate,
              DATE_FORMAT(end_date, '%Y-%m-%d') AS endDate, status
       FROM doctor_leaves
       WHERE doctor_id = ? AND status = 'approved'
         AND start_date <= ? AND end_date >= ?`,
      [doctor.id, input.date, input.date],
    );
    if (isOnApprovedLeave(input.date, leaves)) {
      throw new HttpError(409, 'This doctor is unavailable on the selected date due to approved leave.');
    }

    const weekday = new Date(`${input.date}T00:00:00.000Z`).getUTCDay();
    const [weeklySchedules] = await connection.execute(
      `SELECT weekday, TIME_FORMAT(start_time, '%H:%i') AS startTime,
              TIME_FORMAT(end_time, '%H:%i') AS endTime,
              TIME_FORMAT(break_start, '%H:%i') AS breakStart,
              TIME_FORMAT(break_end, '%H:%i') AS breakEnd,
              slot_minutes AS slotMinutes, capacity, is_active AS isActive
       FROM doctor_schedules WHERE doctor_id = ?`,
      [doctor.id],
    );
    const schedulesForDay = weeklySchedules.filter((schedule) => Number(schedule.weekday) === weekday);
    let capacity = 1;
    if (weeklySchedules.length) {
      const activeSchedule = schedulesForDay.find((schedule) =>
        Boolean(schedule.isActive) && scheduleContainsTime(schedule, input.time),
      );
      if (!activeSchedule) throw new HttpError(409, 'The selected time is outside this doctor’s active schedule.');
      capacity = Number(activeSchedule.capacity);
    } else if (!DEFAULT_APPOINTMENT_TIMES.includes(input.time)) {
      throw new HttpError(400, 'Choose an available appointment time.');
    }

    const [duplicatePatientSlots] = await connection.execute(
      `SELECT id FROM appointments
       WHERE patient_id = ? AND doctor_id = ? AND appointment_date = ? AND appointment_time = ?
         AND status NOT IN ('cancelled','no_show')
       LIMIT 1`,
      [patient.id, doctor.id, input.date, input.time],
    );
    if (duplicatePatientSlots.length) {
      throw new HttpError(409, 'This patient already has an appointment at that time.');
    }
    const [bookedSlots] = await connection.execute(
      `SELECT COUNT(*) AS booked FROM appointment_slots
       WHERE doctor_id = ? AND appointment_date = ? AND appointment_time = ?`,
      [doctor.id, input.date, input.time],
    );
    if (Number(bookedSlots[0].booked) >= capacity) {
      throw new HttpError(409, 'That appointment slot is full. Choose another time.');
    }

    const appointmentId = randomUUID();
    const appointmentStatus = input.walkIn ? 'checked_in' : 'confirmed';
    await connection.execute(
      `INSERT INTO appointments (
        id, guest_session_id, patient_id, created_by, is_walk_in, walk_in_reason,
        doctor_id, doctor_name, specialty, appointment_date, appointment_time,
        patient_name, phone, reason, fee, location, status
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        appointmentId, patient.id, res.locals.apiUser.id, input.walkIn, input.walkInReason || '',
        doctor.id, doctor.name, doctor.specialty, input.date, input.time,
        patient.fullName, patient.phone, input.reason, doctor.fee, doctor.location, appointmentStatus,
      ],
    );
    await connection.execute(
      `INSERT INTO appointment_slots (doctor_id, appointment_date, appointment_time, appointment_id)
       VALUES (?, ?, ?, ?)`,
      [doctor.id, input.date, input.time, appointmentId],
    );
    await connection.execute(
      `INSERT INTO appointment_status_history (
        id, appointment_id, from_status, to_status, changed_by, reason
      ) VALUES (?, ?, NULL, ?, ?, ?)`,
      [
        randomUUID(), appointmentId, appointmentStatus, res.locals.apiUser.id,
        input.walkIn ? `Walk-in: ${input.walkInReason}` : 'Reception appointment booking',
      ],
    );

    let token = null;
    if (input.walkIn) {
      token = await ensureQueueEntry(
        connection, appointmentId, input.date, input.receptionNote, res.locals.apiUser.id,
      );
    }
    await writeAudit(connection, res.locals.apiUser.id, 'appointment.create', 'appointment', appointmentId, null, {
      patientId: patient.id,
      doctorId: doctor.id,
      date: input.date,
      time: input.time,
      status: appointmentStatus,
      walkIn: input.walkIn,
      walkInReason: input.walkInReason || null,
    }, req);
    await connection.commit();
    res.status(201).json({
      id: appointmentId,
      patientId: patient.id,
      patientName: patient.fullName,
      doctorId: doctor.id,
      doctorName: doctor.name,
      date: input.date,
      time: input.time,
      status: appointmentStatus,
      walkIn: input.walkIn,
      token,
    });
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') {
      next(new HttpError(409, 'That appointment slot has just been booked. Choose another time.'));
    } else {
      next(error);
    }
  } finally {
    connection.release();
  }
});

router.get('/queue/summary', requirePermission('queue.view'), async (req, res) => {
  const date = String(req.query.date || dateInClinicTimezone()).trim();
  if (!isValidDateOnly(date)) throw new HttpError(400, 'Date must be a valid YYYY-MM-DD value.');
  const doctorId = String(req.query.doctorId || '').trim();
  const doctorScope = await getDoctorAccountScope(res.locals.apiRoles, res.locals.apiUser.id);
  const selectedDoctor = doctorScope || doctorId;
  const doctorCondition = selectedDoctor ? ' AND appointments.doctor_id = ?' : '';
  const queueParameters = selectedDoctor ? [date, selectedDoctor] : [date];
  const [queueRows] = await pool.execute(
    `SELECT COUNT(*) AS total,
            SUM(queue.status = 'waiting') AS waitingPatients,
            SUM(queue.status = 'called') AS calledPatients,
            SUM(queue.status = 'with_doctor') AS inConsultation,
            SUM(queue.status = 'completed') AS completedVisits
     FROM appointment_queue AS queue
     JOIN appointments ON appointments.id = queue.appointment_id
     WHERE queue.queue_date = ?${doctorCondition}`,
    queueParameters,
  );
  const [appointmentRows] = await pool.execute(
    `SELECT COUNT(*) AS appointmentsToday,
            SUM(appointments.status = 'checked_in') AS checkedInPatients,
            SUM(appointments.is_walk_in = TRUE) AS walkInPatients
     FROM appointments
     WHERE appointments.appointment_date = ?${doctorCondition}`,
    selectedDoctor ? [date, selectedDoctor] : [date],
  );
  const [patientRows] = await pool.execute('SELECT COUNT(*) AS totalPatients FROM patients WHERE is_active = TRUE');
  res.json({
    date,
    totalPatients: Number(patientRows[0].totalPatients || 0),
    appointmentsToday: Number(appointmentRows[0].appointmentsToday || 0),
    waitingPatients: Number(queueRows[0].waitingPatients || 0),
    calledPatients: Number(queueRows[0].calledPatients || 0),
    checkedInPatients: Number(appointmentRows[0].checkedInPatients || 0),
    inConsultation: Number(queueRows[0].inConsultation || 0),
    completedVisits: Number(queueRows[0].completedVisits || 0),
    walkInPatients: Number(appointmentRows[0].walkInPatients || 0),
  });
});

router.get('/queue/display', requirePermission('queue.view'), async (req, res) => {
  const date = String(req.query.date || dateInClinicTimezone()).trim();
  if (!isValidDateOnly(date)) throw new HttpError(400, 'Date must be a valid YYYY-MM-DD value.');
  const doctorId = String(req.query.doctorId || '').trim();
  const doctorScope = await getDoctorAccountScope(res.locals.apiRoles, res.locals.apiUser.id);
  const selectedDoctor = doctorScope || doctorId;
  const doctorCondition = selectedDoctor ? ' AND appointments.doctor_id = ?' : '';
  const parameters = selectedDoctor ? [date, selectedDoctor] : [date];
  const [rows] = await pool.execute(
    `SELECT queue.token, queue.status,
            appointments.doctor_name AS doctorName,
            appointments.appointment_time AS time
     FROM appointment_queue AS queue
     JOIN appointments ON appointments.id = queue.appointment_id
     WHERE queue.queue_date = ? AND queue.status IN ('waiting','called','with_doctor')
       ${doctorCondition}
     ORDER BY queue.sequence_number ASC`,
    parameters,
  );
  res.json({ date, queue: rows });
});

router.get('/queue', requirePermission('queue.view'), requirePermission('patients.view'), async (req, res) => {
  const date = String(req.query.date || dateInClinicTimezone()).trim();
  const status = String(req.query.status || 'all').trim();
  if (!isValidDateOnly(date)) throw new HttpError(400, 'Date must be a valid YYYY-MM-DD value.');
  if (!['all','waiting','called','with_doctor','completed','cancelled','no_show'].includes(status)) {
    throw new HttpError(400, 'Enter a valid queue status.');
  }
  const page = Number(req.query.page || 1);
  const pageSize = Number(req.query.pageSize || 50);
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new HttpError(400, 'Page must be positive and pageSize must be between 1 and 100.');
  }
  const doctorId = String(req.query.doctorId || '').trim();
  const doctorScope = await getDoctorAccountScope(res.locals.apiRoles, res.locals.apiUser.id);
  const selectedDoctor = doctorScope || doctorId;
  const conditions = ['queue.queue_date = ?'];
  const parameters = [date];
  if (selectedDoctor) {
    conditions.push('appointments.doctor_id = ?');
    parameters.push(selectedDoctor);
  }
  if (status !== 'all') {
    conditions.push('queue.status = ?');
    parameters.push(status);
  }
  const where = `WHERE ${conditions.join(' AND ')}`;
  const [countRows] = await pool.execute(
    `SELECT COUNT(*) AS total FROM appointment_queue AS queue
     JOIN appointments ON appointments.id = queue.appointment_id ${where}`,
    parameters,
  );
  const [rows] = await pool.execute(
    `SELECT queue.id, queue.appointment_id AS appointmentId, queue.token,
            queue.status AS queueStatus, queue.reception_note AS receptionNote,
            DATE_FORMAT(queue.checked_in_at, '%Y-%m-%d %H:%i:%s') AS checkedInAt,
            appointments.patient_id AS patientId, appointments.patient_name AS patientName,
            appointments.phone, appointments.doctor_id AS doctorId,
            appointments.doctor_name AS doctorName,
            DATE_FORMAT(appointments.appointment_date, '%Y-%m-%d') AS date,
            appointments.appointment_time AS time, appointments.status AS appointmentStatus,
            appointments.is_walk_in AS isWalkIn
     FROM appointment_queue AS queue
     JOIN appointments ON appointments.id = queue.appointment_id
     ${where}
     ORDER BY queue.sequence_number ASC
     LIMIT ? OFFSET ?`,
    [...parameters, pageSize, (page - 1) * pageSize],
  );
  res.json({ queue: rows, total: Number(countRows[0].total), page, pageSize });
});

const queueUpdateSchema = z.object({
  status: z.enum(['waiting','called','with_doctor','completed','cancelled','no_show']),
  reason: z.string().trim().max(255).default(''),
  receptionNote: z.string().trim().max(500).optional(),
}).superRefine((update, context) => {
  if (['cancelled','no_show'].includes(update.status) && update.reason.length < 5) {
    context.addIssue({
      code: 'custom',
      path: ['reason'],
      message: 'A reason of at least five characters is required.',
    });
  }
});

router.patch('/queue/:id/status', requirePermission('appointments.check_in'), async (req, res, next) => {
  const parsed = queueUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new HttpError(400, parsed.error.issues[0]?.message || 'Enter a valid queue update.'));
    return;
  }
  if (parsed.data.status === 'cancelled' && !res.locals.apiPermissions.includes('appointments.cancel')) {
    next(new HttpError(403, 'You do not have permission to cancel appointments.'));
    return;
  }

  const doctorScope = await getDoctorAccountScope(res.locals.apiRoles, res.locals.apiUser.id);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      `SELECT queue.id, queue.appointment_id AS appointmentId, queue.status AS queueStatus,
              queue.reception_note AS receptionNote, appointments.status AS appointmentStatus,
              appointments.doctor_id AS doctorId
       FROM appointment_queue AS queue
       JOIN appointments ON appointments.id = queue.appointment_id
       WHERE queue.id = ? ${doctorScope ? 'AND appointments.doctor_id = ?' : ''}
       LIMIT 1 FOR UPDATE`,
      doctorScope ? [req.params.id, doctorScope] : [req.params.id],
    );
    if (!rows.length) throw new HttpError(404, 'Queue entry not found.');
    const current = rows[0];
    const nextStatus = parsed.data.status;
    if (!canTransitionQueueStatus(current.queueStatus, nextStatus)) {
      throw new HttpError(409, `Queue entry cannot transition from ${current.queueStatus} to ${nextStatus}.`);
    }
    const appointmentStatusByQueue = {
      with_doctor: 'visited',
      completed: 'completed',
      cancelled: 'cancelled',
      no_show: 'no_show',
    };
    const appointmentStatus = appointmentStatusByQueue[nextStatus];
    if (appointmentStatus) {
      await connection.execute(
        'UPDATE appointments SET status = ? WHERE id = ?',
        [appointmentStatus, current.appointmentId],
      );
      await connection.execute(
        `INSERT INTO appointment_status_history (
          id, appointment_id, from_status, to_status, changed_by, reason
        ) VALUES (?, ?, ?, ?, ?, ?)`,
        [
          randomUUID(), current.appointmentId, current.appointmentStatus,
          appointmentStatus, res.locals.apiUser.id,
          parsed.data.reason || `Queue status changed to ${nextStatus}`,
        ],
      );
      if (nextStatus === 'cancelled') {
        await connection.execute('DELETE FROM appointment_slots WHERE appointment_id = ?', [current.appointmentId]);
      }
    }
    await connection.execute(
      `UPDATE appointment_queue SET status = ?,
       called_at = CASE WHEN ? = 'called' THEN UTC_TIMESTAMP() WHEN ? = 'waiting' THEN NULL ELSE called_at END,
       completed_at = CASE WHEN ? = 'completed' THEN UTC_TIMESTAMP() ELSE completed_at END,
       reception_note = COALESCE(?, reception_note), updated_by = ?
       WHERE id = ?`,
      [
        nextStatus, nextStatus, nextStatus, nextStatus,
        parsed.data.receptionNote ?? null, res.locals.apiUser.id, req.params.id,
      ],
    );
    await writeAudit(connection, res.locals.apiUser.id, 'queue.status', 'appointment_queue', req.params.id, {
      status: current.queueStatus,
      receptionNote: current.receptionNote,
    }, {
      status: nextStatus,
      receptionNote: parsed.data.receptionNote ?? current.receptionNote,
      reason: parsed.data.reason || null,
    }, req);
    await connection.commit();
    res.json({ id: req.params.id, status: nextStatus, appointmentStatus: appointmentStatus || current.appointmentStatus });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
});

const invoiceItemSchema = z.object({
  itemType: z.string().trim().min(1).max(40),
  description: z.string().trim().min(1).max(255),
  quantity: z.number().positive().max(999999999.999),
  unitPrice: z.number().min(0).max(9999999999.99),
});

const createInvoiceSchema = z.object({
  patientId: z.string().uuid(),
  appointmentId: z.string().uuid().optional(),
  items: z.array(invoiceItemSchema).min(1).max(50),
  discount: z.number().min(0).max(9999999999.99).default(0),
  tax: z.number().min(0).max(9999999999.99).default(0),
});

router.get('/billing/patients', requirePermission('billing.create'), async (req, res) => {
  const search = String(req.query.search || '').trim().replace(/[%_]/g, '').slice(0, 80);
  if (search.length < 2) {
    res.json({ patients: [] });
    return;
  }
  const [rows] = await pool.execute(
    `SELECT id, patient_code AS patientCode, full_name AS fullName, phone
     FROM patients
     WHERE is_active = TRUE AND (patient_code LIKE ? OR full_name LIKE ? OR phone LIKE ?)
     ORDER BY full_name ASC LIMIT 20`,
    [`%${search}%`, `%${search}%`, `%${search}%`],
  );
  res.json({ patients: rows });
});

router.get('/billing/patients/:patientId/appointments', requirePermission('billing.create'), async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT appointments.id, appointments.doctor_name AS doctorName,
            DATE_FORMAT(appointments.appointment_date, '%Y-%m-%d') AS date,
            appointments.appointment_time AS time, appointments.fee, appointments.status
     FROM appointments
     WHERE appointments.patient_id = ?
       AND appointments.status NOT IN ('cancelled', 'no_show')
       AND NOT EXISTS (
         SELECT 1 FROM invoices
         WHERE invoices.appointment_id = appointments.id
           AND invoices.status <> 'cancelled'
       )
     ORDER BY appointments.appointment_date DESC, appointments.created_at DESC
     LIMIT 50`,
    [req.params.patientId],
  );
  res.json(rows.map((row) => ({ ...row, fee: Number(row.fee) })));
});

router.get('/invoices', requirePermission('billing.view'), async (req, res) => {
  const page = Number(req.query.page || 1);
  const pageSize = Number(req.query.pageSize || 20);
  const status = String(req.query.status || '').trim();
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new HttpError(400, 'Page must be positive and pageSize must be between 1 and 100.');
  }
  if (status && !['draft','issued','partially_paid','paid','cancelled','refunded'].includes(status)) {
    throw new HttpError(400, 'Enter a valid invoice status.');
  }
  const conditions = [];
  const parameters = [];
  if (isPatientOnlyAccount(res.locals.apiRoles)) {
    const patientId = await getOwnPatientId(res.locals.apiUser.id);
    if (!patientId) throw new HttpError(404, 'A patient profile is not linked to this account.');
    conditions.push('invoices.patient_id = ?');
    parameters.push(patientId);
  }
  if (status) {
    conditions.push('invoices.status = ?');
    parameters.push(status);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const [countRows] = await pool.execute(
    `SELECT COUNT(*) AS total FROM invoices ${where}`,
    parameters,
  );
  const [rows] = await pool.execute(
    `SELECT invoices.id, invoices.invoice_number AS invoiceNumber,
            invoices.patient_id AS patientId, patients.full_name AS patientName,
            invoices.appointment_id AS appointmentId, invoices.subtotal,
            invoices.discount, invoices.tax, invoices.total, invoices.status,
            DATE_FORMAT(invoices.issued_at, '%Y-%m-%d %H:%i:%s') AS issuedAt,
            DATE_FORMAT(invoices.created_at, '%Y-%m-%d %H:%i:%s') AS createdAt,
            (SELECT COALESCE(SUM(amount), 0) FROM payments
             WHERE invoice_id = invoices.id AND status IN ('succeeded','refunded')) AS amountPaid,
            (SELECT COALESCE(SUM(refunds.amount), 0)
             FROM refunds JOIN payments ON payments.id = refunds.payment_id
             WHERE payments.invoice_id = invoices.id AND refunds.status = 'succeeded') AS amountRefunded
     FROM invoices
     JOIN patients ON patients.id = invoices.patient_id
     ${where}
     ORDER BY invoices.created_at DESC, invoices.id DESC
     LIMIT ? OFFSET ?`,
    [...parameters, pageSize, (page - 1) * pageSize],
  );
  const invoices = rows.map((invoice) => ({
    ...invoice,
    subtotal: Number(invoice.subtotal),
    discount: Number(invoice.discount),
    tax: Number(invoice.tax),
    total: Number(invoice.total),
    amountPaid: Number(invoice.amountPaid),
    amountRefunded: Number(invoice.amountRefunded),
  }));
  res.json({ invoices, total: Number(countRows[0].total), page, pageSize });
});

router.get('/invoices/:id', requirePermission('billing.view'), async (req, res) => {
  const conditions = ['invoices.id = ?'];
  const parameters = [req.params.id];
  if (isPatientOnlyAccount(res.locals.apiRoles)) {
    const patientId = await getOwnPatientId(res.locals.apiUser.id);
    if (!patientId) throw new HttpError(404, 'A patient profile is not linked to this account.');
    conditions.push('invoices.patient_id = ?');
    parameters.push(patientId);
  }
  const [invoiceRows] = await pool.execute(
    `SELECT invoices.id, invoices.invoice_number AS invoiceNumber,
            invoices.patient_id AS patientId, patients.full_name AS patientName,
            invoices.appointment_id AS appointmentId, invoices.subtotal,
            invoices.discount, invoices.tax, invoices.total, invoices.status,
            DATE_FORMAT(invoices.issued_at, '%Y-%m-%d %H:%i:%s') AS issuedAt,
            DATE_FORMAT(invoices.created_at, '%Y-%m-%d %H:%i:%s') AS createdAt
     FROM invoices JOIN patients ON patients.id = invoices.patient_id
     WHERE ${conditions.join(' AND ')} LIMIT 1`,
    parameters,
  );
  if (!invoiceRows.length) throw new HttpError(404, 'Invoice not found.');
  const [items] = await pool.execute(
    `SELECT id, item_type AS itemType, description, quantity, unit_price AS unitPrice,
            total_price AS totalPrice
     FROM invoice_items WHERE invoice_id = ? ORDER BY id`,
    [req.params.id],
  );
  const [payments] = await pool.execute(
    `SELECT id, provider, provider_reference AS providerReference, amount, currency, status,
            DATE_FORMAT(received_at, '%Y-%m-%d %H:%i:%s') AS receivedAt,
            DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS createdAt
     FROM payments WHERE invoice_id = ? ORDER BY created_at DESC, id DESC`,
    [req.params.id],
  );
  const [refunds] = await pool.execute(
    `SELECT refunds.id, refunds.payment_id AS paymentId, refunds.amount,
            refunds.reason, refunds.provider_reference AS providerReference, refunds.status,
            DATE_FORMAT(refunds.processed_at, '%Y-%m-%d %H:%i:%s') AS processedAt,
            DATE_FORMAT(refunds.created_at, '%Y-%m-%d %H:%i:%s') AS createdAt
     FROM refunds JOIN payments ON payments.id = refunds.payment_id
     WHERE payments.invoice_id = ? ORDER BY refunds.created_at DESC, refunds.id DESC`,
    [req.params.id],
  );
  const invoice = invoiceRows[0];
  for (const field of ['subtotal','discount','tax','total']) {
    invoice[field] = Number(invoice[field]);
  }
  res.json({
    invoice,
    items: items.map((item) => ({
      ...item,
      quantity: Number(item.quantity),
      unitPrice: Number(item.unitPrice),
      totalPrice: Number(item.totalPrice),
    })),
    payments: payments.map((payment) => ({ ...payment, amount: Number(payment.amount) })),
    refunds: refunds.map((refund) => ({ ...refund, amount: Number(refund.amount) })),
  });
});

router.post('/invoices', requirePermission('billing.create'), async (req, res, next) => {
  const parsed = createInvoiceSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new HttpError(400, parsed.error.issues[0]?.message || 'Enter valid invoice details.'));
    return;
  }
  let amounts;
  try {
    amounts = calculateInvoiceAmounts(parsed.data.items, parsed.data.discount, parsed.data.tax);
  } catch (error) {
    next(new HttpError(400, error.message));
    return;
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [patients] = await connection.execute(
      'SELECT id FROM patients WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE',
      [parsed.data.patientId],
    );
    if (!patients.length) throw new HttpError(404, 'Active patient not found.');
    if (parsed.data.appointmentId) {
      const [appointments] = await connection.execute(
        `SELECT id FROM appointments
         WHERE id = ? AND patient_id = ? AND status NOT IN ('cancelled','no_show')
         LIMIT 1 FOR UPDATE`,
        [parsed.data.appointmentId, parsed.data.patientId],
      );
      if (!appointments.length) throw new HttpError(404, 'Active appointment for this patient not found.');
      const [existingInvoices] = await connection.execute(
        `SELECT id FROM invoices
         WHERE appointment_id = ? AND status <> 'cancelled'
         LIMIT 1 FOR UPDATE`,
        [parsed.data.appointmentId],
      );
      if (existingInvoices.length) {
        throw new HttpError(409, 'An active invoice already exists for this appointment.');
      }
    }

    const invoiceId = randomUUID();
    const invoiceNumber = `INV-${dateInClinicTimezone().replace(/-/g, '')}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    await connection.execute(
      `INSERT INTO invoices (
        id, invoice_number, patient_id, appointment_id, subtotal, discount, tax,
        total, status, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)`,
      [
        invoiceId, invoiceNumber, parsed.data.patientId, parsed.data.appointmentId || null,
        amounts.subtotal, amounts.discount, amounts.tax, amounts.total, res.locals.apiUser.id,
      ],
    );
    for (const item of amounts.items) {
      await connection.execute(
        `INSERT INTO invoice_items (
          id, invoice_id, item_type, description, quantity, unit_price, total_price
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          randomUUID(), invoiceId, item.itemType, item.description,
          item.quantity, item.unitPrice, item.totalPrice,
        ],
      );
    }
    await writeAudit(connection, res.locals.apiUser.id, 'invoice.create', 'invoice', invoiceId, null, {
      invoiceNumber,
      patientId: parsed.data.patientId,
      appointmentId: parsed.data.appointmentId || null,
      subtotal: amounts.subtotal,
      discount: amounts.discount,
      tax: amounts.tax,
      total: amounts.total,
      status: 'draft',
    }, req);
    await connection.commit();
    res.status(201).json({
      id: invoiceId,
      invoiceNumber,
      patientId: parsed.data.patientId,
      subtotal: amounts.subtotal,
      discount: amounts.discount,
      tax: amounts.tax,
      total: amounts.total,
      status: 'draft',
    });
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') {
      next(new HttpError(409, 'An invoice with this number already exists. Please retry.'));
    } else {
      next(error);
    }
  } finally {
    connection.release();
  }
});

router.post('/invoices/:id/issue', requirePermission('billing.create'), async (req, res, next) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      'SELECT id, status, total FROM invoices WHERE id = ? LIMIT 1 FOR UPDATE',
      [req.params.id],
    );
    if (!rows.length) throw new HttpError(404, 'Invoice not found.');
    if (rows[0].status !== 'draft') throw new HttpError(409, 'Only draft invoices can be issued.');
    const issuedStatus = Number(rows[0].total) === 0 ? 'paid' : 'issued';
    await connection.execute(
      'UPDATE invoices SET status = ?, issued_at = UTC_TIMESTAMP() WHERE id = ?',
      [issuedStatus, req.params.id],
    );
    await writeAudit(connection, res.locals.apiUser.id, 'invoice.issue', 'invoice', req.params.id, {
      status: 'draft',
    }, {
      status: issuedStatus,
    }, req);
    await connection.commit();
    res.json({ id: req.params.id, status: issuedStatus });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
});

router.post('/invoices/:id/cancel', requirePermission('billing.create'), async (req, res, next) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      'SELECT id, status FROM invoices WHERE id = ? LIMIT 1 FOR UPDATE',
      [req.params.id],
    );
    if (!rows.length) throw new HttpError(404, 'Invoice not found.');
    if (!['draft','issued'].includes(rows[0].status)) {
      throw new HttpError(409, 'Only unpaid draft or issued invoices can be cancelled.');
    }
    const [paymentRows] = await connection.execute(
      `SELECT COUNT(*) AS payments FROM payments
       WHERE invoice_id = ? AND status IN ('pending','succeeded','refunded')`,
      [req.params.id],
    );
    if (Number(paymentRows[0].payments) > 0) {
      throw new HttpError(409, 'An invoice with recorded payments cannot be cancelled; create a refund if needed.');
    }
    await connection.execute(
      "UPDATE invoices SET status = 'cancelled' WHERE id = ?",
      [req.params.id],
    );
    await writeAudit(connection, res.locals.apiUser.id, 'invoice.cancel', 'invoice', req.params.id, {
      status: rows[0].status,
    }, {
      status: 'cancelled',
    }, req);
    await connection.commit();
    res.json({ id: req.params.id, status: 'cancelled' });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
});

const paymentSchema = z.object({
  amount: z.number().positive().max(9999999999.99),
  provider: z.enum(['cash','card','upi','bank_transfer','cheque','other']).default('cash'),
  providerReference: z.string().trim().min(1).max(255),
});

router.post('/invoices/:id/payments', requirePermission('payments.record'), async (req, res, next) => {
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new HttpError(400, parsed.error.issues[0]?.message || 'Enter valid payment details.'));
    return;
  }
  let amountCents;
  try {
    amountCents = amountToCents(parsed.data.amount);
  } catch (error) {
    next(new HttpError(400, error.message));
    return;
  }
  if (amountCents <= 0n) {
    next(new HttpError(400, 'Payment amount must be greater than zero.'));
    return;
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [invoices] = await connection.execute(
      'SELECT id, total, status FROM invoices WHERE id = ? LIMIT 1 FOR UPDATE',
      [req.params.id],
    );
    if (!invoices.length) throw new HttpError(404, 'Invoice not found.');
    if (!['issued','partially_paid'].includes(invoices[0].status)) {
      throw new HttpError(409, 'Payments can only be recorded against issued invoices with a balance.');
    }
    const totals = await getInvoicePaymentTotals(connection, req.params.id);
    const invoiceTotalCents = amountToCents(Number(invoices[0].total));
    if (totals.paidCents >= invoiceTotalCents ||
        amountCents > invoiceTotalCents - totals.paidCents) {
      throw new HttpError(409, 'Payment exceeds the remaining invoice balance.');
    }
    const paymentId = randomUUID();
    await connection.execute(
      `INSERT INTO payments (
        id, invoice_id, provider, provider_reference, amount, currency, status, received_at
      ) VALUES (?, ?, ?, ?, ?, 'INR', 'succeeded', UTC_TIMESTAMP())`,
      [
        paymentId, req.params.id, parsed.data.provider,
        parsed.data.providerReference || null, Number(amountCents) / 100,
      ],
    );
    const nextPaid = totals.paidCents + amountCents;
    const invoiceStatus = invoiceStatusFromTotals(
      invoiceTotalCents, nextPaid, totals.refundedCents,
    );
    await connection.execute(
      'UPDATE invoices SET status = ? WHERE id = ?',
      [invoiceStatus, req.params.id],
    );
    await writeAudit(connection, res.locals.apiUser.id, 'payment.record', 'payment', paymentId, null, {
      invoiceId: req.params.id,
      amount: Number(amountCents) / 100,
      provider: parsed.data.provider,
      providerReference: parsed.data.providerReference || null,
      status: 'succeeded',
    }, req);
    await connection.commit();
    res.status(201).json({
      id: paymentId,
      invoiceId: req.params.id,
      amount: Number(amountCents) / 100,
      provider: parsed.data.provider,
      status: 'succeeded',
      invoiceStatus,
    });
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') {
      next(new HttpError(409, 'This payment reference has already been recorded.'));
    } else {
      next(error);
    }
  } finally {
    connection.release();
  }
});

const createRefundSchema = z.object({
  amount: z.number().positive().max(9999999999.99),
  reason: z.string().trim().min(5).max(255),
});

router.post('/payments/:id/refunds', requirePermission('refunds.create'), async (req, res, next) => {
  const parsed = createRefundSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new HttpError(400, parsed.error.issues[0]?.message || 'Enter valid refund details.'));
    return;
  }
  let amountCents;
  try {
    amountCents = amountToCents(parsed.data.amount);
  } catch (error) {
    next(new HttpError(400, error.message));
    return;
  }
  if (amountCents <= 0n) {
    next(new HttpError(400, 'Refund amount must be greater than zero.'));
    return;
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [payments] = await connection.execute(
      `SELECT payments.id, payments.amount, payments.status, payments.invoice_id AS invoiceId
       FROM payments WHERE payments.id = ? LIMIT 1 FOR UPDATE`,
      [req.params.id],
    );
    if (!payments.length) throw new HttpError(404, 'Payment not found.');
    if (!['succeeded','refunded'].includes(payments[0].status)) {
      throw new HttpError(409, 'Only successful payments can be refunded.');
    }
    const [refundRows] = await connection.execute(
      `SELECT COALESCE(SUM(amount), 0) AS reserved
       FROM refunds WHERE payment_id = ? AND status IN ('pending','succeeded')`,
      [req.params.id],
    );
    const paymentCents = amountToCents(Number(payments[0].amount));
    const reservedCents = amountToCents(Number(refundRows[0].reserved || 0));
    if (amountCents > paymentCents - reservedCents) {
      throw new HttpError(409, 'Refund exceeds the unrefunded payment amount.');
    }
    const refundId = randomUUID();
    await connection.execute(
      `INSERT INTO refunds (id, payment_id, amount, reason, status, created_by)
       VALUES (?, ?, ?, ?, 'pending', ?)`,
      [
        refundId, req.params.id, Number(amountCents) / 100,
        parsed.data.reason, res.locals.apiUser.id,
      ],
    );
    await writeAudit(connection, res.locals.apiUser.id, 'refund.create', 'refund', refundId, null, {
      paymentId: req.params.id,
      invoiceId: payments[0].invoiceId,
      amount: Number(amountCents) / 100,
      reason: parsed.data.reason,
      status: 'pending',
    }, req);
    await connection.commit();
    res.status(201).json({
      id: refundId,
      paymentId: req.params.id,
      amount: Number(amountCents) / 100,
      status: 'pending',
    });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
});

const refundStatusSchema = z.object({
  status: z.enum(['succeeded','failed','cancelled']),
  providerReference: z.string().trim().max(255).optional(),
});

router.patch('/refunds/:id/status', requirePermission('refunds.create'), async (req, res, next) => {
  const parsed = refundStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new HttpError(400, parsed.error.issues[0]?.message || 'Enter a valid refund status.'));
    return;
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [refunds] = await connection.execute(
      `SELECT refunds.id, refunds.payment_id AS paymentId, refunds.amount,
              refunds.status, payments.invoice_id AS invoiceId, payments.amount AS paymentAmount
       FROM refunds
       JOIN payments ON payments.id = refunds.payment_id
       WHERE refunds.id = ? LIMIT 1 FOR UPDATE`,
      [req.params.id],
    );
    if (!refunds.length) throw new HttpError(404, 'Refund not found.');
    if (refunds[0].status !== 'pending') {
      throw new HttpError(409, 'Only pending refunds can be finalized.');
    }
    await connection.execute(
      `UPDATE refunds
       SET status = ?, provider_reference = COALESCE(?, provider_reference),
           processed_at = CASE WHEN ? = 'succeeded' THEN UTC_TIMESTAMP() ELSE NULL END
       WHERE id = ?`,
      [
        parsed.data.status, parsed.data.providerReference || null,
        parsed.data.status, req.params.id,
      ],
    );
    let invoiceStatus;
    if (parsed.data.status === 'succeeded') {
      const [refundTotals] = await connection.execute(
        `SELECT COALESCE(SUM(amount), 0) AS refunded
         FROM refunds WHERE payment_id = ? AND status = 'succeeded'`,
        [refunds[0].paymentId],
      );
      if (amountToCents(Number(refundTotals[0].refunded || 0)) >= amountToCents(Number(refunds[0].paymentAmount))) {
        await connection.execute(
          "UPDATE payments SET status = 'refunded' WHERE id = ?",
          [refunds[0].paymentId],
        );
      }
      const totals = await getInvoicePaymentTotals(connection, refunds[0].invoiceId);
      const [invoiceRows] = await connection.execute(
        'SELECT total FROM invoices WHERE id = ? LIMIT 1 FOR UPDATE',
        [refunds[0].invoiceId],
      );
      if (!invoiceRows.length) throw new HttpError(404, 'Invoice not found.');
      invoiceStatus = invoiceStatusFromTotals(
        amountToCents(Number(invoiceRows[0].total)),
        totals.paidCents,
        totals.refundedCents,
      );
      await connection.execute(
        'UPDATE invoices SET status = ? WHERE id = ?',
        [invoiceStatus, refunds[0].invoiceId],
      );
    }
    await writeAudit(connection, res.locals.apiUser.id, 'refund.status', 'refund', req.params.id, {
      status: refunds[0].status,
    }, {
      status: parsed.data.status,
      providerReference: parsed.data.providerReference || null,
      invoiceStatus: invoiceStatus || null,
    }, req);
    await connection.commit();
    res.json({
      id: req.params.id,
      status: parsed.data.status,
      invoiceStatus: invoiceStatus || null,
    });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
});

const expenseSchema = z.object({
  category: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(255),
  amount: z.number().positive().max(9999999999.99),
  date: z.string().refine(isValidDateOnly, 'Expense date must be a valid YYYY-MM-DD value.'),
});

router.get('/expenses', requirePermission('expenses.manage'), async (req, res) => {
  const page = Number(req.query.page || 1);
  const pageSize = Number(req.query.pageSize || 50);
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new HttpError(400, 'Page must be positive and pageSize must be between 1 and 100.');
  }
  const [countRows] = await pool.execute('SELECT COUNT(*) AS total FROM expenses');
  const [rows] = await pool.execute(
    `SELECT expenses.id, expenses.category, expenses.description, expenses.amount,
            DATE_FORMAT(expenses.expense_date, '%Y-%m-%d') AS date,
            users.display_name AS recordedBy,
            DATE_FORMAT(expenses.created_at, '%Y-%m-%d %H:%i:%s') AS createdAt
     FROM expenses LEFT JOIN users ON users.id = expenses.recorded_by
     ORDER BY expenses.expense_date DESC, expenses.created_at DESC
     LIMIT ? OFFSET ?`,
    [pageSize, (page - 1) * pageSize],
  );
  res.json({
    expenses: rows.map((expense) => ({ ...expense, amount: Number(expense.amount) })),
    total: Number(countRows[0].total),
    page,
    pageSize,
  });
});

router.post('/expenses', requirePermission('expenses.manage'), async (req, res, next) => {
  const parsed = expenseSchema.safeParse(req.body);
  if (!parsed.success) {
    next(new HttpError(400, parsed.error.issues[0]?.message || 'Enter valid expense details.'));
    return;
  }
  let amountCents;
  try {
    amountCents = amountToCents(parsed.data.amount);
  } catch (error) {
    next(new HttpError(400, error.message));
    return;
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const expenseId = randomUUID();
    await connection.execute(
      `INSERT INTO expenses (id, category, description, amount, expense_date, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        expenseId, parsed.data.category, parsed.data.description,
        Number(amountCents) / 100, parsed.data.date, res.locals.apiUser.id,
      ],
    );
    await writeAudit(connection, res.locals.apiUser.id, 'expense.create', 'expense', expenseId, null, {
      category: parsed.data.category,
      description: parsed.data.description,
      amount: Number(amountCents) / 100,
      date: parsed.data.date,
    }, req);
    await connection.commit();
    res.status(201).json({
      id: expenseId,
      category: parsed.data.category,
      description: parsed.data.description,
      amount: Number(amountCents) / 100,
      date: parsed.data.date,
    });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
});

const appointmentStatusSchema = z.object({
  status: z.enum(['pending','confirmed','checked_in','visited','completed','cancelled','no_show']),
  reason: z.string().trim().max(255).default(''),
});

router.patch('/appointments/:id/status', requirePermission('appointments.edit'), async (req, res, next) => {
  try {
    const parsed = appointmentStatusSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Enter a valid appointment status.');
    const doctorScope = await getDoctorAccountScope(res.locals.apiRoles, res.locals.apiUser.id);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        `SELECT id, status, DATE_FORMAT(appointment_date, '%Y-%m-%d') AS appointmentDate
         FROM appointments
         WHERE id = ? ${doctorScope ? 'AND doctor_id = ?' : ''}
         LIMIT 1 FOR UPDATE`,
        doctorScope ? [req.params.id, doctorScope] : [req.params.id],
      );
      if (!rows.length) throw new HttpError(404, 'Appointment not found.');
      const fromStatus = rows[0].status;
      const toStatus = parsed.data.status;
      if (['visited','completed'].includes(fromStatus) && toStatus === 'cancelled') {
        throw new HttpError(409, 'A visited or completed appointment cannot be cancelled.');
      }
      if (toStatus === 'checked_in' && !['pending','confirmed'].includes(fromStatus)) {
        throw new HttpError(409, 'Only pending or confirmed appointments can be checked in.');
      }
      await connection.execute(
        'UPDATE appointments SET status = ? WHERE id = ?',
        [toStatus, req.params.id],
      );
      await connection.execute(
        `INSERT INTO appointment_status_history (
          id, appointment_id, from_status, to_status, changed_by, reason
        ) VALUES (?, ?, ?, ?, ?, ?)`,
        [randomUUID(), req.params.id, fromStatus, toStatus, res.locals.apiUser.id, parsed.data.reason],
      );
      let queueToken = null;
      if (toStatus === 'checked_in') {
        queueToken = await ensureQueueEntry(
          connection,
          req.params.id,
          rows[0].appointmentDate,
          parsed.data.reason,
          res.locals.apiUser.id,
        );
      }
      if (toStatus === 'cancelled') {
        await connection.execute(
          'DELETE FROM appointment_slots WHERE appointment_id = ?',
          [req.params.id],
        );
        const [queueRows] = await connection.execute(
          `SELECT id, status FROM appointment_queue WHERE appointment_id = ? LIMIT 1 FOR UPDATE`,
          [req.params.id],
        );
        if (queueRows.length && queueRows[0].status !== 'cancelled') {
          if (!canTransitionQueueStatus(queueRows[0].status, 'cancelled')) {
            throw new HttpError(409, `Queue entry cannot transition from ${queueRows[0].status} to cancelled.`);
          }
          await connection.execute(
            `UPDATE appointment_queue SET status = 'cancelled', updated_by = ? WHERE id = ?`,
            [res.locals.apiUser.id, queueRows[0].id],
          );
          await writeAudit(connection, res.locals.apiUser.id, 'queue.status', 'appointment_queue', queueRows[0].id, {
            status: queueRows[0].status,
          }, {
            status: 'cancelled',
            reason: parsed.data.reason || null,
          }, req);
        }
      }
      await writeAudit(connection, res.locals.apiUser.id, 'appointment.status', 'appointment', req.params.id, {
        status: fromStatus,
      }, {
        status: toStatus,
      }, req);
      await connection.commit();
      res.json({ id: req.params.id, status: toStatus, token: queueToken });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    next(error);
  }
});

router.post('/appointments/:id/check-in', requirePermission('appointments.check_in'), async (req, res, next) => {
  try {
    const parsed = z.object({
      receptionNote: z.string().trim().max(500).default(''),
    }).safeParse(req.body || {});
    if (!parsed.success) throw new HttpError(400, 'Enter a valid reception note.');
    const doctorScope = await getDoctorAccountScope(res.locals.apiRoles, res.locals.apiUser.id);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        `SELECT id, status, DATE_FORMAT(appointment_date, '%Y-%m-%d') AS appointmentDate
         FROM appointments
         WHERE id = ? ${doctorScope ? 'AND doctor_id = ?' : ''}
         LIMIT 1 FOR UPDATE`,
        doctorScope ? [req.params.id, doctorScope] : [req.params.id],
      );
      if (!rows.length) throw new HttpError(404, 'Appointment not found.');
      if (!['pending','confirmed'].includes(rows[0].status)) {
        throw new HttpError(409, 'Only pending or confirmed appointments can be checked in.');
      }
      await connection.execute(
        'UPDATE appointments SET status = ? WHERE id = ?',
        ['checked_in', req.params.id],
      );
      await connection.execute(
        `INSERT INTO appointment_status_history (
          id, appointment_id, from_status, to_status, changed_by, reason
        ) VALUES (?, ?, ?, 'checked_in', ?, ?)`,
        [
          randomUUID(), req.params.id, rows[0].status, res.locals.apiUser.id,
          parsed.data.receptionNote ? `Reception check-in: ${parsed.data.receptionNote}`.slice(0, 255) : 'Reception check-in',
        ],
      );
      const queueDate = rows[0].appointmentDate;
      const token = await ensureQueueEntry(
        connection, req.params.id, queueDate, parsed.data.receptionNote, res.locals.apiUser.id,
      );
      await writeAudit(connection, res.locals.apiUser.id, 'appointment.check_in', 'appointment', req.params.id, {
        status: rows[0].status,
      }, {
        status: 'checked_in',
        token,
        receptionNote: parsed.data.receptionNote,
      }, req);
      await connection.commit();
      res.json({ id: req.params.id, status: 'checked_in', token });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    next(error);
  }
});

const patientSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().regex(/^\d{10,15}$/),
  email: z.string().trim().email().max(254).optional(),
  dateOfBirth: optionalDateOnlySchema,
  gender: z.enum(['male','female','other','unknown']).optional(),
  bloodGroup: z.string().trim().max(8).optional(),
  address: z.string().trim().max(500).default(''),
  emergencyContact: z.string().trim().max(120).default(''),
});

router.get('/patients', requirePermission('patients.view'), async (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 20)));
  const offset = (page - 1) * pageSize;
  const search = String(req.query.search || '').trim();
  const conditions = [];
  const parameters = [];
  const doctorScope = await getDoctorAccountScope(res.locals.apiRoles, res.locals.apiUser.id);
  if (doctorScope) {
    conditions.push(`patients.id IN (
      SELECT appointments.patient_id FROM appointments
      WHERE appointments.doctor_id = ? AND appointments.patient_id IS NOT NULL
    )`);
    parameters.push(doctorScope);
  }
  if (isPatientOnlyAccount(res.locals.apiRoles)) {
    const patientId = await getOwnPatientId(res.locals.apiUser.id);
    if (!patientId) throw new HttpError(404, 'A patient profile is not linked to this account.');
    conditions.push('patients.id = ?');
    parameters.push(patientId);
  }
  if (search) {
    conditions.push('(full_name LIKE ? OR phone LIKE ? OR patient_code LIKE ?)');
    parameters.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const [countRows] = await pool.execute(`SELECT COUNT(*) AS total FROM patients ${where}`, parameters);
  const [rows] = await pool.execute(
    `SELECT id, patient_code AS patientCode, full_name AS fullName, phone, email,
            date_of_birth AS dateOfBirth, gender, blood_group AS bloodGroup,
            address, emergency_contact AS emergencyContact, is_active AS isActive
     FROM patients ${where}
     ORDER BY created_at DESC, full_name ASC
     LIMIT ? OFFSET ?`,
    [...parameters, pageSize, offset],
  );
  res.json({ patients: rows, total: Number(countRows[0].total), page, pageSize });
});

router.post('/patients', requirePermission('patients.create'), async (req, res, next) => {
  try {
    const parsed = patientSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid patient details.');
    const [existing] = await pool.execute(
      'SELECT id FROM patients WHERE phone = ? LIMIT 1',
      [parsed.data.phone],
    );
    if (existing.length) throw new HttpError(409, 'A patient with this phone number already exists.');
    const patientId = randomUUID();
    const patientCode = `PT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    await pool.execute(
      `INSERT INTO patients (
        id, patient_code, full_name, phone, email, date_of_birth, gender,
        blood_group, address, emergency_contact, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
      [
        patientId,
        patientCode,
        parsed.data.fullName,
        parsed.data.phone,
        parsed.data.email || null,
        parsed.data.dateOfBirth || null,
        parsed.data.gender || null,
        parsed.data.bloodGroup || null,
        parsed.data.address,
        parsed.data.emergencyContact,
      ],
    );
    res.status(201).json({
      id: patientId,
      patientCode,
      fullName: parsed.data.fullName,
      phone: parsed.data.phone,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/patients/me/profile', requireApiSession, async (req, res, next) => {
  try {
    const patientId = await getOwnPatientId(res.locals.apiUser.id);
    if (!patientId) throw new HttpError(404, 'A patient profile is not linked to this account.');
    const [rows] = await pool.execute(
      `SELECT id, patient_code AS patientCode, full_name AS fullName, phone, email,
              date_of_birth AS dateOfBirth, gender, blood_group AS bloodGroup,
              address, emergency_contact AS emergencyContact, is_active AS isActive
       FROM patients WHERE id = ? LIMIT 1`,
      [patientId],
    );
    res.json(rows[0]);
  } catch (error) {
    next(error);
  }
});

router.put('/patients/me/profile', requireApiSession, async (req, res, next) => {
  try {
    const parsed = patientSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid profile details.');
    const patientId = await getOwnPatientId(res.locals.apiUser.id);
    if (!patientId) throw new HttpError(404, 'A patient profile is not linked to this account.');
    const [existing] = await pool.execute('SELECT phone FROM patients WHERE id = ? LIMIT 1', [patientId]);
    if (existing[0].phone !== parsed.data.phone) {
      throw new HttpError(400, 'Mobile number changes require a separate OTP verification.');
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute(
        `UPDATE patients SET
          full_name = ?, email = ?, date_of_birth = ?, gender = ?, blood_group = ?,
          address = ?, emergency_contact = ?
         WHERE id = ?`,
        [
          parsed.data.fullName,
          parsed.data.email || null,
          parsed.data.dateOfBirth || null,
          parsed.data.gender || null,
          parsed.data.bloodGroup || null,
          parsed.data.address,
          parsed.data.emergencyContact,
          patientId,
        ],
      );
      await connection.execute(
        'UPDATE users SET display_name = ?, email = ? WHERE id = ?',
        [parsed.data.fullName, parsed.data.email || null, res.locals.apiUser.id],
      );
      await connection.commit();
      res.json({ id: patientId, ...parsed.data });
    } catch (error) {
      await connection.rollback();
      if (error.code === 'ER_DUP_ENTRY') {
        throw new HttpError(409, 'That email address is already associated with another account.');
      }
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    next(error);
  }
});

const familyMemberSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  relationship: z.string().trim().min(2).max(60),
  phone: z.string().trim().regex(/^\d{10,15}$/).optional(),
  dateOfBirth: optionalDateOnlySchema,
  gender: z.enum(['male','female','other','unknown']).optional(),
});

router.get('/patients/:id/family-members', requireApiSession, async (req, res, next) => {
  try {
    if (!(await canAccessPatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, req.params.id))) {
      throw new HttpError(403, 'You are not authorized to view this patient family.');
    }
    const [rows] = await pool.execute(
      `SELECT id, full_name AS fullName, relationship, phone,
              date_of_birth AS dateOfBirth, gender, is_active AS isActive
       FROM family_members WHERE patient_id = ?
       ORDER BY created_at DESC`,
      [req.params.id],
    );
    res.json(rows);
  } catch (error) {
    next(error);
  }
});

router.post('/patients/:id/family-members', requireApiSession, async (req, res, next) => {
  try {
    const patientId = req.params.id;
    if (!(await canManagePatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, patientId))) {
      throw new HttpError(403, 'You are not authorized to manage this family.');
    }
    const parsed = familyMemberSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid family member.');
    const id = randomUUID();
    await pool.execute(
      `INSERT INTO family_members (
        id, patient_id, full_name, relationship, phone, date_of_birth, gender, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, TRUE)`,
      [
        id,
        patientId,
        parsed.data.fullName,
        parsed.data.relationship,
        parsed.data.phone || null,
        parsed.data.dateOfBirth || null,
        parsed.data.gender || null,
      ],
    );
    res.status(201).json({ id, patientId, ...parsed.data, isActive: true });
  } catch (error) {
    next(error);
  }
});

router.put('/family-members/:id', requireApiSession, async (req, res, next) => {
  try {
    const parsed = familyMemberSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid family member.');
    const [rows] = await pool.execute(
      'SELECT patient_id AS patientId FROM family_members WHERE id = ? LIMIT 1',
      [req.params.id],
    );
    if (!rows.length) throw new HttpError(404, 'Family member not found.');
    if (!(await canManagePatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, rows[0].patientId))) {
      throw new HttpError(403, 'You are not authorized to manage this family.');
    }
    await pool.execute(
      `UPDATE family_members SET
        full_name = ?, relationship = ?, phone = ?, date_of_birth = ?, gender = ?
       WHERE id = ?`,
      [
        parsed.data.fullName,
        parsed.data.relationship,
        parsed.data.phone || null,
        parsed.data.dateOfBirth || null,
        parsed.data.gender || null,
        req.params.id,
      ],
    );
    res.json({ id: req.params.id, patientId: rows[0].patientId, ...parsed.data });
  } catch (error) {
    next(error);
  }
});

router.patch('/family-members/:id/status', requireApiSession, async (req, res, next) => {
  try {
    const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'isActive must be true or false.');
    const [rows] = await pool.execute('SELECT patient_id FROM family_members WHERE id = ? LIMIT 1', [req.params.id]);
    if (!rows.length) throw new HttpError(404, 'Family member not found.');
    if (!(await canManagePatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, rows[0].patient_id))) {
      throw new HttpError(403, 'You are not authorized to manage this family.');
    }
    await pool.execute('UPDATE family_members SET is_active = ? WHERE id = ?', [parsed.data.isActive, req.params.id]);
    res.json({ id: req.params.id, isActive: parsed.data.isActive });
  } catch (error) {
    next(error);
  }
});

router.get('/patients/:id/allergies', requireApiSession, async (req, res, next) => {
  try {
    if (!(await canAccessPatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, req.params.id))) {
      throw new HttpError(403, 'You are not authorized to view this patient.');
    }
    const [rows] = await pool.execute(
      `SELECT id, allergen, reaction, severity, is_active AS isActive
       FROM allergies WHERE patient_id = ? ORDER BY created_at DESC`,
      [req.params.id],
    );
    res.json(rows);
  } catch (error) {
    next(error);
  }
});

const allergySchema = z.object({
  allergen: z.string().trim().min(2).max(255),
  reaction: z.string().trim().max(255).default(''),
  severity: z.enum(['mild','moderate','severe','unknown']).default('unknown'),
});

router.post('/patients/:id/allergies', requireApiSession, async (req, res, next) => {
  try {
    if (!(await canManagePatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, req.params.id))) {
      throw new HttpError(403, 'You are not authorized to manage this patient.');
    }
    const parsed = allergySchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid allergy.');
    const id = randomUUID();
    await pool.execute(
      `INSERT INTO allergies (id, patient_id, allergen, reaction, severity, is_active)
       VALUES (?, ?, ?, ?, ?, TRUE)`,
      [id, req.params.id, parsed.data.allergen, parsed.data.reaction, parsed.data.severity],
    );
    res.status(201).json({ id, patientId: req.params.id, ...parsed.data, isActive: true });
  } catch (error) {
    next(error);
  }
});

router.put('/allergies/:id', requireApiSession, async (req, res, next) => {
  try {
    const parsed = allergySchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid allergy.');
    const [rows] = await pool.execute(
      'SELECT patient_id AS patientId, is_active AS isActive FROM allergies WHERE id = ? LIMIT 1',
      [req.params.id],
    );
    if (!rows.length) throw new HttpError(404, 'Allergy not found.');
    if (!(await canManagePatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, rows[0].patientId))) {
      throw new HttpError(403, 'You are not authorized to manage this patient.');
    }
    await pool.execute(
      'UPDATE allergies SET allergen = ?, reaction = ?, severity = ? WHERE id = ?',
      [parsed.data.allergen, parsed.data.reaction, parsed.data.severity, req.params.id],
    );
    res.json({
      id: req.params.id,
      patientId: rows[0].patientId,
      ...parsed.data,
      isActive: Boolean(rows[0].isActive),
    });
  } catch (error) {
    next(error);
  }
});

router.patch('/allergies/:id/status', requireApiSession, async (req, res, next) => {
  try {
    const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'isActive must be true or false.');
    const [rows] = await pool.execute(
      'SELECT patient_id AS patientId FROM allergies WHERE id = ? LIMIT 1',
      [req.params.id],
    );
    if (!rows.length) throw new HttpError(404, 'Allergy not found.');
    if (!(await canManagePatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, rows[0].patientId))) {
      throw new HttpError(403, 'You are not authorized to manage this patient.');
    }
    await pool.execute('UPDATE allergies SET is_active = ? WHERE id = ?', [parsed.data.isActive, req.params.id]);
    res.json({ id: req.params.id, isActive: parsed.data.isActive });
  } catch (error) {
    next(error);
  }
});

router.get('/patients/:id/medications', requireApiSession, async (req, res, next) => {
  try {
    if (!(await canAccessPatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, req.params.id))) {
      throw new HttpError(403, 'You are not authorized to view this patient.');
    }
    const [rows] = await pool.execute(
      `SELECT id, medication_name AS medicationName, dosage, frequency, route,
              start_date AS startDate, end_date AS endDate, is_active AS isActive, notes
       FROM patient_medications WHERE patient_id = ?
       ORDER BY created_at DESC`,
      [req.params.id],
    );
    res.json(rows);
  } catch (error) {
    next(error);
  }
});

const medicationSchema = z.object({
  medicationName: z.string().trim().min(2).max(255),
  dosage: z.string().trim().min(1).max(120),
  frequency: z.string().trim().min(1).max(120),
  route: z.string().trim().max(80).default(''),
  startDate: optionalDateOnlySchema,
  endDate: optionalDateOnlySchema,
  notes: z.string().trim().max(1000).default(''),
}).superRefine((medication, context) => {
  if (medication.startDate && medication.endDate && medication.startDate > medication.endDate) {
    context.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'Medication end date cannot be before its start date.',
    });
  }
});

router.post('/patients/:id/medications', requireApiSession, async (req, res, next) => {
  try {
    if (!(await canManagePatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, req.params.id))) {
      throw new HttpError(403, 'You are not authorized to manage this patient.');
    }
    const parsed = medicationSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid medication.');
    const id = randomUUID();
    await pool.execute(
      `INSERT INTO patient_medications (
        id, patient_id, medication_name, dosage, frequency, route,
        start_date, end_date, is_active, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, TRUE, ?)`,
      [
        id,
        req.params.id,
        parsed.data.medicationName,
        parsed.data.dosage,
        parsed.data.frequency,
        parsed.data.route,
        parsed.data.startDate || null,
        parsed.data.endDate || null,
        parsed.data.notes,
      ],
    );
    await pool.execute(
      `INSERT INTO patient_medication_history (
        id, medication_id, patient_id, changed_by, change_type, snapshot
      ) VALUES (?, ?, ?, ?, 'created', ?)`,
      [
        randomUUID(),
        id,
        req.params.id,
        res.locals.apiUser.id,
        JSON.stringify({ ...parsed.data, isActive: true }),
      ],
    );
    res.status(201).json({ id, patientId: req.params.id, ...parsed.data, isActive: true });
  } catch (error) {
    next(error);
  }
});

router.put('/medications/:id', requireApiSession, async (req, res, next) => {
  try {
    const parsed = medicationSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid medication.');
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        `SELECT id, patient_id AS patientId, medication_name AS medicationName,
                dosage, frequency, route, start_date AS startDate, end_date AS endDate,
                is_active AS isActive, notes
         FROM patient_medications WHERE id = ? LIMIT 1 FOR UPDATE`,
        [req.params.id],
      );
      if (!rows.length) throw new HttpError(404, 'Medication not found.');
      const current = rows[0];
      if (!(await canManagePatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, current.patientId))) {
        throw new HttpError(403, 'You are not authorized to manage this patient.');
      }
      const nextState = { ...parsed.data, isActive: Boolean(current.isActive) };
      await connection.execute(
        `UPDATE patient_medications SET
          medication_name = ?, dosage = ?, frequency = ?, route = ?,
          start_date = ?, end_date = ?, notes = ?
         WHERE id = ?`,
        [
          parsed.data.medicationName,
          parsed.data.dosage,
          parsed.data.frequency,
          parsed.data.route,
          parsed.data.startDate || null,
          parsed.data.endDate || null,
          parsed.data.notes,
          req.params.id,
        ],
      );
      await connection.execute(
        `INSERT INTO patient_medication_history (
          id, medication_id, patient_id, changed_by, change_type, snapshot
        ) VALUES (?, ?, ?, ?, 'updated', ?)`,
        [
          randomUUID(),
          req.params.id,
          current.patientId,
          res.locals.apiUser.id,
          JSON.stringify({ previous: current, current: nextState }),
        ],
      );
      await connection.commit();
      res.json({ id: req.params.id, patientId: current.patientId, ...nextState });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    next(error);
  }
});

router.patch('/medications/:id/status', requireApiSession, async (req, res, next) => {
  try {
    const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'isActive must be true or false.');
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        `SELECT id, patient_id AS patientId, medication_name AS medicationName,
                dosage, frequency, route, start_date AS startDate, end_date AS endDate,
                is_active AS isActive, notes
         FROM patient_medications WHERE id = ? LIMIT 1 FOR UPDATE`,
        [req.params.id],
      );
      if (!rows.length) throw new HttpError(404, 'Medication not found.');
      const current = rows[0];
      if (!(await canManagePatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, current.patientId))) {
        throw new HttpError(403, 'You are not authorized to manage this patient.');
      }
      await connection.execute(
        'UPDATE patient_medications SET is_active = ? WHERE id = ?',
        [parsed.data.isActive, req.params.id],
      );
      await connection.execute(
        `INSERT INTO patient_medication_history (
          id, medication_id, patient_id, changed_by, change_type, snapshot
        ) VALUES (?, ?, ?, ?, ?, ?)`,
        [
          randomUUID(),
          req.params.id,
          current.patientId,
          res.locals.apiUser.id,
          parsed.data.isActive ? 'reactivated' : 'deactivated',
          JSON.stringify({ ...current, isActive: parsed.data.isActive }),
        ],
      );
      await connection.commit();
      res.json({ id: req.params.id, isActive: parsed.data.isActive });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    next(error);
  }
});

router.get('/patients/:id/medication-history', requireApiSession, async (req, res, next) => {
  try {
    if (!(await canAccessPatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, req.params.id))) {
      throw new HttpError(403, 'You are not authorized to view this patient.');
    }
    const [rows] = await pool.execute(
      `SELECT id, medication_id AS medicationId, change_type AS changeType,
              snapshot, created_at AS createdAt
       FROM patient_medication_history
       WHERE patient_id = ?
       ORDER BY created_at DESC
       LIMIT 100`,
      [req.params.id],
    );
    res.json(rows.map((row) => ({
      ...row,
      snapshot: typeof row.snapshot === 'string' ? JSON.parse(row.snapshot) : row.snapshot,
    })));
  } catch (error) {
    next(error);
  }
});

const medicalHistorySchema = z.object({
  chronicConditions: z.string().trim().max(4000).default(''),
  pastSurgeries: z.string().trim().max(4000).default(''),
  hospitalizations: z.string().trim().max(4000).default(''),
  familyHistory: z.string().trim().max(4000).default(''),
  socialHistory: z.string().trim().max(4000).default(''),
  currentSummary: z.string().trim().max(4000).default(''),
});

router.get('/patients/:id/medical-history', requireApiSession, async (req, res, next) => {
  try {
    if (!(await canAccessPatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, req.params.id))) {
      throw new HttpError(403, 'You are not authorized to view this medical history.');
    }
    const [rows] = await pool.execute(
      `SELECT patient_id AS patientId, chronic_conditions AS chronicConditions,
              past_surgeries AS pastSurgeries, hospitalizations, family_history AS familyHistory,
              social_history AS socialHistory, current_summary AS currentSummary,
              updated_at AS updatedAt
       FROM patient_medical_history WHERE patient_id = ? LIMIT 1`,
      [req.params.id],
    );
    res.json(rows[0] || {
      patientId: req.params.id,
      chronicConditions: '',
      pastSurgeries: '',
      hospitalizations: '',
      familyHistory: '',
      socialHistory: '',
      currentSummary: '',
    });
  } catch (error) {
    next(error);
  }
});

router.put('/patients/:id/medical-history', requireApiSession, async (req, res, next) => {
  try {
    if (!(await canAccessPatient(res.locals.apiUser.id, res.locals.apiRoles, res.locals.apiPermissions, req.params.id))) {
      throw new HttpError(403, 'You are not authorized to manage this medical history.');
    }
    const parsed = medicalHistorySchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid medical history.');
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [existingRows] = await connection.execute(
        `SELECT chronic_conditions AS chronicConditions, past_surgeries AS pastSurgeries,
                hospitalizations, family_history AS familyHistory, social_history AS socialHistory,
                current_summary AS currentSummary
         FROM patient_medical_history
         WHERE patient_id = ?
         LIMIT 1 FOR UPDATE`,
        [req.params.id],
      );
      const previous = existingRows[0] || null;
      const changed = !previous || Object.keys(parsed.data).some((key) => previous[key] !== parsed.data[key]);
      await connection.execute(
        `INSERT INTO patient_medical_history (
          patient_id, chronic_conditions, past_surgeries, hospitalizations,
          family_history, social_history, current_summary, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          chronic_conditions = VALUES(chronic_conditions),
          past_surgeries = VALUES(past_surgeries),
          hospitalizations = VALUES(hospitalizations),
          family_history = VALUES(family_history),
          social_history = VALUES(social_history),
          current_summary = VALUES(current_summary),
          updated_by = VALUES(updated_by)`,
        [
          req.params.id,
          parsed.data.chronicConditions,
          parsed.data.pastSurgeries,
          parsed.data.hospitalizations,
          parsed.data.familyHistory,
          parsed.data.socialHistory,
          parsed.data.currentSummary,
          res.locals.apiUser.id,
        ],
      );
      if (changed) {
        await connection.execute(
          `INSERT INTO patient_medical_history_history (
            id, patient_id, changed_by, change_type, snapshot
          ) VALUES (?, ?, ?, ?, ?)`,
          [
            randomUUID(),
            req.params.id,
            res.locals.apiUser.id,
            previous ? 'updated' : 'created',
            JSON.stringify(previous ? { previous, current: parsed.data } : { current: parsed.data }),
          ],
        );
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    res.json({ patientId: req.params.id, ...parsed.data });
  } catch (error) {
    next(error);
  }
});

router.get('/patients/me/appointments', requireApiSession, async (req, res, next) => {
  try {
    const patientId = await getOwnPatientId(res.locals.apiUser.id);
    if (!patientId) throw new HttpError(404, 'A patient profile is not linked to this account.');
    const [phoneRows] = await pool.execute('SELECT phone FROM patients WHERE id = ? LIMIT 1', [patientId]);
    const phone = phoneRows[0]?.phone;
    const [rows] = await pool.execute(
      `SELECT id, doctor_id AS doctorId, doctor_name AS doctorName, specialty,
              DATE_FORMAT(appointment_date, '%Y-%m-%d') AS date,
              appointment_time AS time, patient_name AS patientName, phone, reason,
              fee, location, status, created_at AS bookedAt
       FROM appointments
       WHERE patient_id = ? OR (patient_id IS NULL AND phone = ?)
       ORDER BY appointment_date DESC, created_at DESC
       LIMIT 100`,
      [patientId, phone],
    );
    res.json(rows);
  } catch (error) {
    next(error);
  }
});

router.use('/doctor', createDoctorRouter({
  pool,
  HttpError,
  getSessionUser,
  getUserRoles,
  getUserPermissions,
  requirePermission,
  writeAudit,
}));

router.get('/audit', requirePermission('audit.view'), async (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 20)));
  const offset = (page - 1) * pageSize;
  const [countRows] = await pool.execute('SELECT COUNT(*) AS total FROM audit_logs');
  const [rows] = await pool.execute(
    `SELECT audit_logs.id, audit_logs.actor_user_id AS actorUserId, users.display_name AS actorName,
            audit_logs.action, audit_logs.entity_type AS entityType, audit_logs.entity_id AS entityId,
            audit_logs.ip_address AS ipAddress, audit_logs.created_at AS createdAt
     FROM audit_logs
     LEFT JOIN users ON users.id = audit_logs.actor_user_id
     ORDER BY audit_logs.created_at DESC
     LIMIT ? OFFSET ?`,
    [pageSize, offset],
  );
  res.json({ logs: rows, total: Number(countRows[0].total), page, pageSize });
});

module.exports = router;
