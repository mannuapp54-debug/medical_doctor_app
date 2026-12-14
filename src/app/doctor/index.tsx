import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DoctorPortalTabs, doctorColors } from '@/components/doctor-portal-ui';
import { fetchDoctorDashboard, fetchDoctorIdentity, type DoctorDashboard } from '@/services/api';

const quickLinks = [
  { icon: '▦', title: "Today's appointments", detail: 'View and update visits', path: '/doctor/appointments', color: '#E4F3F0' },
  { icon: '●', title: 'My patients', detail: 'Records and visit history', path: '/doctor/patients', color: '#E7F0FF' },
  { icon: '▤', title: 'Patient reports', detail: 'Recent activity and totals', path: '/doctor/reports', color: '#F1EAFE' },
  { icon: '◷', title: 'Weekly schedule', detail: 'Manage your availability', path: '/doctor/schedule', color: '#E9F7EE' },
  { icon: '＋', title: 'Leave requests', detail: 'Request time off', path: '/doctor/leaves', color: '#FFF2DF' },
  { icon: '↻', title: 'Follow-ups', detail: 'Review follow-up care', path: '/doctor/follow-ups', color: '#FCEBF0' },
] as const;

const metricStyles = [
  { key: 'todayAppointments', label: "Today's appointments", icon: '▦', color: '#E3F0FF', accent: '#1685E8' },
  { key: 'upcomingAppointments', label: 'Upcoming', icon: '☑', color: '#E4F7F1', accent: '#12996A' },
  { key: 'completedConsultations', label: 'Consultations', icon: '●', color: '#F0E9FF', accent: '#8B5CF6' },
  { key: 'waitingPatients', label: 'Waiting patients', icon: '◷', color: '#FFF1DF', accent: '#E88713' },
  { key: 'cancelledAppointments', label: 'Cancelled', icon: '×', color: '#FDE9EC', accent: '#E34D59' },
] as const;

