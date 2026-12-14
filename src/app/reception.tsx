import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  checkInPortalAppointment,
  createPortalAppointment,
  createPortalPatient,
  fetchDoctorAvailability,
  fetchPortalAppointments,
  fetchPortalIdentity,
  fetchPortalPatients,
  fetchPortalQueue,
  fetchPortalQueueSummary,
  searchPortalAppointmentDoctors,
  updatePortalQueueStatus,
  type PortalQueueEntry,
} from '@/services/api';
import {
  DoctorButton,
  DoctorCard,
  DoctorField,
  DoctorMessage,
  doctorColors,
} from '@/components/doctor-portal-ui';

type Patient = Awaited<ReturnType<typeof fetchPortalPatients>>['patients'][number];
type Doctor = Awaited<ReturnType<typeof searchPortalAppointmentDoctors>>[number];
type Appointment = Awaited<ReturnType<typeof fetchPortalAppointments>>['appointments'][number];

function clinicToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export default function ReceptionScreen() {
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const [date, setDate] = useState(clinicToday);
  const [identity, setIdentity] = useState<Awaited<ReturnType<typeof fetchPortalIdentity>> | null>(null);
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof fetchPortalQueueSummary>> | null>(null);
  const [queue, setQueue] = useState<PortalQueueEntry[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [selectedDoctor, setSelectedDoctor] = useState<Doctor | null>(null);
  const [availability, setAvailability] = useState<{ key: string; times: string[] } | null>(null);
  const [selectedTime, setSelectedTime] = useState('');
  const [patientSearch, setPatientSearch] = useState('');
  const [doctorSearch, setDoctorSearch] = useState('');
  const [newPatientName, setNewPatientName] = useState('');
  const [newPatientPhone, setNewPatientPhone] = useState('');
  const [newPatientEmail, setNewPatientEmail] = useState('');
  const [appointmentReason, setAppointmentReason] = useState('');
  const [walkIn, setWalkIn] = useState(false);
  const [walkInReason, setWalkInReason] = useState('');
  const [receptionNote, setReceptionNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const availabilityKey = selectedDoctor && /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? `${selectedDoctor.id}:${date}`
    : null;
  const availableTimes = availability?.key === availabilityKey ? availability.times : [];

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const currentIdentity = await fetchPortalIdentity();
      if (!currentIdentity.permissions.includes('queue.view') ||
          !currentIdentity.permissions.includes('patients.view')) {
        throw new Error('Your account does not have reception and queue access.');
      }
      setIdentity(currentIdentity);
      const [nextSummary, nextQueue, appointmentPage] = await Promise.all([
        fetchPortalQueueSummary(date),
        fetchPortalQueue({ date }),
        fetchPortalAppointments({ page: 1, pageSize: 100, date, status: 'all' }),
      ]);
      setSummary(nextSummary);
      setQueue(nextQueue.queue);
      setAppointments(appointmentPage.appointments);
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : 'Unable to load reception data.';
      setError(message);
      if (message.toLowerCase().includes('login') || message.includes('does not have reception')) {
        router.replace('/admin/login');
      }
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    const initialReload = setTimeout(() => void reload(), 0);
    return () => clearTimeout(initialReload);
  }, [reload]);

  useEffect(() => {
    if (!availabilityKey || !selectedDoctor) return;
    let active = true;
    void fetchDoctorAvailability(selectedDoctor.id, date)
      .then((times) => {
        if (!active) return;
        setAvailability({ key: availabilityKey, times });
        setSelectedTime((current) => times.includes(current) ? current : '');
      })
      .catch((availabilityError: unknown) => {
        if (active) {
          setAvailability({ key: availabilityKey, times: [] });
          setError(availabilityError instanceof Error ? availabilityError.message : 'Unable to load available times.');
        }
      });
    return () => {
      active = false;
    };
  }, [availabilityKey, date, selectedDoctor]);

  const searchForPatients = async () => {
    setError(null);
    try {
      const result = await fetchPortalPatients({ page: 1, pageSize: 20, search: patientSearch.trim() });
      setPatients(result.patients);
      if (!result.patients.length) setNotice('No matching patients. Register a new patient below if appropriate.');
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : 'Unable to search patients.');
    }
  };

  const registerPatient = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const patient = await createPortalPatient({
        fullName: newPatientName.trim(),
        phone: newPatientPhone.trim(),
        email: newPatientEmail.trim() || undefined,
      });
      setSelectedPatient(patient);
      setPatients([]);
      setNewPatientName('');
      setNewPatientPhone('');
      setNewPatientEmail('');
      setNotice(`Registered ${patient.fullName} (${patient.patientCode}).`);
    } catch (registrationError) {
      setError(registrationError instanceof Error ? registrationError.message : 'Unable to register patient.');
    } finally {
      setSaving(false);
    }
  };

  const searchForDoctors = async () => {
    setError(null);
    try {
      setDoctors(await searchPortalAppointmentDoctors(doctorSearch.trim()));
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : 'Unable to search doctors.');
    }
  };

  const bookAppointment = async () => {
    if (!selectedPatient || !selectedDoctor || !selectedTime) {
      setError('Select a patient, doctor and available appointment time.');
      return;
    }
    if (walkIn && walkInReason.trim().length < 5) {
      setError('Enter an audit reason of at least five characters for a walk-in.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const result = await createPortalAppointment({
        patientId: selectedPatient.id,
        doctorId: selectedDoctor.id,
        date,
        time: selectedTime,
        reason: appointmentReason.trim(),
        walkIn,
        walkInReason: walkIn ? walkInReason.trim() : undefined,
        receptionNote: walkIn ? receptionNote.trim() : undefined,
      });
      setNotice(result.token
        ? `Walk-in checked in. Queue token ${result.token}.`
        : 'Appointment booked and confirmed.');
      setAppointmentReason('');
      setWalkInReason('');
      setReceptionNote('');
      setWalkIn(false);
      await reload();
    } catch (bookingError) {
      setError(bookingError instanceof Error ? bookingError.message : 'Unable to create appointment.');
    } finally {
      setSaving(false);
    }
  };

  const checkIn = async (appointment: Appointment) => {
    setWorkingId(appointment.id);
    setError(null);
    setNotice(null);
    try {
      const result = await checkInPortalAppointment(appointment.id, receptionNote.trim());
      setNotice(`Patient checked in. Queue token ${result.token}.`);
      setReceptionNote('');
      await reload();
    } catch (checkInError) {
      setError(checkInError instanceof Error ? checkInError.message : 'Unable to check in patient.');
    } finally {
      setWorkingId(null);
    }
  };

  const changeQueueStatus = async (
    entry: PortalQueueEntry,
    status: 'waiting' | 'called' | 'with_doctor' | 'completed' | 'cancelled' | 'no_show',
  ) => {
    setWorkingId(entry.id);
    setError(null);
    setNotice(null);
    try {
      const result = await updatePortalQueueStatus(entry.id, status, {
        ...(status === 'cancelled' ? { reason: 'Cancelled by reception' } : {}),
        ...(status === 'no_show' ? { reason: 'Patient did not arrive' } : {}),
      });
      setNotice(`Queue ${entry.token} updated to ${result.status.replace('_', ' ')}.`);
      await reload();
    } catch (statusError) {
      setError(statusError instanceof Error ? statusError.message : 'Unable to update queue.');
    } finally {
      setWorkingId(null);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={[styles.content, { maxWidth: wide ? 1200 : 760 }]}>
        <Pressable accessibilityRole="button" onPress={() => router.replace('/portal')} style={styles.back}>
          <Text style={styles.backText}>‹  Clinic portal</Text>
        </Pressable>
        <View style={[styles.header, wide && styles.headerWide]}>
          <View>
            <Text style={styles.eyebrow}>MANNU HEALTH CARE · RECEPTION</Text>
            <Text style={styles.title}>Reception & queue</Text>
            <Text style={styles.subtitle}>{identity?.displayName || 'Patient check-in, appointments and daily queue'}</Text>
          </View>
          <DoctorButton label="Queue display" onPress={() => router.push('/queue-display')} secondary />
        </View>

        {error ? <DoctorMessage error>{error}</DoctorMessage> : null}
        {notice ? <DoctorMessage>{notice}</DoctorMessage> : null}
        {loading && !summary ? <DoctorMessage>Loading live clinic data…</DoctorMessage> : null}

        {summary ? (
          <View style={[styles.metrics, wide && styles.metricsWide]}>
            {[
              ['Patients', summary.totalPatients],
              ['Appointments today', summary.appointmentsToday],
              ['Waiting', summary.waitingPatients],
              ['Checked in', summary.checkedInPatients],
              ['Completed', summary.completedVisits],
              ['Walk-ins', summary.walkInPatients],
            ].map(([label, value]) => (
              <DoctorCard key={String(label)}>
                <Text style={styles.metricValue}>{value}</Text>
                <Text style={styles.metricLabel}>{label}</Text>
              </DoctorCard>
            ))}
          </View>
        ) : null}

        <DoctorCard>
          <Text style={styles.sectionTitle}>Clinic date</Text>
          <DoctorField label="Queue date (YYYY-MM-DD)" value={date} onChangeText={setDate} placeholder="2026-12-09" />
          <DoctorButton label="Refresh reception data" onPress={() => void reload()} disabled={loading} secondary />
        </DoctorCard>

        <DoctorCard>
          <Text style={styles.sectionTitle}>Find or register a patient</Text>
          <DoctorField label="Search by name, phone or patient ID" value={patientSearch} onChangeText={setPatientSearch} placeholder="Patient name or phone" />
          <DoctorButton label="Search patients" onPress={() => void searchForPatients()} disabled={!patientSearch.trim()} secondary />
          {patients.map((patient) => (
            <Pressable
              key={patient.id}
              accessibilityRole="button"
              onPress={() => {
                setSelectedPatient(patient);
                setPatients([]);
              }}
              style={[styles.selectRow, selectedPatient?.id === patient.id && styles.selectedRow]}>
              <Text style={styles.patientName}>{patient.fullName}</Text>
              <Text style={styles.meta}>{patient.phone} · {patient.patientCode}</Text>
            </Pressable>
          ))}
          {selectedPatient ? (
            <DoctorMessage>Selected: {selectedPatient.fullName} · {selectedPatient.patientCode}</DoctorMessage>
          ) : null}
          <View style={[styles.formRow, wide && styles.formRowWide]}>
            <DoctorField label="New patient name" value={newPatientName} onChangeText={setNewPatientName} />
            <DoctorField label="Mobile number" value={newPatientPhone} onChangeText={setNewPatientPhone} placeholder="10–15 digits" />
          </View>
          <DoctorField label="Email (optional)" value={newPatientEmail} onChangeText={setNewPatientEmail} />
          <DoctorButton
            label={saving ? 'Saving…' : 'Register patient'}
            onPress={() => void registerPatient()}
            disabled={saving || !newPatientName.trim() || !newPatientPhone.trim()}
          />
        </DoctorCard>

        <DoctorCard>
          <Text style={styles.sectionTitle}>Create appointment or walk-in</Text>
          <DoctorField label="Find doctor" value={doctorSearch} onChangeText={setDoctorSearch} placeholder="Doctor name or specialty" />
          <DoctorButton label="Search doctors" onPress={() => void searchForDoctors()} disabled={doctorSearch.trim().length < 2} secondary />
          {doctors.map((doctor) => (
            <Pressable
              key={doctor.id}
              accessibilityRole="button"
              onPress={() => {
                setSelectedDoctor(doctor);
                setDoctors([]);
                setSelectedTime('');
              }}
              style={[styles.selectRow, selectedDoctor?.id === doctor.id && styles.selectedRow]}>
              <Text style={styles.patientName}>{doctor.name}</Text>
              <Text style={styles.meta}>{doctor.specialty} · Consultation fee {doctor.fee}</Text>
            </Pressable>
          ))}
          {selectedDoctor ? <DoctorMessage>Selected: {selectedDoctor.name} · {selectedDoctor.specialty}</DoctorMessage> : null}
          <DoctorField label="Appointment date (YYYY-MM-DD)" value={date} onChangeText={(value) => {
            setDate(value);
            setSelectedTime('');
          }} />
          <Text style={styles.label}>Available times</Text>
          {availableTimes.length ? (
            <View style={styles.times}>
              {availableTimes.map((time) => (
                <Pressable
                  key={time}
                  accessibilityRole="button"
                  accessibilityState={{ selected: selectedTime === time }}
                  onPress={() => setSelectedTime(time)}
                  style={[styles.time, selectedTime === time && styles.selectedTime]}>
                  <Text style={[styles.timeText, selectedTime === time && styles.selectedTimeText]}>{time}</Text>
                </Pressable>
              ))}
            </View>
          ) : <DoctorMessage>Select a doctor and date to load available times.</DoctorMessage>}
          <DoctorField label="Visit reason (optional)" value={appointmentReason} onChangeText={setAppointmentReason} multiline />
          <DoctorButton
            label={walkIn ? 'Walk-in exception enabled' : 'Create as walk-in'}
            onPress={() => setWalkIn((value) => !value)}
            secondary
          />
          {walkIn ? (
            <>
              <DoctorField label="Walk-in exception reason (required)" value={walkInReason} onChangeText={setWalkInReason} multiline />
              <DoctorField label="Reception note (optional)" value={receptionNote} onChangeText={setReceptionNote} multiline />
              <DoctorMessage>Walk-ins bypass the three-hour notice only. The doctor’s active schedule, leave and slot capacity still apply.</DoctorMessage>
            </>
          ) : null}
          <DoctorButton
            label={saving ? 'Booking…' : walkIn ? 'Book, check in and issue token' : 'Book appointment'}
            onPress={() => void bookAppointment()}
            disabled={saving || !selectedPatient || !selectedDoctor || !selectedTime || (walkIn && walkInReason.trim().length < 5)}
          />
        </DoctorCard>

        <DoctorCard>
          <Text style={styles.sectionTitle}>Today’s appointments</Text>
          {appointments.length ? appointments.map((appointment) => (
            <View key={appointment.id} style={styles.queueRow}>
              <View style={styles.rowDetails}>
                <Text style={styles.patientName}>{appointment.patientName}</Text>
                <Text style={styles.meta}>{appointment.time} · {appointment.doctorName} · {appointment.status.replace('_', ' ')}</Text>
                <Text style={styles.meta}>{appointment.phone} · Fee INR {appointment.fee.toFixed(2)}</Text>
                <Text style={styles.meta}>Reason: {appointment.reason.trim() || 'Not provided'} · Booked: {appointment.bookedAt}</Text>
              </View>
              {['pending','confirmed'].includes(appointment.status) ? (
                <DoctorButton
                  label={workingId === appointment.id ? 'Checking in…' : 'Check in'}
                  onPress={() => void checkIn(appointment)}
                  disabled={Boolean(workingId)}
                  secondary
                />
              ) : null}
            </View>
          )) : <DoctorMessage>No appointments for this date.</DoctorMessage>}
        </DoctorCard>

        <DoctorCard>
          <Text style={styles.sectionTitle}>Live queue</Text>
          {queue.length ? queue.map((entry) => (
            <View key={entry.id} style={styles.queueEntry}>
              <View style={styles.queueRow}>
                <View style={styles.rowDetails}>
                  <Text style={styles.patientName}>{entry.token} · {entry.patientName}</Text>
                  <Text style={styles.meta}>{entry.time} · {entry.doctorName} · {entry.queueStatus.replace('_', ' ')}</Text>
                  {entry.receptionNote ? <Text style={styles.meta}>Note: {entry.receptionNote}</Text> : null}
                </View>
              </View>
              <View style={styles.actions}>
                {entry.queueStatus === 'waiting' ? (
                  <DoctorButton label="Call patient" onPress={() => void changeQueueStatus(entry, 'called')} disabled={Boolean(workingId)} />
                ) : null}
                {entry.queueStatus === 'called' ? (
                  <>
                    <DoctorButton label="Start consultation" onPress={() => void changeQueueStatus(entry, 'with_doctor')} disabled={Boolean(workingId)} />
                    <DoctorButton label="Call again" onPress={() => void changeQueueStatus(entry, 'waiting')} disabled={Boolean(workingId)} secondary />
                  </>
                ) : null}
                {entry.queueStatus === 'with_doctor' ? (
                  <DoctorButton label="Complete visit" onPress={() => void changeQueueStatus(entry, 'completed')} disabled={Boolean(workingId)} />
                ) : null}
                {['waiting','called'].includes(entry.queueStatus) ? (
                  <>
                    <DoctorButton label="Mark no-show" onPress={() => void changeQueueStatus(entry, 'no_show')} disabled={Boolean(workingId)} secondary />
                    {identity?.permissions.includes('appointments.cancel') ? (
                      <DoctorButton label="Cancel appointment" onPress={() => void changeQueueStatus(entry, 'cancelled')} disabled={Boolean(workingId)} secondary />
                    ) : null}
                  </>
                ) : null}
              </View>
            </View>
          )) : <DoctorMessage>No patients are checked in for this date.</DoctorMessage>}
        </DoctorCard>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: doctorColors.background },
  content: { width: '100%', alignSelf: 'center', padding: 18, paddingBottom: 44, gap: 12 },
  back: { alignSelf: 'flex-start', paddingVertical: 6, paddingRight: 12 },
  backText: { color: doctorColors.green, fontWeight: '700' },
  header: { gap: 12, marginBottom: 4 },
  headerWide: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  eyebrow: { color: doctorColors.green, fontSize: 11, fontWeight: '800', letterSpacing: 1, marginBottom: 8 },
  title: { color: doctorColors.ink, fontSize: 28, fontWeight: '800' },
  subtitle: { color: doctorColors.muted, lineHeight: 21, marginTop: 6 },
  metrics: { gap: 8 },
  metricsWide: { flexDirection: 'row', flexWrap: 'wrap' },
  metricValue: { color: doctorColors.green, fontSize: 24, fontWeight: '800' },
  metricLabel: { color: doctorColors.muted, marginTop: 4 },
  sectionTitle: { color: doctorColors.ink, fontSize: 18, fontWeight: '800', marginBottom: 8 },
  formRow: { gap: 8 },
  formRowWide: { flexDirection: 'row' },
  selectRow: { borderColor: doctorColors.border, borderWidth: 1, borderRadius: 10, marginTop: 8, padding: 12 },
  selectedRow: { backgroundColor: '#E4F3F0', borderColor: doctorColors.green },
  patientName: { color: doctorColors.ink, fontWeight: '800' },
  meta: { color: doctorColors.muted, marginTop: 4 },
  label: { color: doctorColors.ink, fontSize: 13, fontWeight: '700', marginBottom: 8 },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  time: { borderColor: doctorColors.border, borderRadius: 8, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 9 },
  selectedTime: { backgroundColor: doctorColors.green, borderColor: doctorColors.green },
  timeText: { color: doctorColors.ink, fontWeight: '700' },
  selectedTimeText: { color: '#FFFFFF' },
  queueRow: { alignItems: 'center', borderTopColor: doctorColors.border, borderTopWidth: 1, flexDirection: 'row', gap: 10, justifyContent: 'space-between', paddingVertical: 10 },
  rowDetails: { flex: 1 },
  queueEntry: { borderTopColor: doctorColors.border, borderTopWidth: 1, paddingTop: 6 },
  actions: { gap: 8, paddingBottom: 12 },
});
