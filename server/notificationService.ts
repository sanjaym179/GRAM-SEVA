import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { db } from './db.ts';
import { escapeHtml, normalizeMobileNumber } from './auth.ts';
import { broadcastAdminEvent, broadcastCitizenEvent } from './wsHub.ts';

export type DeliveryStatus = 'DELIVERED' | 'SENT' | 'FAILED' | 'PENDING_CONFIG' | 'RETRY_PENDING';
export type NotificationChannel = 'IN_APP' | 'SMS' | 'EMAIL' | 'WHATSAPP';
export type ProviderHealthState = 'CONFIGURED' | 'NOT_CONFIGURED' | 'CONNECTION_FAILED';

export type LifecycleEventType =
  | 'SUBMITTED'
  | 'PENDING'
  | 'UNDER_REVIEW'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'RESOLVED'
  | 'REJECTED'
  | 'VERIFICATION_REQUIRED';

export interface ProviderConfigStatus {
  smsConfigured: boolean;
  smsProvider: string;
  smsRequiredEnvVars: string[];
  emailConfigured: boolean;
  emailProvider: string;
  emailRequiredEnvVars: string[];
  emailMissingEnvVars: string[];
  whatsappConfigured: boolean;
  whatsappProvider: string;
  whatsappRequiredEnvVars: string[];
  whatsappMissingEnvVars: string[];
  adminContactEmail: string;
  adminContactPhone: string;
}

