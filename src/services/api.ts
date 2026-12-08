import type {
  AdminOtpConfigResponse,
  AdminUser,
  CitizenProfile,
  ComplaintHistoryItem,
  ComplaintLocationData,
  ComplaintStatus,
  ComplaintSummary,
  ConsentStatus,
  DashboardStats,
  GoogleMapsLinks,
  LocationAnalytics,
  NotificationRecord,
  ReverseGeocodeResult,
  TrackingStatus,
  VerificationSummary,
} from '../types/complaint';

export function normalizePublicGoogleMapsKey(raw: unknown): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length < 15) return '';
  const upper = trimmed.toUpperCase();
  if (
    upper.includes('YOUR_') ||
    upper.includes('MY_') ||
    upper.includes('PLACEHOLDER') ||
    upper === 'UNDEFINED' ||
    upper === 'NULL'
  ) {
    return '';
  }
  return trimmed;
}

export const GOOGLE_MAPS_API_KEY = normalizePublicGoogleMapsKey(
  import.meta.env.VITE_GOOGLE_MAPS_API_KEY
);

export async function fetchClientMapsConfig(): Promise<{ apiKey: string }> {
  try {
    const res = await fetch('/api/maps/config');
    if (!res.ok) return { apiKey: '' };
    const data = (await res.json()) as { apiKey?: string };
    return { apiKey: normalizePublicGoogleMapsKey(data.apiKey) };
  } catch {
    return { apiKey: '' };
  }
}

export function buildGoogleMapsViewUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

