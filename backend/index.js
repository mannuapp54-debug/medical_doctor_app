const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DEFAULT_APPOINTMENT_TIMES, isAppointmentBookable } = require('./appointment-availability');
const { canCancelAppointment, getStatusAfterMarkingVisited } = require('./appointment-status');
const {
  generateScheduleTimes,
  isOnApprovedLeave,
  scheduleContainsTime,
} = require('./doctor-portal-domain');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const { decodeDoctorPhoto } = require('./doctor-photo');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const helmet = require('helmet');
const nodemailer = require('nodemailer');
const { z } = require('zod');
const { pool } = require('./db');
const { isValidAdminPassword } = require('./password-policy');
const { verifyAdminCaptcha } = require('./recaptcha');
const {
  assertPasswordNotReused,
  rememberPreviousPassword,
} = require('./password-history');
const { assertPasswordNotCompromised } = require('./password-security');
const { archiveExpiredAuditEvents } = require('./audit-retention');
const {
  notifyAdminSecurityEvent,
  notifyRepeatedFailedLogins,
} = require('./security-notifications');
const {
  MysqlRateLimitStore,
  progressiveLoginDelay,
} = require('./mysql-rate-limit-store');
const {
  AdminSecurityError,
  completeEnrollment,
  createLoginChallenge,
  disableTwoFactor,
  hashToken: hashAdminSecurityToken,
  regenerateRecoveryCodes,
  sendChallengeEmailCode,
  sendSensitiveActionEmailCode,
  startEnrollment,
  verifySensitiveAction,
  verifyLogin,
} = require('./admin-security');

const app = express();
const uploadsDirectory = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.join(__dirname, 'uploads');
fs.mkdirSync(uploadsDirectory, { recursive: true });
const privateUploadsDirectory = process.env.PRIVATE_UPLOADS_DIR
  ? path.resolve(process.env.PRIVATE_UPLOADS_DIR)
  : path.join(__dirname, 'private-uploads');
fs.mkdirSync(privateUploadsDirectory, { recursive: true });
const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
if (process.env.NODE_ENV === 'production' && allowedOrigins.length === 0) {
  throw new Error('Set CORS_ORIGIN to the production application origin(s).');
}
const appointmentTimes = DEFAULT_APPOINTMENT_TIMES;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function writeAdminAudit(connection, req, action, adminId, success) {
  await connection.execute(
    `INSERT INTO audit_logs (
      id, action, entity_type, entity_id, after_state, ip_address, request_id, user_agent
    ) VALUES (?, ?, 'admin', ?, ?, ?, ?, ?)`,
    [
      randomUUID(),
      action,
      adminId ? String(adminId) : null,
      JSON.stringify({ success }),
      req.ip?.slice(0, 45) || null,
      req.requestId || null,
      (req.get('user-agent') || '').slice(0, 255),
    ],
  );
}

app.disable('x-powered-by');
app.use((req, res, next) => {
  const requestId = randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
});
app.use(helmet({
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: false,
  strictTransportSecurity: process.env.NODE_ENV === 'production' ? undefined : false,
}));
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new HttpError(403, 'This origin is not allowed.'));
    },
  }),
);
app.use(
  '/uploads',
  express.static(uploadsDirectory, {
    fallthrough: false,
    index: false,
    maxAge: '1d',
    immutable: true,
    setHeaders(response) {
      response.setHeader('X-Content-Type-Options', 'nosniff');
    },
  }),
);
app.use('/api/admin/doctor-photos', requireAdminSession, express.json({ limit: '6mb' }));
app.use(express.json({ limit: '32kb' }));
app.use('/api/v1', require('./routes/v1'));

const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  store: new MysqlRateLimitStore('admin_login_ip', pool),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please wait and try again.' },
});

const adminAccountLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  store: new MysqlRateLimitStore('admin_login_account', pool),
  keyGenerator(req) {
    const email = String(req.body?.email || '').trim().toLowerCase();
    return `admin:${tokenHash(email || 'invalid-admin-login')}`;
  },
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Email or password is incorrect. Please wait before trying again.' },
});

const adminPasswordResetRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 3,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many password reset requests. Please wait and try again.' },
});

const adminPasswordResetConfirmLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many verification attempts. Please wait and try again.' },
});

const adminSensitiveActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  store: new MysqlRateLimitStore('admin_sensitive_action', pool),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many sensitive-action checks. Please wait and try again.' },
});

const bookingSchema = z.object({
  doctorId: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  patientName: z.string().trim().min(2).max(120),
  phone: z.string().trim().regex(/^\d{10}$/, 'Phone number must contain 10 digits.'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format.'),
  time: z.string().regex(/^\d{1,2}:\d{2} (AM|PM)$/),
  reason: z.string().trim().max(1000).default(''),
});

const adminLoginSchema = z.object({
  email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
  password: z.string().min(1).max(200),
  captchaToken: z.string().min(1).max(4096),
});

const adminPasswordResetRequestSchema = z.object({
  email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
});

const adminPasswordResetConfirmSchema = z.object({
  email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
  code: z.string().trim().regex(/^\d{6}$/),
  newPassword: z.string().min(1).max(200),
});

const doctorInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  specialty: z.string().trim().min(2).max(80),
  qualification: z.string().trim().min(2).max(160),
  experience: z.number().int().min(0).max(80),
  rating: z.number().min(0).max(5),
  reviews: z.number().int().min(0).max(10000000),
  fee: z.number().min(0).max(10000000),
  location: z.string().trim().min(2).max(180),
  nextAvailable: z.string().trim().min(1).max(40),
  avatar: z.string().trim().min(1).max(16),
  imageUrl: z.union([
    z.string().url().max(1000),
    z.string().max(1000).regex(/^\/uploads\/[0-9a-f-]{36}\.jpg$/i),
    z.null(),
  ]),
});

const doctorStatusSchema = z.object({
  isActive: z.boolean(),
});

const adminDoctorQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  search: z.string().trim().max(120).default(''),
  specialty: z.string().trim().max(80).default(''),
});

const adminAppointmentQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  doctorSearch: z.string().trim().max(120).default(''),
  doctorId: z.string().trim().max(64).default(''),
  status: z.enum(['all', 'confirmed', 'cancelled', 'visited']).default('all'),
  doctorPage: z.coerce.number().int().min(1).max(1000000).default(1),
  appointmentPage: z.coerce.number().int().min(1).max(1000000).default(1),
  recentPage: z.coerce.number().int().min(1).max(1000000).default(1),
});

