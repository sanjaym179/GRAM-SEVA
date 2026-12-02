import { useCallback, useEffect, useRef, useState } from 'react';
import { AdvancedMarker, Map as GoogleMap, Pin } from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Crosshair,
  ExternalLink,
  Loader2,
  MapPin,
  Navigation,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Share2,
  Square,
  WifiOff,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '../context/LanguageContext';
import {
  buildCoordinatesText,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsViewUrl,
  GOOGLE_MAPS_API_KEY,
  logGpsPermissionEvent,
  updateCitizenLiveLocation,
} from '../services/api';
import type { ComplaintSummary, TrackingStatus } from '../types/complaint';
import {
  classifyGeolocationError,
  HIGH_ACCURACY_GEO_OPTIONS,
  haversineMeters,
  inspectGeolocationCapability,
  isEmbeddedIframe,
  isGeolocationBlockedByPolicy,
  logGpsDiagnostic,
} from '../utils/geolocation';
import {
  MapCameraSync,
  MapCircleOverlay,
  MapOverlayControls,
  MapTypeSelector,
  type GoogleMapTypeId,
} from './GoogleMapsControls';

const PENDING_OFFLINE_KEY = 'gramseva_pending_live_gps';
const LIVE_MAP_ID = 'citizen-live-tracking-map';

interface PendingOfflineSync {
  complaintId: string;
  trackingEnabled: boolean;
  trackingStatus: TrackingStatus;
  consentGranted: boolean;
  sessionDurationMinutes: number;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  timestamp: string;
  contactVerify?: string;
}

interface CitizenLiveTrackingCardProps {
  complaint: ComplaintSummary;
  citizenToken?: string | null;
  onComplaintSynced: () => Promise<void> | void;
}

type LiveGpsStatus =
  | 'idle'
  | 'detecting'
  | 'active'
  | 'paused'
  | 'stopped'
  | 'denied'
  | 'policy_blocked'
  | 'insecure'
  | 'unsupported'
  | 'timeout'
  | 'unavailable';

