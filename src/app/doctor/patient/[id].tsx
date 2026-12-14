import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text } from 'react-native';
import {
  DoctorButton,
  DoctorCard,
  DoctorMessage,
  DoctorPage,
  doctorColors,
} from '@/components/doctor-portal-ui';
import { fetchDoctorPatientRecord, openDoctorMedicalReportFile } from '@/services/api';

type PatientRecordData = Awaited<ReturnType<typeof fetchDoctorPatientRecord>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function medicationSummary(value: unknown) {
  if (!isRecord(value)) return 'Medication details recorded.';
  return [
    typeof value.medicationName === 'string' ? value.medicationName : '',
    typeof value.dosage === 'string' ? value.dosage : '',
    typeof value.frequency === 'string' ? value.frequency : '',
    typeof value.route === 'string' ? value.route : '',
  ].filter(Boolean).join(' · ') || 'Medication details recorded.';
}

function medicationChangeSummary(value: unknown) {
  if (!isRecord(value)) return 'Medication details changed.';
  const previous = isRecord(value.previous) ? value.previous : null;
  const current = isRecord(value.current) ? value.current : value;
  if (!previous) return medicationSummary(current);
  const fields = ['medicationName', 'dosage', 'frequency', 'route', 'startDate', 'endDate', 'notes', 'isActive'];
  const changed = fields.filter((field) => previous[field] !== current[field]);
  return changed.length
    ? `Changed: ${changed.join(', ')} · ${medicationSummary(current)}`
    : medicationSummary(current);
}

function medicalHistoryChangeSummary(value: unknown) {
  if (!isRecord(value)) return 'Medical history changed.';
  const previous = isRecord(value.previous) ? value.previous : null;
  const current = isRecord(value.current) ? value.current : value;
  if (!previous) return 'Medical history recorded.';
  const fields = [
    'chronicConditions',
    'pastSurgeries',
    'hospitalizations',
    'familyHistory',
    'socialHistory',
    'currentSummary',
  ];
  const changed = fields.filter((field) => previous[field] !== current[field]);
  return changed.length ? `Updated: ${changed.join(', ')}` : 'Medical history saved.';
}

