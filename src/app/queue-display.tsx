import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetchPortalIdentity, fetchPortalQueueDisplay } from '@/services/api';
import { DoctorMessage, doctorColors } from '@/components/doctor-portal-ui';

function clinicToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export default function QueueDisplayScreen() {
  const { width } = useWindowDimensions();
  const [date] = useState(clinicToday);
  const [entries, setEntries] = useState<Awaited<ReturnType<typeof fetchPortalQueueDisplay>>['queue']>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const identity = await fetchPortalIdentity();
      if (!identity.permissions.includes('queue.view')) {
        throw new Error('Your account does not have queue display access.');
      }
      const result = await fetchPortalQueueDisplay(date);
      setEntries(result.queue);
      setError(null);
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : 'Unable to load the queue display.';
      setError(message);
      if (message.toLowerCase().includes('login')) router.replace('/admin/login');
    }
  }, [date]);

  useEffect(() => {
    const initialRefresh = setTimeout(() => void refresh(), 0);
    const interval = setInterval(() => void refresh(), 5000);
    return () => {
      clearTimeout(initialRefresh);
      clearInterval(interval);
    };
  }, [refresh]);

  const wide = width >= 800;
  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable accessibilityRole="button" onPress={() => router.replace('/reception')} style={styles.back}>
          <Text style={styles.backText}>‹  Reception</Text>
        </Pressable>
        <Text style={styles.eyebrow}>MANNU HEALTH CARE</Text>
        <Text style={styles.title}>Patient queue</Text>
        <Text style={styles.subtitle}>{date} · Updates automatically every 5 seconds</Text>
        {error ? <DoctorMessage error>{error}</DoctorMessage> : null}
        {!error && entries.length === 0 ? <DoctorMessage>No active queue entries.</DoctorMessage> : null}
        <View style={[styles.grid, wide && styles.gridWide]}>
          {entries.map((entry) => (
            <View key={`${entry.token}-${entry.doctorName}`} style={styles.card}>
              <Text style={styles.token}>{entry.token}</Text>
              <Text style={styles.doctor}>{entry.doctorName}</Text>
              <Text style={styles.time}>{entry.time}</Text>
              <Text style={styles.status}>{entry.status.replace('_', ' ')}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: doctorColors.background },
  content: { alignSelf: 'center', maxWidth: 1200, padding: 18, paddingBottom: 40, width: '100%' },
  back: { alignSelf: 'flex-start', paddingVertical: 8, paddingRight: 12 },
  backText: { color: doctorColors.green, fontWeight: '700' },
  eyebrow: { color: doctorColors.green, fontSize: 11, fontWeight: '800', letterSpacing: 1, marginTop: 16 },
  title: { color: doctorColors.ink, fontSize: 30, fontWeight: '800', marginTop: 6 },
  subtitle: { color: doctorColors.muted, marginBottom: 18, marginTop: 5 },
  grid: { gap: 12, marginTop: 16 },
  gridWide: { flexDirection: 'row', flexWrap: 'wrap' },
  card: { alignItems: 'center', backgroundColor: '#FFFFFF', borderColor: doctorColors.border, borderRadius: 16, borderWidth: 1, flexBasis: 240, flexGrow: 1, padding: 22 },
  token: { color: doctorColors.green, fontSize: 38, fontWeight: '900' },
  doctor: { color: doctorColors.ink, fontSize: 16, fontWeight: '800', marginTop: 8, textAlign: 'center' },
  time: { color: doctorColors.muted, fontSize: 16, marginTop: 4 },
  status: { color: doctorColors.green, fontSize: 13, fontWeight: '800', marginTop: 8, textTransform: 'capitalize' },
});
