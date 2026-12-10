'use client';

import { confirmSheet } from '@/components/ui/sheet-dialog';
import React, { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { getManagedZiyara } from '@/lib/ziyara/current';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { currentCycle, cycleCount, cycleRange, daysBetween, quranStartDate } from '@/lib/quran/cycle';
import { getFesTodayDate } from '@/lib/prayer/fes-schedule';
import { kickPushDispatch } from '@/lib/push/kick';
import { NamesAdmin } from '@/components/admin/names-admin';

interface Settings { enabled: boolean; cycle_days: number; start_date: string | null; self_pick: boolean; max_self_pick: number }
interface JuzRow { juz: number; status: string; done?: boolean; member_id?: string | null; member_name?: string | null; assigned_by?: string | null }
interface Member { id: string; full_name: string | null; phone_e164: string }

function JuzAdmin() {
  const { lang } = useAppShell();
  const isAr = lang === 'ar';
  const [z, setZ] = useState<{ id: string; start_date: string; end_date: string } | null>(null);
  const [settings, setSettings] = useState<Settings>({ enabled: true, cycle_days: 2, start_date: null, self_pick: true, max_self_pick: 3 });
  const [members, setMembers] = useState<Member[]>([]);
  const [cycle, setCycle] = useState(1);
  const [grid, setGrid] = useState<JuzRow[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [picks, setPicks] = useState<Set<number>>(new Set());
  const [busyAssign, setBusyAssign] = useState(false);

  const loadGrid = useCallback(async (zid: string, c: number) => {
    const { data, error } = await createClient().rpc('quran_cycle_state', { p_ziyara_id: zid, p_cycle: c });
    if (error) setMsg({ ok: false, text: error.message });
    else setGrid((data ?? []) as JuzRow[]);
  }, []);

  const load = useCallback(async () => {
    const supabase = createClient();
    const zz = await getManagedZiyara(supabase);
    if (!zz) return;
    setZ(zz);
    const [s, m] = await Promise.all([
      supabase.from('quran_settings').select('*').eq('ziyara_id', zz.id).maybeSingle(),
      supabase.from('group_members').select('id, full_name, phone_e164').eq('ziyara_id', zz.id).order('full_name'),
    ]);
    const st = (s.data as Settings | null) ?? null;
    if (st) setSettings(st);
    setMembers((m.data ?? []) as Member[]);
    // On ouvre sur la période en cours, la même que celle affichée aux membres (sinon on répartit un autre Coran que celui qu'ils voient).
    const c = currentCycle(quranStartDate(zz.start_date, zz.end_date, st?.start_date), zz.end_date, st?.cycle_days ?? 2, getFesTodayDate());
    setCycle(c);
    await loadGrid(zz.id, c);
  }, [loadGrid]);

  useEffect(() => { void load(); }, [load]);

  async function saveSettings() {
    if (!z) return;
    const { error } = await createClient().from('quran_settings').upsert({ ziyara_id: z.id, ...settings, start_date: settings.start_date || null });
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: isAr ? 'تم الحفظ.' : 'Réglages enregistrés.' });
  }

  async function assign(juz: number, memberId: string) {
    if (!z) return;
    const supabase = createClient();
    const { error } = memberId
      ? await supabase.rpc('quran_assign', { p_ziyara_id: z.id, p_cycle: cycle, p_juz: juz, p_member_id: memberId })
      : await supabase.rpc('quran_unassign', { p_ziyara_id: z.id, p_cycle: cycle, p_juz: juz });
    if (error) setMsg({ ok: false, text: error.message });
    else if (memberId) kickPushDispatch(z.id);
    await loadGrid(z.id, cycle);
  }

  async function autoDistribute() {
    if (!z) return;
    if (!await confirmSheet(isAr ? 'توزيع الأجزاء الحرّة على الجميع بالتساوي ؟' : 'Répartir les juz libres équitablement entre tous les membres ?')) return;
    const { error } = await createClient().rpc('quran_auto_distribute', { p_ziyara_id: z.id, p_cycle: cycle, p_member_ids: null });
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: isAr ? 'تم التوزيع.' : 'Juz répartis.' });
    if (!error) kickPushDispatch(z.id);
    await loadGrid(z.id, cycle);
  }

  async function resetAssignments(scope: 'cycle' | 'all') {
    if (!z) return;
    const supabase = createClient();
    let q = supabase.from('quran_juz').select('id', { count: 'exact', head: true }).eq('ziyara_id', z.id);
    let qd = supabase.from('quran_juz').select('id', { count: 'exact', head: true }).eq('ziyara_id', z.id).not('done_at', 'is', null);
    if (scope === 'cycle') { q = q.eq('cycle', cycle); qd = qd.eq('cycle', cycle); }
    const [{ count: nAll, error: e1 }, { count: nDone }] = await Promise.all([q, qd]);
    if (e1) { setMsg({ ok: false, text: e1.message }); return; }
    if (!nAll) { setMsg({ ok: true, text: isAr ? 'لا يوجد إسناد لمسحه.' : 'Aucune attribution à réinitialiser.' }); return; }
    const where = scope === 'cycle' ? (isAr ? `الختمة ${cycle}` : `le Coran n° ${cycle}`) : (isAr ? 'كل الختمات' : 'tous les Coran');
    const ok = await confirmSheet(isAr
      ? `مسح إسناد ${where} : ${nAll} جزءًا (منها ${nDone ?? 0} منجز). لا رجوع.`
      : `Effacer les attributions de ${where} : ${nAll} juz (dont ${nDone ?? 0} déjà terminés). Les juz redeviennent libres, les lectures terminées sont perdues. Action irréversible.`,
      { confirmLabel: isAr ? 'مسح' : 'Réinitialiser', danger: true });
    if (!ok) return;
    let del = supabase.from('quran_juz').delete().eq('ziyara_id', z.id);
    if (scope === 'cycle') del = del.eq('cycle', cycle);
    const { error } = await del;
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: isAr ? 'تمت إعادة التعيين.' : `Attributions réinitialisées (${nAll} juz libérés).` });
    await loadGrid(z.id, cycle);
  }

  const qStart = z ? quranStartDate(z.start_date, z.end_date, settings.start_date) : '';
  const total = z ? cycleCount(qStart, z.end_date, settings.cycle_days) : 1;
  const range = z ? cycleRange(qStart, z.end_date, settings.cycle_days, cycle) : null;
  const sec = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-3';
  const inp = 'h-12 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base';
  const doneCount = grid.filter((g) => g.done).length;
  const assignedCount = grid.filter((g) => g.member_id).length;
  const today = getFesTodayDate();
  const nowCycle = z ? currentCycle(qStart, z.end_date, settings.cycle_days, today) : 1;
  const ended = !!range && range.to < today;
  const name = (id?: string | null) => { const m = members.find((x) => x.id === id); return m ? m.full_name || m.phone_e164 : ''; };
  // Nom court affiché sous chaque juz : le prénom s'il est unique dans le groupe, sinon le nom complet.
  const firstCount = new Map<string, number>();
  members.forEach((m) => { const f = (m.full_name || m.phone_e164).split(' ')[0]; firstCount.set(f, (firstCount.get(f) ?? 0) + 1); });
  const shortName = (id?: string | null) => { const n = name(id); const f = n.split(' ')[0]; return (firstCount.get(f) ?? 0) > 1 ? n : f; };
  const togglePick = (j: number) => setPicks((p) => { const n = new Set(p); if (n.has(j)) n.delete(j); else n.add(j); return n; });
  async function assignMany(memberId: string) {
    if (!z || picks.size === 0) return;
    setBusyAssign(true);
    const supabase = createClient();
    const errs: string[] = [];
    for (const j of [...picks].sort((a, b) => a - b)) {
      const cur = grid.find((g) => g.juz === j);
      if ((cur?.member_id ?? '') === memberId) continue;
      const { error } = memberId
        ? await supabase.rpc('quran_assign', { p_ziyara_id: z.id, p_cycle: cycle, p_juz: j, p_member_id: memberId })
        : await supabase.rpc('quran_unassign', { p_ziyara_id: z.id, p_cycle: cycle, p_juz: j });
      if (error) errs.push(`Juz ${j} : ${error.message}`);
    }
    setBusyAssign(false);
    if (memberId) kickPushDispatch(z.id);
    setMsg(errs.length ? { ok: false, text: errs.join(' | ') } : { ok: true, text: isAr ? 'تم الإسناد.' : `${picks.size} juz ${memberId ? `attribué(s) à ${name(memberId)}` : 'libéré(s)'}.` });
    setPicks(new Set());
    await loadGrid(z.id, cycle);
  }
  const perMember = members
    .map((m) => { const mine = grid.filter((g) => g.member_id === m.id); return { m, assigned: mine.length, done: mine.filter((g) => g.done).length }; })
    .filter((x) => x.assigned > 0)
    .sort((a, b) => b.done / b.assigned - a.done / a.assigned);
  const lateJuz = ended ? grid.filter((g) => g.member_id && !g.done) : [];
  const tile = (g: JuzRow) => g.done ? 'bg-[var(--status-ok)] text-white'
    : g.member_id ? (ended ? 'bg-[var(--status-late-soft)] text-[var(--status-late)] ring-1 ring-[var(--status-late)]' : 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold-text)]')
    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]';

  return (
    <div className="space-y-6">
      {msg && <div role="status" className={`p-3.5 rounded-xl text-sm font-semibold ${msg.ok ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'bg-[var(--status-late-soft)] text-[var(--status-late)]'}`}>{msg.text}</div>}

      <section className={sec}>
        <h2 className="text-xl font-bold text-[var(--accent-primary)]">{isAr ? 'إعدادات ختمة القرآن' : 'Réglages du Coran'}</h2>
        <label className="flex items-center gap-3 text-sm font-semibold"><input type="checkbox" className="h-5 w-5 accent-[var(--accent-primary)]" checked={settings.enabled} onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })} />{isAr ? 'تفعيل' : 'Activer la lecture du Coran'}</label>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">{isAr ? 'ختمة كل' : 'Un Coran tous les'}<input type="number" min={1} max={10} className={`${inp} w-20 tabular-nums`} value={settings.cycle_days} onChange={(e) => setSettings({ ...settings, cycle_days: Math.max(1, Math.min(10, +e.target.value || 2)) })} />{isAr ? 'أيام' : 'jours'}</label>
        </div>
        {z && (
          <div className="space-y-1">
            <label className="flex flex-wrap items-center gap-2 text-sm">{isAr ? 'يبدأ القرآن يوم' : 'Le Coran commence le'}
              <input type="date" className={`${inp} min-w-0`} min={z.start_date} max={z.end_date} value={settings.start_date || z.start_date}
                onChange={(e) => setSettings({ ...settings, start_date: e.target.value && e.target.value !== z.start_date ? e.target.value : null })} />
            </label>
            <p className="text-xs text-[var(--text-secondary)] tabular-nums">
              {(() => {
                const qs = quranStartDate(z.start_date, z.end_date, settings.start_date);
                const n = cycleCount(qs, z.end_date, settings.cycle_days);
                const parts = Array.from({ length: n }, (_, i) => cycleRange(qs, z.end_date, settings.cycle_days, i + 1));
                const last = parts[parts.length - 1];
                const short = !!last && daysBetween(last.from, last.to) + 1 < settings.cycle_days;
                return (isAr ? 'الفترات : ' : 'Périodes : ')
                  + parts.map((r, i) => `n° ${i + 1} ${r.from.slice(8)}/${r.from.slice(5, 7)}→${r.to.slice(8)}/${r.to.slice(5, 7)}`).join(' · ')
                  + (short ? (isAr ? ' · الأخيرة أقصر' : ' · ⚠ la dernière est plus courte') : '');
              })()}
            </p>
            <p className="text-xs text-[var(--text-secondary)]">{isAr ? 'تغيير التاريخ أو المدة يغيّر تواريخ الختمات المُسندة.' : 'Changer la date ou la durée déplace les dates des Corans déjà attribués : à régler avant de répartir.'}</p>
          </div>
        )}
        <label className="flex items-center gap-3 text-sm font-semibold"><input type="checkbox" className="h-5 w-5 accent-[var(--accent-primary)]" checked={settings.self_pick} onChange={(e) => setSettings({ ...settings, self_pick: e.target.checked })} />{isAr ? 'السماح للمشاركين باختيار أجزاء حرّة' : 'Les participants peuvent choisir eux-mêmes un juz libre'}</label>
        {settings.self_pick && (
          <label className="flex items-center gap-2 text-sm">{isAr ? 'الحد الأقصى لكل شخص' : 'Maximum par personne et par période'}<input type="number" min={1} max={30} className={`${inp} w-20 tabular-nums`} value={settings.max_self_pick} onChange={(e) => setSettings({ ...settings, max_self_pick: Math.max(1, Math.min(30, +e.target.value || 3)) })} /></label>
        )}
        <button type="button" onClick={saveSettings} className="h-12 px-5 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold">{isAr ? 'حفظ' : 'Enregistrer'}</button>
      </section>

      <section data-tour="adm-coran-grid" className={sec}>
        <div className="flex items-center justify-between gap-2">
          <button type="button" disabled={cycle <= 1} onClick={() => { const c = cycle - 1; setCycle(c); if (z) void loadGrid(z.id, c); }} className="h-12 w-12 rounded-xl border-[1.5px] border-[var(--border-subtle)] disabled:opacity-40">‹</button>
          <div className="text-center">
            <h2 className="font-bold">{isAr ? `تقدّم الختمة ${cycle} / ${total}` : `Avancement · Coran n° ${cycle} / ${total}`}</h2>
            {range && <div className="text-xs text-[var(--text-secondary)] tabular-nums">{range.from} → {range.to}{ended ? (isAr ? ' · انتهت' : ' · période terminée') : ''}{cycle === nowCycle ? (isAr ? ' · الحالية' : ' · période en cours (celle que voient les membres)') : ''}</div>}
            {cycle !== nowCycle && <button type="button" onClick={() => { setCycle(nowCycle); if (z) void loadGrid(z.id, nowCycle); }} className="mt-1 text-xs font-semibold text-[var(--accent-primary)] underline">{isAr ? `الذهاب إلى الفترة الحالية (${nowCycle})` : `Aller à la période en cours (n° ${nowCycle})`}</button>}
          </div>
          <button type="button" disabled={cycle >= total} onClick={() => { const c = cycle + 1; setCycle(c); if (z) void loadGrid(z.id, c); }} className="h-12 w-12 rounded-xl border-[1.5px] border-[var(--border-subtle)] disabled:opacity-40">›</button>
        </div>
        <div className="rounded-2xl bg-[var(--hero-bg)] text-[var(--hero-text)] p-4">
          <div className="flex items-baseline gap-2"><span className="text-3xl font-semibold tabular-nums">{doneCount} / 30</span><span className="text-sm">{isAr ? 'جزءًا منجزًا' : 'juz terminés'}</span>
            <span className="ms-auto text-sm tabular-nums opacity-80">{Math.round((doneCount / 30) * 100)} %</span></div>
          <div className="mt-2 h-2.5 rounded-full bg-white/15 overflow-hidden"><div className="h-full rounded-full bg-[var(--hero-accent)]" style={{ width: `${(doneCount / 30) * 100}%` }} /></div>
          <div className="mt-1.5 text-xs opacity-80 tabular-nums">{isAr ? `${assignedCount} مُسند من 30` : `${assignedCount} attribués sur 30`}{lateJuz.length > 0 ? (isAr ? ` · ${lateJuz.length} متأخر` : ` · ${lateJuz.length} en retard`) : ''}</div>
        </div>
        <div className="grid grid-cols-6 sm:grid-cols-10 gap-1.5">
          {grid.map((g) => (
            <button key={g.juz} type="button" onClick={() => togglePick(g.juz)} aria-pressed={picks.has(g.juz)} title={name(g.member_id)} className={`rounded-lg p-1 text-center leading-tight min-h-12 ${tile(g)} ${picks.has(g.juz) ? 'ring-[3px] ring-[var(--accent-primary)] ring-offset-1' : ''}`}>
              <div className="text-sm font-bold tabular-nums">{g.juz}</div>
              <div className="text-[10px] font-medium truncate">{g.member_id ? shortName(g.member_id) : (isAr ? 'حرّ' : 'libre')}</div>
            </button>
          ))}
        </div>
        {picks.size > 0 && (
          <div className="sticky bottom-24 z-10 rounded-xl border-[1.5px] border-[var(--accent-primary)] bg-[var(--bg-canvas)] p-3 space-y-2 shadow-lg">
            <div className="flex items-center gap-2">
              <span className="font-bold flex-1">{isAr ? `${picks.size} جزء محدد` : `${picks.size} juz sélectionné${picks.size > 1 ? 's' : ''}`} : <span className="font-normal tabular-nums">{[...picks].sort((x, y) => x - y).join(', ')}</span></span>
              <button type="button" onClick={() => setPicks(new Set())} className="h-9 px-3 rounded-lg border border-[var(--border-subtle)] text-sm font-semibold">{isAr ? 'إلغاء' : 'Désélectionner'}</button>
            </div>
            {picks.size === 1 && (() => { const g = grid.find((x) => x.juz === [...picks][0]); return g ? <div className="text-sm text-[var(--text-secondary)]">{g.member_id ? `${name(g.member_id)}${g.done ? (isAr ? ' · منجز' : ' · terminé ✓') : (isAr ? ' · قيد القراءة' : ' · à lire')}` : (isAr ? 'حرّ' : 'Libre')}</div> : null; })()}
            <select disabled={busyAssign} className={`${inp} w-full`} value="" onChange={(e) => { if (e.target.value) void assignMany(e.target.value === '__free' ? '' : e.target.value); }} aria-label={isAr ? 'إسناد إلى' : 'Attribuer à'}>
              <option value="">{busyAssign ? '…' : isAr ? 'إسناد إلى…' : 'Attribuer à…'}</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.full_name || m.phone_e164}</option>)}
              <option value="__free">{isAr ? '— جعلها حرّة —' : '— Rendre libre —'}</option>
            </select>
            {[...picks].some((j) => grid.find((g) => g.juz === j)?.done) && <p className="text-xs text-[var(--text-secondary)]">{isAr ? 'تغيير الشخص يلغي «منجز».' : 'Changer de personne remet un juz terminé à « à lire ».'}</p>}
          </div>
        )}
        <p className="text-xs text-[var(--text-secondary)]">{isAr ? 'المس جزءًا أو أكثر ثم اختر الشخص.' : 'Touchez un ou plusieurs juz, puis choisissez la personne.'}</p>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="px-2 py-1 rounded bg-[var(--status-ok)] text-white">{isAr ? 'منجز' : 'Terminé'}</span>
          <span className="px-2 py-1 rounded bg-[var(--accent-gold-soft)] text-[var(--accent-gold-text)]">{isAr ? 'قيد القراءة' : 'À lire'}</span>
          <span className="px-2 py-1 rounded bg-[var(--status-late-soft)] text-[var(--status-late)]">{isAr ? 'متأخر' : 'En retard'}</span>
          <span className="px-2 py-1 rounded bg-[var(--bg-surface)]">{isAr ? 'حرّ' : 'Libre'}</span>
        </div>
      </section>

      {perMember.length > 0 && (
        <section className={sec}>
          <h2 className="text-lg font-bold">{isAr ? 'حسب الشخص' : 'Par personne'}</h2>
          <div className="space-y-2.5">
            {perMember.map(({ m, assigned, done }) => (
              <div key={m.id}>
                <div className="flex text-sm"><span className="font-semibold flex-1 truncate">{m.full_name || m.phone_e164}</span><span className="tabular-nums">{done} / {assigned}</span></div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {grid.filter((g) => g.member_id === m.id).map((g) => (
                    <span key={g.juz} className={`min-w-8 h-7 px-1.5 rounded-md text-xs font-bold tabular-nums flex items-center justify-center ${tile(g)}`}>{g.juz}{g.done ? ' ✓' : ''}</span>
                  ))}
                </div>
                <div className="mt-1 h-2.5 rounded-full bg-[var(--bg-surface)] overflow-hidden"><div className="h-full rounded-full" style={{ width: `${(done / assigned) * 100}%`, backgroundColor: done === assigned ? 'var(--status-ok)' : 'var(--accent-gold)' }} /></div>
              </div>
            ))}
          </div>
        </section>
      )}

      {lateJuz.length > 0 && (
        <section className={`${sec} border-[var(--status-late)]`}>
          <h2 className="text-lg font-bold text-[var(--status-late)]">{isAr ? `أجزاء متأخرة (${lateJuz.length})` : `Juz en retard (${lateJuz.length})`}</h2>
          <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'انتهت الفترة ولم تُقرأ هذه الأجزاء. أسندها إلى شخص آخر.' : 'La période est finie et ces juz ne sont pas lus. Réattribuez-les à quelqu’un d’autre.'}</p>
          <ul className="divide-y divide-[var(--border-subtle)]">
            {lateJuz.map((g) => (
              <li key={g.juz} className="py-2 flex flex-wrap items-center gap-3">
                <span className="w-16 font-bold tabular-nums">{isAr ? `ج ${g.juz}` : `Juz ${g.juz}`}</span>
                <span className="text-sm text-[var(--text-secondary)] flex-1 min-w-24">{name(g.member_id)}</span>
                <select className={`${inp} min-w-0`} value="" onChange={(e) => e.target.value && assign(g.juz, e.target.value)} aria-label={isAr ? 'إعادة إسناد' : `Réattribuer le juz ${g.juz}`}>
                  <option value="">{isAr ? 'إعادة إسناد إلى…' : 'Réattribuer à…'}</option>
                  {members.filter((m) => m.id !== g.member_id).map((m) => <option key={m.id} value={m.id}>{m.full_name || m.phone_e164}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={sec}>
        <h2 className="text-lg font-bold">{isAr ? 'إسناد الأجزاء' : 'Attribution des juz'}</h2>
        <div className="text-sm text-[var(--text-secondary)] tabular-nums">{isAr ? `${assignedCount} مُسند · ${doneCount} منجز من 30` : `${assignedCount} attribués · ${doneCount} terminés sur 30`}</div>
        <button type="button" onClick={autoDistribute} className="h-12 px-5 rounded-xl border-[1.5px] border-[var(--accent-primary)] text-[var(--accent-primary)] font-semibold">{isAr ? 'توزيع تلقائي للأجزاء الحرّة' : 'Répartir automatiquement les juz libres'}</button>
        <details>
          <summary className="cursor-pointer text-sm font-semibold min-h-11 flex items-center">{isAr ? 'القائمة الكاملة للإسناد' : 'Liste complète des 30 juz'}</summary>
        <ul className="divide-y divide-[var(--border-subtle)]">
          {grid.map((g) => (
            <li key={g.juz} className="py-2 flex items-center gap-3">
              <span className={`w-16 font-bold tabular-nums ${g.done ? 'text-[var(--status-ok)]' : ''}`}>{isAr ? `ج ${g.juz}` : `Juz ${g.juz}`}{g.done ? ' ✓' : ''}</span>
              <select className={`${inp} flex-1 min-w-0`} value={g.member_id ?? ''} onChange={(e) => assign(g.juz, e.target.value)} aria-label={`Juz ${g.juz}`}>
                <option value="">{isAr ? '— حرّ —' : '— libre —'}</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.full_name || m.phone_e164}</option>)}
              </select>
              {g.assigned_by === 'self' && <span className="text-xs text-[var(--text-secondary)]">{isAr ? 'اختيار ذاتي' : 'choisi'}</span>}
            </li>
          ))}
        </ul>
        </details>
      </section>

      <section className={`${sec} border-[var(--status-late)]`}>
        <h2 className="text-lg font-bold text-[var(--status-late)]">{isAr ? 'إعادة تعيين الإسناد' : 'Réinitialiser les attributions'}</h2>
        <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'تصبح الأجزاء حرّة من جديد، ويُمسح ما أُنجز. يمكنك بعدها التوزيع التلقائي.' : 'Les juz redeviennent libres et les lectures terminées sont effacées. Vous pouvez ensuite répartir à nouveau.'}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void resetAssignments('cycle')} className="h-12 px-5 rounded-xl border-[1.5px] border-[var(--status-late)] text-[var(--status-late)] font-semibold">{isAr ? `مسح الختمة ${cycle}` : `Ce Coran (n° ${cycle})`}</button>
          <button type="button" onClick={() => void resetAssignments('all')} className="h-12 px-5 rounded-xl border-[1.5px] border-[var(--status-late)] text-[var(--status-late)] font-semibold">{isAr ? 'مسح كل الختمات' : `Tous les Coran (1 à ${total})`}</button>
        </div>
      </section>
    </div>
  );
}

