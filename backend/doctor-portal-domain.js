function canDoctorLogIn({ hasDoctorRole, userActive, accountActive, doctorActive }) {
  return Boolean(hasDoctorRole && userActive && accountActive && doctorActive);
}

function isSessionLive(remainingMicroseconds, revokedAt) {
  return Number(remainingMicroseconds) > 0 && revokedAt === null;
}

function canFinalizeConsultation(status) {
  return status === 'draft';
}

function clinicalVitalsWithBmi(vitals) {
  const heightCm = Number(vitals.heightCm);
  const weight = Number(vitals.weight);
  const bmi = Number.isFinite(heightCm) && heightCm > 0 && Number.isFinite(weight) && weight > 0
    ? Math.round((weight / ((heightCm / 100) ** 2)) * 10) / 10
    : null;
  return { ...vitals, bmi };
}

function canAmendPrescription(status) {
  return status === 'finalized' || status === 'amended';
}

function nextPrescriptionVersion(version) {
  return Number(version) + 1;
}

function isDoctorAssigned(doctorId, resourceDoctorId) {
  return Boolean(doctorId && resourceDoctorId && doctorId === resourceDoctorId);
}

function timeToMinutes(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function appointmentTimeToMinutes(value) {
  const match = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 1 || hour > 12 || minute > 59) return null;
  return (hour % 12 + (match[3] === 'PM' ? 12 : 0)) * 60 + minute;
}

function minutesToAppointmentTime(value) {
  const hour24 = Math.floor(value / 60);
  const minute = value % 60;
  const suffix = hour24 < 12 ? 'AM' : 'PM';
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

function scheduleContainsTime(schedule, time) {
  const slot = appointmentTimeToMinutes(time);
  const start = timeToMinutes(schedule.startTime);
  const end = timeToMinutes(schedule.endTime);
  const breakStart = schedule.breakStart ? timeToMinutes(schedule.breakStart) : null;
  const breakEnd = schedule.breakEnd ? timeToMinutes(schedule.breakEnd) : null;
  const duration = Number(schedule.slotMinutes || 30);
  if (
    slot === null ||
    start === null ||
    end === null ||
    !Number.isInteger(duration) ||
    duration < 1 ||
    start >= end ||
    slot < start ||
    slot + duration > end ||
    (slot - start) % duration !== 0
  ) {
    return false;
  }
  if ((breakStart === null) !== (breakEnd === null)) return false;
  return breakStart === null || slot + duration <= breakStart || slot >= breakEnd;
}

function generateScheduleTimes(schedule) {
  const start = timeToMinutes(schedule.startTime);
  const end = timeToMinutes(schedule.endTime);
  const duration = Number(schedule.slotMinutes || 30);
  if (start === null || end === null || !Number.isInteger(duration) || duration < 1) return [];
  const slots = [];
  for (let slot = start; slot + duration <= end; slot += duration) {
    const time = minutesToAppointmentTime(slot);
    if (scheduleContainsTime(schedule, time)) slots.push(time);
  }
  return slots;
}

function scheduleConflictsWithAppointments(schedules, appointments) {
  return appointments.filter((appointment) => {
    const weekday = new Date(`${appointment.date}T00:00:00Z`).getUTCDay();
    const matchingSchedules = schedules.filter((schedule) =>
      Number(schedule.weekday) === weekday && Boolean(schedule.isActive),
    );
    return !matchingSchedules.some((schedule) => scheduleContainsTime(schedule, appointment.time));
  });
}

function isOnApprovedLeave(date, leaves) {
  return leaves.some((leave) => leave.status === 'approved' && date >= leave.startDate && date <= leave.endDate);
}

function snapshotPrescription(prescription, items) {
  return {
    instructions: prescription.instructions,
    items: items.map((item) => ({
      medicationName: item.medicationName,
      strength: item.strength,
      dosage: item.dosage,
      frequency: item.frequency,
      duration: item.duration,
      route: item.route,
      foodInstruction: item.foodInstruction,
      instructions: item.instructions,
    })),
  };
}

module.exports = {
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
};
