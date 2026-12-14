import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { loginDoctor } from '@/services/api';
import { doctorColors } from '@/components/doctor-portal-ui';

export default function DoctorLoginScreen() {
  const { identifier: initialIdentifier } = useLocalSearchParams<{ identifier?: string | string[] }>();
  const identifier = Array.isArray(initialIdentifier) ? initialIdentifier[0] : initialIdentifier || '';
  return <DoctorLoginForm key={identifier} initialIdentifier={identifier} />;
}

function DoctorLoginForm({ initialIdentifier }: { initialIdentifier: string }) {
  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const signIn = async () => {
    setError(null);
    setLoading(true);
    try {
      await loginDoctor(identifier.trim(), password);
      setPassword('');
      router.replace('/doctor');
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.center}>
        <View style={styles.card}>
          <Text style={styles.eyebrow}>MANNU HEALTH CARE</Text>
          <Text style={styles.title}>Doctor sign in</Text>
          <Text style={styles.subtitle}>Use the credentials provided by your clinic administrator.</Text>
          <Text style={styles.label}>Username or email</Text>
          <TextInput
            accessibilityLabel="Username or email"
            autoCapitalize="none"
            autoComplete="username"
            onChangeText={setIdentifier}
            placeholder="Your clinic username"
            style={styles.input}
            value={identifier}
          />
          <Text style={styles.label}>Password</Text>
          <TextInput
            accessibilityLabel="Password"
            autoCapitalize="none"
            autoComplete="current-password"
            onChangeText={setPassword}
            onSubmitEditing={() => void signIn()}
            placeholder="Your password"
            secureTextEntry
            style={styles.input}
            value={password}
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Pressable accessibilityRole="button" disabled={loading} onPress={() => void signIn()} style={styles.button}>
            <Text style={styles.buttonText}>{loading ? 'Signing in…' : 'Sign in'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => router.replace('/admin/login')} style={styles.back}>
            <Text style={styles.backText}>Clinic admin login</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { backgroundColor: '#F3F7F6', flex: 1 },
  center: { flex: 1, justifyContent: 'center', padding: 18 },
  card: { alignSelf: 'center', backgroundColor: '#FFFFFF', borderColor: '#DDE7E3', borderRadius: 18, borderWidth: 1, maxWidth: 480, padding: 22, width: '100%' },
  eyebrow: { color: doctorColors.green, fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  title: { color: doctorColors.ink, fontSize: 27, fontWeight: '800', marginTop: 10 },
  subtitle: { color: doctorColors.muted, lineHeight: 20, marginBottom: 18, marginTop: 6 },
  label: { color: doctorColors.ink, fontSize: 13, fontWeight: '700', marginBottom: 6, marginTop: 12 },
  input: { borderColor: doctorColors.border, borderRadius: 9, borderWidth: 1, color: doctorColors.ink, minHeight: 46, paddingHorizontal: 12 },
  error: { color: doctorColors.danger, marginTop: 10 },
  button: { alignItems: 'center', backgroundColor: doctorColors.green, borderRadius: 10, marginTop: 18, padding: 14 },
  buttonText: { color: '#FFFFFF', fontWeight: '800' },
  back: { alignItems: 'center', padding: 14 },
  backText: { color: doctorColors.green, fontWeight: '700' },
});
