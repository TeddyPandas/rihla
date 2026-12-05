'use client';

import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { offlineDb } from '@/lib/offline/db';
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
  const [msg, setMsg] = useState<string | null>(null);

  const entries = useLiveQuery(() => offlineDb.entries.toArray(), []) ?? [];
  const defs = useLiveQuery(() => offlineDb.zikrDefs.toArray(), []) ?? [];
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

  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;');

  function exportPdf() {
    // Page imprimable : le navigateur propose « Enregistrer au format PDF » (fonctionne hors ligne, arabe inclus).
    const byDay = new Map<string, Map<string, number>>();
    for (const e of active) {
      const m = byDay.get(e.entryDate) ?? new Map<string, number>();
      m.set(e.zikrId, (m.get(e.zikrId) ?? 0) + e.quantity);
      byDay.set(e.entryDate, m);
    }
    const days = Array.from(byDay.keys()).sort();
    const body = days.map((d) => `<h2>${d}</h2><table>${Array.from(byDay.get(d)!.entries()).map(([id, q]) => `<tr><td>${esc(nameOf(id))}</td><td class="n">${q}</td></tr>`).join('')}</table>`).join('');
    const totalRows = Array.from(totals.entries()).map(([id, q]) => `<tr><td>${esc(nameOf(id))}</td><td class="n">${q}</td></tr>`).join('');
    const html = `<!doctype html><html lang="${isAr ? 'ar' : 'fr'}" dir="${isAr ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>Zaadul Moussafir — ${isAr ? 'أذكاري' : 'Mes zikr'}</title>
<style>body{font-family:system-ui,'Noto Naskh Arabic',serif;margin:24px;color:#111}h1{font-size:20px;margin:0}p{color:#555;margin:4px 0 16px}h2{font-size:15px;margin:18px 0 6px;border-bottom:1px solid #ccc}table{width:100%;border-collapse:collapse}td{padding:5px 4px;border-bottom:1px solid #eee;font-size:14px}td.n{text-align:end;font-weight:700;width:90px}.tot{margin-top:24px;border-top:2px solid #111}</style></head><body>
<h1>Zaadul Moussafir — زاد المسافر</h1><p>${isAr ? 'أذكاري' : 'Mes zikr'} · ${esc(periodLabel)}</p>${body}
<div class="tot"><h2>${isAr ? 'المجموع' : 'Total de la période'}</h2><table>${totalRows}</table></div></body></html>`;
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
    document.body.appendChild(f);
    const doc = f.contentDocument!;
    doc.open(); doc.write(html); doc.close();
    setTimeout(() => { f.contentWindow?.focus(); f.contentWindow?.print(); setTimeout(() => f.remove(), 60000); }, 300);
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
        <button type="button" disabled={!active.length} onClick={format === 'pdf' ? exportPdf : downloadCsv} className="h-14 rounded-2xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold disabled:opacity-40">{format === 'pdf' ? (isAr ? 'إنشاء PDF' : 'Créer le PDF') : (isAr ? 'تنزيل CSV' : 'Télécharger (CSV)')}</button>
        <button type="button" disabled={!active.length} onClick={share} className="h-14 rounded-2xl border-[1.5px] border-[var(--accent-primary)] text-[var(--accent-primary)] font-semibold disabled:opacity-40">{isAr ? 'مشاركة / نسخ' : 'Partager / copier'}</button>
      </div>
    </div>
  );
}