export default function DoctorDashboardScreen() {
  const [dashboard, setDashboard] = useState<DoctorDashboard | null>(null);
  const [doctorName, setDoctorName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { width } = useWindowDimensions();
  const wideLayout = width >= 760;

  useEffect(() => {
    let active = true;
    void Promise.all([fetchDoctorIdentity(), fetchDoctorDashboard()])
      .then(([identity, data]) => {
        if (!active) return;
        setDoctorName(identity.doctorName);
        setDashboard(data);
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        setError(loadError instanceof Error ? loadError.message : 'Unable to load your clinic dashboard.');
        router.replace('/doctor/login');
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.page}>
        <ScrollView contentContainerStyle={[styles.content, { maxWidth: width > 1100 ? 1120 : 900 }]}>
          <View style={styles.hero}>
            <View style={styles.heroTop}>
              <View>
                <Text style={styles.brand}>MANNU HEALTH CARE</Text>
                <Text style={styles.portalLabel}>Doctor Portal</Text>
              </View>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>
                  {(doctorName || 'DR').split(/\s+/).slice(-2).map((part) => part[0]).join('').toUpperCase()}
                </Text>
              </View>
            </View>
            <Text style={styles.welcome}>Welcome{doctorName ? `, ${doctorName}` : ''}</Text>
            <Text style={styles.dateText}>{dashboard ? `Today · ${dashboard.date}` : 'Your clinic overview'}</Text>
          </View>

          {error ? (
            <View style={styles.errorCard}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}
          {!dashboard && !error ? <Text style={styles.loading}>Loading your clinic dashboard…</Text> : null}

          {dashboard ? (
            <>
              <View style={styles.metrics}>
                {metricStyles.map((metric) => (
                  <View
                    key={metric.key}
                    style={[
                      styles.metricCard,
                      { backgroundColor: metric.color },
                      wideLayout && styles.wideMetricCard,
                    ]}>
                    <Text style={[styles.metricIcon, { color: metric.accent }]}>{metric.icon}</Text>
                    <Text style={styles.metricValue}>{dashboard.metrics[metric.key]}</Text>
                    <Text style={styles.metricLabel}>{metric.label}</Text>
                  </View>
                ))}
              </View>

              <Pressable
                accessibilityRole="button"
                onPress={() => dashboard.nextAppointment && router.push(`/doctor/appointment/${dashboard.nextAppointment.id}`)}
                style={styles.nextCard}>
                <View style={styles.nextIcon}>
                  <Text style={styles.nextIconText}>◷</Text>
                </View>
                <View style={styles.nextBody}>
                  <Text style={styles.cardHeading}>Next appointment</Text>
                  {dashboard.nextAppointment ? (
                    <>
                      <Text style={styles.nextPatient}>{dashboard.nextAppointment.patientName}</Text>
                      <Text style={styles.detailText}>
                        {dashboard.nextAppointment.date} · {dashboard.nextAppointment.time} · {dashboard.nextAppointment.status}
                      </Text>
                    </>
                  ) : <Text style={styles.detailText}>No upcoming appointments.</Text>}
                </View>
                {dashboard.nextAppointment ? <Text style={styles.arrow}>›</Text> : null}
              </Pressable>

              <View style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionHeading}>Doctor tools</Text>
                  <Text style={styles.quickAccess}>Quick access</Text>
                </View>
                <View style={styles.quickGrid}>
                  {quickLinks.map((item) => (
                    <Pressable
                      key={item.title}
                      accessibilityRole="button"
                      onPress={() => router.push(item.path)}
                      style={[styles.quickItem, { backgroundColor: item.color }, wideLayout && styles.wideQuickItem]}>
                      <Text style={styles.quickIcon}>{item.icon}</Text>
                      <View style={styles.quickText}>
                        <Text style={styles.quickTitle}>{item.title}</Text>
                        <Text style={styles.quickDetail}>{item.detail}</Text>
                      </View>
                      <Text style={styles.quickArrow}>›</Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              <View style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionHeading}>Recent patient activity</Text>
                  <Pressable accessibilityRole="button" onPress={() => router.push('/doctor/reports')}>
                    <Text style={styles.viewAll}>View all</Text>
                  </Pressable>
                </View>
                {dashboard.recentActivity.length ? dashboard.recentActivity.map((item) => (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    onPress={() => router.push(`/doctor/appointment/${item.id}`)}
                    style={styles.activityRow}>
                    <View style={styles.activityIcon}><Text style={styles.activityIconText}>●</Text></View>
                    <View style={styles.activityBody}>
                      <Text style={styles.activityName}>{item.patientName}</Text>
                      <Text style={styles.detailText}>{item.date} · {item.time}</Text>
                    </View>
                    <Text style={styles.statusText}>{item.status.replace('_', ' ')}</Text>
                  </Pressable>
                )) : <Text style={styles.detailText}>No appointment activity yet.</Text>}
              </View>
            </>
          ) : null}
        </ScrollView>
        <DoctorPortalTabs active="home" />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { backgroundColor: '#F4F8FC', flex: 1 },
  page: { flex: 1 },
  content: { alignSelf: 'center', gap: 14, padding: 18, paddingBottom: 24, width: '100%' },
  hero: { backgroundColor: doctorColors.green, borderRadius: 22, padding: 22 },
  heroTop: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  brand: { color: '#D5F5EF', fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  portalLabel: { color: '#FFFFFF', fontSize: 17, fontWeight: '700', marginTop: 4 },
  avatar: { alignItems: 'center', backgroundColor: '#FFFFFF', borderColor: '#B9E6DE', borderRadius: 28, borderWidth: 3, height: 54, justifyContent: 'center', width: 54 },
  avatarText: { color: doctorColors.green, fontSize: 16, fontWeight: '900' },
  welcome: { color: '#FFFFFF', fontSize: 25, fontWeight: '900', marginTop: 24 },
  dateText: { color: '#E2F3F0', fontSize: 14, fontWeight: '600', marginTop: 6 },
  errorCard: { backgroundColor: '#FEF3F2', borderColor: '#FECDCA', borderRadius: 12, borderWidth: 1, padding: 14 },
  errorText: { color: doctorColors.danger, lineHeight: 20 },
  loading: { color: doctorColors.muted, padding: 12 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  metricCard: { alignItems: 'center', borderRadius: 16, flexBasis: '47%', flexGrow: 1, minHeight: 120, justifyContent: 'center', padding: 12 },
  wideMetricCard: { flexBasis: '18%' },
  metricIcon: { fontSize: 23, fontWeight: '900' },
  metricValue: { color: '#152A4A', fontSize: 25, fontWeight: '900', marginTop: 3 },
  metricLabel: { color: '#344563', fontSize: 12, fontWeight: '700', marginTop: 2, textAlign: 'center' },
  nextCard: { alignItems: 'center', backgroundColor: '#FFFFFF', borderColor: '#E2EAF3', borderRadius: 18, borderWidth: 1, flexDirection: 'row', gap: 14, padding: 16 },
  nextIcon: { alignItems: 'center', backgroundColor: '#E0F5F2', borderRadius: 16, height: 58, justifyContent: 'center', width: 58 },
  nextIconText: { color: doctorColors.green, fontSize: 28, fontWeight: '800' },
  nextBody: { flex: 1 },
  cardHeading: { color: doctorColors.green, fontSize: 17, fontWeight: '900' },
  nextPatient: { color: '#24364F', fontSize: 15, fontWeight: '800', marginTop: 5 },
  detailText: { color: doctorColors.muted, fontSize: 12, lineHeight: 18, marginTop: 4 },
  arrow: { color: doctorColors.green, fontSize: 30, fontWeight: '700' },
  sectionCard: { backgroundColor: '#FFFFFF', borderColor: '#E2EAF3', borderRadius: 18, borderWidth: 1, padding: 16 },
  sectionHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 },
  sectionHeading: { color: '#172D53', fontSize: 18, fontWeight: '900' },
  quickAccess: { color: doctorColors.muted, fontSize: 12, fontWeight: '700' },
  quickGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  quickItem: { alignItems: 'center', borderRadius: 14, flexBasis: '100%', flexDirection: 'row', gap: 10, minHeight: 68, paddingHorizontal: 12, paddingVertical: 10 },
  wideQuickItem: { flexBasis: '48%' },
  quickIcon: { color: doctorColors.green, fontSize: 23, fontWeight: '900', textAlign: 'center', width: 30 },
  quickText: { flex: 1 },
  quickTitle: { color: '#1C2F4D', fontSize: 13, fontWeight: '800' },
  quickDetail: { color: doctorColors.muted, fontSize: 11, marginTop: 3 },
  quickArrow: { color: '#55708B', fontSize: 24 },
  viewAll: { color: doctorColors.green, fontSize: 12, fontWeight: '800' },
  activityRow: { alignItems: 'center', borderTopColor: '#EEF2F7', borderTopWidth: 1, flexDirection: 'row', gap: 10, paddingVertical: 11 },
  activityIcon: { alignItems: 'center', backgroundColor: '#E4F3F0', borderRadius: 20, height: 38, justifyContent: 'center', width: 38 },
  activityIconText: { color: doctorColors.green, fontSize: 15 },
  activityBody: { flex: 1 },
  activityName: { color: '#1C2F4D', fontSize: 13, fontWeight: '800' },
  statusText: { color: doctorColors.green, fontSize: 11, fontWeight: '800', textTransform: 'capitalize' },
});
