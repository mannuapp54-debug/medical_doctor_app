const assert = require('node:assert/strict');
const test = require('node:test');
const {
  canDoctorLogIn,
  canAmendPrescription,
  canFinalizeConsultation,
  clinicalVitalsWithBmi,
  generateScheduleTimes,
  isDoctorAssigned,
  isOnApprovedLeave,
  isSessionLive,
  nextPrescriptionVersion,
  scheduleConflictsWithAppointments,
  scheduleContainsTime,
  snapshotPrescription,
} = require('./doctor-portal-domain');

test('doctor login requires an active user, doctor account, doctor profile, and role', () => {
  assert.equal(canDoctorLogIn({
    hasDoctorRole: true,
    userActive: true,
    accountActive: true,
    doctorActive: true,
  }), true);
  assert.equal(canDoctorLogIn({
    hasDoctorRole: true,
    userActive: true,
    accountActive: false,
    doctorActive: true,
  }), false);
});

test('appointment access requires an exact doctor assignment', () => {
  assert.equal(isDoctorAssigned('doc-a', 'doc-a'), true);
  assert.equal(isDoctorAssigned('doc-a', 'doc-b'), false);
});

test('revoked and expired API sessions are rejected', () => {
  assert.equal(isSessionLive(1, null), true);
  assert.equal(isSessionLive(0, null), false);
  assert.equal(isSessionLive(1000, new Date()), false);
});

test('consultations finalize only from drafts and prescriptions use immutable amendment versions', () => {
  assert.equal(canFinalizeConsultation('draft'), true);
  assert.equal(canFinalizeConsultation('finalized'), false);
  assert.equal(canAmendPrescription('finalized'), true);
  assert.equal(nextPrescriptionVersion(3), 4);
});

test('clinical BMI is calculated from valid height and weight and omitted when either is unavailable', () => {
  assert.equal(clinicalVitalsWithBmi({ heightCm: 170, weight: 65 }).bmi, 22.5);
  assert.equal(clinicalVitalsWithBmi({ heightCm: 0, weight: 65 }).bmi, null);
  assert.equal(clinicalVitalsWithBmi({ heightCm: 170, weight: null }).bmi, null);
});

test('schedule rejects break slots and schedule edits that would strand appointments', () => {
  const schedule = {
    weekday: 1,
    startTime: '09:00',
    endTime: '17:00',
    breakStart: '12:00',
    breakEnd: '13:00',
    isActive: true,
  };
  assert.equal(scheduleContainsTime(schedule, '11:30 AM'), true);
  assert.equal(scheduleContainsTime(schedule, '12:00 PM'), false);
  assert.deepEqual(scheduleConflictsWithAppointments([schedule], [
    { date: '2026-12-07', time: '11:30 AM' },
    { date: '2026-12-07', time: '01:30 PM' },
  ]), []);
  assert.equal(scheduleConflictsWithAppointments([], [
    { date: '2026-12-07', time: '11:30 AM' },
  ]).length, 1);
  assert.deepEqual(generateScheduleTimes({
    startTime: '09:00',
    endTime: '11:00',
    slotMinutes: 30,
    breakStart: '09:45',
    breakEnd: '10:15',
  }), ['9:00 AM', '10:30 AM']);
});

test('only approved leave blocks booking dates', () => {
  const leaves = [
    { startDate: '2026-12-10', endDate: '2026-12-12', status: 'pending' },
    { startDate: '2026-12-20', endDate: '2026-12-22', status: 'approved' },
  ];
  assert.equal(isOnApprovedLeave('2026-12-11', leaves), false);
  assert.equal(isOnApprovedLeave('2026-12-21', leaves), true);
});

test('prescription snapshots retain item details for amendments', () => {
  const snapshot = snapshotPrescription({ instructions: 'Review in one week' }, [{
    medicationName: 'Example',
    strength: '10 mg',
    dosage: '1 tablet',
    frequency: 'Daily',
    duration: '7 days',
    route: 'oral',
    foodInstruction: 'after_food',
    instructions: 'Evening',
  }]);
  assert.equal(snapshot.items[0].strength, '10 mg');
  assert.equal(snapshot.items[0].foodInstruction, 'after_food');
});
