const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { z } = require('zod');
const {
  assertPasswordNotReused,
  rememberPreviousPassword,
} = require('./password-history');
const { assertPasswordNotCompromised } = require('./password-security');
const { notifyAdminSecurityEvent } = require('./security-notifications');
const {
  MysqlRateLimitStore,
  progressiveLoginDelay,
} = require('./mysql-rate-limit-store');
const {
  canDoctorLogIn,
  canAmendPrescription,
  canFinalizeConsultation,
  clinicalVitalsWithBmi,
  scheduleConflictsWithAppointments,
  snapshotPrescription,
  nextPrescriptionVersion,
} = require('./doctor-portal-domain');

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Date must be a valid YYYY-MM-DD value.');

const consultationSchema = z.object({
  symptoms: z.string().trim().max(8000).default(''),
  diagnosis: z.string().trim().max(2000).default(''),
  notes: z.string().trim().max(20000).default(''),
  treatmentPlan: z.string().trim().max(8000).default(''),
  followUpDate: dateOnly.optional(),
  vitals: z.object({
    bloodPressure: z.string().trim().max(30).default(''),
    pulse: z.number().min(0).max(300).nullable().default(null),
    temperature: z.number().min(20).max(50).nullable().default(null),
    weight: z.number().min(0).max(1000).nullable().default(null),
    heightCm: z.number().min(0).max(300).nullable().default(null),
    oxygenSaturation: z.number().min(0).max(100).nullable().default(null),
  }).default({}),
  amendmentReason: z.string().trim().min(5).max(1000).optional(),
});

const prescriptionSchema = z.object({
  instructions: z.string().trim().max(2000).default(''),
  items: z.array(z.object({
    medicationName: z.string().trim().min(2).max(255),
    strength: z.string().trim().max(120).default(''),
    dosage: z.string().trim().min(1).max(120),
    frequency: z.string().trim().min(1).max(120),
    duration: z.string().trim().min(1).max(120),
    route: z.string().trim().max(80).default(''),
    foodInstruction: z.enum(['before_food','after_food','with_food','any']).default('any'),
    instructions: z.string().trim().max(500).default(''),
  })).min(1).max(50),
});

const scheduleSchema = z.object({
  schedules: z.array(z.object({
    weekday: z.number().int().min(0).max(6),
    startTime: z.string().regex(/^\d{2}:\d{2}$/),
    endTime: z.string().regex(/^\d{2}:\d{2}$/),
    breakStart: z.string().regex(/^\d{2}:\d{2}$/).nullable().default(null),
    breakEnd: z.string().regex(/^\d{2}:\d{2}$/).nullable().default(null),
    slotMinutes: z.number().int().min(5).max(240),
    capacity: z.number().int().min(1).max(100).default(1),
    isActive: z.boolean().default(true),
  })).max(42),
});

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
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

async function resolvePrivateReportPath(storedPath, HttpError) {
  const notFound = () => new HttpError(404, 'Medical report file not found.');
  if (typeof storedPath !== 'string' || !storedPath.trim()) throw notFound();

  const privateDirectory = process.env.PRIVATE_UPLOADS_DIR
    ? path.resolve(process.env.PRIVATE_UPLOADS_DIR)
    : path.resolve(__dirname, 'private-uploads');
  let realDirectory;
  let realFile;
  try {
    realDirectory = await fs.promises.realpath(privateDirectory);
    const candidate = path.isAbsolute(storedPath)
      ? path.resolve(storedPath)
      : path.resolve(realDirectory, storedPath);
    realFile = await fs.promises.realpath(candidate);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw notFound();
    throw error;
  }

  const relativePath = path.relative(realDirectory, realFile);
  if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) {
    throw notFound();
  }
  const stats = await fs.promises.stat(realFile);
  if (!stats.isFile()) throw notFound();
  return realFile;
}

