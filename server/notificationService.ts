import nodemailer from 'nodemailer';
import { db } from './db.ts';
import { escapeHtml, normalizeMobileNumber } from './auth.ts';
import { broadcastAdminEvent, broadcastCitizenEvent } from './wsHub.ts';

export type DeliveryStatus = 'DELIVERED' | 'SENT' | 'FAILED' | 'PENDING_CONFIG' | 'RETRY_PENDING';
export type NotificationChannel = 'IN_APP' | 'SMS' | 'EMAIL';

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

function getSmtpPassword(): string {
  return (process.env.SMTP_PASS || process.env.SMTP_PASSWORD || '').trim();
}

function getEmailFromAddress(fallback: string): string {
  return (
    process.env.SMTP_FROM?.trim() ||
    process.env.EMAIL_FROM?.trim() ||
    process.env.SMTP_USER?.trim() ||
    fallback
  );
}

export function getNotificationConfigStatus(): ProviderConfigStatus {
  const smsProviderRaw = (process.env.SMS_PROVIDER || '').trim().toUpperCase();
  const hasTwilio = Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_FROM_NUMBER?.trim()
  );
  const hasMsg91 = Boolean(process.env.MSG91_AUTH_KEY?.trim() && process.env.MSG91_TEMPLATE_ID?.trim());
  const hasFast2Sms = Boolean(process.env.FAST2SMS_API_KEY?.trim());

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
  const hasSmtp = Boolean(
    process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && getSmtpPassword()
  );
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
      'or FAST2SMS_API_KEY',
    ],
    emailConfigured,
    emailProvider,
    emailRequiredEnvVars: [
      'EMAIL_PROVIDER (SMTP | RESEND | SENDGRID)',
      'SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS (or SMTP_PASSWORD), SMTP_FROM (or EMAIL_FROM)',
      'or RESEND_API_KEY / SENDGRID_API_KEY',
    ],
    adminContactEmail: process.env.ADMIN_CONTACT_EMAIL?.trim() || 'support@gramseva.gov.in',
    adminContactPhone: process.env.ADMIN_CONTACT_PHONE?.trim() || '+91-1800-000-0000',
  };
}

export function getRedactedNotificationEnvDetails() {
  const cfg = getNotificationConfigStatus();
  return {
    sms: {
      configured: cfg.smsConfigured,
      provider: cfg.smsProvider,
      fromConfigured: Boolean(process.env.TWILIO_FROM_NUMBER?.trim() || process.env.MSG91_TEMPLATE_ID?.trim()),
      requiredEnvVars: cfg.smsRequiredEnvVars,
    },
    email: {
      configured: cfg.emailConfigured,
      provider: cfg.emailProvider,
      smtpHost: process.env.SMTP_HOST?.trim() || null,
      smtpPort: process.env.SMTP_HOST?.trim() ? Number(process.env.SMTP_PORT || 587) : null,
      fromAddressConfigured: Boolean(
        process.env.SMTP_FROM?.trim() || process.env.EMAIL_FROM?.trim() || process.env.SMTP_USER?.trim()
      ),
      requiredEnvVars: cfg.emailRequiredEnvVars,
    },
    adminContactEmail: cfg.adminContactEmail,
    adminContactPhone: cfg.adminContactPhone,
  };
}

