import crypto from 'node:crypto';
import fs from 'node:fs';
import { db } from './db.ts';
import { normalizeMobileNumber } from './auth.ts';

export type RiskLevel = 'Low Risk' | 'Medium Risk' | 'High Risk' | 'Critical Risk';

export interface DuplicateCandidate {
  targetComplaintId: string;
  targetTitle: string;
  targetStatus: string;
  targetVillage: string;
  similarityScore: number;
  matchReasons: string[];
}

export interface VerificationAssessment {
  mobileVerificationStatus: 'VERIFIED' | 'UNVERIFIED';
  gpsVerificationStatus: 'VERIFIED' | 'MANUAL_PIN' | 'NO_GPS' | 'SUSPICIOUS_GPS';
  duplicateDetectionStatus: 'CLEAR' | 'POSSIBLE_DUPLICATE';
  riskScore: number;
  riskLevel: RiskLevel;
  adminReviewStatus: 'AUTO_CLEARED' | 'PENDING_REVIEW' | 'FLAGGED_FOR_REVIEW';
  reasons: string[];
  duplicates: DuplicateCandidate[];
  rateLimited: boolean;
  multiAccountMobileWarning: boolean;
}

export function generateCitizenCode(userId: number, createdAt?: string): string {
  const year = createdAt?.slice(0, 4) || String(new Date().getFullYear());
  return `CIT-${year}-${String(userId).padStart(4, '0')}`;
}

export function computeFileSha256(filePath: string | null | undefined): string | null {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const buffer = fs.readFileSync(filePath);
    return crypto.createHash('sha256').update(buffer).digest('hex');
  } catch {
    return null;
  }
}

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

function tokenizeText(input: string): Set<string> {
  const cleaned = input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  return new Set(cleaned);
}

export function computeTextSimilarity(a: string, b: string): number {
  const setA = tokenizeText(a);
  const setB = tokenizeText(b);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function isSuspiciousComplaintText(title: string, description: string): {
  suspicious: boolean;
  reason?: string;
} {
  const combined = `${title} ${description}`.trim();
  const normalized = combined.toLowerCase();

  // Check repeated single character runs like "aaaaaaaa" or "1111111"
  if (/(.)\1{6,}/.test(normalized)) {
    return { suspicious: true, reason: 'Suspicious repeated characters detected in complaint text (+15 risk)' };
  }

  // Check common junk/placeholder test patterns
  if (/^(asdf+|qwerty+|test\s*complaint|testing\s*123|fake\s*test|dummy)/i.test(title.trim())) {
    return { suspicious: true, reason: 'Placeholder or test keywords detected in complaint title (+15 risk)' };
  }

  // Check excessive external URLs or spam patterns
  const urlMatches = normalized.match(/https?:\/\/|www\./g);
  if (urlMatches && urlMatches.length >= 2) {
    return { suspicious: true, reason: 'Multiple external links detected in complaint description (+15 risk)' };
  }

  // Check very low unique token ratio in long descriptions
  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length >= 8) {
    const uniqueWords = new Set(words);
    if (uniqueWords.size / words.length < 0.32) {
      return { suspicious: true, reason: 'Repetitive wording detected in complaint description (+15 risk)' };
    }
  }

  return { suspicious: false };
}

