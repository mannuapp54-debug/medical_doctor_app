const clinicUtcOffsetMinutes = 5 * 60 + 30;
const bookingLeadTimeMs = 3 * 60 * 60 * 1000;

export const appointmentTimes = [
  '09:00 AM',
  '09:30 AM',
  '10:30 AM',
  '11:30 AM',
  '02:00 PM',
  '03:30 PM',
  '05:00 PM',
  '06:30 PM',
] as const;

export type AppointmentDateOption = {
  day: string;
  date: string;
  iso: string;
};

export function getUpcomingAppointmentDates(
  count = 5,
  now = new Date(),
): AppointmentDateOption[] {
  const clinicNow = new Date(now.getTime() + clinicUtcOffsetMinutes * 60 * 1000);
  const year = clinicNow.getUTCFullYear();
  const month = clinicNow.getUTCMonth();
  const day = clinicNow.getUTCDate();
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, month, day + index));
    const iso = date.toISOString().slice(0, 10);
    return {
      day: weekdays[date.getUTCDay()],
      date: iso.slice(-2),
      iso,
    };
  });
}

export function isAppointmentTimeBookable(date: string, time: string, now = new Date()) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(time);
  if (!dateMatch || !timeMatch) return false;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour12 = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (month < 1 || month > 12 || hour12 < 1 || hour12 > 12 || minute > 59) return false;

  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() !== month - 1 ||
    calendarDate.getUTCDate() !== day
  ) {
    return false;
  }

  const hour24 = (hour12 % 12) + (timeMatch[3] === 'PM' ? 12 : 0);
  const appointmentAt =
    Date.UTC(year, month - 1, day, hour24, minute) - clinicUtcOffsetMinutes * 60 * 1000;
  return appointmentAt >= now.getTime() + bookingLeadTimeMs;
}