/** Admin Coran : onglets « Juz » et « Noms ». */
export default function AdminQuranPage() {
  const { lang } = useAppShell();
  const isAr = lang === 'ar';
  const [tab, setTab] = useState<'juz' | 'noms'>('juz');
  const [z, setZ] = useState<{ id: string; start_date: string; end_date: string } | null>(null);
  const [cycleDays, setCycleDays] = useState(2);
  const [qStart, setQStart] = useState<string | null>(null);

  useEffect(() => {
    try { if (new URLSearchParams(window.location.search).get('tab') === 'noms') setTab('noms'); } catch {}
  }, []);
  // Ziyara et durée des périodes rechargées à chaque ouverture de l'onglet (les réglages Coran ont pu changer).
  useEffect(() => {
    if (tab !== 'noms') return;
    void (async () => {
      const supabase = createClient();
      const zz = await getManagedZiyara(supabase);
      if (!zz) return;
      setZ(zz);
      const { data } = await supabase.from('quran_settings').select('cycle_days, start_date').eq('ziyara_id', zz.id).maybeSingle();
      const qs = data as { cycle_days: number; start_date: string | null } | null;
      if (qs) setCycleDays(qs.cycle_days);
      // Les répartitions de noms « par période du Coran » suivent le même découpage que les juz.
      setQStart(quranStartDate(zz.start_date, zz.end_date, qs?.start_date));
    })();
  }, [tab]);

  const tabBtn = (active: boolean) => `flex-1 min-w-0 h-12 px-1 leading-tight rounded-xl text-sm font-semibold border-[1.5px] ${active ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)] border-[var(--accent-primary)]' : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)]'}`;

  return (
    <div className="space-y-6">
      <div className="flex gap-2" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'juz'} onClick={() => setTab('juz')} className={tabBtn(tab === 'juz')}>{isAr ? 'الأجزاء' : 'Juz'}</button>
        <button type="button" role="tab" aria-selected={tab === 'noms'} onClick={() => setTab('noms')} className={tabBtn(tab === 'noms')}>{isAr ? 'الأسماء' : 'Noms'}</button>
      </div>
      {tab === 'juz' ? <JuzAdmin /> : z
        ? <NamesAdmin key={`${z.id}-${cycleDays}-${qStart}`} ziyara={z} cycleDays={cycleDays} quranStart={qStart ?? z.start_date} isAr={isAr} />
        : <div role="status" className="py-12 text-center text-[var(--text-secondary)]">{isAr ? 'جارٍ التحميل…' : 'Chargement…'}</div>}
    </div>
  );
}
