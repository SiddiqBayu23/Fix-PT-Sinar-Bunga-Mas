import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  DEFAULT_ATTENDANCE_LOCATION,
  MAX_ATTENDANCE_RADIUS_METERS,
  MIN_ATTENDANCE_RADIUS_METERS,
} from '../utils/hrisLogic';

export type GoogleMapLayerType = 'm' | 'y' | 's' | 'p';

const GOOGLE_LAYER_OPTIONS: Array<{ code: GoogleMapLayerType; label: string }> = [
  { code: 'm', label: 'Peta Jalan' },
  { code: 'y', label: 'Satelit + Label' },
  { code: 's', label: 'Satelit' },
  { code: 'p', label: 'Medan' },
];

interface AttendanceLocationMapProps {
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  centerLabel?: string;
  employeeLat?: number;
  employeeLng?: number;
  employeeLabel?: string;
  withinRadius?: boolean;
  interactive?: boolean;
  onChangeCenter?: (lat: number, lng: number) => void;
  heightClass?: string;
}

function createOfficePinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'sbm-map-pin-office',
    html: `<div style="width:30px;height:30px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 2px 4px rgba(11,36,83,0.45));">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" fill="#0B2453" stroke="#C69214" stroke-width="2"/>
        <circle cx="12" cy="9" r="3" fill="#F3CA62"/>
      </svg>
    </div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 28],
    popupAnchor: [0, -26],
  });
}

function createEmployeePinIcon(withinRadius: boolean): L.DivIcon {
  const fill = withinRadius ? '#059669' : '#DC2626';
  const ring = withinRadius ? '#A7F3D0' : '#FECACA';
  return L.divIcon({
    className: 'sbm-map-pin-employee',
    html: `<div style="width:20px;height:20px;border-radius:9999px;background:${ring};display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,0.35);">
      <div style="width:11px;height:11px;border-radius:9999px;background:${fill};border:2px solid #ffffff;"></div>
    </div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
    popupAnchor: [0, -10],
  });
}

function buildGoogleTileLayer(layerType: GoogleMapLayerType): L.TileLayer {
  return L.tileLayer(`https://{s}.google.com/vt/lyrs=${layerType}&hl=id&x={x}&y={y}&z={z}`, {
    subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
    attribution: '&copy; Google Maps',
    maxZoom: 20,
  });
}

function createPopupTextNode(label: string): HTMLSpanElement {
  const el = document.createElement('span');
  el.textContent = label;
  return el;
}

