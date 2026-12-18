'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { createClient } from '@/lib/supabase/client';
import { offlineDb } from '@/lib/offline/db';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { InfoBody } from '@/components/info/info-body';
import { getFesTodayDate } from '@/lib/prayer/fes-schedule';
import { clearProgrammeBadge, clearInvocationsBadge, useBadgeCounts } from '@/lib/badges/use-badges';

interface InfoRow {
  id: string; category: 'programme' | 'infos' | 'invocations'; title_fr: string; title_ar: string | null;
  body_fr: string; body_ar: string | null; day_date: string | null; sort_order: number; updated_at: string | null;
}

const cacheKey = (zid: string) => `ziyara_info_${zid}`;
const roomsKey = (zid: string) => `ziyara_rooms_${zid}`;
interface MyRoom { hotel: string; room_label: string; notes: string | null; roommates: string[] }

export default function InformationsPage() {
  const { lang } = useAppShell();
  const isAr = lang === 'ar';
  const profile = useLiveQuery(() => offlineDb.profile.toCollection().first(), []);
  const zid = profile?.ziyaraId;
  const mid = profile?.memberId;

  const [rows, setRows] = useState<InfoRow[]>([]);
  const [myRooms, setMyRooms] = useState<MyRoom[]>([]);
  const [loading, setLoading] = useState(true);
  const [fromCache, setFromCache] = useState(false);
  const [tab, setTab] = useState<'programme' | 'infos' | 'invocations'>('invocations');
  const [open, setOpen] = useState<Set<string>>(new Set());
  // Date (ms) de la visite précédente de chaque onglet, gardée pour marquer « Nouveau » le temps de cette visite-ci.
  const [seenAt, setSeenAt] = useState<{ programme: number; invocations: number }>({ programme: 0, invocations: 0 });
  const today = getFesTodayDate();

  // Pastille sur les boutons d'onglets eux-mêmes : capturée une seule fois à l'arrivée sur la page
  // (avant que l'onglet par défaut ne vide son propre compteur), pour indiquer lequel des deux onglets
  // contient la nouveauté sans avoir à y entrer pour le découvrir.
  const badgeCounts = useBadgeCounts();
  const [tabDots, setTabDots] = useState<{ programme: boolean; invocations: boolean }>(() => ({
    programme: badgeCounts.programme > 0,
    invocations: badgeCounts.invocations > 0,
  }));

  // La pastille « nouveau » de chaque onglet se vide uniquement en ouvrant cet onglet précis ;
  // on garde la date d'avant pour savoir quelles fiches étiqueter « Nouveau » sur cette visite.
  useEffect(() => {
    if (tab === 'programme') { setSeenAt((s) => ({ ...s, programme: clearProgrammeBadge() })); setTabDots((d) => ({ ...d, programme: false })); }
    if (tab === 'invocations') { setSeenAt((s) => ({ ...s, invocations: clearInvocationsBadge() })); setTabDots((d) => ({ ...d, invocations: false })); }
  }, [tab]);

  useEffect(() => {
    if (!zid) return;
    let cancelled = false;
    (async () => {
      // Affiche tout de suite la dernière version connue (utile sans réseau), puis rafraîchit.
      try {
        const cached = localStorage.getItem(cacheKey(zid));
        if (cached && !cancelled) { setRows(JSON.parse(cached) as InfoRow[]); setFromCache(true); setLoading(false); }
      } catch { /* ignore */ }
      try {
        // Fiches pour tout le monde + celles adressées à cette personne (un gestionnaire voit aussi celles des autres).
        let q = createClient().from('ziyara_info').select('*').eq('ziyara_id', zid);
        if (mid) q = q.or(`recipient_member_ids.is.null,recipient_member_ids.cs.{${mid}}`);
        const { data, error } = await q.order('sort_order');
        if (error) throw error;
        if (!cancelled && data) {
          setRows(data as InfoRow[]);
          setFromCache(false);
          try { localStorage.setItem(cacheKey(zid), JSON.stringify(data)); } catch { /* ignore */ }
        }
      } catch { /* hors-ligne : on garde le cache */ }
      try {
        const cachedRooms = localStorage.getItem(roomsKey(zid));
        if (cachedRooms && !cancelled) setMyRooms(JSON.parse(cachedRooms) as MyRoom[]);
      } catch { /* ignore */ }
      try {
        const { data, error } = await createClient().rpc('my_rooms', { p_ziyara_id: zid });
        if (error) throw error;
        if (!cancelled && data) {
          setMyRooms(data as MyRoom[]);
          try { localStorage.setItem(roomsKey(zid), JSON.stringify(data)); } catch { /* ignore */ }
        }
      } catch { /* hors-ligne */ }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [zid, mid]);

  const list = useMemo(() => rows.filter((r) => r.category === tab).sort((a, b) => a.sort_order - b.sort_order), [rows, tab]);
  const hasProgramme = rows.some((r) => r.category === 'programme');
  const hasInfos = rows.some((r) => r.category !== 'programme');

  // Le jour d'aujourd'hui est ouvert par défaut ; pour les infos pratiques tout est ouvert.
  useEffect(() => {
    const next = new Set<string>();
    for (const r of list) if (tab !== 'programme' || r.day_date === today) next.add(r.id);
    if (next.size === 0 && list[0]) next.add(list[0].id);
    setOpen(next);
  }, [tab, list, today]);

  const toggle = (id: string) => setOpen((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const tabBtn = (active: boolean) => `relative flex-1 min-w-0 h-12 px-1 leading-tight rounded-xl text-sm font-semibold border-[1.5px] ${active ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)] border-[var(--accent-primary)]' : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)]'}`;
  const tabDot = <span className="absolute top-1.5 end-2 w-2.5 h-2.5 rounded-full bg-[var(--status-late)]" />;

  return (
    <div className="space-y-4 pb-8">
      <div className="flex gap-2">
        <button type="button" onClick={() => setTab('invocations')} className={tabBtn(tab === 'invocations')}>{isAr ? 'أدعية' : 'Invocations'}{tabDots.invocations && tabDot}</button>
        <button type="button" onClick={() => setTab('programme')} className={tabBtn(tab === 'programme')}>{isAr ? 'البرنامج' : 'Programme'}{tabDots.programme && tabDot}</button>
        <button type="button" onClick={() => setTab('infos')} className={tabBtn(tab === 'infos')}>{isAr ? 'معلومات عملية' : 'Infos pratiques'}</button>
      </div>

      {myRooms.length > 0 && (
        <section className={myRooms.length > 1 ? 'grid grid-cols-2 gap-2.5 items-stretch' : 'space-y-2.5'}>
          {myRooms.map((r) => (
            <div key={r.hotel} className="rounded-2xl bg-[var(--hero-bg)] text-[var(--hero-text)] p-3 space-y-1 min-w-0">
              <div className="text-xs font-semibold text-[var(--hero-accent)] leading-snug">{isAr ? 'غرفتي' : 'Ma chambre'} · {r.hotel}</div>
              <div className="text-2xl font-bold tabular-nums">{r.room_label}</div>
              <div className="text-xs opacity-90 leading-snug">
                {r.roommates.length > 0
                  ? (isAr ? `مع: ${r.roommates.join('، ')}` : `Avec : ${r.roommates.join(', ')}`)
                  : (isAr ? 'وحدك في الغرفة' : 'Seul(e) dans la chambre')}
              </div>
              {r.notes && <div className="text-xs opacity-80">{r.notes}</div>}
            </div>
          ))}
        </section>
      )}

      {fromCache && (
        <p className="text-xs text-[var(--text-secondary)] px-1">{isAr ? 'نسخة محفوظة على هاتفك (بدون إنترنت).' : 'Version enregistrée sur votre téléphone (hors connexion).'}</p>
      )}

      {loading && rows.length === 0 ? (
        <p className="text-sm text-[var(--text-secondary)] px-1">…</p>
      ) : list.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 text-center text-[var(--text-secondary)]">
          {(tab === 'programme' ? hasInfos : hasProgramme)
            ? (isAr ? 'لا شيء في هذا القسم بعد.' : 'Rien dans cette section pour le moment.')
            : (isAr ? 'لم ينشر المسؤول معلومات بعد.' : 'Le gestionnaire n’a pas encore publié d’informations.')}
        </div>
      ) : (
        list.map((r) => {
          const isOpen = open.has(r.id);
          const isToday = r.day_date === today;
          const title = (isAr && r.title_ar) || r.title_fr;
          const body = (isAr && r.body_ar) || r.body_fr;
          const tabSeenAt = tab === 'programme' ? seenAt.programme : tab === 'invocations' ? seenAt.invocations : null;
          const isNew = tabSeenAt !== null && tabSeenAt > 0 && r.updated_at !== null && new Date(r.updated_at).getTime() > tabSeenAt;
          return (
            <section key={r.id} className={`rounded-2xl border-[1.5px] bg-[var(--bg-elevated)] ${isToday ? 'border-[var(--accent-gold)]' : 'border-[var(--border-subtle)]'}`}>
              <button type="button" onClick={() => toggle(r.id)} aria-expanded={isOpen} className="w-full text-start p-4 flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="block font-semibold text-base">{title}</span>
                  <span className="flex flex-wrap gap-1.5 mt-1">
                    {isNew && <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--status-late-soft)] text-[var(--status-late)]">{isAr ? 'جديد' : 'Nouveau'}</span>}
                    {isToday && <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--accent-gold-soft)] text-[var(--accent-gold-text)]">{isAr ? 'اليوم' : 'Aujourd’hui'}</span>}
                  </span>
                </span>
                <span aria-hidden="true" className="text-[var(--text-secondary)] mt-0.5">{isOpen ? '▲' : '▼'}</span>
              </button>
              {isOpen && <div className="px-4 pb-4 border-t border-[var(--border-subtle)] pt-3" dir={isAr && r.body_ar ? 'rtl' : undefined}><InfoBody body={body} /></div>}
            </section>
          );
        })
      )}
    </div>
  );
}
