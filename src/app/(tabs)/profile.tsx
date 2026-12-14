import { useCallback, useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import {
  fetchFamilyMembers,
  fetchMyAppointmentsV1,
  fetchMyPatientProfile,
  fetchPatientAllergies,
  fetchPatientMedicalHistory,
  fetchPatientMedicationHistory,
  fetchPatientMedications,
  fetchPortalIdentity,
  logoutPortal,
  requestPatientOtp,
  createFamilyMember,
  createPatientAllergy,
  createPatientMedication,
  setFamilyMemberActive,
  setPatientAllergyActive,
  setPatientMedicationActive,
  updateFamilyMember,
  updateMyPatientProfile,
  updatePatientAllergy,
  updatePatientMedication,
  verifyPatientOtp,
  type Allergy,
  type FamilyMember,
  type MedicationHistoryEntry,
  type MedicalHistory,
  type PatientMedication,
  type Appointment,
  type ClinicPatient,
} from '@/services/api';

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFF7F2' },
  keyboard: { flex: 1 },
  content: { paddingHorizontal: 18, paddingBottom: 36 },
  contentWide: { maxWidth: 1120, width: '100%', alignSelf: 'center', paddingHorizontal: 28 },
  authContent: { flexGrow: 1, maxWidth: 520, width: '100%', alignSelf: 'center', padding: 24 },
  headingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, marginBottom: 16 },
  title: { color: '#1F2937', fontSize: 26, fontWeight: '800' },
  subtitle: { color: '#64738B', fontSize: 13, marginTop: 5, marginBottom: 18 },
  modeRow: { flexDirection: 'row', backgroundColor: '#FFFFFF', borderColor: '#E8DED8', borderRadius: 12, borderWidth: 1, marginBottom: 16, padding: 4 },
  modeButton: { alignItems: 'center', borderRadius: 9, flex: 1, paddingVertical: 10 },
  modeButtonActive: { backgroundColor: '#087D73' },
  modeText: { color: '#64738B', fontWeight: '700' },
  modeTextActive: { color: '#FFFFFF' },
  label: { color: '#1F2937', fontSize: 13, fontWeight: '700', marginBottom: 7, marginTop: 8 },
  input: { backgroundColor: '#FFFFFF', borderColor: '#E8DED8', borderRadius: 12, borderWidth: 1, color: '#1F2937', paddingHorizontal: 14, paddingVertical: 13 },
  errorText: { color: '#B42318', fontSize: 13, marginTop: 12 },
  noticeText: { color: '#087D73', fontSize: 13, marginTop: 12 },
  primaryButton: { alignItems: 'center', backgroundColor: '#087D73', borderRadius: 12, marginTop: 18, paddingVertical: 14 },
  buttonDisabled: { opacity: 0.65 },
  primaryButtonText: { color: '#FFFFFF', fontWeight: '800' },
  secondaryButton: { borderColor: '#D7BFAF', borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 9 },
  secondaryButtonText: { color: '#64738B', fontWeight: '700' },
  staffButton: { alignItems: 'center', marginTop: 14, paddingVertical: 8 },
  staffButtonText: { color: '#087D73', fontWeight: '700' },
  infoCard: { backgroundColor: '#E4F3F0', borderRadius: 16, marginTop: 18, padding: 16 },
  infoTitle: { color: '#087D73', fontWeight: '800' },
  infoText: { color: '#64738B', lineHeight: 20, marginTop: 5 },
  profileCard: { alignItems: 'center', backgroundColor: '#FFFFFF', borderColor: '#E8DED8', borderRadius: 18, borderWidth: 1, flexDirection: 'row', padding: 16 },
  avatar: { alignItems: 'center', backgroundColor: '#087D73', borderRadius: 32, height: 64, justifyContent: 'center', marginRight: 14, width: 64 },
  avatarText: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
  profileInfo: { flex: 1 },
  name: { color: '#1F2937', fontSize: 17, fontWeight: '800' },
  caption: { color: '#64738B', fontSize: 12, marginTop: 4 },
  grid: { gap: 12, marginTop: 12 },
  gridWide: { flexDirection: 'row', flexWrap: 'wrap' },
  card: { backgroundColor: '#FFFFFF', borderColor: '#E8DED8', borderRadius: 16, borderWidth: 1, flexBasis: 320, flexGrow: 1, padding: 14 },
  cardTitle: { color: '#1F2937', fontSize: 16, fontWeight: '800', marginBottom: 8 },
  emptyText: { color: '#64738B', fontSize: 13, paddingVertical: 8 },
  listRow: { borderTopColor: '#F0E6DF', borderTopWidth: 1, paddingVertical: 9 },
  rowTitle: { color: '#1F2937', fontSize: 13, fontWeight: '700' },
  rowMeta: { color: '#64738B', fontSize: 12, marginTop: 3 },
  historyText: { color: '#64738B', fontSize: 12, lineHeight: 18, marginBottom: 6 },
  form: { backgroundColor: '#FAFBFA', borderColor: '#E8DED8', borderRadius: 12, borderWidth: 1, gap: 8, marginTop: 10, padding: 12 },
  formInput: { backgroundColor: '#FFFFFF', borderColor: '#DDE5E2', borderRadius: 9, borderWidth: 1, color: '#1F2937', paddingHorizontal: 10, paddingVertical: 9 },
  formButtonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  smallButton: { backgroundColor: '#087D73', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  smallButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  smallSecondaryButton: { borderColor: '#D7BFAF', borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8 },
  smallSecondaryText: { color: '#64738B', fontSize: 12, fontWeight: '700' },
  inactiveText: { color: '#B42318', fontSize: 11, fontWeight: '700' },
  historyEvent: { borderTopColor: '#F0E6DF', borderTopWidth: 1, paddingVertical: 7 },
  sectionHeading: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  listRowContent: { flex: 1 },
  rowActions: { alignItems: 'flex-end', gap: 5 },
  actionLink: { paddingHorizontal: 4, paddingVertical: 3 },
  actionLinkText: { color: '#087D73', fontSize: 11, fontWeight: '700' },
  historyEvents: { borderTopColor: '#E8DED8', borderTopWidth: 1, marginTop: 8, paddingTop: 8 },
});

