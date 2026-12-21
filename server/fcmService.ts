import crypto from 'node:crypto';
import { db } from './db.ts';
import { syncFcmTokenToMongo } from './mongoService.ts';

export interface FcmConfigStatus {
  configured: boolean;
  projectId: string | null;
  missingEnvVars: string[];
  activeTokens: {
    total: number;
    admin: number;
    citizen: number;
  };
}

export interface FcmSendResult {
  status: 'SENT' | 'FAILED' | 'NOT_CONFIGURED' | 'NO_RECIPIENTS';
  sentCount: number;
  failedCount: number;
  invalidTokensRemoved: number;
  detail: string;
}

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

let cachedAccessToken: { token: string; expiresAtMs: number } | null = null;

function getFcmCredentials(): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  missing: string[];
} {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || '';
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim() || '';
  const rawPrivateKey = process.env.FIREBASE_PRIVATE_KEY?.trim() || '';
  const privateKey = rawPrivateKey.replace(/\\n/g, '\n');

  const missing: string[] = [];
  if (!projectId) missing.push('FIREBASE_PROJECT_ID');
  if (!clientEmail) missing.push('FIREBASE_CLIENT_EMAIL');
  if (!privateKey || !privateKey.includes('BEGIN PRIVATE KEY')) {
    missing.push('FIREBASE_PRIVATE_KEY');
  }

  return { projectId, clientEmail, privateKey, missing };
}

export function isValidFcmToken(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  return trimmed.length >= 20 && trimmed.length <= 4096 && !/\s/.test(trimmed);
}

export function getFcmConfigStatus(): FcmConfigStatus {
  const creds = getFcmCredentials();
  const totalRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM fcm_device_tokens WHERE active = 1')
    .get() as { cnt: number };
  const adminRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM fcm_device_tokens WHERE active = 1 AND role = 'ADMIN'")
    .get() as { cnt: number };
  const citizenRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM fcm_device_tokens WHERE active = 1 AND role = 'CITIZEN'")
    .get() as { cnt: number };

  return {
    configured: creds.missing.length === 0,
    projectId: creds.projectId || null,
    missingEnvVars: creds.missing,
    activeTokens: {
      total: totalRow?.cnt ?? 0,
      admin: adminRow?.cnt ?? 0,
      citizen: citizenRow?.cnt ?? 0,
    },
  };
}

export function registerFcmDeviceToken(input: {
  token: string;
  role: 'CITIZEN' | 'ADMIN';
  userId?: number | null;
  citizenCode?: string | null;
  complaintId?: string | null;
  platform?: string;
  appVersion?: string | null;
}): void {
  const nowIso = new Date().toISOString();
  const platform = (input.platform || 'android').trim().toLowerCase().slice(0, 32) || 'android';
  const appVersion = input.appVersion ? String(input.appVersion).trim().slice(0, 32) : null;
  const complaintId = input.complaintId ? String(input.complaintId).trim().toUpperCase().slice(0, 40) : null;
  const citizenCode = input.citizenCode ? String(input.citizenCode).trim().slice(0, 40) : null;

  db.prepare(
    `INSERT INTO fcm_device_tokens (
      token, role, user_id, citizen_code, complaint_id, platform, app_version,
      active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(token) DO UPDATE SET
      role = excluded.role,
      user_id = COALESCE(excluded.user_id, fcm_device_tokens.user_id),
      citizen_code = COALESCE(excluded.citizen_code, fcm_device_tokens.citizen_code),
      complaint_id = COALESCE(excluded.complaint_id, fcm_device_tokens.complaint_id),
      platform = excluded.platform,
      app_version = COALESCE(excluded.app_version, fcm_device_tokens.app_version),
      active = 1,
      updated_at = excluded.updated_at`
  ).run(
    input.token.trim(),
    input.role,
    input.userId ?? null,
    citizenCode,
    complaintId,
    platform,
    appVersion,
    nowIso,
    nowIso
  );

  void syncFcmTokenToMongo(input.token.trim());
}

export function deactivateFcmDeviceToken(token: string): boolean {
  const nowIso = new Date().toISOString();
  const res = db
    .prepare('UPDATE fcm_device_tokens SET active = 0, updated_at = ? WHERE token = ?')
    .run(nowIso, token.trim());
  if (res.changes > 0) {
    void syncFcmTokenToMongo(token.trim());
    return true;
  }
  return false;
}

