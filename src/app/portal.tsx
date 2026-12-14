import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import {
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
  changePortalPassword,
  fetchPortalAppointments,
  fetchPortalIdentity,
  fetchPortalPatients,
  fetchPortalUsers,
  logoutPortal,
  type AdminAppointment,
  type ClinicPatient,
  type ClinicUser,
} from '@/services/api';

type Identity = {
  displayName: string;
  username: string;
  mustChangePassword: boolean;
  roles: string[];
  permissions: string[];
};

export default function ClinicPortalScreen() {
  const { width } = useWindowDimensions();
  const wide = width >= 960;
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [appointments, setAppointments] = useState<AdminAppointment[]>([]);
  const [patients, setPatients] = useState<ClinicPatient[]>([]);
  const [users, setUsers] = useState<ClinicUser[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingPassword, setSavingPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const me = await fetchPortalIdentity();
        if (!active) return;
        setIdentity(me);

        if (me.mustChangePassword) return;

        const permissionSet = new Set(me.permissions);
        if (permissionSet.has('appointments.view')) {
          const appointmentPage = await fetchPortalAppointments({
            page: 1,
            pageSize: 100,
            date: '',
            status: 'all',
          });
          if (active) setAppointments(appointmentPage.appointments);
        }
        if (permissionSet.has('patients.view')) {
          const patientPage = await fetchPortalPatients({ page: 1, pageSize: 20, search });
          if (active) setPatients(patientPage.patients);
        }
        if (permissionSet.has('users.view')) {
          const userPage = await fetchPortalUsers({ page: 1, pageSize: 20, search });
          if (active) setUsers(userPage.users);
        }
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Unable to load portal data.');
          if (loadError instanceof Error && loadError.message.includes('login')) {
            router.replace('/admin/login');
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [reloadKey, search]);

  const handlePasswordChange = async () => {
    setError(null);
    if (!currentPassword || !newPassword) {
      setError('Enter your current password and a new password.');
      return;
    }
    setSavingPassword(true);
    try {
      await changePortalPassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setIdentity((current) => current ? { ...current, mustChangePassword: false } : current);
      setLoading(true);
      setReloadKey((current) => current + 1);
    } catch (passwordError) {
      setError(passwordError instanceof Error ? passwordError.message : 'Unable to change password.');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleLogout = async () => {
    await logoutPortal();
    router.replace('/admin/login');
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.header, wide && styles.headerWide]}>
          <View>
            <Text style={styles.eyebrow}>Mannu Health Care</Text>
            <Text style={styles.title}>{identity?.displayName || 'Clinic portal'}</Text>
            <Text style={styles.subtitle}>
              {identity?.roles.join(', ') || 'Role-based workspace'}
            </Text>
          </View>
          <Pressable accessibilityRole="button" onPress={() => void handleLogout()} style={styles.logoutButton}>
            <Text style={styles.logoutText}>Sign out</Text>
          </Pressable>
        </View>

        {identity?.mustChangePassword && (
          <View style={styles.notice}>
            <Text style={styles.noticeText}>Change your temporary password before using clinic features.</Text>
          </View>
        )}

        {identity?.mustChangePassword ? (
          <View style={styles.panel}>
            <Text style={styles.panelTitle}>Change temporary password</Text>
            <TextInput
              accessibilityLabel="Current password"
              autoCapitalize="none"
              onChangeText={setCurrentPassword}
              placeholder="Current password"
              secureTextEntry
              style={styles.search}
              value={currentPassword}
            />
            <TextInput
              accessibilityLabel="New password"
              autoCapitalize="none"
              onChangeText={setNewPassword}
              placeholder="New password (14+ characters, 3 character types)"
              secureTextEntry
              style={styles.search}
              value={newPassword}
            />
            <Pressable
              accessibilityRole="button"
              disabled={savingPassword}
              onPress={() => void handlePasswordChange()}
              style={[styles.receptionLink, savingPassword && styles.disabledButton]}>
              <Text style={styles.receptionLinkText}>{savingPassword ? 'Updating…' : 'Update password'}</Text>
            </Pressable>
            {error && <Text style={[styles.stateText, styles.errorText]}>{error}</Text>}
          </View>
        ) : null}

        {!identity?.mustChangePassword ? (
          <>
            {identity?.permissions.includes('queue.view') && (
              <Pressable accessibilityRole="button" onPress={() => router.push('/reception')} style={styles.receptionLink}>
                <Text style={styles.receptionLinkText}>Open reception & queue</Text>
              </Pressable>
            )}
            {identity?.permissions.includes('billing.view') && (
              <Pressable accessibilityRole="button" onPress={() => router.push('/billing')} style={styles.receptionLink}>
                <Text style={styles.receptionLinkText}>Open billing & payments</Text>
              </Pressable>
            )}

            <TextInput
              accessibilityLabel="Search portal records"
              autoCapitalize="none"
              onChangeText={setSearch}
              placeholder="Search patients or users"
              placeholderTextColor="#8792A2"
              style={styles.search}
              value={search}
            />

            {loading && <Text style={styles.stateText}>Loading clinic data...</Text>}
            {error && <Text style={[styles.stateText, styles.errorText]}>{error}</Text>}

            {!loading && !error && (
              <View style={[styles.grid, wide && styles.gridWide]}>
                {appointments.length > 0 && (
                  <View style={styles.panel}>
                    <Text style={styles.panelTitle}>Appointments</Text>
                    {appointments.map((appointment) => (
                      <View key={appointment.id} style={styles.row}>
                        <View>
                          <Text style={styles.rowTitle}>{appointment.patientName}</Text>
                          <Text style={styles.rowMeta}>
                            {appointment.doctorName} · {appointment.date} · {appointment.time}
                          </Text>
                          <Text style={styles.rowMeta}>{appointment.phone} · Fee INR {appointment.fee.toFixed(2)}</Text>
                          <Text style={styles.rowMeta}>Reason: {appointment.reason.trim() || 'Not provided'}</Text>
                          <Text style={styles.rowMeta}>Booked: {appointment.bookedAt}</Text>
                        </View>
                        <Text style={styles.status}>{appointment.status}</Text>
                      </View>
                    ))}
                  </View>
                )}

                {patients.length > 0 && (
                  <View style={styles.panel}>
                    <Text style={styles.panelTitle}>Patients</Text>
                    {patients.map((patient) => (
                      <View key={patient.id} style={styles.row}>
                        <View>
                          <Text style={styles.rowTitle}>{patient.fullName}</Text>
                          <Text style={styles.rowMeta}>{patient.patientCode} · {patient.phone}</Text>
                        </View>
                      </View>
                    ))}
                  </View>
                )}

                {users.length > 0 && (
                  <View style={styles.panel}>
                    <Text style={styles.panelTitle}>Clinic users</Text>
                    {users.map((user) => (
                      <View key={user.id} style={styles.row}>
                        <View>
                          <Text style={styles.rowTitle}>{user.display_name}</Text>
                          <Text style={styles.rowMeta}>{user.username} · {user.is_active ? 'Active' : 'Inactive'}</Text>
                        </View>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            )}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F4F7F6' },
  content: { padding: 18, paddingBottom: 40, maxWidth: 1200, width: '100%', alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, marginBottom: 16 },
  headerWide: { marginBottom: 24 },
  eyebrow: { color: '#087D73', fontWeight: '800', letterSpacing: 1, marginBottom: 4 },
  title: { color: '#1F2937', fontSize: 26, fontWeight: '800' },
  subtitle: { color: '#64738B', marginTop: 4 },
  logoutButton: { backgroundColor: '#FFFFFF', borderColor: '#DDE5E2', borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  logoutText: { color: '#263238', fontWeight: '700' },
  notice: { backgroundColor: '#FFF5D8', borderRadius: 10, padding: 12, marginBottom: 12 },
  noticeText: { color: '#765900' },
  receptionLink: { alignItems: 'center', backgroundColor: '#087D73', borderRadius: 10, marginBottom: 14, padding: 13 },
  receptionLinkText: { color: '#FFFFFF', fontWeight: '800' },
  search: { backgroundColor: '#FFFFFF', borderColor: '#DDE5E2', borderRadius: 10, borderWidth: 1, marginBottom: 16, paddingHorizontal: 14, paddingVertical: 12 },
  stateText: { color: '#64738B', paddingVertical: 12 },
  errorText: { color: '#B42318' },
  disabledButton: { opacity: 0.6 },
  grid: { gap: 12 },
  gridWide: { flexDirection: 'row', flexWrap: 'wrap' },
  panel: { backgroundColor: '#FFFFFF', borderColor: '#E3EAE7', borderRadius: 12, borderWidth: 1, flexGrow: 1, flexBasis: 320, padding: 16 },
  panelTitle: { color: '#1F2937', fontSize: 18, fontWeight: '800', marginBottom: 10 },
  row: { borderTopColor: '#EEF2F0', borderTopWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 12 },
  rowTitle: { color: '#263238', fontWeight: '700' },
  rowMeta: { color: '#64738B', marginTop: 3 },
  status: { color: '#087D73', fontSize: 12, fontWeight: '800', textTransform: 'capitalize' },
});