export function buildGoogleMapsDirectionsUrl(
  destLat: number,
  destLng: number,
  options?: {
    travelMode?: 'driving' | 'walking' | 'bicycling';
    originLat?: number | null;
    originLng?: number | null;
  }
): string {
  const params = new URLSearchParams({
    api: '1',
    destination: `${destLat},${destLng}`,
    travelmode: options?.travelMode || 'driving',
  });
  if (
    options?.originLat !== null &&
    options?.originLat !== undefined &&
    options?.originLng !== null &&
    options?.originLng !== undefined
  ) {
    params.set('origin', `${options.originLat},${options.originLng}`);
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function buildCoordinatesText(lat: number, lng: number): string {
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

export function triggerQuotaExceededBanner(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

export function notifyIfQuotaExceeded(response: Response, payload: unknown): void {
  const data = (payload || {}) as { quotaExceeded?: boolean; error?: string; message?: string };
  const text = `${data.error || ''} ${data.message || ''}`.toUpperCase();
  if (
    response.status === 429 ||
    data.quotaExceeded === true ||
    text.includes('RESOURCE_EXHAUSTED') ||
    text.includes('OVER_QUERY_LIMIT')
  ) {
    triggerQuotaExceededBanner();
  }
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  notifyIfQuotaExceeded(response, data);
  if (!response.ok) {
    const message =
      (data as { error?: string }).error || `Request failed with status ${response.status}`;
    const err = new Error(message) as Error & { fieldErrors?: Record<string, string>; status?: number };
    err.fieldErrors = (data as { fieldErrors?: Record<string, string> }).fieldErrors;
    err.status = response.status;
    throw err;
  }
  return data as T;
}

export async function reverseGeocode(
  latitude: number,
  longitude: number,
  lang = 'en'
): Promise<ReverseGeocodeResult> {
  const params = new URLSearchParams({
    lat: String(latitude),
    lon: String(longitude),
    lang,
  });
  const res = await fetch(`/api/geocode/reverse?${params.toString()}`);
  return parseJsonResponse<ReverseGeocodeResult>(res);
}

export async function searchGeocode(
  query: string,
  lang = 'en'
): Promise<{ results: ReverseGeocodeResult[] }> {
  const params = new URLSearchParams({
    q: query.trim(),
    lang,
  });
  const res = await fetch(`/api/geocode/search?${params.toString()}`);
  return parseJsonResponse<{ results: ReverseGeocodeResult[] }>(res);
}

export async function logGpsPermissionEvent(
  status: 'denied' | 'timeout' | 'unavailable' | 'granted',
  context: 'COMPLAINT_FORM' | 'TRACK_PAGE' | 'ADMIN_PANEL' = 'COMPLAINT_FORM'
): Promise<void> {
  try {
    await fetch('/api/gps/permission-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, context }),
    });
  } catch {
    // Non-blocking telemetry
  }
}

export async function fetchStats(): Promise<DashboardStats> {
  const res = await fetch('/api/stats');
  return parseJsonResponse<DashboardStats>(res);
}

export async function requestCitizenOtp(payload: {
  mobileNumber: string;
  email?: string;
  fullName?: string;
}): Promise<{
  otpId: number;
  deliveryStatus: string;
  provider: string;
  smsConfigured: boolean;
  expiresAt: string;
  message: string;
  requiredEnvVars?: string[];
}> {
  const res = await fetch('/api/citizen/otp/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function verifyCitizenOtp(payload: {
  mobileNumber: string;
  otp: string;
  fullName?: string;
  email?: string;
}): Promise<{
  message: string;
  token: string;
  citizen: CitizenProfile;
}> {
  const res = await fetch('/api/citizen/otp/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export interface DualOtpSendResponse {
  otpId: number;
  otpSent: boolean;
  deliveryStatus: string;
  provider: string;
  emailConfigured?: boolean;
  whatsappConfigured?: boolean;
  verificationToken: string;
  expiresAt: string;
  cooldownSeconds: number;
  message: string;
  missingEnvVars?: string[];
  requiredEnvVars?: string[];
}

export interface DualOtpVerifyResponse {
  verified: boolean;
  email?: string;
  emailVerifiedAt?: string;
  mobileNumber?: string;
  mobileNumberMasked?: string;
  mobileVerifiedAt?: string;
  verificationToken: string;
  token?: string;
  citizen?: CitizenProfile;
  message: string;
  session: {
    emailVerified: boolean;
    whatsappVerified: boolean;
    emailVerifiedAt: string | null;
    mobileVerifiedAt: string | null;
  };
}

export async function sendEmailOtp(payload: {
  email: string;
  verificationToken?: string | null;
}): Promise<DualOtpSendResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (payload.verificationToken) {
    headers['x-verification-token'] = payload.verificationToken;
  }
  const res = await fetch('/api/auth/email/send-otp', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      email: payload.email,
      verificationToken: payload.verificationToken || undefined,
    }),
  });
  return parseJsonResponse<DualOtpSendResponse>(res);
}

export async function verifyEmailOtp(payload: {
  email: string;
  otp: string;
  verificationToken: string;
}): Promise<DualOtpVerifyResponse> {
  const res = await fetch('/api/auth/email/verify-otp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-verification-token': payload.verificationToken,
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<DualOtpVerifyResponse>(res);
}

export async function sendWhatsAppOtp(payload: {
  mobileNumber: string;
  email?: string;
  verificationToken?: string | null;
}): Promise<DualOtpSendResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (payload.verificationToken) {
    headers['x-verification-token'] = payload.verificationToken;
  }
  const res = await fetch('/api/auth/whatsapp/send-otp', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      mobileNumber: payload.mobileNumber,
      email: payload.email,
      verificationToken: payload.verificationToken || undefined,
    }),
  });
  return parseJsonResponse<DualOtpSendResponse>(res);
}

