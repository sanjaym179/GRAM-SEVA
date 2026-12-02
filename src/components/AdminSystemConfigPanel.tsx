import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Download,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  RefreshCw,
  Send,
  Server,
  Smartphone,
  Upload,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  fetchAdminSystemConfig,
  testAdminEmail,
  testAdminGeocoding,
  testAdminSms,
  uploadAdminApk,
} from '../services/api';
import type { AdminSystemConfigResponse } from '../types/complaint';

interface AdminSystemConfigPanelProps {
  token: string;
}

const INPUT_CLASS =
  'w-full px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs text-[#172B3A] dark:text-[#F1F5F9] bg-white dark:bg-[#1D2D3D] placeholder:text-[#94A3B8] dark:placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83]';

export function AdminSystemConfigPanel({ token }: AdminSystemConfigPanelProps) {
  const { t } = useTranslation();

  const [config, setConfig] = useState<AdminSystemConfigResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Live diagnostics
  const [geoTesting, setGeoTesting] = useState(false);
  const [geoResult, setGeoResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [testSmsNumber, setTestSmsNumber] = useState('');
  const [smsTesting, setSmsTesting] = useState(false);
  const [smsResult, setSmsResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [testEmailAddress, setTestEmailAddress] = useState('');
  const [emailTesting, setEmailTesting] = useState(false);
  const [emailResult, setEmailResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [apkFile, setApkFile] = useState<File | null>(null);
  const [apkUploading, setApkUploading] = useState(false);
  const [apkUploadResult, setApkUploadResult] = useState<{ ok: boolean; text: string } | null>(null);
  const apkInputRef = useRef<HTMLInputElement | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetchAdminSystemConfig(token);
      setConfig(res);
    } catch (err) {
      setLoadError((err as Error).message || 'Failed to load system configuration.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleTestGeocoding = async () => {
    setGeoTesting(true);
    setGeoResult(null);
    try {
      const res = await testAdminGeocoding(token);
      setGeoResult({ ok: res.success, text: res.detail });
    } catch (err) {
      setGeoResult({ ok: false, text: (err as Error).message || 'Geocoding test failed.' });
    } finally {
      setGeoTesting(false);
    }
  };

  const handleTestSms = async (e: FormEvent) => {
    e.preventDefault();
    setSmsTesting(true);
    setSmsResult(null);
    try {
      const res = await testAdminSms(token, testSmsNumber);
      setSmsResult({
        ok: res.success,
        text: `[${res.status} · ${res.provider}] ${res.detail}`,
      });
    } catch (err) {
      setSmsResult({ ok: false, text: (err as Error).message || 'SMS test failed.' });
    } finally {
      setSmsTesting(false);
    }
  };

  const handleTestEmail = async (e: FormEvent) => {
    e.preventDefault();
    setEmailTesting(true);
    setEmailResult(null);
    try {
      const res = await testAdminEmail(token, testEmailAddress);
      setEmailResult({
        ok: res.success,
        text: `[${res.status} · ${res.provider}] ${res.detail}`,
      });
    } catch (err) {
      setEmailResult({ ok: false, text: (err as Error).message || 'Email test failed.' });
    } finally {
      setEmailTesting(false);
    }
  };

  const handleUploadApk = async (e: FormEvent) => {
    e.preventDefault();
    if (!apkFile) return;
    setApkUploading(true);
    setApkUploadResult(null);
    try {
      const res = await uploadAdminApk(token, apkFile);
      setApkUploadResult({ ok: true, text: res.message });
      setApkFile(null);
      if (apkInputRef.current) apkInputRef.current.value = '';
      await loadConfig();
    } catch (err) {
      setApkUploadResult({ ok: false, text: (err as Error).message || 'APK upload failed.' });
    } finally {
      setApkUploading(false);
    }
  };

  return (
    <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 space-y-6 transition-colors">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#DCE5EC] dark:border-[#283A4B]">
        <div>
          <h2 className="font-display font-bold text-lg text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-2">
            <Server className="w-5 h-5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
            <span>{t('systemConfig.title')}</span>
          </h2>
          <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1">
            {t('systemConfig.subtitle')}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadConfig()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] text-xs font-semibold text-[#173B57] dark:text-[#F1F5F9] cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{t('systemConfig.refreshBtn')}</span>
        </button>
      </div>

      {loadError && (
        <div
          role="alert"
          className="rounded-lg border border-[#D9534F]/40 bg-[#D9534F]/10 px-4 py-3 text-xs text-[#B93D3A] dark:text-[#FCA5A5] flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      )}

      {loading && !config ? (
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#526170] dark:text-[#94A3B8]">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          <span>{t('systemConfig.loading')}</span>
        </div>
      ) : config ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* 1. Google Maps Configuration & Live Test */}
          <div className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                <span>{t('systemConfig.mapsTitle')}</span>
              </h3>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                  config.googleMaps.configured
                    ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                    : 'border-[#E5A12C]/50 bg-[#E5A12C]/12 text-[#9A6700] dark:text-[#FBBF24]'
                }`}
              >
                {config.googleMaps.configured
                  ? t('systemConfig.configured')
                  : t('systemConfig.missingConfig')}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
                <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
                  {t('systemConfig.mapsBrowserKey')}
                </span>
                <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                  {config.googleMaps.browserKeyConfigured ? 'Present' : 'Missing'}
                </span>
              </div>
              <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
                <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
                  {t('systemConfig.mapsServerKey')}
                </span>
                <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                  {config.googleMaps.serverKeyConfigured ? 'Present' : 'Missing'}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleTestGeocoding()}
              disabled={geoTesting}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {geoTesting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{t('systemConfig.testGeocodingBtn')}</span>
            </button>

            {geoResult && (
              <p
                role="status"
                className={`text-xs rounded-lg px-3 py-2 border ${
                  geoResult.ok
                    ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                    : 'border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5]'
                }`}
              >
                {geoResult.text}
              </p>
            )}
          </div>

          {/* 2. Database & Backend / WebSocket Status */}
          <div className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-2">
                <Database className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                <span>{t('systemConfig.databaseBackendTitle')}</span>
              </h3>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                  config.database.connected
                    ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                    : 'border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5]'
                }`}
              >
                {config.database.connected
                  ? t('systemConfig.connected')
                  : t('systemConfig.disconnected')}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
                <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
                  {t('systemConfig.dbEngine')}
                </span>
                <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] truncate block">
                  {config.database.pathLabel}
                </span>
              </div>
              <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
                <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
                  {t('systemConfig.recordsLabel')}
                </span>
                <span className="font-mono font-semibold text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
                  {config.database.complaintCount} / {config.database.userCount} users
                </span>
              </div>
              <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
                <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
                  {t('systemConfig.wsClientsLabel')}
                </span>
                <span className="font-mono font-semibold text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
                  {config.backend.websocket.authedAdminClients}A · {config.backend.websocket.citizenClients}C
                </span>
              </div>
            </div>

            <div className="text-[11px] text-[#526170] dark:text-[#94A3B8] space-y-1">
              <p>
                Node {config.backend.nodeVersion} · {config.backend.environment} ·{' '}
                Permissions-Policy: <code className="font-mono">{config.backend.permissionsPolicy}</code>
              </p>
              <p>
                HTTPS Context: {config.backend.httpsRequestDetected ? 'HTTPS' : 'Local HTTP proxy'} ·{' '}
                Uptime: {config.backend.uptimeSeconds}s
              </p>
            </div>
          </div>

          {/* 3. SMS Gateway Configuration & Live Test */}
          <div className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                <span>{t('systemConfig.smsTitle')}</span>
              </h3>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                  config.sms.configured
                    ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                    : 'border-[#E5A12C]/50 bg-[#E5A12C]/12 text-[#9A6700] dark:text-[#FBBF24]'
                }`}
              >
                {config.sms.configured
                  ? `${config.sms.provider} · ${t('systemConfig.configured')}`
                  : t('systemConfig.missingConfig')}
              </span>
            </div>

            <p className="text-[11px] text-[#526170] dark:text-[#94A3B8]">
              {t('systemConfig.requiredEnvLabel')}: {config.sms.requiredEnvVars.join(' | ')}
            </p>

            <form onSubmit={handleTestSms} className="flex flex-col sm:flex-row gap-2">
              <input
                type="tel"
                value={testSmsNumber}
                onChange={(e) => setTestSmsNumber(e.target.value)}
                placeholder={t('systemConfig.testSmsPlaceholder')}
                className={INPUT_CLASS}
              />
              <button
                type="submit"
                disabled={smsTesting || !testSmsNumber.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] text-white text-xs font-semibold shrink-0 cursor-pointer disabled:opacity-60"
              >
                {smsTesting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{t('systemConfig.sendTestSmsBtn')}</span>
              </button>
            </form>

            {smsResult && (
              <p
                role="status"
                className={`text-xs rounded-lg px-3 py-2 border ${
                  smsResult.ok
                    ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                    : 'border-[#E5A12C]/50 bg-[#E5A12C]/10 text-[#9A6700] dark:text-[#FDE68A]'
                }`}
              >
                {smsResult.text}
              </p>
            )}
          </div>

          {/* 4. Email Gateway Configuration & Live Test */}
          <div className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                <span>{t('systemConfig.emailTitle')}</span>
              </h3>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                  config.email.configured
                    ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                    : 'border-[#E5A12C]/50 bg-[#E5A12C]/12 text-[#9A6700] dark:text-[#FBBF24]'
                }`}
              >
                {config.email.configured
                  ? `${config.email.provider} · ${t('systemConfig.configured')}`
                  : t('systemConfig.missingConfig')}
              </span>
            </div>

            <p className="text-[11px] text-[#526170] dark:text-[#94A3B8]">
              {config.email.smtpHost
                ? `SMTP Host: ${config.email.smtpHost}:${config.email.smtpPort || 587}`
                : `${t('systemConfig.requiredEnvLabel')}: ${config.email.requiredEnvVars.join(' | ')}`}
            </p>

            <form onSubmit={handleTestEmail} className="flex flex-col sm:flex-row gap-2">
              <input
                type="email"
                value={testEmailAddress}
                onChange={(e) => setTestEmailAddress(e.target.value)}
                placeholder={t('systemConfig.testEmailPlaceholder')}
                className={INPUT_CLASS}
              />
              <button
                type="submit"
                disabled={emailTesting || !testEmailAddress.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] text-white text-xs font-semibold shrink-0 cursor-pointer disabled:opacity-60"
              >
                {emailTesting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{t('systemConfig.sendTestEmailBtn')}</span>
              </button>
            </form>

            {emailResult && (
              <p
                role="status"
                className={`text-xs rounded-lg px-3 py-2 border ${
                  emailResult.ok
                    ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                    : 'border-[#E5A12C]/50 bg-[#E5A12C]/10 text-[#9A6700] dark:text-[#FDE68A]'
                }`}
              >
                {emailResult.text}
              </p>
            )}
          </div>

          {/* 5. Official Android APK Packaging & Distribution */}
          <div className="lg:col-span-2 rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                  <span>{t('systemConfig.androidApkTitle')}</span>
                </h3>
                <p className="text-[11px] text-[#526170] dark:text-[#94A3B8] mt-0.5">
                  App ID: <code className="font-mono">{config.androidApk.appId}</code> · Version:{' '}
                  <code className="font-mono">{config.androidApk.version}</code>
                  {config.androidApk.fileSizeBytes
                    ? ` · ${(config.androidApk.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB`
                    : ''}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                    config.androidApk.available
                      ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                      : 'border-[#E5A12C]/50 bg-[#E5A12C]/12 text-[#9A6700] dark:text-[#FBBF24]'
                  }`}
                >
                  {config.androidApk.available
                    ? `${t('systemConfig.apkAvailable')} (${config.androidApk.source})`
                    : t('systemConfig.apkNotUploaded')}
                </span>

                {config.androidApk.available && config.androidApk.downloadUrl && (
                  <a
                    href={config.androidApk.downloadUrl}
                    download="gram-seva.apk"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#168C83] hover:bg-[#173B57] text-white text-xs font-semibold"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('systemConfig.downloadApkBtn')}</span>
                  </a>
                )}
              </div>
            </div>

            <form
              onSubmit={handleUploadApk}
              className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-1"
            >
              <input
                ref={apkInputRef}
                type="file"
                accept=".apk,application/vnd.android.package-archive"
                onChange={(e) => setApkFile(e.target.files?.[0] || null)}
                className="text-xs text-[#526170] dark:text-[#CBD5E1] file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-[#DCE5EC] dark:file:border-[#283A4B] file:bg-white dark:file:bg-[#162330] file:text-xs file:font-semibold file:text-[#173B57] dark:file:text-[#F1F5F9]"
              />
              <button
                type="submit"
                disabled={apkUploading || !apkFile}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] text-white text-xs font-semibold shrink-0 cursor-pointer disabled:opacity-50"
              >
                {apkUploading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{t('systemConfig.uploadApkBtn')}</span>
              </button>
            </form>

            {apkUploadResult && (
              <p
                role="status"
                className={`text-xs rounded-lg px-3 py-2 border ${
                  apkUploadResult.ok
                    ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                    : 'border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5]'
                }`}
              >
                {apkUploadResult.text}
              </p>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