export function assessComplaintVerification(input: {
  userId: number;
  mobileNumber: string;
  mobileVerified: boolean;
  title: string;
  description: string;
  category: string;
  location: string;
  villageName: string;
  district: string | null;
  latitude: number | null;
  longitude: number | null;
  deviceLatitude: number | null;
  deviceLongitude: number | null;
  locationSource: string;
  locationAccuracy: number | null;
  gpsReverseDistrict?: string | null;
  gpsReverseVillage?: string | null;
  imageHash: string | null;
}): VerificationAssessment {
  const reasons: string[] = [];
  let riskScore = 0;

  const normMobile = normalizeMobileNumber(input.mobileNumber);
  const now = Date.now();
  const tenMinAgoIso = new Date(now - 10 * 60 * 1000).toISOString();
  const dayAgoIso = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const thirtyDaysAgoIso = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();

  // 1. Mobile OTP verification (+25)
  const mobileVerificationStatus = input.mobileVerified ? 'VERIFIED' : 'UNVERIFIED';
  if (!input.mobileVerified) {
    riskScore += 25;
    reasons.push('Mobile number is not OTP-verified (+25 risk)');
  }

  // Check multiple distinct accounts sharing the same mobile number
  const multiAccountRow = db
    .prepare(
      `SELECT COUNT(DISTINCT user_id) AS cnt
       FROM users
       WHERE role = 'CITIZEN' AND (mobile_number = ? OR REPLACE(REPLACE(mobile_number, ' ', ''), '-', '') LIKE ?)`
    )
    .get(input.mobileNumber, `%${normMobile}`) as { cnt: number };

  const multiAccountMobileWarning = (multiAccountRow?.cnt ?? 0) >= 3;
  if (multiAccountMobileWarning) {
    reasons.push('Same mobile number appears across 3+ citizen records');
  }

  // 2. Repeated submission / rate-limit check (+15)
  const recentBurstRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM complaints c
       JOIN users u ON c.user_id = u.user_id
       WHERE (c.user_id = ? OR REPLACE(REPLACE(u.mobile_number, ' ', ''), '-', '') LIKE ?)
         AND c.created_at >= ?`
    )
    .get(input.userId, `%${normMobile}`, tenMinAgoIso) as { cnt: number };

  const dailyCountRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM complaints c
       JOIN users u ON c.user_id = u.user_id
       WHERE (c.user_id = ? OR REPLACE(REPLACE(u.mobile_number, ' ', ''), '-', '') LIKE ?)
         AND c.created_at >= ?`
    )
    .get(input.userId, `%${normMobile}`, dayAgoIso) as { cnt: number };

  const burstCount = recentBurstRow?.cnt ?? 0;
  const dailyCount = dailyCountRow?.cnt ?? 0;
  const rateLimited = burstCount >= 8;

  if (burstCount >= 2 || dailyCount >= 4 || multiAccountMobileWarning) {
    riskScore += 15;
    if (burstCount >= 2) {
      reasons.push(`Repeated submissions detected (${burstCount + 1} within 10 minutes) (+15 risk)`);
    } else if (dailyCount >= 4) {
      reasons.push(`High daily submission volume (${dailyCount + 1} in 24 hours) (+15 risk)`);
    } else {
      reasons.push('Multiple accounts linked to the same mobile number (+15 risk)');
    }
  }

  // 3. GPS verification (+25 only on genuine inconsistency, NEVER for low accuracy or manual fallback alone)
  let gpsVerificationStatus: VerificationAssessment['gpsVerificationStatus'] = 'NO_GPS';
  let gpsFlagged = false;

  if (input.latitude !== null && input.longitude !== null) {
    gpsVerificationStatus = input.locationSource === 'GPS' ? 'VERIFIED' : 'MANUAL_PIN';

    // Check large shift between device GPS and manually adjusted pin (> 5 km)
    if (
      input.deviceLatitude !== null &&
      input.deviceLongitude !== null &&
      Number.isFinite(input.deviceLatitude) &&
      Number.isFinite(input.deviceLongitude)
    ) {
      const shiftMeters = haversineMeters(
        input.deviceLatitude,
        input.deviceLongitude,
        input.latitude,
        input.longitude
      );
      if (shiftMeters > 5000) {
        gpsFlagged = true;
        reasons.push(
          `Pinned location differs by ${(shiftMeters / 1000).toFixed(1)} km from detected device GPS (+25 risk)`
        );
      }
    }

    // Check district mismatch if reverse geocode provided a district that contradicts manual input
    if (
      !gpsFlagged &&
      input.gpsReverseDistrict &&
      input.district &&
      input.gpsReverseDistrict.trim().toLowerCase() !== input.district.trim().toLowerCase()
    ) {
      const revDist = input.gpsReverseDistrict.trim().toLowerCase();
      const enteredDist = input.district.trim().toLowerCase();
      if (!revDist.includes(enteredDist) && !enteredDist.includes(revDist)) {
        gpsFlagged = true;
        reasons.push(
          `Entered district (${input.district}) mismatches reverse-geocoded GPS district (${input.gpsReverseDistrict}) (+25 risk)`
        );
      }
    }

    // Check unusual identical coordinate cluster from different complaints in last 24h (> 3 unrelated complaints at exact point)
    if (!gpsFlagged) {
      const samePointRows = db
        .prepare(
          `SELECT COUNT(*) AS cnt
           FROM complaints
           WHERE latitude IS NOT NULL AND longitude IS NOT NULL
             AND ABS(latitude - ?) < 0.00003 AND ABS(longitude - ?) < 0.00003
             AND created_at >= ?`
        )
        .get(input.latitude, input.longitude, dayAgoIso) as { cnt: number };

      if ((samePointRows?.cnt ?? 0) >= 3) {
        gpsFlagged = true;
        reasons.push('Unusual cluster of 3+ complaints submitted from identical GPS coordinates in 24h (+25 risk)');
      }
    }

    if (gpsFlagged) {
      gpsVerificationStatus = 'SUSPICIOUS_GPS';
      riskScore += 25;
    }
  } else {
    gpsVerificationStatus = 'NO_GPS';
    // Note: Do NOT penalize manual address entry when GPS permission is denied or unavailable
  }

  // 4. Duplicate Complaint Detection (+20)
  const candidates = db
    .prepare(
      `SELECT complaint_id, title, description, category, location, village_name,
              latitude, longitude, image_hash, status, created_at
       FROM complaints
       WHERE merged_into_id IS NULL AND status != 'Rejected' AND created_at >= ?
       ORDER BY created_at DESC
       LIMIT 150`
    )
    .all(thirtyDaysAgoIso) as Array<{
    complaint_id: string;
    title: string;
    description: string;
    category: string;
    location: string;
    village_name: string;
    latitude: number | null;
    longitude: number | null;
    image_hash: string | null;
    status: string;
    created_at: string;
  }>;

  const duplicates: DuplicateCandidate[] = [];
  const inputText = `${input.title} ${input.description}`;
  const normVillage = input.villageName.trim().toLowerCase();

  for (const row of candidates) {
    const matchReasons: string[] = [];
    let score = 0;

    const imageMatch = Boolean(input.imageHash && row.image_hash && input.imageHash === row.image_hash);
    if (imageMatch) {
      score += 0.55;
      matchReasons.push('Identical uploaded photograph');
    }

    const textSim = computeTextSimilarity(inputText, `${row.title} ${row.description}`);
    if (textSim >= 0.35) {
      score += textSim * 0.45;
      matchReasons.push(`Text similarity ${Math.round(textSim * 100)}%`);
    }

    const sameCategory = row.category === input.category;
    if (sameCategory) {
      score += 0.15;
      matchReasons.push('Same issue category');
    }

    let geoClose = false;
    if (
      input.latitude !== null &&
      input.longitude !== null &&
      row.latitude !== null &&
      row.longitude !== null
    ) {
      const dist = haversineMeters(input.latitude, input.longitude, row.latitude, row.longitude);
      if (dist <= 250) {
        geoClose = true;
        score += 0.25;
        matchReasons.push(`Within ${dist} m of existing complaint`);
      }
    }

    const sameVillage = row.village_name.trim().toLowerCase() === normVillage;
    const locSim = computeTextSimilarity(input.location, row.location);
    if (!geoClose && sameVillage && locSim >= 0.45) {
      score += 0.2;
      matchReasons.push('Matching village & landmark');
    }

    const clampedScore = Math.min(1, Math.round(score * 100) / 100);
    const isLikelyDuplicate =
      imageMatch ||
      (sameCategory && textSim >= 0.45 && (geoClose || (sameVillage && locSim >= 0.4))) ||
      (sameVillage && textSim >= 0.68) ||
      clampedScore >= 0.65;

    if (isLikelyDuplicate) {
      duplicates.push({
        targetComplaintId: row.complaint_id,
        targetTitle: row.title,
        targetStatus: row.status,
        targetVillage: row.village_name,
        similarityScore: clampedScore,
        matchReasons,
      });
    }
  }

  duplicates.sort((a, b) => b.similarityScore - a.similarityScore);
  const topDuplicates = duplicates.slice(0, 5);

  const duplicateDetectionStatus =
    topDuplicates.length > 0 ? 'POSSIBLE_DUPLICATE' : 'CLEAR';
  if (topDuplicates.length > 0) {
    riskScore += 20;
    const best = topDuplicates[0];
    reasons.push(
      `Possible duplicate of ${best.targetComplaintId} (${Math.round(best.similarityScore * 100)}% match) (+20 risk)`
    );
  }

  // 5. Suspicious / invalid complaint content (+15)
  const contentCheck = isSuspiciousComplaintText(input.title, input.description);
  if (contentCheck.suspicious) {
    riskScore += 15;
    if (contentCheck.reason) reasons.push(contentCheck.reason);
  }

  const finalScore = Math.min(100, riskScore);
  const riskLevel: RiskLevel =
    finalScore >= 80
      ? 'Critical Risk'
      : finalScore >= 60
        ? 'High Risk'
        : finalScore >= 30
          ? 'Medium Risk'
          : 'Low Risk';

  // Never auto-reject solely due to high risk score; flag for human review
  const adminReviewStatus: VerificationAssessment['adminReviewStatus'] =
    finalScore >= 60
      ? 'FLAGGED_FOR_REVIEW'
      : finalScore >= 30
        ? 'PENDING_REVIEW'
        : 'AUTO_CLEARED';

  return {
    mobileVerificationStatus,
    gpsVerificationStatus,
    duplicateDetectionStatus,
    riskScore: finalScore,
    riskLevel,
    adminReviewStatus,
    reasons,
    duplicates: topDuplicates,
    rateLimited,
    multiAccountMobileWarning,
  };
}