const specialtyInputSchema = z.object({
  name: z.string().trim().min(2).max(80),
  imageUrl: z.union([
    z.string().url().max(1000),
    z.string().max(1000).regex(/^\/uploads\/[0-9a-f-]{36}\.jpg$/i),
    z.null(),
  ]),
  tint: z.string().regex(/^#[0-9a-f]{6}$/i),
});

const homeBannerInputSchema = z.object({
  eyebrow: z.string().trim().max(80).default(''),
  title: z.string().trim().max(120).default(''),
  buttonText: z.string().trim().max(40).default(''),
  imageUrl: z.union([
    z.string().url().max(1000),
    z.string().max(1000).regex(/^\/uploads\/[0-9a-f-]{36}\.jpg$/i),
  ]),
});

function tokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

let passwordResetTransporter;

function getPasswordResetMailer() {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD;
  const port = Number(process.env.SMTP_PORT || 587);
  const secureSetting = process.env.SMTP_SECURE?.trim().toLowerCase();

  if (!host || !user || !password) {
    throw new HttpError(
      503,
      'Password reset email is not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASSWORD in backend/.env.',
    );
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new HttpError(503, 'SMTP_PORT must be a valid TCP port.');
  }
  if (secureSetting && secureSetting !== 'true' && secureSetting !== 'false') {
    throw new HttpError(503, 'SMTP_SECURE must be true or false.');
  }

  if (!passwordResetTransporter) {
    passwordResetTransporter = nodemailer.createTransport({
      host,
      port,
      secure: secureSetting ? secureSetting === 'true' : port === 465,
      auth: { user, pass: password },
    });
  }

  return {
    transporter: passwordResetTransporter,
    from: process.env.SMTP_FROM?.trim() || user,
  };
}

async function requireGuestSession(req, res, next) {
  try {
    const authorization = req.get('authorization') || '';
    const match = /^Bearer ([A-Za-z0-9_-]{40,})$/.exec(authorization);
    if (!match) throw new HttpError(401, 'A valid guest session is required.');

    const [sessions] = await pool.execute(
      'SELECT id FROM guest_sessions WHERE token_hash = ? AND expires_at > UTC_TIMESTAMP() LIMIT 1',
      [tokenHash(match[1])],
    );
    if (!sessions.length) throw new HttpError(401, 'Guest session expired. Please try again.');
    res.locals.guestSessionId = sessions[0].id;
    next();
  } catch (error) {
    next(error);
  }
}

async function requireAdminSession(req, res, next) {
  try {
    const authorization = req.get('authorization') || '';
    const match = /^Bearer ([A-Za-z0-9_-]{40,})$/.exec(authorization);
    if (!match) throw new HttpError(401, 'Admin login is required.');

    const [sessions] = await pool.execute(
      `SELECT admin_sessions.id, admin_sessions.admin_id
      FROM admin_sessions
      JOIN admins ON admins.id = admin_sessions.admin_id
      JOIN admin_security_accounts
        ON admin_security_accounts.account_type = 'legacy_admin'
        AND admin_security_accounts.account_id = admins.id
        AND admin_security_accounts.enabled_at IS NOT NULL
      WHERE admin_sessions.token_hash = ?
        AND admin_sessions.expires_at > UTC_TIMESTAMP()
        AND admin_sessions.created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 HOUR)
        AND COALESCE(admin_sessions.last_activity_at, admin_sessions.created_at)
          > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 MINUTE)
        AND admins.is_active = TRUE
      LIMIT 1`,
      [tokenHash(match[1])],
    );
    if (sessions.length) {
      res.locals.adminSessionId = sessions[0].id;
      res.locals.adminId = sessions[0].admin_id;
      res.locals.adminSessionType = 'legacy_admin';
      await pool.execute(
        `UPDATE admin_sessions
         SET last_activity_at = UTC_TIMESTAMP()
         WHERE id = ? AND last_activity_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE)`,
        [sessions[0].id],
      );
      next();
      return;
    }

    const [portalSessions] = await pool.execute(
      `SELECT user_sessions.id, user_sessions.user_id
       FROM user_sessions
       JOIN users ON users.id = user_sessions.user_id
       JOIN user_roles ON user_roles.user_id = users.id
       JOIN roles ON roles.id = user_roles.role_id
       JOIN admin_security_accounts
         ON admin_security_accounts.account_type = 'portal_user'
         AND admin_security_accounts.account_id = users.id
         AND admin_security_accounts.enabled_at IS NOT NULL
       WHERE user_sessions.token_hash = ?
         AND user_sessions.revoked_at IS NULL
         AND user_sessions.expires_at > UTC_TIMESTAMP()
         AND COALESCE(user_sessions.last_activity_at, user_sessions.created_at)
           > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 MINUTE)
         AND users.is_active = TRUE
         AND roles.is_active = TRUE
         AND roles.name IN ('admin','super_admin')
       LIMIT 1`,
      [tokenHash(match[1])],
    );
    if (!portalSessions.length) throw new HttpError(401, 'Admin session expired. Please log in again.');
    res.locals.adminSessionId = portalSessions[0].id;
    res.locals.adminId = portalSessions[0].user_id;
    res.locals.adminSessionType = 'portal_user';
    await pool.execute(
      `UPDATE user_sessions
       SET last_activity_at = UTC_TIMESTAMP()
       WHERE id = ? AND last_activity_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE)`,
      [portalSessions[0].id],
    );
    next();
  } catch (error) {
    next(error);
  }
}

async function getAdminSecuritySessions(currentSessionType, currentSessionId) {
  const [rows] = await pool.query(
    `SELECT 'legacy_admin' AS sessionType, admin_sessions.id AS sessionId,
            admins.email AS accountName, admin_sessions.device_name AS device,
            admin_sessions.ip_address AS ipAddress, admin_sessions.created_at AS loginAt,
            COALESCE(admin_sessions.last_activity_at, admin_sessions.created_at) AS lastActivityAt,
            admin_sessions.id = ? AND 'legacy_admin' = ? AS isCurrent
     FROM admin_sessions
     JOIN admins ON admins.id = admin_sessions.admin_id AND admins.is_active = TRUE
     JOIN admin_security_accounts
       ON admin_security_accounts.account_type = 'legacy_admin'
       AND admin_security_accounts.account_id = admins.id
       AND admin_security_accounts.enabled_at IS NOT NULL
     WHERE admin_sessions.expires_at > UTC_TIMESTAMP()
       AND COALESCE(admin_sessions.last_activity_at, admin_sessions.created_at)
         > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 MINUTE)
     UNION ALL
     SELECT 'portal_user' AS sessionType, user_sessions.id AS sessionId,
            users.display_name AS accountName, user_sessions.device_name AS device,
            user_sessions.ip_address AS ipAddress, user_sessions.created_at AS loginAt,
            COALESCE(user_sessions.last_activity_at, user_sessions.created_at) AS lastActivityAt,
            user_sessions.id = ? AND 'portal_user' = ? AS isCurrent
     FROM user_sessions
     JOIN users ON users.id = user_sessions.user_id AND users.is_active = TRUE
     JOIN user_roles ON user_roles.user_id = users.id
     JOIN roles ON roles.id = user_roles.role_id AND roles.is_active = TRUE
       AND roles.name IN ('admin','super_admin')
     JOIN admin_security_accounts
       ON admin_security_accounts.account_type = 'portal_user'
       AND admin_security_accounts.account_id = users.id
       AND admin_security_accounts.enabled_at IS NOT NULL
     WHERE user_sessions.revoked_at IS NULL
       AND user_sessions.expires_at > UTC_TIMESTAMP()
       AND COALESCE(user_sessions.last_activity_at, user_sessions.created_at)
         > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 MINUTE)
     ORDER BY loginAt DESC`,
    [currentSessionId, currentSessionType, currentSessionId, currentSessionType],
  );
  return rows.map((row) => ({ ...row, isCurrent: Boolean(row.isCurrent) }));
}

function doctorFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    specialty: row.specialty,
    qualification: row.qualification,
    experience: Number(row.experience),
    rating: Number(row.rating),
    reviews: Number(row.reviews),
    fee: Number(row.fee),
    location: row.location,
    nextAvailable: row.nextAvailable,
    avatar: row.avatar,
    imageUrl: row.imageUrl,
  };
}

function adminDoctorFromRow(row) {
  return {
    ...doctorFromRow(row),
    isActive: Boolean(row.isActive),
  };
}

function specialtyFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    doctorSpecialty: row.name,
    imageUrl: row.imageUrl,
    tint: row.tint,
    isActive: Boolean(row.isActive),
  };
}

function homeBannerFromRow(row) {
  return {
    id: row.id,
    eyebrow: row.eyebrow,
    title: row.title,
    buttonText: row.buttonText,
    imageUrl: row.imageUrl,
    backgroundColor: row.backgroundColor,
    sortOrder: Number(row.sortOrder),
    isActive: Boolean(row.isActive),
  };
}

function appointmentFromRow(row) {
  return {
    id: row.id,
    doctorId: row.doctorId,
    doctorName: row.doctorName,
    specialty: row.specialty,
    date: row.date,
    time: row.time,
    patientName: row.patientName,
    phone: row.phone,
    reason: row.reason,
    fee: Number(row.fee),
    location: row.location,
    status: row.status,
    ...(row.bookedAt ? { bookedAt: row.bookedAt } : {}),
  };
}

app.get('/api/health', async (req, res) => {
  try {
    const connection = await pool.getConnection();
    try {
      await connection.query('SELECT 1');
      res.json({
        status: 'ok',
        database: 'ready',
        timestamp: new Date().toISOString(),
      });
    } finally {
      connection.release();
    }
  } catch (error) {
    console.error('Database readiness check failed:', error.message);
    res.status(503).json({
      status: 'unavailable',
      database: 'unavailable',
      timestamp: new Date().toISOString(),
    });
  }
});

app.post('/api/sessions/guest', async (req, res) => {
  const token = crypto.randomBytes(32).toString('base64url');
  const id = randomUUID();
  await pool.execute(
    'INSERT INTO guest_sessions (id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 365 DAY))',
    [id, tokenHash(token)],
  );
  res.status(201).json({ token });
});

app.get('/api/doctors', async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT id, name, specialty, qualification, experience, rating, reviews, fee,
      location, next_available AS nextAvailable, avatar, image_url AS imageUrl
    FROM doctors WHERE is_active = TRUE ORDER BY created_at DESC, name ASC`,
  );
  res.json(rows.map(doctorFromRow));
});

app.get('/api/specialties', async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT id, name, image_url AS imageUrl, tint, is_active AS isActive
    FROM specialties WHERE is_active = TRUE ORDER BY name ASC`,
  );
  res.json(rows.map(specialtyFromRow));
});

