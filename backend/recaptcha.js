const GOOGLE_RECAPTCHA_VERIFY_URL = 'https://www.google.com/recaptcha/api/siteverify';

class RecaptchaVerificationError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function getAllowedHostnames() {
  return (process.env.RECAPTCHA_ALLOWED_HOSTNAMES || '')
    .split(',')
    .map((hostname) => hostname.trim().toLowerCase())
    .filter(Boolean);
}

async function verifyAdminCaptcha(responseToken) {
  const secret = process.env.RECAPTCHA_SECRET_KEY?.trim();
  const allowedHostnames = getAllowedHostnames();
  if (!secret || !allowedHostnames.length) {
    throw new RecaptchaVerificationError(503, 'Admin CAPTCHA verification is not configured.');
  }
  if (typeof responseToken !== 'string' || responseToken.length < 1 || responseToken.length > 4096) {
    throw new RecaptchaVerificationError(400, 'Complete the CAPTCHA and try again.');
  }
  if (typeof fetch !== 'function') {
    throw new RecaptchaVerificationError(503, 'CAPTCHA verification is unavailable. Try again.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const body = new URLSearchParams({ secret, response: responseToken });
    const verificationResponse = await fetch(GOOGLE_RECAPTCHA_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: controller.signal,
    });
    if (!verificationResponse.ok) {
      throw new Error('Google CAPTCHA verification returned an unsuccessful status.');
    }

    const result = await verificationResponse.json();
    const hostname = typeof result?.hostname === 'string'
      ? result.hostname.toLowerCase()
      : '';
    if (result?.success !== true || !allowedHostnames.includes(hostname)) {
      throw new RecaptchaVerificationError(400, 'Complete the CAPTCHA and try again.');
    }
  } catch (error) {
    if (error instanceof RecaptchaVerificationError) throw error;
    throw new RecaptchaVerificationError(503, 'CAPTCHA verification is unavailable. Try again.');
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  RecaptchaVerificationError,
  verifyAdminCaptcha,
};
