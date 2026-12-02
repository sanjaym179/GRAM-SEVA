import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import {
  type AuthenticatedRequest,
  generateOtpCode,
  hashOtp,
  hashPassword,
  maskMobileNumber,
  normalizeMobileNumber,
  optionalCitizen,
  requireAdmin,
  safeCompareStrings,
  signAdminToken,
  signCitizenToken,
  verifyOtpHash,
  verifyPassword,
} from './auth.ts';
import {
  APK_FILENAME,
  DOWNLOADS_DIR,
  getApkMetadata,
  getValidatedExternalApkUrl,
} from './apkConfig.ts';
import {
  db,
  DB_PATH,
  DEPARTMENTS,
  VALID_CATEGORIES,
  VALID_LOCATION_SOURCES,
  VALID_PRIORITIES,
  VALID_STATUSES,
} from './db.ts';
import {
  createAndDispatchNotification,
  dispatchComplaintLifecycleNotifications,
  dispatchEmailViaProvider,
  dispatchSmsViaProvider,
  getNotificationConfigStatus,
  getRedactedNotificationEnvDetails,
  retryNotificationDelivery,
} from './notificationService.ts';
import {
  assessComplaintVerification,
  computeFileSha256,
  generateCitizenCode,
} from './verificationEngine.ts';
import { broadcastAdminEvent, getWebSocketStats } from './wsHub.ts';

export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = MIME_TO_EXT[file.mimetype] || '.jpg';
    const safeName = `issue_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
    cb(null, safeName);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (Object.prototype.hasOwnProperty.call(MIME_TO_EXT, file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('INVALID_FILE_TYPE'));
    }
  },
});

const LAST_ADMIN_LOCATION_AUDIT_MS = new Map<string, number>();

function getServerGoogleMapsKey(): string {
  return (process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
}

function buildGoogleMapsLinks(
  lat: number | null,
  lng: number | null,
  liveLat?: number | null,
  liveLng?: number | null
) {
  const hasSubmitted = lat !== null && lng !== null;
  const hasLive = liveLat !== null && liveLat !== undefined && liveLng !== null && liveLng !== undefined;
  return {
    viewUrl: hasSubmitted ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}` : null,
    directionsUrl: hasSubmitted
      ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`
      : null,
    liveViewUrl: hasLive ? `https://www.google.com/maps/search/?api=1&query=${liveLat},${liveLng}` : null,
    liveDirectionsUrl: hasLive
      ? `https://www.google.com/maps/dir/?api=1&destination=${liveLat},${liveLng}&travelmode=driving`
      : null,
  };
}

function isGoogleQuotaPayload(httpStatus: number, rawText: string): boolean {
  if (httpStatus === 429) return true;
  const upper = rawText.toUpperCase();
  return (
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('OVER_QUERY_LIMIT') ||
    upper.includes('RATE_LIMIT_EXCEEDED')
  );
}

interface GoogleAddressComponent {
  longText?: string;
  shortText?: string;
  types?: string[];
}

interface GoogleGeocodeResultItem {
  placeId?: string;
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  addressComponents?: GoogleAddressComponent[];
}

function parseGoogleGeocodeItem(
  item: GoogleGeocodeResultItem,
  fallbackLat?: number,
  fallbackLon?: number
) {
  const comps = item.addressComponents || [];
  const pick = (...candidateTypes: string[]): string => {
    for (const t of candidateTypes) {
      const found = comps.find((c) => Array.isArray(c.types) && c.types.includes(t));
      if (found?.longText?.trim()) return found.longText.trim();
    }
    return '';
  };

  const locality = pick('locality');
  const subloc3 = pick('sublocality_level_3');
  const subloc2 = pick('sublocality_level_2');
  const subloc1 = pick('sublocality_level_1');
  const admin4 = pick('administrative_area_level_4');
  const admin3 = pick('administrative_area_level_3');
  const admin2 = pick('administrative_area_level_2');
  const admin1 = pick('administrative_area_level_1');
  const pincode = pick('postal_code');
  const country = pick('country') || 'India';

  const villageName = admin4 || subloc2 || subloc3 || locality || subloc1 || '';
  const taluk = admin3 || '';
  const district = admin2 || locality || '';
  const panchayatName = admin4 || (villageName ? `${villageName} Gram Panchayat` : '');
  const state = admin1 || '';

  const lat =
    typeof item.location?.latitude === 'number'
      ? Math.round(item.location.latitude * 1_000_000) / 1_000_000
      : (fallbackLat ?? 0);
  const lon =
    typeof item.location?.longitude === 'number'
      ? Math.round(item.location.longitude * 1_000_000) / 1_000_000
      : (fallbackLon ?? 0);

  const formattedAddress =
    item.formattedAddress?.trim() ||
    [villageName, taluk, district, state, pincode, country].filter(Boolean).join(', ') ||
    `${lat.toFixed(6)}, ${lon.toFixed(6)}`;

  return {
    latitude: lat,
    longitude: lon,
    villageName,
    panchayatName,
    taluk,
    district,
    state,
    pincode,
    country,
    addressLine: formattedAddress,
    displayName: formattedAddress,
    placeId: item.placeId || undefined,
    provider: 'google-geocoding-v4',
  };
}

function expireStaleTrackingSessions(): void {
  const nowIso = new Date().toISOString();
  const expiredRows = db
    .prepare(
      `SELECT complaint_id
       FROM complaints
       WHERE tracking_status IN ('ACTIVE', 'PAUSED')
         AND tracking_expires_at IS NOT NULL
         AND tracking_expires_at < ?`
    )
    .all(nowIso) as Array<{ complaint_id: string }>;

  if (expiredRows.length === 0) return;

  const updComplaint = db.prepare(
    `UPDATE complaints
     SET tracking_enabled = 0,
         tracking_status = 'EXPIRED',
         live_latitude = NULL,
         live_longitude = NULL,
         live_accuracy = NULL,
         last_location_updated_at = ?
     WHERE complaint_id = ?`
  );
  const updCitizenLoc = db.prepare(
    `UPDATE citizen_locations
     SET tracking_status = 'EXPIRED',
         last_updated = ?
     WHERE complaint_id = ?`
  );
  const updTracking = db.prepare(
    `UPDATE complaint_gps_tracking
     SET tracking_enabled = 0,
         latitude = COALESCE(original_latitude, latitude),
         longitude = COALESCE(original_longitude, longitude),
         last_updated_at = ?
     WHERE complaint_id = ?`
  );

  for (const row of expiredRows) {
    updComplaint.run(nowIso, row.complaint_id);
    updCitizenLoc.run(nowIso, row.complaint_id);
    updTracking.run(nowIso, row.complaint_id);
  }
}

