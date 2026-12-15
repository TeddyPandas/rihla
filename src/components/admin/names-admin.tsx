'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { confirmSheet } from '@/components/ui/sheet-dialog';
import { kickPushDispatch } from '@/lib/push/kick';
import { normalizeName, parseNameList } from '@/lib/names/clean';
import { currentCycle, cycleCount, cycleRange } from '@/lib/quran/cycle';
import { getFesTodayDate } from '@/lib/prayer/fes-schedule';

interface Member { id: string; full_name: string | null; phone_e164: string; role: string }
interface NameRow { id: string; full_name: string; sort_order: number }
interface RoundRow { id: string; round_no: number; cycle: number | null; created_at: string; effective_date: string }
interface Assign { id: string; name_id: string; member_id: string; seen_at: string | null }
type Mode = 'stay' | 'cycle' | 'day';

/** Onglet « Noms » côté gestionnaire : liste des noms, répartitions (vagues) et suivi de lecture. */
export function NamesAdmin({ ziyara, cycleDays, quranStart, isAr }: { ziyara: { id: string; start_date: string; end_date: string }; cycleDays: number; quranStart: string; isAr: boolean }) {
  const [mode, setMode] = useState<Mode>('stay');
  const [members, setMembers] = useState<Member[]>([]);
  const [names, setNames] = useState<NameRow[]>([]);
  const [rounds, setRounds] = useState<RoundRow[]>([]);
  const [roundId, setRoundId] = useState<string | null>(null);
  const [assigns, setAssigns] = useState<Assign[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [paste, setPaste] = useState('');
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const zid = ziyara.id;

  const totalCycles = cycleCount(quranStart, ziyara.end_date, cycleDays);
  const today = getFesTodayDate();
  const [cycle, setCycle] = useState(() => currentCycle(quranStart, ziyara.end_date, cycleDays, today));
  // Mode « chaque jour » : date de la répartition (aujourd'hui par défaut, ou le 1er jour du séjour s'il n'a pas commencé).
  const [day, setDay] = useState(() => (today < ziyara.start_date ? ziyara.start_date : today > ziyara.end_date ? ziyara.end_date : today));
  const [editId, setEditId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());

  const loadRound = useCallback(async (rid: string | null) => {
    setRoundId(rid);
    if (!rid) { setAssigns([]); return; }
    const { data, error } = await createClient().from('prayer_name_assignments').select('id, name_id, member_id, seen_at').eq('round_id', rid);
    if (error) setMsg({ ok: false, text: error.message });
    else setAssigns((data ?? []) as Assign[]);
  }, []);

  const load = useCallback(async (keepRound?: string | null) => {
    const sb = createClient();
    const [s, m, n, r] = await Promise.all([
      sb.from('prayer_name_settings').select('mode').eq('ziyara_id', zid).maybeSingle(),
      sb.from('group_members').select('id, full_name, phone_e164, role').eq('ziyara_id', zid).order('full_name'),
      sb.from('prayer_names').select('id, full_name, sort_order').eq('ziyara_id', zid).order('sort_order'),
      sb.from('prayer_name_rounds').select('id, round_no, cycle, created_at, effective_date').eq('ziyara_id', zid).order('effective_date', { ascending: false }).order('round_no', { ascending: false }),
    ]);
    const firstErr = [s, m, n, r].find((x) => x.error)?.error;
    if (firstErr) { setMsg({ ok: false, text: firstErr.message }); return; }
    if (s.data) setMode((s.data as { mode: Mode }).mode);
    const mem = (m.data ?? []) as Member[];
    setMembers(mem);
    setChosen((c) => c ?? new Set(mem.map((x) => x.id)));
    setNames((n.data ?? []) as NameRow[]);
    const rr = (r.data ?? []) as RoundRow[];
    setRounds(rr);
    const target = keepRound && rr.some((x) => x.id === keepRound) ? keepRound : rr[0]?.id ?? null;
    await loadRound(target);
  }, [zid, loadRound]);

  useEffect(() => { void load(); }, [load]);

  const memberName = (id?: string | null) => { const m = members.find((x) => x.id === id); return m ? m.full_name || m.phone_e164 : ''; };
  const byName = useMemo(() => new Map(assigns.map((a) => [a.name_id, a])), [assigns]);
  const round = rounds.find((r) => r.id === roundId) ?? null;
  

  // Aperçu de l'import : noms nouveaux (absents de la liste, accents et majuscules ignorés).
  const existing = useMemo(() => new Set(names.map((n) => normalizeName(n.full_name))), [names]);
  const parsed = useMemo(() => parseNameList(paste), [paste]);
  const toAdd = parsed.filter((p) => !existing.has(normalizeName(p)));

  const q = normalizeName(query);
  const filtered = useMemo(() => {
    const who = new Map(members.map((m) => [m.id, normalizeName(m.full_name || m.phone_e164)]));
    return names.filter((n) => !q || normalizeName(n.full_name).includes(q) || (who.get(byName.get(n.id)?.member_id ?? '') ?? '').includes(q));
  }, [names, q, byName, members]);

  const perMember = useMemo(() => members
    .map((m) => { const mine = assigns.filter((a) => a.member_id === m.id); return { m, count: mine.length, seen: mine.length > 0 && mine.every((a) => a.seen_at) }; })
    .filter((x) => x.count > 0)
    .filter((x) => !q || normalizeName(x.m.full_name || x.m.phone_e164).includes(q)), [members, assigns, q]);

  async function saveMode(next: Mode) {
    setMode(next);
    const { error } = await createClient().from('prayer_name_settings').upsert({ ziyara_id: zid, mode: next });
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: isAr ? 'تم الحفظ.' : 'Mode enregistré.' });
  }

  async function importNames() {
    if (toAdd.length === 0) return;
    setBusy(true);
    const { data, error } = await createClient().rpc('names_add', { p_ziyara_id: zid, p_names: toAdd });
    setBusy(false);
    if (error) { setMsg({ ok: false, text: error.message }); return; }
    setMsg({ ok: true, text: isAr ? `أُضيف ${data} اسمًا.` : `${data} nom(s) ajouté(s). Lancez une nouvelle répartition pour les confier.` });
    setPaste('');
    await load(roundId);
  }

  async function distribute() {
    const ids = [...(chosen ?? [])];
    if (ids.length === 0) { setMsg({ ok: false, text: isAr ? 'اختر شخصًا واحدًا على الأقل.' : 'Choisissez au moins une personne.' }); return; }
    const per = Math.ceil(names.length / ids.length);
    const from = mode === 'day' ? day : mode === 'cycle' ? cycleRange(quranStart, ziyara.end_date, cycleDays, cycle).from : null;
    const fromTxt = from ? new Date(`${from}T12:00:00Z`).toLocaleDateString(isAr ? 'ar-u-nu-latn' : 'fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }) : '';
    const label = mode === 'cycle' ? (isAr ? ` للختمة ${cycle} (من ${fromTxt})` : ` pour le Coran n° ${cycle} (dès le ${fromTxt})`)
      : mode === 'day' ? (isAr ? ` ليوم ${fromTxt}` : ` pour le ${fromTxt}`) : '';
    const ok = await confirmSheet(isAr
      ? `توزيع جديد${label} : ${names.length} اسمًا على ${ids.length} شخصًا (حوالي ${per} لكل واحد). تبقى التوزيعات السابقة ظاهرة.`
      : `Nouvelle répartition${label} : ${names.length} noms entre ${ids.length} personnes (environ ${per} chacun). Elle remplace la précédente à partir de cette date ; les anciennes restent visibles. Chacun reçoit une notification.`,
      { confirmLabel: isAr ? 'توزيع' : 'Répartir' });
    if (!ok) return;
    setBusy(true);
    const { data, error } = await createClient().rpc('names_distribute', { p_ziyara_id: zid, p_member_ids: ids, p_cycle: mode === 'cycle' ? cycle : null, p_from: from });
    setBusy(false);
    if (error) { setMsg({ ok: false, text: error.message }); return; }
    kickPushDispatch(zid);
    setMsg({ ok: true, text: isAr ? `تم التوزيع ${data}.` : `Répartition n° ${data} envoyée.` });
    await load();
  }

  async function reassign(nameId: string, memberId: string) {
    if (!roundId || !memberId) return;
    const { error } = await createClient().rpc('names_reassign', { p_round_id: roundId, p_name_id: nameId, p_member_id: memberId });
    if (error) { setMsg({ ok: false, text: error.message }); return; }
    kickPushDispatch(zid);
    setMsg({ ok: true, text: isAr ? 'تم الإسناد.' : `Nom confié à ${memberName(memberId)}.` });
    await loadRound(roundId);
  }

  async function saveEdit(n: NameRow) {
    const v = editText.replace(/\s+/g, ' ').trim();
    if (!v || v === n.full_name) { setEditId(null); return; }
    const { error } = await createClient().from('prayer_names').update({ full_name: v }).eq('id', n.id);
    if (error) { setMsg({ ok: false, text: error.code === '23505' ? (isAr ? 'هذا الاسم موجود.' : 'Ce nom existe déjà dans la liste.') : error.message }); return; }
    setNames((l) => l.map((x) => (x.id === n.id ? { ...x, full_name: v } : x)));
    setEditId(null);
    setMsg({ ok: true, text: isAr ? 'تم التعديل.' : 'Nom modifié.' });
  }

  async function removeSelected() {
    const ids = [...sel];
    if (ids.length === 0) return;
    if (!await confirmSheet(isAr ? `حذف ${ids.length} اسمًا من القائمة ومن كل التوزيعات ؟` : `Supprimer ${ids.length} nom(s) de la liste et de toutes les répartitions ?`, { confirmLabel: isAr ? 'حذف' : 'Supprimer', danger: true })) return;
    const { error } = await createClient().from('prayer_names').delete().in('id', ids);
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: isAr ? 'حُذفت.' : `${ids.length} nom(s) supprimé(s).` });
    setSel(new Set());
    await load(roundId);
  }

  const sec = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-3';
  const inp = 'h-12 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base';
  const roundLabel = (r: RoundRow) => `${isAr ? 'التوزيع' : 'Répartition n°'} ${r.round_no}${r.cycle ? (isAr ? ` · الختمة ${r.cycle}` : ` · Coran n° ${r.cycle}`) : ''} · ${isAr ? 'من' : 'dès le'} ${new Date(`${r.effective_date}T12:00:00Z`).toLocaleDateString(isAr ? 'ar-u-nu-latn' : 'fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`;
  // Répartition valable aujourd'hui : la plus récente déjà commencée.
  const todayRoundId = rounds.find((r) => r.effective_date <= today)?.id;
  const allChosen = chosen?.size === members.length;

  return (
    <div className="space-y-6">
      {msg && <div role="status" className={`p-3.5 rounded-xl text-sm font-semibold ${msg.ok ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'bg-[var(--status-late-soft)] text-[var(--status-late)]'}`}>{msg.text}</div>}

      {/* Recherche : noms et personnes */}
      <div className="sticky top-0 z-10 bg-[var(--bg-canvas)] py-2">
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} className={`${inp} w-full`}
          placeholder={isAr ? 'ابحث عن اسم أو شخص…' : 'Rechercher un nom ou une personne…'} aria-label={isAr ? 'بحث' : 'Rechercher'} />
      </div>

      <section className={sec}>
        <h2 className="text-xl font-bold text-[var(--accent-primary)]">{isAr ? 'التوزيع' : 'Répartition des noms'}</h2>
        <div className="space-y-2 text-sm">
          <label className="flex items-center gap-3 font-semibold"><input type="radio" name="names-mode" className="h-5 w-5 accent-[var(--accent-primary)]" checked={mode === 'stay'} onChange={() => void saveMode('stay')} />{isAr ? 'توزيع واحد لكل الرحلة' : 'Une répartition pour tout le séjour'}</label>
          <label className="flex items-center gap-3 font-semibold"><input type="radio" name="names-mode" className="h-5 w-5 accent-[var(--accent-primary)]" checked={mode === 'cycle'} onChange={() => void saveMode('cycle')} />{isAr ? 'توزيع لكل ختمة (مثل القرآن)' : 'Une répartition par période du Coran'}</label>
          <label className="flex items-center gap-3 font-semibold"><input type="radio" name="names-mode" className="h-5 w-5 accent-[var(--accent-primary)]" checked={mode === 'day'} onChange={() => void saveMode('day')} />{isAr ? 'توزيع لكل يوم' : 'Une répartition par jour'}</label>
        </div>
        {mode === 'day' && (
          <label className="flex items-center gap-2 text-sm">{isAr ? 'يوم' : 'Pour le'}
            <input type="date" className={`${inp} min-w-0`} value={day} min={ziyara.start_date} max={ziyara.end_date} onChange={(e) => e.target.value && setDay(e.target.value)} />
          </label>
        )}
        {mode !== 'stay' && <p className="text-xs text-[var(--text-secondary)]">{isAr ? 'إن لم يكن هناك توزيع جديد، يبقى السابق صالحًا كل يوم.' : 'S’il n’y a pas de nouvelle répartition, la précédente reste valable chaque jour.'}</p>}
        {mode === 'cycle' && (
          <label className="flex items-center gap-2 text-sm">{isAr ? 'الختمة' : 'Période : Coran n°'}
            <select className={`${inp} w-24`} value={cycle} onChange={(e) => setCycle(+e.target.value)}>
              {Array.from({ length: totalCycles }, (_, i) => i + 1).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <span className="text-[var(--text-secondary)]">/ {totalCycles}</span>
          </label>
        )}
        <details className="group">
          <summary className="cursor-pointer text-sm font-semibold min-h-11 flex items-center gap-2 list-none [&::-webkit-details-marker]:hidden">
            <span className="flex-1">{isAr ? `المشاركون (${chosen?.size ?? 0} / ${members.length})` : `Personnes qui reçoivent des noms (${chosen?.size ?? 0} / ${members.length})`}</span>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 transition-transform group-open:rotate-180"><path d="M6 9l6 6 6-6" /></svg>
          </summary>
          <button type="button" className="text-sm font-semibold text-[var(--accent-primary)] min-h-11" onClick={() => setChosen(allChosen ? new Set() : new Set(members.map((m) => m.id)))}>
            {allChosen ? (isAr ? 'إلغاء الكل' : 'Tout décocher') : (isAr ? 'تحديد الكل' : 'Tout cocher')}
          </button>
          <div className="grid sm:grid-cols-2 gap-1">
            {members.map((m) => (
              <label key={m.id} className="flex items-center gap-3 min-h-11 text-sm">
                <input type="checkbox" className="h-5 w-5 accent-[var(--accent-primary)]" checked={!!chosen?.has(m.id)}
                  onChange={(e) => setChosen((c) => { const n = new Set(c ?? []); if (e.target.checked) n.add(m.id); else n.delete(m.id); return n; })} />
                {m.full_name || m.phone_e164}{m.role === 'cheikh' ? (isAr ? ' (مسؤول)' : ' (gestionnaire)') : ''}
              </label>
            ))}
          </div>
        </details>
        <button type="button" disabled={busy || names.length === 0} onClick={distribute} className="h-12 px-5 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold disabled:opacity-50">
          {isAr ? 'توزيع جديد' : 'Nouvelle répartition'}
        </button>
        {names.length === 0 && <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'أضف القائمة أولًا.' : 'Ajoutez d’abord la liste des noms ci-dessous.'}</p>}
      </section>

      {rounds.length > 0 && (
        <section className={sec}>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold flex-1">{isAr ? 'متابعة' : 'Suivi'}</h2>
            <select className={`${inp} min-w-0`} value={roundId ?? ''} onChange={(e) => void loadRound(e.target.value)} aria-label={isAr ? 'التوزيع' : 'Répartition'}>
              {rounds.map((r) => <option key={r.id} value={r.id}>{roundLabel(r)}{r.id === todayRoundId ? (isAr ? ' (اليوم)' : ' (aujourd’hui)') : r.effective_date > today ? (isAr ? ' (قادم)' : ' (à venir)') : ''}</option>)}
            </select>
          </div>
          <div className="text-sm text-[var(--text-secondary)] tabular-nums">
            {isAr
              ? `${assigns.length} اسمًا · ${perMember.length} شخصًا · ${perMember.filter((x) => x.seen).length} اطّلعوا`
              : `${assigns.length} noms · ${perMember.length} personnes · ${perMember.filter((x) => x.seen).length} ont vu leur liste`}
          </div>
          <ul className="divide-y divide-[var(--border-subtle)]">
            {perMember.map(({ m, count, seen }) => (
              <li key={m.id} className="py-2">
                <details className="group">
                  <summary className="cursor-pointer flex items-center gap-2 min-h-11 text-sm list-none [&::-webkit-details-marker]:hidden">
                    <span className="font-semibold flex-1 truncate">{m.full_name || m.phone_e164}</span>
                    <span className="tabular-nums">{count}</span>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${seen ? 'bg-[var(--status-ok-soft)] text-[var(--status-ok)]' : 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold-text)]'}`}>{seen ? (isAr ? 'اطّلع ✓' : 'Vu ✓') : (isAr ? 'لم يطّلع' : 'Pas encore vu')}</span>
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 transition-transform group-open:rotate-180"><path d="M6 9l6 6 6-6" /></svg>
                  </summary>
                  <ul className="ps-3 pt-1 text-sm space-y-1">
                    {assigns.filter((a) => a.member_id === m.id).map((a) => names.find((n) => n.id === a.name_id)?.full_name ?? '').sort((x, y) => x.localeCompare(y, 'fr')).map((nm) => <li key={nm}>{nm}</li>)}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={sec}>
        <h2 className="text-lg font-bold">{isAr ? `قائمة الأسماء (${names.length})` : `Liste des noms (${names.length})`}</h2>
        {round && <p className="text-xs text-[var(--text-secondary)]">{isAr ? 'المسؤول المعروض هو في التوزيع المحدد أعلاه.' : `La personne indiquée est celle de la répartition n° ${round.round_no} (choisie dans « Suivi »). Changez-la pour réattribuer un nom (la personne est notifiée).`}</p>}
        {query && <p className="text-sm text-[var(--text-secondary)]">{isAr ? `${filtered.length} نتيجة` : `${filtered.length} résultat(s) pour « ${query} »`}</p>}
        {filtered.length > 0 && (
          <label className="flex items-center gap-3 min-h-11 text-sm font-semibold">
            <input type="checkbox" className="h-5 w-5 accent-[var(--accent-primary)]"
              checked={filtered.every((n) => sel.has(n.id))}
              onChange={(e) => setSel((c) => { const x = new Set(c); filtered.forEach((n) => (e.target.checked ? x.add(n.id) : x.delete(n.id))); return x; })} />
            {query ? (isAr ? 'تحديد النتائج' : 'Sélectionner les résultats') : (isAr ? 'تحديد الكل' : 'Tout sélectionner')}
          </label>
        )}
        {sel.size > 0 && (
          <div className="sticky bottom-24 z-10 rounded-xl border-[1.5px] border-[var(--status-late)] bg-[var(--bg-canvas)] p-3 flex flex-wrap items-center gap-2 shadow-lg">
            <span className="font-bold flex-1">{isAr ? `${sel.size} محدد` : `${sel.size} nom${sel.size > 1 ? 's' : ''} sélectionné${sel.size > 1 ? 's' : ''}`}</span>
            <button type="button" onClick={() => setSel(new Set())} className="h-11 px-3 rounded-lg border border-[var(--border-subtle)] text-sm font-semibold">{isAr ? 'إلغاء' : 'Désélectionner'}</button>
            <button type="button" onClick={() => void removeSelected()} className="h-11 px-4 rounded-lg bg-[var(--status-late)] text-white text-sm font-semibold">{isAr ? 'حذف' : 'Supprimer'}</button>
          </div>
        )}
        <ul className="divide-y divide-[var(--border-subtle)]">
          {filtered.map((n) => {
            const a = byName.get(n.id);
            const editing = editId === n.id;
            return (
              <li key={n.id} className="py-2 flex flex-wrap items-center gap-2">
                <input type="checkbox" className="h-5 w-5 accent-[var(--accent-primary)]" checked={sel.has(n.id)} aria-label={isAr ? `تحديد ${n.full_name}` : `Sélectionner ${n.full_name}`}
                  onChange={(e) => setSel((c) => { const x = new Set(c); if (e.target.checked) x.add(n.id); else x.delete(n.id); return x; })} />
                {editing ? (
                  <form className="flex-1 min-w-48 flex gap-2" onSubmit={(e) => { e.preventDefault(); void saveEdit(n); }}>
                    <input autoFocus value={editText} onChange={(e) => setEditText(e.target.value)} className={`${inp} flex-1 min-w-0`} aria-label={isAr ? 'الاسم' : 'Nom'} />
                    <button type="submit" className="h-12 px-4 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] text-sm font-semibold">{isAr ? 'حفظ' : 'OK'}</button>
                    <button type="button" onClick={() => setEditId(null)} className="h-12 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] text-sm">{isAr ? 'إلغاء' : 'Annuler'}</button>
                  </form>
                ) : (
                  <>
                    <span className="flex-1 min-w-40 font-semibold">{n.full_name}</span>
                    {round && (
                      <select className={`${inp} min-w-0 max-w-56`} value={a?.member_id ?? ''} onChange={(e) => void reassign(n.id, e.target.value)} aria-label={isAr ? `إسناد ${n.full_name}` : `Confier ${n.full_name} à`}>
                        <option value="" disabled>{isAr ? '— غير مُسند —' : '— non confié —'}</option>
                        {members.map((m) => <option key={m.id} value={m.id}>{m.full_name || m.phone_e164}</option>)}
                      </select>
                    )}
                    <button type="button" onClick={() => { setEditId(n.id); setEditText(n.full_name); }} className="h-11 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] text-xs font-semibold" aria-label={isAr ? 'تعديل' : `Modifier ${n.full_name}`}>{isAr ? 'تعديل' : 'Modifier'}</button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className={sec}>
        <h2 className="text-lg font-bold">{isAr ? 'إضافة أسماء' : 'Ajouter des noms'}</h2>
        <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'الصق الرسالة كما هي : اسم في كل سطر. تُحذف الشرطات والمقدمة والأسماء المكررة.' : 'Collez le message tel quel, un nom par ligne. Les tirets, la phrase d’introduction et les doublons sont retirés automatiquement.'}</p>
        <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={8} className="w-full p-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base"
          placeholder={'Marieme ami khali\nOuleye sy\n- Abdou Aziz Dieng\n…'} />
        {parsed.length > 0 && (
          <div className="text-sm space-y-1">
            <div className="font-semibold">{isAr ? `${toAdd.length} اسم جديد` : `${toAdd.length} nouveau(x) nom(s)`}{parsed.length > toAdd.length ? (isAr ? ` · ${parsed.length - toAdd.length} موجود` : ` · ${parsed.length - toAdd.length} déjà dans la liste`) : ''}</div>
            {toAdd.length > 0 && <div className="text-[var(--text-secondary)] max-h-32 overflow-auto">{toAdd.join(' · ')}</div>}
          </div>
        )}
        <button type="button" disabled={busy || toAdd.length === 0} onClick={importNames} className="h-12 px-5 rounded-xl border-[1.5px] border-[var(--accent-primary)] text-[var(--accent-primary)] font-semibold disabled:opacity-50">
          {isAr ? `إضافة ${toAdd.length}` : `Ajouter ${toAdd.length} nom(s)`}
        </button>
      </section>
    </div>
  );
}
