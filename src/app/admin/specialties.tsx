import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  createAdminSpecialty,
  fetchAdminSpecialties,
  logoutAdmin,
  resolveDoctorPhotoUrl,
  setAdminSpecialtyActive,
  updateAdminSpecialty,
  uploadAdminImage,
  type AdminSpecialty,
  type AdminSpecialtyInput,
} from '@/services/api';
import { AdminSidebar } from '@/components/admin-sidebar';
import { useCatalog } from '@/store/catalog';
import { chooseCompressedImage } from '@/utils/choose-compressed-image';

type SpecialtyForm = {
  name: string;
  imageUrl: string;
  tint: string;
};

const emptyForm = (): SpecialtyForm => ({
  name: '',
  imageUrl: '',
  tint: '#E4F3F0',
});

function formFromSpecialty(specialty: AdminSpecialty): SpecialtyForm {
  return {
    name: specialty.name,
    imageUrl: specialty.imageUrl || '',
    tint: specialty.tint,
  };
}

function toSpecialtyInput(form: SpecialtyForm): AdminSpecialtyInput {
  return {
    name: form.name.trim(),
    imageUrl: form.imageUrl.trim() || null,
    tint: form.tint,
  };
}

export default function AdminSpecialtiesScreen() {
  const { doctors, refreshDoctors, refreshSpecialties } = useCatalog();
  const { width } = useWindowDimensions();
  const wideLayout = width >= 960;
  const [specialties, setSpecialties] = useState<AdminSpecialty[]>([]);
  const [form, setForm] = useState<SpecialtyForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [selectedImageUri, setSelectedImageUri] = useState<string | null>(null);
  const [selectedImageBase64, setSelectedImageBase64] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadSpecialties = useCallback(async () => {
    try {
      setSpecialties(await fetchAdminSpecialties());
      setError(null);
    } catch (requestError) {
      const message =
        requestError instanceof Error ? requestError.message : 'Unable to load specialties.';
      if (message.includes('Admin login') || message.includes('Admin session')) {
        router.replace('/admin/login');
      } else {
        setError(message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchAdminSpecialties()
      .then((loadedSpecialties) => {
        if (active) {
          setSpecialties(loadedSpecialties);
          setError(null);
        }
      })
      .catch((requestError: unknown) => {
        const message =
          requestError instanceof Error ? requestError.message : 'Unable to load specialties.';
        if (message.includes('Admin login') || message.includes('Admin session')) {
          router.replace('/admin/login');
        } else if (active) {
          setError(message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const updateForm = (field: keyof SpecialtyForm, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const startCreate = () => {
    setEditingId(null);
    setForm(emptyForm());
    setSelectedImageUri(null);
    setSelectedImageBase64(null);
    setError(null);
    setNotice(null);
    setShowForm(true);
  };

  const startEdit = (specialty: AdminSpecialty) => {
    setEditingId(specialty.id);
    setForm(formFromSpecialty(specialty));
    setSelectedImageUri(null);
    setSelectedImageBase64(null);
    setError(null);
    setNotice(null);
    setShowForm(true);
  };

  const chooseImage = async () => {
    setError(null);
    try {
      const image = await chooseCompressedImage();
      if (!image) return;

      setSelectedImageUri(image.uri);
      setSelectedImageBase64(image.base64);
      updateForm('imageUrl', '');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to select an image.');
    }
  };

  const saveSpecialty = async () => {
    if (form.name.trim().length < 2) {
      setError('Enter a specialty name with at least 2 characters.');
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const input = toSpecialtyInput(form);
      if (selectedImageBase64) {
        const uploadedImage = await uploadAdminImage(selectedImageBase64);
        input.imageUrl = uploadedImage.imageUrl;
      }

      if (editingId) {
        const updatedSpecialty = await updateAdminSpecialty(editingId, input);
        setSpecialties((current) =>
          current.map((specialty) =>
            specialty.id === updatedSpecialty.id ? updatedSpecialty : specialty,
          ),
        );
        setNotice('Specialty updated. Matching doctor categories were updated too.');
      } else {
        await createAdminSpecialty(input);
        setNotice('Specialty added.');
      }
      setShowForm(false);
      setEditingId(null);
      setForm(emptyForm());
      setSelectedImageUri(null);
      setSelectedImageBase64(null);
      if (!editingId) await loadSpecialties();
      await refreshSpecialties();
      await refreshDoctors();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to save specialty.');
    } finally {
      setSaving(false);
    }
  };

  const toggleSpecialty = async (specialty: AdminSpecialty) => {
    setWorkingId(specialty.id);
    setError(null);
    setNotice(null);
    try {
      await setAdminSpecialtyActive(specialty.id, !specialty.isActive);
      setNotice(specialty.isActive ? 'Specialty archived.' : 'Specialty restored.');
      await loadSpecialties();
      await refreshSpecialties();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'Unable to archive or restore specialty.',
      );
    } finally {
      setWorkingId(null);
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

  const previewUrl = selectedImageUri || resolveDoctorPhotoUrl(form.imageUrl.trim() || null);

  const renderSpecialtyForm = (isEditing: boolean) => (
    <View style={[styles.formCard, isEditing && styles.inlineFormCard]}>
      <Text style={styles.formTitle}>{isEditing ? 'Edit specialty' : 'Add specialty'}</Text>
      <View style={styles.field}>
        <Text style={styles.label}>Specialty name</Text>
        <TextInput
          autoCapitalize="words"
          onChangeText={(value) => updateForm('name', value)}
          placeholder="e.g. Cardiologist"
          placeholderTextColor="#8792A2"
          style={styles.input}
          value={form.name}
        />
      </View>

      <View style={styles.photoField}>
        <Text style={styles.label}>Specialty image (optional)</Text>
        <View style={styles.photoPickerRow}>
          {previewUrl ? (
            <Image contentFit="cover" source={{ uri: previewUrl }} style={styles.photoPreview} />
          ) : (
            <View style={[styles.photoPreview, styles.photoPlaceholder, { backgroundColor: form.tint }]}>
              <Text style={styles.photoPlaceholderText}>Image</Text>
            </View>
          )}
          <View style={styles.photoPickerActions}>
            <Pressable accessibilityRole="button" onPress={() => void chooseImage()} style={styles.photoButton}>
              <Text style={styles.photoButtonText}>
                {selectedImageUri ? 'Change image' : 'Upload image'}
              </Text>
            </Pressable>
            <Text style={styles.photoHelp}>Select and crop; the image is resized before upload.</Text>
          </View>
        </View>
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>Or use an image URL</Text>
        <TextInput
          autoCapitalize="none"
          keyboardType="url"
          onChangeText={(value) => {
            updateForm('imageUrl', value);
            setSelectedImageUri(null);
            setSelectedImageBase64(null);
          }}
          placeholder="https://..."
          placeholderTextColor="#8792A2"
          style={styles.input}
          value={form.imageUrl}
        />
      </View>
      <View style={styles.formActions}>
        <Pressable
          onPress={() => {
            setShowForm(false);
            setEditingId(null);
            setError(null);
          }}
          style={styles.cancelButton}>
          <Text style={styles.cancelText}>Close</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={saving}
          onPress={() => void saveSpecialty()}
          style={[styles.saveButton, saving && styles.disabledButton]}>
          <Text style={styles.saveText}>
            {saving ? 'Saving…' : isEditing ? 'Save changes' : 'Add specialty'}
          </Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}>
        <View style={[styles.workspace, wideLayout && styles.wideWorkspace]}>
          {wideLayout && <AdminSidebar active="specialties" />}
          <View style={styles.mainPanel}>
            <View style={styles.topBar}>
              <View style={styles.headerCopy}>
              <Text style={styles.eyebrow}>Mannu Health Care</Text>
              <Text style={styles.title}>Specialties</Text>
              </View>
              <Pressable accessibilityRole="button" onPress={() => void handleLogout()} style={styles.logoutButton}>
                <Text style={styles.logoutText}>Log out</Text>
              </Pressable>
            </View>
            {!wideLayout && <AdminSidebar active="specialties" compact />}

            <ScrollView
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              <View style={styles.sectionHeading}>
                <Text style={styles.subtitle}>
                  {specialties.length} categories · Archiving keeps doctors and appointment history
                </Text>
                <Pressable accessibilityRole="button" onPress={startCreate} style={styles.addButton}>
                  <Text style={styles.addButtonText}>+ Add</Text>
                </Pressable>
              </View>

          {error && (
            <View style={styles.errorCard}>
              <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>
              <Pressable onPress={() => void loadSpecialties()} style={styles.retryButton}>
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            </View>
          )}
          {notice && <Text style={styles.notice}>{notice}</Text>}

          {showForm && !editingId && renderSpecialtyForm(false)}

          {loading && specialties.length === 0 && (
            <Text style={styles.stateText}>Loading specialties…</Text>
          )}
          {!loading && specialties.length === 0 && !error && (
            <Text style={styles.stateText}>No specialties yet. Add the first one above.</Text>
          )}

          {specialties.map((specialty) => {
            if (showForm && editingId === specialty.id) {
              return <View key={specialty.id}>{renderSpecialtyForm(true)}</View>;
            }

            const imageUrl = resolveDoctorPhotoUrl(specialty.imageUrl);
            const doctorCount = doctors.filter(
              (doctor) => doctor.specialty === specialty.doctorSpecialty,
            ).length;

            return (
              <View key={specialty.id} style={styles.specialtyCard}>
                {imageUrl ? (
                  <Image contentFit="cover" source={{ uri: imageUrl }} style={styles.specialtyImage} />
                ) : (
                  <View style={[styles.specialtyImage, styles.imagePlaceholder, { backgroundColor: specialty.tint }]}>
                    <Text style={styles.placeholderMark}>＋</Text>
                  </View>
                )}
                <View style={styles.specialtyInfo}>
                  <View style={styles.nameRow}>
                    <Text style={styles.specialtyName}>{specialty.name}</Text>
                    <Text style={[styles.status, specialty.isActive ? styles.activeStatus : styles.inactiveStatus]}>
                      {specialty.isActive ? 'Active' : 'Archived'}
                    </Text>
                  </View>
                  <Text style={styles.doctorCount}>
                    {doctorCount} {doctorCount === 1 ? 'doctor' : 'doctors'}
                  </Text>
                  <View style={styles.cardActions}>
                    <Pressable onPress={() => startEdit(specialty)} style={styles.editButton}>
                      <Text style={styles.editText}>Edit</Text>
                    </Pressable>
                    <Pressable
                      disabled={workingId === specialty.id}
                      onPress={() => void toggleSpecialty(specialty)}
                      style={styles.statusButton}>
                      <Text style={styles.statusButtonText}>
                        {workingId === specialty.id
                          ? 'Updating…'
                          : specialty.isActive
                            ? 'Archive'
                            : 'Restore'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            );
          })}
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
  headerCopy: { flex: 1 },
  eyebrow: { color: '#087D73', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  title: { color: '#1F2937', fontSize: 24, fontWeight: '800', marginTop: 2 },
  logoutButton: { borderWidth: 1, borderColor: '#E8DED8', backgroundColor: '#FFFFFF', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  logoutText: { color: '#B42318', fontSize: 12, fontWeight: '800' },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 },
  subtitle: { flex: 1, color: '#64738B', fontSize: 12, lineHeight: 18 },
  addButton: { backgroundColor: '#087D73', borderRadius: 10, paddingHorizontal: 13, paddingVertical: 10 },
  addButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  errorCard: { backgroundColor: '#FEECEB', borderRadius: 11, padding: 12, marginBottom: 12 },
  errorText: { color: '#B42318', fontSize: 13, lineHeight: 19 },
  retryButton: { alignSelf: 'flex-start', marginTop: 8 },
  retryText: { color: '#087D73', fontSize: 12, fontWeight: '800' },
  notice: { color: '#087D73', fontSize: 13, backgroundColor: '#E4F3F0', padding: 12, borderRadius: 11, marginBottom: 12 },
  formCard: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E8DED8', borderRadius: 17, padding: 15, marginBottom: 16 },
  inlineFormCard: { marginBottom: 10 },
  formTitle: { color: '#1F2937', fontSize: 17, fontWeight: '800', marginBottom: 4 },
  field: { marginTop: 10 },
  label: { color: '#475467', fontSize: 11, fontWeight: '700', marginBottom: 5 },
  input: { minHeight: 46, borderWidth: 1, borderColor: '#E8DED8', borderRadius: 10, backgroundColor: '#FFFCFA', color: '#1F2937', paddingHorizontal: 11, fontSize: 14 },
  photoField: { marginTop: 14 },
  photoPickerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  photoPreview: { width: 68, height: 68, borderRadius: 14 },
  photoPlaceholder: { alignItems: 'center', justifyContent: 'center' },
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
  specialtyCard: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E8DED8', borderRadius: 16, padding: 12, marginBottom: 10 },
  specialtyImage: { width: 54, height: 54, borderRadius: 27 },
  imagePlaceholder: { alignItems: 'center', justifyContent: 'center' },
  placeholderMark: { color: '#087D73', fontSize: 24 },
  specialtyInfo: { flex: 1, marginLeft: 12 },
  nameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  specialtyName: { flex: 1, color: '#1F2937', fontSize: 14, fontWeight: '800' },
  status: { fontSize: 9, fontWeight: '800', borderRadius: 7, overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 5 },
  activeStatus: { color: '#087D73', backgroundColor: '#E4F3F0' },
  inactiveStatus: { color: '#667085', backgroundColor: '#F2F4F7' },
  doctorCount: { color: '#64738B', fontSize: 11, marginTop: 4 },
  cardActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  editButton: { flex: 1, alignItems: 'center', borderWidth: 1, borderColor: '#087D73', borderRadius: 9, paddingVertical: 8 },
  editText: { color: '#087D73', fontSize: 11, fontWeight: '800' },
  statusButton: { flex: 1, alignItems: 'center', borderWidth: 1, borderColor: '#E8DED8', borderRadius: 9, paddingVertical: 8 },
  statusButtonText: { color: '#475467', fontSize: 11, fontWeight: '700' },
});
