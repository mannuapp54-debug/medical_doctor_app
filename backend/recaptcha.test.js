const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  RecaptchaVerificationError,
  verifyAdminCaptcha,
} = require('./recaptcha');

async function withCaptchaConfig(callback) {
  const originalSecret = process.env.RECAPTCHA_SECRET_KEY;
  const originalHostnames = process.env.RECAPTCHA_ALLOWED_HOSTNAMES;
  const originalFetch = globalThis.fetch;
  process.env.RECAPTCHA_SECRET_KEY = 'test-secret';
  process.env.RECAPTCHA_ALLOWED_HOSTNAMES = 'localhost,example.test';
  try {
    return await callback((fetchImpl) => {
      globalThis.fetch = fetchImpl;
    });
  } finally {
    if (originalSecret === undefined) delete process.env.RECAPTCHA_SECRET_KEY;
    else process.env.RECAPTCHA_SECRET_KEY = originalSecret;
    if (originalHostnames === undefined) delete process.env.RECAPTCHA_ALLOWED_HOSTNAMES;
    else process.env.RECAPTCHA_ALLOWED_HOSTNAMES = originalHostnames;
    globalThis.fetch = originalFetch;
  }
}

test('v2 CAPTCHA verification sends the token securely and requires an allowed hostname', async () => {
  await withCaptchaConfig(async (setFetch) => {
    let request;
    setFetch(async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        async json() {
          return { success: true, hostname: 'LOCALHOST' };
        },
      };
    });

    await verifyAdminCaptcha('opaque-captcha-response');

    assert.equal(request.url, 'https://www.google.com/recaptcha/api/siteverify');
    assert.equal(request.options.method, 'POST');
    assert.equal(request.options.headers['Content-Type'], 'application/x-www-form-urlencoded');
    assert.deepEqual(
      Object.fromEntries(new URLSearchParams(request.options.body)),
      { secret: 'test-secret', response: 'opaque-captcha-response' },
    );
    assert.equal(String(request.options.body).includes('remoteip'), false);
  });
});

test('v2 CAPTCHA rejects failed verification and unapproved hostnames', async () => {
  await withCaptchaConfig(async (setFetch) => {
    setFetch(async () => ({
      ok: true,
      async json() {
        return { success: false, hostname: 'localhost' };
      },
    }));
    await assert.rejects(verifyAdminCaptcha('invalid'), RecaptchaVerificationError);

    setFetch(async () => ({
      ok: true,
      async json() {
        return { success: true, hostname: 'attacker.example' };
      },
    }));
    await assert.rejects(verifyAdminCaptcha('wrong-host'), RecaptchaVerificationError);
  });
});

test('v2 CAPTCHA fails closed when configuration or Google verification is unavailable', async () => {
  const originalSecret = process.env.RECAPTCHA_SECRET_KEY;
  delete process.env.RECAPTCHA_SECRET_KEY;
  try {
    await assert.rejects(verifyAdminCaptcha('opaque'), (error) => error.status === 503);
  } finally {
    if (originalSecret === undefined) delete process.env.RECAPTCHA_SECRET_KEY;
    else process.env.RECAPTCHA_SECRET_KEY = originalSecret;
  }

  await withCaptchaConfig(async (setFetch) => {
    setFetch(async () => {
      throw new Error('network failure');
    });
    await assert.rejects(verifyAdminCaptcha('opaque'), (error) => error.status === 503);
  });
});
