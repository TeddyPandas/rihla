'use client';

import { confirmSheet } from '@/components/ui/sheet-dialog';
import { fetchAll } from '@/lib/supabase/fetch-all';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { getManagedZiyara, pickMemberRow } from '@/lib/ziyara/current';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { listDays } from '@/lib/distribution';
import { NameSearch, nameMatch } from '@/components/admin/name-search';
import { getFesTodayDate } from '@/lib/prayer/fes-schedule';
import { kickPushDispatch } from '@/lib/push/kick';

interface MemberItem { id: string; full_name: string | null; phone_e164: string }
interface ZikrItem { id: string; name_fr: string; name_ar: string | null }
interface GoalItem { id: string; member_id: string; zikr_id: string; target_date: string | null; initial_target: number; adjusted_delta: number }
interface EntryItem { member_id: string; zikr_id: string; entry_date: string; source: 'personal' | 'pot'; quantity: number }
interface RedistItem {
  id: string; zikr_id: string; target_date: string | null;
  from_member_id: string; to_member_id: string | null; mode: 'pot' | 'targeted' | 'carryover';
  quantity: number; status: 'active' | 'cancelled'; created_at: string;
}
type Cell = { goal: GoalItem; target: number; done: number; remaining: number };

const box = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5';
const STAY = 'stay';

