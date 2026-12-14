const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { pool } = require('../db');
const { isValidAdminPassword } = require('../password-policy');

async function createAdmin() {
  const parsedEmail = z.string().trim().email().max(254).safeParse(process.env.ADMIN_EMAIL || '');
  if (!parsedEmail.success) {
    throw new Error('Set a valid ADMIN_EMAIL in backend/.env.');
  }

  const password = process.env.ADMIN_PASSWORD;
  if (!password) {
    throw new Error('Set ADMIN_PASSWORD in backend/.env.');
  }

  if (!isValidAdminPassword(password)) {
    throw new Error(
      'ADMIN_PASSWORD must be at least 14 characters, include 3 character types, and fit within 72 UTF-8 bytes.',
    );
  }

  const email = parsedEmail.data.toLowerCase();
  const passwordHash = await bcrypt.hash(password, 12);
  await pool.execute(
    `INSERT INTO admins (id, email, password_hash, is_active)
    VALUES (?, ?, ?, TRUE)
    ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), is_active = TRUE`,
    [randomUUID(), email, passwordHash],
  );
  const [adminRows] = await pool.execute(
    'SELECT id FROM admins WHERE email = ? LIMIT 1',
    [email],
  );
  const [existingUsers] = await pool.execute(
    'SELECT id FROM users WHERE email = ? LIMIT 1',
    [email],
  );
  const userId = existingUsers.length ? existingUsers[0].id : randomUUID();
  await pool.execute(
    `INSERT INTO users (id, username, email, password_hash, display_name, is_active, must_change_password)
     VALUES (?, ?, ?, ?, 'Clinic Super Admin', TRUE, FALSE)
     ON DUPLICATE KEY UPDATE
       password_hash = VALUES(password_hash),
       display_name = VALUES(display_name),
       is_active = TRUE,
       must_change_password = FALSE`,
    [userId, email, email, passwordHash],
  );
  const [superRoles] = await pool.execute(
    `SELECT id FROM roles WHERE name = 'super_admin' LIMIT 1`,
  );
  if (superRoles.length) {
    await pool.execute(
      'INSERT IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)',
      [userId, superRoles[0].id],
    );
  }
  console.log(`Admin account created or reset for ${email}.`);
}

createAdmin()
  .catch((error) => {
    console.error(`Admin setup failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
