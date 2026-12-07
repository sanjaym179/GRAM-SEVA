import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Compass, Locate, Minus, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { buildGoogleMapsDirectionsUrl, buildGoogleMapsViewUrl } from '../services/api';
import type { GoogleMapTypeId } from './GoogleMapsControls';
import { MapTypeSelector } from './GoogleMapsControls';

const DEFAULT_CENTER: [number, number] = [23.3142, 77.4321];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createPinDivIcon(color: string, options?: { scale?: number; selected?: boolean; pulse?: boolean }): L.DivIcon {
  const scale = options?.scale ?? 1;
  const width = Math.round(28 * scale);
  const height = Math.round(36 * scale);
  const ringColor = options?.selected ? '#F4A340' : '#FFFFFF';
  const pulseRing = options?.pulse
    ? `<span style="position:absolute;inset:-4px;border-radius:9999px;background:${color};opacity:0.25;"></span>`
    : '';

  return L.divIcon({
    className: 'gramseva-leaflet-pin',
    iconSize: [width, height],
    iconAnchor: [Math.round(width / 2), height - 2],
    popupAnchor: [0, -height + 4],
    html: `
      <div style="position:relative;width:${width}px;height:${height}px;display:flex;align-items:flex-start;justify-content:center;">
        ${pulseRing}
        <svg viewBox="0 0 28 36" width="${width}" height="${height}" style="filter:drop-shadow(0 2px 4px rgba(15,23,42,0.35));overflow:visible;">
          <path d="M14 1C6.82 1 1 6.82 1 14c0 9.75 13 21 13 21s13-11.25 13-21C27 6.82 21.18 1 14 1z" fill="${color}" stroke="${ringColor}" stroke-width="${options?.selected ? 2.5 : 2}" />
          <circle cx="14" cy="14" r="5" fill="#FFFFFF" />
        </svg>
      </div>
    `,
  });
}

function applyTileLayer(map: L.Map, layerGroup: L.LayerGroup, mapType: GoogleMapTypeId): void {
  layerGroup.clearLayers();

  if (mapType === 'satellite' || mapType === 'hybrid') {
    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 19,
        attribution: 'Tiles &copy; Esri',
      }
    ).addTo(layerGroup);

    if (mapType === 'hybrid') {
      L.tileLayer(
        'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 19,
          attribution: 'Labels &copy; Esri',
        }
      ).addTo(layerGroup);
    }
  } else {
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(layerGroup);
  }

  void map;
}

interface LeafletLocationPickerMapProps {
  devicePosition: { lat: number; lng: number } | null;
  complaintPinPosition: { lat: number; lng: number } | null;
  accuracyMeters: number | null;
  cameraFocus: { lat: number; lng: number } | null;
  mapType: GoogleMapTypeId;
  onMapTypeChange: (next: GoogleMapTypeId) => void;
  onSelectCoordinates: (lat: number, lng: number) => void;
  onLocateClick: () => void;
}