function formatIndianE164(rawMobile: string): string {
  const clean = rawMobile.trim();
  if (clean.startsWith('+') && /^\+\d{10,15}$/.test(clean)) return clean;
  const digits = normalizeMobileNumber(clean);
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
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

  const toE164 = formatIndianE164(mobileNumber);
  const toTenDigit = normalizeMobileNumber(mobileNumber);

  try {
    if (cfg.smsProvider === 'TWILIO') {
      const sid = process.env.TWILIO_ACCOUNT_SID!.trim();
      const auth = process.env.TWILIO_AUTH_TOKEN!.trim();
      const from = process.env.TWILIO_FROM_NUMBER!.trim();
      const body = new URLSearchParams({ To: toE164, From: from, Body: message });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      });
      const text = await res.text();
      if (!res.ok) {
        return { status: 'FAILED', provider: 'TWILIO', detail: `Twilio HTTP ${res.status}: ${text.slice(0, 240)}` };
      }
      return { status: 'SENT', provider: 'TWILIO', detail: 'Dispatched via Twilio REST API' };
    }

    if (cfg.smsProvider === 'MSG91') {
      const res = await fetch('https://control.msg91.com/api/v5/flow/', {
        method: 'POST',
        headers: {
          authkey: process.env.MSG91_AUTH_KEY!.trim(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          template_id: process.env.MSG91_TEMPLATE_ID!.trim(),
          recipients: [{ mobiles: toE164.replace('+', ''), message }],
        }),
      });
      const text = await res.text();
      if (!res.ok) {
        return { status: 'FAILED', provider: 'MSG91', detail: `MSG91 HTTP ${res.status}: ${text.slice(0, 240)}` };
      }
      return { status: 'SENT', provider: 'MSG91', detail: 'Dispatched via MSG91 Flow API' };
    }

    if (cfg.smsProvider === 'FAST2SMS') {
      const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
        method: 'POST',
        headers: {
          authorization: process.env.FAST2SMS_API_KEY!.trim(),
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
      if (!res.ok) {
        return { status: 'FAILED', provider: 'FAST2SMS', detail: `Fast2SMS HTTP ${res.status}: ${text.slice(0, 240)}` };
      }
      return { status: 'SENT', provider: 'FAST2SMS', detail: 'Dispatched via Fast2SMS API' };
    }
  } catch (err) {
    return {
      status: 'FAILED',
      provider: cfg.smsProvider,
      detail: err instanceof Error ? err.message : 'SMS network request failed',
    };
  }

  return {
    status: 'PENDING_CONFIG',
    provider: 'NONE',
    detail: 'No valid SMS provider selected.',
  };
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

  const fromAddress = getEmailFromAddress(cfg.adminContactEmail);

  try {
    if (cfg.emailProvider === 'SMTP') {
      const port = Number(process.env.SMTP_PORT || 587);
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST!.trim(),
        port,
        secure: port === 465,
        auth: {
          user: process.env.SMTP_USER!.trim(),
          pass: getSmtpPassword(),
        },
      });
      const info = await transporter.sendMail({
        from: `Gram Seva Portal <${fromAddress}>`,
        to: toEmail,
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
          from: `Gram Seva <${fromAddress}>`,
          to: [toEmail],
          subject,
          text: textBody,
          html: htmlBody,
        }),
      });
      const text = await res.text();
      if (!res.ok) {
        return { status: 'FAILED', provider: 'RESEND', detail: `Resend HTTP ${res.status}: ${text.slice(0, 240)}` };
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
          personalizations: [{ to: [{ email: toEmail }] }],
          from: { email: fromAddress, name: 'Gram Seva Portal' },
          subject,
          content: [
            { type: 'text/plain', value: textBody },
            { type: 'text/html', value: htmlBody },
          ],
        }),
      });
      const text = await res.text();
      if (!res.ok) {
        return { status: 'FAILED', provider: 'SENDGRID', detail: `SendGrid HTTP ${res.status}: ${text.slice(0, 240)}` };
      }
      return { status: 'SENT', provider: 'SENDGRID', detail: 'Dispatched via SendGrid API' };
    }
  } catch (err) {
    return {
      status: 'FAILED',
      provider: cfg.emailProvider,
      detail: err instanceof Error ? err.message : 'Email send error',
    };
  }

  return {
    status: 'PENDING_CONFIG',
    provider: 'NONE',
    detail: 'No valid email provider configured.',
  };
}

