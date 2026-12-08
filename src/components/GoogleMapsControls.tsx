import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useMap, useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  Compass,
  Layers,
  Loader2,
  Locate,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { searchGeocode, triggerQuotaExceededBanner } from '../services/api';
import type { ReverseGeocodeResult } from '../types/complaint';

export type GoogleMapTypeId = 'roadmap' | 'satellite' | 'hybrid';

export type GoogleMapsRuntimeStatus =
  | 'resolving_key'
  | 'missing_key'
  | 'loading'
  | 'ready'
  | 'auth_failure'
  | 'load_failed'
  | 'quota_exceeded';

export interface GoogleMapsState {
  apiKey: string;
  status: GoogleMapsRuntimeStatus;
  errorReason: string | null;
  retry: () => void;
}

export const GoogleMapsStateContext = createContext<GoogleMapsState>({
  apiKey: '',
  status: 'missing_key',
  errorReason: null,
  retry: () => {},
});

export function useGoogleMapsState(): GoogleMapsState {
  return useContext(GoogleMapsStateContext);
}

export interface GoogleMapsStatusPanelProps {
  status: GoogleMapsRuntimeStatus;
  errorReason?: string | null;
  onRetry?: () => void;
  className?: string;
}

export function GoogleMapsStatusPanel({
  status,
  errorReason,
  onRetry,
  className = 'w-full h-64 sm:h-72',
}: GoogleMapsStatusPanelProps) {
  const { t } = useTranslation();

  if (status === 'resolving_key' || status === 'loading') {
    return (
      <div
        role="status"
        className={`${className} rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#162330] flex flex-col items-center justify-center p-6 text-center`}
      >
        <Loader2 className="w-7 h-7 text-[#168C83] dark:text-[#2DD4BF] animate-spin mb-2.5" aria-hidden="true" />
        <p className="text-xs sm:text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
          Loading Google Maps...
        </p>
        <p className="text-[11px] text-[#526170] dark:text-[#94A3B8] mt-1">
          Connecting to Google Maps JavaScript API
        </p>
      </div>
    );
  }

  const originHint =
    typeof window !== 'undefined' ? `${window.location.origin}/*` : '';

  let title = 'Unable to load Google Maps';
  let description = t('gps.mapKeyMissing');

  if (status === 'missing_key') {
    title = 'Google Maps API Key Missing';
    description =
      'VITE_GOOGLE_MAPS_API_KEY is not configured in this build or deployment environment. Add VITE_GOOGLE_MAPS_API_KEY to your Vercel/Render environment variables and redeploy.';
  } else if (status === 'auth_failure') {
    title = 'Google Maps Authentication or Domain Restriction Error';
    description = `Google Maps rejected the API key${errorReason ? ` (${errorReason})` : ''}. Ensure Maps JavaScript API and Places API are enabled, billing is active, and ${originHint || 'this domain'} is authorized under HTTP referrer restrictions in Google Cloud Console.`;
  } else if (status === 'quota_exceeded') {
    title = 'Google Maps Quota Exceeded';
    description =
      'Google Maps Platform request quota has been reached for the configured API key. Check your Google Cloud Console billing and quota settings.';
  } else if (status === 'load_failed') {
    title = 'Google Maps Failed to Load';
    description =
      'Could not load the Google Maps JavaScript API script. Please verify your internet connection, disable ad/script blockers if active, and try again.';
  }

  return (
    <div
      role="alert"
      className={`${className} rounded-lg border border-[#D9534F]/40 bg-[#FEF2F2] dark:bg-[#2A161B] flex flex-col items-center justify-center p-6 text-center`}
    >
      <AlertTriangle className="w-8 h-8 text-[#D9534F] dark:text-[#F87171] mb-2.5" aria-hidden="true" />
      <p className="text-sm font-semibold text-[#172B3A] dark:text-[#F1F5F9]">
        {title}
      </p>
      <p className="text-xs text-[#526170] dark:text-[#CBD5E1] mt-1.5 max-w-md leading-relaxed">
        {description}
      </p>
      {onRetry && status !== 'missing_key' && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3.5 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] text-white text-xs font-semibold transition-colors cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t('gps.retryBtn')}</span>
        </button>
      )}
    </div>
  );
}

