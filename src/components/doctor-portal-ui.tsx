import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export const doctorColors = {
  ink: '#18332F',
  muted: '#64738B',
  green: '#087D73',
  surface: '#FFFFFF',
  background: '#F3F7F6',
  border: '#DDE7E3',
  danger: '#B42318',
};

export type DoctorPortalTab = 'home' | 'appointments' | 'patients' | 'reports' | 'profile';

const doctorTabs: {
  key: DoctorPortalTab;
  icon: string;
  label: string;
  path: '/doctor' | '/doctor/appointments' | '/doctor/patients' | '/doctor/reports' | '/doctor/profile';
}[] = [
  { key: 'home', icon: '⌂', label: 'Home', path: '/doctor' },
  { key: 'appointments', icon: '▦', label: 'Appointments', path: '/doctor/appointments' },
  { key: 'patients', icon: '●', label: 'Patients', path: '/doctor/patients' },
  { key: 'reports', icon: '▤', label: 'Reports', path: '/doctor/reports' },
  { key: 'profile', icon: '◉', label: 'Profile', path: '/doctor/profile' },
];

export function DoctorPortalTabs({ active }: { active: DoctorPortalTab }) {
  return (
    <View style={styles.tabBar}>
      {doctorTabs.map((tab) => (
        <Pressable
          key={tab.key}
          accessibilityRole="button"
          accessibilityState={{ selected: active === tab.key }}
          onPress={() => router.replace(tab.path)}
          style={styles.tabButton}>
          <Text style={[styles.tabIcon, active === tab.key && styles.activeTabText]}>{tab.icon}</Text>
          <Text style={[styles.tabLabel, active === tab.key && styles.activeTabText]}>{tab.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function DoctorPage({
  title,
  subtitle,
  children,
  activeTab,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  activeTab?: DoctorPortalTab;
}) {
  const { width } = useWindowDimensions();
  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.page}>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.content, { maxWidth: width > 900 ? 1100 : 720 }]}>
          <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.back}>
            <Text style={styles.backText}>‹  Back</Text>
          </Pressable>
          <Text style={styles.eyebrow}>MANNU HEALTH CARE · DOCTOR PORTAL</Text>
          <Text style={styles.title}>{title}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          <View style={styles.body}>{children}</View>
        </ScrollView>
        {activeTab ? <DoctorPortalTabs active={activeTab} /> : null}
      </View>
    </SafeAreaView>
  );
}

export function DoctorCard({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  return <View style={[styles.card, compact && styles.compactCard]}>{children}</View>;
}

export function DoctorButton({
  label,
  onPress,
  disabled = false,
  secondary = false,
  compact = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  compact?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.button,
        compact && styles.compactButton,
        secondary && styles.secondaryButton,
        disabled && styles.disabledButton,
      ]}>
      <Text
        style={[
          styles.buttonText,
          compact && styles.compactButtonText,
          secondary && styles.secondaryButtonText,
        ]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function DoctorField({
  label,
  value,
  onChangeText,
  placeholder,
  multiline = false,
  secureTextEntry = false,
  keyboardType,
  autoCapitalize,
  autoComplete,
  importantForAutofill,
  showPasswordToggle = false,
  compact = false,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  multiline?: boolean;
  secureTextEntry?: boolean;
  keyboardType?: TextInputProps['keyboardType'];
  autoCapitalize?: TextInputProps['autoCapitalize'];
  autoComplete?: TextInputProps['autoComplete'];
  importantForAutofill?: TextInputProps['importantForAutofill'];
  showPasswordToggle?: boolean;
  compact?: boolean;
}) {
  const [passwordVisible, setPasswordVisible] = useState(false);

  return (
    <View style={[styles.field, compact && styles.compactField]}>
      <Text style={[styles.label, compact && styles.compactLabel]}>{label}</Text>
      <View style={showPasswordToggle && secureTextEntry ? styles.passwordRow : undefined}>
        <TextInput
          accessibilityLabel={label}
          autoCapitalize={autoCapitalize || (secureTextEntry ? 'none' : 'sentences')}
          autoComplete={autoComplete}
          importantForAutofill={importantForAutofill}
          keyboardType={keyboardType}
          multiline={multiline}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor="#8792A2"
          secureTextEntry={secureTextEntry && !passwordVisible}
          style={[
            styles.input,
            compact && styles.compactInput,
            multiline && styles.multiline,
            showPasswordToggle && secureTextEntry && styles.passwordInput,
          ]}
          textAlignVertical={multiline ? 'top' : 'center'}
          value={value}
        />
        {showPasswordToggle && secureTextEntry ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={passwordVisible ? 'Hide password' : 'Show password'}
            onPress={() => setPasswordVisible((visible) => !visible)}
            style={[styles.passwordToggle, compact && styles.compactPasswordToggle]}>
            <Text style={[styles.passwordToggleText, compact && styles.compactPasswordToggleText]}>
              {passwordVisible ? 'Hide' : 'Show'}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function DoctorMessage({
  children,
  error = false,
  compact = false,
}: {
  children: ReactNode;
  error?: boolean;
  compact?: boolean;
}) {
  return (
    <Text style={[styles.message, compact && styles.compactMessage, error && styles.error]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: doctorColors.background },
  page: { flex: 1 },
  scroll: { flex: 1 },
  content: { width: '100%', alignSelf: 'center', padding: 18, paddingBottom: 44 },
  back: { alignSelf: 'flex-start', marginBottom: 18, paddingVertical: 6, paddingRight: 12 },
  backText: { color: doctorColors.green, fontWeight: '700' },
  eyebrow: { color: doctorColors.green, fontSize: 11, fontWeight: '800', letterSpacing: 1, marginBottom: 8 },
  title: { color: doctorColors.ink, fontSize: 28, fontWeight: '800' },
  subtitle: { color: doctorColors.muted, lineHeight: 21, marginTop: 6 },
  body: { gap: 12, marginTop: 20 },
  card: { backgroundColor: doctorColors.surface, borderColor: doctorColors.border, borderRadius: 14, borderWidth: 1, padding: 16 },
  compactCard: { borderRadius: 10, padding: 11 },
  button: { alignItems: 'center', backgroundColor: doctorColors.green, borderRadius: 10, justifyContent: 'center', minHeight: 46, paddingHorizontal: 16, paddingVertical: 10 },
  compactButton: { borderRadius: 8, minHeight: 36, paddingHorizontal: 12, paddingVertical: 6 },
  buttonText: { color: '#FFFFFF', fontWeight: '800' },
  compactButtonText: { fontSize: 12 },
  secondaryButton: { backgroundColor: '#E4F3F0', borderColor: '#B9DCD5', borderWidth: 1 },
  secondaryButtonText: { color: doctorColors.green },
  disabledButton: { opacity: 0.55 },
  field: { gap: 6, marginBottom: 10 },
  compactField: { gap: 4, marginBottom: 5 },
  label: { color: doctorColors.ink, fontSize: 13, fontWeight: '700' },
  compactLabel: { fontSize: 11 },
  input: { backgroundColor: '#FFFFFF', borderColor: doctorColors.border, borderRadius: 9, borderWidth: 1, color: doctorColors.ink, minHeight: 44, paddingHorizontal: 12, paddingVertical: 10 },
  compactInput: { borderRadius: 7, minHeight: 37, paddingHorizontal: 9, paddingVertical: 6, fontSize: 13 },
  passwordRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  passwordInput: { flex: 1 },
  passwordToggle: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  compactPasswordToggle: { minHeight: 36, paddingHorizontal: 8 },
  passwordToggleText: { color: doctorColors.green, fontSize: 13, fontWeight: '800' },
  compactPasswordToggleText: { fontSize: 11 },
  multiline: { minHeight: 100 },
  message: { color: doctorColors.muted, lineHeight: 20 },
  compactMessage: { fontSize: 12, lineHeight: 16 },
  error: { color: doctorColors.danger },
  tabBar: {
    alignItems: 'center',
    backgroundColor: doctorColors.surface,
    borderTopColor: doctorColors.border,
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingHorizontal: 6,
    paddingTop: 6,
    paddingBottom: 8,
  },
  tabButton: { alignItems: 'center', flex: 1, gap: 2, justifyContent: 'center', minHeight: 48 },
  tabIcon: { color: doctorColors.muted, fontSize: 18, fontWeight: '800' },
  tabLabel: { color: doctorColors.muted, fontSize: 10, fontWeight: '700' },
  activeTabText: { color: doctorColors.green },
});
