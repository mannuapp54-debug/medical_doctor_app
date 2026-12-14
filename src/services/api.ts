import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { Doctor } from '@/data/doctors';
import type { Specialty } from '@/data/specialties';

export type Appointment = {
  id: string;
  doctorId: string;
  doctorName: string;
  specialty: string;
  date: string;
  time: string;
  patientName: string;
  phone: string;
  reason: string;
  fee: number;
  location: string;
  status: 'pending' | 'confirmed' | 'checked_in' | 'visited' | 'completed' | 'cancelled' | 'no_show';
};

type NewAppointment = Pick<
  Appointment,
  'doctorId' | 'patientName' | 'phone' | 'date' | 'time' | 'reason'
>;

type GuestSession = { token: string };
type AdminSession = { token: string };

const guestTokenStorageKey = 'medical-doctor-app.guest-token';
const adminTokenStorageKey = 'medical-doctor-app.admin-token';
const portalTokenStorageKey = 'medical-doctor-app.portal-token';
const doctorTokenStorageKey = 'medical-doctor-app.doctor-token';
const configuredApiBaseUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '');
const expoHost = Constants.expoConfig?.hostUri?.split(':')[0];
const privateIpv4Pattern =
  /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/;
let apiBaseUrl = configuredApiBaseUrl;
if (!apiBaseUrl && __DEV__) {
  apiBaseUrl = 'http://127.0.0.1:3000/api';
}

if (Platform.OS !== 'web' && __DEV__ && expoHost && privateIpv4Pattern.test(expoHost) && configuredApiBaseUrl) {
  const configuredUrl = new URL(configuredApiBaseUrl);
  if (
    configuredUrl.hostname === 'localhost' ||
    configuredUrl.hostname === '127.0.0.1' ||
    configuredUrl.hostname === '0.0.0.0' ||
    privateIpv4Pattern.test(configuredUrl.hostname)
  ) {
    configuredUrl.hostname = expoHost;
    apiBaseUrl = configuredUrl.toString().replace(/\/+$/, '');
  }
}
if (!apiBaseUrl && !__DEV__) {
  throw new Error('Missing EXPO_PUBLIC_API_URL. Configure the production API URL in EAS.');
}
if (!__DEV__ && apiBaseUrl && new URL(apiBaseUrl).protocol !== 'https:') {
  throw new Error('Production API URLs must use HTTPS.');
}
let guestTokenRequest: Promise<string> | null = null;

export type AdminDoctor = Doctor & { isActive: boolean };
export type AdminDoctorInput = Omit<Doctor, 'id'>;
export type AdminDoctorPage = {
  doctors: AdminDoctor[];
  total: number;
  page: number;
  pageSize: number;
};
export type AdminAppointment = Appointment & { bookedAt: string };
export type QueueStatus = 'waiting' | 'called' | 'with_doctor' | 'completed' | 'cancelled' | 'no_show';
export type PortalQueueEntry = {
  id: string;
  appointmentId: string;
  token: string;
  queueStatus: QueueStatus;
  receptionNote: string;
  checkedInAt: string | null;
  patientId: string;
  patientName: string;
  phone: string;
  doctorId: string;
  doctorName: string;
  date: string;
  time: string;
  appointmentStatus: Appointment['status'];
  isWalkIn: boolean;
};
export type InvoiceStatus = 'draft' | 'issued' | 'partially_paid' | 'paid' | 'cancelled' | 'refunded';
export type PaymentProvider = 'cash' | 'card' | 'upi' | 'bank_transfer' | 'cheque' | 'other';
export type PortalInvoice = {
  id: string;
  invoiceNumber: string;
  patientId: string;
  patientName: string;
  appointmentId: string | null;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  status: InvoiceStatus;
  issuedAt: string | null;
  createdAt: string;
  amountPaid?: number;
  amountRefunded?: number;
};
export type PortalInvoiceItem = {
  id: string;
  itemType: string;
  description: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
};
export type PortalPayment = {
  id: string;
  provider: string;
  providerReference: string | null;
  amount: number;
  currency: string;
  status: string;
  receivedAt: string | null;
  createdAt: string;
};
export type PortalRefund = {
  id: string;
  paymentId: string;
  amount: number;
  reason: string;
  providerReference: string | null;
  status: 'pending' | 'succeeded' | 'failed' | 'cancelled';
  processedAt: string | null;
  createdAt: string;
};
export type PortalExpense = {
  id: string;
  category: string;
  description: string;
  amount: number;
  date: string;
  recordedBy: string | null;
  createdAt: string;
};
export type AdminDoctorBookingSummary = {
  doctorId: string;
  name: string;
  specialty: string;
  isActive: boolean;
  confirmedBookings: number;
  cancelledBookings: number;
  visitedBookings: number;
};
export type AdminAppointmentsPage = {
  summary: {
    totalDoctors: number;
    totalAppointments: number;
    confirmedAppointments: number;
    cancelledAppointments: number;
    doctorsWithBookings: number;
    doctorsWithoutBookings: number;
  };
  doctors: AdminDoctorBookingSummary[];
  totalDoctors: number;
  doctorPage: number;
  doctorPageSize: number;
  appointments: AdminAppointment[];
  totalAppointments: number;
  appointmentPage: number;
  appointmentPageSize: number;
  recentAppointments: AdminAppointment[];
  totalRecentAppointments: number;
  recentPage: number;
  recentPageSize: number;
};
export type AdminSecuritySession = {
  sessionType: 'legacy_admin' | 'portal_user';
  sessionId: string;
  accountName: string;
  device: string;
  ipAddress: string | null;
  loginAt: string;
  lastActivityAt: string;
  isCurrent: boolean;
};
export type AdminSecurityDashboard = {
  overview: {
    twoFactorEnabled: number;
    twoFactorAccounts: number;
    activeStaff: number;
    totalStaff: number;
    failedLogins24h: number;
    activeAdminSessions: number;
  };
  sessions: AdminSecuritySession[];
  suspiciousLogins: {
    ipAddress: string;
    attempts: number;
    lastAttemptAt: string;
  }[];
  recentAuditLogs: {
    action: string;
    entityType: string;
    entityId: string | null;
    ipAddress: string | null;
    createdAt: string;
    actorName: string | null;
  }[];
};
export type AdminAppointmentFilters = {
  date: string;
  doctorSearch: string;
  doctorId: string;
  status: 'all' | 'confirmed' | 'cancelled' | 'visited';
  doctorPage: number;
  appointmentPage: number;
  recentPage: number;
};
export type AdminDoctorFilters = {
  page: number;
  search: string;
  specialty: string;
};
export type PortalUser = {
  id: string;
  displayName: string;
  mustChangePassword: boolean;
};
export type PortalSession = {
  token: string;
  user: PortalUser;
  roles: string[];
  permissions: string[];
};
export type AdminTwoFactorChallenge = {
  requiresTwoFactor: true;
  enrollmentRequired: boolean;
  challengeToken: string;
};
export type AdminLoginFlow = 'portal' | 'legacy';
export type ClinicUser = {
  id: string;
  username: string;
  email: string | null;
  phone: string | null;
  display_name: string;
  is_active: boolean;
  must_change_password: boolean;
  archived_at: string | null;
  created_at: string;
};
export type ClinicStaffUser = ClinicUser & { roles: string[] };
export type ClinicPatient = {
  id: string;
  patientCode: string;
  fullName: string;
  phone: string;
  email?: string | null;
  dateOfBirth?: string | null;
  gender?: string | null;
  bloodGroup?: string | null;
  address?: string;
  emergencyContact?: string;
  isActive?: boolean;
};
export type FamilyMember = {
  id: string;
  fullName: string;
  relationship: string;
  phone?: string | null;
  dateOfBirth?: string | null;
  gender?: string | null;
  isActive?: boolean;
};
export type Allergy = {
  id: string;
  allergen: string;
  reaction: string;
  severity: 'mild' | 'moderate' | 'severe' | 'unknown';
  isActive: boolean;
};
export type PatientMedication = {
  id: string;
  medicationName: string;
  dosage: string;
  frequency: string;
  route: string;
  startDate?: string | null;
  endDate?: string | null;
  isActive: boolean;
  notes: string;
};
export type MedicationHistoryEntry = {
  id: string;
  medicationId: string;
  changeType: 'created' | 'updated' | 'deactivated' | 'reactivated';
  snapshot: unknown;
  createdAt: string;
};
export type MedicalHistory = {
  patientId: string;
  chronicConditions: string;
  pastSurgeries: string;
  hospitalizations: string;
  familyHistory: string;
  socialHistory: string;
  currentSummary: string;
  updatedAt?: string;
};
export type AdminSpecialty = Specialty;
export type AdminSpecialtyInput = Pick<Specialty, 'name' | 'imageUrl' | 'tint'>;
export type HomeBanner = {
  id: string;
  eyebrow: string;
  title: string;
  buttonText: string;
  imageUrl: string | null;
  backgroundColor: string;
  sortOrder: number;
  isActive: boolean;
};
export type AdminHomeBanner = HomeBanner;
export type AdminHomeBannerInput = Pick<HomeBanner, 'eyebrow' | 'title' | 'buttonText'> & {
  imageUrl: string;
};

