import {
  createAdminDoctor,
  fetchAdminDoctors,
  logoutAdmin,
  resolveDoctorPhotoUrl,
  setAdminDoctorActive,
  uploadAdminImage,
  updateAdminDoctor,
  type AdminDoctor,
  type AdminDoctorInput,
} from '@/services/api';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AdminSidebar } from '@/components/admin-sidebar';
import { DoctorAvatar } from '@/components/doctor-avatar';
import { useCatalog } from '@/store/catalog';
import { chooseCompressedImage } from '@/utils/choose-compressed-image';

type DoctorForm = {
  name: string;
  specialty: string;
  qualification: string;
  experience: string;
  rating: string;
  reviews: string;
  fee: string;
  location: string;
  nextAvailable: string;
  avatar: string;
  imageUrl: string;
};

const emptyForm = (): DoctorForm => ({
  name: '',
  specialty: '',
  qualification: '',
  experience: '0',
  rating: '5',
  reviews: '0',
  fee: '',
  location: '',
  nextAvailable: 'Today',
  avatar: 'MD',
  imageUrl: '',
});

function formFromDoctor(doctor: AdminDoctor): DoctorForm {
  return {
    name: doctor.name,
    specialty: doctor.specialty,
    qualification: doctor.qualification,
    experience: String(doctor.experience),
    rating: String(doctor.rating),
    reviews: String(doctor.reviews),
    fee: String(doctor.fee),
    location: doctor.location,
    nextAvailable: doctor.nextAvailable,
    avatar: doctor.avatar,
    imageUrl: doctor.imageUrl || '',
  };
}

function toDoctorInput(form: DoctorForm): AdminDoctorInput {
  return {
    name: form.name.trim(),
    specialty: form.specialty.trim(),
    qualification: form.qualification.trim(),
    experience: Number(form.experience),
    rating: Number(form.rating),
    reviews: Number(form.reviews),
    fee: Number(form.fee),
    location: form.location.trim(),
    nextAvailable: form.nextAvailable.trim(),
    avatar: form.avatar.trim(),
    imageUrl: form.imageUrl.trim() || null,
  };
}

type FieldProps = {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  keyboardType?: TextInputProps['keyboardType'];
};

function Field({ label, value, onChangeText, placeholder, keyboardType }: FieldProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        autoCapitalize="sentences"
        keyboardType={keyboardType}
        onChangeText={onChangeText}
        placeholder={placeholder || label}
        placeholderTextColor="#8792A2"
        style={styles.input}
        value={value}
      />
    </View>
  );
}

