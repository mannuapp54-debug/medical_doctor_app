const crypto = require('node:crypto');

function hashOtp(code) {
  return crypto.createHash('sha256').update(code).digest('hex');
}

function matchesOtp(storedHash, code) {
  if (!/^[a-f0-9]{64}$/i.test(storedHash) || !/^\d{6}$/.test(code)) return false;
  const expected = Buffer.from(storedHash, 'hex');
  const supplied = Buffer.from(hashOtp(code), 'hex');
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
}

function isOtpUsable(otp, now = Date.now()) {
  if (!otp || otp.consumedAt) return false;
  if (Number(otp.attempts) >= 5) return false;
  const expiresAt = otp.expiresAt instanceof Date ? otp.expiresAt.getTime() : Date.parse(otp.expiresAt);
  return Number.isFinite(expiresAt) && expiresAt > now;
}

function getOtpRequestLimitReason({ requestCount, windowAgeSeconds, cooldownAgeSeconds }) {
  if (Number(windowAgeSeconds) >= 900) return null;
  if (Number(cooldownAgeSeconds) < 60) return 'cooldown';
  if (Number(requestCount) >= 3) return 'window_limit';
  return null;
}

function createOtpCode(mode, env = process.env) {
  if (mode === 'test') {
    if (env.NODE_ENV === 'production') {
      throw new Error('Test OTP mode is not permitted in production.');
    }
    if (!/^\d{6}$/.test(env.SMS_TEST_OTP || '')) {
      throw new Error('SMS_TEST_OTP must be a configured six-digit value in test mode.');
    }
    return env.SMS_TEST_OTP;
  }
  if (mode === 'twilio') {
    return String(crypto.randomInt(100000, 1000000));
  }
  throw new Error('SMS_MODE must be configured as test or twilio.');
}

function normalizePhone(phone) {
  if (!/^\d{10,15}$/.test(phone)) throw new Error('Invalid destination phone number.');
  return phone.length === 10 ? `+91${phone}` : `+${phone}`;
}

async function sendOtpSms(phone, code, env = process.env, fetchImpl = fetch) {
  const mode = (env.SMS_MODE || 'disabled').trim().toLowerCase();
  if (mode === 'test') {
    if (env.NODE_ENV === 'production') throw new Error('Test OTP mode is not permitted in production.');
    if (!/^\d{6}$/.test(env.SMS_TEST_OTP || '') || code !== env.SMS_TEST_OTP) {
      throw new Error('Test OTP configuration is invalid.');
    }
    return { provider: 'test' };
  }

  if (mode !== 'twilio') throw new Error('SMS delivery is not configured.');
  const accountSid = env.SMS_TWILIO_ACCOUNT_SID?.trim();
  const authToken = env.SMS_TWILIO_AUTH_TOKEN;
  const from = env.SMS_TWILIO_FROM?.trim();
  const messagingServiceSid = env.SMS_TWILIO_MESSAGING_SERVICE_SID?.trim();
  if (!accountSid || !authToken || (!from && !messagingServiceSid)) {
    throw new Error('Twilio SMS configuration is incomplete.');
  }

  const form = new URLSearchParams({
    To: normalizePhone(phone),
    Body: `Your Mannu Health Care verification code is ${code}. It expires in 10 minutes.`,
  });
  if (messagingServiceSid) form.set('MessagingServiceSid', messagingServiceSid);
  else form.set('From', from);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetchImpl(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: controller.signal,
      },
    );
    if (!response.ok) throw new Error('Twilio rejected the SMS request.');
    const result = await response.json();
    if (!result.sid) throw new Error('Twilio did not confirm the SMS request.');
    return { provider: 'twilio', messageId: result.sid };
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  createOtpCode,
  getOtpRequestLimitReason,
  hashOtp,
  isOtpUsable,
  matchesOtp,
  normalizePhone,
  sendOtpSms,
};