app.get('/api/home-banners', async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT id, eyebrow, title, button_text AS buttonText, image_url AS imageUrl,
      background_color AS backgroundColor, sort_order AS sortOrder, is_active AS isActive
    FROM home_banners
    WHERE is_active = TRUE
    ORDER BY sort_order ASC, created_at ASC, id ASC`,
  );
  res.json(rows.map(homeBannerFromRow));
});

app.get('/api/doctors/:id', async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT id, name, specialty, qualification, experience, rating, reviews, fee,
      location, next_available AS nextAvailable, avatar, image_url AS imageUrl
    FROM doctors WHERE id = ? AND is_active = TRUE LIMIT 1`,
    [req.params.id],
  );
  if (!rows.length) throw new HttpError(404, 'Doctor not found.');
  res.json(doctorFromRow(rows[0]));
});

app.get('/api/doctors/:id/availability', async (req, res) => {
  const date = String(req.query.date || '');
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00.000Z`) : null;
  if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw new HttpError(400, 'Date must be a valid YYYY-MM-DD value.');
  }
  const [doctors] = await pool.execute(
    'SELECT id FROM doctors WHERE id = ? AND is_active = TRUE LIMIT 1',
    [req.params.id],
  );
  if (!doctors.length) throw new HttpError(404, 'Doctor not found.');
  const [leaves] = await pool.execute(
    `SELECT start_date AS startDate, end_date AS endDate, status
     FROM doctor_leaves WHERE doctor_id = ? AND status = 'approved'
       AND start_date <= ? AND end_date >= ? LIMIT 1`,
    [req.params.id, date, date],
  );
  if (leaves.length) {
    res.json({ date, times: [] });
    return;
  }
  const [weekScheduleRows] = await pool.execute(
    `SELECT weekday, TIME_FORMAT(start_time, '%H:%i') AS startTime,
            TIME_FORMAT(end_time, '%H:%i') AS endTime,
            TIME_FORMAT(break_start, '%H:%i') AS breakStart,
            TIME_FORMAT(break_end, '%H:%i') AS breakEnd,
            slot_minutes AS slotMinutes, capacity, is_active AS isActive
     FROM doctor_schedules WHERE doctor_id = ?`,
    [req.params.id],
  );
  const scheduleRows = weekScheduleRows.filter((schedule) => Number(schedule.weekday) === parsedDate.getUTCDay());
  const candidates = [];
  if (weekScheduleRows.length) {
    for (const schedule of scheduleRows) {
      if (!schedule.isActive) continue;
      for (const time of generateScheduleTimes(schedule)) {
        candidates.push({ time, capacity: Number(schedule.capacity) });
      }
    }
  } else {
    for (const time of appointmentTimes) candidates.push({ time, capacity: 1 });
  }
  const [bookedRows] = await pool.execute(
    `SELECT appointment_time AS time, COUNT(*) AS booked
     FROM appointment_slots WHERE doctor_id = ? AND appointment_date = ?
     GROUP BY appointment_time`,
    [req.params.id, date],
  );
  const bookedByTime = new Map(bookedRows.map((row) => [row.time, Number(row.booked)]));
  const times = candidates
    .filter(({ time, capacity }) =>
      isAppointmentBookable(date, time) && (bookedByTime.get(time) || 0) < capacity,
    )
    .map(({ time }) => time);
  res.json({ date, times: [...new Set(times)] });
});

app.post(
  '/api/admin/password-reset/request',
  adminPasswordResetRequestLimiter,
  async (req, res) => {
    const parsed = adminPasswordResetRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, 'Enter a valid admin email address.');
    }

    const { transporter, from } = getPasswordResetMailer();
    const [admins] = await pool.execute(
      'SELECT id FROM admins WHERE email = ? AND is_active = TRUE LIMIT 1',
      [parsed.data.email],
    );
    if (!admins.length) {
      res.status(202).json({
        message: 'If an active admin account matches that email, a verification code has been sent.',
      });
      return;
    }

    const adminId = admins[0].id;
    const code = String(crypto.randomInt(100000, 1000000));
    await pool.execute(
      `INSERT INTO admin_password_resets (admin_id, token_hash, attempts, expires_at)
      VALUES (?, ?, 0, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE))
      ON DUPLICATE KEY UPDATE
        token_hash = VALUES(token_hash),
        attempts = 0,
        created_at = CURRENT_TIMESTAMP,
        expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE)`,
      [adminId, tokenHash(code)],
    );

    try {
      await transporter.sendMail({
        from,
        to: parsed.data.email,
        subject: 'Admin password reset code',
        text: `Your admin password reset code is ${code}. It expires in 10 minutes and can be used once. If you did not request this, ignore this email.`,
      });
    } catch (error) {
      await pool.execute(
        'DELETE FROM admin_password_resets WHERE admin_id = ? AND token_hash = ?',
        [adminId, tokenHash(code)],
      );
      console.error('Admin password reset email delivery failed:', error);
      throw new HttpError(
        503,
        'Unable to send the verification code. Check the SMTP settings in backend/.env and try again.',
      );
    }

    res.status(202).json({
      message: 'If an active admin account matches that email, a verification code has been sent.',
    });
  },
);

app.post(
  '/api/admin/password-reset/confirm',
  adminPasswordResetConfirmLimiter,
  async (req, res) => {
    const parsed = adminPasswordResetConfirmSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, 'Enter a valid email, six-digit code, and new password.');
    }
    if (!isValidAdminPassword(parsed.data.newPassword)) {
      throw new HttpError(
        400,
        'New password must be at least 14 characters, include 3 character types, and fit within 72 UTF-8 bytes.',
      );
    }
    const connection = await pool.getConnection();
    let transactionStarted = false;
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      const [resets] = await connection.execute(
        `SELECT resets.admin_id, resets.token_hash, admins.email,
                admins.password_hash AS passwordHash
        FROM admin_password_resets AS resets
        JOIN admins ON admins.id = resets.admin_id
        WHERE admins.email = ?
          AND admins.is_active = TRUE
          AND resets.expires_at > UTC_TIMESTAMP()
          AND resets.attempts < 5
        LIMIT 1
        FOR UPDATE`,
        [parsed.data.email],
      );
      if (!resets.length) {
        await connection.rollback();
        transactionStarted = false;
        throw new HttpError(400, 'Verification code is invalid or expired. Request a new code.');
      }

      const storedHash = Buffer.from(resets[0].token_hash, 'hex');
      const suppliedHash = Buffer.from(tokenHash(parsed.data.code), 'hex');
      const validCode =
        storedHash.length === suppliedHash.length &&
        crypto.timingSafeEqual(storedHash, suppliedHash);
      if (!validCode) {
        await connection.execute(
          'UPDATE admin_password_resets SET attempts = attempts + 1 WHERE admin_id = ?',
          [resets[0].admin_id],
        );
        await connection.commit();
        transactionStarted = false;
        throw new HttpError(400, 'Verification code is invalid or expired. Request a new code.');
      }

      await assertPasswordNotCompromised(parsed.data.newPassword);
      await assertPasswordNotReused(
        connection,
        'admin',
        resets[0].admin_id,
        parsed.data.newPassword,
        resets[0].passwordHash,
      );
      const [linkedUsers] = await connection.execute(
        `SELECT id, password_hash AS passwordHash
         FROM users
         WHERE LOWER(email) = LOWER(?)
         FOR UPDATE`,
        [resets[0].email],
      );
      for (const linkedUser of linkedUsers) {
        await assertPasswordNotReused(
          connection,
          'user',
          linkedUser.id,
          parsed.data.newPassword,
          linkedUser.passwordHash,
        );
      }

      const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
      await rememberPreviousPassword(
        connection,
        'admin',
        resets[0].admin_id,
        resets[0].passwordHash,
      );
      for (const linkedUser of linkedUsers) {
        await rememberPreviousPassword(
          connection,
          'user',
          linkedUser.id,
          linkedUser.passwordHash,
        );
      }
      await connection.execute(
        'UPDATE admins SET password_hash = ? WHERE id = ?',
        [passwordHash, resets[0].admin_id],
      );
      await connection.execute(
        `UPDATE users
         SET password_hash = ?, must_change_password = FALSE
         WHERE LOWER(email) = LOWER(?)`,
        [passwordHash, resets[0].email],
      );
      await connection.execute(
        'DELETE FROM admin_sessions WHERE admin_id = ?',
        [resets[0].admin_id],
      );
      await connection.execute(
        `UPDATE user_sessions
         SET revoked_at = UTC_TIMESTAMP()
         WHERE user_id IN (SELECT id FROM users WHERE LOWER(email) = LOWER(?))
           AND revoked_at IS NULL`,
        [resets[0].email],
      );
      await connection.execute(
        `DELETE FROM admin_auth_challenges
         WHERE (account_type = 'legacy_admin' AND account_id = ?)
            OR (account_type = 'portal_user' AND account_id IN (
              SELECT id FROM users WHERE LOWER(email) = LOWER(?)
            ))`,
        [resets[0].admin_id, resets[0].email],
      );
      await connection.execute(
        'DELETE FROM admin_password_resets WHERE admin_id = ?',
        [resets[0].admin_id],
      );
      await connection.execute(
        `INSERT INTO audit_logs (
          id, action, entity_type, entity_id, after_state, ip_address, request_id, user_agent
        ) VALUES (?, 'admin.password.reset', 'admin', ?, ?, ?, ?, ?)`,
        [
          randomUUID(),
          String(resets[0].admin_id),
          JSON.stringify({ success: true }),
          req.ip?.slice(0, 45) || null,
          req.requestId || null,
          (req.get('user-agent') || '').slice(0, 255),
        ],
      );
      await connection.commit();
      transactionStarted = false;

      notifyAdminSecurityEvent(
        pool,
        'legacy_admin',
        resets[0].admin_id,
        'Admin password reset',
        [`Time: ${new Date().toISOString()}`],
      );
      res.json({ message: 'Password updated. Sign in with your new password.' });
    } catch (error) {
      if (transactionStarted) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },
);

app.post(
  '/api/admin/login',
  adminLoginLimiter,
  adminAccountLoginLimiter,
  progressiveLoginDelay,
  async (req, res) => {
  const parsed = adminLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, 'Enter a valid admin email, password, and CAPTCHA response.');
  }

  await verifyAdminCaptcha(parsed.data.captchaToken);
  const [admins] = await pool.execute(
    'SELECT id, email, password_hash FROM admins WHERE email = ? AND is_active = TRUE LIMIT 1',
    [parsed.data.email],
  );
  const validPassword =
    admins.length > 0 && (await bcrypt.compare(parsed.data.password, admins[0].password_hash));
  if (!validPassword) {
    await writeAdminAudit(pool, req, 'admin.login.failed', admins[0]?.id, false);
    notifyRepeatedFailedLogins(pool, req);
    throw new HttpError(401, 'Email or password is incorrect.');
  }

  res.json(await createLoginChallenge('legacy_admin', admins[0].id, req));
  },
);

const adminTwoFactorChallengeSchema = z.object({
  challengeToken: z.string().min(40).max(100),
});

const adminTwoFactorCodeSchema = adminTwoFactorChallengeSchema.extend({
  code: z.string().trim().min(6).max(40),
});

async function getLegacyChallengeIdentity(challengeToken) {
  const [rows] = await pool.execute(
    `SELECT challenges.account_id AS id
     FROM admin_auth_challenges AS challenges
     JOIN admins ON admins.id = challenges.account_id
     WHERE challenges.token_hash = ?
       AND challenges.account_type = 'legacy_admin'
       AND challenges.consumed_at IS NULL
       AND challenges.expires_at > UTC_TIMESTAMP()
       AND admins.is_active = TRUE
     LIMIT 1`,
    [hashAdminSecurityToken(challengeToken)],
  );
  if (!rows.length) throw new HttpError(401, 'The verification session is invalid or expired. Sign in again.');
  return rows[0];
}

app.post('/api/admin/2fa/enroll/start', async (req, res) => {
  const parsed = adminTwoFactorChallengeSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, 'A valid verification session is required.');
  await getLegacyChallengeIdentity(parsed.data.challengeToken);
  res.json(await startEnrollment(parsed.data.challengeToken, 'legacy_admin', req));
});

app.post('/api/admin/2fa/send', async (req, res) => {
  const parsed = adminTwoFactorChallengeSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, 'A valid verification session is required.');
  await getLegacyChallengeIdentity(parsed.data.challengeToken);
  res.json(await sendChallengeEmailCode(
    parsed.data.challengeToken,
    'legacy_admin',
    'login',
    req,
  ));
});

app.post('/api/admin/2fa/enroll/verify', async (req, res) => {
  const parsed = adminTwoFactorCodeSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, 'Enter a valid six-digit email code.');
  await getLegacyChallengeIdentity(parsed.data.challengeToken);
  res.json(await completeEnrollment(
    parsed.data.challengeToken,
    parsed.data.code,
    'legacy_admin',
    req,
  ));
});

app.post('/api/admin/2fa/verify', async (req, res) => {
  const parsed = adminTwoFactorCodeSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, 'Enter an email or recovery code.');
  await getLegacyChallengeIdentity(parsed.data.challengeToken);
  res.json(await verifyLogin(
    parsed.data.challengeToken,
    parsed.data.code,
    'legacy_admin',
    req,
  ));
});

app.post(
  '/api/admin/security/email-code',
  requireAdminSession,
  adminSensitiveActionLimiter,
  async (req, res) => {
    res.json(await sendSensitiveActionEmailCode(
      res.locals.adminSessionType,
      res.locals.adminId,
      req,
    ));
  },
);

app.post('/api/admin/doctor-photos', async (req, res) => {
  const parsed = z.object({
    imageBase64: z.string().min(1).max(5_592_408),
  }).safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, 'Choose a valid photo smaller than 4 MB.');
  }

  let photo;
  try {
    photo = decodeDoctorPhoto(parsed.data.imageBase64);
  } catch (error) {
    throw new HttpError(400, error.message);
  }

  const filename = `${randomUUID()}.jpg`;
  await fs.promises.writeFile(path.join(uploadsDirectory, filename), photo, { flag: 'wx' });
  res.status(201).json({ imageUrl: `/uploads/${filename}` });
});

app.get('/api/admin/specialties', requireAdminSession, async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT id, name, image_url AS imageUrl, tint, is_active AS isActive
    FROM specialties ORDER BY name ASC`,
  );
  res.json(rows.map(specialtyFromRow));
});

