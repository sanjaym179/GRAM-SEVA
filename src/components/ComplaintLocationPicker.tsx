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
  RefreshCw,
  RotateCcw,
  Share2,
  ShieldCheck,
  Square,
  Trash2,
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
  reverseGeocode,
} from '../services/api';
import type { LocationSource } from '../types/complaint';
import {
  classifyGeolocationError,
  type GeolocationPermissionLevel,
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
  type ParsedPlaceLocation,
  PlaceSearchBox,
} from './GoogleMapsControls';

export interface GpsLocationState {
  latitude: number | null;
  longitude: number | null;
  deviceLatitude: number | null;
  deviceLongitude: number | null;
  accuracy: number | null;
  source: LocationSource;
  villageArea: string;
  panchayat: string;
  taluk: string;
  district: string;
  state: string;
  pincode: string;
  country: string;
  reverseDistrict?: string;
  reverseVillage?: string;
  addressLine?: string;
  locationVerified?: boolean;
  trackingEnabled?: boolean;
  trackingStatus?: 'ACTIVE' | 'PAUSED' | 'STOPPED';
  consentGranted?: boolean;
  lastUpdatedAt?: string | null;
}

type DetectionStatus =
  | 'idle'
  | 'detecting'
  | 'geocoding'
  | 'detected'
  | 'updated'
  | 'manual'
  | 'denied'
  | 'policy_blocked'
  | 'insecure'
  | 'unsupported'
  | 'timeout'
  | 'unavailable';

interface ComplaintLocationPickerProps {
  value: GpsLocationState;
  onChange: (next: GpsLocationState) => void;
  onAddressAutofill: (autofill: { addressLine?: string; villageName?: string }) => void;
}

const PICKER_MAP_ID = 'complaint-picker-map';
const DEFAULT_VIEWPORT_CENTER = { lat: 23.3142, lng: 77.4321 };

