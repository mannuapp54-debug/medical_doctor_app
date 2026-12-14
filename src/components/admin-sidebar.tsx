import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

type AdminSection =
  | 'doctors'
  | 'specialties'
  | 'banners'
  | 'appointments'
  | 'staff'
  | 'people'
  | 'doctorLogins'
  | 'security';

type AdminSidebarProps = {
  active: AdminSection;
  compact?: boolean;
};

const sections: {
  key: AdminSection;
  label: string;
  path:
    | '/admin'
    | '/admin/specialties'
    | '/admin/banners'
    | '/admin/appointments'
    | '/admin/staff-access'
    | '/admin/doctor-accounts'
    | '/admin/doctor-logins'
    | '/admin/security';
}[] = [
  { key: 'doctors', label: 'Doctors', path: '/admin' },
  { key: 'specialties', label: 'Specialties', path: '/admin/specialties' },
  { key: 'banners', label: 'Home banners', path: '/admin/banners' },
  { key: 'appointments', label: 'Appointments', path: '/admin/appointments' },
  { key: 'staff', label: 'Clinic staff', path: '/admin/staff-access' },
  { key: 'people', label: 'Doctor access', path: '/admin/doctor-accounts' },
  { key: 'doctorLogins', label: 'Doctor logins', path: '/admin/doctor-logins' },
  { key: 'security', label: 'Security', path: '/admin/security' },
];

export function AdminSidebar({ active, compact = false }: AdminSidebarProps) {
  return (
    <View style={[styles.container, compact ? styles.compact : styles.sidebar]}>
      {!compact && (
        <View style={styles.brand}>
          <Text style={styles.brandEyebrow}>MANNU HEALTH CARE</Text>
          <Text style={styles.brandTitle}>Admin</Text>
        </View>
      )}
      <ScrollView
        horizontal={compact}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.navigation, compact && styles.compactNavigation]}>
        {sections.map((section) => (
          <Pressable
            key={section.key}
            accessibilityRole="button"
            accessibilityState={{ selected: active === section.key }}
            onPress={() => router.replace(section.path)}
            style={[
              styles.link,
              compact && styles.compactLink,
              active === section.key && styles.activeLink,
            ]}>
            <Text style={[styles.linkText, active === section.key && styles.activeLinkText]}>
              {section.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E8DED8',
  },
  sidebar: {
    width: 220,
    minHeight: '100%',
    borderRightWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 22,
  },
  compact: {
    borderBottomWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  brand: {
    paddingHorizontal: 10,
    paddingBottom: 26,
  },
  brandEyebrow: {
    color: '#087D73',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  brandTitle: {
    color: '#1F2937',
    fontSize: 22,
    fontWeight: '800',
    marginTop: 4,
  },
  navigation: {
    gap: 7,
  },
  compactNavigation: {
    flexDirection: 'row',
  },
  link: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  compactLink: {
    flex: 0,
    alignItems: 'center',
    minWidth: 112,
    paddingVertical: 9,
  },
  activeLink: {
    backgroundColor: '#E4F3F0',
  },
  linkText: {
    color: '#64738B',
    fontSize: 13,
    fontWeight: '700',
  },
  activeLinkText: {
    color: '#087D73',
  },
});