export function buildSmsStatusMessage(input: {
  notificationType:
    | 'SUBMITTED'
    | 'UNDER_REVIEW'
    | 'ASSIGNED'
    | 'IN_PROGRESS'
    | 'RESOLVED'
    | 'REJECTED'
    | 'VERIFICATION_REQUIRED';
  complaintId: string;
  assignedDepartment?: string | null;
  assignedOfficer?: string | null;
  remarks?: string | null;
}): string {
  const id = input.complaintId;
  switch (input.notificationType) {
    case 'SUBMITTED':
      return `Gram Seva: Your complaint ID ${id} has been submitted successfully. Track status online.`;
    case 'UNDER_REVIEW':
      return `Gram Seva Update: Your complaint ID ${id} is now Under Review.`;
    case 'ASSIGNED': {
      const dept = input.assignedDepartment || 'Panchayat Field Unit';
      const staff = input.assignedOfficer || 'Assigned Staff';
      return `Gram Seva Update: Your complaint ID ${id} has been assigned to ${dept} - ${staff}.`;
    }
    case 'IN_PROGRESS':
      return `Gram Seva Update: Work is currently In Progress for your complaint ID ${id}.`;
    case 'RESOLVED':
      return `Gram Seva: Your complaint ID ${id} has been Resolved. Thank you for helping improve your village.`;
    case 'REJECTED': {
      const reason = input.remarks?.trim() || 'See portal remarks for details';
      return `Gram Seva Update: Your complaint ID ${id} was closed/rejected. Reason: ${reason}`;
    }
    case 'VERIFICATION_REQUIRED':
      return `Gram Seva Alert: Additional verification is required for complaint ID ${id}. Please check your Gram Seva account.`;
  }
}

