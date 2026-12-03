'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { offlineDb } from '@/lib/offline/db';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { bioPhotoUrl, cachedBios, loadBios, type Bio } from '@/lib/places';

export default function BiographyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { lang } = useAppShell();
  const isAr = lang === 'ar';
  const profile = useLiveQuery(() => offlineDb.profile.toCollection().first(), []);
  const zid = profile?.ziyaraId;
  const [bio, setBio] = useState<Bio | null>(null);
  const [showAr, setShowAr] = useState(false);

  useEffect(() => {
    if (!zid) return;
    setBio(cachedBios(zid).find((b) => b.id === id) ?? null);
    void loadBios(zid).then((l) => setBio(l.find((b) => b.id === id) ?? null));
  }, [zid, id]);

  if (!bio) return <div className="py-10 text-center text-[var(--text-secondary)]">{isAr ? 'جاري التحميل…' : 'Chargement…'}</div>;
  const photo = bioPhotoUrl(bio.photo_path);
  const arabicMode = isAr || showAr;
  const text = arabicMode && bio.body_ar ? bio.body_ar : bio.body_fr;
  const textIsAr = arabicMode && !!bio.body_ar;

  return (
    <article className="space-y-4 pb-8">
      <Link href="/biographie" className="text-sm font-semibold text-[var(--accent-primary)]">← {isAr ? 'السير' : 'Biographies'}</Link>
      {photo && <img src={photo} alt={bio.name_fr} className="w-full max-h-80 object-cover rounded-2xl" />}
      <header className="space-y-1">
        <h1 className="text-2xl font-bold">{isAr && bio.name_ar ? bio.name_ar : bio.name_fr}</h1>
        {bio.name_ar && !isAr && <div dir="rtl" lang="ar" className="text-xl text-[var(--accent-primary)]">{bio.name_ar}</div>}
        {bio.subtitle_fr && <div className="text-[var(--text-secondary)]">{bio.subtitle_fr}</div>}
        {bio.location && <div className="text-sm">📍 {bio.location}{bio.place_id && <> · <Link href={`/carte?focus=${bio.place_id}`} className="font-semibold text-[var(--accent-primary)]">{isAr ? 'على الخريطة' : 'Voir sur la carte'}</Link></>}</div>}
      </header>
      {bio.body_ar && !isAr && (
        <div className="flex gap-1 bg-[var(--bg-surface)] p-1 rounded-xl w-fit">
          <button type="button" onClick={() => setShowAr(false)} className={`h-10 px-4 rounded-lg text-sm font-semibold ${!showAr ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)]' : ''}`}>Français</button>
          <button type="button" onClick={() => setShowAr(true)} className={`h-10 px-4 rounded-lg text-sm font-semibold ${showAr ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)]' : ''}`}>العربية</button>
        </div>
      )}
      <div dir={textIsAr ? 'rtl' : 'ltr'} lang={textIsAr ? 'ar' : 'fr'} className={`whitespace-pre-line ${textIsAr ? 'text-xl leading-10' : 'text-base leading-7'}`}>{text}</div>
    </article>
  );
}
