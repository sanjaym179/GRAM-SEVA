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
  source: 'local' | 'external' | 'none';
  downloadUrl: string | null;
  fileSizeBytes: number | null;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let sharedStatus: InstallStatus = 'idle';
const subscribers = new Set<() => void>();

function notifySubscribers() {
  subscribers.forEach((callback) => callback());
}

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function isAndroidDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return /android/i.test(window.navigator.userAgent);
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
  idleLabel = 'Install Mobile App',
  className = '',
  showFeedback = true,
  onStatusChange,
}: InstallPWAButtonProps) {
  const [, setVersion] = useState(0);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [modalState, setModalState] = useState<
    | null
    | { type: 'non-android' }
    | { type: 'apk-success'; fileSizeBytes: number | null }
    | { type: 'apk-missing' }
  >(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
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

    return () => {
      subscribers.delete(sync);
    };
  }, [onStatusChange]);

  const isBusy = sharedStatus === 'downloading' || sharedStatus === 'installing';
  const isInstalled = sharedStatus === 'installed';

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

    if (!isAndroidDevice()) {
      setModalState({ type: 'non-android' });
      setFeedback({
        type: 'info',
        text: 'Gram Seva mobile application is currently available for Android devices.',
      });
      return;
    }

    sharedStatus = 'downloading';
    setDownloadProgress(null);
    notifySubscribers();

    try {
      const statusRes = await fetch('/api/app/apk-status');
      const apkStatus = (await statusRes.json()) as ApkStatusResponse;

      if (!apkStatus.available || !apkStatus.downloadUrl) {
        sharedStatus = 'idle';
        notifySubscribers();
        setModalState({ type: 'apk-missing' });
        return;
      }

      if (apkStatus.source === 'local') {
        const fileRes = await fetch(apkStatus.downloadUrl);
        if (!fileRes.ok) {
          throw new Error('Failed to fetch APK file.');
        }

        const total = Number(fileRes.headers.get('Content-Length') || apkStatus.fileSizeBytes || 0);
        if (fileRes.body && total > 0) {
          const reader = fileRes.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.length;
              setDownloadProgress(Math.min(100, Math.round((received / total) * 100)));
            }
          }

          const blob = new Blob(chunks as BlobPart[], {
            type: 'application/vnd.android.package-archive',
          });
          const objectUrl = URL.createObjectURL(blob);
          triggerFileDownload(objectUrl);
          setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
        } else {
          triggerFileDownload(apkStatus.downloadUrl);
        }
      } else {
        triggerFileDownload(apkStatus.downloadUrl);
      }

      sharedStatus = 'idle';
      setDownloadProgress(null);
      notifySubscribers();
      setFeedback({
        type: 'success',
        text: 'Gram Seva APK download started successfully!',
      });
      setModalState({ type: 'apk-success', fileSizeBytes: apkStatus.fileSizeBytes });
    } catch {
      sharedStatus = 'idle';
      setDownloadProgress(null);
      notifySubscribers();
      setFeedback({
        type: 'error',
        text: 'Unable to download the Gram Seva APK right now. Please try again.',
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
          text: 'Gram Seva installed on your device!',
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
        ? `Downloading (${downloadProgress}%)...`
        : 'Preparing APK...'
      : sharedStatus === 'installing'
        ? 'Installing...'
        : isInstalled
          ? 'App Installed'
          : idleLabel;

  const variantClasses =
    variant === 'hero'
      ? `inline-flex items-center gap-2 px-5 py-3 rounded-lg border text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          isInstalled
            ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50]'
            : 'border-[#168C83] bg-white hover:bg-[#168C83] text-[#168C83] hover:text-white'
        }`
      : variant === 'mobile'
        ? `mt-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
            isInstalled
              ? 'bg-[#269B65]/15 text-[#1D7D50] border border-[#269B65]/30'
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
                : 'bg-[#173B57] hover:bg-[#168C83] text-white'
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
        </button>

        {showFeedback && feedback && (
          <p
            role="status"
            className={`mt-2 text-xs font-medium ${
              variant === 'footer'
                ? 'text-white/90'
                : feedback.type === 'error'
                  ? 'text-[#B93D3A]'
                  : feedback.type === 'success'
                    ? 'text-[#1D7D50]'
                    : 'text-[#173B57]'
            }`}
          >
            {feedback.text}
          </p>
        )}
      </div>

      {modalState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B3A]/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="apk-modal-title"
        >
          <div className="w-full max-w-md rounded-xl bg-white border border-[#DCE5EC] p-6 text-[#172B3A]">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#DCE5EC]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#173B57] text-white flex items-center justify-center shrink-0">
                  {modalState.type === 'apk-success' ? (
                    <CheckCircle2 className="w-5 h-5 text-[#269B65]" aria-hidden="true" />
                  ) : modalState.type === 'apk-missing' ? (
                    <AlertCircle className="w-5 h-5 text-[#F4A340]" aria-hidden="true" />
                  ) : (
                    <Smartphone className="w-5 h-5 text-[#F4A340]" aria-hidden="true" />
                  )}
                </div>
                <h3 id="apk-modal-title" className="font-display font-bold text-lg">
                  {modalState.type === 'apk-success'
                    ? 'Gram Seva APK Download Started'
                    : modalState.type === 'apk-missing'
                      ? 'Android APK Package Not Uploaded'
                      : 'Android Mobile App'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModalState(null)}
                aria-label="Close dialog"
                className="w-8 h-8 rounded-lg border border-[#DCE5EC] flex items-center justify-center text-[#526170] hover:text-[#172B3A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalState.type === 'non-android' && (
              <div className="mt-4 space-y-4">
                <p className="text-sm text-[#172B3A] font-medium">
                  Gram Seva mobile application is currently available for Android devices.
                </p>
                <p className="text-xs text-[#526170] leading-relaxed">
                  Open this website on an Android phone or tablet to download the official <code className="font-mono text-[#173B57]">gram-seva.apk</code> installer.
                </p>
                {deferredPrompt && (
                  <button
                    type="button"
                    onClick={handlePwaFallback}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-[#168C83] text-[#168C83] hover:bg-[#168C83] hover:text-white py-2 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" aria-hidden="true" />
                    <span>Install Web App on This Device</span>
                  </button>
                )}
              </div>
            )}

            {modalState.type === 'apk-success' && (
              <div className="mt-4 space-y-4">
                <div className="rounded-lg bg-[#269B65]/10 border border-[#269B65]/30 p-3.5 text-sm font-semibold text-[#1D7D50]">
                  Gram Seva APK download started successfully!
                </div>
                <p className="text-sm text-[#172B3A] leading-relaxed">
                  Once downloaded, open the APK file and tap Install to install Gram Seva on your Android device.
                </p>
                <div className="rounded-lg bg-[#F4F7FA] border border-[#DCE5EC] p-3.5 text-xs text-[#526170] space-y-1.5">
                  <p className="font-semibold text-[#172B3A] flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-[#F4A340] shrink-0" aria-hidden="true" />
                    <span>If Android prompts for permission:</span>
                  </p>
                  <ol className="list-decimal list-inside space-y-1">
                    <li>Tap <strong>Settings</strong> on the security prompt.</li>
                    <li>Enable <strong>Allow from this source</strong> (Install unknown apps) for your browser.</li>
                    <li>Return and tap <strong>Install</strong> on the Android confirmation screen.</li>
                  </ol>
                </div>
              </div>
            )}

            {modalState.type === 'apk-missing' && (
              <div className="mt-4 space-y-3">
                <p className="text-sm text-[#172B3A]">
                  The official signed <code className="font-mono text-[#173B57]">gram-seva.apk</code> file has not been added to the server yet.
                </p>
                <p className="text-xs text-[#526170] leading-relaxed">
                  To enable one-tap APK downloads, generate your signed APK (for example via PWABuilder using this app&apos;s URL) and either place it at <code className="font-mono">downloads/gram-seva.apk</code> or set <code className="font-mono">ANDROID_APK_URL</code> in Secrets.
                </p>
                {deferredPrompt && (
                  <button
                    type="button"
                    onClick={handlePwaFallback}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#168C83] hover:bg-[#173B57] text-white py-2.5 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" aria-hidden="true" />
                    <span>Install Gram Seva via Browser Instead</span>
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setModalState(null)}
              className="mt-5 w-full rounded-lg bg-[#173B57] hover:bg-[#168C83] py-2.5 text-xs font-semibold text-white transition-colors cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}
