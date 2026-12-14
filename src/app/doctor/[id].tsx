import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { resolveDoctorPhotoUrl } from '@/services/api';
import { useCatalog } from '@/store/catalog';

export default function DoctorProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { doctors, loading, error, refreshDoctors } = useCatalog();
  const doctor = doctors.find((item) => item.id === id);
  const imageUrl = doctor ? resolveDoctorPhotoUrl(doctor.imageUrl) : null;

  if (!doctor) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.notFound}>
          <Text style={styles.notFoundText}>
            {loading ? 'Loading doctor…' : error || 'Doctor not found'}
          </Text>
          {error && (
            <Pressable onPress={() => void refreshDoctors()} style={styles.backButton}>
              <Text style={styles.backText}>Try again</Text>
            </Pressable>
          )}
          <Pressable onPress={() => router.back()} style={styles.backButton}>
            <Text style={styles.backText}>Go back</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.topBar}>
          <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.roundButton}>
            <Text style={styles.roundButtonText}>‹</Text>
          </Pressable>
          <Text style={styles.topTitle}>Doctor profile</Text>
          <View style={styles.roundButton} />
        </View>

        <View style={styles.profileHero}>
          <View style={styles.profileImageFrame}>
            {imageUrl ? (
              <Image
                contentFit="cover"
                source={{ uri: imageUrl }}
                style={styles.profileImage}
              />
            ) : (
              <View style={[styles.profileImage, styles.profileImagePlaceholder]}>
                <Text style={styles.profileAvatarText}>{doctor.avatar}</Text>
              </View>
            )}
            <View style={styles.statsOverlay}>
              <View style={styles.stat}>
                <Text style={styles.statValue}>{doctor.experience} yrs</Text>
                <Text style={styles.statLabel}>Experience</Text>
              </View>
              <View style={styles.stat}>
                <Text style={styles.statValue}>{doctor.rating}</Text>
                <Text style={styles.statLabel}>Rating</Text>
              </View>
              <View style={[styles.stat, styles.lastStat]}>
                <Text style={styles.statValue}>{doctor.reviews}</Text>
                <Text style={styles.statLabel}>Reviews</Text>
              </View>
            </View>
          </View>
          <View style={styles.profileDetails}>
            <Text style={styles.name}>{doctor.name}</Text>
            <Text style={styles.specialty}>{doctor.specialty}</Text>
            <Text style={styles.qualification}>{doctor.qualification}</Text>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>About</Text>
          <Text style={styles.aboutText}>
            Experienced {doctor.specialty.toLowerCase()} specialist providing patient-focused care,
            clear diagnosis and personalized treatment at Mannu Health Care.
          </Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Clinic</Text>
          <View style={styles.locationRow}>
            <Text style={styles.locationIcon}>⌖</Text>
            <View style={styles.locationCopy}>
              <Text style={styles.locationName}>{doctor.location}</Text>
              <Text style={styles.locationText}>Available {doctor.nextAvailable} · 9:00 AM to 8:00 PM</Text>
            </View>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Consultation details</Text>
          <View style={styles.detailsCard}>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Specialty</Text>
              <Text style={styles.detailValue}>{doctor.specialty}</Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Qualification</Text>
              <Text style={styles.detailValue}>{doctor.qualification}</Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Patient reviews</Text>
              <Text style={styles.detailValue}>{doctor.reviews} reviews</Text>
            </View>
            <View style={[styles.detailRow, styles.lastDetailRow]}>
              <Text style={styles.detailLabel}>Consultation fee</Text>
              <Text style={styles.detailValue}>₹{doctor.fee}</Text>
            </View>
          </View>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <View>
          <Text style={styles.consultationLabel}>Consultation fee</Text>
          <Text style={styles.fee}>₹{doctor.fee}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/booking/[id]', params: { id: doctor.id } })}
          style={styles.bookButton}>
          <Text style={styles.bookButtonText}>Book appointment</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFF7F2' },
  scrollContent: { paddingHorizontal: 24, paddingBottom: 24 },
  topBar: { height: 62, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  roundButton: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  roundButtonText: { color: '#1F2937', fontSize: 32, lineHeight: 38 },
  topTitle: { color: '#1F2937', fontSize: 17, fontWeight: '800' },
  profileHero: { marginTop: 10 },
  profileImageFrame: {
    height: 300,
    marginHorizontal: -24,
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: '#E4F3F0',
  },
  profileImage: { width: '100%', height: '100%' },
  profileImagePlaceholder: { alignItems: 'center', justifyContent: 'center' },
  profileAvatarText: { color: '#087D73', fontSize: 64, fontWeight: '800' },
  statsOverlay: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 14,
    flexDirection: 'row',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.9)',
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    paddingVertical: 13,
  },
  stat: { flex: 1, alignItems: 'center', borderRightWidth: 1, borderRightColor: '#E8DED8' },
  lastStat: { borderRightWidth: 0 },
  statValue: { color: '#1F2937', fontSize: 16, fontWeight: '800' },
  statLabel: { color: '#64738B', fontSize: 11, marginTop: 4 },
  profileDetails: {
    padding: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.9)',
    backgroundColor: 'rgba(255, 255, 255, 0.78)',
    shadowColor: '#1F2937',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 2,
  },
  name: { color: '#1F2937', fontSize: 22, lineHeight: 28, fontWeight: '800' },
  specialty: { color: '#087D73', fontSize: 14, marginTop: 5, fontWeight: '700' },
  qualification: { color: '#64738B', fontSize: 12, lineHeight: 18, marginTop: 5 },
  section: { marginTop: 24 },
  sectionTitle: { color: '#1F2937', fontSize: 17, fontWeight: '800', marginBottom: 10 },
  aboutText: { color: '#64738B', fontSize: 14, lineHeight: 22 },
  locationRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 16, padding: 14 },
  locationIcon: { width: 42, height: 42, borderRadius: 12, backgroundColor: '#E4F3F0', textAlign: 'center', lineHeight: 42, color: '#087D73', fontSize: 21 },
  locationCopy: { marginLeft: 12 },
  locationName: { color: '#1F2937', fontSize: 14, fontWeight: '800' },
  locationText: { color: '#64738B', fontSize: 12, marginTop: 4 },
  detailsCard: { backgroundColor: '#FFFFFF', borderRadius: 16, paddingHorizontal: 14 },
  detailRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: '#F0E9E5' },
  lastDetailRow: { borderBottomWidth: 0 },
  detailLabel: { color: '#64738B', fontSize: 13 },
  detailValue: { color: '#1F2937', fontSize: 13, fontWeight: '700', textAlign: 'right', flexShrink: 1, marginLeft: 12 },
  footer: { minHeight: 86, backgroundColor: '#FFFFFF', borderTopWidth: 1, borderTopColor: '#E8DED8', paddingHorizontal: 24, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  consultationLabel: { color: '#64738B', fontSize: 11 },
  fee: { color: '#1F2937', fontSize: 20, fontWeight: '800', marginTop: 2 },
  bookButton: { backgroundColor: '#F97360', height: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  bookButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  notFound: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  notFoundText: { color: '#1F2937', fontSize: 18, fontWeight: '800' },
  backButton: { backgroundColor: '#087D73', borderRadius: 12, marginTop: 16, paddingHorizontal: 18, paddingVertical: 12 },
  backText: { color: '#FFFFFF', fontWeight: '800' },
});