type PatientGender = 'male' | 'female' | 'other' | 'unknown';

function patientGender(value: string | null | undefined): PatientGender {
  if (value === 'male' || value === 'female' || value === 'other') return value;
  return 'unknown';
}

function validOptionalDate(value: string) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function PatientInput({
  label,
  value,
  onChangeText,
  keyboardType,
  placeholder,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  keyboardType?: TextInputProps['keyboardType'];
  placeholder?: string;
}) {
  return (
    <TextInput
      accessibilityLabel={label}
      keyboardType={keyboardType}
      onChangeText={onChangeText}
      placeholder={placeholder || label}
      placeholderTextColor="#8792A2"
      style={styles.formInput}
      value={value}
    />
  );
}

function ChoiceRow<T extends string>({
  label,
  value,
  options,
  onSelect,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onSelect: (value: T) => void;
}) {
  return (
    <View>
      <Text style={styles.rowMeta}>{label}</Text>
      <View style={styles.formButtonRow}>
        {options.map((option) => (
          <Pressable
            accessibilityRole="button"
            key={option}
            onPress={() => onSelect(option)}
            style={option === value ? styles.smallButton : styles.smallSecondaryButton}>
            <Text style={option === value ? styles.smallButtonText : styles.smallSecondaryText}>
              {option}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export default function ProfileScreen() {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [otpRequested, setOtpRequested] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [profile, setProfile] = useState<ClinicPatient | null>(null);
  const [family, setFamily] = useState<FamilyMember[]>([]);
  const [allergies, setAllergies] = useState<Allergy[]>([]);
  const [medications, setMedications] = useState<PatientMedication[]>([]);
  const [history, setHistory] = useState<MedicalHistory | null>(null);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [medicationHistory, setMedicationHistory] = useState<MedicationHistoryEntry[]>([]);
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileForm, setProfileForm] = useState({
    fullName: '',
    email: '',
    dateOfBirth: '',
    gender: 'unknown' as PatientGender,
    bloodGroup: '',
    address: '',
    emergencyContact: '',
  });
  const [familyFormVisible, setFamilyFormVisible] = useState(false);
  const [editingFamilyId, setEditingFamilyId] = useState<string | null>(null);
  const [familyForm, setFamilyForm] = useState({
    fullName: '',
    relationship: '',
    phone: '',
    dateOfBirth: '',
    gender: 'unknown' as 'male' | 'female' | 'other' | 'unknown',
  });
  const [allergyFormVisible, setAllergyFormVisible] = useState(false);
  const [editingAllergyId, setEditingAllergyId] = useState<string | null>(null);
  const [allergyForm, setAllergyForm] = useState({
    allergen: '',
    reaction: '',
    severity: 'unknown' as Allergy['severity'],
  });
  const [medicationFormVisible, setMedicationFormVisible] = useState(false);
  const [editingMedicationId, setEditingMedicationId] = useState<string | null>(null);
  const [medicationForm, setMedicationForm] = useState({
    medicationName: '',
    dosage: '',
    frequency: '',
    route: '',
    startDate: '',
    endDate: '',
    notes: '',
  });
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const loadPatientData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await fetchPortalIdentity();
      const patient = await fetchMyPatientProfile();
      setProfile(patient);
      setAuthenticated(true);
      const [familyRows, allergyRows, medicationRows, historyRow, appointmentRows, medicationEvents] = await Promise.all([
        fetchFamilyMembers(patient.id),
        fetchPatientAllergies(patient.id),
        fetchPatientMedications(patient.id),
        fetchPatientMedicalHistory(patient.id),
        fetchMyAppointmentsV1(),
        fetchPatientMedicationHistory(patient.id),
      ]);
      setFamily(familyRows);
      setAllergies(allergyRows);
      setMedications(medicationRows);
      setHistory(historyRow);
      setAppointments(appointmentRows);
      setMedicationHistory(medicationEvents);
      setProfileForm({
        fullName: patient.fullName,
        email: patient.email || '',
        dateOfBirth: patient.dateOfBirth || '',
        gender: patientGender(patient.gender),
        bloodGroup: patient.bloodGroup || '',
        address: patient.address || '',
        emergencyContact: patient.emergencyContact || '',
      });
    } catch (loadError) {
      setAuthenticated(false);
      setError(loadError instanceof Error ? loadError.message : 'Unable to load patient profile.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadPatientData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadPatientData]);

  const handleRequestOtp = async () => {
    setError(null);
    setNotice(null);
    if (!/^\d{10,15}$/.test(phone)) {
      setError('Enter a valid 10 to 15 digit mobile number.');
      return;
    }
    if (mode === 'register' && fullName.trim().length < 2) {
      setError('Enter your full name.');
      return;
    }
    setLoading(true);
    try {
      const purpose = mode === 'register' ? 'patient_registration' : 'patient_login';
      const result = await requestPatientOtp(phone, purpose);
      setOtpRequested(true);
      setNotice(result.message);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to send OTP.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    setError(null);
    setNotice(null);
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the six-digit verification code.');
      return;
    }
    setLoading(true);
    try {
      await verifyPatientOtp({
        phone,
        code,
        purpose: mode === 'register' ? 'patient_registration' : 'patient_login',
        ...(mode === 'register' ? { fullName: fullName.trim() } : {}),
      });
      setCode('');
      setOtpRequested(false);
      setNotice('Mobile number verified.');
      await loadPatientData();
    } catch (verifyError) {
      setError(verifyError instanceof Error ? verifyError.message : 'Unable to verify OTP.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    await logoutPortal();
    setAuthenticated(false);
    setProfile(null);
    setFamily([]);
    setAllergies([]);
    setMedications([]);
    setHistory(null);
    setAppointments([]);
  };

  const handleSaveProfile = async () => {
    setActionError(null);
    setActionNotice(null);
    if (profileForm.fullName.trim().length < 2) {
      setActionError('Full name must be at least two characters.');
      return;
    }
    if (profileForm.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profileForm.email)) {
      setActionError('Enter a valid email address.');
      return;
    }
    if (!validOptionalDate(profileForm.dateOfBirth)) {
      setActionError('Date of birth must use YYYY-MM-DD and be a valid date.');
      return;
    }
    if (!profile) return;
    setLoading(true);
    try {
      const updated = await updateMyPatientProfile({
        ...profileForm,
        fullName: profileForm.fullName.trim(),
        email: profileForm.email.trim() || undefined,
        phone: profile.phone,
        dateOfBirth: profileForm.dateOfBirth || undefined,
        bloodGroup: profileForm.bloodGroup.trim() || undefined,
        address: profileForm.address.trim(),
        emergencyContact: profileForm.emergencyContact.trim(),
      });
      setProfile({ ...profile, ...updated });
      setEditingProfile(false);
      setActionNotice('Profile updated successfully.');
    } catch (saveError) {
      setActionError(saveError instanceof Error ? saveError.message : 'Unable to update profile.');
    } finally {
      setLoading(false);
    }
  };

  const resetFamilyForm = () => {
    setFamilyForm({ fullName: '', relationship: '', phone: '', dateOfBirth: '', gender: 'unknown' });
    setEditingFamilyId(null);
    setFamilyFormVisible(false);
  };

  const handleSaveFamily = async () => {
    setActionError(null);
    setActionNotice(null);
    if (familyForm.fullName.trim().length < 2 || familyForm.relationship.trim().length < 2) {
      setActionError('Enter the family member name and relationship.');
      return;
    }
    if (familyForm.phone && !/^\d{10,15}$/.test(familyForm.phone)) {
      setActionError('Family member phone must contain 10 to 15 digits.');
      return;
    }
    if (!validOptionalDate(familyForm.dateOfBirth)) {
      setActionError('Family member date of birth must use YYYY-MM-DD.');
      return;
    }
    if (!profile) return;
    setLoading(true);
    try {
      const wasEditing = Boolean(editingFamilyId);
      const input = {
        ...familyForm,
        fullName: familyForm.fullName.trim(),
        relationship: familyForm.relationship.trim(),
        phone: familyForm.phone || undefined,
        dateOfBirth: familyForm.dateOfBirth || undefined,
      };
      if (editingFamilyId) await updateFamilyMember(editingFamilyId, input);
      else await createFamilyMember(profile.id, input);
      resetFamilyForm();
      await loadPatientData();
      setActionNotice(wasEditing ? 'Family member updated.' : 'Family member added.');
    } catch (saveError) {
      setActionError(saveError instanceof Error ? saveError.message : 'Unable to save family member.');
    } finally {
      setLoading(false);
    }
  };

  const startFamilyEdit = (member: FamilyMember) => {
    setEditingFamilyId(member.id);
    setFamilyFormVisible(true);
    setFamilyForm({
      fullName: member.fullName,
      relationship: member.relationship,
      phone: member.phone || '',
      dateOfBirth: member.dateOfBirth || '',
      gender: (member.gender as typeof familyForm.gender) || 'unknown',
    });
  };

  const handleFamilyStatus = async (member: FamilyMember) => {
    setActionError(null);
    try {
      await setFamilyMemberActive(member.id, !member.isActive);
      await loadPatientData();
      setActionNotice(member.isActive ? 'Family member deactivated.' : 'Family member reactivated.');
    } catch (requestError) {
      setActionError(requestError instanceof Error ? requestError.message : 'Unable to update family member.');
    }
  };

  const handleSaveAllergy = async () => {
    setActionError(null);
    setActionNotice(null);
    if (allergyForm.allergen.trim().length < 2 || allergyForm.reaction.trim().length > 255) {
      setActionError('Enter an allergen and keep the reaction within 255 characters.');
      return;
    }
    if (!profile) return;
    setLoading(true);
    try {
      const wasEditing = Boolean(editingAllergyId);
      const input = { ...allergyForm, allergen: allergyForm.allergen.trim(), reaction: allergyForm.reaction.trim() };
      if (editingAllergyId) await updatePatientAllergy(editingAllergyId, input);
      else await createPatientAllergy(profile.id, input);
      setAllergyForm({ allergen: '', reaction: '', severity: 'unknown' });
      setAllergyFormVisible(false);
      setEditingAllergyId(null);
      await loadPatientData();
      setActionNotice(wasEditing ? 'Allergy updated.' : 'Allergy added.');
    } catch (saveError) {
      setActionError(saveError instanceof Error ? saveError.message : 'Unable to save allergy.');
    } finally {
      setLoading(false);
    }
  };

  const handleAllergyStatus = async (allergy: Allergy) => {
    setActionError(null);
    try {
      await setPatientAllergyActive(allergy.id, !allergy.isActive);
      await loadPatientData();
      setActionNotice(allergy.isActive ? 'Allergy deactivated.' : 'Allergy reactivated.');
    } catch (requestError) {
      setActionError(requestError instanceof Error ? requestError.message : 'Unable to update allergy.');
    }
  };

  const handleSaveMedication = async () => {
    setActionError(null);
    setActionNotice(null);
    if (medicationForm.medicationName.trim().length < 2) {
      setActionError('Medication name must be at least two characters.');
      return;
    }
    if (!medicationForm.dosage.trim() || !medicationForm.frequency.trim()) {
      setActionError('Enter a dosage and frequency.');
      return;
    }
    if (!validOptionalDate(medicationForm.startDate) || !validOptionalDate(medicationForm.endDate)) {
      setActionError('Medication dates must use YYYY-MM-DD and be valid dates.');
      return;
    }
    if (medicationForm.startDate && medicationForm.endDate && medicationForm.startDate > medicationForm.endDate) {
      setActionError('Medication end date cannot be before its start date.');
      return;
    }
    if (!profile) return;
    setLoading(true);
    try {
      const wasEditing = Boolean(editingMedicationId);
      const input = {
        ...medicationForm,
        medicationName: medicationForm.medicationName.trim(),
        dosage: medicationForm.dosage.trim(),
        frequency: medicationForm.frequency.trim(),
        route: medicationForm.route.trim(),
        startDate: medicationForm.startDate || undefined,
        endDate: medicationForm.endDate || undefined,
        notes: medicationForm.notes.trim(),
      };
      if (editingMedicationId) await updatePatientMedication(editingMedicationId, input);
      else await createPatientMedication(profile.id, input);
      setMedicationForm({
        medicationName: '',
        dosage: '',
        frequency: '',
        route: '',
        startDate: '',
        endDate: '',
        notes: '',
      });
      setMedicationFormVisible(false);
      setEditingMedicationId(null);
      await loadPatientData();
      setActionNotice(wasEditing ? 'Medication updated; prior details were retained.' : 'Medication added.');
    } catch (saveError) {
      setActionError(saveError instanceof Error ? saveError.message : 'Unable to save medication.');
    } finally {
      setLoading(false);
    }
  };

  const handleMedicationStatus = async (medication: PatientMedication) => {
    setActionError(null);
    try {
      await setPatientMedicationActive(medication.id, !medication.isActive);
      await loadPatientData();
      setActionNotice(medication.isActive ? 'Medication deactivated and retained in history.' : 'Medication reactivated.');
    } catch (requestError) {
      setActionError(requestError instanceof Error ? requestError.message : 'Unable to update medication.');
    }
  };

  if (authenticated && profile) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={[styles.content, wide && styles.contentWide]}>
          <View style={styles.headingRow}>
            <View>
              <Text style={styles.title}>Patient profile</Text>
              <Text style={styles.subtitle}>{profile.patientCode}</Text>
            </View>
            <Pressable accessibilityRole="button" onPress={() => void handleLogout()} style={styles.secondaryButton}>
              <Text style={styles.secondaryButtonText}>Sign out</Text>
            </Pressable>
          </View>

          <View style={styles.profileCard}>
            <View style={styles.avatar}><Text style={styles.avatarText}>{profile.fullName.slice(0, 2).toUpperCase()}</Text></View>
            <View style={styles.profileInfo}>
              <Text style={styles.name}>{profile.fullName}</Text>
              <Text style={styles.caption}>{profile.phone}</Text>
              {profile.email ? <Text style={styles.caption}>{profile.email}</Text> : null}
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => setEditingProfile((current) => !current)}
              style={styles.smallSecondaryButton}>
              <Text style={styles.smallSecondaryText}>{editingProfile ? 'Close' : 'Edit profile'}</Text>
            </Pressable>
          </View>

          {editingProfile && (
            <View style={styles.form}>
              <Text style={styles.cardTitle}>Edit personal information</Text>
              <PatientInput label="Full name" value={profileForm.fullName} onChangeText={(fullName) => setProfileForm((current) => ({ ...current, fullName }))} />
              <PatientInput label="Email (optional)" value={profileForm.email} onChangeText={(email) => setProfileForm((current) => ({ ...current, email }))} keyboardType="email-address" />
              <PatientInput label="Date of birth (YYYY-MM-DD)" value={profileForm.dateOfBirth} onChangeText={(dateOfBirth) => setProfileForm((current) => ({ ...current, dateOfBirth }))} />
              <ChoiceRow label="Gender" value={profileForm.gender} options={['unknown', 'female', 'male', 'other'] as const} onSelect={(gender) => setProfileForm((current) => ({ ...current, gender }))} />
              <PatientInput label="Blood group (optional)" value={profileForm.bloodGroup} onChangeText={(bloodGroup) => setProfileForm((current) => ({ ...current, bloodGroup }))} />
              <PatientInput label="Address" value={profileForm.address} onChangeText={(address) => setProfileForm((current) => ({ ...current, address }))} />
              <PatientInput label="Emergency contact" value={profileForm.emergencyContact} onChangeText={(emergencyContact) => setProfileForm((current) => ({ ...current, emergencyContact }))} />
              <Text style={styles.rowMeta}>Verified mobile: {profile.phone}. Changing it requires OTP verification.</Text>
              <View style={styles.formButtonRow}>
                <Pressable accessibilityRole="button" disabled={loading} onPress={() => void handleSaveProfile()} style={styles.smallButton}>
                  <Text style={styles.smallButtonText}>{loading ? 'Saving…' : 'Save profile'}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => setEditingProfile(false)} style={styles.smallSecondaryButton}>
                  <Text style={styles.smallSecondaryText}>Cancel</Text>
                </Pressable>
              </View>
            </View>
          )}

          {actionError ? <Text style={styles.errorText}>{actionError}</Text> : null}
          {actionNotice ? <Text style={styles.noticeText}>{actionNotice}</Text> : null}

          <View style={[styles.grid, wide && styles.gridWide]}>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Appointments</Text>
              {appointments.length === 0 ? <Text style={styles.emptyText}>No appointments yet.</Text> : appointments.map((item) => (
                <View key={item.id} style={styles.listRow}>
                  <Text style={styles.rowTitle}>{item.doctorName}</Text>
                  <Text style={styles.rowMeta}>{item.date} at {item.time} · {item.status}</Text>
                </View>
              ))}
            </View>

            <View style={styles.card}>
              <View style={styles.sectionHeading}>
                <Text style={styles.cardTitle}>Family members</Text>
                <Pressable accessibilityRole="button" onPress={() => { resetFamilyForm(); setFamilyFormVisible(true); }} style={styles.smallSecondaryButton}>
                  <Text style={styles.smallSecondaryText}>Add</Text>
                </Pressable>
              </View>
              {familyFormVisible && (
                <View style={styles.form}>
                  <PatientInput label="Full name" value={familyForm.fullName} onChangeText={(fullName) => setFamilyForm((current) => ({ ...current, fullName }))} />
                  <PatientInput label="Relationship" value={familyForm.relationship} onChangeText={(relationship) => setFamilyForm((current) => ({ ...current, relationship }))} />
                  <PatientInput label="Phone (optional)" value={familyForm.phone} onChangeText={(phoneValue) => setFamilyForm((current) => ({ ...current, phone: phoneValue }))} keyboardType="phone-pad" />
                  <PatientInput label="Date of birth (YYYY-MM-DD)" value={familyForm.dateOfBirth} onChangeText={(dateOfBirth) => setFamilyForm((current) => ({ ...current, dateOfBirth }))} />
                  <ChoiceRow label="Gender" value={familyForm.gender} options={['unknown', 'female', 'male', 'other'] as const} onSelect={(gender) => setFamilyForm((current) => ({ ...current, gender }))} />
                  <View style={styles.formButtonRow}>
                    <Pressable accessibilityRole="button" disabled={loading} onPress={() => void handleSaveFamily()} style={styles.smallButton}>
                      <Text style={styles.smallButtonText}>{editingFamilyId ? 'Save changes' : 'Add family member'}</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" onPress={resetFamilyForm} style={styles.smallSecondaryButton}>
                      <Text style={styles.smallSecondaryText}>Cancel</Text>
                    </Pressable>
                  </View>
                </View>
              )}
              {family.length === 0 ? <Text style={styles.emptyText}>No family members added.</Text> : family.map((item) => (
                <View key={item.id} style={styles.listRow}>
                  <View style={styles.listRowContent}>
                    <Text style={styles.rowTitle}>{item.fullName} {!item.isActive && <Text style={styles.inactiveText}>Inactive</Text>}</Text>
                    <Text style={styles.rowMeta}>{item.relationship}</Text>
                  </View>
                  <View style={styles.rowActions}>
                    <Pressable accessibilityRole="button" onPress={() => startFamilyEdit(item)} style={styles.actionLink}><Text style={styles.actionLinkText}>Edit</Text></Pressable>
                    <Pressable accessibilityRole="button" onPress={() => void handleFamilyStatus(item)} style={styles.actionLink}><Text style={styles.actionLinkText}>{item.isActive ? 'Deactivate' : 'Reactivate'}</Text></Pressable>
                  </View>
                </View>
              ))}
            </View>

            <View style={styles.card}>
              <View style={styles.sectionHeading}>
                <Text style={styles.cardTitle}>Allergies</Text>
                <Pressable accessibilityRole="button" onPress={() => { setEditingAllergyId(null); setAllergyForm({ allergen: '', reaction: '', severity: 'unknown' }); setAllergyFormVisible(true); }} style={styles.smallSecondaryButton}>
                  <Text style={styles.smallSecondaryText}>Add</Text>
                </Pressable>
              </View>
              {allergyFormVisible && (
                <View style={styles.form}>
                  <PatientInput label="Allergen" value={allergyForm.allergen} onChangeText={(allergen) => setAllergyForm((current) => ({ ...current, allergen }))} />
                  <PatientInput label="Reaction" value={allergyForm.reaction} onChangeText={(reaction) => setAllergyForm((current) => ({ ...current, reaction }))} />
                  <ChoiceRow label="Severity" value={allergyForm.severity} options={['unknown', 'mild', 'moderate', 'severe'] as const} onSelect={(severity) => setAllergyForm((current) => ({ ...current, severity }))} />
                  <View style={styles.formButtonRow}>
                    <Pressable accessibilityRole="button" disabled={loading} onPress={() => void handleSaveAllergy()} style={styles.smallButton}>
                      <Text style={styles.smallButtonText}>{editingAllergyId ? 'Save changes' : 'Add allergy'}</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" onPress={() => { setAllergyFormVisible(false); setEditingAllergyId(null); }} style={styles.smallSecondaryButton}>
                      <Text style={styles.smallSecondaryText}>Cancel</Text>
                    </Pressable>
                  </View>
                </View>
              )}
              {allergies.length === 0 ? <Text style={styles.emptyText}>No allergies recorded.</Text> : allergies.map((item) => (
                <View key={item.id} style={styles.listRow}>
                  <View style={styles.listRowContent}>
                    <Text style={styles.rowTitle}>{item.allergen} {!item.isActive && <Text style={styles.inactiveText}>Inactive</Text>}</Text>
                    <Text style={styles.rowMeta}>{item.severity}{item.reaction ? ` · ${item.reaction}` : ''}</Text>
                  </View>
                  <View style={styles.rowActions}>
                    <Pressable accessibilityRole="button" onPress={() => { setEditingAllergyId(item.id); setAllergyFormVisible(true); setAllergyForm({ allergen: item.allergen, reaction: item.reaction, severity: item.severity }); }} style={styles.actionLink}><Text style={styles.actionLinkText}>Edit</Text></Pressable>
                    <Pressable accessibilityRole="button" onPress={() => void handleAllergyStatus(item)} style={styles.actionLink}><Text style={styles.actionLinkText}>{item.isActive ? 'Deactivate' : 'Reactivate'}</Text></Pressable>
                  </View>
                </View>
              ))}
            </View>

            <View style={styles.card}>
              <View style={styles.sectionHeading}>
                <Text style={styles.cardTitle}>Medications</Text>
                <Pressable accessibilityRole="button" onPress={() => { setEditingMedicationId(null); setMedicationForm({ medicationName: '', dosage: '', frequency: '', route: '', startDate: '', endDate: '', notes: '' }); setMedicationFormVisible(true); }} style={styles.smallSecondaryButton}>
                  <Text style={styles.smallSecondaryText}>Add</Text>
                </Pressable>
              </View>
              {medicationFormVisible && (
                <View style={styles.form}>
                  <PatientInput label="Medication name" value={medicationForm.medicationName} onChangeText={(medicationName) => setMedicationForm((current) => ({ ...current, medicationName }))} />
                  <PatientInput label="Dosage" value={medicationForm.dosage} onChangeText={(dosage) => setMedicationForm((current) => ({ ...current, dosage }))} />
                  <PatientInput label="Frequency" value={medicationForm.frequency} onChangeText={(frequency) => setMedicationForm((current) => ({ ...current, frequency }))} />
                  <PatientInput label="Route" value={medicationForm.route} onChangeText={(route) => setMedicationForm((current) => ({ ...current, route }))} />
                  <PatientInput label="Start date (YYYY-MM-DD)" value={medicationForm.startDate} onChangeText={(startDate) => setMedicationForm((current) => ({ ...current, startDate }))} />
                  <PatientInput label="End date (YYYY-MM-DD)" value={medicationForm.endDate} onChangeText={(endDate) => setMedicationForm((current) => ({ ...current, endDate }))} />
                  <PatientInput label="Notes" value={medicationForm.notes} onChangeText={(notes) => setMedicationForm((current) => ({ ...current, notes }))} />
                  <View style={styles.formButtonRow}>
                    <Pressable accessibilityRole="button" disabled={loading} onPress={() => void handleSaveMedication()} style={styles.smallButton}>
                      <Text style={styles.smallButtonText}>{editingMedicationId ? 'Save changes' : 'Add medication'}</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" onPress={() => { setMedicationFormVisible(false); setEditingMedicationId(null); }} style={styles.smallSecondaryButton}>
                      <Text style={styles.smallSecondaryText}>Cancel</Text>
                    </Pressable>
                  </View>
                </View>
              )}
              {medications.length === 0 ? <Text style={styles.emptyText}>No medications recorded.</Text> : medications.map((item) => (
                <View key={item.id} style={styles.listRow}>
                  <View style={styles.listRowContent}>
                    <Text style={styles.rowTitle}>{item.medicationName} {!item.isActive && <Text style={styles.inactiveText}>Inactive</Text>}</Text>
                    <Text style={styles.rowMeta}>{[item.dosage, item.frequency, item.route].filter(Boolean).join(' · ')}</Text>
                    <Text style={styles.rowMeta}>{item.startDate || 'No start date'} – {item.endDate || 'Ongoing'}</Text>
                  </View>
                  <View style={styles.rowActions}>
                    <Pressable accessibilityRole="button" onPress={() => { setEditingMedicationId(item.id); setMedicationFormVisible(true); setMedicationForm({ medicationName: item.medicationName, dosage: item.dosage, frequency: item.frequency, route: item.route, startDate: item.startDate || '', endDate: item.endDate || '', notes: item.notes }); }} style={styles.actionLink}><Text style={styles.actionLinkText}>Edit</Text></Pressable>
                    <Pressable accessibilityRole="button" onPress={() => void handleMedicationStatus(item)} style={styles.actionLink}><Text style={styles.actionLinkText}>{item.isActive ? 'Deactivate' : 'Reactivate'}</Text></Pressable>
                  </View>
                </View>
              ))}
              {medicationHistory.length > 0 && (
                <View style={styles.historyEvents}>
                  <Text style={styles.rowTitle}>Medication history</Text>
                  {medicationHistory.slice(0, 5).map((event) => (
                    <View key={event.id} style={styles.historyEvent}>
                      <Text style={styles.rowMeta}>{event.changeType} · {new Date(event.createdAt).toLocaleString()}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Medical history</Text>
              {history ? (
                <>
                  {history.chronicConditions ? <Text style={styles.historyText}>Conditions: {history.chronicConditions}</Text> : null}
                  {history.pastSurgeries ? <Text style={styles.historyText}>Surgeries: {history.pastSurgeries}</Text> : null}
                  {history.hospitalizations ? <Text style={styles.historyText}>Hospitalizations: {history.hospitalizations}</Text> : null}
                  {history.familyHistory ? <Text style={styles.historyText}>Family: {history.familyHistory}</Text> : null}
                  {!history.chronicConditions && !history.pastSurgeries && !history.hospitalizations && !history.familyHistory ? (
                    <Text style={styles.emptyText}>No medical history recorded.</Text>
                  ) : null}
                </>
              ) : <Text style={styles.emptyText}>Loading medical history…</Text>}
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.keyboard}>
        <ScrollView contentContainerStyle={styles.authContent}>
          <Text style={styles.title}>Patient account</Text>
          <Text style={styles.subtitle}>Verify your mobile number to access your medical records.</Text>

          <View style={styles.modeRow}>
            <Pressable onPress={() => { setMode('login'); setOtpRequested(false); setError(null); }} style={[styles.modeButton, mode === 'login' && styles.modeButtonActive]}>
              <Text style={[styles.modeText, mode === 'login' && styles.modeTextActive]}>Login</Text>
            </Pressable>
            <Pressable onPress={() => { setMode('register'); setOtpRequested(false); setError(null); }} style={[styles.modeButton, mode === 'register' && styles.modeButtonActive]}>
              <Text style={[styles.modeText, mode === 'register' && styles.modeTextActive]}>Register</Text>
            </Pressable>
          </View>

          {mode === 'register' && (
            <>
              <Text style={styles.label}>Full name</Text>
              <TextInput accessibilityLabel="Full name" onChangeText={setFullName} placeholder="Patient full name" placeholderTextColor="#8792A2" style={styles.input} value={fullName} />
            </>
          )}

          <Text style={styles.label}>Mobile number</Text>
          <TextInput accessibilityLabel="Mobile number" editable={!otpRequested} keyboardType="phone-pad" onChangeText={setPhone} placeholder="10 digit mobile number" placeholderTextColor="#8792A2" style={styles.input} value={phone} />

          {otpRequested && (
            <>
              <Text style={styles.label}>Six-digit OTP</Text>
              <TextInput accessibilityLabel="OTP code" keyboardType="number-pad" maxLength={6} onChangeText={setCode} placeholder="Enter OTP" placeholderTextColor="#8792A2" style={styles.input} value={code} />
            </>
          )}

          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          {notice ? <Text style={styles.noticeText}>{notice}</Text> : null}

          <Pressable
            accessibilityRole="button"
            disabled={loading}
            onPress={() => void (otpRequested ? handleVerifyOtp() : handleRequestOtp())}
            style={[styles.primaryButton, loading && styles.buttonDisabled]}>
            <Text style={styles.primaryButtonText}>{loading ? 'Please wait…' : otpRequested ? 'Verify OTP' : 'Send OTP'}</Text>
          </Pressable>

          <Pressable accessibilityRole="button" onPress={() => router.navigate('/admin/login')} style={styles.staffButton}>
            <Text style={styles.staffButtonText}>Clinic staff / Admin login</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => router.navigate('/doctor/login')} style={styles.staffButton}>
            <Text style={styles.staffButtonText}>Doctor portal login</Text>
          </Pressable>

          <View style={styles.infoCard}>
            <Text style={styles.infoTitle}>Guest booking is still available</Text>
            <Text style={styles.infoText}>You can continue booking appointments without creating a patient account.</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
