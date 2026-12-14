const { after, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { config, pool } = require('./db');
const { app } = require('./index');

after(async () => pool.end());

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

test('doctor medical report downloads enforce assignment, account, session, and private-file access', {
  skip: process.env.RUN_DB_SECURITY_TESTS !== '1',
}, async () => {
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(config.host), 'security integration tests require local MySQL');

  const suffix = crypto.randomUUID();
  const doctorId = crypto.randomUUID();
  const doctorUserId = crypto.randomUUID();
  const receptionistId = crypto.randomUUID();
  const patientId = crypto.randomUUID();
  const recordId = crypto.randomUUID();
  const appointmentId = crypto.randomUUID();
  const guestSessionId = crypto.randomUUID();
  const doctorToken = crypto.randomBytes(32).toString('base64url');
  const receptionistToken = crypto.randomBytes(32).toString('base64url');
  const privateDirectory = path.resolve(__dirname, 'private-uploads');
  let testDirectory;
  let server;

  async function request(baseUrl, route, token) {
    const response = await fetch(`${baseUrl}${route}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const body = response.headers.get('content-type')?.includes('application/json')
      ? await response.json()
      : await response.text();
    return { response, body };
  }

  try {
    const [roles] = await pool.query(
      'SELECT id, name FROM roles WHERE name IN (?, ?)',
      ['doctor', 'receptionist'],
    );
    const roleIds = Object.fromEntries(roles.map((role) => [role.name, role.id]));
    assert.ok(roleIds.doctor && roleIds.receptionist, 'seeded doctor and receptionist roles are required');

    await pool.execute(
      `INSERT INTO doctors (
        id, name, specialty, qualification, experience, rating, fee, location, is_active
      ) VALUES (?, 'Security Test Doctor', 'Testing', 'Test Qualification', 1, 5.0, 0, 'Test', TRUE)`,
      [doctorId],
    );
    await pool.execute(
      `INSERT INTO users (id, username, email, password_hash, display_name, is_active)
       VALUES (?, ?, ?, 'unused-test-hash', 'Security Test Doctor', TRUE),
              (?, ?, ?, 'unused-test-hash', 'Security Test Receptionist', TRUE)`,
      [
        doctorUserId, `doctor-${suffix}`, `doctor-${suffix}@example.test`,
        receptionistId, `reception-${suffix}`, `reception-${suffix}@example.test`,
      ],
    );
    await pool.execute(
      'INSERT INTO user_roles (user_id, role_id) VALUES (?, ?), (?, ?)',
      [doctorUserId, roleIds.doctor, receptionistId, roleIds.receptionist],
    );
    await pool.execute(
      'INSERT INTO doctor_user_accounts (doctor_id, user_id, is_active) VALUES (?, ?, TRUE)',
      [doctorId, doctorUserId],
    );
    await pool.execute(
      `INSERT INTO patients (id, patient_code, user_id, full_name, phone)
       VALUES (?, ?, ?, 'Synthetic Report Test Patient', ?)`,
      [patientId, `SEC-${suffix.slice(0, 8)}`, receptionistId, `9${suffix.replace(/\D/g, '').slice(0, 9)}`],
    );
    await pool.execute(
      'INSERT INTO guest_sessions (id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY))',
      [guestSessionId, hashToken(crypto.randomBytes(32).toString('base64url'))],
    );
    await pool.execute(
      `INSERT INTO appointments (
        id, guest_session_id, patient_id, doctor_id, doctor_name, specialty,
        appointment_date, appointment_time, patient_name, phone, fee, location
      ) VALUES (?, ?, ?, ?, 'Security Test Doctor', 'Testing', UTC_DATE(), '10:00',
                'Synthetic Report Test Patient', ?, 0, 'Test')`,
      [appointmentId, guestSessionId, patientId, doctorId, `9${suffix.replace(/\D/g, '').slice(0, 9)}`],
    );

    await fs.mkdir(privateDirectory, { recursive: true });
    testDirectory = await fs.mkdtemp(path.join(privateDirectory, 'security-report-test-'));
    const reportFile = path.join(testDirectory, `${recordId}.pdf`);
    await fs.writeFile(reportFile, 'synthetic medical report fixture', { flag: 'wx' });
    const storedFilePath = path.relative(privateDirectory, reportFile);
    await pool.execute(
      `INSERT INTO medical_records (id, patient_id, record_type, title, private_file_path, created_by)
       VALUES (?, ?, 'test', 'Synthetic report fixture', ?, ?)`,
      [recordId, patientId, storedFilePath, doctorUserId],
    );

    await pool.execute(
      `INSERT INTO user_sessions (
        id, user_id, token_hash, device_name, ip_address, user_agent, expires_at
      ) VALUES (?, ?, ?, 'security integration test', '127.0.0.1', 'node test',
                DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR)),
               (?, ?, ?, 'security integration test', '127.0.0.1', 'node test',
                DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR))`,
      [
        crypto.randomUUID(), doctorUserId, hashToken(doctorToken),
        crypto.randomUUID(), receptionistId, hashToken(receptionistToken),
      ],
    );

    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1/doctor`;
    const reportRoute = `/patients/${patientId}/records/${recordId}/file`;

    const authorized = await request(baseUrl, reportRoute, doctorToken);
    assert.equal(authorized.response.status, 200);
    assert.equal(authorized.body, 'synthetic medical report fixture');
    assert.equal(authorized.response.headers.get('cache-control'), 'private, no-store');
    assert.equal(authorized.response.headers.get('x-content-type-options'), 'nosniff');

    const unauthorizedRole = await request(baseUrl, reportRoute, receptionistToken);
    assert.equal(unauthorizedRole.response.status, 403);
    const unassignedPatient = await request(
      baseUrl,
      `/patients/${crypto.randomUUID()}/records/${recordId}/file`,
      doctorToken,
    );
    assert.equal(unassignedPatient.response.status, 403);

    const publicUpload = await request(
      `http://127.0.0.1:${server.address().port}`,
      `/uploads/${path.basename(reportFile)}`,
    );
    assert.equal(publicUpload.response.status, 404);
    const privatePath = await request(
      `http://127.0.0.1:${server.address().port}`,
      `/private-uploads/${path.basename(reportFile)}`,
    );
    assert.equal(privatePath.response.status, 404);

    await pool.execute('UPDATE doctor_user_accounts SET is_active = FALSE WHERE user_id = ?', [doctorUserId]);
    assert.equal((await request(baseUrl, reportRoute, doctorToken)).response.status, 403);
    await pool.execute('UPDATE doctor_user_accounts SET is_active = TRUE WHERE user_id = ?', [doctorUserId]);

    await pool.execute('UPDATE doctors SET is_active = FALSE WHERE id = ?', [doctorId]);
    assert.equal((await request(baseUrl, reportRoute, doctorToken)).response.status, 403);
    await pool.execute('UPDATE doctors SET is_active = TRUE WHERE id = ?', [doctorId]);

    await pool.execute('UPDATE users SET is_active = FALSE WHERE id = ?', [doctorUserId]);
    assert.equal((await request(baseUrl, reportRoute, doctorToken)).response.status, 401);
    await pool.execute('UPDATE users SET is_active = TRUE WHERE id = ?', [doctorUserId]);

    await pool.execute(
      'UPDATE user_sessions SET expires_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 SECOND) WHERE token_hash = ?',
      [hashToken(doctorToken)],
    );
    assert.equal((await request(baseUrl, reportRoute, doctorToken)).response.status, 401);
    await pool.execute(
      `UPDATE user_sessions
       SET expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR),
           revoked_at = UTC_TIMESTAMP()
       WHERE token_hash = ?`,
      [hashToken(doctorToken)],
    );
    assert.equal((await request(baseUrl, reportRoute, doctorToken)).response.status, 401);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await pool.execute(
      'DELETE FROM audit_logs WHERE entity_id = ? OR actor_user_id IN (?, ?)',
      [recordId, doctorUserId, receptionistId],
    );
    await pool.execute('DELETE FROM medical_records WHERE id = ?', [recordId]);
    await pool.execute('DELETE FROM appointments WHERE id = ?', [appointmentId]);
    await pool.execute('DELETE FROM user_sessions WHERE user_id IN (?, ?)', [doctorUserId, receptionistId]);
    await pool.execute('DELETE FROM doctor_user_accounts WHERE user_id = ?', [doctorUserId]);
    await pool.execute('DELETE FROM user_roles WHERE user_id IN (?, ?)', [doctorUserId, receptionistId]);
    await pool.execute('DELETE FROM patients WHERE id = ?', [patientId]);
    await pool.execute('DELETE FROM users WHERE id IN (?, ?)', [doctorUserId, receptionistId]);
    await pool.execute('DELETE FROM doctors WHERE id = ?', [doctorId]);
    await pool.execute('DELETE FROM guest_sessions WHERE id = ?', [guestSessionId]);
    if (testDirectory) await fs.rm(testDirectory, { recursive: true, force: true });
  }
});
