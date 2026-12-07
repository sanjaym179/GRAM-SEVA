import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Crosshair,
  ExternalLink,
  Eye,
  Loader2,
  Locate,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  Phone,
  RotateCcw,
  User,
  UserCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '../context/LanguageContext';
import {
  buildCoordinatesText,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsViewUrl,
  updateAdminComplaint,
} from '../services/api';
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_PRIORITIES,
  COMPLAINT_STATUSES,
  DEPARTMENTS,
  type ComplaintStatus,
  type ComplaintSummary,
  type DashboardStats,
  type LocationAnalytics,
} from '../types/complaint';
import {
  MapOverlayControls,
  MapTypeSelector,
  type GoogleMapTypeId,
  useGoogleMapsAvailable,
} from './GoogleMapsControls';
import { LeafletAdminTrackingMap } from './LeafletOsmMaps';
import { StatusIndicator } from './StatusIndicator';

const ADMIN_MAP_ID = 'admin-gps-tracking-map';
const DEFAULT_MAP_CENTER = { lat: 23.3142, lng: 77.4321 };

const STATUS_PIN_COLORS: Record<ComplaintStatus, string> = {
  Submitted: '#DC2626',
  'Under Review': '#168C83',
  Assigned: '#EA580C',
  'In Progress': '#7C3AED',
  Resolved: '#16A34A',
  Rejected: '#64748B',
};

const LIVE_CITIZEN_PIN_COLOR = '#2563EB';

type TravelMode = 'driving' | 'walking' | 'bicycling';
type GpsScopeFilter = 'ALL' | 'ACTIVE_LIVE' | 'TAGGED' | 'UNTAGGED';

function isSafeImagePath(src: string | null): boolean {
  if (!src) return false;
  return src.startsWith('/uploads/') || src.startsWith('/src/assets/images/');
}

function hasLiveCitizenLocation(c: ComplaintSummary): boolean {
  const statusActive =
    c.trackingStatus === 'ACTIVE' ||
    c.trackingStatus === 'PAUSED' ||
    Boolean(c.trackingEnabled);
  return (
    statusActive &&
    c.liveLatitude !== null &&
    c.liveLatitude !== undefined &&
    c.liveLongitude !== null &&
    c.liveLongitude !== undefined
  );
}

function getEffectiveCoordinates(c: ComplaintSummary): {
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  isLive: boolean;
} {
  const isLive = hasLiveCitizenLocation(c);
  return {
    lat: isLive ? c.liveLatitude! : c.latitude,
    lng: isLive ? c.liveLongitude! : c.longitude,
    accuracy: isLive ? (c.liveAccuracy ?? c.locationAccuracy) : c.locationAccuracy,
    isLive,
  };
}

function AdminMapViewportSync({
  fitPoints,
  fitTrigger,
}: {
  fitPoints: Array<{ lat: number; lng: number }>;
  fitTrigger: number;
}) {
  const map = useMap(ADMIN_MAP_ID);
  const lastTriggerRef = useRef<number>(-1);

  useEffect(() => {
    if (!map || fitPoints.length === 0) return;
    if (lastTriggerRef.current === fitTrigger) return;
    lastTriggerRef.current = fitTrigger;

    if (fitPoints.length === 1) {
      map.panTo(fitPoints[0]);
      map.setZoom(15);
      return;
    }

    if (typeof google !== 'undefined') {
      const bounds = new google.maps.LatLngBounds();
      for (const pt of fitPoints) {
        bounds.extend(pt);
      }
      map.fitBounds(bounds, 48);
    }
  }, [map, fitPoints, fitTrigger]);

  return null;
}

export interface MapFilterState {
  gpsFilter: GpsScopeFilter;
  village: string;
  district: string;
  category: string;
  priority: string;
  status: string;
  dateFrom: string;
  dateTo: string;
}

interface AdminGpsTrackingSectionProps {
  token: string;
  allComplaints: ComplaintSummary[];
  stats?: DashboardStats | null;
  wsConnected: boolean;
  onInspectComplaint: (complaint: ComplaintSummary) => void;
  onComplaintMutated: (updated?: ComplaintSummary | null) => Promise<void>;
}

const FILTER_INPUT_CLASS =
  'w-full px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-xs text-[#172B3A] dark:text-[#F1F5F9] bg-white dark:bg-[#1D2D3D] focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83] transition-colors';

