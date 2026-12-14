import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Specialty } from '@/data/specialties';
import { resolveDoctorPhotoUrl } from '@/services/api';
import { useCatalog } from '@/store/catalog';

const specialtyDetails: Record<string, { title: string; description: string; icon: string }> = {
  Cardiologist: { title: 'Cardiology', description: 'Heart Care & Treatment', icon: '♥' },
  Dentist: { title: 'Dental', description: 'Oral Health & Care', icon: '✦' },
  Dermatologist: { title: 'Dermatology', description: 'Skin, Hair & Beauty', icon: '✧' },
  Endocrinologist: {
    title: 'Endocrinologist',
    description: 'Hormone & Metabolic Care',
    icon: '◉',
  },
  'ENT Specialist': {
    title: 'ENT Specialist',
    description: 'Ear, Nose & Throat Care',
    icon: '◖',
  },
  Gastroenterologist: {
    title: 'Gastroenterology',
    description: 'Digestive Health & Care',
    icon: '◌',
  },
  'General Physician': {
    title: 'General Physician',
    description: 'Primary Care & Wellness',
    icon: '✚',
  },
  Gynecologist: { title: 'Gynecology', description: "Women's Health & Care", icon: '✿' },
  Neurologist: { title: 'Neurology', description: 'Brain & Nerve Care', icon: '⌁' },
  Oncologist: { title: 'Oncology', description: 'Cancer Care & Treatment', icon: '✚' },
  Ophthalmologist: { title: 'Ophthalmology', description: 'Eye Health & Vision', icon: '◉' },
  Orthopedic: { title: 'Orthopedics', description: 'Bone, Joint & Muscle Care', icon: '⌁' },
  Pediatrician: { title: 'Pediatrics', description: 'Expert Care for Children', icon: '♡' },
  Psychiatrist: { title: 'Psychiatry', description: 'Mental Health & Wellness', icon: '☼' },
  Pulmonologist: { title: 'Pulmonology', description: 'Lung & Breathing Care', icon: '〰' },
  Urologist: { title: 'Urology', description: 'Urinary Health & Care', icon: '✚' },
};

function getSpecialtyDetails(specialty: Specialty) {
  return specialtyDetails[specialty.doctorSpecialty] ?? {
    title: specialty.name,
    description: 'Specialist care for your health',
    icon: '✚',
  };
}