app.post('/api/admin/specialties', requireAdminSession, async (req, res) => {
  const parsed = specialtyInputSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid specialty details.');
  }

  const [existing] = await pool.execute(
    'SELECT id FROM specialties WHERE name = ? LIMIT 1',
    [parsed.data.name],
  );
  if (existing.length) throw new HttpError(409, 'A specialty with this name already exists.');

  const specialty = parsed.data;
  const id = randomUUID();
  await pool.execute(
    `INSERT INTO specialties (id, name, image_url, tint, is_active)
    VALUES (?, ?, ?, ?, TRUE)`,
    [id, specialty.name, specialty.imageUrl, specialty.tint],
  );
  res.status(201).json(specialtyFromRow({ id, ...specialty, isActive: true }));
});

app.put('/api/admin/specialties/:id', requireAdminSession, async (req, res) => {
  const parsed = specialtyInputSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid specialty details.');
  }

  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const [existing] = await connection.execute(
      'SELECT name, is_active AS isActive FROM specialties WHERE id = ? LIMIT 1 FOR UPDATE',
      [req.params.id],
    );
    if (!existing.length) throw new HttpError(404, 'Specialty not found.');

    const [duplicate] = await connection.execute(
      'SELECT id FROM specialties WHERE name = ? AND id <> ? LIMIT 1',
      [parsed.data.name, req.params.id],
    );
    if (duplicate.length) throw new HttpError(409, 'A specialty with this name already exists.');

    await connection.execute(
      'UPDATE specialties SET name = ?, image_url = ?, tint = ? WHERE id = ?',
      [parsed.data.name, parsed.data.imageUrl, parsed.data.tint, req.params.id],
    );
    if (existing[0].name !== parsed.data.name) {
      await connection.execute(
        'UPDATE doctors SET specialty = ? WHERE specialty = ?',
        [parsed.data.name, existing[0].name],
      );
    }
    await connection.commit();
    transactionStarted = false;
    res.json(
      specialtyFromRow({
        id: req.params.id,
        ...parsed.data,
        isActive: existing[0].isActive,
      }),
    );
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.patch('/api/admin/specialties/:id/status', requireAdminSession, async (req, res) => {
  const parsed = doctorStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, 'isActive must be true or false.');
  }

  const [result] = await pool.execute(
    'UPDATE specialties SET is_active = ? WHERE id = ?',
    [parsed.data.isActive, req.params.id],
  );
  if (result.affectedRows === 0) {
    const [existing] = await pool.execute('SELECT id FROM specialties WHERE id = ? LIMIT 1', [
      req.params.id,
    ]);
    if (!existing.length) throw new HttpError(404, 'Specialty not found.');
  }
  res.json({ id: req.params.id, isActive: parsed.data.isActive });
});

