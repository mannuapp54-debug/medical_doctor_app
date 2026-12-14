const assert = require('node:assert/strict');
const test = require('node:test');
const {
  DEFAULT_APPOINTMENT_TIMES,
  isAppointmentBookable,
  isAppointmentNotPast,
} = require('./appointment-availability');

test('allows a slot exactly three hours ahead in India Standard Time', () => {
  const now = new Date('2026-12-08T00:30:00.000Z');

  assert.equal(isAppointmentBookable('2026-12-08', '09:00 AM', now), true);
});

test('rejects slots less than three hours away or already passed', () => {
  const now = new Date('2026-12-08T00:31:00.000Z');

  assert.equal(isAppointmentBookable('2026-12-08', '09:00 AM', now), false);
  assert.equal(isAppointmentBookable('2026-12-08', '08:30 AM', now), false);
  assert.equal(isAppointmentBookable('2026-12-07', '06:30 PM', now), false);
});

test('allows future-day slots and rejects invalid date or time values', () => {
  const now = new Date('2026-12-08T00:30:00.000Z');

  assert.equal(isAppointmentBookable('2026-12-09', '09:00 AM', now), true);
  assert.equal(isAppointmentBookable('2026-02-30', '09:00 AM', now), false);
  assert.equal(isAppointmentBookable('2026-12-08', '25:00 PM', now), false);
});

test('allows authorized walk-ins to use only valid non-past appointment times', () => {
  const now = new Date('2026-12-08T03:01:00.000Z');
  assert.equal(isAppointmentNotPast('2026-12-08', '09:00 AM', now), true);
  assert.equal(isAppointmentNotPast('2026-12-08', '08:30 AM', now), false);
  assert.equal(isAppointmentNotPast('2026-12-08', '25:00 PM', now), false);
  assert.deepEqual(DEFAULT_APPOINTMENT_TIMES, [
    '09:00 AM', '09:30 AM', '10:30 AM', '11:30 AM',
    '02:00 PM', '03:30 PM', '05:00 PM', '06:30 PM',
  ]);
});
