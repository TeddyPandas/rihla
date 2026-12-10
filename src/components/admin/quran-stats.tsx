'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Donut, HBars, Kpi, Legend, LineChart } from '@/components/admin/charts';
import { cycleCount, cycleRange, quranStartDate } from '@/lib/quran/cycle';
import { getFesTodayDate } from '@/lib/prayer/fes-schedule';

interface Juz { cycle: number; juz: number; member_id: string | null; done_at: string | null }
interface Member { id: string; full_name: string | null; phone_e164: string }

const card = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 space-y-3';

/** Graphiques du Coran pour le gestionnaire : avancement des khatmas, par jour et par personne. */
export function QuranStats({ ziyara, members, days, isAr }: {
  ziyara: { id: string; start_date: string; end_date: string } | null; members: Member[]; days: string[]; isAr: boolean;
}) {
  const [rows, setRows] = useState<Juz[]>([]);
  const [cycleDays, setCycleDays] = useState(0);
  const [qSet, setQSet] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    if (!ziyara) return;
    const sb = createClient();
    const load = async () => {
      const [s, j] = await Promise.all([
        sb.from('quran_settings').select('enabled, cycle_days, start_date').eq('ziyara_id', ziyara.id).maybeSingle(),
        sb.from('quran_juz').select('cycle, juz, member_id, done_at').eq('ziyara_id', ziyara.id).limit(5000),
      ]);
      setEnabled(!!s.data?.enabled); setCycleDays(Number(s.data?.cycle_days ?? 0)); setQSet((s.data?.start_date as string | null) ?? null);
      setRows((j.data ?? []) as Juz[]);
    };
    void load();
    const ch = sb.channel('quran-stats').on('postgres_changes', { event: '*', schema: 'public', table: 'quran_juz' }, () => void load()).subscribe();
    return () => { void sb.removeChannel(ch); };
  }, [ziyara]);

  const today = getFesTodayDate();
  const m = useMemo(() => {
    if (!ziyara || !cycleDays) return null;
    const qs = quranStartDate(ziyara.start_date, ziyara.end_date, qSet);
    const nCycles = cycleCount(qs, ziyara.end_date, cycleDays);
    const planned = nCycles * 30;
    const done = rows.filter((r) => r.done_at).length;
    const assigned = rows.filter((r) => r.member_id).length;
    const ended = (c: number) => cycleRange(qs, ziyara.end_date, cycleDays, c).to < today;
    const late = rows.filter((r) => r.member_id && !r.done_at && ended(r.cycle)).length;
    const khatmas = Array.from({ length: nCycles }, (_, i) => rows.filter((r) => r.cycle === i + 1 && r.done_at).length).filter((n) => n >= 30).length;
    // Cumul des juz terminés par jour, et rythme prévu (30 juz par période, réparti sur ses jours).
    const doneDay = (d: string) => rows.filter((r) => r.done_at && r.done_at.slice(0, 10) <= d).length;
    const cumD = days.filter((d) => d <= today).map(doneDay);
    // Rythme prévu : rien avant le début du Coran, puis 30 juz par période.
    const cumT = days.map((d) => (d < qs ? 0 : Math.min(planned, Math.round(((Math.round((Date.parse(d) - Date.parse(qs)) / 86400000) + 1) / cycleDays) * 30))));
    const perMember = members.map((mb) => {
      const mine = rows.filter((r) => r.member_id === mb.id);
      return { mb, assigned: mine.length, done: mine.filter((r) => r.done_at).length, late: mine.filter((r) => !r.done_at && ended(r.cycle)).length };
    }).filter((x) => x.assigned > 0).sort((a, b) => b.done - a.done);
    const free = Math.max(0, planned - assigned);
    return { nCycles, planned, done, assigned, late, khatmas, cumD, cumT, perMember, free };
  }, [rows, cycleDays, qSet, ziyara, days, members, today]);

  if (enabled === false) return <div className={card}>{isAr ? 'القرآن غير مفعّل لهذه الرحلة.' : 'Le Coran n’est pas activé pour ce voyage (Zikr & Coran > Coran).'}</div>;
  if (!m) return <div className="py-10 text-center text-[var(--text-secondary)]">{isAr ? 'جاري التحميل…' : 'Chargement…'}</div>;

  const C = { pri: 'var(--accent-primary)', gold: 'var(--accent-gold)', ok: 'var(--status-ok)', late: 'var(--status-late)', mute: 'var(--border-strong)' };
  const labels = days.map((d) => d.slice(8) + '/' + d.slice(5, 7));
  const name = (x: Member) => x.full_name || x.phone_e164;
  const pct = m.planned ? Math.round((m.done / m.planned) * 100) : 0;
  const toRead = m.assigned - m.done - m.late;

  return (
    <div className="space-y-5">
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label={isAr ? 'أجزاء منجزة' : 'Juz terminés'} value={`${m.done} / ${m.planned}`} sub={`${pct}${isAr ? '٪' : ' %'}`} tone="ok" />
        <Kpi label={isAr ? 'ختمات كاملة' : 'Khatmas complètes'} value={`${m.khatmas} / ${m.nCycles}`} sub={isAr ? `ختمة كل ${cycleDays} أيام` : `1 Coran tous les ${cycleDays} jours`} tone="gold" />
        <Kpi label={isAr ? 'قيد القراءة' : 'À lire'} value={String(Math.max(0, toRead))} sub={`${m.free} ${isAr ? 'حرّ' : 'libres'}`} />
        <Kpi label={isAr ? 'متأخرة' : 'Juz en retard'} value={String(m.late)} sub={isAr ? 'فترة منتهية' : 'période terminée'} tone={m.late > 0 ? 'late' : 'ok'} />
      </section>

      <section className={card}>
        <h3 className="text-lg font-semibold">{isAr ? 'التقدم التراكمي' : 'Juz terminés, jour après jour'}</h3>
        <Legend items={[{ name: isAr ? 'المنجز' : 'Terminés', color: C.pri }, { name: isAr ? 'المخطط' : 'Rythme prévu', color: C.gold }]} />
        <LineChart labels={labels} series={[{ name: isAr ? 'المنجز' : 'Terminés', color: C.pri, values: m.cumD }, { name: isAr ? 'المخطط' : 'Rythme prévu', color: C.gold, dashed: true, values: m.cumT }]} />
      </section>

      <section className="grid lg:grid-cols-2 gap-5">
        <div className={card}>
          <h3 className="text-lg font-semibold">{isAr ? 'حسب الشخص' : 'Par personne'}</h3>
          <HBars rows={m.perMember.map((x) => ({ label: name(x.mb), value: x.done, max: x.assigned, right: `${x.done} / ${x.assigned}${x.late ? (isAr ? ` · ${x.late} متأخر` : ` · ${x.late} en retard`) : ''}`, color: x.late ? C.late : x.done === x.assigned ? C.ok : C.gold }))} />
        </div>
        <div className={card}>
          <h3 className="text-lg font-semibold">{isAr ? 'حالة الأجزاء' : 'État des juz'}</h3>
          <Donut center={`${pct}${isAr ? '٪' : ' %'}`} parts={[
            { name: isAr ? 'منجز' : 'Terminés', value: m.done, color: C.ok },
            { name: isAr ? 'قيد القراءة' : 'À lire', value: Math.max(0, toRead), color: C.gold },
            { name: isAr ? 'متأخر' : 'En retard', value: m.late, color: C.late },
            { name: isAr ? 'حرّ' : 'Libres', value: m.free, color: C.mute },
          ]} />
        </div>
      </section>
    </div>
  );
}