app.get('/api/admin/home-banners', requireAdminSession, async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT id, eyebrow, title, button_text AS buttonText, image_url AS imageUrl,
      background_color AS backgroundColor, sort_order AS sortOrder, is_active AS isActive
    FROM home_banners
    ORDER BY sort_order ASC, created_at ASC, id ASC`,
  );
  res.json(rows.map(homeBannerFromRow));
});

app.post('/api/admin/home-banners', requireAdminSession, async (req, res) => {
  const parsed = homeBannerInputSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid home banner details.');
  }

  const [orderRows] = await pool.execute(
    'SELECT COALESCE(MAX(sort_order), 0) + 1 AS sortOrder FROM home_banners',
  );
  const banner = parsed.data;
  const id = randomUUID();
  const sortOrder = Number(orderRows[0].sortOrder);
  await pool.execute(
    `INSERT INTO home_banners (id, eyebrow, title, button_text, image_url, sort_order, is_active)
    VALUES (?, ?, ?, ?, ?, ?, TRUE)`,
    [id, banner.eyebrow, banner.title, banner.buttonText, banner.imageUrl, sortOrder],
  );
  res.status(201).json(
    homeBannerFromRow({
      id,
      ...banner,
      backgroundColor: '#087D73',
      sortOrder,
      isActive: true,
    }),
  );
});

app.put('/api/admin/home-banners/:id', requireAdminSession, async (req, res) => {
  const parsed = homeBannerInputSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid home banner details.');
  }

  const [existing] = await pool.execute(
    `SELECT background_color AS backgroundColor, sort_order AS sortOrder,
      is_active AS isActive
    FROM home_banners WHERE id = ? LIMIT 1`,
    [req.params.id],
  );
  if (!existing.length) throw new HttpError(404, 'Home banner not found.');

  await pool.execute(
    `UPDATE home_banners SET eyebrow = ?, title = ?, button_text = ?, image_url = ?
    WHERE id = ?`,
    [
      parsed.data.eyebrow,
      parsed.data.title,
      parsed.data.buttonText,
      parsed.data.imageUrl,
      req.params.id,
    ],
  );
  res.json(
    homeBannerFromRow({
      id: req.params.id,
      ...parsed.data,
      backgroundColor: existing[0].backgroundColor,
      sortOrder: existing[0].sortOrder,
      isActive: existing[0].isActive,
    }),
  );
});

app.patch('/api/admin/home-banners/:id/status', requireAdminSession, async (req, res) => {
  const parsed = doctorStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, 'isActive must be true or false.');
  }

  const [result] = await pool.execute(
    'UPDATE home_banners SET is_active = ? WHERE id = ?',
    [parsed.data.isActive, req.params.id],
  );
  if (result.affectedRows === 0) {
    const [existing] = await pool.execute(
      'SELECT id FROM home_banners WHERE id = ? LIMIT 1',
      [req.params.id],
    );
    if (!existing.length) throw new HttpError(404, 'Home banner not found.');
  }
  res.json({ id: req.params.id, isActive: parsed.data.isActive });
});

app.delete('/api/admin/home-banners/:id', requireAdminSession, async (req, res) => {
  const [result] = await pool.execute(
    'DELETE FROM home_banners WHERE id = ?',
    [req.params.id],
  );
  if (result.affectedRows === 0) throw new HttpError(404, 'Home banner not found.');
  res.json({ id: req.params.id });
});

app.post('/api/admin/logout', requireAdminSession, async (req, res) => {
  if (res.locals.adminSessionType === 'portal_user') {
    await pool.execute(
      `UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP()
       WHERE id = ? AND revoked_at IS NULL`,
      [res.locals.adminSessionId],
    );
  } else {
    await pool.execute('DELETE FROM admin_sessions WHERE id = ?', [res.locals.adminSessionId]);
  }
  await writeAdminAudit(pool, req, 'admin.logout', res.locals.adminId, true);
  res.status(204).end();
});

app.get('/api/admin/security/sessions', requireAdminSession, async (req, res) => {
  res.json({
    sessions: await getAdminSecuritySessions(
      res.locals.adminSessionType,
      res.locals.adminSessionId,
    ),
  });
});

const adminSecurityReauthenticationSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  code: z.string().trim().min(6).max(40),
});

async function verifyAdminReauthentication(req, res, parsed) {
  const [accounts] = await pool.execute(
    res.locals.adminSessionType === 'portal_user'
      ? 'SELECT password_hash FROM users WHERE id = ? AND is_active = TRUE LIMIT 1'
      : 'SELECT password_hash FROM admins WHERE id = ? AND is_active = TRUE LIMIT 1',
    [res.locals.adminId],
  );
  const valid = accounts.length && await bcrypt.compare(
    parsed.currentPassword,
    accounts[0].password_hash || '',
  );
  if (!valid) throw new HttpError(401, 'Current password or verification code is incorrect.');
}

app.post(
  '/api/admin/security/2fa/disable',
  requireAdminSession,
  adminSensitiveActionLimiter,
  async (req, res) => {
    const parsed = adminSecurityReauthenticationSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Enter your current password and email or recovery code.');
    await verifyAdminReauthentication(req, res, parsed.data);
    await disableTwoFactor(
      res.locals.adminSessionType,
      res.locals.adminId,
      parsed.data.code,
      req,
    );
    res.status(204).end();
  },
);

app.post(
  '/api/admin/security/recovery-codes/regenerate',
  requireAdminSession,
  adminSensitiveActionLimiter,
  async (req, res) => {
    const parsed = adminSecurityReauthenticationSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Enter your current password and email or recovery code.');
    await verifyAdminReauthentication(req, res, parsed.data);
    const recoveryCodes = await regenerateRecoveryCodes(
      res.locals.adminSessionType,
      res.locals.adminId,
      parsed.data.code,
      req,
    );
    res.json({ recoveryCodes });
  },
);

app.patch(
  '/api/admin/security/email',
  requireAdminSession,
  adminSensitiveActionLimiter,
  async (req, res) => {
    const parsed = z.object({
      email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
      currentPassword: z.string().min(1).max(200),
      code: z.string().trim().min(6).max(40),
    }).safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, 'Enter a valid email, current password, and email or recovery code.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await verifySensitiveAction(
        connection,
        res.locals.adminSessionType,
        res.locals.adminId,
        parsed.data.currentPassword,
        parsed.data.code,
        req,
      );

      let legacyIds = [];
      let portalIds = [];
      let currentEmail;
      if (res.locals.adminSessionType === 'legacy_admin') {
        const [admins] = await connection.execute(
          'SELECT id, email FROM admins WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE',
          [res.locals.adminId],
        );
        if (!admins.length) throw new HttpError(401, 'Admin account is no longer active.');
        legacyIds = [admins[0].id];
        currentEmail = admins[0].email;
        const [users] = await connection.execute(
          'SELECT id FROM users WHERE LOWER(email) = LOWER(?) FOR UPDATE',
          [currentEmail],
        );
        portalIds = users.map((user) => user.id);
      } else {
        const [users] = await connection.execute(
          'SELECT id, email FROM users WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE',
          [res.locals.adminId],
        );
        if (!users.length) throw new HttpError(401, 'Admin account is no longer active.');
        portalIds = [users[0].id];
        currentEmail = users[0].email;
        if (currentEmail) {
          const [admins] = await connection.execute(
            'SELECT id FROM admins WHERE LOWER(email) = LOWER(?) FOR UPDATE',
            [currentEmail],
          );
          legacyIds = admins.map((admin) => admin.id);
        }
      }

      const [emailConflicts] = await connection.execute(
        `SELECT EXISTS(
           SELECT 1 FROM admins
           WHERE LOWER(email) = LOWER(?)
             AND id NOT IN (${legacyIds.length ? legacyIds.map(() => '?').join(',') : "''"})
         ) AS adminConflict,
         EXISTS(
           SELECT 1 FROM users
           WHERE LOWER(email) = LOWER(?)
             AND id NOT IN (${portalIds.length ? portalIds.map(() => '?').join(',') : "''"})
         ) AS userConflict`,
        [
          parsed.data.email,
          ...legacyIds,
          parsed.data.email,
          ...portalIds,
        ],
      );
      if (emailConflicts[0].adminConflict || emailConflicts[0].userConflict) {
        throw new HttpError(409, 'That email address is already associated with another account.');
      }
      for (const id of legacyIds) {
        await connection.execute('UPDATE admins SET email = ? WHERE id = ?', [parsed.data.email, id]);
      }
      for (const id of portalIds) {
        await connection.execute('UPDATE users SET email = ? WHERE id = ?', [parsed.data.email, id]);
      }
      await writeAdminAudit(
        connection,
        req,
        'admin.email.changed',
        res.locals.adminId,
        true,
      );
      await connection.commit();
      notifyAdminSecurityEvent(
        pool,
        res.locals.adminSessionType,
        res.locals.adminId,
        'Admin email address changed',
        [
          `Previous email: ${currentEmail || 'unavailable'}`,
          `Changed at: ${new Date().toISOString()}`,
        ],
      );
      res.status(204).end();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },
);

app.get('/api/admin/security/dashboard', requireAdminSession, async (req, res) => {
  const [twoFactorRows] = await pool.query(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(enabled_at IS NOT NULL), 0) AS enabled
     FROM admin_security_accounts`,
  );
  const [staffRows] = await pool.query(
    `SELECT COUNT(DISTINCT users.id) AS total,
            COALESCE(SUM(users.is_active = TRUE), 0) AS active
     FROM users
     JOIN user_roles ON user_roles.user_id = users.id
     JOIN roles ON roles.id = user_roles.role_id
     WHERE roles.name IN ('receptionist','nurse','lab_staff','pharmacist','accountant')`,
  );
  const [failedRows] = await pool.query(
    `SELECT COUNT(*) AS total
     FROM audit_logs
     WHERE action IN ('admin.login.failed','user.login.failed','admin.2fa.failed')
       AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 24 HOUR)`,
  );
  const [suspiciousRows] = await pool.query(
    `SELECT ip_address AS ipAddress, COUNT(*) AS attempts,
            MAX(created_at) AS lastAttemptAt
     FROM audit_logs
     WHERE action IN ('admin.login.failed','user.login.failed','admin.2fa.failed')
       AND ip_address IS NOT NULL
       AND created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 15 MINUTE)
     GROUP BY ip_address
     HAVING COUNT(*) >= 5
     ORDER BY attempts DESC, lastAttemptAt DESC
     LIMIT 10`,
  );
  const [auditRows] = await pool.query(
    `SELECT audit_logs.action, audit_logs.entity_type AS entityType,
            audit_logs.entity_id AS entityId, audit_logs.ip_address AS ipAddress,
            audit_logs.created_at AS createdAt, users.display_name AS actorName
     FROM audit_logs
     LEFT JOIN users ON users.id = audit_logs.actor_user_id
     ORDER BY audit_logs.created_at DESC
     LIMIT 20`,
  );
  const sessions = await getAdminSecuritySessions(
    res.locals.adminSessionType,
    res.locals.adminSessionId,
  );
  res.json({
    overview: {
      twoFactorEnabled: Number(twoFactorRows[0].enabled),
      twoFactorAccounts: Number(twoFactorRows[0].total),
      activeStaff: Number(staffRows[0].active),
      totalStaff: Number(staffRows[0].total),
      failedLogins24h: Number(failedRows[0].total),
      activeAdminSessions: sessions.length,
    },
    sessions,
    suspiciousLogins: suspiciousRows,
    recentAuditLogs: auditRows,
  });
});

