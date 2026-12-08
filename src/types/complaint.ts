export const COMPLAINT_CATEGORIES = [
  'Road Problems',
  'Drainage Problems',
  'Water Supply',
  'Street Lights',
  'Waste Management',
  'Sanitation',
  'Electricity',
  'Public Safety',
  'Environmental Issues',
  'Other',
] as const;

export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number];

export const COMPLAINT_PRIORITIES = ['Low', 'Medium', 'High', 'Critical'] as const;
export type ComplaintPriority = (typeof COMPLAINT_PRIORITIES)[number];

export const COMPLAINT_STATUSES = [
  'Submitted',
  'Under Review',
  'Assigned',
  'In Progress',
  'Resolved',
  'Rejected',
] as const;

export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];

export const DEPARTMENTS = [
  'Public Works Department (PWD)',
  'Rural Water Supply & Sanitation',
  'Village Electricity Board',
  'Sanitation & Solid Waste Cell',
  'Panchayat Safety & Vigilance',
  'Environment & Forestry Desk',
  'General Panchayat Administration',
] as const;

export type LocationSource = 'GPS' | 'MANUAL' | 'LIVE_TRACKING' | 'NONE';

export type TrackingStatus = 'ACTIVE' | 'PAUSED' | 'STOPPED' | 'EXPIRED';
export type ConsentStatus = 'GRANTED' | 'PAUSED' | 'REVOKED';

export interface GoogleMapsLinks {
  viewUrl: string | null;
  directionsUrl: string | null;
  liveViewUrl: string | null;
  liveDirectionsUrl: string | null;
}

export type RiskLevel = 'Low Risk' | 'Medium Risk' | 'High Risk' | 'Critical Risk';

export interface ComplaintLocationData {
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  source: LocationSource;
}

export interface ReverseGeocodeResult {
  latitude: number;
  longitude: number;
  street?: string;
  villageName: string;
  panchayatName?: string;
  taluk?: string;
  district: string;
  state: string;
  pincode: string;
  country?: string;
  addressLine: string;
  displayName: string;
  placeId?: string;
  provider: string;
}

export interface VerificationSummary {
  citizenCode: string;
  mobileVerificationStatus: 'VERIFIED' | 'UNVERIFIED' | string;
  gpsVerificationStatus: 'VERIFIED' | 'MANUAL_PIN' | 'NO_GPS' | 'SUSPICIOUS_GPS' | string;
  duplicateDetectionStatus: 'CLEAR' | 'POSSIBLE_DUPLICATE' | 'LINKED_DUPLICATE' | 'MERGED_DUPLICATE' | string;
  riskScore: number;
  riskLevel: RiskLevel | string;
  reasons: string[];
  adminReviewStatus: string;
  citizenAppealNote?: string | null;
  appealedAt?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
}

export interface DuplicateLinkItem {
  linkId: number;
  sourceComplaintId: string;
  targetComplaintId: string;
  similarityScore: number;
  matchReasons: string[];
  linkType: 'DETECTED' | 'LINKED' | 'MERGED' | string;
  createdBy: string;
  createdAt: string;
  targetTitle: string | null;
  targetStatus: string | null;
  targetVillage: string | null;
}

export interface ComplaintNotificationStatuses {
  emailStatus: string;
  emailProvider: string;
  emailDeliveredAt: string | null;
  smsStatus: string;
  smsProvider: string;
  smsDeliveredAt: string | null;
  whatsappStatus?: string;
  whatsappProvider?: string;
  whatsappDeliveredAt?: string | null;
}

export interface ComplaintSummary {
  complaintId: string;
  citizenCode?: string | null;
  title: string;
  description: string;
  category: ComplaintCategory;
  priority: ComplaintPriority;
  location: string;
  street?: string | null;
  villageName: string;
  wardNumber?: string | null;
  panchayat?: string | null;
  taluk?: string | null;
  latitude: number | null;
  longitude: number | null;
  deviceLatitude?: number | null;
  deviceLongitude?: number | null;
  liveLatitude?: number | null;
  liveLongitude?: number | null;
  liveAccuracy?: number | null;
  trackingEnabled?: boolean;
  trackingStatus?: TrackingStatus | string;
  consentStatus?: ConsentStatus | string;
  trackingExpiresAt?: string | null;
  locationVerified?: boolean;
  lastLocationUpdatedAt?: string | null;
  locationAccuracy: number | null;
  locationSource: LocationSource;
  district: string | null;
  state: string | null;
  pincode: string | null;
  country?: string | null;
  googleMapsLinks?: GoogleMapsLinks;
  locationData?: ComplaintLocationData;
  imagePath: string | null;
  mergedIntoId?: string | null;
  assignedDepartment: string | null;
  assignedOfficer: string | null;
  status: ComplaintStatus;
  createdAt: string;
  updatedAt: string;
  citizenName: string;
  citizenEmail?: string;
  citizenMobile?: string;
  citizenMobileMasked?: string;
  latestRemarks?: string | null;
  verification?: VerificationSummary;
  duplicateLinks?: DuplicateLinkItem[];
  notificationStatuses?: ComplaintNotificationStatuses;
}