export default function SpecialtiesScreen() {
  const [search, setSearch] = useState('');
  const {
    doctors,
    specialties,
    specialtiesLoading,
    specialtiesError,
    refreshSpecialties,
  } = useCatalog();

  const normalizedSearch = search.trim().toLowerCase();
  const visibleSpecialties = specialties.filter((specialty) => {
    const details = getSpecialtyDetails(specialty);
    return (
      !normalizedSearch ||
      specialty.name.toLowerCase().includes(normalizedSearch) ||
      specialty.doctorSpecialty.toLowerCase().includes(normalizedSearch) ||
      details.description.toLowerCase().includes(normalizedSearch)
    );
  });

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={specialtiesLoading}
            onRefresh={() => void refreshSpecialties()}
            tintColor="#079D98"
            colors={['#079D98']}
          />
        }
        showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={() => router.back()}
            style={styles.backButton}>
            <Text style={styles.backArrow}>‹</Text>
          </Pressable>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>All Specialities</Text>
            <Text style={styles.subtitle}>Choose a speciality to find your doctor</Text>
          </View>
          <View style={styles.heartGraphic}>
            <Text style={styles.heartSymbol}>♥</Text>
            <Text style={styles.heartbeat}>⌁</Text>
          </View>
        </View>

        <View style={styles.searchBox}>
          <Text style={styles.searchIcon}>⌕</Text>
          <TextInput
            accessibilityLabel="Search specialties"
            autoCapitalize="none"
            onChangeText={setSearch}
            placeholder="Search Speciality..."
            placeholderTextColor="#657794"
            returnKeyType="search"
            style={styles.searchInput}
            value={search}
          />
        </View>

        {specialtiesError && (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{specialtiesError}</Text>
            <Pressable accessibilityRole="button" onPress={() => void refreshSpecialties()}>
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        )}

        {specialtiesLoading && specialties.length === 0 && (
          <Text style={styles.loadingText}>Loading specialties…</Text>
        )}

        <View style={styles.grid}>
          {visibleSpecialties.map((specialty) => {
            const count = doctors.filter(
              (doctor) => doctor.specialty === specialty.doctorSpecialty,
            ).length;
            const imageUrl = resolveDoctorPhotoUrl(specialty.imageUrl);
            const details = getSpecialtyDetails(specialty);

            return (
              <Pressable
                key={specialty.id}
                accessibilityRole="button"
                accessibilityLabel={`View ${details.title} doctors`}
                onPress={() =>
                  router.push({
                    pathname: '/(tabs)/explore',
                    params: { specialty: specialty.doctorSpecialty },
                  })
                }
                style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}>
                <View style={[styles.imageFrame, { backgroundColor: specialty.tint }]}>
                  {imageUrl ? (
                    <Image
                      contentFit="cover"
                      source={{ uri: imageUrl }}
                      style={styles.specialtyImage}
                    />
                  ) : (
                    <View style={styles.imagePlaceholder}>
                      <Text style={styles.placeholderMark}>{details.icon}</Text>
                    </View>
                  )}
                </View>
                <View style={styles.specialtyInfo}>
                  <Text numberOfLines={1} style={styles.specialtyName}>{details.title}</Text>
                  <Text numberOfLines={1} style={styles.specialtyDescription}>
                    {details.description}
                  </Text>
                  <View style={styles.doctorCountPill}>
                    <Text style={styles.countIcon}>{details.icon}</Text>
                    <Text style={styles.doctorCount}>
                      {count} {count === 1 ? 'Doctor' : 'Doctors'}
                    </Text>
                  </View>
                </View>
                <View style={styles.chevronCircle}>
                  <Text style={styles.chevron}>›</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
        {!specialtiesLoading && visibleSpecialties.length === 0 && (
          <View style={styles.emptyState}>
            <Text style={styles.emptyIcon}>⌕</Text>
            <Text style={styles.emptyText}>No specialities match your search.</Text>
          </View>
        )}
      </ScrollView>
      <View style={styles.bottomBar}>
        {([
            { label: 'Home', icon: '⌂', route: '/(tabs)/index', active: false },
            { label: 'Specialities', icon: '⚕', route: '/specialties', active: true },
            { label: 'Appointments', icon: '▦', route: '/(tabs)/appointments', active: false },
            { label: 'Profile', icon: '♙', route: '/(tabs)/profile', active: false },
        ] as const).map((item) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={item.label}
            key={item.label}
            onPress={() => item.active ? undefined : router.navigate(item.route)}
            style={styles.bottomTab}>
            <Text style={[styles.bottomTabIcon, item.active && styles.bottomTabActive]}>
              {item.icon}
            </Text>
            <Text style={[styles.bottomTabLabel, item.active && styles.bottomTabActive]}>
              {item.label}
            </Text>
            {item.active && <View style={styles.activeTabUnderline} />}
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F3F9FF',
  },
  content: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 18,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 76,
    marginBottom: 12,
  },
  backButton: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    shadowColor: '#6A94B1',
    shadowOpacity: 0.1,
    shadowRadius: 9,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  backArrow: {
    color: '#122647',
    fontSize: 38,
    lineHeight: 43,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
    marginLeft: 13,
  },
  title: {
    color: '#102447',
    fontSize: 23,
    fontWeight: '800',
  },
  subtitle: {
    color: '#354F78',
    fontSize: 12,
    marginTop: 5,
  },
  heartGraphic: {
    width: 68,
    height: 64,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 4,
  },
  heartSymbol: {
    color: '#08B3AC',
    fontSize: 61,
    lineHeight: 67,
  },
  heartbeat: {
    position: 'absolute',
    left: 3,
    top: 21,
    color: '#FFFFFF',
    fontSize: 35,
    fontWeight: '800',
  },
  searchBox: {
    minHeight: 56,
    borderRadius: 30,
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
    marginBottom: 22,
    shadowColor: '#477DA2',
    shadowOpacity: 0.12,
    shadowRadius: 13,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  searchIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#F0F6FC',
    color: '#122647',
    textAlign: 'center',
    textAlignVertical: 'center',
    fontSize: 30,
    lineHeight: 38,
    marginRight: 10,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    color: '#102447',
    fontSize: 15,
  },
  grid: {
    gap: 11,
  },
  errorCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#DDEBF4',
    padding: 15,
    marginBottom: 12,
  },
  errorText: {
    color: '#102447',
    fontSize: 12,
    lineHeight: 18,
  },
  loadingText: {
    color: '#657794',
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 20,
  },
  retryText: {
    color: '#079D98',
    fontWeight: '800',
    marginTop: 8,
  },
  card: {
    borderRadius: 25,
    backgroundColor: '#FFFFFF',
    minHeight: 112,
    padding: 10,
    gap: 11,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#5D85A5',
    shadowOpacity: 0.1,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  cardPressed: {
    opacity: 0.86,
  },
  imageFrame: {
    width: 100,
    height: 92,
    borderRadius: 23,
    overflow: 'hidden',
  },
  specialtyImage: {
    width: '100%',
    height: '100%',
    backgroundColor: '#DDF5FB',
  },
  imagePlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#36B9EE',
  },
  placeholderMark: {
    color: '#FFFFFF',
    fontSize: 45,
    fontWeight: '700',
  },
  specialtyInfo: {
    flex: 1,
    minWidth: 0,
  },
  specialtyName: {
    color: '#102447',
    fontSize: 19,
    fontWeight: '800',
  },
  specialtyDescription: {
    color: '#586F92',
    fontSize: 13,
    marginTop: 4,
  },
  doctorCountPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    backgroundColor: '#E0F8F7',
    borderRadius: 18,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginTop: 8,
  },
  doctorCount: {
    color: '#079D98',
    fontSize: 11,
    fontWeight: '800',
  },
  countIcon: {
    color: '#079D98',
    fontSize: 13,
    fontWeight: '800',
  },
  chevronCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#DFF6FB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chevron: {
    color: '#057881',
    fontSize: 31,
    lineHeight: 35,
    fontWeight: '500',
    marginTop: -3,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: 36,
  },
  emptyIcon: {
    color: '#079D98',
    fontSize: 38,
  },
  emptyText: {
    color: '#657794',
    fontSize: 14,
    marginTop: 8,
  },
  bottomBar: {
    minHeight: 70,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#DFEAF5',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 8,
  },
  bottomTab: {
    flex: 1,
    minHeight: 62,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    gap: 2,
  },
  bottomTabIcon: {
    color: '#687C9D',
    fontSize: 25,
    lineHeight: 29,
  },
  bottomTabLabel: {
    color: '#687C9D',
    fontSize: 11,
    fontWeight: '600',
  },
  bottomTabActive: {
    color: '#079D98',
    fontWeight: '800',
  },
  activeTabUnderline: {
    position: 'absolute',
    bottom: -3,
    width: '74%',
    height: 4,
    borderRadius: 2,
    backgroundColor: '#079D98',
  },
});