export function LeafletLocationPickerMap({
  devicePosition,
  complaintPinPosition,
  accuracyMeters,
  cameraFocus,
  mapType,
  onMapTypeChange,
  onSelectCoordinates,
  onLocateClick,
}: LeafletLocationPickerMapProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileGroupRef = useRef<L.LayerGroup | null>(null);
  const deviceMarkerRef = useRef<L.Marker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const complaintMarkerRef = useRef<L.Marker | null>(null);
  const onSelectRef = useRef(onSelectCoordinates);
  onSelectRef.current = onSelectCoordinates;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const initialCenter: [number, number] = complaintPinPosition
      ? [complaintPinPosition.lat, complaintPinPosition.lng]
      : devicePosition
        ? [devicePosition.lat, devicePosition.lng]
        : DEFAULT_CENTER;
    const initialZoom = complaintPinPosition || devicePosition ? 16 : 12;

    const map = L.map(el, {
      center: initialCenter,
      zoom: initialZoom,
      zoomControl: false,
      attributionControl: true,
    });

    const tileGroup = L.layerGroup().addTo(map);
    applyTileLayer(map, tileGroup, mapType);

    map.on('click', (evt: L.LeafletMouseEvent) => {
      onSelectRef.current(evt.latlng.lat, evt.latlng.lng);
    });

    mapRef.current = map;
    tileGroupRef.current = tileGroup;

    setTimeout(() => map.invalidateSize(), 100);

    return () => {
      map.remove();
      mapRef.current = null;
      tileGroupRef.current = null;
      deviceMarkerRef.current = null;
      accuracyCircleRef.current = null;
      complaintMarkerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current || !tileGroupRef.current) return;
    applyTileLayer(mapRef.current, tileGroupRef.current, mapType);
  }, [mapType]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cameraFocus) return;
    const targetZoom = Math.max(map.getZoom(), 16);
    map.setView([cameraFocus.lat, cameraFocus.lng], targetZoom, { animate: true });
  }, [cameraFocus?.lat, cameraFocus?.lng]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (devicePosition) {
      if (!deviceMarkerRef.current) {
        deviceMarkerRef.current = L.marker([devicePosition.lat, devicePosition.lng], {
          icon: createPinDivIcon('#2563EB', { pulse: true }),
          title: t('gps.legendUserLocation'),
        }).addTo(map);
      } else {
        deviceMarkerRef.current.setLatLng([devicePosition.lat, devicePosition.lng]);
      }

      if (accuracyMeters && accuracyMeters > 0) {
        const capped = Math.min(accuracyMeters, 1500);
        if (!accuracyCircleRef.current) {
          accuracyCircleRef.current = L.circle([devicePosition.lat, devicePosition.lng], {
            radius: capped,
            color: '#2563EB',
            opacity: 0.65,
            weight: 1.5,
            fillColor: '#2563EB',
            fillOpacity: 0.12,
            interactive: false,
          }).addTo(map);
        } else {
          accuracyCircleRef.current.setLatLng([devicePosition.lat, devicePosition.lng]);
          accuracyCircleRef.current.setRadius(capped);
        }
      } else if (accuracyCircleRef.current) {
        accuracyCircleRef.current.remove();
        accuracyCircleRef.current = null;
      }
    } else {
      if (deviceMarkerRef.current) {
        deviceMarkerRef.current.remove();
        deviceMarkerRef.current = null;
      }
      if (accuracyCircleRef.current) {
        accuracyCircleRef.current.remove();
        accuracyCircleRef.current = null;
      }
    }
  }, [devicePosition?.lat, devicePosition?.lng, accuracyMeters, t]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (complaintPinPosition) {
      if (!complaintMarkerRef.current) {
        const marker = L.marker([complaintPinPosition.lat, complaintPinPosition.lng], {
          icon: createPinDivIcon('#DC2626'),
          draggable: true,
          title: t('gps.legendComplaintPin'),
        }).addTo(map);
        marker.on('dragend', () => {
          const pos = marker.getLatLng();
          onSelectRef.current(pos.lat, pos.lng);
        });
        complaintMarkerRef.current = marker;
      } else {
        complaintMarkerRef.current.setLatLng([complaintPinPosition.lat, complaintPinPosition.lng]);
      }
    } else if (complaintMarkerRef.current) {
      complaintMarkerRef.current.remove();
      complaintMarkerRef.current = null;
    }
  }, [complaintPinPosition?.lat, complaintPinPosition?.lng, t]);

  const handleZoom = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.setZoom(Math.max(3, Math.min(19, map.getZoom() + delta)));
  };

  return (
    <div className="relative w-full h-64 sm:h-72 rounded-lg overflow-hidden border border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330]">
      <div ref={containerRef} className="w-full h-full z-0" />

      <div className="absolute top-3 left-3 z-[400]">
        <MapTypeSelector value={mapType} onChange={onMapTypeChange} />
      </div>

      <div className="absolute bottom-3 right-3 z-[400] flex flex-col items-end gap-1.5">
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

        <button
          type="button"
          onClick={onLocateClick}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/95 dark:bg-[#162330]/95 border border-[#DCE5EC] dark:border-[#283A4B] text-[11px] font-semibold text-[#173B57] dark:text-[#2DD4BF] shadow-sm hover:border-[#168C83] cursor-pointer"
        >
          <Compass className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t('gps.recenterBtn')}</span>
        </button>
      </div>
    </div>
  );
}

interface LeafletLiveTrackingMapProps {
  submittedPos: { lat: number; lng: number } | null;
  livePos: { lat: number; lng: number } | null;
  accuracyMeters: number | null;
  cameraFocus: { lat: number; lng: number } | null;
  mapType: GoogleMapTypeId;
  onMapTypeChange: (next: GoogleMapTypeId) => void;
  onRecenter: () => void;
}