app.delete(
  '/api/admin/security/sessions/:sessionType/:id',
  requireAdminSession,
  async (req, res) => {
    const { sessionType } = req.params;
    let result;
    let accountType;
    let accountId;
    if (sessionType === 'legacy_admin') {
      const [sessions] = await pool.execute(
        'SELECT admin_id FROM admin_sessions WHERE id = ? LIMIT 1',
        [req.params.id],
      );
      accountType = 'legacy_admin';
      accountId = sessions[0]?.admin_id;
      [result] = await pool.execute(
        `DELETE admin_sessions
         FROM admin_sessions
         JOIN admins ON admins.id = admin_sessions.admin_id AND admins.is_active = TRUE
         JOIN admin_security_accounts
           ON admin_security_accounts.account_type = 'legacy_admin'
           AND admin_security_accounts.account_id = admins.id
           AND admin_security_accounts.enabled_at IS NOT NULL
         WHERE admin_sessions.id = ?`,
        [req.params.id],
      );
    } else if (sessionType === 'portal_user') {
      const [sessions] = await pool.execute(
        'SELECT user_id FROM user_sessions WHERE id = ? LIMIT 1',
        [req.params.id],
      );
      accountType = 'portal_user';
      accountId = sessions[0]?.user_id;
      [result] = await pool.execute(
        `UPDATE user_sessions
         JOIN user_roles ON user_roles.user_id = user_sessions.user_id
         JOIN roles ON roles.id = user_roles.role_id
         SET user_sessions.revoked_at = UTC_TIMESTAMP()
         WHERE user_sessions.id = ?
           AND user_sessions.revoked_at IS NULL
           AND roles.is_active = TRUE
           AND roles.name IN ('admin','super_admin')`,
        [req.params.id],
      );
    } else {
      throw new HttpError(400, 'Invalid admin session type.');
    }
    if (!result.affectedRows) throw new HttpError(404, 'Active admin session not found.');
    await pool.execute(
      `INSERT INTO audit_logs (
        id, actor_user_id, action, entity_type, entity_id, after_state, ip_address, request_id, user_agent
      ) VALUES (?, ?, 'admin.session.revoked', 'admin_session', ?, ?, ?, ?, ?)`,
      [
        randomUUID(),
        res.locals.adminSessionType === 'portal_user' ? res.locals.adminId : null,
        req.params.id,
        JSON.stringify({ success: true, sessionType }),
        req.ip?.slice(0, 45) || null,
        req.requestId || null,
        (req.get('user-agent') || '').slice(0, 255),
      ],
    );
    if (accountId) {
      notifyAdminSecurityEvent(
        pool,
        accountType,
        accountId,
        'Admin session revoked',
        [
          `Session ID: ${req.params.id}`,
          `Revoked at: ${new Date().toISOString()}`,
        ],
      );
    }
    res.status(204).end();
  },
);

app.post(
  '/api/admin/security/sessions/revoke-all',
  requireAdminSession,
  adminSensitiveActionLimiter,
  async (req, res) => {
    const parsed = adminSecurityReauthenticationSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, 'Enter your current password and email or recovery code.');
    }
    const connection = await pool.getConnection();
    let revoked = 0;
    try {
      await connection.beginTransaction();
      await verifySensitiveAction(
        connection,
        res.locals.adminSessionType,
        res.locals.adminId,
        parsed.data.currentPassword,
        parsed.data.code,
        req,
      );
      if (res.locals.adminSessionType === 'legacy_admin') {
        const [result] = await connection.execute(
          'DELETE FROM admin_sessions WHERE admin_id = ?',
          [res.locals.adminId],
        );
        revoked += result.affectedRows;
      } else {
        const [result] = await connection.execute(
          `UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP()
           WHERE user_id = ? AND revoked_at IS NULL`,
          [res.locals.adminId],
        );
        revoked += result.affectedRows;
        const [legacyResult] = await connection.execute(
          `DELETE admin_sessions
           FROM admin_sessions
           JOIN admins ON admins.id = admin_sessions.admin_id
           JOIN users ON users.id = ?
           WHERE LOWER(admins.email) = LOWER(users.email)`,
          [res.locals.adminId],
        );
        revoked += legacyResult.affectedRows;
      }
      await writeAdminAudit(connection, req, 'admin.sessions.revoke_all', res.locals.adminId, true);
      await connection.commit();
      notifyAdminSecurityEvent(
        pool,
        res.locals.adminSessionType,
        res.locals.adminId,
        'All Admin sessions revoked',
        [`Sessions revoked: ${revoked}`, `Time: ${new Date().toISOString()}`],
      );
      res.json({ revoked });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },
);

app.get('/api/admin/doctors', requireAdminSession, async (req, res) => {
  const parsed = adminDoctorQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    throw new HttpError(400, 'Invalid doctor search or pagination parameters.');
  }

  const pageSize = 20;
  const offset = (parsed.data.page - 1) * pageSize;
  const filters = [];
  const parameters = [];
  if (parsed.data.search) {
    filters.push('name LIKE ?');
    parameters.push(`%${parsed.data.search}%`);
  }
  if (parsed.data.specialty) {
    filters.push('specialty = ?');
    parameters.push(parsed.data.specialty);
  }
  const whereClause = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  const [countRows] = await pool.execute(
    `SELECT COUNT(*) AS total FROM doctors ${whereClause}`,
    parameters,
  );
  const [rows] = await pool.execute(
    `SELECT id, name, specialty, qualification, experience, rating, reviews, fee,
      location, next_available AS nextAvailable, avatar, image_url AS imageUrl,
      is_active AS isActive
    FROM doctors ${whereClause}
    ORDER BY created_at DESC, name ASC LIMIT ? OFFSET ?`,
    [...parameters, pageSize, offset],
  );
  res.json({
    doctors: rows.map(adminDoctorFromRow),
    total: Number(countRows[0].total),
    page: parsed.data.page,
    pageSize,
  });
});

