const assert = require('node:assert/strict');
const test = require('node:test');
const {
  canAccessPatientRecord,
  canManagePatientRecord,
  isPatientOnlyAccount,
} = require('./patient-access');

test('patient-only role detection keeps mixed staff accounts under their staff permissions', () => {
  assert.equal(isPatientOnlyAccount(['patient']), true);
  assert.equal(isPatientOnlyAccount(['patient', 'receptionist']), false);
  assert.equal(isPatientOnlyAccount(['receptionist']), false);
});

test('patient may access and manage only their own record or an authorized grant', () => {
  assert.equal(canAccessPatientRecord({
    roles: ['patient'], permissions: ['patients.view'], isOwner: true, hasGrant: false,
  }), true);
  assert.equal(canAccessPatientRecord({
    roles: ['patient'], permissions: ['patients.view'], isOwner: false, hasGrant: false,
  }), false);
  assert.equal(canManagePatientRecord({
    roles: ['patient'], permissions: ['patients.edit'], isOwner: false, hasManageGrant: false,
  }), false);
  assert.equal(canManagePatientRecord({
    roles: ['patient'], permissions: [], isOwner: false, hasManageGrant: true,
  }), true);
});

test('doctor cannot access patient records without explicit authorization', () => {
  assert.equal(canAccessPatientRecord({
    roles: ['doctor'], permissions: ['patients.view'], isOwner: false, hasGrant: false,
  }), false);
  assert.equal(canManagePatientRecord({
    roles: ['doctor'], permissions: ['patients.edit'], isOwner: false, hasManageGrant: false,
  }), false);
  assert.equal(canAccessPatientRecord({
    roles: ['doctor'], permissions: [], isOwner: false, hasGrant: true,
  }), true);
});

test('staff with scoped patient permissions and Super Admin have expected access', () => {
  assert.equal(canAccessPatientRecord({
    roles: ['receptionist'], permissions: ['patients.view'], isOwner: false, hasGrant: false,
  }), true);
  assert.equal(canManagePatientRecord({
    roles: ['receptionist'], permissions: ['patients.edit'], isOwner: false, hasManageGrant: false,
  }), true);
  assert.equal(canManagePatientRecord({
    roles: ['super_admin'], permissions: [], isOwner: false, hasManageGrant: false,
  }), true);
});