export function LeafletLiveTrackingMap({
  submittedPos,
  livePos,
  accuracyMeters,
  cameraFocus,
  mapType,
  onMapTypeChange,
  onRecenter,
}: LeafletLiveTrackingMapProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileGroupRef = useRef<L.LayerGroup | null>(null);
  const submittedMarkerRef = useRef<L.Marker | null>(null);
  const liveMarkerRef = useRef<L.Marker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const initialCenter: [number, number] = livePos
      ? [livePos.lat, livePos.lng]
      : submittedPos
        ? [submittedPos.lat, submittedPos.lng]
        : DEFAULT_CENTER;

    const map = L.map(el, {
      center: initialCenter,
      zoom: 15,
      zoomControl: false,
      attributionControl: true,
    });

    const tileGroup = L.layerGroup().addTo(map);
    applyTileLayer(map, tileGroup, mapType);

    mapRef.current = map;
    tileGroupRef.current = tileGroup;
    setTimeout(() => map.invalidateSize(), 100);

    return () => {
      map.remove();
      mapRef.current = null;
      tileGroupRef.current = null;
      submittedMarkerRef.current = null;
      liveMarkerRef.current = null;
      accuracyCircleRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current || !tileGroupRef.current) return;
    applyTileLayer(mapRef.current, tileGroupRef.current, mapType);
  }, [mapType]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cameraFocus) return;
    map.setView([cameraFocus.lat, cameraFocus.lng], Math.max(map.getZoom(), 16), { animate: true });
  }, [cameraFocus?.lat, cameraFocus?.lng]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (submittedPos) {
      if (!submittedMarkerRef.current) {
        submittedMarkerRef.current = L.marker([submittedPos.lat, submittedPos.lng], {
          icon: createPinDivIcon('#DC2626'),
          title: t('gps.legendComplaintPin'),
        }).addTo(map);
      } else {
        submittedMarkerRef.current.setLatLng([submittedPos.lat, submittedPos.lng]);
      }
    } else if (submittedMarkerRef.current) {
      submittedMarkerRef.current.remove();
      submittedMarkerRef.current = null;
    }
  }, [submittedPos?.lat, submittedPos?.lng, t]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (livePos) {
      if (!liveMarkerRef.current) {
        liveMarkerRef.current = L.marker([livePos.lat, livePos.lng], {
          icon: createPinDivIcon('#2563EB', { pulse: true }),
          title: t('gps.legendUserLocation'),
        }).addTo(map);
      } else {
        liveMarkerRef.current.setLatLng([livePos.lat, livePos.lng]);
      }

      if (accuracyMeters && accuracyMeters > 0) {
        const capped = Math.min(accuracyMeters, 1500);
        if (!accuracyCircleRef.current) {
          accuracyCircleRef.current = L.circle([livePos.lat, livePos.lng], {
            radius: capped,
            color: '#2563EB',
            opacity: 0.65,
            weight: 1.5,
            fillColor: '#2563EB',
            fillOpacity: 0.12,
            interactive: false,
          }).addTo(map);
        } else {
          accuracyCircleRef.current.setLatLng([livePos.lat, livePos.lng]);
          accuracyCircleRef.current.setRadius(capped);
        }
      } else if (accuracyCircleRef.current) {
        accuracyCircleRef.current.remove();
        accuracyCircleRef.current = null;
      }
    } else {
      if (liveMarkerRef.current) {
        liveMarkerRef.current.remove();
        liveMarkerRef.current = null;
      }
      if (accuracyCircleRef.current) {
        accuracyCircleRef.current.remove();
        accuracyCircleRef.current = null;
      }
    }
  }, [livePos?.lat, livePos?.lng, accuracyMeters, t]);

  const handleZoom = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.setZoom(Math.max(3, Math.min(19, map.getZoom() + delta)));
  };

  return (
    <div className="relative w-full h-60 sm:h-72 rounded-lg overflow-hidden border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D]">
      <div ref={containerRef} className="w-full h-full z-0" />

      <div className="absolute top-3 left-3 z-[400]">
        <MapTypeSelector value={mapType} onChange={onMapTypeChange} />
      </div>

      <div className="absolute bottom-3 right-3 z-[400] flex flex-col items-end gap-1.5">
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

        <button
          type="button"
          onClick={onRecenter}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/95 dark:bg-[#162330]/95 border border-[#DCE5EC] dark:border-[#283A4B] text-[11px] font-semibold text-[#173B57] dark:text-[#2DD4BF] shadow-sm hover:border-[#168C83] cursor-pointer"
        >
          <Compass className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t('gps.recenterBtn')}</span>
        </button>
      </div>
    </div>
  );
}