function createDoctorRouter({ pool, HttpError, getSessionUser, getUserRoles, getUserPermissions, requirePermission, writeAudit }) {
  const router = express.Router();
  const doctorLoginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    store: new MysqlRateLimitStore('doctor_login_ip', pool),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many doctor login attempts. Please wait and try again.' },
  });
  const doctorAccountLoginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    store: new MysqlRateLimitStore('doctor_login_account', pool),
    keyGenerator(req) {
      const identifier = String(req.body?.identifier || '').trim().toLowerCase();
      return `doctor:${hashToken(identifier || 'invalid-doctor-login')}`;
    },
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Username or password is incorrect. Please wait before trying again.' },
  });

  async function requireDoctor(req, res, next) {
    try {
      const user = await getSessionUser(req);
      const roles = await getUserRoles(user.id);
      if (!roles.includes('doctor')) throw new HttpError(403, 'A doctor account is required.');
      const [rows] = await pool.execute(
        `SELECT accounts.doctor_id AS doctorId, accounts.is_active AS accountActive,
                doctors.is_active AS doctorActive, doctors.name AS doctorName
         FROM doctor_user_accounts AS accounts
         JOIN doctors ON doctors.id = accounts.doctor_id
         WHERE accounts.user_id = ? LIMIT 1`,
        [user.id],
      );
      if (!rows.length || !canDoctorLogIn({
        hasDoctorRole: true,
        userActive: true,
        accountActive: Boolean(rows[0].accountActive),
        doctorActive: Boolean(rows[0].doctorActive),
      })) {
        throw new HttpError(403, 'This doctor account is inactive or is not linked to an active doctor profile.');
      }
      res.locals.apiUser = user;
      res.locals.apiRoles = roles;
      res.locals.apiPermissions = await getUserPermissions(user.id);
      res.locals.doctorId = rows[0].doctorId;
      res.locals.doctorName = rows[0].doctorName;
      next();
    } catch (error) {
      next(error);
    }
  }

  function doctorPermission(permission) {
    return (req, res, next) => {
      if (!res.locals.apiPermissions.includes(permission)) {
        next(new HttpError(403, 'You do not have permission for this action.'));
        return;
      }
      next();
    };
  }

  function requireAdministrator(permission) {
    const requireAccess = requirePermission(permission);
    return (req, res, next) => {
      requireAccess(req, res, (error) => {
        if (error) {
          next(error);
          return;
        }
        if (!res.locals.apiRoles.some((role) => ['super_admin', 'admin'].includes(role))) {
          next(new HttpError(403, 'Only an authorized Admin can manage doctor accounts.'));
          return;
        }
        next();
      });
    };
  }

  async function getAssignedAppointment(appointmentId, doctorId) {
    const [rows] = await pool.execute(
      `SELECT appointments.id, appointments.doctor_id AS doctorId,
              appointments.patient_id AS patientId, appointments.patient_name AS patientName,
              appointments.phone, appointments.reason, appointments.specialty,
              appointments.doctor_name AS doctorName,
              DATE_FORMAT(appointments.appointment_date, '%Y-%m-%d') AS date,
              appointments.appointment_time AS time, appointments.status,
              appointments.fee, appointments.location, appointments.created_at AS bookedAt
       FROM appointments
       WHERE appointments.id = ? AND appointments.doctor_id = ? LIMIT 1`,
      [appointmentId, doctorId],
    );
    if (!rows.length) throw new HttpError(404, 'Appointment not found for this doctor.');
    return rows[0];
  }

  async function assertPatientAssigned(patientId, doctorId) {
    const [rows] = await pool.execute(
      `SELECT id FROM appointments
       WHERE patient_id = ? AND doctor_id = ? LIMIT 1`,
      [patientId, doctorId],
    );
    if (!rows.length) throw new HttpError(403, 'This patient is not assigned to your care.');
  }

  router.post(
    '/auth/login',
    doctorLoginLimiter,
    doctorAccountLoginLimiter,
    progressiveLoginDelay,
    async (req, res, next) => {
    try {
      const parsed = z.object({
        identifier: z.string().trim().min(2).max(254),
        password: z.string().min(1).max(200),
      }).safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, 'Enter a valid username or email and password.');
      const identifier = parsed.data.identifier.toLowerCase();
      const [rows] = await pool.execute(
        `SELECT users.id, users.password_hash AS passwordHash,
                users.display_name AS displayName, users.is_active AS userActive,
                users.must_change_password AS mustChangePassword,
                accounts.doctor_id AS doctorId, accounts.is_active AS accountActive,
                doctors.is_active AS doctorActive, doctors.name AS doctorName
         FROM users
         JOIN doctor_user_accounts AS accounts ON accounts.user_id = users.id
         JOIN doctors ON doctors.id = accounts.doctor_id
         JOIN user_roles ON user_roles.user_id = users.id
         JOIN roles ON roles.id = user_roles.role_id AND roles.name = 'doctor' AND roles.is_active = TRUE
         WHERE (LOWER(users.username) = ? OR LOWER(users.email) = ?)
         LIMIT 1`,
        [identifier, identifier],
      );
      if (!rows.length || !(await bcrypt.compare(parsed.data.password, rows[0].passwordHash || ''))) {
        throw new HttpError(401, 'Username or password is incorrect.');
      }
      const account = rows[0];
      if (!canDoctorLogIn({
        hasDoctorRole: true,
        userActive: Boolean(account.userActive),
        accountActive: Boolean(account.accountActive),
        doctorActive: Boolean(account.doctorActive),
      })) throw new HttpError(403, 'This doctor account is inactive.');
      const token = crypto.randomBytes(32).toString('base64url');
      await pool.execute(
        `INSERT INTO user_sessions (
          id, user_id, token_hash, device_name, ip_address, user_agent, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 8 HOUR))`,
        [
          randomUUID(), account.id, hashToken(token), 'Doctor portal',
          (req.ip || '').slice(0, 45), (req.get('user-agent') || '').slice(0, 255),
        ],
      );
      await pool.execute('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = ?', [account.id]);
      const [roles] = await pool.execute(
        `SELECT roles.name FROM user_roles JOIN roles ON roles.id = user_roles.role_id
         WHERE user_roles.user_id = ? AND roles.is_active = TRUE`,
        [account.id],
      );
      const [permissions] = await pool.execute(
        `SELECT DISTINCT permissions.name FROM user_roles
         JOIN role_permissions ON role_permissions.role_id = user_roles.role_id
         JOIN permissions ON permissions.id = role_permissions.permission_id
         WHERE user_roles.user_id = ? AND permissions.is_active = TRUE`,
        [account.id],
      );
      res.json({
        token,
        doctor: { id: account.doctorId, name: account.doctorName },
        user: { id: account.id, displayName: account.displayName, mustChangePassword: Boolean(account.mustChangePassword) },
        roles: roles.map((row) => row.name),
        permissions: permissions.map((row) => row.name),
        },
      );
    } catch (error) {
      next(error);
    }
  });

  router.get('/auth/me', requireDoctor, (req, res) => {
    res.json({
      id: res.locals.apiUser.id,
      displayName: res.locals.apiUser.display_name,
      doctorId: res.locals.doctorId,
      doctorName: res.locals.doctorName,
      roles: res.locals.apiRoles,
      permissions: res.locals.apiPermissions,
      mustChangePassword: Boolean(res.locals.apiUser.must_change_password),
    });
  });

  router.patch('/auth/password', requireDoctor, async (req, res, next) => {
    try {
      const parsed = z.object({
        currentPassword: z.string().min(1).max(200),
        newPassword: z.string().min(14).max(200),
      }).safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, 'Enter your current password and a valid new password.');
      const { isValidAdminPassword } = require('./password-policy');
      if (!isValidAdminPassword(parsed.data.newPassword)) {
        throw new HttpError(400, 'New password must be at least 14 characters, include 3 character types, and fit within 72 UTF-8 bytes.');
      }
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(
          'SELECT password_hash AS passwordHash FROM users WHERE id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE',
          [res.locals.apiUser.id],
        );
        if (!(await bcrypt.compare(parsed.data.currentPassword, rows[0]?.passwordHash || ''))) {
          throw new HttpError(401, 'Current password is incorrect.');
        }
        await assertPasswordNotReused(
          connection,
          'user',
          res.locals.apiUser.id,
          parsed.data.newPassword,
          rows[0].passwordHash,
        );
        await assertPasswordNotCompromised(parsed.data.newPassword);
        await rememberPreviousPassword(
          connection,
          'user',
          res.locals.apiUser.id,
          rows[0].passwordHash,
        );
        const authorization = req.get('authorization') || '';
        const token = /^Bearer ([A-Za-z0-9_-]{40,})$/.exec(authorization)?.[1];
        await connection.execute(
          'UPDATE users SET password_hash = ?, must_change_password = FALSE WHERE id = ?',
          [await bcrypt.hash(parsed.data.newPassword, 12), res.locals.apiUser.id],
        );
        await connection.execute(
          `UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP()
           WHERE user_id = ? AND revoked_at IS NULL AND token_hash <> ?`,
          [res.locals.apiUser.id, hashToken(token)],
        );
        await writeAudit(
          connection,
          res.locals.apiUser.id,
          'user.password.change',
          'user',
          res.locals.apiUser.id,
          null,
          { mustChangePassword: false },
          req,
        );
        await connection.commit();
        notifyAdminSecurityEvent(
          pool,
          'portal_user',
          res.locals.apiUser.id,
          'Doctor account password changed',
          [`Time: ${new Date().toISOString()}`],
        );
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.post('/auth/logout', async (req, res, next) => {
    try {
      const token = /^Bearer ([A-Za-z0-9_-]{40,})$/.exec(req.get('authorization') || '')?.[1];
      if (token) {
        await pool.execute(
          `UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP()
           WHERE token_hash = ? AND revoked_at IS NULL`,
          [hashToken(token)],
        );
      }
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.post('/accounts', requireAdministrator('users.create'), async (req, res, next) => {
    try {
      const parsed = z.object({
        doctorId: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
        username: z.string().trim().min(3).max(80),
        email: z.string().trim().email().max(254).optional(),
        phone: z.string().trim().regex(/^\d{10,15}$/).optional(),
        displayName: z.string().trim().min(2).max(120),
        temporaryPassword: z.string().min(14).max(200),
      }).safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid doctor account.');
      const { isValidAdminPassword } = require('./password-policy');
      const temporaryPassword = parsed.data.temporaryPassword;
      if (!isValidAdminPassword(temporaryPassword)) throw new HttpError(400, 'Temporary password does not meet the clinic password policy.');
      await assertPasswordNotCompromised(temporaryPassword);
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [doctors] = await connection.execute('SELECT id FROM doctors WHERE id = ? LIMIT 1', [parsed.data.doctorId]);
        if (!doctors.length) throw new HttpError(404, 'Doctor profile not found.');
        const [existing] = await connection.execute('SELECT user_id FROM doctor_user_accounts WHERE doctor_id = ? LIMIT 1', [parsed.data.doctorId]);
        if (existing.length) throw new HttpError(409, 'A login account is already linked to this doctor.');
        const [doctorRoles] = await connection.execute("SELECT id FROM roles WHERE name = 'doctor' AND is_active = TRUE LIMIT 1");
        if (!doctorRoles.length) throw new HttpError(500, 'The doctor role is not configured. Run the database seed command.');
        const userId = randomUUID();
        await connection.execute(
          `INSERT INTO users (id, username, email, phone, password_hash, display_name, is_active, must_change_password)
           VALUES (?, ?, ?, ?, ?, ?, FALSE, TRUE)`,
          [
            userId, parsed.data.username, parsed.data.email || null, parsed.data.phone || null,
            await bcrypt.hash(temporaryPassword, 12), parsed.data.displayName,
          ],
        );
        await connection.execute('INSERT INTO user_roles (user_id, role_id, assigned_by) VALUES (?, ?, ?)', [
          userId, doctorRoles[0].id, res.locals.apiUser.id,
        ]);
        await connection.execute(
          `INSERT INTO doctor_user_accounts (doctor_id, user_id, is_active, created_by)
           VALUES (?, ?, FALSE, ?)`,
          [parsed.data.doctorId, userId, res.locals.apiUser.id],
        );
        await writeAudit(connection, res.locals.apiUser.id, 'doctor.account.create', 'doctor', parsed.data.doctorId, null, {
          userId, username: parsed.data.username,
        }, req);
        await connection.commit();
        res.status(201).json({ doctorId: parsed.data.doctorId, userId, temporaryPassword, isActive: false });
      } catch (error) {
        await connection.rollback();
        if (error.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'That username, email, phone, or doctor account is already in use.');
        throw error;
      } finally {
        connection.release();
      }
    } catch (error) {
      next(error);
    }
  });

  router.get('/accounts', requireAdministrator('users.view'), async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT doctors.id AS doctorId, doctors.name AS doctorName,
              doctors.specialty, doctors.is_active AS doctorActive,
              users.id AS userId, users.username, users.email,
              COALESCE(doctor_user_accounts.is_active AND users.is_active, FALSE) AS accountActive
       FROM doctors
       LEFT JOIN doctor_user_accounts ON doctor_user_accounts.doctor_id = doctors.id
       LEFT JOIN users ON users.id = doctor_user_accounts.user_id
       ORDER BY doctors.is_active DESC, doctors.name ASC`,
    );
    res.json(rows);
  });

  router.post('/accounts/:doctorId/reset-password', requireAdministrator('users.reset_password'), async (req, res, next) => {
    try {
      const parsed = z.object({
        temporaryPassword: z.string().min(14).max(200).optional(),
      }).safeParse(req.body || {});
      if (!parsed.success) throw new HttpError(400, 'Temporary password does not meet the clinic password policy.');
      const { isValidAdminPassword } = require('./password-policy');
      const temporaryPassword = parsed.data.temporaryPassword || `Tmp-${crypto.randomBytes(8).toString('base64url')}!9`;
      if (!isValidAdminPassword(temporaryPassword)) throw new HttpError(400, 'Temporary password does not meet the clinic password policy.');
      await assertPasswordNotCompromised(temporaryPassword);

      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(
          `SELECT doctor_user_accounts.user_id AS userId,
                  users.password_hash AS passwordHash
           FROM doctor_user_accounts
           JOIN users ON users.id = doctor_user_accounts.user_id
           WHERE doctor_user_accounts.doctor_id = ? LIMIT 1 FOR UPDATE`,
          [req.params.doctorId],
        );
        if (!rows.length) throw new HttpError(404, 'Doctor login account not found.');
        await assertPasswordNotReused(
          connection,
          'user',
          rows[0].userId,
          temporaryPassword,
          rows[0].passwordHash,
        );
        await rememberPreviousPassword(
          connection,
          'user',
          rows[0].userId,
          rows[0].passwordHash,
        );
        await connection.execute(
          'UPDATE users SET password_hash = ?, must_change_password = TRUE WHERE id = ?',
          [await bcrypt.hash(temporaryPassword, 12), rows[0].userId],
        );
        await connection.execute(
          'UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL',
          [rows[0].userId],
        );
        await writeAudit(connection, res.locals.apiUser.id, 'doctor.account.password_reset', 'doctor', req.params.doctorId, null, {
          userId: rows[0].userId,
        }, req);
        await connection.commit();
        res.json({ doctorId: req.params.doctorId, temporaryPassword, mustChangePassword: true });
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

  router.patch('/accounts/:doctorId/status', requireAdministrator('users.deactivate'), async (req, res, next) => {
    try {
      const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, 'isActive must be true or false.');
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(
          `SELECT accounts.user_id AS userId, accounts.is_active AS isActive,
                  doctors.is_active AS doctorActive
           FROM doctor_user_accounts AS accounts
           JOIN doctors ON doctors.id = accounts.doctor_id
           WHERE accounts.doctor_id = ? LIMIT 1 FOR UPDATE`,
          [req.params.doctorId],
        );
        if (!rows.length) throw new HttpError(404, 'Doctor login account not found.');
        if (parsed.data.isActive && !rows[0].doctorActive) throw new HttpError(409, 'Activate the doctor profile before enabling its login.');
        await connection.execute('UPDATE doctor_user_accounts SET is_active = ? WHERE doctor_id = ?', [parsed.data.isActive, req.params.doctorId]);
        await connection.execute('UPDATE users SET is_active = ?, archived_at = ? WHERE id = ?', [
          parsed.data.isActive, parsed.data.isActive ? null : new Date(), rows[0].userId,
        ]);
        if (!parsed.data.isActive) {
          await connection.execute('UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL', [rows[0].userId]);
        }
        await writeAudit(connection, res.locals.apiUser.id, 'doctor.account.status', 'doctor', req.params.doctorId, {
          isActive: Boolean(rows[0].isActive),
        }, { isActive: parsed.data.isActive }, req);
        await connection.commit();
        res.json({ doctorId: req.params.doctorId, isActive: parsed.data.isActive });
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

  router.get('/dashboard', requireDoctor, doctorPermission('appointments.view'), async (req, res) => {
    const today = dateInClinicTimezone();
    const doctorId = res.locals.doctorId;
    const [counts] = await pool.execute(
      `SELECT
         SUM(appointment_date = ? AND status IN ('pending','confirmed','checked_in')) AS todayAppointments,
         SUM(appointment_date >= ? AND status IN ('pending','confirmed','checked_in')) AS upcomingAppointments,
         SUM(appointment_date = ? AND status = 'cancelled') AS cancelledAppointments,
         SUM(appointment_date = ? AND status = 'checked_in') AS waitingPatients
       FROM appointments WHERE doctor_id = ?`,
      [today, today, today, today, doctorId],
    );
    const [consultations] = await pool.execute(
      `SELECT COUNT(*) AS completed
       FROM consultations WHERE doctor_id = ? AND status IN ('finalized','amended')`,
      [doctorId],
    );
    const [nextRows] = await pool.execute(
      `SELECT id, patient_name AS patientName, phone,
              DATE_FORMAT(appointment_date, '%Y-%m-%d') AS date,
              appointment_time AS time, status
       FROM appointments
       WHERE doctor_id = ? AND appointment_date >= ?
         AND status IN ('pending','confirmed','checked_in')
       ORDER BY appointment_date ASC, STR_TO_DATE(appointment_time, '%h:%i %p') ASC
       LIMIT 1`,
      [doctorId, today],
    );
    const [recentActivity] = await pool.execute(
      `SELECT id, patient_name AS patientName, status,
              DATE_FORMAT(appointment_date, '%Y-%m-%d') AS date,
              appointment_time AS time
       FROM appointments WHERE doctor_id = ?
       ORDER BY created_at DESC LIMIT 8`,
      [doctorId],
    );
    res.json({
      date: today,
      metrics: {
        todayAppointments: Number(counts[0].todayAppointments || 0),
        upcomingAppointments: Number(counts[0].upcomingAppointments || 0),
        completedConsultations: Number(consultations[0].completed || 0),
        waitingPatients: Number(counts[0].waitingPatients || 0),
        cancelledAppointments: Number(counts[0].cancelledAppointments || 0),
      },
      nextAppointment: nextRows[0] || null,
      recentActivity,
    });
  });

  router.get('/appointments', requireDoctor, doctorPermission('appointments.view'), async (req, res) => {
    const date = String(req.query.date || '').trim();
    const status = String(req.query.status || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 30)));
    if (date && !dateOnly.safeParse(date).success) throw new HttpError(400, 'Invalid appointment date.');
    const conditions = ['doctor_id = ?'];
    const values = [res.locals.doctorId];
    if (date) {
      conditions.push('appointment_date = ?');
      values.push(date);
    }
    if (status) {
      if (!['pending','confirmed','checked_in','visited','completed','cancelled','no_show'].includes(status)) {
        throw new HttpError(400, 'Invalid appointment status.');
      }
      conditions.push('status = ?');
      values.push(status);
    }
    const where = conditions.join(' AND ');
    const [counts] = await pool.execute(`SELECT COUNT(*) AS total FROM appointments WHERE ${where}`, values);
    const [appointments] = await pool.execute(
      `SELECT id, patient_id AS patientId, patient_name AS patientName, phone, reason,
              DATE_FORMAT(appointment_date, '%Y-%m-%d') AS date,
              appointment_time AS time, status, specialty, fee, location
       FROM appointments WHERE ${where}
       ORDER BY appointment_date DESC, STR_TO_DATE(appointment_time, '%h:%i %p') ASC
       LIMIT ? OFFSET ?`,
      [...values, pageSize, (page - 1) * pageSize],
    );
    res.json({ appointments, total: Number(counts[0].total), page, pageSize });
  });

  router.get('/appointments/:id', requireDoctor, doctorPermission('appointments.view'), async (req, res) => {
    const appointment = await getAssignedAppointment(req.params.id, res.locals.doctorId);
    let patient = null;
    if (appointment.patientId) {
      const [patients] = await pool.execute(
        `SELECT id, patient_code AS patientCode, full_name AS fullName, phone, email,
                date_of_birth AS dateOfBirth, gender, blood_group AS bloodGroup
         FROM patients WHERE id = ? LIMIT 1`,
        [appointment.patientId],
      );
      patient = patients[0] || null;
    }
    const [consultations] = await pool.execute(
      `SELECT id, status, diagnosis_summary AS diagnosis, finalized_at AS finalizedAt
       FROM consultations WHERE appointment_id = ? LIMIT 1`,
      [appointment.id],
    );
    const [statusHistory] = await pool.execute(
      `SELECT history.from_status AS fromStatus, history.to_status AS toStatus,
              history.reason, history.created_at AS changedAt,
              COALESCE(NULLIF(users.display_name, ''), users.username, 'Clinic user') AS changedBy
       FROM appointment_status_history AS history
       LEFT JOIN users ON users.id = history.changed_by
       WHERE history.appointment_id = ?
       ORDER BY history.created_at DESC
       LIMIT 50`,
      [appointment.id],
    );
    res.json({
      ...appointment,
      patient,
      consultation: consultations[0] || null,
      statusHistory,
    });
  });

  router.patch('/appointments/:id/status', requireDoctor, doctorPermission('appointments.edit'), async (req, res, next) => {
    try {
      const parsed = z.object({ status: z.enum(['checked_in','visited','completed']) }).safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, 'Doctors may mark an appointment checked in, visited, or completed.');
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(
          'SELECT id, status FROM appointments WHERE id = ? AND doctor_id = ? LIMIT 1 FOR UPDATE',
          [req.params.id, res.locals.doctorId],
        );
        if (!rows.length) throw new HttpError(404, 'Appointment not found for this doctor.');
        const before = rows[0].status;
        const after = parsed.data.status;
        const allowed = after === 'checked_in'
          ? ['pending','confirmed'].includes(before)
          : after === 'visited'
            ? ['checked_in','confirmed'].includes(before)
            : ['visited','checked_in'].includes(before);
        if (!allowed) throw new HttpError(409, `Cannot change appointment from ${before} to ${after}.`);
        await connection.execute('UPDATE appointments SET status = ? WHERE id = ?', [after, req.params.id]);
        await connection.execute(
          `INSERT INTO appointment_status_history (id, appointment_id, from_status, to_status, changed_by, reason)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [randomUUID(), req.params.id, before, after, res.locals.apiUser.id, 'Doctor portal'],
        );
        if (after === 'checked_in') {
          const [[queue]] = await connection.execute(
            `SELECT COALESCE(MAX(sequence_number), 0) + 1 AS nextSequence
             FROM appointment_queue WHERE queue_date = (
               SELECT appointment_date FROM appointments WHERE id = ?
             )`,
            [req.params.id],
          );
          const [[dateRow]] = await connection.execute('SELECT appointment_date AS date FROM appointments WHERE id = ?', [req.params.id]);
          const token = `T-${String(Number(queue.nextSequence)).padStart(3, '0')}`;
          await connection.execute(
            `INSERT IGNORE INTO appointment_queue (id, appointment_id, token, queue_date, sequence_number, status)
             VALUES (?, ?, ?, ?, ?, 'waiting')`,
            [randomUUID(), req.params.id, token, dateRow.date, Number(queue.nextSequence)],
          );
        }
        if (after === 'completed') {
          await connection.execute(
            `UPDATE appointment_queue SET status = 'completed', completed_at = UTC_TIMESTAMP()
             WHERE appointment_id = ?`,
            [req.params.id],
          );
        }
        await writeAudit(connection, res.locals.apiUser.id, 'doctor.appointment.status', 'appointment', req.params.id, {
          status: before,
        }, { status: after }, req);
        await connection.commit();
        res.json({ id: req.params.id, status: after });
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

  router.get('/patients', requireDoctor, doctorPermission('patients.view'), async (req, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 30)));
    const doctorId = res.locals.doctorId;
    const [counts] = await pool.execute(
      `SELECT COUNT(DISTINCT appointments.patient_id) AS total
       FROM appointments
       JOIN patients ON patients.id = appointments.patient_id AND patients.is_active = TRUE
       WHERE appointments.doctor_id = ? AND appointments.patient_id IS NOT NULL`,
      [doctorId],
    );
    const [patients] = await pool.execute(
      `SELECT patients.id AS patientId, patients.patient_code AS patientCode,
              patients.full_name AS fullName, patients.phone,
              summary.appointmentCount, summary.visitedCount,
              DATE_FORMAT(summary.lastAppointmentDate, '%Y-%m-%d') AS lastAppointmentDate,
              (
                SELECT latest.status
                FROM appointments AS latest
                WHERE latest.patient_id = summary.patientId AND latest.doctor_id = ?
                ORDER BY latest.appointment_date DESC, latest.created_at DESC
                LIMIT 1
              ) AS lastAppointmentStatus
       FROM patients
       JOIN (
         SELECT patient_id AS patientId, COUNT(*) AS appointmentCount,
                SUM(status IN ('visited','completed')) AS visitedCount,
                MAX(appointment_date) AS lastAppointmentDate
         FROM appointments
         WHERE doctor_id = ? AND patient_id IS NOT NULL
         GROUP BY patient_id
       ) AS summary ON summary.patientId = patients.id
       WHERE patients.is_active = TRUE
       ORDER BY summary.lastAppointmentDate DESC, patients.full_name ASC
       LIMIT ? OFFSET ?`,
      [doctorId, doctorId, pageSize, (page - 1) * pageSize],
    );
    res.json({
      patients: patients.map((patient) => ({
        ...patient,
        appointmentCount: Number(patient.appointmentCount || 0),
        visitedCount: Number(patient.visitedCount || 0),
      })),
      total: Number(counts[0].total),
      page,
      pageSize,
    });
  });

  router.get('/patients/:patientId/records', requireDoctor, doctorPermission('patients.view'), async (req, res) => {
    await assertPatientAssigned(req.params.patientId, res.locals.doctorId);
    const [patients] = await pool.execute(
      `SELECT id, patient_code AS patientCode, full_name AS fullName, phone, email,
              DATE_FORMAT(date_of_birth, '%Y-%m-%d') AS dateOfBirth, gender,
              blood_group AS bloodGroup, address, emergency_contact AS emergencyContact
       FROM patients WHERE id = ? AND is_active = TRUE LIMIT 1`,
      [req.params.patientId],
    );
    if (!patients.length) throw new HttpError(404, 'Patient not found.');
    const [allergies] = await pool.execute(
      `SELECT id, allergen, reaction, severity, is_active AS isActive
       FROM allergies WHERE patient_id = ? ORDER BY is_active DESC, created_at DESC`,
      [req.params.patientId],
    );
    const [medications] = await pool.execute(
      `SELECT id, medication_name AS medicationName, dosage, frequency, route,
              start_date AS startDate, end_date AS endDate, is_active AS isActive, notes
       FROM patient_medications WHERE patient_id = ? ORDER BY is_active DESC, created_at DESC`,
      [req.params.patientId],
    );
    const [history] = await pool.execute(
      `SELECT chronic_conditions AS chronicConditions, past_surgeries AS pastSurgeries,
              hospitalizations, family_history AS familyHistory, social_history AS socialHistory,
              current_summary AS currentSummary, patient_medical_history.updated_at AS updatedAt,
              COALESCE(NULLIF(users.display_name, ''), users.username, 'Clinic user') AS updatedBy
       FROM patient_medical_history
       LEFT JOIN users ON users.id = patient_medical_history.updated_by
       WHERE patient_medical_history.patient_id = ? LIMIT 1`,
      [req.params.patientId],
    );
    const [medicalHistoryHistoryRows] = await pool.execute(
      `SELECT history.change_type AS changeType, history.snapshot,
              history.created_at AS changedAt,
              COALESCE(NULLIF(users.display_name, ''), users.username, 'Clinic user') AS changedBy
       FROM patient_medical_history_history AS history
       LEFT JOIN users ON users.id = history.changed_by
       WHERE history.patient_id = ?
       ORDER BY history.created_at DESC
       LIMIT 50`,
      [req.params.patientId],
    );
    const medicalHistoryHistory = medicalHistoryHistoryRows.map((row) => ({
      ...row,
      snapshot: typeof row.snapshot === 'string' ? JSON.parse(row.snapshot) : row.snapshot,
    }));
    const [medicationHistoryRows] = await pool.execute(
      `SELECT history.medication_id AS medicationId, history.change_type AS changeType,
              history.snapshot, history.created_at AS changedAt,
              COALESCE(NULLIF(users.display_name, ''), users.username, 'Clinic user') AS changedBy
       FROM patient_medication_history AS history
       LEFT JOIN users ON users.id = history.changed_by
       WHERE history.patient_id = ?
       ORDER BY history.created_at DESC
       LIMIT 100`,
      [req.params.patientId],
    );
    const medicationHistory = medicationHistoryRows.map((row) => ({
      ...row,
      snapshot: typeof row.snapshot === 'string' ? JSON.parse(row.snapshot) : row.snapshot,
    }));
    const [consultationRows] = await pool.execute(
      `SELECT consultations.id, consultations.chief_complaint AS symptoms,
              consultations.diagnosis_summary AS diagnosis,
              consultations.clinical_notes AS notes,
              consultations.treatment_plan AS treatmentPlan,
              consultations.vitals_json AS vitals,
              DATE_FORMAT(consultations.follow_up_date, '%Y-%m-%d') AS followUpDate,
              consultations.status, consultations.finalized_at AS finalizedAt,
              appointments.appointment_date AS date, appointments.appointment_time AS time
       FROM consultations JOIN appointments ON appointments.id = consultations.appointment_id
       WHERE consultations.patient_id = ? AND consultations.doctor_id = ?
       ORDER BY consultations.created_at DESC LIMIT 50`,
      [req.params.patientId, res.locals.doctorId],
    );
    const consultations = consultationRows.map((consultation) => ({
      ...consultation,
      vitals: typeof consultation.vitals === 'string' ? JSON.parse(consultation.vitals) : consultation.vitals,
    }));
    const [consultationAmendmentRows] = await pool.execute(
      `SELECT amendments.consultation_id AS consultationId,
              amendments.reason, amendments.previous_snapshot AS previousSnapshot,
              amendments.new_snapshot AS newSnapshot, amendments.created_at AS changedAt,
              COALESCE(NULLIF(users.display_name, ''), users.username, 'Clinic user') AS changedBy
       FROM consultation_amendments AS amendments
       JOIN consultations ON consultations.id = amendments.consultation_id
       LEFT JOIN users ON users.id = amendments.amended_by
       WHERE consultations.patient_id = ? AND consultations.doctor_id = ?
       ORDER BY amendments.created_at DESC
       LIMIT 50`,
      [req.params.patientId, res.locals.doctorId],
    );
    const consultationAmendments = consultationAmendmentRows.map((row) => ({
      ...row,
      previousSnapshot: typeof row.previousSnapshot === 'string' ? JSON.parse(row.previousSnapshot) : row.previousSnapshot,
      newSnapshot: typeof row.newSnapshot === 'string' ? JSON.parse(row.newSnapshot) : row.newSnapshot,
    }));
    const [visits] = await pool.execute(
      `SELECT id, DATE_FORMAT(appointment_date, '%Y-%m-%d') AS date,
              appointment_time AS time, status, reason,
              created_at AS bookedAt
       FROM appointments
       WHERE patient_id = ? AND doctor_id = ?
       ORDER BY appointment_date DESC, created_at DESC
       LIMIT 100`,
      [req.params.patientId, res.locals.doctorId],
    );
    const [prescriptions] = await pool.execute(
      `SELECT id, consultation_id AS consultationId, version, status, instructions,
              created_at AS createdAt
       FROM prescriptions WHERE patient_id = ? AND doctor_id = ?
       ORDER BY created_at DESC LIMIT 50`,
      [req.params.patientId, res.locals.doctorId],
    );
    const [labReports] = await pool.execute(
      `SELECT id, status, created_at AS createdAt,
              private_file_path IS NOT NULL AS hasFile
       FROM lab_reports
       WHERE patient_id = ? AND status IN ('final','amended')
       ORDER BY created_at DESC LIMIT 50`,
      [req.params.patientId],
    );
    const [medicalRecords] = await pool.execute(
      `SELECT id, record_type AS recordType, title, summary,
              created_at AS createdAt, private_file_path IS NOT NULL AS hasFile
       FROM medical_records WHERE patient_id = ?
       ORDER BY created_at DESC LIMIT 50`,
      [req.params.patientId],
    );
    const medicalReports = [
      ...medicalRecords.map((record) => ({ ...record, source: 'medical_record' })),
      ...labReports.map((report) => ({
        ...report,
        recordType: 'lab_report',
        title: 'Laboratory report',
        source: 'lab_report',
      })),
    ].sort((first, second) => new Date(second.createdAt) - new Date(first.createdAt)).slice(0, 100);
    res.json({
      patient: patients[0],
      allergies,
      medications,
      medicalHistory: history[0] || null,
      medicalHistoryHistory,
      medicationHistory,
      visits,
      consultationAmendments,
      previousConsultations: consultations,
      prescriptions,
      medicalReports,
    });
  });

  router.get('/patients/:patientId/records/:recordId/file', requireDoctor, doctorPermission('patients.view'), async (req, res, next) => {
    try {
      await assertPatientAssigned(req.params.patientId, res.locals.doctorId);
      const [medicalRecords] = await pool.execute(
        'SELECT private_file_path AS filePath FROM medical_records WHERE id = ? AND patient_id = ? LIMIT 1',
        [req.params.recordId, req.params.patientId],
      );
      let storedPath = medicalRecords[0]?.filePath;
      if (!storedPath) {
        const [labReports] = await pool.execute(
          `SELECT private_file_path AS filePath FROM lab_reports
           WHERE id = ? AND patient_id = ? AND status IN ('final','amended') LIMIT 1`,
          [req.params.recordId, req.params.patientId],
        );
        storedPath = labReports[0]?.filePath;
      }
      const filePath = await resolvePrivateReportPath(storedPath, HttpError);
      await writeAudit(
        pool,
        res.locals.apiUser.id,
        'doctor.medical_report.accessed',
        'medical_record',
        req.params.recordId,
        null,
        { authorized: true },
        req,
      );
      res.set('Cache-Control', 'private, no-store');
      res.set('X-Content-Type-Options', 'nosniff');
      res.download(filePath, path.basename(filePath), (error) => {
        if (!error) return;
        if (res.headersSent) {
          next(error);
          return;
        }
        next(new HttpError(404, 'Medical report file not found.'));
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/schedules', requireDoctor, doctorPermission('schedules.view'), async (req, res) => {
    const [schedules] = await pool.execute(
      `SELECT id, weekday, TIME_FORMAT(start_time, '%H:%i') AS startTime,
              TIME_FORMAT(end_time, '%H:%i') AS endTime,
              TIME_FORMAT(break_start, '%H:%i') AS breakStart,
              TIME_FORMAT(break_end, '%H:%i') AS breakEnd,
              slot_minutes AS slotMinutes, capacity, is_active AS isActive
       FROM doctor_schedules WHERE doctor_id = ? ORDER BY weekday, start_time`,
      [res.locals.doctorId],
    );
    res.json(schedules);
  });

  router.put('/schedules', requireDoctor, doctorPermission('schedules.manage'), async (req, res, next) => {
    try {
      const parsed = scheduleSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid doctor schedule.');
      const schedules = parsed.data.schedules;
      const conflictsByDay = new Map();
      for (const schedule of schedules) {
        const start = Number(schedule.startTime.slice(0, 2)) * 60 + Number(schedule.startTime.slice(3));
        const end = Number(schedule.endTime.slice(0, 2)) * 60 + Number(schedule.endTime.slice(3));
        const breakStart = schedule.breakStart ? Number(schedule.breakStart.slice(0, 2)) * 60 + Number(schedule.breakStart.slice(3)) : null;
        const breakEnd = schedule.breakEnd ? Number(schedule.breakEnd.slice(0, 2)) * 60 + Number(schedule.breakEnd.slice(3)) : null;
        if (start >= end || ((breakStart === null) !== (breakEnd === null)) ||
            (breakStart !== null && (breakStart < start || breakEnd > end || breakStart >= breakEnd))) {
          throw new HttpError(400, 'Schedule end and break times must fit within the availability window.');
        }
        const dayEntries = conflictsByDay.get(schedule.weekday) || [];
        if (dayEntries.some((entry) => start < entry.end && end > entry.start)) {
          throw new HttpError(409, 'Availability windows on the same weekday cannot overlap.');
        }
        dayEntries.push({ start, end });
        conflictsByDay.set(schedule.weekday, dayEntries);
      }
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        await connection.execute('SELECT id FROM doctors WHERE id = ? LIMIT 1 FOR UPDATE', [res.locals.doctorId]);
        const [appointments] = await connection.execute(
          `SELECT DATE_FORMAT(appointment_date, '%Y-%m-%d') AS date, appointment_time AS time
           FROM appointments
           WHERE doctor_id = ? AND appointment_date >= UTC_DATE()
             AND status IN ('pending','confirmed','checked_in')
           FOR UPDATE`,
          [res.locals.doctorId],
        );
        const impacted = scheduleConflictsWithAppointments(schedules, appointments);
        if (impacted.length) {
          throw new HttpError(409, `${impacted.length} existing appointment(s) would fall outside this schedule. Keep the existing appointments covered or reschedule them first.`);
        }
        await connection.execute('DELETE FROM doctor_schedules WHERE doctor_id = ?', [res.locals.doctorId]);
        for (const schedule of schedules) {
          await connection.execute(
            `INSERT INTO doctor_schedules (
              id, doctor_id, weekday, start_time, end_time, slot_minutes,
              break_start, break_end, capacity, is_active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              randomUUID(), res.locals.doctorId, schedule.weekday, schedule.startTime,
              schedule.endTime, schedule.slotMinutes, schedule.breakStart, schedule.breakEnd,
              schedule.capacity, schedule.isActive,
            ],
          );
        }
        await writeAudit(connection, res.locals.apiUser.id, 'doctor.schedule.update', 'doctor', res.locals.doctorId, null, {
          scheduleCount: schedules.length,
        }, req);
        await connection.commit();
        res.json({ schedules });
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

  router.get('/leaves', requireDoctor, doctorPermission('leaves.view'), async (req, res) => {
    const [leaves] = await pool.execute(
      `SELECT id, DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate,
              DATE_FORMAT(end_date, '%Y-%m-%d') AS endDate, reason, status,
              created_at AS createdAt
       FROM doctor_leaves WHERE doctor_id = ? ORDER BY start_date DESC`,
      [res.locals.doctorId],
    );
    res.json(leaves);
  });

  router.post('/leaves', requireDoctor, doctorPermission('leaves.view'), async (req, res, next) => {
    try {
      const parsed = z.object({
        startDate: dateOnly,
        endDate: dateOnly,
        reason: z.string().trim().min(2).max(255),
      }).safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid leave request.');
      if (parsed.data.startDate > parsed.data.endDate) throw new HttpError(400, 'Leave end date cannot be before its start date.');
      const [overlaps] = await pool.execute(
        `SELECT id FROM doctor_leaves
         WHERE doctor_id = ? AND status IN ('pending','approved')
           AND start_date <= ? AND end_date >= ? LIMIT 1`,
        [res.locals.doctorId, parsed.data.endDate, parsed.data.startDate],
      );
      if (overlaps.length) throw new HttpError(409, 'A pending or approved leave request already overlaps these dates.');
      const id = randomUUID();
      await pool.execute(
        `INSERT INTO doctor_leaves (id, doctor_id, start_date, end_date, reason, status)
         VALUES (?, ?, ?, ?, ?, 'pending')`,
        [id, res.locals.doctorId, parsed.data.startDate, parsed.data.endDate, parsed.data.reason],
      );
      res.status(201).json({ id, ...parsed.data, status: 'pending' });
    } catch (error) {
      next(error);
    }
  });

  router.get('/leave-requests', requireAdministrator('leaves.manage'), async (req, res) => {
    const status = String(req.query.status || 'pending');
    if (!['pending','approved','rejected','cancelled','all'].includes(status)) throw new HttpError(400, 'Invalid leave status.');
    const conditions = status === 'all' ? '' : 'WHERE doctor_leaves.status = ?';
    const params = status === 'all' ? [] : [status];
    const [rows] = await pool.execute(
      `SELECT doctor_leaves.id, doctor_leaves.doctor_id AS doctorId, doctors.name AS doctorName,
              DATE_FORMAT(doctor_leaves.start_date, '%Y-%m-%d') AS startDate,
              DATE_FORMAT(doctor_leaves.end_date, '%Y-%m-%d') AS endDate,
              doctor_leaves.reason, doctor_leaves.status, doctor_leaves.created_at AS createdAt
       FROM doctor_leaves JOIN doctors ON doctors.id = doctor_leaves.doctor_id
       ${conditions} ORDER BY doctor_leaves.created_at DESC`,
      params,
    );
    res.json(rows);
  });

  router.patch('/leave-requests/:id/status', requireAdministrator('leaves.manage'), async (req, res, next) => {
    try {
      const parsed = z.object({ status: z.enum(['approved','rejected']) }).safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, 'Leave status must be approved or rejected.');
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [leaveHeads] = await connection.execute(
          'SELECT doctor_id AS doctorId FROM doctor_leaves WHERE id = ? LIMIT 1',
          [req.params.id],
        );
        if (!leaveHeads.length) throw new HttpError(404, 'Leave request not found.');
        await connection.execute('SELECT id FROM doctors WHERE id = ? LIMIT 1 FOR UPDATE', [leaveHeads[0].doctorId]);
        const [rows] = await connection.execute(
          'SELECT id, doctor_id AS doctorId, status FROM doctor_leaves WHERE id = ? LIMIT 1 FOR UPDATE',
          [req.params.id],
        );
        if (!rows.length) throw new HttpError(404, 'Leave request not found.');
        if (rows[0].status !== 'pending') throw new HttpError(409, 'Only pending leave requests can be reviewed.');
        const [affected] = await connection.execute(
          `SELECT COUNT(*) AS total FROM appointments
           WHERE doctor_id = ? AND appointment_date BETWEEN
             (SELECT start_date FROM doctor_leaves WHERE id = ?) AND
             (SELECT end_date FROM doctor_leaves WHERE id = ?)
             AND status IN ('pending','confirmed','checked_in')`,
          [rows[0].doctorId, req.params.id, req.params.id],
        );
        await connection.execute(
          'UPDATE doctor_leaves SET status = ?, approved_by = ? WHERE id = ?',
          [parsed.data.status, res.locals.apiUser.id, req.params.id],
        );
        await writeAudit(connection, res.locals.apiUser.id, 'doctor.leave.review', 'doctor_leave', req.params.id, {
          status: 'pending',
        }, {
          status: parsed.data.status,
          affectedAppointments: Number(affected[0].total),
        }, req);
        await connection.commit();
        res.json({
          id: req.params.id,
          status: parsed.data.status,
          existingAppointmentsAffected: Number(affected[0].total),
        });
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

  router.post('/appointments/:appointmentId/consultations', requireDoctor, doctorPermission('consultations.create'), async (req, res, next) => {
    try {
      const parsed = consultationSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid consultation details.');
      const appointment = await getAssignedAppointment(req.params.appointmentId, res.locals.doctorId);
      if (!appointment.patientId) throw new HttpError(409, 'A patient profile must be linked before creating a clinical consultation.');
      const [existing] = await pool.execute('SELECT id FROM consultations WHERE appointment_id = ? LIMIT 1', [appointment.id]);
      if (existing.length) throw new HttpError(409, 'A consultation already exists for this appointment.');
      const id = randomUUID();
      const vitals = clinicalVitalsWithBmi(parsed.data.vitals);
      await pool.execute(
        `INSERT INTO consultations (
          id, appointment_id, patient_id, doctor_id, chief_complaint, diagnosis_summary,
          clinical_notes, vitals_json, symptoms, treatment_plan, follow_up_date,
          status, created_by, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
        [
          id, appointment.id, appointment.patientId, res.locals.doctorId,
          parsed.data.symptoms, parsed.data.diagnosis, parsed.data.notes,
          JSON.stringify(vitals), parsed.data.symptoms, parsed.data.treatmentPlan,
          parsed.data.followUpDate || null, res.locals.apiUser.id, res.locals.apiUser.id,
        ],
      );
      res.status(201).json({ id, appointmentId: appointment.id, patientId: appointment.patientId, ...parsed.data, vitals, status: 'draft' });
    } catch (error) {
      next(error);
    }
  });

  router.get('/appointments/:appointmentId/consultations', requireDoctor, doctorPermission('consultations.view'), async (req, res) => {
    const appointment = await getAssignedAppointment(req.params.appointmentId, res.locals.doctorId);
    const [rows] = await pool.execute(
      `SELECT id, chief_complaint AS symptoms, diagnosis_summary AS diagnosis,
              clinical_notes AS notes, vitals_json AS vitals,
              treatment_plan AS treatmentPlan,
              DATE_FORMAT(follow_up_date, '%Y-%m-%d') AS followUpDate, status
       FROM consultations WHERE appointment_id = ? AND doctor_id = ? LIMIT 1`,
      [appointment.id, res.locals.doctorId],
    );
    if (!rows.length) {
      res.json(null);
      return;
    }
    const consultation = rows[0];
    if (typeof consultation.vitals === 'string') consultation.vitals = JSON.parse(consultation.vitals);
    res.json(consultation);
  });

  router.put('/consultations/:id', requireDoctor, doctorPermission('consultations.edit'), async (req, res, next) => {
    try {
      const parsed = consultationSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid consultation details.');
      const vitals = clinicalVitalsWithBmi(parsed.data.vitals);
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(
          `SELECT id, appointment_id AS appointmentId, chief_complaint AS symptoms,
                  diagnosis_summary AS diagnosis, clinical_notes AS notes,
                  vitals_json AS vitals, symptoms AS symptomsDetail,
                  treatment_plan AS treatmentPlan, follow_up_date AS followUpDate,
                  status
           FROM consultations WHERE id = ? AND doctor_id = ? LIMIT 1 FOR UPDATE`,
          [req.params.id, res.locals.doctorId],
        );
        if (!rows.length) throw new HttpError(404, 'Consultation not found for this doctor.');
        const current = rows[0];
        const nextState = {
          symptoms: parsed.data.symptoms,
          diagnosis: parsed.data.diagnosis,
          notes: parsed.data.notes,
          treatmentPlan: parsed.data.treatmentPlan,
          followUpDate: parsed.data.followUpDate || null,
          vitals,
        };
        if (['finalized','amended'].includes(current.status)) {
          if (!parsed.data.amendmentReason) throw new HttpError(409, 'A finalized consultation requires an amendment reason.');
          await connection.execute(
            `INSERT INTO consultation_amendments (
              id, consultation_id, amended_by, reason, previous_snapshot, new_snapshot
            ) VALUES (?, ?, ?, ?, ?, ?)`,
            [
              randomUUID(), req.params.id, res.locals.apiUser.id, parsed.data.amendmentReason,
              JSON.stringify({
                symptoms: current.symptomsDetail || current.symptoms,
                diagnosis: current.diagnosis,
                notes: current.notes,
                treatmentPlan: current.treatmentPlan,
                followUpDate: current.followUpDate,
                vitals: typeof current.vitals === 'string' ? JSON.parse(current.vitals) : current.vitals,
              }),
              JSON.stringify(nextState),
            ],
          );
        }
        await connection.execute(
          `UPDATE consultations SET chief_complaint = ?, diagnosis_summary = ?, clinical_notes = ?,
             vitals_json = ?, symptoms = ?, treatment_plan = ?, follow_up_date = ?,
             status = IF(status = 'draft', 'draft', 'amended'), updated_by = ?
           WHERE id = ?`,
          [
            nextState.symptoms, nextState.diagnosis, nextState.notes,
            JSON.stringify(nextState.vitals), nextState.symptoms, nextState.treatmentPlan,
            nextState.followUpDate, res.locals.apiUser.id, req.params.id,
          ],
        );
        await writeAudit(connection, res.locals.apiUser.id, 'consultation.update', 'consultation', req.params.id, {
          status: current.status,
        }, { status: ['finalized','amended'].includes(current.status) ? 'amended' : 'draft' }, req);
        await connection.commit();
        res.json({ id: req.params.id, ...nextState, status: ['finalized','amended'].includes(current.status) ? 'amended' : 'draft' });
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

  router.post('/consultations/:id/finalize', requireDoctor, doctorPermission('consultations.complete'), async (req, res, next) => {
    try {
      const [rows] = await pool.execute(
        'SELECT id, status FROM consultations WHERE id = ? AND doctor_id = ? LIMIT 1',
        [req.params.id, res.locals.doctorId],
      );
      if (!rows.length) throw new HttpError(404, 'Consultation not found for this doctor.');
      if (!canFinalizeConsultation(rows[0].status)) throw new HttpError(409, 'Only a draft consultation can be finalized.');
      await pool.execute(
        `UPDATE consultations SET status = 'finalized', finalized_at = UTC_TIMESTAMP(),
         completed_at = UTC_TIMESTAMP(), updated_by = ? WHERE id = ?`,
        [res.locals.apiUser.id, req.params.id],
      );
      res.json({ id: req.params.id, status: 'finalized' });
    } catch (error) {
      next(error);
    }
  });

  router.post('/consultations/:id/prescriptions', requireDoctor, doctorPermission('prescriptions.create'), async (req, res, next) => {
    try {
      const parsed = prescriptionSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid prescription.');
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [consultations] = await connection.execute(
          `SELECT id, patient_id AS patientId, status FROM consultations
           WHERE id = ? AND doctor_id = ? LIMIT 1 FOR UPDATE`,
          [req.params.id, res.locals.doctorId],
        );
        if (!consultations.length) throw new HttpError(404, 'Consultation not found for this doctor.');
        if (!['finalized','amended'].includes(consultations[0].status)) throw new HttpError(409, 'Finalize the consultation before issuing a prescription.');
        const [existing] = await connection.execute('SELECT id FROM prescriptions WHERE consultation_id = ? LIMIT 1', [req.params.id]);
        if (existing.length) throw new HttpError(409, 'A prescription already exists. Use the amendment action to make changes.');
        const prescriptionId = randomUUID();
        await connection.execute(
          `INSERT INTO prescriptions (
            id, consultation_id, patient_id, doctor_id, version, status, instructions,
            finalized_at, created_by
          ) VALUES (?, ?, ?, ?, 1, 'finalized', ?, UTC_TIMESTAMP(), ?)`,
          [
            prescriptionId, req.params.id, consultations[0].patientId,
            res.locals.doctorId, parsed.data.instructions, res.locals.apiUser.id,
          ],
        );
        for (const item of parsed.data.items) {
          await connection.execute(
            `INSERT INTO prescription_items (
              id, prescription_id, medication_name, strength, dosage, frequency,
              duration, route, food_instruction, instructions
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              randomUUID(), prescriptionId, item.medicationName, item.strength,
              item.dosage, item.frequency, item.duration, item.route,
              item.foodInstruction, item.instructions,
            ],
          );
        }
        await writeAudit(connection, res.locals.apiUser.id, 'prescription.create', 'prescription', prescriptionId, null, {
          consultationId: req.params.id, version: 1,
        }, req);
        await connection.commit();
        res.status(201).json({ id: prescriptionId, consultationId: req.params.id, version: 1, status: 'finalized', ...parsed.data });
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

  router.put('/prescriptions/:id', requireDoctor, doctorPermission('prescriptions.amend'), async (req, res, next) => {
    try {
      const parsed = z.object({
        ...prescriptionSchema.shape,
        reason: z.string().trim().min(5).max(1000),
      }).safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'An amendment reason and valid prescription are required.');
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [rows] = await connection.execute(
          `SELECT id, consultation_id AS consultationId, patient_id AS patientId,
                  doctor_id AS doctorId, version, status, instructions
           FROM prescriptions WHERE id = ? AND doctor_id = ? LIMIT 1 FOR UPDATE`,
          [req.params.id, res.locals.doctorId],
        );
        if (!rows.length) throw new HttpError(404, 'Prescription not found for this doctor.');
        if (!canAmendPrescription(rows[0].status)) throw new HttpError(409, 'Only finalized prescriptions can be amended.');
        const [oldItems] = await connection.execute(
          `SELECT medication_name AS medicationName, strength, dosage, frequency,
                  duration, route, food_instruction AS foodInstruction, instructions
           FROM prescription_items WHERE prescription_id = ?`,
          [req.params.id],
        );
        const previousSnapshot = snapshotPrescription(rows[0], oldItems);
        const nextSnapshot = snapshotPrescription(parsed.data, parsed.data.items);
        const nextId = randomUUID();
        const nextVersion = nextPrescriptionVersion(rows[0].version);
        await connection.execute(
          `INSERT INTO prescriptions (
            id, consultation_id, patient_id, doctor_id, version, status, instructions,
            amended_at, amendment_reason, created_by
          ) VALUES (?, ?, ?, ?, ?, 'amended', ?, UTC_TIMESTAMP(), ?, ?)`,
          [
            nextId, rows[0].consultationId, rows[0].patientId, res.locals.doctorId,
            nextVersion, parsed.data.instructions, parsed.data.reason, res.locals.apiUser.id,
          ],
        );
        for (const item of parsed.data.items) {
          await connection.execute(
            `INSERT INTO prescription_items (
              id, prescription_id, medication_name, strength, dosage, frequency,
              duration, route, food_instruction, instructions
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              randomUUID(), nextId, item.medicationName, item.strength, item.dosage,
              item.frequency, item.duration, item.route, item.foodInstruction, item.instructions,
            ],
          );
        }
        await connection.execute(
          `INSERT INTO prescription_amendments (
            id, prescription_id, amended_by, reason, previous_snapshot, new_snapshot
          ) VALUES (?, ?, ?, ?, ?, ?)`,
          [
            randomUUID(), nextId, res.locals.apiUser.id, parsed.data.reason,
            JSON.stringify(previousSnapshot), JSON.stringify(nextSnapshot),
          ],
        );
        await writeAudit(connection, res.locals.apiUser.id, 'prescription.amend', 'prescription', nextId, previousSnapshot, nextSnapshot, req);
        await connection.commit();
        res.status(201).json({ id: nextId, consultationId: rows[0].consultationId, version: nextVersion, status: 'amended', reason: parsed.data.reason, ...nextSnapshot });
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

  router.get('/consultations/:id/prescriptions', requireDoctor, doctorPermission('prescriptions.view'), async (req, res) => {
    const [consultations] = await pool.execute(
      'SELECT id FROM consultations WHERE id = ? AND doctor_id = ? LIMIT 1',
      [req.params.id, res.locals.doctorId],
    );
    if (!consultations.length) throw new HttpError(404, 'Consultation not found for this doctor.');
    const [prescriptions] = await pool.execute(
      `SELECT id, version, status, instructions, amendment_reason AS amendmentReason,
              created_at AS createdAt, finalized_at AS finalizedAt
       FROM prescriptions WHERE consultation_id = ? AND doctor_id = ? ORDER BY version DESC`,
      [req.params.id, res.locals.doctorId],
    );
    for (const prescription of prescriptions) {
      const [items] = await pool.execute(
        `SELECT medication_name AS medicationName, strength, dosage, frequency,
                duration, route, food_instruction AS foodInstruction, instructions
         FROM prescription_items WHERE prescription_id = ?`,
        [prescription.id],
      );
      prescription.items = items;
    }
    res.json(prescriptions);
  });

  router.get('/prescriptions/:id/pdf', requireDoctor, doctorPermission('prescriptions.view'), async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT prescriptions.id, prescriptions.instructions, prescriptions.version,
              patients.full_name AS patientName, doctors.name AS doctorName
       FROM prescriptions
       JOIN patients ON patients.id = prescriptions.patient_id
       JOIN doctors ON doctors.id = prescriptions.doctor_id
       WHERE prescriptions.id = ? AND prescriptions.doctor_id = ? LIMIT 1`,
      [req.params.id, res.locals.doctorId],
    );
    if (!rows.length) throw new HttpError(404, 'Prescription not found for this doctor.');
    const [items] = await pool.execute(
      `SELECT medication_name AS medicationName, strength, dosage, frequency,
              duration, route, food_instruction AS foodInstruction, instructions
       FROM prescription_items WHERE prescription_id = ?`,
      [req.params.id],
    );
    const text = [
      'Mannu Health Care - Prescription',
      `Patient: ${rows[0].patientName}`,
      `Doctor: ${rows[0].doctorName}`,
      `Version: ${rows[0].version}`,
      ...items.map((item, index) => `${index + 1}. ${item.medicationName} ${item.strength} - ${item.dosage}, ${item.frequency}, ${item.duration} (${item.foodInstruction})`),
      `Instructions: ${rows[0].instructions || 'None'}`,
    ];
    const pdf = createTextPdf(text);
    res.type('application/pdf').set('Content-Disposition', `attachment; filename="prescription-${req.params.id}.pdf"`).send(pdf);
  });

  router.get('/follow-ups', requireDoctor, doctorPermission('appointments.view'), async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT follow_ups.id, follow_ups.patient_id AS patientId,
              patients.full_name AS patientName, follow_ups.appointment_id AS appointmentId,
              DATE_FORMAT(follow_ups.follow_up_date, '%Y-%m-%d') AS followUpDate,
              follow_ups.instructions, follow_ups.status
       FROM follow_ups JOIN patients ON patients.id = follow_ups.patient_id
       WHERE follow_ups.doctor_id = ? ORDER BY follow_ups.follow_up_date ASC`,
      [res.locals.doctorId],
    );
    res.json(rows);
  });

  router.post('/consultations/:id/follow-ups', requireDoctor, doctorPermission('consultations.create'), async (req, res, next) => {
    try {
      const parsed = z.object({
        followUpDate: dateOnly,
        instructions: z.string().trim().max(1000).default(''),
        appointmentId: z.string().trim().min(1).max(36).optional(),
      }).safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || 'Invalid follow-up details.');
      const [consultations] = await pool.execute(
        `SELECT id, patient_id AS patientId FROM consultations
         WHERE id = ? AND doctor_id = ? LIMIT 1`,
        [req.params.id, res.locals.doctorId],
      );
      if (!consultations.length || !consultations[0].patientId) throw new HttpError(404, 'Consultation not found for this doctor.');
      let appointmentId = null;
      if (parsed.data.appointmentId) {
        const appointment = await getAssignedAppointment(parsed.data.appointmentId, res.locals.doctorId);
        if (appointment.patientId !== consultations[0].patientId || appointment.date !== parsed.data.followUpDate) {
          throw new HttpError(400, 'The linked appointment must belong to this patient and match the follow-up date.');
        }
        appointmentId = appointment.id;
      }
      const id = randomUUID();
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        await connection.execute(
          `INSERT INTO follow_ups (
            id, consultation_id, patient_id, doctor_id, follow_up_date, instructions,
            status, appointment_id
          ) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?)`,
          [
            id, req.params.id, consultations[0].patientId, res.locals.doctorId,
            parsed.data.followUpDate, parsed.data.instructions, appointmentId,
          ],
        );
        await connection.execute(
          `INSERT INTO notifications (
            id, recipient_patient_id, channel, subject, body, status, scheduled_at
          )
          SELECT ?, patients.id, 'in_app', 'Upcoming follow-up',
                 ?, 'pending', DATE_SUB(CONCAT(?, ' 09:00:00'), INTERVAL 1 DAY)
          FROM patients WHERE patients.id = ?`,
          [
            randomUUID(),
            `You have a follow-up with ${res.locals.doctorName} on ${parsed.data.followUpDate}.`,
            parsed.data.followUpDate,
            consultations[0].patientId,
          ],
        );
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
      res.status(201).json({ id, patientId: consultations[0].patientId, followUpDate: parsed.data.followUpDate, instructions: parsed.data.instructions, appointmentId, status: 'scheduled' });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/follow-ups/:id/status', requireDoctor, doctorPermission('consultations.edit'), async (req, res, next) => {
    try {
      const parsed = z.object({ status: z.enum(['completed','cancelled']) }).safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, 'Follow-up status must be completed or cancelled.');
      const [result] = await pool.execute(
        `UPDATE follow_ups SET status = ?
         WHERE id = ? AND doctor_id = ? AND status = 'scheduled'`,
        [parsed.data.status, req.params.id, res.locals.doctorId],
      );
      if (!result.affectedRows) throw new HttpError(404, 'Scheduled follow-up not found for this doctor.');
      res.json({ id: req.params.id, status: parsed.data.status });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

function pdfEscape(value) {
  return String(value).replace(/[\\()]/g, '\\$&').replace(/[^\x20-\x7e]/g, '?');
}

function createTextPdf(lines) {
  const content = [
    'BT',
    '/F1 12 Tf',
    '50 790 Td',
    ...lines.flatMap((line, index) => [
      index === 0 ? `(${pdfEscape(line)}) Tj` : '0 -24 Td',
      ...(index === 0 ? [] : [`(${pdfEscape(line)}) Tj`]),
    ]),
    'ET',
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content, 'ascii')} >>\nstream\n${content}\nendstream`,
  ];
  let output = '%PDF-1.4\n';
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(output, 'ascii'));
    output += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(output, 'ascii');
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  output += offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(output, 'ascii');
}

module.exports = { createDoctorRouter };
