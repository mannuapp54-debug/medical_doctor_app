const assert = require('node:assert/strict');
const test = require('node:test');
const {
  createOtpCode,
  getOtpRequestLimitReason,
  hashOtp,
  isOtpUsable,
  matchesOtp,
  normalizePhone,
  sendOtpSms,
} = require('./patient-otp');

test('matches OTP hashes safely and rejects malformed or incorrect codes', () => {
  const hash = hashOtp('123456');
  assert.equal(matchesOtp(hash, '123456'), true);
  assert.equal(matchesOtp(hash, '654321'), false);
  assert.equal(matchesOtp('not-a-hash', '123456'), false);
  assert.equal(matchesOtp(hash, '12345'), false);
});

test('OTP expiry, consumption and attempt limit prevent reuse', () => {
  const now = Date.UTC(2026, 11, 8);
  assert.equal(isOtpUsable({ expiresAt: new Date(now + 1000), attempts: 0 }, now), true);
  assert.equal(isOtpUsable({ expiresAt: new Date(now - 1000), attempts: 0 }, now), false);
  assert.equal(isOtpUsable({ expiresAt: new Date(now + 1000), consumedAt: new Date(now), attempts: 0 }, now), false);
  assert.equal(isOtpUsable({ expiresAt: new Date(now + 1000), attempts: 5 }, now), false);
});

test('OTP request throttling rejects rapid repeats and caps phone requests per window', () => {
  assert.equal(getOtpRequestLimitReason({
    requestCount: 1,
    windowAgeSeconds: 30,
    cooldownAgeSeconds: 25,
  }), 'cooldown');
  assert.equal(getOtpRequestLimitReason({
    requestCount: 3,
    windowAgeSeconds: 800,
    cooldownAgeSeconds: 70,
  }), 'window_limit');
  assert.equal(getOtpRequestLimitReason({
    requestCount: 3,
    windowAgeSeconds: 901,
    cooldownAgeSeconds: 901,
  }), null);
});

test('test OTP mode requires an explicit local six-digit code and refuses production', () => {
  assert.equal(createOtpCode('test', { SMS_TEST_OTP: '123456', NODE_ENV: 'development' }), '123456');
  assert.throws(() => createOtpCode('test', { SMS_TEST_OTP: '123456', NODE_ENV: 'production' }));
  assert.throws(() => createOtpCode('test', { NODE_ENV: 'development' }));
});

test('normalizes Indian mobile numbers for SMS and rejects invalid input', () => {
  assert.equal(normalizePhone('9876543210'), '+919876543210');
  assert.equal(normalizePhone('919876543210'), '+919876543210');
  assert.throws(() => normalizePhone('123'));
});

test('Twilio SMS integration uses backend credentials and confirms provider acceptance', async () => {
  let request;
  const result = await sendOtpSms('9876543210', '123456', {
    SMS_MODE: 'twilio',
    SMS_TWILIO_ACCOUNT_SID: 'ACtest',
    SMS_TWILIO_AUTH_TOKEN: 'secret',
    SMS_TWILIO_MESSAGING_SERVICE_SID: 'MGtest',
    NODE_ENV: 'test',
  }, async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ sid: 'SMtest' }) };
  });
  assert.equal(result.messageId, 'SMtest');
  assert.match(request.url, /ACtest/);
  assert.match(request.options.headers.Authorization, /^Basic /);
  assert.match(request.options.body, /To=%2B919876543210/);
  assert.match(request.options.body, /123456/);
});

test('SMS integration reports provider failures without revealing credentials', async () => {
  await assert.rejects(
    sendOtpSms('9876543210', '123456', {
      SMS_MODE: 'twilio',
      SMS_TWILIO_ACCOUNT_SID: 'ACsecret',
      SMS_TWILIO_AUTH_TOKEN: 'super-secret-token',
      SMS_TWILIO_FROM: '+15551234567',
    }, async () => ({ ok: false, json: async () => ({ message: 'super-secret-token' }) })),
    (error) => !error.message.includes('super-secret-token'),
  );
});