function isAdminDoctorPage(value: unknown): value is AdminDoctorPage {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'doctors' in value &&
    Array.isArray(value.doctors) &&
    'total' in value &&
    typeof value.total === 'number' &&
    Number.isSafeInteger(value.total) &&
    value.total >= 0 &&
    'page' in value &&
    typeof value.page === 'number' &&
    Number.isSafeInteger(value.page) &&
    value.page >= 1 &&
    'pageSize' in value &&
    typeof value.pageSize === 'number' &&
    Number.isSafeInteger(value.pageSize) &&
    value.pageSize > 0
  );
}

function isAdminAppointment(value: unknown): value is AdminAppointment {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'id' in value &&
    typeof value.id === 'string' &&
    'doctorId' in value &&
    typeof value.doctorId === 'string' &&
    'doctorName' in value &&
    typeof value.doctorName === 'string' &&
    'specialty' in value &&
    typeof value.specialty === 'string' &&
    'date' in value &&
    typeof value.date === 'string' &&
    'time' in value &&
    typeof value.time === 'string' &&
    'patientName' in value &&
    typeof value.patientName === 'string' &&
    'phone' in value &&
    typeof value.phone === 'string' &&
    'reason' in value &&
    typeof value.reason === 'string' &&
    'fee' in value &&
    typeof value.fee === 'number' &&
    'location' in value &&
    typeof value.location === 'string' &&
    'status' in value &&
    (value.status === 'confirmed' ||
      value.status === 'cancelled' ||
      value.status === 'visited') &&
    'bookedAt' in value &&
    typeof value.bookedAt === 'string'
  );
}

function isAdminAppointmentsPage(value: unknown): value is AdminAppointmentsPage {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  if (!('summary' in value) || typeof value.summary !== 'object' || value.summary === null) {
    return false;
  }
  const summary = value.summary;
  const summaryIsValid =
    'totalDoctors' in summary &&
    typeof summary.totalDoctors === 'number' &&
    'totalAppointments' in summary &&
    typeof summary.totalAppointments === 'number' &&
    'confirmedAppointments' in summary &&
    typeof summary.confirmedAppointments === 'number' &&
    'cancelledAppointments' in summary &&
    typeof summary.cancelledAppointments === 'number' &&
    'doctorsWithBookings' in summary &&
    typeof summary.doctorsWithBookings === 'number' &&
    'doctorsWithoutBookings' in summary &&
    typeof summary.doctorsWithoutBookings === 'number';
  const doctorsAreValid =
    'doctors' in value &&
    Array.isArray(value.doctors) &&
    value.doctors.every(
      (doctor) =>
        typeof doctor === 'object' &&
        doctor !== null &&
        'doctorId' in doctor &&
        typeof doctor.doctorId === 'string' &&
        'name' in doctor &&
        typeof doctor.name === 'string' &&
        'specialty' in doctor &&
        typeof doctor.specialty === 'string' &&
        'isActive' in doctor &&
        typeof doctor.isActive === 'boolean' &&
        'confirmedBookings' in doctor &&
        typeof doctor.confirmedBookings === 'number' &&
        'cancelledBookings' in doctor &&
        typeof doctor.cancelledBookings === 'number' &&
        'visitedBookings' in doctor &&
        typeof doctor.visitedBookings === 'number',
    );
  const appointmentsAreValid =
    'appointments' in value &&
    Array.isArray(value.appointments) &&
    value.appointments.every(isAdminAppointment);
  const recentAppointmentsAreValid =
    'recentAppointments' in value &&
    Array.isArray(value.recentAppointments) &&
    value.recentAppointments.every(isAdminAppointment);
  const paginationIsValid =
    'totalDoctors' in value &&
    typeof value.totalDoctors === 'number' &&
    'doctorPage' in value &&
    typeof value.doctorPage === 'number' &&
    'doctorPageSize' in value &&
    typeof value.doctorPageSize === 'number' &&
    'totalAppointments' in value &&
    typeof value.totalAppointments === 'number' &&
    'appointmentPage' in value &&
    typeof value.appointmentPage === 'number' &&
    'appointmentPageSize' in value &&
    typeof value.appointmentPageSize === 'number' &&
    'totalRecentAppointments' in value &&
    typeof value.totalRecentAppointments === 'number' &&
    'recentPage' in value &&
    typeof value.recentPage === 'number' &&
    'recentPageSize' in value &&
    typeof value.recentPageSize === 'number';

  return (
    summaryIsValid &&
    doctorsAreValid &&
    appointmentsAreValid &&
    recentAppointmentsAreValid &&
    paginationIsValid
  );
}

export function resolveDoctorPhotoUrl(imageUrl: string | null) {
  if (!imageUrl) return null;
  if (/^https?:\/\//i.test(imageUrl)) return imageUrl;
  if (!/^\/uploads\/[0-9a-f-]{36}\.jpg$/i.test(imageUrl) || !apiBaseUrl) return null;

  return `${apiBaseUrl.replace(/\/api\/?$/, '')}${imageUrl}`;
}

function getApiUrl(path: string) {
  if (!apiBaseUrl) {
    throw new Error('Missing EXPO_PUBLIC_API_URL. Set it in the app .env file and restart Expo.');
  }
  return `${apiBaseUrl}${path}`;
}

async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch {
    if (controller.signal.aborted) {
      throw new Error('The server is taking too long to respond. Please try again.');
    }
    throw new Error('Unable to reach the Mannu Health Care server. Check your internet connection.');
  } finally {
    clearTimeout(timeout);
  }
}

async function readResponse<T>(response: Response): Promise<T> {
  const body = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof body.error === 'string'
        ? body.error
        : `Request failed (${response.status}).`;
    throw new Error(message);
  }
  return body as T;
}

