import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const TOKEN_SECRET = process.env.JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const CITIZEN_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export interface AdminTokenPayload {
  userId: number;
  email: string;
  fullName: string;
  role: 'ADMIN';
  exp: number;
}

export interface CitizenTokenPayload {
  userId: number;
  citizenCode: string;
  mobileNumber: string;
  fullName: string;
  email: string;
  role: 'CITIZEN';
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  admin?: AdminTokenPayload;
  citizen?: CitizenTokenPayload;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) {
    return false;
  }
  const [salt, originalHashHex] = parts;
  if (!salt || !originalHashHex) {
    return false;
  }
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHashHex, 'hex');
  if (derived.length !== original.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, original);
}

export function safeCompareStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signAdminToken(payload: Omit<AdminTokenPayload, 'exp'>): string {
  const fullPayload: AdminTokenPayload = {
    ...payload,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifyAdminToken(token: string): AdminTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) {
    return null;
  }
  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(encodedPayload)
    .digest('base64url');

  if (!safeCompareStrings(signature, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as AdminTokenPayload;
    if (!parsed || parsed.role !== 'ADMIN' || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function signCitizenToken(payload: Omit<CitizenTokenPayload, 'exp'>): string {
  const fullPayload: CitizenTokenPayload = {
    ...payload,
    exp: Date.now() + CITIZEN_TOKEN_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`citizen:${encodedPayload}`)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifyCitizenToken(token: string): CitizenTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) {
    return null;
  }
  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`citizen:${encodedPayload}`)
    .digest('base64url');

  if (!safeCompareStrings(signature, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as CitizenTokenPayload;
    if (!parsed || parsed.role !== 'CITIZEN' || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Administrator authentication required.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifyAdminToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired administrator session. Please sign in again.' });
    return;
  }
  req.admin = payload;
  next();
}

export function optionalCitizen(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice('Bearer '.length).trim();
    const payload = verifyCitizenToken(token);
    if (payload) {
      req.citizen = payload;
    }
  }
  next();
}

export function normalizeMobileNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length > 10 && digits.startsWith('91')) {
    return digits.slice(-10);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

export function maskMobileNumber(raw: string | null | undefined): string {
  const clean = String(raw || '').trim();
  if (!clean) return '—';
  const digits = clean.replace(/\D/g, '');
  if (digits.length < 6) {
    return `${clean.slice(0, 2)}XXXX`;
  }
  return `${digits.slice(0, 2)}${'X'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-2)}`;
}

export function isValidIndianMobile(raw: string): boolean {
  const clean = String(raw || '').trim();
  const digits = clean.replace(/\D/g, '');
  if (
    !(
      digits.length === 10 ||
      (digits.length === 11 && digits.startsWith('0')) ||
      (digits.length === 12 && digits.startsWith('91'))
    )
  ) {
    return false;
  }
  const norm = normalizeMobileNumber(clean);
  return /^[6-9]\d{9}$/.test(norm);
}

export interface VerificationSessionTokenPayload {
  sessionId: string;
  role: 'VERIFICATION_SESSION';
  exp: number;
}

const VERIFICATION_SESSION_TTL_MS = 2 * 60 * 60 * 1000;

export function signVerificationSessionToken(sessionId: string): string {
  const fullPayload: VerificationSessionTokenPayload = {
    sessionId,
    role: 'VERIFICATION_SESSION',
    exp: Date.now() + VERIFICATION_SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`verify-session:${encodedPayload}`)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifyVerificationSessionToken(token: string): VerificationSessionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) {
    return null;
  }
  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`verify-session:${encodedPayload}`)
    .digest('base64url');

  if (!safeCompareStrings(signature, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as VerificationSessionTokenPayload;
    if (
      !parsed ||
      parsed.role !== 'VERIFICATION_SESSION' ||
      typeof parsed.sessionId !== 'string' ||
      !parsed.sessionId ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtp(mobile: string, otp: string): string {
  return crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`otp:${normalizeMobileNumber(mobile)}:${otp}`)
    .digest('hex');
}

export function verifyOtpHash(mobile: string, otp: string, storedHash: string): boolean {
  const candidate = hashOtp(mobile, otp);
  return safeCompareStrings(candidate, storedHash);
}

export function hashChannelOtp(
  channel: 'EMAIL' | 'WHATSAPP' | 'SMS',
  sessionId: string,
  identifier: string,
  otp: string
): string {
  const normalizedId =
    channel === 'EMAIL' ? identifier.trim().toLowerCase() : normalizeMobileNumber(identifier);
  return crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`channel-otp:${channel}:${sessionId}:${normalizedId}:${otp.trim()}`)
    .digest('hex');
}

export function verifyChannelOtpHash(
  channel: 'EMAIL' | 'WHATSAPP' | 'SMS',
  sessionId: string,
  identifier: string,
  otp: string,
  storedHash: string
): boolean {
  const candidate = hashChannelOtp(channel, sessionId, identifier, otp);
  return safeCompareStrings(candidate, storedHash);
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
