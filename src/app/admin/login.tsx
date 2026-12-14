import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import AdminRecaptcha from '../../components/admin-recaptcha';
import {
  confirmAdminPasswordReset,
  completeAdminTwoFactor,
  loginAdmin,
  loginDoctor,
  loginPortal,
  logoutPortal,
  requestAdminPasswordReset,
  sendAdminTwoFactorCode,
  startAdminTwoFactorEnrollment,
  type AdminLoginFlow,
  type AdminTwoFactorChallenge,
} from '@/services/api';

export default function AdminLoginScreen() {
  const [mode, setMode] = useState<
    'login' | 'request-code' | 'reset-password' | 'two-factor' | 'recovery-codes'
  >('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaResetSignal, setCaptchaResetSignal] = useState(0);
  const [legacyLoginRetry, setLegacyLoginRetry] = useState(false);
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [challengeToken, setChallengeToken] = useState('');
  const [twoFactorFlow, setTwoFactorFlow] = useState<AdminLoginFlow>('legacy');
  const [enrollmentRequired, setEnrollmentRequired] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const resetCaptcha = () => {
    setCaptchaToken('');
    setCaptchaResetSignal((current) => current + 1);
  };

  const beginTwoFactor = async (challenge: AdminTwoFactorChallenge, flow: AdminLoginFlow) => {
    setChallengeToken(challenge.challengeToken);
    setTwoFactorFlow(flow);
    setEnrollmentRequired(challenge.enrollmentRequired);
    setCode('');
    setRecoveryCodes([]);
    setMode('two-factor');
    setError(null);
    setNotice(null);
    if (challenge.enrollmentRequired) {
      await startAdminTwoFactorEnrollment(challenge.challengeToken, flow);
    } else {
      await sendAdminTwoFactorCode(challenge.challengeToken, flow);
    }
    setNotice('A one-time code was sent to the email address registered to this Admin account.');
  };

  const handleLogin = async () => {
    setError(null);
    setNotice(null);
    if (!email.trim() || !password) {
      setError('Enter your username or email and password.');
      return;
    }
    if (!captchaToken) {
      setError('Complete the CAPTCHA before signing in.');
      return;
    }

    setLoading(true);
    try {
      if (legacyLoginRetry) {
        const challenge = await loginAdmin(email.trim(), password, captchaToken);
        resetCaptcha();
        setLegacyLoginRetry(false);
        setPassword('');
        if (challenge) {
          await beginTwoFactor(challenge, 'legacy');
          return;
        }
        router.replace('/admin');
        return;
      }

      let session: Awaited<ReturnType<typeof loginPortal>>;
      try {
        session = await loginPortal(email.trim(), password, captchaToken);
      } catch {
        resetCaptcha();
        setLegacyLoginRetry(true);
        setError('Complete the CAPTCHA again to continue signing in.');
        return;
      }

      resetCaptcha();
      setLegacyLoginRetry(false);
      if ('requiresTwoFactor' in session) {
        setPassword('');
        await beginTwoFactor(session, 'portal');
        return;
      }

      if (session.user.mustChangePassword) {
        router.replace('/portal');
      } else if (session.roles.includes('doctor')) {
        await logoutPortal();
        await loginDoctor(email.trim(), password);
        router.replace('/doctor');
      } else if (session.roles.some((role) => ['super_admin', 'admin'].includes(role))) {
        router.replace('/admin');
      } else {
        router.replace('/portal');
      }
      setPassword('');
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : 'Unable to log in.');
      resetCaptcha();
      setLegacyLoginRetry(false);
    } finally {
      setLoading(false);
    }
  };

  const handleTwoFactor = async () => {
    setError(null);
    setNotice(null);
    if (!challengeToken || !code.trim()) {
      setError('Enter the code from your Admin email or a recovery code.');
      return;
    }
    setLoading(true);
    try {
      const result = await completeAdminTwoFactor(
        challengeToken,
        code.trim(),
        twoFactorFlow,
        enrollmentRequired,
      );
      setCode('');
      setChallengeToken('');
      if (result.recoveryCodes?.length) {
        setRecoveryCodes(result.recoveryCodes);
        setMode('recovery-codes');
      } else {
        router.replace('/admin');
      }
    } catch (verificationError) {
      setError(
        verificationError instanceof Error
          ? verificationError.message
          : 'Unable to verify the email code.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleRequestCode = async () => {
    setError(null);
    setNotice(null);
    if (!email.trim()) {
      setError('Enter your admin email address.');
      return;
    }

    setLoading(true);
    try {
      const result = await requestAdminPasswordReset(email.trim());
      setMode('reset-password');
      setNotice(result.message);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to send a verification code.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordReset = async () => {
    setError(null);
    setNotice(null);
    if (!code.trim() || !newPassword || !confirmPassword) {
      setError('Enter the verification code and both password fields.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const result = await confirmAdminPasswordReset(email.trim(), code.trim(), newPassword);
      setMode('login');
      setPassword('');
      setCode('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice(result.message);
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : 'Unable to update the password.');
    } finally {
      setLoading(false);
    }
  };

  const returnToLogin = () => {
    setMode('login');
    resetCaptcha();
    setLegacyLoginRetry(false);
    setCode('');
    setChallengeToken('');
    setRecoveryCodes([]);
    setNewPassword('');
    setConfirmPassword('');
    setError(null);
    setNotice(null);
  };

  const finishRecoveryCodes = () => {
    setRecoveryCodes([]);
    router.replace('/admin');
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.keyboardAvoidingView}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled">
          <View style={styles.card}>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.replace('/(tabs)/profile')}
              style={styles.backButton}>
              <Text style={styles.backText}>‹  Back to profile</Text>
            </Pressable>

            <Text style={styles.eyebrow}>Mannu Health Care</Text>
            <Text style={styles.title}>
              {mode === 'login'
                ? 'Clinic login'
                : mode === 'request-code'
                  ? 'Forgot password'
                  : mode === 'reset-password'
                    ? 'Set a new password'
                    : mode === 'recovery-codes'
                      ? 'Save recovery codes'
                      : enrollmentRequired
                        ? 'Set up email verification'
                        : 'Verify your identity'}
            </Text>
            <Text style={styles.subtitle}>
              {mode === 'login'
                ? 'Sign in to your clinic account. Admin, doctor and staff access depends on your assigned role.'
                : mode === 'request-code'
                  ? 'We will send a verification code to your admin email.'
                  : mode === 'reset-password'
                    ? 'Enter the six-digit code from your email and choose a new password.'
                    : mode === 'recovery-codes'
                      ? 'These one-time codes are shown only once. Store them somewhere private and secure.'
                      : enrollmentRequired
                        ? 'We emailed a one-time code to the address registered to this Admin account. Enter it to enable email verification.'
                        : 'Enter the one-time code sent to your Admin email, or use one unused recovery code.'}
            </Text>

            {(mode === 'login' || mode === 'request-code' || mode === 'reset-password') && (
              <>
                <Text style={styles.label}>Email or username</Text>
                <TextInput
                  accessibilityLabel="Email or username"
                  autoCapitalize="none"
                  autoComplete="email"
                  keyboardType="email-address"
                  onChangeText={(value) => {
                    setEmail(value);
                    setLegacyLoginRetry(false);
                  }}
                  placeholder="Username or email"
                  placeholderTextColor="#64738B"
                  returnKeyType="next"
                  style={styles.input}
                  value={email}
                />
              </>
            )}

            {mode === 'login' && (
              <>
                <Text style={styles.label}>Password</Text>
                <TextInput
                  accessibilityLabel="Admin password"
                  autoCapitalize="none"
                  autoComplete="current-password"
                  onChangeText={(value) => {
                    setPassword(value);
                    setLegacyLoginRetry(false);
                  }}
                  onSubmitEditing={() => void handleLogin()}
                  placeholder="Enter your password"
                  placeholderTextColor="#64738B"
                  returnKeyType="done"
                  secureTextEntry
                  style={styles.input}
                  value={password}
                />
                <AdminRecaptcha
                  onTokenChange={setCaptchaToken}
                  resetSignal={captchaResetSignal}
                />
                <Pressable
                  accessibilityRole="button"
                  disabled={loading}
                  onPress={() => {
                    resetCaptcha();
                    setLegacyLoginRetry(false);
                    setMode('request-code');
                    setError(null);
                    setNotice(null);
                  }}
                  style={styles.linkButton}>
                  <Text style={styles.linkText}>Forgot password?</Text>
                </Pressable>
              </>
            )}

            {mode === 'reset-password' && (
              <>
                <Text style={styles.label}>Email verification code</Text>
                <TextInput
                  accessibilityLabel="Email verification code"
                  autoCapitalize="none"
                  keyboardType="number-pad"
                  maxLength={6}
                  onChangeText={setCode}
                  placeholder="Six-digit code"
                  placeholderTextColor="#64738B"
                  returnKeyType="next"
                  style={styles.input}
                  value={code}
                />
                <Text style={styles.label}>New password</Text>
                <TextInput
                  accessibilityLabel="New admin password"
                  autoCapitalize="none"
                  onChangeText={setNewPassword}
                  placeholder="At least 14 characters"
                  placeholderTextColor="#64738B"
                  returnKeyType="next"
                  secureTextEntry
                  style={styles.input}
                  value={newPassword}
                />
                <Text style={styles.label}>Confirm new password</Text>
                <TextInput
                  accessibilityLabel="Confirm new admin password"
                  autoCapitalize="none"
                  onChangeText={setConfirmPassword}
                  onSubmitEditing={() => void handlePasswordReset()}
                  placeholder="Re-enter new password"
                  placeholderTextColor="#64738B"
                  returnKeyType="done"
                  secureTextEntry
                  style={styles.input}
                  value={confirmPassword}
                />
              </>
            )}

            {mode === 'two-factor' && (
              <>
                <Text style={styles.label}>
                  {enrollmentRequired ? 'Email verification code' : 'Email code or recovery code'}
                </Text>
                <TextInput
                  accessibilityLabel="Email code or recovery code"
                  autoCapitalize="characters"
                  autoComplete="one-time-code"
                  keyboardType="number-pad"
                  maxLength={40}
                  onChangeText={setCode}
                  onSubmitEditing={() => void handleTwoFactor()}
                  placeholder="Enter your code"
                  placeholderTextColor="#64738B"
                  returnKeyType="done"
                  style={styles.input}
                  value={code}
                />
              </>
            )}

            {mode === 'recovery-codes' && (
              <View accessibilityLabel="One-time recovery codes" style={styles.recoveryCodes}>
                {recoveryCodes.map((recoveryCode) => (
                  <Text key={recoveryCode} selectable style={styles.recoveryCode}>
                    {recoveryCode}
                  </Text>
                ))}
              </View>
            )}

            {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
            {notice && <Text accessibilityRole="status" style={styles.notice}>{notice}</Text>}

            <Pressable
              accessibilityRole="button"
              disabled={loading || (mode === 'login' && !captchaToken)}
              onPress={() => {
                if (mode === 'login') void handleLogin();
                else if (mode === 'request-code') void handleRequestCode();
                else if (mode === 'reset-password') void handlePasswordReset();
                else if (mode === 'two-factor') void handleTwoFactor();
                else finishRecoveryCodes();
              }}
              style={[styles.loginButton, (loading || (mode === 'login' && !captchaToken)) && styles.disabledButton]}>
              <Text style={styles.loginButtonText}>
                {loading
                  ? mode === 'login'
                    ? 'Signing in…'
                    : mode === 'request-code'
                      ? 'Sending code…'
                      : mode === 'reset-password'
                        ? 'Updating password…'
                        : 'Verifying…'
                  : mode === 'login'
                    ? legacyLoginRetry ? 'Continue sign-in' : 'Sign in'
                    : mode === 'request-code'
                      ? 'Send verification code'
                      : mode === 'reset-password'
                        ? 'Update password'
                        : mode === 'two-factor'
                          ? enrollmentRequired ? 'Enable email verification' : 'Verify and sign in'
                          : 'I saved my recovery codes'}
              </Text>
            </Pressable>

            {mode !== 'login' && mode !== 'recovery-codes' && (
              <Pressable
                accessibilityRole="button"
                disabled={loading}
                onPress={returnToLogin}
                style={styles.linkButton}>
                <Text style={styles.linkText}>Back to sign in</Text>
              </Pressable>
            )}
            {mode === 'reset-password' && (
              <Pressable
                accessibilityRole="button"
                disabled={loading}
                onPress={() => {
                  setMode('request-code');
                  setCode('');
                  setNewPassword('');
                  setConfirmPassword('');
                  setError(null);
                  setNotice(null);
                }}
                style={styles.linkButton}>
                <Text style={styles.linkText}>Request another code</Text>
              </Pressable>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFF7F2' },
  keyboardAvoidingView: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#E8DED8',
    padding: 22,
  },
  backButton: { alignSelf: 'flex-start', paddingVertical: 8, marginBottom: 22 },
  backText: { color: '#087D73', fontSize: 14, fontWeight: '700' },
  eyebrow: { color: '#087D73', fontSize: 12, fontWeight: '800', letterSpacing: 1 },
  title: { color: '#1F2937', fontSize: 28, fontWeight: '800', marginTop: 6 },
  subtitle: { color: '#64738B', fontSize: 14, marginTop: 6, marginBottom: 20 },
  label: { color: '#1F2937', fontSize: 13, fontWeight: '700', marginBottom: 7, marginTop: 12 },
  input: {
    minHeight: 52,
    backgroundColor: '#FFF7F2',
    borderWidth: 1,
    borderColor: '#E8DED8',
    borderRadius: 13,
    color: '#1F2937',
    paddingHorizontal: 14,
    fontSize: 15,
  },
  qrCode: {
    width: 220,
    height: 220,
    alignSelf: 'center',
    marginTop: 16,
    marginBottom: 8,
  },
  recoveryCodes: {
    backgroundColor: '#FFF7F2',
    borderRadius: 12,
    marginTop: 12,
    padding: 14,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  recoveryCode: {
    color: '#1F2937',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 13,
    fontWeight: '700',
    width: '45%',
  },
  error: { color: '#B42318', fontSize: 13, lineHeight: 19, marginTop: 14 },
  notice: { color: '#087D73', fontSize: 13, lineHeight: 19, marginTop: 14 },
  linkButton: { alignSelf: 'flex-start', paddingVertical: 8, marginTop: 4 },
  linkText: { color: '#087D73', fontSize: 13, fontWeight: '700' },
  loginButton: {
    minHeight: 54,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#087D73',
    borderRadius: 14,
    marginTop: 22,
  },
  disabledButton: { opacity: 0.6 },
  loginButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
});
