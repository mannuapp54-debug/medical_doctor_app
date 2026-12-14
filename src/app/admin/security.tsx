import { useCallback, useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AdminSidebar } from '@/components/admin-sidebar';
import { DoctorCard, DoctorField, DoctorMessage } from '@/components/doctor-portal-ui';
import {
  clearAdminLocalSession,
  disableAdminTwoFactor,
  fetchAdminSecurityDashboard,
  regenerateAdminRecoveryCodes,
  requestAdminSensitiveCode,
  revokeAdminSecuritySession,
  revokeAllAdminSecuritySessions,
  updateAdminSecurityEmail,
  type AdminSecurityDashboard,
  type AdminSecuritySession,
} from '@/services/api';

function formatTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function SummaryCard({ label, value }: { label: string; value: string | number }) {
  return (
    <View style={styles.summaryCard}>
      <DoctorCard compact>
        <Text style={styles.summaryLabel}>{label}</Text>
        <Text style={styles.summaryValue}>{value}</Text>
      </DoctorCard>
    </View>
  );
}

export default function AdminSecurityScreen() {
  const { width } = useWindowDimensions();
  const [dashboard, setDashboard] = useState<AdminSecurityDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [workingSessionId, setWorkingSessionId] = useState<string | null>(null);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [reauthAction, setReauthAction] = useState<'disable' | 'regenerate' | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [reauthCode, setReauthCode] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setDashboard(await fetchAdminSecurityDashboard());
    } catch (loadError) {
      const message = loadError instanceof Error
        ? loadError.message
        : 'Unable to load security information.';
      setError(message);
      if (message.toLowerCase().includes('login') || message.toLowerCase().includes('session')) {
        router.replace('/admin/login');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const revokeSession = async (session: AdminSecuritySession) => {
    setWorkingSessionId(session.sessionId);
    setError(null);
    setNotice(null);
    try {
      await revokeAdminSecuritySession(session.sessionType, session.sessionId);
      if (session.isCurrent) {
        await clearAdminLocalSession();
        router.replace('/admin/login');
        return;
      }
      setNotice('The selected admin session was revoked.');
      await load();
    } catch (revokeError) {
      setError(revokeError instanceof Error ? revokeError.message : 'Unable to revoke this session.');
    } finally {
      setWorkingSessionId(null);
    }
  };

  const revokeAll = async () => {
    setWorkingSessionId('all');
    setError(null);
    try {
      if (!currentPassword || !reauthCode.trim()) {
        setError('Enter your current password and email or unused recovery code.');
        return;
      }
      await revokeAllAdminSecuritySessions(currentPassword, reauthCode.trim());
      await clearAdminLocalSession();
      router.replace('/admin/login');
    } catch (revokeError) {
      setError(revokeError instanceof Error ? revokeError.message : 'Unable to revoke admin sessions.');
    } finally {
      setWorkingSessionId(null);
      setConfirmRevokeAll(false);
      setCurrentPassword('');
      setReauthCode('');
    }
  };

  const changeAdminEmail = async () => {
    setError(null);
    setNotice(null);
    if (!adminEmail.trim() || !emailPassword || !emailCode.trim()) {
      setError('Enter the new email, current password, and email or unused recovery code.');
      return;
    }
    setWorkingSessionId('email');
    try {
      await updateAdminSecurityEmail(adminEmail.trim(), emailPassword, emailCode.trim());
      setAdminEmail('');
      setEmailPassword('');
      setEmailCode('');
      setNotice('Admin email updated. Use the new email address next time you sign in.');
    } catch (emailError) {
      setError(emailError instanceof Error ? emailError.message : 'Unable to update admin email.');
    } finally {
      setWorkingSessionId(null);
    }
  };

  const sendReauthenticationCode = async () => {
    setError(null);
    setNotice(null);
    setWorkingSessionId('email-code');
    try {
      await requestAdminSensitiveCode();
      setNotice('A verification code was sent to the email address registered to this Admin account.');
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Unable to send an email verification code.',
      );
    } finally {
      setWorkingSessionId(null);
    }
  };

  const changeTwoFactor = async () => {
    setError(null);
    setNotice(null);
    if (!currentPassword || !reauthCode.trim() || !reauthAction) {
      setError('Enter your current password and an email or unused recovery code.');
      return;
    }
    setWorkingSessionId('security');
    try {
      if (reauthAction === 'disable') {
        await disableAdminTwoFactor(currentPassword, reauthCode.trim());
        await clearAdminLocalSession();
        router.replace('/admin/login');
        return;
      }
      const result = await regenerateAdminRecoveryCodes(currentPassword, reauthCode.trim());
      setRecoveryCodes(result.recoveryCodes);
      setNotice('Previous recovery codes are invalid. Save these new codes now.');
    } catch (securityError) {
      setError(
        securityError instanceof Error
          ? securityError.message
          : 'Unable to update two-factor security.',
      );
    } finally {
      setWorkingSessionId(null);
      setCurrentPassword('');
      setReauthCode('');
      setReauthAction(null);
    }
  };

  const summary = dashboard?.overview;
  const compact = width < 960;
  const summaryColumns = width >= 1100 ? 4 : width >= 600 ? 2 : 1;
  const twoFactorCoverageComplete = Boolean(
    summary
    && summary.twoFactorAccounts > 0
    && summary.twoFactorEnabled >= summary.twoFactorAccounts,
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={[styles.page, width >= 960 && styles.widePage]}>
        <AdminSidebar active="security" compact={compact} />
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.headingRow}>
            <View style={styles.headingCopy}>
              <Text style={styles.eyebrow}>MANNU HEALTH CARE · ADMINISTRATION</Text>
              <Text style={styles.title}>Security dashboard</Text>
              <Text style={styles.subtitle}>
                Review account protection, login activity, and active sessions.
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh security dashboard"
              accessibilityState={{ disabled: loading }}
              disabled={loading}
              onPress={() => void load()}
              style={[styles.refreshButton, loading && styles.disabledButton]}>
              <Text style={styles.refreshButtonText}>{loading ? 'Refreshing…' : 'Refresh'}</Text>
            </Pressable>
          </View>

          {error ? <DoctorMessage error>{error}</DoctorMessage> : null}
          {notice ? <DoctorMessage>{notice}</DoctorMessage> : null}
          {loading ? <DoctorMessage>Loading security overview…</DoctorMessage> : null}

          {summary ? (
            <>
              <View
                style={styles.summaryGrid}
                accessibilityLabel="Security overview metrics">
                <View style={[styles.summaryItem, { width: `${100 / summaryColumns}%` }]}>
                  <SummaryCard
                    label="Admin 2FA enabled"
                    value={`${summary.twoFactorEnabled} / ${summary.twoFactorAccounts}`}
                  />
                </View>
                <View style={[styles.summaryItem, { width: `${100 / summaryColumns}%` }]}>
                  <SummaryCard
                    label="Active clinic staff"
                    value={`${summary.activeStaff} / ${summary.totalStaff}`}
                  />
                </View>
                <View style={[styles.summaryItem, { width: `${100 / summaryColumns}%` }]}>
                  <SummaryCard label="Failed logins (24h)" value={summary.failedLogins24h} />
                </View>
                <View style={[styles.summaryItem, { width: `${100 / summaryColumns}%` }]}>
                  <SummaryCard label="Active admin sessions" value={summary.activeAdminSessions} />
                </View>
              </View>
              <View
                style={[
                  styles.securityStatus,
                  twoFactorCoverageComplete ? styles.securityStatusComplete : styles.securityStatusReview,
                ]}>
                <View
                  style={[
                    styles.statusDot,
                    twoFactorCoverageComplete ? styles.statusDotComplete : styles.statusDotReview,
                  ]}
                />
                <View style={styles.statusCopy}>
                  <Text style={styles.statusTitle}>
                    {twoFactorCoverageComplete
                      ? 'Admin two-factor protection is active'
                      : 'Review Admin two-factor enrollment'}
                  </Text>
                  <Text style={styles.statusDetail}>
                    {summary.twoFactorEnabled} of {summary.twoFactorAccounts} Admin accounts have 2FA enabled.
                  </Text>
                </View>
              </View>
              <DoctorCard compact>
                <Text style={styles.cardTitle}>Your two-factor status: Enabled</Text>
                <Text style={styles.detail}>
                  Disabling or replacing recovery codes requires your current password and a fresh email code.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={workingSessionId === 'email-code'}
                  onPress={() => void sendReauthenticationCode()}
                  style={styles.emailCodeButton}>
                  <Text style={styles.emailCodeButtonText}>
                    {workingSessionId === 'email-code' ? 'Sending code…' : 'Email me a verification code'}
                  </Text>
                </Pressable>
                <View style={styles.actions}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setReauthAction('regenerate')}
                    style={styles.cancelButton}>
                    <Text style={styles.cancelButtonText}>Regenerate recovery codes</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setReauthAction('disable')}
                    style={styles.cancelButton}>
                    <Text style={styles.disableText}>Disable 2FA</Text>
                  </Pressable>
                </View>
              </DoctorCard>
              <DoctorCard compact>
                <Text style={styles.cardTitle}>Change Admin email</Text>
                <Text style={styles.detail}>
                  Updating an Admin email requires your current password and a fresh email code.
                </Text>
                <DoctorField
                  autoCapitalize="none"
                  autoComplete="email"
                  keyboardType="email-address"
                  label="New email address"
                  onChangeText={setAdminEmail}
                  value={adminEmail}
                />
                <DoctorField
                  autoCapitalize="none"
                  autoComplete="current-password"
                  label="Current password"
                  onChangeText={setEmailPassword}
                  secureTextEntry
                  value={emailPassword}
                />
                <DoctorField
                  autoCapitalize="characters"
                  autoComplete="one-time-code"
                  label="Email code or unused recovery code"
                  onChangeText={setEmailCode}
                  value={emailCode}
                />
                <Pressable
                  accessibilityRole="button"
                  disabled={workingSessionId === 'email-code'}
                  onPress={() => void sendReauthenticationCode()}
                  style={styles.emailCodeButton}>
                  <Text style={styles.emailCodeButtonText}>
                    {workingSessionId === 'email-code' ? 'Sending code…' : 'Email me a verification code'}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={workingSessionId === 'email'}
                  onPress={() => void changeAdminEmail()}
                  style={styles.dangerButton}>
                  <Text style={styles.dangerButtonText}>
                    {workingSessionId === 'email' ? 'Updating…' : 'Update email'}
                  </Text>
                </Pressable>
              </DoctorCard>
              {reauthAction ? (
                <DoctorCard compact>
                  <Text style={styles.cardTitle}>
                    {reauthAction === 'disable' ? 'Confirm 2FA change' : 'Regenerate recovery codes'}
                  </Text>
                  <DoctorField
                    autoCapitalize="none"
                    autoComplete="current-password"
                    label="Current password"
                    onChangeText={setCurrentPassword}
                    secureTextEntry
                    value={currentPassword}
                  />
                  <DoctorField
                    autoCapitalize="characters"
                    autoComplete="one-time-code"
                    label="Email code or unused recovery code"
                    onChangeText={setReauthCode}
                    value={reauthCode}
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={workingSessionId === 'email-code'}
                    onPress={() => void sendReauthenticationCode()}
                    style={styles.emailCodeButton}>
                    <Text style={styles.emailCodeButtonText}>
                      {workingSessionId === 'email-code' ? 'Sending code…' : 'Email me a verification code'}
                    </Text>
                  </Pressable>
                  <View style={styles.actions}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={workingSessionId === 'security'}
                      onPress={() => void changeTwoFactor()}
                      style={styles.dangerButton}>
                      <Text style={styles.dangerButtonText}>
                        {workingSessionId === 'security' ? 'Verifying…' : 'Confirm'}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setReauthAction(null)}
                      style={styles.cancelButton}>
                      <Text style={styles.cancelButtonText}>Cancel</Text>
                    </Pressable>
                  </View>
                </DoctorCard>
              ) : null}
              {recoveryCodes.length ? (
                <DoctorCard compact>
                  <Text style={styles.cardTitle}>Save your new one-time recovery codes</Text>
                  <View style={styles.recoveryCodes}>
                    {recoveryCodes.map((code) => (
                      <Text key={code} selectable style={styles.recoveryCode}>{code}</Text>
                    ))}
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setRecoveryCodes([])}
                    style={styles.cancelButton}>
                    <Text style={styles.cancelButtonText}>I saved these codes</Text>
                  </Pressable>
                </DoctorCard>
              ) : null}

              <View style={styles.sectionHeader}>
                <View>
                  <Text style={styles.sectionTitle}>Active admin sessions</Text>
                  <Text style={styles.sectionSubtitle}>
                    Sessions expire after 30 minutes of inactivity.
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setConfirmRevokeAll((value) => !value)}
                  style={styles.dangerButton}>
                  <Text style={styles.dangerButtonText}>Revoke all my sessions</Text>
                </Pressable>
              </View>
              {confirmRevokeAll ? (
                <DoctorCard compact>
                  <Text style={styles.confirmText}>
                    This will sign you out on all admin devices, including this one. Confirm using your password and a fresh email code.
                  </Text>
                  <DoctorField
                    autoCapitalize="none"
                    autoComplete="current-password"
                    label="Current password"
                    onChangeText={setCurrentPassword}
                    secureTextEntry
                    value={currentPassword}
                  />
                  <DoctorField
                    autoCapitalize="characters"
                    autoComplete="one-time-code"
                    label="Email code or unused recovery code"
                    onChangeText={setReauthCode}
                    value={reauthCode}
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={workingSessionId === 'email-code'}
                    onPress={() => void sendReauthenticationCode()}
                    style={styles.emailCodeButton}>
                    <Text style={styles.emailCodeButtonText}>
                      {workingSessionId === 'email-code' ? 'Sending code…' : 'Email me a verification code'}
                    </Text>
                  </Pressable>
                  <View style={styles.actions}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={workingSessionId === 'all'}
                      onPress={() => void revokeAll()}
                      style={styles.dangerButton}>
                      <Text style={styles.dangerButtonText}>
                        {workingSessionId === 'all' ? 'Revoking…' : 'Confirm revoke all'}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setConfirmRevokeAll(false)}
                      style={styles.cancelButton}>
                      <Text style={styles.cancelButtonText}>Cancel</Text>
                    </Pressable>
                  </View>
                </DoctorCard>
              ) : null}

              {dashboard.sessions.length ? dashboard.sessions.map((session) => (
                <DoctorCard key={`${session.sessionType}:${session.sessionId}`} compact>
                  <View style={styles.sessionHeader}>
                    <Text style={styles.cardTitle}>{session.accountName || 'Admin account'}</Text>
                    <Text style={styles.sessionType}>
                      {session.sessionType === 'portal_user' ? 'Admin portal' : 'Legacy admin'}
                    </Text>
                  </View>
                  <Text style={styles.detail}>Device: {session.device || 'Unknown device'}</Text>
                  <Text style={styles.detail}>IP: {session.ipAddress || 'Unavailable'}</Text>
                  <Text style={styles.detail}>Login: {formatTime(session.loginAt)}</Text>
                  <Text style={styles.detail}>Last activity: {formatTime(session.lastActivityAt)}</Text>
                  <View style={styles.actions}>
                    {session.isCurrent ? <Text style={styles.currentSession}>This device</Text> : null}
                    <Pressable
                      accessibilityRole="button"
                      disabled={workingSessionId === session.sessionId}
                      onPress={() => void revokeSession(session)}
                      style={styles.revokeButton}>
                      <Text style={styles.revokeButtonText}>
                        {workingSessionId === session.sessionId ? 'Revoking…' : 'Revoke session'}
                      </Text>
                    </Pressable>
                  </View>
                </DoctorCard>
              )) : <DoctorMessage>No active admin sessions found.</DoctorMessage>}

              <Text style={styles.sectionTitle}>Suspicious login activity</Text>
              {dashboard.suspiciousLogins.length ? dashboard.suspiciousLogins.map((event) => (
                <DoctorCard key={event.ipAddress} compact>
                  <Text style={styles.cardTitle}>{event.attempts} failed attempts</Text>
                  <Text style={styles.detail}>IP: {event.ipAddress}</Text>
                  <Text style={styles.detail}>Latest: {formatTime(event.lastAttemptAt)}</Text>
                </DoctorCard>
              )) : <DoctorMessage>No repeated failed logins in the last 15 minutes.</DoctorMessage>}

              <Text style={styles.sectionTitle}>Recent audit activity</Text>
              {dashboard.recentAuditLogs.map((entry, index) => (
                <DoctorCard key={`${entry.action}:${entry.createdAt}:${index}`} compact>
                  <Text style={styles.cardTitle}>{entry.action}</Text>
                  <Text style={styles.detail}>
                    {entry.actorName || 'System/admin'} · {entry.entityType}
                    {entry.entityId ? ` · ${entry.entityId}` : ''}
                  </Text>
                  <Text style={styles.detail}>
                    {formatTime(entry.createdAt)} · IP {entry.ipAddress || 'unavailable'}
                  </Text>
                </DoctorCard>
              ))}
            </>
          ) : !loading && !error ? <DoctorMessage>No security data is available.</DoctorMessage> : null}
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F3F7F6' },
  page: { flex: 1 },
  widePage: { flexDirection: 'row' },
  content: {
    width: '100%',
    maxWidth: 1120,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 48,
    gap: 14,
  },
  headingRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
    justifyContent: 'space-between',
  },
  headingCopy: { flex: 1, minWidth: 220 },
  eyebrow: { color: '#087D73', fontSize: 11, fontWeight: '800', letterSpacing: 0.8 },
  title: { color: '#18332F', fontSize: 28, fontWeight: '800', marginTop: 4 },
  subtitle: { color: '#64738B', fontSize: 14, lineHeight: 21, marginTop: 5 },
  refreshButton: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderColor: '#DDE7E3',
    borderRadius: 9,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 38,
    paddingHorizontal: 14,
  },
  refreshButtonText: { color: '#087D73', fontSize: 12, fontWeight: '800' },
  disabledButton: { opacity: 0.55 },
  summaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -5,
  },
  summaryItem: { marginBottom: 10, paddingHorizontal: 5 },
  summaryCard: { flex: 1 },
  summaryLabel: { color: '#64738B', fontSize: 12, fontWeight: '700' },
  summaryValue: { color: '#18332F', fontSize: 24, fontWeight: '800', marginTop: 8 },
  securityStatus: {
    alignItems: 'flex-start',
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 12,
  },
  securityStatusComplete: { backgroundColor: '#EAF6F1', borderColor: '#C6E5D7' },
  securityStatusReview: { backgroundColor: '#FFF8E8', borderColor: '#F0D99A' },
  statusDot: { borderRadius: 5, height: 10, marginTop: 4, width: 10 },
  statusDotComplete: { backgroundColor: '#13845B' },
  statusDotReview: { backgroundColor: '#B7791F' },
  statusCopy: { flex: 1 },
  statusTitle: { color: '#18332F', fontSize: 13, fontWeight: '800' },
  statusDetail: { color: '#64738B', fontSize: 12, lineHeight: 17, marginTop: 3 },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    justifyContent: 'space-between',
    marginTop: 12,
  },
  sectionTitle: { color: '#18332F', fontSize: 19, fontWeight: '800', marginTop: 14 },
  sectionSubtitle: { color: '#64738B', fontSize: 12, marginTop: 3 },
  sessionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
  },
  cardTitle: { color: '#18332F', fontSize: 15, fontWeight: '800' },
  sessionType: { color: '#087D73', fontSize: 11, fontWeight: '700' },
  detail: { color: '#64738B', fontSize: 12, marginTop: 5 },
  actions: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  currentSession: { color: '#087D73', fontSize: 12, fontWeight: '700' },
  dangerButton: {
    alignItems: 'center',
    backgroundColor: '#B42318',
    borderRadius: 9,
    justifyContent: 'center',
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  dangerButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  revokeButton: {
    alignItems: 'center',
    borderColor: '#B42318',
    borderRadius: 9,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  revokeButtonText: { color: '#B42318', fontSize: 12, fontWeight: '800' },
  cancelButton: { paddingHorizontal: 12, paddingVertical: 9 },
  emailCodeButton: {
    alignSelf: 'flex-start',
    borderRadius: 8,
    marginTop: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  emailCodeButtonText: { color: '#087D73', fontSize: 12, fontWeight: '800' },
  cancelButtonText: { color: '#64738B', fontSize: 12, fontWeight: '700' },
  disableText: { color: '#B42318', fontSize: 12, fontWeight: '700' },
  confirmText: { color: '#18332F', fontSize: 13, lineHeight: 19 },
  recoveryCodes: {
    backgroundColor: '#F3F7F6',
    borderRadius: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
    padding: 12,
  },
  recoveryCode: {
    color: '#18332F',
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '700',
    width: '45%',
  },
});
