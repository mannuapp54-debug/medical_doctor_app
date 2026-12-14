import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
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
import { AdminSidebar } from '@/components/admin-sidebar';
import {
  createAdminHomeBanner,
  fetchAdminHomeBanners,
  logoutAdmin,
  resolveDoctorPhotoUrl,
  setAdminHomeBannerActive,
  deleteAdminHomeBanner,
  updateAdminHomeBanner,
  uploadAdminImage,
  type AdminHomeBanner,
  type AdminHomeBannerInput,
} from '@/services/api';
import { useCatalog } from '@/store/catalog';
import { chooseCompressedImage } from '@/utils/choose-compressed-image';

type BannerForm = {
  eyebrow: string;
  title: string;
  buttonText: string;
  imageUrl: string;
};

const emptyForm = (): BannerForm => ({
  eyebrow: '',
  title: '',
  buttonText: '',
  imageUrl: '',
});

function formFromBanner(banner: AdminHomeBanner): BannerForm {
  return {
    eyebrow: banner.eyebrow,
    title: banner.title,
    buttonText: banner.buttonText,
    imageUrl: banner.imageUrl || '',
  };
}

export default function AdminBannersScreen() {
  const { refreshHomeBanners } = useCatalog();
  const { width } = useWindowDimensions();
  const wideLayout = width >= 960;
  const [banners, setBanners] = useState<AdminHomeBanner[]>([]);
  const [form, setForm] = useState<BannerForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [selectedImageUri, setSelectedImageUri] = useState<string | null>(null);
  const [selectedImageBase64, setSelectedImageBase64] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadBanners = useCallback(async () => {
    setLoading(true);
    try {
      setBanners(await fetchAdminHomeBanners());
      setError(null);
    } catch (requestError) {
      const message =
        requestError instanceof Error ? requestError.message : 'Unable to load home banners.';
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
    fetchAdminHomeBanners()
      .then((loadedBanners) => {
        if (active) {
          setBanners(loadedBanners);
          setError(null);
        }
      })
      .catch((requestError: unknown) => {
        const message =
          requestError instanceof Error ? requestError.message : 'Unable to load home banners.';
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

  const updateForm = (field: keyof BannerForm, value: string) => {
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

  const startEdit = (banner: AdminHomeBanner) => {
    setEditingId(banner.id);
    setForm(formFromBanner(banner));
    setSelectedImageUri(null);
    setSelectedImageBase64(null);
    setError(null);
    setNotice(null);
    setShowForm(true);
  };

  const chooseImage = async () => {
    setError(null);
    try {
      const image = await chooseCompressedImage({
        aspect: [16, 9],
        maxWidth: 1280,
        maxHeight: 720,
      });
      if (!image) return;

      setSelectedImageUri(image.uri);
      setSelectedImageBase64(image.base64);
      updateForm('imageUrl', '');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to select an image.');
    }
  };

  const saveBanner = async () => {
    if (!selectedImageBase64 && !form.imageUrl.trim()) {
      setError('Upload a banner image or enter an image URL.');
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const input: AdminHomeBannerInput = {
        eyebrow: form.eyebrow.trim(),
        title: form.title.trim(),
        buttonText: form.buttonText.trim(),
        imageUrl: form.imageUrl.trim(),
      };
      if (selectedImageBase64) {
        const uploadedImage = await uploadAdminImage(selectedImageBase64);
        input.imageUrl = uploadedImage.imageUrl;
      }

      if (editingId) {
        const updatedBanner = await updateAdminHomeBanner(editingId, input);
        setBanners((current) =>
          current.map((banner) => (banner.id === updatedBanner.id ? updatedBanner : banner)),
        );
        setNotice('Home banner updated.');
      } else {
        await createAdminHomeBanner(input);
        setNotice('Home banner added.');
      }
      setShowForm(false);
      setEditingId(null);
      setForm(emptyForm());
      setSelectedImageUri(null);
      setSelectedImageBase64(null);
      await loadBanners();
      await refreshHomeBanners();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to save home banner.');
    } finally {
      setSaving(false);
    }
  };

  const toggleBanner = async (banner: AdminHomeBanner) => {
    setWorkingId(banner.id);
    setError(null);
    setNotice(null);
    try {
      await setAdminHomeBannerActive(banner.id, !banner.isActive);
      setNotice(banner.isActive ? 'Home banner archived.' : 'Home banner restored.');
      await loadBanners();
      await refreshHomeBanners();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'Unable to archive or restore banner.',
      );
    } finally {
      setWorkingId(null);
    }
  };

  const confirmDeleteBanner = async (banner: AdminHomeBanner) => {
    setWorkingId(banner.id);
    setError(null);
    setNotice(null);
    try {
      await deleteAdminHomeBanner(banner.id);
      setNotice('Home banner deleted.');
      await loadBanners();
      await refreshHomeBanners();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to delete banner.');
    } finally {
      setWorkingId(null);
    }
  };

  const deleteBanner = (banner: AdminHomeBanner) => {
    const message = `Permanently delete "${banner.eyebrow || banner.title}"? This cannot be undone.`;
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(message)) {
        void confirmDeleteBanner(banner);
      }
      return;
    }

    Alert.alert('Delete home banner?', message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => void confirmDeleteBanner(banner),
      },
    ]);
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

  const renderForm = (isEditing: boolean) => (
    <View style={[styles.formCard, isEditing && styles.inlineFormCard]}>
      <Text style={styles.formTitle}>{isEditing ? 'Edit home banner' : 'Add home banner'}</Text>
      <View style={styles.field}>
        <Text style={styles.label}>Small heading (optional)</Text>
        <TextInput
          autoCapitalize="characters"
          maxLength={80}
          onChangeText={(value) => updateForm('eyebrow', value)}
          placeholder="e.g. CLINIC APPOINTMENT"
          placeholderTextColor="#8792A2"
          style={styles.input}
          value={form.eyebrow}
        />
      </View>
      <View style={styles.field}>
        <Text style={styles.label}>Main banner text (optional)</Text>
        <TextInput
          autoCapitalize="sentences"
          maxLength={120}
          multiline
          onChangeText={(value) => updateForm('title', value)}
          placeholder="Write the message shown on the home screen"
          placeholderTextColor="#8792A2"
          style={[styles.input, styles.multilineInput]}
          value={form.title}
        />
      </View>
      <View style={styles.field}>
        <Text style={styles.label}>Button text (optional)</Text>
        <TextInput
          autoCapitalize="sentences"
          maxLength={40}
          onChangeText={(value) => updateForm('buttonText', value)}
          placeholder="e.g. Find a doctor"
          placeholderTextColor="#8792A2"
          style={styles.input}
          value={form.buttonText}
        />
      </View>

      <View style={styles.photoField}>
        <Text style={styles.label}>Banner image (required, 16:9)</Text>
        <View style={styles.photoPickerRow}>
          {previewUrl ? (
            <Image contentFit="cover" source={{ uri: previewUrl }} style={styles.photoPreview} />
          ) : (
            <View style={[styles.photoPreview, styles.photoPlaceholder]}>
              <Text style={styles.photoPlaceholderText}>Image</Text>
            </View>
          )}
          <View style={styles.photoPickerActions}>
            <Pressable accessibilityRole="button" onPress={() => void chooseImage()} style={styles.photoButton}>
              <Text style={styles.photoButtonText}>
                {selectedImageUri ? 'Change image' : 'Upload image'}
              </Text>
            </Pressable>
            <Text style={styles.photoHelp}>Choose and crop a wide image. It is resized before upload.</Text>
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
          <Text style={styles.cancelText}>Cancel</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={saving}
          onPress={() => void saveBanner()}
          style={[styles.saveButton, saving && styles.disabledButton]}>
          <Text style={styles.saveText}>
            {saving ? 'Saving...' : isEditing ? 'Save changes' : 'Add banner'}
          </Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
        <View style={[styles.workspace, wideLayout && styles.wideWorkspace]}>
          {wideLayout && <AdminSidebar active="banners" />}
          <View style={styles.mainPanel}>
            <View style={styles.topBar}>
              <View style={styles.headerCopy}>
                <Text style={styles.eyebrow}>Mannu Health Care</Text>
                <Text style={styles.title}>Home banners</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleLogout()}
                style={styles.logoutButton}>
                <Text style={styles.logoutText}>Log out</Text>
              </Pressable>
            </View>
            {!wideLayout && <AdminSidebar active="banners" compact />}

            <ScrollView
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              <View style={styles.sectionHeading}>
                <Text style={styles.subtitle}>Add images and text for the home screen carousel.</Text>
                <Pressable accessibilityRole="button" onPress={startCreate} style={styles.addButton}>
                  <Text style={styles.addButtonText}>+ Add</Text>
                </Pressable>
              </View>

              {error && (
                <View style={styles.errorCard}>
                  <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>
                  <Pressable onPress={() => void loadBanners()} style={styles.retryButton}>
                    <Text style={styles.retryText}>Try again</Text>
                  </Pressable>
                </View>
              )}
              {notice && <Text style={styles.notice}>{notice}</Text>}

              {showForm && !editingId && renderForm(false)}
              {loading && banners.length === 0 && <Text style={styles.stateText}>Loading banners...</Text>}
              {!loading && banners.length === 0 && !error && (
                <Text style={styles.stateText}>No banners yet. Add the first one above.</Text>
              )}

              {banners.map((banner) => {
                if (showForm && editingId === banner.id) {
                  return <View key={banner.id}>{renderForm(true)}</View>;
                }

                const imageUrl = resolveDoctorPhotoUrl(banner.imageUrl);
                return (
                  <View key={banner.id} style={styles.bannerCard}>
                    {imageUrl ? (
                      <Image contentFit="cover" source={{ uri: imageUrl }} style={styles.bannerPreview} />
                    ) : (
                      <View style={[styles.bannerPreview, styles.previewPlaceholder]}>
                        <Text style={styles.photoPlaceholderText}>No image</Text>
                      </View>
                    )}
                    <View style={styles.bannerInfo}>
                      <View style={styles.nameRow}>
                        <Text style={styles.bannerEyebrow}>{banner.eyebrow}</Text>
                        <Text style={[styles.status, banner.isActive ? styles.activeStatus : styles.inactiveStatus]}>
                          {banner.isActive ? 'Active' : 'Archived'}
                        </Text>
                      </View>
                      <Text style={styles.bannerTitle}>{banner.title}</Text>
                      <Text style={styles.bannerButton}>{banner.buttonText}</Text>
                      <View style={styles.cardActions}>
                        <Pressable onPress={() => startEdit(banner)} style={styles.editButton}>
                          <Text style={styles.editText}>Edit</Text>
                        </Pressable>
                        <Pressable
                          disabled={workingId === banner.id}
                          onPress={() => void toggleBanner(banner)}
                          style={styles.statusButton}>
                          <Text style={styles.statusButtonText}>
                            {workingId === banner.id
                              ? 'Updating...'
                              : banner.isActive
                                ? 'Archive'
                                : 'Restore'}
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          disabled={workingId === banner.id}
                          onPress={() => deleteBanner(banner)}
                          style={[styles.deleteButton, workingId === banner.id && styles.disabledButton]}>
                          <Text style={styles.deleteText}>
                            {workingId === banner.id ? 'Deleting...' : 'Delete'}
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
  topBar: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingVertical: 10,
  },
  headerCopy: { flex: 1 },
  eyebrow: { color: '#087D73', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  title: { color: '#1F2937', fontSize: 24, fontWeight: '800', marginTop: 2 },
  logoutButton: {
    borderWidth: 1,
    borderColor: '#E8DED8',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  logoutText: { color: '#B42318', fontSize: 12, fontWeight: '800' },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 14,
  },
  subtitle: { flex: 1, color: '#64738B', fontSize: 12, lineHeight: 18 },
  addButton: { backgroundColor: '#087D73', borderRadius: 10, paddingHorizontal: 13, paddingVertical: 10 },
  addButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  errorCard: { backgroundColor: '#FEECEB', borderRadius: 11, padding: 12, marginBottom: 12 },
  errorText: { color: '#B42318', fontSize: 13, lineHeight: 19 },
  retryButton: { alignSelf: 'flex-start', marginTop: 8 },
  retryText: { color: '#087D73', fontSize: 12, fontWeight: '800' },
  notice: {
    color: '#087D73',
    fontSize: 13,
    backgroundColor: '#E4F3F0',
    padding: 12,
    borderRadius: 11,
    marginBottom: 12,
  },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E8DED8',
    borderRadius: 17,
    padding: 15,
    marginBottom: 16,
  },
  inlineFormCard: { marginBottom: 10 },
  formTitle: { color: '#1F2937', fontSize: 17, fontWeight: '800', marginBottom: 4 },
  field: { marginTop: 10 },
  label: { color: '#475467', fontSize: 11, fontWeight: '700', marginBottom: 5 },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: '#E8DED8',
    borderRadius: 10,
    backgroundColor: '#FFFCFA',
    color: '#1F2937',
    paddingHorizontal: 11,
    fontSize: 14,
  },
  multilineInput: { minHeight: 76, textAlignVertical: 'top', paddingTop: 11 },
  photoField: { marginTop: 14 },
  photoPickerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  photoPreview: { width: 120, height: 68, borderRadius: 10 },
  photoPlaceholder: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#E4F3F0' },
  photoPlaceholderText: { color: '#087D73', fontSize: 12, fontWeight: '700' },
  photoPickerActions: { flex: 1, alignItems: 'flex-start' },
  photoButton: { backgroundColor: '#E4F3F0', borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9 },
  photoButtonText: { color: '#087D73', fontSize: 12, fontWeight: '800' },
  photoHelp: { color: '#64738B', fontSize: 11, lineHeight: 16, marginTop: 6 },
  formActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 16 },
  cancelButton: {
    borderWidth: 1,
    borderColor: '#E8DED8',
    borderRadius: 10,
    paddingHorizontal: 15,
    paddingVertical: 11,
  },
  cancelText: { color: '#475467', fontSize: 12, fontWeight: '700' },
  saveButton: { backgroundColor: '#087D73', borderRadius: 10, paddingHorizontal: 16, paddingVertical: 11 },
  disabledButton: { opacity: 0.6 },
  saveText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  stateText: { color: '#64738B', fontSize: 14, textAlign: 'center', paddingVertical: 24 },
  bannerCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E8DED8',
    borderRadius: 16,
    padding: 12,
    marginBottom: 10,
  },
  bannerPreview: { width: 140, height: 80, borderRadius: 10 },
  previewPlaceholder: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#E4F3F0' },
  bannerInfo: { flex: 1, minWidth: 0, marginLeft: 12 },
  nameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  bannerEyebrow: { flex: 1, color: '#087D73', fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },
  bannerTitle: { color: '#1F2937', fontSize: 13, lineHeight: 18, fontWeight: '800', marginTop: 5 },
  bannerButton: { color: '#64738B', fontSize: 11, marginTop: 3 },
  status: { fontSize: 9, fontWeight: '800', borderRadius: 7, overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 5 },
  activeStatus: { color: '#087D73', backgroundColor: '#E4F3F0' },
  inactiveStatus: { color: '#667085', backgroundColor: '#F2F4F7' },
  cardActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  editButton: { flex: 1, alignItems: 'center', borderWidth: 1, borderColor: '#087D73', borderRadius: 9, paddingVertical: 8 },
  editText: { color: '#087D73', fontSize: 11, fontWeight: '800' },
  statusButton: { flex: 1, alignItems: 'center', borderWidth: 1, borderColor: '#E8DED8', borderRadius: 9, paddingVertical: 8 },
  statusButtonText: { color: '#475467', fontSize: 11, fontWeight: '700' },
  deleteButton: { flex: 1, alignItems: 'center', borderWidth: 1, borderColor: '#FECACA', borderRadius: 9, paddingVertical: 8 },
  deleteText: { color: '#B42318', fontSize: 11, fontWeight: '700' },
});
