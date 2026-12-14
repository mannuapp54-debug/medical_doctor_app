const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const {
  assertPasswordNotReused,
  PasswordReuseError,
  rememberPreviousPassword,
} = require('./password-history');

test('password history rejects the current password and the previous five hashes', async () => {
  const passwords = ['Current-Password-1!', 'Older-Password-2!'];
  const hashes = await Promise.all(passwords.map((password) => bcrypt.hash(password, 4)));
  const connection = {
    async execute(sql) {
      assert.match(sql, /LIMIT 5/);
      return [[{ passwordHash: hashes[1] }]];
    },
  };

  await assert.rejects(
    assertPasswordNotReused(connection, 'user', 'account-id', passwords[0], hashes[0]),
    PasswordReuseError,
  );
  await assert.rejects(
    assertPasswordNotReused(connection, 'user', 'account-id', passwords[1], hashes[0]),
    PasswordReuseError,
  );
  await assert.doesNotReject(
    assertPasswordNotReused(connection, 'user', 'account-id', 'New-Password-3!', hashes[0]),
  );
});

test('password history stores only hashes and prunes to five entries', async () => {
  const calls = [];
  const connection = {
    async execute(sql, parameters) {
      calls.push({ sql, parameters });
      return [{ affectedRows: 1 }];
    },
  };
  const previousHash = await bcrypt.hash('Previous-Password-4!', 4);

  await rememberPreviousPassword(connection, 'user', 'account-id', previousHash);

  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /INSERT INTO password_history/);
  assert.equal(calls[0].parameters[3], previousHash);
  assert.doesNotMatch(calls[0].parameters[3], /Previous-Password/);
  assert.match(calls[1].sql, /LIMIT 5/);
});
