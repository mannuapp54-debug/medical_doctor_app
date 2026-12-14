const { after, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const { config, pool } = require('./db');
const { app } = require('./index');
const {
  AdminSecurityError,
  completeEnrollment,
  createLoginChallenge,
  hashToken,
  sendChallengeEmailCode,
  startEnrollment,
  verifyLogin,
} = require('./admin-security');
const { hashRecoveryCode } = require('./admin-security-crypto');

const sentEmails = [];
nodemailer.createTransport = () => ({
  async sendMail(message) {
    sentEmails.push(message);
  },
});

after(async () => pool.end());

function latestEmailCode(email) {
  const message = [...sentEmails].reverse().find((sent) => sent.to === email);
  const match = /verification code is (\d{6})/.exec(message?.text || '');
  assert.ok(match, `expected a verification code email for ${email}`);
  return match[1];
}

function requestContext() {
  return {
    ip: '127.0.0.1',
    requestId: crypto.randomUUID(),
    get(name) {
      return name.toLowerCase() === 'user-agent' ? 'local-security-test' : '';
    },
  };
}

test('admin email OTP enrollment, expired challenges, incorrect codes, and single-use recovery codes', {
  skip: process.env.RUN_DB_SECURITY_TESTS !== '1',
}, async () => {
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(config.host), 'security integration tests require local MySQL');
  const encryptionKey = crypto.randomBytes(32);
  process.env.ADMIN_SECURITY_KEY = encryptionKey.toString('base64');
  const adminId = crypto.randomUUID();
  const email = `security-${adminId}@example.test`;
  const req = requestContext();

  try {
    await pool.execute(
      'INSERT INTO admins (id, email, password_hash, is_active) VALUES (?, ?, ?, TRUE)',
      [adminId, email, 'test-only-password-hash'],
    );

    const enrollmentChallenge = await createLoginChallenge('legacy_admin', adminId, req);
    assert.equal(enrollmentChallenge.enrollmentRequired, true);
    const enrollment = await startEnrollment(
      enrollmentChallenge.challengeToken,
      'legacy_admin',
      req,
    );
    assert.equal(enrollment.emailSent, true);

    const [securityRows] = await pool.execute(
      `SELECT id
       FROM admin_security_accounts
       WHERE account_type = 'legacy_admin' AND account_id = ?
       LIMIT 1`,
      [adminId],
    );
    const enrollmentResult = await completeEnrollment(
      enrollmentChallenge.challengeToken,
      latestEmailCode(email),
      'legacy_admin',
      req,
    );
    assert.ok(enrollmentResult.token);
    assert.equal(enrollmentResult.recoveryCodes.length, 10);

    const [storedCodes] = await pool.execute(
      `SELECT code_hash AS codeHash
       FROM admin_recovery_codes
       WHERE security_account_id = ? AND consumed_at IS NULL`,
      [securityRows[0].id],
    );
    assert.equal(storedCodes.length, 10);
    const expectedHashes = new Set(
      enrollmentResult.recoveryCodes.map((recoveryCode) => hashRecoveryCode(recoveryCode, encryptionKey)),
    );
    assert.ok(storedCodes.every(({ codeHash }) => expectedHashes.has(codeHash)));
    assert.ok(storedCodes.every(({ codeHash }) => !enrollmentResult.recoveryCodes.includes(codeHash)));

    const invalidChallenge = await createLoginChallenge('legacy_admin', adminId, req);
    await assert.rejects(
      verifyLogin(invalidChallenge.challengeToken, '000000', 'legacy_admin', req),
      AdminSecurityError,
    );

    const validChallenge = await createLoginChallenge('legacy_admin', adminId, req);
    await sendChallengeEmailCode(
      validChallenge.challengeToken,
      'legacy_admin',
      'login',
      req,
    );
    const emailCode = latestEmailCode(email);
    const [storedChallenge] = await pool.execute(
      `SELECT email_code_hash AS codeHash FROM admin_auth_challenges
       WHERE token_hash = ? LIMIT 1`,
      [hashToken(validChallenge.challengeToken)],
    );
    assert.equal(storedChallenge[0].codeHash.length, 64);
    assert.notEqual(storedChallenge[0].codeHash, emailCode);
    const incorrectCode = String((Number(emailCode) + 1) % 1_000_000).padStart(6, '0');
    await assert.rejects(
      verifyLogin(validChallenge.challengeToken, incorrectCode, 'legacy_admin', req),
      AdminSecurityError,
    );
    const login = await verifyLogin(validChallenge.challengeToken, emailCode, 'legacy_admin', req);
    assert.ok(login.token);
    await assert.rejects(
      verifyLogin(validChallenge.challengeToken, emailCode, 'legacy_admin', req),
      AdminSecurityError,
    );

    const recoveryCode = enrollmentResult.recoveryCodes[0];
    const reuseChallenge = await createLoginChallenge('legacy_admin', adminId, req);
    await sendChallengeEmailCode(
      reuseChallenge.challengeToken,
      'legacy_admin',
      'login',
      req,
    );
    const recoveryLogin = await verifyLogin(
      reuseChallenge.challengeToken,
      recoveryCode,
      'legacy_admin',
      req,
    );
    assert.ok(recoveryLogin.token);

    const replayChallenge = await createLoginChallenge('legacy_admin', adminId, req);
    await sendChallengeEmailCode(
      replayChallenge.challengeToken,
      'legacy_admin',
      'login',
      req,
    );
    await assert.rejects(
      verifyLogin(replayChallenge.challengeToken, recoveryCode, 'legacy_admin', req),
      AdminSecurityError,
    );

    const expiredChallenge = await createLoginChallenge('legacy_admin', adminId, req);
    await pool.execute(
      `UPDATE admin_auth_challenges
       SET expires_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 SECOND)
       WHERE token_hash = ?`,
      [hashToken(expiredChallenge.challengeToken)],
    );
    await assert.rejects(
      verifyLogin(expiredChallenge.challengeToken, enrollmentResult.recoveryCodes[1], 'legacy_admin', req),
      AdminSecurityError,
    );
  } finally {
    await pool.execute(
      `DELETE FROM admin_auth_challenges
       WHERE account_type = 'legacy_admin' AND account_id = ?`,
      [adminId],
    );
    await pool.execute(
      `DELETE FROM admin_sessions WHERE admin_id = ?`,
      [adminId],
    );
    await pool.execute(
      `DELETE FROM admin_security_accounts
       WHERE account_type = 'legacy_admin' AND account_id = ?`,
      [adminId],
    );
    await pool.execute(
      `DELETE FROM audit_logs WHERE entity_type = 'admin' AND entity_id = ?`,
      [adminId],
    );
    await pool.execute('DELETE FROM admins WHERE id = ?', [adminId]);
    delete process.env.ADMIN_SECURITY_KEY;
  }
});

