'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { clearNamesBadge } from '@/lib/badges/use-badges';

interface Row {
  id: string;
  seen_at: string | null;
  round_id: string;
  prayer_names: { full_name: string } | null;
  prayer_name_rounds: { round_no: number; cycle: number | null; created_at: string } | null;
}
interface Round { id: string; no: number; cycle: number | null; at: string; names: { id: string; name: string; isNew: boolean }[] }

const CACHE = 'ziyara_names_mine';

function group(rows: Row[], fresh: Set<string>): Round[] {
  const by = new Map<string, Round>();
  for (const r of rows) {
    const rd = r.prayer_name_rounds;
    if (!rd || !r.prayer_names) continue;
    if (!by.has(r.round_id)) by.set(r.round_id, { id: r.round_id, no: rd.round_no, cycle: rd.cycle, at: rd.created_at, names: [] });
    by.get(r.round_id)!.names.push({ id: r.id, name: r.prayer_names.full_name, isNew: fresh.has(r.id) });
  }
  const list = [...by.values()].sort((a, b) => b.no - a.no);
  list.forEach((rd) => rd.names.sort((a, b) => a.name.localeCompare(b.name, 'fr')));
  return list;
}

/** Onglet « Noms » côté membre : les noms confiés pour la prière, la répartition actuelle d'abord, les précédentes repliées. */
export function NamesTab({ ziyaraId, memberId, isAr, isOnline }: { ziyaraId: string; memberId: string; isAr: boolean; isOnline: boolean }) {
  const [rounds, setRounds] = useState<Round[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Les noms « nouveaux » restent marqués pendant toute la visite, même après l'enregistrement du « vu ».
  const fresh = useRef<Set<string>>(new Set());
  const nf = (n: number) => n.toLocaleString(isAr ? 'ar-u-nu-latn' : 'fr-FR');

  const load = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const sb = createClient();
    const { data, error } = await sb
      .from('prayer_name_assignments')
      .select('id, seen_at, round_id, prayer_names(full_name), prayer_name_rounds(round_no, cycle, created_at)')
      .eq('ziyara_id', ziyaraId)
      .eq('member_id', memberId);
    if (error) { setErr(error.message); return; }
    const rows = (data ?? []) as unknown as Row[];
    rows.forEach((r) => { if (!r.seen_at) fresh.current.add(r.id); });
    const g = group(rows, fresh.current);
    setRounds(g);
    setErr(null);
    try { localStorage.setItem(`${CACHE}_${ziyaraId}`, JSON.stringify(g.map((rd) => ({ ...rd, names: rd.names.map((n) => ({ ...n, isNew: false })) })))); } catch {}
    if (rows.some((r) => !r.seen_at)) {
      clearNamesBadge();
      await sb.rpc('names_mark_seen', { p_ziyara_id: ziyaraId });
    }
  }, [ziyaraId, memberId]);

  useEffect(() => {
    try { const c = localStorage.getItem(`${CACHE}_${ziyaraId}`); if (c) setRounds(JSON.parse(c)); } catch {}
  }, [ziyaraId]);
  useEffect(() => { void load(); }, [load, isOnline]);

  // Nouvelle répartition pendant que l'onglet est ouvert : elle apparaît aussitôt.
  useEffect(() => {
    const sb = createClient();
    const ch = sb.channel(`names-${memberId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'prayer_name_assignments', filter: `member_id=eq.${memberId}` }, () => { void load(); })
      .subscribe();
    return () => { void sb.removeChannel(ch); };
  }, [memberId, load]);

  const card = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4';
  const roundTitle = (rd: Round) => isAr
    ? `التوزيع ${nf(rd.no)}${rd.cycle ? ` · الختمة ${nf(rd.cycle)}` : ''}`
    : `Répartition n° ${rd.no}${rd.cycle ? ` · Coran n° ${rd.cycle}` : ''}`;
  const roundDate = (rd: Round) => new Date(rd.at).toLocaleDateString(isAr ? 'ar-u-nu-latn' : 'fr-FR', { day: 'numeric', month: 'long' });

  if (rounds === null) {
    return <div role="status" className="py-12 text-center text-base text-[var(--text-secondary)]">{err ?? (isAr ? 'جارٍ التحميل…' : 'Chargement…')}</div>;
  }
  if (rounds.length === 0) {
    return (
      <div className={`${card} text-base text-[var(--text-secondary)]`}>
        {isAr ? 'لم تُسند إليك أسماء بعد. ستصلك إشعارًا عند التوزيع.' : 'Aucun nom ne vous a encore été confié. Vous recevrez une notification dès la répartition.'}
      </div>
    );
  }

  const [current, ...older] = rounds;
  const newCount = current.names.filter((n) => n.isNew).length;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-[var(--hero-bg)] text-[var(--hero-text)] p-4">
        <div className="text-sm font-semibold text-[var(--hero-accent)]">{roundTitle(current)} · {roundDate(current)}</div>
        <div className="text-3xl font-semibold tabular-nums mt-1">
          {nf(current.names.length)} <span className="text-base font-medium">{isAr ? 'اسمًا للدعاء لهم' : current.names.length > 1 ? 'noms pour qui prier' : 'nom pour qui prier'}</span>
        </div>
        {newCount > 0 && <div className="text-xs mt-1.5 opacity-90">{isAr ? `${nf(newCount)} جديد` : `${newCount} nouveau${newCount > 1 ? 'x' : ''}`}</div>}
      </div>

      {!isOnline && <p className="text-sm text-[var(--text-secondary)] px-1">{isAr ? 'بدون اتصال : آخر قائمة محفوظة.' : 'Hors connexion : dernière liste enregistrée sur le téléphone.'}</p>}

      <ul className="space-y-2">
        {current.names.map((n) => (
          <li key={n.id} className={`rounded-2xl border-2 p-4 flex items-center gap-3 ${n.isNew ? 'border-[var(--accent-gold)] bg-[var(--accent-gold-soft)]' : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]'}`}>
            <span className="flex-1 min-w-0 text-lg font-semibold break-words">{n.name}</span>
            {n.isNew && <span className="shrink-0 px-2 py-0.5 rounded-full bg-[var(--status-late)] text-white text-xs font-bold">{isAr ? 'جديد' : 'Nouveau'}</span>}
          </li>
        ))}
      </ul>

      {older.length > 0 && (
        <section className="space-y-2 pt-2">
          <h2 className="text-sm font-semibold text-[var(--text-secondary)] px-1">{isAr ? 'التوزيعات السابقة' : 'Répartitions précédentes'}</h2>
          {older.map((rd) => (
            <details key={rd.id} className={card}>
              <summary className="cursor-pointer min-h-11 flex items-center gap-2 font-semibold">
                <span className="flex-1">{roundTitle(rd)}</span>
                <span className="text-sm font-normal text-[var(--text-secondary)] tabular-nums">{roundDate(rd)} · {nf(rd.names.length)}</span>
              </summary>
              <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
                {rd.names.map((n) => <li key={n.id} className="py-2 text-base">{n.name}</li>)}
              </ul>
            </details>
          ))}
        </section>
      )}
    </div>
  );
}