export interface ParsedPlaceLocation {
  latitude: number;
  longitude: number;
  street?: string;
  villageName: string;
  panchayatName: string;
  taluk: string;
  district: string;
  state: string;
  pincode: string;
  country: string;
  addressLine: string;
}

function isQuotaError(err: unknown): boolean {
  const text = String(err || '').toUpperCase();
  return (
    text.includes('RESOURCE_EXHAUSTED') ||
    text.includes('OVER_QUERY_LIMIT') ||
    text.includes('QUOTA') ||
    text.includes('429')
  );
}

export function useAutocompleteSuggestions(
  inputString: string,
  enabled = true
): {
  suggestions: google.maps.places.AutocompleteSuggestion[];
  isLoading: boolean;
  placesReady: boolean;
  resetSession: () => void;
} {
  const { status } = useGoogleMapsState();
  const canUsePlaces = status === 'ready';
  const placesLib = useMapsLibrary('places');
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!enabled || !canUsePlaces || !placesLib) {
      setSuggestions([]);
      setIsLoading(false);
      return;
    }

    const trimmed = inputString.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }

      setIsLoading(true);
      const request: google.maps.places.AutocompleteRequest = {
        input: trimmed,
        sessionToken: sessionTokenRef.current,
        includedRegionCodes: ['in'],
      };

      AutocompleteSuggestion.fetchAutocompleteSuggestions(request)
        .then((res) => {
          if (!cancelled) {
            setSuggestions(res.suggestions || []);
            setIsLoading(false);
          }
        })
        .catch((err) => {
          if (isQuotaError(err)) {
            triggerQuotaExceededBanner();
          }
          if (!cancelled) {
            setSuggestions([]);
            setIsLoading(false);
          }
        });
    }, 240);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [canUsePlaces, enabled, inputString, placesLib]);

  return {
    suggestions,
    isLoading,
    placesReady: canUsePlaces && Boolean(placesLib),
    resetSession: () => {
      sessionTokenRef.current = null;
      setSuggestions([]);
    },
  };
}

