'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { getManagedZiyara } from '@/lib/ziyara/current';
import { currentCycle, cycleRange, quranStartDate } from '@/lib/quran/cycle';
import { getFesTodayDate } from '@/lib/prayer/fes-schedule';

/** Résumé Coran pour le tableau de bord : période en cours, juz terminés, juz en retard. */
export function QuranDashCard({ isAr }: { isAr: boolean }) {
  const [s, setS] = useState<{ cycle: number; done: number; assigned: number; late: number; from: string; to: string } | null>(null);
  useEffect(() => {
    void (async () => {
      const sb = createClient();
      const z = await getManagedZiyara(sb);
      if (!z) return;
      const q = await sb.from('quran_settings').select('enabled, cycle_days, start_date').eq('ziyara_id', z.id).maybeSingle();
      if (!q.data?.enabled) return;
      const cd = Number(q.data.cycle_days);
      const today = getFesTodayDate();
      const qs = quranStartDate(z.start_date, z.end_date, q.data.start_date as string | null);
      const c = currentCycle(qs, z.end_date, cd, today);
      const { data } = await sb.from('quran_juz').select('cycle, member_id, done_at').eq('ziyara_id', z.id).limit(5000);
      const rows = data ?? [];
      const cur = rows.filter((r) => r.cycle === c);
      const late = rows.filter((r) => r.member_id && !r.done_at && cycleRange(qs, z.end_date, cd, r.cycle).to < today).length;
      const r = cycleRange(qs, z.end_date, cd, c);
      setS({ cycle: c, done: cur.filter((x) => x.done_at).length, assigned: cur.filter((x) => x.member_id).length, late, from: r.from, to: r.to });
    })();
  }, []);
  if (!s) return null;
  return (
    <Link href="/admin/coran" className="block rounded-2xl bg-[var(--hero-bg)] text-[var(--hero-text)] p-4 space-y-2">
      <div className="flex items-center text-sm font-semibold text-[var(--hero-accent)]">
        <span className="flex-1">{isAr ? `القرآن · الختمة ${s.cycle}` : `Coran · période ${s.cycle}`} <span className="opacity-70 tabular-nums">({s.from.slice(8)}/{s.from.slice(5, 7)} → {s.to.slice(8)}/{s.to.slice(5, 7)})</span></span>
        <span aria-hidden="true">›</span>
      </div>
      <div className="flex items-baseline gap-2"><span className="text-3xl font-semibold tabular-nums">{s.done} / 30</span><span className="text-sm">{isAr ? 'جزءًا منجزًا' : 'juz terminés'}</span></div>
      <div className="h-2.5 rounded-full bg-white/15 overflow-hidden"><div className="h-full rounded-full bg-[var(--hero-accent)]" style={{ width: `${(s.done / 30) * 100}%` }} /></div>
      <div className="text-xs tabular-nums opacity-85">
        {isAr ? `${s.assigned} مُسند من 30` : `${s.assigned} attribués sur 30`}
        {s.late > 0 && <span className="ms-2 px-2 py-0.5 rounded-full bg-[var(--status-late)] text-white font-semibold">{isAr ? `${s.late} متأخر` : `${s.late} en retard`}</span>}
      </div>
    </Link>
  );
}
