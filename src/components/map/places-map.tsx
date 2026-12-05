'use client';

import React, { useEffect, useRef } from 'react';
import 'leaflet/dist/leaflet.css';
import type { Place } from '@/lib/places';
import { KIND_LABEL } from '@/lib/places';

/** Carte OpenStreetMap (Leaflet). `interactive=false` : simple aperçu, sans zoom ni déplacement. */
export function PlacesMap({ places, interactive = true, height = 180, isAr = false, focusId }: {
  places: Place[]; interactive?: boolean; height?: number; isAr?: boolean; focusId?: string | null;
}) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import('leaflet').Map | null>(null);
  const markers = useRef<Map<string, import('leaflet').Marker>>(new Map());

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const L = (await import('leaflet')).default;
      if (cancelled || !el.current) return;
      mapRef.current?.remove();
      markers.current.clear();
      const map = L.map(el.current, {
        zoomControl: interactive, dragging: interactive, scrollWheelZoom: false, doubleClickZoom: interactive,
        touchZoom: interactive, boxZoom: false, keyboard: interactive, attributionControl: true,
      }).setView([33.9, -5.5], 6);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(map);
      for (const p of places) {
        const icon = L.divIcon({
          className: '',
          html: `<div style="width:30px;height:30px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#0b6b4f;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>`,
          iconSize: [30, 30], iconAnchor: [15, 30], popupAnchor: [0, -28],
        });
        const mk = L.marker([p.lat, p.lng], { icon }).addTo(map);
        const k = KIND_LABEL[p.kind];
        const title = (isAr && p.name_ar ? p.name_ar : p.name_fr).replace(/</g, '&lt;');
        mk.bindPopup(`<strong>${title}</strong><br/>${k.icon} ${isAr ? k.ar : k.fr}${p.city ? ' · ' + p.city.replace(/</g, '&lt;') : ''}`);
        markers.current.set(p.id, mk);
      }
      if (places.length > 0) map.fitBounds(L.latLngBounds(places.map((p) => [p.lat, p.lng] as [number, number])), { padding: [28, 28], maxZoom: 13, animate: false });
      mapRef.current = map;
      setTimeout(() => { if (mapRef.current === map) map.invalidateSize({ animate: false }); }, 150);
    })();
    return () => { cancelled = true; mapRef.current?.remove(); mapRef.current = null; };
  }, [places, interactive, isAr]);

  useEffect(() => {
    if (!focusId || !mapRef.current) return;
    const mk = markers.current.get(focusId);
    if (mk) { mapRef.current.setView(mk.getLatLng(), 15, { animate: false }); mk.openPopup(); }
  }, [focusId]);

  return <div ref={el} style={{ height }} className="w-full rounded-2xl overflow-hidden border border-[var(--border-subtle)] z-0" aria-label={isAr ? 'خريطة' : 'Carte'} />;
}
