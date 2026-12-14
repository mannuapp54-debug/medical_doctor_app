import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AdminSidebar } from '@/components/admin-sidebar';
import { DoctorCard, DoctorMessage } from '@/components/doctor-portal-ui';
import {
  fetchPortalDoctorAccounts,
  fetchPortalIdentity,
  logoutAdmin,
  logoutPortal,
} from '@/services/api';

type Account = Awaited<ReturnType<typeof fetchPortalDoctorAccounts>>[number];

export default function DoctorLoginsScreen() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { width } = useWindowDimensions();
  const wideLayout = width >= 960;

  useEffect(() => {
    let active = true;
    void fetchPortalIdentity()
      .then((identity) => {
        if (!identity.roles.some((role) => ['super_admin', 'admin'].includes(role))) {
          throw new Error('Only authorized clinic administrators can view doctor logins.');
        }
        return fetchPortalDoctorAccounts();
      })
      .then((doctorAccounts) => {
        if (active) setAccounts(doctorAccounts.filter((account) => account.userId));
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        setError(loadError instanceof Error ? loadError.message : 'Unable to load doctor logins.');
        router.replace('/admin/login');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const accountsBySpecialty = useMemo(() => {
    const grouped = new Map<string, Account[]>();
    for (const account of accounts) {
      const specialty = account.specialty.trim() || 'Other';
      const group = grouped.get(specialty) || [];
      group.push(account);
      grouped.set(specialty, group);
    }

    return [...grouped.entries()]
      .sort(([first], [second]) => first.localeCompare(second))
      .map(([specialty, doctors]) => ({
        specialty,
        doctors: doctors.sort((first, second) => first.doctorName.localeCompare(second.doctorName)),
      }));
  }, [accounts]);

  const handleLogout = async () => {
    try {
      await Promise.all([logoutPortal(), logoutAdmin()]);
    } catch (logoutError) {
      setError(logoutError instanceof Error ? logoutError.message : 'Unable to log out.');
    } finally {
      router.replace('/admin/login');
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={[styles.workspace, wideLayout && styles.wideWorkspace]}>
        {wideLayout && <AdminSidebar active="doctorLogins" />}
        <View style={styles.mainPanel}>
          <View style={styles.topBar}>
            <View>
              <Text style={styles.eyebrow}>Mannu Health Care</Text>
              <Text style={styles.title}>Admin panel</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => void handleLogout()}
              style={styles.logoutButton}>
              <Text style={styles.logoutText}>Log out</Text>
            </Pressable>
          </View>
          {!wideLayout && <AdminSidebar active="doctorLogins" compact />}

          <ScrollView
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}>
            <View style={styles.heading}>
              <Text style={styles.sectionTitle}>Doctor logins</Text>
              <Text style={styles.subtitle}>
                Login accounts created by the clinic, grouped by specialty.
              </Text>
            </View>

            {error ? <DoctorMessage error>{error}</DoctorMessage> : null}
            {loading ? <DoctorMessage>Loading doctor logins…</DoctorMessage> : null}
            {!loading && !error && accounts.length === 0 ? (
              <DoctorCard>
                <DoctorMessage>No doctor login accounts have been created yet.</DoctorMessage>
              </DoctorCard>
            ) : null}

            {!loading && !error
              ? accountsBySpecialty.map(({ specialty, doctors }) => (
                  <View key={specialty} style={styles.specialtyGroup}>
                    <View style={styles.specialtyHeading}>
                      <Text style={styles.specialtyTitle}>{specialty}</Text>
                      <Text style={styles.count}>
                        {doctors.length} {doctors.length === 1 ? 'doctor' : 'doctors'}
                      </Text>
                    </View>
                    {doctors.map((account) => {
                      const canSignIn = account.doctorActive && account.accountActive;
                      const identifier = account.username || account.email;

                      return (
                        <DoctorCard key={account.doctorId}>
                          <Text style={styles.doctorName}>{account.doctorName}</Text>
                          <Text style={styles.accountDetails}>
                            Username: {account.username || '—'}
                            {account.email ? ` · ${account.email}` : ''}
                          </Text>
                          <Text style={[styles.status, canSignIn ? styles.activeStatus : styles.inactiveStatus]}>
                            {account.doctorActive ? 'Profile active' : 'Profile inactive'}
                            {' · '}
                            {account.accountActive ? 'Login active' : 'Login disabled'}
                          </Text>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ disabled: !canSignIn || !identifier }}
                            disabled={!canSignIn || !identifier}
                            onPress={() =>
                              router.push({
                                pathname: '/doctor/login',
                                params: { identifier: identifier || '' },
                              })
                            }
                            style={[
                              styles.loginButton,
                              (!canSignIn || !identifier) && styles.disabledButton,
                            ]}>
                            <Text style={styles.loginButtonText}>Open doctor login</Text>
                          </Pressable>
                        </DoctorCard>
                      );
                    })}
                  </View>
                ))
              : null}

            {!loading && !error && accounts.length > 0 ? (
              <Text style={styles.securityNote}>
                Doctor credentials are still required. This shortcut does not sign in as the doctor or bypass password checks.
              </Text>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFF7F2' },
  workspace: { flex: 1 },
  wideWorkspace: { flexDirection: 'row' },
  mainPanel: { flex: 1, minWidth: 0 },
  topBar: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingVertical: 10,
  },
  eyebrow: { color: '#087D73', fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  title: { color: '#1F2937', fontSize: 22, fontWeight: '800', marginTop: 3 },
  logoutButton: { borderWidth: 1, borderColor: '#E8DED8', borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9 },
  logoutText: { color: '#475467', fontSize: 12, fontWeight: '700' },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 1100,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 36,
    gap: 12,
  },
  heading: { marginTop: 10, marginBottom: 4 },
  sectionTitle: { color: '#1F2937', fontSize: 19, fontWeight: '800' },
  subtitle: { color: '#64738B', fontSize: 13, lineHeight: 19, marginTop: 5 },
  specialtyGroup: { gap: 10 },
  specialtyHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  specialtyTitle: { color: '#1F2937', fontSize: 16, fontWeight: '800' },
  count: { color: '#64738B', fontSize: 12, fontWeight: '700' },
  doctorName: { color: '#1F2937', fontSize: 15, fontWeight: '800' },
  accountDetails: { color: '#64738B', fontSize: 12, lineHeight: 18, marginTop: 5 },
  status: { fontSize: 12, fontWeight: '700', marginTop: 5 },
  activeStatus: { color: '#087D73' },
  inactiveStatus: { color: '#B54708' },
  loginButton: {
    alignItems: 'center',
    backgroundColor: '#E4F3F0',
    borderColor: '#B9DCD5',
    borderRadius: 9,
    borderWidth: 1,
    marginTop: 12,
    minHeight: 42,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  loginButtonText: { color: '#087D73', fontSize: 13, fontWeight: '800' },
  disabledButton: { opacity: 0.5 },
  securityNote: { color: '#64738B', fontSize: 12, lineHeight: 18, marginTop: 4 },
});