export interface AdminLeafletMarkerItem {
  complaintId: string;
  title: string;
  citizenName: string;
  citizenCode?: string | null;
  categoryLabel: string;
  villageName: string;
  panchayat?: string | null;
  statusLabel: string;
  statusColor: string;
  latitude: number | null;
  longitude: number | null;
  liveActive: boolean;
  liveLatitude?: number | null;
  liveLongitude?: number | null;
  trackingStatus?: string | null;
}

interface LeafletAdminTrackingMapProps {
  items: AdminLeafletMarkerItem[];
  selectedComplaintId: string | null;
  fitTrigger: number;
  isFullscreen: boolean;
  mapType: GoogleMapTypeId;
  travelMode: 'driving' | 'walking' | 'bicycling';
  adminOrigin: { lat: number; lng: number } | null;
  ariaLabel: string;
  onMapTypeChange: (next: GoogleMapTypeId) => void;
  onSelectComplaint: (complaintId: string) => void;
}

export function LeafletAdminTrackingMap({
  items,
  selectedComplaintId,
  fitTrigger,
  isFullscreen,
  mapType,
  travelMode,
  adminOrigin,
  ariaLabel,
  onMapTypeChange,
  onSelectComplaint,
}: LeafletAdminTrackingMapProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileGroupRef = useRef<L.LayerGroup | null>(null);
  const markerGroupRef = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelectComplaint);
  onSelectRef.current = onSelectComplaint;
  const lastFitTriggerRef = useRef(-1);
  const [fitPointsCount, setFitPointsCount] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: DEFAULT_CENTER,
      zoom: 12,
      zoomControl: false,
      attributionControl: true,
    });

    const tileGroup = L.layerGroup().addTo(map);
    const markerGroup = L.layerGroup().addTo(map);
    applyTileLayer(map, tileGroup, mapType);

    mapRef.current = map;
    tileGroupRef.current = tileGroup;
    markerGroupRef.current = markerGroup;
    setTimeout(() => map.invalidateSize(), 100);

    return () => {
      map.remove();
      mapRef.current = null;
      tileGroupRef.current = null;
      markerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current) return;
    setTimeout(() => mapRef.current?.invalidateSize(), 120);
  }, [isFullscreen]);

  useEffect(() => {
    if (!mapRef.current || !tileGroupRef.current) return;
    applyTileLayer(mapRef.current, tileGroupRef.current, mapType);
  }, [mapType]);

  const buildPopupHtml = (
    item: AdminLeafletMarkerItem,
    lat: number,
    lng: number,
    isLive: boolean
  ) => {
    const viewUrl = buildGoogleMapsViewUrl(lat, lng);
    const dirUrl = buildGoogleMapsDirectionsUrl(lat, lng, {
      travelMode,
      originLat: adminOrigin?.lat ?? null,
      originLng: adminOrigin?.lng ?? null,
    });
    const badgeLabel = isLive
      ? `${t('gps.liveCoordinatesLabel')} (${item.trackingStatus || 'ACTIVE'})`
      : item.statusLabel;

    return `
      <div style="min-width:210px;max-width:260px;font-family:inherit;color:#172B3A;font-size:12px;line-height:1.4;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;">
          <strong style="font-family:monospace;color:#168C83;">${escapeHtml(item.complaintId)}</strong>
          <span style="font-size:11px;font-weight:600;padding:2px 6px;border-radius:4px;background:#F4F7FA;">${escapeHtml(badgeLabel)}</span>
        </div>
        <div style="font-weight:600;font-size:13px;margin-bottom:3px;">${escapeHtml(item.title)}</div>
        <div style="font-size:11px;color:#526170;">${escapeHtml(item.citizenName)}${item.citizenCode ? ` (${escapeHtml(item.citizenCode)})` : ''}</div>
        <div style="font-size:11px;color:#526170;margin-bottom:4px;">${escapeHtml(item.categoryLabel)} &middot; ${escapeHtml(item.villageName)}${item.panchayat ? `, ${escapeHtml(item.panchayat)}` : ''}</div>
        <div style="font-family:monospace;font-size:11px;color:#173B57;margin-bottom:6px;">${lat.toFixed(6)}, ${lng.toFixed(6)}</div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;font-size:11px;font-weight:600;">
          <a href="${escapeHtml(viewUrl)}" target="_blank" rel="noopener noreferrer" style="color:#168C83;text-decoration:none;">${escapeHtml(t('adminGps.openGoogleMaps'))} &rarr;</a>
          <a href="${escapeHtml(dirUrl)}" target="_blank" rel="noopener noreferrer" style="color:#EA580C;text-decoration:none;">${escapeHtml(t('adminGps.actionDirections'))} &rarr;</a>
        </div>
      </div>
    `;
  };

  useEffect(() => {
    const map = mapRef.current;
    const markerGroup = markerGroupRef.current;
    if (!map || !markerGroup) return;

    markerGroup.clearLayers();
    const bounds = L.latLngBounds([]);
    let ptCount = 0;

    for (const item of items) {
      const isSelected = selectedComplaintId === item.complaintId;

      if (item.latitude !== null && item.longitude !== null) {
        const pt: [number, number] = [item.latitude, item.longitude];
        bounds.extend(pt);
        ptCount++;

        const marker = L.marker(pt, {
          icon: createPinDivIcon(item.statusColor, {
            scale: isSelected ? 1.18 : 1,
            selected: isSelected,
          }),
          title: `${item.complaintId} · ${item.title}`,
          zIndexOffset: isSelected ? 500 : 100,
        }).addTo(markerGroup);

        marker.bindPopup(buildPopupHtml(item, item.latitude, item.longitude, false));
        marker.on('click', () => {
          onSelectRef.current(item.complaintId);
        });
      }

      if (
        item.liveActive &&
        item.liveLatitude !== null &&
        item.liveLatitude !== undefined &&
        item.liveLongitude !== null &&
        item.liveLongitude !== undefined
      ) {
        const pt: [number, number] = [item.liveLatitude, item.liveLongitude];
        bounds.extend(pt);
        ptCount++;

        const liveMarker = L.marker(pt, {
          icon: createPinDivIcon('#2563EB', {
            scale: isSelected ? 1.22 : 1.05,
            selected: isSelected,
            pulse: true,
          }),
          title: `${item.complaintId} · ${t('gps.liveCoordinatesLabel')}`,
          zIndexOffset: isSelected ? 600 : 300,
        }).addTo(markerGroup);

        liveMarker.bindPopup(buildPopupHtml(item, item.liveLatitude, item.liveLongitude, true));
        liveMarker.on('click', () => {
          onSelectRef.current(item.complaintId);
        });
      }
    }

    setFitPointsCount(ptCount);

    if (ptCount > 0 && lastFitTriggerRef.current !== fitTrigger) {
      lastFitTriggerRef.current = fitTrigger;
      if (ptCount === 1) {
        map.setView(bounds.getCenter(), 15, { animate: true });
      } else {
        map.fitBounds(bounds, { padding: [48, 48] });
      }
    }
  }, [items, selectedComplaintId, fitTrigger, travelMode, adminOrigin?.lat, adminOrigin?.lng, t]);

  const handleFitAll = () => {
    const map = mapRef.current;
    if (!map || items.length === 0) return;
    const bounds = L.latLngBounds([]);
    let count = 0;
    for (const item of items) {
      if (item.latitude !== null && item.longitude !== null) {
        bounds.extend([item.latitude, item.longitude]);
        count++;
      }
      if (
        item.liveActive &&
        item.liveLatitude !== null &&
        item.liveLatitude !== undefined &&
        item.liveLongitude !== null &&
        item.liveLongitude !== undefined
      ) {
        bounds.extend([item.liveLatitude, item.liveLongitude]);
        count++;
      }
    }
    if (count === 1) {
      map.setView(bounds.getCenter(), 15, { animate: true });
    } else if (count > 1) {
      map.fitBounds(bounds, { padding: [48, 48] });
    }
  };

  const handleZoom = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.setZoom(Math.max(3, Math.min(19, map.getZoom() + delta)));
  };

  return (
    <div className="relative w-full h-full">
      <div ref={containerRef} aria-label={ariaLabel} className="w-full h-full z-0" />

      <div className="absolute top-3 left-3 z-[400]">
        <MapTypeSelector value={mapType} onChange={onMapTypeChange} />
      </div>

      <div className="absolute bottom-3 right-3 z-[400] flex flex-col items-end gap-1.5">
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

        {fitPointsCount > 0 && (
          <button
            type="button"
            onClick={handleFitAll}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/95 dark:bg-[#162330]/95 border border-[#DCE5EC] dark:border-[#283A4B] text-[11px] font-semibold text-[#173B57] dark:text-[#2DD4BF] shadow-sm hover:border-[#168C83] cursor-pointer"
          >
            <Locate className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('adminGps.fitAll')}</span>
          </button>
        )}
      </div>
    </div>
  );
}
