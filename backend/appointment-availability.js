const bookingLeadTimeMs = 3 * 60 * 60 * 1000;
const clinicUtcOffsetMinutes = 5 * 60 + 30;
const DEFAULT_APPOINTMENT_TIMES = Object.freeze([
  '09:00 AM',
  '09:30 AM',
  '10:30 AM',
  '11:30 AM',
  '02:00 PM',
  '03:30 PM',
  '05:00 PM',
  '06:30 PM',
]);

function appointmentTimestamp(date, time) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(time);
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour12 = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (month < 1 || month > 12 || hour12 < 1 || hour12 > 12 || minute > 59) return null;

  const localDate = new Date(Date.UTC(year, month - 1, day));
  if (
    localDate.getUTCFullYear() !== year ||
    localDate.getUTCMonth() !== month - 1 ||
    localDate.getUTCDate() !== day
  ) {
    return null;
  }

  const hour24 = (hour12 % 12) + (timeMatch[3] === 'PM' ? 12 : 0);
  return Date.UTC(year, month - 1, day, hour24, minute) - clinicUtcOffsetMinutes * 60 * 1000;
}

function isAppointmentBookable(date, time, now = new Date()) {
  const appointmentAt = appointmentTimestamp(date, time);
  return appointmentAt !== null && appointmentAt >= now.getTime() + bookingLeadTimeMs;
}

function isAppointmentNotPast(date, time, now = new Date()) {
  const appointmentAt = appointmentTimestamp(date, time);
  return appointmentAt !== null && appointmentAt >= now.getTime();
}

module.exports = { DEFAULT_APPOINTMENT_TIMES, isAppointmentBookable, isAppointmentNotPast };
