import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  ShieldAlert,
  Smartphone,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

export type InstallStatus = 'idle' | 'downloading' | 'installing' | 'installed';

export interface InstallPWAButtonProps {
  variant?: 'default' | 'hero' | 'footer' | 'mobile';
  idleLabel?: string;
  className?: string;
  showFeedback?: boolean;
  onStatusChange?: (status: InstallStatus) => void;
}

interface ApkStatusResponse {
  available: boolean;
  verified?: boolean;
  source: 'local' | 'external' | 'none';
  downloadUrl: string | null;
  fileSizeBytes: number | null;
  fileSizeFormatted?: string | null;
  packageName?: string;
  versionName?: string;
  verificationError?: string | null;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let sharedStatus: InstallStatus = 'idle';
let cachedApkStatus: ApkStatusResponse | null = null;
let apkStatusPromise: Promise<ApkStatusResponse | null> | null = null;
const subscribers = new Set<() => void>();

function notifySubscribers() {
  subscribers.forEach((callback) => callback());
}

function fetchVerifiedApkStatus(): Promise<ApkStatusResponse | null> {
  if (apkStatusPromise) return apkStatusPromise;
  apkStatusPromise = fetch('/api/app/apk-status')
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as ApkStatusResponse;
      cachedApkStatus = data;
      notifySubscribers();
      return data;
    })
    .catch(() => null)
    .finally(() => {
      apkStatusPromise = null;
    });
  return apkStatusPromise;
}

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

if (typeof window !== 'undefined') {
  if (isRunningStandalone()) {
    sharedStatus = 'installed';
  }

  window.addEventListener('beforeinstallprompt', (event: Event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notifySubscribers();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    sharedStatus = 'installed';
    notifySubscribers();
  });
}