export default function CheikhRedistributePage() {
  const { lang } = useAppShell();
  const isAr = lang === 'ar';
  const nf = (n: number) => n.toLocaleString(isAr ? 'ar-u-nu-latn' : 'fr-FR');

  const [ziyara, setZiyara] = useState<{ id: string; start_date: string; end_date: string } | null>(null);
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [zikrs, setZikrs] = useState<ZikrItem[]>([]);
  const [goals, setGoals] = useState<GoalItem[]>([]);
  const [entries, setEntries] = useState<EntryItem[]>([]);
  const [history, setHistory] = useState<RedistItem[]>([]);

  const [zikrId, setZikrId] = useState('');
  const [fromMembers, setFromMembers] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [mq, setMq] = useState('');
  const [rq, setRq] = useState('');
  const [showAll, setShowAll] = useState(false); // cases reprises : `${membre}|${jour}`
  const [takeStr, setTakeStr] = useState(''); // vide = tout le reste sélectionné
  const [recipients, setRecipients] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<'equal' | 'custom'>('equal');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [useReserve, setUseReserve] = useState(false);
  const [reserveStr, setReserveStr] = useState('');
  const [destDay, setDestDay] = useState('');
  const [busy, setBusy] = useState(false);
  const [fb, setFb] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [prefill, setPrefill] = useState<{ member: string; zikr: string | null; day: string | null } | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const m = q.get('member');
    if (m) setPrefill({ member: m, zikr: q.get('zikr'), day: q.get('day') });
    if (m && q.get('qty')) setTakeStr(q.get('qty') ?? '');
  }, []);

  const loadData = useCallback(async () => {
    const supabase = createClient();
    const zData = await getManagedZiyara(supabase);
    if (!zData) return;
    setZiyara(zData);
    const [mRes, zRes, gRes, eRes, hRes] = await Promise.all([
      supabase.from('group_members').select('id, full_name, phone_e164').eq('ziyara_id', zData.id).order('created_at'),
      supabase.from('zikr_definitions').select('id, name_fr, name_ar').eq('ziyara_id', zData.id).order('sort_order'),
      fetchAll((a, b) => supabase.from('member_goals').select('id, member_id, zikr_id, target_date, initial_target, adjusted_delta').eq('ziyara_id', zData.id).order('id').range(a, b)),
      fetchAll((a, b) => supabase.from('zikr_entries').select('member_id, zikr_id, entry_date, source, quantity').eq('ziyara_id', zData.id).eq('status', 'active').order('id').range(a, b)),
      supabase.from('goal_redistributions')
        .select('id, zikr_id, target_date, from_member_id, to_member_id, mode, quantity, status, created_at')
        .eq('ziyara_id', zData.id).neq('mode', 'carryover').order('created_at', { ascending: false }).limit(40),
    ]);
    if (mRes.data) {
      setMembers(mRes.data);
      setFromMembers((p) => (p.size === 0 ? new Set(mRes.data.map((m) => m.id)) : p));
    }
    if (zRes.data) {
      setZikrs(zRes.data);
      setZikrId((p) => p || zRes.data[0]?.id || '');
    }
    if (gRes.data) setGoals(gRes.data.map((g) => ({ ...g, initial_target: Number(g.initial_target), adjusted_delta: Number(g.adjusted_delta) })));
    if (eRes.data) setEntries(eRes.data.map((e) => ({ ...e, quantity: Number(e.quantity) })));
    if (hRes.data) setHistory(hRes.data.map((h) => ({ ...h, quantity: Number(h.quantity) })) as RedistItem[]);
  }, []);

  useEffect(() => { void loadData(); }, [loadData]);

  const days = useMemo(() => (ziyara ? listDays(ziyara.start_date, ziyara.end_date) : []), [ziyara]);
  const today = getFesTodayDate();
  const memberName = (id: string | null) => {
    const m = members.find((x) => x.id === id);
    return m ? m.full_name || m.phone_e164 : '—';
  };

  const cells = useMemo(() => {
    const map = new Map<string, Cell>();
    const zGoals = goals.filter((g) => g.zikr_id === zikrId);
    for (const g of zGoals) {
      const datedDays = new Set(zGoals.filter((x) => x.member_id === g.member_id && x.target_date).map((x) => x.target_date as string));
      const target = Math.max(0, g.initial_target + g.adjusted_delta);
      const done = entries
        .filter((e) => e.member_id === g.member_id && e.zikr_id === zikrId && e.source === 'personal' &&
          (g.target_date === null ? !datedDays.has(e.entry_date) : e.entry_date === g.target_date))
        .reduce((a, e) => a + e.quantity, 0);
      map.set(`${g.member_id}|${g.target_date ?? STAY}`, { goal: g, target, done, remaining: Math.max(0, target - done) });
    }
    return map;
  }, [goals, entries, zikrId]);

  const hasStay = useMemo(() => [...cells.values()].some((c) => c.goal.target_date === null), [cells]);
  const columns = useMemo(() => [...days, ...(hasStay ? [STAY] : [])], [days, hasStay]);
  // Par défaut, seuls les membres qui ont du retard sur ce zikr sont listés (lisible avec 30–40 personnes).
  const hasLate = (id: string) => columns.some((c) => c !== STAY && c < today && (cells.get(`${id}|${c}`)?.remaining ?? 0) > 0);
  const hasSel = (id: string) => [...sel].some((k) => k.startsWith(id + '|'));
  const shownMembers = members.filter((m) => fromMembers.has(m.id) && nameMatch(m, mq) && (showAll || fromMembers.size === 1 || hasLate(m.id) || hasSel(m.id)));
  const colRemaining = (col: string) => shownMembers.reduce((a, m) => a + (cells.get(`${m.id}|${col}`)?.remaining ?? 0), 0);

  const isLate = (col: string) => col !== STAY && col < today;
  const selectedCells = useMemo(() => {
    const out: { member: MemberItem; col: string; cell: Cell }[] = [];
    for (const m of shownMembers) for (const c of columns) {
      const cell = cells.get(`${m.id}|${c}`);
      if (cell && cell.remaining > 0 && sel.has(`${m.id}|${c}`)) out.push({ member: m, col: c, cell });
    }
    // les jours en retard d'abord, du plus ancien au plus récent
    return out.sort((x, y) => (x.col === STAY ? 1 : y.col === STAY ? -1 : x.col.localeCompare(y.col)));
  }, [shownMembers, columns, cells, sel]);

  const totalRemaining = selectedCells.reduce((a, x) => a + x.cell.remaining, 0);
  const take = takeStr.trim() === '' ? totalRemaining : Math.max(0, parseInt(takeStr, 10) || 0);
  const sourceIds = new Set(selectedCells.map((x) => x.member.id));
  const recList = members.filter((m) => recipients.has(m.id) && !sourceIds.has(m.id));
  const reserve = useReserve ? Math.max(0, parseInt(reserveStr, 10) || 0) : 0;
  const forMembers = Math.max(0, take - reserve);
  const recQty = useMemo(() => {
    const out = new Map<string, number>();
    if (mode === 'equal') {
      const n = recList.length;
      if (n > 0) { const base = Math.floor(forMembers / n), extra = forMembers % n; recList.forEach((m, i) => out.set(m.id, base + (i < extra ? 1 : 0))); }
    } else recList.forEach((m) => out.set(m.id, Math.max(0, parseInt(qty[m.id] ?? '', 10) || 0)));
    return out;
  }, [mode, recList, forMembers, qty]);
  const given = [...recQty.values()].reduce((a, b) => a + b, 0) + reserve;
  const leftToGive = take - given;

  // Découpage : chaque case reprise donne sa part, dans l'ordre, aux destinataires puis à la Réserve.
  const plan = useMemo(() => {
    const targets: { id: string | null; left: number }[] = [...recList.map((m) => ({ id: m.id, left: recQty.get(m.id) ?? 0 })), { id: null, left: reserve }].filter((t) => t.left > 0);
    let toTake = take;
    let j = 0;
    const out: { member: MemberItem; col: string; cell: Cell; pot: number; allocs: { member_id: string; quantity: number }[] }[] = [];
    for (const x of selectedCells) {
      if (toTake <= 0) break;
      let a = Math.min(x.cell.remaining, toTake);
      toTake -= a;
      const p = { ...x, pot: 0, allocs: [] as { member_id: string; quantity: number }[] };
      while (a > 0 && j < targets.length) {
        const t = targets[j];
        const g = Math.min(a, t.left);
        if (t.id === null) p.pot += g;
        else { const ex = p.allocs.find((z) => z.member_id === t.id); if (ex) ex.quantity += g; else p.allocs.push({ member_id: t.id, quantity: g }); }
        a -= g; t.left -= g;
        if (t.left === 0) j++;
      }
      if (p.pot > 0 || p.allocs.length > 0) out.push(p);
    }
    return out;
  }, [selectedCells, recList, recQty, reserve, take]);

  const problem =
    selectedCells.length === 0 ? (isAr ? 'اختر ما تريد استرجاعه.' : 'Cochez d’abord ce que vous reprenez (cases ou jours).')
    : take <= 0 ? (isAr ? 'الكمية يجب أن تكون موجبة.' : 'La quantité à reprendre doit être positive.')
    : take > totalRemaining ? (isAr ? 'الكمية أكبر من المتبقي.' : `Vous ne pouvez pas reprendre plus que le reste (${nf(totalRemaining)}).`)
    : recList.length === 0 && reserve === 0 ? (isAr ? 'اختر من يستلم.' : 'Choisissez à qui donner.')
    : leftToGive > 0 ? (isAr ? `بقي ${nf(leftToGive)} للتوزيع.` : `Il reste ${nf(leftToGive)} à attribuer.`)
    : leftToGive < 0 ? (isAr ? `زيادة ${nf(-leftToGive)}.` : `Vous attribuez ${nf(-leftToGive)} de trop.`)
    : null;

  // Jour d'ajout chez les destinataires : aujourd'hui (dans les dates du voyage) par défaut.
  useEffect(() => {
    if (!ziyara || destDay) return;
    setDestDay(today < ziyara.start_date ? ziyara.start_date : today > ziyara.end_date ? ziyara.end_date : today);
  }, [ziyara, destDay, today]);

  // Arrivée depuis « Réattribuer » : membre (et zikr) présélectionnés, jours en retard cochés.
  useEffect(() => {
    if (!prefill || members.length === 0 || zikrs.length === 0) return;
    if (prefill.zikr && zikrs.some((z) => z.id === prefill.zikr) && zikrId !== prefill.zikr) { setZikrId(prefill.zikr); return; }
    setFromMembers(new Set([prefill.member]));
    const late = columns.filter((c) => (prefill.day ? c === prefill.day : isLate(c)) && (cells.get(`${prefill.member}|${c}`)?.remaining ?? 0) > 0);
    setSel(new Set((late.length ? late : columns.filter((c) => (cells.get(`${prefill.member}|${c}`)?.remaining ?? 0) > 0)).map((c) => `${prefill.member}|${c}`)));
    setPrefill(null);
  }, [prefill, members, zikrs, zikrId, columns, cells]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickCells = (pred: (m: string, c: string) => boolean) => {
    const n = new Set<string>();
    for (const m of shownMembers) for (const c of columns) if ((cells.get(`${m.id}|${c}`)?.remaining ?? 0) > 0 && pred(m.id, c)) n.add(`${m.id}|${c}`);
    setSel(n);
  };
  const colKeys = (c: string) => shownMembers.filter((m) => (cells.get(`${m.id}|${c}`)?.remaining ?? 0) > 0).map((m) => `${m.id}|${c}`);
  const colChecked = (c: string) => { const k = colKeys(c); return k.length > 0 && k.every((x) => sel.has(x)); };
  const toggleCol = (c: string) => { const k = colKeys(c); const n = new Set(sel); if (colChecked(c)) k.forEach((x) => n.delete(x)); else k.forEach((x) => n.add(x)); setSel(n); };

  const colLabel = (c: string) => (c === STAY ? (isAr ? 'الزيارة' : 'Séjour') : c.slice(5).split('-').reverse().join('/'));

  function toggle<T>(set: Set<T>, v: T): Set<T> {
    const n = new Set(set);
    if (n.has(v)) n.delete(v); else n.add(v);
    return n;
  }

  async function run() {
    if (!ziyara || plan.length === 0 || problem) return;
    if (!await confirmSheet(isAr ? `إعادة توزيع ${nf(take)} ؟` : `Réattribuer ${nf(take)} ?`)) return;
    setBusy(true);
    setFb(null);
    const supabase = createClient();
    let done = 0;
    const errors: string[] = [];
    for (const p of plan) {
      const { error } = await supabase.rpc('redistribute_remaining', {
        p_ziyara_id: ziyara.id,
        p_zikr_id: zikrId,
        p_target_date: p.cell.goal.target_date,
        p_from_member_id: p.member.id,
        p_pot_qty: p.pot,
        p_targeted_allocations: p.allocs.map((a) => ({ ...a, ...(destDay && p.col !== STAY ? { target_date: destDay } : {}) })),
      });
      if (error) errors.push(`${p.member.full_name || p.member.phone_e164} ${colLabel(p.col)} : ${error.message}`);
      else done++;
    }
    setBusy(false);
    if (done > 0) kickPushDispatch(ziyara.id); // fait sonner les téléphones des personnes concernées
    setFb(errors.length === 0
      ? { type: 'ok', msg: isAr ? `تمت إعادة التوزيع (${done}).` : `Redistribution effectuée (${done} cycle(s)).` }
      : { type: 'err', msg: `${done} OK, ${errors.length} en erreur — ${errors.slice(0, 3).join(' | ')}` });
    setSel(new Set()); setTakeStr(''); setQty({}); setReserveStr('');
    await loadData();
  }

  async function cancel(id: string) {
    if (!await confirmSheet(isAr ? 'إلغاء إعادة التوزيع هذه؟' : 'Annuler cette redistribution ?')) return;
    const { error } = await createClient().rpc('cancel_redistribution', { p_redistribution_id: id, p_reason: null });
    setFb(error ? { type: 'err', msg: error.message } : { type: 'ok', msg: isAr ? 'تم الإلغاء.' : 'Redistribution annulée.' });
    await loadData();
  }

  const cellStyle = (c: Cell | undefined, col: string) => {
    if (!c) return 'text-[var(--text-secondary)]/50';
    if (c.remaining === 0) return 'bg-[var(--status-ok-soft)] text-[var(--status-ok)]';
    if (col !== STAY && col < today) return 'bg-[var(--status-late-soft)] text-[var(--status-late)]';
    return c.done > 0 ? 'bg-[var(--status-offline-soft)] text-[var(--status-offline)]' : 'bg-[var(--bg-surface)] text-[var(--text-primary)]';
  };
  const chk = 'h-5 w-5 accent-[var(--accent-primary)]';
  const zname = (id: string) => { const z = zikrs.find((x) => x.id === id); return z ? (isAr ? (z.name_ar || z.name_fr) : z.name_fr) : '—'; };

  return (
    <div className="space-y-6">
      {fb && (
        <div role="status" className={`p-3.5 rounded-xl text-sm font-semibold ${fb.type === 'ok' ? 'bg-[var(--status-ok-soft)] text-[var(--status-ok)]' : 'bg-[var(--status-late-soft)] text-[var(--status-late)]'}`}>{fb.msg}</div>
      )}

      <section className={`${box} space-y-4`}>
        <div>
          <h2 className="text-xl font-semibold">{isAr ? 'إعادة التوزيع' : 'Redistribuer / réattribuer'}</h2>
          <p className="text-sm text-[var(--text-secondary)] mt-1">{isAr ? 'اختر الذكر والأعضاء، راجع تقدم كل يوم، ثم اختر الأيام.' : 'Choisissez le zikr, cochez ce que vous reprenez (le retard d’une personne, un jour…), puis dites à qui le donner et combien.'}</p>
        </div>
        <div className="sm:w-1/2">
          <label className="block text-sm font-semibold text-[var(--text-secondary)] mb-1.5">{isAr ? 'الذكر' : 'Zikr'}</label>
          <select value={zikrId} onChange={(e) => { setZikrId(e.target.value); setSel(new Set()); setTakeStr(''); }} className="w-full h-12 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base">
            {zikrs.map((z) => <option key={z.id} value={z.id}>{isAr ? (z.name_ar || z.name_fr) : z.name_fr}</option>)}
          </select>
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1 bg-[var(--bg-surface)] p-1 rounded-xl">
              <button type="button" onClick={() => setShowAll(false)} className={`h-10 px-4 rounded-lg text-sm font-semibold ${!showAll ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)]' : ''}`}>{isAr ? 'المتأخرون' : 'Membres en retard'}</button>
              <button type="button" onClick={() => setShowAll(true)} className={`h-10 px-4 rounded-lg text-sm font-semibold ${showAll ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)]' : ''}`}>{isAr ? 'الكل' : 'Tous les membres'}</button>
            </div>
            {fromMembers.size < members.length && (
              <button type="button" onClick={() => setFromMembers(new Set(members.map((m) => m.id)))} className="h-10 px-3 rounded-xl border border-[var(--border-subtle)] text-sm font-semibold">
                {isAr ? 'إزالة التصفية' : `Filtré sur ${members.filter((m) => fromMembers.has(m.id)).map((m) => m.full_name || m.phone_e164).join(', ')} · ✕`}
              </button>
            )}
          </div>
          <NameSearch value={mq} onChange={setMq} isAr={isAr} />
        </div>
      </section>

      <section data-tour="adm-redis-take" className={`${box} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-semibold">{isAr ? '1. ما الذي نسترجعه؟' : '1. Ce que vous reprenez'}</h3>
          <span className="flex flex-wrap gap-2 text-sm font-semibold">
            <button type="button" className="h-10 px-3 rounded-lg border border-[var(--border-subtle)] text-[var(--status-late)]" onClick={() => pickCells((_, c) => isLate(c))}>{isAr ? 'كل المتأخر' : 'Tout le retard'}</button>
            <button type="button" className="h-10 px-3 rounded-lg border border-[var(--border-subtle)]" onClick={() => pickCells(() => true)}>{isAr ? 'كل المتبقي' : 'Tout le reste'}</button>
            <button type="button" className="h-10 px-3 rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)]" onClick={() => setSel(new Set())}>{isAr ? 'مسح' : 'Effacer'}</button>
          </span>
        </div>
        <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'المس خانة لاختيارها، أو اختر يومًا كاملًا من رأس العمود.' : 'Touchez une case (une personne, un jour) pour la reprendre, ou cochez un jour entier en haut de colonne.'}</p>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="px-2 py-1 rounded bg-[var(--status-ok-soft)] text-[var(--status-ok)]">{isAr ? 'مكتمل' : 'Terminé'}</span>
          <span className="px-2 py-1 rounded bg-[var(--status-offline-soft)] text-[var(--status-offline)]">{isAr ? 'جارٍ' : 'En cours'}</span>
          <span className="px-2 py-1 rounded bg-[var(--status-late-soft)] text-[var(--status-late)]">{isAr ? 'متأخر' : 'En retard'}</span>
          <span className="px-2 py-1 rounded bg-[var(--bg-surface)]">{isAr ? 'لم يبدأ' : 'À venir'}</span>
        </div>
        {shownMembers.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)] py-4">{isAr ? 'لا أحد متأخر في هذا الذكر.' : showAll || mq ? 'Aucun membre ne correspond.' : 'Personne n’est en retard sur ce zikr. Choisissez « Tous les membres » pour reprendre autre chose.'}</p>
        ) : (
          <div className="overflow-x-auto pb-1">
            <table className="text-sm tabular-nums border-separate border-spacing-1 min-w-full">
              <thead>
                <tr>
                  <th className="text-start font-semibold text-[var(--text-secondary)] pe-3 min-w-32">{isAr ? 'العضو' : 'Membre'}</th>
                  {columns.map((c) => {
                    const rem = colRemaining(c);
                    return (
                      <th key={c} className="font-semibold min-w-20">
                        <label className={`flex flex-col items-center gap-1 rounded-lg py-1.5 ${rem > 0 ? 'cursor-pointer' : 'opacity-50'} ${colChecked(c) ? 'bg-[var(--accent-primary-soft)]' : ''}`}>
                          <input type="checkbox" className={chk} disabled={rem === 0} checked={colChecked(c)} onChange={() => toggleCol(c)} />
                          <span>{colLabel(c)}</span>
                          <span className="text-[11px] font-normal text-[var(--text-secondary)]">{rem > 0 ? `${isAr ? 'متبقٍّ' : 'reste'} ${nf(rem)}` : '✓'}</span>
                        </label>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {shownMembers.map((m) => (
                  <tr key={m.id}>
                    <td className="pe-3 font-medium whitespace-nowrap">{m.full_name || m.phone_e164}</td>
                    {columns.map((c) => {
                      const cell = cells.get(`${m.id}|${c}`);
                      const k = `${m.id}|${c}`;
                      const can = !!cell && cell.remaining > 0;
                      const on = can && sel.has(k);
                      return (
                        <td key={c} className={`p-0 rounded-lg ${cellStyle(cell, c)} ${on ? 'ring-2 ring-[var(--accent-primary)]' : ''}`}>
                          <button type="button" disabled={!can} onClick={() => setSel(toggle(sel, k))} className="w-full px-2 py-2 text-center disabled:cursor-default">
                            {cell ? <>{nf(cell.done)}<span className="opacity-60">/{nf(cell.target)}</span></> : '—'}
                            {on && <span className="block text-[11px] font-semibold">−{nf(cell.remaining)}</span>}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="grid sm:grid-cols-2 gap-4 pt-1">
          <div>
            <label className="block text-sm font-semibold text-[var(--text-secondary)] mb-1.5">{isAr ? 'الكمية المسترجعة' : 'Quantité à reprendre'}</label>
            <input type="number" min={0} inputMode="numeric" value={takeStr} placeholder={nf(totalRemaining)} onChange={(e) => setTakeStr(e.target.value)} className="w-full h-12 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base tabular-nums font-bold" />
            <p className="text-xs text-[var(--text-secondary)] mt-1">{isAr ? `فارغ = كل المتبقي المحدد (${nf(totalRemaining)}).` : `Vide = tout le reste coché (${nf(totalRemaining)}).`}</p>
          </div>
        </div>
      </section>

      <section data-tour="adm-redis-give" className={`${box} space-y-4`}>
        <h3 className="text-lg font-semibold">{isAr ? '2. لمن نعطيه؟' : '2. À qui le donner'}</h3>
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-semibold text-[var(--text-secondary)]">{isAr ? 'المستلمون' : 'Destinataires'} ({recList.length})</span>
            <span className="flex gap-3 text-sm font-semibold">
              <button type="button" className="text-[var(--accent-primary)]" onClick={() => setRecipients(new Set(members.filter((m) => !sourceIds.has(m.id)).map((m) => m.id)))}>{isAr ? 'الكل' : 'Tous les autres'}</button>
              <button type="button" className="text-[var(--text-secondary)]" onClick={() => setRecipients(new Set())}>{isAr ? 'لا أحد' : 'Aucun'}</button>
            </span>
          </div>
          <div className="mb-2"><NameSearch value={rq} onChange={setRq} isAr={isAr} /></div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 max-h-56 overflow-y-auto">
            {members.filter((m) => nameMatch(m, rq) || recipients.has(m.id)).map((m) => {
              const src = sourceIds.has(m.id);
              return (
                <label key={m.id} className={`flex items-center gap-3 min-h-11 px-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm ${src ? 'opacity-40' : ''}`}>
                  <input type="checkbox" className={chk} disabled={src} checked={!src && recipients.has(m.id)} onChange={() => setRecipients(toggle(recipients, m.id))} />
                  {m.full_name || m.phone_e164}{src && <span className="text-xs">({isAr ? 'مصدر' : 'repris'})</span>}
                </label>
              );
            })}
          </div>
        </div>

        {recList.length > 0 && (
          <div className="space-y-3">
            <div className="flex gap-1 bg-[var(--bg-surface)] p-1 rounded-xl w-fit">
              <button type="button" onClick={() => setMode('equal')} className={`h-10 px-4 rounded-lg text-sm font-semibold ${mode === 'equal' ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)]' : ''}`}>{isAr ? 'بالتساوي' : 'À parts égales'}</button>
              <button type="button" onClick={() => setMode('custom')} className={`h-10 px-4 rounded-lg text-sm font-semibold ${mode === 'custom' ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)]' : ''}`}>{isAr ? 'أحدد لكل شخص' : 'Je choisis pour chacun'}</button>
            </div>
            <div className="grid sm:grid-cols-2 gap-2">
              {recList.map((m) => (
                <div key={m.id} className="flex items-center gap-3 min-h-12 px-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                  <span className="flex-1 text-sm font-medium truncate">{m.full_name || m.phone_e164}</span>
                  {mode === 'equal'
                    ? <span className="font-bold tabular-nums">+{nf(recQty.get(m.id) ?? 0)}</span>
                    : <input type="number" min={0} inputMode="numeric" value={qty[m.id] ?? ''} placeholder="0" onChange={(e) => setQty({ ...qty, [m.id]: e.target.value })} className="w-28 h-10 px-2 rounded-lg border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-end font-bold tabular-nums" />}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-[var(--text-secondary)] mb-1.5">{isAr ? 'يُضاف في يوم' : 'Ajouté chez eux le'}</label>
            <input type="date" min={ziyara?.start_date} max={ziyara?.end_date} value={destDay} onChange={(e) => setDestDay(e.target.value)} className="w-full h-12 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base tabular-nums" />
          </div>
          <div>
            <label className="flex items-center gap-3 text-sm font-semibold text-[var(--text-secondary)] mb-1.5">
              <input type="checkbox" className={chk} checked={useReserve} onChange={(e) => setUseReserve(e.target.checked)} />
              {isAr ? 'إرسال جزء إلى الاحتياطي' : 'Envoyer une partie à la Réserve'}
            </label>
            {useReserve && <input type="number" min={0} inputMode="numeric" value={reserveStr} placeholder="0" onChange={(e) => setReserveStr(e.target.value)} className="w-full h-12 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base tabular-nums font-bold" />}
          </div>
        </div>

        <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 text-sm space-y-1.5 tabular-nums">
          <div className="font-semibold">{isAr ? 'معاينة' : 'Aperçu'}</div>
          <div>{isAr ? 'مسترجع:' : 'Repris :'} <b>{nf(take)}</b>{selectedCells.length > 0 && <> · {isAr ? 'من' : 'sur'} {selectedCells.length} {isAr ? 'خانة' : 'case(s)'}</>}</div>
          <div>{isAr ? 'إلى الأعضاء:' : 'Aux membres :'} <b>{nf(given - reserve)}</b>{reserve > 0 && <> · {isAr ? 'إلى الاحتياطي:' : 'Réserve :'} <b>{nf(reserve)}</b></>}</div>
          {problem ? <div className="text-[var(--status-late)] font-semibold">{problem}</div> : <div className="text-[var(--status-ok)] font-semibold">{isAr ? 'جاهز.' : 'Tout est attribué. Prêt.'}</div>}
        </div>
        <button type="button" onClick={run} disabled={busy || !!problem || plan.length === 0} className="h-12 px-6 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold disabled:opacity-50">
          {busy ? '…' : isAr ? 'تنفيذ' : 'Réattribuer'}
        </button>
      </section>

      <section className={`${box} space-y-3`}>
        <h3 className="text-lg font-semibold">{isAr ? 'سجل إعادة التوزيع' : 'Historique des redistributions'}</h3>
        {history.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'لا شيء بعد.' : 'Aucune redistribution.'}</p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {history.map((h) => (
              <div key={h.id} className={`py-3 flex flex-wrap items-center justify-between gap-3 ${h.status === 'cancelled' ? 'opacity-50' : ''}`}>
                <div className="text-sm min-w-0">
                  <div className="font-semibold">{zname(h.zikr_id)} · <span className="tabular-nums">{nf(h.quantity)}</span></div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {memberName(h.from_member_id)} → {h.mode === 'pot' ? (isAr ? 'الاحتياطي' : 'Réserve') : memberName(h.to_member_id)}
                    {h.target_date ? ` · ${h.target_date}` : ''}{h.status === 'cancelled' ? (isAr ? ' · ملغى' : ' · annulée') : ''}
                  </div>
                </div>
                {h.status === 'active' && (
                  <button type="button" onClick={() => cancel(h.id)} className="h-10 px-4 rounded-xl border-[1.5px] border-[var(--status-late)] text-[var(--status-late)] text-sm font-semibold">{isAr ? 'إلغاء' : 'Annuler'}</button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
