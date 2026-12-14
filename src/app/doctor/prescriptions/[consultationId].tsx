import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import {
  DoctorButton,
  DoctorCard,
  DoctorField,
  DoctorMessage,
  DoctorPage,
  doctorColors,
} from '@/components/doctor-portal-ui';
import {
  amendDoctorPrescription,
  createDoctorPrescription,
  fetchDoctorPrescriptions,
  openDoctorPrescriptionPdf,
  type DoctorPrescriptionItem,
} from '@/services/api';

type Prescription = Awaited<ReturnType<typeof fetchDoctorPrescriptions>>[number];
const emptyItem: DoctorPrescriptionItem = {
  medicationName: '',
  strength: '',
  dosage: '',
  frequency: '',
  duration: '',
  route: 'oral',
  foodInstruction: 'any',
  instructions: '',
};

export default function DoctorPrescriptionScreen() {
  const { consultationId } = useLocalSearchParams<{ consultationId: string }>();
  const [items, setItems] = useState<Prescription[]>([]);
  const [item, setItem] = useState<DoctorPrescriptionItem>(emptyItem);
  const [instructions, setInstructions] = useState('');
  const [amendingId, setAmendingId] = useState<string | null>(null);
  const [amendmentReason, setAmendmentReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      setItems(await fetchDoctorPrescriptions(consultationId));
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load prescriptions.');
    }
  };
  useEffect(() => {
    let active = true;
    void fetchDoctorPrescriptions(consultationId)
      .then((result) => {
        if (active) setItems(result);
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Unable to load prescriptions.');
      });
    return () => {
      active = false;
    };
  }, [consultationId]);

  const create = async () => {
    setSaving(true);
    setError(null);
    try {
      if (amendingId) {
        await amendDoctorPrescription(amendingId, {
          instructions,
          reason: amendmentReason,
          items: [item],
        });
      } else {
        await createDoctorPrescription(consultationId, { instructions, items: [item] });
      }
      setItem(emptyItem);
      setInstructions('');
      setAmendingId(null);
      setAmendmentReason('');
      setNotice('Prescription saved as a new version. Previous versions remain available.');
      await load();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to create prescription.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <DoctorPage title="Prescription history" subtitle="Issued prescriptions are kept as versioned clinical records.">
      {error ? <DoctorMessage error>{error}</DoctorMessage> : null}
      {notice ? <DoctorMessage>{notice}</DoctorMessage> : null}
      {items.map((prescription) => (
        <DoctorCard key={prescription.id}>
          <Text style={{ color: doctorColors.ink, fontWeight: '800' }}>Prescription v{prescription.version} · {prescription.status}</Text>
          {prescription.items.map((medicine, index) => (
            <Text key={`${prescription.id}-${index}`} style={{ color: doctorColors.muted, marginTop: 7 }}>
              {medicine.medicationName} {medicine.strength} · {medicine.dosage} · {medicine.frequency} · {medicine.duration} · {medicine.foodInstruction}
            </Text>
          ))}
          {prescription.instructions ? <Text style={{ color: doctorColors.muted, marginTop: 7 }}>{prescription.instructions}</Text> : null}
          <View style={{ gap: 8, marginTop: 10 }}>
            {Platform.OS === 'web' ? (
              <DoctorButton
                label="Open PDF"
                onPress={() => void openDoctorPrescriptionPdf(prescription.id).catch((pdfError: unknown) =>
                  setError(pdfError instanceof Error ? pdfError.message : 'Unable to open prescription PDF.'),
                )}
                secondary
              />
            ) : null}
            {prescription.id === items[0]?.id ? (
              <DoctorButton
                label="Amend latest version"
                onPress={() => {
                  setAmendingId(prescription.id);
                  setInstructions(prescription.instructions);
                  setItem(prescription.items[0] || emptyItem);
                  setAmendmentReason('');
                }}
                secondary
              />
            ) : null}
          </View>
        </DoctorCard>
      ))}
      {(!items.length || amendingId) ? (
        <DoctorCard>
          <Text style={{ color: doctorColors.ink, fontWeight: '800', marginBottom: 8 }}>
            {amendingId ? 'Amend prescription' : 'Create prescription'}
          </Text>
          {amendingId ? (
            <DoctorField label="Amendment reason" value={amendmentReason} onChangeText={setAmendmentReason} multiline />
          ) : null}
          <DoctorField label="Medicine name" value={item.medicationName} onChangeText={(value) => setItem((current) => ({ ...current, medicationName: value }))} />
          <DoctorField label="Strength" value={item.strength} onChangeText={(value) => setItem((current) => ({ ...current, strength: value }))} placeholder="500 mg" />
          <DoctorField label="Dosage" value={item.dosage} onChangeText={(value) => setItem((current) => ({ ...current, dosage: value }))} placeholder="1 tablet" />
          <DoctorField label="Frequency" value={item.frequency} onChangeText={(value) => setItem((current) => ({ ...current, frequency: value }))} placeholder="Twice daily" />
          <DoctorField label="Duration" value={item.duration} onChangeText={(value) => setItem((current) => ({ ...current, duration: value }))} placeholder="5 days" />
          <DoctorField label="Route" value={item.route} onChangeText={(value) => setItem((current) => ({ ...current, route: value }))} />
          <Text style={{ color: doctorColors.ink, fontSize: 13, fontWeight: '700' }}>Food instruction</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {(['before_food','after_food','with_food','any'] as const).map((value) => (
              <Pressable
                accessibilityRole="button"
                key={value}
                onPress={() => setItem((current) => ({ ...current, foodInstruction: value }))}
                style={{ backgroundColor: item.foodInstruction === value ? doctorColors.green : '#E4F3F0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 }}>
                <Text style={{ color: item.foodInstruction === value ? '#FFFFFF' : doctorColors.green, fontWeight: '700' }}>{value.replace('_', ' ')}</Text>
              </Pressable>
            ))}
          </View>
          <DoctorField label="Additional medicine instructions" value={item.instructions} onChangeText={(value) => setItem((current) => ({ ...current, instructions: value }))} multiline />
          <DoctorField label="Prescription instructions" value={instructions} onChangeText={setInstructions} multiline />
          <DoctorButton label={saving ? 'Saving…' : amendingId ? 'Save amendment' : 'Issue prescription'} onPress={() => void create()} disabled={saving} />
          {amendingId ? <DoctorButton label="Cancel amendment" onPress={() => setAmendingId(null)} secondary /> : null}
        </DoctorCard>
      ) : null}
    </DoctorPage>
  );
}
