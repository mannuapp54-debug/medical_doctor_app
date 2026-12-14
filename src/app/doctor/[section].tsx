import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import {
  DoctorButton,
  DoctorCard,
  DoctorField,
  DoctorMessage,
  DoctorPage,
  doctorColors,
} from '@/components/doctor-portal-ui';
import {
  fetchDoctorAppointments,
  fetchDoctorDashboard,
  fetchDoctorFollowUps,
  fetchDoctorLeaves,
  fetchDoctorPatients,
  fetchDoctorSchedule,
  fetchDoctorIdentity,
  requestDoctorLeave,
  saveDoctorSchedule,
  updateDoctorAppointmentStatus,
  changeDoctorPassword,
  logoutDoctor,
  type DoctorAppointment,
  type DoctorDashboard,
  type DoctorPatient,
  type DoctorSchedule,
} from '@/services/api';

type Leave = { id: string; startDate: string; endDate: string; reason: string; status: string };
type FollowUp = { id: string; patientId: string; patientName: string; followUpDate: string; instructions: string; status: string };
const sectionTitles: Record<string, string> = {
  appointments: 'Appointments',
  patients: 'My patients',
  reports: 'Patient reports',
  profile: 'Doctor profile',
  schedule: 'Weekly schedule',
  leaves: 'Leave requests',
  'follow-ups': 'Follow-up management',
};
const weekDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export default function DoctorSectionScreen() {
  const { section: sectionParam } = useLocalSearchParams<{ section: string }>();
  const section = Array.isArray(sectionParam) ? sectionParam[0] : sectionParam;
  const [appointments, setAppointments] = useState<DoctorAppointment[]>([]);
  const [appointmentTotal, setAppointmentTotal] = useState(0);
  const [appointmentPage, setAppointmentPage] = useState(1);
  const [patients, setPatients] = useState<DoctorPatient[]>([]);
  const [patientTotal, setPatientTotal] = useState(0);
  const [patientPage, setPatientPage] = useState(1);
  const [patientSearch, setPatientSearch] = useState('');
  const [reportDashboard, setReportDashboard] = useState<DoctorDashboard | null>(null);
  const [doctorName, setDoctorName] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [schedules, setSchedules] = useState<DoctorSchedule[]>([]);
  const [leaves, setLeaves] = useState<Leave[]>([]);
  const [followUps, setFollowUps] = useState<FollowUp[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const fetchSection = async () => {
      try {
        if (section === 'appointments') {
          const result = await fetchDoctorAppointments({ page: appointmentPage, pageSize: 30 });
          if (active) {
            setAppointments(result.appointments);
            setAppointmentTotal(result.total);
          }
        } else if (section === 'patients') {
          const result = await fetchDoctorPatients({ page: patientPage, pageSize: 30 });
          if (active) {
            setPatients(result.patients);
            setPatientTotal(result.total);
          }
        } else if (section === 'reports') {
          const dashboard = await fetchDoctorDashboard();
          if (active) setReportDashboard(dashboard);
        } else if (section === 'profile') {
          const identity = await fetchDoctorIdentity();
          if (active) setDoctorName(identity.doctorName);
        } else if (section === 'schedule') {
          const result = await fetchDoctorSchedule();
          if (active) setSchedules(result);
        } else if (section === 'leaves') {
          const result = await fetchDoctorLeaves();
          if (active) setLeaves(result);
        } else if (section === 'follow-ups') {
          const result = await fetchDoctorFollowUps();
          if (active) setFollowUps(result);
        } else if (active) {
          setError('This doctor portal section does not exist.');
        }
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Unable to load this section.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void fetchSection();
    return () => {
      active = false;
    };
  }, [section, appointmentPage, patientPage]);

  const updateSchedule = (index: number, patch: Partial<DoctorSchedule>) => {
    setSchedules((current) => current.map((item, itemIndex) =>
      itemIndex === index ? { ...item, ...patch } : item,
    ));
  };

  const saveSchedule = async () => {
    setSaving(true);
    setError(null);
    try {
      const saved = await saveDoctorSchedule(schedules);
      setSchedules(saved.schedules);
      setNotice('Schedule saved. Existing appointments were preserved.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save schedule.');
    } finally {
      setSaving(false);
    }
  };

  const submitLeave = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await requestDoctorLeave({ startDate, endDate, reason });
      setStartDate('');
      setEndDate('');
      setReason('');
      setNotice('Leave request submitted for administrator review.');
      setLeaves(await fetchDoctorLeaves());
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Unable to submit leave.');
    } finally {
      setSaving(false);
    }
  };

  const markVisited = async (appointment: DoctorAppointment) => {
    setSaving(true);
    setError(null);
    try {
      await updateDoctorAppointmentStatus(appointment.id, 'visited');
      setAppointments((current) => current.map((item) =>
        item.id === appointment.id ? { ...item, status: 'visited' } : item,
      ));
      setNotice('Appointment marked as visited. The status change is recorded in its history.');
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Unable to update appointment.');
    } finally {
      setSaving(false);
    }
  };

  const updatePassword = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await changeDoctorPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setPasswordNotice('Password changed. Your other sessions have been revoked.');
    } catch (passwordError) {
      setError(passwordError instanceof Error ? passwordError.message : 'Unable to change password.');
    } finally {
      setSaving(false);
    }
  };

  const signOut = async () => {
    try {
      await logoutDoctor();
      router.replace('/doctor/login');
    } catch (logoutError) {
      setError(logoutError instanceof Error ? logoutError.message : 'Unable to sign out.');
    }
  };

  const filteredPatients = patients.filter((patient) => {
    const query = patientSearch.trim().toLowerCase();
    return !query || [patient.fullName, patient.patientCode, patient.phone]
      .some((value) => value.toLowerCase().includes(query));
  });
  const pageSize = 30;
  const title = sectionTitles[section || ''] || 'Doctor portal';
  const activeTab = section === 'appointments' || section === 'patients' || section === 'reports' || section === 'profile'
    ? section
    : undefined;
  return (
    <DoctorPage title={title} subtitle="Your assigned clinic information" activeTab={activeTab}>
      {loading ? <DoctorMessage>Loading…</DoctorMessage> : null}
      {error ? <DoctorMessage error>{error}</DoctorMessage> : null}
      {notice ? <DoctorMessage>{notice}</DoctorMessage> : null}
      {section === 'appointments' && !loading && !appointments.length ? (
        <DoctorMessage>No appointments are assigned to your doctor account yet.</DoctorMessage>
      ) : null}
      {section === 'appointments' && !loading && appointments.map((appointment) => (
        <DoctorCard key={appointment.id}>
          <Text style={{ color: doctorColors.ink, fontSize: 16, fontWeight: '800' }}>{appointment.patientName}</Text>
          <Text style={{ color: doctorColors.muted, marginTop: 4 }}>{appointment.date} · {appointment.time} · {appointment.status.replace('_', ' ')}</Text>
          <Text style={{ color: doctorColors.muted, marginTop: 4 }}>Phone: {appointment.phone}</Text>
          <Text style={{ color: doctorColors.muted, marginTop: 4 }}>{appointment.reason || 'No visit reason provided'}</Text>
          <DoctorButton
            label="View patient and visit details"
            onPress={() => router.push(`/doctor/appointment/${appointment.id}`)}
            secondary
          />
          {['confirmed', 'checked_in'].includes(appointment.status) ? (
            <DoctorButton
              label={saving ? 'Updating…' : 'Mark visited'}
              onPress={() => void markVisited(appointment)}
              disabled={saving}
            />
          ) : null}
        </DoctorCard>
      ))}
      {section === 'appointments' && !loading && appointmentTotal > pageSize ? (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <DoctorButton
              label="Previous"
              onPress={() => setAppointmentPage((current) => Math.max(1, current - 1))}
              disabled={appointmentPage === 1}
              secondary
            />
          </View>
          <View style={{ flex: 1 }}>
            <DoctorButton
              label="Next"
              onPress={() => setAppointmentPage((current) => current + 1)}
              disabled={appointmentPage * pageSize >= appointmentTotal}
              secondary
            />
          </View>
        </View>
      ) : null}
      {section === 'patients' && !loading ? (
        <>
          <DoctorField
            label="Find a patient"
            value={patientSearch}
            onChangeText={setPatientSearch}
            placeholder="Search name, patient ID or phone"
          />
          {!filteredPatients.length ? (
            <DoctorMessage>
              {patientSearch ? 'No patients match this search on the current page.' : 'No patient profiles are linked to your appointments yet.'}
            </DoctorMessage>
          ) : filteredPatients.map((patient) => (
            <DoctorCard key={patient.patientId}>
              <Text style={{ color: doctorColors.ink, fontSize: 16, fontWeight: '800' }}>{patient.fullName}</Text>
              <Text style={{ color: doctorColors.muted, marginTop: 5 }}>
                Patient ID: {patient.patientCode} · Phone: {patient.phone}
              </Text>
              <Text style={{ color: doctorColors.muted, marginTop: 5 }}>
                Appointments: {patient.appointmentCount} · Visited/completed: {patient.visitedCount}
              </Text>
              <Text style={{ color: doctorColors.muted, marginTop: 5 }}>
                Latest appointment: {patient.lastAppointmentDate} · {patient.lastAppointmentStatus.replace('_', ' ')}
              </Text>
              <DoctorButton
                label="Open medical record and visit history"
                onPress={() => router.push(`/doctor/patient/${patient.patientId}`)}
                secondary
              />
            </DoctorCard>
          ))}
          {patientTotal > pageSize ? (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <DoctorButton
                  label="Previous"
                  onPress={() => setPatientPage((current) => Math.max(1, current - 1))}
                  disabled={patientPage === 1}
                  secondary
                />
              </View>
              <View style={{ flex: 1 }}>
                <DoctorButton
                  label="Next"
                  onPress={() => setPatientPage((current) => current + 1)}
                  disabled={patientPage * pageSize >= patientTotal}
                  secondary
                />
              </View>
            </View>
          ) : null}
        </>
      ) : null}
      {section === 'reports' && !loading && reportDashboard ? (
        <>
          <DoctorMessage>Recent appointment and consultation activity for {reportDashboard.date}.</DoctorMessage>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontSize: 16, fontWeight: '800' }}>Clinic totals</Text>
            {Object.entries(reportDashboard.metrics).map(([key, value]) => (
              <Text key={key} style={{ color: doctorColors.muted, marginTop: 7 }}>
                {key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}: {value}
              </Text>
            ))}
          </DoctorCard>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontSize: 16, fontWeight: '800' }}>Recent appointments</Text>
            {reportDashboard.recentActivity.length ? reportDashboard.recentActivity.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                onPress={() => router.push(`/doctor/appointment/${item.id}`)}
                style={{ borderTopColor: '#EEF2F7', borderTopWidth: 1, marginTop: 8, paddingVertical: 9 }}>
                <Text style={{ color: doctorColors.ink, fontWeight: '700' }}>{item.patientName}</Text>
                <Text style={{ color: doctorColors.muted, marginTop: 3 }}>
                  {item.date} · {item.time} · {item.status.replace('_', ' ')}
                </Text>
              </Pressable>
            )) : <DoctorMessage>No appointment activity has been recorded yet.</DoctorMessage>}
          </DoctorCard>
        </>
      ) : null}
      {section === 'profile' && !loading ? (
        <>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontSize: 17, fontWeight: '800' }}>{doctorName}</Text>
            <Text style={{ color: doctorColors.muted, marginTop: 5 }}>Authenticated doctor account</Text>
          </DoctorCard>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontSize: 17, fontWeight: '800', marginBottom: 8 }}>Change password</Text>
            <DoctorField label="Current password" value={currentPassword} onChangeText={setCurrentPassword} secureTextEntry />
            <DoctorField label="New password (14+ characters)" value={newPassword} onChangeText={setNewPassword} secureTextEntry />
            {passwordNotice ? <DoctorMessage>{passwordNotice}</DoctorMessage> : null}
            <DoctorButton label={saving ? 'Updating…' : 'Update password'} onPress={() => void updatePassword()} disabled={saving} />
          </DoctorCard>
          <DoctorButton label="Sign out" onPress={() => void signOut()} secondary />
        </>
      ) : null}
      {section === 'schedule' && !loading ? (
        <>
          {schedules.map((schedule, index) => (
            <DoctorCard key={`${schedule.weekday}-${schedule.startTime}-${index}`}>
              <Text style={{ color: doctorColors.ink, fontWeight: '800', marginBottom: 8 }}>
                Availability window {index + 1} · {weekDays[schedule.weekday]}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <View style={{ flexGrow: 1, flexBasis: 140 }}>
                  <DoctorField label="Weekday (0 Sunday–6 Saturday)" value={String(schedule.weekday)} onChangeText={(value) => updateSchedule(index, { weekday: Number(value) })} />
                </View>
                <View style={{ flexGrow: 1, flexBasis: 120 }}>
                  <DoctorField label="Start (24h)" value={schedule.startTime} onChangeText={(value) => updateSchedule(index, { startTime: value })} placeholder="09:00" />
                </View>
                <View style={{ flexGrow: 1, flexBasis: 120 }}>
                  <DoctorField label="End (24h)" value={schedule.endTime} onChangeText={(value) => updateSchedule(index, { endTime: value })} placeholder="17:00" />
                </View>
                <View style={{ flexGrow: 1, flexBasis: 120 }}>
                  <DoctorField label="Break start" value={schedule.breakStart || ''} onChangeText={(value) => updateSchedule(index, { breakStart: value || null })} placeholder="12:00" />
                </View>
                <View style={{ flexGrow: 1, flexBasis: 120 }}>
                  <DoctorField label="Break end" value={schedule.breakEnd || ''} onChangeText={(value) => updateSchedule(index, { breakEnd: value || null })} placeholder="13:00" />
                </View>
                <View style={{ flexGrow: 1, flexBasis: 120 }}>
                  <DoctorField label="Slot minutes" value={String(schedule.slotMinutes)} onChangeText={(value) => updateSchedule(index, { slotMinutes: Number(value) })} />
                </View>
                <View style={{ flexGrow: 1, flexBasis: 120 }}>
                  <DoctorField label="Capacity per slot" value={String(schedule.capacity)} onChangeText={(value) => updateSchedule(index, { capacity: Number(value) })} />
                </View>
              </View>
              <DoctorButton
                label={schedule.isActive ? 'Active · tap to deactivate' : 'Inactive · tap to activate'}
                onPress={() => updateSchedule(index, { isActive: !schedule.isActive })}
                secondary
              />
              <DoctorButton label="Remove window" onPress={() => setSchedules((current) => current.filter((_, itemIndex) => itemIndex !== index))} secondary />
            </DoctorCard>
          ))}
          <DoctorButton label="Add availability window" onPress={() => setSchedules((current) => [
            ...current,
            { weekday: 1, startTime: '09:00', endTime: '17:00', breakStart: null, breakEnd: null, slotMinutes: 30, capacity: 1, isActive: true },
          ])} secondary />
          <DoctorButton label={saving ? 'Saving…' : 'Save schedule'} onPress={() => void saveSchedule()} disabled={saving} />
        </>
      ) : null}
      {section === 'leaves' && !loading ? (
        <>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontSize: 17, fontWeight: '800', marginBottom: 10 }}>Request leave</Text>
            <DoctorField label="Start date (YYYY-MM-DD)" value={startDate} onChangeText={setStartDate} placeholder="2026-12-25" />
            <DoctorField label="End date (YYYY-MM-DD)" value={endDate} onChangeText={setEndDate} placeholder="2026-12-26" />
            <DoctorField label="Reason" value={reason} onChangeText={setReason} multiline />
            <DoctorButton label={saving ? 'Submitting…' : 'Submit request'} onPress={() => void submitLeave()} disabled={saving} />
          </DoctorCard>
          {leaves.map((leave) => (
            <DoctorCard key={leave.id}>
              <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>{leave.startDate} – {leave.endDate}</Text>
              <Text style={{ color: doctorColors.muted, marginTop: 4 }}>{leave.reason}</Text>
              <Text style={{ color: doctorColors.green, fontWeight: '700', marginTop: 6 }}>Status: {leave.status}</Text>
            </DoctorCard>
          ))}
        </>
      ) : null}
      {section === 'follow-ups' && !loading && followUps.map((item) => (
        <DoctorCard key={item.id}>
          <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>{item.patientName}</Text>
          <Text style={{ color: doctorColors.muted, marginTop: 4 }}>{item.followUpDate} · {item.status}</Text>
          {item.instructions ? <Text style={{ color: doctorColors.muted, marginTop: 4 }}>{item.instructions}</Text> : null}
        </DoctorCard>
      ))}
    </DoctorPage>
  );
}