async function getAdminToken() {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') return null;
    await AsyncStorage.removeItem(adminTokenStorageKey);
    return window.sessionStorage.getItem(adminTokenStorageKey);
  }
  return SecureStore.getItemAsync(adminTokenStorageKey);
}

async function saveAdminToken(token: string) {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') {
      throw new Error('Admin login must be completed in a browser tab.');
    }
    await AsyncStorage.removeItem(adminTokenStorageKey);
    window.sessionStorage.setItem(adminTokenStorageKey, token);
    return;
  }
  await SecureStore.setItemAsync(adminTokenStorageKey, token);
}

async function removeAdminToken() {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(adminTokenStorageKey);
    }
    await AsyncStorage.removeItem(adminTokenStorageKey);
    return;
  }
  await SecureStore.deleteItemAsync(adminTokenStorageKey);
}

async function createGuestToken() {
  const response = await apiFetch(getApiUrl('/sessions/guest'), { method: 'POST' });
  const session = await readResponse<GuestSession>(response);
  if (!session.token) {
    throw new Error('The server did not return a guest session token.');
  }
  await AsyncStorage.setItem(guestTokenStorageKey, session.token);
  return session.token;
}

async function getGuestToken() {
  const savedToken = await AsyncStorage.getItem(guestTokenStorageKey);
  if (savedToken) return savedToken;

  if (!guestTokenRequest) {
    guestTokenRequest = createGuestToken().finally(() => {
      guestTokenRequest = null;
    });
  }
  return guestTokenRequest;
}