export function CitizenLiveTrackingCard({
  complaint,
  citizenToken,
  onComplaintSynced,
}: CitizenLiveTrackingCardProps) {
  const { t } = useTranslation();
  const { formatDate } = useLanguage();

  const initialStatus: TrackingStatus =
    complaint.trackingStatus === 'ACTIVE' || complaint.trackingEnabled
      ? 'ACTIVE'
      : complaint.trackingStatus === 'PAUSED'
        ? 'PAUSED'
        : complaint.trackingStatus === 'EXPIRED'
          ? 'EXPIRED'
          : 'STOPPED';

  const [trackingState, setTrackingState] = useState<TrackingStatus>(initialStatus);
  const [consentChecked, setConsentChecked] = useState(
    complaint.consentStatus !== 'REVOKED'
  );
  const [sessionDurationMinutes, setSessionDurationMinutes] = useState(120);
  const [expiresAt, setExpiresAt] = useState<string | null>(
    complaint.trackingExpiresAt ?? null
  );
  const [contactVerify, setContactVerify] = useState('');
  const [liveCoords, setLiveCoords] = useState<{
    lat: number;
    lng: number;
    acc: number | null;
    ts: string;
  } | null>(
    (complaint.trackingEnabled || complaint.trackingStatus === 'ACTIVE' || complaint.trackingStatus === 'PAUSED') &&
      complaint.liveLatitude !== null &&
      complaint.liveLatitude !== undefined &&
      complaint.liveLongitude !== null &&
      complaint.liveLongitude !== undefined
      ? {
          lat: complaint.liveLatitude,
          lng: complaint.liveLongitude,
          acc: complaint.liveAccuracy ?? null,
          ts: complaint.lastLocationUpdatedAt || complaint.updatedAt,
        }
      : null
  );
  const [gpsStatus, setGpsStatus] = useState<LiveGpsStatus>(
    initialStatus === 'ACTIVE'
      ? 'active'
      : initialStatus === 'PAUSED'
        ? 'paused'
        : 'idle'
  );
  const [syncError, setSyncError] = useState<string | null>(null);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [mapType, setMapType] = useState<GoogleMapTypeId>('roadmap');
  const [cameraFocus, setCameraFocus] = useState<{ lat: number; lng: number } | null>(null);
  const [coordsCopied, setCoordsCopied] = useState(false);
  const [sharedFeedback, setSharedFeedback] = useState(false);

  const watchIdRef = useRef<number | null>(null);
  const contactVerifyRef = useRef(contactVerify);
  contactVerifyRef.current = contactVerify;
  const trackingStateRef = useRef(trackingState);
  trackingStateRef.current = trackingState;
  const lastBackendSyncRef = useRef<{ lat: number; lng: number; timeMs: number } | null>(null);

  useEffect(() => {
    void inspectGeolocationCapability().then((cap) => {
      if (cap === 'policy_blocked' || cap === 'insecure') {
        setGpsStatus(cap);
      }
    });
  }, []);

  useEffect(() => {
    if (
      (complaint.trackingEnabled || complaint.trackingStatus === 'ACTIVE' || complaint.trackingStatus === 'PAUSED') &&
      complaint.liveLatitude !== null &&
      complaint.liveLatitude !== undefined &&
      complaint.liveLongitude !== null &&
      complaint.liveLongitude !== undefined
    ) {
      setLiveCoords({
        lat: complaint.liveLatitude,
        lng: complaint.liveLongitude,
        acc: complaint.liveAccuracy ?? null,
        ts: complaint.lastLocationUpdatedAt || complaint.updatedAt,
      });
    }
    if (complaint.trackingExpiresAt) {
      setExpiresAt(complaint.trackingExpiresAt);
    }
  }, [
    complaint.complaintId,
    complaint.trackingEnabled,
    complaint.trackingStatus,
    complaint.trackingExpiresAt,
    complaint.liveLatitude,
    complaint.liveLongitude,
    complaint.liveAccuracy,
    complaint.lastLocationUpdatedAt,
    complaint.updatedAt,
  ]);

  const flushOfflineQueue = useCallback(async () => {
    if (typeof window === 'undefined' || !navigator.onLine) return;
    try {
      const raw = localStorage.getItem(PENDING_OFFLINE_KEY);
      if (!raw) return;
      const pending = JSON.parse(raw) as PendingOfflineSync;
      if (!pending || pending.complaintId !== complaint.complaintId) return;
      const res = await updateCitizenLiveLocation(
        pending.complaintId,
        {
          trackingEnabled: pending.trackingEnabled,
          trackingStatus: pending.trackingStatus,
          consentGranted: pending.consentGranted,
          sessionDurationMinutes: pending.sessionDurationMinutes,
          latitude: pending.latitude,
          longitude: pending.longitude,
          accuracy: pending.accuracy,
          timestamp: pending.timestamp,
          contactVerify: pending.contactVerify || contactVerifyRef.current || undefined,
        },
        citizenToken
      );
      setExpiresAt(res.trackingExpiresAt);
      localStorage.removeItem(PENDING_OFFLINE_KEY);
      setPendingOfflineCount(0);
      setSyncError(null);
      await onComplaintSynced();
    } catch {
      // Keep queued payload until connectivity or authorization succeeds
    }
  }, [citizenToken, complaint.complaintId, onComplaintSynced]);

  useEffect(() => {
    const onOnline = () => {
      void flushOfflineQueue();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [flushOfflineQueue]);

  const stopTracking = useCallback(
    async (notifyBackend = true) => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      lastBackendSyncRef.current = null;
      setTrackingState('STOPPED');
      setGpsStatus('stopped');
      setLiveCoords(null);
      setExpiresAt(null);

      if (!notifyBackend) return;

      const ts = new Date().toISOString();
      try {
        await updateCitizenLiveLocation(
          complaint.complaintId,
          {
            trackingEnabled: false,
            trackingStatus: 'STOPPED',
            consentGranted: false,
            timestamp: ts,
            contactVerify: contactVerifyRef.current.trim() || undefined,
          },
          citizenToken
        );
        localStorage.removeItem(PENDING_OFFLINE_KEY);
        setPendingOfflineCount(0);
        setSyncError(null);
        await onComplaintSynced();
      } catch (err) {
        const msg = (err as Error).message || '';
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          const queued: PendingOfflineSync = {
            complaintId: complaint.complaintId,
            trackingEnabled: false,
            trackingStatus: 'STOPPED',
            consentGranted: false,
            sessionDurationMinutes,
            latitude: null,
            longitude: null,
            accuracy: null,
            timestamp: ts,
            contactVerify: contactVerifyRef.current.trim() || undefined,
          };
          localStorage.setItem(PENDING_OFFLINE_KEY, JSON.stringify(queued));
          setPendingOfflineCount(1);
        } else if (msg) {
          setSyncError(msg);
        }
      }
    },
    [citizenToken, complaint.complaintId, onComplaintSynced, sessionDurationMinutes]
  );

  const pauseTracking = useCallback(async () => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setTrackingState('PAUSED');
    setGpsStatus('paused');

    const ts = new Date().toISOString();
    try {
      const res = await updateCitizenLiveLocation(
        complaint.complaintId,
        {
          trackingEnabled: false,
          trackingStatus: 'PAUSED',
          consentGranted: true,
          sessionDurationMinutes,
          timestamp: ts,
          contactVerify: contactVerifyRef.current.trim() || undefined,
        },
        citizenToken
      );
      setExpiresAt(res.trackingExpiresAt);
      setSyncError(null);
      await onComplaintSynced();
    } catch (err) {
      const msg = (err as Error).message || '';
      if (msg) setSyncError(msg);
    }
  }, [citizenToken, complaint.complaintId, onComplaintSynced, sessionDurationMinutes]);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  const syncPositionToServer = useCallback(
    async (lat: number, lng: number, acc: number | null, ts: string, force = false) => {
      const now = Date.now();
      const prev = lastBackendSyncRef.current;
      if (
        !force &&
        prev &&
        now - prev.timeMs < 5000 &&
        haversineMeters(prev.lat, prev.lng, lat, lng) < 5
      ) {
        return;
      }
      lastBackendSyncRef.current = { lat, lng, timeMs: now };

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const queued: PendingOfflineSync = {
          complaintId: complaint.complaintId,
          trackingEnabled: true,
          trackingStatus: 'ACTIVE',
          consentGranted: true,
          sessionDurationMinutes,
          latitude: lat,
          longitude: lng,
          accuracy: acc,
          timestamp: ts,
          contactVerify: contactVerifyRef.current.trim() || undefined,
        };
        localStorage.setItem(PENDING_OFFLINE_KEY, JSON.stringify(queued));
        setPendingOfflineCount(1);
        return;
      }

      try {
        const res = await updateCitizenLiveLocation(
          complaint.complaintId,
          {
            trackingEnabled: true,
            trackingStatus: 'ACTIVE',
            consentGranted: true,
            sessionDurationMinutes,
            latitude: lat,
            longitude: lng,
            accuracy: acc,
            timestamp: ts,
            contactVerify: contactVerifyRef.current.trim() || undefined,
          },
          citizenToken
        );
        setExpiresAt(res.trackingExpiresAt);
        localStorage.removeItem(PENDING_OFFLINE_KEY);
        setPendingOfflineCount(0);
        setSyncError(null);
      } catch (err) {
        const typed = err as Error & { status?: number };
        if (typed.status === 403 || typed.status === 400) {
          setSyncError(typed.message);
          void stopTracking(false);
        } else {
          const queued: PendingOfflineSync = {
            complaintId: complaint.complaintId,
            trackingEnabled: true,
            trackingStatus: 'ACTIVE',
            consentGranted: true,
            sessionDurationMinutes,
            latitude: lat,
            longitude: lng,
            accuracy: acc,
            timestamp: ts,
            contactVerify: contactVerifyRef.current.trim() || undefined,
          };
          localStorage.setItem(PENDING_OFFLINE_KEY, JSON.stringify(queued));
          setPendingOfflineCount(1);
        }
      }
    },
    [citizenToken, complaint.complaintId, sessionDurationMinutes, stopTracking]
  );

  const startTracking = useCallback(() => {
    setSyncError(null);
    if (!consentChecked) {
      setSyncError(t('gps.consentRequiredNotice'));
      return;
    }
    if (!citizenToken && !contactVerifyRef.current.trim()) {
      setSyncError(t('gps.liveAuthRequired'));
      return;
    }
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGpsStatus('unavailable');
      void logGpsPermissionEvent('unavailable', 'TRACK_PAGE');
      return;
    }
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setGpsStatus('insecure');
      void logGpsPermissionEvent('unavailable', 'TRACK_PAGE');
      return;
    }
    if (isGeolocationBlockedByPolicy()) {
      setGpsStatus('policy_blocked');
      void logGpsPermissionEvent('denied', 'TRACK_PAGE');
      return;
    }

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    logGpsDiagnostic('Starting citizen live tracking watchPosition', {
      complaintId: complaint.complaintId,
    });
    setTrackingState('ACTIVE');
    setGpsStatus('detecting');

    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = Math.round(pos.coords.latitude * 1_000_000) / 1_000_000;
        const lng = Math.round(pos.coords.longitude * 1_000_000) / 1_000_000;
        const acc =
          typeof pos.coords.accuracy === 'number'
            ? Math.round(pos.coords.accuracy * 10) / 10
            : null;
        const ts = new Date(pos.timestamp || Date.now()).toISOString();

        setLiveCoords({ lat, lng, acc, ts });
        setCameraFocus({ lat, lng });
        setGpsStatus('active');
        void syncPositionToServer(lat, lng, acc, ts, lastBackendSyncRef.current === null);
      },
      (err) => {
        const kind = classifyGeolocationError(err);
        if (kind === 'denied' || kind === 'policy_blocked') {
          setGpsStatus(kind);
          setTrackingState('STOPPED');
          if (watchIdRef.current !== null) {
            navigator.geolocation.clearWatch(watchIdRef.current);
            watchIdRef.current = null;
          }
          void logGpsPermissionEvent('denied', 'TRACK_PAGE');
        } else if (kind === 'insecure') {
          setGpsStatus('insecure');
          setTrackingState('STOPPED');
        } else if (kind === 'timeout') {
          setGpsStatus('timeout');
          void logGpsPermissionEvent('timeout', 'TRACK_PAGE');
        } else {
          setGpsStatus('unavailable');
          void logGpsPermissionEvent('unavailable', 'TRACK_PAGE');
        }
      },
      HIGH_ACCURACY_GEO_OPTIONS
    );
    watchIdRef.current = id;
  }, [citizenToken, complaint.complaintId, consentChecked, syncPositionToServer, t]);

  const handleRefreshCurrentLocation = useCallback(() => {
    setSyncError(null);
    if (!citizenToken && !contactVerifyRef.current.trim()) {
      setSyncError(t('gps.liveAuthRequired'));
      return;
    }
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGpsStatus('unavailable');
      return;
    }
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setGpsStatus('insecure');
      return;
    }
    if (isGeolocationBlockedByPolicy()) {
      setGpsStatus('policy_blocked');
      return;
    }

    setGpsStatus('detecting');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Math.round(pos.coords.latitude * 1_000_000) / 1_000_000;
        const lng = Math.round(pos.coords.longitude * 1_000_000) / 1_000_000;
        const acc =
          typeof pos.coords.accuracy === 'number'
            ? Math.round(pos.coords.accuracy * 10) / 10
            : null;
        const ts = new Date(pos.timestamp || Date.now()).toISOString();
        setLiveCoords({ lat, lng, acc, ts });
        setCameraFocus({ lat, lng });
        setTrackingState('ACTIVE');
        setGpsStatus('active');
        void syncPositionToServer(lat, lng, acc, ts, true);
      },
      (err) => {
        const kind = classifyGeolocationError(err);
        setGpsStatus(kind);
        if (kind === 'denied' || kind === 'policy_blocked') {
          void logGpsPermissionEvent('denied', 'TRACK_PAGE');
        } else if (kind === 'timeout') {
          void logGpsPermissionEvent('timeout', 'TRACK_PAGE');
        } else {
          void logGpsPermissionEvent('unavailable', 'TRACK_PAGE');
        }
      },
      HIGH_ACCURACY_GEO_OPTIONS
    );
  }, [citizenToken, syncPositionToServer, t]);

  const hasSubmittedCoords = complaint.latitude !== null && complaint.longitude !== null;
  const shouldShowMap = hasSubmittedCoords || liveCoords !== null;

  const submittedPos = hasSubmittedCoords
    ? { lat: complaint.latitude!, lng: complaint.longitude! }
    : null;
  const livePos = liveCoords ? { lat: liveCoords.lat, lng: liveCoords.lng } : null;
  const actionCoords = livePos || submittedPos;

  const handleCopyCoordinates = async () => {
    if (!actionCoords) return;
    try {
      await navigator.clipboard.writeText(buildCoordinatesText(actionCoords.lat, actionCoords.lng));
      setCoordsCopied(true);
      setTimeout(() => setCoordsCopied(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleShareLocation = async () => {
    if (!actionCoords) return;
    const url = buildGoogleMapsViewUrl(actionCoords.lat, actionCoords.lng);
    const shareText = `${complaint.complaintId} · ${complaint.villageName} — ${url}`;
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: `Gram Seva ${complaint.complaintId}`,
          text: shareText,
          url,
        });
      } else {
        await navigator.clipboard.writeText(shareText);
      }
      setSharedFeedback(true);
      setTimeout(() => setSharedFeedback(false), 2200);
    } catch {
      // Cancelled
    }
  };

  const accuracyBadgeText = (() => {
    const acc = liveCoords?.acc ?? complaint.locationAccuracy;
    if (acc === null || acc === undefined) return '—';
    const tier =
      acc <= 30
        ? t('gps.statusHighAccuracy')
        : acc <= 100
          ? t('gps.accuracyModerate')
          : t('gps.statusLowAccuracy');
    return `±${Math.round(acc)} m (${tier})`;
  })();

  const statusBadgeText = (() => {
    switch (gpsStatus) {
      case 'detecting':
        return t('gps.statusDetecting');
      case 'active':
        return liveCoords ? t('gps.statusConnected') : t('gps.statusLiveActive');
      case 'paused':
        return t('gps.statusLivePaused');
      case 'stopped':
        return t('gps.statusLiveStopped');
      case 'denied':
        return t('gps.statusDenied');
      case 'policy_blocked':
        return t('gps.statusPolicyBlocked');
      case 'insecure':
        return t('gps.statusInsecure');
      case 'timeout':
        return t('gps.statusTimeout');
      case 'unsupported':
      case 'unavailable':
        return t('gps.statusUnavailable');
      default:
        return hasSubmittedCoords ? t('gps.statusDetected') : t('gps.statusIdle');
    }
  })();

  const isErrorState =
    gpsStatus === 'denied' ||
    gpsStatus === 'policy_blocked' ||
    gpsStatus === 'insecure' ||
    gpsStatus === 'unsupported' ||
    gpsStatus === 'timeout' ||
    gpsStatus === 'unavailable';

  const trackingActive = trackingState === 'ACTIVE';
  const standaloneHref = typeof window !== 'undefined' ? window.location.href : '/';

  return (
    <section className="bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-6 sm:p-8 space-y-5 transition-colors">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display font-semibold text-base text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
              <span>{t('gps.liveSharingTitle')}</span>
            </h3>
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                trackingActive && !isErrorState
                  ? 'border-[#168C83]/45 bg-[#168C83]/12 text-[#168C83] dark:text-[#2DD4BF]'
                  : trackingState === 'PAUSED' && !isErrorState
                    ? 'border-[#E5A12C]/50 bg-[#E5A12C]/12 text-[#9A6700] dark:text-[#FBBF24]'
                    : isErrorState
                      ? 'border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5]'
                      : 'border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] text-[#526170] dark:text-[#CBD5E1]'
              }`}
            >
              {gpsStatus === 'detecting' ? (
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
              ) : trackingActive && !isErrorState ? (
                <Radio className="w-3 h-3" aria-hidden="true" />
              ) : null}
              <span>{statusBadgeText}</span>
            </span>
          </div>
          <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1">
            {t('gps.liveSharingDesc')}
          </p>
          {expiresAt && (trackingActive || trackingState === 'PAUSED') && (
            <p className="text-[11px] text-[#526170] dark:text-[#94A3B8] mt-1 font-mono tabular-nums">
              {t('gps.sessionExpiresLabel')}:{' '}
              {formatDate(expiresAt, { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' })}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-2">
          {!citizenToken && trackingState !== 'ACTIVE' && (
            <div className="flex flex-col gap-1">
              <label
                htmlFor="live-track-contact-verify"
                className="text-[11px] font-medium text-[#526170] dark:text-[#94A3B8]"
              >
                {t('verification.appealContactLabel')}
              </label>
              <input
                id="live-track-contact-verify"
                type="text"
                value={contactVerify}
                onChange={(e) => setContactVerify(e.target.value)}
                placeholder={t('verification.appealContactPlaceholder')}
                className="px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] text-xs text-[#172B3A] dark:text-[#F1F5F9] min-w-[200px]"
              />
            </div>
          )}

          {trackingState !== 'ACTIVE' && (
            <select
              value={sessionDurationMinutes}
              onChange={(e) => setSessionDurationMinutes(Number(e.target.value))}
              aria-label={t('gps.sessionDurationLabel')}
              className="px-2.5 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] text-xs text-[#172B3A] dark:text-[#F1F5F9]"
            >
              <option value={60}>60 min</option>
              <option value={120}>120 min</option>
              <option value={240}>240 min</option>
            </select>
          )}

          {trackingActive ? (
            <>
              <button
                type="button"
                onClick={handleRefreshCurrentLocation}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] text-xs font-semibold text-[#173B57] dark:text-[#2DD4BF] cursor-pointer"
              >
                <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('gps.refreshBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => void pauseTracking()}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#E5A12C]/50 bg-[#E5A12C]/12 text-[#9A6700] dark:text-[#FBBF24] hover:bg-[#E5A12C]/20 text-xs font-semibold cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('gps.pauseLiveBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => void stopTracking(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#D9534F]/50 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5] hover:bg-[#D9534F]/20 text-xs font-semibold cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                <span>{t('gps.stopLiveBtn')}</span>
              </button>
            </>
          ) : trackingState === 'PAUSED' ? (
            <>
              <button
                type="button"
                onClick={startTracking}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] text-white text-xs font-semibold cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('gps.resumeLiveBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => void stopTracking(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#D9534F]/50 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5] hover:bg-[#D9534F]/20 text-xs font-semibold cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                <span>{t('gps.stopLiveBtn')}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={startTracking}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('gps.startLiveBtn')}</span>
              </button>
              <button
                type="button"
                onClick={handleRefreshCurrentLocation}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] text-xs font-semibold text-[#173B57] dark:text-[#2DD4BF] cursor-pointer"
              >
                <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('gps.getCurrentBtn')}</span>
              </button>
            </>
          )}

          {isErrorState && (
            <button
              type="button"
              onClick={startTracking}
              className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg bg-[#F4A340] hover:bg-[#E0922E] text-[#172B3A] text-xs font-semibold cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('gps.retryBtn')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Explicit Prior Revocable Consent */}
      <label className="flex items-start gap-2 text-[11px] text-[#526170] dark:text-[#94A3B8] cursor-pointer select-none">
        <input
          type="checkbox"
          checked={consentChecked}
          onChange={(e) => {
            const next = e.target.checked;
            setConsentChecked(next);
            if (!next && trackingStateRef.current !== 'STOPPED') {
              void stopTracking(true);
            }
          }}
          className="mt-0.5 rounded border-[#DCE5EC] text-[#168C83] focus:ring-[#168C83]"
        />
        <span>{t('gps.consentCheckboxText')}</span>
      </label>

      {isErrorState && (
        <div
          role="status"
          className="rounded-lg border border-[#E5A12C]/50 bg-[#E5A12C]/10 px-3.5 py-2.5 text-xs text-[#172B3A] dark:text-[#FDE68A] space-y-1.5"
        >
          <p className="font-semibold">
            {gpsStatus === 'denied'
              ? t('gps.statusDeniedMessage')
              : gpsStatus === 'policy_blocked'
                ? t('gps.policyBlockedMessage')
                : gpsStatus === 'insecure'
                  ? t('gps.insecureContextMessage')
                  : gpsStatus === 'timeout'
                    ? t('gps.timeoutMessage')
                    : t('gps.unavailableMessage')}
          </p>
          {gpsStatus === 'denied' && (
            <p className="text-[11px] text-[#526170] dark:text-[#CBD5E1]">
              {t('gps.androidChromeHelp')}
            </p>
          )}
          {(gpsStatus === 'policy_blocked' || (gpsStatus === 'denied' && isEmbeddedIframe())) && (
            <div>
              <a
                href={standaloneHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#173B57] hover:bg-[#168C83] text-white text-[11px] font-semibold transition-colors"
              >
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                <span>{t('gps.openStandaloneBtn')}</span>
              </a>
            </div>
          )}
        </div>
      )}

      {syncError && (
        <div
          role="alert"
          className="rounded-lg border border-[#D9534F]/40 bg-[#D9534F]/10 px-3.5 py-2.5 flex items-center gap-2 text-xs text-[#B93D3A] dark:text-[#FCA5A5]"
        >
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{syncError}</span>
        </div>
      )}

      {pendingOfflineCount > 0 && (
        <div
          role="status"
          className="rounded-lg border border-[#E5A12C]/50 bg-[#E5A12C]/10 px-3.5 py-2.5 flex items-center gap-2 text-xs text-[#172B3A] dark:text-[#FDE68A]"
        >
          <WifiOff className="w-4 h-4 text-[#E5A12C] shrink-0" aria-hidden="true" />
          <span>{t('gps.offlineQueuedNotice')}</span>
        </div>
      )}

      {trackingActive && liveCoords && (
        <div
          role="status"
          className="rounded-lg border border-[#269B65]/40 bg-[#269B65]/10 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-[#1D7D50] dark:text-[#34D399]"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('gps.statusUpdated')}</span>
          </span>
          <span className="font-mono text-[11px] tabular-nums">
            {formatDate(liveCoords.ts, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </span>
        </div>
      )}

      {shouldShowMap && (
        <div className="space-y-2.5">
          {!GOOGLE_MAPS_API_KEY ? (
            <div className="w-full h-56 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] flex flex-col items-center justify-center p-6 text-center text-xs text-[#526170] dark:text-[#94A3B8]">
              <MapPin className="w-7 h-7 text-[#168C83] mb-2" aria-hidden="true" />
              <p className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                {t('gps.mapKeyMissing')}
              </p>
            </div>
          ) : (
            <div className="relative w-full h-60 sm:h-72 rounded-lg overflow-hidden border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D]">
              <GoogleMap
                id={LIVE_MAP_ID}
                mapId="DEMO_MAP_ID"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                defaultCenter={livePos || submittedPos || { lat: 23.3142, lng: 77.4321 }}
                defaultZoom={15}
                mapTypeId={mapType}
                gestureHandling="greedy"
                disableDefaultUI={true}
              >
                <MapCameraSync mapId={LIVE_MAP_ID} center={cameraFocus} zoom={16} />

                {submittedPos && (
                  <AdvancedMarker
                    position={submittedPos}
                    title={t('gps.legendComplaintPin')}
                  >
                    <Pin background="#DC2626" borderColor="#FFFFFF" glyphColor="#FFFFFF" />
                  </AdvancedMarker>
                )}

                {livePos && (
                  <>
                    <MapCircleOverlay
                      mapId={LIVE_MAP_ID}
                      center={livePos}
                      radiusMeters={liveCoords?.acc ?? null}
                    />
                    <AdvancedMarker
                      position={livePos}
                      title={t('gps.legendUserLocation')}
                    >
                      <Pin background="#2563EB" borderColor="#FFFFFF" glyphColor="#FFFFFF" />
                    </AdvancedMarker>
                  </>
                )}
              </GoogleMap>

              <div className="absolute top-3 left-3 z-10">
                <MapTypeSelector value={mapType} onChange={setMapType} />
              </div>

              <div className="absolute bottom-3 right-3 z-10">
                <MapOverlayControls
                  mapId={LIVE_MAP_ID}
                  recenterTarget={livePos || submittedPos}
                  onLocateClick={() => {
                    if (livePos) setCameraFocus({ ...livePos });
                    else if (submittedPos) setCameraFocus({ ...submittedPos });
                  }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#526170] dark:text-[#94A3B8]">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] inline-block" aria-hidden="true" />
                <span>{t('gps.legendComplaintPin')}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB] inline-block" aria-hidden="true" />
                <span>{t('gps.legendUserLocation')}</span>
              </span>
            </div>

            {actionCoords && (
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={buildGoogleMapsViewUrl(actionCoords.lat, actionCoords.lng)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] font-semibold text-[#173B57] dark:text-[#2DD4BF]"
                >
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  <span>{t('gps.viewMyLocationGoogleMaps')}</span>
                </a>
                <a
                  href={buildGoogleMapsDirectionsUrl(
                    submittedPos ? submittedPos.lat : actionCoords.lat,
                    submittedPos ? submittedPos.lng : actionCoords.lng,
                    livePos
                      ? { originLat: livePos.lat, originLng: livePos.lng, travelMode: 'driving' }
                      : { travelMode: 'driving' }
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#F4A340] hover:bg-[#E0922E] font-semibold text-[#172B3A]"
                >
                  <Navigation className="w-3 h-3" aria-hidden="true" />
                  <span>{t('gps.navigateToComplaint')}</span>
                </a>
                <button
                  type="button"
                  onClick={() => void handleShareLocation()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] font-semibold text-[#172B3A] dark:text-[#F1F5F9] cursor-pointer"
                >
                  {sharedFeedback ? (
                    <Check className="w-3 h-3 text-[#269B65]" aria-hidden="true" />
                  ) : (
                    <Share2 className="w-3 h-3 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                  )}
                  <span>{sharedFeedback ? t('gps.sharedNotice') : t('gps.shareLocationBtn')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyCoordinates()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] font-semibold text-[#172B3A] dark:text-[#F1F5F9] cursor-pointer"
                >
                  {coordsCopied ? (
                    <Check className="w-3 h-3 text-[#269B65]" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3 h-3 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                  )}
                  <span>{coordsCopied ? t('fileComplaint.copied') : t('gps.copyCoordinatesBtn')}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.submittedCoordinatesLabel')}
          </span>
          <span className="font-mono font-semibold text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
            {hasSubmittedCoords
              ? `${complaint.latitude!.toFixed(5)}, ${complaint.longitude!.toFixed(5)}`
              : '—'}
          </span>
        </div>

        <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.liveCoordinatesLabel')}
          </span>
          <span className="font-mono font-semibold text-[#2563EB] dark:text-[#60A5FA] tabular-nums">
            {liveCoords ? `${liveCoords.lat.toFixed(5)}, ${liveCoords.lng.toFixed(5)}` : '—'}
          </span>
        </div>

        <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.accuracy')}
          </span>
          <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
            {accuracyBadgeText}
          </span>
        </div>

        <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.lastUpdatedLabel')}
          </span>
          <span className="font-mono font-semibold text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
            {liveCoords?.ts || complaint.lastLocationUpdatedAt
              ? formatDate(liveCoords?.ts || complaint.lastLocationUpdatedAt!, {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })
              : '—'}
          </span>
        </div>
      </div>
    </section>
  );
}
