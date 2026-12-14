import { useEffect } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppointments } from '@/store/appointments';

export default function AppointmentsScreen() {
  const { appointments, loading, error, loadAppointments, cancelAppointment } = useAppointments();

  useEffect(() => {
    void loadAppointments();
  }, [loadAppointments]);

  const confirmCancellation = (id: string) => {
    Alert.alert('Cancel appointment?', 'This will release the selected time slot.', [
      { text: 'Keep appointment', style: 'cancel' },
      {
        text: 'Cancel appointment',
        style: 'destructive',
        onPress: () => {
          void cancelAppointment(id).catch((requestError: unknown) => {
            Alert.alert(
              'Cancellation failed',
              requestError instanceof Error ? requestError.message : 'Please try again.',
            );
          });
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>My appointments</Text>
        <Text style={styles.subtitle}>Your bookings on this device</Text>

        {error && (
          <View style={styles.stateCard}>
            <Text style={styles.stateText}>{error}</Text>
            <Pressable onPress={() => void loadAppointments()} style={styles.retryButton}>
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        )}

        {loading && appointments.length === 0 && !error && (
          <Text style={styles.emptyText}>Loading appointments…</Text>
        )}

        {!loading && !error && appointments.length === 0 && (
          <Text style={styles.emptyText}>You have no appointments yet.</Text>
        )}

        {appointments.map((appointment) => (
          <View key={appointment.id} style={styles.card}>
            <View style={styles.cardHeading}>
              <View style={styles.doctorInfo}>
                <Text style={styles.doctorName}>{appointment.doctorName}</Text>
                <Text style={styles.specialty}>{appointment.specialty}</Text>
              </View>
              <Text
                style={[
                  styles.status,
                  appointment.status === 'cancelled'
                    ? styles.cancelledStatus
                    : appointment.status === 'visited'
                      ? styles.visitedStatus
                      : undefined,
                ]}>
                {appointment.status === 'confirmed'
                  ? 'Confirmed'
                  : appointment.status === 'visited'
                    ? 'Visited'
                    : 'Cancelled'}
              </Text>
            </View>
            <Text style={styles.detail}>
              {appointment.date} at {appointment.time}
            </Text>
            <Text style={styles.detail}>Patient: {appointment.patientName}</Text>
            <Text style={styles.detail}>Clinic: {appointment.location}</Text>
            <Text style={styles.fee}>₹{appointment.fee}</Text>
            {appointment.status === 'visited' && (
              <Text style={styles.visitedNote}>Visit completed. This booking can no longer be cancelled.</Text>
            )}
            {appointment.status === 'confirmed' && (
              <Pressable
                accessibilityRole="button"
                onPress={() => confirmCancellation(appointment.id)}
                style={styles.cancelButton}>
                <Text style={styles.cancelButtonText}>Cancel booking</Text>
              </Pressable>
            )}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFF7F2' },
  content: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 12, paddingBottom: 32 },
  title: { color: '#1F2937', fontSize: 26, fontWeight: '800' },
  subtitle: { color: '#64738B', fontSize: 14, marginTop: 4, marginBottom: 18 },
  emptyText: { color: '#64738B', fontSize: 14, textAlign: 'center', paddingVertical: 28 },
  stateCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E8DED8',
    padding: 16,
    marginBottom: 14,
  },
  stateText: { color: '#1F2937', fontSize: 13, lineHeight: 19 },
  retryButton: {
    alignSelf: 'flex-start',
    backgroundColor: '#087D73',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
    marginTop: 12,
  },
  retryText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E8DED8',
    padding: 16,
    marginBottom: 12,
  },
  cardHeading: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 12 },
  doctorInfo: { flex: 1, marginRight: 8 },
  doctorName: { color: '#1F2937', fontSize: 16, fontWeight: '800' },
  specialty: { color: '#087D73', fontSize: 13, marginTop: 3 },
  status: {
    color: '#087D73',
    backgroundColor: '#E4F3F0',
    borderRadius: 8,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 5,
    fontSize: 10,
    fontWeight: '800',
  },
  cancelledStatus: { color: '#64738B', backgroundColor: '#F0E9E5' },
  visitedStatus: { color: '#175CD3', backgroundColor: '#EFF8FF' },
  detail: { color: '#64738B', fontSize: 13, marginTop: 5 },
  visitedNote: { color: '#175CD3', fontSize: 11, lineHeight: 16, marginTop: 9 },
  fee: { color: '#1F2937', fontSize: 16, fontWeight: '800', marginTop: 12 },
  cancelButton: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#F97360',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 12,
  },
  cancelButtonText: { color: '#C24130', fontSize: 12, fontWeight: '700' },
});
