import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AdminSidebar } from '@/components/admin-sidebar';
import {
  DoctorButton,
  DoctorCard,
  DoctorField,
  DoctorMessage,
} from '@/components/doctor-portal-ui';
import {
  createPortalDoctorAccount,
  fetchPortalDoctorAccounts,
  fetchPortalDoctorLeaveRequests,
  fetchPortalIdentity,
  logoutAdmin,
  logoutPortal,
  resetPortalDoctorPassword,
  reviewPortalDoctorLeave,
  setPortalDoctorAccountActive,
} from '@/services/api';

type Account = Awaited<ReturnType<typeof fetchPortalDoctorAccounts>>[number];
type Leave = Awaited<ReturnType<typeof fetchPortalDoctorLeaveRequests>>[number];

export default function DoctorAccountsScreen() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [leaves, setLeaves] = useState<Leave[]>([]);
  const [selected, setSelected] = useState<Account | null>(null);
  const [doctorQuery, setDoctorQuery] = useState('');
  const [showDoctorOptions, setShowDoctorOptions] = useState(true);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [canResetPasswords, setCanResetPasswords] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { width } = useWindowDimensions();
  const wideLayout = width >= 960;

  const load = async () => {
    setError(null);
    try {
      const identity = await fetchPortalIdentity();
      if (!identity.roles.some((role) => ['super_admin', 'admin'].includes(role))) {
        throw new Error('Only authorized clinic administrators can manage doctor access.');
      }
      setCanResetPasswords(identity.permissions.includes('users.reset_password'));
      const [doctorAccounts, leaveRequests] = await Promise.all([
        fetchPortalDoctorAccounts(),
        fetchPortalDoctorLeaveRequests(),
      ]);
      setAccounts(doctorAccounts);
      setLeaves(leaveRequests);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load doctor access.');
      router.replace('/admin/login');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    void fetchPortalIdentity()
      .then((identity) => {
        if (!identity.roles.some((role) => ['super_admin', 'admin'].includes(role))) {
          throw new Error('Only authorized clinic administrators can manage doctor access.');
        }
        setCanResetPasswords(identity.permissions.includes('users.reset_password'));
        return Promise.all([fetchPortalDoctorAccounts(), fetchPortalDoctorLeaveRequests()]);
      })
      .then(([doctorAccounts, leaveRequests]) => {
        if (!active) return;
        setAccounts(doctorAccounts);
        setLeaves(leaveRequests);
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        setError(loadError instanceof Error ? loadError.message : 'Unable to load doctor access.');
        router.replace('/admin/login');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const createAccount = async () => {
    if (!selected || !username.trim() || !password) {
      setError('Enter the login username and initial password.');
      return;
    }
    if (password.length < 14) {
      setError('Initial password must be at least 14 characters.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const result = await createPortalDoctorAccount({
        doctorId: selected.doctorId,
        username: username.trim(),
        email: email.trim() || undefined,
        displayName: selected.doctorName,
        temporaryPassword: password,
      });
      setNotice(
        `Account created inactive. Login: ${username.trim()}${email.trim() ? ` · ${email.trim()}` : ''} · Initial password: ${result.temporaryPassword}. Activate the login before the doctor signs in; they must change this password at first login. Share these credentials securely.`,
      );
      setSelected(null);
      setUsername('');
      setEmail('');
      setPassword('');
      await load();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Unable to create doctor account.');
    } finally {
      setSaving(false);
    }
  };

  const toggleAccount = async (account: Account) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const result = await setPortalDoctorAccountActive(account.doctorId, !account.accountActive);
      setNotice(`Doctor login ${result.isActive ? 'activated' : 'deactivated'}.`);
      await load();
    } catch (statusError) {
      setError(statusError instanceof Error ? statusError.message : 'Unable to update doctor account.');
    } finally {
      setSaving(false);
    }
  };

  const resetPassword = async (account: Account) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const result = await resetPortalDoctorPassword(account.doctorId);
      setNotice(`Temporary password: ${result.temporaryPassword}. Share it securely; the doctor must change it at next login.`);
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : 'Unable to reset doctor password.');
    } finally {
      setSaving(false);
    }
  };

  const reviewLeave = async (leave: Leave, status: 'approved' | 'rejected') => {
    setSaving(true);
    setError(null);
    try {
      const result = await reviewPortalDoctorLeave(leave.id, status);
      setNotice(`${status === 'approved' ? 'Approved' : 'Rejected'} leave. ${result.existingAppointmentsAffected} existing appointment(s) remain unchanged and need follow-up.`);
      await load();
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : 'Unable to review leave request.');
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    try {
      await Promise.all([logoutPortal(), logoutAdmin()]);
    } catch (logoutError) {
      setError(logoutError instanceof Error ? logoutError.message : 'Unable to log out.');
    } finally {
      router.replace('/admin/login');
    }
  };

  const availableDoctors = accounts.filter((account) => !account.userId && account.doctorActive);
  const matchingDoctors = availableDoctors
    .filter((account) => {
      const query = doctorQuery.trim().toLowerCase();
      return (
        !query ||
        account.doctorName.toLowerCase().includes(query) ||
        account.specialty.toLowerCase().includes(query)
      );
    })
    .slice(0, 20);

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}>
        <View style={[styles.workspace, wideLayout && styles.wideWorkspace]}>
          {wideLayout && <AdminSidebar active="people" />}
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
            {!wideLayout && <AdminSidebar active="people" compact />}

            <ScrollView
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              <View style={styles.sectionHeading}>
                <View>
                  <Text style={styles.sectionTitle}>Doctor access</Text>
                  <Text style={styles.subtitle}>Create and manage doctor portal accounts and leave requests.</Text>
                </View>
              </View>

              {error ? (
                <View style={styles.errorCard}>
                  <DoctorMessage error>{error}</DoctorMessage>
                </View>
              ) : null}
              {notice ? <DoctorMessage>{notice}</DoctorMessage> : null}
              {loading ? <DoctorMessage>Loading doctor access…</DoctorMessage> : null}
              {!loading ? (
                <>
                  <Text style={styles.sectionTitle}>Doctor login accounts</Text>
                  <DoctorMessage>Inactive logins are blocked. Activate an account to allow doctor sign-in.</DoctorMessage>
                  {accounts.filter((account) => account.userId).map((account) => (
                    <DoctorCard key={account.doctorId}>
                      <Text style={styles.cardTitle}>{account.doctorName} · {account.specialty}</Text>
                      <Text style={styles.cardSubtitle}>
                        Username: {account.username || '—'}
                        {account.email ? ` · Email: ${account.email}` : ''}
                        {' · Profile '}{account.doctorActive ? 'active' : 'inactive'}
                        {' · Login '}{account.accountActive ? 'active' : 'disabled'}
                      </Text>
                      <View style={styles.actions}>
                        <DoctorButton
                          label={account.accountActive ? 'Disable login' : 'Activate login'}
                          onPress={() => void toggleAccount(account)}
                          disabled={saving || !account.doctorActive}
                          secondary
                        />
                        {canResetPasswords ? (
                          <DoctorButton
                            label="Reset password"
                            onPress={() => void resetPassword(account)}
                            disabled={saving}
                            secondary
                          />
                        ) : null}
                      </View>
                    </DoctorCard>
                  ))}
                  {!accounts.some((account) => account.userId) ? (
                    <DoctorMessage>No doctor login accounts have been created yet.</DoctorMessage>
                  ) : null}

                  <DoctorCard>
                    <Text style={styles.cardTitle}>Create a doctor login</Text>
                    <DoctorField
                      label="Find doctor by name or specialty"
                      value={doctorQuery}
                      placeholder="Search doctors"
                      onChangeText={(value) => {
                        setDoctorQuery(value);
                        setSelected(null);
                        setShowDoctorOptions(true);
                      }}
                    />
                    {showDoctorOptions ? (
                      <View style={styles.doctorOptions}>
                        {matchingDoctors.length ? matchingDoctors.map((doctor) => (
                          <Pressable
                            key={doctor.doctorId}
                            accessibilityRole="button"
                            onPress={() => {
                              setSelected(doctor);
                              setDoctorQuery(doctor.doctorName);
                              setShowDoctorOptions(false);
                              setUsername('');
                              setEmail('');
                              setPassword('');
                              setError(null);
                            }}
                            style={styles.doctorOption}>
                            <Text style={styles.doctorOptionName}>{doctor.doctorName}</Text>
                            <Text style={styles.doctorOptionSpecialty}>{doctor.specialty}</Text>
                          </Pressable>
                        )) : (
                          <Text style={styles.emptyText}>
                            {availableDoctors.length
                              ? 'No matching doctors without an account.'
                              : 'All active doctors already have login accounts.'}
                          </Text>
                        )}
                        {matchingDoctors.length === 20 ? (
                          <Text style={styles.emptyText}>Type more to narrow the results.</Text>
                        ) : null}
                      </View>
                    ) : null}
                    {selected ? (
                      <View style={styles.accountForm}>
                        <Text style={styles.cardSubtitle}>Login details for {selected.doctorName}</Text>
                        <DoctorField
                          label="Username"
                          value={username}
                          onChangeText={setUsername}
                          autoCapitalize="none"
                          autoComplete="off"
                          importantForAutofill="no"
                        />
                        <DoctorField
                          label="Email"
                          value={email}
                          onChangeText={setEmail}
                          keyboardType="email-address"
                          autoCapitalize="none"
                          autoComplete="off"
                          importantForAutofill="no"
                        />
                        <DoctorMessage>
                          Password needs at least 14 characters, three character types, and no more than 72 UTF-8 bytes.
                        </DoctorMessage>
                        <DoctorField
                          label="Initial password"
                          value={password}
                          onChangeText={setPassword}
                          secureTextEntry
                          autoComplete="off"
                          importantForAutofill="no"
                          showPasswordToggle
                        />
                        <DoctorButton
                          label={saving ? 'Creating…' : 'Create inactive account'}
                          onPress={() => void createAccount()}
                          disabled={saving}
                        />
                        <DoctorButton
                          label="Choose another doctor"
                          onPress={() => {
                            setSelected(null);
                            setDoctorQuery('');
                            setShowDoctorOptions(true);
                            setUsername('');
                            setEmail('');
                            setPassword('');
                          }}
                          secondary
                        />
                      </View>
                    ) : null}
                  </DoctorCard>

                  <Text style={styles.sectionTitle}>Pending leave requests</Text>
                  {leaves.length ? leaves.map((leave) => (
                    <DoctorCard key={leave.id}>
                      <Text style={styles.cardTitle}>{leave.doctorName} · {leave.startDate} – {leave.endDate}</Text>
                      <Text style={styles.cardSubtitle}>{leave.reason}</Text>
                      <View style={styles.actions}>
                        <DoctorButton label="Approve leave" onPress={() => void reviewLeave(leave, 'approved')} disabled={saving} />
                        <DoctorButton label="Reject leave" onPress={() => void reviewLeave(leave, 'rejected')} disabled={saving} secondary />
                      </View>
                    </DoctorCard>
                  )) : <DoctorMessage>No pending leave requests.</DoctorMessage>}
                </>
              ) : null}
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
  sectionHeading: { marginTop: 10, marginBottom: 4 },
  sectionTitle: { color: '#1F2937', fontSize: 19, fontWeight: '800' },
  subtitle: { color: '#64738B', fontSize: 13, lineHeight: 19, marginTop: 5 },
  errorCard: { backgroundColor: '#FEF3F2', borderColor: '#FECDCA', borderWidth: 1, borderRadius: 12, padding: 12 },
  cardTitle: { color: '#1F2937', fontSize: 15, fontWeight: '800' },
  cardSubtitle: { color: '#64738B', fontSize: 13, lineHeight: 19, marginTop: 5 },
  doctorOptions: { borderColor: '#E8DED8', borderRadius: 10, borderWidth: 1, overflow: 'hidden' },
  doctorOption: { backgroundColor: '#FFFFFF', borderBottomColor: '#F0E9E5', borderBottomWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
  doctorOptionName: { color: '#1F2937', fontSize: 13, fontWeight: '700' },
  doctorOptionSpecialty: { color: '#64738B', fontSize: 12, marginTop: 3 },
  emptyText: { color: '#64738B', fontSize: 12, padding: 12 },
  accountForm: { borderTopColor: '#E8DED8', borderTopWidth: 1, gap: 10, marginTop: 12, paddingTop: 14 },
  actions: { gap: 8, marginTop: 10 },
});
