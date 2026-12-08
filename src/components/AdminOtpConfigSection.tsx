import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Mail,
  MessageCircle,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '../context/LanguageContext';
import {
  fetchAdminNotificationLogs,
  fetchAdminOtpConfig,
  saveAdminOtpConfig,
  sendAdminTestEmail,
  sendAdminTestWhatsApp,
  verifyAdminOtpConfig,
} from '../services/api';
import type {
  AdminOtpConfigResponse,
  ChannelHealthSummary,
  NotificationRecord,
  ProviderFieldMeta,
} from '../types/complaint';

interface AdminOtpConfigSectionProps {
  token: string;
}

const INPUT_CLASS =
  'w-full px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs text-[#172B3A] dark:text-[#F1F5F9] bg-white dark:bg-[#1D2D3D] placeholder:text-[#94A3B8] dark:placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] transition-colors';

function HealthBadge({ health }: { health: ChannelHealthSummary }) {
  const { t } = useTranslation();
  if (health.status === 'CONFIGURED') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399] text-xs font-semibold">
        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
        <span>{t('adminOtp.statusConfigured')}</span>
      </span>
    );
  }
  if (health.status === 'CONNECTION_FAILED') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5] text-xs font-semibold">
        <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
        <span>{t('adminOtp.statusConnectionFailed')}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#E5A12C]/50 bg-[#E5A12C]/12 text-[#9A6700] dark:text-[#FBBF24] text-xs font-semibold">
      <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
      <span>{t('adminOtp.statusNotConfigured')}</span>
    </span>
  );
}

