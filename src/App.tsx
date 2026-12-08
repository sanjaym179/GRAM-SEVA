import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { APILoadingStatus, APIProvider, useApiLoadingStatus } from '@vis.gl/react-google-maps';
import { AlertTriangle, X } from 'lucide-react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import {
  GoogleMapsStateContext,
  type GoogleMapsRuntimeStatus,
} from './components/GoogleMapsControls';
import { AuthProvider } from './context/AuthContext';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { ThemeProvider } from './context/ThemeContext';
import { MainLayout } from './layouts/MainLayout';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { FileComplaintPage } from './pages/FileComplaintPage';
import { HomePage } from './pages/HomePage';
import { TrackComplaintPage } from './pages/TrackComplaintPage';
import { fetchClientMapsConfig, GOOGLE_MAPS_API_KEY } from './services/api';

function GoogleMapsStatusBridge({
  apiKey,
  authErrorReason,
  loadFailed,
  quotaExceeded,
  onRetry,
  children,
}: {
  apiKey: string;
  authErrorReason: string | null;
  loadFailed: boolean;
  quotaExceeded: boolean;
  onRetry: () => void;
  children: ReactNode;
}) {
  const sdkStatus = useApiLoadingStatus();

  let status: GoogleMapsRuntimeStatus = 'loading';
  let errorReason: string | null = null;

  if (authErrorReason || sdkStatus === APILoadingStatus.AUTH_FAILURE) {
    status = 'auth_failure';
    errorReason = authErrorReason || 'AUTH_FAILURE';
  } else if (loadFailed || sdkStatus === APILoadingStatus.FAILED) {
    status = 'load_failed';
    errorReason = 'SCRIPT_LOAD_FAILED';
  } else if (quotaExceeded) {
    status = 'quota_exceeded';
    errorReason = 'QUOTA_EXCEEDED';
  } else if (sdkStatus === APILoadingStatus.LOADED) {
    status = 'ready';
  } else {
    status = 'loading';
  }

  return (
    <GoogleMapsStateContext.Provider
      value={{
        apiKey,
        status,
        errorReason,
        retry: onRetry,
      }}
    >
      {children}
    </GoogleMapsStateContext.Provider>
  );
}

function AppRoutes() {
  const { language } = useLanguage();
  const [apiKey, setApiKey] = useState<string>(GOOGLE_MAPS_API_KEY);
  const [resolvingKey, setResolvingKey] = useState<boolean>(!GOOGLE_MAPS_API_KEY);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [authErrorReason, setAuthErrorReason] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [providerAttempt, setProviderAttempt] = useState(0);

  useEffect(() => {
    const handleQuotaExceeded = () => setQuotaExceeded(true);
    const handleAuthError = (evt: Event) => {
      const detail = (evt as CustomEvent<{ reason?: string }>).detail;
      setAuthErrorReason(detail?.reason || 'AUTH_FAILURE');
    };
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    window.addEventListener('gmp-auth-error', handleAuthError);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
      window.removeEventListener('gmp-auth-error', handleAuthError);
    };
  }, []);

  useEffect(() => {
    if (GOOGLE_MAPS_API_KEY) {
      setApiKey(GOOGLE_MAPS_API_KEY);
      setResolvingKey(false);
      return;
    }

    let cancelled = false;
    setResolvingKey(true);
    void fetchClientMapsConfig().then((cfg) => {
      if (cancelled) return;
      if (cfg.apiKey) {
        setApiKey(cfg.apiKey);
      }
      setResolvingKey(false);
    });
    return () => {
      cancelled = true;
    };
  }, [providerAttempt]);

  const handleRetryMaps = useCallback(() => {
    setAuthErrorReason(null);
    setQuotaExceeded(false);
    setLoadFailed(false);
    setProviderAttempt((n) => n + 1);
  }, []);

  const topBannerMessage = quotaExceeded
    ? 'Google Maps daily quota exceeded or key billing limit reached.'
    : authErrorReason
      ? `Google Maps authentication/domain error (${authErrorReason}). Ensure this domain (${typeof window !== 'undefined' ? window.location.origin : ''}) is authorized in Google Cloud Console.`
      : loadFailed
        ? 'Google Maps JavaScript API failed to load. Check network connectivity and try again.'
        : null;

  const routerContent = (
    <>
      {topBannerMessage && (
        <div
          role="alert"
          className="sticky top-0 z-50 bg-[#D9534F] text-white px-4 py-2.5 text-xs sm:text-sm flex items-center justify-between gap-3 shadow-md"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {topBannerMessage}{' '}
              <a
                href="https://docs.cloud.google.com/api-keys/docs/add-restrictions-api-keys?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold hover:text-white/90"
              >
                API key restriction guide →
              </a>
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setQuotaExceeded(false);
              setAuthErrorReason(null);
              setLoadFailed(false);
            }}
            aria-label="Dismiss alert"
            className="p-1 rounded hover:bg-white/15 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
      <BrowserRouter>
        <Routes>
          <Route element={<MainLayout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/file-complaint" element={<FileComplaintPage />} />
            <Route path="/track" element={<TrackComplaintPage />} />
            <Route path="/admin" element={<AdminDashboardPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </>
  );

  if (!apiKey) {
    return (
      <GoogleMapsStateContext.Provider
        value={{
          apiKey: '',
          status: resolvingKey ? 'resolving_key' : 'missing_key',
          errorReason: resolvingKey ? null : 'MISSING_VITE_GOOGLE_MAPS_API_KEY',
          retry: handleRetryMaps,
        }}
      >
        {routerContent}
      </GoogleMapsStateContext.Provider>
    );
  }

  return (
    <APIProvider
      key={providerAttempt}
      apiKey={apiKey}
      language={language}
      region="IN"
      libraries={['marker', 'places']}
      onError={(err) => {
        console.error('Google Maps APIProvider error:', err);
        setLoadFailed(true);
      }}
    >
      <GoogleMapsStatusBridge
        apiKey={apiKey}
        authErrorReason={authErrorReason}
        loadFailed={loadFailed}
        quotaExceeded={quotaExceeded}
        onRetry={handleRetryMaps}
      >
        {routerContent}
      </GoogleMapsStatusBridge>
    </APIProvider>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
}
