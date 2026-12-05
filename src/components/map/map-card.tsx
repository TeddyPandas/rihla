'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { cachedPlaces, loadPlaces, type Place } from '@/lib/places';

const PlacesMap = dynamic(() => import('./places-map').then((m) => m.PlacesMap), { ssr: false, loading: () => <div className="h-[150px] rounded-2xl bg-[var(--bg-surface)]" /> });

/** Petit cadre de carte sous « Informations » ; un toucher ouvre la carte complète. */
export function MapCard({ ziyaraId, isAr }: { ziyaraId: string | undefined; isAr: boolean }) {
  const [places, setPlaces] = useState<Place[]>([]);
  useEffect(() => {
    if (!ziyaraId) return;
    setPlaces(cachedPlaces(ziyaraId));
    void loadPlaces(ziyaraId).then((l) => setPlaces((prev) => (JSON.stringify(prev) === JSON.stringify(l) ? prev : l)));
  }, [ziyaraId]);
  if (!ziyaraId || places.length === 0) return null;
  return (
    <div className="relative">
      <PlacesMap places={places} interactive={false} height={150} isAr={isAr} />
      <Link href="/carte" aria-label={isAr ? 'فتح الخريطة' : 'Ouvrir la carte'} className="absolute inset-0 z-[500] rounded-2xl flex items-end justify-end p-2">
        <span className="h-9 px-3 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm font-semibold flex items-center shadow">
          {isAr ? 'فتح الخريطة' : 'Ouvrir la carte'}
        </span>
      </Link>
    </div>
  );
}