function FieldSourceBadge({ field }: { field?: ProviderFieldMeta }) {
  const { t } = useTranslation();
  if (!field || !field.configured) {
    return (
      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#E5A12C]/15 text-[#9A6700] dark:text-[#FBBF24]">
        {t('adminOtp.sourceNotSet')}
      </span>
    );
  }
  return (
    <span
      className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
        field.source === 'env'
          ? 'bg-[#173B57]/10 dark:bg-[#2DD4BF]/15 text-[#173B57] dark:text-[#2DD4BF]'
          : 'bg-[#269B65]/12 text-[#1D7D50] dark:text-[#34D399]'
      }`}
    >
      {field.source === 'env' ? 'ENV' : 'SERVER DB'}
      {field.maskedHint ? ` (${field.maskedHint})` : ''}
    </span>
  );
}

export function AdminOtpConfigSection({ token }: AdminOtpConfigSectionProps) {
  const { t } = useTranslation();
  const { formatDate } = useLanguage();

  const [config, setConfig] = useState<AdminOtpConfigResponse | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);

  // Email settings inputs (secrets remain blank unless updating)
  const [brevoUser, setBrevoUser] = useState('');
  const [brevoKey, setBrevoKey] = useState('');
  const [brevoFromEmail, setBrevoFromEmail] = useState('');
  const [brevoFromName, setBrevoFromName] = useState('Gram Seva');
  const [smtpHost, setSmtpHost] = useState('smtp-relay.brevo.com');
  const [smtpPort, setSmtpPort] = useState('587');
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailSaveFeedback, setEmailSaveFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // WhatsApp settings inputs (secrets remain blank unless updating)
  const [waAccessToken, setWaAccessToken] = useState('');
  const [waPhoneId, setWaPhoneId] = useState('');
  const [waBusinessId, setWaBusinessId] = useState('');
  const [waVerifyToken, setWaVerifyToken] = useState('');
  const [waApiVersion, setWaApiVersion] = useState('v21.0');
  const [waOtpTemplate, setWaOtpTemplate] = useState('');
  const [waConfirmTemplate, setWaConfirmTemplate] = useState('');
  const [waTemplateLang, setWaTemplateLang] = useState('en');
  const [savingWa, setSavingWa] = useState(false);
  const [waSaveFeedback, setWaSaveFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Live Test Sends
  const [testEmailAddr, setTestEmailAddr] = useState('');
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [testEmailResult, setTestEmailResult] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [testWaMobile, setTestWaMobile] = useState('');
  const [sendingTestWa, setSendingTestWa] = useState(false);
  const [testWaResult, setTestWaResult] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Notification Logs
  const [logs, setLogs] = useState<NotificationRecord[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logChannel, setLogChannel] = useState('ALL');
  const [logStatus, setLogStatus] = useState('ALL');
  const [logSearch, setLogSearch] = useState('');

  const syncNonSecretInputs = useCallback((snapshot: AdminOtpConfigResponse) => {
    const getHint = (fields: ProviderFieldMeta[], key: string) => {
      const f = fields.find((item) => item.key === key);
      return f && !f.isSecret && f.configured ? f.maskedHint : '';
    };
    setBrevoUser(getHint(snapshot.email.fields, 'BREVO_SMTP_USER'));
    setBrevoFromEmail(getHint(snapshot.email.fields, 'BREVO_FROM_EMAIL'));
    setBrevoFromName(getHint(snapshot.email.fields, 'BREVO_FROM_NAME') || 'Gram Seva');
    setSmtpHost(getHint(snapshot.email.fields, 'SMTP_HOST') || 'smtp-relay.brevo.com');
    setSmtpPort(getHint(snapshot.email.fields, 'SMTP_PORT') || '587');

    setWaPhoneId(getHint(snapshot.whatsapp.fields, 'WHATSAPP_PHONE_NUMBER_ID'));
    setWaBusinessId(getHint(snapshot.whatsapp.fields, 'WHATSAPP_BUSINESS_ACCOUNT_ID'));
    setWaApiVersion(getHint(snapshot.whatsapp.fields, 'WHATSAPP_API_VERSION') || 'v21.0');
    setWaOtpTemplate(getHint(snapshot.whatsapp.fields, 'WHATSAPP_OTP_TEMPLATE_NAME'));
    setWaConfirmTemplate(getHint(snapshot.whatsapp.fields, 'WHATSAPP_CONFIRMATION_TEMPLATE_NAME'));
    setWaTemplateLang(getHint(snapshot.whatsapp.fields, 'WHATSAPP_TEMPLATE_LANG') || 'en');
  }, []);

  const loadConfig = useCallback(
    async (verifyLive = false) => {
      if (!token) return;
      if (verifyLive) setVerifying(true);
      else setLoadingConfig(true);
      setConfigError(null);
      try {
        const res = verifyLive
          ? await verifyAdminOtpConfig(token)
          : await fetchAdminOtpConfig(token, false);
        setConfig(res);
        syncNonSecretInputs(res);
      } catch (err) {
        setConfigError((err as Error).message || 'Failed to load OTP provider configuration.');
      } finally {
        setLoadingConfig(false);
        setVerifying(false);
      }
    },
    [token, syncNonSecretInputs]
  );

  const loadLogs = useCallback(async () => {
    if (!token) return;
    setLoadingLogs(true);
    try {
      const res = await fetchAdminNotificationLogs(token, {
        channel: logChannel,
        status: logStatus,
        search: logSearch,
      });
      setLogs(res.logs);
    } catch {
      // Keep UI responsive if transient fetch fails
    } finally {
      setLoadingLogs(false);
    }
  }, [token, logChannel, logStatus, logSearch]);

  useEffect(() => {
    void loadConfig(false);
  }, [loadConfig]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const handleSaveEmailConfig = async (e: FormEvent) => {
    e.preventDefault();
    setSavingEmail(true);
    setEmailSaveFeedback(null);
    try {
      const updates: Record<string, string | null> = {
        EMAIL_PROVIDER: 'BREVO',
        BREVO_SMTP_USER: brevoUser.trim() || null,
        BREVO_FROM_EMAIL: brevoFromEmail.trim() || null,
        BREVO_FROM_NAME: brevoFromName.trim() || 'Gram Seva',
        SMTP_HOST: smtpHost.trim() || 'smtp-relay.brevo.com',
        SMTP_PORT: smtpPort.trim() || '587',
      };
      if (brevoKey.trim()) {
        updates.BREVO_SMTP_KEY = brevoKey.trim();
      }
      const res = await saveAdminOtpConfig(token, updates);
      setConfig(res.config);
      syncNonSecretInputs(res.config);
      setBrevoKey('');
      setEmailSaveFeedback({
        type: res.config.email.health.status === 'CONFIGURED' ? 'success' : 'error',
        text: res.config.email.health.detail,
      });
    } catch (err) {
      setEmailSaveFeedback({
        type: 'error',
        text: (err as Error).message || 'Could not save Email OTP settings.',
      });
    } finally {
      setSavingEmail(false);
    }
  };

  const handleSaveWhatsAppConfig = async (e: FormEvent) => {
    e.preventDefault();
    setSavingWa(true);
    setWaSaveFeedback(null);
    try {
      const updates: Record<string, string | null> = {
        WHATSAPP_PROVIDER: 'META_CLOUD',
        WHATSAPP_PHONE_NUMBER_ID: waPhoneId.trim() || null,
        WHATSAPP_BUSINESS_ACCOUNT_ID: waBusinessId.trim() || null,
        WHATSAPP_API_VERSION: waApiVersion.trim() || 'v21.0',
        WHATSAPP_OTP_TEMPLATE_NAME: waOtpTemplate.trim() || null,
        WHATSAPP_CONFIRMATION_TEMPLATE_NAME: waConfirmTemplate.trim() || null,
        WHATSAPP_TEMPLATE_LANG: waTemplateLang.trim() || 'en',
      };
      if (waAccessToken.trim()) {
        updates.WHATSAPP_ACCESS_TOKEN = waAccessToken.trim();
      }
      if (waVerifyToken.trim()) {
        updates.WHATSAPP_VERIFY_TOKEN = waVerifyToken.trim();
      }
      const res = await saveAdminOtpConfig(token, updates);
      setConfig(res.config);
      syncNonSecretInputs(res.config);
      setWaAccessToken('');
      setWaVerifyToken('');
      setWaSaveFeedback({
        type: res.config.whatsapp.health.status === 'CONFIGURED' ? 'success' : 'error',
        text: res.config.whatsapp.health.detail,
      });
    } catch (err) {
      setWaSaveFeedback({
        type: 'error',
        text: (err as Error).message || 'Could not save WhatsApp Cloud API settings.',
      });
    } finally {
      setSavingWa(false);
    }
  };

  const handleTestEmail = async (e: FormEvent) => {
    e.preventDefault();
    setSendingTestEmail(true);
    setTestEmailResult(null);
    try {
      const res = await sendAdminTestEmail(token, testEmailAddr);
      setTestEmailResult({ type: 'success', text: `${res.message} (${res.detail})` });
      void loadLogs();
    } catch (err) {
      setTestEmailResult({
        type: 'error',
        text: (err as Error).message || 'Test email delivery failed.',
      });
      void loadLogs();
    } finally {
      setSendingTestEmail(false);
    }
  };

  const handleTestWhatsApp = async (e: FormEvent) => {
    e.preventDefault();
    setSendingTestWa(true);
    setTestWaResult(null);
    try {
      const res = await sendAdminTestWhatsApp(token, testWaMobile);
      setTestWaResult({ type: 'success', text: `${res.message} (${res.detail})` });
      void loadLogs();
    } catch (err) {
      setTestWaResult({
        type: 'error',
        text: (err as Error).message || 'Test WhatsApp delivery failed.',
      });
      void loadLogs();
    } finally {
      setSendingTestWa(false);
    }
  };

  const emailFields = config?.email.fields ?? [];
  const waFields = config?.whatsapp.fields ?? [];
  const findField = (list: ProviderFieldMeta[], key: string) =>
    list.find((item) => item.key === key);

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-5 sm:p-6 transition-colors">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#168C83] dark:text-[#2DD4BF] mb-1">
              <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('adminOtp.kicker')}</span>
            </div>
            <h2 className="font-display font-bold text-lg sm:text-xl text-[#172B3A] dark:text-[#F1F5F9]">
              {t('adminOtp.title')}
            </h2>
            <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1 max-w-2xl">
              {t('adminOtp.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadConfig(true)}
            disabled={verifying || loadingConfig}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
          >
            {verifying ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{t('adminOtp.verifyConnectionsBtn')}</span>
          </button>
        </div>

        {configError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-[#D9534F]/40 bg-[#D9534F]/10 px-3.5 py-2.5 text-xs text-[#B93D3A] dark:text-[#FCA5A5]"
          >
            {configError}
          </div>
        )}

        {/* Live Health Summary Cards */}
        {config && (
          <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Email Health Card */}
            <div className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F8FAFC] dark:bg-[#1D2D3D] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                  <Mail className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                  <span>{t('adminOtp.emailHealthTitle')}</span>
                </div>
                <HealthBadge health={config.email.health} />
              </div>
              <p className="text-xs text-[#526170] dark:text-[#CBD5E1] leading-relaxed">
                {config.email.health.detail}
              </p>
              {config.email.health.missingEnvVars.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] font-semibold text-[#9A6700] dark:text-[#FBBF24]">
                    {t('adminOtp.missingVarsLabel')}
                  </span>
                  {config.email.health.missingEnvVars.map((envVar) => (
                    <code
                      key={envVar}
                      className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#E5A12C]/15 text-[#9A6700] dark:text-[#FBBF24]"
                    >
                      {envVar}
                    </code>
                  ))}
                </div>
              )}
            </div>

            {/* WhatsApp Health Card */}
            <div className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F8FAFC] dark:bg-[#1D2D3D] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                  <MessageCircle
                    className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]"
                    aria-hidden="true"
                  />
                  <span>{t('adminOtp.whatsappHealthTitle')}</span>
                </div>
                <HealthBadge health={config.whatsapp.health} />
              </div>
              <p className="text-xs text-[#526170] dark:text-[#CBD5E1] leading-relaxed">
                {config.whatsapp.health.detail}
              </p>
              <p className="text-[11px] text-[#526170] dark:text-[#94A3B8]">
                Meta Webhook Endpoint:{' '}
                <code className="font-mono text-[#173B57] dark:text-[#2DD4BF]">
                  {config.webhookPath}
                </code>
              </p>
              {config.whatsapp.health.missingEnvVars.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] font-semibold text-[#9A6700] dark:text-[#FBBF24]">
                    {t('adminOtp.missingVarsLabel')}
                  </span>
                  {config.whatsapp.health.missingEnvVars.map((envVar) => (
                    <code
                      key={envVar}
                      className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#E5A12C]/15 text-[#9A6700] dark:text-[#FBBF24]"
                    >
                      {envVar}
                    </code>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Provider Credentials Forms & Test Delivery */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Email (Brevo SMTP) Configuration */}
        <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-5 sm:p-6 space-y-5">
          <div className="border-b border-[#DCE5EC] dark:border-[#283A4B] pb-3">
            <h3 className="font-display font-semibold text-base text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-2">
              <Mail className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
              <span>{t('adminOtp.emailConfigCardTitle')}</span>
            </h3>
            <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1">
              {t('adminOtp.emailConfigCardSub')}
            </p>
          </div>

          <form onSubmit={handleSaveEmailConfig} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    SMTP Host
                  </label>
                  <FieldSourceBadge field={findField(emailFields, 'SMTP_HOST')} />
                </div>
                <input
                  type="text"
                  value={smtpHost}
                  onChange={(e) => setSmtpHost(e.target.value)}
                  placeholder="smtp-relay.brevo.com"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    SMTP Port (STARTTLS)
                  </label>
                  <FieldSourceBadge field={findField(emailFields, 'SMTP_PORT')} />
                </div>
                <input
                  type="text"
                  value={smtpPort}
                  onChange={(e) => setSmtpPort(e.target.value)}
                  placeholder="587"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-1 mb-1">
                <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                  BREVO_SMTP_USER
                </label>
                <FieldSourceBadge field={findField(emailFields, 'BREVO_SMTP_USER')} />
              </div>
              <input
                type="text"
                value={brevoUser}
                onChange={(e) => setBrevoUser(e.target.value)}
                placeholder="Brevo SMTP login / email"
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-1 mb-1">
                <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                  BREVO_SMTP_KEY (SMTP Password)
                </label>
                <FieldSourceBadge field={findField(emailFields, 'BREVO_SMTP_KEY')} />
              </div>
              <input
                type="password"
                autoComplete="new-password"
                value={brevoKey}
                onChange={(e) => setBrevoKey(e.target.value)}
                placeholder={
                  findField(emailFields, 'BREVO_SMTP_KEY')?.configured
                    ? 'Leave blank to keep stored SMTP key'
                    : 'Enter Brevo SMTP v3 key (xsmtpsib-...)'
                }
                className={INPUT_CLASS}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    BREVO_FROM_EMAIL
                  </label>
                  <FieldSourceBadge field={findField(emailFields, 'BREVO_FROM_EMAIL')} />
                </div>
                <input
                  type="email"
                  value={brevoFromEmail}
                  onChange={(e) => setBrevoFromEmail(e.target.value)}
                  placeholder="verified@yourdomain.com"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    BREVO_FROM_NAME
                  </label>
                  <FieldSourceBadge field={findField(emailFields, 'BREVO_FROM_NAME')} />
                </div>
                <input
                  type="text"
                  value={brevoFromName}
                  onChange={(e) => setBrevoFromName(e.target.value)}
                  placeholder="Gram Seva"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            {emailSaveFeedback && (
              <div
                role="status"
                className={`rounded-lg border px-3 py-2 text-xs ${
                  emailSaveFeedback.type === 'success'
                    ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                    : 'border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5]'
                }`}
              >
                {emailSaveFeedback.text}
              </div>
            )}

            <button
              type="submit"
              disabled={savingEmail}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              {savingEmail && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              <span>{t('adminOtp.saveEmailBtn')}</span>
            </button>
          </form>

          {/* Test Email Delivery */}
          <form
            onSubmit={handleTestEmail}
            className="pt-4 border-t border-[#DCE5EC] dark:border-[#283A4B] space-y-2.5"
          >
            <label
              htmlFor="test-email-input"
              className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]"
            >
              {t('adminOtp.testEmailLabel')}
            </label>
            <div className="flex gap-2">
              <input
                id="test-email-input"
                type="email"
                required
                value={testEmailAddr}
                onChange={(e) => setTestEmailAddr(e.target.value)}
                placeholder="recipient@example.com"
                className={`flex-1 ${INPUT_CLASS}`}
              />
              <button
                type="submit"
                disabled={sendingTestEmail}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#168C83]/40 bg-[#168C83]/10 hover:bg-[#168C83]/18 disabled:opacity-60 text-xs font-semibold text-[#0F6E67] dark:text-[#2DD4BF] whitespace-nowrap cursor-pointer"
              >
                {sendingTestEmail ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{t('adminOtp.sendTestBtn')}</span>
              </button>
            </div>
            {testEmailResult && (
              <p
                className={`text-xs font-medium ${
                  testEmailResult.type === 'success'
                    ? 'text-[#1D7D50] dark:text-[#34D399]'
                    : 'text-[#B93D3A] dark:text-[#FCA5A5]'
                }`}
              >
                {testEmailResult.text}
              </p>
            )}
          </form>
        </section>

        {/* WhatsApp (Official Meta Cloud API) Configuration */}
        <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-5 sm:p-6 space-y-5">
          <div className="border-b border-[#DCE5EC] dark:border-[#283A4B] pb-3">
            <h3 className="font-display font-semibold text-base text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-2">
              <MessageCircle
                className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]"
                aria-hidden="true"
              />
              <span>{t('adminOtp.whatsappConfigCardTitle')}</span>
            </h3>
            <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1">
              {t('adminOtp.whatsappConfigCardSub')}
            </p>
          </div>

          <form onSubmit={handleSaveWhatsAppConfig} className="space-y-3.5">
            <div>
              <div className="flex items-center justify-between gap-1 mb-1">
                <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                  WHATSAPP_ACCESS_TOKEN
                </label>
                <FieldSourceBadge field={findField(waFields, 'WHATSAPP_ACCESS_TOKEN')} />
              </div>
              <input
                type="password"
                autoComplete="new-password"
                value={waAccessToken}
                onChange={(e) => setWaAccessToken(e.target.value)}
                placeholder={
                  findField(waFields, 'WHATSAPP_ACCESS_TOKEN')?.configured
                    ? 'Leave blank to keep stored System User Token'
                    : 'Enter permanent Meta Graph API access token'
                }
                className={INPUT_CLASS}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    WHATSAPP_PHONE_NUMBER_ID
                  </label>
                  <FieldSourceBadge field={findField(waFields, 'WHATSAPP_PHONE_NUMBER_ID')} />
                </div>
                <input
                  type="text"
                  value={waPhoneId}
                  onChange={(e) => setWaPhoneId(e.target.value)}
                  placeholder="e.g., 123456789012345"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    WHATSAPP_BUSINESS_ACCOUNT_ID
                  </label>
                  <FieldSourceBadge
                    field={findField(waFields, 'WHATSAPP_BUSINESS_ACCOUNT_ID')}
                  />
                </div>
                <input
                  type="text"
                  value={waBusinessId}
                  onChange={(e) => setWaBusinessId(e.target.value)}
                  placeholder="WABA ID"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    WHATSAPP_VERIFY_TOKEN
                  </label>
                  <FieldSourceBadge field={findField(waFields, 'WHATSAPP_VERIFY_TOKEN')} />
                </div>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={waVerifyToken}
                  onChange={(e) => setWaVerifyToken(e.target.value)}
                  placeholder={
                    findField(waFields, 'WHATSAPP_VERIFY_TOKEN')?.configured
                      ? 'Leave blank to keep stored verify token'
                      : 'Webhook verify token'
                  }
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    WHATSAPP_API_VERSION
                  </label>
                  <FieldSourceBadge field={findField(waFields, 'WHATSAPP_API_VERSION')} />
                </div>
                <input
                  type="text"
                  value={waApiVersion}
                  onChange={(e) => setWaApiVersion(e.target.value)}
                  placeholder="v21.0"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    WHATSAPP_OTP_TEMPLATE_NAME
                  </label>
                  <FieldSourceBadge field={findField(waFields, 'WHATSAPP_OTP_TEMPLATE_NAME')} />
                </div>
                <input
                  type="text"
                  value={waOtpTemplate}
                  onChange={(e) => setWaOtpTemplate(e.target.value)}
                  placeholder="Approved Meta auth template (e.g., gram_seva_otp)"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    TEMPLATE_LANG
                  </label>
                  <FieldSourceBadge field={findField(waFields, 'WHATSAPP_TEMPLATE_LANG')} />
                </div>
                <input
                  type="text"
                  value={waTemplateLang}
                  onChange={(e) => setWaTemplateLang(e.target.value)}
                  placeholder="en"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-1 mb-1">
                <label className="text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                  WHATSAPP_CONFIRMATION_TEMPLATE_NAME (Optional)
                </label>
                <FieldSourceBadge
                  field={findField(waFields, 'WHATSAPP_CONFIRMATION_TEMPLATE_NAME')}
                />
              </div>
              <input
                type="text"
                value={waConfirmTemplate}
                onChange={(e) => setWaConfirmTemplate(e.target.value)}
                placeholder="Approved complaint confirmation template name"
                className={INPUT_CLASS}
              />
            </div>

            {waSaveFeedback && (
              <div
                role="status"
                className={`rounded-lg border px-3 py-2 text-xs ${
                  waSaveFeedback.type === 'success'
                    ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                    : 'border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5]'
                }`}
              >
                {waSaveFeedback.text}
              </div>
            )}

            <button
              type="submit"
              disabled={savingWa}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              {savingWa && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              <span>{t('adminOtp.saveWhatsappBtn')}</span>
            </button>
          </form>

          {/* Test WhatsApp Delivery */}
          <form
            onSubmit={handleTestWhatsApp}
            className="pt-4 border-t border-[#DCE5EC] dark:border-[#283A4B] space-y-2.5"
          >
            <label
              htmlFor="test-wa-input"
              className="block text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9]"
            >
              {t('adminOtp.testWhatsappLabel')}
            </label>
            <div className="flex gap-2">
              <div className="flex flex-1 min-w-0">
                <span className="inline-flex items-center px-2.5 rounded-l-lg border border-r-0 border-[#DCE5EC] dark:border-[#283A4B] bg-[#EEF3F7] dark:bg-[#15222E] text-xs font-semibold text-[#172B3A] dark:text-[#CBD5E1]">
                  +91
                </span>
                <input
                  id="test-wa-input"
                  type="tel"
                  inputMode="numeric"
                  required
                  value={testWaMobile}
                  onChange={(e) => setTestWaMobile(e.target.value)}
                  placeholder="9876543210"
                  className="flex-1 min-w-0 px-3 py-2 rounded-r-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs text-[#172B3A] dark:text-[#F1F5F9] bg-white dark:bg-[#1D2D3D] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83]"
                />
              </div>
              <button
                type="submit"
                disabled={sendingTestWa}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#168C83]/40 bg-[#168C83]/10 hover:bg-[#168C83]/18 disabled:opacity-60 text-xs font-semibold text-[#0F6E67] dark:text-[#2DD4BF] whitespace-nowrap cursor-pointer"
              >
                {sendingTestWa ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{t('adminOtp.sendTestBtn')}</span>
              </button>
            </div>
            {testWaResult && (
              <p
                className={`text-xs font-medium ${
                  testWaResult.type === 'success'
                    ? 'text-[#1D7D50] dark:text-[#34D399]'
                    : 'text-[#B93D3A] dark:text-[#FCA5A5]'
                }`}
              >
                {testWaResult.text}
              </p>
            )}
          </form>
        </section>
      </div>

      {/* Notification Delivery Logs & Failed Delivery Reasons */}
      <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl overflow-hidden transition-colors">
        <div className="p-5 border-b border-[#DCE5EC] dark:border-[#283A4B] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="font-display font-semibold text-base text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-2">
              <ShieldCheck
                className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]"
                aria-hidden="true"
              />
              <span>{t('adminOtp.logsTitle')}</span>
            </h3>
            <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-0.5">
              {t('adminOtp.logsSubtitle')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder={t('adminOtp.logsSearchPlaceholder')}
              className="px-3 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs bg-white dark:bg-[#1D2D3D] text-[#172B3A] dark:text-[#F1F5F9] w-48"
            />
            <select
              value={logChannel}
              onChange={(e) => setLogChannel(e.target.value)}
              aria-label="Filter channel"
              className="px-2.5 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs bg-white dark:bg-[#1D2D3D] text-[#172B3A] dark:text-[#F1F5F9]"
            >
              <option value="ALL">{t('adminOtp.allChannels')}</option>
              <option value="EMAIL">EMAIL</option>
              <option value="WHATSAPP">WHATSAPP</option>
              <option value="SMS">SMS</option>
              <option value="IN_APP">IN_APP</option>
            </select>
            <select
              value={logStatus}
              onChange={(e) => setLogStatus(e.target.value)}
              aria-label="Filter delivery status"
              className="px-2.5 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs bg-white dark:bg-[#1D2D3D] text-[#172B3A] dark:text-[#F1F5F9]"
            >
              <option value="ALL">{t('adminOtp.allStatuses')}</option>
              <option value="SENT">SENT</option>
              <option value="DELIVERED">DELIVERED</option>
              <option value="FAILED">FAILED</option>
              <option value="PENDING_CONFIG">PENDING_CONFIG</option>
            </select>
            <button
              type="button"
              onClick={() => void loadLogs()}
              disabled={loadingLogs}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{t('admin.refresh')}</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#F4F7FA] dark:bg-[#1D2D3D] border-b border-[#DCE5EC] dark:border-[#283A4B] text-[#172B3A] dark:text-[#F1F5F9] font-semibold">
                <th className="py-3 px-4 whitespace-nowrap">{t('adminOtp.colTime')}</th>
                <th className="py-3 px-4 whitespace-nowrap">{t('adminOtp.colComplaint')}</th>
                <th className="py-3 px-4 whitespace-nowrap">{t('adminOtp.colChannel')}</th>
                <th className="py-3 px-4 whitespace-nowrap">{t('adminOtp.colRecipient')}</th>
                <th className="py-3 px-4 whitespace-nowrap">{t('adminOtp.colStatus')}</th>
                <th className="py-3 px-4 whitespace-nowrap">{t('adminOtp.colProvider')}</th>
                <th className="py-3 px-4">{t('adminOtp.colResponse')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5EC] dark:divide-[#283A4B]">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#526170] dark:text-[#94A3B8]">
                    {loadingLogs ? t('admin.table.loading') : t('adminOtp.logsEmpty')}
                  </td>
                </tr>
              ) : (
                logs.map((entry) => (
                  <tr
                    key={entry.notificationId}
                    className="hover:bg-[#F4F7FA]/60 dark:hover:bg-[#1D2D3D]/60"
                  >
                    <td className="py-2.5 px-4 text-[#526170] dark:text-[#94A3B8] tabular-nums whitespace-nowrap">
                      {formatDate(entry.createdAt, {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-[#173B57] dark:text-[#2DD4BF] whitespace-nowrap">
                      {entry.complaintId || entry.notificationType}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-[#172B3A] dark:text-[#F1F5F9] whitespace-nowrap">
                      {entry.channel}
                    </td>
                    <td className="py-2.5 px-4 text-[#172B3A] dark:text-[#CBD5E1] whitespace-nowrap">
                      {entry.recipient}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span
                        className={`inline-block font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                          entry.deliveryStatus === 'DELIVERED' || entry.deliveryStatus === 'SENT'
                            ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                            : entry.deliveryStatus === 'FAILED'
                              ? 'border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5]'
                              : 'border-[#E5A12C]/40 bg-[#E5A12C]/10 text-[#9A6700] dark:text-[#FBBF24]'
                        }`}
                      >
                        {entry.deliveryStatus}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[#526170] dark:text-[#94A3B8] whitespace-nowrap">
                      {entry.provider || 'NONE'}
                    </td>
                    <td className="py-2.5 px-4 text-[#526170] dark:text-[#CBD5E1] max-w-sm">
                      <span className="line-clamp-2" title={entry.providerResponse || ''}>
                        {entry.providerResponse || '—'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
