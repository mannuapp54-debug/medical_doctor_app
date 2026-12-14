import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function BookingConfirmationScreen() {
  const { appointmentId, name } = useLocalSearchParams<{
    appointmentId?: string;
    name?: string;
  }>();

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.content}>
        <View style={styles.successIcon}>
          <Text style={styles.checkmark}>✓</Text>
        </View>
        <Text style={styles.title}>Appointment confirmed!</Text>
        <Text style={styles.description}>
          Thank you, {name || 'Patient'}. Your appointment is confirmed and saved to this device.
        </Text>

        <View style={styles.ticket}>
          <Text style={styles.ticketLabel}>BOOKING ID</Text>
          <Text style={styles.ticketId}>{appointmentId || 'MH-000000'}</Text>
          <View style={styles.divider} />
          <Text style={styles.ticketNote}>Please arrive 10 minutes before your scheduled time.</Text>
        </View>

        <Pressable
          onPress={() => router.replace('/(tabs)/appointments')}
          style={styles.appointmentsButton}>
          <Text style={styles.appointmentsText}>View my appointments</Text>
        </Pressable>
        <Pressable onPress={() => router.replace('/(tabs)/')} style={styles.homeButton}>
          <Text style={styles.homeText}>Back to home</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFF7F2' },
  content: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  successIcon: { width: 96, height: 96, borderRadius: 48, backgroundColor: '#087D73', alignItems: 'center', justifyContent: 'center' },
  checkmark: { color: '#FFFFFF', fontSize: 50, fontWeight: '800' },
  title: { color: '#1F2937', fontSize: 26, fontWeight: '800', marginTop: 22, textAlign: 'center' },
  description: { color: '#64738B', fontSize: 14, lineHeight: 21, marginTop: 8, textAlign: 'center' },
  ticket: { width: '100%', maxWidth: 420, backgroundColor: '#FFFFFF', borderRadius: 20, borderWidth: 1, borderColor: '#E8DED8', alignItems: 'center', padding: 22, marginTop: 28 },
  ticketLabel: { color: '#64738B', fontSize: 11, letterSpacing: 1 },
  ticketId: { color: '#087D73', fontSize: 22, fontWeight: '800', marginTop: 6 },
  divider: { width: '100%', borderTopWidth: 1, borderStyle: 'dashed', borderColor: '#E8DED8', marginVertical: 16 },
  ticketNote: { color: '#64738B', fontSize: 12, textAlign: 'center' },
  appointmentsButton: { width: '100%', maxWidth: 420, height: 56, borderRadius: 16, backgroundColor: '#F97360', alignItems: 'center', justifyContent: 'center', marginTop: 24 },
  appointmentsText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  homeButton: { paddingVertical: 16 },
  homeText: { color: '#087D73', fontSize: 14, fontWeight: '800' },
});
