const assert = require('node:assert/strict');
const test = require('node:test');
const {
  canCancelAppointment,
  getStatusAfterMarkingVisited,
} = require('./appointment-status');

test('only confirmed appointments can be newly marked visited', () => {
  assert.equal(getStatusAfterMarkingVisited('confirmed'), 'visited');
  assert.equal(getStatusAfterMarkingVisited('cancelled'), null);
});

test('marking an already visited appointment is idempotent', () => {
  assert.equal(getStatusAfterMarkingVisited('visited'), 'visited');
});

test('visited appointments cannot be cancelled while cancelled ones remain idempotent', () => {
  assert.equal(canCancelAppointment('confirmed'), true);
  assert.equal(canCancelAppointment('cancelled'), true);
  assert.equal(canCancelAppointment('visited'), false);
});
