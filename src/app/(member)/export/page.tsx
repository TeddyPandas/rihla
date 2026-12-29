'use client';

import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { offlineDb } from '@/lib/offline/db';
import { printZikrPdf } from '@/lib/export/zikr-pdf';
import { getFesTodayDate } from '@/lib/prayer/fes-schedule';
import { useAppShell } from '@/components/providers/app-shell-provider';

export default function ExportPage() {
  const { lang } = useAppShell();
  const isAr = lang === 'ar';
  const nf = (n: number) => n.toLocaleString(isAr ? 'ar-u-nu-latn' : 'fr-FR');
  const today = useMemo(() => getFesTodayDate(), []);
  const [range, setRange] = useState<'day' | 'stay' | 'custom'>('day');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [format, setFormat] = useState<'pdf' | 'csv'>('pdf');
  const [preparing, setPreparing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const entries = useLiveQuery(() => offlineDb.entries.toArray(), []) ?? [];
  const defs = useLiveQuery(() => offlineDb.zikrDefs.toArray(), []) ?? [];
  const profile = useLiveQuery(() => offlineDb.profile.toCollection().first(), []);
  const nameOf = (id: string) => {
    const d = defs.find((x) => x.id === id);
    return d ? (isAr ? d.nameAr || d.nameFr : d.nameFr) : id;
  };

  const active = entries
    .filter((e) => e.status === 'active' && (range === 'stay' || (range === 'day' && e.entryDate === today) || (range === 'custom' && e.entryDate >= from && e.entryDate <= to)))
    .sort((a, b) => a.createdAtClient.localeCompare(b.createdAtClient));

  const totals = new Map<string, number>();
  for (const e of active) totals.set(e.zikrId, (totals.get(e.zikrId) ?? 0) + e.quantity);

  const periodLabel = range === 'day' ? today : range === 'custom' ? `${from} → ${to}` : (isAr ? 'كل الرحلة' : 'tout le séjour');
  const summary = [
    `${isAr ? 'أذكاري' : 'Mes zikr'} — ${periodLabel}`,
    ...Array.from(totals.entries()).map(([id, q]) => `• ${nameOf(id)} : ${q}`),
  ].join('\n');

  function csvCell(v: string | number) {
    const s = String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function downloadCsv() {
    const rows = [['date', 'heure', 'zikr', 'quantite', 'source'].join(',')];
    for (const e of active) {
      const t = new Date(e.createdAtClient);
      const hh = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      rows.push([e.entryDate, hh, nameOf(e.zikrId), e.quantity, e.source === 'pot' ? 'réserve' : 'personnel'].map(csvCell).join(','));
    }
    const blob = new Blob(['﻿' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mes-zikr-${range === 'day' ? today : range === 'custom' ? `${from}_${to}` : 'sejour'}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function exportPdf() {
    const byDay = new Map<string, Map<string, number>>();
    for (const e of active) {
      const m = byDay.get(e.entryDate) ?? new Map<string, number>();
      m.set(e.zikrId, (m.get(e.zikrId) ?? 0) + e.quantity);
      byDay.set(e.entryDate, m);
    }
    const toRows = (m: Map<string, number>) => Array.from(m.entries()).map(([id, quantity]) => ({ name: nameOf(id), quantity }));
    setPreparing(true);
    try {
      await printZikrPdf({
        isAr,
        memberName: profile?.fullName ?? '',
        tripTitle: (isAr ? profile?.ziyaraTitleAr || profile?.ziyaraTitleFr : profile?.ziyaraTitleFr) ?? '',
        tripStart: profile?.startDate,
        tripEnd: profile?.endDate,
        ...(range === 'day' ? { from: today, to: today } : range === 'custom' ? { from, to } : {}),
        days: Array.from(byDay.keys()).sort().map((date) => ({ date, rows: toRows(byDay.get(date)!) })),
        totals: toRows(totals),
      });
    } finally {
      setPreparing(false);
    }
  }

  async function share() {
    try {
      if (navigator.share) { await navigator.share({ text: summary }); return; }
      await navigator.clipboard.writeText(summary);
      setMsg(isAr ? 'تم النسخ.' : 'Résumé copié.');
    } catch { /* annulé */ }
  }

  const btn = (on: boolean) => `flex-1 h-12 rounded-xl text-sm font-semibold border-[1.5px] ${on ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)] border-[var(--accent-primary)]' : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)]'}`;

  return (
    <div className="space-y-4 pb-6">
      <h1 className="text-2xl font-bold">{isAr ? 'تصدير أذكاري' : 'Exporter mes zikr'}</h1>
      <div className="flex gap-2">
        <button type="button" onClick={() => setRange('day')} className={btn(range === 'day')}>{isAr ? 'اليوم' : "Aujourd'hui"}</button>
        <button type="button" onClick={() => setRange('stay')} className={btn(range === 'stay')}>{isAr ? 'كل الرحلة' : 'Tout le séjour'}</button>
        <button type="button" onClick={() => setRange('custom')} className={btn(range === 'custom')}>{isAr ? 'فترة' : 'Période'}</button>
      </div>
      {range === 'custom' && (
        <div className="flex items-center gap-2 text-sm">
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="h-12 flex-1 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] tabular-nums" />
          <span>→</span>
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="h-12 flex-1 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] tabular-nums" />
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={() => setFormat('pdf')} className={btn(format === 'pdf')}>PDF</button>
        <button type="button" onClick={() => setFormat('csv')} className={btn(format === 'csv')}>CSV ({isAr ? 'جدول' : 'tableur'})</button>
      </div>
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
        {totals.size === 0 ? (
          <p className="text-base text-[var(--text-secondary)]">{isAr ? 'لا أذكار مسجّلة.' : 'Aucun zikr enregistré sur cette période.'}</p>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {Array.from(totals.entries()).map(([id, q]) => (
              <li key={id} className="py-2.5 flex justify-between gap-3"><span className="font-semibold">{nameOf(id)}</span><span className="tabular-nums font-bold">{nf(q)}</span></li>
            ))}
          </ul>
        )}
      </div>
      {msg && <div role="status" className="p-3 rounded-xl text-sm font-semibold bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]">{msg}</div>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={!active.length || preparing} onClick={format === 'pdf' ? exportPdf : downloadCsv} className="h-14 rounded-2xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold disabled:opacity-40">{format === 'pdf' ? (isAr ? 'إنشاء PDF' : 'Créer le PDF') : (isAr ? 'تنزيل CSV' : 'Télécharger (CSV)')}</button>
        <button type="button" disabled={!active.length} onClick={share} className="h-14 rounded-2xl border-[1.5px] border-[var(--accent-primary)] text-[var(--accent-primary)] font-semibold disabled:opacity-40">{isAr ? 'مشاركة / نسخ' : 'Partager / copier'}</button>
      </div>
    </div>
  );
}