async function requestWithGuestSession<T>(
  path: string,
  init: RequestInit = {},
  retryAfterUnauthorized = true,
): Promise<T> {
  const token = await getGuestToken();
  const response = await apiFetch(getApiUrl(path), {
    ...init,
    headers: {
      ...init.headers,
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });

  if (response.status === 401 && retryAfterUnauthorized) {
    await AsyncStorage.removeItem(guestTokenStorageKey);
    return requestWithGuestSession<T>(path, init, false);
  }

  return readResponse<T>(response);
}

export async function fetchDoctors(): Promise<Doctor[]> {
  return readResponse<Doctor[]>(await apiFetch(getApiUrl('/doctors')));
}

export async function fetchSpecialties(): Promise<Specialty[]> {
  return readResponse<Specialty[]>(await apiFetch(getApiUrl('/specialties')));
}

export async function fetchHomeBanners(): Promise<HomeBanner[]> {
  return readResponse<HomeBanner[]>(await apiFetch(getApiUrl('/home-banners')));
}

export async function fetchDoctor(id: string): Promise<Doctor> {
  return readResponse<Doctor>(
    await apiFetch(getApiUrl(`/doctors/${encodeURIComponent(id)}`)),
  );
}

export async function fetchDoctorAvailability(doctorId: string, date: string): Promise<string[]> {
  const query = new URLSearchParams({ date });
  const response = await readResponse<{ date: string; times: string[] }>(
    await apiFetch(getApiUrl(`/doctors/${encodeURIComponent(doctorId)}/availability?${query.toString()}`)),
  );
  if (!Array.isArray(response.times) || response.times.some((time) => typeof time !== 'string')) {
    throw new Error('The server returned invalid appointment availability.');
  }
  return response.times;
}

export async function createAppointment(input: NewAppointment): Promise<Appointment> {
  return requestWithGuestSession<Appointment>('/appointments', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function fetchAppointments(): Promise<Appointment[]> {
  return requestWithGuestSession<Appointment[]>('/appointments');
}

export async function cancelAppointmentRequest(id: string): Promise<void> {
  await requestWithGuestSession<void>(`/appointments/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
  });
}

async function getPortalToken() {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') return null;
    return window.sessionStorage.getItem(portalTokenStorageKey);
  }
  return SecureStore.getItemAsync(portalTokenStorageKey);
}

async function savePortalToken(token: string) {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') throw new Error('Portal login must be completed in a browser tab.');
    window.sessionStorage.setItem(portalTokenStorageKey, token);
    return;
  }
  await SecureStore.setItemAsync(portalTokenStorageKey, token);
}

async function removePortalToken() {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') window.sessionStorage.removeItem(portalTokenStorageKey);
    return;
  }
  await SecureStore.deleteItemAsync(portalTokenStorageKey);
}

async function requestAsPortal<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getPortalToken();
  if (!token) throw new Error('Clinic portal login is required.');
  const response = await apiFetch(getApiUrl(`/v1/${path.replace(/^\/+/, '')}`), {
    ...init,
    headers: {
      ...init.headers,
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (response.status === 401) {
    await removePortalToken();
  }
  return readResponse<T>(response);
}

export async function loginPortal(
  identifier: string,
  password: string,
  captchaToken: string,
): Promise<PortalSession | AdminTwoFactorChallenge> {
  const response = await apiFetch(getApiUrl('/v1/auth/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password, captchaToken }),
  });
  const result = await readResponse<PortalSession | AdminTwoFactorChallenge>(response);
  if (!('token' in result) && result.requiresTwoFactor) return result;
  if (!('token' in result) || !result.token) throw new Error('The server did not return a portal session token.');
  await savePortalToken(result.token);
  return result;
}

export async function fetchPortalIdentity() {
  return requestAsPortal<{
    id: string;
    username: string;
    email: string | null;
    phone: string | null;
    displayName: string;
    mustChangePassword: boolean;
    roles: string[];
    permissions: string[];
  }>('auth/me');
}

export async function createPortalDoctorAccount(input: {
  doctorId: string;
  username: string;
  email?: string;
  phone?: string;
  displayName: string;
  temporaryPassword: string;
}) {
  return requestAsPortal<{ doctorId: string; userId: string; temporaryPassword: string; isActive: boolean }>(
    'doctor/accounts',
    { method: 'POST', body: JSON.stringify(input) },
  );
}

export async function fetchPortalDoctorAccounts() {
  return requestAsPortal<{
    doctorId: string;
    doctorName: string;
    specialty: string;
    doctorActive: boolean;
    userId: string | null;
    username: string | null;
    email: string | null;
    accountActive: boolean;
  }[]>('doctor/accounts');
}

export async function setPortalDoctorAccountActive(doctorId: string, isActive: boolean) {
  return requestAsPortal<{ doctorId: string; isActive: boolean }>(
    `doctor/accounts/${encodeURIComponent(doctorId)}/status`,
    { method: 'PATCH', body: JSON.stringify({ isActive }) },
  );
}

export async function resetPortalDoctorPassword(doctorId: string) {
  return requestAsPortal<{ doctorId: string; temporaryPassword: string; mustChangePassword: boolean }>(
    `doctor/accounts/${encodeURIComponent(doctorId)}/reset-password`,
    { method: 'POST', body: JSON.stringify({}) },
  );
}

export async function fetchPortalDoctorLeaveRequests(status = 'pending') {
  return requestAsPortal<{
    id: string;
    doctorId: string;
    doctorName: string;
    startDate: string;
    endDate: string;
    reason: string;
    status: string;
  }[]>(`doctor/leave-requests?status=${encodeURIComponent(status)}`);
}

export async function reviewPortalDoctorLeave(id: string, status: 'approved' | 'rejected') {
  return requestAsPortal<{ id: string; status: string; existingAppointmentsAffected: number }>(
    `doctor/leave-requests/${encodeURIComponent(id)}/status`,
    { method: 'PATCH', body: JSON.stringify({ status }) },
  );
}

export async function logoutPortal() {
  try {
    if (await getPortalToken()) {
      await requestAsPortal<void>('auth/logout', { method: 'POST' });
    }
  } finally {
    await removePortalToken();
  }
}

export async function fetchPortalUsers(filters: { page: number; pageSize: number; search: string }) {
  const query = new URLSearchParams({
    page: String(filters.page),
    pageSize: String(filters.pageSize),
    search: filters.search,
  });
  return requestAsPortal<{ users: ClinicUser[]; total: number; page: number; pageSize: number }>(
    `users?${query.toString()}`,
  );
}

export async function createPortalUser(input: {
  username: string;
  email?: string;
  phone?: string;
  displayName: string;
  roleNames: string[];
  temporaryPassword?: string;
}) {
  return requestAsPortal<{
    id: string;
    username: string;
    displayName: string;
    temporaryPassword: string;
    mustChangePassword: boolean;
  }>('users', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function createPortalStaffUser(input: {
  username: string;
  email?: string;
  phone?: string;
  displayName: string;
  roleNames: string[];
  temporaryPassword: string;
}) {
  return requestAsPortal<{
    id: string;
    username: string;
    displayName: string;
    temporaryPassword: string;
    mustChangePassword: boolean;
  }>('staff-users', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updatePortalStaffUser(
  id: string,
  input: {
    username: string;
    email?: string;
    phone?: string;
    displayName: string;
    roleNames: string[];
    temporaryPassword?: string;
  },
) {
  return requestAsPortal<{
    id: string;
    username: string;
    displayName: string;
    mustChangePassword: boolean;
  }>(`staff-users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function fetchPortalStaffUsers() {
  return requestAsPortal<{ users: ClinicStaffUser[]; total: number }>('staff-users');
}

export async function setPortalStaffUserActive(id: string, isActive: boolean) {
  return requestAsPortal<{ id: string; isActive: boolean }>(
    `staff-users/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    },
  );
}

export async function changePortalPassword(input: {
  currentPassword: string;
  newPassword: string;
}) {
  return requestAsPortal<void>('auth/password', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function fetchPortalRoles() {
  return requestAsPortal<{
    id: string;
    name: string;
    description: string;
    isSystem: boolean;
    isActive: boolean;
    assignedUsers: number;
  }[]>('roles');
}

export async function fetchPortalPatients(filters: { page: number; pageSize: number; search: string }) {
  const query = new URLSearchParams({
    page: String(filters.page),
    pageSize: String(filters.pageSize),
    search: filters.search,
  });
  return requestAsPortal<{ patients: ClinicPatient[]; total: number; page: number; pageSize: number }>(
    `patients?${query.toString()}`,
  );
}

export async function createPortalPatient(input: {
  fullName: string;
  phone: string;
  email?: string;
  dateOfBirth?: string;
  gender?: 'male' | 'female' | 'other' | 'unknown';
  bloodGroup?: string;
  address?: string;
  emergencyContact?: string;
}) {
  return requestAsPortal<ClinicPatient>('patients', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function requestPatientOtp(
  phone: string,
  purpose: 'patient_registration' | 'patient_login' = 'patient_login',
) {
  const response = await apiFetch(getApiUrl('/v1/auth/patient/otp/request'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, purpose }),
  });
  return readResponse<{ message: string; expiresInSeconds: number }>(response);
}

export async function verifyPatientOtp(input: {
  phone: string;
  code: string;
  purpose: 'patient_registration' | 'patient_login';
  fullName?: string;
  email?: string;
  dateOfBirth?: string;
  gender?: 'male' | 'female' | 'other' | 'unknown';
  bloodGroup?: string;
  address?: string;
  emergencyContact?: string;
}) {
  const response = await apiFetch(getApiUrl('/v1/auth/patient/otp/verify'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const session = await readResponse<{
    token: string;
    patientId: string;
    roles: string[];
    permissions: string[];
  }>(response);
  if (!session.token) throw new Error('The server did not return a patient session token.');
  await savePortalToken(session.token);
  return session;
}

export async function fetchMyPatientProfile() {
  return requestAsPortal<ClinicPatient>('patients/me/profile');
}

export async function updateMyPatientProfile(input: {
  fullName: string;
  phone: string;
  email?: string;
  dateOfBirth?: string;
  gender?: 'male' | 'female' | 'other' | 'unknown';
  bloodGroup?: string;
  address?: string;
  emergencyContact?: string;
}) {
  return requestAsPortal<ClinicPatient>('patients/me/profile', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function fetchMyAppointmentsV1() {
  return requestAsPortal<Appointment[]>('patients/me/appointments');
}

export async function fetchFamilyMembers(patientId: string) {
  return requestAsPortal<FamilyMember[]>(`patients/${encodeURIComponent(patientId)}/family-members`);
}

export async function createFamilyMember(
  patientId: string,
  input: {
    fullName: string;
    relationship: string;
    phone?: string;
    dateOfBirth?: string;
    gender?: 'male' | 'female' | 'other' | 'unknown';
  },
) {
  return requestAsPortal<FamilyMember & { patientId: string }>(
    `patients/${encodeURIComponent(patientId)}/family-members`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export async function updateFamilyMember(
  id: string,
  input: {
    fullName: string;
    relationship: string;
    phone?: string;
    dateOfBirth?: string;
    gender?: 'male' | 'female' | 'other' | 'unknown';
  },
) {
  return requestAsPortal<FamilyMember & { patientId: string }>(
    `family-members/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(input),
    },
  );
}

export async function setFamilyMemberActive(id: string, isActive: boolean) {
  return requestAsPortal<{ id: string; isActive: boolean }>(
    `family-members/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    },
  );
}

export async function fetchPatientAllergies(patientId: string) {
  return requestAsPortal<Allergy[]>(`patients/${encodeURIComponent(patientId)}/allergies`);
}

export async function createPatientAllergy(
  patientId: string,
  input: { allergen: string; reaction: string; severity: Allergy['severity'] },
) {
  return requestAsPortal<Allergy>(`patients/${encodeURIComponent(patientId)}/allergies`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updatePatientAllergy(
  id: string,
  input: { allergen: string; reaction: string; severity: Allergy['severity'] },
) {
  return requestAsPortal<Allergy>(`allergies/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function setPatientAllergyActive(id: string, isActive: boolean) {
  return requestAsPortal<{ id: string; isActive: boolean }>(
    `allergies/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    },
  );
}

export async function fetchPatientMedications(patientId: string) {
  return requestAsPortal<PatientMedication[]>(
    `patients/${encodeURIComponent(patientId)}/medications`,
  );
}

export async function createPatientMedication(
  patientId: string,
  input: {
    medicationName: string;
    dosage: string;
    frequency: string;
    route: string;
    startDate?: string;
    endDate?: string;
    notes: string;
  },
) {
  return requestAsPortal<PatientMedication>(
    `patients/${encodeURIComponent(patientId)}/medications`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export async function updatePatientMedication(
  id: string,
  input: {
    medicationName: string;
    dosage: string;
    frequency: string;
    route: string;
    startDate?: string;
    endDate?: string;
    notes: string;
  },
) {
  return requestAsPortal<PatientMedication>(`medications/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function setPatientMedicationActive(id: string, isActive: boolean) {
  return requestAsPortal<{ id: string; isActive: boolean }>(
    `medications/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    },
  );
}

export async function fetchPatientMedicationHistory(patientId: string) {
  return requestAsPortal<MedicationHistoryEntry[]>(
    `patients/${encodeURIComponent(patientId)}/medication-history`,
  );
}

export async function fetchPatientMedicalHistory(patientId: string) {
  return requestAsPortal<MedicalHistory>(
    `patients/${encodeURIComponent(patientId)}/medical-history`,
  );
}

export async function fetchPortalAppointments(filters: {
  page: number;
  pageSize: number;
  date: string;
  status: string;
}) {
  const query = new URLSearchParams({
    page: String(filters.page),
    pageSize: String(filters.pageSize),
    date: filters.date,
    status: filters.status,
  });
  return requestAsPortal<{
    appointments: AdminAppointment[];
    total: number;
    page: number;
    pageSize: number;
  }>(`appointments?${query.toString()}`);
}

export async function updatePortalAppointmentStatus(
  id: string,
  status: 'pending' | 'confirmed' | 'checked_in' | 'visited' | 'completed' | 'cancelled' | 'no_show',
  reason = '',
) {
  return requestAsPortal<{ id: string; status: string }>(
    `appointments/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status, reason }),
    },
  );
}

export async function checkInPortalAppointment(id: string, receptionNote = '') {
  return requestAsPortal<{ id: string; status: 'checked_in'; token: string }>(
    `appointments/${encodeURIComponent(id)}/check-in`,
    { method: 'POST', body: JSON.stringify({ receptionNote }) },
  );
}

export async function searchPortalAppointmentDoctors(search: string) {
  const query = new URLSearchParams({ search });
  return requestAsPortal<{
    id: string;
    name: string;
    specialty: string;
    fee: number;
    location: string;
  }[]>(`appointment-doctors?${query.toString()}`);
}

export async function createPortalAppointment(input: {
  patientId: string;
  doctorId: string;
  date: string;
  time: string;
  reason?: string;
  walkIn?: boolean;
  walkInReason?: string;
  receptionNote?: string;
}) {
  return requestAsPortal<{
    id: string;
    patientId: string;
    patientName: string;
    doctorId: string;
    doctorName: string;
    date: string;
    time: string;
    status: Appointment['status'];
    walkIn: boolean;
    token: string | null;
  }>('appointments', { method: 'POST', body: JSON.stringify(input) });
}

export async function fetchPortalQueueSummary(date: string, doctorId = '') {
  const query = new URLSearchParams({ date, ...(doctorId ? { doctorId } : {}) });
  return requestAsPortal<{
    date: string;
    totalPatients: number;
    appointmentsToday: number;
    waitingPatients: number;
    calledPatients: number;
    checkedInPatients: number;
    inConsultation: number;
    completedVisits: number;
    walkInPatients: number;
  }>(`queue/summary?${query.toString()}`);
}

export async function fetchPortalQueue(filters: {
  date: string;
  status?: QueueStatus | 'all';
  doctorId?: string;
}) {
  const query = new URLSearchParams({
    date: filters.date,
    status: filters.status || 'all',
    ...(filters.doctorId ? { doctorId: filters.doctorId } : {}),
  });
  return requestAsPortal<{ queue: PortalQueueEntry[]; total: number; page: number; pageSize: number }>(
    `queue?${query.toString()}`,
  );
}

export async function fetchPortalQueueDisplay(date: string, doctorId = '') {
  const query = new URLSearchParams({ date, ...(doctorId ? { doctorId } : {}) });
  return requestAsPortal<{
    date: string;
    queue: { token: string; status: QueueStatus; doctorName: string; time: string }[];
  }>(`queue/display?${query.toString()}`);
}

export async function updatePortalQueueStatus(
  id: string,
  status: QueueStatus,
  options: { reason?: string; receptionNote?: string } = {},
) {
  return requestAsPortal<{ id: string; status: QueueStatus; appointmentStatus: Appointment['status'] }>(
    `queue/${encodeURIComponent(id)}/status`,
    { method: 'PATCH', body: JSON.stringify({ status, ...options }) },
  );
}

export async function fetchPortalInvoices(status = '') {
  const query = new URLSearchParams({ page: '1', pageSize: '100', ...(status ? { status } : {}) });
  return requestAsPortal<{ invoices: PortalInvoice[]; total: number; page: number; pageSize: number }>(
    `invoices?${query.toString()}`,
  );
}

export async function searchPortalBillingPatients(search: string) {
  const query = new URLSearchParams({ search });
  return requestAsPortal<{
    patients: Pick<ClinicPatient, 'id' | 'patientCode' | 'fullName' | 'phone'>[];
  }>(`billing/patients?${query.toString()}`);
}

export async function fetchPortalPatientAppointments(patientId: string) {
  return requestAsPortal<{
    id: string;
    doctorName: string;
    date: string;
    time: string;
    fee: number;
    status: string;
  }[]>(`billing/patients/${encodeURIComponent(patientId)}/appointments`);
}

export async function fetchPortalInvoice(id: string) {
  return requestAsPortal<{
    invoice: PortalInvoice;
    items: PortalInvoiceItem[];
    payments: PortalPayment[];
    refunds: PortalRefund[];
  }>(`invoices/${encodeURIComponent(id)}`);
}

export async function createPortalInvoice(input: {
  patientId: string;
  appointmentId?: string;
  items: { itemType: string; description: string; quantity: number; unitPrice: number }[];
  discount?: number;
  tax?: number;
}) {
  return requestAsPortal<Pick<
    PortalInvoice,
    'id' | 'invoiceNumber' | 'patientId' | 'subtotal' | 'discount' | 'tax' | 'total' | 'status'
  >>('invoices', { method: 'POST', body: JSON.stringify(input) });
}

export async function issuePortalInvoice(id: string) {
  return requestAsPortal<{ id: string; status: InvoiceStatus }>(
    `invoices/${encodeURIComponent(id)}/issue`,
    { method: 'POST', body: JSON.stringify({}) },
  );
}

export async function cancelPortalInvoice(id: string) {
  return requestAsPortal<{ id: string; status: InvoiceStatus }>(
    `invoices/${encodeURIComponent(id)}/cancel`,
    { method: 'POST', body: JSON.stringify({}) },
  );
}

export async function recordPortalPayment(
  invoiceId: string,
  input: { amount: number; provider: PaymentProvider; providerReference: string },
) {
  return requestAsPortal<{
    id: string;
    invoiceId: string;
    amount: number;
    provider: PaymentProvider;
    status: 'succeeded';
    invoiceStatus: InvoiceStatus;
  }>(`invoices/${encodeURIComponent(invoiceId)}/payments`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function createPortalRefund(paymentId: string, input: { amount: number; reason: string }) {
  return requestAsPortal<{ id: string; paymentId: string; amount: number; status: 'pending' }>(
    `payments/${encodeURIComponent(paymentId)}/refunds`,
    { method: 'POST', body: JSON.stringify(input) },
  );
}

export async function updatePortalRefund(
  id: string,
  input: { status: 'succeeded' | 'failed' | 'cancelled'; providerReference?: string },
) {
  return requestAsPortal<{ id: string; status: PortalRefund['status']; invoiceStatus: InvoiceStatus | null }>(
    `refunds/${encodeURIComponent(id)}/status`,
    { method: 'PATCH', body: JSON.stringify(input) },
  );
}

export async function fetchPortalExpenses() {
  return requestAsPortal<{ expenses: PortalExpense[]; total: number; page: number; pageSize: number }>(
    'expenses?page=1&pageSize=100',
  );
}

export async function createPortalExpense(input: {
  category: string;
  description: string;
  amount: number;
  date: string;
}) {
  return requestAsPortal<Pick<PortalExpense, 'id' | 'category' | 'description' | 'amount' | 'date'>>(
    'expenses',
    { method: 'POST', body: JSON.stringify(input) },
  );
}

export async function hasAdminSession() {
  return Boolean((await getAdminToken()) || (await getPortalToken()));
}

export async function loginAdmin(
  email: string,
  password: string,
  captchaToken: string,
): Promise<AdminTwoFactorChallenge | null> {
  const response = await apiFetch(getApiUrl('/admin/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, captchaToken }),
  });
  const session = await readResponse<AdminSession | AdminTwoFactorChallenge>(response);
  if (!('token' in session) && session.requiresTwoFactor) return session;
  if (!('token' in session) || !session.token) {
    throw new Error('The server did not return an admin session token.');
  }
  await saveAdminToken(session.token);
  return null;
}

export async function startAdminTwoFactorEnrollment(
  challengeToken: string,
  flow: AdminLoginFlow,
): Promise<{ emailSent: boolean }> {
  const route = flow === 'portal'
    ? '/v1/auth/2fa/enroll/start'
    : '/admin/2fa/enroll/start';
  const response = await apiFetch(getApiUrl(route), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeToken }),
  });
  return readResponse<{ emailSent: boolean }>(response);
}

export async function sendAdminTwoFactorCode(
  challengeToken: string,
  flow: AdminLoginFlow,
): Promise<{ emailSent: boolean }> {
  const route = flow === 'portal'
    ? '/v1/auth/2fa/send'
    : '/admin/2fa/send';
  const response = await apiFetch(getApiUrl(route), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeToken }),
  });
  return readResponse<{ emailSent: boolean }>(response);
}

export async function completeAdminTwoFactor(
  challengeToken: string,
  code: string,
  flow: AdminLoginFlow,
  enrollment: boolean,
): Promise<{ recoveryCodes?: string[] }> {
  const route = flow === 'portal'
    ? enrollment ? '/v1/auth/2fa/enroll/verify' : '/v1/auth/2fa/verify'
    : enrollment ? '/admin/2fa/enroll/verify' : '/admin/2fa/verify';
  const response = await apiFetch(getApiUrl(route), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeToken, code }),
  });
  const session = await readResponse<PortalSession & { recoveryCodes?: string[] }>(response);
  if (!session.token) throw new Error('The server did not return an authenticated session.');
  if (flow === 'portal') {
    await savePortalToken(session.token);
  } else {
    await saveAdminToken(session.token);
  }
  return { ...(session.recoveryCodes ? { recoveryCodes: session.recoveryCodes } : {}) };
}