export function parseGooglePlaceToLocationFields(
  place: google.maps.places.Place
): ParsedPlaceLocation | null {
  const loc = place.location;
  if (!loc) return null;
  const lat = Math.round(loc.lat() * 1_000_000) / 1_000_000;
  const lng = Math.round(loc.lng() * 1_000_000) / 1_000_000;

  const comps = place.addressComponents || [];
  const pick = (...candidateTypes: string[]): string => {
    for (const type of candidateTypes) {
      const match = comps.find((c) => Array.isArray(c.types) && c.types.includes(type));
      if (match?.longText?.trim()) return match.longText.trim();
    }
    return '';
  };

  const streetNumber = pick('street_number');
  const route = pick('route');
  const locality = pick('locality');
  const subloc3 = pick('sublocality_level_3');
  const subloc2 = pick('sublocality_level_2');
  const subloc1 = pick('sublocality_level_1');
  const admin4 = pick('administrative_area_level_4');
  const admin3 = pick('administrative_area_level_3');
  const admin2 = pick('administrative_area_level_2');
  const admin1 = pick('administrative_area_level_1');
  const pincode = pick('postal_code');
  const country = pick('country') || 'India';

  const street = [streetNumber, route].filter(Boolean).join(' ') || subloc3 || '';
  const villageName = admin4 || subloc2 || subloc3 || locality || subloc1 || '';
  const taluk = admin3 || '';
  const district = admin2 || locality || '';
  const panchayatName = admin4 || (villageName ? `${villageName} Gram Panchayat` : '');
  const state = admin1 || '';
  const addressLine =
    place.formattedAddress?.trim() ||
    [place.displayName, street, villageName, taluk, district, state, pincode, country]
      .filter(Boolean)
      .join(', ') ||
    `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

  return {
    latitude: lat,
    longitude: lng,
    street,
    villageName,
    panchayatName,
    taluk,
    district,
    state,
    pincode,
    country,
    addressLine,
  };
}

interface PlaceSearchBoxProps {
  language: string;
  placeholder?: string;
  onSelectLocation: (loc: ParsedPlaceLocation) => void;
}

export function PlaceSearchBox({
  language,
  placeholder,
  onSelectLocation,
}: PlaceSearchBoxProps) {
  const { t } = useTranslation();
  const { status } = useGoogleMapsState();
  const mapsReady = status === 'ready';
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [fallbackResults, setFallbackResults] = useState<ReverseGeocodeResult[]>([]);
  const [fallbackLoading, setFallbackLoading] = useState(false);

  const { suggestions, isLoading, placesReady, resetSession } = useAutocompleteSuggestions(
    query,
    open && mapsReady
  );

  useEffect(() => {
    if (!mapsReady || placesReady || !open) {
      setFallbackResults([]);
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setFallbackResults([]);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setFallbackLoading(true);
      try {
        const res = await searchGeocode(trimmed, language);
        if (!cancelled) {
          setFallbackResults(res.results || []);
        }
      } catch {
        if (!cancelled) setFallbackResults([]);
      } finally {
        if (!cancelled) setFallbackLoading(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [language, mapsReady, open, placesReady, query]);

  const handleSelectPrediction = async (suggestion: google.maps.places.AutocompleteSuggestion) => {
    if (!suggestion.placePrediction) return;
    try {
      const place = suggestion.placePrediction.toPlace();
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location', 'viewport', 'addressComponents'],
      });
      const parsed = parseGooglePlaceToLocationFields(place);
      if (parsed) {
        onSelectLocation(parsed);
        setQuery(parsed.addressLine);
      }
    } catch (err) {
      if (isQuotaError(err)) {
        triggerQuotaExceededBanner();
      }
    } finally {
      resetSession();
      setOpen(false);
    }
  };

  const handleSelectFallback = (item: ReverseGeocodeResult) => {
    onSelectLocation({
      latitude: item.latitude,
      longitude: item.longitude,
      street: item.street || '',
      villageName: item.villageName || '',
      panchayatName: item.panchayatName || '',
      taluk: item.taluk || '',
      district: item.district || '',
      state: item.state || '',
      pincode: item.pincode || '',
      country: item.country || 'India',
      addressLine: item.addressLine || item.displayName,
    });
    setQuery(item.addressLine || item.displayName);
    setFallbackResults([]);
    setOpen(false);
  };

  const busy = isLoading || fallbackLoading;
  const hasList = placesReady ? suggestions.length > 0 : fallbackResults.length > 0;

  return (
    <div className="relative">
      <div className="relative flex items-center">
        <Search
          className="w-4 h-4 text-[#526170] dark:text-[#94A3B8] absolute left-3 pointer-events-none"
          aria-hidden="true"
        />
        <input
          type="text"
          value={query}
          disabled={!mapsReady}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder={placeholder || t('gps.searchPlacePlaceholder')}
          aria-label={placeholder || t('gps.searchPlacePlaceholder')}
          className="w-full pl-9 pr-9 py-2 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] text-xs sm:text-sm text-[#172B3A] dark:text-[#F1F5F9] placeholder:text-[#94A3B8] dark:placeholder:text-[#64748B] disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-[#168C83]/30 focus:border-[#168C83]"
        />
        {busy ? (
          <Loader2
            className="w-4 h-4 text-[#168C83] animate-spin absolute right-3"
            aria-hidden="true"
          />
        ) : query ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              resetSession();
              setFallbackResults([]);
              setOpen(false);
            }}
            aria-label={t('gps.clearBtn')}
            className="absolute right-2.5 p-0.5 text-[#526170] hover:text-[#172B3A] dark:text-[#94A3B8] dark:hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {open && hasList && (
        <ul
          role="listbox"
          className="absolute left-0 right-0 mt-1 z-[450] max-h-56 overflow-y-auto rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] shadow-lg divide-y divide-[#DCE5EC]/60 dark:divide-[#283A4B]/60"
        >
          {placesReady
            ? suggestions.map((suggestion, idx) => (
                <li key={suggestion.placePrediction?.placeId || idx}>
                  <button
                    type="button"
                    onClick={() => void handleSelectPrediction(suggestion)}
                    className="w-full text-left px-3 py-2 text-xs hover:bg-[#F4F7FA] dark:hover:bg-[#1D2D3D] flex items-start gap-2 text-[#172B3A] dark:text-[#F1F5F9] cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF] shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="truncate">{suggestion.placePrediction?.text.text}</span>
                  </button>
                </li>
              ))
            : fallbackResults.map((item, idx) => (
                <li key={`${item.latitude}-${item.longitude}-${idx}`}>
                  <button
                    type="button"
                    onClick={() => handleSelectFallback(item)}
                    className="w-full text-left px-3 py-2 text-xs hover:bg-[#F4F7FA] dark:hover:bg-[#1D2D3D] flex items-start gap-2 text-[#172B3A] dark:text-[#F1F5F9] cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF] shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="truncate">{item.displayName}</span>
                  </button>
                </li>
              ))}
        </ul>
      )}
    </div>
  );
}

interface MapTypeSelectorProps {
  value: GoogleMapTypeId;
  onChange: (next: GoogleMapTypeId) => void;
}

export function MapTypeSelector({ value, onChange }: MapTypeSelectorProps) {
  const { t } = useTranslation();
  const options: Array<{ id: GoogleMapTypeId; label: string }> = [
    { id: 'roadmap', label: t('gps.mapTypeRoadmap') },
    { id: 'satellite', label: t('gps.mapTypeSatellite') },
    { id: 'hybrid', label: t('gps.mapTypeHybrid') },
  ];

  return (
    <div
      className="inline-flex items-center rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white/95 dark:bg-[#162330]/95 p-0.5 shadow-sm"
      role="group"
      aria-label={t('gps.mapTypeLabel')}
    >
      <Layers className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF] mx-1.5 hidden sm:inline" aria-hidden="true" />
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
              active
                ? 'bg-[#173B57] dark:bg-[#168C83] text-white'
                : 'text-[#526170] dark:text-[#CBD5E1] hover:text-[#172B3A] dark:hover:text-white'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

interface MapOverlayControlsProps {
  mapId?: string;
  recenterTarget?: { lat: number; lng: number } | null;
  onLocateClick?: () => void;
  fitPoints?: Array<{ lat: number; lng: number }>;
  onFitAllLabel?: string;
}

export function MapOverlayControls({
  mapId,
  recenterTarget,
  onLocateClick,
  fitPoints,
  onFitAllLabel,
}: MapOverlayControlsProps) {
  const { t } = useTranslation();
  const map = useMap(mapId);

  const handleZoom = (delta: number) => {
    if (!map) return;
    const curr = map.getZoom() ?? 14;
    map.setZoom(Math.max(3, Math.min(20, curr + delta)));
  };

  const handleRecenter = () => {
    if (!map) return;
    if (recenterTarget) {
      map.panTo(recenterTarget);
      if ((map.getZoom() ?? 12) < 15) {
        map.setZoom(16);
      }
    } else if (onLocateClick) {
      onLocateClick();
    }
  };

  const handleFitAll = () => {
    if (!map || !fitPoints || fitPoints.length === 0) return;
    if (fitPoints.length === 1) {
      map.panTo(fitPoints[0]);
      map.setZoom(15);
      return;
    }
    if (typeof google === 'undefined' || !google.maps?.LatLngBounds) return;
    const bounds = new google.maps.LatLngBounds();
    for (const pt of fitPoints) {
      bounds.extend(pt);
    }
    map.fitBounds(bounds, 48);
  };

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="inline-flex flex-col rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-white/95 dark:bg-[#162330]/95 shadow-sm overflow-hidden">
        <button
          type="button"
          onClick={() => handleZoom(1)}
          aria-label={t('gps.zoomIn')}
          title={t('gps.zoomIn')}
          className="p-2 hover:bg-[#F4F7FA] dark:hover:bg-[#1D2D3D] text-[#172B3A] dark:text-[#F1F5F9] border-b border-[#DCE5EC] dark:border-[#283A4B] cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => handleZoom(-1)}
          aria-label={t('gps.zoomOut')}
          title={t('gps.zoomOut')}
          className="p-2 hover:bg-[#F4F7FA] dark:hover:bg-[#1D2D3D] text-[#172B3A] dark:text-[#F1F5F9] cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      {onLocateClick && (
        <button
          type="button"
          onClick={onLocateClick}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/95 dark:bg-[#162330]/95 border border-[#DCE5EC] dark:border-[#283A4B] text-[11px] font-semibold text-[#173B57] dark:text-[#2DD4BF] shadow-sm hover:border-[#168C83] cursor-pointer"
        >
          <Compass className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t('gps.recenterBtn')}</span>
        </button>
      )}

      {!onLocateClick && recenterTarget && (
        <button
          type="button"
          onClick={handleRecenter}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/95 dark:bg-[#162330]/95 border border-[#DCE5EC] dark:border-[#283A4B] text-[11px] font-semibold text-[#173B57] dark:text-[#2DD4BF] shadow-sm hover:border-[#168C83] cursor-pointer"
        >
          <Compass className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t('gps.recenterBtn')}</span>
        </button>
      )}

      {fitPoints && fitPoints.length > 0 && (
        <button
          type="button"
          onClick={handleFitAll}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/95 dark:bg-[#162330]/95 border border-[#DCE5EC] dark:border-[#283A4B] text-[11px] font-semibold text-[#173B57] dark:text-[#2DD4BF] shadow-sm hover:border-[#168C83] cursor-pointer"
        >
          <Locate className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{onFitAllLabel || t('adminGps.fitAll')}</span>
        </button>
      )}
    </div>
  );
}

export function MapCameraSync({
  mapId,
  center,
  zoom = 16,
}: {
  mapId?: string;
  center: { lat: number; lng: number; seq?: number } | null;
  zoom?: number;
}) {
  const map = useMap(mapId);

  useEffect(() => {
    if (!map || !center) return;
    map.panTo({ lat: center.lat, lng: center.lng });
    if ((map.getZoom() ?? 10) < zoom - 1) {
      map.setZoom(zoom);
    }
  }, [map, center?.lat, center?.lng, center?.seq, zoom]);

  return null;
}

export function MapCircleOverlay({
  mapId,
  center,
  radiusMeters,
}: {
  mapId?: string;
  center: { lat: number; lng: number } | null;
  radiusMeters: number | null;
}) {
  const map = useMap(mapId);
  const circleRef = useRef<google.maps.Circle | null>(null);

  useEffect(() => {
    if (!map || !center || !radiusMeters || radiusMeters <= 0 || typeof google === 'undefined') {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
      return;
    }

    const cappedRadius = Math.min(radiusMeters, 1500);
    if (!circleRef.current) {
      circleRef.current = new google.maps.Circle({
        map,
        center,
        radius: cappedRadius,
        strokeColor: '#2563EB',
        strokeOpacity: 0.65,
        strokeWeight: 1.5,
        fillColor: '#2563EB',
        fillOpacity: 0.12,
        clickable: false,
      });
    } else {
      circleRef.current.setCenter(center);
      circleRef.current.setRadius(cappedRadius);
      circleRef.current.setMap(map);
    }
  }, [map, center?.lat, center?.lng, radiusMeters]);

  useEffect(() => {
    return () => {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
    };
  }, []);

  return null;
}
