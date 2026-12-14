const crypto = require('node:crypto');

class CompromisedPasswordServiceError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CompromisedPasswordServiceError';
    this.status = 503;
  }
}

class CompromisedPasswordError extends Error {
  constructor() {
    super('Choose a password that has not appeared in known data breaches.');
    this.name = 'CompromisedPasswordError';
    this.status = 400;
  }
}

async function checkCompromisedPassword(password, options = {}) {
  const mode = options.failureMode || process.env.COMPROMISED_PASSWORD_FAILURE_MODE || 'reject';
  if (!['reject', 'allow'].includes(mode)) {
    throw new Error('COMPROMISED_PASSWORD_FAILURE_MODE must be "reject" or "allow".');
  }
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return handleUnavailable(mode, new Error('Fetch is unavailable.'));
  }

  const digest = crypto.createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  const prefix = digest.slice(0, 5);
  const suffix = digest.slice(5);
  try {
    const response = await fetchImpl(
      `https://api.pwnedpasswords.com/range/${prefix}`,
      {
        headers: {
          'Add-Padding': 'true',
          'User-Agent': 'MannuHealthCare-PasswordSecurity/1.0',
        },
        signal: AbortSignal.timeout(options.timeoutMs || 3000),
      },
    );
    if (!response.ok) {
      throw new Error(`Password breach lookup returned HTTP ${response.status}.`);
    }
    const responseText = await response.text();
    let compromised = false;
    for (const line of responseText.split(/\r?\n/)) {
      const match = /^([A-F0-9]{35}):(\d+)$/i.exec(line.trim());
      if (!match) {
        if (line.trim()) throw new Error('Password breach lookup returned an invalid response.');
        continue;
      }
      if (match[1].toUpperCase() === suffix) compromised = true;
    }
    return { compromised, unavailable: false };
  } catch (error) {
    return handleUnavailable(mode, error);
  }
}

function handleUnavailable(mode, cause) {
  if (mode === 'allow') return { compromised: false, unavailable: true };
  throw new CompromisedPasswordServiceError(
    'Unable to verify this password against the compromised-password list. Try again later.',
    { cause },
  );
}

async function assertPasswordNotCompromised(password, options) {
  const result = await checkCompromisedPassword(password, options);
  if (result.compromised) throw new CompromisedPasswordError();
  if (result.unavailable) {
    console.warn('Compromised-password lookup unavailable; explicitly configured fail-open policy used.');
  }
}

module.exports = {
  assertPasswordNotCompromised,
  checkCompromisedPassword,
  CompromisedPasswordError,
  CompromisedPasswordServiceError,
};
