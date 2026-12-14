const { test } = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const {
  notifyAdminSecurityEvent,
  sendAdminTwoFactorCode,
} = require('./security-notifications');

test('Admin security alerts include the account and central mailbox without authentication secrets', async () => {
  const originalCreateTransport = nodemailer.createTransport;
  const previousEnvironment = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASSWORD: process.env.SMTP_PASSWORD,
    SMTP_FROM: process.env.SMTP_FROM,
    SECURITY_ALERT_EMAIL: process.env.SECURITY_ALERT_EMAIL,
  };
  const messages = [];

  nodemailer.createTransport = () => ({
    async sendMail(input) {
      messages.push(input);
    },
  });
  Object.assign(process.env, {
    SMTP_HOST: 'smtp.example.test',
    SMTP_USER: 'sender@example.test',
    SMTP_PASSWORD: 'test-only-smtp-password',
    SMTP_FROM: 'sender@example.test',
    SECURITY_ALERT_EMAIL: 'security@example.test',
  });

  try {
    notifyAdminSecurityEvent(
      {
        async execute() {
          return [[{ email: 'admin@example.test' }]];
        },
      },
      'legacy_admin',
      'test-admin-id',
      'New Admin device login',
      ['Time: 2026-01-01T00:00:00.000Z', 'IP: 127.0.0.1'],
    );
    await new Promise((resolve) => setImmediate(resolve));

    assert.ok(messages[0]);
    assert.deepEqual(messages[0].bcc, ['admin@example.test', 'security@example.test']);
    assert.match(messages[0].text, /New Admin device login/);
    assert.doesNotMatch(messages[0].text, /test-only-smtp-password|OTP|recovery code|token/i);
    assert.equal(messages[0].to, 'sender@example.test');

    await sendAdminTwoFactorCode('registered-admin@example.test', '123456');
    assert.equal(messages[1].from, 'sender@example.test');
    assert.equal(messages[1].to, 'registered-admin@example.test');
    assert.match(messages[1].subject, /Admin sign-in code/);
    assert.match(messages[1].text, /123456/);
    assert.doesNotMatch(messages[1].text, /test-only-smtp-password/);
  } finally {
    nodemailer.createTransport = originalCreateTransport;
    for (const [name, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