export function AdminGpsTrackingSection({
  token,
  allComplaints,
  stats,
  wsConnected,
  onInspectComplaint,
  onComplaintMutated,
}: AdminGpsTrackingSectionProps) {
  const { t } = useTranslation();
  const googleMapsAvailable = useGoogleMapsAvailable();
  const {
    translateCategory,
    translatePriority,
    translateStatus,
    translateDepartment,
    formatDate,
  } = useLanguage();

  const [mapFilters, setMapFilters] = useState<MapFilterState>({
    gpsFilter: 'ALL',
    village: 'ALL',
    district: 'ALL',
    category: 'ALL',
    priority: 'ALL',
    status: 'ALL',
    dateFrom: '',
    dateTo: '',
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [infoWindowMarker, setInfoWindowMarker] = useState<{
    complaintId: string;
    kind: 'submitted' | 'live';
    position: { lat: number; lng: number };
  } | null>(null);
  const [mapType, setMapType] = useState<GoogleMapTypeId>('roadmap');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fitTrigger, setFitTrigger] = useState(0);

  // Navigation options
  const [travelMode, setTravelMode] = useState<TravelMode>('driving');
  const [useAdminOrigin, setUseAdminOrigin] = useState(false);
  const [adminOrigin, setAdminOrigin] = useState<{ lat: number; lng: number } | null>(null);
  const [locatingAdmin, setLocatingAdmin] = useState(false);
  const [coordsCopied, setCoordsCopied] = useState(false);

  // Quick update / assignment state inside side panel
  const [actionMode, setActionMode] = useState<'none' | 'status' | 'assign'>('none');
  const [quickStatus, setQuickStatus] = useState<ComplaintStatus>('Submitted');
  const [quickDept, setQuickDept] = useState('');
  const [quickOfficer, setQuickOfficer] = useState('');
  const [quickRemarks, setQuickRemarks] = useState('');
  const [savingAction, setSavingAction] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [panelImgError, setPanelImgError] = useState(false);

  // Derive distinct village and district lists using Record/Set (never `new Map()`)
  const { villages, districts } = useMemo(() => {
    const vSet = new Set<string>();
    const dSet = new Set<string>();
    for (const c of allComplaints) {
      if (c.villageName?.trim()) vSet.add(c.villageName.trim());
      if (c.district?.trim()) dSet.add(c.district.trim());
    }
    return {
      villages: Array.from(vSet).sort((a, b) => a.localeCompare(b)),
      districts: Array.from(dSet).sort((a, b) => a.localeCompare(b)),
    };
  }, [allComplaints]);

  // Filter complaints dynamically
  const filteredComplaints = useMemo(() => {
    return allComplaints.filter((c) => {
      if (mapFilters.gpsFilter === 'ACTIVE_LIVE' && !hasLiveCitizenLocation(c)) return false;
      if (mapFilters.gpsFilter === 'TAGGED' && (c.latitude === null || c.longitude === null)) {
        return false;
      }
      if (mapFilters.gpsFilter === 'UNTAGGED' && c.latitude !== null && c.longitude !== null) {
        return false;
      }
      if (mapFilters.village !== 'ALL' && c.villageName !== mapFilters.village) return false;
      if (mapFilters.district !== 'ALL' && (c.district || '') !== mapFilters.district) return false;
      if (mapFilters.category !== 'ALL' && c.category !== mapFilters.category) return false;
      if (mapFilters.priority !== 'ALL' && c.priority !== mapFilters.priority) return false;
      if (mapFilters.status !== 'ALL' && c.status !== mapFilters.status) return false;
      if (mapFilters.dateFrom) {
        if (c.createdAt < `${mapFilters.dateFrom}T00:00:00.000Z`) return false;
      }
      if (mapFilters.dateTo) {
        if (c.createdAt > `${mapFilters.dateTo}T23:59:59.999Z`) return false;
      }
      return true;
    });
  }, [allComplaints, mapFilters]);

  const gpsComplaints = useMemo(
    () =>
      filteredComplaints.filter((c) => {
        const eff = getEffectiveCoordinates(c);
        return eff.lat !== null && eff.lng !== null;
      }),
    [filteredComplaints]
  );

  // Collect all map coordinates (both submitted pins & live citizen positions) for Fit All bounds
  const allFitPoints = useMemo(() => {
    const pts: Array<{ lat: number; lng: number }> = [];
    for (const c of gpsComplaints) {
      if (c.latitude !== null && c.longitude !== null) {
        pts.push({ lat: c.latitude, lng: c.longitude });
      }
      if (hasLiveCitizenLocation(c)) {
        pts.push({ lat: c.liveLatitude!, lng: c.liveLongitude! });
      }
    }
    return pts;
  }, [gpsComplaints]);

  // Compute live GPS analytics matching filtered complaints + permission telemetry
  const analytics: LocationAnalytics = useMemo(() => {
    let gpsTaggedCount = 0;
    let withoutGpsCount = 0;
    let pendingCount = 0;
    let inProgressCount = 0;
    let resolvedCount = 0;
    let currentlySharingCount = 0;
    let activeTrackingSessionsCount = 0;
    let gpsVerificationSuccessCount = 0;
    let manualPinCount = 0;
    let resolvedGpsComplaintsCount = 0;

    const villageCountsRecord: Record<string, { count: number; gpsCount: number }> = {};

    for (const c of filteredComplaints) {
      const hasGps = c.latitude !== null && c.longitude !== null;
      if (hasGps) gpsTaggedCount++;
      else withoutGpsCount++;

      if (c.status === 'Resolved') {
        resolvedCount++;
        if (hasGps) resolvedGpsComplaintsCount++;
      } else if (c.status === 'In Progress') {
        inProgressCount++;
      } else if (c.status !== 'Rejected') {
        pendingCount++;
      }

      if (c.locationSource === 'MANUAL') {
        manualPinCount++;
      }
      if (c.verification?.gpsVerificationStatus === 'VERIFIED') {
        gpsVerificationSuccessCount++;
      }
      if (c.trackingStatus === 'ACTIVE' || c.trackingEnabled) {
        currentlySharingCount++;
      }
      if (
        c.trackingStatus === 'ACTIVE' ||
        c.trackingStatus === 'PAUSED' ||
        c.trackingEnabled
      ) {
        activeTrackingSessionsCount++;
      }

      if (c.villageName) {
        const prev = villageCountsRecord[c.villageName] || { count: 0, gpsCount: 0 };
        prev.count += 1;
        if (hasGps) prev.gpsCount += 1;
        villageCountsRecord[c.villageName] = prev;
      }
    }

    return {
      totalComplaints: filteredComplaints.length,
      gpsTaggedCount,
      gpsEnabledComplaints: gpsTaggedCount,
      withoutGpsCount,
      pendingCount,
      inProgressCount,
      resolvedCount,
      currentlySharingCount,
      gpsPermissionDeniedCount: stats?.gpsPermissionDeniedCount ?? 0,
      gpsVerificationSuccessCount,
      manualPinCount,
      activeTrackingSessionsCount,
      resolvedGpsComplaintsCount,
      villageCounts: Object.entries(villageCountsRecord)
        .map(([villageName, info]) => ({
          villageName,
          count: info.count,
          gpsCount: info.gpsCount,
        }))
        .sort((a, b) => b.count - a.count || a.villageName.localeCompare(b.villageName)),
      districts,
    };
  }, [filteredComplaints, districts, stats?.gpsPermissionDeniedCount]);

  // Keep selected complaint synchronized with live updates
  const selectedComplaint = useMemo(() => {
    if (selectedId) {
      const found = gpsComplaints.find((c) => c.complaintId === selectedId);
      if (found) return found;
    }
    return gpsComplaints[0] ?? null;
  }, [gpsComplaints, selectedId]);

  useEffect(() => {
    if (selectedComplaint) {
      setQuickStatus(selectedComplaint.status);
      setQuickDept(selectedComplaint.assignedDepartment || '');
      setQuickOfficer(selectedComplaint.assignedOfficer || '');
      setPanelImgError(false);
    }
  }, [
    selectedComplaint?.complaintId,
    selectedComplaint?.status,
    selectedComplaint?.assignedDepartment,
    selectedComplaint?.assignedOfficer,
  ]);

  const infoWindowComplaint = useMemo(() => {
    if (!infoWindowMarker) return null;
    return gpsComplaints.find((c) => c.complaintId === infoWindowMarker.complaintId) ?? null;
  }, [gpsComplaints, infoWindowMarker]);

  const handleFilterChange = (key: keyof MapFilterState, val: string) => {
    setMapFilters((prev) => ({ ...prev, [key]: val }));
    setFitTrigger((n) => n + 1);
  };

  const resetMapFilters = () => {
    setMapFilters({
      gpsFilter: 'ALL',
      village: 'ALL',
      district: 'ALL',
      category: 'ALL',
      priority: 'ALL',
      status: 'ALL',
      dateFrom: '',
      dateTo: '',
    });
    setFitTrigger((n) => n + 1);
  };

  const handleToggleAdminOrigin = () => {
    if (useAdminOrigin) {
      setUseAdminOrigin(false);
      return;
    }
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return;
    setLocatingAdmin(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setAdminOrigin({
          lat: Math.round(pos.coords.latitude * 1_000_000) / 1_000_000,
          lng: Math.round(pos.coords.longitude * 1_000_000) / 1_000_000,
        });
        setUseAdminOrigin(true);
        setLocatingAdmin(false);
      },
      () => {
        setLocatingAdmin(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  const handleCopyCoordinates = async (lat: number, lng: number) => {
    try {
      await navigator.clipboard.writeText(buildCoordinatesText(lat, lng));
      setCoordsCopied(true);
      setTimeout(() => setCoordsCopied(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleQuickActionSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedComplaint) return;
    setSavingAction(true);
    setActionFeedback(null);
    try {
      const res = await updateAdminComplaint(token, selectedComplaint.complaintId, {
        status: quickStatus,
        assignedDepartment: quickDept,
        assignedOfficer: quickOfficer,
        adminRemarks: quickRemarks,
      });
      await onComplaintMutated(res.complaint ?? null);
      setQuickRemarks('');
      setActionFeedback(t('admin.modal.updateSuccess'));
      setActionMode('none');
    } catch (err) {
      setActionFeedback((err as Error).message || t('admin.modal.updateError'));
    } finally {
      setSavingAction(false);
    }
  };

  const mapBoxClasses = isFullscreen
    ? 'fixed inset-0 z-50 bg-white dark:bg-[#0F1A24] p-4 sm:p-6 flex flex-col gap-4 overflow-y-auto'
    : 'bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-xl p-5 sm:p-6 space-y-5 transition-colors';

  return (
    <section aria-labelledby="gps-tracking-heading" className={mapBoxClasses}>
      {/* Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h2
              id="gps-tracking-heading"
              className="font-display font-bold text-lg sm:text-xl text-[#172B3A] dark:text-[#F1F5F9]"
            >
              {t('adminGps.title')}
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                wsConnected
                  ? 'border-[#269B65]/35 bg-[#269B65]/10 text-[#269B65] dark:text-[#34D399]'
                  : 'border-[#E5A12C]/40 bg-[#E5A12C]/10 text-[#9A6700] dark:text-[#FBBF24]'
              }`}
            >
              {wsConnected ? (
                <Wifi className="w-3 h-3" aria-hidden="true" />
              ) : (
                <WifiOff className="w-3 h-3" aria-hidden="true" />
              )}
              <span>{wsConnected ? t('adminGps.liveSync') : t('adminGps.reconnecting')}</span>
            </span>
          </div>
          <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1">
            {t('adminGps.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleToggleAdminOrigin}
            disabled={locatingAdmin}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
              useAdminOrigin
                ? 'border-[#168C83] bg-[#168C83]/12 text-[#168C83] dark:text-[#2DD4BF]'
                : 'border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] text-[#172B3A] dark:text-[#F1F5F9] hover:border-[#168C83]'
            }`}
          >
            {locatingAdmin ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Crosshair className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
            )}
            <span>
              {useAdminOrigin ? t('adminGps.adminOriginActive') : t('adminGps.useMyGpsOrigin')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFitTrigger((n) => n + 1)}
            disabled={allFitPoints.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] disabled:opacity-50 text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] transition-colors cursor-pointer"
          >
            <Locate className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
            <span>{t('adminGps.fitAll')}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] transition-colors cursor-pointer"
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                <span>{t('adminGps.exitFullscreen')}</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                <span>{t('adminGps.fullscreen')}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* 7 GPS Location Analytics KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] p-3">
          <p className="text-[11px] font-medium text-[#526170] dark:text-[#94A3B8]">
            {t('adminGps.kpiGpsEnabled')}
          </p>
          <p className="mt-1 font-display font-bold text-lg text-[#173B57] dark:text-[#2DD4BF] tabular-nums">
            {analytics.gpsEnabledComplaints ?? analytics.gpsTaggedCount}
          </p>
        </div>
        <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] p-3">
          <p className="text-[11px] font-medium text-[#526170] dark:text-[#94A3B8]">
            {t('adminGps.kpiCurrentlySharing')}
          </p>
          <p className="mt-1 font-display font-bold text-lg text-[#2563EB] dark:text-[#60A5FA] tabular-nums">
            {analytics.currentlySharingCount ?? 0}
          </p>
        </div>
        <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] p-3">
          <p className="text-[11px] font-medium text-[#526170] dark:text-[#94A3B8]">
            {t('adminGps.kpiActiveSessions')}
          </p>
          <p className="mt-1 font-display font-bold text-lg text-[#168C83] dark:text-[#2DD4BF] tabular-nums">
            {analytics.activeTrackingSessionsCount ?? 0}
          </p>
        </div>
        <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] p-3">
          <p className="text-[11px] font-medium text-[#526170] dark:text-[#94A3B8]">
            {t('adminGps.kpiPermissionDenied')}
          </p>
          <p className="mt-1 font-display font-bold text-lg text-[#D9534F] dark:text-[#F87171] tabular-nums">
            {analytics.gpsPermissionDeniedCount ?? 0}
          </p>
        </div>
        <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] p-3">
          <p className="text-[11px] font-medium text-[#526170] dark:text-[#94A3B8]">
            {t('adminGps.kpiVerificationSuccess')}
          </p>
          <p className="mt-1 font-display font-bold text-lg text-[#269B65] dark:text-[#34D399] tabular-nums">
            {analytics.gpsVerificationSuccessCount ?? 0}
          </p>
        </div>
        <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] p-3">
          <p className="text-[11px] font-medium text-[#526170] dark:text-[#94A3B8]">
            {t('adminGps.kpiManualPins')}
          </p>
          <p className="mt-1 font-display font-bold text-lg text-[#EA580C] dark:text-[#FB923C] tabular-nums">
            {analytics.manualPinCount ?? 0}
          </p>
        </div>
        <div className="rounded-lg bg-[#F4F7FA] dark:bg-[#1D2D3D] border border-[#DCE5EC] dark:border-[#283A4B] p-3 col-span-2 sm:col-span-2 lg:col-span-1">
          <p className="text-[11px] font-medium text-[#526170] dark:text-[#94A3B8]">
            {t('adminGps.kpiResolvedGps')}
          </p>
          <p className="mt-1 font-display font-bold text-lg text-[#16A34A] dark:text-[#34D399] tabular-nums">
            {analytics.resolvedGpsComplaintsCount ?? analytics.resolvedCount}
          </p>
        </div>
      </div>

      {/* Village-Wise Complaint Count Strip */}
      {analytics.villageCounts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-[#526170] dark:text-[#94A3B8] mr-1">
            {t('adminGps.villageWiseLabel')}
          </span>
          {analytics.villageCounts.map((vc) => {
            const active = mapFilters.village === vc.villageName;
            return (
              <button
                key={vc.villageName}
                type="button"
                onClick={() =>
                  handleFilterChange('village', active ? 'ALL' : vc.villageName)
                }
                className={`px-2.5 py-1 rounded-md border text-xs font-medium transition-colors tabular-nums cursor-pointer ${
                  active
                    ? 'bg-[#173B57] dark:bg-[#168C83] text-white border-[#173B57] dark:border-[#168C83]'
                    : 'bg-[#F4F7FA] dark:bg-[#1D2D3D] text-[#172B3A] dark:text-[#CBD5E1] border-[#DCE5EC] dark:border-[#283A4B] hover:border-[#168C83]'
                }`}
              >
                {vc.villageName}: {vc.count} ({vc.gpsCount} GPS)
              </button>
            );
          })}
        </div>
      )}

      {/* Map Filters Toolbar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-8 gap-2.5">
        <select
          value={mapFilters.gpsFilter}
          onChange={(e) => handleFilterChange('gpsFilter', e.target.value)}
          aria-label={t('adminGps.filterLiveAll')}
          className={FILTER_INPUT_CLASS}
        >
          <option value="ALL">{t('adminGps.filterLiveAll')}</option>
          <option value="ACTIVE_LIVE">{t('adminGps.filterActiveLiveOnly')}</option>
          <option value="TAGGED">{t('adminGps.filterGpsTaggedOnly')}</option>
          <option value="UNTAGGED">{t('adminGps.filterWithoutGpsOnly')}</option>
        </select>

        <select
          value={mapFilters.village}
          onChange={(e) => handleFilterChange('village', e.target.value)}
          aria-label={t('admin.filters.allVillages')}
          className={FILTER_INPUT_CLASS}
        >
          <option value="ALL">{t('admin.filters.allVillages')}</option>
          {villages.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>

        <select
          value={mapFilters.district}
          onChange={(e) => handleFilterChange('district', e.target.value)}
          aria-label={t('adminGps.allDistricts')}
          className={FILTER_INPUT_CLASS}
        >
          <option value="ALL">{t('adminGps.allDistricts')}</option>
          {districts.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        <select
          value={mapFilters.category}
          onChange={(e) => handleFilterChange('category', e.target.value)}
          aria-label={t('admin.filters.allCategories')}
          className={FILTER_INPUT_CLASS}
        >
          <option value="ALL">{t('admin.filters.allCategories')}</option>
          {COMPLAINT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {translateCategory(c)}
            </option>
          ))}
        </select>

        <select
          value={mapFilters.priority}
          onChange={(e) => handleFilterChange('priority', e.target.value)}
          aria-label={t('admin.filters.allPriorities')}
          className={FILTER_INPUT_CLASS}
        >
          <option value="ALL">{t('admin.filters.allPriorities')}</option>
          {COMPLAINT_PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {translatePriority(p)}
            </option>
          ))}
        </select>

        <select
          value={mapFilters.status}
          onChange={(e) => handleFilterChange('status', e.target.value)}
          aria-label={t('admin.filters.allStatuses')}
          className={FILTER_INPUT_CLASS}
        >
          <option value="ALL">{t('admin.filters.allStatuses')}</option>
          {COMPLAINT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {translateStatus(s)}
            </option>
          ))}
        </select>

        <input
          type="date"
          value={mapFilters.dateFrom}
          onChange={(e) => handleFilterChange('dateFrom', e.target.value)}
          aria-label={t('adminGps.dateFrom')}
          title={t('adminGps.dateFrom')}
          className={FILTER_INPUT_CLASS}
        />

        <div className="flex gap-2">
          <input
            type="date"
            value={mapFilters.dateTo}
            onChange={(e) => handleFilterChange('dateTo', e.target.value)}
            aria-label={t('adminGps.dateTo')}
            title={t('adminGps.dateTo')}
            className={`flex-1 min-w-0 ${FILTER_INPUT_CLASS}`}
          />
          <button
            type="button"
            onClick={resetMapFilters}
            aria-label={t('admin.filters.reset')}
            className="px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] text-xs font-medium text-[#526170] dark:text-[#CBD5E1] shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Main Interactive Map (Google Maps or OpenStreetMap Leaflet fallback) + Complaint Location Details Split */}
      <div className={`grid grid-cols-1 lg:grid-cols-12 gap-5 ${isFullscreen ? 'flex-1 min-h-0' : ''}`}>
        {/* Interactive Map */}
        <div className="lg:col-span-7 flex flex-col gap-3">
          {!googleMapsAvailable ? (
            <div className="relative rounded-xl overflow-hidden border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D]">
              <div className={`w-full ${isFullscreen ? 'h-[55vh] lg:h-[68vh]' : 'h-[360px] sm:h-[440px]'}`}>
                <LeafletAdminTrackingMap
                  items={gpsComplaints.map((c) => ({
                    complaintId: c.complaintId,
                    title: c.title,
                    citizenName: c.citizenName,
                    citizenCode: c.citizenCode,
                    categoryLabel: translateCategory(c.category),
                    villageName: c.villageName,
                    panchayat: c.panchayat,
                    statusLabel: translateStatus(c.status),
                    statusColor: STATUS_PIN_COLORS[c.status] || '#DC2626',
                    latitude: c.latitude,
                    longitude: c.longitude,
                    liveActive: hasLiveCitizenLocation(c),
                    liveLatitude: c.liveLatitude,
                    liveLongitude: c.liveLongitude,
                    trackingStatus: c.trackingStatus,
                  }))}
                  selectedComplaintId={selectedComplaint?.complaintId ?? null}
                  fitTrigger={fitTrigger}
                  isFullscreen={isFullscreen}
                  mapType={mapType}
                  travelMode={travelMode}
                  adminOrigin={useAdminOrigin ? adminOrigin : null}
                  ariaLabel={t('adminGps.mapAriaLabel')}
                  onMapTypeChange={setMapType}
                  onSelectComplaint={(cid) => {
                    setSelectedId(cid);
                    setActionMode('none');
                    setActionFeedback(null);
                  }}
                />
              </div>

              {gpsComplaints.length === 0 && (
                <div className="absolute inset-0 z-[450] bg-white/85 dark:bg-[#0F1A24]/85 flex flex-col items-center justify-center p-6 text-center pointer-events-none">
                  <MapPin className="w-8 h-8 text-[#526170] dark:text-[#94A3B8] mb-2" aria-hidden="true" />
                  <p className="text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    {t('adminGps.noMarkersTitle')}
                  </p>
                  <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1 max-w-xs">
                    {t('adminGps.noMarkersDesc')}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="relative rounded-xl overflow-hidden border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D]">
              <div
                className={`w-full ${isFullscreen ? 'h-[55vh] lg:h-[68vh]' : 'h-[360px] sm:h-[440px]'}`}
                aria-label={t('adminGps.mapAriaLabel')}
              >
                <GoogleMap
                  id={ADMIN_MAP_ID}
                  mapId="DEMO_MAP_ID"
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  defaultCenter={allFitPoints[0] || DEFAULT_MAP_CENTER}
                  defaultZoom={12}
                  mapTypeId={mapType}
                  gestureHandling="greedy"
                  disableDefaultUI={true}
                >
                  <AdminMapViewportSync fitPoints={allFitPoints} fitTrigger={fitTrigger} />

                  {gpsComplaints.map((c) => {
                    const isSelected = selectedComplaint?.complaintId === c.complaintId;
                    const hasSubmitted = c.latitude !== null && c.longitude !== null;
                    const liveActive = hasLiveCitizenLocation(c);
                    const statusColor = STATUS_PIN_COLORS[c.status] || '#DC2626';

                    return (
                      <div key={c.complaintId}>
                        {hasSubmitted && (
                          <AdvancedMarker
                            position={{ lat: c.latitude!, lng: c.longitude! }}
                            title={`${c.complaintId} · ${c.title}`}
                            zIndex={isSelected ? 50 : 10}
                            onClick={() => {
                              setSelectedId(c.complaintId);
                              setActionMode('none');
                              setActionFeedback(null);
                              setInfoWindowMarker({
                                complaintId: c.complaintId,
                                kind: 'submitted',
                                position: { lat: c.latitude!, lng: c.longitude! },
                              });
                            }}
                          >
                            <Pin
                              background={statusColor}
                              borderColor={isSelected ? '#F4A340' : '#FFFFFF'}
                              glyphColor="#FFFFFF"
                              scale={isSelected ? 1.2 : 1}
                            />
                          </AdvancedMarker>
                        )}

                        {liveActive && (
                          <AdvancedMarker
                            position={{ lat: c.liveLatitude!, lng: c.liveLongitude! }}
                            title={`${c.complaintId} · ${t('gps.liveCoordinatesLabel')}`}
                            zIndex={isSelected ? 60 : 30}
                            onClick={() => {
                              setSelectedId(c.complaintId);
                              setActionMode('none');
                              setActionFeedback(null);
                              setInfoWindowMarker({
                                complaintId: c.complaintId,
                                kind: 'live',
                                position: { lat: c.liveLatitude!, lng: c.liveLongitude! },
                              });
                            }}
                          >
                            <Pin
                              background={LIVE_CITIZEN_PIN_COLOR}
                              borderColor={isSelected ? '#F4A340' : '#FFFFFF'}
                              glyphColor="#FFFFFF"
                              scale={isSelected ? 1.25 : 1.05}
                            />
                          </AdvancedMarker>
                        )}
                      </div>
                    );
                  })}

                  {infoWindowMarker && infoWindowComplaint && (
                    <InfoWindow
                      position={infoWindowMarker.position}
                      onCloseClick={() => setInfoWindowMarker(null)}
                    >
                      <div className="min-w-[210px] max-w-[260px] p-1 space-y-1.5 text-xs text-[#172B3A]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-[#168C83]">
                            {infoWindowComplaint.complaintId}
                          </span>
                          <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[#F4F7FA]">
                            {infoWindowMarker.kind === 'live'
                              ? `${t('gps.liveCoordinatesLabel')} (${infoWindowComplaint.trackingStatus || 'ACTIVE'})`
                              : translateStatus(infoWindowComplaint.status)}
                          </span>
                        </div>
                        <p className="font-semibold text-sm leading-snug">
                          {infoWindowComplaint.title}
                        </p>
                        <p className="text-[11px] text-[#526170]">
                          {infoWindowComplaint.citizenName}
                          {infoWindowComplaint.citizenCode ? ` (${infoWindowComplaint.citizenCode})` : ''}
                        </p>
                        <p className="text-[11px] text-[#526170]">
                          {translateCategory(infoWindowComplaint.category)} · {infoWindowComplaint.villageName}
                          {infoWindowComplaint.panchayat ? `, ${infoWindowComplaint.panchayat}` : ''}
                        </p>
                        <p className="font-mono text-[11px] text-[#173B57] tabular-nums">
                          {infoWindowMarker.position.lat.toFixed(6)}, {infoWindowMarker.position.lng.toFixed(6)}
                        </p>
                        <div className="flex flex-wrap gap-2 pt-1">
                          <a
                            href={buildGoogleMapsViewUrl(
                              infoWindowMarker.position.lat,
                              infoWindowMarker.position.lng
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-[#168C83] hover:underline"
                          >
                            {t('adminGps.openGoogleMaps')} →
                          </a>
                          <a
                            href={buildGoogleMapsDirectionsUrl(
                              infoWindowMarker.position.lat,
                              infoWindowMarker.position.lng,
                              {
                                travelMode,
                                originLat: useAdminOrigin ? adminOrigin?.lat : null,
                                originLng: useAdminOrigin ? adminOrigin?.lng : null,
                              }
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-[#EA580C] hover:underline"
                          >
                            {t('adminGps.actionDirections')} →
                          </a>
                        </div>
                      </div>
                    </InfoWindow>
                  )}
                </GoogleMap>
              </div>

              <div className="absolute top-3 left-3 z-10">
                <MapTypeSelector value={mapType} onChange={setMapType} />
              </div>

              <div className="absolute bottom-3 right-3 z-10">
                <MapOverlayControls
                  mapId={ADMIN_MAP_ID}
                  fitPoints={allFitPoints}
                  onFitAllLabel={t('adminGps.fitAll')}
                />
              </div>

              {gpsComplaints.length === 0 && (
                <div className="absolute inset-0 z-20 bg-white/85 dark:bg-[#0F1A24]/85 flex flex-col items-center justify-center p-6 text-center pointer-events-none">
                  <MapPin className="w-8 h-8 text-[#526170] dark:text-[#94A3B8] mb-2" aria-hidden="true" />
                  <p className="text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                    {t('adminGps.noMarkersTitle')}
                  </p>
                  <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1 max-w-xs">
                    {t('adminGps.noMarkersDesc')}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Color-coded Marker Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-[#526170] dark:text-[#94A3B8] px-1">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#2563EB] dark:text-[#60A5FA]">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: LIVE_CITIZEN_PIN_COLOR }}
                aria-hidden="true"
              />
              <span>{t('adminGps.legendCitizenLive')}</span>
            </span>
            {COMPLAINT_STATUSES.map((st) => (
              <span key={st} className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: STATUS_PIN_COLORS[st] }}
                  aria-hidden="true"
                />
                <span>{translateStatus(st)}</span>
              </span>
            ))}
          </div>
        </div>

        {/* Selected Complaint Location Details Panel */}
        <div className="lg:col-span-5 rounded-xl border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] p-5 flex flex-col justify-between gap-4 overflow-y-auto max-h-[580px]">
          {!selectedComplaint ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-10">
              <Compass className="w-8 h-8 text-[#168C83] dark:text-[#2DD4BF] mb-3" aria-hidden="true" />
              <p className="font-display font-semibold text-sm text-[#172B3A] dark:text-[#F1F5F9]">
                {t('adminGps.selectMarkerTitle')}
              </p>
              <p className="text-xs text-[#526170] dark:text-[#94A3B8] mt-1 max-w-xs">
                {t('adminGps.selectMarkerDesc')}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Top ID + Status */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#DCE5EC] dark:border-[#283A4B]">
                <div className="min-w-0">
                  <p className="font-mono text-xs font-bold text-[#173B57] dark:text-[#2DD4BF] tabular-nums">
                    {selectedComplaint.complaintId} · {translateCategory(selectedComplaint.category)}
                  </p>
                  <h3 className="font-display font-bold text-base text-[#172B3A] dark:text-[#F1F5F9] mt-0.5 leading-snug">
                    {selectedComplaint.title}
                  </h3>
                </div>
                <div className="shrink-0">
                  <StatusIndicator status={selectedComplaint.status} />
                </div>
              </div>

              {actionFeedback && (
                <div className="rounded-lg border border-[#168C83]/40 bg-[#168C83]/10 dark:bg-[#168C83]/20 px-3 py-2 text-xs font-medium text-[#173B57] dark:text-[#F1F5F9] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#269B65] dark:text-[#34D399] shrink-0" aria-hidden="true" />
                  <span>{actionFeedback}</span>
                </div>
              )}

              {/* Details Grid */}
              {(() => {
                const eff = getEffectiveCoordinates(selectedComplaint);
                const liveActive = hasLiveCitizenLocation(selectedComplaint);
                return (
                  <div className="space-y-2.5 text-xs">
                    <div className="flex items-start gap-2">
                      <User className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF] shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <span className="text-[#526170] dark:text-[#94A3B8]">{t('admin.modal.citizen')} </span>
                        <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                          {selectedComplaint.citizenName}
                        </span>
                        {selectedComplaint.citizenCode && (
                          <span className="ml-1.5 font-mono text-[11px] text-[#168C83] dark:text-[#2DD4BF] tabular-nums">
                            ({selectedComplaint.citizenCode})
                          </span>
                        )}
                        <span className="ml-2 text-[#526170] dark:text-[#94A3B8]">
                          · {translatePriority(selectedComplaint.priority)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-start gap-2">
                      <Phone className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF] shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <span className="text-[#526170] dark:text-[#94A3B8]">{t('admin.modal.contact')} </span>
                        <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
                          {selectedComplaint.citizenMobileMasked || selectedComplaint.citizenMobile || '—'} ·{' '}
                          {selectedComplaint.citizenEmail || '—'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-start gap-2">
                      <MapPin className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF] shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="space-y-1">
                        <p className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                          {selectedComplaint.villageName}
                          {selectedComplaint.panchayat ? ` (${selectedComplaint.panchayat})` : ''}
                          {selectedComplaint.taluk ? `, ${selectedComplaint.taluk}` : ''}
                          {selectedComplaint.district ? `, ${selectedComplaint.district}` : ''}
                          {selectedComplaint.state ? `, ${selectedComplaint.state}` : ''}
                          {selectedComplaint.pincode ? ` - ${selectedComplaint.pincode}` : ''}
                          {selectedComplaint.country ? `, ${selectedComplaint.country}` : ''}
                        </p>
                        <p className="text-[#526170] dark:text-[#CBD5E1]">{selectedComplaint.location}</p>

                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-semibold text-[#173B57] dark:text-[#2DD4BF] tabular-nums">
                            {eff.lat?.toFixed(6)}, {eff.lng?.toFixed(6)}
                            {eff.accuracy !== null ? ` (±${Math.round(eff.accuracy)}m)` : ''}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                              liveActive
                                ? 'border-[#2563EB]/40 bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA]'
                                : 'border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] text-[#526170] dark:text-[#CBD5E1]'
                            }`}
                          >
                            {liveActive
                              ? `${t('gps.statusLiveActive')} (${selectedComplaint.trackingStatus || 'ACTIVE'})`
                              : selectedComplaint.trackingStatus === 'PAUSED'
                                ? t('gps.statusLivePaused')
                                : selectedComplaint.trackingStatus === 'EXPIRED'
                                  ? t('gps.statusLiveExpired')
                                  : t('gps.submittedPinLabel')}
                          </span>
                        </div>

                        {liveActive && selectedComplaint.latitude !== null && selectedComplaint.longitude !== null && (
                          <p className="font-mono text-[11px] text-[#526170] dark:text-[#94A3B8] tabular-nums">
                            {t('gps.submittedCoordinatesLabel')}: {selectedComplaint.latitude.toFixed(6)},{' '}
                            {selectedComplaint.longitude.toFixed(6)}
                          </p>
                        )}

                        {selectedComplaint.trackingExpiresAt && liveActive && (
                          <p className="font-mono text-[11px] text-[#526170] dark:text-[#94A3B8] tabular-nums">
                            {t('gps.sessionExpiresLabel')}:{' '}
                            {formatDate(selectedComplaint.trackingExpiresAt, {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </p>
                        )}

                        <p className="text-[11px] text-[#526170] dark:text-[#94A3B8]">
                          {t('verification.gpsStatus')}:{' '}
                          <strong className="text-[#172B3A] dark:text-[#F1F5F9]">
                            {selectedComplaint.verification?.gpsVerificationStatus ||
                              (selectedComplaint.locationSource === 'MANUAL'
                                ? t('gps.sourceManual')
                                : t('gps.sourceGps'))}
                          </strong>
                          {selectedComplaint.verification && (
                            <span>
                              {' · '}
                              {selectedComplaint.verification.riskLevel} ({selectedComplaint.verification.riskScore}/100)
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2">
                      <Calendar className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF] shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <span className="text-[#526170] dark:text-[#94A3B8]">{t('gps.lastUpdatedLabel')}: </span>
                        <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9] tabular-nums">
                          {formatDate(
                            selectedComplaint.lastLocationUpdatedAt || selectedComplaint.createdAt,
                            {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            }
                          )}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-start gap-2">
                      <Building2 className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF] shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <span className="text-[#526170] dark:text-[#94A3B8]">{t('adminGps.assignedOfficer')}: </span>
                        <span className="font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
                          {selectedComplaint.assignedOfficer || t('adminGps.unassignedOfficer')}
                        </span>
                        {selectedComplaint.assignedDepartment && (
                          <span className="text-[#526170] dark:text-[#94A3B8]">
                            {' '}· {translateDepartment(selectedComplaint.assignedDepartment)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Optional Issue Photo */}
              {isSafeImagePath(selectedComplaint.imagePath) && !panelImgError && (
                <div className="rounded-lg overflow-hidden border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] h-32">
                  <img
                    src={selectedComplaint.imagePath!}
                    alt={selectedComplaint.complaintId}
                    referrerPolicy="no-referrer"
                    onError={() => setPanelImgError(true)}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              {/* Travel Mode Selector */}
              <div className="flex items-center justify-between gap-2 text-[11px] bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] rounded-lg px-3 py-2">
                <span className="font-semibold text-[#526170] dark:text-[#94A3B8]">
                  {t('adminGps.travelModeLabel')}
                </span>
                <div className="inline-flex items-center gap-1">
                  {(['driving', 'walking', 'bicycling'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setTravelMode(mode)}
                      className={`px-2 py-0.5 rounded font-semibold transition-colors cursor-pointer ${
                        travelMode === mode
                          ? 'bg-[#173B57] dark:bg-[#168C83] text-white'
                          : 'text-[#526170] dark:text-[#CBD5E1] hover:bg-[#F4F7FA] dark:hover:bg-[#1D2D3D]'
                      }`}
                    >
                      {t(`adminGps.travelMode_${mode}`)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Inline Update / Staff Assignment Form */}
              {actionMode !== 'none' && (
                <form
                  onSubmit={handleQuickActionSubmit}
                  className="rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] p-3.5 space-y-3"
                >
                  {actionMode === 'status' ? (
                    <div>
                      <label className="block text-[11px] font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1">
                        {t('admin.modal.newStatus')}
                      </label>
                      <select
                        value={quickStatus}
                        onChange={(e) => setQuickStatus(e.target.value as ComplaintStatus)}
                        className={FILTER_INPUT_CLASS}
                      >
                        {COMPLAINT_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {translateStatus(s)}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <>
                      <div>
                        <label className="block text-[11px] font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1">
                          {t('admin.modal.assignedDept')}
                        </label>
                        <select
                          value={quickDept}
                          onChange={(e) => setQuickDept(e.target.value)}
                          className={FILTER_INPUT_CLASS}
                        >
                          <option value="">{translateDepartment('Unassigned')}</option>
                          {DEPARTMENTS.map((d) => (
                            <option key={d} value={d}>
                              {translateDepartment(d)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1">
                          {t('adminGps.officerInputLabel')}
                        </label>
                        <input
                          type="text"
                          value={quickOfficer}
                          onChange={(e) => setQuickOfficer(e.target.value)}
                          placeholder={t('adminGps.officerPlaceholder')}
                          className={FILTER_INPUT_CLASS}
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <label className="block text-[11px] font-semibold text-[#172B3A] dark:text-[#F1F5F9] mb-1">
                      {t('admin.modal.remarksLabel')}
                    </label>
                    <input
                      type="text"
                      value={quickRemarks}
                      onChange={(e) => setQuickRemarks(e.target.value)}
                      placeholder={t('admin.modal.remarksPlaceholder')}
                      className={FILTER_INPUT_CLASS}
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setActionMode('none')}
                      className="px-3 py-1.5 rounded-md border border-[#DCE5EC] dark:border-[#283A4B] text-xs font-medium text-[#526170] dark:text-[#CBD5E1] cursor-pointer"
                    >
                      {t('admin.deleteModal.cancel')}
                    </button>
                    <button
                      type="submit"
                      disabled={savingAction}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                    >
                      {savingAction && <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />}
                      <span>{t('admin.modal.saveUpdate')}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Navigation & Field Actions */}
              {(() => {
                const eff = getEffectiveCoordinates(selectedComplaint);
                const subLat = selectedComplaint.latitude ?? eff.lat;
                const subLng = selectedComplaint.longitude ?? eff.lng;
                const liveActive = hasLiveCitizenLocation(selectedComplaint);
                const originOpts = useAdminOrigin && adminOrigin
                  ? { originLat: adminOrigin.lat, originLng: adminOrigin.lng, travelMode }
                  : { travelMode };

                return (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onInspectComplaint(selectedComplaint)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{t('adminGps.actionViewFull')}</span>
                    </button>

                    {subLat !== null && subLng !== null && (
                      <a
                        href={buildGoogleMapsDirectionsUrl(subLat, subLng, originOpts)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#F4A340] hover:bg-[#E0922E] text-[#172B3A] text-xs font-semibold transition-colors"
                      >
                        <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('gps.navigateToComplaint')}</span>
                      </a>
                    )}

                    {liveActive && (
                      <a
                        href={buildGoogleMapsDirectionsUrl(
                          selectedComplaint.liveLatitude!,
                          selectedComplaint.liveLongitude!,
                          originOpts
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors"
                      >
                        <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('adminGps.navigateToCitizen')}</span>
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setActionMode(actionMode === 'status' ? 'none' : 'status');
                        setActionFeedback(null);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#168C83] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                      <span>{t('adminGps.actionUpdateStatus')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setActionMode(actionMode === 'assign' ? 'none' : 'assign');
                        setActionFeedback(null);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#168C83] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] transition-colors cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                      <span>{t('adminGps.actionAssignStaff')}</span>
                    </button>

                    {eff.lat !== null && eff.lng !== null && (
                      <>
                        <a
                          href={buildGoogleMapsViewUrl(eff.lat, eff.lng)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#168C83] text-xs font-semibold text-[#173B57] dark:text-[#2DD4BF] transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{t('adminGps.openGoogleMaps')}</span>
                        </a>

                        <button
                          type="button"
                          onClick={() => void handleCopyCoordinates(eff.lat!, eff.lng!)}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] hover:border-[#168C83] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] transition-colors cursor-pointer"
                        >
                          {coordsCopied ? (
                            <Check className="w-3.5 h-3.5 text-[#269B65]" aria-hidden="true" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF]" aria-hidden="true" />
                          )}
                          <span>
                            {coordsCopied ? t('fileComplaint.copied') : t('gps.copyCoordinatesBtn')}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
