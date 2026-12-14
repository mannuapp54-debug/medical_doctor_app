import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import {
  DoctorButton,
  DoctorCard,
  DoctorField,
  DoctorMessage,
  DoctorPage,
} from '@/components/doctor-portal-ui';
import {
  createDoctorFollowUp,
  fetchDoctorAppointment,
  fetchDoctorConsultationForAppointment,
  finalizeDoctorConsultation,
  saveDoctorConsultation,
  updateDoctorConsultation,
  type DoctorConsultationInput,
} from '@/services/api';

const emptyVitals = {
  bloodPressure: '',
  pulse: null,
  temperature: null,
  weight: null,
  heightCm: null,
  oxygenSaturation: null,
  bmi: null,
};

export default function DoctorConsultationScreen() {
  const { appointmentId } = useLocalSearchParams<{ appointmentId: string }>();
  const [consultationId, setConsultationId] = useState<string | null>(null);
  const [status, setStatus] = useState('draft');
  const [patientName, setPatientName] = useState('');
  const [form, setForm] = useState<DoctorConsultationInput>({
    symptoms: '',
    diagnosis: '',
    notes: '',
    treatmentPlan: '',
    followUpDate: '',
    vitals: emptyVitals,
  });
  const [amendmentReason, setAmendmentReason] = useState('');
  const [followUpInstructions, setFollowUpInstructions] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.all([
      fetchDoctorAppointment(appointmentId),
      fetchDoctorConsultationForAppointment(appointmentId),
    ]).then(([appointment, consultation]) => {
      if (!active) return;
      setPatientName(appointment.patient?.fullName || appointment.patientName);
      if (consultation) {
        setConsultationId(consultation.id);
        setStatus(consultation.status);
        setForm({
          symptoms: consultation.symptoms || '',
          diagnosis: consultation.diagnosis || '',
          notes: consultation.notes || '',
          treatmentPlan: consultation.treatmentPlan || '',
          followUpDate: consultation.followUpDate || '',
          vitals: consultation.vitals || emptyVitals,
        });
      }
    }).catch((loadError: unknown) => {
      if (active) setError(loadError instanceof Error ? loadError.message : 'Unable to load consultation.');
    });
    return () => {
      active = false;
    };
  }, [appointmentId]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const input = {
        ...form,
        ...(amendmentReason ? { amendmentReason } : {}),
      };
      const result = consultationId
        ? await updateDoctorConsultation(consultationId, input)
        : await saveDoctorConsultation(appointmentId, input);
      setConsultationId(result.id);
      setStatus(result.status);
      setAmendmentReason('');
      setNotice(result.status === 'amended' ? 'Consultation amendment recorded in history.' : 'Consultation draft saved.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save consultation.');
    } finally {
      setSaving(false);
    }
  };

  const finalize = async () => {
    if (!consultationId) {
      setError('Save the consultation before finalizing it.');
      return;
    }
    setSaving(true);
    try {
      const result = await finalizeDoctorConsultation(consultationId);
      setStatus(result.status);
      setNotice('Consultation finalized.');
    } catch (finalizeError) {
      setError(finalizeError instanceof Error ? finalizeError.message : 'Unable to finalize consultation.');
    } finally {
      setSaving(false);
    }
  };

  const addFollowUp = async () => {
    if (!consultationId || !form.followUpDate) {
      setError('Save the consultation and enter a follow-up date first.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await createDoctorFollowUp(consultationId, {
        followUpDate: form.followUpDate,
        instructions: followUpInstructions,
      });
      setNotice('Follow-up scheduled and patient reminder queued.');
    } catch (followUpError) {
      setError(followUpError instanceof Error ? followUpError.message : 'Unable to schedule follow-up.');
    } finally {
      setSaving(false);
    }
  };

  const updateVital = (key: 'pulse' | 'temperature' | 'weight' | 'heightCm' | 'oxygenSaturation', value: string) => {
    setForm((current) => ({ ...current, vitals: { ...current.vitals, [key]: value ? Number(value) : null } }));
  };
  const heightM = (form.vitals.heightCm || 0) / 100;
  const bmiPreview = heightM > 0 && (form.vitals.weight || 0) > 0
    ? ((form.vitals.weight || 0) / (heightM ** 2)).toFixed(1)
    : 'Not available';

  return (
    <DoctorPage title="Consultation" subtitle={patientName ? `Patient · ${patientName}` : 'Clinical documentation'}>
      {error ? <DoctorMessage error>{error}</DoctorMessage> : null}
      {notice ? <DoctorMessage>{notice}</DoctorMessage> : null}
      <DoctorCard>
        <Text style={{ color: '#18332F', fontWeight: '800', marginBottom: 8 }}>Vitals</Text>
        <DoctorField label="Blood pressure" value={form.vitals.bloodPressure} onChangeText={(value) => setForm((current) => ({ ...current, vitals: { ...current.vitals, bloodPressure: value } }))} placeholder="120/80" />
        <DoctorField label="Pulse (bpm)" value={form.vitals.pulse === null ? '' : String(form.vitals.pulse)} onChangeText={(value) => updateVital('pulse', value)} placeholder="72" />
        <DoctorField label="Temperature (°C)" value={form.vitals.temperature === null ? '' : String(form.vitals.temperature)} onChangeText={(value) => updateVital('temperature', value)} placeholder="36.8" />
        <DoctorField label="Weight (kg)" value={form.vitals.weight === null ? '' : String(form.vitals.weight)} onChangeText={(value) => updateVital('weight', value)} placeholder="65" />
        <DoctorField label="Height (cm)" value={form.vitals.heightCm === null ? '' : String(form.vitals.heightCm)} onChangeText={(value) => updateVital('heightCm', value)} placeholder="170" />
        <DoctorField label="Oxygen saturation (%)" value={form.vitals.oxygenSaturation === null ? '' : String(form.vitals.oxygenSaturation)} onChangeText={(value) => updateVital('oxygenSaturation', value)} placeholder="98" />
        <Text style={{ color: '#18332F', marginTop: 6 }}>BMI (calculated): {bmiPreview}</Text>
      </DoctorCard>
      <DoctorField label="Symptoms" value={form.symptoms} onChangeText={(value) => setForm((current) => ({ ...current, symptoms: value }))} multiline />
      <DoctorField label="Diagnosis" value={form.diagnosis} onChangeText={(value) => setForm((current) => ({ ...current, diagnosis: value }))} multiline />
      <DoctorField label="Doctor notes" value={form.notes} onChangeText={(value) => setForm((current) => ({ ...current, notes: value }))} multiline />
      <DoctorField label="Treatment plan" value={form.treatmentPlan} onChangeText={(value) => setForm((current) => ({ ...current, treatmentPlan: value }))} multiline />
      {status !== 'draft' ? (
        <DoctorField label="Reason for amendment (required for finalized records)" value={amendmentReason} onChangeText={setAmendmentReason} multiline />
      ) : null}
      <DoctorButton label={saving ? 'Saving…' : 'Save consultation'} onPress={() => void save()} disabled={saving} />
      {status === 'draft' ? <DoctorButton label="Finalize consultation" onPress={() => void finalize()} disabled={saving} secondary /> : null}
      <DoctorCard>
        <Text style={{ color: '#18332F', fontWeight: '800', marginBottom: 8 }}>Follow-up</Text>
        <DoctorField label="Follow-up date (YYYY-MM-DD)" value={form.followUpDate || ''} onChangeText={(value) => setForm((current) => ({ ...current, followUpDate: value }))} placeholder="2026-12-20" />
        <DoctorField label="Follow-up instructions" value={followUpInstructions} onChangeText={setFollowUpInstructions} multiline />
        <DoctorButton label="Schedule follow-up & reminder" onPress={() => void addFollowUp()} disabled={saving} secondary />
      </DoctorCard>
      {consultationId && status !== 'draft' ? (
        <DoctorButton label="Prescription editor and history" onPress={() => router.push(`/doctor/prescriptions/${consultationId}`)} />
      ) : null}
    </DoctorPage>
  );
}