export function AttendanceLocationMap({
  centerLat,
  centerLng,
  radiusMeters,
  centerLabel = 'Titik Lokasi Presensi',
  employeeLat,
  employeeLng,
  employeeLabel = 'Lokasi GPS Anda',
  withinRadius = true,
  interactive = false,
  onChangeCenter,
  heightClass = 'h-64',
}: AttendanceLocationMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const officeMarkerRef = useRef<L.Marker | null>(null);
  const radiusCircleRef = useRef<L.Circle | null>(null);
  const employeeMarkerRef = useRef<L.Marker | null>(null);
  const onChangeRef = useRef(onChangeCenter);
  const interactiveRef = useRef(interactive);

  const [layerType, setLayerType] = useState<GoogleMapLayerType>('m');

  onChangeRef.current = onChangeCenter;
  interactiveRef.current = interactive;

  const safeRadiusMeters = Math.min(
    MAX_ATTENDANCE_RADIUS_METERS,
    Math.max(
      MIN_ATTENDANCE_RADIUS_METERS,
      Math.round(
        Number.isFinite(radiusMeters) ? radiusMeters : DEFAULT_ATTENDANCE_LOCATION.radiusMeters
      )
    )
  );
  const hasEmployeePin =
    typeof employeeLat === 'number' &&
    typeof employeeLng === 'number' &&
    Number.isFinite(employeeLat) &&
    Number.isFinite(employeeLng) &&
    (employeeLat !== 0 || employeeLng !== 0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [centerLat, centerLng],
      zoom: 16,
      zoomControl: true,
      attributionControl: true,
    });

    const googleLayer = buildGoogleTileLayer(layerType).addTo(map);
    tileLayerRef.current = googleLayer;

    const circle = L.circle([centerLat, centerLng], {
      radius: safeRadiusMeters,
      color: '#0B2453',
      fillColor: '#C69214',
      fillOpacity: 0.18,
      weight: 2,
    }).addTo(map);

    const officeMarker = L.marker([centerLat, centerLng], {
      icon: createOfficePinIcon(),
      draggable: interactive,
    }).addTo(map);

    officeMarker.bindPopup(createPopupTextNode(centerLabel));

    officeMarker.on('dragend', () => {
      const pos = officeMarker.getLatLng();
      onChangeRef.current?.(Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6)));
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (!interactiveRef.current) return;
      onChangeRef.current?.(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
    });

    mapRef.current = map;
    officeMarkerRef.current = officeMarker;
    radiusCircleRef.current = circle;

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      officeMarkerRef.current = null;
      radiusCircleRef.current = null;
      employeeMarkerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      tileLayerRef.current.remove();
    }
    tileLayerRef.current = buildGoogleTileLayer(layerType).addTo(map);
  }, [layerType]);

  useEffect(() => {
    const map = mapRef.current;
    const officeMarker = officeMarkerRef.current;
    const circle = radiusCircleRef.current;
    if (!map || !officeMarker || !circle) return;

    officeMarker.setLatLng([centerLat, centerLng]);
    officeMarker.setPopupContent(createPopupTextNode(centerLabel));
    if (interactive) {
      officeMarker.dragging?.enable();
    } else {
      officeMarker.dragging?.disable();
    }

    circle.setLatLng([centerLat, centerLng]);
    circle.setRadius(safeRadiusMeters);

    if (hasEmployeePin && employeeLat !== undefined && employeeLng !== undefined) {
      const empIcon = createEmployeePinIcon(withinRadius);
      if (employeeMarkerRef.current) {
        employeeMarkerRef.current.setLatLng([employeeLat, employeeLng]);
        employeeMarkerRef.current.setIcon(empIcon);
        employeeMarkerRef.current.setPopupContent(createPopupTextNode(employeeLabel));
      } else {
        employeeMarkerRef.current = L.marker([employeeLat, employeeLng], {
          icon: empIcon,
        })
          .addTo(map)
          .bindPopup(createPopupTextNode(employeeLabel));
      }
      const group = L.featureGroup([circle, employeeMarkerRef.current]);
      map.fitBounds(group.getBounds().pad(0.2), { maxZoom: 18, animate: false });
    } else {
      if (employeeMarkerRef.current) {
        employeeMarkerRef.current.remove();
        employeeMarkerRef.current = null;
      }
      if (interactive) {
        map.panTo([centerLat, centerLng], { animate: true });
      } else {
        map.fitBounds(circle.getBounds().pad(0.25), { maxZoom: 18, animate: false });
      }
    }

    window.setTimeout(() => {
      map.invalidateSize();
    }, 60);
  }, [
    centerLat,
    centerLng,
    safeRadiusMeters,
    centerLabel,
    hasEmployeePin,
    employeeLat,
    employeeLng,
    employeeLabel,
    withinRadius,
    interactive,
  ]);

  return (
    <div className="relative z-0 rounded-2xl overflow-hidden border border-slate-200 bg-slate-100">
      {/* Pemilih Tampilan Google Maps (Jalan / Satelit / Hybrid / Medan) */}
      <div className="bg-white/95 border-b border-slate-200 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-extrabold text-[#0B2453]">Tampilan Google Maps:</span>
        <div className="flex flex-wrap items-center gap-1">
          {GOOGLE_LAYER_OPTIONS.map((opt) => (
            <button
              key={opt.code}
              type="button"
              onClick={() => setLayerType(opt.code)}
              className={`h-6 px-2.5 rounded-lg text-[10px] font-extrabold border transition-colors cursor-pointer ${
                layerType === opt.code
                  ? 'bg-[#0B2453] text-white border-[#0B2453]'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-[#C69214]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div
        ref={containerRef}
        className={`w-full ${heightClass} ${interactive ? 'cursor-crosshair' : ''}`}
        aria-label={centerLabel}
      />

      <div className="bg-white/95 border-t border-slate-200 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] font-semibold text-slate-600">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#0B2453] border border-[#C69214] inline-block" />
            <span>Titik Pusat</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#C69214]/40 border border-[#0B2453] inline-block" />
            <span>Radius {safeRadiusMeters} m</span>
          </span>
          {hasEmployeePin && (
            <span className="inline-flex items-center gap-1">
              <span
                className={`w-2.5 h-2.5 rounded-full inline-block ${
                  withinRadius ? 'bg-emerald-600' : 'bg-rose-600'
                }`}
              />
              <span>{employeeLabel}</span>
            </span>
          )}
        </div>
        {interactive && (
          <span className="text-[#0B2453] font-bold">
            Klik peta Google Maps atau geser pin untuk pindah titik
          </span>
        )}
      </div>
    </div>
  );
}
