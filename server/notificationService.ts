import nodemailer from 'nodemailer';
import { db } from './db.ts';
import { escapeHtml, normalizeMobileNumber } from './auth.ts';
import { broadcastAdminEvent, broadcastCitizenEvent } from './wsHub.ts';

export type DeliveryStatus = 'DELIVERED' | 'SENT' | 'FAILED' | 'PENDING_CONFIG' | 'RETRY_PENDING';
export type NotificationChannel = 'IN_APP' | 'SMS' | 'EMAIL';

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
  adminContactEmail: string;
  adminContactPhone: string;
}

function getFast2SmsApiKey(): string {
  return (process.env.FAST2SMS_API_KEY || process.env.SMS_API_KEY || '').trim();
}

function getSmtpHost(): string {
  return (process.env.SMTP_HOST || process.env.EMAIL_HOST || '').trim();
}

function getSmtpPort(): number {
  return Number(process.env.SMTP_PORT || process.env.EMAIL_PORT || 587);
}

function getSmtpUser(): string {
  return (process.env.SMTP_USER || process.env.EMAIL_USER || '').trim();
}

function getSmtpPass(): string {
  return (process.env.SMTP_PASS || process.env.EMAIL_PASSWORD || '').trim();
}

function getEmailFrom(): string {
  return (
    process.env.SMTP_FROM ||
    process.env.EMAIL_FROM ||
    process.env.SMTP_USER ||
    process.env.EMAIL_USER ||
    ''
  ).trim();
}

export function getNotificationConfigStatus(): ProviderConfigStatus {
  const smsProviderRaw = (process.env.SMS_PROVIDER || '').trim().toUpperCase();
  const hasTwilio = Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_FROM_NUMBER?.trim()
  );
  const hasMsg91 = Boolean(process.env.MSG91_AUTH_KEY?.trim() && process.env.MSG91_TEMPLATE_ID?.trim());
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

  const emailProviderRaw = (process.env.EMAIL_PROVIDER || '').trim().toUpperCase();
  const hasSmtp = Boolean(getSmtpHost() && getSmtpUser() && getSmtpPass());
  const hasResend = Boolean(process.env.RESEND_API_KEY?.trim());
  const hasSendGrid = Boolean(process.env.SENDGRID_API_KEY?.trim());

  let emailProvider = 'NONE';
  let emailConfigured = false;
  if (emailProviderRaw === 'SMTP' || (!emailProviderRaw && hasSmtp)) {
    emailProvider = 'SMTP';
    emailConfigured = hasSmtp;
  } else if (emailProviderRaw === 'RESEND' || (!emailProviderRaw && hasResend)) {
    emailProvider = 'RESEND';
    emailConfigured = hasResend;
  } else if (emailProviderRaw === 'SENDGRID' || (!emailProviderRaw && hasSendGrid)) {
    emailProvider = 'SENDGRID';
    emailConfigured = hasSendGrid;
  }

  return {
    smsConfigured,
    smsProvider,
    smsRequiredEnvVars: [
      'SMS_PROVIDER (TWILIO | MSG91 | FAST2SMS)',
      'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER',
      'or MSG91_AUTH_KEY, MSG91_TEMPLATE_ID',
      'or FAST2SMS_API_KEY / SMS_API_KEY',
    ],
    emailConfigured,
    emailProvider,
    emailRequiredEnvVars: [
      'EMAIL_PROVIDER (SMTP | RESEND | SENDGRID)',
      'SMTP_HOST / EMAIL_HOST, SMTP_PORT / EMAIL_PORT, SMTP_USER / EMAIL_USER, SMTP_PASS / EMAIL_PASSWORD, SMTP_FROM / EMAIL_FROM',
      'or RESEND_API_KEY / SENDGRID_API_KEY',
    ],
    adminContactEmail: process.env.ADMIN_CONTACT_EMAIL?.trim() || 'support@gramseva.gov.in',
    adminContactPhone: process.env.ADMIN_CONTACT_PHONE?.trim() || '+91-1800-000-0000',
  };
}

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
        const senderId = process.env.SMS_SENDER_ID?.trim();
        const res = await fetch('https://control.msg91.com/api/v5/flow/', {
          method: 'POST',
          headers: {
            authkey: process.env.MSG91_AUTH_KEY!.trim(),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            template_id: process.env.MSG91_TEMPLATE_ID!.trim(),
            ...(senderId ? { sender: senderId } : {}),
            recipients: [{ mobiles: toE164.replace('+', ''), message }],
          }),
        });
        const text = await res.text();
        if (!res.ok) {
          return {
            status: 'FAILED',
            provider: 'MSG91',
            detail: `MSG91 HTTP ${res.status}: ${text.slice(0, 200)}`,
            retryable: res.status >= 500 || res.status === 429,
          };
        }
        return { status: 'SENT', provider: 'MSG91', detail: 'Dispatched via MSG91 Flow API' };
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
        let parsed: { return?: boolean; message?: string | string[] } | null = null;
        try {
          parsed = JSON.parse(text) as { return?: boolean; message?: string | string[] };
        } catch {
          parsed = null;
        }
        if (!res.ok || parsed?.return === false) {
          const msgDetail = Array.isArray(parsed?.message)
            ? parsed?.message.join(', ')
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
      detail: 'Email provider credentials (SMTP / Resend / SendGrid) are not configured in server environment variables.',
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

  const attemptSend = async (): Promise<{
    status: DeliveryStatus;
    provider: string;
    detail: string;
    retryable?: boolean;
  }> => {
    try {
      if (cfg.emailProvider === 'SMTP') {
        const port = getSmtpPort();
        const transporter = nodemailer.createTransport({
          host: getSmtpHost(),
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
        const info = await transporter.sendMail({
          from: `GramSeva Portal <${fromAddress}>`,
          to: toEmail.trim(),
          subject,
          text: textBody,
          html: htmlBody,
        });
        return {
          status: 'SENT',
          provider: 'SMTP',
          detail: `SMTP message accepted (${info.messageId})`,
        };
      }

      if (cfg.emailProvider === 'RESEND') {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: `GramSeva <${fromAddress}>`,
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
            Authorization: `Bearer ${process.env.SENDGRID_API_KEY!.trim()}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            personalizations: [{ to: [{ email: toEmail.trim() }] }],
            from: { email: fromAddress, name: 'GramSeva Portal' },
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
      'Your issue has been successfully registered in Gram Seva.',
      '',
      `Complaint ID: ${input.complaintId}`,
      `Issue: ${cleanTitle}`,
      `Category: ${input.category}`,
      `Village: ${input.villageName}`,
      `Location: ${input.location}`,
      'Status: Submitted',
      `Date: ${submissionDate}`,
      '',
      'You can track your complaint using your Complaint ID.',
      '',
      'Thank you for contributing to village development.',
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

  let result: { status: DeliveryStatus; provider: string; detail: string };
  if (channel === 'SMS') {
    result = await dispatchSmsViaProvider(recipient, message);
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

    if (initialStatus === 'FAILED' && (input.channel === 'SMS' || input.channel === 'EMAIL')) {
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
    SUBMITTED: 'Gram Seva – Issue Successfully Submitted',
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
      ? 'Your issue has been successfully registered in Gram Seva.'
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
    // 3. Citizen EMAIL notification (independent)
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

  // 4. Notify Officer on assignment (independent)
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