export interface ChannelHealthResult {
  status: ProviderHealthState;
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

export interface DetailedOtpConfigSnapshot {
  email: {
    health: ChannelHealthResult;
    fields: ProviderFieldMeta[];
  };
  whatsapp: {
    health: ChannelHealthResult;
    fields: ProviderFieldMeta[];
  };
  sms: {
    configured: boolean;
    provider: string;
  };
  webhookPath: string;
}

export const EMAIL_SETTING_KEYS = [
  'EMAIL_PROVIDER',
  'SMTP_HOST',
  'SMTP_PORT',
  'BREVO_SMTP_USER',
  'BREVO_SMTP_KEY',
  'BREVO_FROM_EMAIL',
  'BREVO_FROM_NAME',
  'BREVO_API_KEY',
  'RESEND_API_KEY',
  'SENDGRID_API_KEY',
] as const;

export const WHATSAPP_SETTING_KEYS = [
  'WHATSAPP_PROVIDER',
  'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_PHONE_NUMBER_ID',
  'WHATSAPP_BUSINESS_ACCOUNT_ID',
  'WHATSAPP_VERIFY_TOKEN',
  'WHATSAPP_API_VERSION',
  'WHATSAPP_OTP_TEMPLATE_NAME',
  'WHATSAPP_CONFIRMATION_TEMPLATE_NAME',
  'WHATSAPP_TEMPLATE_LANG',
] as const;

const ALL_ALLOWED_SETTING_KEYS = new Set<string>([
  ...EMAIL_SETTING_KEYS,
  ...WHATSAPP_SETTING_KEYS,
]);

const SECRET_SETTING_KEYS = new Set<string>([
  'BREVO_SMTP_KEY',
  'BREVO_API_KEY',
  'RESEND_API_KEY',
  'SENDGRID_API_KEY',
  'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_VERIFY_TOKEN',
]);

const PLACEHOLDER_TOKENS = new Set([
  'admin1234',
  'undefined',
  'null',
  'none',
  'unset',
  'not_set',
  'placeholder',
  'changeme',
  'replace_me',
]);

const GRAPH_VERSION_FALLBACK = 'v21.0';

let cachedEmailHealth: ChannelHealthResult | null = null;
let cachedWhatsAppHealth: ChannelHealthResult | null = null;

export function isValidEmailAddress(rawEmail: string | null | undefined): boolean {
  const clean = String(rawEmail || '').trim();
  return clean.length >= 5 && clean.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

export function isValidMobileNumber(rawMobile: string | null | undefined): boolean {
  const clean = String(rawMobile || '').trim();
  if (!clean) return false;
  const digits = clean.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

function sanitizeConfigValue(key: string, raw: string | undefined | null): string {
  const val = (raw || '').trim();
  if (!val) return '';
  const lower = val.toLowerCase();
  if (
    PLACEHOLDER_TOKENS.has(lower) ||
    lower.startsWith('your_') ||
    (val.startsWith('<') && val.endsWith('>')) ||
    (val.startsWith('[') && val.endsWith(']'))
  ) {
    return '';
  }

  if (key === 'EMAIL_PROVIDER') {
    const up = val.toUpperCase();
    return ['BREVO', 'BREVO_API', 'SMTP', 'RESEND', 'SENDGRID'].includes(up) ? up : '';
  }
  if (key === 'SMS_PROVIDER') {
    const up = val.toUpperCase();
    return ['MSG91', 'TWILIO', 'FAST2SMS'].includes(up) ? up : '';
  }
  if (key === 'WHATSAPP_PROVIDER') {
    const up = val.toUpperCase();
    if (up === 'META' || up === 'META_CLOUD' || up === 'WHATSAPP_CLOUD') return 'META_CLOUD';
    if (up === 'TWILIO') return 'TWILIO';
    return '';
  }
  if (key === 'SMTP_PORT' || key === 'EMAIL_PORT') {
    const n = Number(val);
    return Number.isInteger(n) && n >= 1 && n <= 65535 ? String(n) : '';
  }
  if (key === 'SMTP_HOST' || key === 'EMAIL_HOST') {
    return val.includes('.') || lower === 'localhost' ? val : '';
  }
  if (
    key === 'BREVO_FROM_EMAIL' ||
    key === 'SMTP_FROM' ||
    key === 'EMAIL_FROM' ||
    key === 'ADMIN_CONTACT_EMAIL' ||
    key === 'EMAIL_USER' ||
    key === 'BREVO_SMTP_USER'
  ) {
    const cleanAddr = extractCleanEmailAddress(val);
    if (cleanAddr.toLowerCase().startsWith('admin1234@')) return '';
    return key === 'EMAIL_USER' || key === 'BREVO_SMTP_USER'
      ? val
      : isValidEmailAddress(cleanAddr)
        ? val
        : '';
  }
  if (key === 'TWILIO_ACCOUNT_SID') {
    return /^AC[a-f0-9]{16,}$/i.test(val) ? val : '';
  }
  if (key === 'TWILIO_FROM_NUMBER' || key === 'TWILIO_WHATSAPP_NUMBER') {
    const cleaned = val.replace(/^whatsapp:/i, '').trim();
    return /^\+?\d{8,15}$/.test(cleaned) ? val : '';
  }
  if (key === 'WHATSAPP_PHONE_NUMBER_ID' || key === 'WHATSAPP_BUSINESS_ACCOUNT_ID') {
    return /^\d{5,30}$/.test(val) ? val : '';
  }
  if (key === 'WHATSAPP_API_VERSION') {
    return /^v\d{1,2}\.\d{1,2}$/i.test(val) ? val : '';
  }
  if (key === 'WHATSAPP_OTP_TEMPLATE_NAME' || key === 'WHATSAPP_CONFIRMATION_TEMPLATE_NAME') {
    return /^[a-z0-9_.-]{2,128}$/i.test(val) ? val : '';
  }
  if (key === 'WHATSAPP_TEMPLATE_LANG') {
    return /^[a-z]{2}(_[A-Z]{2})?$/i.test(val) ? val : '';
  }
  if (
    key === 'BREVO_API_KEY' ||
    key === 'BREVO_SMTP_KEY' ||
    key === 'RESEND_API_KEY' ||
    key === 'SENDGRID_API_KEY' ||
    key === 'TWILIO_AUTH_TOKEN' ||
    key === 'MSG91_AUTH_KEY' ||
    key === 'FAST2SMS_API_KEY' ||
    key === 'SMS_API_KEY' ||
    key === 'WHATSAPP_ACCESS_TOKEN'
  ) {
    return val.length >= 12 ? val : '';
  }
  if (key === 'WHATSAPP_VERIFY_TOKEN') {
    return val.length >= 4 ? val : '';
  }
  if (key === 'MSG91_TEMPLATE_ID') {
    return val.length >= 8 && !/^admin/i.test(val) ? val : '';
  }
  return val;
}

function getSettingsEncryptionKey(): Buffer {
  const envSeed =
    process.env.SETTINGS_ENCRYPTION_KEY?.trim() || process.env.JWT_SECRET?.trim() || '';
  if (envSeed) {
    return crypto.createHash('sha256').update(envSeed).digest();
  }

  const row = db
    .prepare("SELECT meta_value FROM server_instance_meta WHERE meta_key = 'settings_encryption_seed'")
    .get() as { meta_value: string } | undefined;

  if (row?.meta_value) {
    return crypto.createHash('sha256').update(row.meta_value).digest();
  }

  const generated = crypto.randomBytes(32).toString('hex');
  db.prepare(
    `INSERT OR IGNORE INTO server_instance_meta (meta_key, meta_value, created_at)
     VALUES ('settings_encryption_seed', ?, ?)`
  ).run(generated, new Date().toISOString());

  const persisted = db
    .prepare("SELECT meta_value FROM server_instance_meta WHERE meta_key = 'settings_encryption_seed'")
    .get() as { meta_value: string } | undefined;

  return crypto
    .createHash('sha256')
    .update(persisted?.meta_value || generated)
    .digest();
}

function encryptSettingValue(plaintext: string): string {
  const key = getSettingsEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptSettingValue(stored: string): string {
  const parts = stored.split(':');
  if (parts.length !== 3) return '';
  const [ivHex, tagHex, dataHex] = parts;
  if (!ivHex || !tagHex || !dataHex) return '';
  try {
    const key = getSettingsEncryptionKey();
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(tagHex, 'hex');
    const ciphertext = Buffer.from(dataHex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

export function maskSecretHint(value: string, isSecret: boolean): string {
  const clean = value.trim();
  if (!clean) return '';
  if (!isSecret) return clean;
  if (clean.length <= 6) return '••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function getEffectiveSettingWithSource(key: string): {
  value: string;
  source: 'env' | 'db' | 'none';
  updatedAt: string | null;
} {
  if (ALL_ALLOWED_SETTING_KEYS.has(key)) {
    const dbRow = db
      .prepare(
        'SELECT encrypted_value, updated_at FROM server_provider_settings WHERE setting_key = ?'
      )
      .get(key) as { encrypted_value: string; updated_at: string } | undefined;

    if (dbRow?.encrypted_value) {
      const decrypted = sanitizeConfigValue(key, decryptSettingValue(dbRow.encrypted_value));
      if (decrypted) {
        return {
          value: decrypted,
          source: 'db',
          updatedAt: dbRow.updated_at || null,
        };
      }
    }
  }

  const envValue = sanitizeConfigValue(key, process.env[key]);
  if (envValue) {
    return {
      value: envValue,
      source: 'env',
      updatedAt: null,
    };
  }

  return {
    value: '',
    source: 'none',
    updatedAt: null,
  };
}

export function getEffectiveSetting(key: string): string {
  return getEffectiveSettingWithSource(key).value;
}

export function saveProviderSettings(
  updates: Record<string, unknown>,
  updatedBy: string
): { updatedKeys: string[]; clearedKeys: string[] } {
  const nowIso = new Date().toISOString();
  const updatedKeys: string[] = [];
  const clearedKeys: string[] = [];

  const upsertStmt = db.prepare(`
    INSERT INTO server_provider_settings (
      setting_key, encrypted_value, is_secret, masked_hint, updated_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(setting_key) DO UPDATE SET
      encrypted_value = excluded.encrypted_value,
      is_secret = excluded.is_secret,
      masked_hint = excluded.masked_hint,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `);
  const deleteStmt = db.prepare('DELETE FROM server_provider_settings WHERE setting_key = ?');

  for (const [rawKey, rawValue] of Object.entries(updates)) {
    if (!ALL_ALLOWED_SETTING_KEYS.has(rawKey)) {
      continue;
    }

    if (rawValue === null || rawValue === undefined || String(rawValue).trim() === '') {
      deleteStmt.run(rawKey);
      clearedKeys.push(rawKey);
      continue;
    }

    const rawStr = String(rawValue).trim();
    const sanitized = sanitizeConfigValue(rawKey, rawStr);
    if (!sanitized) {
      throw new Error(`Invalid or placeholder value provided for ${rawKey}.`);
    }

    const isSecret = SECRET_SETTING_KEYS.has(rawKey);
    const encrypted = encryptSettingValue(sanitized);
    const hint = maskSecretHint(sanitized, isSecret);
    upsertStmt.run(rawKey, encrypted, isSecret ? 1 : 0, hint, updatedBy, nowIso);
    updatedKeys.push(rawKey);
  }

  cachedEmailHealth = null;
  cachedWhatsAppHealth = null;

  return { updatedKeys, clearedKeys };
}

function getMsg91AuthKey(smsProviderRaw: string): string {
  return (
    sanitizeConfigValue('MSG91_AUTH_KEY', process.env.MSG91_AUTH_KEY) ||
    (smsProviderRaw === 'MSG91'
      ? sanitizeConfigValue('SMS_API_KEY', process.env.SMS_API_KEY)
      : '')
  );
}

function getMsg91SenderId(): string {
  return (
    sanitizeConfigValue('MSG91_SENDER_ID', process.env.MSG91_SENDER_ID) ||
    sanitizeConfigValue('SMS_SENDER_ID', process.env.SMS_SENDER_ID)
  );
}

function getFast2SmsApiKey(): string {
  return (
    sanitizeConfigValue('FAST2SMS_API_KEY', process.env.FAST2SMS_API_KEY) ||
    sanitizeConfigValue('SMS_API_KEY', process.env.SMS_API_KEY)
  );
}

function isBrevoSmtpActive(): boolean {
  const emailProviderRaw = getEffectiveSetting('EMAIL_PROVIDER').toUpperCase();
  if (emailProviderRaw && emailProviderRaw !== 'BREVO' && emailProviderRaw !== 'SMTP') {
    return false;
  }
  return Boolean(
    getEffectiveSetting('BREVO_SMTP_USER') && getEffectiveSetting('BREVO_SMTP_KEY')
  );
}

function getSmtpHost(): string {
  if (isBrevoSmtpActive()) {
    return getEffectiveSetting('SMTP_HOST') || 'smtp-relay.brevo.com';
  }
  return (
    getEffectiveSetting('SMTP_HOST') ||
    sanitizeConfigValue('EMAIL_HOST', process.env.EMAIL_HOST)
  );
}

function getSmtpPort(): number {
  if (isBrevoSmtpActive()) {
    return Number(getEffectiveSetting('SMTP_PORT') || 587);
  }
  return Number(
    getEffectiveSetting('SMTP_PORT') ||
      sanitizeConfigValue('EMAIL_PORT', process.env.EMAIL_PORT) ||
      587
  );
}

function getSmtpUser(): string {
  if (isBrevoSmtpActive()) {
    return getEffectiveSetting('BREVO_SMTP_USER');
  }
  return (
    getEffectiveSetting('BREVO_SMTP_USER') ||
    sanitizeConfigValue('SMTP_USER', process.env.SMTP_USER) ||
    sanitizeConfigValue('EMAIL_USER', process.env.EMAIL_USER) ||
    sanitizeConfigValue('BREVO_SMTP_LOGIN', process.env.BREVO_SMTP_LOGIN)
  );
}

function getSmtpPass(): string {
  if (isBrevoSmtpActive()) {
    return getEffectiveSetting('BREVO_SMTP_KEY');
  }
  return (
    getEffectiveSetting('BREVO_SMTP_KEY') ||
    sanitizeConfigValue('SMTP_PASS', process.env.SMTP_PASS) ||
    sanitizeConfigValue('EMAIL_PASSWORD', process.env.EMAIL_PASSWORD) ||
    sanitizeConfigValue('SMTP_PASSWORD', process.env.SMTP_PASSWORD)
  );
}

function extractCleanEmailAddress(raw: string): string {
  const trimmed = raw.trim();
  const angleMatch = trimmed.match(/<([^>\s]+@[^>\s]+)>/);
  if (angleMatch) {
    return angleMatch[1].trim();
  }
  return trimmed.replace(/[\r\n"<>]/g, '').trim();
}

function getEmailFrom(): string {
  const raw = isBrevoSmtpActive()
    ? getEffectiveSetting('BREVO_FROM_EMAIL') ||
      sanitizeConfigValue('SMTP_FROM', process.env.SMTP_FROM) ||
      getEffectiveSetting('BREVO_SMTP_USER')
    : getEffectiveSetting('BREVO_FROM_EMAIL') ||
      sanitizeConfigValue('SMTP_FROM', process.env.SMTP_FROM) ||
      sanitizeConfigValue('EMAIL_FROM', process.env.EMAIL_FROM) ||
      getSmtpUser();
  return extractCleanEmailAddress(raw);
}

function getEmailFromName(): string {
  const raw =
    getEffectiveSetting('BREVO_FROM_NAME') ||
    sanitizeConfigValue('SMTP_FROM_NAME', process.env.SMTP_FROM_NAME) ||
    sanitizeConfigValue('EMAIL_FROM_NAME', process.env.EMAIL_FROM_NAME) ||
    'Gram Seva';
  return raw.replace(/[\r\n"<>]/g, ' ').trim() || 'Gram Seva';
}

function getSecondaryEnvSmtpConfig(): {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
} | null {
  if (
    getEffectiveSetting('EMAIL_PROVIDER') ||
    getEffectiveSettingWithSource('SMTP_HOST').source === 'db' ||
    getEffectiveSettingWithSource('BREVO_SMTP_KEY').source === 'db'
  ) {
    return null;
  }
  const host = sanitizeConfigValue('EMAIL_HOST', process.env.EMAIL_HOST);
  const port = Number(sanitizeConfigValue('EMAIL_PORT', process.env.EMAIL_PORT) || 587);
  const user = sanitizeConfigValue('EMAIL_USER', process.env.EMAIL_USER);
  const pass = sanitizeConfigValue('EMAIL_PASSWORD', process.env.EMAIL_PASSWORD);
  if (!host || !user || !pass) return null;
  if (host.toLowerCase().includes('brevo.com') && user === getSmtpUser()) {
    return null;
  }
  const fromRaw =
    sanitizeConfigValue('EMAIL_FROM', process.env.EMAIL_FROM) ||
    getEffectiveSetting('BREVO_FROM_EMAIL') ||
    user;
  const from = extractCleanEmailAddress(fromRaw) || user;
  return { host, port, user, pass, from };
}

function getWhatsAppApiVersion(): string {
  return getEffectiveSetting('WHATSAPP_API_VERSION') || GRAPH_VERSION_FALLBACK;
}

export function getNotificationConfigStatus(): ProviderConfigStatus {
  const smsProviderRaw = sanitizeConfigValue('SMS_PROVIDER', process.env.SMS_PROVIDER).toUpperCase();
  const twilioSid = sanitizeConfigValue('TWILIO_ACCOUNT_SID', process.env.TWILIO_ACCOUNT_SID);
  const twilioAuth = sanitizeConfigValue('TWILIO_AUTH_TOKEN', process.env.TWILIO_AUTH_TOKEN);
  const twilioFrom = sanitizeConfigValue('TWILIO_FROM_NUMBER', process.env.TWILIO_FROM_NUMBER);
  const hasTwilio = Boolean(twilioSid && twilioAuth && twilioFrom);
  const msg91TemplateId = sanitizeConfigValue('MSG91_TEMPLATE_ID', process.env.MSG91_TEMPLATE_ID);
  const hasMsg91 = Boolean(getMsg91AuthKey(smsProviderRaw) && msg91TemplateId);
  const hasFast2Sms = Boolean(getFast2SmsApiKey());

  let smsProvider = 'NONE';
  let smsConfigured = false;
  if (smsProviderRaw === 'TWILIO' || (!smsProviderRaw && hasTwilio)) {
    smsProvider = 'TWILIO';
    smsConfigured = hasTwilio;
  } else if (smsProviderRaw === 'MSG91' || (!smsProviderRaw && hasMsg91)) {
    smsProvider = 'MSG91';
    smsConfigured = hasMsg91;
  } else if (smsProviderRaw === 'FAST2SMS' || (!smsProviderRaw && hasFast2Sms)) {
    smsProvider = 'FAST2SMS';
    smsConfigured = hasFast2Sms;
  }

  const emailProviderRaw = getEffectiveSetting('EMAIL_PROVIDER').toUpperCase();
  const smtpUser = getSmtpUser();
  const smtpPass = getSmtpPass();
  const emailFrom = getEmailFrom();
  const smtpHost = getSmtpHost();
  const hasSmtp = Boolean(smtpHost && smtpUser && smtpPass && emailFrom);
  const hasBrevoApi = Boolean(getEffectiveSetting('BREVO_API_KEY'));
  const hasResend = Boolean(getEffectiveSetting('RESEND_API_KEY'));
  const hasSendGrid = Boolean(getEffectiveSetting('SENDGRID_API_KEY'));

  let emailProvider = 'NONE';
  let emailConfigured = false;
  if (emailProviderRaw === 'BREVO') {
    if (hasSmtp) {
      emailProvider = 'SMTP';
      emailConfigured = true;
    } else if (hasBrevoApi) {
      emailProvider = 'BREVO_API';
      emailConfigured = true;
    } else {
      emailProvider = 'SMTP';
      emailConfigured = false;
    }
  } else if (emailProviderRaw === 'SMTP' || (!emailProviderRaw && hasSmtp)) {
    emailProvider = 'SMTP';
    emailConfigured = hasSmtp;
  } else if (emailProviderRaw === 'BREVO_API' || (!emailProviderRaw && hasBrevoApi)) {
    emailProvider = 'BREVO_API';
    emailConfigured = hasBrevoApi;
  } else if (emailProviderRaw === 'RESEND' || (!emailProviderRaw && hasResend)) {
    emailProvider = 'RESEND';
    emailConfigured = hasResend;
  } else if (emailProviderRaw === 'SENDGRID' || (!emailProviderRaw && hasSendGrid)) {
    emailProvider = 'SENDGRID';
    emailConfigured = hasSendGrid;
  }

  const emailMissingEnvVars: string[] = [];
  if (!emailConfigured) {
    if (!smtpUser) emailMissingEnvVars.push('BREVO_SMTP_USER');
    if (!smtpPass) emailMissingEnvVars.push('BREVO_SMTP_KEY');
    if (!emailFrom) emailMissingEnvVars.push('BREVO_FROM_EMAIL');
    if (!smtpHost) emailMissingEnvVars.push('SMTP_HOST');
  }

  const waProviderRaw = getEffectiveSetting('WHATSAPP_PROVIDER').toUpperCase();
  const waAccessToken = getEffectiveSetting('WHATSAPP_ACCESS_TOKEN');
  const waPhoneId = getEffectiveSetting('WHATSAPP_PHONE_NUMBER_ID');
  const twilioWaNumber = sanitizeConfigValue(
    'TWILIO_WHATSAPP_NUMBER',
    process.env.TWILIO_WHATSAPP_NUMBER
  );

  let whatsappProvider = 'META_CLOUD';
  let whatsappConfigured = false;
  const whatsappMissingEnvVars: string[] = [];

  if (waProviderRaw === 'TWILIO') {
    whatsappProvider = 'TWILIO';
    whatsappConfigured = Boolean(twilioSid && twilioAuth && (twilioWaNumber || twilioFrom));
    if (!twilioSid) whatsappMissingEnvVars.push('TWILIO_ACCOUNT_SID');
    if (!twilioAuth) whatsappMissingEnvVars.push('TWILIO_AUTH_TOKEN');
    if (!twilioWaNumber && !twilioFrom) whatsappMissingEnvVars.push('TWILIO_WHATSAPP_NUMBER');
  } else {
    whatsappProvider = 'META_CLOUD';
    whatsappConfigured = Boolean(waAccessToken && waPhoneId);
    if (!waAccessToken) whatsappMissingEnvVars.push('WHATSAPP_ACCESS_TOKEN');
    if (!waPhoneId) whatsappMissingEnvVars.push('WHATSAPP_PHONE_NUMBER_ID');
  }

  return {
    smsConfigured,
    smsProvider,
    smsRequiredEnvVars: [
      'MSG91_AUTH_KEY, MSG91_TEMPLATE_ID, MSG91_SENDER_ID',
      'or TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER',
      'or FAST2SMS_API_KEY / SMS_API_KEY',
    ],
    emailConfigured,
    emailProvider,
    emailRequiredEnvVars: [
      'BREVO_SMTP_USER, BREVO_SMTP_KEY, BREVO_FROM_EMAIL, BREVO_FROM_NAME (smtp-relay.brevo.com:587 STARTTLS)',
      'or SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM',
      'or BREVO_API_KEY / RESEND_API_KEY / SENDGRID_API_KEY',
    ],
    emailMissingEnvVars,
    whatsappConfigured,
    whatsappProvider,
    whatsappRequiredEnvVars: [
      'WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID (Meta WhatsApp Cloud API)',
      'Optional: WHATSAPP_BUSINESS_ACCOUNT_ID, WHATSAPP_VERIFY_TOKEN, WHATSAPP_OTP_TEMPLATE_NAME',
    ],
    whatsappMissingEnvVars,
    adminContactEmail:
      sanitizeConfigValue('ADMIN_CONTACT_EMAIL', process.env.ADMIN_CONTACT_EMAIL) ||
      'support@gramseva.gov.in',
    adminContactPhone:
      sanitizeConfigValue('ADMIN_CONTACT_PHONE', process.env.ADMIN_CONTACT_PHONE) ||
      '+91-1800-000-0000',
  };
}

interface MetaPhoneVerificationResponse {
  id?: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  error?: { message?: string; type?: string; code?: number; error_subcode?: number };
}

function isMetaTokenAuthError(
  httpStatus: number,
  errObj?: { message?: string; code?: number; error_subcode?: number },
  rawText?: string
): boolean {
  if (httpStatus === 401 || errObj?.code === 190 || errObj?.error_subcode === 463) {
    return true;
  }
  const combined = `${errObj?.message || ''} ${rawText || ''}`.toLowerCase();
  return (
    combined.includes('session has expired') ||
    combined.includes('error validating access token') ||
    combined.includes('invalid oauth access token')
  );
}

function formatMetaApiFailureDetail(
  httpStatus: number,
  errObj?: { message?: string; code?: number; error_subcode?: number },
  rawText?: string,
  context: 'verification' | 'send' = 'verification'
): string {
  if (isMetaTokenAuthError(httpStatus, errObj, rawText)) {
    return 'Meta WhatsApp access token has expired or is invalid. Generate a permanent System User token in Meta Business Manager and update WHATSAPP_ACCESS_TOKEN in Admin Notification Settings or Secrets.';
  }
  const errDetail = errObj?.message || (rawText ? rawText.slice(0, 180) : 'Unknown response');
  return context === 'verification'
    ? `Meta Graph API verification failed (HTTP ${httpStatus}): ${errDetail}`
    : `Meta WhatsApp Cloud API HTTP ${httpStatus}: ${errDetail}`;
}

export async function verifyEmailConnectionHealth(verifyLive = false): Promise<ChannelHealthResult> {
  const nowIso = new Date().toISOString();
  const cfg = getNotificationConfigStatus();

  if (!cfg.emailConfigured) {
    const result: ChannelHealthResult = {
      status: 'NOT_CONFIGURED',
      provider: cfg.emailProvider,
      detail: `Email OTP is not configured yet. Missing: ${
        cfg.emailMissingEnvVars.join(', ') || 'BREVO_SMTP_USER, BREVO_SMTP_KEY, BREVO_FROM_EMAIL'
      }.`,
      missingEnvVars: cfg.emailMissingEnvVars,
      checkedAt: nowIso,
    };
    cachedEmailHealth = result;
    return result;
  }

  if (!verifyLive && cachedEmailHealth) {
    return cachedEmailHealth;
  }

  if (!verifyLive) {
    const host = getSmtpHost();
    const port = getSmtpPort();
    const isBrevoSmtp =
      host.toLowerCase().includes('brevo.com') || host.toLowerCase().includes('sendinblue.com');
    return {
      status: 'CONFIGURED',
      provider: cfg.emailProvider === 'SMTP' && isBrevoSmtp ? 'BREVO_SMTP' : cfg.emailProvider,
      detail:
        cfg.emailProvider === 'SMTP'
          ? `SMTP credentials loaded (${host}:${port}). Click Verify Connections to test live handshake.`
          : `${cfg.emailProvider} credentials loaded on server.`,
      missingEnvVars: [],
      checkedAt: nowIso,
    };
  }

  try {
    if (cfg.emailProvider === 'SMTP') {
      const host = getSmtpHost();
      const port = getSmtpPort();
      const smtpUser = getSmtpUser();
      const isBrevoSmtp =
        host.toLowerCase().includes('brevo.com') || host.toLowerCase().includes('sendinblue.com');
      const providerLabel = isBrevoSmtp ? 'BREVO_SMTP' : 'SMTP';

      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        requireTLS: port === 587,
        auth: {
          user: smtpUser,
          pass: getSmtpPass(),
        },
        connectionTimeout: 8000,
        greetingTimeout: 8000,
        socketTimeout: 10000,
      });

      try {
        await transporter.verify();
        const result: ChannelHealthResult = {
          status: 'CONFIGURED',
          provider: providerLabel,
          detail: `Connected and authenticated to ${host}:${port} (${
            port === 465 ? 'TLS' : 'STARTTLS'
          }) as ${smtpUser}.`,
          missingEnvVars: [],
          checkedAt: nowIso,
          meta: {
            host,
            port,
            fromEmail: getEmailFrom(),
          },
        };
        cachedEmailHealth = result;
        return result;
      } catch (primaryErr) {
        const secondary = getSecondaryEnvSmtpConfig();
        if (secondary) {
          const secTransporter = nodemailer.createTransport({
            host: secondary.host,
            port: secondary.port,
            secure: secondary.port === 465,
            requireTLS: secondary.port === 587,
            auth: {
              user: secondary.user,
              pass: secondary.pass,
            },
            connectionTimeout: 8000,
            greetingTimeout: 8000,
            socketTimeout: 10000,
          });
          await secTransporter.verify();
          const secResult: ChannelHealthResult = {
            status: 'CONFIGURED',
            provider: 'SMTP',
            detail: `Connected and authenticated via verified SMTP ${secondary.host}:${secondary.port} as ${secondary.user}.`,
            missingEnvVars: [],
            checkedAt: nowIso,
            meta: {
              host: secondary.host,
              port: secondary.port,
              fromEmail: secondary.from,
            },
          };
          cachedEmailHealth = secResult;
          return secResult;
        }
        throw primaryErr;
      }
    }

    if (cfg.emailProvider === 'BREVO_API') {
      const res = await fetch('https://api.brevo.com/v3/account', {
        headers: {
          'api-key': getEffectiveSetting('BREVO_API_KEY'),
          accept: 'application/json',
        },
      });
      if (!res.ok) {
        const text = await res.text();
        const failed: ChannelHealthResult = {
          status: 'CONNECTION_FAILED',
          provider: 'BREVO_API',
          detail: `Brevo API verification failed (HTTP ${res.status}): ${text.slice(0, 180)}`,
          missingEnvVars: [],
          checkedAt: nowIso,
        };
        cachedEmailHealth = failed;
        return failed;
      }
      const ok: ChannelHealthResult = {
        status: 'CONFIGURED',
        provider: 'BREVO_API',
        detail: 'Connected to Brevo Transactional Email API.',
        missingEnvVars: [],
        checkedAt: nowIso,
      };
      cachedEmailHealth = ok;
      return ok;
    }

    if (cfg.emailProvider === 'RESEND') {
      const res = await fetch('https://api.resend.com/domains', {
        headers: {
          Authorization: `Bearer ${getEffectiveSetting('RESEND_API_KEY')}`,
        },
      });
      if (!res.ok) {
        const text = await res.text();
        const failed: ChannelHealthResult = {
          status: 'CONNECTION_FAILED',
          provider: 'RESEND',
          detail: `Resend API verification failed (HTTP ${res.status}): ${text.slice(0, 180)}`,
          missingEnvVars: [],
          checkedAt: nowIso,
        };
        cachedEmailHealth = failed;
        return failed;
      }
      const ok: ChannelHealthResult = {
        status: 'CONFIGURED',
        provider: 'RESEND',
        detail: 'Connected to Resend Email API.',
        missingEnvVars: [],
        checkedAt: nowIso,
      };
      cachedEmailHealth = ok;
      return ok;
    }

    if (cfg.emailProvider === 'SENDGRID') {
      const res = await fetch('https://api.sendgrid.com/v3/user/profile', {
        headers: {
          Authorization: `Bearer ${getEffectiveSetting('SENDGRID_API_KEY')}`,
        },
      });
      if (!res.ok) {
        const text = await res.text();
        const failed: ChannelHealthResult = {
          status: 'CONNECTION_FAILED',
          provider: 'SENDGRID',
          detail: `SendGrid API verification failed (HTTP ${res.status}): ${text.slice(0, 180)}`,
          missingEnvVars: [],
          checkedAt: nowIso,
        };
        cachedEmailHealth = failed;
        return failed;
      }
      const ok: ChannelHealthResult = {
        status: 'CONFIGURED',
        provider: 'SENDGRID',
        detail: 'Connected to SendGrid API.',
        missingEnvVars: [],
        checkedAt: nowIso,
      };
      cachedEmailHealth = ok;
      return ok;
    }
  } catch (err) {
    const failed: ChannelHealthResult = {
      status: 'CONNECTION_FAILED',
      provider: cfg.emailProvider,
      detail: `Email provider connection check failed: ${
        err instanceof Error ? err.message : 'Unknown connection error'
      }`,
      missingEnvVars: [],
      checkedAt: nowIso,
    };
    cachedEmailHealth = failed;
    return failed;
  }

  return {
    status: 'NOT_CONFIGURED',
    provider: 'NONE',
    detail: 'No valid email provider configured.',
    missingEnvVars: cfg.emailMissingEnvVars,
    checkedAt: nowIso,
  };
}

export async function verifyWhatsAppConnectionHealth(verifyLive = false): Promise<ChannelHealthResult> {
  const nowIso = new Date().toISOString();
  const cfg = getNotificationConfigStatus();

  if (!cfg.whatsappConfigured) {
    const result: ChannelHealthResult = {
      status: 'NOT_CONFIGURED',
      provider: cfg.whatsappProvider,
      detail: `WhatsApp OTP is not configured yet. Missing: ${
        cfg.whatsappMissingEnvVars.join(', ') || 'WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID'
      }.`,
      missingEnvVars: cfg.whatsappMissingEnvVars,
      checkedAt: nowIso,
    };
    cachedWhatsAppHealth = result;
    return result;
  }

  if (!verifyLive && cachedWhatsAppHealth) {
    return cachedWhatsAppHealth;
  }

  if (!verifyLive) {
    return {
      status: 'CONFIGURED',
      provider: cfg.whatsappProvider,
      detail:
        cfg.whatsappProvider === 'META_CLOUD'
          ? `Meta WhatsApp Cloud API credentials loaded (Phone ID: ${getEffectiveSetting(
              'WHATSAPP_PHONE_NUMBER_ID'
            )}).`
          : 'Twilio WhatsApp credentials loaded on server.',
      missingEnvVars: [],
      checkedAt: nowIso,
    };
  }

  try {
    if (cfg.whatsappProvider === 'TWILIO') {
      const sid = sanitizeConfigValue('TWILIO_ACCOUNT_SID', process.env.TWILIO_ACCOUNT_SID);
      const auth = sanitizeConfigValue('TWILIO_AUTH_TOKEN', process.env.TWILIO_AUTH_TOKEN);
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}.json`,
        {
          headers: {
            Authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString('base64')}`,
          },
        }
      );
      if (!res.ok) {
        const text = await res.text();
        const failed: ChannelHealthResult = {
          status: 'CONNECTION_FAILED',
          provider: 'TWILIO',
          detail: `Twilio WhatsApp verification failed (HTTP ${res.status}): ${text.slice(0, 180)}`,
          missingEnvVars: [],
          checkedAt: nowIso,
        };
        cachedWhatsAppHealth = failed;
        return failed;
      }
      const ok: ChannelHealthResult = {
        status: 'CONFIGURED',
        provider: 'TWILIO',
        detail: 'Connected to Twilio WhatsApp Messaging API.',
        missingEnvVars: [],
        checkedAt: nowIso,
      };
      cachedWhatsAppHealth = ok;
      return ok;
    }

    const accessToken = getEffectiveSetting('WHATSAPP_ACCESS_TOKEN');
    const phoneNumberId = getEffectiveSetting('WHATSAPP_PHONE_NUMBER_ID');
    const apiVersion = getWhatsAppApiVersion();
    const graphUrl = `https://graph.facebook.com/${encodeURIComponent(
      apiVersion
    )}/${encodeURIComponent(
      phoneNumberId
    )}?fields=id,display_phone_number,verified_name,quality_rating`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(graphUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const text = await res.text();
    let parsed: MetaPhoneVerificationResponse | null = null;
    try {
      parsed = JSON.parse(text) as MetaPhoneVerificationResponse;
    } catch {
      parsed = null;
    }

    if (!res.ok || !parsed?.id) {
      const failed: ChannelHealthResult = {
        status: 'CONNECTION_FAILED',
        provider: 'META_CLOUD',
        detail: formatMetaApiFailureDetail(res.status, parsed?.error, text, 'verification'),
        missingEnvVars: [],
        checkedAt: nowIso,
        meta: isMetaTokenAuthError(res.status, parsed?.error, text)
          ? { tokenExpired: true }
          : undefined,
      };
      cachedWhatsAppHealth = failed;
      return failed;
    }

    const ok: ChannelHealthResult = {
      status: 'CONFIGURED',
      provider: 'META_CLOUD',
      detail: `Connected to Meta WhatsApp Cloud API (${
        parsed.verified_name || 'WhatsApp Business'
      }${parsed.display_phone_number ? ` · ${parsed.display_phone_number}` : ''}).`,
      missingEnvVars: [],
      checkedAt: nowIso,
      meta: {
        phoneNumberId: parsed.id,
        displayPhoneNumber: parsed.display_phone_number ?? null,
        verifiedName: parsed.verified_name ?? null,
        qualityRating: parsed.quality_rating ?? null,
      },
    };
    cachedWhatsAppHealth = ok;
    return ok;
  } catch (err) {
    const failed: ChannelHealthResult = {
      status: 'CONNECTION_FAILED',
      provider: cfg.whatsappProvider,
      detail: `Meta Graph API connection error: ${
        err instanceof Error ? err.message : 'Network error'
      }`,
      missingEnvVars: [],
      checkedAt: nowIso,
    };
    cachedWhatsAppHealth = failed;
    return failed;
  }
}

export async function getDetailedOtpConfigSnapshot(
  verifyLive = false
): Promise<DetailedOtpConfigSnapshot> {
  const [emailHealth, whatsappHealth] = await Promise.all([
    verifyEmailConnectionHealth(verifyLive),
    verifyWhatsAppConnectionHealth(verifyLive),
  ]);
  const cfg = getNotificationConfigStatus();

  const buildFields = (keys: readonly string[]): ProviderFieldMeta[] =>
    keys.map((key) => {
      const isSecret = SECRET_SETTING_KEYS.has(key);
      const effective = getEffectiveSettingWithSource(key);
      let displayVal = effective.value;
      if (!displayVal && key === 'SMTP_HOST' && isBrevoSmtpActive()) {
        displayVal = 'smtp-relay.brevo.com';
      }
      if (!displayVal && key === 'SMTP_PORT' && isBrevoSmtpActive()) {
        displayVal = '587';
      }
      if (!displayVal && key === 'WHATSAPP_API_VERSION' && cfg.whatsappProvider === 'META_CLOUD') {
        displayVal = GRAPH_VERSION_FALLBACK;
      }
      return {
        key,
        isSecret,
        configured: Boolean(effective.value),
        source: effective.source,
        maskedHint: displayVal ? maskSecretHint(displayVal, isSecret) : '',
        updatedAt: effective.updatedAt,
      };
    });

  return {
    email: {
      health: emailHealth,
      fields: buildFields(EMAIL_SETTING_KEYS),
    },
    whatsapp: {
      health: whatsappHealth,
      fields: buildFields(WHATSAPP_SETTING_KEYS),
    },
    sms: {
      configured: cfg.smsConfigured,
      provider: cfg.smsProvider,
    },
    webhookPath: '/api/webhooks/whatsapp',
  };
}

export async function verifyAllOtpProvidersOnStartup(): Promise<void> {
  try {
    const [emailHealth, whatsappHealth] = await Promise.all([
      verifyEmailConnectionHealth(true),
      verifyWhatsAppConnectionHealth(true),
    ]);

    const formatStartupLine = (channel: string, health: ChannelHealthResult): string => {
      if (health.status === 'CONNECTION_FAILED') {
        if (health.meta?.tokenExpired) {
          return `[OTP Startup Check] ${channel} (${health.provider}): token refresh required — update WHATSAPP_ACCESS_TOKEN in Admin Notification Settings or Secrets.`;
        }
        return `[OTP Startup Check] ${channel} (${health.provider}): attention needed — check credentials in Admin Notification Settings.`;
      }
      return `[OTP Startup Check] ${channel} (${health.provider}): ${health.status} — ${health.detail}`;
    };

    console.log(formatStartupLine('Email', emailHealth));
    console.log(formatStartupLine('WhatsApp', whatsappHealth));
  } catch (err) {
    console.warn(
      '[OTP Startup Check] Provider check skipped:',
      err instanceof Error ? err.message : 'Unexpected condition'
    );
  }
}

export function buildEmailOtpTemplate(otp: string): {
  subject: string;
  textBody: string;
  htmlBody: string;
} {
  const safeOtp = escapeHtml(otp);
  const subject = 'Gram Seva – Email Verification OTP';
  const textBody = [
    'Hello,',
    '',
    'Your One-Time Password (OTP) for verifying your email address on the Gram Seva Village Issues Portal is:',
    '',
    otp,
    '',
    'This OTP is valid for 5 minutes. Do not share this code with anyone.',
    '',
    'Thank you,',
    'Gram Seva Team.',
  ].join('\n');

  const htmlBody = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#F4F7FA;font-family:Arial,Helvetica,sans-serif;color:#172B3A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="520" cellspacing="0" cellpadding="0" style="max-width:520px;width:100%;background:#FFFFFF;border:1px solid #DCE5EC;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background:#173B57;padding:18px 24px;color:#FFFFFF;">
              <div style="font-size:17px;font-weight:700;">Gram Seva Civic Portal</div>
              <div style="font-size:12px;color:#F4A340;margin-top:2px;">Email Address Verification</div>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#526170;">
                Use the 6-digit One-Time Password (OTP) below to verify your email address before submitting your village issue report:
              </p>
              <div style="margin:18px 0;padding:16px;background:#F4F7FA;border:1px dashed #168C83;border-radius:10px;text-align:center;">
                <span style="font-family:monospace;font-size:28px;font-weight:700;letter-spacing:8px;color:#173B57;">${safeOtp}</span>
              </div>
              <p style="margin:0;font-size:12px;line-height:1.6;color:#526170;">
                This code expires in <strong>5 minutes</strong>. Never share your OTP with anyone.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, textBody, htmlBody };
}

export function buildWhatsAppOtpMessage(otp: string): string {
  return `Gram Seva Verification Code: ${otp}. Valid for 5 minutes. Do not share this OTP with anyone.`;
}

function formatIndianE164(rawMobile: string): string {
  const clean = rawMobile.trim();
  if (clean.startsWith('+') && /^\+\d{10,15}$/.test(clean)) return clean;
  const digits = normalizeMobileNumber(clean);
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
}

function formatComplaintDisplayStatus(status: string): string {
  const trimmed = status.trim();
  return trimmed.toLowerCase() === 'submitted' ? 'Submitted' : trimmed;
}

function resolveWardNumber(wardNumber?: string | null, location?: string | null): string {
  const explicit = String(wardNumber || '').trim();
  if (explicit) return explicit;
  const loc = String(location || '');
  const match = loc.match(/\bWard\s*(?:No\.?|Number|#)?\s*[:\-]?\s*([A-Za-z0-9\-]+)/i);
  if (match && match[1]) {
    return `Ward ${match[1]}`;
  }
  return 'Not Specified';
}

function formatGpsText(latitude?: number | null, longitude?: number | null): string {
  if (
    typeof latitude === 'number' &&
    Number.isFinite(latitude) &&
    typeof longitude === 'number' &&
    Number.isFinite(longitude)
  ) {
    return `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
  }
  return 'Not Provided';
}

function formatSubmissionDate(isoDate: string): string {
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed)) return isoDate;
  try {
    return new Date(parsed).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata',
    });
  } catch {
    return new Date(parsed).toISOString();
  }
}

async function runWithTransientRetry<T extends { status: DeliveryStatus; retryable?: boolean }>(
  operation: () => Promise<T>,
  maxAttempts = 2
): Promise<T> {
  let lastResult = await operation();
  for (let attempt = 2; attempt <= maxAttempts; attempt++) {
    if (lastResult.status !== 'FAILED' || !lastResult.retryable) {
      return lastResult;
    }
    await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    lastResult = await operation();
  }
  return lastResult;
}

interface Msg91FlowResponse {
  type?: string;
  status?: string;
  message?: string;
  request_id?: string;
}

interface Fast2SmsResponse {
  return?: boolean;
  message?: string | string[];
}

export async function dispatchSmsViaProvider(
  mobileNumber: string,
  message: string
): Promise<{ status: DeliveryStatus; provider: string; detail: string }> {
  const cfg = getNotificationConfigStatus();
  if (!cfg.smsConfigured) {
    return {
      status: 'PENDING_CONFIG',
      provider: cfg.smsProvider,
      detail: 'SMS gateway credentials are not configured in server environment variables.',
    };
  }

  if (!isValidMobileNumber(mobileNumber)) {
    return {
      status: 'FAILED',
      provider: cfg.smsProvider,
      detail: 'Invalid recipient mobile number format.',
    };
  }

  const toE164 = formatIndianE164(mobileNumber);
  const toTenDigit = normalizeMobileNumber(mobileNumber);

  const attemptSend = async (): Promise<{
    status: DeliveryStatus;
    provider: string;
    detail: string;
    retryable?: boolean;
  }> => {
    try {
      if (cfg.smsProvider === 'TWILIO') {
        const sid = process.env.TWILIO_ACCOUNT_SID!.trim();
        const auth = process.env.TWILIO_AUTH_TOKEN!.trim();
        const from = process.env.TWILIO_FROM_NUMBER!.trim();
        const body = new URLSearchParams({ To: toE164, From: from, Body: message });
        const res = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString('base64')}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body,
          }
        );
        const text = await res.text();
        if (!res.ok) {
          return {
            status: 'FAILED',
            provider: 'TWILIO',
            detail: `Twilio HTTP ${res.status}: ${text.slice(0, 200)}`,
            retryable: res.status >= 500 || res.status === 429,
          };
        }
        return { status: 'SENT', provider: 'TWILIO', detail: 'Dispatched via Twilio REST API' };
      }

      if (cfg.smsProvider === 'MSG91') {
        const senderId = getMsg91SenderId();
        const authKey = getMsg91AuthKey('MSG91');
        const otpMatch = message.match(/\b(\d{6})\b/);
        const complaintMatch = message.match(/\b(GS-\d{4}-\d+)\b/);
        const recipientPayload: Record<string, string> = {
          mobiles: toE164.replace('+', ''),
          message,
          var1: message,
        };
        if (otpMatch) recipientPayload.otp = otpMatch[1];
        if (complaintMatch) recipientPayload.complaint_id = complaintMatch[1];

        const res = await fetch('https://control.msg91.com/api/v5/flow/', {
          method: 'POST',
          headers: {
            authkey: authKey,
            accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            template_id: process.env.MSG91_TEMPLATE_ID!.trim(),
            short_url: '0',
            ...(senderId ? { sender: senderId } : {}),
            recipients: [recipientPayload],
          }),
        });
        const text = await res.text();
        let parsed: Msg91FlowResponse | null = null;
        try {
          parsed = JSON.parse(text) as Msg91FlowResponse;
        } catch {
          parsed = null;
        }
        const isApiError =
          parsed?.type?.toLowerCase() === 'error' ||
          parsed?.status?.toLowerCase() === 'error';

        if (!res.ok || isApiError) {
          return {
            status: 'FAILED',
            provider: 'MSG91',
            detail: `MSG91 HTTP ${res.status}: ${(parsed?.message || text).slice(0, 200)}`,
            retryable: res.status >= 500 || res.status === 429,
          };
        }
        return {
          status: 'SENT',
          provider: 'MSG91',
          detail: parsed?.request_id
            ? `Dispatched via MSG91 Flow API (${parsed.request_id})`
            : 'Dispatched via MSG91 Flow API',
        };
      }

      if (cfg.smsProvider === 'FAST2SMS') {
        if (!/^\d{10}$/.test(toTenDigit)) {
          return {
            status: 'FAILED',
            provider: 'FAST2SMS',
            detail: 'Fast2SMS requires a valid 10-digit Indian mobile number.',
            retryable: false,
          };
        }

        const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
          method: 'POST',
          headers: {
            authorization: getFast2SmsApiKey(),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            route: 'q',
            message,
            language: 'english',
            numbers: toTenDigit,
          }),
        });
        const text = await res.text();
        let parsed: Fast2SmsResponse | null = null;
        try {
          parsed = JSON.parse(text) as Fast2SmsResponse;
        } catch {
          parsed = null;
        }
        if (!res.ok || parsed?.return === false) {
          const msgDetail = Array.isArray(parsed?.message)
            ? parsed.message.join(', ')
            : parsed?.message || text.slice(0, 200);
          return {
            status: 'FAILED',
            provider: 'FAST2SMS',
            detail: `Fast2SMS HTTP ${res.status}: ${String(msgDetail).slice(0, 200)}`,
            retryable: res.status >= 500 || res.status === 429,
          };
        }
        return { status: 'SENT', provider: 'FAST2SMS', detail: 'Dispatched via Fast2SMS API' };
      }
    } catch (err) {
      return {
        status: 'FAILED',
        provider: cfg.smsProvider,
        detail: err instanceof Error ? err.message : 'SMS network request failed',
        retryable: true,
      };
    }

    return {
      status: 'PENDING_CONFIG',
      provider: 'NONE',
      detail: 'No valid SMS provider selected.',
    };
  };

  const result = await runWithTransientRetry(attemptSend, 2);
  return { status: result.status, provider: result.provider, detail: result.detail };
}

interface MetaSendMessageResponse {
  messages?: Array<{ id?: string; message_status?: string }>;
  error?: { message?: string; type?: string; code?: number; error_subcode?: number };
}

export async function dispatchWhatsAppViaProvider(
  mobileNumber: string,
  message: string,
  options?: {
    kind?: 'OTP' | 'CONFIRMATION' | 'TEXT';
    otpCode?: string;
    complaintId?: string;
    complaintStatus?: string;
  }
): Promise<{ status: DeliveryStatus; provider: string; detail: string }> {
  const cfg = getNotificationConfigStatus();
  if (!cfg.whatsappConfigured) {
    return {
      status: 'PENDING_CONFIG',
      provider: cfg.whatsappProvider,
      detail: `WhatsApp Business API credentials are not configured on the server yet. Missing: ${
        cfg.whatsappMissingEnvVars.join(', ') || 'WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID'
      }.`,
    };
  }

  if (!isValidMobileNumber(mobileNumber)) {
    return {
      status: 'FAILED',
      provider: cfg.whatsappProvider,
      detail: 'Invalid recipient WhatsApp mobile number format.',
    };
  }

  const toE164 = formatIndianE164(mobileNumber);
  const toWaDigits = toE164.replace(/^\+/, '');

  const attemptSend = async (): Promise<{
    status: DeliveryStatus;
    provider: string;
    detail: string;
    retryable?: boolean;
  }> => {
    try {
      if (cfg.whatsappProvider === 'TWILIO') {
        const sid = sanitizeConfigValue('TWILIO_ACCOUNT_SID', process.env.TWILIO_ACCOUNT_SID);
        const auth = sanitizeConfigValue('TWILIO_AUTH_TOKEN', process.env.TWILIO_AUTH_TOKEN);
        const rawFrom =
          sanitizeConfigValue('TWILIO_WHATSAPP_NUMBER', process.env.TWILIO_WHATSAPP_NUMBER) ||
          sanitizeConfigValue('TWILIO_FROM_NUMBER', process.env.TWILIO_FROM_NUMBER);
        const fromWa = rawFrom.startsWith('whatsapp:') ? rawFrom : `whatsapp:${rawFrom}`;
        const body = new URLSearchParams({
          To: `whatsapp:${toE164}`,
          From: fromWa,
          Body: message,
        });
        const res = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString('base64')}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body,
          }
        );
        const text = await res.text();
        if (!res.ok) {
          return {
            status: 'FAILED',
            provider: 'TWILIO',
            detail: `Twilio WhatsApp HTTP ${res.status}: ${text.slice(0, 200)}`,
            retryable: res.status >= 500 || res.status === 429,
          };
        }
        return {
          status: 'SENT',
          provider: 'TWILIO',
          detail: 'Dispatched via Twilio WhatsApp Messaging API',
        };
      }

      const accessToken = getEffectiveSetting('WHATSAPP_ACCESS_TOKEN');
      const phoneNumberId = getEffectiveSetting('WHATSAPP_PHONE_NUMBER_ID');
      const apiVersion = getWhatsAppApiVersion();
      const otpTemplate = getEffectiveSetting('WHATSAPP_OTP_TEMPLATE_NAME');
      const confirmTemplate = getEffectiveSetting('WHATSAPP_CONFIRMATION_TEMPLATE_NAME');
      const templateLang = getEffectiveSetting('WHATSAPP_TEMPLATE_LANG') || 'en';
      const endpoint = `https://graph.facebook.com/${encodeURIComponent(
        apiVersion
      )}/${encodeURIComponent(phoneNumberId)}/messages`;

      const postMetaPayload = async (payload: Record<string, unknown>) => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        const text = await res.text();
        let parsed: MetaSendMessageResponse | null = null;
        try {
          parsed = JSON.parse(text) as MetaSendMessageResponse;
        } catch {
          parsed = null;
        }
        return { res, text, parsed };
      };

      if (options?.kind === 'OTP' && otpTemplate && options.otpCode) {
        const otpCode = options.otpCode;
        let attempt = await postMetaPayload({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: toWaDigits,
          type: 'template',
          template: {
            name: otpTemplate,
            language: { code: templateLang },
            components: [
              {
                type: 'body',
                parameters: [{ type: 'text', text: otpCode }],
              },
              {
                type: 'button',
                sub_type: 'url',
                index: '0',
                parameters: [{ type: 'text', text: otpCode }],
              },
            ],
          },
        });

        const errTextLower = (
          attempt.parsed?.error?.message ||
          attempt.text ||
          ''
        ).toLowerCase();
        if (
          attempt.res.status === 400 &&
          (errTextLower.includes('button') ||
            errTextLower.includes('component') ||
            errTextLower.includes('parameter') ||
            errTextLower.includes('template'))
        ) {
          attempt = await postMetaPayload({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: toWaDigits,
            type: 'template',
            template: {
              name: otpTemplate,
              language: { code: templateLang },
              components: [
                {
                  type: 'body',
                  parameters: [{ type: 'text', text: otpCode }],
                },
              ],
            },
          });
        }

        if (!attempt.res.ok) {
          return {
            status: 'FAILED',
            provider: 'META_CLOUD',
            detail: formatMetaApiFailureDetail(
              attempt.res.status,
              attempt.parsed?.error,
              attempt.text,
              'send'
            ),
            retryable: attempt.res.status >= 500 || attempt.res.status === 429,
          };
        }

        const msgId = attempt.parsed?.messages?.[0]?.id;
        return {
          status: 'SENT',
          provider: 'META_CLOUD',
          detail: msgId
            ? `Dispatched via Meta WhatsApp Cloud API (${msgId})`
            : 'Dispatched via Meta WhatsApp Cloud API',
        };
      }

      if (options?.kind === 'CONFIRMATION' && confirmTemplate && options.complaintId) {
        const attempt = await postMetaPayload({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: toWaDigits,
          type: 'template',
          template: {
            name: confirmTemplate,
            language: { code: templateLang },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: options.complaintId },
                  { type: 'text', text: options.complaintStatus || 'Submitted' },
                ],
              },
            ],
          },
        });

        if (!attempt.res.ok) {
          return {
            status: 'FAILED',
            provider: 'META_CLOUD',
            detail: formatMetaApiFailureDetail(
              attempt.res.status,
              attempt.parsed?.error,
              attempt.text,
              'send'
            ),
            retryable: attempt.res.status >= 500 || attempt.res.status === 429,
          };
        }

        const msgId = attempt.parsed?.messages?.[0]?.id;
        return {
          status: 'SENT',
          provider: 'META_CLOUD',
          detail: msgId
            ? `Dispatched via Meta WhatsApp Cloud API (${msgId})`
            : 'Dispatched via Meta WhatsApp Cloud API',
        };
      }

      const textAttempt = await postMetaPayload({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: toWaDigits,
        type: 'text',
        text: {
          preview_url: false,
          body: message,
        },
      });

      if (!textAttempt.res.ok) {
        return {
          status: 'FAILED',
          provider: 'META_CLOUD',
          detail: formatMetaApiFailureDetail(
            textAttempt.res.status,
            textAttempt.parsed?.error,
            textAttempt.text,
            'send'
          ),
          retryable: textAttempt.res.status >= 500 || textAttempt.res.status === 429,
        };
      }

      const msgId = textAttempt.parsed?.messages?.[0]?.id;
      return {
        status: 'SENT',
        provider: 'META_CLOUD',
        detail: msgId
          ? `Dispatched via Meta WhatsApp Cloud API (${msgId})`
          : 'Dispatched via Meta WhatsApp Cloud API',
      };
    } catch (err) {
      return {
        status: 'FAILED',
        provider: cfg.whatsappProvider,
        detail: err instanceof Error ? err.message : 'WhatsApp API network request failed',
        retryable: true,
      };
    }
  };

  const result = await runWithTransientRetry(attemptSend, 2);
  return { status: result.status, provider: result.provider, detail: result.detail };
}

export async function dispatchEmailViaProvider(
  toEmail: string,
  subject: string,
  textBody: string,
  htmlBody: string
): Promise<{ status: DeliveryStatus; provider: string; detail: string }> {
  const cfg = getNotificationConfigStatus();
  if (!cfg.emailConfigured) {
    return {
      status: 'PENDING_CONFIG',
      provider: cfg.emailProvider,
      detail: 'Email provider credentials (Brevo SMTP / Resend / SendGrid) are not configured on the server.',
    };
  }

  if (!isValidEmailAddress(toEmail)) {
    return {
      status: 'FAILED',
      provider: cfg.emailProvider,
      detail: 'Invalid recipient email address format.',
    };
  }

  const fromAddress = getEmailFrom() || cfg.adminContactEmail;
  const fromName = getEmailFromName();

  const attemptSend = async (): Promise<{
    status: DeliveryStatus;
    provider: string;
    detail: string;
    retryable?: boolean;
  }> => {
    try {
      if (cfg.emailProvider === 'SMTP') {
        const host = getSmtpHost();
        const port = getSmtpPort();
        const isBrevoSmtp =
          host.toLowerCase().includes('brevo.com') || host.toLowerCase().includes('sendinblue.com');
        const transporter = nodemailer.createTransport({
          host,
          port,
          secure: port === 465,
          requireTLS: port === 587,
          auth: {
            user: getSmtpUser(),
            pass: getSmtpPass(),
          },
          connectionTimeout: 10000,
          greetingTimeout: 10000,
          socketTimeout: 15000,
        });
        try {
          const info = await transporter.sendMail({
            from: `"${fromName}" <${fromAddress}>`,
            to: toEmail.trim(),
            subject,
            text: textBody,
            html: htmlBody,
          });
          return {
            status: 'SENT',
            provider: isBrevoSmtp ? 'BREVO_SMTP' : 'SMTP',
            detail: `${isBrevoSmtp ? 'Brevo SMTP' : 'SMTP'} message accepted (${info.messageId})`,
          };
        } catch (primaryErr) {
          const secondary = getSecondaryEnvSmtpConfig();
          if (secondary) {
            const secTransporter = nodemailer.createTransport({
              host: secondary.host,
              port: secondary.port,
              secure: secondary.port === 465,
              requireTLS: secondary.port === 587,
              auth: {
                user: secondary.user,
                pass: secondary.pass,
              },
              connectionTimeout: 10000,
              greetingTimeout: 10000,
              socketTimeout: 15000,
            });
            const secInfo = await secTransporter.sendMail({
              from: `"${fromName}" <${secondary.from}>`,
              to: toEmail.trim(),
              subject,
              text: textBody,
              html: htmlBody,
            });
            return {
              status: 'SENT',
              provider: 'SMTP',
              detail: `SMTP (${secondary.host}) message accepted (${secInfo.messageId})`,
            };
          }
          throw primaryErr;
        }
      }

      if (cfg.emailProvider === 'BREVO_API') {
        const res = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {
            'api-key': getEffectiveSetting('BREVO_API_KEY'),
            accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            sender: { name: fromName, email: fromAddress },
            to: [{ email: toEmail.trim() }],
            subject,
            textContent: textBody,
            htmlContent: htmlBody,
          }),
        });
        const text = await res.text();
        if (!res.ok) {
          return {
            status: 'FAILED',
            provider: 'BREVO_API',
            detail: `Brevo HTTP ${res.status}: ${text.slice(0, 200)}`,
            retryable: res.status >= 500 || res.status === 429,
          };
        }
        return {
          status: 'SENT',
          provider: 'BREVO_API',
          detail: 'Dispatched via Brevo Transactional API',
        };
      }

      if (cfg.emailProvider === 'RESEND') {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${getEffectiveSetting('RESEND_API_KEY')}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: `${fromName} <${fromAddress}>`,
            to: [toEmail.trim()],
            subject,
            text: textBody,
            html: htmlBody,
          }),
        });
        const text = await res.text();
        if (!res.ok) {
          return {
            status: 'FAILED',
            provider: 'RESEND',
            detail: `Resend HTTP ${res.status}: ${text.slice(0, 200)}`,
            retryable: res.status >= 500 || res.status === 429,
          };
        }
        return { status: 'SENT', provider: 'RESEND', detail: 'Dispatched via Resend API' };
      }

      if (cfg.emailProvider === 'SENDGRID') {
        const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${getEffectiveSetting('SENDGRID_API_KEY')}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            personalizations: [{ to: [{ email: toEmail.trim() }] }],
            from: { email: fromAddress, name: fromName },
            subject,
            content: [
              { type: 'text/plain', value: textBody },
              { type: 'text/html', value: htmlBody },
            ],
          }),
        });
        const text = await res.text();
        if (!res.ok) {
          return {
            status: 'FAILED',
            provider: 'SENDGRID',
            detail: `SendGrid HTTP ${res.status}: ${text.slice(0, 200)}`,
            retryable: res.status >= 500 || res.status === 429,
          };
        }
        return { status: 'SENT', provider: 'SENDGRID', detail: 'Dispatched via SendGrid API' };
      }
    } catch (err) {
      const code = (err as { code?: string; responseCode?: number } | null)?.code || '';
      const respCode = (err as { responseCode?: number } | null)?.responseCode;
      const isTransient =
        code === 'ETIMEDOUT' ||
        code === 'ECONNRESET' ||
        code === 'ESOCKET' ||
        (typeof respCode === 'number' && respCode >= 400 && respCode < 500);
      return {
        status: 'FAILED',
        provider: cfg.emailProvider,
        detail: err instanceof Error ? err.message : 'Email send error',
        retryable: isTransient,
      };
    }

    return {
      status: 'PENDING_CONFIG',
      provider: 'NONE',
      detail: 'No valid email provider configured.',
    };
  };

  const result = await runWithTransientRetry(attemptSend, 2);
  return { status: result.status, provider: result.provider, detail: result.detail };
}

export function buildSmsStatusMessage(input: {
  notificationType: LifecycleEventType;
  complaintId: string;
  title?: string;
  category?: string;
  status?: string;
  assignedDepartment?: string | null;
  assignedOfficer?: string | null;
  remarks?: string | null;
}): string {
  const id = input.complaintId;
  const cleanTitle = (input.title || input.category || 'Village Issue').trim();
  const displayStatus = formatComplaintDisplayStatus(input.status || 'Submitted');
  const remarkClean = (input.remarks || '').trim().replace(/\s+/g, ' ');
  const remarkSnippet = remarkClean
    ? ` Remarks: ${remarkClean.length > 70 ? `${remarkClean.slice(0, 67)}...` : remarkClean}`
    : '';

  switch (input.notificationType) {
    case 'SUBMITTED':
      return `Gram Seva: Your issue has been successfully submitted. Complaint ID: ${id}. Issue: ${cleanTitle}. Status: Submitted. Track your complaint through the Gram Seva application.`;
    case 'PENDING':
      return `GramSeva Update: Complaint ${id} status is Pending.${remarkSnippet} Track online.`;
    case 'UNDER_REVIEW':
      return `GramSeva Update: Complaint ${id} is Under Review.${remarkSnippet}`;
    case 'ASSIGNED': {
      const dept = input.assignedDepartment || 'Panchayat Unit';
      const staff = input.assignedOfficer ? ` (${input.assignedOfficer})` : '';
      return `GramSeva Update: Complaint ${id} status is Assigned to ${dept}${staff}.${remarkSnippet}`;
    }
    case 'IN_PROGRESS':
      return `GramSeva Update: Complaint ${id} is In Progress.${remarkSnippet}`;
    case 'RESOLVED':
      return `GramSeva Update: Complaint ${id} has been Resolved.${remarkSnippet} Thank you.`;
    case 'REJECTED':
      return `GramSeva Update: Complaint ${id} status is Rejected.${remarkSnippet || ' See portal for details.'}`;
    case 'VERIFICATION_REQUIRED':
      return `GramSeva Alert: Verification required for complaint ${id}. Status: ${displayStatus}.${remarkSnippet}`;
  }
}

export function buildComplaintTextEmail(input: {
  eventType: LifecycleEventType;
  complaintId: string;
  title?: string;
  citizenName: string;
  category: string;
  description: string;
  villageName: string;
  wardNumber?: string | null;
  location: string;
  latitude?: number | null;
  longitude?: number | null;
  createdAt: string;
  status: string;
  assignedDepartment?: string | null;
  assignedOfficer?: string | null;
  remarks?: string | null;
}): string {
  const wardText = resolveWardNumber(input.wardNumber, input.location);
  const gpsText = formatGpsText(input.latitude, input.longitude);
  const submissionDate = formatSubmissionDate(input.createdAt);
  const displayStatus = formatComplaintDisplayStatus(input.status);
  const cleanTitle = (input.title || input.category || 'Village Issue').trim();

  if (input.eventType === 'SUBMITTED') {
    return [
      `Dear ${input.citizenName},`,
      '',
      'Your complaint has been successfully registered with Gram Seva.',
      '',
      `Complaint ID: ${input.complaintId}`,
      `Submission Date: ${submissionDate}`,
      `Issue: ${cleanTitle}`,
      `Category: ${input.category}`,
      `Village: ${input.villageName}`,
      `Location: ${input.location}`,
      'Status: Submitted',
      '',
      'You can track your complaint using your Complaint ID.',
      '',
      'Thank you for helping improve your village.',
      '',
      'Gram Seva Team.',
    ].join('\n');
  }

  return [
    `Dear ${input.citizenName},`,
    '',
    `There is a status update for your GramSeva complaint (${input.complaintId}).`,
    '',
    'Updated Complaint Details:',
    `- Complaint ID: ${input.complaintId}`,
    ...(input.title ? [`- Issue: ${input.title}`] : []),
    `- Citizen Name: ${input.citizenName}`,
    `- Issue Category: ${input.category}`,
    `- Village: ${input.villageName}`,
    `- Ward Number: ${wardText}`,
    `- Current Status: ${displayStatus}`,
    ...(input.assignedDepartment ? [`- Assigned Department: ${input.assignedDepartment}`] : []),
    ...(input.assignedOfficer ? [`- Assigned Officer: ${input.assignedOfficer}`] : []),
    `- Administrator Remarks: ${(input.remarks || '').trim() || 'No additional remarks provided.'}`,
    `- GPS Location: ${gpsText}`,
    `- Submission Date: ${submissionDate}`,
    '',
    'Regards,',
    'Gram Seva Team.',
  ].join('\n');
}

export function buildComplaintHtmlEmail(input: {
  templateTitle: string;
  introText: string;
  complaintId: string;
  title?: string;
  citizenName: string;
  category: string;
  description: string;
  villageName: string;
  wardNumber?: string | null;
  location: string;
  latitude?: number | null;
  longitude?: number | null;
  createdAt: string;
  status: string;
  assignedDepartment?: string | null;
  assignedOfficer?: string | null;
  remarks?: string | null;
}): string {
  const cfg = getNotificationConfigStatus();
  const baseUrl = (process.env.APP_URL?.trim() || 'http://localhost:3000').replace(/\/$/, '');
  const trackingUrl = `${baseUrl}/track?id=${encodeURIComponent(input.complaintId)}`;
  const gpsLine = formatGpsText(input.latitude, input.longitude);
  const wardText = resolveWardNumber(input.wardNumber, input.location);
  const submissionDate = formatSubmissionDate(input.createdAt);
  const displayStatus = formatComplaintDisplayStatus(input.status);
  const cleanTitle = (input.title || input.category || 'Village Issue').trim();

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(input.templateTitle)}</title></head>
<body style="margin:0;padding:0;background:#F4F7FA;font-family:Arial,Helvetica,sans-serif;color:#172B3A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#FFFFFF;border:1px solid #DCE5EC;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background:#173B57;padding:20px 24px;color:#FFFFFF;">
              <div style="font-size:18px;font-weight:700;letter-spacing:0.2px;">Gram Seva Civic Portal</div>
              <div style="font-size:12px;color:#F4A340;margin-top:4px;">Village Issues Reporting &amp; Management System</div>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <h1 style="margin:0 0 10px;font-size:20px;color:#172B3A;">${escapeHtml(input.templateTitle)}</h1>
              <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#526170;">
                Dear ${escapeHtml(input.citizenName)},<br><br>
                ${escapeHtml(input.introText)}
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="8" style="background:#F4F7FA;border:1px solid #DCE5EC;border-radius:8px;font-size:13px;">
                <tr><td style="color:#526170;width:165px;"><strong>Complaint ID</strong></td><td style="font-family:monospace;font-weight:700;color:#173B57;">${escapeHtml(input.complaintId)}</td></tr>
                <tr><td style="color:#526170;"><strong>Issue</strong></td><td>${escapeHtml(cleanTitle)}</td></tr>
                <tr><td style="color:#526170;"><strong>Citizen Name</strong></td><td>${escapeHtml(input.citizenName)}</td></tr>
                <tr><td style="color:#526170;"><strong>Category</strong></td><td>${escapeHtml(input.category)}</td></tr>
                <tr><td style="color:#526170;vertical-align:top;"><strong>Issue Description</strong></td><td>${escapeHtml(input.description.slice(0, 600))}</td></tr>
                <tr><td style="color:#526170;"><strong>Village</strong></td><td>${escapeHtml(input.villageName)}</td></tr>
                <tr><td style="color:#526170;"><strong>Ward Number</strong></td><td>${escapeHtml(wardText)}</td></tr>
                <tr><td style="color:#526170;"><strong>Location</strong></td><td>${escapeHtml(input.location)}</td></tr>
                <tr><td style="color:#526170;"><strong>GPS Coordinates</strong></td><td style="font-family:monospace;">${escapeHtml(gpsLine)}</td></tr>
                <tr><td style="color:#526170;"><strong>Date</strong></td><td>${escapeHtml(submissionDate)}</td></tr>
                <tr><td style="color:#526170;"><strong>Status</strong></td><td style="font-weight:700;color:#168C83;">${escapeHtml(displayStatus)}</td></tr>
                ${input.assignedDepartment || input.assignedOfficer ? `<tr><td style="color:#526170;"><strong>Assigned Staff</strong></td><td>${escapeHtml([input.assignedDepartment, input.assignedOfficer].filter(Boolean).join(' — '))}</td></tr>` : ''}
                ${input.remarks ? `<tr><td style="color:#526170;vertical-align:top;"><strong>Administrator Remarks</strong></td><td>${escapeHtml(input.remarks)}</td></tr>` : ''}
              </table>
              <div style="margin-top:22px;text-align:center;">
                <a href="${escapeHtml(trackingUrl)}" style="display:inline-block;padding:12px 24px;background:#168C83;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;border-radius:8px;">
                  Track Complaint Live
                </a>
              </div>
              <p style="margin:22px 0 0;font-size:13px;line-height:1.6;color:#526170;">
                Thank you for contributing to village development.<br><br>
                <strong style="color:#172B3A;">Gram Seva Team.</strong>
              </p>
            </td>
          </tr>
          <tr>
            <td style="background:#F4F7FA;border-top:1px solid #DCE5EC;padding:16px 24px;font-size:12px;color:#526170;">
              <strong>Gram Panchayat Helpdesk:</strong> ${escapeHtml(cfg.adminContactEmail)} &middot; ${escapeHtml(cfg.adminContactPhone)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function scheduleNotificationRetry(notificationId: number, attempt: number): void {
  if (attempt > 2) return;
  const delayMs = attempt * 15000;
  const timer = setTimeout(() => {
    void retryNotificationDelivery(notificationId);
  }, delayMs);
  timer.unref?.();
}

export async function retryNotificationDelivery(notificationId: number): Promise<{
  notificationId: number;
  deliveryStatus: DeliveryStatus;
  provider: string;
  providerResponse: string;
  retryCount: number;
} | null> {
  const row = db
    .prepare('SELECT * FROM notifications WHERE notification_id = ?')
    .get(notificationId) as Record<string, unknown> | undefined;
  if (!row) return null;

  const channel = String(row.channel) as NotificationChannel;
  const recipient = String(row.recipient);
  const message = String(row.message);
  const subject = String(row.subject || 'GramSeva Update');
  const htmlBody = String(row.html_body || `<p>${escapeHtml(message)}</p>`);
  const prevRetries = Number(row.retry_count || 0);
  const complaintId = row.complaint_id ? String(row.complaint_id) : undefined;
  const notificationType = String(row.notification_type || '');

  let result: { status: DeliveryStatus; provider: string; detail: string };
  if (channel === 'SMS') {
    result = await dispatchSmsViaProvider(recipient, message);
  } else if (channel === 'WHATSAPP') {
    result = await dispatchWhatsAppViaProvider(
      recipient,
      message,
      notificationType === 'SUBMITTED' && complaintId
        ? { kind: 'CONFIRMATION', complaintId, complaintStatus: 'Submitted' }
        : { kind: 'TEXT', complaintId }
    );
  } else if (channel === 'EMAIL') {
    result = await dispatchEmailViaProvider(recipient, subject, message, htmlBody);
  } else {
    result = { status: 'DELIVERED', provider: 'INTERNAL_WS', detail: 'In-app notification' };
  }

  const nextRetries = prevRetries + 1;
  const nowIso = new Date().toISOString();
  const deliveredAt = result.status === 'SENT' || result.status === 'DELIVERED' ? nowIso : null;

  db.prepare(
    `UPDATE notifications
     SET delivery_status = ?, provider = ?, provider_response = ?, retry_count = ?, delivered_at = COALESCE(?, delivered_at)
     WHERE notification_id = ?`
  ).run(result.status, result.provider, result.detail, nextRetries, deliveredAt, notificationId);

  if (result.status === 'FAILED' && nextRetries < 2) {
    scheduleNotificationRetry(notificationId, nextRetries + 1);
  }

  return {
    notificationId,
    deliveryStatus: result.status,
    provider: result.provider,
    providerResponse: result.detail,
    retryCount: nextRetries,
  };
}

export async function createAndDispatchNotification(input: {
  userId?: number | null;
  citizenCode?: string | null;
  complaintId?: string | null;
  recipientRole: 'CITIZEN' | 'ADMIN' | 'OFFICER';
  notificationType: string;
  channel: NotificationChannel;
  recipient: string;
  subject?: string | null;
  message: string;
  emailTextBody?: string | null;
  htmlBody?: string | null;
  dedupeKey?: string;
  whatsappOptions?: {
    kind?: 'OTP' | 'CONFIRMATION' | 'TEXT';
    otpCode?: string;
    complaintId?: string;
    complaintStatus?: string;
  };
}): Promise<number | null> {
  const nowIso = new Date().toISOString();

  try {
    if (input.dedupeKey) {
      const existing = db
        .prepare('SELECT notification_id FROM notifications WHERE dedupe_key = ?')
        .get(input.dedupeKey) as { notification_id: number } | undefined;
      if (existing) {
        return existing.notification_id;
      }
    }

    let initialStatus: DeliveryStatus = 'PENDING_CONFIG';
    let provider = 'NONE';
    let detail = '';
    let deliveredAt: string | null = null;

    if (input.channel === 'IN_APP') {
      initialStatus = 'DELIVERED';
      provider = 'INTERNAL_WS';
      detail = 'Delivered to real-time notification center';
      deliveredAt = nowIso;
    } else if (input.channel === 'SMS') {
      const smsRes = await dispatchSmsViaProvider(input.recipient, input.message);
      initialStatus = smsRes.status;
      provider = smsRes.provider;
      detail = smsRes.detail;
      if (smsRes.status === 'SENT') deliveredAt = nowIso;
    } else if (input.channel === 'WHATSAPP') {
      const waRes = await dispatchWhatsAppViaProvider(
        input.recipient,
        input.message,
        input.whatsappOptions
      );
      initialStatus = waRes.status;
      provider = waRes.provider;
      detail = waRes.detail;
      if (waRes.status === 'SENT') deliveredAt = nowIso;
    } else if (input.channel === 'EMAIL') {
      const emailRes = await dispatchEmailViaProvider(
        input.recipient,
        input.subject || 'GramSeva Update',
        input.emailTextBody || input.message,
        input.htmlBody || `<p>${escapeHtml(input.message)}</p>`
      );
      initialStatus = emailRes.status;
      provider = emailRes.provider;
      detail = emailRes.detail;
      if (emailRes.status === 'SENT') deliveredAt = nowIso;
    }

    const insertRes = db
      .prepare(
        `INSERT OR IGNORE INTO notifications (
          user_id, citizen_code, complaint_id, recipient_role, notification_type,
          channel, recipient, subject, message, html_body, delivery_status, provider,
          provider_response, retry_count, dedupe_key, created_at, delivered_at, read_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0)`
      )
      .run(
        input.userId ?? null,
        input.citizenCode ?? null,
        input.complaintId ?? null,
        input.recipientRole,
        input.notificationType,
        input.channel,
        input.recipient,
        input.subject ?? null,
        input.channel === 'EMAIL' ? input.emailTextBody || input.message : input.message,
        input.htmlBody ?? null,
        initialStatus,
        provider,
        detail,
        input.dedupeKey ?? null,
        nowIso,
        deliveredAt
      );

    const notificationId = Number(insertRes.lastInsertRowid);
    if (!notificationId) {
      return null;
    }

    if (
      initialStatus === 'FAILED' &&
      (input.channel === 'SMS' || input.channel === 'EMAIL' || input.channel === 'WHATSAPP')
    ) {
      scheduleNotificationRetry(notificationId, 1);
    }

    if (input.channel === 'IN_APP') {
      if (input.recipientRole === 'CITIZEN') {
        broadcastCitizenEvent(
          {
            type: 'citizen:notification',
            notification: {
              notificationId,
              complaintId: input.complaintId ?? null,
              citizenCode: input.citizenCode ?? null,
              notificationType: input.notificationType,
              subject: input.subject ?? null,
              message: input.message,
              createdAt: nowIso,
            },
          },
          { citizenCode: input.citizenCode, complaintId: input.complaintId }
        );
      } else if (input.recipientRole === 'ADMIN') {
        const severity =
          input.notificationType.includes('HIGH_RISK') ||
          input.notificationType.includes('CRITICAL') ||
          input.notificationType.includes('GPS_FAIL')
            ? 'critical'
            : input.notificationType.includes('DUPLICATE') || input.notificationType.includes('APPEAL')
              ? 'warning'
              : 'info';
        broadcastAdminEvent({
          type: 'admin:alert',
          alert: {
            notificationId,
            notificationType: input.notificationType,
            complaintId: input.complaintId ?? null,
            title: input.subject || 'GramSeva Admin Alert',
            message: input.message,
            severity,
            createdAt: nowIso,
          },
        });
      }
    }

    return notificationId;
  } catch (err) {
    console.error(
      `Notification dispatch failed cleanly (${input.channel} / ${input.notificationType}):`,
      err instanceof Error ? err.message : 'Unknown error'
    );
    return null;
  }
}

export async function dispatchComplaintLifecycleNotifications(input: {
  eventType: LifecycleEventType;
  complaintId: string;
  title: string;
  description: string;
  category: string;
  villageName: string;
  wardNumber?: string | null;
  location: string;
  latitude?: number | null;
  longitude?: number | null;
  createdAt: string;
  status: string;
  assignedDepartment?: string | null;
  assignedOfficer?: string | null;
  remarks?: string | null;
  userId: number;
  citizenCode: string;
  citizenName: string;
  citizenMobile: string;
  citizenEmail: string;
  eventNonce: string;
}): Promise<void> {
  const smsText = buildSmsStatusMessage({
    notificationType: input.eventType,
    complaintId: input.complaintId,
    title: input.title,
    category: input.category,
    status: input.status,
    assignedDepartment: input.assignedDepartment,
    assignedOfficer: input.assignedOfficer,
    remarks: input.remarks,
  });

  const displayStatus = formatComplaintDisplayStatus(input.status);
  const templateTitleMap: Record<LifecycleEventType, string> = {
    SUBMITTED: 'Gram Seva – Complaint Successfully Registered',
    PENDING: `GramSeva - Complaint Status Update (${input.complaintId})`,
    UNDER_REVIEW: `GramSeva - Complaint Under Review (${input.complaintId})`,
    ASSIGNED: `GramSeva - Staff Assigned (${input.complaintId})`,
    IN_PROGRESS: `GramSeva - Work In Progress (${input.complaintId})`,
    RESOLVED: `GramSeva - Complaint Resolved (${input.complaintId})`,
    REJECTED: `GramSeva - Complaint Status Update (${input.complaintId})`,
    VERIFICATION_REQUIRED: `GramSeva - Verification Required (${input.complaintId})`,
  };

  const subject = templateTitleMap[input.eventType];
  const emailIntro =
    input.eventType === 'SUBMITTED'
      ? 'Your complaint has been successfully registered with Gram Seva.'
      : `Your complaint ${input.complaintId} status has been updated to ${displayStatus}.${input.remarks ? ` Administrator remarks: ${input.remarks}` : ''}`;

  const emailTextBody = buildComplaintTextEmail({
    eventType: input.eventType,
    complaintId: input.complaintId,
    title: input.title,
    citizenName: input.citizenName,
    category: input.category,
    description: input.description,
    villageName: input.villageName,
    wardNumber: input.wardNumber,
    location: input.location,
    latitude: input.latitude,
    longitude: input.longitude,
    createdAt: input.createdAt,
    status: input.status,
    assignedDepartment: input.assignedDepartment,
    assignedOfficer: input.assignedOfficer,
    remarks: input.remarks,
  });

  const htmlBody = buildComplaintHtmlEmail({
    templateTitle: subject,
    introText: emailIntro,
    complaintId: input.complaintId,
    title: input.title,
    citizenName: input.citizenName,
    category: input.category,
    description: input.description,
    villageName: input.villageName,
    wardNumber: input.wardNumber,
    location: input.location,
    latitude: input.latitude,
    longitude: input.longitude,
    createdAt: input.createdAt,
    status: input.status,
    assignedDepartment: input.assignedDepartment,
    assignedOfficer: input.assignedOfficer,
    remarks: input.remarks,
  });

  const tasks: Array<Promise<number | null>> = [
    // 1. Citizen IN_APP notification
    createAndDispatchNotification({
      userId: input.userId,
      citizenCode: input.citizenCode,
      complaintId: input.complaintId,
      recipientRole: 'CITIZEN',
      notificationType: input.eventType,
      channel: 'IN_APP',
      recipient: input.citizenCode,
      subject,
      message: smsText,
      dedupeKey: `INAPP:${input.complaintId}:${input.eventType}:${input.eventNonce}`,
    }),
    // 2. Citizen SMS notification (independent)
    createAndDispatchNotification({
      userId: input.userId,
      citizenCode: input.citizenCode,
      complaintId: input.complaintId,
      recipientRole: 'CITIZEN',
      notificationType: input.eventType,
      channel: 'SMS',
      recipient: input.citizenMobile,
      subject,
      message: smsText,
      dedupeKey: `SMS:${input.complaintId}:${input.eventType}:${input.eventNonce}`,
    }),
    // 3. Citizen WhatsApp notification (independent)
    createAndDispatchNotification({
      userId: input.userId,
      citizenCode: input.citizenCode,
      complaintId: input.complaintId,
      recipientRole: 'CITIZEN',
      notificationType: input.eventType,
      channel: 'WHATSAPP',
      recipient: input.citizenMobile,
      subject,
      message: smsText,
      dedupeKey: `WHATSAPP:${input.complaintId}:${input.eventType}:${input.eventNonce}`,
      whatsappOptions: {
        kind: input.eventType === 'SUBMITTED' ? 'CONFIRMATION' : 'TEXT',
        complaintId: input.complaintId,
        complaintStatus: displayStatus,
      },
    }),
    // 4. Citizen EMAIL notification (independent)
    createAndDispatchNotification({
      userId: input.userId,
      citizenCode: input.citizenCode,
      complaintId: input.complaintId,
      recipientRole: 'CITIZEN',
      notificationType: input.eventType,
      channel: 'EMAIL',
      recipient: input.citizenEmail,
      subject,
      message: smsText,
      emailTextBody,
      htmlBody,
      dedupeKey: `EMAIL:${input.complaintId}:${input.eventType}:${input.eventNonce}`,
    }),
  ];

  // 5. Notify Officer on assignment (independent)
  if (input.eventType === 'ASSIGNED') {
    const cfg = getNotificationConfigStatus();
    const staffMsg = `GramSeva Assignment: Complaint ${input.complaintId} (${input.category}, ${input.villageName}) assigned to ${input.assignedDepartment || 'Panchayat Unit'}${input.assignedOfficer ? ` (${input.assignedOfficer})` : ''}.`;
    tasks.push(
      createAndDispatchNotification({
        complaintId: input.complaintId,
        recipientRole: 'OFFICER',
        notificationType: 'STAFF_ASSIGNMENT',
        channel: 'EMAIL',
        recipient: cfg.adminContactEmail,
        subject: `Staff Assignment — ${input.complaintId} (${input.villageName})`,
        message: staffMsg,
        emailTextBody: staffMsg,
        htmlBody: buildComplaintHtmlEmail({
          templateTitle: `Field Assignment Notice — ${input.complaintId}`,
          introText: staffMsg,
          complaintId: input.complaintId,
          title: input.title,
          citizenName: input.assignedOfficer || input.assignedDepartment || 'Field Officer',
          category: input.category,
          description: input.description,
          villageName: input.villageName,
          wardNumber: input.wardNumber,
          location: input.location,
          latitude: input.latitude,
          longitude: input.longitude,
          createdAt: input.createdAt,
          status: input.status,
          assignedDepartment: input.assignedDepartment,
          assignedOfficer: input.assignedOfficer,
          remarks: input.remarks,
        }),
        dedupeKey: `OFFICER_EMAIL:${input.complaintId}:${input.eventNonce}`,
      })
    );
  }

  await Promise.allSettled(tasks);
}
