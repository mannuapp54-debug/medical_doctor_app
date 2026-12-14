import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AdminSidebar } from '@/components/admin-sidebar';
import {
  fetchAdminAppointments,
  logoutAdmin,
  markAdminAppointmentVisited,
  type AdminAppointment,
  type AdminAppointmentFilters,
  type AdminAppointmentsPage,
} from '@/services/api';

function getLocalDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isValidDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

type PaginationProps = {
  page: number;
  total: number;
  pageSize: number;
  onChange: (page: number) => void;
};

function Pagination({ page, total, pageSize: size, onChange }: PaginationProps) {
  const pageCount = Math.max(1, Math.ceil(total / size));
  if (pageCount <= 1) return null;

  return (
    <View style={styles.pagination}>
      <Pressable
        accessibilityRole="button"
        disabled={page <= 1}
        onPress={() => onChange(page - 1)}
        style={[styles.pageButton, page <= 1 && styles.disabledButton]}>
        <Text style={styles.pageButtonText}>Previous</Text>
      </Pressable>
      <Text style={styles.pageText}>
        Page {page} of {pageCount}
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={page >= pageCount}
        onPress={() => onChange(page + 1)}
        style={[styles.pageButton, page >= pageCount && styles.disabledButton]}>
        <Text style={styles.pageButtonText}>Next</Text>
      </Pressable>
    </View>
  );
}

