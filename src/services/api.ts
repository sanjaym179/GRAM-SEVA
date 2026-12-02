import type {
  AdminAuditLogItem,
  AdminSystemConfigResponse,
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
  ProviderConfigStatus,
  ReverseGeocodeResult,
  SystemHealthResponse,
  TrackingStatus,
  VerificationSummary,
} from '../types/complaint';

export const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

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

export async function fetchNotificationConfigStatus(): Promise<ProviderConfigStatus> {
  const res = await fetch('/api/notifications/config-status');
  return parseJsonResponse<ProviderConfigStatus>(res);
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
  citizenToken?: string | null
): Promise<{
  message: string;
  complaintId: string;
  citizenCode: string;
  status: ComplaintStatus;
  createdAt: string;
  imagePath: string | null;
  locationData?: ComplaintLocationData;
  googleMapsLinks?: GoogleMapsLinks;
  verification?: VerificationSummary;
}> {
  const headers: Record<string, string> = {};
  if (citizenToken) {
    headers.Authorization = `Bearer ${citizenToken}`;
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
    type?: string;
    deliveryStatus?: string;
    complaintId?: string;
    dateFrom?: string;
    dateTo?: string;
  }
): Promise<{
  notifications: NotificationRecord[];
  unreadAdminCount: number;
  configStatus: ProviderConfigStatus;
}> {
  const params = new URLSearchParams();
  if (filters?.channel && filters.channel !== 'ALL') params.set('channel', filters.channel);
  if (filters?.type && filters.type !== 'ALL') params.set('type', filters.type);
  if (filters?.deliveryStatus && filters.deliveryStatus !== 'ALL')
    params.set('deliveryStatus', filters.deliveryStatus);
  if (filters?.complaintId) params.set('complaintId', filters.complaintId);
  if (filters?.dateFrom) params.set('dateFrom', filters.dateFrom);
  if (filters?.dateTo) params.set('dateTo', filters.dateTo);
  const query = params.toString();
  const res = await fetch(`/api/admin/notifications${query ? `?${query}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function retryAdminNotification(
  token: string,
  notificationId: number
): Promise<{
  notificationId: number;
  deliveryStatus: string;
  provider: string;
  providerResponse: string;
  retryCount: number;
}> {
  const res = await fetch(`/api/admin/notifications/${notificationId}/retry`, {
    method: 'POST',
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

export async function fetchAdminAuditLogs(
  token: string
): Promise<{ logs: AdminAuditLogItem[] }> {
  const res = await fetch('/api/admin/audit-logs', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function fetchSystemHealth(): Promise<SystemHealthResponse> {
  const res = await fetch('/api/health');
  return parseJsonResponse(res);
}

export async function fetchAdminSystemConfig(
  token: string
): Promise<AdminSystemConfigResponse> {
  const res = await fetch('/api/admin/system-config', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonResponse(res);
}

export async function testAdminGeocoding(
  token: string,
  payload?: { lat?: number; lon?: number }
): Promise<{
  success: boolean;
  provider: string;
  detail: string;
  sample?: ReverseGeocodeResult;
}> {
  const res = await fetch('/api/admin/system-config/test-geocoding', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload || {}),
  });
  return parseJsonResponse(res);
}

export async function testAdminSms(
  token: string,
  mobileNumber: string
): Promise<{ success: boolean; status: string; provider: string; detail: string }> {
  const res = await fetch('/api/admin/system-config/test-sms', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ mobileNumber }),
  });
  return parseJsonResponse(res);
}

export async function testAdminEmail(
  token: string,
  email: string
): Promise<{ success: boolean; status: string; provider: string; detail: string }> {
  const res = await fetch('/api/admin/system-config/test-email', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ email }),
  });
  return parseJsonResponse(res);
}

export async function uploadAdminApk(
  token: string,
  apkFile: File
): Promise<{
  message: string;
  androidApk: AdminSystemConfigResponse['androidApk'];
}> {
  const formData = new FormData();
  formData.append('apk', apkFile);
  const res = await fetch('/api/admin/app/apk', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  return parseJsonResponse(res);
}