app.get('/api/admin/appointments', requireAdminSession, async (req, res) => {
  const parsed = adminAppointmentQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    throw new HttpError(400, 'Invalid appointment date, status, or pagination parameters.');
  }

  const selectedDate = new Date(`${parsed.data.date}T00:00:00.000Z`);
  if (
    Number.isNaN(selectedDate.getTime()) ||
    selectedDate.toISOString().slice(0, 10) !== parsed.data.date
  ) {
    throw new HttpError(400, 'Please choose a valid appointment date.');
  }

  const pageSize = 20;
  const doctorOffset = (parsed.data.doctorPage - 1) * pageSize;
  const appointmentOffset = (parsed.data.appointmentPage - 1) * pageSize;
  const recentOffset = (parsed.data.recentPage - 1) * pageSize;
  const doctorFilters = [];
  const doctorParameters = [];
  if (parsed.data.doctorSearch) {
    doctorFilters.push('name LIKE ?');
    doctorParameters.push(`%${parsed.data.doctorSearch}%`);
  }
  const doctorWhereClause = doctorFilters.length ? `WHERE ${doctorFilters.join(' AND ')}` : '';

  const appointmentFilters = ['appointment_date = ?'];
  const appointmentParameters = [parsed.data.date];
  if (parsed.data.doctorSearch) {
    appointmentFilters.push('doctor_name LIKE ?');
    appointmentParameters.push(`%${parsed.data.doctorSearch}%`);
  }
  if (parsed.data.doctorId) {
    appointmentFilters.push('doctor_id = ?');
    appointmentParameters.push(parsed.data.doctorId);
  }
  if (parsed.data.status !== 'all') {
    appointmentFilters.push('status = ?');
    appointmentParameters.push(parsed.data.status);
  }
  const appointmentWhereClause = `WHERE ${appointmentFilters.join(' AND ')}`;

  const [
    [doctorCountRows],
    [doctorRows],
    [appointmentCountRows],
    [appointmentRows],
    [recentAppointmentCountRows],
    [recentAppointmentRows],
    [summaryRows],
  ] = await Promise.all([
    pool.execute(
      `SELECT COUNT(*) AS total FROM doctors ${doctorWhereClause}`,
      doctorParameters,
    ),
    pool.execute(
      `SELECT doctors.id AS doctorId, doctors.name, doctors.specialty,
        doctors.is_active AS isActive,
        COUNT(CASE WHEN appointments.status = 'confirmed' THEN appointments.id END) AS confirmedBookings,
        COUNT(CASE WHEN appointments.status = 'cancelled' THEN appointments.id END) AS cancelledBookings,
        COUNT(CASE WHEN appointments.status = 'visited' THEN appointments.id END) AS visitedBookings
      FROM doctors
      LEFT JOIN appointments
        ON appointments.doctor_id = doctors.id
        AND appointments.appointment_date = ?
      ${doctorWhereClause}
      GROUP BY doctors.id, doctors.name, doctors.specialty, doctors.is_active
      ORDER BY doctors.name ASC, doctors.id ASC
      LIMIT ? OFFSET ?`,
      [parsed.data.date, ...doctorParameters, pageSize, doctorOffset],
    ),
    pool.execute(
      `SELECT COUNT(*) AS total FROM appointments ${appointmentWhereClause}`,
      appointmentParameters,
    ),
    pool.execute(
      `SELECT id, doctor_id AS doctorId, doctor_name AS doctorName, specialty,
        DATE_FORMAT(appointment_date, '%Y-%m-%d') AS date,
        appointment_time AS time, patient_name AS patientName, phone, reason,
        fee, location, status,
        DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS bookedAt
      FROM appointments
      ${appointmentWhereClause}
      ORDER BY created_at DESC, appointment_time ASC, id ASC
      LIMIT ? OFFSET ?`,
      [...appointmentParameters, pageSize, appointmentOffset],
    ),
    pool.execute('SELECT COUNT(*) AS total FROM appointments'),
    pool.execute(
      `SELECT id, doctor_id AS doctorId, doctor_name AS doctorName, specialty,
        DATE_FORMAT(appointment_date, '%Y-%m-%d') AS date,
        appointment_time AS time, patient_name AS patientName, phone, reason,
        fee, location, status,
        DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS bookedAt
      FROM appointments
      ORDER BY created_at DESC, id DESC
      LIMIT ? OFFSET ?`,
      [pageSize, recentOffset],
    ),
    pool.execute(
      `SELECT
        (SELECT COUNT(*) FROM doctors) AS totalDoctors,
        (SELECT COUNT(*) FROM appointments WHERE appointment_date = ?) AS totalAppointments,
        (SELECT COUNT(*) FROM appointments WHERE appointment_date = ? AND status = 'confirmed') AS confirmedAppointments,
        (SELECT COUNT(*) FROM appointments WHERE appointment_date = ? AND status = 'cancelled') AS cancelledAppointments,
        (SELECT COUNT(DISTINCT doctor_id) FROM appointments
          WHERE appointment_date = ? AND status IN ('confirmed', 'visited')) AS doctorsWithBookings`,
      [parsed.data.date, parsed.data.date, parsed.data.date, parsed.data.date],
    ),
  ]);
  const summary = summaryRows[0];
  const totalDoctors = Number(summary.totalDoctors);

  res.json({
    summary: {
      totalDoctors,
      totalAppointments: Number(summary.totalAppointments),
      confirmedAppointments: Number(summary.confirmedAppointments),
      cancelledAppointments: Number(summary.cancelledAppointments),
      doctorsWithBookings: Number(summary.doctorsWithBookings),
      doctorsWithoutBookings: Math.max(0, totalDoctors - Number(summary.doctorsWithBookings)),
    },
    doctors: doctorRows.map((doctor) => ({
      doctorId: doctor.doctorId,
      name: doctor.name,
      specialty: doctor.specialty,
      isActive: Boolean(doctor.isActive),
      confirmedBookings: Number(doctor.confirmedBookings),
      cancelledBookings: Number(doctor.cancelledBookings),
      visitedBookings: Number(doctor.visitedBookings),
    })),
    totalDoctors: Number(doctorCountRows[0].total),
    doctorPage: parsed.data.doctorPage,
    doctorPageSize: pageSize,
    appointments: appointmentRows.map(appointmentFromRow),
    totalAppointments: Number(appointmentCountRows[0].total),
    appointmentPage: parsed.data.appointmentPage,
    appointmentPageSize: pageSize,
    recentAppointments: recentAppointmentRows.map(appointmentFromRow),
    totalRecentAppointments: Number(recentAppointmentCountRows[0].total),
    recentPage: parsed.data.recentPage,
    recentPageSize: pageSize,
  });
});

app.patch('/api/admin/appointments/:id/visited', requireAdminSession, async (req, res) => {
  const [result] = await pool.execute(
    `UPDATE appointments
    SET status = 'visited'
    WHERE id = ? AND status = 'confirmed'`,
    [req.params.id],
  );
  if (result.affectedRows > 0) {
    res.json({ id: req.params.id, status: 'visited' });
    return;
  }

  const [rows] = await pool.execute('SELECT status FROM appointments WHERE id = ?', [
    req.params.id,
  ]);
  if (!rows.length) throw new HttpError(404, 'Appointment not found.');
  if (getStatusAfterMarkingVisited(rows[0].status) === 'visited') {
    res.json({ id: req.params.id, status: 'visited' });
    return;
  }
  throw new HttpError(409, 'Only confirmed appointments can be marked as visited.');
});