test('admin HTTP login requires email OTP and security APIs reject non-admin or revoked sessions', {
  skip: process.env.RUN_DB_SECURITY_TESTS !== '1',
}, async () => {
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(config.host), 'security integration tests require local MySQL');
  const encryptionKey = crypto.randomBytes(32);
  process.env.ADMIN_SECURITY_KEY = encryptionKey.toString('base64');
  const legacyAdminId = crypto.randomUUID();
  const portalAdminId = crypto.randomUUID();
  const staffId = crypto.randomUUID();
  const suffix = crypto.randomUUID();
  const legacyEmail = `legacy-${suffix}@example.test`;
  const updatedLegacyEmail = `updated-${suffix}@example.test`;
  const portalEmail = `portal-${suffix}@example.test`;
  const staffEmail = `staff-${suffix}@example.test`;
  const password = `Admin-${suffix}-!Aa9`;
  const testHost = `127.0.0.${(Number.parseInt(suffix.slice(0, 2), 16) % 250) + 2}`;
  const roleNames = ['super_admin', 'receptionist'];
  const originalFetch = globalThis.fetch;
  const originalCaptchaSecret = process.env.RECAPTCHA_SECRET_KEY;
  const originalCaptchaHostnames = process.env.RECAPTCHA_ALLOWED_HOSTNAMES;
  let captchaVerificationCount = 0;
  let createdSuperAdminId;
  let server;

  async function request(baseUrl, route, body, token, method = 'POST') {
    if (
      body &&
      ['/admin/login', '/v1/auth/login'].includes(route) &&
      !Object.hasOwn(body, 'captchaToken')
    ) {
      body = { ...body, captchaToken: `integration-${crypto.randomUUID()}` };
    }
    const url = new URL(`${baseUrl}${route}`);
    return new Promise((resolve, reject) => {
      const requestHeaders = {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };
      if (body) requestHeaders['Content-Length'] = Buffer.byteLength(JSON.stringify(body));
      const httpRequest = http.request(url, {
        method,
        headers: requestHeaders,
        localAddress: testHost,
      }, (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          try {
            resolve({
              response: { status: response.statusCode },
              data: text ? JSON.parse(text) : null,
            });
          } catch (error) {
            reject(error);
          }
        });
      });
      httpRequest.on('error', reject);
      if (body) httpRequest.write(JSON.stringify(body));
      httpRequest.end();
    });
  }

  try {
    process.env.RECAPTCHA_SECRET_KEY = 'integration-test-secret';
    process.env.RECAPTCHA_ALLOWED_HOSTNAMES = testHost;
    globalThis.fetch = async () => {
      captchaVerificationCount += 1;
      return {
        ok: true,
        async json() {
          return { success: true, hostname: testHost };
        },
      };
    };
    const passwordHash = await bcrypt.hash(password, 4);
    await pool.execute(
      'INSERT INTO admins (id, email, password_hash, is_active) VALUES (?, ?, ?, TRUE)',
      [legacyAdminId, legacyEmail, passwordHash],
    );
    const [roles] = await pool.query(
      'SELECT id, name FROM roles WHERE name IN (?, ?)',
      roleNames,
    );
    const roleIds = Object.fromEntries(roles.map((role) => [role.name, role.id]));
    assert.ok(roleIds.super_admin && roleIds.receptionist, 'seeded role permissions are required');
    await pool.execute(
      `INSERT INTO users (id, username, email, password_hash, display_name, is_active)
       VALUES (?, ?, ?, ?, 'Test Portal Admin', TRUE)`,
      [portalAdminId, `portal-${suffix}`, portalEmail, passwordHash],
    );
    await pool.execute(
      `INSERT INTO users (id, username, email, password_hash, display_name, is_active)
       VALUES (?, ?, ?, ?, 'Test Receptionist', TRUE)`,
      [staffId, `staff-${suffix}`, staffEmail, passwordHash],
    );
    await pool.execute(
      'INSERT INTO user_roles (user_id, role_id) VALUES (?, ?), (?, ?)',
      [portalAdminId, roleIds.super_admin, staffId, roleIds.receptionist],
    );

    server = app.listen(0, testHost);
    await new Promise((resolve) => server.once('listening', resolve));
    const baseUrl = `http://${testHost}:${server.address().port}/api`;

    const anonymousDashboard = await request(baseUrl, '/admin/security/dashboard', null, null, 'GET');
    assert.equal(anonymousDashboard.response.status, 401);

    const login = await request(baseUrl, '/admin/login', { email: legacyEmail, password });
    assert.equal(login.response.status, 200);
    assert.equal(login.data.requiresTwoFactor, true);
    assert.equal(login.data.enrollmentRequired, true);
    assert.equal(Object.hasOwn(login.data, 'token'), false);
    assert.equal(captchaVerificationCount, 1);
    const missingLegacyCaptcha = await request(baseUrl, '/admin/login', {
      email: legacyEmail,
      password,
      captchaToken: '',
    });
    assert.equal(missingLegacyCaptcha.response.status, 400);
    assert.equal(captchaVerificationCount, 1);
    const [beforeEnrollmentSessions] = await pool.execute(
      'SELECT COUNT(*) AS count FROM admin_sessions WHERE admin_id = ?',
      [legacyAdminId],
    );
    assert.equal(Number(beforeEnrollmentSessions[0].count), 0);

    const enrollmentStart = await request(baseUrl, '/admin/2fa/enroll/start', {
      challengeToken: login.data.challengeToken,
    });
    assert.equal(enrollmentStart.response.status, 200);
    assert.equal(enrollmentStart.data.emailSent, true);
    const enrollment = await request(baseUrl, '/admin/2fa/enroll/verify', {
      challengeToken: login.data.challengeToken,
      code: latestEmailCode(legacyEmail),
    });
    assert.equal(enrollment.response.status, 200);
    assert.equal(enrollment.data.recoveryCodes.length, 10);
    assert.ok(enrollment.data.token);

    const disableTwoFactorWithoutReauthentication = await request(
      baseUrl,
      '/admin/security/2fa/disable',
      {},
      enrollment.data.token,
    );
    assert.equal(disableTwoFactorWithoutReauthentication.response.status, 400);
    const disableTwoFactorWithInvalidReauthentication = await request(
      baseUrl,
      '/admin/security/2fa/disable',
      { currentPassword: password, code: 'not-a-valid-code' },
      enrollment.data.token,
    );
    assert.equal(disableTwoFactorWithInvalidReauthentication.response.status, 401);

    const emailChangeWithoutReauthentication = await request(
      baseUrl,
      '/admin/security/email',
      { email: updatedLegacyEmail },
      enrollment.data.token,
      'PATCH',
    );
    assert.equal(emailChangeWithoutReauthentication.response.status, 400);
    const emailChangeWithInvalidReauthentication = await request(
      baseUrl,
      '/admin/security/email',
      {
        email: updatedLegacyEmail,
        currentPassword: password,
        code: 'not-a-valid-code',
      },
      enrollment.data.token,
      'PATCH',
    );
    assert.equal(emailChangeWithInvalidReauthentication.response.status, 401);
    const emailCodeRequest = await request(
      baseUrl,
      '/admin/security/email-code',
      {},
      enrollment.data.token,
    );
    assert.equal(emailCodeRequest.response.status, 200);
    assert.equal(emailCodeRequest.data.emailSent, true);
    const emailChange = await request(
      baseUrl,
      '/admin/security/email',
      {
        email: updatedLegacyEmail,
        currentPassword: password,
        code: latestEmailCode(legacyEmail),
      },
      enrollment.data.token,
      'PATCH',
    );
    assert.equal(emailChange.response.status, 204);
    const [changedAdminEmail] = await pool.execute(
      'SELECT email FROM admins WHERE id = ?',
      [legacyAdminId],
    );
    assert.equal(changedAdminEmail[0].email, updatedLegacyEmail);

    const legacyDashboard = await request(
      baseUrl,
      '/admin/security/dashboard',
      null,
      enrollment.data.token,
      'GET',
    );
    assert.equal(legacyDashboard.response.status, 200);
    assert.ok(legacyDashboard.data.overview.twoFactorEnabled >= 1);
    const [legacySession] = await pool.execute(
      'SELECT id FROM admin_sessions WHERE token_hash = ? LIMIT 1',
      [hashToken(enrollment.data.token)],
    );
    const revoked = await request(
      baseUrl,
      `/admin/security/sessions/legacy_admin/${legacySession[0].id}`,
      null,
      enrollment.data.token,
      'DELETE',
    );
    assert.equal(revoked.response.status, 204);
    const revokedAccess = await request(
      baseUrl,
      '/admin/security/dashboard',
      null,
      enrollment.data.token,
      'GET',
    );
    assert.equal(revokedAccess.response.status, 401);

    const secondLegacyLogin = await request(baseUrl, '/admin/login', {
      email: updatedLegacyEmail,
      password,
    });
    const secondLegacyCode = await request(baseUrl, '/admin/2fa/send', {
      challengeToken: secondLegacyLogin.data.challengeToken,
    });
    assert.equal(secondLegacyCode.response.status, 200);
    const secondLegacySession = await request(baseUrl, '/admin/2fa/verify', {
      challengeToken: secondLegacyLogin.data.challengeToken,
      code: latestEmailCode(updatedLegacyEmail),
    });
    assert.equal(secondLegacySession.response.status, 200);
    const [expiringSession] = await pool.execute(
      'SELECT id FROM admin_sessions WHERE token_hash = ? LIMIT 1',
      [hashToken(secondLegacySession.data.token)],
    );
    await pool.execute(
      'UPDATE admin_sessions SET expires_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 SECOND) WHERE id = ?',
      [expiringSession[0].id],
    );
    const expiredAccess = await request(
      baseUrl,
      '/admin/security/dashboard',
      null,
      secondLegacySession.data.token,
      'GET',
    );
    assert.equal(expiredAccess.response.status, 401);

    const portalLogin = await request(baseUrl, '/v1/auth/login', {
      identifier: portalEmail,
      password,
    });
    assert.equal(portalLogin.response.status, 200);
    assert.equal(portalLogin.data.requiresTwoFactor, true);
    assert.equal(portalLogin.data.enrollmentRequired, true);
    assert.equal(captchaVerificationCount, 3);
    const missingPortalCaptcha = await request(baseUrl, '/v1/auth/login', {
      identifier: portalEmail,
      password,
      captchaToken: '',
    });
    assert.equal(missingPortalCaptcha.response.status, 400);
    assert.equal(captchaVerificationCount, 3);
    const [portalSessionCount] = await pool.execute(
      'SELECT COUNT(*) AS count FROM user_sessions WHERE user_id = ?',
      [portalAdminId],
    );
    assert.equal(Number(portalSessionCount[0].count), 0);
    const portalOtp = await request(baseUrl, '/v1/auth/2fa/enroll/start', {
      challengeToken: portalLogin.data.challengeToken,
    });
    assert.equal(portalOtp.response.status, 200);
    assert.equal(portalOtp.data.emailSent, true);
    const portalEnrollment = await request(baseUrl, '/v1/auth/2fa/enroll/verify', {
      challengeToken: portalLogin.data.challengeToken,
      code: latestEmailCode(portalEmail),
    });
    assert.equal(portalEnrollment.response.status, 200);
    assert.ok(portalEnrollment.data.token);
    const portalDashboard = await request(
      baseUrl,
      '/admin/security/dashboard',
      null,
      portalEnrollment.data.token,
      'GET',
    );
    assert.equal(portalDashboard.response.status, 200);

    const staffLogin = await request(baseUrl, '/v1/auth/login', {
      identifier: staffEmail,
      password,
    });
    assert.equal(staffLogin.response.status, 200);
    assert.ok(staffLogin.data.token);
    assert.equal(captchaVerificationCount, 4);
    const unauthorizedStaff = await request(
      baseUrl,
      '/admin/security/dashboard',
      null,
      staffLogin.data.token,
      'GET',
    );
    assert.equal(unauthorizedStaff.response.status, 401);

    await pool.execute('UPDATE admins SET is_active = FALSE WHERE id = ?', [legacyAdminId]);
    const disabledLegacy = await request(
      baseUrl,
      '/admin/security/dashboard',
      null,
      enrollment.data.token,
      'GET',
    );
    assert.equal(disabledLegacy.response.status, 401);
    await pool.execute('UPDATE users SET is_active = FALSE WHERE id = ?', [portalAdminId]);
    const disabledPortal = await request(
      baseUrl,
      '/admin/security/dashboard',
      null,
      portalEnrollment.data.token,
      'GET',
    );
    assert.equal(disabledPortal.response.status, 401);

    await pool.execute('UPDATE users SET is_active = TRUE WHERE id = ?', [portalAdminId]);
    const restoredPortalLogin = await request(baseUrl, '/v1/auth/login', {
      identifier: portalEmail,
      password,
    });
    assert.equal(restoredPortalLogin.response.status, 200);
    const restoredPortalCode = await request(baseUrl, '/v1/auth/2fa/send', {
      challengeToken: restoredPortalLogin.data.challengeToken,
    });
    assert.equal(restoredPortalCode.response.status, 200);
    const restoredPortalSession = await request(baseUrl, '/v1/auth/2fa/verify', {
      challengeToken: restoredPortalLogin.data.challengeToken,
      code: latestEmailCode(portalEmail),
    });
    assert.equal(restoredPortalSession.response.status, 200);

    const temporaryPassword = `Temp-${crypto.randomUUID()}-Admin!9`;
    const passwordDigest = crypto.createHash('sha1').update(temporaryPassword).digest('hex').toUpperCase();
    const absentDigestSuffix = passwordDigest.slice(5) === 'A'.repeat(35)
      ? 'B'.repeat(35)
      : 'A'.repeat(35);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: true,
      text: async () => `${absentDigestSuffix}:1`,
    });
    try {
      const createSuperAdmin = {
        username: `super-${suffix}`,
        email: `super-${suffix}@example.test`,
        displayName: 'Security Test Super Admin',
        roleNames: ['super_admin'],
        temporaryPassword,
      };
      const superAdminWithoutReauthentication = await request(
        baseUrl,
        '/v1/users',
        createSuperAdmin,
        restoredPortalSession.data.token,
      );
      assert.equal(superAdminWithoutReauthentication.response.status, 400);
      const portalEmailCodeRequest = await request(
        baseUrl,
        '/v1/auth/security/email-code',
        {},
        restoredPortalSession.data.token,
      );
      assert.equal(portalEmailCodeRequest.response.status, 200);
      const superAdminWithInvalidReauthentication = await request(
        baseUrl,
        '/v1/users',
        {
          ...createSuperAdmin,
          reauthentication: { currentPassword: 'incorrect-password', code: 'not-a-valid-code' },
        },
        restoredPortalSession.data.token,
      );
      assert.equal(superAdminWithInvalidReauthentication.response.status, 401);
      const superAdminCreated = await request(
        baseUrl,
        '/v1/users',
        {
          ...createSuperAdmin,
          reauthentication: { currentPassword: password, code: latestEmailCode(portalEmail) },
        },
        restoredPortalSession.data.token,
      );
      assert.equal(superAdminCreated.response.status, 201);
      assert.ok(superAdminCreated.data.id);
      createdSuperAdminId = superAdminCreated.data.id;
    } finally {
      globalThis.fetch = originalFetch;
    }

    await pool.execute(
      `UPDATE admin_auth_challenges
       SET created_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 61 SECOND)
       WHERE account_type = 'portal_user' AND account_id = ? AND purpose = 'sensitive'`,
      [portalAdminId],
    );
    const revokeAllCodeRequest = await request(
      baseUrl,
      '/admin/security/email-code',
      {},
      restoredPortalSession.data.token,
    );
    assert.equal(revokeAllCodeRequest.response.status, 200);
    const revokeAll = await request(
      baseUrl,
      '/admin/security/sessions/revoke-all',
      {
        currentPassword: password,
        code: latestEmailCode(portalEmail),
      },
      restoredPortalSession.data.token,
    );
    assert.equal(revokeAll.response.status, 200);
    assert.ok(revokeAll.data.revoked >= 1);
    const revokedAllAccess = await request(
      baseUrl,
      '/admin/security/dashboard',
      null,
      restoredPortalSession.data.token,
      'GET',
    );
    assert.equal(revokedAllAccess.response.status, 401);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    globalThis.fetch = originalFetch;
    if (originalCaptchaSecret === undefined) delete process.env.RECAPTCHA_SECRET_KEY;
    else process.env.RECAPTCHA_SECRET_KEY = originalCaptchaSecret;
    if (originalCaptchaHostnames === undefined) delete process.env.RECAPTCHA_ALLOWED_HOSTNAMES;
    else process.env.RECAPTCHA_ALLOWED_HOSTNAMES = originalCaptchaHostnames;
    if (createdSuperAdminId) {
      await pool.execute(
        'DELETE FROM audit_logs WHERE entity_id = ?',
        [createdSuperAdminId],
      );
      await pool.execute('DELETE FROM user_sessions WHERE user_id = ?', [createdSuperAdminId]);
      await pool.execute('DELETE FROM user_roles WHERE user_id = ?', [createdSuperAdminId]);
      await pool.execute('DELETE FROM users WHERE id = ?', [createdSuperAdminId]);
    }
    await pool.execute(
      `DELETE FROM admin_auth_challenges
       WHERE account_id IN (?, ?, ?)`,
      [legacyAdminId, portalAdminId, staffId],
    );
    await pool.execute(
      `DELETE FROM admin_sessions WHERE admin_id = ?`,
      [legacyAdminId],
    );
    await pool.execute(
      `DELETE FROM user_sessions WHERE user_id IN (?, ?)`,
      [portalAdminId, staffId],
    );
    await pool.execute(
      `DELETE FROM admin_security_accounts
       WHERE (account_type = 'legacy_admin' AND account_id = ?)
          OR (account_type = 'portal_user' AND account_id IN (?, ?))`,
      [legacyAdminId, portalAdminId, staffId],
    );
    await pool.execute(
      `DELETE FROM audit_logs
       WHERE entity_id IN (?, ?, ?)`,
      [legacyAdminId, portalAdminId, staffId],
    );
    await pool.execute('DELETE FROM user_roles WHERE user_id IN (?, ?)', [portalAdminId, staffId]);
    await pool.execute('DELETE FROM users WHERE id IN (?, ?)', [portalAdminId, staffId]);
    await pool.execute('DELETE FROM admins WHERE id = ?', [legacyAdminId]);
    delete process.env.ADMIN_SECURITY_KEY;
  }
});
