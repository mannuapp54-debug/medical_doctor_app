import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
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
  createPortalStaffUser,
  fetchPortalIdentity,
  fetchPortalStaffUsers,
  logoutAdmin,
  logoutPortal,
  setPortalStaffUserActive,
  updatePortalStaffUser,
  type ClinicStaffUser,
} from '@/services/api';

const staffRoles = [
  { name: 'receptionist', label: 'Receptionist' },
  { name: 'nurse', label: 'Nurse' },
  { name: 'lab_staff', label: 'Lab staff' },
  { name: 'pharmacist', label: 'Pharmacist' },
  { name: 'accountant', label: 'Accountant' },
] as const;

type CreatedCredentials = {
  username: string;
  password: string;
};

export default function StaffAccessScreen() {
  const { width } = useWindowDimensions();
  const wideLayout = width >= 960;
  const twoColumnLayout = width >= 1100;
  const compactControls = width >= 1100;
  const [staff, setStaff] = useState<ClinicStaffUser[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<(typeof staffRoles)[number]['name']>('receptionist');
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<CreatedCredentials | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [canDeactivateStaff, setCanDeactivateStaff] = useState(false);
  const [canEditStaff, setCanEditStaff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [workingUserId, setWorkingUserId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const identity = await fetchPortalIdentity();
      if (!identity.roles.some((name) => ['super_admin', 'admin'].includes(name))) {
        throw new Error('Only an Admin or Super Admin can manage clinic staff access.');
      }
      if (!identity.permissions.includes('users.view') || !identity.permissions.includes('users.create')) {
        throw new Error('Your account does not have permission to manage clinic staff.');
      }
      setCanDeactivateStaff(identity.permissions.includes('users.deactivate'));
      setCanEditStaff(identity.permissions.includes('users.edit'));
      const result = await fetchPortalStaffUsers();
      setStaff(result.users);
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : 'Unable to load clinic staff.';
      setError(message);
      if (message.toLowerCase().includes('login') || message.toLowerCase().includes('session')) {
        router.replace('/admin/login');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialLoad = setTimeout(() => void load(), 0);
    return () => clearTimeout(initialLoad);
  }, [load]);

  const resetForm = () => {
    setEditingUserId(null);
    setDisplayName('');
    setUsername('');
    setEmail('');
    setPhone('');
    setPassword('');
    setRole('receptionist');
  };

  const editStaffAccount = (user: ClinicStaffUser) => {
    setEditingUserId(user.id);
    setDisplayName(user.display_name);
    setUsername(user.username);
    setEmail(user.email || '');
    setPhone(user.phone || '');
    setPassword('');
    setRole(
      staffRoles.find((option) => user.roles.includes(option.name))?.name || 'receptionist',
    );
    setCredentials(null);
    setError(null);
    setNotice(null);
  };

  const saveStaffAccount = async () => {
    if (displayName.trim().length < 2 || username.trim().length < 3) {
      setError('Enter the staff member’s name and a username of at least three characters.');
      return;
    }
    if ((!editingUserId || password) && password.length < 14) {
      setError('Password must be at least 14 characters.');
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    setCredentials(null);
    try {
      const input = {
        displayName: displayName.trim(),
        username: username.trim(),
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
        roleNames: [role],
      };
      if (editingUserId) {
        await updatePortalStaffUser(editingUserId, {
          ...input,
          temporaryPassword: password || undefined,
        });
        if (password) {
          setCredentials({ username: username.trim(), password });
          setNotice(`${displayName.trim()}’s account was updated. They must change this password at first sign-in.`);
        } else {
          setNotice(`${displayName.trim()}’s account was updated.`);
        }
      } else {
        const result = await createPortalStaffUser({
          ...input,
          temporaryPassword: password,
        });
        setCredentials({ username: result.username, password: result.temporaryPassword });
        setNotice(`${result.displayName}’s ${role.replace('_', ' ')} login was created.`);
      }
      resetForm();
      await load();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Unable to create staff login.');
    } finally {
      setSaving(false);
    }
  };

  const toggleStaffAccess = async (user: ClinicStaffUser) => {
    setWorkingUserId(user.id);
    setError(null);
    setNotice(null);
    try {
      const result = await setPortalStaffUserActive(user.id, !user.is_active);
      setNotice(`${user.display_name}’s account was ${result.isActive ? 'restored' : 'archived'}.`);
      await load();
    } catch (statusError) {
      setError(statusError instanceof Error ? statusError.message : 'Unable to update staff access.');
    } finally {
      setWorkingUserId(null);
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

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={[styles.workspace, wideLayout && styles.wideWorkspace]}>
        {wideLayout && <AdminSidebar active="staff" />}
        <View style={styles.mainPanel}>
          <View style={styles.topBar}>
            <View>
              <Text style={styles.eyebrow}>Mannu Health Care</Text>
              <Text style={styles.title}>Admin panel</Text>
            </View>
            <Pressable accessibilityRole="button" onPress={() => void handleLogout()} style={styles.logoutButton}>
              <Text style={styles.logoutText}>Log out</Text>
            </Pressable>
          </View>
          {!wideLayout && <AdminSidebar active="staff" compact />}

          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            <Text style={[styles.sectionTitle, compactControls && styles.compactSectionTitle]}>
              Clinic staff access
            </Text>
            <Text style={styles.subtitle}>
              Create role-based clinic logins. Doctors have a separate account setup.
            </Text>

            {error ? <DoctorMessage error compact={compactControls}>{error}</DoctorMessage> : null}
            {notice ? <DoctorMessage compact={compactControls}>{notice}</DoctorMessage> : null}
            {credentials ? (
              <DoctorCard compact={compactControls}>
                <Text style={styles.cardTitle}>Temporary login details — share securely</Text>
                <Text style={styles.cardText}>Username: {credentials.username}</Text>
                <Text style={styles.cardText}>Temporary password: {credentials.password}</Text>
                <Text style={styles.cardHint}>The staff member must change this password at first sign-in.</Text>
              </DoctorCard>
            ) : null}

            <View style={[styles.columns, twoColumnLayout && styles.wideColumns]}>
              <View style={styles.formColumn}>
                <DoctorCard compact={compactControls}>
                  <Text style={[styles.cardTitle, compactControls && styles.compactCardTitle]}>
                    {editingUserId ? 'Edit staff login' : 'Create staff login'}
                  </Text>
                  {editingUserId ? (
                    <DoctorMessage compact={compactControls}>
                      Leave the new password blank to keep the current one. Setting a new password
                      requires the staff member to change it at next sign-in.
                    </DoctorMessage>
                  ) : null}
                  <DoctorField
                    compact={compactControls}
                    label="Staff member name"
                    value={displayName}
                    onChangeText={setDisplayName}
                  />
                  <DoctorField
                    compact={compactControls}
                    label="Username"
                    value={username}
                    onChangeText={setUsername}
                    autoCapitalize="none"
                    placeholder="Letters, numbers, dot, underscore or hyphen"
                  />
                  <DoctorField
                    compact={compactControls}
                    label="Email (optional)"
                    value={email}
                    onChangeText={setEmail}
                    autoCapitalize="none"
                    keyboardType="email-address"
                  />
                  <DoctorField
                    compact={compactControls}
                    label="Phone (optional)"
                    value={phone}
                    onChangeText={setPhone}
                    keyboardType="phone-pad"
                  />
                  <DoctorField
                    compact={compactControls}
                    label={editingUserId ? 'New password (optional)' : 'Initial password'}
                    value={password}
                    onChangeText={setPassword}
                    placeholder={
                      editingUserId ? 'Leave blank to keep current password' : 'At least 14 characters'
                    }
                    secureTextEntry
                    autoComplete="new-password"
                    importantForAutofill="no"
                    showPasswordToggle
                  />
                  <DoctorMessage compact={compactControls}>
                    Passwords must be at least 14 characters, use at least 3 character types, and fit
                    within 72 UTF-8 bytes.
                  </DoctorMessage>
                  <Text style={[styles.roleLabel, compactControls && styles.compactRoleLabel]}>
                    Staff role
                  </Text>
                  <View style={[styles.roles, compactControls && styles.compactRoles]}>
                    {staffRoles.map((option) => (
                      <Pressable
                        key={option.name}
                        accessibilityRole="button"
                        accessibilityState={{ selected: role === option.name }}
                        onPress={() => setRole(option.name)}
                        style={[
                          styles.roleOption,
                          compactControls && styles.compactRoleOption,
                          role === option.name && styles.selectedRole,
                        ]}>
                        <Text
                          style={[
                            styles.roleText,
                            compactControls && styles.compactRoleText,
                            role === option.name && styles.selectedRoleText,
                          ]}>
                          {option.label}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  <DoctorButton
                    compact={compactControls}
                    label={
                      saving
                        ? editingUserId
                          ? 'Saving changes…'
                          : 'Creating login…'
                        : editingUserId
                          ? 'Save staff changes'
                          : 'Create staff login'
                    }
                    onPress={() => void saveStaffAccount()}
                    disabled={saving}
                  />
                  {editingUserId ? (
                    <DoctorButton
                      compact={compactControls}
                      label="Cancel edit"
                      onPress={resetForm}
                      disabled={saving}
                      secondary
                    />
                  ) : null}
                </DoctorCard>
              </View>

              <View style={styles.listColumn}>
                <Text style={[styles.sectionTitle, compactControls && styles.compactSectionTitle]}>
                  Staff logins
                </Text>
                {loading ? (
                  <DoctorMessage compact={compactControls}>Loading staff accounts…</DoctorMessage>
                ) : null}
                {!loading && !staff.length ? (
                  <DoctorMessage compact={compactControls}>
                    No clinic staff logins have been created yet.
                  </DoctorMessage>
                ) : null}
                {staff.map((user) => (
                  <DoctorCard key={user.id} compact={compactControls}>
                    <Text style={[styles.cardTitle, compactControls && styles.compactCardTitle]}>
                      {user.display_name}
                    </Text>
                    <Text style={styles.cardText}>
                      {user.username} · {user.roles.map((name) => staffRoles.find((item) => item.name === name)?.label || name).join(', ')}
                    </Text>
                    <Text style={styles.cardHint}>
                      {user.email || user.phone || 'No contact added'} · {user.is_active ? 'Active' : 'Archived'}
                      {user.must_change_password ? ' · Password change required' : ''}
                    </Text>
                    {canEditStaff ? (
                      <DoctorButton
                        compact={compactControls}
                        label="Edit account"
                        onPress={() => editStaffAccount(user)}
                        disabled={saving || workingUserId === user.id}
                        secondary
                      />
                    ) : null}
                    {canDeactivateStaff ? (
                      <DoctorButton
                        compact={compactControls}
                        label={user.is_active ? 'Archive account' : 'Restore account'}
                        onPress={() => void toggleStaffAccess(user)}
                        disabled={saving || workingUserId === user.id}
                        secondary
                      />
                    ) : null}
                  </DoctorCard>
                ))}
              </View>
            </View>
          </ScrollView>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFF8F4' },
  workspace: { flex: 1 },
  wideWorkspace: { flexDirection: 'row' },
  mainPanel: { flex: 1, minWidth: 0 },
  topBar: {
    alignItems: 'center',
    borderBottomColor: '#E8DED8',
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  eyebrow: { color: '#087D73', fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  title: { color: '#1F2937', fontSize: 22, fontWeight: '800', marginTop: 2 },
  logoutButton: { backgroundColor: '#FFFFFF', borderColor: '#E8DED8', borderRadius: 9, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 9 },
  logoutText: { color: '#B42318', fontSize: 12, fontWeight: '800' },
  content: { alignSelf: 'center', gap: 12, maxWidth: 1080, padding: 20, paddingBottom: 40, width: '100%' },
  columns: { gap: 16 },
  wideColumns: { flexDirection: 'row', alignItems: 'flex-start' },
  formColumn: { flex: 1, minWidth: 0 },
  listColumn: { flex: 1, gap: 12, minWidth: 0 },
  sectionTitle: { color: '#1F2937', fontSize: 20, fontWeight: '800' },
  compactSectionTitle: { fontSize: 18 },
  subtitle: { color: '#64738B', marginTop: -7 },
  cardTitle: { color: '#1F2937', fontSize: 16, fontWeight: '800', marginBottom: 8 },
  compactCardTitle: { fontSize: 14, marginBottom: 5 },
  cardText: { color: '#344054', marginTop: 4 },
  cardHint: { color: '#64738B', fontSize: 12, marginTop: 6 },
  roleLabel: { color: '#263238', fontSize: 13, fontWeight: '700', marginBottom: 8, marginTop: 4 },
  compactRoleLabel: { fontSize: 12, marginBottom: 5, marginTop: 2 },
  roles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  compactRoles: { gap: 6, marginBottom: 8 },
  roleOption: { backgroundColor: '#FFFFFF', borderColor: '#DDE7E3', borderRadius: 9, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 9 },
  compactRoleOption: { borderRadius: 7, paddingHorizontal: 9, paddingVertical: 6 },
  selectedRole: { backgroundColor: '#E4F3F0', borderColor: '#087D73' },
  roleText: { color: '#64738B', fontSize: 13, fontWeight: '700' },
  compactRoleText: { fontSize: 11 },
  selectedRoleText: { color: '#087D73' },
});
