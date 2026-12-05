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
            <div className="font-bold">{isAr ? `الختمة ${cycle} / ${total}` : `Coran n° ${cycle} / ${total}`}</div>
            {range && <div className="text-xs text-[var(--text-secondary)] tabular-nums">{range.from} → {range.to}</div>}
          </div>
          <button type="button" disabled={cycle >= total} onClick={() => { const c = cycle + 1; setCycle(c); if (z) void loadGrid(z.id, c); }} className="h-12 w-12 rounded-xl border-[1.5px] border-[var(--border-subtle)] disabled:opacity-40">›</button>
        </div>
        <div className="text-sm text-[var(--text-secondary)] tabular-nums">{isAr ? `${assignedCount} مُسند · ${doneCount} منجز من 30` : `${assignedCount} attribués · ${doneCount} terminés sur 30`}</div>
        <button type="button" onClick={autoDistribute} className="h-12 px-5 rounded-xl border-[1.5px] border-[var(--accent-primary)] text-[var(--accent-primary)] font-semibold">{isAr ? 'توزيع تلقائي للأجزاء الحرّة' : 'Répartir automatiquement les juz libres'}</button>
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
      </section>
    </div>
  );
}