export function ComplaintLocationPicker({
  value,
  onChange,
  onAddressAutofill,
}: ComplaintLocationPickerProps) {
  const { t } = useTranslation();
  const { language, formatDate } = useLanguage();

  const [status, setStatus] = useState<DetectionStatus>(
    value.latitude !== null && value.longitude !== null
      ? value.source === 'MANUAL'
        ? 'manual'
        : 'detected'
      : 'idle'
  );
  const [permissionState, setPermissionState] = useState<GeolocationPermissionLevel>('prompt');
  const [liveState, setLiveState] = useState<'STOPPED' | 'ACTIVE' | 'PAUSED'>(
    value.trackingEnabled ? 'ACTIVE' : 'STOPPED'
  );
  const [consentChecked, setConsentChecked] = useState(Boolean(value.consentGranted ?? true));
  const [trackingBanner, setTrackingBanner] = useState<'active' | 'paused' | 'stopped' | null>(null);
  const [showMap, setShowMap] = useState(value.latitude !== null && value.longitude !== null);
  const [mapType, setMapType] = useState<GoogleMapTypeId>('roadmap');
  const [cameraFocus, setCameraFocus] = useState<{ lat: number; lng: number } | null>(null);
  const [verifyingLocation, setVerifyingLocation] = useState(false);
  const [geocodeOfflineNotice, setGeocodeOfflineNotice] = useState(false);
  const [coordsCopied, setCoordsCopied] = useState(false);
  const [sharedFeedback, setSharedFeedback] = useState(false);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  const watchIdRef = useRef<number | null>(null);
  const autoDetectTriggeredRef = useRef(false);
  const userClearedRef = useRef(false);
  const lastGeocodeRef = useRef<{ lat: number; lng: number; time: number } | null>(null);
  const lastLoggedPermissionRef = useRef<string | null>(null);

  const latestValueRef = useRef(value);
  latestValueRef.current = value;

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const recordPermissionTelemetry = useCallback(
    (permStatus: 'denied' | 'timeout' | 'unavailable' | 'granted') => {
      if (lastLoggedPermissionRef.current === permStatus) return;
      lastLoggedPermissionRef.current = permStatus;
      void logGpsPermissionEvent(permStatus, 'COMPLAINT_FORM');
    },
    []
  );

  const applyCoordinates = useCallback(
    async (
      lat: number,
      lng: number,
      accuracy: number | null,
      source: 'GPS' | 'MANUAL' | 'LIVE_TRACKING',
      options: {
        isDeviceFix?: boolean;
        timestampMs?: number;
        preserveManualPin?: boolean;
        skipGeocodeIfRecent?: boolean;
        isUpdate?: boolean;
      } = {}
    ) => {
      const roundedLat = Math.round(lat * 1_000_000) / 1_000_000;
      const roundedLng = Math.round(lng * 1_000_000) / 1_000_000;
      const roundedAcc = accuracy !== null ? Math.round(accuracy * 10) / 10 : null;
      const fixTimestamp = new Date(options.timestampMs ?? Date.now()).toISOString();
      const curr = latestValueRef.current;

      setShowMap(true);
      setGeocodeOfflineNotice(false);

      const deviceLat = options.isDeviceFix ? roundedLat : curr.deviceLatitude;
      const deviceLng = options.isDeviceFix ? roundedLng : curr.deviceLongitude;

      const shouldKeepManualPin =
        Boolean(options.preserveManualPin) &&
        curr.source === 'MANUAL' &&
        curr.latitude !== null &&
        curr.longitude !== null;

      const targetLat = shouldKeepManualPin ? curr.latitude! : roundedLat;
      const targetLng = shouldKeepManualPin ? curr.longitude! : roundedLng;
      const nextSource: LocationSource = shouldKeepManualPin ? 'MANUAL' : source;

      logGpsDiagnostic('Applying coordinates', {
        source: nextSource,
        lat: targetLat,
        lng: targetLng,
        accuracy: roundedAcc,
        isDeviceFix: Boolean(options.isDeviceFix),
      });

      setCameraFocus({ lat: targetLat, lng: targetLng });

      const optimistic: GpsLocationState = {
        ...curr,
        latitude: targetLat,
        longitude: targetLng,
        deviceLatitude: deviceLat,
        deviceLongitude: deviceLng,
        accuracy: roundedAcc ?? curr.accuracy,
        source: nextSource,
        addressLine: curr.addressLine || `${targetLat.toFixed(6)}, ${targetLng.toFixed(6)}`,
        locationVerified: true,
        trackingEnabled: nextSource === 'LIVE_TRACKING' ? true : curr.trackingEnabled,
        lastUpdatedAt: fixTimestamp,
      };
      onChange(optimistic);

      // Throttle reverse geocoding during rapid watchPosition updates (<40m and <15s)
      const now = Date.now();
      const prevGeo = lastGeocodeRef.current;
      if (
        options.skipGeocodeIfRecent &&
        prevGeo &&
        now - prevGeo.time < 15000 &&
        haversineMeters(prevGeo.lat, prevGeo.lng, targetLat, targetLng) < 40
      ) {
        setStatus(options.isUpdate ? 'updated' : nextSource === 'MANUAL' ? 'manual' : 'detected');
        return;
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setGeocodeOfflineNotice(true);
        setStatus(options.isUpdate ? 'updated' : nextSource === 'MANUAL' ? 'manual' : 'detected');
        return;
      }

      setStatus('geocoding');
      try {
        const geo = await reverseGeocode(targetLat, targetLng, language);
        lastGeocodeRef.current = { lat: targetLat, lng: targetLng, time: Date.now() };
        const hasResolvedFields = Boolean(
          geo.villageName || geo.district || geo.state || geo.country || geo.pincode
        );
        if (!hasResolvedFields && geo.provider === 'coordinates-fallback') {
          setGeocodeOfflineNotice(true);
        }
        onChange({
          ...latestValueRef.current,
          latitude: targetLat,
          longitude: targetLng,
          deviceLatitude: deviceLat,
          deviceLongitude: deviceLng,
          accuracy: roundedAcc ?? latestValueRef.current.accuracy,
          source: nextSource,
          villageArea: geo.villageName || latestValueRef.current.villageArea,
          panchayat: geo.panchayatName || latestValueRef.current.panchayat,
          taluk: geo.taluk || latestValueRef.current.taluk,
          district: geo.district || latestValueRef.current.district,
          state: geo.state || latestValueRef.current.state,
          pincode: geo.pincode || latestValueRef.current.pincode,
          country: geo.country || latestValueRef.current.country,
          reverseDistrict: geo.district || latestValueRef.current.reverseDistrict,
          reverseVillage: geo.villageName || latestValueRef.current.reverseVillage,
          addressLine: geo.addressLine || latestValueRef.current.addressLine,
          locationVerified: true,
          lastUpdatedAt: fixTimestamp,
        });
        if (!shouldKeepManualPin || !curr.villageArea) {
          onAddressAutofill({
            addressLine: geo.addressLine,
            villageName: geo.villageName,
          });
        }
      } catch (err) {
        logGpsDiagnostic('Reverse geocoding failed', {
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        setGeocodeOfflineNotice(true);
      } finally {
        setStatus(
          options.isUpdate
            ? 'updated'
            : nextSource === 'MANUAL'
              ? 'manual'
              : 'detected'
        );
      }
    },
    [language, onAddressAutofill, onChange]
  );

  const handleSelectSearchedPlace = (place: ParsedPlaceLocation) => {
    const nowIso = new Date().toISOString();
    setShowMap(true);
    setGeocodeOfflineNotice(false);
    setCameraFocus({ lat: place.latitude, lng: place.longitude });
    lastGeocodeRef.current = { lat: place.latitude, lng: place.longitude, time: Date.now() };
    onChange({
      ...latestValueRef.current,
      latitude: place.latitude,
      longitude: place.longitude,
      accuracy: null,
      source: 'MANUAL',
      villageArea: place.villageName || latestValueRef.current.villageArea,
      panchayat: place.panchayatName || latestValueRef.current.panchayat,
      taluk: place.taluk || latestValueRef.current.taluk,
      district: place.district || latestValueRef.current.district,
      state: place.state || latestValueRef.current.state,
      pincode: place.pincode || latestValueRef.current.pincode,
      country: place.country || 'India',
      reverseDistrict: place.district || latestValueRef.current.reverseDistrict,
      reverseVillage: place.villageName || latestValueRef.current.reverseVillage,
      addressLine: place.addressLine || latestValueRef.current.addressLine,
      locationVerified: true,
      lastUpdatedAt: nowIso,
    });
    onAddressAutofill({
      addressLine: place.addressLine,
      villageName: place.villageName,
    });
    setStatus('manual');
  };

  const handleDetectGps = useCallback(
    (isManualRefresh = false) => {
      userClearedRef.current = false;

      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        setStatus('unavailable');
        setPermissionState('unsupported');
        recordPermissionTelemetry('unavailable');
        setShowMap(true);
        return;
      }

      if (typeof window !== 'undefined' && !window.isSecureContext) {
        setStatus('insecure');
        setPermissionState('insecure');
        recordPermissionTelemetry('unavailable');
        setShowMap(true);
        return;
      }

      if (isGeolocationBlockedByPolicy()) {
        setStatus('policy_blocked');
        setPermissionState('policy_blocked');
        recordPermissionTelemetry('denied');
        setShowMap(true);
        return;
      }

      logGpsDiagnostic('Requesting high-accuracy position', {
        isManualRefresh,
        options: HIGH_ACCURACY_GEO_OPTIONS,
      });

      setStatus('detecting');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setPermissionState('granted');
          recordPermissionTelemetry('granted');
          void applyCoordinates(
            pos.coords.latitude,
            pos.coords.longitude,
            pos.coords.accuracy ?? null,
            'GPS',
            {
              isDeviceFix: true,
              timestampMs: pos.timestamp,
              isUpdate: isManualRefresh && latestValueRef.current.latitude !== null,
            }
          );
        },
        (err) => {
          const kind = classifyGeolocationError(err);
          setStatus(kind);
          if (kind === 'denied') {
            setPermissionState('denied');
            recordPermissionTelemetry('denied');
          } else if (kind === 'policy_blocked') {
            setPermissionState('policy_blocked');
            recordPermissionTelemetry('denied');
          } else if (kind === 'insecure') {
            setPermissionState('insecure');
            recordPermissionTelemetry('unavailable');
          } else if (kind === 'timeout') {
            recordPermissionTelemetry('timeout');
          } else {
            recordPermissionTelemetry('unavailable');
          }
          setShowMap(true);
        },
        HIGH_ACCURACY_GEO_OPTIONS
      );
    },
    [applyCoordinates, recordPermissionTelemetry]
  );

  // Inspect browser capability + permissions; only auto-detect if already granted
  useEffect(() => {
    let mounted = true;
    let statusObj: PermissionStatus | null = null;

    void inspectGeolocationCapability().then((cap) => {
      if (!mounted) return;
      setPermissionState(cap);
      logGpsDiagnostic('Permission state inspected', {
        permission: cap,
        inIframe: isEmbeddedIframe(),
        isSecureContext: typeof window !== 'undefined' ? window.isSecureContext : true,
      });

      if (cap === 'policy_blocked' || cap === 'insecure') {
        setStatus(cap);
        setShowMap(true);
        return;
      }

      if (
        cap === 'granted' &&
        !autoDetectTriggeredRef.current &&
        !userClearedRef.current &&
        latestValueRef.current.latitude === null &&
        latestValueRef.current.longitude === null
      ) {
        autoDetectTriggeredRef.current = true;
        handleDetectGps(false);
      }

      if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
        navigator.permissions
          .query({ name: 'geolocation' })
          .then((res) => {
            if (!mounted) return;
            statusObj = res;
            res.onchange = () => {
              if (!mounted) return;
              const nextState = res.state as GeolocationPermissionLevel;
              setPermissionState(nextState);
              if (nextState === 'granted' && latestValueRef.current.deviceLatitude === null) {
                handleDetectGps(false);
              }
            };
          })
          .catch(() => {
            // Ignore Permissions API onchange failure
          });
      }
    });

    return () => {
      mounted = false;
      if (statusObj) statusObj.onchange = null;
    };
  }, [handleDetectGps]);

  const stopLiveTracking = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    logGpsDiagnostic('Stopped live watchPosition');
    setLiveState('STOPPED');
    setTrackingBanner('stopped');
    onChange({
      ...latestValueRef.current,
      trackingEnabled: false,
      trackingStatus: 'STOPPED',
    });
  }, [onChange]);

  const pauseLiveTracking = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    logGpsDiagnostic('Paused live watchPosition');
    setLiveState('PAUSED');
    setTrackingBanner('paused');
    onChange({
      ...latestValueRef.current,
      trackingEnabled: false,
      trackingStatus: 'PAUSED',
    });
  }, [onChange]);

  const startLiveTracking = useCallback(() => {
    if (!consentChecked) {
      return;
    }
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus('unavailable');
      setPermissionState('unsupported');
      recordPermissionTelemetry('unavailable');
      setShowMap(true);
      return;
    }
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setStatus('insecure');
      setPermissionState('insecure');
      setShowMap(true);
      return;
    }
    if (isGeolocationBlockedByPolicy()) {
      setStatus('policy_blocked');
      setPermissionState('policy_blocked');
      recordPermissionTelemetry('denied');
      setShowMap(true);
      return;
    }

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    logGpsDiagnostic('Starting continuous watchPosition', HIGH_ACCURACY_GEO_OPTIONS as Record<string, unknown>);
    setLiveState('ACTIVE');
    setTrackingBanner('active');
    setStatus('detecting');
    setShowMap(true);

    onChange({
      ...latestValueRef.current,
      trackingEnabled: true,
      trackingStatus: 'ACTIVE',
      consentGranted: true,
    });

    const id = navigator.geolocation.watchPosition(
      (pos) => {
        setPermissionState('granted');
        recordPermissionTelemetry('granted');
        void applyCoordinates(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.accuracy ?? null,
          'LIVE_TRACKING',
          {
            isDeviceFix: true,
            timestampMs: pos.timestamp,
            preserveManualPin: latestValueRef.current.source === 'MANUAL',
            skipGeocodeIfRecent: true,
            isUpdate: true,
          }
        );
      },
      (err) => {
        const kind = classifyGeolocationError(err);
        setStatus(kind);
        if (kind === 'denied' || kind === 'policy_blocked') {
          setPermissionState(kind);
          recordPermissionTelemetry('denied');
          stopLiveTracking();
        } else if (kind === 'timeout') {
          recordPermissionTelemetry('timeout');
        } else {
          recordPermissionTelemetry('unavailable');
        }
      },
      HIGH_ACCURACY_GEO_OPTIONS
    );
    watchIdRef.current = id;
  }, [applyCoordinates, consentChecked, onChange, recordPermissionTelemetry, stopLiveTracking]);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  const handleRecenterToDevice = () => {
    if (value.deviceLatitude !== null && value.deviceLongitude !== null) {
      setCameraFocus({ lat: value.deviceLatitude, lng: value.deviceLongitude });
    } else if (value.latitude !== null && value.longitude !== null) {
      setCameraFocus({ lat: value.latitude, lng: value.longitude });
    } else {
      handleDetectGps(false);
    }
  };

  const handleVerifyPinnedLocation = async () => {
    if (value.latitude === null || value.longitude === null) return;
    setVerifyingLocation(true);
    try {
      const geo = await reverseGeocode(value.latitude, value.longitude, language);
      onChange({
        ...value,
        villageArea: geo.villageName || value.villageArea,
        panchayat: geo.panchayatName || value.panchayat,
        taluk: geo.taluk || value.taluk,
        district: geo.district || value.district,
        state: geo.state || value.state,
        pincode: geo.pincode || value.pincode,
        country: geo.country || value.country,
        reverseDistrict: geo.district || value.reverseDistrict,
        reverseVillage: geo.villageName || value.reverseVillage,
        addressLine: geo.addressLine || value.addressLine,
        locationVerified: true,
        lastUpdatedAt: new Date().toISOString(),
      });
      if (geo.addressLine) {
        onAddressAutofill({
          addressLine: geo.addressLine,
          villageName: geo.villageName,
        });
      }
      setStatus('updated');
    } catch {
      setGeocodeOfflineNotice(true);
    } finally {
      setVerifyingLocation(false);
    }
  };

  const handleClearLocation = () => {
    userClearedRef.current = true;
    if (liveState !== 'STOPPED') {
      stopLiveTracking();
    }
    setTrackingBanner(null);
    setGeocodeOfflineNotice(false);
    setStatus('idle');
    setCameraFocus(null);
    onChange({
      latitude: null,
      longitude: null,
      deviceLatitude: null,
      deviceLongitude: null,
      accuracy: null,
      source: 'NONE',
      villageArea: '',
      panchayat: '',
      taluk: '',
      district: '',
      state: '',
      pincode: '',
      country: '',
      reverseDistrict: '',
      reverseVillage: '',
      addressLine: '',
      locationVerified: false,
      trackingEnabled: false,
      trackingStatus: 'STOPPED',
      consentGranted: consentChecked,
      lastUpdatedAt: null,
    });
  };

  const hasCoords = value.latitude !== null && value.longitude !== null;
  const hasDeviceCoords = value.deviceLatitude !== null && value.deviceLongitude !== null;
  const isBusy = status === 'detecting' || status === 'geocoding' || verifyingLocation;
  const isErrorStatus =
    status === 'denied' ||
    status === 'policy_blocked' ||
    status === 'insecure' ||
    status === 'unsupported' ||
    status === 'timeout' ||
    status === 'unavailable';
  const isPoorAccuracy = value.accuracy !== null && value.accuracy > 100;

  const handleCopyCoordinates = async () => {
    if (!hasCoords) return;
    try {
      await navigator.clipboard.writeText(buildCoordinatesText(value.latitude!, value.longitude!));
      setCoordsCopied(true);
      setTimeout(() => setCoordsCopied(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleShareLocation = async () => {
    if (!hasCoords) return;
    const url = buildGoogleMapsViewUrl(value.latitude!, value.longitude!);
    const shareText = `${value.addressLine || value.villageArea || 'Gram Seva Location'} — ${url}`;
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: 'Gram Seva Complaint GPS Location',
          text: shareText,
          url,
        });
      } else {
        await navigator.clipboard.writeText(shareText);
      }
      setSharedFeedback(true);
      setTimeout(() => setSharedFeedback(false), 2200);
    } catch {
      // User dismissed share sheet
    }
  };

  const accuracyLabel = (() => {
    if (value.accuracy === null) return value.source === 'MANUAL' ? t('gps.manualPin') : '—';
    const quality =
      value.accuracy <= 30
        ? t('gps.statusHighAccuracy')
        : value.accuracy <= 100
          ? t('gps.accuracyModerate')
          : t('gps.statusLowAccuracy');
    return `±${Math.round(value.accuracy)} m (${quality})`;
  })();

  const statusText = (() => {
    if (
      liveState === 'ACTIVE' &&
      status !== 'detecting' &&
      !isErrorStatus
    ) {
      return t('gps.statusLiveActive');
    }
    if (liveState === 'PAUSED' && !isErrorStatus) {
      return t('gps.statusLivePaused');
    }
    switch (status) {
      case 'detecting':
        return t('gps.statusDetecting');
      case 'geocoding':
        return t('gps.statusGeocoding');
      case 'detected':
        return hasDeviceCoords ? t('gps.statusConnected') : t('gps.statusDetected');
      case 'updated':
        return t('gps.statusUpdated');
      case 'manual':
        return t('gps.statusManual');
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
        return trackingBanner === 'stopped' ? t('gps.statusLiveStopped') : t('gps.statusIdle');
    }
  })();

  const permissionLabel = (() => {
    switch (permissionState) {
      case 'granted':
        return t('gps.permissionGranted');
      case 'denied':
        return t('gps.statusDenied');
      case 'policy_blocked':
        return t('gps.statusPolicyBlocked');
      case 'insecure':
        return t('gps.statusInsecure');
      case 'unsupported':
        return t('gps.statusUnavailable');
      default:
        return t('gps.permissionPrompt');
    }
  })();

  const devicePosition = hasDeviceCoords
    ? { lat: value.deviceLatitude!, lng: value.deviceLongitude! }
    : null;
  const complaintPinPosition = hasCoords
    ? { lat: value.latitude!, lng: value.longitude! }
    : null;
  const standaloneHref = typeof window !== 'undefined' ? window.location.href : '/';

  return (
    <div className="rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-4 sm:p-5 space-y-4 transition-colors">
      {/* Header + Action Buttons */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9] flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[#168C83] dark:text-[#2DD4BF] shrink-0" aria-hidden="true" />
              <span>{t('gps.panelTitle')}</span>
            </p>
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                liveState === 'ACTIVE' && !isErrorStatus
                  ? 'border-[#168C83]/45 bg-[#168C83]/12 text-[#168C83] dark:text-[#2DD4BF]'
                  : liveState === 'PAUSED' && !isErrorStatus
                    ? 'border-[#E5A12C]/50 bg-[#E5A12C]/12 text-[#9A6700] dark:text-[#FBBF24]'
                    : hasCoords && !isErrorStatus
                      ? 'border-[#269B65]/40 bg-[#269B65]/10 text-[#1D7D50] dark:text-[#34D399]'
                      : isErrorStatus
                        ? 'border-[#D9534F]/40 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5]'
                        : 'border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] text-[#526170] dark:text-[#CBD5E1]'
              }`}
            >
              {status === 'detecting' ? (
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
              ) : liveState === 'ACTIVE' && !isErrorStatus ? (
                <Radio className="w-3 h-3" aria-hidden="true" />
              ) : null}
              <span>{statusText}</span>
            </span>
          </div>
          <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1">
            {t('gps.panelSubtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleDetectGps(hasCoords)}
            disabled={isBusy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
          >
            {status === 'detecting' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{hasCoords ? t('gps.refreshBtn') : t('gps.getCurrentBtn')}</span>
          </button>

          {isErrorStatus && (
            <button
              type="button"
              onClick={() => handleDetectGps(true)}
              disabled={isBusy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#F4A340] hover:bg-[#E0922E] text-[#172B3A] text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('gps.retryBtn')}</span>
            </button>
          )}

          {liveState === 'ACTIVE' ? (
            <>
              <button
                type="button"
                onClick={pauseLiveTracking}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#E5A12C]/50 bg-[#E5A12C]/12 text-[#9A6700] dark:text-[#FBBF24] hover:bg-[#E5A12C]/20 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('gps.pauseLiveBtn')}</span>
              </button>
              <button
                type="button"
                onClick={stopLiveTracking}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#D9534F]/50 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5] hover:bg-[#D9534F]/20 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                <span>{t('gps.stopLiveBtn')}</span>
              </button>
            </>
          ) : liveState === 'PAUSED' ? (
            <>
              <button
                type="button"
                onClick={startLiveTracking}
                disabled={!consentChecked}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#168C83] bg-[#168C83]/12 text-[#168C83] dark:text-[#2DD4BF] text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('gps.resumeLiveBtn')}</span>
              </button>
              <button
                type="button"
                onClick={stopLiveTracking}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#D9534F]/50 bg-[#D9534F]/10 text-[#B93D3A] dark:text-[#FCA5A5] hover:bg-[#D9534F]/20 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                <span>{t('gps.stopLiveBtn')}</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={startLiveTracking}
              disabled={!consentChecked}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] text-[#173B57] dark:text-[#2DD4BF] hover:border-[#168C83] disabled:opacity-50 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              <Radio className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('gps.startLiveBtn')}</span>
            </button>
          )}

          {hasCoords && (
            <>
              <button
                type="button"
                onClick={handleVerifyPinnedLocation}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#168C83] text-xs font-semibold text-[#168C83] dark:text-[#2DD4BF] transition-colors whitespace-nowrap cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('gps.verifyLocationBtn')}</span>
              </button>
              <button
                type="button"
                onClick={handleClearLocation}
                disabled={isBusy}
                aria-label={t('gps.clearBtn')}
                className="inline-flex items-center gap-1 px-2.5 py-2.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#D9534F] text-xs font-medium text-[#526170] dark:text-[#CBD5E1] hover:text-[#B93D3A] dark:hover:text-[#F87171] transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </>
          )}

          {!showMap && (
            <button
              type="button"
              onClick={() => setShowMap(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#168C83] text-xs font-semibold text-[#173B57] dark:text-[#2DD4BF] transition-colors whitespace-nowrap cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('gps.pickOnMapBtn')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Explicit revocable tracking consent */}
      <label className="flex items-start gap-2 text-[11px] text-[#526170] dark:text-[#94A3B8] cursor-pointer select-none">
        <input
          type="checkbox"
          checked={consentChecked}
          onChange={(e) => {
            const next = e.target.checked;
            setConsentChecked(next);
            if (!next && liveState !== 'STOPPED') {
              stopLiveTracking();
            } else {
              onChange({ ...latestValueRef.current, consentGranted: next });
            }
          }}
          className="mt-0.5 rounded border-[#DCE5EC] text-[#168C83] focus:ring-[#168C83]"
        />
        <span>{t('gps.consentCheckboxText')}</span>
      </label>

      {/* Google Places Search Bar */}
      <PlaceSearchBox
        language={language}
        placeholder={t('gps.searchPlacePlaceholder')}
        onSelectLocation={handleSelectSearchedPlace}
      />

      {/* Positive GPS confirmation banner */}
      {hasCoords && !isErrorStatus && !isPoorAccuracy && (
        <div
          role="status"
          className="rounded-lg border border-[#269B65]/35 bg-[#269B65]/10 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-[#1D7D50] dark:text-[#34D399]"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="font-medium truncate">
              {liveState === 'ACTIVE'
                ? t('gps.liveTrackingNotice')
                : status === 'updated'
                  ? t('gps.statusUpdated')
                  : t('gps.detectedSuccessBanner')}
            </span>
          </div>
          {value.lastUpdatedAt && (
            <span className="font-mono text-[11px] shrink-0 tabular-nums">
              {formatDate(value.lastUpdatedAt, {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          )}
        </div>
      )}

      {/* Poor accuracy warning */}
      {hasCoords && isPoorAccuracy && (
        <div
          role="status"
          className="rounded-lg border border-[#E5A12C]/50 bg-[#E5A12C]/10 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[#172B3A] dark:text-[#FDE68A]"
        >
          <AlertCircle className="w-4 h-4 text-[#E5A12C] shrink-0 mt-0.5" aria-hidden="true" />
          <span>{t('gps.lowAccuracyWarning', { meters: Math.round(value.accuracy || 0) })}</span>
        </div>
      )}

      {/* Offline / Geocoding fallback notice */}
      {(isOffline || geocodeOfflineNotice) && (
        <div
          role="status"
          className="rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] px-3.5 py-2.5 flex items-center gap-2 text-xs text-[#526170] dark:text-[#CBD5E1]"
        >
          <WifiOff className="w-4 h-4 text-[#E5A12C] shrink-0" aria-hidden="true" />
          <span>{t('gps.offlineRetainNotice')}</span>
        </div>
      )}

      {/* Granular Geolocation Error Guidance */}
      {isErrorStatus && (
        <div
          role="status"
          className="rounded-lg border border-[#E5A12C]/50 bg-[#E5A12C]/10 dark:bg-[#E5A12C]/15 px-3.5 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-xs text-[#172B3A] dark:text-[#FDE68A]"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-[#E5A12C] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1.5">
              <p className="font-semibold">
                {status === 'denied'
                  ? t('gps.statusDeniedMessage')
                  : status === 'policy_blocked'
                    ? t('gps.policyBlockedMessage')
                    : status === 'insecure'
                      ? t('gps.insecureContextMessage')
                      : status === 'timeout'
                        ? t('gps.timeoutMessage')
                        : t('gps.unavailableMessage')}
              </p>
              <p className="text-[#526170] dark:text-[#CBD5E1] leading-relaxed">
                {t('gps.enableHelp')}
              </p>
              {status === 'denied' && (
                <p className="text-[11px] text-[#526170] dark:text-[#94A3B8]">
                  {t('gps.androidChromeHelp')}
                </p>
              )}
              {(status === 'policy_blocked' || (status === 'denied' && isEmbeddedIframe())) && (
                <div className="pt-0.5">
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
          </div>
          <button
            type="button"
            onClick={() => handleDetectGps(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] text-[11px] font-semibold text-[#173B57] dark:text-[#2DD4BF] shrink-0 self-start cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
            <span>{t('gps.retryBtn')}</span>
          </button>
        </div>
      )}

      {/* Interactive Google Map with User Blue Marker & Draggable Red Complaint Pin */}
      {showMap && (
        <div className="space-y-2.5">
          {!GOOGLE_MAPS_API_KEY ? (
            <div className="w-full h-56 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] flex flex-col items-center justify-center p-6 text-center text-xs text-[#526170] dark:text-[#94A3B8]">
              <MapPin className="w-7 h-7 text-[#168C83] mb-2" aria-hidden="true" />
              <p className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                {t('gps.mapKeyMissing')}
              </p>
            </div>
          ) : (
            <div className="relative w-full h-64 sm:h-72 rounded-lg overflow-hidden border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330]">
              <GoogleMap
                id={PICKER_MAP_ID}
                mapId="DEMO_MAP_ID"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                defaultCenter={complaintPinPosition || devicePosition || DEFAULT_VIEWPORT_CENTER}
                defaultZoom={complaintPinPosition || devicePosition ? 16 : 12}
                mapTypeId={mapType}
                gestureHandling="greedy"
                disableDefaultUI={true}
                onClick={(evt) => {
                  const latLng = evt.detail?.latLng;
                  if (!latLng) return;
                  void applyCoordinates(latLng.lat, latLng.lng, null, 'MANUAL', {
                    isDeviceFix: false,
                    timestampMs: Date.now(),
                    isUpdate: true,
                  });
                }}
              >
                <MapCameraSync mapId={PICKER_MAP_ID} center={cameraFocus} zoom={16} />

                {devicePosition && (
                  <>
                    <MapCircleOverlay
                      mapId={PICKER_MAP_ID}
                      center={devicePosition}
                      radiusMeters={value.accuracy}
                    />
                    <AdvancedMarker
                      position={devicePosition}
                      title={t('gps.legendUserLocation')}
                    >
                      <Pin
                        background="#2563EB"
                        borderColor="#FFFFFF"
                        glyphColor="#FFFFFF"
                      />
                    </AdvancedMarker>
                  </>
                )}

                {complaintPinPosition && (
                  <AdvancedMarker
                    position={complaintPinPosition}
                    draggable={true}
                    title={t('gps.legendComplaintPin')}
                    onDragEnd={(evt) => {
                      const latLng = evt.latLng;
                      if (!latLng) return;
                      void applyCoordinates(latLng.lat(), latLng.lng(), null, 'MANUAL', {
                        isDeviceFix: false,
                        timestampMs: Date.now(),
                        isUpdate: true,
                      });
                    }}
                  >
                    <Pin
                      background="#DC2626"
                      borderColor="#FFFFFF"
                      glyphColor="#FFFFFF"
                    />
                  </AdvancedMarker>
                )}
              </GoogleMap>

              <div className="absolute top-3 left-3 z-10">
                <MapTypeSelector value={mapType} onChange={setMapType} />
              </div>

              <div className="absolute bottom-3 right-3 z-10">
                <MapOverlayControls
                  mapId={PICKER_MAP_ID}
                  recenterTarget={complaintPinPosition || devicePosition}
                  onLocateClick={handleRecenterToDevice}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#526170] dark:text-[#94A3B8]">
            <span>{t('gps.dragHint')}</span>
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB] border border-white inline-block" aria-hidden="true" />
                <span>{t('gps.legendUserLocation')}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] border border-white inline-block" aria-hidden="true" />
                <span>{t('gps.legendComplaintPin')}</span>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Google Maps External Navigation & Sharing Quick Actions */}
      {hasCoords && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <a
            href={buildGoogleMapsViewUrl(value.latitude!, value.longitude!)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#168C83] text-xs font-semibold text-[#173B57] dark:text-[#2DD4BF]"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('gps.viewMyLocationGoogleMaps')}</span>
          </a>
          <a
            href={buildGoogleMapsDirectionsUrl(value.latitude!, value.longitude!, {
              originLat: value.deviceLatitude,
              originLng: value.deviceLongitude,
              travelMode: 'driving',
            })}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F4A340] hover:bg-[#E0922E] text-xs font-semibold text-[#172B3A]"
          >
            <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('gps.navigateToComplaint')}</span>
          </a>
          <button
            type="button"
            onClick={() => void handleShareLocation()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#168C83] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] cursor-pointer"
          >
            {sharedFeedback ? (
              <Check className="w-3.5 h-3.5 text-[#269B65]" aria-hidden="true" />
            ) : (
              <Share2 className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
            )}
            <span>{sharedFeedback ? t('gps.sharedNotice') : t('gps.shareLocationBtn')}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyCoordinates()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#168C83] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] cursor-pointer"
          >
            {coordsCopied ? (
              <Check className="w-3.5 h-3.5 text-[#269B65]" aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
            )}
            <span>{coordsCopied ? t('fileComplaint.copied') : t('gps.copyCoordinatesBtn')}</span>
          </button>
        </div>
      )}

      {/* Selected & Current GPS Metadata Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 pt-1 text-xs">
        <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.selectedCoordinates')}
          </span>
          <span className="font-mono font-semibold text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
            {hasCoords ? `${value.latitude!.toFixed(6)}, ${value.longitude!.toFixed(6)}` : '—'}
          </span>
        </div>

        <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.currentDeviceCoordinates')}
          </span>
          <span className="font-mono font-semibold text-[#2563EB] dark:text-[#60A5FA] tabular-nums">
            {hasDeviceCoords
              ? `${value.deviceLatitude!.toFixed(6)}, ${value.deviceLongitude!.toFixed(6)}`
              : '—'}
          </span>
        </div>

        <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.accuracy')}
          </span>
          <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
            {accuracyLabel}
          </span>
        </div>

        <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.permissionLabel')}
          </span>
          <span className="font-semibold text-[#173B57] dark:text-[#2DD4BF] truncate block">
            {permissionLabel}
          </span>
        </div>

        <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2 col-span-2 sm:col-span-3 lg:col-span-4">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.currentAddressLabel')}
          </span>
          <span className="font-medium text-[#172B3A] dark:text-[#F1F5F9] block break-words">
            {value.addressLine || '—'}
          </span>
        </div>

        <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.villageArea')}
          </span>
          <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] truncate block">
            {value.villageArea || '—'}
          </span>
        </div>

        <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.panchayat')}
          </span>
          <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] truncate block">
            {value.panchayat || '—'}
          </span>
        </div>

        <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.taluk')}
          </span>
          <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] truncate block">
            {value.taluk || '—'}
          </span>
        </div>

        <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.district')}
          </span>
          <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] truncate block">
            {value.district || '—'}
          </span>
        </div>

        <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.state')}
          </span>
          <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] truncate block">
            {value.state || '—'}
          </span>
        </div>

        <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.pincode')}
          </span>
          <span className="font-mono font-semibold text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
            {value.pincode || '—'}
          </span>
        </div>

        <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.country')}
          </span>
          <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] truncate block">
            {value.country || '—'}
          </span>
        </div>

        <div className="rounded-lg bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] px-3 py-2">
          <span className="block text-[11px] text-[#526170] dark:text-[#94A3B8]">
            {t('gps.lastUpdatedLabel')}
          </span>
          <span className="font-mono font-semibold text-[#172B3A] dark:text-[#F1F5F9] tabular-nums truncate block">
            {value.lastUpdatedAt
              ? formatDate(value.lastUpdatedAt, {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })
              : '—'}
          </span>
        </div>
      </div>
    </div>
  );
}
