import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import {
  DoctorButton,
  DoctorCard,
  DoctorMessage,
  DoctorPage,
  doctorColors,
} from '@/components/doctor-portal-ui';
import {
  fetchDoctorAppointment,
  updateDoctorAppointmentStatus,
  type DoctorAppointment,
} from '@/services/api';

type AppointmentDetail = DoctorAppointment & {
  patient: {
    id: string;
    patientCode: string;
    fullName: string;
    phone: string;
    email?: string | null;
    dateOfBirth?: string | null;
    gender?: string | null;
    bloodGroup?: string | null;
  } | null;
  consultation: { id: string; status: string; diagnosis: string; finalizedAt: string | null } | null;
};

export default function DoctorAppointmentDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [appointment, setAppointment] = useState<AppointmentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      setAppointment(await fetchDoctorAppointment(id));
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load appointment.');
    }
  };
  useEffect(() => {
    let active = true;
    void fetchDoctorAppointment(id)
      .then((result) => {
        if (active) setAppointment(result);
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Unable to load appointment.');
      });
    return () => {
      active = false;
    };
  }, [id]);

  const updateStatus = async (status: 'checked_in' | 'visited' | 'completed') => {
    setSaving(true);
    setError(null);
    try {
      await updateDoctorAppointmentStatus(id, status);
      await load();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Unable to update appointment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <DoctorPage title="Appointment details" subtitle="Only appointments assigned to your doctor account are shown.">
      {error ? <DoctorMessage error>{error}</DoctorMessage> : null}
      {!appointment && !error ? <DoctorMessage>Loading appointment…</DoctorMessage> : null}
      {appointment ? (
        <>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontSize: 20, fontWeight: '800' }}>{appointment.patient?.fullName || appointment.patientName}</Text>
            <Text style={{ color: doctorColors.muted, marginTop: 6 }}>{appointment.date} · {appointment.time}</Text>
            <Text style={{ color: doctorColors.green, fontWeight: '800', marginTop: 6 }}>Status: {appointment.status}</Text>
            <Text style={{ color: doctorColors.muted, marginTop: 10 }}>Phone: {appointment.patient?.phone || appointment.phone}</Text>
            <Text style={{ color: doctorColors.muted, marginTop: 5 }}>Reason: {appointment.reason || 'Not provided'}</Text>
            <Text style={{ color: doctorColors.muted, marginTop: 5 }}>Specialty: {appointment.specialty}</Text>
          </DoctorCard>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>Appointment status history</Text>
            {appointment.statusHistory?.length ? appointment.statusHistory.map((item, index) => (
              <Text key={`${item.changedAt}-${index}`} style={{ color: doctorColors.muted, marginTop: 7 }}>
                {item.fromStatus ? `${item.fromStatus} → ` : ''}{item.toStatus}
                {'\n'}{item.changedAt} · {item.changedBy}
                {item.reason ? ` · ${item.reason}` : ''}
              </Text>
            )) : <DoctorMessage>No status changes recorded yet.</DoctorMessage>}
          </DoctorCard>
          {appointment.patient ? (
            <DoctorButton label="Open patient medical record" onPress={() => router.push(`/doctor/patient/${appointment.patient?.id}`)} secondary />
          ) : <DoctorMessage>This booking is not linked to a clinic patient profile, so clinical records cannot be opened.</DoctorMessage>}
          {['pending','confirmed'].includes(appointment.status) ? (
            <DoctorButton label={saving ? 'Updating…' : 'Mark checked in'} onPress={() => void updateStatus('checked_in')} disabled={saving} />
          ) : null}
          {['confirmed','checked_in'].includes(appointment.status) ? (
            <DoctorButton label={saving ? 'Updating…' : 'Mark visited'} onPress={() => void updateStatus('visited')} disabled={saving} />
          ) : null}
          {['checked_in','visited'].includes(appointment.status) ? (
            <DoctorButton label={saving ? 'Updating…' : 'Complete appointment'} onPress={() => void updateStatus('completed')} disabled={saving} secondary />
          ) : null}
          {appointment.patient ? (
            <DoctorButton label={appointment.consultation ? 'Open consultation' : 'Start consultation'} onPress={() => router.push(`/doctor/consultation/${appointment.id}`)} />
          ) : null}
          {appointment.consultation ? (
            <DoctorButton label="Prescription history" onPress={() => router.push(`/doctor/prescriptions/${appointment.consultation?.id}`)} secondary />
          ) : null}
        </>
      ) : null}
    </DoctorPage>
  );
}
