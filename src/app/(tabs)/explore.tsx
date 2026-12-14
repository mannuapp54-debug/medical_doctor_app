import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DoctorAvatar } from '@/components/doctor-avatar';
import { useCatalog } from '@/store/catalog';

const specialtyAliases: Record<string, string> = {
  Cardiology: 'Cardiologist',
  Neurology: 'Neurologist',
  Orthopedics: 'Orthopedic',
  Pediatrics: 'Pediatrician',
  'General Medicine': 'General Physician',
  Dentistry: 'Dentist',
  Gynecology: 'Gynecologist',
  General: 'General Physician',
  Cardio: 'Cardiologist',
  Dental: 'Dentist',
  Skin: 'Dermatologist',
  Neuro: 'Neurologist',
  Ortho: 'Orthopedic',
};

const colors = {
  background: '#F6FBFC',
  accent: '#087D73',
  text: '#1F2937',
  secondaryText: '#64738B',
  white: '#FFFFFF',
  border: '#E8EFF0',
};

export default function ExploreScreen() {
  const params = useLocalSearchParams<{ specialty?: string }>();
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'rating' | 'fee' | 'name'>('rating');
  const [showSortOptions, setShowSortOptions] = useState(false);
  const specialty = params.specialty
    ? specialtyAliases[params.specialty] || params.specialty
    : 'All';
  const { doctors, specialties, loading, error, refreshDoctors } = useCatalog();
  const specialtyFilters = ['All', ...specialties.map((item) => item.doctorSpecialty)];

  const filteredDoctors = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    const matches = doctors.filter((doctor) => {
      const matchesSpecialty = specialty === 'All' || doctor.specialty === specialty;
      const matchesSearch =
        !normalizedSearch ||
        doctor.name.toLowerCase().includes(normalizedSearch) ||
        doctor.specialty.toLowerCase().includes(normalizedSearch) ||
        doctor.qualification.toLowerCase().includes(normalizedSearch);
      return matchesSpecialty && matchesSearch;
    });
    return matches.sort((first, second) => {
      if (sortBy === 'fee') return first.fee - second.fee;
      if (sortBy === 'name') return first.name.localeCompare(second.name);
      return second.rating - first.rating;
    });
  }, [doctors, search, sortBy, specialty]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <FlatList
        data={filteredDoctors}
        initialNumToRender={8}
        keyExtractor={(doctor) => doctor.id}
        maxToRenderPerBatch={8}
        renderItem={({ item: doctor }) => (
          <View style={styles.doctorCard}>
            <View style={styles.avatarWrap}>
              <DoctorAvatar doctor={doctor} size={86} />
              <View style={styles.onlineDot} />
            </View>
            <View style={styles.doctorInfo}>
              <Text numberOfLines={1} style={styles.doctorName}>{doctor.name}</Text>
              <Text numberOfLines={1} style={styles.specialty}>{doctor.specialty}</Text>
              <View style={styles.metaRow}>
                <Text style={styles.rating}>★ {doctor.rating}</Text>
                <Text numberOfLines={1} style={styles.meta}>
                  ({doctor.reviews.toLocaleString()} reviews)
                </Text>
              </View>
              <Text numberOfLines={1} style={styles.experience}>
                {doctor.experience}+ yrs · {doctor.location}
              </Text>
            </View>
            <View style={styles.bookColumn}>
              <Text style={styles.fee}>₹{doctor.fee.toLocaleString('en-IN')}</Text>
              <Text style={styles.feeCaption}>Consultation fee</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push({ pathname: '/doctor/[id]', params: { id: doctor.id } })}
                style={styles.bookButton}>
                <Text style={styles.bookButtonText}>Book now ›</Text>
              </Pressable>
            </View>
          </View>
        )}
        ListHeaderComponent={
          <View style={styles.headerContent}>
            <View style={styles.topBar}>
              <View style={styles.brand}>
                <View style={styles.brandMark}>
                  <Text style={styles.brandHeart}>♡</Text>
                  <Text style={styles.brandPlus}>+</Text>
                </View>
                <View>
                  <Text style={styles.brandName}>Mannu Health Care</Text>
                  <Text style={styles.brandTagline}>Your health, our priority</Text>
                </View>
              </View>
              <View style={styles.topActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="View appointments"
                  onPress={() => router.navigate('/(tabs)/appointments')}
                  style={styles.iconButton}>
                  <Text style={styles.bellIcon}>🔔</Text>
                  <View style={styles.notificationDot} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open profile"
                  onPress={() => router.navigate('/(tabs)/profile')}
                  style={styles.profileButton}>
                  <Text style={styles.profileText}>MH</Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.heroBanner}>
              <View style={styles.heroCopy}>
                <Text style={styles.heroTitle}>Find a Doctor</Text>
                <Text style={styles.heroSubtitle}>Get the best care from our expert doctors</Text>
              </View>
              <Text style={styles.heroPulse}>♡</Text>
              {doctors[0] && (
                <DoctorAvatar doctor={doctors[0]} size={124} style={styles.heroDoctor} />
              )}
            </View>

            <View style={styles.searchRow}>
              <View style={styles.searchBox}>
                <Text style={styles.searchIcon}>⌕</Text>
                <TextInput
                  autoCapitalize="none"
                  onChangeText={setSearch}
                  placeholder="Search by name or specialty..."
                  placeholderTextColor={colors.secondaryText}
                  style={styles.searchInput}
                  value={search}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Browse all specialties"
                onPress={() => router.push('/specialties')}
                style={styles.filterButton}>
                <Text style={styles.filterButtonText}>☷</Text>
              </Pressable>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterRow}>
              {specialtyFilters.map((item) => {
                const active = specialty === item;
                const icon = item === 'All'
                  ? '▦'
                  : item.toLowerCase().includes('cardio')
                    ? '♡'
                    : item.toLowerCase().includes('dent')
                      ? '✧'
                      : '✚';
                return (
                  <Pressable
                    accessibilityRole="button"
                    key={item}
                    onPress={() => router.setParams({ specialty: item === 'All' ? '' : item })}
                    style={[styles.filterChip, active && styles.filterChipActive]}>
                    <Text style={[styles.filterIcon, active && styles.filterTextActive]}>{icon}</Text>
                    <Text numberOfLines={1} style={[styles.filterText, active && styles.filterTextActive]}>
                      {item === 'General Physician' ? 'General' : item}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.resultsHeader}>
              <Text style={styles.resultCount}>
                {loading && doctors.length === 0
                  ? 'Finding doctors…'
                  : `${filteredDoctors.length} doctors found`}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Choose doctor sort order"
                onPress={() => setShowSortOptions((visible) => !visible)}
                style={styles.sortButton}>
                <Text style={styles.sortButtonText}>
                  Sort by {sortBy === 'fee' ? 'Fee' : sortBy === 'name' ? 'Name' : 'Rating'} ▾
                </Text>
              </Pressable>
            </View>

            {showSortOptions && (
              <View style={styles.sortOptions}>
                {([
                  ['rating', 'Top rated'],
                  ['fee', 'Lowest fee'],
                  ['name', 'Name A–Z'],
                ] as const).map(([value, label]) => (
                  <Pressable
                    accessibilityRole="button"
                    key={value}
                    onPress={() => {
                      setSortBy(value);
                      setShowSortOptions(false);
                    }}
                    style={[styles.sortOption, sortBy === value && styles.sortOptionActive]}>
                    <Text style={[styles.sortOptionText, sortBy === value && styles.sortOptionTextActive]}>
                      {label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}

            {error && (
              <View style={styles.stateCard}>
                <Text style={styles.stateText}>{error}</Text>
                <Pressable onPress={() => void refreshDoctors()} style={styles.retryButton}>
                  <Text style={styles.retryText}>Try again</Text>
                </Pressable>
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          loading && doctors.length === 0 && !error ? (
            <Text style={styles.emptyText}>Connecting to the clinic…</Text>
          ) : !loading && !error ? (
            <Text style={styles.emptyText}>No doctors match this search.</Text>
          ) : undefined
        }
        contentContainerStyle={styles.scrollContent}
        windowSize={7}
        showsVerticalScrollIndicator={false}
        refreshing={loading}
        onRefresh={() => void refreshDoctors()}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 1040,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 100,
  },
  headerContent: {
    marginBottom: 5,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 17,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  brandMark: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: '#DDF7F3',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  brandHeart: {
    color: colors.accent,
    fontSize: 39,
    lineHeight: 45,
    fontWeight: '700',
  },
  brandPlus: {
    position: 'absolute',
    right: 3,
    bottom: 0,
    color: colors.accent,
    backgroundColor: '#DDF7F3',
    fontSize: 17,
    lineHeight: 19,
    fontWeight: '900',
  },
  brandName: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '800',
  },
  brandTagline: {
    color: colors.secondaryText,
    fontSize: 11,
    marginTop: 2,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellIcon: {
    fontSize: 19,
  },
  notificationDot: {
    position: 'absolute',
    width: 9,
    height: 9,
    borderRadius: 5,
    right: 5,
    top: 5,
    backgroundColor: '#F04452',
  },
  profileButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#DDF3EF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
  },
  heroBanner: {
    minHeight: 144,
    borderRadius: 22,
    backgroundColor: '#0A9B94',
    overflow: 'hidden',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  heroCopy: {
    width: '66%',
    zIndex: 1,
  },
  heroTitle: {
    color: colors.white,
    fontSize: 24,
    lineHeight: 29,
    fontWeight: '800',
  },
  heroSubtitle: {
    color: '#E8FFFC',
    fontSize: 14,
    lineHeight: 19,
    marginTop: 4,
  },
  heroPulse: {
    position: 'absolute',
    right: 78,
    top: 13,
    color: 'rgba(255,255,255,0.18)',
    fontSize: 86,
    lineHeight: 100,
  },
  heroDoctor: {
    position: 'absolute',
    right: 7,
    bottom: 0,
    borderTopLeftRadius: 48,
    borderTopRightRadius: 48,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    marginTop: 14,
  },
  searchBox: {
    flex: 1,
    height: 51,
    borderRadius: 26,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
    shadowColor: '#284D5B',
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  searchIcon: {
    color: colors.text,
    fontSize: 29,
    marginRight: 9,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    fontSize: 13,
  },
  filterButton: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterButtonText: {
    color: colors.white,
    fontSize: 27,
    lineHeight: 30,
  },
  filterRow: {
    gap: 7,
    paddingTop: 14,
    paddingBottom: 11,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#DCE8EB',
    backgroundColor: colors.white,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  filterChipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  filterIcon: {
    color: colors.accent,
    fontSize: 15,
    fontWeight: '700',
  },
  filterText: {
    color: colors.secondaryText,
    fontSize: 11,
    fontWeight: '600',
  },
  filterTextActive: {
    color: colors.white,
    fontWeight: '800',
  },
  resultsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
    marginBottom: 10,
  },
  resultCount: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '800',
  },
  sortButton: {
    paddingVertical: 5,
    paddingLeft: 8,
  },
  sortButtonText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
  },
  sortOptions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
    marginBottom: 10,
  },
  sortOption: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  sortOptionActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  sortOptionText: {
    color: colors.secondaryText,
    fontSize: 11,
    fontWeight: '700',
  },
  sortOptionTextActive: {
    color: colors.white,
  },
  stateCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    marginBottom: 14,
  },
  stateText: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 19,
  },
  retryButton: {
    alignSelf: 'flex-start',
    backgroundColor: '#087D73',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
    marginTop: 12,
  },
  retryText: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '800',
  },
  emptyText: {
    color: colors.secondaryText,
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 24,
  },
  doctorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: colors.white,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 9,
    marginBottom: 10,
    shadowColor: '#284D5B',
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 1,
  },
  avatarWrap: {
    position: 'relative',
  },
  onlineDot: {
    position: 'absolute',
    width: 13,
    height: 13,
    borderRadius: 7,
    right: 3,
    top: 3,
    backgroundColor: '#18B879',
    borderWidth: 2,
    borderColor: colors.white,
  },
  doctorInfo: {
    flex: 1,
    minWidth: 0,
  },
  doctorName: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '800',
  },
  specialty: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '700',
    marginTop: 4,
  },
  meta: {
    color: colors.secondaryText,
    fontSize: 10,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 5,
  },
  rating: {
    color: '#E8A100',
    fontSize: 11,
    fontWeight: '700',
  },
  experience: {
    color: colors.secondaryText,
    fontSize: 10,
    marginTop: 5,
  },
  bookColumn: {
    width: 98,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  fee: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
  },
  feeCaption: {
    color: colors.secondaryText,
    fontSize: 9,
    marginTop: 2,
    marginBottom: 9,
  },
  bookButton: {
    minHeight: 36,
    borderRadius: 19,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  bookButtonText: {
    color: colors.white,
    fontSize: 10,
    fontWeight: '800',
  },
});