async function getGoogleAccessToken(
  clientEmail: string,
  privateKey: string
): Promise<string> {
  if (cachedAccessToken && Date.now() < cachedAccessToken.expiresAtMs - 60_000) {
    return cachedAccessToken.token;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: clientEmail,
      scope: FCM_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  ).toString('base64url');

  const signingInput = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(privateKey).toString('base64url');
  const jwt = `${signingInput}.${signature}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: jwt,
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: controller.signal,
  }).finally(() => clearTimeout(timeout));

  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };

  if (!res.ok || !json.access_token) {
    throw new Error(json.error_description || json.error || `OAuth2 HTTP ${res.status}`);
  }

  cachedAccessToken = {
    token: json.access_token,
    expiresAtMs: Date.now() + (Number(json.expires_in) || 3600) * 1000,
  };
  return json.access_token;
}

export async function sendPushToTokens(
  tokens: string[],
  payload: {
    title: string;
    body: string;
    data?: Record<string, string>;
  }
): Promise<FcmSendResult> {
  const uniqueTokens = Array.from(new Set(tokens.map((t) => t.trim()).filter(isValidFcmToken)));
  if (uniqueTokens.length === 0) {
    return {
      status: 'NO_RECIPIENTS',
      sentCount: 0,
      failedCount: 0,
      invalidTokensRemoved: 0,
      detail: 'No active registered Android FCM device tokens matched the recipient.',
    };
  }

  const creds = getFcmCredentials();
  if (creds.missing.length > 0) {
    return {
      status: 'NOT_CONFIGURED',
      sentCount: 0,
      failedCount: 0,
      invalidTokensRemoved: 0,
      detail: `Firebase Cloud Messaging is not configured. Missing: ${creds.missing.join(', ')}.`,
    };
  }

  let accessToken: string;
  try {
    accessToken = await getGoogleAccessToken(creds.clientEmail, creds.privateKey);
  } catch (err) {
    return {
      status: 'FAILED',
      sentCount: 0,
      failedCount: uniqueTokens.length,
      invalidTokensRemoved: 0,
      detail: `FCM authentication failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
    };
  }

  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(creds.projectId)}/messages:send`;
  let sentCount = 0;
  let failedCount = 0;
  let invalidTokensRemoved = 0;
  const safeData: Record<string, string> = {};
  if (payload.data) {
    for (const [k, v] of Object.entries(payload.data)) {
      safeData[k] = String(v);
    }
  }

  for (const token of uniqueTokens) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token,
            notification: {
              title: payload.title,
              body: payload.body,
            },
            data: safeData,
            android: {
              priority: 'HIGH',
              notification: {
                channel_id: 'gram_seva_alerts',
                sound: 'default',
              },
            },
          },
        }),
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout));

      if (res.ok) {
        sentCount++;
      } else {
        failedCount++;
        const rawErr = await res.text();
        if (res.status === 404 || rawErr.includes('UNREGISTERED')) {
          if (deactivateFcmDeviceToken(token)) {
            invalidTokensRemoved++;
          }
        }
      }
    } catch {
      failedCount++;
    }
  }

  return {
    status: sentCount > 0 ? 'SENT' : 'FAILED',
    sentCount,
    failedCount,
    invalidTokensRemoved,
    detail:
      sentCount > 0
        ? `Sent FCM push to ${sentCount}/${uniqueTokens.length} device(s).`
        : `Failed to deliver FCM push to ${failedCount} device(s).`,
  };
}

export async function notifyCitizenPushForComplaint(input: {
  userId?: number | null;
  citizenCode?: string | null;
  complaintId: string;
  title: string;
  body: string;
  status: string;
}): Promise<FcmSendResult> {
  const rows = db
    .prepare(
      `SELECT token FROM fcm_device_tokens
       WHERE active = 1 AND role = 'CITIZEN'
         AND (
           (? IS NOT NULL AND user_id = ?)
           OR (? IS NOT NULL AND citizen_code = ?)
           OR complaint_id = ?
         )`
    )
    .all(
      input.userId ?? null,
      input.userId ?? null,
      input.citizenCode ?? null,
      input.citizenCode ?? null,
      input.complaintId.toUpperCase()
    ) as Array<{ token: string }>;

  return sendPushToTokens(
    rows.map((r) => r.token),
    {
      title: input.title,
      body: input.body,
      data: {
        complaintId: input.complaintId,
        status: input.status,
        route: `/track?id=${encodeURIComponent(input.complaintId)}`,
      },
    }
  );
}

export async function notifyAdminsPushForComplaint(input: {
  complaintId: string;
  title: string;
  body: string;
  category: string;
}): Promise<FcmSendResult> {
  const rows = db
    .prepare("SELECT token FROM fcm_device_tokens WHERE active = 1 AND role = 'ADMIN'")
    .all() as Array<{ token: string }>;

  return sendPushToTokens(
    rows.map((r) => r.token),
    {
      title: input.title,
      body: input.body,
      data: {
        complaintId: input.complaintId,
        category: input.category,
        route: '/admin',
      },
    }
  );
}

export async function logFcmStartupStatus(): Promise<void> {
  const status = getFcmConfigStatus();
  if (!status.configured) {
    console.log(
      `[Firebase FCM] NOT_CONFIGURED — Missing: ${status.missingEnvVars.join(', ')}.`
    );
    return;
  }
  console.log(
    `[Firebase FCM] CONFIGURED — Project "${status.projectId}", active tokens: ${status.activeTokens.total} (${status.activeTokens.admin} admin, ${status.activeTokens.citizen} citizen).`
  );
}