app.post('/api/admin/doctors', requireAdminSession, async (req, res) => {
  const parsed = doctorInputSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid doctor details.');
  }

  const doctor = parsed.data;
  const id = randomUUID();
  await pool.execute(
    `INSERT INTO doctors (
      id, name, specialty, qualification, experience, rating, reviews, fee,
      location, next_available, avatar, image_url, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
    [
      id,
      doctor.name,
      doctor.specialty,
      doctor.qualification,
      doctor.experience,
      doctor.rating,
      doctor.reviews,
      doctor.fee,
      doctor.location,
      doctor.nextAvailable,
      doctor.avatar,
      doctor.imageUrl,
    ],
  );
  res.status(201).json({ id, ...doctor, isActive: true });
});

app.put('/api/admin/doctors/:id', requireAdminSession, async (req, res) => {
  const parsed = doctorInputSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid doctor details.');
  }

  const doctor = parsed.data;
  await pool.execute(
    `UPDATE doctors SET
      name = ?, specialty = ?, qualification = ?, experience = ?, rating = ?,
      reviews = ?, fee = ?, location = ?, next_available = ?, avatar = ?,
      image_url = ?
    WHERE id = ?`,
    [
      doctor.name,
      doctor.specialty,
      doctor.qualification,
      doctor.experience,
      doctor.rating,
      doctor.reviews,
      doctor.fee,
      doctor.location,
      doctor.nextAvailable,
      doctor.avatar,
      doctor.imageUrl,
      req.params.id,
    ],
  );
  const [existing] = await pool.execute(
    'SELECT is_active AS isActive FROM doctors WHERE id = ? LIMIT 1',
    [req.params.id],
  );
  if (!existing.length) throw new HttpError(404, 'Doctor not found.');
  res.json({ id: req.params.id, ...doctor, isActive: Boolean(existing[0].isActive) });
});

app.patch('/api/admin/doctors/:id/status', requireAdminSession, async (req, res) => {
  const parsed = doctorStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, 'isActive must be true or false.');
  }

  const [result] = await pool.execute(
    'UPDATE doctors SET is_active = ? WHERE id = ?',
    [parsed.data.isActive, req.params.id],
  );
  if (result.affectedRows === 0) {
    const [existing] = await pool.execute('SELECT id FROM doctors WHERE id = ? LIMIT 1', [
      req.params.id,
    ]);
    if (!existing.length) throw new HttpError(404, 'Doctor not found.');
  }
  res.json({ id: req.params.id, isActive: parsed.data.isActive });
});

app.post('/api/appointments', requireGuestSession, async (req, res) => {
  const parsed = bookingSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid appointment details.');
  }

  const date = new Date(`${parsed.data.date}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== parsed.data.date) {
    throw new HttpError(400, 'Please choose a valid appointment date.');
  }
  if (!isAppointmentBookable(parsed.data.date, parsed.data.time)) {
    throw new HttpError(
      400,
      'Appointments must be booked at least 3 hours ahead. Past time slots are unavailable.',
    );
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [doctors] = await connection.execute(
      `SELECT id, name, specialty, fee, location FROM doctors
      WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE`,
      [parsed.data.doctorId],
    );
    if (!doctors.length) throw new HttpError(404, 'Doctor not found.');

    const doctor = doctors[0];
    const appointmentWeekday = new Date(`${parsed.data.date}T00:00:00.000Z`).getUTCDay();
    const [leaveRows] = await connection.execute(
      `SELECT DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate,
              DATE_FORMAT(end_date, '%Y-%m-%d') AS endDate, status
       FROM doctor_leaves
       WHERE doctor_id = ? AND status = 'approved'
         AND start_date <= ? AND end_date >= ?`,
      [doctor.id, parsed.data.date, parsed.data.date],
    );
    if (isOnApprovedLeave(parsed.data.date, leaveRows)) {
      throw new HttpError(409, 'This doctor is unavailable on the selected date due to approved leave.');
    }

    const [weekScheduleRows] = await connection.execute(
      `SELECT weekday, TIME_FORMAT(start_time, '%H:%i') AS startTime,
              TIME_FORMAT(end_time, '%H:%i') AS endTime,
              TIME_FORMAT(break_start, '%H:%i') AS breakStart,
              TIME_FORMAT(break_end, '%H:%i') AS breakEnd,
              slot_minutes AS slotMinutes, capacity, is_active AS isActive
       FROM doctor_schedules
       WHERE doctor_id = ?`,
      [doctor.id],
    );
    const scheduleRows = weekScheduleRows.filter((schedule) => Number(schedule.weekday) === appointmentWeekday);
    let slotCapacity = 1;
    if (weekScheduleRows.length) {
      const activeSchedule = scheduleRows.find((schedule) =>
        Boolean(schedule.isActive) && scheduleContainsTime(schedule, parsed.data.time),
      );
      if (!activeSchedule) {
        throw new HttpError(409, "The selected time is outside this doctor's active schedule.");
      }
      slotCapacity = Number(activeSchedule.capacity);
    } else if (!appointmentTimes.includes(parsed.data.time)) {
      throw new HttpError(400, 'Choose an available appointment time.');
    }
    const [bookedSlotRows] = await connection.execute(
      `SELECT COUNT(*) AS booked
       FROM appointment_slots
       WHERE doctor_id = ? AND appointment_date = ? AND appointment_time = ?`,
      [doctor.id, parsed.data.date, parsed.data.time],
    );
    if (Number(bookedSlotRows[0].booked) >= slotCapacity) {
      throw new HttpError(409, 'That appointment slot is full. Choose another time.');
    }

    const [patientRows] = await connection.execute(
      'SELECT id FROM patients WHERE phone = ? AND is_active = TRUE LIMIT 1',
      [parsed.data.phone],
    );
    const patientId = patientRows.length ? patientRows[0].id : null;
    const appointmentId = randomUUID();
    await connection.execute(
      `INSERT INTO appointments (
        id, guest_session_id, patient_id, doctor_id, doctor_name, specialty, appointment_date,
        appointment_time, patient_name, phone, reason, fee, location
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        appointmentId,
        res.locals.guestSessionId,
        patientId,
        doctor.id,
        doctor.name,
        doctor.specialty,
        parsed.data.date,
        parsed.data.time,
        parsed.data.patientName,
        parsed.data.phone,
        parsed.data.reason,
        doctor.fee,
        doctor.location,
      ],
    );
    await connection.execute(
      `INSERT INTO appointment_slots (doctor_id, appointment_date, appointment_time, appointment_id)
      VALUES (?, ?, ?, ?)`,
      [doctor.id, parsed.data.date, parsed.data.time, appointmentId],
    );
    await connection.commit();

    res.status(201).json({
      id: appointmentId,
      doctorId: doctor.id,
      doctorName: doctor.name,
      specialty: doctor.specialty,
      date: parsed.data.date,
      time: parsed.data.time,
      patientName: parsed.data.patientName,
      phone: parsed.data.phone,
      reason: parsed.data.reason,
      fee: Number(doctor.fee),
      location: doctor.location,
      status: 'confirmed',
    });
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') {
      throw new HttpError(409, 'That appointment slot has just been booked. Choose another time.');
    }
    throw error;
  } finally {
    connection.release();
  }
});

app.get('/api/appointments', requireGuestSession, async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT id, doctor_id AS doctorId, doctor_name AS doctorName, specialty,
      DATE_FORMAT(appointment_date, '%Y-%m-%d') AS date,
      appointment_time AS time, patient_name AS patientName, phone, reason,
      fee, location, status
    FROM appointments
    WHERE guest_session_id = ?
    ORDER BY appointment_date DESC, created_at DESC`,
    [res.locals.guestSessionId],
  );
  res.json(rows.map(appointmentFromRow));
});

app.post('/api/appointments/:id/cancel', requireGuestSession, async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      'SELECT id, status FROM appointments WHERE id = ? AND guest_session_id = ? FOR UPDATE',
      [req.params.id, res.locals.guestSessionId],
    );
    if (!rows.length) throw new HttpError(404, 'Appointment not found.');
    if (!canCancelAppointment(rows[0].status)) {
      throw new HttpError(409, 'This appointment is marked as visited and cannot be cancelled.');
    }
    if (rows[0].status === 'cancelled') {
      await connection.commit();
      res.status(204).end();
      return;
    }

    await connection.execute(
      'UPDATE appointments SET status = ? WHERE id = ?',
      ['cancelled', req.params.id],
    );
    await connection.execute(
      'DELETE FROM appointment_slots WHERE appointment_id = ?',
      [req.params.id],
    );
    await connection.commit();
    res.status(204).end();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.use((error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
    res.status(400).json({ error: 'Request body must be valid JSON.' });
    return;
  }
  if (error.type === 'entity.too.large') {
    res.status(413).json({ error: 'Request body is too large.' });
    return;
  }
  if (error.status && (error.status < 500 || error.status === 503)) {
    res.status(error.status).json({ error: error.message });
    return;
  }

  console.error('API request failed:', error);
  res.status(500).json({ error: 'The server could not complete the request.' });
});

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be a valid TCP port.');
}

if (require.main === module) {
  let server;
  const runAuditRetention = () => {
    archiveExpiredAuditEvents(pool).then((result) => {
      if (result.archived || result.removed) {
        console.info(
          `Audit retention archived ${result.archived} and removed ${result.removed} source records.`,
        );
      }
    }).catch((error) => {
      console.error(`Audit retention failed: ${error.message}`);
    });
  };
  const auditRetentionTimer = setInterval(runAuditRetention, 24 * 60 * 60 * 1000);
  auditRetentionTimer.unref?.();
  pool.query('SELECT 1')
    .then(() => {
      server = app.listen(port, host, () => {
        console.log(`Medical clinic API listening on http://${host}:${port}`);
      });
      server.requestTimeout = 120_000;
      server.headersTimeout = 15_000;
      server.keepAliveTimeout = 5_000;
      runAuditRetention();
    })
    .catch((error) => {
      clearInterval(auditRetentionTimer);
      console.error(`Startup database connectivity check failed: ${error.message}`);
      process.exit(1);
    });

  async function shutdown() {
    clearInterval(auditRetentionTimer);
    if (server) {
      server.close(async () => {
        await pool.end();
        process.exit(0);
      });
    } else {
      await pool.end();
      process.exit(0);
    }
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { app };
