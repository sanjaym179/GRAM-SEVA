import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function resolveWritableDir(
  preferredEnvPath: string | undefined,
  fallbackDir: string,
  label: string
): string {
  const ensureRw = (dir: string): string => {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
    }
    fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK);
    return dir;
  };

  const trimmed = preferredEnvPath?.trim();
  if (trimmed) {
    const customDir = path.resolve(trimmed);
    try {
      return ensureRw(customDir);
    } catch (err) {
      console.warn(
        `[Storage] Configured ${label} (${customDir}) is not writable, falling back to ${fallbackDir}:`,
        err instanceof Error ? err.message : 'Permission or path error'
      );
    }
  }

  return ensureRw(fallbackDir);
}

export function isDirWritable(dir: string): boolean {
  try {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
    }
    fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export const DATA_DIR = resolveWritableDir(
  process.env.DATA_DIR,
  path.resolve(process.cwd(), 'data'),
  'DATA_DIR'
);

const DB_PATH = path.join(DATA_DIR, 'gram_seva.db');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    user_id INTEGER PRIMARY KEY AUTOINCREMENT,
    citizen_code TEXT,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    mobile_number TEXT NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'CITIZEN',
    mobile_verified INTEGER NOT NULL DEFAULT 0,
    email_verified INTEGER NOT NULL DEFAULT 0,
    email_verified_at TEXT,
    whatsapp_verified INTEGER NOT NULL DEFAULT 0,
    mobile_verified_at TEXT,
    suspicious_flag INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS complaints (
    complaint_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL,
    priority TEXT NOT NULL,
    location TEXT NOT NULL,
    village_name TEXT NOT NULL,
    street TEXT,
    ward_number TEXT,
    panchayat TEXT,
    taluk TEXT,
    latitude REAL,
    longitude REAL,
    device_latitude REAL,
    device_longitude REAL,
    location_accuracy REAL,
    location_source TEXT NOT NULL DEFAULT 'NONE',
    district TEXT,
    state TEXT,
    pincode TEXT,
    country TEXT,
    tracking_enabled INTEGER NOT NULL DEFAULT 0,
    tracking_status TEXT NOT NULL DEFAULT 'STOPPED',
    consent_status TEXT NOT NULL DEFAULT 'REVOKED',
    tracking_expires_at TEXT,
    location_verified INTEGER NOT NULL DEFAULT 0,
    live_latitude REAL,
    live_longitude REAL,
    live_accuracy REAL,
    last_location_updated_at TEXT,
    image_path TEXT,
    image_hash TEXT,
    merged_into_id TEXT,
    user_id INTEGER NOT NULL,
    assigned_department TEXT,
    assigned_officer TEXT,
    status TEXT NOT NULL,
    email_verified INTEGER NOT NULL DEFAULT 0,
    email_verified_at TEXT,
    whatsapp_verified INTEGER NOT NULL DEFAULT 0,
    mobile_verified_at TEXT,
    submitted_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id)
  );

  CREATE TABLE IF NOT EXISTS complaint_history (
    history_id INTEGER PRIMARY KEY AUTOINCREMENT,
    complaint_id TEXT NOT NULL,
    previous_status TEXT,
    new_status TEXT NOT NULL,
    admin_remarks TEXT,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (complaint_id) REFERENCES complaints(complaint_id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS citizen_otps (
    otp_id INTEGER PRIMARY KEY AUTOINCREMENT,
    mobile_number TEXT NOT NULL,
    email TEXT,
    channel TEXT NOT NULL DEFAULT 'SMS',
    session_id TEXT,
    otp_hash TEXT NOT NULL,
    purpose TEXT NOT NULL DEFAULT 'VERIFY_CITIZEN',
    attempts INTEGER NOT NULL DEFAULT 0,
    delivery_status TEXT NOT NULL DEFAULT 'PENDING_CONFIG',
    provider TEXT NOT NULL DEFAULT 'NONE',
    expires_at TEXT NOT NULL,
    verified_at TEXT,
    consumed_at TEXT,
    invalidated_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS complaint_auth_sessions (
    session_id TEXT PRIMARY KEY,
    user_id INTEGER,
    complaint_id TEXT,
    email TEXT,
    email_verified INTEGER NOT NULL DEFAULT 0,
    email_verified_at TEXT,
    mobile_number TEXT,
    whatsapp_verified INTEGER NOT NULL DEFAULT 0,
    mobile_verified_at TEXT,
    submitted_at TEXT,
    consumed_at TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS complaint_verifications (
    verification_id INTEGER PRIMARY KEY AUTOINCREMENT,
    complaint_id TEXT NOT NULL UNIQUE,
    citizen_code TEXT NOT NULL,
    mobile_verification_status TEXT NOT NULL DEFAULT 'UNVERIFIED',
    gps_verification_status TEXT NOT NULL DEFAULT 'UNVERIFIED',
    duplicate_detection_status TEXT NOT NULL DEFAULT 'CLEAR',
    risk_score INTEGER NOT NULL DEFAULT 0,
    risk_level TEXT NOT NULL DEFAULT 'Low Risk',
    verification_reasons_json TEXT NOT NULL DEFAULT '[]',
    admin_review_status TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
    citizen_appeal_note TEXT,
    appealed_at TEXT,
    reviewed_by TEXT,
    reviewed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (complaint_id) REFERENCES complaints(complaint_id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS duplicate_links (
    link_id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_complaint_id TEXT NOT NULL,
    target_complaint_id TEXT NOT NULL,
    similarity_score REAL NOT NULL DEFAULT 0,
    match_reasons_json TEXT NOT NULL DEFAULT '[]',
    link_type TEXT NOT NULL DEFAULT 'DETECTED',
    created_by TEXT NOT NULL DEFAULT 'SYSTEM',
    created_at TEXT NOT NULL,
    FOREIGN KEY (source_complaint_id) REFERENCES complaints(complaint_id) ON DELETE CASCADE,
    FOREIGN KEY (target_complaint_id) REFERENCES complaints(complaint_id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS notifications (
    notification_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    citizen_code TEXT,
    complaint_id TEXT,
    recipient_role TEXT NOT NULL DEFAULT 'CITIZEN',
    notification_type TEXT NOT NULL,
    channel TEXT NOT NULL,
    recipient TEXT NOT NULL,
    subject TEXT,
    message TEXT NOT NULL,
    html_body TEXT,
    delivery_status TEXT NOT NULL DEFAULT 'PENDING_CONFIG',
    provider TEXT NOT NULL DEFAULT 'NONE',
    provider_response TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0,
    dedupe_key TEXT UNIQUE,
    created_at TEXT NOT NULL,
    delivered_at TEXT,
    read_status INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS complaint_gps_tracking (
    tracking_id INTEGER PRIMARY KEY AUTOINCREMENT,
    citizen_id TEXT NOT NULL,
    complaint_id TEXT NOT NULL UNIQUE,
    latitude REAL,
    longitude REAL,
    original_latitude REAL,
    original_longitude REAL,
    gps_accuracy REAL,
    location_source TEXT NOT NULL DEFAULT 'NONE',
    village TEXT,
    street TEXT,
    panchayat TEXT,
    taluk TEXT,
    district TEXT,
    state TEXT,
    pincode TEXT,
    country TEXT,
    tracking_enabled INTEGER NOT NULL DEFAULT 0,
    location_verified INTEGER NOT NULL DEFAULT 0,
    last_updated_at TEXT NOT NULL,
    FOREIGN KEY (complaint_id) REFERENCES complaints(complaint_id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS citizen_locations (
    location_id INTEGER PRIMARY KEY AUTOINCREMENT,
    citizen_id TEXT NOT NULL,
    complaint_id TEXT NOT NULL UNIQUE,
    latitude REAL,
    longitude REAL,
    accuracy REAL,
    address TEXT,
    village TEXT,
    street TEXT,
    gram_panchayat TEXT,
    taluk TEXT,
    district TEXT,
    state TEXT,
    pincode TEXT,
    country TEXT DEFAULT 'India',
    location_source TEXT NOT NULL DEFAULT 'NONE',
    tracking_status TEXT NOT NULL DEFAULT 'STOPPED',
    consent_status TEXT NOT NULL DEFAULT 'REVOKED',
    expires_at TEXT,
    last_updated TEXT NOT NULL,
    FOREIGN KEY (complaint_id) REFERENCES complaints(complaint_id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS location_history_logs (
    log_id INTEGER PRIMARY KEY AUTOINCREMENT,
    complaint_id TEXT NOT NULL,
    citizen_id TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    accuracy REAL,
    tracking_status TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    FOREIGN KEY (complaint_id) REFERENCES complaints(complaint_id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS gps_permission_events (
    event_id INTEGER PRIMARY KEY AUTOINCREMENT,
    status TEXT NOT NULL,
    context TEXT NOT NULL DEFAULT 'COMPLAINT_FORM',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS server_instance_meta (
    meta_key TEXT PRIMARY KEY,
    meta_value TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS server_provider_settings (
    setting_key TEXT PRIMARY KEY,
    encrypted_value TEXT NOT NULL,
    is_secret INTEGER NOT NULL DEFAULT 1,
    masked_hint TEXT NOT NULL,
    updated_by TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS fcm_device_tokens (
    token_id INTEGER PRIMARY KEY AUTOINCREMENT,
    token TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'CITIZEN',
    user_id INTEGER,
    citizen_code TEXT,
    complaint_id TEXT,
    platform TEXT NOT NULL DEFAULT 'android',
    app_version TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

function ensureColumnMigrations(): void {
  const userCols = new Set(
    (
      db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>
    ).map((col) => col.name)
  );
  const userMigrations: Array<[string, string]> = [
    ['citizen_code', 'ALTER TABLE users ADD COLUMN citizen_code TEXT'],
    ['mobile_verified', 'ALTER TABLE users ADD COLUMN mobile_verified INTEGER NOT NULL DEFAULT 0'],
    ['email_verified', 'ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0'],
    ['email_verified_at', 'ALTER TABLE users ADD COLUMN email_verified_at TEXT'],
    ['whatsapp_verified', 'ALTER TABLE users ADD COLUMN whatsapp_verified INTEGER NOT NULL DEFAULT 0'],
    ['mobile_verified_at', 'ALTER TABLE users ADD COLUMN mobile_verified_at TEXT'],
    ['suspicious_flag', 'ALTER TABLE users ADD COLUMN suspicious_flag INTEGER NOT NULL DEFAULT 0'],
  ];
  for (const [colName, ddl] of userMigrations) {
    if (!userCols.has(colName)) {
      db.exec(ddl);
    }
  }

  const complaintCols = new Set(
    (
      db.prepare('PRAGMA table_info(complaints)').all() as Array<{ name: string }>
    ).map((col) => col.name)
  );
  const complaintMigrations: Array<[string, string]> = [
    ['street', 'ALTER TABLE complaints ADD COLUMN street TEXT'],
    ['ward_number', 'ALTER TABLE complaints ADD COLUMN ward_number TEXT'],
    ['panchayat', 'ALTER TABLE complaints ADD COLUMN panchayat TEXT'],
    ['taluk', 'ALTER TABLE complaints ADD COLUMN taluk TEXT'],
    ['latitude', 'ALTER TABLE complaints ADD COLUMN latitude REAL'],
    ['longitude', 'ALTER TABLE complaints ADD COLUMN longitude REAL'],
    ['device_latitude', 'ALTER TABLE complaints ADD COLUMN device_latitude REAL'],
    ['device_longitude', 'ALTER TABLE complaints ADD COLUMN device_longitude REAL'],
    ['location_accuracy', 'ALTER TABLE complaints ADD COLUMN location_accuracy REAL'],
    ['location_source', "ALTER TABLE complaints ADD COLUMN location_source TEXT NOT NULL DEFAULT 'NONE'"],
    ['district', 'ALTER TABLE complaints ADD COLUMN district TEXT'],
    ['state', 'ALTER TABLE complaints ADD COLUMN state TEXT'],
    ['pincode', 'ALTER TABLE complaints ADD COLUMN pincode TEXT'],
    ['image_hash', 'ALTER TABLE complaints ADD COLUMN image_hash TEXT'],
    ['merged_into_id', 'ALTER TABLE complaints ADD COLUMN merged_into_id TEXT'],
    ['assigned_officer', 'ALTER TABLE complaints ADD COLUMN assigned_officer TEXT'],
    ['country', 'ALTER TABLE complaints ADD COLUMN country TEXT'],
    ['tracking_enabled', 'ALTER TABLE complaints ADD COLUMN tracking_enabled INTEGER NOT NULL DEFAULT 0'],
    ['tracking_status', "ALTER TABLE complaints ADD COLUMN tracking_status TEXT NOT NULL DEFAULT 'STOPPED'"],
    ['consent_status', "ALTER TABLE complaints ADD COLUMN consent_status TEXT NOT NULL DEFAULT 'REVOKED'"],
    ['tracking_expires_at', 'ALTER TABLE complaints ADD COLUMN tracking_expires_at TEXT'],
    ['location_verified', 'ALTER TABLE complaints ADD COLUMN location_verified INTEGER NOT NULL DEFAULT 0'],
    ['live_latitude', 'ALTER TABLE complaints ADD COLUMN live_latitude REAL'],
    ['live_longitude', 'ALTER TABLE complaints ADD COLUMN live_longitude REAL'],
    ['live_accuracy', 'ALTER TABLE complaints ADD COLUMN live_accuracy REAL'],
    ['last_location_updated_at', 'ALTER TABLE complaints ADD COLUMN last_location_updated_at TEXT'],
    ['email_verified', 'ALTER TABLE complaints ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0'],
    ['email_verified_at', 'ALTER TABLE complaints ADD COLUMN email_verified_at TEXT'],
    ['whatsapp_verified', 'ALTER TABLE complaints ADD COLUMN whatsapp_verified INTEGER NOT NULL DEFAULT 0'],
    ['mobile_verified_at', 'ALTER TABLE complaints ADD COLUMN mobile_verified_at TEXT'],
    ['submitted_at', 'ALTER TABLE complaints ADD COLUMN submitted_at TEXT'],
  ];

  for (const [colName, ddl] of complaintMigrations) {
    if (!complaintCols.has(colName)) {
      db.exec(ddl);
    }
  }

  const otpCols = new Set(
    (
      db.prepare('PRAGMA table_info(citizen_otps)').all() as Array<{ name: string }>
    ).map((col) => col.name)
  );
  const otpMigrations: Array<[string, string]> = [
    ['channel', "ALTER TABLE citizen_otps ADD COLUMN channel TEXT NOT NULL DEFAULT 'SMS'"],
    ['session_id', 'ALTER TABLE citizen_otps ADD COLUMN session_id TEXT'],
    ['consumed_at', 'ALTER TABLE citizen_otps ADD COLUMN consumed_at TEXT'],
    ['invalidated_at', 'ALTER TABLE citizen_otps ADD COLUMN invalidated_at TEXT'],
  ];
  for (const [colName, ddl] of otpMigrations) {
    if (!otpCols.has(colName)) {
      db.exec(ddl);
    }
  }

  const gpsTrackingCols = new Set(
    (
      db.prepare('PRAGMA table_info(complaint_gps_tracking)').all() as Array<{ name: string }>
    ).map((col) => col.name)
  );
  if (!gpsTrackingCols.has('street')) {
    db.exec('ALTER TABLE complaint_gps_tracking ADD COLUMN street TEXT');
  }

  const citizenLocCols = new Set(
    (
      db.prepare('PRAGMA table_info(citizen_locations)').all() as Array<{ name: string }>
    ).map((col) => col.name)
  );
  if (!citizenLocCols.has('street')) {
    db.exec('ALTER TABLE citizen_locations ADD COLUMN street TEXT');
  }
}

ensureColumnMigrations();

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_users_mobile ON users(mobile_number);
  CREATE INDEX IF NOT EXISTS idx_users_citizen_code ON users(citizen_code);
  CREATE INDEX IF NOT EXISTS idx_complaints_image_hash ON complaints(image_hash);
  CREATE INDEX IF NOT EXISTS idx_verifications_risk ON complaint_verifications(risk_level, admin_review_status);
  CREATE INDEX IF NOT EXISTS idx_notifications_complaint ON notifications(complaint_id, channel, created_at);
  CREATE INDEX IF NOT EXISTS idx_notifications_role ON notifications(recipient_role, read_status, created_at);
  CREATE INDEX IF NOT EXISTS idx_gps_tracking_complaint ON complaint_gps_tracking(complaint_id, tracking_enabled);
  CREATE INDEX IF NOT EXISTS idx_citizen_locations_status ON citizen_locations(complaint_id, tracking_status);
  CREATE INDEX IF NOT EXISTS idx_location_history_complaint ON location_history_logs(complaint_id, recorded_at);
  CREATE INDEX IF NOT EXISTS idx_gps_perm_status ON gps_permission_events(status, created_at);
  CREATE INDEX IF NOT EXISTS idx_citizen_otps_lookup ON citizen_otps(channel, session_id, email, mobile_number, created_at);
  CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON complaint_auth_sessions(expires_at, consumed_at);
  CREATE INDEX IF NOT EXISTS idx_fcm_tokens_role_active ON fcm_device_tokens(role, active, updated_at);
`);

function backfillCitizenCodes(): void {
  const missing = db
    .prepare("SELECT user_id, created_at FROM users WHERE (citizen_code IS NULL OR TRIM(citizen_code) = '')")
    .all() as Array<{ user_id: number; created_at: string }>;
  const stmt = db.prepare('UPDATE users SET citizen_code = ? WHERE user_id = ?');
  for (const row of missing) {
    const year = row.created_at?.slice(0, 4) || String(new Date().getFullYear());
    const code = `CIT-${year}-${String(row.user_id).padStart(4, '0')}`;
    stmt.run(code, row.user_id);
  }
}

backfillCitizenCodes();

export const VALID_CATEGORIES = [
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

export const VALID_PRIORITIES = ['Low', 'Medium', 'High', 'Critical'] as const;

export const VALID_STATUSES = [
  'Submitted',
  'Under Review',
  'Assigned',
  'In Progress',
  'Resolved',
  'Rejected',
] as const;

export const VALID_LOCATION_SOURCES = ['GPS', 'MANUAL', 'LIVE_TRACKING', 'NONE'] as const;

export const DEPARTMENTS = [
  'Public Works Department (PWD)',
  'Rural Water Supply & Sanitation',
  'Village Electricity Board',
  'Sanitation & Solid Waste Cell',
  'Panchayat Safety & Vigilance',
  'Environment & Forestry Desk',
  'General Panchayat Administration',
] as const;

const SAMPLE_GPS_BACKFILL: Record<
  string,
  {
    lat: number | null;
    lng: number | null;
    acc: number | null;
    src: 'GPS' | 'MANUAL' | 'NONE';
    panchayat: string;
    taluk: string;
    district: string;
    state: string;
    pincode: string;
    officer: string | null;
  }
> = {
  'GS-2026-0001': {
    lat: 23.3142,
    lng: 77.4321,
    acc: 12,
    src: 'GPS',
    panchayat: 'Pipliya Kalan Gram Panchayat',
    taluk: 'Huzur',
    district: 'Bhopal',
    state: 'Madhya Pradesh',
    pincode: '462038',
    officer: 'Rajesh Sharma (JE, PWD)',
  },
  'GS-2026-0002': {
    lat: 23.3155,
    lng: 77.4338,
    acc: 9,
    src: 'GPS',
    panchayat: 'Pipliya Kalan Gram Panchayat',
    taluk: 'Huzur',
    district: 'Bhopal',
    state: 'Madhya Pradesh',
    pincode: '462038',
    officer: 'Meena Kumari (Water Technician)',
  },
  'GS-2026-0003': {
    lat: 23.341,
    lng: 77.4685,
    acc: 15,
    src: 'GPS',
    panchayat: 'Nandgaon Gram Panchayat',
    taluk: 'Ashta',
    district: 'Sehore',
    state: 'Madhya Pradesh',
    pincode: '466001',
    officer: 'Vikram Singh (Lineman)',
  },
  'GS-2026-0004': {
    lat: 23.2965,
    lng: 77.4012,
    acc: 18,
    src: 'MANUAL',
    panchayat: 'Devpura Gram Panchayat',
    taluk: 'Goharganj',
    district: 'Raisen',
    state: 'Madhya Pradesh',
    pincode: '464551',
    officer: 'Anil Verma (Sanitation Inspector)',
  },
  'GS-2026-0005': {
    lat: 23.3422,
    lng: 77.4701,
    acc: 11,
    src: 'GPS',
    panchayat: 'Nandgaon Gram Panchayat',
    taluk: 'Ashta',
    district: 'Sehore',
    state: 'Madhya Pradesh',
    pincode: '466001',
    officer: 'Anil Verma (Sanitation Inspector)',
  },
  'GS-2026-0006': {
    lat: null,
    lng: null,
    acc: null,
    src: 'NONE',
    panchayat: 'Devpura Gram Panchayat',
    taluk: 'Goharganj',
    district: 'Raisen',
    state: 'Madhya Pradesh',
    pincode: '464551',
    officer: null,
  },
};

function backfillSeededGpsMetadata(): void {
  const updateStmt = db.prepare(`
    UPDATE complaints
    SET latitude = COALESCE(latitude, ?),
        longitude = COALESCE(longitude, ?),
        device_latitude = COALESCE(device_latitude, ?),
        device_longitude = COALESCE(device_longitude, ?),
        location_accuracy = COALESCE(location_accuracy, ?),
        location_source = CASE WHEN location_source = 'NONE' AND ? != 'NONE' THEN ? ELSE location_source END,
        panchayat = COALESCE(panchayat, ?),
        taluk = COALESCE(taluk, ?),
        district = COALESCE(district, ?),
        state = COALESCE(state, ?),
        pincode = COALESCE(pincode, ?),
        assigned_officer = COALESCE(assigned_officer, ?)
    WHERE complaint_id = ?
  `);

  for (const [id, meta] of Object.entries(SAMPLE_GPS_BACKFILL)) {
    updateStmt.run(
      meta.lat,
      meta.lng,
      meta.lat,
      meta.lng,
      meta.acc,
      meta.src,
      meta.src,
      meta.panchayat,
      meta.taluk,
      meta.district,
      meta.state,
      meta.pincode,
      meta.officer,
      id
    );
  }
}

function backfillVerificationRecords(): void {
  const missing = db
    .prepare(
      `SELECT c.complaint_id, c.latitude, c.longitude, c.location_source, c.created_at,
              u.citizen_code, u.mobile_verified
       FROM complaints c
       JOIN users u ON c.user_id = u.user_id
       LEFT JOIN complaint_verifications v ON c.complaint_id = v.complaint_id
       WHERE v.verification_id IS NULL`
    )
    .all() as Array<{
    complaint_id: string;
    latitude: number | null;
    longitude: number | null;
    location_source: string;
    created_at: string;
    citizen_code: string | null;
    mobile_verified: number;
  }>;

  if (missing.length === 0) return;

  const insertVer = db.prepare(`
    INSERT INTO complaint_verifications (
      complaint_id, citizen_code, mobile_verification_status, gps_verification_status,
      duplicate_detection_status, risk_score, risk_level, verification_reasons_json,
      admin_review_status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'CLEAR', ?, ?, ?, ?, ?, ?)
  `);

  for (const row of missing) {
    const mobileStatus = row.mobile_verified ? 'VERIFIED' : 'UNVERIFIED';
    const hasGps = row.latitude !== null && row.longitude !== null;
    const gpsStatus =
      row.location_source === 'GPS' && hasGps
        ? 'VERIFIED'
        : hasGps
          ? 'MANUAL_PIN'
          : 'NO_GPS';
    const reasons: string[] = [];
    let score = 0;
    if (!row.mobile_verified) {
      score += 25;
      reasons.push('Mobile number not OTP-verified at submission');
    }
    const riskLevel =
      score >= 80
        ? 'Critical Risk'
        : score >= 60
          ? 'High Risk'
          : score >= 30
            ? 'Medium Risk'
            : 'Low Risk';
    const reviewStatus = score >= 60 ? 'PENDING_REVIEW' : 'APPROVED';
    insertVer.run(
      row.complaint_id,
      row.citizen_code || 'CIT-2026-0001',
      mobileStatus,
      gpsStatus,
      score,
      riskLevel,
      JSON.stringify(reasons),
      reviewStatus,
      row.created_at,
      row.created_at
    );
  }
}

function backfillGpsTrackingRecords(): void {
  db.exec(`
    UPDATE complaints
    SET country = COALESCE(NULLIF(TRIM(country), ''), 'India'),
        location_verified = CASE
          WHEN latitude IS NOT NULL AND longitude IS NOT NULL AND location_source IN ('GPS', 'MANUAL', 'LIVE_TRACKING')
            THEN 1
          ELSE location_verified
        END,
        last_location_updated_at = COALESCE(last_location_updated_at, updated_at)
    WHERE country IS NULL OR TRIM(country) = '' OR last_location_updated_at IS NULL
  `);

  const missing = db
    .prepare(
      `SELECT c.complaint_id, u.citizen_code, c.latitude, c.longitude, c.location_accuracy,
              c.location_source, c.village_name, c.panchayat, c.taluk, c.district,
              c.state, c.pincode, c.country, c.tracking_enabled, c.location_verified,
              COALESCE(c.last_location_updated_at, c.updated_at, c.created_at) AS last_ts
       FROM complaints c
       JOIN users u ON c.user_id = u.user_id
       LEFT JOIN complaint_gps_tracking g ON c.complaint_id = g.complaint_id
       WHERE g.tracking_id IS NULL`
    )
    .all() as Array<Record<string, unknown>>;

  if (missing.length === 0) return;

  const insertTracking = db.prepare(`
    INSERT INTO complaint_gps_tracking (
      citizen_id, complaint_id, latitude, longitude, original_latitude, original_longitude,
      gps_accuracy, location_source, village, panchayat, taluk, district, state, pincode,
      country, tracking_enabled, location_verified, last_updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const row of missing) {
    const lat = typeof row.latitude === 'number' ? row.latitude : null;
    const lng = typeof row.longitude === 'number' ? row.longitude : null;
    const verified =
      Number(row.location_verified || 0) === 1 ||
      (lat !== null && lng !== null && String(row.location_source || '') !== 'NONE')
        ? 1
        : 0;
    insertTracking.run(
      String(row.citizen_code || 'CIT-2026-0001'),
      String(row.complaint_id),
      lat,
      lng,
      lat,
      lng,
      typeof row.location_accuracy === 'number' ? row.location_accuracy : null,
      String(row.location_source || 'NONE'),
      (row.village_name as string | null) ?? null,
      (row.panchayat as string | null) ?? null,
      (row.taluk as string | null) ?? null,
      (row.district as string | null) ?? null,
      (row.state as string | null) ?? null,
      (row.pincode as string | null) ?? null,
      String(row.country || 'India'),
      Number(row.tracking_enabled || 0) === 1 ? 1 : 0,
      verified,
      String(row.last_ts)
    );
  }

  db.exec(`
    UPDATE complaints
    SET tracking_status = CASE WHEN tracking_enabled = 1 THEN 'ACTIVE' ELSE tracking_status END,
        consent_status = CASE WHEN tracking_enabled = 1 THEN 'GRANTED' ELSE consent_status END
    WHERE tracking_enabled = 1 AND tracking_status = 'STOPPED'
  `);

  const missingCitizenLocs = db
    .prepare(
      `SELECT c.complaint_id, u.citizen_code,
              COALESCE(c.live_latitude, c.latitude) AS eff_lat,
              COALESCE(c.live_longitude, c.longitude) AS eff_lng,
              COALESCE(c.live_accuracy, c.location_accuracy) AS eff_acc,
              c.location, c.village_name, c.panchayat, c.taluk, c.district,
              c.state, c.pincode, c.country, c.location_source,
              c.tracking_status, c.consent_status, c.tracking_expires_at,
              COALESCE(c.last_location_updated_at, c.updated_at, c.created_at) AS last_ts
       FROM complaints c
       JOIN users u ON c.user_id = u.user_id
       LEFT JOIN citizen_locations cl ON c.complaint_id = cl.complaint_id
       WHERE cl.location_id IS NULL`
    )
    .all() as Array<Record<string, unknown>>;

  if (missingCitizenLocs.length > 0) {
    const insertCitizenLoc = db.prepare(`
      INSERT INTO citizen_locations (
        citizen_id, complaint_id, latitude, longitude, accuracy, address, village,
        gram_panchayat, taluk, district, state, pincode, country, location_source,
        tracking_status, consent_status, expires_at, last_updated
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of missingCitizenLocs) {
      insertCitizenLoc.run(
        String(row.citizen_code || 'CIT-2026-0001'),
        String(row.complaint_id),
        typeof row.eff_lat === 'number' ? row.eff_lat : null,
        typeof row.eff_lng === 'number' ? row.eff_lng : null,
        typeof row.eff_acc === 'number' ? row.eff_acc : null,
        (row.location as string | null) ?? null,
        (row.village_name as string | null) ?? null,
        (row.panchayat as string | null) ?? null,
        (row.taluk as string | null) ?? null,
        (row.district as string | null) ?? null,
        (row.state as string | null) ?? null,
        (row.pincode as string | null) ?? null,
        String(row.country || 'India'),
        String(row.location_source || 'NONE'),
        String(row.tracking_status || 'STOPPED'),
        String(row.consent_status || 'REVOKED'),
        (row.tracking_expires_at as string | null) ?? null,
        String(row.last_ts)
      );
    }
  }
}

function seedInitialData(): void {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM complaints').get() as { count: number };
  if (countRow.count > 0) {
    backfillSeededGpsMetadata();
    backfillCitizenCodes();
    backfillVerificationRecords();
    backfillGpsTrackingRecords();
    return;
  }

  const now = new Date();
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600 * 1000).toISOString();

  const insertCitizen = db.prepare(`
    INSERT INTO users (citizen_code, full_name, email, mobile_number, password, role, mobile_verified, created_at)
    VALUES (?, ?, ?, ?, ?, 'CITIZEN', ?, ?)
  `);

  const citizens = [
    ['CIT-2026-0001', 'Ramesh Patel', 'ramesh.patel@example.org', '9825011223', 'CITIZEN_NO_LOGIN', 1, hoursAgo(180)],
    ['CIT-2026-0002', 'Sunita Devi', 'sunita.devi@example.org', '9825044556', 'CITIZEN_NO_LOGIN', 1, hoursAgo(140)],
    ['CIT-2026-0003', 'Mahesh Deshmukh', 'mahesh.d@example.org', '9825077889', 'CITIZEN_NO_LOGIN', 1, hoursAgo(96)],
    ['CIT-2026-0004', 'Kavita Verma', 'kavita.verma@example.org', '9825099001', 'CITIZEN_NO_LOGIN', 1, hoursAgo(72)],
    ['CIT-2026-0005', 'Harish Yadav', 'harish.y@example.org', '9825033445', 'CITIZEN_NO_LOGIN', 0, hoursAgo(30)],
  ] as const;

  const citizenIds: number[] = [];
  for (const c of citizens) {
    const res = insertCitizen.run(c[0], c[1], c[2], c[3], c[4], c[5], c[6]);
    citizenIds.push(Number(res.lastInsertRowid));
  }

  const insertComplaint = db.prepare(`
    INSERT INTO complaints (
      complaint_id, title, description, category, priority, location, village_name,
      panchayat, taluk, latitude, longitude, device_latitude, device_longitude,
      location_accuracy, location_source, district, state, pincode,
      image_path, user_id, assigned_department, assigned_officer, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertHistory = db.prepare(`
    INSERT INTO complaint_history (
      complaint_id, previous_status, new_status, admin_remarks, updated_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);

  const sampleComplaints = [
    {
      id: 'GS-2026-0001',
      title: 'Deep pothole near Primary School main gate',
      description: 'A wide asphalt pothole has formed near the Primary School bus stop causing waterlogging and difficulty for two-wheelers and school children.',
      category: 'Road Problems',
      priority: 'High',
      location: 'Main Bazaar Road, opposite Government Primary School',
      village: 'Pipliya Kalan',
      image: '/src/assets/images/report_road_pothole_1795835096878.jpg',
      userId: citizenIds[0],
      dept: 'Public Works Department (PWD)',
      status: 'In Progress',
      createdAt: hoursAgo(96),
      updatedAt: hoursAgo(18),
      history: [
        [null, 'Submitted', 'Complaint registered by citizen via Gram Seva portal.', 'Citizen Portal', hoursAgo(96)],
        ['Submitted', 'Under Review', 'Verified road damage photo with ward supervisor.', 'Panchayat Desk', hoursAgo(72)],
        ['Under Review', 'Assigned', 'Assigned to PWD road maintenance unit.', 'Panchayat Desk', hoursAgo(48)],
        ['Assigned', 'In Progress', 'Bitumen patching crew scheduled and gravel delivered on site.', 'PWD Engineer', hoursAgo(18)],
      ],
    },
    {
      id: 'GS-2026-0002',
      title: 'Leaking valve at Ward 3 community water standpost',
      description: 'The main brass shutoff valve at the Ward 3 community tap is leaking continuously, creating slippery mud around the stone platform and wasting drinking water.',
      category: 'Water Supply',
      priority: 'Critical',
      location: 'Ward 3 Chok, near Hanuman Temple',
      village: 'Pipliya Kalan',
      image: '/src/assets/images/report_water_tap_1795835097882.jpg',
      userId: citizenIds[1],
      dept: 'Rural Water Supply & Sanitation',
      status: 'Resolved',
      createdAt: hoursAgo(140),
      updatedAt: hoursAgo(92),
      history: [
        [null, 'Submitted', 'Complaint registered by citizen via Gram Seva portal.', 'Citizen Portal', hoursAgo(140)],
        ['Submitted', 'Assigned', 'Prioritized for urgent plumbing repair.', 'Panchayat Desk', hoursAgo(132)],
        ['Assigned', 'In Progress', 'Technician replacing worn valve assembly and sealing joint.', 'Water Supply Team', hoursAgo(110)],
        ['In Progress', 'Resolved', 'New brass valve fitted and drainage apron cleaned. Verified leak-free.', 'Water Supply Team', hoursAgo(92)],
      ],
    },
    {
      id: 'GS-2026-0003',
      title: 'Solar streetlights non-functional along East Canal lane',
      description: 'Four consecutive solar LED poles along the East Canal footpath have stopped turning on after dusk, affecting evening commuters.',
      category: 'Street Lights',
      priority: 'Medium',
      location: 'East Canal Footpath, Poles 12 to 15',
      village: 'Nandgaon',
      image: null,
      userId: citizenIds[2],
      dept: 'Village Electricity Board',
      status: 'Resolved',
      createdAt: hoursAgo(120),
      updatedAt: hoursAgo(84),
      history: [
        [null, 'Submitted', 'Complaint registered by citizen via Gram Seva portal.', 'Citizen Portal', hoursAgo(120)],
        ['Submitted', 'Under Review', 'Logged for electrical maintenance inspection.', 'Panchayat Desk', hoursAgo(112)],
        ['Under Review', 'Resolved', 'Replaced faulty battery charge controllers on all 4 poles.', 'Electrical Team', hoursAgo(84)],
      ],
    },
    {
      id: 'GS-2026-0004',
      title: 'Blocked stormwater drain near Panchayat Mandi',
      description: 'Silt and plastic debris have clogged the covered drain outlet beside the vegetable mandi, causing stagnant water overflow.',
      category: 'Drainage Problems',
      priority: 'High',
      location: 'North Mandi Lane, Sector B',
      village: 'Devpura',
      image: null,
      userId: citizenIds[3],
      dept: 'Sanitation & Solid Waste Cell',
      status: 'Assigned',
      createdAt: hoursAgo(48),
      updatedAt: hoursAgo(24),
      history: [
        [null, 'Submitted', 'Complaint registered by citizen via Gram Seva portal.', 'Citizen Portal', hoursAgo(48)],
        ['Submitted', 'Under Review', 'Reviewed drain blockage report from North Mandi.', 'Panchayat Desk', hoursAgo(36)],
        ['Under Review', 'Assigned', 'Desilting tractor and sanitation crew assigned.', 'Sanitation Officer', hoursAgo(24)],
      ],
    },
    {
      id: 'GS-2026-0005',
      title: 'Overflowing community waste bin at Bus Stand',
      description: 'The twin segregation bins near the main village bus stand have not been cleared for three days.',
      category: 'Waste Management',
      priority: 'Medium',
      location: 'Central Bus Stand Gate',
      village: 'Nandgaon',
      image: null,
      userId: citizenIds[4],
      dept: 'Sanitation & Solid Waste Cell',
      status: 'Resolved',
      createdAt: hoursAgo(72),
      updatedAt: hoursAgo(46),
      history: [
        [null, 'Submitted', 'Complaint registered by citizen via Gram Seva portal.', 'Citizen Portal', hoursAgo(72)],
        ['Submitted', 'Resolved', 'Waste collection vehicle cleared bins and restored daily pickup schedule.', 'Sanitation Officer', hoursAgo(46)],
      ],
    },
    {
      id: 'GS-2026-0006',
      title: 'Low-hanging electrical cable near Dairy Cooperative',
      description: 'An overhead service cable has sagged low across the Dairy Cooperative entrance after strong winds.',
      category: 'Electricity',
      priority: 'Critical',
      location: 'Dairy Cooperative Road, Ward 1',
      village: 'Devpura',
      image: null,
      userId: citizenIds[2],
      dept: null,
      status: 'Submitted',
      createdAt: hoursAgo(8),
      updatedAt: hoursAgo(8),
      history: [
        [null, 'Submitted', 'Complaint registered by citizen via Gram Seva portal.', 'Citizen Portal', hoursAgo(8)],
      ],
    },
  ];

  for (const item of sampleComplaints) {
    const gps = SAMPLE_GPS_BACKFILL[item.id];
    insertComplaint.run(
      item.id,
      item.title,
      item.description,
      item.category,
      item.priority,
      item.location,
      item.village,
      gps.panchayat,
      gps.taluk,
      gps.lat,
      gps.lng,
      gps.lat,
      gps.lng,
      gps.acc,
      gps.src,
      gps.district,
      gps.state,
      gps.pincode,
      item.image,
      item.userId,
      item.dept,
      gps.officer,
      item.status,
      item.createdAt,
      item.updatedAt
    );

    for (const h of item.history) {
      insertHistory.run(item.id, h[0], h[1], h[2], h[3], h[4]);
    }
  }

  backfillVerificationRecords();
  backfillGpsTrackingRecords();
}

seedInitialData();
