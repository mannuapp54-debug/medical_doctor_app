const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');

const roles = [
  ['super_admin', 'Full clinic-wide control'],
  ['admin', 'Clinic administration'],
  ['doctor', 'Clinical doctor'],
  ['receptionist', 'Reception and appointments'],
  ['nurse', 'Nursing operations'],
  ['lab_staff', 'Laboratory operations'],
  ['pharmacist', 'Pharmacy operations'],
  ['accountant', 'Billing and accounts'],
  ['patient', 'Patient portal'],
];

const permissions = [
  'users.view','users.create','users.edit','users.deactivate','users.reset_password','users.revoke_sessions',
  'roles.view','roles.manage','permissions.manage',
  'patients.view','patients.create','patients.edit','patients.view_all','patients.view_family',
  'appointments.view','appointments.create','appointments.edit','appointments.cancel','appointments.check_in',
  'schedules.view','schedules.manage','leaves.view','leaves.manage',
  'queue.view',
  'invoices.view',
  'consultations.view','consultations.create','consultations.edit','consultations.complete',
  'prescriptions.view','prescriptions.create','prescriptions.finalize','prescriptions.amend',
  'lab.view','lab.create','lab.process','lab.finalize',
  'billing.view','billing.create','payments.record','refunds.create','expenses.manage','inventory.manage',
  'reports.view','settings.manage','audit.view','backups.manage','notifications.manage','reviews.manage',
];

const rolePermissions = {
  super_admin: permissions,
  admin: permissions.filter((permission) => !permission.startsWith('users.reset_password') && !permission.startsWith('users.revoke_sessions')),
  doctor: ['patients.view','appointments.view','appointments.edit','appointments.check_in','schedules.view','schedules.manage','leaves.view','leaves.manage','consultations.view','consultations.create','consultations.edit','consultations.complete','prescriptions.view','prescriptions.create','prescriptions.finalize','prescriptions.amend','lab.view','lab.create','lab.process','lab.finalize'],
  receptionist: ['patients.view','patients.create','patients.edit','appointments.view','appointments.create','appointments.edit','appointments.cancel','appointments.check_in','billing.view','billing.create','payments.record','schedules.view','queue.view'],
  nurse: ['patients.view','appointments.view','appointments.check_in','consultations.view','lab.view','lab.process'],
  lab_staff: ['patients.view','lab.view','lab.process','lab.finalize'],
  pharmacist: ['patients.view','prescriptions.view','inventory.manage'],
  accountant: ['billing.view','billing.create','payments.record','refunds.create','expenses.manage','reports.view','invoices.view'],
  patient: ['patients.view','patients.edit','patients.view_family','appointments.view','appointments.create','appointments.cancel','prescriptions.view','lab.view','billing.view','reviews.manage'],
};

async function seedDatabase() {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const roleIds = {};
    for (const [name, description] of roles) {
      const id = randomUUID();
      await connection.execute(
        `INSERT INTO roles (id, name, description)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE description = VALUES(description), is_active = TRUE`,
        [id, name, description],
      );
      const [rows] = await connection.execute('SELECT id FROM roles WHERE name = ? LIMIT 1', [name]);
      roleIds[name] = rows[0].id;
    }

    const permissionIds = {};
    for (const name of permissions) {
      const id = randomUUID();
      await connection.execute(
        `INSERT INTO permissions (id, name)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE is_active = TRUE`,
        [id, name],
      );
      const [rows] = await connection.execute('SELECT id FROM permissions WHERE name = ? LIMIT 1', [name]);
      permissionIds[name] = rows[0].id;
    }

    for (const [roleName, rolePermissionNames] of Object.entries(rolePermissions)) {
      for (const permissionName of rolePermissionNames) {
        if (!permissionIds[permissionName]) continue;
        await connection.execute(
          `INSERT IGNORE INTO role_permissions (role_id, permission_id)
           VALUES (?, ?)`,
          [roleIds[roleName], permissionIds[permissionName]],
        );
      }
    }

    await connection.execute(
      `INSERT IGNORE INTO clinic_settings (setting_key, setting_value, description)
       VALUES
       ('clinic_timezone', JSON_OBJECT('zone', 'Asia/Kolkata'), 'Clinic timezone'),
       ('appointment_minimum_notice_hours', JSON_OBJECT('hours', 3), 'Minimum booking notice'),
       ('appointment_statuses', JSON_OBJECT('statuses',
         JSON_ARRAY('pending','confirmed','checked_in','visited','completed','cancelled','no_show')),
        'Allowed appointment statuses')`,
    );

    const [legacyAdmins] = await connection.execute(
      'SELECT id, email, password_hash FROM admins WHERE is_active = TRUE ORDER BY created_at ASC',
    );
    for (let index = 0; index < legacyAdmins.length; index += 1) {
      const legacy = legacyAdmins[index];
      const [existing] = await connection.execute(
        'SELECT id FROM users WHERE email = ? LIMIT 1',
        [legacy.email],
      );
      let userId;
      if (existing.length) {
        userId = existing[0].id;
      } else {
        userId = randomUUID();
        await connection.execute(
          `INSERT INTO users (id, username, email, password_hash, display_name, is_active, must_change_password)
           VALUES (?, ?, ?, ?, ?, TRUE, FALSE)`,
          [userId, legacy.email, legacy.email, legacy.password_hash, 'Clinic Admin'],
        );
      }
      await connection.execute(
        `INSERT IGNORE INTO user_roles (user_id, role_id)
         VALUES (?, ?)`,
        [userId, roleIds[index === 0 ? 'super_admin' : 'admin']],
      );
    }

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

if (require.main === module) {
  seedDatabase()
    .then(() => console.log('Roles, permissions, starter settings and legacy admin mappings are ready.'))
    .catch((error) => {
      console.error(`Seed failed: ${error.message}`);
      process.exitCode = 1;
    })
    .finally(async () => {
      await pool.end();
    });
}

module.exports = { seedDatabase };
