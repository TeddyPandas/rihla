'use client';

import { BookOpen, MapPin, User } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { offlineDb } from '@/lib/offline/db';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { bioPhotoUrl, cachedBios, loadBios, type Bio } from '@/lib/places';

export default function BiographiesPage() {
  const { lang } = useAppShell();
  const isAr = lang === 'ar';
  const profile = useLiveQuery(() => offlineDb.profile.toCollection().first(), []);
  const zid = profile?.ziyaraId;
  const [bios, setBios] = useState<Bio[]>([]);
  useEffect(() => {
    if (!zid) return;
    setBios(cachedBios(zid));
    void loadBios(zid).then(setBios);
  }, [zid]);

  const row = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 flex items-center gap-3 min-h-[76px]';
  return (
    <div className="space-y-3 pb-6">
      <h1 className="text-2xl font-bold">{isAr ? 'السير' : 'Biographies'}</h1>
      <Link href="/biographie/maitre" className={row}>
        <span className="h-14 w-14 shrink-0 rounded-xl bg-[var(--accent-primary-soft)] flex items-center justify-center text-[var(--accent-primary)]" aria-hidden="true"><BookOpen size={26} /></span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{isAr ? 'سيدنا الشيخ أحمد التجاني' : 'Cheikh Ahmed Tijani'}</span>
          <span className="block text-sm text-[var(--text-secondary)]">{isAr ? 'سيرة الشيخ (متاحة بدون إنترنت)' : 'Vie du Maître (lecture hors-ligne)'}</span>
        </span>
      </Link>
      {bios.map((b) => {
        const photo = bioPhotoUrl(b.photo_path);
        return (
          <Link key={b.id} href={`/biographie/${b.id}`} className={row}>
            {photo
              ? <img src={photo} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" />
              : <span className="h-14 w-14 shrink-0 rounded-xl bg-[var(--bg-surface)] flex items-center justify-center text-[var(--text-secondary)]" aria-hidden="true"><User size={26} /></span>}
            <span className="min-w-0 flex-1">
              <span className="block font-semibold truncate">{isAr && b.name_ar ? b.name_ar : b.name_fr}</span>
              {b.subtitle_fr && !isAr && <span className="block text-sm text-[var(--text-secondary)] truncate">{b.subtitle_fr}</span>}
              {b.location && <span className="block text-xs text-[var(--text-secondary)] truncate"><MapPin size={12} className="inline -mt-0.5 me-1" aria-hidden="true" />{b.location}</span>}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
