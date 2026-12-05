'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { getManagedZiyara } from '@/lib/ziyara/current';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { cycleCount, cycleRange } from '@/lib/quran/cycle';

interface Settings { enabled: boolean; cycle_days: number; self_pick: boolean; max_self_pick: number }
interface JuzRow { juz: number; status: string; done?: boolean; member_id?: string | null; member_name?: string | null; assigned_by?: string | null }
interface Member { id: string; full_name: string | null; phone_e164: string }

export default function AdminQuranPage() {
  const { lang } = useAppShell();
  const isAr = lang === 'ar';
  const [z, setZ] = useState<{ id: string; start_date: string; end_date: string } | null>(null);
  const [settings, setSettings] = useState<Settings>({ enabled: true, cycle_days: 2, self_pick: true, max_self_pick: 3 });
  const [members, setMembers] = useState<Member[]>([]);
  const [cycle, setCycle] = useState(1);
  const [grid, setGrid] = useState<JuzRow[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pick, setPick] = useState<number | null>(null);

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
    if (s.data) setSettings(s.data as Settings);
    setMembers((m.data ?? []) as Member[]);
    await loadGrid(zz.id, 1);
  }, [loadGrid]);

  useEffect(() => { void load(); }, [load]);

  async function saveSettings() {
    if (!z) return;
    const { error } = await createClient().from('quran_settings').upsert({ ziyara_id: z.id, ...settings });
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: isAr ? 'تم الحفظ.' : 'Réglages enregistrés.' });
  }

  async function assign(juz: number, memberId: string) {
    if (!z) return;
    const supabase = createClient();
    const { error } = memberId
      ? await supabase.rpc('quran_assign', { p_ziyara_id: z.id, p_cycle: cycle, p_juz: juz, p_member_id: memberId })
      : await supabase.rpc('quran_unassign', { p_ziyara_id: z.id, p_cycle: cycle, p_juz: juz });
    if (error) setMsg({ ok: false, text: error.message });
    await loadGrid(z.id, cycle);
  }

  async function autoDistribute() {
    if (!z) return;
    if (!window.confirm(isAr ? 'توزيع الأجزاء الحرّة على الجميع بالتساوي ؟' : 'Répartir les juz libres équitablement entre tous les membres ?')) return;
    const { error } = await createClient().rpc('quran_auto_distribute', { p_ziyara_id: z.id, p_cycle: cycle, p_member_ids: null });
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: isAr ? 'تم التوزيع.' : 'Juz répartis.' });
    await loadGrid(z.id, cycle);
  }

  const total = z ? cycleCount(z.start_date, z.end_date, settings.cycle_days) : 1;
  const range = z ? cycleRange(z.start_date, z.end_date, settings.cycle_days, cycle) : null;
  const sec = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 sm:p-5 space-y-3';
  const inp = 'h-12 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base';
  const doneCount = grid.filter((g) => g.done).length;
  const assignedCount = grid.filter((g) => g.member_id).length;
  const today = new Date().toISOString().slice(0, 10);
  const ended = !!range && range.to < today;
  const name = (id?: string | null) => { const m = members.find((x) => x.id === id); return m ? m.full_name || m.phone_e164 : ''; };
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
        <label className="flex items-center gap-3 text-sm font-semibold"><input type="checkbox" className="h-5 w-5 accent-[var(--accent-primary)]" checked={settings.self_pick} onChange={(e) => setSettings({ ...settings, self_pick: e.target.checked })} />{isAr ? 'السماح للمشاركين باختيار أجزاء حرّة' : 'Les participants peuvent choisir eux-mêmes un juz libre'}</label>
        {settings.self_pick && (
          <label className="flex items-center gap-2 text-sm">{isAr ? 'الحد الأقصى لكل شخص' : 'Maximum par personne et par période'}<input type="number" min={1} max={30} className={`${inp} w-20 tabular-nums`} value={settings.max_self_pick} onChange={(e) => setSettings({ ...settings, max_self_pick: Math.max(1, Math.min(30, +e.target.value || 3)) })} /></label>
        )}
        <button type="button" onClick={saveSettings} className="h-12 px-5 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold">{isAr ? 'حفظ' : 'Enregistrer'}</button>
      </section>

      <section className={sec}>
        <div className="flex items-center justify-between gap-2">
          <button type="button" disabled={cycle <= 1} onClick={() => { const c = cycle - 1; setCycle(c); if (z) void loadGrid(z.id, c); }} className="h-12 w-12 rounded-xl border-[1.5px] border-[var(--border-subtle)] disabled:opacity-40">‹</button>
          <div className="text-center">
            <h2 className="font-bold">{isAr ? `تقدّم الختمة ${cycle} / ${total}` : `Avancement · Coran n° ${cycle} / ${total}`}</h2>
            {range && <div className="text-xs text-[var(--text-secondary)] tabular-nums">{range.from} → {range.to}{ended ? (isAr ? ' · انتهت' : ' · période terminée') : ''}</div>}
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
            <button key={g.juz} type="button" onClick={() => setPick(pick === g.juz ? null : g.juz)} title={name(g.member_id)} className={`rounded-lg p-1 text-center leading-tight min-h-11 ${tile(g)} ${pick === g.juz ? 'ring-2 ring-[var(--accent-primary)] ring-offset-1' : ''}`}>
              <div className="text-sm font-bold tabular-nums">{g.juz}</div>
              <div className="text-[10px] truncate">{g.member_id ? name(g.member_id).split(' ')[0] : (isAr ? 'حرّ' : 'libre')}</div>
            </button>
          ))}
        </div>
        {pick !== null && (() => {
          const g = grid.find((x) => x.juz === pick);
          if (!g) return null;
          return (
            <div className="rounded-xl border-[1.5px] border-[var(--accent-primary)] bg-[var(--bg-canvas)] p-3 space-y-2">
              <div className="flex items-center gap-2">
                <span className="font-bold flex-1">{isAr ? `الجزء ${g.juz}` : `Juz ${g.juz}`} · <span className="font-normal text-[var(--text-secondary)]">{g.member_id ? `${name(g.member_id)}${g.done ? (isAr ? ' · منجز' : ' · terminé ✓') : ''}` : (isAr ? 'حرّ' : 'libre')}</span></span>
                <button type="button" onClick={() => setPick(null)} aria-label={isAr ? 'إغلاق' : 'Fermer'} className="h-9 w-9 rounded-full border border-[var(--border-subtle)]">×</button>
              </div>
              <select className={`${inp} w-full`} value={g.member_id ?? ''} onChange={async (e) => { await assign(g.juz, e.target.value); setPick(null); }} aria-label={`Juz ${g.juz}`}>
                <option value="">{isAr ? '— حرّ —' : '— libre (personne) —'}</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.full_name || m.phone_e164}</option>)}
              </select>
              {g.done && <p className="text-xs text-[var(--text-secondary)]">{isAr ? 'تغيير الشخص يلغي «منجز».' : 'Changer de personne remet ce juz à « à lire ».'}</p>}
            </div>
          );
        })()}
        <p className="text-xs text-[var(--text-secondary)]">{isAr ? 'المس جزءًا لتغيير صاحبه.' : 'Touchez un juz pour choisir ou changer la personne.'}</p>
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
    </div>
  );
}
