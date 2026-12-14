const assert = require('node:assert/strict');
const test = require('node:test');
const { isValidAdminPassword } = require('./password-policy');

test('accepts a password meeting the admin password policy', () => {
  assert.equal(isValidAdminPassword('Abcd1234!xyz89'), true);
});

test('rejects passwords that are too short, too simple, or too long', () => {
  assert.equal(isValidAdminPassword('Abc123!xyz'), false);
  assert.equal(isValidAdminPassword('12345678901234'), false);
  assert.equal(isValidAdminPassword(`${'A'.repeat(71)}1!`), false);
});