export async function verifyWhatsAppOtp(payload: {
  mobileNumber: string;
  otp: string;
  fullName?: string;
  email?: string;
  verificationToken: string;
}): Promise<DualOtpVerifyResponse> {
  const res = await fetch('/api/auth/whatsapp/verify-otp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-verification-token': payload.verificationToken,
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<DualOtpVerifyResponse>(res);
}

export async function fetchCitizenNotifications(options: {
  citizenToken?: string | null;
  complaintId?: string;
}): Promise<{ notifications: NotificationRecord[]; unreadCount: number }> {
  const params = new URLSearchParams();
  if (options.complaintId) params.set('complaintId', options.complaintId);
  const headers: Record<string, string> = {};
  if (options.citizenToken) {
    headers.Authorization = `Bearer ${options.citizenToken}`;
  }
  const query = params.toString();
  const res = await fetch(`/api/citizen/notifications${query ? `?${query}` : ''}`, { headers });
  return parseJsonResponse(res);
}

export async function markCitizenNotificationRead(
  notificationId: number,
  options: { citizenToken?: string | null; complaintId?: string }
): Promise<{ success: boolean }> {
  const params = new URLSearchParams();
  if (options.complaintId) params.set('complaintId', options.complaintId);
  const headers: Record<string, string> = {};
  if (options.citizenToken) {
    headers.Authorization = `Bearer ${options.citizenToken}`;
  }
  const query = params.toString();
  const res = await fetch(
    `/api/citizen/notifications/${notificationId}/read${query ? `?${query}` : ''}`,
    { method: 'PATCH', headers }
  );
  return parseJsonResponse(res);
}

export async function fetchRecentComplaints(): Promise<ComplaintSummary[]> {
  const res = await fetch('/api/complaints/recent');
  const data = await parseJsonResponse<{ complaints: ComplaintSummary[] }>(res);
  return data.complaints;
}

export async function trackComplaint(complaintId: string): Promise<{
  complaint: ComplaintSummary;
  history: ComplaintHistoryItem[];
}> {
  const res = await fetch(`/api/complaints/track/${encodeURIComponent(complaintId.trim())}`);
  return parseJsonResponse<{ complaint: ComplaintSummary; history: ComplaintHistoryItem[] }>(res);
}

export async function submitComplaintAppeal(
  complaintId: string,
  payload: {
    appealNote: string;
    contactVerify?: string;
    villageName?: string;
    location?: string;
    latitude?: number | null;
    longitude?: number | null;
  },
  citizenToken?: string | null
): Promise<{ message: string; complaintId: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (citizenToken) {
    headers.Authorization = `Bearer ${citizenToken}`;
  }
  const res = await fetch(`/api/complaints/${encodeURIComponent(complaintId.trim())}/appeal`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function updateCitizenLiveLocation(
  complaintId: string,
  payload: {
    trackingEnabled: boolean;
    trackingStatus?: TrackingStatus;
    consentGranted?: boolean;
    sessionDurationMinutes?: number;
    latitude?: number | null;
    longitude?: number | null;
    accuracy?: number | null;
    timestamp?: string;
    address?: string;
    village?: string;
    panchayat?: string;
    taluk?: string;
    district?: string;
    state?: string;
    pincode?: string;
    country?: string;
    contactVerify?: string;
  },
  citizenToken?: string | null
): Promise<{
  message: string;
  complaintId: string;
  trackingEnabled: boolean;
  trackingStatus: TrackingStatus;
  consentStatus: ConsentStatus;
  trackingExpiresAt: string | null;
  liveLatitude: number | null;
  liveLongitude: number | null;
  liveAccuracy: number | null;
  lastLocationUpdatedAt: string;
}> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (citizenToken) {
    headers.Authorization = `Bearer ${citizenToken}`;
  }
  const res = await fetch(
    `/api/complaints/${encodeURIComponent(complaintId.trim())}/live-location`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify(payload),
    }
  );
  return parseJsonResponse(res);
}

export async function submitComplaint(
  formData: FormData,
  citizenToken?: string | null,
  verificationToken?: string | null
): Promise<{
  message: string;
  complaintId: string;
  citizenCode: string;
  status: ComplaintStatus;
  createdAt: string;
  submittedAt?: string;
  emailVerified?: boolean;
  whatsappVerified?: boolean;
  imagePath: string | null;
  locationData?: ComplaintLocationData;
  googleMapsLinks?: GoogleMapsLinks;
  verification?: VerificationSummary;
}> {
  const headers: Record<string, string> = {};
  if (citizenToken) {
    headers.Authorization = `Bearer ${citizenToken}`;
  }
  if (verificationToken) {
    headers['x-verification-token'] = verificationToken;
    if (!formData.has('verificationToken')) {
      formData.append('verificationToken', verificationToken);
    }
  }
  const res = await fetch('/api/complaints', {
    method: 'POST',
    headers,
    body: formData,
  });
  return parseJsonResponse(res);
}

export async function fetchAdminAuthStatus(): Promise<{
  setupRequired: boolean;
  envConfigured: boolean;
  adminEmailHint?: string;
}> {
  const res = await fetch('/api/admin/auth-status');
  return parseJsonResponse(res);
}

export async function setupAdminAccount(payload: {
  fullName: string;
  email: string;
  password: string;
  mobileNumber?: string;
}): Promise<{ token: string; admin: AdminUser }> {
  const res = await fetch('/api/admin/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function loginAdmin(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; admin: AdminUser }> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export interface AdminComplaintFilters {
  search?: string;
  category?: string;
  priority?: string;
  village?: string;
  district?: string;
  status?: string;
  riskLevel?: string;
  dateFrom?: string;
  dateTo?: string;
  gpsFilter?: string;
}

function buildFilterParams(filters: AdminComplaintFilters): string {
  const params = new URLSearchParams();
  if (filters.search) params.set('search', filters.search);
  if (filters.category && filters.category !== 'ALL') params.set('category', filters.category);
  if (filters.priority && filters.priority !== 'ALL') params.set('priority', filters.priority);
  if (filters.village && filters.village !== 'ALL') params.set('village', filters.village);
  if (filters.district && filters.district !== 'ALL') params.set('district', filters.district);
  if (filters.status && filters.status !== 'ALL') params.set('status', filters.status);
  if (filters.riskLevel && filters.riskLevel !== 'ALL') params.set('riskLevel', filters.riskLevel);
  if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
  if (filters.dateTo) params.set('dateTo', filters.dateTo);
  if (filters.gpsFilter && filters.gpsFilter !== 'ALL') params.set('gpsFilter', filters.gpsFilter);
  return params.toString();
}

export async function fetchAdminComplaints(
  token: string,
  filters: AdminComplaintFilters
): Promise<{
  complaints: ComplaintSummary[];
  stats: DashboardStats;
  locationAnalytics: LocationAnalytics;
}> {
  const query = buildFilterParams(filters);
  const res = await fetch(`/api/admin/complaints${query ? `?${query}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function fetchAdminLocations(
  token: string,
  filters: AdminComplaintFilters
): Promise<{
  locations: ComplaintSummary[];
  analytics: LocationAnalytics;
}> {
  const query = buildFilterParams(filters);
  const res = await fetch(`/api/admin/complaints/locations${query ? `?${query}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function fetchAdminComplaintDetail(
  token: string,
  complaintId: string
): Promise<{ complaint: ComplaintSummary; history: ComplaintHistoryItem[] }> {
  const res = await fetch(`/api/admin/complaints/${encodeURIComponent(complaintId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function updateAdminComplaint(
  token: string,
  complaintId: string,
  payload: {
    status: ComplaintStatus;
    assignedDepartment: string;
    assignedOfficer?: string;
    adminRemarks: string;
  }
): Promise<{
  message: string;
  complaintId: string;
  status: ComplaintStatus;
  complaint?: ComplaintSummary | null;
}> {
  const res = await fetch(`/api/admin/complaints/${encodeURIComponent(complaintId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function deleteAdminComplaint(
  token: string,
  complaintId: string
): Promise<{ message: string; complaintId: string }> {
  const res = await fetch(`/api/admin/complaints/${encodeURIComponent(complaintId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function updateAdminAccount(
  token: string,
  payload: {
    fullName: string;
    email: string;
    newPassword?: string;
  }
): Promise<{ message: string; token: string; admin: AdminUser }> {
  const res = await fetch('/api/admin/account', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function fetchAdminVerifications(
  token: string,
  filters?: { riskLevel?: string; reviewStatus?: string }
): Promise<{ verifications: ComplaintSummary[] }> {
  const params = new URLSearchParams();
  if (filters?.riskLevel && filters.riskLevel !== 'ALL') params.set('riskLevel', filters.riskLevel);
  if (filters?.reviewStatus && filters.reviewStatus !== 'ALL') params.set('reviewStatus', filters.reviewStatus);
  const query = params.toString();
  const res = await fetch(`/api/admin/verifications${query ? `?${query}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function submitAdminVerificationDecision(
  token: string,
  complaintId: string,
  payload: {
    decision: 'APPROVED' | 'ADDITIONAL_VERIFICATION' | 'FLAGGED_FOR_REVIEW' | 'REJECT_SPAM';
    remarks?: string;
  }
): Promise<{ message: string; complaint: ComplaintSummary | null }> {
  const res = await fetch(`/api/admin/verifications/${encodeURIComponent(complaintId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function mergeDuplicateComplaint(
  token: string,
  complaintId: string,
  payload: { targetComplaintId: string; action: 'MERGE' | 'LINK' }
): Promise<{ message: string; complaint: ComplaintSummary | null }> {
  const res = await fetch(`/api/admin/complaints/${encodeURIComponent(complaintId)}/merge`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function fetchAdminNotifications(
  token: string,
  filters?: {
    channel?: string;
  }
): Promise<{
  notifications: NotificationRecord[];
  unreadAdminCount: number;
}> {
  const params = new URLSearchParams();
  if (filters?.channel && filters.channel !== 'ALL') params.set('channel', filters.channel);
  const query = params.toString();
  const res = await fetch(`/api/admin/notifications${query ? `?${query}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function markAdminNotificationRead(
  token: string,
  notificationId: number | 'all'
): Promise<{ success: boolean }> {
  const res = await fetch(`/api/admin/notifications/${notificationId}/read`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function fetchAdminOtpConfig(
  token: string,
  verifyLive = false
): Promise<AdminOtpConfigResponse> {
  const res = await fetch(`/api/admin/otp-config${verifyLive ? '?verify=1' : ''}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function saveAdminOtpConfig(
  token: string,
  updates: Record<string, string | null>
): Promise<{
  message: string;
  updatedKeys: string[];
  clearedKeys: string[];
  config: AdminOtpConfigResponse;
}> {
  const res = await fetch('/api/admin/otp-config', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(updates),
  });
  return parseJsonResponse(res);
}

export async function verifyAdminOtpConfig(token: string): Promise<AdminOtpConfigResponse> {
  const res = await fetch('/api/admin/otp-config/verify', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function sendAdminTestEmail(
  token: string,
  email: string
): Promise<{
  success: boolean;
  deliveryStatus: string;
  provider: string;
  detail: string;
  message: string;
}> {
  const res = await fetch('/api/admin/otp-config/test-email', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ email }),
  });
  return parseJsonResponse(res);
}

export async function sendAdminTestWhatsApp(
  token: string,
  mobileNumber: string
): Promise<{
  success: boolean;
  deliveryStatus: string;
  provider: string;
  detail: string;
  message: string;
}> {
  const res = await fetch('/api/admin/otp-config/test-whatsapp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ mobileNumber }),
  });
  return parseJsonResponse(res);
}

export async function fetchAdminNotificationLogs(
  token: string,
  filters?: { channel?: string; status?: string; search?: string }
): Promise<{ logs: NotificationRecord[] }> {
  const params = new URLSearchParams();
  if (filters?.channel && filters.channel !== 'ALL') params.set('channel', filters.channel);
  if (filters?.status && filters.status !== 'ALL') params.set('status', filters.status);
  if (filters?.search?.trim()) params.set('search', filters.search.trim());
  const query = params.toString();
  const res = await fetch(`/api/admin/notification-logs${query ? `?${query}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

