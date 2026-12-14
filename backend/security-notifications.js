const crypto = require('node:crypto');
const nodemailer = require('nodemailer');

let transporter;

function getMailer() {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD;
  const port = Number(process.env.SMTP_PORT || 587);
  const secureSetting = process.env.SMTP_SECURE?.trim().toLowerCase();
  if (!host || !user || !password) {
    throw new Error('SMTP security-alert delivery is not configured.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP_PORT must be a valid TCP port.');
  }
  if (secureSetting && !['true', 'false'].includes(secureSetting)) {
    throw new Error('SMTP_SECURE must be true or false.');
  }
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host,
      port,
      secure: secureSetting ? secureSetting === 'true' : port === 465,
      auth: { user, pass: password },
    });
  }
  return { transporter, from: process.env.SMTP_FROM?.trim() || user };
}

function dispatchSecurityAlert(task, label) {
  void task.catch((error) => {
    console.error(`Unable to deliver ${label} security email alert: ${error.message}`);
  });
}

async function sendSecurityAlert(recipients, subject, lines) {
  const uniqueRecipients = [...new Set(recipients.filter(Boolean))];
  if (!uniqueRecipients.length) {
    throw new Error('No security-alert recipient is configured.');
  }
  const { transporter: mailer, from } = getMailer();
  await mailer.sendMail({
    from,
    to: from,
    bcc: uniqueRecipients,
    subject,
    text: lines.filter(Boolean).join('\n'),
  });
}

async function sendAdminTwoFactorCode(email, code) {
  const { transporter: mailer, from } = getMailer();
  await mailer.sendMail({
    from,
    to: email,
    subject: 'Mannu Health Care Admin sign-in code',
    text: `Your Admin verification code is ${code}. It expires in 5 minutes and can be used once. If you did not try to sign in, secure your account immediately.`,
  });
}

async function getAccountEmail(pool, accountType, accountId) {
  const [rows] = await pool.execute(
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
  return rows[0]?.email || null;
}

async function getAdminRecipients(pool) {
  const [rows] = await pool.query(
    `SELECT email FROM admins WHERE is_active = TRUE
     UNION
     SELECT users.email
     FROM users
     JOIN user_roles ON user_roles.user_id = users.id
     JOIN roles ON roles.id = user_roles.role_id AND roles.is_active = TRUE
       AND roles.name IN ('admin','super_admin')
     WHERE users.is_active = TRUE AND users.email IS NOT NULL AND users.email <> ''`,
  );
  const recipients = rows.map((row) => row.email);
  if (process.env.SECURITY_ALERT_EMAIL?.trim()) {
    recipients.push(process.env.SECURITY_ALERT_EMAIL.trim());
  }
  return [...new Set(recipients)];
}

function notifyAdminSecurityEvent(pool, accountType, accountId, event, details = []) {
  dispatchSecurityAlert(
    (async () => {
      const email = await getAccountEmail(pool, accountType, accountId);
      const recipients = email
        ? [email, process.env.SECURITY_ALERT_EMAIL?.trim()]
        : await getAdminRecipients(pool);
      await sendSecurityAlert(
        recipients,
        'Mannu Health Care security alert',
        [`Event: ${event}`, ...details],
      );
    })(),
    event,
  );
}

function createAlertWindowKey(ipAddress) {
  return crypto.createHash('sha256').update(`security-email:${ipAddress}`).digest('hex');
}

async function claimRepeatedLoginAlert(pool, ipAddress) {
  const keyHash = createAlertWindowKey(ipAddress);
  await pool.execute(
    `INSERT INTO auth_rate_limit_windows (namespace, key_hash, hit_count, window_ends_at)
     VALUES ('security_email', ?, 1, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 15 MINUTE))
     ON DUPLICATE KEY UPDATE
       hit_count = IF(window_ends_at <= UTC_TIMESTAMP(3), 1, hit_count + 1),
       window_ends_at = IF(
         window_ends_at <= UTC_TIMESTAMP(3),
         DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 15 MINUTE),
         window_ends_at
       )`,
    [keyHash],
  );
  const [rows] = await pool.execute(
    `SELECT hit_count AS count FROM auth_rate_limit_windows
     WHERE namespace = 'security_email' AND key_hash = ? LIMIT 1`,
    [keyHash],
  );
  return Number(rows[0]?.count) === 1;
}

function notifyRepeatedFailedLogins(pool, req) {
  if (!req.ip) return;
  dispatchSecurityAlert(
    (async () => {
      const [rows] = await pool.execute(
        `SELECT COUNT(*) AS count
         FROM audit_logs
         WHERE action IN ('admin.login.failed','user.login.failed','admin.2fa.failed')
           AND ip_address = ?
           AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 15 MINUTE)`,
        [req.ip.slice(0, 45)],
      );
      const attemptCount = Number(rows[0]?.count || 0);
      if (attemptCount < 5 || !(await claimRepeatedLoginAlert(pool, req.ip))) return;
      await sendSecurityAlert(
        await getAdminRecipients(pool),
        'Repeated failed login attempts',
        [
          `Failed authentication attempts from IP: ${req.ip.slice(0, 45)}`,
          `Attempts in the last 15 minutes: ${attemptCount}`,
          `User agent: ${(req.get('user-agent') || 'unavailable').slice(0, 255)}`,
          `Observed at: ${new Date().toISOString()}`,
        ],
      );
    })(),
    'repeated failed login',
  );
}

function notifyStaffDisabled(pool, actorId, staffId, req) {
  dispatchSecurityAlert(
    (async () => {
      await sendSecurityAlert(
        await getAdminRecipients(pool),
        'Clinic staff account disabled',
        [
          `A clinic staff account was disabled.`,
          `Staff account ID: ${staffId}`,
          `Changed by user ID: ${actorId}`,
          `Request ID: ${req.requestId || 'unavailable'}`,
        ],
      );
    })(),
    'staff account disabled',
  );
}

module.exports = {
  dispatchSecurityAlert,
  getAdminRecipients,
  notifyAdminSecurityEvent,
  notifyRepeatedFailedLogins,
  sendAdminTwoFactorCode,
  notifyStaffDisabled,
  sendSecurityAlert,
};