function logAdminAudit(
  adminEmail: string,
  adminName: string,
  actionType: string,
  targetComplaintId: string | null,
  details: string
): void {
  db.prepare(
    `INSERT INTO admin_audit_logs (admin_email, admin_name, action_type, target_complaint_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(adminEmail, adminName, actionType, targetComplaintId, details, new Date().toISOString());
}

function computeDashboardStats() {
  expireStaleTrackingSessions();

  const rows = db
    .prepare(
      `SELECT c.complaint_id, c.category, c.priority, c.status, c.village_name,
              c.latitude, c.longitude, c.location_source, c.tracking_enabled,
              c.tracking_status, c.created_at, c.updated_at,
              COALESCE(v.gps_verification_status, 'NO_GPS') AS gps_verification_status,
              COALESCE(v.duplicate_detection_status, 'CLEAR') AS duplicate_detection_status,
              COALESCE(v.risk_score, 0) AS risk_score,
              COALESCE(v.risk_level, 'Low Risk') AS risk_level,
              COALESCE(v.admin_review_status, 'AUTO_CLEARED') AS admin_review_status
       FROM complaints c
       LEFT JOIN complaint_verifications v ON c.complaint_id = v.complaint_id`
    )
    .all() as Array<{
    complaint_id: string;
    category: string;
    priority: string;
    status: string;
    village_name: string;
    latitude: number | null;
    longitude: number | null;
    location_source: string;
    tracking_enabled: number;
    tracking_status: string;
    created_at: string;
    updated_at: string;
    gps_verification_status: string;
    duplicate_detection_status: string;
    risk_score: number;
    risk_level: string;
    admin_review_status: string;
  }>;

  const totalReports = rows.length;
  let resolvedIssues = 0;
  let inProgressIssues = 0;
  let pendingIssues = 0;
  let rejectedIssues = 0;
  let gpsVerifiedComplaints = 0;
  let gpsEnabledComplaints = 0;
  let currentlySharingCount = 0;
  let activeTrackingSessionsCount = 0;
  let manualPinCount = 0;
  let resolvedGpsComplaintsCount = 0;
  let pendingVerificationCount = 0;
  let suspiciousComplaintsCount = 0;
  let duplicateComplaintsCount = 0;

  let resolutionHoursSum = 0;
  let resolvedWithDuration = 0;

  const categoryMap = new Map<string, number>();
  for (const cat of VALID_CATEGORIES) {
    categoryMap.set(cat, 0);
  }

  const statusMap = new Map<string, number>();
  for (const st of VALID_STATUSES) {
    statusMap.set(st, 0);
  }

  const villageMap = new Map<string, number>();
  const gpsStatusCounts = { VERIFIED: 0, MANUAL_PIN: 0, NO_GPS: 0, SUSPICIOUS_GPS: 0 };
  const riskCounts = {
    'Low Risk': 0,
    'Medium Risk': 0,
    'High Risk': 0,
    'Critical Risk': 0,
  };
  const monthMap = new Map<string, { total: number; resolved: number; flagged: number }>();

  for (const r of rows) {
    const hasGpsCoords = r.latitude !== null && r.longitude !== null;
    if (hasGpsCoords) {
      gpsEnabledComplaints++;
      if (r.status === 'Resolved') resolvedGpsComplaintsCount++;
    }
    if (r.location_source === 'MANUAL') {
      manualPinCount++;
    }
    if (r.tracking_status === 'ACTIVE' || r.tracking_enabled === 1) {
      currentlySharingCount++;
    }
    if (r.tracking_status === 'ACTIVE' || r.tracking_status === 'PAUSED' || r.tracking_enabled === 1) {
      activeTrackingSessionsCount++;
    }

    if (r.status === 'Resolved') {
      resolvedIssues++;
      const start = Date.parse(r.created_at);
      const end = Date.parse(r.updated_at);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
        resolutionHoursSum += (end - start) / (1000 * 60 * 60);
        resolvedWithDuration++;
      }
    } else if (r.status === 'In Progress') {
      inProgressIssues++;
    } else if (r.status === 'Rejected') {
      rejectedIssues++;
    } else {
      pendingIssues++;
    }

    if (r.gps_verification_status === 'VERIFIED') {
      gpsVerifiedComplaints++;
      gpsStatusCounts.VERIFIED++;
    } else if (r.gps_verification_status === 'MANUAL_PIN') {
      gpsStatusCounts.MANUAL_PIN++;
    } else if (r.gps_verification_status === 'SUSPICIOUS_GPS') {
      gpsStatusCounts.SUSPICIOUS_GPS++;
    } else {
      gpsStatusCounts.NO_GPS++;
    }

    if (
      r.admin_review_status === 'PENDING_REVIEW' ||
      r.admin_review_status === 'FLAGGED_FOR_REVIEW' ||
      r.admin_review_status === 'APPEAL_SUBMITTED' ||
      r.admin_review_status === 'ADDITIONAL_VERIFICATION'
    ) {
      pendingVerificationCount++;
    }

    const isSuspicious = r.risk_score >= 60 || r.admin_review_status === 'FLAGGED_FOR_REVIEW';
    if (isSuspicious) {
      suspiciousComplaintsCount++;
    }

    if (r.duplicate_detection_status === 'POSSIBLE_DUPLICATE') {
      duplicateComplaintsCount++;
    }

    if (r.risk_level in riskCounts) {
      riskCounts[r.risk_level as keyof typeof riskCounts]++;
    }

    categoryMap.set(r.category, (categoryMap.get(r.category) ?? 0) + 1);
    statusMap.set(r.status, (statusMap.get(r.status) ?? 0) + 1);
    if (r.village_name) {
      villageMap.set(r.village_name, (villageMap.get(r.village_name) ?? 0) + 1);
    }

    const monthKey = r.created_at?.slice(0, 7) || '2026-01';
    const mEntry = monthMap.get(monthKey) ?? { total: 0, resolved: 0, flagged: 0 };
    mEntry.total++;
    if (r.status === 'Resolved') mEntry.resolved++;
    if (isSuspicious) mEntry.flagged++;
    monthMap.set(monthKey, mEntry);
  }

  const notifSummary = db
    .prepare(
      `SELECT channel, delivery_status, COUNT(*) AS cnt
       FROM notifications
       GROUP BY channel, delivery_status`
    )
    .all() as Array<{ channel: string; delivery_status: string; cnt: number }>;

  let smsSentCount = 0;
  let emailSentCount = 0;
  let failedNotificationsCount = 0;
  const channelHealthMap = new Map<
    string,
    { sent: number; failed: number; pendingConfig: number }
  >([
    ['SMS', { sent: 0, failed: 0, pendingConfig: 0 }],
    ['EMAIL', { sent: 0, failed: 0, pendingConfig: 0 }],
    ['IN_APP', { sent: 0, failed: 0, pendingConfig: 0 }],
  ]);

  for (const n of notifSummary) {
    const entry = channelHealthMap.get(n.channel) ?? { sent: 0, failed: 0, pendingConfig: 0 };
    if (n.delivery_status === 'SENT' || n.delivery_status === 'DELIVERED') {
      entry.sent += n.cnt;
      if (n.channel === 'SMS') smsSentCount += n.cnt;
      if (n.channel === 'EMAIL') emailSentCount += n.cnt;
    } else if (n.delivery_status === 'FAILED') {
      entry.failed += n.cnt;
      failedNotificationsCount += n.cnt;
    } else {
      entry.pendingConfig += n.cnt;
    }
    channelHealthMap.set(n.channel, entry);
  }

  const avgHours = resolvedWithDuration > 0 ? Math.round(resolutionHoursSum / resolvedWithDuration) : 0;
  let avgResolutionDisplay = 'N/A';
  if (resolvedWithDuration > 0) {
    if (avgHours < 24) {
      avgResolutionDisplay = `${Math.max(1, avgHours)} hrs`;
    } else {
      const days = (avgHours / 24).toFixed(1).replace(/\.0$/, '');
      avgResolutionDisplay = `${days} days`;
    }
  }

  const deniedRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM gps_permission_events WHERE status = 'denied'")
    .get() as { cnt: number };
  const gpsPermissionDeniedCount = Number(deniedRow?.cnt ?? 0);

  return {
    totalReports,
    resolvedIssues,
    inProgressIssues,
    pendingIssues,
    rejectedIssues,
    gpsVerifiedComplaints,
    gpsEnabledComplaints,
    currentlySharingCount,
    gpsPermissionDeniedCount,
    gpsVerificationSuccessCount: gpsVerifiedComplaints,
    manualPinCount,
    activeTrackingSessionsCount,
    resolvedGpsComplaintsCount,
    pendingVerificationCount,
    suspiciousComplaintsCount,
    duplicateComplaintsCount,
    smsSentCount,
    emailSentCount,
    failedNotificationsCount,
    avgResolutionHours: avgHours,
    avgResolutionDisplay,
    categoryBreakdown: Array.from(categoryMap.entries()).map(([category, count]) => ({ category, count })),
    statusBreakdown: Array.from(statusMap.entries()).map(([status, count]) => ({ status, count })),
    genuineVsFlagged: [
      { label: 'Genuine / Low-Med Risk', count: Math.max(0, totalReports - suspiciousComplaintsCount) },
      { label: 'Flagged / High-Critical Risk', count: suspiciousComplaintsCount },
    ],
    villageBreakdown: Array.from(villageMap.entries())
      .map(([villageName, count]) => ({ villageName, count }))
      .sort((a, b) => b.count - a.count),
    gpsVerificationBreakdown: [
      { label: 'GPS Verified', count: gpsStatusCounts.VERIFIED },
      { label: 'Manual Map Pin', count: gpsStatusCounts.MANUAL_PIN },
      { label: 'Manual Address Only', count: gpsStatusCounts.NO_GPS },
      { label: 'GPS Mismatch Flagged', count: gpsStatusCounts.SUSPICIOUS_GPS },
    ],
    riskDistribution: Object.entries(riskCounts).map(([riskLevel, count]) => ({ riskLevel, count })),
    monthlyTrends: Array.from(monthMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, counts]) => ({ month, ...counts })),
    notificationDeliveryBreakdown: Array.from(channelHealthMap.entries()).map(([channel, info]) => ({
      channel,
      ...info,
    })),
    villages: Array.from(villageMap.keys()).sort(),
  };
}

function generateComplaintId(): string {
  const year = new Date().getFullYear();
  const rows = db.prepare('SELECT complaint_id FROM complaints').all() as Array<{ complaint_id: string }>;
  let maxSeq = 0;
  const prefix = `GS-${year}-`;
  for (const row of rows) {
    if (row.complaint_id.startsWith(prefix)) {
      const seq = Number.parseInt(row.complaint_id.slice(prefix.length), 10);
      if (Number.isFinite(seq) && seq > maxSeq) {
        maxSeq = seq;
      }
    }
  }
  const nextSeq = String(maxSeq + 1).padStart(4, '0');
  return `${prefix}${nextSeq}`;
}

function getLatestRemarks(complaintId: string): string | null {
  const row = db
    .prepare(
      'SELECT admin_remarks FROM complaint_history WHERE complaint_id = ? ORDER BY updated_at DESC, history_id DESC LIMIT 1'
    )
    .get(complaintId) as { admin_remarks: string | null } | undefined;
  return row?.admin_remarks ?? null;
}

function getDuplicateLinksForComplaint(complaintId: string) {
  const rows = db
    .prepare(
      `SELECT d.link_id, d.source_complaint_id, d.target_complaint_id, d.similarity_score,
              d.match_reasons_json, d.link_type, d.created_by, d.created_at,
              c.title AS target_title, c.status AS target_status, c.village_name AS target_village
       FROM duplicate_links d
       LEFT JOIN complaints c ON d.target_complaint_id = c.complaint_id
       WHERE d.source_complaint_id = ? OR d.target_complaint_id = ?
       ORDER BY d.similarity_score DESC, d.created_at DESC`
    )
    .all(complaintId, complaintId) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    let reasons: string[] = [];
    try {
      reasons = JSON.parse(String(r.match_reasons_json || '[]')) as string[];
    } catch {
      reasons = [];
    }
    return {
      linkId: Number(r.link_id),
      sourceComplaintId: String(r.source_complaint_id),
      targetComplaintId: String(r.target_complaint_id),
      similarityScore: Number(r.similarity_score || 0),
      matchReasons: reasons,
      linkType: String(r.link_type || 'DETECTED'),
      createdBy: String(r.created_by || 'SYSTEM'),
      createdAt: String(r.created_at || ''),
      targetTitle: (r.target_title as string | null) ?? null,
      targetStatus: (r.target_status as string | null) ?? null,
      targetVillage: (r.target_village as string | null) ?? null,
    };
  });
}

function parseOptionalCoordinate(raw: unknown, min: number, max: number): number | null | 'INVALID' {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return null;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min || num > max) {
    return 'INVALID';
  }
  return Math.round(num * 1_000_000) / 1_000_000;
}

function parseOptionalAccuracy(raw: unknown): number | null | 'INVALID' {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return null;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 100000) {
    return 'INVALID';
  }
  return Math.round(num * 10) / 10;
}

function parseVerificationDto(row: Record<string, unknown>) {
  let reasons: string[] = [];
  try {
    reasons = JSON.parse(String(row.verification_reasons_json || '[]')) as string[];
  } catch {
    reasons = [];
  }
  return {
    citizenCode: String(row.citizen_code || row.user_citizen_code || ''),
    mobileVerificationStatus: String(row.mobile_verification_status || 'UNVERIFIED'),
    gpsVerificationStatus: String(row.gps_verification_status || 'NO_GPS'),
    duplicateDetectionStatus: String(row.duplicate_detection_status || 'CLEAR'),
    riskScore: Number(row.risk_score ?? 0),
    riskLevel: String(row.risk_level || 'Low Risk'),
    reasons,
    adminReviewStatus: String(row.admin_review_status || 'AUTO_CLEARED'),
    citizenAppealNote: (row.citizen_appeal_note as string | null) ?? null,
    appealedAt: (row.appealed_at as string | null) ?? null,
    reviewedBy: (row.reviewed_by as string | null) ?? null,
    reviewedAt: (row.reviewed_at as string | null) ?? null,
  };
}

function buildAdminComplaintDto(row: Record<string, unknown>, includeLatestRemarks = true) {
  const lat = typeof row.latitude === 'number' ? row.latitude : null;
  const lng = typeof row.longitude === 'number' ? row.longitude : null;
  const deviceLat = typeof row.device_latitude === 'number' ? row.device_latitude : null;
  const deviceLng = typeof row.device_longitude === 'number' ? row.device_longitude : null;
  const acc = typeof row.location_accuracy === 'number' ? row.location_accuracy : null;
  const src = String(row.location_source || (lat !== null && lng !== null ? 'GPS' : 'NONE'));
  const trackingStatus = String(
    row.tracking_status || (Number(row.tracking_enabled || 0) === 1 ? 'ACTIVE' : 'STOPPED')
  );
  const trackingEnabled = Number(row.tracking_enabled || 0) === 1 || trackingStatus === 'ACTIVE';
  const consentStatus = String(row.consent_status || (trackingEnabled ? 'GRANTED' : 'REVOKED'));
  const trackingExpiresAt = (row.tracking_expires_at as string | null) ?? null;
  const locationVerified =
    Number(row.location_verified || 0) === 1 ||
    (lat !== null && lng !== null && src !== 'NONE');
  // Privacy gate: only expose citizen's live tracking coordinates when tracking is ACTIVE or PAUSED
  const canExposeLive = trackingEnabled || trackingStatus === 'PAUSED';
  const liveLat = canExposeLive && typeof row.live_latitude === 'number' ? row.live_latitude : null;
  const liveLng = canExposeLive && typeof row.live_longitude === 'number' ? row.live_longitude : null;
  const liveAcc = canExposeLive && typeof row.live_accuracy === 'number' ? row.live_accuracy : null;
  const lastLocationUpdatedAt =
    (row.last_location_updated_at as string | null) ??
    (row.updated_at as string | null) ??
    null;
  const complaintId = String(row.complaint_id);

  return {
    complaintId,
    citizenCode: String(row.user_citizen_code || row.citizen_code || ''),
    title: row.title,
    description: row.description,
    category: row.category,
    priority: row.priority,
    location: row.location,
    villageName: row.village_name,
    panchayat: (row.panchayat as string | null) ?? null,
    taluk: (row.taluk as string | null) ?? null,
    latitude: lat,
    longitude: lng,
    deviceLatitude: deviceLat,
    deviceLongitude: deviceLng,
    liveLatitude: liveLat,
    liveLongitude: liveLng,
    liveAccuracy: liveAcc,
    trackingEnabled,
    trackingStatus,
    consentStatus,
    trackingExpiresAt,
    locationVerified,
    lastLocationUpdatedAt,
    locationAccuracy: acc,
    locationSource: src,
    district: (row.district as string | null) ?? null,
    state: (row.state as string | null) ?? null,
    pincode: (row.pincode as string | null) ?? null,
    country: (row.country as string | null) ?? null,
    googleMapsLinks: buildGoogleMapsLinks(lat, lng, liveLat, liveLng),
    locationData: {
      latitude: lat,
      longitude: lng,
      accuracy: acc,
      source: src,
    },
    imagePath: row.image_path,
    mergedIntoId: (row.merged_into_id as string | null) ?? null,
    assignedDepartment: row.assigned_department,
    assignedOfficer: (row.assigned_officer as string | null) ?? null,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    citizenName: row.citizen_name,
    citizenEmail: row.citizen_email,
    citizenMobile: row.citizen_mobile,
    citizenMobileMasked: maskMobileNumber(String(row.citizen_mobile || '')),
    verification: parseVerificationDto(row),
    duplicateLinks: getDuplicateLinksForComplaint(complaintId),
    ...(includeLatestRemarks ? { latestRemarks: getLatestRemarks(complaintId) } : {}),
  };
}

function fetchFullAdminComplaintById(complaintId: string) {
  expireStaleTrackingSessions();
  const row = db
    .prepare(
      `SELECT c.complaint_id, c.title, c.description, c.category, c.priority,
              c.location, c.village_name, c.panchayat, c.taluk,
              c.latitude, c.longitude, c.device_latitude, c.device_longitude,
              c.live_latitude, c.live_longitude, c.live_accuracy,
              c.tracking_enabled, c.tracking_status, c.consent_status, c.tracking_expires_at,
              c.location_verified, c.last_location_updated_at,
              c.location_accuracy, c.location_source, c.district, c.state, c.pincode, c.country,
              c.image_path, c.merged_into_id, c.assigned_department, c.assigned_officer,
              c.status, c.created_at, c.updated_at,
              u.full_name AS citizen_name, u.email AS citizen_email,
              u.mobile_number AS citizen_mobile, u.citizen_code AS user_citizen_code,
              v.citizen_code, v.mobile_verification_status, v.gps_verification_status,
              v.duplicate_detection_status, v.risk_score, v.risk_level,
              v.verification_reasons_json, v.admin_review_status,
              v.citizen_appeal_note, v.appealed_at, v.reviewed_by, v.reviewed_at
       FROM complaints c
       JOIN users u ON c.user_id = u.user_id
       LEFT JOIN complaint_verifications v ON c.complaint_id = v.complaint_id
       WHERE c.complaint_id = ?`
    )
    .get(complaintId) as Record<string, unknown> | undefined;

  return row ? buildAdminComplaintDto(row, true) : null;
}

function computeLocationAnalytics(
  complaints: Array<{
    villageName: unknown;
    district: unknown;
    latitude: number | null;
    longitude: number | null;
    status: unknown;
    locationSource?: unknown;
    trackingEnabled?: unknown;
    trackingStatus?: unknown;
    verification?: { gpsVerificationStatus?: string };
  }>
) {
  let gpsTaggedCount = 0;
  let withoutGpsCount = 0;
  let pendingCount = 0;
  let inProgressCount = 0;
  let resolvedCount = 0;
  let currentlySharingCount = 0;
  let activeTrackingSessionsCount = 0;
  let gpsVerificationSuccessCount = 0;
  let manualPinCount = 0;
  let resolvedGpsComplaintsCount = 0;

  const villageMap = new Map<string, { count: number; gpsCount: number }>();
  const districtSet = new Set<string>();

  for (const c of complaints) {
    const hasGps = c.latitude !== null && c.longitude !== null;
    if (hasGps) gpsTaggedCount++;
    else withoutGpsCount++;

    const status = String(c.status || '');
    if (status === 'Resolved') {
      resolvedCount++;
      if (hasGps) resolvedGpsComplaintsCount++;
    } else if (status === 'In Progress') {
      inProgressCount++;
    } else if (status !== 'Rejected') {
      pendingCount++;
    }

    if (String(c.locationSource || '') === 'MANUAL') {
      manualPinCount++;
    }
    if (c.verification?.gpsVerificationStatus === 'VERIFIED') {
      gpsVerificationSuccessCount++;
    }
    const tStatus = String(c.trackingStatus || '');
    if (tStatus === 'ACTIVE' || c.trackingEnabled === true) {
      currentlySharingCount++;
    }
    if (tStatus === 'ACTIVE' || tStatus === 'PAUSED' || c.trackingEnabled === true) {
      activeTrackingSessionsCount++;
    }

    const vName = String(c.villageName || '').trim();
    if (vName) {
      const curr = villageMap.get(vName) ?? { count: 0, gpsCount: 0 };
      curr.count++;
      if (hasGps) curr.gpsCount++;
      villageMap.set(vName, curr);
    }

    const dist = String(c.district || '').trim();
    if (dist) districtSet.add(dist);
  }

  const allDistrictRows = db
    .prepare("SELECT DISTINCT district FROM complaints WHERE district IS NOT NULL AND TRIM(district) != '' ORDER BY district ASC")
    .all() as Array<{ district: string }>;
  for (const d of allDistrictRows) {
    districtSet.add(d.district);
  }

  const deniedRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM gps_permission_events WHERE status = 'denied'")
    .get() as { cnt: number };

  const villageCounts = Array.from(villageMap.entries())
    .map(([villageName, info]) => ({
      villageName,
      count: info.count,
      gpsCount: info.gpsCount,
    }))
    .sort((a, b) => b.count - a.count || a.villageName.localeCompare(b.villageName));

  return {
    totalComplaints: complaints.length,
    gpsTaggedCount,
    gpsEnabledComplaints: gpsTaggedCount,
    withoutGpsCount,
    pendingCount,
    inProgressCount,
    resolvedCount,
    currentlySharingCount,
    gpsPermissionDeniedCount: Number(deniedRow?.cnt ?? 0),
    gpsVerificationSuccessCount,
    manualPinCount,
    activeTrackingSessionsCount,
    resolvedGpsComplaintsCount,
    villageCounts,
    districts: Array.from(districtSet).sort((a, b) => a.localeCompare(b)),
  };
}

export function createApiRouter() {
  const router = express.Router();

  router.get('/health', (req: Request, res: Response) => {
    let dbConnected = false;
    let dbLatencyMs: number | null = null;
    try {
      const start = Date.now();
      const row = db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
      dbLatencyMs = Date.now() - start;
      dbConnected = row?.ok === 1;
    } catch {
      dbConnected = false;
    }

    const notif = getNotificationConfigStatus();
    const serverMapsKey = getServerGoogleMapsKey();
    const clientMapsKey = (process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
    const apk = getApkMetadata();
    const ws = getWebSocketStats();
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
    const isHttps = req.secure || forwardedProto === 'https';

    res.status(dbConnected ? 200 : 503).json({
      status: dbConnected ? 'ok' : 'degraded',
      service: 'gram-seva-api',
      uptimeSeconds: Math.round(process.uptime()),
      httpsContext: isHttps,
      appUrl: (process.env.APP_URL || process.env.BACKEND_URL || process.env.FRONTEND_URL || '').trim() || null,
      database: {
        engine: 'SQLite (node:sqlite)',
        connected: dbConnected,
        latencyMs: dbLatencyMs,
      },
      googleMaps: {
        serverKeyConfigured: Boolean(serverMapsKey),
        browserKeyConfigured: Boolean(clientMapsKey),
        configured: Boolean(serverMapsKey || clientMapsKey),
      },
      sms: {
        configured: notif.smsConfigured,
        provider: notif.smsProvider,
      },
      email: {
        configured: notif.emailConfigured,
        provider: notif.emailProvider,
      },
      websocket: ws,
      androidApk: apk,
    });
  });

  router.get('/meta', (_req: Request, res: Response) => {
    res.json({
      categories: VALID_CATEGORIES,
      priorities: VALID_PRIORITIES,
      statuses: VALID_STATUSES,
      departments: DEPARTMENTS,
    });
  });

  router.get('/stats', (_req: Request, res: Response) => {
    res.json(computeDashboardStats());
  });

  router.get('/notifications/config-status', (_req: Request, res: Response) => {
    res.json(getNotificationConfigStatus());
  });

  router.get('/geocode/reverse', async (req: Request, res: Response) => {
    const lat = parseOptionalCoordinate(req.query.lat, -90, 90);
    const lon = parseOptionalCoordinate(req.query.lon, -180, 180);
    if (lat === null || lon === null || lat === 'INVALID' || lon === 'INVALID') {
      res.status(400).json({ error: 'Valid latitude and longitude coordinates are required.' });
      return;
    }

    const rawLang = String(req.query.lang || 'en').replace(/[^a-zA-Z-]/g, '').slice(0, 10) || 'en';
    const googleKey = getServerGoogleMapsKey();

    if (googleKey) {
      try {
        const gUrl = new URL('https://geocode.googleapis.com/v4/geocode/location');
        gUrl.searchParams.set('location.latitude', String(lat));
        gUrl.searchParams.set('location.longitude', String(lon));
        gUrl.searchParams.set('languageCode', rawLang);
        gUrl.searchParams.set('regionCode', 'IN');

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 7000);
        const gRes = await fetch(gUrl.toString(), {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': googleKey,
            'X-Goog-FieldMask':
              'results.placeId,results.formattedAddress,results.addressComponents,results.location',
            'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
          },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        const rawText = await gRes.text();
        if (isGoogleQuotaPayload(gRes.status, rawText)) {
          res.status(429).json({
            error: 'Google Maps Geocoding quota exceeded.',
            quotaExceeded: true,
          });
          return;
        }

        if (gRes.ok) {
          const parsed = JSON.parse(rawText) as { results?: GoogleGeocodeResultItem[] };
          if (Array.isArray(parsed.results) && parsed.results.length > 0) {
            const first = parsed.results[0];
            res.json(parseGoogleGeocodeItem(first, lat, lon));
            return;
          }
        }
      } catch {
        // Fall through cleanly to Nominatim/coordinate fallback if network unavailable
      }
    }

    const nominatimUrl = new URL('https://nominatim.openstreetmap.org/reverse');
    nominatimUrl.searchParams.set('format', 'jsonv2');
    nominatimUrl.searchParams.set('lat', String(lat));
    nominatimUrl.searchParams.set('lon', String(lon));
    nominatimUrl.searchParams.set('addressdetails', '1');
    nominatimUrl.searchParams.set('zoom', '18');

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6500);
      const geoRes = await fetch(nominatimUrl.toString(), {
        headers: {
          'User-Agent': 'GramSevaCivicPortal/1.0 (https://gramseva.local)',
          'Accept-Language': `${rawLang},en;q=0.8`,
        },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!geoRes.ok) {
        res.status(200).json({
          latitude: lat,
          longitude: lon,
          villageName: '',
          panchayatName: '',
          taluk: '',
          district: '',
          state: '',
          pincode: '',
          country: 'India',
          addressLine: `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
          displayName: `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
          provider: 'coordinates-fallback',
        });
        return;
      }

      const data = (await geoRes.json()) as {
        display_name?: string;
        address?: Record<string, string | undefined>;
      };
      const addr = data.address || {};

      const villageName =
        addr.village ||
        addr.hamlet ||
        addr.suburb ||
        addr.town ||
        addr.neighbourhood ||
        addr.city_district ||
        addr.city ||
        '';
      const panchayatName =
        addr.gram_panchayat ||
        addr.municipality ||
        (addr.village ? `${addr.village} Gram Panchayat` : '') ||
        addr.town ||
        addr.suburb ||
        '';
      const taluk = addr.subdistrict || addr.county || '';
      const district = addr.state_district || addr.city_district || addr.county || addr.city || '';
      const state = addr.state || '';
      const pincode = addr.postcode || '';
      const country = addr.country || 'India';

      const addressParts = [
        addr.house_number && addr.road ? `${addr.house_number} ${addr.road}` : addr.road,
        addr.neighbourhood || addr.suburb || addr.hamlet,
        villageName && villageName !== (addr.suburb || addr.hamlet) ? villageName : '',
        taluk && taluk !== district ? taluk : '',
        district,
        state,
        pincode,
        country,
      ].filter((part): part is string => Boolean(part && part.trim()));

      const uniqueParts = Array.from(new Set(addressParts));
      const addressLine =
        uniqueParts.length > 0
          ? uniqueParts.join(', ')
          : data.display_name || `${lat.toFixed(6)}, ${lon.toFixed(6)}`;

      res.json({
        latitude: lat,
        longitude: lon,
        villageName,
        panchayatName,
        taluk,
        district,
        state,
        pincode,
        country,
        addressLine,
        displayName: data.display_name || addressLine,
        provider: 'openstreetmap-nominatim',
      });
    } catch {
      res.status(200).json({
        latitude: lat,
        longitude: lon,
        villageName: '',
        panchayatName: '',
        taluk: '',
        district: '',
        state: '',
        pincode: '',
        country: 'India',
        addressLine: `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
        displayName: `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
        provider: 'coordinates-fallback',
      });
    }
  });

  router.get('/geocode/search', async (req: Request, res: Response) => {
    const query = String(req.query.q || '').trim().slice(0, 200);
    if (query.length < 2) {
      res.status(400).json({ error: 'Search query must be at least 2 characters.' });
      return;
    }

    const rawLang = String(req.query.lang || 'en').replace(/[^a-zA-Z-]/g, '').slice(0, 10) || 'en';
    const googleKey = getServerGoogleMapsKey();

    if (googleKey) {
      try {
        const gUrl = new URL(
          `https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(query)}`
        );
        gUrl.searchParams.set('languageCode', rawLang);
        gUrl.searchParams.set('regionCode', 'IN');

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 7000);
        const gRes = await fetch(gUrl.toString(), {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': googleKey,
            'X-Goog-FieldMask':
              'results.placeId,results.formattedAddress,results.addressComponents,results.location',
            'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
          },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        const rawText = await gRes.text();
        if (isGoogleQuotaPayload(gRes.status, rawText)) {
          res.status(429).json({
            error: 'Google Maps Geocoding quota exceeded.',
            quotaExceeded: true,
          });
          return;
        }

        if (gRes.ok) {
          const parsed = JSON.parse(rawText) as { results?: GoogleGeocodeResultItem[] };
          const items = Array.isArray(parsed.results)
            ? parsed.results
                .filter((r) => typeof r.location?.latitude === 'number' && typeof r.location?.longitude === 'number')
                .slice(0, 5)
                .map((r) => parseGoogleGeocodeItem(r))
            : [];
          if (items.length > 0) {
            res.json({ results: items });
            return;
          }
        }
      } catch {
        // Fall through cleanly
      }
    }

    try {
      const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
      nomUrl.searchParams.set('format', 'jsonv2');
      nomUrl.searchParams.set('q', query);
      nomUrl.searchParams.set('addressdetails', '1');
      nomUrl.searchParams.set('limit', '5');
      nomUrl.searchParams.set('countrycodes', 'in');

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6500);
      const nomRes = await fetch(nomUrl.toString(), {
        headers: {
          'User-Agent': 'GramSevaCivicPortal/1.0 (https://gramseva.local)',
          'Accept-Language': `${rawLang},en;q=0.8`,
        },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!nomRes.ok) {
        res.json({ results: [] });
        return;
      }
      const list = (await nomRes.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
        address?: Record<string, string | undefined>;
      }>;
      const results = (Array.isArray(list) ? list : [])
        .map((item) => {
          const rLat = Number(item.lat);
          const rLon = Number(item.lon);
          if (!Number.isFinite(rLat) || !Number.isFinite(rLon)) return null;
          const addr = item.address || {};
          const villageName =
            addr.village || addr.hamlet || addr.suburb || addr.town || addr.city || '';
          const district = addr.state_district || addr.county || addr.city || '';
          return {
            latitude: Math.round(rLat * 1_000_000) / 1_000_000,
            longitude: Math.round(rLon * 1_000_000) / 1_000_000,
            villageName,
            panchayatName: addr.gram_panchayat || (villageName ? `${villageName} Gram Panchayat` : ''),
            taluk: addr.subdistrict || addr.county || '',
            district,
            state: addr.state || '',
            pincode: addr.postcode || '',
            country: addr.country || 'India',
            addressLine: item.display_name || `${rLat.toFixed(6)}, ${rLon.toFixed(6)}`,
            displayName: item.display_name || `${rLat.toFixed(6)}, ${rLon.toFixed(6)}`,
            provider: 'openstreetmap-nominatim',
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);
      res.json({ results });
    } catch {
      res.json({ results: [] });
    }
  });

  router.post('/gps/permission-log', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const statusRaw = String(body.status || '').trim().toLowerCase();
    const contextRaw = String(body.context || 'COMPLAINT_FORM').trim().toUpperCase().slice(0, 40);
    const allowedStatuses = ['denied', 'timeout', 'unavailable', 'granted'];
    if (!allowedStatuses.includes(statusRaw)) {
      res.status(400).json({ error: 'Invalid GPS permission status.' });
      return;
    }
    db.prepare(
      `INSERT INTO gps_permission_events (status, context, created_at) VALUES (?, ?, ?)`
    ).run(statusRaw, contextRaw || 'COMPLAINT_FORM', new Date().toISOString());
    res.status(201).json({ recorded: true });
  });

  // --- Citizen Mobile OTP Verification & Session Endpoints ---

  router.post('/citizen/otp/request', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, string | undefined>;
    const mobileRaw = (body.mobileNumber || '').trim();
    const email = (body.email || '').trim().toLowerCase() || null;

    if (!/^[0-9+\-\s()]{8,16}$/.test(mobileRaw)) {
      res.status(400).json({ error: 'Please enter a valid 8–16 digit mobile number.' });
      return;
    }

    const normMobile = normalizeMobileNumber(mobileRaw);
    const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const recentRequests = db
      .prepare('SELECT COUNT(*) AS cnt FROM citizen_otps WHERE mobile_number = ? AND created_at >= ?')
      .get(normMobile, fifteenMinAgo) as { cnt: number };

    if ((recentRequests?.cnt ?? 0) >= 5) {
      res.status(429).json({
        error: 'Too many OTP requests for this mobile number. Please try again in 15 minutes.',
      });
      return;
    }

    const otp = generateOtpCode();
    const otpHash = hashOtp(normMobile, otp);
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    const smsBody = `Gram Seva Verification Code: ${otp}. Valid for 10 minutes. Do not share this OTP with anyone.`;
    const dispatch = await dispatchSmsViaProvider(mobileRaw, smsBody);

    const insertRes = db
      .prepare(
        `INSERT INTO citizen_otps (
          mobile_number, email, otp_hash, purpose, attempts, delivery_status, provider, expires_at, created_at
        ) VALUES (?, ?, ?, 'VERIFY_CITIZEN', 0, ?, ?, ?, ?)`
      )
      .run(normMobile, email, otpHash, dispatch.status, dispatch.provider, expiresAt, nowIso);

    const otpId = Number(insertRes.lastInsertRowid);
    const cfg = getNotificationConfigStatus();

    if (dispatch.status === 'PENDING_CONFIG') {
      res.status(200).json({
        otpId,
        deliveryStatus: 'PENDING_CONFIG',
        provider: dispatch.provider,
        smsConfigured: false,
        expiresAt,
        message:
          'SMS gateway credentials are not configured on the server, so an OTP SMS cannot be dispatched right now. You may still submit your complaint without OTP verification (flagged for standard verification review).',
        requiredEnvVars: cfg.smsRequiredEnvVars,
      });
      return;
    }

    if (dispatch.status === 'FAILED') {
      res.status(502).json({
        otpId,
        deliveryStatus: 'FAILED',
        provider: dispatch.provider,
        smsConfigured: true,
        error: `Unable to send OTP via ${dispatch.provider}: ${dispatch.detail}`,
      });
      return;
    }

    res.status(200).json({
      otpId,
      deliveryStatus: dispatch.status,
      provider: dispatch.provider,
      smsConfigured: true,
      expiresAt,
      message: `A 6-digit OTP verification code has been sent to ${maskMobileNumber(mobileRaw)} via ${dispatch.provider}.`,
    });
  });

  router.post('/citizen/otp/verify', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, string | undefined>;
    const mobileRaw = (body.mobileNumber || '').trim();
    const otp = (body.otp || '').trim();
    const fullName = (body.fullName || '').trim();
    const email = (body.email || '').trim().toLowerCase();

    if (!/^[0-9+\-\s()]{8,16}$/.test(mobileRaw)) {
      res.status(400).json({ error: 'Valid mobile number is required.' });
      return;
    }
    if (!/^\d{6}$/.test(otp)) {
      res.status(400).json({ error: 'Please enter the 6-digit numeric OTP code.' });
      return;
    }

    const normMobile = normalizeMobileNumber(mobileRaw);
    const otpRow = db
      .prepare(
        `SELECT * FROM citizen_otps
         WHERE mobile_number = ? AND verified_at IS NULL
         ORDER BY otp_id DESC LIMIT 1`
      )
      .get(normMobile) as
      | {
          otp_id: number;
          otp_hash: string;
          attempts: number;
          delivery_status: string;
          expires_at: string;
        }
      | undefined;

    if (!otpRow) {
      res.status(400).json({ error: 'No active OTP verification request found for this number.' });
      return;
    }
    if (otpRow.delivery_status === 'PENDING_CONFIG' || otpRow.delivery_status === 'FAILED') {
      res.status(400).json({
        error: 'OTP delivery did not complete because SMS provider credentials are not configured.',
      });
      return;
    }
    if (Date.parse(otpRow.expires_at) < Date.now()) {
      res.status(400).json({ error: 'OTP has expired. Please request a new code.' });
      return;
    }
    if (otpRow.attempts >= 5) {
      res.status(429).json({ error: 'Maximum verification attempts exceeded. Please request a new OTP.' });
      return;
    }

    if (!verifyOtpHash(normMobile, otp, otpRow.otp_hash)) {
      db.prepare('UPDATE citizen_otps SET attempts = attempts + 1 WHERE otp_id = ?').run(otpRow.otp_id);
      res.status(401).json({ error: 'Incorrect OTP code. Please check your SMS and try again.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE citizen_otps SET verified_at = ? WHERE otp_id = ?').run(nowIso, otpRow.otp_id);

    // Find or create citizen user linked to this verified mobile number
    let citizenRow = db
      .prepare(
        `SELECT user_id, citizen_code, full_name, email, mobile_number
         FROM users
         WHERE role = 'CITIZEN' AND (mobile_number = ? OR REPLACE(REPLACE(mobile_number, ' ', ''), '-', '') LIKE ?)
         ORDER BY user_id ASC LIMIT 1`
      )
      .get(mobileRaw, `%${normMobile}`) as
      | {
          user_id: number;
          citizen_code: string | null;
          full_name: string;
          email: string;
          mobile_number: string;
        }
      | undefined;

    if (!citizenRow && email) {
      citizenRow = db
        .prepare(
          `SELECT user_id, citizen_code, full_name, email, mobile_number
           FROM users WHERE email = ? AND role = 'CITIZEN' LIMIT 1`
        )
        .get(email) as typeof citizenRow;
    }

    let userId: number;
    let citizenCode: string;
    let finalName: string;
    let finalEmail: string;

    if (citizenRow) {
      userId = citizenRow.user_id;
      citizenCode = citizenRow.citizen_code || generateCitizenCode(userId, nowIso);
      finalName = fullName.length >= 2 ? fullName : citizenRow.full_name;
      finalEmail = email || citizenRow.email;
      db.prepare(
        `UPDATE users
         SET citizen_code = ?, full_name = ?, mobile_number = ?, mobile_verified = 1
         WHERE user_id = ?`
      ).run(citizenCode, finalName, mobileRaw, userId);
    } else {
      finalName = fullName.length >= 2 ? fullName : 'Verified Citizen';
      finalEmail = email || `citizen.${normMobile}@gramseva.local`;
      const ins = db
        .prepare(
          `INSERT INTO users (full_name, email, mobile_number, password, role, mobile_verified, created_at)
           VALUES (?, ?, ?, 'CITIZEN_OTP_VERIFIED', 'CITIZEN', 1, ?)`
        )
        .run(finalName, finalEmail, mobileRaw, nowIso);
      userId = Number(ins.lastInsertRowid);
      citizenCode = generateCitizenCode(userId, nowIso);
      db.prepare('UPDATE users SET citizen_code = ? WHERE user_id = ?').run(citizenCode, userId);
    }

    const token = signCitizenToken({
      userId,
      citizenCode,
      mobileNumber: mobileRaw,
      fullName: finalName,
      email: finalEmail,
      role: 'CITIZEN',
    });

    res.json({
      message: 'Mobile number verified successfully.',
      token,
      citizen: {
        userId,
        citizenCode,
        fullName: finalName,
        email: finalEmail,
        mobileNumber: mobileRaw,
        mobileNumberMasked: maskMobileNumber(mobileRaw),
        mobileVerified: true,
      },
    });
  });

  router.get('/citizen/me', optionalCitizen, (req: AuthenticatedRequest, res: Response) => {
    if (!req.citizen) {
      res.status(401).json({ error: 'Citizen verification session required.' });
      return;
    }
    const complaints = db
      .prepare(
        `SELECT c.complaint_id, c.title, c.category, c.status, c.village_name, c.created_at,
                v.risk_level, v.admin_review_status
         FROM complaints c
         LEFT JOIN complaint_verifications v ON c.complaint_id = v.complaint_id
         WHERE c.user_id = ?
         ORDER BY c.created_at DESC`
      )
      .all(req.citizen.userId) as Array<Record<string, unknown>>;

    res.json({
      citizen: {
        ...req.citizen,
        mobileNumberMasked: maskMobileNumber(req.citizen.mobileNumber),
        mobileVerified: true,
      },
      complaints: complaints.map((c) => ({
        complaintId: c.complaint_id,
        title: c.title,
        category: c.category,
        status: c.status,
        villageName: c.village_name,
        createdAt: c.created_at,
        riskLevel: c.risk_level,
        adminReviewStatus: c.admin_review_status,
      })),
    });
  });

  router.get('/citizen/notifications', optionalCitizen, (req: AuthenticatedRequest, res: Response) => {
    const complaintIdFilter = String(req.query.complaintId || '').trim().toUpperCase();

    if (req.citizen) {
      const rows = db
        .prepare(
          `SELECT notification_id, citizen_code, complaint_id, notification_type, channel,
                  subject, message, delivery_status, created_at, delivered_at, read_status
           FROM notifications
           WHERE recipient_role = 'CITIZEN' AND channel = 'IN_APP'
             AND (user_id = ? OR citizen_code = ?)
           ORDER BY created_at DESC, notification_id DESC
           LIMIT 50`
        )
        .all(req.citizen.userId, req.citizen.citizenCode) as Array<Record<string, unknown>>;

      const unreadCount = rows.filter((r) => Number(r.read_status) === 0).length;
      res.json({
        notifications: rows.map((r) => ({
          notificationId: Number(r.notification_id),
          citizenCode: (r.citizen_code as string | null) ?? null,
          complaintId: (r.complaint_id as string | null) ?? null,
          notificationType: String(r.notification_type),
          channel: String(r.channel),
          subject: (r.subject as string | null) ?? null,
          message: String(r.message),
          deliveryStatus: String(r.delivery_status),
          createdAt: String(r.created_at),
          readStatus: Number(r.read_status) === 1,
        })),
        unreadCount,
      });
      return;
    }

    if (complaintIdFilter) {
      const rows = db
        .prepare(
          `SELECT notification_id, complaint_id, notification_type, channel,
                  subject, message, delivery_status, created_at, read_status
           FROM notifications
           WHERE recipient_role = 'CITIZEN' AND channel = 'IN_APP' AND UPPER(complaint_id) = ?
           ORDER BY created_at DESC, notification_id DESC
           LIMIT 30`
        )
        .all(complaintIdFilter) as Array<Record<string, unknown>>;

      res.json({
        notifications: rows.map((r) => ({
          notificationId: Number(r.notification_id),
          complaintId: (r.complaint_id as string | null) ?? null,
          notificationType: String(r.notification_type),
          channel: String(r.channel),
          subject: (r.subject as string | null) ?? null,
          message: String(r.message),
          deliveryStatus: String(r.delivery_status),
          createdAt: String(r.created_at),
          readStatus: Number(r.read_status) === 1,
        })),
        unreadCount: rows.filter((r) => Number(r.read_status) === 0).length,
      });
      return;
    }

    res.json({ notifications: [], unreadCount: 0 });
  });

  router.patch(
    '/citizen/notifications/:notificationId/read',
    optionalCitizen,
    (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.notificationId);
      const complaintIdParam = String(req.query.complaintId || '').trim().toUpperCase();
      if (!Number.isFinite(id)) {
        res.status(400).json({ error: 'Valid notification ID required.' });
        return;
      }

      if (req.citizen) {
        db.prepare(
          `UPDATE notifications SET read_status = 1
           WHERE notification_id = ? AND recipient_role = 'CITIZEN' AND (user_id = ? OR citizen_code = ?)`
        ).run(id, req.citizen.userId, req.citizen.citizenCode);
      } else if (complaintIdParam) {
        db.prepare(
          `UPDATE notifications SET read_status = 1
           WHERE notification_id = ? AND recipient_role = 'CITIZEN' AND UPPER(complaint_id) = ?`
        ).run(id, complaintIdParam);
      }
      res.json({ success: true });
    }
  );

  // --- Public Complaints Endpoints (with masked PII + verification summary) ---

  router.get('/complaints/recent', (_req: Request, res: Response) => {
    const rows = db
      .prepare(
        `SELECT c.complaint_id, c.title, c.description, c.category, c.priority,
                c.location, c.village_name, c.panchayat, c.taluk,
                c.latitude, c.longitude, c.location_accuracy,
                c.location_source, c.district, c.state, c.pincode,
                c.image_path, c.assigned_department, c.assigned_officer,
                c.status, c.created_at, c.updated_at,
                u.full_name AS citizen_name, u.citizen_code AS user_citizen_code,
                v.risk_level, v.admin_review_status, v.gps_verification_status, v.mobile_verification_status
         FROM complaints c
         JOIN users u ON c.user_id = u.user_id
         LEFT JOIN complaint_verifications v ON c.complaint_id = v.complaint_id
         ORDER BY c.created_at DESC
         LIMIT 6`
      )
      .all() as Array<Record<string, unknown>>;

    const formatted = rows.map((row) => ({
      complaintId: row.complaint_id,
      citizenCode: (row.user_citizen_code as string | null) ?? null,
      title: row.title,
      description: row.description,
      category: row.category,
      priority: row.priority,
      location: row.location,
      villageName: row.village_name,
      panchayat: (row.panchayat as string | null) ?? null,
      taluk: (row.taluk as string | null) ?? null,
      latitude: typeof row.latitude === 'number' ? row.latitude : null,
      longitude: typeof row.longitude === 'number' ? row.longitude : null,
      locationAccuracy: typeof row.location_accuracy === 'number' ? row.location_accuracy : null,
      locationSource: row.location_source || 'NONE',
      district: (row.district as string | null) ?? null,
      state: (row.state as string | null) ?? null,
      pincode: (row.pincode as string | null) ?? null,
      imagePath: row.image_path,
      assignedDepartment: row.assigned_department,
      assignedOfficer: (row.assigned_officer as string | null) ?? null,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      citizenName: row.citizen_name,
      verification: {
        citizenCode: String(row.user_citizen_code || ''),
        mobileVerificationStatus: String(row.mobile_verification_status || 'UNVERIFIED'),
        gpsVerificationStatus: String(row.gps_verification_status || 'NO_GPS'),
        duplicateDetectionStatus: 'CLEAR',
        riskScore: 0,
        riskLevel: String(row.risk_level || 'Low Risk'),
        reasons: [],
        adminReviewStatus: String(row.admin_review_status || 'AUTO_CLEARED'),
      },
    }));

    res.json({ complaints: formatted });
  });

  router.get('/complaints/track/:complaintId', optionalCitizen, (req: AuthenticatedRequest, res: Response) => {
    expireStaleTrackingSessions();
    const rawId = String(req.params.complaintId || '').trim().toUpperCase();
    if (!rawId || rawId.length > 40) {
      res.status(400).json({ error: 'Please provide a valid Complaint ID.' });
      return;
    }

    const row = db
      .prepare(
        `SELECT c.complaint_id, c.user_id, c.title, c.description, c.category, c.priority,
                c.location, c.village_name, c.panchayat, c.taluk,
                c.latitude, c.longitude, c.location_accuracy,
                c.live_latitude, c.live_longitude, c.live_accuracy,
                c.tracking_enabled, c.tracking_status, c.consent_status, c.tracking_expires_at,
                c.location_verified, c.last_location_updated_at,
                c.location_source, c.district, c.state, c.pincode, c.country,
                c.image_path, c.merged_into_id, c.assigned_department, c.assigned_officer,
                c.status, c.created_at, c.updated_at,
                u.full_name AS citizen_name, u.email AS citizen_email,
                u.mobile_number AS citizen_mobile, u.citizen_code AS user_citizen_code,
                v.citizen_code, v.mobile_verification_status, v.gps_verification_status,
                v.duplicate_detection_status, v.risk_score, v.risk_level,
                v.verification_reasons_json, v.admin_review_status,
                v.citizen_appeal_note, v.appealed_at
         FROM complaints c
         JOIN users u ON c.user_id = u.user_id
         LEFT JOIN complaint_verifications v ON c.complaint_id = v.complaint_id
         WHERE UPPER(c.complaint_id) = ?`
      )
      .get(rawId) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: `No complaint found matching ID "${rawId}".` });
      return;
    }

    const historyRows = db
      .prepare(
        `SELECT history_id, previous_status, new_status, admin_remarks, updated_by, updated_at
         FROM complaint_history
         WHERE complaint_id = ?
         ORDER BY updated_at ASC, history_id ASC`
      )
      .all(String(row.complaint_id)) as Array<Record<string, unknown>>;

    const history = historyRows.map((h) => ({
      historyId: h.history_id,
      previousStatus: h.previous_status,
      newStatus: h.new_status,
      adminRemarks: h.admin_remarks,
      updatedBy: h.updated_by,
      updatedAt: h.updated_at,
    }));

    const latestRemarks = history.length > 0 ? history[history.length - 1].adminRemarks : null;
    const trackingStatus = String(
      row.tracking_status || (Number(row.tracking_enabled || 0) === 1 ? 'ACTIVE' : 'STOPPED')
    );
    const trackingEnabled = Number(row.tracking_enabled || 0) === 1 || trackingStatus === 'ACTIVE';
    const locationVerified = Number(row.location_verified || 0) === 1;

    // RBAC privacy gate: unauthenticated third-party track lookups must NOT expose citizen's live tracking coordinates
    const ownsToken = Boolean(req.citizen && req.citizen.userId === Number(row.user_id));
    const lat = typeof row.latitude === 'number' ? row.latitude : null;
    const lng = typeof row.longitude === 'number' ? row.longitude : null;
    const liveLat =
      ownsToken && (trackingEnabled || trackingStatus === 'PAUSED') && typeof row.live_latitude === 'number'
        ? row.live_latitude
        : null;
    const liveLng =
      ownsToken && (trackingEnabled || trackingStatus === 'PAUSED') && typeof row.live_longitude === 'number'
        ? row.live_longitude
        : null;
    const liveAcc =
      ownsToken && (trackingEnabled || trackingStatus === 'PAUSED') && typeof row.live_accuracy === 'number'
        ? row.live_accuracy
        : null;

    res.json({
      complaint: {
        complaintId: row.complaint_id,
        citizenCode: String(row.user_citizen_code || row.citizen_code || ''),
        title: row.title,
        description: row.description,
        category: row.category,
        priority: row.priority,
        location: row.location,
        villageName: row.village_name,
        panchayat: (row.panchayat as string | null) ?? null,
        taluk: (row.taluk as string | null) ?? null,
        latitude: lat,
        longitude: lng,
        liveLatitude: liveLat,
        liveLongitude: liveLng,
        liveAccuracy: liveAcc,
        trackingEnabled,
        trackingStatus,
        consentStatus: String(row.consent_status || (trackingEnabled ? 'GRANTED' : 'REVOKED')),
        trackingExpiresAt: (row.tracking_expires_at as string | null) ?? null,
        locationVerified,
        lastLocationUpdatedAt: (row.last_location_updated_at as string | null) ?? null,
        locationAccuracy: typeof row.location_accuracy === 'number' ? row.location_accuracy : null,
        locationSource: row.location_source || 'NONE',
        district: (row.district as string | null) ?? null,
        state: (row.state as string | null) ?? null,
        pincode: (row.pincode as string | null) ?? null,
        country: (row.country as string | null) ?? null,
        googleMapsLinks: buildGoogleMapsLinks(lat, lng, liveLat, liveLng),
        imagePath: row.image_path,
        mergedIntoId: (row.merged_into_id as string | null) ?? null,
        assignedDepartment: row.assigned_department || 'Pending Assignment',
        assignedOfficer: (row.assigned_officer as string | null) ?? null,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        citizenName: row.citizen_name,
        citizenMobileMasked: maskMobileNumber(String(row.citizen_mobile || '')),
        latestRemarks,
        verification: parseVerificationDto(row),
      },
      history,
    });
  });

  // Citizen Opt-In Real-Time Live Location Tracking Synchronization (ACTIVE / PAUSED / STOPPED + Expiry + Consent)
  router.patch(
    '/complaints/:complaintId/live-location',
    optionalCitizen,
    (req: AuthenticatedRequest, res: Response) => {
      expireStaleTrackingSessions();
      const complaintId = String(req.params.complaintId || '').trim().toUpperCase();
      const existing = db
        .prepare(
          `SELECT c.complaint_id, c.user_id, c.latitude, c.longitude, c.live_latitude, c.live_longitude,
                  c.live_accuracy, c.location_accuracy, c.location, c.location_source, c.village_name,
                  c.panchayat, c.taluk, c.district, c.state, c.pincode, c.country,
                  c.tracking_status, c.tracking_expires_at,
                  u.email, u.mobile_number, u.citizen_code
           FROM complaints c
           JOIN users u ON c.user_id = u.user_id
           WHERE UPPER(c.complaint_id) = ?`
        )
        .get(complaintId) as Record<string, unknown> | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Complaint not found.' });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const contactVerify = String(body.contactVerify || '').trim().toLowerCase();
      const ownsToken = Boolean(req.citizen && req.citizen.userId === Number(existing.user_id));
      const matchesEmail = Boolean(
        contactVerify && contactVerify === String(existing.email || '').toLowerCase()
      );
      const normExistingMobile = normalizeMobileNumber(String(existing.mobile_number || ''));
      const normVerifyMobile = normalizeMobileNumber(contactVerify);
      const matchesFullMobile = Boolean(normVerifyMobile && normVerifyMobile === normExistingMobile);
      const matchesLast4 = Boolean(
        contactVerify &&
          normExistingMobile.length >= 4 &&
          contactVerify === normExistingMobile.slice(-4)
      );

      if (!ownsToken && !matchesEmail && !matchesFullMobile && !matchesLast4) {
        res.status(403).json({
          error:
            'Please enter the registered email, mobile number, or last 4 mobile digits to share live GPS tracking.',
        });
        return;
      }

      const requestedStatusRaw = String(body.trackingStatus || '').trim().toUpperCase();
      let nextTrackingStatus: 'ACTIVE' | 'PAUSED' | 'STOPPED';
      if (requestedStatusRaw === 'ACTIVE' || requestedStatusRaw === 'PAUSED' || requestedStatusRaw === 'STOPPED') {
        nextTrackingStatus = requestedStatusRaw;
      } else {
        nextTrackingStatus = Boolean(body.trackingEnabled) ? 'ACTIVE' : 'STOPPED';
      }

      const nowIso = new Date().toISOString();
      const tsCandidate =
        typeof body.timestamp === 'string' && !Number.isNaN(Date.parse(body.timestamp))
          ? new Date(body.timestamp).toISOString()
          : nowIso;
      const realId = String(existing.complaint_id);
      const citizenCode = String(existing.citizen_code || 'CIT-2026-0001');
      const prevStatus = String(existing.tracking_status || 'STOPPED');

      if (nextTrackingStatus === 'STOPPED') {
        db.prepare(
          `UPDATE complaints
           SET tracking_enabled = 0,
               tracking_status = 'STOPPED',
               consent_status = 'REVOKED',
               tracking_expires_at = NULL,
               live_latitude = NULL,
               live_longitude = NULL,
               live_accuracy = NULL,
               last_location_updated_at = ?
           WHERE complaint_id = ?`
        ).run(tsCandidate, realId);

        db.prepare(
          `INSERT INTO complaint_gps_tracking (
            citizen_id, complaint_id, latitude, longitude, original_latitude, original_longitude,
            gps_accuracy, location_source, village, panchayat, taluk, district, state, pincode,
            country, tracking_enabled, location_verified, last_updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?)
          ON CONFLICT(complaint_id) DO UPDATE SET
            latitude = COALESCE(complaint_gps_tracking.original_latitude, excluded.latitude),
            longitude = COALESCE(complaint_gps_tracking.original_longitude, excluded.longitude),
            tracking_enabled = 0,
            last_updated_at = excluded.last_updated_at`
        ).run(
          citizenCode,
          realId,
          typeof existing.latitude === 'number' ? existing.latitude : null,
          typeof existing.longitude === 'number' ? existing.longitude : null,
          typeof existing.latitude === 'number' ? existing.latitude : null,
          typeof existing.longitude === 'number' ? existing.longitude : null,
          typeof existing.location_accuracy === 'number' ? existing.location_accuracy : null,
          String(existing.location_source || 'NONE'),
          (existing.village_name as string | null) ?? null,
          (existing.panchayat as string | null) ?? null,
          (existing.taluk as string | null) ?? null,
          (existing.district as string | null) ?? null,
          (existing.state as string | null) ?? null,
          (existing.pincode as string | null) ?? null,
          (existing.country as string | null) ?? 'India',
          tsCandidate
        );

        db.prepare(
          `INSERT INTO citizen_locations (
            citizen_id, complaint_id, latitude, longitude, accuracy, address, village,
            gram_panchayat, taluk, district, state, pincode, country, location_source,
            tracking_status, consent_status, expires_at, last_updated
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'STOPPED', 'REVOKED', NULL, ?)
          ON CONFLICT(complaint_id) DO UPDATE SET
            latitude = ?,
            longitude = ?,
            accuracy = ?,
            tracking_status = 'STOPPED',
            consent_status = 'REVOKED',
            expires_at = NULL,
            last_updated = excluded.last_updated`
        ).run(
          citizenCode,
          realId,
          typeof existing.latitude === 'number' ? existing.latitude : null,
          typeof existing.longitude === 'number' ? existing.longitude : null,
          typeof existing.location_accuracy === 'number' ? existing.location_accuracy : null,
          (existing.location as string | null) ?? null,
          (existing.village_name as string | null) ?? null,
          (existing.panchayat as string | null) ?? null,
          (existing.taluk as string | null) ?? null,
          (existing.district as string | null) ?? null,
          (existing.state as string | null) ?? null,
          (existing.pincode as string | null) ?? null,
          (existing.country as string | null) ?? 'India',
          String(existing.location_source || 'NONE'),
          tsCandidate,
          typeof existing.latitude === 'number' ? existing.latitude : null,
          typeof existing.longitude === 'number' ? existing.longitude : null,
          typeof existing.location_accuracy === 'number' ? existing.location_accuracy : null
        );

        if (prevStatus !== 'STOPPED') {
          logAdminAudit(
            String(existing.email || citizenCode),
            citizenCode,
            'CITIZEN_TRACKING_STOP',
            realId,
            `Citizen stopped live location sharing and revoked active consent for ${realId}`
          );
        }

        const updatedDto = fetchFullAdminComplaintById(realId);
        if (updatedDto) {
          broadcastAdminEvent({ type: 'complaint:location_updated', complaint: updatedDto });
        }

        res.json({
          message: 'Live Tracking Stopped',
          complaintId: realId,
          trackingEnabled: false,
          trackingStatus: 'STOPPED',
          consentStatus: 'REVOKED',
          trackingExpiresAt: null,
          liveLatitude: null,
          liveLongitude: null,
          liveAccuracy: null,
          lastLocationUpdatedAt: tsCandidate,
        });
        return;
      }

      if (nextTrackingStatus === 'PAUSED') {
        db.prepare(
          `UPDATE complaints
           SET tracking_enabled = 0,
               tracking_status = 'PAUSED',
               consent_status = 'PAUSED',
               last_location_updated_at = ?
           WHERE complaint_id = ?`
        ).run(tsCandidate, realId);

        db.prepare(
          `UPDATE complaint_gps_tracking
           SET tracking_enabled = 0, last_updated_at = ?
           WHERE complaint_id = ?`
        ).run(tsCandidate, realId);

        db.prepare(
          `UPDATE citizen_locations
           SET tracking_status = 'PAUSED',
               consent_status = 'PAUSED',
               last_updated = ?
           WHERE complaint_id = ?`
        ).run(tsCandidate, realId);

        if (prevStatus !== 'PAUSED') {
          logAdminAudit(
            String(existing.email || citizenCode),
            citizenCode,
            'CITIZEN_TRACKING_PAUSE',
            realId,
            `Citizen paused live location sharing for ${realId}`
          );
        }

        const updatedDto = fetchFullAdminComplaintById(realId);
        if (updatedDto) {
          broadcastAdminEvent({ type: 'complaint:location_updated', complaint: updatedDto });
        }

        res.json({
          message: 'Live Tracking Paused',
          complaintId: realId,
          trackingEnabled: false,
          trackingStatus: 'PAUSED',
          consentStatus: 'PAUSED',
          trackingExpiresAt: (existing.tracking_expires_at as string | null) ?? null,
          liveLatitude: typeof existing.live_latitude === 'number' ? existing.live_latitude : null,
          liveLongitude: typeof existing.live_longitude === 'number' ? existing.live_longitude : null,
          liveAccuracy: typeof existing.live_accuracy === 'number' ? existing.live_accuracy : null,
          lastLocationUpdatedAt: tsCandidate,
        });
        return;
      }

      // ACTIVE state: requires explicit user consent & valid coordinates
      if (body.consentGranted === false) {
        res.status(400).json({
          error: 'Explicit citizen consent is required to enable live GPS location sharing.',
        });
        return;
      }

      const liveLat = parseOptionalCoordinate(body.latitude, -90, 90);
      const liveLng = parseOptionalCoordinate(body.longitude, -180, 180);
      const liveAcc = parseOptionalAccuracy(body.accuracy);

      if (
        liveLat === null ||
        liveLng === null ||
        liveLat === 'INVALID' ||
        liveLng === 'INVALID' ||
        liveAcc === 'INVALID'
      ) {
        res.status(400).json({ error: 'Valid live GPS latitude and longitude are required.' });
        return;
      }

      const requestedMinutes = Number(body.sessionDurationMinutes);
      const durationMinutes =
        Number.isFinite(requestedMinutes) && requestedMinutes >= 15 && requestedMinutes <= 720
          ? Math.round(requestedMinutes)
          : 120;
      const existingExpires =
        typeof existing.tracking_expires_at === 'string' &&
        Date.parse(existing.tracking_expires_at) > Date.now()
          ? existing.tracking_expires_at
          : null;
      const expiresAt =
        prevStatus === 'ACTIVE' && existingExpires
          ? existingExpires
          : new Date(Date.now() + durationMinutes * 60 * 1000).toISOString();

      const liveAddress =
        typeof body.address === 'string' && body.address.trim()
          ? body.address.trim().slice(0, 250)
          : (existing.location as string | null) ?? null;
      const liveVillage =
        typeof body.village === 'string' && body.village.trim()
          ? body.village.trim().slice(0, 120)
          : (existing.village_name as string | null) ?? null;
      const livePanchayat =
        typeof body.panchayat === 'string' && body.panchayat.trim()
          ? body.panchayat.trim().slice(0, 120)
          : (existing.panchayat as string | null) ?? null;
      const liveTaluk =
        typeof body.taluk === 'string' && body.taluk.trim()
          ? body.taluk.trim().slice(0, 120)
          : (existing.taluk as string | null) ?? null;
      const liveDistrict =
        typeof body.district === 'string' && body.district.trim()
          ? body.district.trim().slice(0, 120)
          : (existing.district as string | null) ?? null;
      const liveState =
        typeof body.state === 'string' && body.state.trim()
          ? body.state.trim().slice(0, 120)
          : (existing.state as string | null) ?? null;
      const livePincode =
        typeof body.pincode === 'string' && body.pincode.trim()
          ? body.pincode.trim().slice(0, 20)
          : (existing.pincode as string | null) ?? null;
      const liveCountry =
        typeof body.country === 'string' && body.country.trim()
          ? body.country.trim().slice(0, 120)
          : (existing.country as string | null) ?? 'India';

      // Note: Do NOT overwrite complaints.latitude / complaints.longitude (original complaint location)
      db.prepare(
        `UPDATE complaints
         SET tracking_enabled = 1,
             tracking_status = 'ACTIVE',
             consent_status = 'GRANTED',
             tracking_expires_at = ?,
             live_latitude = ?,
             live_longitude = ?,
             live_accuracy = ?,
             last_location_updated_at = ?
         WHERE complaint_id = ?`
      ).run(expiresAt, liveLat, liveLng, liveAcc, tsCandidate, realId);

      db.prepare(
        `INSERT INTO complaint_gps_tracking (
          citizen_id, complaint_id, latitude, longitude, original_latitude, original_longitude,
          gps_accuracy, location_source, village, panchayat, taluk, district, state, pincode,
          country, tracking_enabled, location_verified, last_updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'LIVE_TRACKING', ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
        ON CONFLICT(complaint_id) DO UPDATE SET
          latitude = excluded.latitude,
          longitude = excluded.longitude,
          gps_accuracy = excluded.gps_accuracy,
          location_source = 'LIVE_TRACKING',
          tracking_enabled = 1,
          location_verified = 1,
          last_updated_at = excluded.last_updated_at`
      ).run(
        citizenCode,
        realId,
        liveLat,
        liveLng,
        typeof existing.latitude === 'number' ? existing.latitude : liveLat,
        typeof existing.longitude === 'number' ? existing.longitude : liveLng,
        liveAcc,
        liveVillage,
        livePanchayat,
        liveTaluk,
        liveDistrict,
        liveState,
        livePincode,
        liveCountry,
        tsCandidate
      );

      db.prepare(
        `INSERT INTO citizen_locations (
          citizen_id, complaint_id, latitude, longitude, accuracy, address, village,
          gram_panchayat, taluk, district, state, pincode, country, location_source,
          tracking_status, consent_status, expires_at, last_updated
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'LIVE_TRACKING', 'ACTIVE', 'GRANTED', ?, ?)
        ON CONFLICT(complaint_id) DO UPDATE SET
          latitude = excluded.latitude,
          longitude = excluded.longitude,
          accuracy = excluded.accuracy,
          address = COALESCE(excluded.address, citizen_locations.address),
          village = COALESCE(excluded.village, citizen_locations.village),
          gram_panchayat = COALESCE(excluded.gram_panchayat, citizen_locations.gram_panchayat),
          taluk = COALESCE(excluded.taluk, citizen_locations.taluk),
          district = COALESCE(excluded.district, citizen_locations.district),
          state = COALESCE(excluded.state, citizen_locations.state),
          pincode = COALESCE(excluded.pincode, citizen_locations.pincode),
          country = COALESCE(excluded.country, citizen_locations.country),
          location_source = 'LIVE_TRACKING',
          tracking_status = 'ACTIVE',
          consent_status = 'GRANTED',
          expires_at = excluded.expires_at,
          last_updated = excluded.last_updated`
      ).run(
        citizenCode,
        realId,
        liveLat,
        liveLng,
        liveAcc,
        liveAddress,
        liveVillage,
        livePanchayat,
        liveTaluk,
        liveDistrict,
        liveState,
        livePincode,
        liveCountry,
        expiresAt,
        tsCandidate
      );

      db.prepare(
        `INSERT INTO location_history_logs (
          complaint_id, citizen_id, latitude, longitude, accuracy, tracking_status, recorded_at
        ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)`
      ).run(realId, citizenCode, liveLat, liveLng, liveAcc, tsCandidate);

      if (prevStatus !== 'ACTIVE') {
        logAdminAudit(
          String(existing.email || citizenCode),
          citizenCode,
          'CITIZEN_TRACKING_START',
          realId,
          `Citizen granted consent and started live location sharing for ${realId} (expires ${expiresAt})`
        );
      }

      const updatedDto = fetchFullAdminComplaintById(realId);
      if (updatedDto) {
        broadcastAdminEvent({ type: 'complaint:location_updated', complaint: updatedDto });
      }

      res.json({
        message: 'Live Tracking Active',
        complaintId: realId,
        trackingEnabled: true,
        trackingStatus: 'ACTIVE',
        consentStatus: 'GRANTED',
        trackingExpiresAt: expiresAt,
        liveLatitude: liveLat,
        liveLongitude: liveLng,
        liveAccuracy: liveAcc,
        lastLocationUpdatedAt: tsCandidate,
      });
    }
  );

  // Citizen Appeal & Location/Identity Correction Endpoint
  router.post(
    '/complaints/:complaintId/appeal',
    optionalCitizen,
    async (req: AuthenticatedRequest, res: Response) => {
      const complaintId = String(req.params.complaintId || '').trim().toUpperCase();
      const existing = db
        .prepare(
          `SELECT c.complaint_id, c.user_id, c.village_name, c.location, c.district,
                  c.latitude, c.longitude, u.email, u.mobile_number, u.citizen_code
           FROM complaints c
           JOIN users u ON c.user_id = u.user_id
           WHERE UPPER(c.complaint_id) = ?`
        )
        .get(complaintId) as
        | {
            complaint_id: string;
            user_id: number;
            village_name: string;
            location: string;
            district: string | null;
            latitude: number | null;
            longitude: number | null;
            email: string;
            mobile_number: string;
            citizen_code: string | null;
          }
        | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Complaint not found.' });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const appealNote = String(body.appealNote || '').trim();
      const contactVerify = String(body.contactVerify || '').trim().toLowerCase();

      if (appealNote.length < 10 || appealNote.length > 1000) {
        res.status(400).json({ error: 'Please explain your correction or appeal in 10–1000 characters.' });
        return;
      }

      // Authorize via active Citizen session token OR matching email / last-4 mobile digits
      const ownsToken = Boolean(req.citizen && req.citizen.userId === existing.user_id);
      const matchesEmail = Boolean(contactVerify && contactVerify === existing.email.toLowerCase());
      const normExistingMobile = normalizeMobileNumber(existing.mobile_number);
      const matchesLast4 = Boolean(
        contactVerify &&
          normExistingMobile.length >= 4 &&
          contactVerify === normExistingMobile.slice(-4)
      );
      if (!ownsToken && !matchesEmail && !matchesLast4) {
        res.status(403).json({
          error:
            'Please verify ownership by entering the registered email address or last 4 digits of the complaint mobile number.',
        });
        return;
      }

      const nextVillage =
        typeof body.villageName === 'string' && body.villageName.trim().length >= 2
          ? body.villageName.trim().slice(0, 120)
          : existing.village_name;
      const nextLocation =
        typeof body.location === 'string' && body.location.trim().length >= 3
          ? body.location.trim().slice(0, 250)
          : existing.location;
      const nextLat = parseOptionalCoordinate(body.latitude, -90, 90);
      const nextLng = parseOptionalCoordinate(body.longitude, -180, 180);

      const finalLat = nextLat !== null && nextLat !== 'INVALID' ? nextLat : existing.latitude;
      const finalLng = nextLng !== null && nextLng !== 'INVALID' ? nextLng : existing.longitude;
      const nowIso = new Date().toISOString();

      db.prepare(
        `UPDATE complaints
         SET village_name = ?, location = ?, latitude = ?, longitude = ?, updated_at = ?
         WHERE complaint_id = ?`
      ).run(nextVillage, nextLocation, finalLat, finalLng, nowIso, existing.complaint_id);

      db.prepare(
        `UPDATE complaint_verifications
         SET admin_review_status = 'APPEAL_SUBMITTED',
             citizen_appeal_note = ?,
             appealed_at = ?,
             updated_at = ?
         WHERE complaint_id = ?`
      ).run(appealNote, nowIso, nowIso, existing.complaint_id);

      db.prepare(
        `INSERT INTO complaint_history (complaint_id, previous_status, new_status, admin_remarks, updated_by, updated_at)
         VALUES (?, NULL, 'Under Review', ?, 'Citizen Appeal', ?)`
      ).run(
        existing.complaint_id,
        `Citizen submitted verification correction/appeal: ${appealNote}`,
        nowIso
      );

      await createAndDispatchNotification({
        complaintId: existing.complaint_id,
        citizenCode: existing.citizen_code,
        recipientRole: 'ADMIN',
        notificationType: 'VERIFICATION_APPEAL',
        channel: 'IN_APP',
        recipient: 'ADMIN',
        subject: `Citizen Appeal Received — ${existing.complaint_id}`,
        message: `Citizen submitted location/verification correction for ${existing.complaint_id}: "${appealNote.slice(0, 120)}"`,
        dedupeKey: `ADMIN_APPEAL:${existing.complaint_id}:${nowIso}`,
      });

      const updatedDto = fetchFullAdminComplaintById(existing.complaint_id);
      if (updatedDto) {
        broadcastAdminEvent({ type: 'complaint:updated', complaint: updatedDto });
      }

      res.json({
        message: 'Your location update and verification appeal have been submitted for administrator review.',
        complaintId: existing.complaint_id,
      });
    }
  );

  // Complaint Submission with Citizen ID Verification, GPS Validation, Duplicate Detection, Risk Scoring & Real-Time Notifications
  router.post('/complaints', optionalCitizen, (req: AuthenticatedRequest, res: Response) => {
    upload.single('image')(req, res, (uploadErr) => {
      if (uploadErr) {
        if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
          res.status(400).json({ error: 'Uploaded image exceeds the maximum 5 MB limit.' });
          return;
        }
        if (uploadErr instanceof Error && uploadErr.message === 'INVALID_FILE_TYPE') {
          res.status(400).json({ error: 'Only JPG, JPEG, PNG, and WEBP image files are accepted.' });
          return;
        }
        res.status(400).json({ error: 'Failed to process uploaded image.' });
        return;
      }

      const cleanupUploadedFile = () => {
        if (req.file?.filename) {
          const target = path.resolve(UPLOADS_DIR, req.file.filename);
          if (target.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(target)) {
            fs.unlinkSync(target);
          }
        }
      };

      const runSubmission = async () => {
        const body = req.body as Record<string, string | undefined>;
        const title = (body.title || '').trim();
        const description = (body.description || '').trim();
        const category = (body.category || '').trim();
        const priority = (body.priority || '').trim();
        const location = (body.location || '').trim();
        const fullName = (body.fullName || '').trim();
        const email = (body.email || '').trim().toLowerCase();
        const mobileNumber = (body.mobileNumber || '').trim();
        const villageName = (body.villageName || '').trim();
        const panchayat = (body.panchayat || '').trim().slice(0, 120) || null;
        const taluk = (body.taluk || '').trim().slice(0, 120) || null;
        const district = (body.district || '').trim().slice(0, 120) || null;
        const state = (body.state || '').trim().slice(0, 120) || null;
        const pincode = (body.pincode || '').trim().slice(0, 20) || null;
        const country = (body.country || '').trim().slice(0, 120) || null;
        const trackingEnabled =
          body.trackingEnabled === '1' || body.trackingEnabled === 'true';
        const locationVerifiedFlag =
          body.locationVerified === '1' || body.locationVerified === 'true';
        const gpsReverseDistrict = (body.gpsReverseDistrict || '').trim() || null;
        const gpsReverseVillage = (body.gpsReverseVillage || '').trim() || null;

        const parsedLat = parseOptionalCoordinate(body.latitude, -90, 90);
        const parsedLng = parseOptionalCoordinate(body.longitude, -180, 180);
        const parsedDeviceLat = parseOptionalCoordinate(body.deviceLatitude, -90, 90);
        const parsedDeviceLng = parseOptionalCoordinate(body.deviceLongitude, -180, 180);
        const parsedAccuracy = parseOptionalAccuracy(body.locationAccuracy);
        const rawSource = (body.locationSource || '').trim().toUpperCase();

        const errors: Record<string, string> = {};
        if (title.length < 5 || title.length > 160) {
          errors.title = 'Complaint title must be between 5 and 160 characters.';
        }
        if (description.length < 15 || description.length > 3000) {
          errors.description = 'Description must be between 15 and 3000 characters.';
        }
        if (!VALID_CATEGORIES.includes(category as (typeof VALID_CATEGORIES)[number])) {
          errors.category = 'Please choose a valid complaint category.';
        }
        if (!VALID_PRIORITIES.includes(priority as (typeof VALID_PRIORITIES)[number])) {
          errors.priority = 'Please select a valid priority level.';
        }
        if (location.length < 3 || location.length > 250) {
          errors.location = 'Location or landmark address is required.';
        }
        if (fullName.length < 2 || fullName.length > 120) {
          errors.fullName = 'Full name is required.';
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          errors.email = 'Please enter a valid email address.';
        }
        if (!/^[0-9+\-\s()]{8,16}$/.test(mobileNumber)) {
          errors.mobileNumber = 'Please enter a valid mobile number (8–16 digits).';
        }
        if (villageName.length < 2 || villageName.length > 120) {
          errors.villageName = 'Village name is required.';
        }
        if (parsedLat === 'INVALID' || parsedLng === 'INVALID' || (parsedLat === null) !== (parsedLng === null)) {
          errors.gps = 'Invalid GPS coordinates provided.';
        }
        if (parsedAccuracy === 'INVALID') {
          errors.gps = 'Invalid GPS accuracy value.';
        }

        if (Object.keys(errors).length > 0) {
          cleanupUploadedFile();
          res.status(400).json({ error: 'Please correct the highlighted form fields.', fieldErrors: errors });
          return;
        }

        const latitude = parsedLat === 'INVALID' ? null : parsedLat;
        const longitude = parsedLng === 'INVALID' ? null : parsedLng;
        const deviceLatitude = parsedDeviceLat === 'INVALID' ? null : parsedDeviceLat;
        const deviceLongitude = parsedDeviceLng === 'INVALID' ? null : parsedDeviceLng;
        const locationAccuracy = parsedAccuracy === 'INVALID' ? null : parsedAccuracy;
        const locationSource =
          latitude !== null && longitude !== null
            ? VALID_LOCATION_SOURCES.includes(rawSource as (typeof VALID_LOCATION_SOURCES)[number]) &&
              rawSource !== 'NONE'
              ? rawSource
              : 'GPS'
            : 'NONE';

        const nowIso = new Date().toISOString();
        const imagePath = req.file ? `/uploads/${req.file.filename}` : null;
        const imageHash = computeFileSha256(req.file?.path);
        const normMobile = normalizeMobileNumber(mobileNumber);

        let userId: number;
        let citizenCode: string;
        let mobileVerified = false;

        if (req.citizen) {
          // Authenticated citizen session token supplied
          const tokenNormMobile = normalizeMobileNumber(req.citizen.mobileNumber);
          if (tokenNormMobile && normMobile && tokenNormMobile !== normMobile) {
            cleanupUploadedFile();
            res.status(403).json({
              error: 'Submitted mobile number does not match your verified Citizen ID session.',
            });
            return;
          }
          userId = req.citizen.userId;
          citizenCode = req.citizen.citizenCode;
          mobileVerified = true;
          db.prepare('UPDATE users SET full_name = ?, email = ? WHERE user_id = ?').run(
            fullName,
            email,
            userId
          );
        } else {
          const existingUser = db
            .prepare(
              `SELECT user_id, citizen_code, full_name, mobile_number, mobile_verified, role
               FROM users WHERE email = ?`
            )
            .get(email) as
            | {
                user_id: number;
                citizen_code: string | null;
                full_name: string;
                mobile_number: string;
                mobile_verified: number;
                role: string;
              }
            | undefined;

          if (existingUser) {
            if (existingUser.role === 'ADMIN') {
              cleanupUploadedFile();
              res.status(403).json({
                error: 'Cannot submit citizen complaints using an administrator account email.',
              });
              return;
            }
            // Prevent unauthorized submission under a verified citizen account using mismatched identity
            if (
              existingUser.mobile_verified === 1 &&
              normalizeMobileNumber(existingUser.mobile_number) !== normMobile
            ) {
              cleanupUploadedFile();
              res.status(403).json({
                error:
                  'This email is linked to a verified Citizen ID with a different mobile number. Please verify via OTP or use your own details.',
              });
              return;
            }
            userId = existingUser.user_id;
            citizenCode = existingUser.citizen_code || generateCitizenCode(userId, nowIso);
            mobileVerified = existingUser.mobile_verified === 1 && normalizeMobileNumber(existingUser.mobile_number) === normMobile;
            db.prepare('UPDATE users SET citizen_code = ?, full_name = ?, mobile_number = ? WHERE user_id = ?').run(
              citizenCode,
              fullName,
              mobileNumber,
              userId
            );
          } else {
            const userInsert = db
              .prepare(
                `INSERT INTO users (full_name, email, mobile_number, password, role, mobile_verified, created_at)
                 VALUES (?, ?, ?, 'CITIZEN_NO_LOGIN', 'CITIZEN', 0, ?)`
              )
              .run(fullName, email, mobileNumber, nowIso);
            userId = Number(userInsert.lastInsertRowid);
            citizenCode = generateCitizenCode(userId, nowIso);
            db.prepare('UPDATE users SET citizen_code = ? WHERE user_id = ?').run(citizenCode, userId);
          }
        }

        const assessment = assessComplaintVerification({
          userId,
          mobileNumber,
          mobileVerified,
          title,
          description,
          category,
          location,
          villageName,
          district,
          latitude,
          longitude,
          deviceLatitude,
          deviceLongitude,
          locationSource,
          locationAccuracy,
          gpsReverseDistrict,
          gpsReverseVillage,
          imageHash,
        });

        if (assessment.rateLimited) {
          cleanupUploadedFile();
          res.status(429).json({
            error:
              'Too many complaints submitted in a short window from this account/mobile number. Please wait before submitting another report.',
          });
          return;
        }

        const complaintId = generateComplaintId();
        const isLocationVerified =
          locationVerifiedFlag ||
          (latitude !== null && longitude !== null && locationSource !== 'NONE')
            ? 1
            : 0;
        const isTrackingEnabled = trackingEnabled && deviceLatitude !== null && deviceLongitude !== null ? 1 : 0;
        const initialTrackingStatus = isTrackingEnabled ? 'ACTIVE' : 'STOPPED';
        const initialConsentStatus = isTrackingEnabled ? 'GRANTED' : 'REVOKED';
        const initialExpiresAt = isTrackingEnabled
          ? new Date(Date.now() + 120 * 60 * 1000).toISOString()
          : null;
        const liveLatVal = isTrackingEnabled ? deviceLatitude : null;
        const liveLngVal = isTrackingEnabled ? deviceLongitude : null;
        const liveAccVal = isTrackingEnabled ? locationAccuracy : null;

        db.prepare(
          `INSERT INTO complaints (
            complaint_id, title, description, category, priority, location, village_name,
            panchayat, taluk, latitude, longitude, device_latitude, device_longitude,
            live_latitude, live_longitude, live_accuracy, tracking_enabled, tracking_status,
            consent_status, tracking_expires_at, location_verified,
            last_location_updated_at, location_accuracy, location_source, district, state, pincode, country,
            image_path, image_hash, user_id, assigned_department, assigned_officer,
            status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'Submitted', ?, ?)`
        ).run(
          complaintId,
          title,
          description,
          category,
          priority,
          location,
          villageName,
          panchayat,
          taluk,
          latitude,
          longitude,
          deviceLatitude,
          deviceLongitude,
          liveLatVal,
          liveLngVal,
          liveAccVal,
          isTrackingEnabled,
          initialTrackingStatus,
          initialConsentStatus,
          initialExpiresAt,
          isLocationVerified,
          nowIso,
          locationAccuracy,
          locationSource,
          district,
          state,
          pincode,
          country,
          imagePath,
          imageHash,
          userId,
          nowIso,
          nowIso
        );

        db.prepare(
          `INSERT INTO complaint_gps_tracking (
            citizen_id, complaint_id, latitude, longitude, original_latitude, original_longitude,
            gps_accuracy, location_source, village, panchayat, taluk, district, state, pincode,
            country, tracking_enabled, location_verified, last_updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          citizenCode,
          complaintId,
          isTrackingEnabled && liveLatVal !== null ? liveLatVal : latitude,
          isTrackingEnabled && liveLngVal !== null ? liveLngVal : longitude,
          latitude,
          longitude,
          locationAccuracy,
          locationSource,
          villageName,
          panchayat,
          taluk,
          district,
          state,
          pincode,
          country,
          isTrackingEnabled,
          isLocationVerified,
          nowIso
        );

        db.prepare(
          `INSERT INTO citizen_locations (
            citizen_id, complaint_id, latitude, longitude, accuracy, address, village,
            gram_panchayat, taluk, district, state, pincode, country, location_source,
            tracking_status, consent_status, expires_at, last_updated
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          citizenCode,
          complaintId,
          isTrackingEnabled && liveLatVal !== null ? liveLatVal : latitude,
          isTrackingEnabled && liveLngVal !== null ? liveLngVal : longitude,
          locationAccuracy,
          location,
          villageName,
          panchayat,
          taluk,
          district,
          state,
          pincode,
          country || 'India',
          locationSource,
          initialTrackingStatus,
          initialConsentStatus,
          initialExpiresAt,
          nowIso
        );

        db.prepare(
          `INSERT INTO complaint_history (
            complaint_id, previous_status, new_status, admin_remarks, updated_by, updated_at
          ) VALUES (?, NULL, 'Submitted', ?, 'Citizen Portal', ?)`
        ).run(
          complaintId,
          assessment.riskScore >= 60
            ? 'Complaint registered and flagged for verification review by Panchayat desk.'
            : 'Complaint submitted and awaiting initial Panchayat review.',
          nowIso
        );

        db.prepare(
          `INSERT INTO complaint_verifications (
            complaint_id, citizen_code, mobile_verification_status, gps_verification_status,
            duplicate_detection_status, risk_score, risk_level, verification_reasons_json,
            admin_review_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          complaintId,
          citizenCode,
          assessment.mobileVerificationStatus,
          assessment.gpsVerificationStatus,
          assessment.duplicateDetectionStatus,
          assessment.riskScore,
          assessment.riskLevel,
          JSON.stringify(assessment.reasons),
          assessment.adminReviewStatus,
          nowIso,
          nowIso
        );

        if (assessment.duplicates.length > 0) {
          const insertDup = db.prepare(
            `INSERT INTO duplicate_links (
              source_complaint_id, target_complaint_id, similarity_score, match_reasons_json,
              link_type, created_by, created_at
            ) VALUES (?, ?, ?, ?, 'DETECTED', 'SYSTEM', ?)`
          );
          for (const dup of assessment.duplicates) {
            insertDup.run(
              complaintId,
              dup.targetComplaintId,
              dup.similarityScore,
              JSON.stringify(dup.matchReasons),
              nowIso
            );
          }
        }

        // Dispatch Citizen Lifecycle Notifications (IN_APP, SMS, EMAIL)
        await dispatchComplaintLifecycleNotifications({
          eventType: 'SUBMITTED',
          complaintId,
          title,
          description,
          category,
          villageName,
          location,
          latitude,
          longitude,
          createdAt: nowIso,
          status: 'Submitted',
          userId,
          citizenCode,
          citizenName: fullName,
          citizenMobile: mobileNumber,
          citizenEmail: email,
          eventNonce: nowIso,
        });

        // Dispatch Admin Real-Time Alerts
        await createAndDispatchNotification({
          complaintId,
          citizenCode,
          recipientRole: 'ADMIN',
          notificationType: 'NEW_COMPLAINT',
          channel: 'IN_APP',
          recipient: 'ADMIN',
          subject: `New Complaint Registered — ${complaintId}`,
          message: `${category} issue in ${villageName}: "${title}" (Risk: ${assessment.riskScore}/100 - ${assessment.riskLevel})`,
          dedupeKey: `ADMIN_NEW:${complaintId}`,
        });

        if (assessment.riskScore >= 60) {
          await createAndDispatchNotification({
            complaintId,
            citizenCode,
            recipientRole: 'ADMIN',
            notificationType: 'HIGH_RISK_COMPLAINT',
            channel: 'IN_APP',
            recipient: 'ADMIN',
            subject: `${assessment.riskLevel} Flagged — ${complaintId}`,
            message: `Complaint ${complaintId} scored ${assessment.riskScore}/100 (${assessment.riskLevel}). Reasons: ${assessment.reasons.join('; ')}`,
            dedupeKey: `ADMIN_RISK:${complaintId}`,
          });
        }

        if (assessment.duplicateDetectionStatus === 'POSSIBLE_DUPLICATE') {
          await createAndDispatchNotification({
            complaintId,
            citizenCode,
            recipientRole: 'ADMIN',
            notificationType: 'DUPLICATE_DETECTED',
            channel: 'IN_APP',
            recipient: 'ADMIN',
            subject: `Possible Duplicate Detected — ${complaintId}`,
            message: `${complaintId} matches ${assessment.duplicates[0]?.targetComplaintId} (${Math.round((assessment.duplicates[0]?.similarityScore ?? 0) * 100)}% similarity).`,
            dedupeKey: `ADMIN_DUP:${complaintId}`,
          });
        }

        if (assessment.gpsVerificationStatus === 'SUSPICIOUS_GPS') {
          await createAndDispatchNotification({
            complaintId,
            citizenCode,
            recipientRole: 'ADMIN',
            notificationType: 'GPS_VERIFICATION_FAILED',
            channel: 'IN_APP',
            recipient: 'ADMIN',
            subject: `GPS Verification Alert — ${complaintId}`,
            message: `GPS location mismatch detected for ${complaintId} in ${villageName}. Human review recommended.`,
            dedupeKey: `ADMIN_GPS:${complaintId}`,
          });
        }

        const createdAdminDto = fetchFullAdminComplaintById(complaintId);
        if (createdAdminDto) {
          broadcastAdminEvent({ type: 'complaint:created', complaint: createdAdminDto });
        }

        res.status(201).json({
          message: 'Your complaint has been registered successfully.',
          complaintId,
          citizenCode,
          status: 'Submitted',
          createdAt: nowIso,
          imagePath,
          locationData: {
            latitude,
            longitude,
            accuracy: locationAccuracy,
            source: locationSource,
          },
          googleMapsLinks: buildGoogleMapsLinks(latitude, longitude, liveLatVal, liveLngVal),
          verification: {
            citizenCode,
            mobileVerificationStatus: assessment.mobileVerificationStatus,
            gpsVerificationStatus: assessment.gpsVerificationStatus,
            duplicateDetectionStatus: assessment.duplicateDetectionStatus,
            riskScore: assessment.riskScore,
            riskLevel: assessment.riskLevel,
            adminReviewStatus: assessment.adminReviewStatus,
            reasons: assessment.reasons,
          },
        });
      };

      runSubmission().catch((err) => {
        cleanupUploadedFile();
        console.error('Complaint submission error:', err);
        if (!res.headersSent) {
          res.status(500).json({ error: 'Unable to save complaint at this time. Please try again.' });
        }
      });
    });
  });

  // --- Admin Auth & Management Endpoints ---

  router.get('/admin/auth-status', (_req: Request, res: Response) => {
    const adminRow = db
      .prepare("SELECT user_id, email FROM users WHERE role = 'ADMIN' LIMIT 1")
      .get() as { user_id: number; email: string } | undefined;

    if (adminRow) {
      res.json({ setupRequired: false, envConfigured: false });
      return;
    }

    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const envEmail = process.env.ADMIN_EMAIL?.trim();
    if (envPasscode) {
      res.json({
        setupRequired: false,
        envConfigured: true,
        adminEmailHint: envEmail || 'admin@gramseva.gov.in',
      });
      return;
    }

    res.json({ setupRequired: true, envConfigured: false });
  });

  router.post('/admin/setup', (req: Request, res: Response) => {
    if (process.env.ADMIN_PASSCODE?.trim()) {
      res.status(409).json({ error: 'Administrator credentials are already configured via environment secrets.' });
      return;
    }

    const existingAdmin = db
      .prepare("SELECT user_id FROM users WHERE role = 'ADMIN' LIMIT 1")
      .get() as { user_id: number } | undefined;

    if (existingAdmin) {
      res.status(409).json({ error: 'An administrator account has already been claimed. Please sign in.' });
      return;
    }

    const { fullName, email, password, mobileNumber } = (req.body || {}) as Record<string, string | undefined>;
    const cleanName = (fullName || '').trim();
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanPass = password || '';
    const cleanMobile = (mobileNumber || '9800000000').trim();

    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Administrator full name is required.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid administrator email address.' });
      return;
    }
    if (cleanPass.length < 8) {
      res.status(400).json({ error: 'Administrator password must be at least 8 characters long.' });
      return;
    }

    const hashed = hashPassword(cleanPass);
    const nowIso = new Date().toISOString();

    const existingEmail = db
      .prepare('SELECT user_id FROM users WHERE email = ?')
      .get(cleanEmail) as { user_id: number } | undefined;

    let adminId: number;
    if (existingEmail) {
      db.prepare("UPDATE users SET full_name = ?, mobile_number = ?, password = ?, role = 'ADMIN' WHERE user_id = ?").run(
        cleanName,
        cleanMobile,
        hashed,
        existingEmail.user_id
      );
      adminId = existingEmail.user_id;
    } else {
      const insertRes = db
        .prepare(
          `INSERT INTO users (full_name, email, mobile_number, password, role, created_at)
           VALUES (?, ?, ?, ?, 'ADMIN', ?)`
        )
        .run(cleanName, cleanEmail, cleanMobile, hashed, nowIso);
      adminId = Number(insertRes.lastInsertRowid);
    }

    const token = signAdminToken({
      userId: adminId,
      email: cleanEmail,
      fullName: cleanName,
      role: 'ADMIN',
    });

    res.status(201).json({
      token,
      admin: { userId: adminId, fullName: cleanName, email: cleanEmail, role: 'ADMIN' },
    });
  });

  router.post('/admin/login', (req: Request, res: Response) => {
    const { email, password } = (req.body || {}) as Record<string, string | undefined>;
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanPass = password || '';

    if (!cleanEmail || !cleanPass) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const anyDbAdmin = db
      .prepare("SELECT user_id FROM users WHERE role = 'ADMIN' LIMIT 1")
      .get() as { user_id: number } | undefined;

    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();

    if (!anyDbAdmin && envPasscode) {
      if (envEmail && !safeCompareStrings(cleanEmail, envEmail)) {
        res.status(401).json({ error: 'Invalid administrator credentials.' });
        return;
      }
      if (!safeCompareStrings(cleanPass, envPasscode)) {
        res.status(401).json({ error: 'Invalid administrator credentials.' });
        return;
      }
      const token = signAdminToken({
        userId: 0,
        email: cleanEmail,
        fullName: 'Panchayat Administrator',
        role: 'ADMIN',
      });
      res.json({
        token,
        admin: { userId: 0, fullName: 'Panchayat Administrator', email: cleanEmail, role: 'ADMIN' },
      });
      return;
    }

    const adminRow = db
      .prepare("SELECT user_id, full_name, email, password, role FROM users WHERE email = ? AND role = 'ADMIN'")
      .get(cleanEmail) as
      | { user_id: number; full_name: string; email: string; password: string; role: string }
      | undefined;

    if (!adminRow || !verifyPassword(cleanPass, adminRow.password)) {
      res.status(401).json({ error: 'Invalid administrator email or password.' });
      return;
    }

    const token = signAdminToken({
      userId: adminRow.user_id,
      email: adminRow.email,
      fullName: adminRow.full_name,
      role: 'ADMIN',
    });

    res.json({
      token,
      admin: { userId: adminRow.user_id, fullName: adminRow.full_name, email: adminRow.email, role: 'ADMIN' },
    });
  });

  router.get('/admin/me', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    res.json({ admin: req.admin });
  });

  router.patch('/admin/account', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const { fullName, email, newPassword } = (req.body || {}) as Record<string, string | undefined>;
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanName = (fullName || req.admin?.fullName || 'Panchayat Administrator').trim();
    const cleanPassword = newPassword || '';

    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid administrator email address.' });
      return;
    }
    if (cleanPassword && cleanPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }

    const existingAdmin = db
      .prepare("SELECT user_id, password FROM users WHERE role = 'ADMIN' LIMIT 1")
      .get() as { user_id: number; password: string } | undefined;

    if (!existingAdmin && !cleanPassword) {
      res.status(400).json({ error: 'Please provide a password (minimum 8 characters) for the administrator account.' });
      return;
    }

    const conflictUser = db
      .prepare('SELECT user_id FROM users WHERE email = ? AND user_id != ?')
      .get(cleanEmail, existingAdmin?.user_id ?? -1) as { user_id: number } | undefined;

    if (conflictUser) {
      res.status(409).json({ error: 'That email address is already associated with another account.' });
      return;
    }

    let adminId: number;
    if (existingAdmin) {
      const nextPasswordHash = cleanPassword ? hashPassword(cleanPassword) : existingAdmin.password;
      db.prepare('UPDATE users SET full_name = ?, email = ?, password = ? WHERE user_id = ?').run(
        cleanName,
        cleanEmail,
        nextPasswordHash,
        existingAdmin.user_id
      );
      adminId = existingAdmin.user_id;
    } else {
      const nowIso = new Date().toISOString();
      const insertRes = db
        .prepare(
          `INSERT INTO users (full_name, email, mobile_number, password, role, created_at)
           VALUES (?, ?, '9800000000', ?, 'ADMIN', ?)`
        )
        .run(cleanName, cleanEmail, hashPassword(cleanPassword), nowIso);
      adminId = Number(insertRes.lastInsertRowid);
    }

    const token = signAdminToken({
      userId: adminId,
      email: cleanEmail,
      fullName: cleanName,
      role: 'ADMIN',
    });

    res.json({
      message: 'Administrator account credentials updated.',
      token,
      admin: { userId: adminId, fullName: cleanName, email: cleanEmail, role: 'ADMIN' },
    });
  });

  function queryAdminComplaints(query: Request['query']) {
    expireStaleTrackingSessions();
    const search = String(query.search || '').trim().toLowerCase();
    const category = String(query.category || '').trim();
    const priority = String(query.priority || '').trim();
    const village = String(query.village || '').trim();
    const district = String(query.district || '').trim();
    const status = String(query.status || '').trim();
    const dateFrom = String(query.dateFrom || '').trim();
    const dateTo = String(query.dateTo || '').trim();
    const gpsFilter = String(query.gpsFilter || '').trim().toUpperCase();
    const riskFilter = String(query.riskLevel || '').trim();

    const conditions: string[] = [];
    const params: string[] = [];

    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        '(LOWER(c.complaint_id) LIKE ? OR LOWER(c.title) LIKE ? OR LOWER(c.location) LIKE ? OR LOWER(c.village_name) LIKE ? OR LOWER(COALESCE(c.district, \'\')) LIKE ? OR LOWER(u.full_name) LIKE ? OR LOWER(COALESCE(u.citizen_code, \'\')) LIKE ?)'
      );
      params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern);
    }
    if (category && category !== 'ALL') {
      conditions.push('c.category = ?');
      params.push(category);
    }
    if (priority && priority !== 'ALL') {
      conditions.push('c.priority = ?');
      params.push(priority);
    }
    if (village && village !== 'ALL') {
      conditions.push('c.village_name = ?');
      params.push(village);
    }
    if (district && district !== 'ALL') {
      conditions.push('c.district = ?');
      params.push(district);
    }
    if (status && status !== 'ALL') {
      conditions.push('c.status = ?');
      params.push(status);
    }
    if (riskFilter && riskFilter !== 'ALL') {
      conditions.push('v.risk_level = ?');
      params.push(riskFilter);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      conditions.push('c.created_at >= ?');
      params.push(`${dateFrom}T00:00:00.000Z`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      conditions.push('c.created_at <= ?');
      params.push(`${dateTo}T23:59:59.999Z`);
    }
    if (gpsFilter === 'TAGGED') {
      conditions.push('c.latitude IS NOT NULL AND c.longitude IS NOT NULL');
    } else if (gpsFilter === 'UNTAGGED') {
      conditions.push('(c.latitude IS NULL OR c.longitude IS NULL)');
    } else if (gpsFilter === 'ACTIVE_LIVE') {
      conditions.push("c.tracking_status = 'ACTIVE'");
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const sql = `
      SELECT c.complaint_id, c.title, c.description, c.category, c.priority,
             c.location, c.village_name, c.panchayat, c.taluk,
             c.latitude, c.longitude, c.device_latitude, c.device_longitude,
             c.live_latitude, c.live_longitude, c.live_accuracy,
             c.tracking_enabled, c.tracking_status, c.consent_status, c.tracking_expires_at,
             c.location_verified, c.last_location_updated_at,
             c.location_accuracy, c.location_source, c.district, c.state, c.pincode, c.country,
             c.image_path, c.merged_into_id, c.assigned_department, c.assigned_officer,
             c.status, c.created_at, c.updated_at,
             u.full_name AS citizen_name, u.email AS citizen_email,
             u.mobile_number AS citizen_mobile, u.citizen_code AS user_citizen_code,
             v.citizen_code, v.mobile_verification_status, v.gps_verification_status,
             v.duplicate_detection_status, v.risk_score, v.risk_level,
             v.verification_reasons_json, v.admin_review_status,
             v.citizen_appeal_note, v.appealed_at, v.reviewed_by, v.reviewed_at
      FROM complaints c
      JOIN users u ON c.user_id = u.user_id
      LEFT JOIN complaint_verifications v ON c.complaint_id = v.complaint_id
      ${whereClause}
      ORDER BY c.created_at DESC
    `;

    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    return rows.map((row) => buildAdminComplaintDto(row, true));
  }

  router.get('/admin/complaints', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const complaints = queryAdminComplaints(req.query);
    res.json({
      complaints,
      stats: computeDashboardStats(),
      locationAnalytics: computeLocationAnalytics(complaints),
    });
  });

  router.get('/admin/complaints/locations', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const complaints = queryAdminComplaints(req.query);
    const adminEmail = req.admin?.email || 'admin';
    const activeSessions = complaints.filter(
      (c) => c.trackingStatus === 'ACTIVE' || c.trackingEnabled
    ).length;

    const lastAudit = LAST_ADMIN_LOCATION_AUDIT_MS.get(adminEmail) ?? 0;
    if (Date.now() - lastAudit > 5 * 60 * 1000) {
      LAST_ADMIN_LOCATION_AUDIT_MS.set(adminEmail, Date.now());
      logAdminAudit(
        adminEmail,
        req.admin?.fullName || 'Panchayat Administrator',
        'VIEW_LIVE_LOCATIONS',
        null,
        `Viewed GPS complaint tracking map (${complaints.length} complaints, ${activeSessions} active live sessions)`
      );
    }

    res.json({
      locations: complaints,
      analytics: computeLocationAnalytics(complaints),
    });
  });

  router.get('/admin/complaints/:complaintId', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.complaintId || '').trim();
    const complaintDto = fetchFullAdminComplaintById(id);

    if (!complaintDto) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }

    const historyRows = db
      .prepare(
        `SELECT history_id, previous_status, new_status, admin_remarks, updated_by, updated_at
         FROM complaint_history
         WHERE complaint_id = ?
         ORDER BY updated_at ASC, history_id ASC`
      )
      .all(id) as Array<Record<string, unknown>>;

    res.json({
      complaint: complaintDto,
      history: historyRows.map((h) => ({
        historyId: h.history_id,
        previousStatus: h.previous_status,
        newStatus: h.new_status,
        adminRemarks: h.admin_remarks,
        updatedBy: h.updated_by,
        updatedAt: h.updated_at,
      })),
    });
  });

  router.get('/admin/complaints/:complaintId/location', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.complaintId || '').trim();
    const complaintDto = fetchFullAdminComplaintById(id);
    if (!complaintDto) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }
    if (complaintDto.trackingEnabled || complaintDto.trackingStatus === 'ACTIVE') {
      logAdminAudit(
        req.admin?.email || 'admin',
        req.admin?.fullName || 'Panchayat Administrator',
        'VIEW_LIVE_LOCATION',
        id,
        `Inspected live citizen location for ${id}`
      );
    }
    res.json({ complaint: complaintDto });
  });

  router.patch('/admin/complaints/:complaintId/location', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.complaintId || '').trim();
    const existing = db
      .prepare('SELECT complaint_id FROM complaints WHERE complaint_id = ?')
      .get(id) as { complaint_id: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const lat = parseOptionalCoordinate(body.latitude, -90, 90);
    const lng = parseOptionalCoordinate(body.longitude, -180, 180);
    const accuracy = parseOptionalAccuracy(body.locationAccuracy);
    const rawSource = String(body.locationSource || 'MANUAL').trim().toUpperCase();
    const district = typeof body.district === 'string' ? body.district.trim().slice(0, 120) || null : null;
    const state = typeof body.state === 'string' ? body.state.trim().slice(0, 120) || null : null;
    const pincode = typeof body.pincode === 'string' ? body.pincode.trim().slice(0, 20) || null : null;

    if (lat === null || lng === null || lat === 'INVALID' || lng === 'INVALID' || accuracy === 'INVALID') {
      res.status(400).json({ error: 'Valid latitude and longitude coordinates are required.' });
      return;
    }

    const source =
      VALID_LOCATION_SOURCES.includes(rawSource as (typeof VALID_LOCATION_SOURCES)[number]) && rawSource !== 'NONE'
        ? rawSource
        : 'MANUAL';

    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE complaints
       SET latitude = ?, longitude = ?, location_accuracy = ?, location_source = ?,
           district = COALESCE(?, district), state = COALESCE(?, state), pincode = COALESCE(?, pincode),
           location_verified = 1, last_location_updated_at = ?, updated_at = ?
       WHERE complaint_id = ?`
    ).run(lat, lng, accuracy, source, district, state, pincode, nowIso, nowIso, id);

    db.prepare(
      `UPDATE complaint_gps_tracking
       SET original_latitude = ?, original_longitude = ?,
           latitude = CASE WHEN tracking_enabled = 1 THEN latitude ELSE ? END,
           longitude = CASE WHEN tracking_enabled = 1 THEN longitude ELSE ? END,
           gps_accuracy = ?, location_source = ?,
           district = COALESCE(?, district), state = COALESCE(?, state), pincode = COALESCE(?, pincode),
           location_verified = 1, last_updated_at = ?
       WHERE complaint_id = ?`
    ).run(lat, lng, lat, lng, accuracy, source, district, state, pincode, nowIso, id);

    logAdminAudit(
      req.admin?.email || 'admin',
      req.admin?.fullName || 'Panchayat Administrator',
      'UPDATE_GPS_LOCATION',
      id,
      `Updated coordinates to ${lat}, ${lng} (${source})`
    );

    const updatedDto = fetchFullAdminComplaintById(id);
    if (updatedDto) {
      broadcastAdminEvent({ type: 'complaint:location_updated', complaint: updatedDto });
    }

    res.json({ message: 'Complaint GPS coordinates updated.', complaint: updatedDto });
  });

  router.patch('/admin/complaints/:complaintId', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.complaintId || '').trim();
    const existing = db
      .prepare(
        `SELECT c.complaint_id, c.title, c.description, c.category, c.village_name, c.location,
                c.latitude, c.longitude, c.created_at, c.status, c.assigned_department, c.assigned_officer,
                c.user_id, u.full_name AS citizen_name, u.email AS citizen_email,
                u.mobile_number AS citizen_mobile, u.citizen_code
         FROM complaints c
         JOIN users u ON c.user_id = u.user_id
         WHERE c.complaint_id = ?`
      )
      .get(id) as
      | {
          complaint_id: string;
          title: string;
          description: string;
          category: string;
          village_name: string;
          location: string;
          latitude: number | null;
          longitude: number | null;
          created_at: string;
          status: string;
          assigned_department: string | null;
          assigned_officer: string | null;
          user_id: number;
          citizen_name: string;
          citizen_email: string;
          citizen_mobile: string;
          citizen_code: string | null;
        }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }

    const { status, assignedDepartment, assignedOfficer, adminRemarks } = (req.body || {}) as Record<
      string,
      string | undefined
    >;
    const nextStatus = (status || existing.status).trim();
    const nextDepartment =
      assignedDepartment !== undefined ? assignedDepartment.trim() || null : existing.assigned_department;
    const nextOfficer =
      assignedOfficer !== undefined ? assignedOfficer.trim().slice(0, 120) || null : existing.assigned_officer;
    const remarks = (adminRemarks || '').trim();

    if (!VALID_STATUSES.includes(nextStatus as (typeof VALID_STATUSES)[number])) {
      res.status(400).json({ error: 'Invalid complaint status selected.' });
      return;
    }
    if (remarks.length > 1000) {
      res.status(400).json({ error: 'Administrator remarks must not exceed 1000 characters.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const updatedBy = req.admin?.fullName || 'Panchayat Administrator';

    db.prepare(
      `UPDATE complaints
       SET status = ?, assigned_department = ?, assigned_officer = ?, updated_at = ?
       WHERE complaint_id = ?`
    ).run(nextStatus, nextDepartment, nextOfficer, nowIso, id);

    const assignmentDetails = [
      nextDepartment ? `Department: ${nextDepartment}` : '',
      nextOfficer ? `Officer: ${nextOfficer}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const historyRemark =
      remarks ||
      (assignmentDetails
        ? `Status updated to ${nextStatus}. ${assignmentDetails}.`
        : `Status updated to ${nextStatus}.`);

    db.prepare(
      `INSERT INTO complaint_history (
        complaint_id, previous_status, new_status, admin_remarks, updated_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, existing.status, nextStatus, historyRemark, updatedBy, nowIso);

    logAdminAudit(
      req.admin?.email || 'admin',
      updatedBy,
      'UPDATE_COMPLAINT_STATUS',
      id,
      `Status ${existing.status} -> ${nextStatus}; Dept: ${nextDepartment || 'Unassigned'}; Officer: ${nextOfficer || 'Unassigned'}`
    );

    const statusEventMap: Record<
      string,
      'SUBMITTED' | 'UNDER_REVIEW' | 'ASSIGNED' | 'IN_PROGRESS' | 'RESOLVED' | 'REJECTED' | null
    > = {
      Submitted: null,
      'Under Review': 'UNDER_REVIEW',
      Assigned: 'ASSIGNED',
      'In Progress': 'IN_PROGRESS',
      Resolved: 'RESOLVED',
      Rejected: 'REJECTED',
    };

    const eventType =
      statusEventMap[nextStatus] ??
      (nextDepartment !== existing.assigned_department || nextOfficer !== existing.assigned_officer
        ? 'ASSIGNED'
        : null);

    if (eventType) {
      await dispatchComplaintLifecycleNotifications({
        eventType,
        complaintId: id,
        title: existing.title,
        description: existing.description,
        category: existing.category,
        villageName: existing.village_name,
        location: existing.location,
        latitude: existing.latitude,
        longitude: existing.longitude,
        createdAt: existing.created_at,
        status: nextStatus,
        assignedDepartment: nextDepartment,
        assignedOfficer: nextOfficer,
        remarks: historyRemark,
        userId: existing.user_id,
        citizenCode: existing.citizen_code || generateCitizenCode(existing.user_id, existing.created_at),
        citizenName: existing.citizen_name,
        citizenMobile: existing.citizen_mobile,
        citizenEmail: existing.citizen_email,
        eventNonce: nowIso,
      });
    }

    const updatedDto = fetchFullAdminComplaintById(id);
    if (updatedDto) {
      broadcastAdminEvent({ type: 'complaint:updated', complaint: updatedDto });
    }

    res.json({
      message: 'Complaint updated successfully.',
      complaintId: id,
      status: nextStatus,
      assignedDepartment: nextDepartment,
      assignedOfficer: nextOfficer,
      updatedAt: nowIso,
      complaint: updatedDto,
    });
  });

  // --- Admin Verification, Duplicate Merge & Notification Management Endpoints ---

  router.get('/admin/verifications', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const riskFilter = String(req.query.riskLevel || '').trim();
    const reviewFilter = String(req.query.reviewStatus || '').trim();

    const conditions: string[] = [];
    const params: string[] = [];
    if (riskFilter && riskFilter !== 'ALL') {
      conditions.push('v.risk_level = ?');
      params.push(riskFilter);
    }
    if (reviewFilter && reviewFilter !== 'ALL') {
      conditions.push('v.admin_review_status = ?');
      params.push(reviewFilter);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT c.complaint_id, c.title, c.description, c.category, c.priority,
                c.location, c.village_name, c.panchayat, c.taluk,
                c.latitude, c.longitude, c.device_latitude, c.device_longitude,
                c.live_latitude, c.live_longitude, c.live_accuracy,
                c.tracking_enabled, c.tracking_status, c.consent_status, c.tracking_expires_at,
                c.location_verified, c.last_location_updated_at,
                c.location_accuracy, c.location_source, c.district, c.state, c.pincode, c.country,
                c.image_path, c.merged_into_id, c.assigned_department, c.assigned_officer,
                c.status, c.created_at, c.updated_at,
                u.full_name AS citizen_name, u.email AS citizen_email,
                u.mobile_number AS citizen_mobile, u.citizen_code AS user_citizen_code,
                v.citizen_code, v.mobile_verification_status, v.gps_verification_status,
                v.duplicate_detection_status, v.risk_score, v.risk_level,
                v.verification_reasons_json, v.admin_review_status,
                v.citizen_appeal_note, v.appealed_at, v.reviewed_by, v.reviewed_at
         FROM complaints c
         JOIN users u ON c.user_id = u.user_id
         LEFT JOIN complaint_verifications v ON c.complaint_id = v.complaint_id
         ${where}
         ORDER BY COALESCE(v.risk_score, 0) DESC, c.created_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    res.json({
      verifications: rows.map((row) => buildAdminComplaintDto(row, true)),
    });
  });

  router.patch(
    '/admin/verifications/:complaintId',
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const id = String(req.params.complaintId || '').trim();
      const body = (req.body || {}) as Record<string, string | undefined>;
      const decision = String(body.decision || '').trim().toUpperCase();
      const remarks = String(body.remarks || '').trim().slice(0, 500);

      const allowed = ['APPROVED', 'ADDITIONAL_VERIFICATION', 'FLAGGED_FOR_REVIEW', 'REJECT_SPAM'];
      if (!allowed.includes(decision)) {
        res.status(400).json({ error: 'Invalid verification decision.' });
        return;
      }

      const existing = db
        .prepare(
          `SELECT c.complaint_id, c.title, c.description, c.category, c.village_name, c.location,
                  c.latitude, c.longitude, c.created_at, c.status, c.user_id,
                  u.full_name AS citizen_name, u.email AS citizen_email,
                  u.mobile_number AS citizen_mobile, u.citizen_code
           FROM complaints c
           JOIN users u ON c.user_id = u.user_id
           WHERE c.complaint_id = ?`
        )
        .get(id) as
        | {
            complaint_id: string;
            title: string;
            description: string;
            category: string;
            village_name: string;
            location: string;
            latitude: number | null;
            longitude: number | null;
            created_at: string;
            status: string;
            user_id: number;
            citizen_name: string;
            citizen_email: string;
            citizen_mobile: string;
            citizen_code: string | null;
          }
        | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Complaint not found.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const adminName = req.admin?.fullName || 'Panchayat Administrator';
      const adminEmail = req.admin?.email || 'admin';

      const nextReviewStatus = decision === 'REJECT_SPAM' ? 'REJECTED_VERIFIED_SPAM' : decision;

      db.prepare(
        `UPDATE complaint_verifications
         SET admin_review_status = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
         WHERE complaint_id = ?`
      ).run(nextReviewStatus, adminName, nowIso, nowIso, id);

      if (decision === 'APPROVED') {
        db.prepare('UPDATE complaint_verifications SET risk_score = MIN(risk_score, 25), risk_level = ? WHERE complaint_id = ?')
          .run('Low Risk', id);
      }

      if (decision === 'REJECT_SPAM') {
        db.prepare("UPDATE complaints SET status = 'Rejected', updated_at = ? WHERE complaint_id = ?").run(nowIso, id);
        db.prepare(
          `INSERT INTO complaint_history (complaint_id, previous_status, new_status, admin_remarks, updated_by, updated_at)
           VALUES (?, ?, 'Rejected', ?, ?, ?)`
        ).run(
          id,
          existing.status,
          remarks || 'Closed after human verification review confirmed spam/invalid filing.',
          adminName,
          nowIso
        );
      } else {
        const note =
          remarks ||
          (decision === 'APPROVED'
            ? 'Human verification passed. Complaint approved for normal Panchayat resolution.'
            : decision === 'ADDITIONAL_VERIFICATION'
              ? 'Additional location or identity clarification requested by Panchayat verification desk.'
              : 'Flagged for secondary verification review.');
        db.prepare(
          `INSERT INTO complaint_history (complaint_id, previous_status, new_status, admin_remarks, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(id, existing.status, existing.status, note, adminName, nowIso);
      }

      logAdminAudit(
        adminEmail,
        adminName,
        `VERIFICATION_${decision}`,
        id,
        remarks || `Admin set verification decision to ${decision}`
      );

      if (decision === 'ADDITIONAL_VERIFICATION') {
        await dispatchComplaintLifecycleNotifications({
          eventType: 'VERIFICATION_REQUIRED',
          complaintId: id,
          title: existing.title,
          description: existing.description,
          category: existing.category,
          villageName: existing.village_name,
          location: existing.location,
          latitude: existing.latitude,
          longitude: existing.longitude,
          createdAt: existing.created_at,
          status: existing.status,
          remarks: remarks || 'Please update your GPS location or reply via the Track Complaint appeal form.',
          userId: existing.user_id,
          citizenCode: existing.citizen_code || generateCitizenCode(existing.user_id, existing.created_at),
          citizenName: existing.citizen_name,
          citizenMobile: existing.citizen_mobile,
          citizenEmail: existing.citizen_email,
          eventNonce: nowIso,
        });
      }

      const updatedDto = fetchFullAdminComplaintById(id);
      if (updatedDto) {
        broadcastAdminEvent({ type: 'complaint:updated', complaint: updatedDto });
      }

      res.json({
        message: 'Verification status updated.',
        complaint: updatedDto,
      });
    }
  );

  router.post(
    '/admin/complaints/:complaintId/merge',
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const sourceId = String(req.params.complaintId || '').trim();
      const body = (req.body || {}) as Record<string, string | undefined>;
      const targetId = String(body.targetComplaintId || '').trim().toUpperCase();
      const action = String(body.action || 'MERGE').trim().toUpperCase() === 'LINK' ? 'LINKED' : 'MERGED';

      if (!targetId || sourceId === targetId) {
        res.status(400).json({ error: 'Please specify a different valid target Complaint ID.' });
        return;
      }

      const source = db
        .prepare('SELECT complaint_id, status, title FROM complaints WHERE complaint_id = ?')
        .get(sourceId) as { complaint_id: string; status: string; title: string } | undefined;
      const target = db
        .prepare('SELECT complaint_id, status FROM complaints WHERE complaint_id = ?')
        .get(targetId) as { complaint_id: string; status: string } | undefined;

      if (!source || !target) {
        res.status(404).json({ error: 'Source or target complaint ID not found.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const adminName = req.admin?.fullName || 'Panchayat Administrator';
      const adminEmail = req.admin?.email || 'admin';

      const existingLink = db
        .prepare(
          'SELECT link_id FROM duplicate_links WHERE source_complaint_id = ? AND target_complaint_id = ?'
        )
        .get(sourceId, targetId) as { link_id: number } | undefined;

      if (existingLink) {
        db.prepare('UPDATE duplicate_links SET link_type = ?, created_by = ? WHERE link_id = ?').run(
          action,
          adminName,
          existingLink.link_id
        );
      } else {
        db.prepare(
          `INSERT INTO duplicate_links (
            source_complaint_id, target_complaint_id, similarity_score, match_reasons_json,
            link_type, created_by, created_at
          ) VALUES (?, ?, 1.0, '["Manually linked by administrator"]', ?, ?, ?)`
        ).run(sourceId, targetId, action, adminName, nowIso);
      }

      if (action === 'MERGED') {
        db.prepare(
          `UPDATE complaints SET merged_into_id = ?, updated_at = ? WHERE complaint_id = ?`
        ).run(targetId, nowIso, sourceId);

        db.prepare(
          `INSERT INTO complaint_history (complaint_id, previous_status, new_status, admin_remarks, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(
          sourceId,
          source.status,
          source.status,
          `Merged with primary complaint ${targetId} for unified resolution tracking.`,
          adminName,
          nowIso
        );
      }

      db.prepare(
        `UPDATE complaint_verifications SET duplicate_detection_status = ?, updated_at = ? WHERE complaint_id = ?`
      ).run(action === 'MERGED' ? 'MERGED_DUPLICATE' : 'LINKED_DUPLICATE', nowIso, sourceId);

      logAdminAudit(
        adminEmail,
        adminName,
        `DUPLICATE_${action}`,
        sourceId,
        `${action} complaint ${sourceId} with ${targetId}`
      );

      const updatedDto = fetchFullAdminComplaintById(sourceId);
      if (updatedDto) {
        broadcastAdminEvent({ type: 'complaint:updated', complaint: updatedDto });
      }

      res.json({
        message:
          action === 'MERGED'
            ? `Complaint ${sourceId} merged into ${targetId}.`
            : `Complaint ${sourceId} linked to ${targetId}.`,
        complaint: updatedDto,
      });
    }
  );

  router.get('/admin/notifications', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const channel = String(req.query.channel || '').trim().toUpperCase();
    const typeFilter = String(req.query.type || '').trim();
    const statusFilter = String(req.query.deliveryStatus || '').trim().toUpperCase();
    const complaintId = String(req.query.complaintId || '').trim().toUpperCase();
    const dateFrom = String(req.query.dateFrom || '').trim();
    const dateTo = String(req.query.dateTo || '').trim();

    const conditions: string[] = [];
    const params: string[] = [];

    if (channel && channel !== 'ALL') {
      conditions.push('channel = ?');
      params.push(channel);
    }
    if (typeFilter && typeFilter !== 'ALL') {
      conditions.push('notification_type = ?');
      params.push(typeFilter);
    }
    if (statusFilter && statusFilter !== 'ALL') {
      conditions.push('delivery_status = ?');
      params.push(statusFilter);
    }
    if (complaintId) {
      conditions.push('UPPER(COALESCE(complaint_id, \'\')) LIKE ?');
      params.push(`%${complaintId}%`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      conditions.push('created_at >= ?');
      params.push(`${dateFrom}T00:00:00.000Z`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      conditions.push('created_at <= ?');
      params.push(`${dateTo}T23:59:59.999Z`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT notification_id, citizen_code, complaint_id, recipient_role, notification_type,
                channel, recipient, subject, message, delivery_status, provider, provider_response,
                retry_count, created_at, delivered_at, read_status
         FROM notifications
         ${where}
         ORDER BY created_at DESC, notification_id DESC
         LIMIT 200`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const unreadAdminRow = db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM notifications WHERE recipient_role = 'ADMIN' AND channel = 'IN_APP' AND read_status = 0"
      )
      .get() as { cnt: number };

    res.json({
      notifications: rows.map((r) => ({
        notificationId: Number(r.notification_id),
        citizenCode: (r.citizen_code as string | null) ?? null,
        complaintId: (r.complaint_id as string | null) ?? null,
        recipientRole: String(r.recipient_role),
        notificationType: String(r.notification_type),
        channel: String(r.channel),
        recipient: String(r.recipient),
        subject: (r.subject as string | null) ?? null,
        message: String(r.message),
        deliveryStatus: String(r.delivery_status),
        provider: String(r.provider || 'NONE'),
        providerResponse: (r.provider_response as string | null) ?? null,
        retryCount: Number(r.retry_count || 0),
        createdAt: String(r.created_at),
        deliveredAt: (r.delivered_at as string | null) ?? null,
        readStatus: Number(r.read_status) === 1,
      })),
      unreadAdminCount: unreadAdminRow?.cnt ?? 0,
      configStatus: getNotificationConfigStatus(),
    });
  });

  router.post(
    '/admin/notifications/:notificationId/retry',
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.notificationId);
      if (!Number.isFinite(id)) {
        res.status(400).json({ error: 'Valid notification ID required.' });
        return;
      }

      const result = await retryNotificationDelivery(id);
      if (!result) {
        res.status(404).json({ error: 'Notification record not found.' });
        return;
      }

      logAdminAudit(
        req.admin?.email || 'admin',
        req.admin?.fullName || 'Panchayat Administrator',
        'RETRY_NOTIFICATION',
        null,
        `Retried notification #${id} -> ${result.deliveryStatus} (${result.provider})`
      );

      res.json(result);
    }
  );

  router.patch(
    '/admin/notifications/:notificationId/read',
    requireAdmin,
    (req: AuthenticatedRequest, res: Response) => {
      const raw = String(req.params.notificationId || '').trim();
      if (raw === 'all') {
        db.prepare("UPDATE notifications SET read_status = 1 WHERE recipient_role = 'ADMIN'").run();
        res.json({ success: true });
        return;
      }
      const id = Number(raw);
      if (!Number.isFinite(id)) {
        res.status(400).json({ error: 'Valid notification ID required.' });
        return;
      }
      db.prepare('UPDATE notifications SET read_status = 1 WHERE notification_id = ?').run(id);
      res.json({ success: true });
    }
  );

  router.get('/admin/audit-logs', requireAdmin, (_req: AuthenticatedRequest, res: Response) => {
    const rows = db
      .prepare('SELECT * FROM admin_audit_logs ORDER BY created_at DESC, audit_id DESC LIMIT 100')
      .all() as Array<Record<string, unknown>>;

    res.json({
      logs: rows.map((r) => ({
        auditId: Number(r.audit_id),
        adminEmail: String(r.admin_email),
        adminName: String(r.admin_name),
        actionType: String(r.action_type),
        targetComplaintId: (r.target_complaint_id as string | null) ?? null,
        details: String(r.details),
        createdAt: String(r.created_at),
      })),
    });
  });

  router.delete('/admin/complaints/:complaintId', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.complaintId || '').trim();
    const existing = db
      .prepare('SELECT complaint_id, image_path FROM complaints WHERE complaint_id = ?')
      .get(id) as { complaint_id: string; image_path: string | null } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }

    db.prepare('DELETE FROM complaints WHERE complaint_id = ?').run(id);

    if (existing.image_path && existing.image_path.startsWith('/uploads/')) {
      const fileName = existing.image_path.slice('/uploads/'.length);
      const resolved = path.resolve(UPLOADS_DIR, fileName);
      if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
    }

    logAdminAudit(
      req.admin?.email || 'admin',
      req.admin?.fullName || 'Panchayat Administrator',
      'DELETE_COMPLAINT',
      id,
      `Deleted complaint ${id}`
    );

    broadcastAdminEvent({ type: 'complaint:deleted', complaintId: id });

    res.json({ message: 'Complaint deleted successfully.', complaintId: id });
  });

  // Admin System Configuration & Diagnostics
  const apkUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: 100 * 1024 * 1024, // 100 MB APK ceiling
    },
  });

  router.get('/admin/system-config', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
    let dbConnected = false;
    let complaintCount = 0;
    let userCount = 0;
    try {
      const ping = db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
      dbConnected = ping?.ok === 1;
      const cRow = db.prepare('SELECT COUNT(*) AS cnt FROM complaints').get() as { cnt: number };
      const uRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
      complaintCount = Number(cRow?.cnt ?? 0);
      userCount = Number(uRow?.cnt ?? 0);
    } catch {
      dbConnected = false;
    }

    const serverMapsKey = getServerGoogleMapsKey();
    const clientMapsKey = (process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
    const notifDetails = getRedactedNotificationEnvDetails();
    const ws = getWebSocketStats();
    const apk = getApkMetadata();
    const externalApkUrl = getValidatedExternalApkUrl();
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
    const isHttps = req.secure || forwardedProto === 'https';

    res.json({
      generatedAt: new Date().toISOString(),
      googleMaps: {
        configured: Boolean(serverMapsKey || clientMapsKey),
        serverKeyConfigured: Boolean(serverMapsKey),
        browserKeyConfigured: Boolean(clientMapsKey),
        requiredEnvVars: ['VITE_GOOGLE_MAPS_API_KEY', 'GOOGLE_MAPS_API_KEY'],
      },
      sms: notifDetails.sms,
      email: notifDetails.email,
      database: {
        engine: 'SQLite (node:sqlite WAL)',
        connected: dbConnected,
        pathLabel: path.basename(DB_PATH),
        complaintCount,
        userCount,
      },
      androidApk: {
        ...apk,
        externalUrlConfigured: Boolean(externalApkUrl),
      },
      backend: {
        nodeVersion: process.version,
        environment: process.env.NODE_ENV || 'development',
        uptimeSeconds: Math.round(process.uptime()),
        httpsRequestDetected: isHttps,
        appUrl: (process.env.APP_URL || process.env.BACKEND_URL || process.env.FRONTEND_URL || '').trim() || null,
        jwtSecretConfigured: Boolean(process.env.JWT_SECRET?.trim()),
        permissionsPolicy: 'geolocation=(self)',
        websocket: ws,
      },
    });
  });

  router.post(
    '/admin/system-config/test-geocoding',
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const lat = parseOptionalCoordinate(req.body?.lat ?? 12.9716, -90, 90);
      const lon = parseOptionalCoordinate(req.body?.lon ?? 77.5946, -180, 180);
      if (lat === null || lon === null || lat === 'INVALID' || lon === 'INVALID') {
        res.status(400).json({ error: 'Valid test latitude and longitude are required.' });
        return;
      }

      const googleKey = getServerGoogleMapsKey();
      if (!googleKey) {
        res.status(400).json({
          success: false,
          provider: 'NONE',
          detail: 'GOOGLE_MAPS_API_KEY / VITE_GOOGLE_MAPS_API_KEY is not configured in the server environment.',
        });
        return;
      }

      try {
        const gUrl = new URL('https://geocode.googleapis.com/v4/geocode/location');
        gUrl.searchParams.set('location.latitude', String(lat));
        gUrl.searchParams.set('location.longitude', String(lon));
        gUrl.searchParams.set('languageCode', 'en');
        gUrl.searchParams.set('regionCode', 'IN');

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 7000);
        const gRes = await fetch(gUrl.toString(), {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': googleKey,
            'X-Goog-FieldMask':
              'results.placeId,results.formattedAddress,results.addressComponents,results.location',
            'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
          },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        const rawText = await gRes.text();
        if (!gRes.ok) {
          res.status(gRes.status === 429 ? 429 : 502).json({
            success: false,
            provider: 'google-geocoding-v4',
            detail: `Google Geocoding API returned HTTP ${gRes.status}: ${rawText.slice(0, 220)}`,
          });
          return;
        }

        const parsed = JSON.parse(rawText) as { results?: GoogleGeocodeResultItem[] };
        const first = Array.isArray(parsed.results) && parsed.results.length > 0 ? parsed.results[0] : null;
        if (!first) {
          res.json({
            success: false,
            provider: 'google-geocoding-v4',
            detail: 'Google Geocoding API responded 200 OK but returned 0 address results for these coordinates.',
          });
          return;
        }

        const formatted = parseGoogleGeocodeItem(first, lat, lon);
        res.json({
          success: true,
          provider: 'google-geocoding-v4',
          detail: `Verified Google Geocoding response: ${formatted.addressLine}`,
          sample: formatted,
        });
      } catch (err) {
        res.status(502).json({
          success: false,
          provider: 'google-geocoding-v4',
          detail: err instanceof Error ? err.message : 'Google Geocoding network check failed.',
        });
      }
    }
  );

  router.post(
    '/admin/system-config/test-sms',
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const mobile = normalizeMobileNumber(String(req.body?.mobileNumber || ''));
      if (mobile.length < 10) {
        res.status(400).json({ error: 'Enter a valid 10-digit mobile number to run a live SMS test.' });
        return;
      }

      const result = await dispatchSmsViaProvider(
        mobile,
        `Gram Seva System Check: Live SMS gateway verification triggered at ${new Date().toLocaleTimeString('en-IN')}.`
      );

      logAdminAudit(
        req.admin?.email || 'admin',
        req.admin?.fullName || 'Panchayat Administrator',
        'SYSTEM_TEST_SMS',
        null,
        `SMS test to ${maskMobileNumber(mobile)} -> ${result.status} (${result.provider})`
      );

      res.json({
        success: result.status === 'SENT',
        status: result.status,
        provider: result.provider,
        detail: result.detail,
      });
    }
  );

  router.post(
    '/admin/system-config/test-email',
    requireAdmin,
    async (req: AuthenticatedRequest, res: Response) => {
      const email = String(req.body?.email || '').trim().toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Enter a valid recipient email address to run a live Email test.' });
        return;
      }

      const nowText = new Date().toLocaleString('en-IN');
      const subject = 'Gram Seva — Live Email Gateway Verification';
      const textBody = `Gram Seva System Check: Live email gateway test succeeded at ${nowText}.`;
      const htmlBody = `<div style="font-family:Arial,sans-serif;padding:16px;border:1px solid #DCE5EC;border-radius:8px;">
        <h2 style="margin:0 0 8px;color:#173B57;">Gram Seva Email Gateway Verification</h2>
        <p style="margin:0;color:#526170;">This live diagnostic message confirms that your Gram Seva email provider is configured and delivering messages (${nowText}).</p>
      </div>`;

      const result = await dispatchEmailViaProvider(email, subject, textBody, htmlBody);

      logAdminAudit(
        req.admin?.email || 'admin',
        req.admin?.fullName || 'Panchayat Administrator',
        'SYSTEM_TEST_EMAIL',
        null,
        `Email test to ${email} -> ${result.status} (${result.provider})`
      );

      res.json({
        success: result.status === 'SENT',
        status: result.status,
        provider: result.provider,
        detail: result.detail,
      });
    }
  );

  router.post(
    '/admin/app/apk',
    requireAdmin,
    apkUpload.single('apk'),
    (req: AuthenticatedRequest, res: Response) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Select a valid signed Android .apk file to upload.' });
        return;
      }

      const ext = path.extname(file.originalname || '').toLowerCase();
      if (ext !== '.apk') {
        res.status(400).json({ error: 'Only .apk Android package files are permitted.' });
        return;
      }

      // Android APKs are ZIP archives beginning with PK\x03\x04
      const buf = file.buffer;
      if (
        !buf ||
        buf.length < 64 ||
        buf[0] !== 0x50 ||
        buf[1] !== 0x4b ||
        buf[2] !== 0x03 ||
        buf[3] !== 0x04
      ) {
        res.status(400).json({
          error: 'Invalid APK binary signature. Upload a compiled Android APK archive.',
        });
        return;
      }

      const targetPath = path.resolve(DOWNLOADS_DIR, APK_FILENAME);
      const tempPath = path.resolve(DOWNLOADS_DIR, `.${APK_FILENAME}.${Date.now()}.tmp`);
      if (!targetPath.startsWith(DOWNLOADS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid target APK storage path.' });
        return;
      }

      fs.writeFileSync(tempPath, buf);
      fs.renameSync(tempPath, targetPath);

      const apk = getApkMetadata();
      logAdminAudit(
        req.admin?.email || 'admin',
        req.admin?.fullName || 'Panchayat Administrator',
        'UPLOAD_ANDROID_APK',
        null,
        `Uploaded ${APK_FILENAME} (${buf.length} bytes)`
      );

      res.json({
        message: 'Official Gram Seva Android APK uploaded and published for download.',
        androidApk: apk,
      });
    }
  );

  return router;
}