export default function DoctorPatientRecordScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [record, setRecord] = useState<PatientRecordData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openingReport, setOpeningReport] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchDoctorPatientRecord(id)
      .then((data) => {
        if (active) setRecord(data);
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Unable to load medical record.');
      });
    return () => {
      active = false;
    };
  }, [id]);

  const openReport = async (reportId: string) => {
    setOpeningReport(true);
    setError(null);
    try {
      await openDoctorMedicalReportFile(id, reportId);
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : 'Unable to open medical report.');
    } finally {
      setOpeningReport(false);
    }
  };

  return (
    <DoctorPage title="Patient medical record" subtitle="Access is restricted to patients assigned to your doctor account.">
      {error ? <DoctorMessage error>{error}</DoctorMessage> : null}
      {!record && !error ? <DoctorMessage>Loading protected patient information…</DoctorMessage> : null}
      {record ? (
        <>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontSize: 20, fontWeight: '800' }}>{record.patient.fullName}</Text>
            <Text style={{ color: doctorColors.muted, marginTop: 5 }}>Patient ID: {record.patient.patientCode}</Text>
            <Text style={{ color: doctorColors.muted, marginTop: 5 }}>Phone: {record.patient.phone}</Text>
            <Text style={{ color: doctorColors.muted, marginTop: 5 }}>Blood group: {record.patient.bloodGroup || 'Not recorded'}</Text>
            <Text style={{ color: doctorColors.muted, marginTop: 5 }}>DOB: {record.patient.dateOfBirth || 'Not recorded'} · {record.patient.gender || 'Not recorded'}</Text>
          </DoctorCard>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>Allergies</Text>
            {record.allergies.length ? record.allergies.map((item) => (
              <Text key={item.id} style={{ color: doctorColors.muted, marginTop: 6 }}>
                {item.allergen} · {item.severity}{item.reaction ? ` · ${item.reaction}` : ''}{item.isActive ? '' : ' · inactive'}
              </Text>
            )) : <DoctorMessage>No allergies recorded.</DoctorMessage>}
          </DoctorCard>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>Current medications</Text>
            {record.medications.length ? record.medications.map((item) => (
              <Text key={item.id} style={{ color: doctorColors.muted, marginTop: 6 }}>
                {item.medicationName} · {item.dosage} · {item.frequency} · {item.route || 'route not recorded'}
                {item.startDate ? ` · from ${item.startDate}` : ''}
                {item.endDate ? ` to ${item.endDate}` : ''}
                {item.isActive ? '' : ' · inactive'}
                {item.notes ? ` · Notes: ${item.notes}` : ''}
              </Text>
            )) : <DoctorMessage>No medication records.</DoctorMessage>}
          </DoctorCard>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>Medication changes</Text>
            {record.medicationHistory.length ? record.medicationHistory.map((item, index) => (
              <Text key={`${item.medicationId}-${item.changedAt}-${index}`} style={{ color: doctorColors.muted, marginTop: 7 }}>
                {item.changeType} · {item.changedAt} · {item.changedBy}
                {'\n'}{medicationChangeSummary(item.snapshot)}
              </Text>
            )) : <DoctorMessage>No medication changes are recorded.</DoctorMessage>}
          </DoctorCard>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>Medical history</Text>
            {record.medicalHistory ? (
              <>
                <Text style={{ color: doctorColors.muted, marginTop: 6 }}>Conditions: {record.medicalHistory.chronicConditions || 'None recorded'}</Text>
                <Text style={{ color: doctorColors.muted, marginTop: 6 }}>Surgeries: {record.medicalHistory.pastSurgeries || 'None recorded'}</Text>
                <Text style={{ color: doctorColors.muted, marginTop: 6 }}>Hospitalizations: {record.medicalHistory.hospitalizations || 'None recorded'}</Text>
                <Text style={{ color: doctorColors.muted, marginTop: 6 }}>Family history: {record.medicalHistory.familyHistory || 'None recorded'}</Text>
                <Text style={{ color: doctorColors.muted, marginTop: 6 }}>Social history: {record.medicalHistory.socialHistory || 'None recorded'}</Text>
                <Text style={{ color: doctorColors.muted, marginTop: 6 }}>Summary: {record.medicalHistory.currentSummary || 'None recorded'}</Text>
                <Text style={{ color: doctorColors.muted, marginTop: 6 }}>
                  Last updated: {record.medicalHistory.updatedAt || 'Unknown'} · {record.medicalHistory.updatedBy || 'Unknown user'}
                </Text>
              </>
            ) : <DoctorMessage>No medical history recorded.</DoctorMessage>}
          </DoctorCard>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>Medical history changes</Text>
            {record.medicalHistoryHistory.length ? record.medicalHistoryHistory.map((item, index) => (
              <Text key={`${item.changedAt}-${index}`} style={{ color: doctorColors.muted, marginTop: 7 }}>
                {item.changeType} · {item.changedAt} · {item.changedBy}
                {'\n'}{medicalHistoryChangeSummary(item.snapshot)}
              </Text>
            )) : <DoctorMessage>No medical history changes are recorded.</DoctorMessage>}
          </DoctorCard>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>Appointments and visit history</Text>
            {record.visits.length ? record.visits.map((visit) => (
              <Pressable
                key={visit.id}
                accessibilityRole="button"
                onPress={() => router.push(`/doctor/appointment/${visit.id}`)}
                style={{ borderTopColor: '#EEF2F7', borderTopWidth: 1, marginTop: 8, paddingVertical: 9 }}>
                <Text style={{ color: doctorColors.ink, fontWeight: '700' }}>
                  {visit.date} · {visit.time} · {visit.status.replace('_', ' ')}
                </Text>
                <Text style={{ color: doctorColors.muted, marginTop: 4 }}>
                  {visit.reason || 'No visit reason provided'}
                </Text>
                <Text style={{ color: doctorColors.green, fontWeight: '700', marginTop: 4 }}>View status change history ›</Text>
              </Pressable>
            )) : <DoctorMessage>No appointments are linked to this doctor.</DoctorMessage>}
          </DoctorCard>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>Previous consultations</Text>
            {record.previousConsultations.map((item) => (
              <Text key={item.id} style={{ color: doctorColors.muted, marginTop: 8 }}>
                {item.date} · {item.time} · {item.status}
                {'\n'}Symptoms: {item.symptoms || 'Not recorded'}
                {'\n'}Diagnosis: {item.diagnosis || 'Not recorded'}
                {'\n'}Doctor notes: {item.notes || 'Not recorded'}
                {'\n'}Treatment plan: {item.treatmentPlan || 'Not recorded'}
                {'\n'}Follow-up: {item.followUpDate || 'Not scheduled'}
                {'\n'}Vitals: {isRecord(item.vitals)
                  ? Object.entries(item.vitals).filter(([, value]) => value !== null && value !== '').map(([key, value]) => `${key}: ${String(value)}`).join(' · ') || 'Not recorded'
                  : 'Not recorded'}
              </Text>
            ))}
          </DoctorCard>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>Prescription versions</Text>
            {record.prescriptions.map((item) => (
              <Text key={item.id} style={{ color: doctorColors.muted, marginTop: 8 }}>
                Prescription v{item.version} · {item.status} · {item.createdAt}
              </Text>
            ))}
            {!record.prescriptions.length ? <DoctorMessage>No prescriptions recorded.</DoctorMessage> : null}
          </DoctorCard>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>Consultation amendments</Text>
            {record.consultationAmendments.length ? record.consultationAmendments.map((item, index) => (
              <Text key={`${item.consultationId}-${item.changedAt}-${index}`} style={{ color: doctorColors.muted, marginTop: 7 }}>
                {item.changedAt} · {item.changedBy}
                {'\n'}Reason: {item.reason}
                {'\n'}Updated fields: {Object.keys(item.newSnapshot).filter((key) =>
                  JSON.stringify(item.previousSnapshot[key]) !== JSON.stringify(item.newSnapshot[key]),
                ).join(', ') || 'Consultation'}
              </Text>
            )) : <DoctorMessage>No consultation amendments recorded.</DoctorMessage>}
          </DoctorCard>
          <DoctorCard>
            <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>Medical reports</Text>
            {record.medicalReports.length ? record.medicalReports.map((item) => (
              <DoctorCard key={item.id}>
                <Text style={{ color: doctorColors.ink, fontWeight: '700' }}>{item.title}</Text>
                <Text style={{ color: doctorColors.muted, marginTop: 5 }}>
                  {item.recordType} · {item.status || 'recorded'} · {item.createdAt}
                </Text>
                {item.summary ? <Text style={{ color: doctorColors.muted, marginTop: 5 }}>{item.summary}</Text> : null}
                {item.hasFile ? (
                  <DoctorButton
                    label={openingReport ? 'Opening…' : 'Open protected report'}
                    onPress={() => void openReport(item.id)}
                    disabled={openingReport}
                    secondary
                  />
                ) : null}
              </DoctorCard>
            )) : <DoctorMessage>No reports recorded.</DoctorMessage>}
          </DoctorCard>
          {record.previousConsultations[0] ? (
            <DoctorButton
              label="Open latest prescription history"
              onPress={() => router.push(`/doctor/prescriptions/${record.previousConsultations[0].id}`)}
              secondary
            />
          ) : null}
        </>
      ) : null}
    </DoctorPage>
  );
}
