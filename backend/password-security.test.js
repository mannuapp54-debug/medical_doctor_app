const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  checkCompromisedPassword,
  CompromisedPasswordServiceError,
} = require('./password-security');

function digest(password) {
  return crypto.createHash('sha1').update(password).digest('hex').toUpperCase();
}

test('compromised-password lookup sends only the five-character SHA-1 prefix', async () => {
  const password = 'unique local password for range test';
  const hash = digest(password);
  let requestedUrl;
  let requestOptions;
  const result = await checkCompromisedPassword(password, {
    fetchImpl: async (url, options) => {
      requestedUrl = url;
      requestOptions = options;
      return {
        ok: true,
        text: async () => `${hash.slice(5)}:1\n${'A'.repeat(35)}:2`,
      };
    },
  });

  assert.equal(result.compromised, true);
  assert.equal(new URL(requestedUrl).pathname, `/range/${hash.slice(0, 5)}`);
  assert.equal(requestedUrl.includes(password), false);
  assert.equal(requestOptions.headers['Add-Padding'], 'true');
});

test('compromised-password lookup distinguishes safe passwords and validates range responses', async () => {
  const hash = digest('another unique local password');
  const result = await checkCompromisedPassword('another unique local password', {
    fetchImpl: async () => ({ ok: true, text: async () => `${'A'.repeat(35)}:0` }),
  });
  assert.equal(result.compromised, false);

  await assert.rejects(
    checkCompromisedPassword('another unique local password', {
      fetchImpl: async () => ({ ok: true, text: async () => `${hash.slice(5)}:not-a-count` }),
    }),
    CompromisedPasswordServiceError,
  );
});

test('compromised-password lookup rejects outages by default and supports explicit fail-open mode', async () => {
  const fetchImpl = async () => { throw new Error('network unavailable'); };
  await assert.rejects(
    checkCompromisedPassword('a private candidate password', { fetchImpl }),
    CompromisedPasswordServiceError,
  );
  assert.deepEqual(
    await checkCompromisedPassword('a private candidate password', {
      fetchImpl,
      failureMode: 'allow',
    }),
    { compromised: false, unavailable: true },
  );
});