export default function AdminAppointmentsScreen() {
  const { width } = useWindowDimensions();
  const wideLayout = width >= 960;
  const [selectedDate, setSelectedDate] = useState(getLocalDate);
  const [dateInput, setDateInput] = useState(selectedDate);
  const [doctorSearchInput, setDoctorSearchInput] = useState('');
  const [doctorSearch, setDoctorSearch] = useState('');
  const [selectedDoctorId, setSelectedDoctorId] = useState('');
  const [status, setStatus] = useState<AdminAppointmentFilters['status']>('all');
  const [doctorPage, setDoctorPage] = useState(1);
  const [appointmentPage, setAppointmentPage] = useState(1);
  const [recentPage, setRecentPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [data, setData] = useState<AdminAppointmentsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [workingAppointmentId, setWorkingAppointmentId] = useState<string | null>(null);
  const requestSequence = useRef(0);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    const requestId = ++requestSequence.current;
    const filters: AdminAppointmentFilters = {
      date: selectedDate,
      doctorSearch,
      doctorId: selectedDoctorId,
      status,
      doctorPage,
      appointmentPage,
      recentPage,
    };

    void fetchAdminAppointments(filters)
      .then((result) => {
        if (!active || requestId !== requestSequence.current) return;
        setData(result);
        setError(null);
        const lastDoctorPage = Math.max(1, Math.ceil(result.totalDoctors / result.doctorPageSize));
        const lastAppointmentPage = Math.max(
          1,
          Math.ceil(result.totalAppointments / result.appointmentPageSize),
        );
        if (doctorPage > lastDoctorPage) setDoctorPage(lastDoctorPage);
        if (appointmentPage > lastAppointmentPage) setAppointmentPage(lastAppointmentPage);
      })
      .catch((requestError: unknown) => {
        if (!active || requestId !== requestSequence.current) return;
        const message =
          requestError instanceof Error ? requestError.message : 'Unable to load appointments.';
        if (message.includes('Admin login') || message.includes('Admin session')) {
          router.replace('/admin/login');
        } else {
          setError(message);
        }
      })
      .finally(() => {
        if (active && requestId === requestSequence.current) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [
    appointmentPage,
    doctorPage,
    recentPage,
    doctorSearch,
    reloadKey,
    selectedDate,
    selectedDoctorId,
    status,
  ]);

  useEffect(
    () => () => {
      if (searchTimeout.current) clearTimeout(searchTimeout.current);
    },
    [],
  );

  useEffect(() => {
    const refreshInterval = setInterval(() => {
      setReloadKey((current) => current + 1);
    }, 30_000);
    return () => clearInterval(refreshInterval);
  }, []);

  const handleDoctorSearch = (value: string) => {
    setDoctorSearchInput(value);
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => {
      const nextSearch = value.trim();
      if (nextSearch === doctorSearch && !selectedDoctorId) return;
      setLoading(true);
      setDoctorSearch(nextSearch);
      setSelectedDoctorId('');
      setDoctorPage(1);
      setAppointmentPage(1);
    }, 300);
  };

  const applyDate = () => {
    const nextDate = dateInput.trim();
    if (!isValidDate(nextDate)) {
      setError('Enter a valid date in YYYY-MM-DD format.');
      return;
    }
    setError(null);
    setLoading(true);
    if (nextDate === selectedDate) {
      setReloadKey((current) => current + 1);
    } else {
      setSelectedDate(nextDate);
    }
    setSelectedDoctorId('');
    setDoctorPage(1);
    setAppointmentPage(1);
  };

  const changeStatus = (nextStatus: AdminAppointmentFilters['status']) => {
    if (nextStatus === status) return;
    setLoading(true);
    setStatus(nextStatus);
    setAppointmentPage(1);
  };

  const markAppointmentVisited = async (id: string) => {
    setWorkingAppointmentId(id);
    setError(null);
    setNotice(null);
    try {
      await markAdminAppointmentVisited(id);
      setNotice('Appointment marked as visited. The patient can no longer cancel it.');
      setLoading(true);
      setReloadKey((current) => current + 1);
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'Unable to update appointment status.',
      );
    } finally {
      setWorkingAppointmentId(null);
    }
  };

  const handleLogout = useCallback(async () => {
    try {
      await logoutAdmin();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to contact the server.');
    } finally {
      router.replace('/admin/login');
    }
  }, []);

  const summary = data?.summary;

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}>
        <View style={[styles.workspace, wideLayout && styles.wideWorkspace]}>
          {wideLayout && <AdminSidebar active="appointments" />}
          <View style={styles.mainPanel}>
            <View style={styles.topBar}>
              <View style={styles.headerCopy}>
                <Text style={styles.eyebrow}>Mannu Health Care</Text>
                <Text style={styles.title}>Appointments</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => void handleLogout()}
                style={styles.logoutButton}>
                <Text style={styles.logoutText}>Log out</Text>
              </Pressable>
            </View>
            {!wideLayout && <AdminSidebar active="appointments" compact />}

            <ScrollView
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              <View style={styles.listHeading}>
                <View style={styles.headingCopy}>
                  <Text style={styles.sectionTitle}>Latest bookings</Text>
                  <Text style={styles.subtitle}>
                    {data
                      ? `${data.totalRecentAppointments.toLocaleString()} total · all dates · newest first`
                      : loading
                        ? 'Loading latest bookings…'
                        : 'Latest bookings unavailable.'}
                  </Text>
                </View>
              </View>
              {data?.recentAppointments.map((appointment) => (
                <AppointmentCard
                  key={appointment.id}
                  appointment={appointment}
                  isWorking={workingAppointmentId === appointment.id}
                  onMarkVisited={markAppointmentVisited}
                />
              ))}
              {data && data.recentAppointments.length === 0 && (
                <Text style={styles.stateText}>No user bookings have been made yet.</Text>
              )}
              {data && (
                <Pagination
                  page={data.recentPage}
                  pageSize={data.recentPageSize}
                  total={data.totalRecentAppointments}
                  onChange={(nextPage) => {
                    setLoading(true);
                    setRecentPage(nextPage);
                  }}
                />
              )}

              <View style={styles.sectionHeading}>
                <View style={styles.headingCopy}>
                  <Text style={styles.sectionTitle}>Daily appointment report</Text>
                  <Text style={styles.subtitle}>
                    Patient, doctor, appointment time, and booking status
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  disabled={loading}
                  onPress={() => {
                    setLoading(true);
                    setReloadKey((current) => current + 1);
                  }}
                  style={[styles.refreshButton, loading && styles.disabledButton]}>
                  <Text style={styles.refreshText}>{loading ? 'Loading…' : 'Refresh'}</Text>
                </Pressable>
              </View>

              <View style={styles.filterPanel}>
                <View style={[styles.dateRow, !wideLayout && styles.dateRowNarrow]}>
                  <View style={styles.dateField}>
                    <Text style={styles.label}>Appointment date (YYYY-MM-DD)</Text>
                    <TextInput
                      accessibilityLabel="Filter appointments by date"
                      autoCapitalize="none"
                      onChangeText={setDateInput}
                      placeholder="2026-12-08"
                      placeholderTextColor="#8792A2"
                      style={styles.input}
                      value={dateInput}
                    />
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    onPress={applyDate}
                    style={styles.applyButton}>
                    <Text style={styles.applyButtonText}>Apply date</Text>
                  </Pressable>
                </View>
                <View style={styles.field}>
                  <Text style={styles.label}>Search doctor</Text>
                  <TextInput
                    accessibilityLabel="Search appointments by doctor"
                    autoCapitalize="words"
                    onChangeText={handleDoctorSearch}
                    placeholder="Type a doctor name"
                    placeholderTextColor="#8792A2"
                    style={styles.input}
                    value={doctorSearchInput}
                  />
                </View>
                <Text style={[styles.label, styles.statusFilterLabel]}>Appointment status</Text>
                <View style={styles.statusFilters}>
                  {([
                    ['all', 'All'],
                    ['confirmed', 'Confirmed'],
                    ['cancelled', 'Cancelled'],
                    ['visited', 'Visited'],
                  ] as const).map(([key, label]) => (
                    <Pressable
                      key={key}
                      accessibilityRole="button"
                      accessibilityState={{ selected: status === key }}
                      onPress={() => changeStatus(key)}
                      style={[styles.filterChip, status === key && styles.filterChipActive]}>
                      <Text style={[styles.filterChipText, status === key && styles.filterChipTextActive]}>
                        {label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              {error && (
                <View style={styles.errorCard}>
                  <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setLoading(true);
                      setReloadKey((current) => current + 1);
                    }}
                    style={styles.retryButton}>
                    <Text style={styles.retryText}>Try again</Text>
                  </Pressable>
                </View>
              )}
              {notice && <Text style={styles.notice}>{notice}</Text>}

              {summary && (
                <View style={styles.summaryGrid}>
                  <SummaryCard label="Total bookings" value={summary.totalAppointments} />
                  <SummaryCard label="Confirmed" value={summary.confirmedAppointments} />
                  <SummaryCard label="Doctors with bookings" value={summary.doctorsWithBookings} />
                  <SummaryCard label="Doctors without bookings" value={summary.doctorsWithoutBookings} />
                </View>
              )}

              <View style={styles.listHeading}>
                <View style={styles.headingCopy}>
                  <Text style={styles.sectionTitle}>Doctors on {selectedDate}</Text>
                  <Text style={styles.subtitle}>
                    {data
                      ? `${data.totalDoctors.toLocaleString()} doctors · select a doctor to view bookings`
                      : loading
                        ? 'Loading doctor report…'
                        : 'Doctor report unavailable.'}
                  </Text>
                </View>
                {selectedDoctorId.length > 0 && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setLoading(true);
                      setSelectedDoctorId('');
                      setAppointmentPage(1);
                    }}
                    style={styles.clearFilterButton}>
                    <Text style={styles.clearFilterText}>Show all doctors</Text>
                  </Pressable>
                )}
              </View>

              {!data && loading && <Text style={styles.stateText}>Loading doctor report…</Text>}
              {data?.doctors.map((doctor) => {
                const isSelected = selectedDoctorId === doctor.doctorId;
                const hasBookings = doctor.confirmedBookings + doctor.visitedBookings > 0;
                return (
                  <Pressable
                    key={doctor.doctorId}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => {
                      setLoading(true);
                      setSelectedDoctorId(isSelected ? '' : doctor.doctorId);
                      setAppointmentPage(1);
                    }}
                    style={[styles.doctorCard, isSelected && styles.selectedDoctorCard]}>
                    <View style={styles.doctorCardHeader}>
                      <View style={styles.doctorIdentity}>
                        <Text style={styles.doctorName}>{doctor.name}</Text>
                        <Text style={styles.doctorSpecialty}>{doctor.specialty}</Text>
                      </View>
                      <Text
                        style={[
                          styles.doctorBookingStatus,
                          hasBookings ? styles.bookedStatus : styles.noBookingStatus,
                        ]}>
                        {hasBookings ? 'Has bookings' : 'No bookings'}
                      </Text>
                    </View>
                    <View style={styles.doctorMetaRow}>
                      <Text style={styles.doctorMeta}>Confirmed: {doctor.confirmedBookings}</Text>
                      <Text style={styles.doctorMeta}>Cancelled: {doctor.cancelledBookings}</Text>
                      <Text style={styles.doctorMeta}>Visited: {doctor.visitedBookings}</Text>
                      <Text style={[styles.doctorMeta, !doctor.isActive && styles.archivedDoctor]}>
                        {doctor.isActive ? 'Active' : 'Archived'}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
              {data && data.doctors.length === 0 && (
                <Text style={styles.stateText}>No doctors match this search.</Text>
              )}
              {data && (
                <Pagination
                  page={data.doctorPage}
                  pageSize={data.doctorPageSize}
                  total={data.totalDoctors}
                  onChange={(nextPage) => {
                    setLoading(true);
                    setDoctorPage(nextPage);
                  }}
                />
              )}

              <View style={styles.listHeading}>
                <View style={styles.headingCopy}>
                  <Text style={styles.sectionTitle}>Booking details</Text>
                  <Text style={styles.subtitle}>
                    {data
                      ? `${data.totalAppointments.toLocaleString()} matching appointments`
                      : loading
                        ? 'Loading bookings…'
                        : 'Booking details unavailable.'}
                    {selectedDoctorId ? ' · selected doctor' : ''}
                  </Text>
                </View>
              </View>

              {data?.appointments.map((appointment) => (
                <AppointmentCard
                  key={appointment.id}
                  appointment={appointment}
                  isWorking={workingAppointmentId === appointment.id}
                  onMarkVisited={markAppointmentVisited}
                />
              ))}
              {data && data.appointments.length === 0 && (
                <Text style={styles.stateText}>No appointments match this date and filter.</Text>
              )}
              {data && (
                <Pagination
                  page={data.appointmentPage}
                  pageSize={data.appointmentPageSize}
                  total={data.totalAppointments}
                  onChange={(nextPage) => {
                    setLoading(true);
                    setAppointmentPage(nextPage);
                  }}
                />
              )}
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function SummaryCard({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.summaryCard}>
      <Text style={styles.summaryValue}>{value.toLocaleString()}</Text>
      <Text style={styles.summaryLabel}>{label}</Text>
    </View>
  );
}

function AppointmentCard({
  appointment,
  isWorking = false,
  onMarkVisited,
}: {
  appointment: AdminAppointment;
  isWorking?: boolean;
  onMarkVisited?: (id: string) => Promise<void>;
}) {
  const statusLabel =
    appointment.status === 'confirmed'
      ? 'Confirmed'
      : appointment.status === 'visited'
        ? 'Visited'
        : 'Cancelled';

  return (
    <View style={styles.appointmentCard}>
      <View style={styles.appointmentHeader}>
        <View style={styles.appointmentDoctor}>
          <Text style={styles.appointmentDoctorName}>{appointment.doctorName}</Text>
          <Text style={styles.doctorSpecialty}>{appointment.specialty}</Text>
        </View>
        <Text
          style={[
            styles.appointmentStatus,
            appointment.status === 'confirmed'
              ? styles.bookedStatus
              : appointment.status === 'visited'
                ? styles.visitedStatus
                : styles.cancelledStatus,
          ]}>
          {statusLabel}
        </Text>
      </View>
      <View style={styles.appointmentDivider} />
      <Text style={styles.detail}>
        <Text style={styles.detailLabel}>Patient: </Text>
        {appointment.patientName}
      </Text>
      <Text style={styles.detail}>
        <Text style={styles.detailLabel}>Phone: </Text>
        {appointment.phone}
      </Text>
      <Text style={styles.detail}>
        <Text style={styles.detailLabel}>Appointment: </Text>
        {appointment.date} at {appointment.time}
      </Text>
      <Text style={styles.detail}>
        <Text style={styles.detailLabel}>Reason: </Text>
        {appointment.reason.trim() || 'Not provided'}
      </Text>
      <Text style={styles.detail}>
        <Text style={styles.detailLabel}>Clinic: </Text>
        {appointment.location}
      </Text>
      {appointment.status === 'confirmed' && onMarkVisited && (
        <Pressable
          accessibilityRole="button"
          disabled={isWorking}
          onPress={() => void onMarkVisited(appointment.id)}
          style={[styles.visitButton, isWorking && styles.disabledButton]}>
          <Text style={styles.visitButtonText}>
            {isWorking ? 'Updating…' : 'Mark as visited'}
          </Text>
        </Pressable>
      )}
      {appointment.status === 'visited' && (
        <Text style={styles.visitedNote}>Visited. Patient cancellation is disabled.</Text>
      )}
      <View style={styles.appointmentFooter}>
        <Text style={styles.fee}>Fee: ₹{appointment.fee.toLocaleString('en-IN')}</Text>
        <Text style={styles.bookedAt}>Booked: {appointment.bookedAt}</Text>
      </View>
    </View>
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
  headerCopy: { flex: 1 },
  eyebrow: { color: '#087D73', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  title: { color: '#1F2937', fontSize: 24, fontWeight: '800', marginTop: 2 },
  logoutButton: {
    borderWidth: 1,
    borderColor: '#E8DED8',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  logoutText: { color: '#B42318', fontSize: 12, fontWeight: '800' },
  content: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 36 },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 12,
  },
  headingCopy: { flex: 1 },
  sectionTitle: { color: '#1F2937', fontSize: 17, fontWeight: '800' },
  subtitle: { color: '#64738B', fontSize: 12, lineHeight: 18, marginTop: 3 },
  refreshButton: { backgroundColor: '#087D73', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  refreshText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  disabledButton: { opacity: 0.55 },
  filterPanel: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E8DED8',
    borderRadius: 15,
    padding: 14,
    marginBottom: 14,
  },
  dateRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  dateRowNarrow: { alignItems: 'stretch' },
  dateField: { flex: 1 },
  field: { marginTop: 12 },
  label: { color: '#475467', fontSize: 11, fontWeight: '700', marginBottom: 5 },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: '#E8DED8',
    borderRadius: 10,
    backgroundColor: '#FFFCFA',
    color: '#1F2937',
    paddingHorizontal: 11,
    fontSize: 14,
  },
  applyButton: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#087D73',
    borderRadius: 10,
    paddingHorizontal: 14,
  },
  applyButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  statusFilterLabel: { marginTop: 13 },
  statusFilters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filterChip: { borderWidth: 1, borderColor: '#E8DED8', borderRadius: 18, paddingHorizontal: 12, paddingVertical: 7 },
  filterChipActive: { backgroundColor: '#E4F3F0', borderColor: '#087D73' },
  filterChipText: { color: '#64738B', fontSize: 11, fontWeight: '700' },
  filterChipTextActive: { color: '#087D73' },
  errorCard: { backgroundColor: '#FEECEB', borderRadius: 11, padding: 12, marginBottom: 12 },
  errorText: { color: '#B42318', fontSize: 13, lineHeight: 19 },
  notice: { color: '#087D73', backgroundColor: '#E4F3F0', borderRadius: 11, padding: 12, marginBottom: 12, fontSize: 12, fontWeight: '700' },
  retryButton: { alignSelf: 'flex-start', marginTop: 8 },
  retryText: { color: '#087D73', fontSize: 12, fontWeight: '800' },
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginBottom: 18 },
  summaryCard: {
    flexGrow: 1,
    flexBasis: '23%',
    minWidth: 128,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E8DED8',
    borderRadius: 13,
    paddingHorizontal: 13,
    paddingVertical: 12,
  },
  summaryValue: { color: '#087D73', fontSize: 19, fontWeight: '800' },
  summaryLabel: { color: '#64738B', fontSize: 11, lineHeight: 15, marginTop: 3 },
  listHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 8,
    marginBottom: 9,
  },
  clearFilterButton: { borderRadius: 9, backgroundColor: '#E4F3F0', paddingHorizontal: 11, paddingVertical: 8 },
  clearFilterText: { color: '#087D73', fontSize: 11, fontWeight: '800' },
  doctorCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E8DED8',
    borderRadius: 13,
    padding: 13,
    marginBottom: 8,
  },
  selectedDoctorCard: { borderColor: '#087D73', borderWidth: 2 },
  doctorCardHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  doctorIdentity: { flex: 1 },
  doctorName: { color: '#1F2937', fontSize: 14, fontWeight: '800' },
  doctorSpecialty: { color: '#087D73', fontSize: 11, marginTop: 3 },
  doctorBookingStatus: { overflow: 'hidden', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5, fontSize: 10, fontWeight: '800' },
  bookedStatus: { color: '#087D73', backgroundColor: '#E4F3F0' },
  noBookingStatus: { color: '#667085', backgroundColor: '#F2F4F7' },
  cancelledStatus: { color: '#B42318', backgroundColor: '#FEECEB' },
  visitedStatus: { color: '#175CD3', backgroundColor: '#EFF8FF' },
  doctorMetaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 9 },
  doctorMeta: { color: '#64738B', fontSize: 11 },
  archivedDoctor: { color: '#B42318' },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, paddingVertical: 11 },
  pageButton: { borderWidth: 1, borderColor: '#E8DED8', borderRadius: 8, paddingHorizontal: 11, paddingVertical: 8 },
  pageButtonText: { color: '#087D73', fontSize: 11, fontWeight: '700' },
  pageText: { color: '#64738B', fontSize: 11 },
  stateText: { color: '#64738B', fontSize: 13, textAlign: 'center', paddingVertical: 20 },
  appointmentCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E8DED8',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  appointmentHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  appointmentDoctor: { flex: 1 },
  appointmentDoctorName: { color: '#1F2937', fontSize: 14, fontWeight: '800' },
  appointmentStatus: { overflow: 'hidden', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5, fontSize: 10, fontWeight: '800' },
  appointmentDivider: { height: 1, backgroundColor: '#F0E7E1', marginVertical: 10 },
  detail: { color: '#475467', fontSize: 12, lineHeight: 19, marginTop: 2 },
  detailLabel: { color: '#1F2937', fontWeight: '700' },
  visitButton: { alignSelf: 'flex-start', backgroundColor: '#087D73', borderRadius: 9, paddingHorizontal: 12, paddingVertical: 8, marginTop: 10 },
  visitButtonText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  visitedNote: { color: '#175CD3', fontSize: 11, lineHeight: 16, marginTop: 10 },
  appointmentFooter: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 9 },
  fee: { color: '#087D73', fontSize: 12, fontWeight: '800' },
  bookedAt: { color: '#64738B', fontSize: 10 },
});