export function InstallPWAButton({
  variant = 'default',
  idleLabel,
  className = '',
  showFeedback = true,
  onStatusChange,
}: InstallPWAButtonProps) {
  const { t } = useTranslation();
  const [, setVersion] = useState(0);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [modalState, setModalState] = useState<
    | null
    | { type: 'non-android' }
    | {
        type: 'apk-success';
        fileSizeBytes: number | null;
        fileSizeFormatted?: string | null;
        versionName?: string;
      }
    | { type: 'apk-missing'; verificationError?: string | null }
  >(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'info' | 'error';
    key: string;
  } | null>(null);

  useEffect(() => {
    const sync = () => {
      setVersion((v) => v + 1);
      onStatusChange?.(sharedStatus);
    };
    subscribers.add(sync);

    if (isRunningStandalone() && sharedStatus !== 'installed') {
      sharedStatus = 'installed';
      sync();
    }

    if (!cachedApkStatus) {
      void fetchVerifiedApkStatus();
    }

    return () => {
      subscribers.delete(sync);
    };
  }, [onStatusChange]);

  const isBusy = sharedStatus === 'downloading' || sharedStatus === 'installing';
  const isInstalled = sharedStatus === 'installed';
  const isApkVerified = Boolean(cachedApkStatus?.available && cachedApkStatus?.verified !== false && cachedApkStatus?.downloadUrl);

  const triggerFileDownload = (href: string) => {
    const link = document.createElement('a');
    link.href = href;
    link.download = 'gram-seva.apk';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleInstallClick = async () => {
    setFeedback(null);
    sharedStatus = 'downloading';
    setDownloadProgress(null);
    notifySubscribers();

    try {
      const apkStatus = await fetchVerifiedApkStatus();
      if (!apkStatus) {
        throw new Error('Failed to check APK status.');
      }

      if (!apkStatus.available || apkStatus.verified === false || !apkStatus.downloadUrl) {
        sharedStatus = 'idle';
        notifySubscribers();
        setModalState({ type: 'apk-missing', verificationError: apkStatus.verificationError });
        return;
      }

      triggerFileDownload(apkStatus.downloadUrl);

      sharedStatus = 'idle';
      setDownloadProgress(null);
      notifySubscribers();
      setFeedback({
        type: 'success',
        key: 'pwa.apkDownloadStarted',
      });
      setModalState({
        type: 'apk-success',
        fileSizeBytes: apkStatus.fileSizeBytes,
        fileSizeFormatted: apkStatus.fileSizeFormatted,
        versionName: apkStatus.versionName,
      });
    } catch {
      sharedStatus = 'idle';
      setDownloadProgress(null);
      notifySubscribers();
      setFeedback({
        type: 'error',
        key: 'pwa.apkDownloadError',
      });
    }
  };

  const handlePwaFallback = async () => {
    if (!deferredPrompt) return;
    try {
      sharedStatus = 'installing';
      notifySubscribers();
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        deferredPrompt = null;
        sharedStatus = 'installed';
        setModalState(null);
        setFeedback({
          type: 'success',
          key: 'pwa.appInstalled',
        });
      } else {
        sharedStatus = 'idle';
      }
      notifySubscribers();
    } catch {
      sharedStatus = 'idle';
      notifySubscribers();
    }
  };

  const buttonText =
    sharedStatus === 'downloading'
      ? downloadProgress !== null
        ? t('pwa.downloadingPct', { pct: downloadProgress })
        : t('pwa.preparingApk')
      : sharedStatus === 'installing'
        ? t('pwa.installing')
        : isInstalled
          ? t('pwa.appInstalled')
          : idleLabel || t('pwa.installMobileApp');

  const variantClasses =
    variant === 'hero'
      ? `inline-flex items-center gap-2 px-5 py-3 rounded-lg border text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          isInstalled
            ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
            : 'border-[#168C83] dark:border-[#2DD4BF] bg-white dark:bg-[#1D2D3D] hover:bg-[#168C83] dark:hover:bg-[#168C83] text-[#168C83] dark:text-[#2DD4BF] hover:text-white dark:hover:text-white'
        }`
      : variant === 'mobile'
        ? `mt-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
            isInstalled
              ? 'bg-[#269B65]/15 text-[#1D7D50] dark:text-[#34D399] border border-[#269B65]/30'
              : 'bg-[#F4A340] hover:bg-[#E5A12C] text-[#172B3A]'
          }`
        : variant === 'footer'
          ? `mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              isInstalled
                ? 'bg-[#269B65] text-white'
                : 'bg-[#168C83] hover:bg-[#F4A340] hover:text-[#172B3A] text-white'
            }`
          : `inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              isInstalled
                ? 'bg-[#269B65] text-white'
                : 'bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] text-white'
            }`;

  const renderIcon = () => {
    if (isBusy) {
      return <Loader2 className="w-4 h-4 shrink-0 animate-spin" aria-hidden="true" />;
    }
    if (isInstalled) {
      return <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />;
    }
    return <Download className="w-4 h-4 shrink-0" aria-hidden="true" />;
  };

  return (
    <>
      <div className={variant === 'hero' ? 'inline-flex flex-col items-start' : undefined}>
        <button
          type="button"
          onClick={handleInstallClick}
          disabled={isBusy}
          aria-live="polite"
          className={`${variantClasses} ${className}`.trim()}
        >
          {renderIcon()}
          <span>{buttonText}</span>
          {!isBusy && !isInstalled && isApkVerified && cachedApkStatus?.versionName && (
            <span className="ml-1 text-[11px] font-mono opacity-85">
              v{cachedApkStatus.versionName}
              {cachedApkStatus.fileSizeFormatted ? ` · ${cachedApkStatus.fileSizeFormatted}` : ''}
            </span>
          )}
        </button>

        {showFeedback && feedback && (
          <p
            role="status"
            className={`mt-2 text-xs font-medium ${
              variant === 'footer'
                ? 'text-white/90'
                : feedback.type === 'error'
                  ? 'text-[#B93D3A] dark:text-[#F87171]'
                  : feedback.type === 'success'
                    ? 'text-[#1D7D50] dark:text-[#34D399]'
                    : 'text-[#173B57] dark:text-[#CBD5E1]'
            }`}
          >
            {t(feedback.key)}
          </p>
        )}
      </div>

      {modalState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B3A]/60 dark:bg-black/70 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="apk-modal-title"
        >
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] p-6 text-[#172B3A] dark:text-[#F1F5F9]">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#DCE5EC] dark:border-[#283A4B]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#173B57] dark:bg-[#1D2D3D] text-white flex items-center justify-center shrink-0">
                  {modalState.type === 'apk-success' ? (
                    <CheckCircle2 className="w-5 h-5 text-[#269B65]" aria-hidden="true" />
                  ) : modalState.type === 'apk-missing' ? (
                    <AlertCircle className="w-5 h-5 text-[#F4A340]" aria-hidden="true" />
                  ) : (
                    <Smartphone className="w-5 h-5 text-[#F4A340]" aria-hidden="true" />
                  )}
                </div>
                <h3 id="apk-modal-title" className="font-display font-bold text-lg text-[#172B3A] dark:text-[#F1F5F9]">
                  {modalState.type === 'apk-success'
                    ? t('pwa.apkSuccessTitle')
                    : modalState.type === 'apk-missing'
                      ? t('pwa.apkMissingTitle')
                      : t('pwa.androidAppTitle')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModalState(null)}
                aria-label={t('pwa.close')}
                className="w-8 h-8 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] flex items-center justify-center text-[#526170] dark:text-[#94A3B8] hover:text-[#172B3A] dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalState.type === 'non-android' && (
              <div className="mt-4 space-y-4">
                <p className="text-sm text-[#172B3A] dark:text-[#F1F5F9] font-medium">
                  {t('pwa.nonAndroidMsg')}
                </p>
                <p className="text-xs text-[#526170] dark:text-[#CBD5E1] leading-relaxed">
                  {t('pwa.nonAndroidDesc')}
                </p>
                {deferredPrompt && (
                  <button
                    type="button"
                    onClick={handlePwaFallback}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-[#168C83] text-[#168C83] dark:text-[#2DD4BF] hover:bg-[#168C83] hover:text-white py-2 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" aria-hidden="true" />
                    <span>{t('pwa.installWebApp')}</span>
                  </button>
                )}
              </div>
            )}

            {modalState.type === 'apk-success' && (
              <div className="mt-4 space-y-4">
                <div className="rounded-lg bg-[#269B65]/10 border border-[#269B65]/30 p-3.5 text-sm font-semibold text-[#1D7D50] dark:text-[#34D399]">
                  {t('pwa.apkDownloadStarted')}
                  {(modalState.versionName || modalState.fileSizeFormatted) && (
                    <span className="block mt-1 text-xs font-mono font-normal opacity-90">
                      {modalState.versionName ? `Version ${modalState.versionName}` : ''}
                      {modalState.versionName && modalState.fileSizeFormatted ? ' · ' : ''}
                      {modalState.fileSizeFormatted ? `Size ${modalState.fileSizeFormatted}` : ''}
                    </span>
                  )}
                </div>
                <p className="text-sm text-[#172B3A] dark:text-[#CBD5E1] leading-relaxed">
                  {t('pwa.apkInstruction')}
                </p>
                <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] p-3.5 text-xs text-[#526170] dark:text-[#CBD5E1] space-y-1.5">
                  <p className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-[#F4A340] shrink-0" aria-hidden="true" />
                    <span>{t('pwa.unknownAppsTitle')}</span>
                  </p>
                  <ol className="list-decimal list-inside space-y-1">
                    <li>{t('pwa.unknownAppsStep1')}</li>
                    <li>{t('pwa.unknownAppsStep2')}</li>
                    <li>{t('pwa.unknownAppsStep3')}</li>
                  </ol>
                </div>
              </div>
            )}

            {modalState.type === 'apk-missing' && (
              <div className="mt-4 space-y-3">
                <p className="text-sm text-[#172B3A] dark:text-[#F1F5F9]">
                  {t('pwa.apkMissingDesc1')}
                </p>
                <p className="text-xs text-[#526170] dark:text-[#CBD5E1] leading-relaxed">
                  {t('pwa.apkMissingDesc2')}
                </p>
                {modalState.verificationError && (
                  <p className="rounded-lg border border-[#D9534F]/30 bg-[#FEF2F2] dark:bg-[#2A161B] px-3 py-2 text-xs text-[#B93D3A] dark:text-[#FCA5A5]">
                    {modalState.verificationError}
                  </p>
                )}
                {deferredPrompt && (
                  <button
                    type="button"
                    onClick={handlePwaFallback}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#168C83] hover:bg-[#173B57] text-white py-2.5 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" aria-hidden="true" />
                    <span>{t('pwa.installBrowserFallback')}</span>
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setModalState(null)}
              className="mt-5 w-full rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#1D2D3D] dark:hover:bg-[#168C83] py-2.5 text-xs font-semibold text-white transition-colors cursor-pointer"
            >
              {t('pwa.close')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
