'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useLiveQuery } from 'dexie-react-hooks';
import { offlineDb } from '@/lib/offline/db';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { KIND_LABEL, cachedPlaces, directionsUrl, loadPlaces, type Place } from '@/lib/places';

const PlacesMap = dynamic(() => import('@/components/map/places-map').then((m) => m.PlacesMap), { ssr: false, loading: () => <div className="h-[55dvh] rounded-2xl bg-[var(--bg-surface)]" /> });

export default function CartePage() {
  const { lang, isOnline } = useAppShell();
  const isAr = lang === 'ar';
  const profile = useLiveQuery(() => offlineDb.profile.toCollection().first(), []);
  const zid = profile?.ziyaraId;
  const [places, setPlaces] = useState<Place[]>([]);
  const [focus, setFocus] = useState<string | null>(null);

  useEffect(() => {
    if (!zid) return;
    setPlaces(cachedPlaces(zid));
    void loadPlaces(zid).then((l) => {
      setPlaces((prev) => (JSON.stringify(prev) === JSON.stringify(l) ? prev : l));
      const f = new URLSearchParams(window.location.search).get('focus');
      if (f && l.some((p) => p.id === f)) setFocus(f);
    });
  }, [zid]);

  const card = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4';
  return (
    <div className="space-y-4 pb-6">
      <h1 className="text-2xl font-bold">{isAr ? 'الخريطة' : 'Carte des lieux'}</h1>
      {!isOnline && <div className="text-sm text-[var(--text-secondary)]">{isAr ? 'بدون إنترنت: قد لا تظهر الخريطة، لكن القائمة متاحة.' : 'Hors-ligne : le fond de carte peut manquer, mais la liste reste disponible.'}</div>}
      <PlacesMap places={places} height={Math.round((typeof window !== 'undefined' ? window.innerHeight : 700) * 0.5)} isAr={isAr} focusId={focus} />
      <section className="space-y-2">
        {places.length === 0 && <div className={`${card} text-[var(--text-secondary)]`}>{isAr ? 'لا أماكن بعد.' : 'Aucun lieu pour le moment.'}</div>}
        {places.map((p) => {
          const k = KIND_LABEL[p.kind];
          return (
            <div key={p.id} className={`${card} flex items-center gap-3`}>
              <button type="button" onClick={() => { setFocus(p.id); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="min-w-0 flex-1 text-start">
                <div className="font-semibold truncate flex items-center gap-1.5"><k.Icon size={16} className="text-[var(--accent-primary)] shrink-0" aria-hidden="true" />{isAr && p.name_ar ? p.name_ar : p.name_fr}</div>
                <div className="text-sm text-[var(--text-secondary)] truncate">{isAr ? k.ar : k.fr}{p.city ? ` · ${p.city}` : ''}</div>
                {p.note && <div className="text-sm mt-1">{p.note}</div>}
              </button>
              <a href={directionsUrl(p)} target="_blank" rel="noopener noreferrer" className="h-11 px-3 shrink-0 rounded-xl border-[1.5px] border-[var(--accent-primary)] text-[var(--accent-primary)] text-sm font-semibold flex items-center">
                {isAr ? 'الاتجاه' : 'Itinéraire'}
              </a>
            </div>
          );
        })}
      </section>
    </div>
  );
}