export async function requestAdminPasswordReset(email: string): Promise<{ message: string }> {
  const response = await apiFetch(getApiUrl('/admin/password-reset/request'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  return readResponse<{ message: string }>(response);
}

export async function confirmAdminPasswordReset(
  email: string,
  code: string,
  newPassword: string,
): Promise<{ message: string }> {
  const response = await apiFetch(getApiUrl('/admin/password-reset/confirm'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code, newPassword }),
  });
  return readResponse<{ message: string }>(response);
}

async function requestAsAdmin<T>(path: string, init: RequestInit = {}): Promise<T> {
  const adminToken = await getAdminToken();
  const token = adminToken || (await getPortalToken());
  if (!token) throw new Error('Admin login is required.');

  const response = await apiFetch(getApiUrl(path), {
    ...init,
    headers: {
      ...init.headers,
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (response.status === 401) {
    if (adminToken) await removeAdminToken();
    else await removePortalToken();
    throw new Error('Admin session expired. Please log in again.');
  }
  return readResponse<T>(response);
}

export async function logoutAdmin() {
  try {
    if (await getAdminToken()) {
      await requestAsAdmin<void>('/admin/logout', { method: 'POST' });
    }
  } finally {
    await removeAdminToken();
    await removePortalToken();
  }
}

export async function clearAdminLocalSession() {
  await removeAdminToken();
  await removePortalToken();
}

export async function fetchAdminSecurityDashboard() {
  return requestAsAdmin<AdminSecurityDashboard>('/admin/security/dashboard');
}

export async function requestAdminSensitiveCode() {
  return requestAsAdmin<{ emailSent: boolean }>('/admin/security/email-code', {
    method: 'POST',
  });
}

export async function revokeAdminSecuritySession(
  sessionType: AdminSecuritySession['sessionType'],
  sessionId: string,
) {
  return requestAsAdmin<void>(
    `/admin/security/sessions/${sessionType}/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' },
  );
}

export async function revokeAllAdminSecuritySessions(currentPassword: string, code: string) {
  return requestAsAdmin<{ revoked: number }>('/admin/security/sessions/revoke-all', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, code }),
  });
}

export async function updateAdminSecurityEmail(
  email: string,
  currentPassword: string,
  code: string,
) {
  return requestAsAdmin<void>('/admin/security/email', {
    method: 'PATCH',
    body: JSON.stringify({ email, currentPassword, code }),
  });
}

export async function disableAdminTwoFactor(currentPassword: string, code: string) {
  return requestAsAdmin<void>('/admin/security/2fa/disable', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, code }),
  });
}

export async function regenerateAdminRecoveryCodes(
  currentPassword: string,
  code: string,
) {
  return requestAsAdmin<{ recoveryCodes: string[] }>('/admin/security/recovery-codes/regenerate', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, code }),
  });
}

export async function fetchAdminDoctors(
  filters: AdminDoctorFilters,
): Promise<AdminDoctorPage> {
  const query = new URLSearchParams({
    page: String(filters.page),
    search: filters.search,
    specialty: filters.specialty,
  });
  const response = await requestAsAdmin<unknown>(`/admin/doctors?${query.toString()}`);
  if (!isAdminDoctorPage(response)) {
    throw new Error(
      'The backend is out of date. Restart it with `npm --prefix backend run start` and reload the admin page.',
    );
  }
  return response;
}

export async function fetchAdminAppointments(
  filters: AdminAppointmentFilters,
): Promise<AdminAppointmentsPage> {
  const query = new URLSearchParams({
    date: filters.date,
    doctorSearch: filters.doctorSearch,
    doctorId: filters.doctorId,
    status: filters.status,
    doctorPage: String(filters.doctorPage),
    appointmentPage: String(filters.appointmentPage),
    recentPage: String(filters.recentPage),
  });
  let response: unknown;
  try {
    response = await requestAsAdmin<unknown>(`/admin/appointments?${query.toString()}`);
  } catch (requestError) {
    if (requestError instanceof Error && requestError.message === 'Request failed (404).') {
      throw new Error(
        'The running backend does not have the appointments report route. Stop it and restart with `npm --prefix backend run start`, then reload this page.',
      );
    }
    throw requestError;
  }
  if (!isAdminAppointmentsPage(response)) {
    throw new Error(
      'The backend appointment report is out of date. Restart it with `npm --prefix backend run start` and reload the admin page.',
    );
  }
  return response;
}

export async function markAdminAppointmentVisited(id: string): Promise<void> {
  await requestAsAdmin<{ id: string; status: 'visited' }>(
    `/admin/appointments/${encodeURIComponent(id)}/visited`,
    { method: 'PATCH' },
  );
}

export async function fetchAdminSpecialties(): Promise<AdminSpecialty[]> {
  return requestAsAdmin<AdminSpecialty[]>('/admin/specialties');
}

export async function createAdminSpecialty(
  input: AdminSpecialtyInput,
): Promise<AdminSpecialty> {
  return requestAsAdmin<AdminSpecialty>('/admin/specialties', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateAdminSpecialty(
  id: string,
  input: AdminSpecialtyInput,
): Promise<AdminSpecialty> {
  return requestAsAdmin<AdminSpecialty>(`/admin/specialties/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function setAdminSpecialtyActive(id: string, isActive: boolean): Promise<void> {
  await requestAsAdmin<{ id: string; isActive: boolean }>(
    `/admin/specialties/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    },
  );
}

export async function fetchAdminHomeBanners(): Promise<AdminHomeBanner[]> {
  return requestAsAdmin<AdminHomeBanner[]>('/admin/home-banners');
}

export async function createAdminHomeBanner(
  input: AdminHomeBannerInput,
): Promise<AdminHomeBanner> {
  return requestAsAdmin<AdminHomeBanner>('/admin/home-banners', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateAdminHomeBanner(
  id: string,
  input: AdminHomeBannerInput,
): Promise<AdminHomeBanner> {
  return requestAsAdmin<AdminHomeBanner>(`/admin/home-banners/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function setAdminHomeBannerActive(id: string, isActive: boolean): Promise<void> {
  await requestAsAdmin<{ id: string; isActive: boolean }>(
    `/admin/home-banners/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    },
  );
}

export async function deleteAdminHomeBanner(id: string): Promise<void> {
  try {
    await requestAsAdmin<{ id: string }>(`/admin/home-banners/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  } catch (requestError) {
    if (requestError instanceof Error && requestError.message === 'Request failed (404).') {
      throw new Error('Banner delete API is not active. Stop and restart the backend, then try again.');
    }
    throw requestError;
  }
}

export async function createAdminDoctor(input: AdminDoctorInput): Promise<AdminDoctor> {
  return requestAsAdmin<AdminDoctor>('/admin/doctors', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function uploadAdminImage(imageBase64: string): Promise<{ imageUrl: string }> {
  try {
    return await requestAsAdmin<{ imageUrl: string }>('/admin/doctor-photos', {
      method: 'POST',
      body: JSON.stringify({ imageBase64 }),
    });
  } catch (requestError) {
    if (requestError instanceof Error && requestError.message === 'Request failed (404).') {
      throw new Error('Image upload API is not active. Stop and restart the backend, then try again.');
    }
    throw requestError;
  }
}

export async function updateAdminDoctor(
  id: string,
  input: AdminDoctorInput,
): Promise<AdminDoctor> {
  return requestAsAdmin<AdminDoctor>(`/admin/doctors/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function setAdminDoctorActive(id: string, isActive: boolean): Promise<void> {
  await requestAsAdmin<{ id: string; isActive: boolean }>(
    `/admin/doctors/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    },
  );
}

export type DoctorPortalSession = PortalSession & {
  doctor: { id: string; name: string };
};
export type DoctorDashboard = {
  date: string;
  metrics: {
    todayAppointments: number;
    upcomingAppointments: number;
    completedConsultations: number;
    waitingPatients: number;
    cancelledAppointments: number;
  };
  nextAppointment: {
    id: string;
    patientName: string;
    phone: string;
    date: string;
    time: string;
    status: string;
  } | null;
  recentActivity: {
    id: string;
    patientName: string;
    status: string;
    date: string;
    time: string;
  }[];
};
export type DoctorAppointment = {
  id: string;
  patientId: string | null;
  patientName: string;
  phone: string;
  reason: string;
  date: string;
  time: string;
  status: string;
  specialty: string;
  fee: number;
  location: string;
  statusHistory?: {
    fromStatus: string | null;
    toStatus: string;
    reason: string;
    changedAt: string;
    changedBy: string;
  }[];
};
export type DoctorPatient = {
  patientId: string;
  patientCode: string;
  fullName: string;
  phone: string;
  appointmentCount: number;
  visitedCount: number;
  lastAppointmentDate: string;
  lastAppointmentStatus: string;
};
export type DoctorSchedule = {
  weekday: number;
  startTime: string;
  endTime: string;
  breakStart: string | null;
  breakEnd: string | null;
  slotMinutes: number;
  capacity: number;
  isActive: boolean;
};
export type DoctorConsultationInput = {
  symptoms: string;
  diagnosis: string;
  notes: string;
  treatmentPlan: string;
  followUpDate?: string;
  vitals: {
    bloodPressure: string;
    pulse: number | null;
    temperature: number | null;
    weight: number | null;
    heightCm: number | null;
    oxygenSaturation: number | null;
    bmi: number | null;
  };
  amendmentReason?: string;
};
export type DoctorPrescriptionItem = {
  medicationName: string;
  strength: string;
  dosage: string;
  frequency: string;
  duration: string;
  route: string;
  foodInstruction: 'before_food' | 'after_food' | 'with_food' | 'any';
  instructions: string;
};

async function getDoctorToken() {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') return null;
    return window.sessionStorage.getItem(doctorTokenStorageKey);
  }
  return SecureStore.getItemAsync(doctorTokenStorageKey);
}

async function saveDoctorToken(token: string) {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') throw new Error('Doctor login must be completed in a browser tab.');
    window.sessionStorage.setItem(doctorTokenStorageKey, token);
    return;
  }
  await SecureStore.setItemAsync(doctorTokenStorageKey, token);
}

async function removeDoctorToken() {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') window.sessionStorage.removeItem(doctorTokenStorageKey);
    return;
  }
  await SecureStore.deleteItemAsync(doctorTokenStorageKey);
}

async function requestAsDoctor<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getDoctorToken();
  if (!token) throw new Error('Doctor login is required.');
  const response = await apiFetch(getApiUrl(`/v1/doctor/${path.replace(/^\/+/, '')}`), {
    ...init,
    headers: {
      ...init.headers,
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (response.status === 401) {
    await removeDoctorToken();
    throw new Error('Doctor session expired. Please sign in again.');
  }
  return readResponse<T>(response);
}

export async function loginDoctor(identifier: string, password: string): Promise<DoctorPortalSession> {
  const response = await apiFetch(getApiUrl('/v1/doctor/auth/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const session = await readResponse<DoctorPortalSession>(response);
  if (!session.token) throw new Error('The server did not return a doctor session token.');
  await saveDoctorToken(session.token);
  return session;
}

export async function fetchDoctorIdentity() {
  return requestAsDoctor<{
    id: string;
    displayName: string;
    doctorId: string;
    doctorName: string;
    roles: string[];
    permissions: string[];
    mustChangePassword: boolean;
  }>('auth/me');
}

export async function logoutDoctor() {
  try {
    if (await getDoctorToken()) await requestAsDoctor<void>('auth/logout', { method: 'POST' });
  } finally {
    await removeDoctorToken();
  }
}

export async function changeDoctorPassword(currentPassword: string, newPassword: string) {
  return requestAsDoctor<void>('auth/password', {
    method: 'PATCH',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function fetchDoctorDashboard() {
  return requestAsDoctor<DoctorDashboard>('dashboard');
}

export async function fetchDoctorAppointments(filters: {
  date?: string;
  status?: string;
  page?: number;
  pageSize?: number;
} = {}) {
  const query = new URLSearchParams();
  if (filters.date) query.set('date', filters.date);
  if (filters.status) query.set('status', filters.status);
  if (filters.page) query.set('page', String(filters.page));
  if (filters.pageSize) query.set('pageSize', String(filters.pageSize));
  const queryString = query.toString();
  return requestAsDoctor<{ appointments: DoctorAppointment[]; total: number; page: number; pageSize: number }>(
    `appointments${queryString ? `?${queryString}` : ''}`,
  );
}

export async function fetchDoctorAppointment(id: string) {
  return requestAsDoctor<DoctorAppointment & {
    patient: ClinicPatient | null;
    consultation: { id: string; status: string; diagnosis: string; finalizedAt: string | null } | null;
  }>(`appointments/${encodeURIComponent(id)}`);
}

export async function fetchDoctorPatients(filters: { page?: number; pageSize?: number } = {}) {
  const query = new URLSearchParams({
    page: String(filters.page || 1),
    pageSize: String(filters.pageSize || 30),
  });
  return requestAsDoctor<{
    patients: DoctorPatient[];
    total: number;
    page: number;
    pageSize: number;
  }>(`patients?${query.toString()}`);
}

export async function fetchDoctorConsultationForAppointment(appointmentId: string) {
  return requestAsDoctor<{
    id: string;
    symptoms: string;
    diagnosis: string;
    notes: string;
    vitals: DoctorConsultationInput['vitals'];
    treatmentPlan: string;
    followUpDate: string | null;
    status: string;
  } | null>(`appointments/${encodeURIComponent(appointmentId)}/consultations`);
}

export async function updateDoctorAppointmentStatus(id: string, status: 'checked_in' | 'visited' | 'completed') {
  return requestAsDoctor<{ id: string; status: string }>(`appointments/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export async function fetchDoctorPatientRecord(patientId: string) {
  return requestAsDoctor<{
    patient: ClinicPatient;
    allergies: Allergy[];
    medications: PatientMedication[];
    medicalHistory: (MedicalHistory & { updatedBy?: string; updatedAt?: string }) | null;
    medicalHistoryHistory: {
      changeType: 'baseline' | 'created' | 'updated';
      changedAt: string;
      changedBy: string;
      snapshot: unknown;
    }[];
    medicationHistory: {
      medicationId: string;
      changeType: 'created' | 'updated' | 'deactivated' | 'reactivated';
      changedAt: string;
      changedBy: string;
      snapshot: unknown;
    }[];
    visits: {
      id: string;
      date: string;
      time: string;
      status: string;
      reason: string;
      bookedAt: string;
    }[];
    consultationAmendments: {
      consultationId: string;
      reason: string;
      previousSnapshot: Record<string, unknown>;
      newSnapshot: Record<string, unknown>;
      changedAt: string;
      changedBy: string;
    }[];
    previousConsultations: {
      id: string;
      symptoms: string;
      diagnosis: string;
      notes: string;
      treatmentPlan: string;
      vitals: Record<string, unknown> | string | null;
      followUpDate: string | null;
      status: string;
      date: string;
      time: string;
      finalizedAt: string | null;
    }[];
    prescriptions: { id: string; consultationId: string; version: number; status: string; instructions: string; createdAt: string }[];
    medicalReports: {
      id: string;
      source: 'medical_record' | 'lab_report';
      recordType: string;
      title: string;
      summary?: string;
      status?: string;
      createdAt: string;
      hasFile: boolean;
    }[];
  }>(`patients/${encodeURIComponent(patientId)}/records`);
}

export async function fetchDoctorSchedule() {
  return requestAsDoctor<DoctorSchedule[]>('schedules');
}

export async function saveDoctorSchedule(schedules: DoctorSchedule[]) {
  return requestAsDoctor<{ schedules: DoctorSchedule[] }>('schedules', {
    method: 'PUT',
    body: JSON.stringify({ schedules }),
  });
}

export async function fetchDoctorLeaves() {
  return requestAsDoctor<{ id: string; startDate: string; endDate: string; reason: string; status: string }[]>('leaves');
}

export async function requestDoctorLeave(input: { startDate: string; endDate: string; reason: string }) {
  return requestAsDoctor<{ id: string; status: string }>('leaves', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function fetchDoctorFollowUps() {
  return requestAsDoctor<{ id: string; patientId: string; patientName: string; followUpDate: string; instructions: string; status: string }[]>('follow-ups');
}

export async function saveDoctorConsultation(appointmentId: string, input: DoctorConsultationInput) {
  return requestAsDoctor<{ id: string; status: string }>(`appointments/${encodeURIComponent(appointmentId)}/consultations`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateDoctorConsultation(id: string, input: DoctorConsultationInput) {
  return requestAsDoctor<{ id: string; status: string }>(`consultations/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function finalizeDoctorConsultation(id: string) {
  return requestAsDoctor<{ id: string; status: string }>(`consultations/${encodeURIComponent(id)}/finalize`, { method: 'POST' });
}

export async function fetchDoctorPrescriptions(consultationId: string) {
  return requestAsDoctor<{
    id: string;
    version: number;
    status: string;
    instructions: string;
    items: DoctorPrescriptionItem[];
  }[]>(`consultations/${encodeURIComponent(consultationId)}/prescriptions`);
}

export async function createDoctorPrescription(consultationId: string, input: { instructions: string; items: DoctorPrescriptionItem[] }) {
  return requestAsDoctor<{ id: string; version: number; status: string }>(`consultations/${encodeURIComponent(consultationId)}/prescriptions`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function amendDoctorPrescription(
  prescriptionId: string,
  input: { instructions: string; reason: string; items: DoctorPrescriptionItem[] },
) {
  return requestAsDoctor<{ id: string; version: number; status: string }>(
    `prescriptions/${encodeURIComponent(prescriptionId)}`,
    { method: 'PUT', body: JSON.stringify(input) },
  );
}

async function openDoctorPrivateFile(path: string, unavailableMessage: string) {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    throw new Error(unavailableMessage);
  }
  const popup = window.open('about:blank', '_blank');
  if (!popup) throw new Error('Allow pop-ups to open the requested file.');
  try {
    const token = await getDoctorToken();
    if (!token) throw new Error('Doctor login is required.');
    const response = await apiFetch(getApiUrl(`/v1/doctor/${path.replace(/^\/+/, '')}`), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      popup.close();
      if (response.status === 401) await removeDoctorToken();
      await readResponse<void>(response);
      return;
    }
    const fileUrl = URL.createObjectURL(await response.blob());
    popup.location.href = fileUrl;
    setTimeout(() => URL.revokeObjectURL(fileUrl), 5 * 60 * 1000);
  } catch (error) {
    popup.close();
    throw error;
  }
}

export async function openDoctorPrescriptionPdf(prescriptionId: string) {
  return openDoctorPrivateFile(
    `prescriptions/${encodeURIComponent(prescriptionId)}/pdf`,
    'Prescription PDF preview is currently available in the web portal only.',
  );
}

export async function openDoctorMedicalReportFile(patientId: string, reportId: string) {
  return openDoctorPrivateFile(
    `patients/${encodeURIComponent(patientId)}/records/${encodeURIComponent(reportId)}/file`,
    'Medical report download is currently available in the web portal only.',
  );
}

export async function createDoctorFollowUp(consultationId: string, input: { followUpDate: string; instructions: string }) {
  return requestAsDoctor<{ id: string; status: string }>(`consultations/${encodeURIComponent(consultationId)}/follow-ups`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
