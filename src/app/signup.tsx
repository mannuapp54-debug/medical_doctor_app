import { useState } from 'react';
import {
  Alert,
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

const colors = {
  background: '#FFF7F2',
  inputBackground: '#FFF0EB',
  inputBorder: '#F1D8CF',
  accent: '#F97360',
  text: '#1F2937',
  secondaryText: '#64738B',
  white: '#FFFFFF',
};

export default function SignupScreen() {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.keyboardAvoidingView}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <View style={styles.content}>
            <Pressable
              accessibilityLabel="Go back"
              accessibilityRole="button"
              onPress={() => router.back()}
              style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}>
              <Text style={styles.backArrow}>‹</Text>
            </Pressable>

            <Text style={styles.title}>Create your account</Text>
            <Text style={styles.subtitle}>A healthier tomorrow starts here.</Text>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Full name</Text>
              <TextInput
                accessibilityLabel="Full name"
                autoCapitalize="words"
                autoComplete="name"
                onChangeText={setFullName}
                placeholder="Aarav Patel"
                placeholderTextColor={colors.secondaryText}
                returnKeyType="next"
                style={styles.input}
                value={fullName}
              />
            </View>





            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Email address</Text>
              <TextInput
                accessibilityLabel="Email address"
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                onChangeText={setEmail}
                placeholder="aarav.patel@gmail.com"
                placeholderTextColor={colors.secondaryText}
                returnKeyType="next"
                style={styles.input}
                value={email}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Phone number</Text>
              <TextInput
                accessibilityLabel="Phone number"
                autoComplete="tel"
                keyboardType="phone-pad"
                onChangeText={setPhone}
                placeholder="+91  98765 43210"
                placeholderTextColor={colors.secondaryText}
                returnKeyType="next"
                style={styles.input}
                value={phone}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Password</Text>
              <TextInput
                accessibilityLabel="Password"
                autoComplete="new-password"
                onChangeText={setPassword}
                placeholder="Create a strong password"
                placeholderTextColor={colors.secondaryText}
                returnKeyType="done"
                secureTextEntry
                style={styles.input}
                value={password}
              />
            </View>

            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: acceptedTerms }}
              onPress={() => setAcceptedTerms((checked) => !checked)}
              style={styles.termsRow}>
              <View style={[styles.checkbox, acceptedTerms && styles.checkboxChecked]}>
                {acceptedTerms && <Text style={styles.checkmark}>✓</Text>}
              </View>
              <Text style={styles.termsText}>
                I agree to the Terms of Service and Privacy Policy.
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={() =>
                Alert.alert(
                  'Create account',
                  'Account creation is not connected yet. Your details have not been submitted.',
                )
              }
              style={({ pressed }) => [styles.createButton, pressed && styles.pressed]}>
              <Text style={styles.createButtonText}>Create account</Text>
            </Pressable>

            <Text style={styles.loginText}>Already have an account? Log in</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  keyboardAvoidingView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingBottom: 28,
  },
  content: {
    width: '100%',
    maxWidth: 480,
  },
  backButton: {
    width: 42,
    height: 42,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 12,
  },
  backArrow: {
    color: colors.text,
    fontSize: 38,
    lineHeight: 42,
    includeFontPadding: false,
  },
  title: {
    color: colors.text,
    fontSize: 28,
    fontWeight: '700',
    marginTop: 16,
  },
  subtitle: {
    color: colors.secondaryText,
    fontSize: 14,
    marginTop: 9,
  },
  fieldGroup: {
    marginTop: 18,
  },
  label: {
    color: colors.text,
    fontSize: 13,
    marginBottom: 6,
  },
  input: {
    minHeight: 58,
    color: colors.text,
    fontSize: 14,
    backgroundColor: colors.inputBackground,
    borderColor: colors.inputBorder,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 16,
    paddingHorizontal: 18,
  },
  termsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 24,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderWidth: 1,
    borderColor: colors.inputBorder,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11,
  },
  checkboxChecked: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  checkmark: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '700',
  },
  termsText: {
    flex: 1,
    color: colors.secondaryText,
    fontSize: 12,
    lineHeight: 18,
  },
  createButton: {
    minHeight: 58,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
    borderRadius: 16,
    marginTop: 30,
  },
  pressed: {
    opacity: 0.75,
  },
  createButtonText: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  loginText: {
    alignSelf: 'center',
    color: '#A13D30',
    fontSize: 12,
    marginTop: 22,
  },
});