export function buildComplaintHtmlEmail(input: {
  templateTitle: string;
  introText: string;
  complaintId: string;
  citizenName: string;
  category: string;
  description: string;
  villageName: string;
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
  const gpsLine =
    input.latitude !== null && input.latitude !== undefined && input.longitude !== null && input.longitude !== undefined
      ? `${input.latitude.toFixed(5)}, ${input.longitude.toFixed(5)}`
      : 'Manual village location';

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
                <tr><td style="color:#526170;"><strong>Current Status</strong></td><td style="font-weight:700;color:#168C83;">${escapeHtml(input.status)}</td></tr>
                <tr><td style="color:#526170;"><strong>Category</strong></td><td>${escapeHtml(input.category)}</td></tr>
                <tr><td style="color:#526170;"><strong>Village &amp; Location</strong></td><td>${escapeHtml(input.villageName)} — ${escapeHtml(input.location)}</td></tr>
                <tr><td style="color:#526170;"><strong>GPS Coordinates</strong></td><td style="font-family:monospace;">${escapeHtml(gpsLine)}</td></tr>
                <tr><td style="color:#526170;"><strong>Submitted Time</strong></td><td>${escapeHtml(new Date(input.createdAt).toLocaleString('en-IN'))}</td></tr>
                <tr><td style="color:#526170;"><strong>Assigned Staff</strong></td><td>${escapeHtml(input.assignedOfficer || input.assignedDepartment || 'Pending Assignment')}</td></tr>
                ${input.remarks ? `<tr><td style="color:#526170;"><strong>Remarks</strong></td><td>${escapeHtml(input.remarks)}</td></tr>` : ''}
                <tr><td style="color:#526170;vertical-align:top;"><strong>Summary</strong></td><td>${escapeHtml(input.description.slice(0, 320))}</td></tr>
              </table>
              <div style="margin-top:22px;text-align:center;">
                <a href="${escapeHtml(trackingUrl)}" style="display:inline-block;padding:12px 24px;background:#168C83;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;border-radius:8px;">
                  Track Complaint Live
                </a>
              </div>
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
  const subject = String(row.subject || 'Gram Seva Update');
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

  broadcastAdminEvent({
    type: 'notification:updated',
    notificationId,
    deliveryStatus: result.status,
  });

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
  htmlBody?: string | null;
  dedupeKey?: string;
}): Promise<number | null> {
  const nowIso = new Date().toISOString();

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
      input.subject || 'Gram Seva Update',
      input.message,
      input.htmlBody || `<p>${escapeHtml(input.message)}</p>`
    );
    initialStatus = emailRes.status;
    provider = emailRes.provider;
    detail = emailRes.detail;
    if (emailRes.status === 'SENT') deliveredAt = nowIso;
  }

  const insertRes = db
    .prepare(
      `INSERT INTO notifications (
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
      input.message,
      input.htmlBody ?? null,
      initialStatus,
      provider,
      detail,
      input.dedupeKey ?? null,
      nowIso,
      deliveredAt
    );

  const notificationId = Number(insertRes.lastInsertRowid);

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
          title: input.subject || 'Gram Seva Admin Alert',
          message: input.message,
          severity,
          createdAt: nowIso,
        },
      });
    }
  }

  return notificationId;
}

export async function dispatchComplaintLifecycleNotifications(input: {
  eventType:
    | 'SUBMITTED'
    | 'UNDER_REVIEW'
    | 'ASSIGNED'
    | 'IN_PROGRESS'
    | 'RESOLVED'
    | 'REJECTED'
    | 'VERIFICATION_REQUIRED';
  complaintId: string;
  title: string;
  description: string;
  category: string;
  villageName: string;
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
    assignedDepartment: input.assignedDepartment,
    assignedOfficer: input.assignedOfficer,
    remarks: input.remarks,
  });

  const templateTitleMap: Record<typeof input.eventType, string> = {
    SUBMITTED: `Complaint Confirmation — ${input.complaintId}`,
    UNDER_REVIEW: `Complaint Under Review — ${input.complaintId}`,
    ASSIGNED: `Staff Assigned to Your Complaint — ${input.complaintId}`,
    IN_PROGRESS: `Field Work In Progress — ${input.complaintId}`,
    RESOLVED: `Complaint Resolved — ${input.complaintId}`,
    REJECTED: `Complaint Status Update — ${input.complaintId}`,
    VERIFICATION_REQUIRED: `Verification Alert — ${input.complaintId}`,
  };

  const subject = templateTitleMap[input.eventType];
  const htmlBody = buildComplaintHtmlEmail({
    templateTitle: subject,
    introText: smsText,
    complaintId: input.complaintId,
    citizenName: input.citizenName,
    category: input.category,
    description: input.description,
    villageName: input.villageName,
    location: input.location,
    latitude: input.latitude,
    longitude: input.longitude,
    createdAt: input.createdAt,
    status: input.status,
    assignedDepartment: input.assignedDepartment,
    assignedOfficer: input.assignedOfficer,
    remarks: input.remarks,
  });

  // 1. Citizen IN_APP notification
  await createAndDispatchNotification({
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
  });

  // 2. Citizen SMS notification
  await createAndDispatchNotification({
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
  });

  // 3. Citizen EMAIL notification
  await createAndDispatchNotification({
    userId: input.userId,
    citizenCode: input.citizenCode,
    complaintId: input.complaintId,
    recipientRole: 'CITIZEN',
    notificationType: input.eventType,
    channel: 'EMAIL',
    recipient: input.citizenEmail,
    subject,
    message: smsText,
    htmlBody,
    dedupeKey: `EMAIL:${input.complaintId}:${input.eventType}:${input.eventNonce}`,
  });

  // 4. Notify relevant Admin/Officer on assignment
  if (input.eventType === 'ASSIGNED') {
    const cfg = getNotificationConfigStatus();
    const staffMsg = `Gram Seva Assignment: Complaint ${input.complaintId} (${input.category}, ${input.villageName}) assigned to ${input.assignedDepartment || 'Panchayat Unit'}${input.assignedOfficer ? ` (${input.assignedOfficer})` : ''}.`;
    await createAndDispatchNotification({
      complaintId: input.complaintId,
      recipientRole: 'OFFICER',
      notificationType: 'STAFF_ASSIGNMENT',
      channel: 'EMAIL',
      recipient: cfg.adminContactEmail,
      subject: `Staff Assignment — ${input.complaintId} (${input.villageName})`,
      message: staffMsg,
      htmlBody: buildComplaintHtmlEmail({
        templateTitle: `Field Assignment Notice — ${input.complaintId}`,
        introText: staffMsg,
        complaintId: input.complaintId,
        citizenName: input.assignedOfficer || input.assignedDepartment || 'Field Officer',
        category: input.category,
        description: input.description,
        villageName: input.villageName,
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
    });
  }
}