export interface ComplaintHistoryItem {
  historyId: number;
  previousStatus: ComplaintStatus | null;
  newStatus: ComplaintStatus;
  adminRemarks: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface VillageComplaintCount {
  villageName: string;
  count: number;
  gpsCount: number;
}

export interface LocationAnalytics {
  totalComplaints: number;
  gpsTaggedCount: number;
  gpsEnabledComplaints?: number;
  withoutGpsCount: number;
  pendingCount: number;
  inProgressCount: number;
  resolvedCount: number;
  currentlySharingCount?: number;
  gpsPermissionDeniedCount?: number;
  gpsVerificationSuccessCount?: number;
  manualPinCount?: number;
  activeTrackingSessionsCount?: number;
  resolvedGpsComplaintsCount?: number;
  villageCounts: VillageComplaintCount[];
  districts: string[];
}

export interface DashboardStats {
  totalReports: number;
  resolvedIssues: number;
  inProgressIssues: number;
  pendingIssues: number;
  rejectedIssues: number;
  gpsVerifiedComplaints?: number;
  gpsEnabledComplaints?: number;
  currentlySharingCount?: number;
  gpsPermissionDeniedCount?: number;
  gpsVerificationSuccessCount?: number;
  manualPinCount?: number;
  activeTrackingSessionsCount?: number;
  resolvedGpsComplaintsCount?: number;
  pendingVerificationCount?: number;
  suspiciousComplaintsCount?: number;
  duplicateComplaintsCount?: number;
  avgResolutionHours: number;
  avgResolutionDisplay: string;
  categoryBreakdown: Array<{ category: string; count: number }>;
  statusBreakdown: Array<{ status: string; count: number }>;
  genuineVsFlagged?: Array<{ label: string; count: number }>;
  villageBreakdown?: Array<{ villageName: string; count: number }>;
  gpsVerificationBreakdown?: Array<{ label: string; count: number }>;
  riskDistribution?: Array<{ riskLevel: string; count: number }>;
  monthlyTrends?: Array<{ month: string; total: number; resolved: number; flagged: number }>;
  villages: string[];
}

export interface AdminUser {
  userId: number;
  fullName: string;
  email: string;
  role: 'ADMIN';
}

export interface CitizenProfile {
  userId: number;
  citizenCode: string;
  fullName: string;
  email: string;
  mobileNumber: string;
  mobileNumberMasked: string;
  mobileVerified: boolean;
}

export interface NotificationRecord {
  notificationId: number;
  citizenCode?: string | null;
  complaintId?: string | null;
  recipientRole?: string;
  notificationType: string;
  channel: 'IN_APP' | 'SMS' | 'EMAIL' | 'WHATSAPP' | string;
  recipient?: string;
  subject?: string | null;
  message: string;
  deliveryStatus: 'DELIVERED' | 'SENT' | 'FAILED' | 'PENDING_CONFIG' | 'RETRY_PENDING' | string;
  provider?: string;
  providerResponse?: string | null;
  retryCount?: number;
  createdAt: string;
  deliveredAt?: string | null;
  readStatus: boolean;
}

export type OtpProviderHealthState = 'CONFIGURED' | 'NOT_CONFIGURED' | 'CONNECTION_FAILED';

export interface ChannelHealthSummary {
  status: OtpProviderHealthState;
  provider: string;
  detail: string;
  missingEnvVars: string[];
  checkedAt: string;
  meta?: Record<string, string | number | boolean | null>;
}

export interface ProviderFieldMeta {
  key: string;
  isSecret: boolean;
  configured: boolean;
  source: 'env' | 'db' | 'none';
  maskedHint: string;
  updatedAt: string | null;
}

export interface AdminOtpConfigResponse {
  email: {
    health: ChannelHealthSummary;
    fields: ProviderFieldMeta[];
  };
  whatsapp: {
    health: ChannelHealthSummary;
    fields: ProviderFieldMeta[];
  };
  sms: {
    configured: boolean;
    provider: string;
  };
  webhookPath: string;
}