export default function AdminDashboardScreen() {
  const { refreshDoctors, specialties } = useCatalog();
  const [doctors, setDoctors] = useState<AdminDoctor[]>([]);
  const [totalDoctors, setTotalDoctors] = useState(0);
  const [form, setForm] = useState<DoctorForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [expandedDoctorId, setExpandedDoctorId] = useState<string | null>(null);
  const [selectedPhotoUri, setSelectedPhotoUri] = useState<string | null>(null);
  const [selectedPhotoBase64, setSelectedPhotoBase64] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [workingDoctorId, setWorkingDoctorId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [selectedSpecialty, setSelectedSpecialty] = useState('');
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const requestSequence = useRef(0);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { width } = useWindowDimensions();
  const wideLayout = width >= 960;
  const pageSize = 20;

  const handleSearchChange = (value: string) => {
    setSearchInput(value);
    if (searchTimeout.current) clearTimeout(searchTimeout.current);

    const nextSearch = value.trim();
    if (nextSearch === search && page === 1) return;

    searchTimeout.current = setTimeout(() => {
      setLoading(true);
      setSearch(nextSearch);
      setPage(1);
    }, 300);
  };

  useEffect(() => {
    let active = true;
    const requestId = ++requestSequence.current;
    const loadPage = async () => {
      try {
        const result = await fetchAdminDoctors({
          page,
          search,
          specialty: selectedSpecialty,
        });
        if (!active || requestId !== requestSequence.current) return;
        setDoctors(result.doctors);
        setTotalDoctors(result.total);
        setError(null);
        const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize));
        if (page > lastPage) setPage(lastPage);
      } catch (requestError) {
        if (!active || requestId !== requestSequence.current) return;
        const message =
          requestError instanceof Error ? requestError.message : 'Unable to load doctors.';
        if (message.includes('Admin login') || message.includes('Admin session')) {
          router.replace('/admin/login');
        } else {
          setError(message);
        }
      } finally {
        if (active && requestId === requestSequence.current) setLoading(false);
      }
    };

    void loadPage();
    return () => {
      active = false;
    };
  }, [page, reloadKey, search, selectedSpecialty]);

  useEffect(() => {
    return () => {
      if (searchTimeout.current) clearTimeout(searchTimeout.current);
    };
  }, []);

  const updateForm = (field: keyof DoctorForm, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const startCreate = () => {
    setEditingId(null);
    setForm(emptyForm());
    setSelectedPhotoUri(null);
    setSelectedPhotoBase64(null);
    setNotice(null);
    setError(null);
    setShowForm(true);
  };

  const startEdit = (doctor: AdminDoctor) => {
    setEditingId(doctor.id);
    setForm(formFromDoctor(doctor));
    setSelectedPhotoUri(null);
    setSelectedPhotoBase64(null);
    setNotice(null);
    setError(null);
    setShowForm(true);
  };

  const choosePhoto = async () => {
    setError(null);
    try {
      const photo = await chooseCompressedImage();
      if (!photo) return;

      setSelectedPhotoUri(photo.uri);
      setSelectedPhotoBase64(photo.base64);
      updateForm('imageUrl', '');
    } catch (photoError) {
      setError(photoError instanceof Error ? photoError.message : 'Unable to select a photo.');
    }
  };

  const saveDoctor = async () => {
    const input = toDoctorInput(form);
    if (
      !input.name ||
      !input.specialty ||
      !input.qualification ||
      !input.location ||
      !input.nextAvailable ||
      !form.experience.trim() ||
      !form.rating.trim() ||
      !form.reviews.trim() ||
      !form.fee.trim() ||
      !Number.isFinite(input.experience) ||
      !Number.isFinite(input.rating) ||
      !Number.isFinite(input.reviews) ||
      !Number.isFinite(input.fee)
    ) {
      setError('Complete the required fields with valid numbers.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (selectedPhotoBase64) {
        const uploadedPhoto = await uploadAdminImage(selectedPhotoBase64);
        input.imageUrl = uploadedPhoto.imageUrl;
      }
      if (editingId) {
        await updateAdminDoctor(editingId, input);
        setNotice('Doctor details updated.');
      } else {
        await createAdminDoctor(input);
        setNotice('Doctor added to the clinic.');
      }
      setShowForm(false);
      setEditingId(null);
      setForm(emptyForm());
      setSelectedPhotoUri(null);
      setSelectedPhotoBase64(null);
      setSearchInput('');
      setSearch('');
      setSelectedSpecialty('');
      setPage(1);
      setLoading(true);
      setReloadKey((current) => current + 1);
      await refreshDoctors();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to save doctor.');
    } finally {
      setSaving(false);
    }
  };

  const toggleDoctor = async (doctor: AdminDoctor) => {
    setWorkingDoctorId(doctor.id);
    setError(null);
    setNotice(null);
    try {
      await setAdminDoctorActive(doctor.id, !doctor.isActive);
      setNotice(doctor.isActive ? 'Doctor archived.' : 'Doctor restored.');
      setLoading(true);
      setReloadKey((current) => current + 1);
      await refreshDoctors();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to archive or restore doctor.');
    } finally {
      setWorkingDoctorId(null);
    }
  };

  const handleLogout = async () => {
    try {
      await logoutAdmin();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to contact the server.');
    } finally {
      router.replace('/admin/login');
    }
  };

  const photoPreviewUrl =
    selectedPhotoUri || resolveDoctorPhotoUrl(form.imageUrl.trim() || null);
  const pageCount = Math.max(1, Math.ceil(totalDoctors / pageSize));
  const rangeStart = totalDoctors === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(page * pageSize, totalDoctors);

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}>
        <View style={[styles.workspace, wideLayout && styles.wideWorkspace]}>
          {wideLayout && <AdminSidebar active="doctors" />}
          <View style={styles.mainPanel}>
            <View style={styles.topBar}>
              <View>
                <Text style={styles.eyebrow}>Mannu Health Care</Text>
                <Text style={styles.title}>Admin panel</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleLogout()}
                style={styles.logoutButton}>
                <Text style={styles.logoutText}>Log out</Text>
              </Pressable>
            </View>
            {!wideLayout && <AdminSidebar active="doctors" compact />}

            <ScrollView
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              <View style={styles.sectionHeading}>
                <View>
                  <Text style={styles.sectionTitle}>Doctors</Text>
                  <Text style={styles.subtitle}>{totalDoctors.toLocaleString()} doctor records</Text>
                </View>
                <Pressable accessibilityRole="button" onPress={startCreate} style={styles.addButton}>
                  <Text style={styles.addButtonText}>+ Add doctor</Text>
                </Pressable>
              </View>

              <View style={styles.filterPanel}>
                <View style={styles.searchRow}>
                  <TextInput
                    accessibilityLabel="Search doctors by name"
                    autoCapitalize="none"
                    onChangeText={handleSearchChange}
                    placeholder="Search doctor name"
                    placeholderTextColor="#8792A2"
                    returnKeyType="search"
                    style={styles.searchInput}
                    value={searchInput}
                  />
                  {searchInput.length > 0 && (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => handleSearchChange('')}
                      style={styles.clearSearchButton}>
                      <Text style={styles.clearSearchText}>Clear</Text>
                    </Pressable>
                  )}
                </View>
                <Text style={styles.filterLabel}>Filter by specialty</Text>
                <ScrollView
                  horizontal
                  contentContainerStyle={styles.filterChips}
                  showsHorizontalScrollIndicator={false}>
                  <Pressable
                    onPress={() => {
                      if (selectedSpecialty === '') return;
                      setLoading(true);
                      setSelectedSpecialty('');
                      setPage(1);
                    }}
                    style={[
                      styles.filterChip,
                      selectedSpecialty === '' && styles.filterChipActive,
                    ]}>
                    <Text
                      style={[
                        styles.filterChipText,
                        selectedSpecialty === '' && styles.filterChipTextActive,
                      ]}>
                      All
                    </Text>
                  </Pressable>
                  {specialties.map((specialty) => (
                    <Pressable
                      key={specialty.id}
                      onPress={() => {
                        if (selectedSpecialty === specialty.doctorSpecialty) return;
                        setLoading(true);
                        setSelectedSpecialty(specialty.doctorSpecialty);
                        setPage(1);
                      }}
                      style={[
                        styles.filterChip,
                        selectedSpecialty === specialty.doctorSpecialty &&
                          styles.filterChipActive,
                      ]}>
                      <Text
                        style={[
                          styles.filterChipText,
                          selectedSpecialty === specialty.doctorSpecialty &&
                            styles.filterChipTextActive,
                        ]}>
                        {specialty.name}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>

              {error && (
                <View style={styles.errorCard}>
                  <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
                  <Pressable
                    onPress={() => {
                      setLoading(true);
                      setReloadKey((current) => current + 1);
                    }}
                    style={styles.retryButton}>
                    <Text style={styles.retryText}>Try again</Text>
                  </Pressable>
                </View>
              )}
              {notice && <Text style={styles.notice}>{notice}</Text>}

              {showForm && (
            <View style={styles.formCard}>
              <Text style={styles.formTitle}>{editingId ? 'Edit doctor' : 'Add a doctor'}</Text>
              <Field label="Full name" value={form.name} onChangeText={(value) => updateForm('name', value)} />
              <Field label="Specialty" value={form.specialty} onChangeText={(value) => updateForm('specialty', value)} />
              <ScrollView
                horizontal
                contentContainerStyle={styles.specialtyChoices}
                showsHorizontalScrollIndicator={false}>
                {specialties.map((specialty) => (
                  <Pressable
                    key={specialty.id}
                    onPress={() => updateForm('specialty', specialty.doctorSpecialty)}
                    style={[
                      styles.specialtyChoice,
                      form.specialty === specialty.doctorSpecialty && styles.specialtyChoiceActive,
                    ]}>
                    <Text
                      style={[
                        styles.specialtyChoiceText,
                        form.specialty === specialty.doctorSpecialty && styles.specialtyChoiceTextActive,
                      ]}>
                      {specialty.name}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
              <Field label="Qualification" value={form.qualification} onChangeText={(value) => updateForm('qualification', value)} />
              <View style={styles.fieldRow}>
                <View style={styles.halfField}>
                  <Field label="Experience (years)" keyboardType="number-pad" value={form.experience} onChangeText={(value) => updateForm('experience', value)} />
                </View>
                <View style={styles.halfField}>
                  <Field label="Rating (0-5)" keyboardType="decimal-pad" value={form.rating} onChangeText={(value) => updateForm('rating', value)} />
                </View>
              </View>
              <View style={styles.fieldRow}>
                <View style={styles.halfField}>
                  <Field label="Reviews" keyboardType="number-pad" value={form.reviews} onChangeText={(value) => updateForm('reviews', value)} />
                </View>
                <View style={styles.halfField}>
                  <Field label="Fee (₹)" keyboardType="decimal-pad" value={form.fee} onChangeText={(value) => updateForm('fee', value)} />
                </View>
              </View>
              <Field label="Clinic location" value={form.location} onChangeText={(value) => updateForm('location', value)} />
              <Field label="Next available" value={form.nextAvailable} onChangeText={(value) => updateForm('nextAvailable', value)} />
              <Field label="Avatar initials/emoji" value={form.avatar} onChangeText={(value) => updateForm('avatar', value)} />
              <View style={styles.photoField}>
                <Text style={styles.label}>Doctor photo (optional)</Text>
                <View style={styles.photoPickerRow}>
                  {photoPreviewUrl ? (
                    <Image contentFit="cover" source={{ uri: photoPreviewUrl }} style={styles.photoPreview} />
                  ) : (
                    <View style={[styles.photoPreview, styles.photoPlaceholder]}>
                      <Text style={styles.photoPlaceholderText}>Photo</Text>
                    </View>
                  )}
                  <View style={styles.photoPickerActions}>
                    <Pressable accessibilityRole="button" onPress={() => void choosePhoto()} style={styles.photoButton}>
                      <Text style={styles.photoButtonText}>
                        {selectedPhotoUri ? 'Change photo' : 'Upload photo'}
                      </Text>
                    </Pressable>
                    <Text style={styles.photoHelp}>Choose and crop an image. It is resized before upload.</Text>
                  </View>
                </View>
              </View>
              <Field
                label="Or use a photo URL"
                keyboardType="url"
                value={form.imageUrl}
                onChangeText={(value) => {
                  updateForm('imageUrl', value);
                  setSelectedPhotoUri(null);
                  setSelectedPhotoBase64(null);
                }}
              />
              <View style={styles.formActions}>
                <Pressable onPress={() => setShowForm(false)} style={styles.cancelButton}>
                  <Text style={styles.cancelText}>Close</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={saving}
                  onPress={() => void saveDoctor()}
                  style={[styles.saveButton, saving && styles.disabledButton]}>
                  <Text style={styles.saveText}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Add doctor'}</Text>
                </Pressable>
              </View>
            </View>
          )}

              {loading && doctors.length === 0 && (
                <Text style={styles.stateText}>Loading doctors…</Text>
              )}
              {!loading && doctors.length === 0 && !error && (
                <Text style={styles.stateText}>
                  {search || selectedSpecialty
                    ? 'No doctors match these filters.'
                    : 'No doctors yet. Add the first doctor above.'}
                </Text>
              )}

              {doctors.map((doctor) => (
                <View key={doctor.id}>
                  <View
                    style={[
                      styles.doctorRow,
                      wideLayout ? styles.doctorRowWide : styles.doctorRowNarrow,
                    ]}>
                    <View style={styles.doctorSummary}>
                      <DoctorAvatar doctor={doctor} size={48} style={styles.doctorAvatar} />
                      <View style={styles.doctorInfo}>
                        <View style={styles.doctorNameRow}>
                          <Text style={styles.doctorName}>{doctor.name}</Text>
                          <Text
                            style={[
                              styles.status,
                              doctor.isActive ? styles.activeStatus : styles.inactiveStatus,
                            ]}>
                            {doctor.isActive ? 'Active' : 'Archived'}
                          </Text>
                        </View>
                        <Text style={styles.doctorSpecialty}>{doctor.specialty}</Text>
                        <Text style={styles.doctorDetail}>{doctor.qualification}</Text>
                        <Text style={styles.doctorDetail}>
                          {doctor.experience} yrs · ★ {doctor.rating} · ₹{doctor.fee}
                        </Text>
                      </View>
                    </View>
                    <View style={[styles.rowActions, !wideLayout && styles.rowActionsNarrow]}>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() =>
                          setExpandedDoctorId((current) =>
                            current === doctor.id ? null : doctor.id,
                          )
                        }
                        style={styles.rowAction}>
                        <Text style={styles.rowActionText}>
                          {expandedDoctorId === doctor.id ? 'Hide' : 'Details'}
                        </Text>
                      </Pressable>
                      <Pressable onPress={() => startEdit(doctor)} style={styles.rowAction}>
                        <Text style={styles.rowActionText}>Edit</Text>
                      </Pressable>
                      <Pressable
                        disabled={workingDoctorId === doctor.id}
                        onPress={() => void toggleDoctor(doctor)}
                        style={styles.rowAction}>
                        <Text style={styles.rowActionText}>
                          {workingDoctorId === doctor.id
                            ? 'Updating…'
                            : doctor.isActive
                              ? 'Archive'
                              : 'Restore'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                  {expandedDoctorId === doctor.id && (
                    <View style={styles.detailPanel}>
                      <Text style={styles.detailLine}>Clinic: {doctor.location}</Text>
                      <Text style={styles.detailLine}>Next available: {doctor.nextAvailable}</Text>
                      <Text style={styles.detailLine}>Patient reviews: {doctor.reviews}</Text>
                    </View>
                  )}
                </View>
              ))}

              <View style={styles.pagination}>
                <Text style={styles.paginationSummary}>
                  Showing {rangeStart}–{rangeEnd} of {totalDoctors.toLocaleString()}
                </Text>
                <View style={styles.paginationControls}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={page <= 1 || loading}
                    onPress={() => {
                      setLoading(true);
                      setPage((current) => Math.max(1, current - 1));
                    }}
                    style={[styles.pageButton, (page <= 1 || loading) && styles.pageButtonDisabled]}>
                    <Text style={styles.pageButtonText}>Previous</Text>
                  </Pressable>
                  <Text style={styles.pageNumber}>
                    Page {page} of {pageCount}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    disabled={page >= pageCount || loading}
                    onPress={() => {
                      setLoading(true);
                      setPage((current) => Math.min(pageCount, current + 1));
                    }}
                    style={[
                      styles.pageButton,
                      (page >= pageCount || loading) && styles.pageButtonDisabled,
                    ]}>
                    <Text style={styles.pageButtonText}>Next</Text>
                  </Pressable>
                </View>
              </View>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFF7F2' },
  flex: { flex: 1 },
  workspace: { flex: 1 },
  wideWorkspace: { flexDirection: 'row' },
  mainPanel: { flex: 1, minWidth: 0 },
  content: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 36 },
  topBar: { minHeight: 72, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 22, paddingVertical: 10 },
  eyebrow: { color: '#087D73', fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  title: { color: '#1F2937', fontSize: 27, fontWeight: '800', marginTop: 3 },
  logoutButton: { borderWidth: 1, borderColor: '#E8DED8', backgroundColor: '#FFFFFF', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  logoutText: { color: '#B42318', fontSize: 12, fontWeight: '800' },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 10, marginBottom: 14 },
  sectionTitle: { color: '#1F2937', fontSize: 19, fontWeight: '800' },
  subtitle: { color: '#64738B', fontSize: 12, marginTop: 3 },
  addButton: { backgroundColor: '#087D73', borderRadius: 11, paddingHorizontal: 13, paddingVertical: 10 },
  addButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  filterPanel: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E8DED8', borderRadius: 14, padding: 12, marginBottom: 12 },
  searchRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#E8DED8', borderRadius: 10, paddingHorizontal: 12 },
  searchInput: { flex: 1, minWidth: 0, color: '#1F2937', fontSize: 14, paddingVertical: 9 },
  clearSearchButton: { paddingHorizontal: 8, paddingVertical: 6 },
  clearSearchText: { color: '#087D73', fontSize: 12, fontWeight: '800' },
  filterLabel: { color: '#475467', fontSize: 11, fontWeight: '700', marginTop: 12, marginBottom: 7 },
  filterChips: { gap: 7 },
  filterChip: { borderWidth: 1, borderColor: '#E8DED8', borderRadius: 15, backgroundColor: '#FFFCFA', paddingHorizontal: 11, paddingVertical: 7 },
  filterChipActive: { borderColor: '#087D73', backgroundColor: '#E4F3F0' },
  filterChipText: { color: '#64738B', fontSize: 11, fontWeight: '700' },
  filterChipTextActive: { color: '#087D73' },
  error: { color: '#B42318', fontSize: 13, lineHeight: 19, backgroundColor: '#FEECEB', padding: 12, borderRadius: 11, marginBottom: 12 },
  errorCard: { backgroundColor: '#FEECEB', borderRadius: 11, padding: 12, marginBottom: 12 },
  retryButton: { alignSelf: 'flex-start', marginTop: 10, paddingVertical: 5 },
  retryText: { color: '#087D73', fontSize: 12, fontWeight: '800' },
  notice: { color: '#087D73', fontSize: 13, backgroundColor: '#E4F3F0', padding: 12, borderRadius: 11, marginBottom: 12 },
  formCard: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E8DED8', borderRadius: 18, padding: 16, marginBottom: 16 },
  formTitle: { color: '#1F2937', fontSize: 18, fontWeight: '800', marginBottom: 8 },
  field: { flex: 1, marginTop: 10 },
  specialtyChoices: { gap: 7, paddingTop: 9, paddingBottom: 3 },
  specialtyChoice: { borderWidth: 1, borderColor: '#E8DED8', borderRadius: 14, backgroundColor: '#FFFCFA', paddingHorizontal: 10, paddingVertical: 7 },
  specialtyChoiceActive: { borderColor: '#087D73', backgroundColor: '#E4F3F0' },
  specialtyChoiceText: { color: '#64738B', fontSize: 11, fontWeight: '700' },
  specialtyChoiceTextActive: { color: '#087D73' },
  fieldRow: { flexDirection: 'row', gap: 10 },
  halfField: { flex: 1 },
  label: { color: '#475467', fontSize: 11, fontWeight: '700', marginBottom: 5 },
  input: { minHeight: 46, borderWidth: 1, borderColor: '#E8DED8', borderRadius: 10, backgroundColor: '#FFFCFA', color: '#1F2937', paddingHorizontal: 11, fontSize: 14 },
  photoField: { marginTop: 10 },
  photoPickerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  photoPreview: { width: 68, height: 68, borderRadius: 14 },
  photoPlaceholder: { backgroundColor: '#E4F3F0', alignItems: 'center', justifyContent: 'center' },
  photoPlaceholderText: { color: '#087D73', fontSize: 12, fontWeight: '700' },
  photoPickerActions: { flex: 1, alignItems: 'flex-start' },
  photoButton: { backgroundColor: '#E4F3F0', borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9 },
  photoButtonText: { color: '#087D73', fontSize: 12, fontWeight: '800' },
  photoHelp: { color: '#64738B', fontSize: 11, marginTop: 6 },
  formActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 16 },
  cancelButton: { borderWidth: 1, borderColor: '#E8DED8', borderRadius: 10, paddingHorizontal: 15, paddingVertical: 11 },
  cancelText: { color: '#475467', fontSize: 12, fontWeight: '700' },
  saveButton: { backgroundColor: '#087D73', borderRadius: 10, paddingHorizontal: 16, paddingVertical: 11 },
  disabledButton: { opacity: 0.6 },
  saveText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  stateText: { color: '#64738B', fontSize: 14, textAlign: 'center', paddingVertical: 24 },
  doctorRow: { backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderBottomColor: '#E8DED8', paddingHorizontal: 12, paddingVertical: 13 },
  doctorRowWide: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  doctorRowNarrow: { flexDirection: 'column', gap: 10 },
  doctorSummary: { flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0 },
  doctorAvatar: { width: 48, height: 48, borderRadius: 15, backgroundColor: '#E4F3F0', alignItems: 'center', justifyContent: 'center' },
  doctorInfo: { flex: 1, minWidth: 0, marginHorizontal: 11 },
  doctorNameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  doctorName: { color: '#1F2937', fontSize: 15, fontWeight: '800' },
  doctorSpecialty: { color: '#087D73', fontSize: 12, marginTop: 2 },
  doctorDetail: { color: '#64738B', fontSize: 11, marginTop: 4 },
  status: { fontSize: 10, fontWeight: '800', borderRadius: 7, overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 5 },
  activeStatus: { color: '#087D73', backgroundColor: '#E4F3F0' },
  inactiveStatus: { color: '#667085', backgroundColor: '#F2F4F7' },
  rowActions: { flexDirection: 'row', gap: 6, width: 282 },
  rowActionsNarrow: { width: '100%' },
  rowAction: { flex: 1, alignItems: 'center', borderWidth: 1, borderColor: '#D5E8E4', borderRadius: 9, paddingHorizontal: 5, paddingVertical: 8 },
  rowActionText: { color: '#087D73', fontSize: 11, fontWeight: '800' },
  detailPanel: { borderTopWidth: 1, borderTopColor: '#F0E9E5', marginTop: 12, paddingTop: 10 },
  detailLine: { color: '#64738B', fontSize: 12, lineHeight: 19 },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, paddingVertical: 16 },
  paginationSummary: { color: '#64738B', fontSize: 12 },
  paginationControls: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pageButton: { borderWidth: 1, borderColor: '#D5E8E4', borderRadius: 9, backgroundColor: '#FFFFFF', paddingHorizontal: 11, paddingVertical: 8 },
  pageButtonDisabled: { opacity: 0.45 },
  pageButtonText: { color: '#087D73', fontSize: 11, fontWeight: '800' },
  pageNumber: { color: '#475467', fontSize: 11, fontWeight: '700' },
});
