'use client';

import { confirmSheet } from '@/components/ui/sheet-dialog';
import React, { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { offlineDb } from '@/lib/offline/db';
import { flushOutboxAndPull, setQuranDoneOfflineFirst } from '@/lib/offline/sync-engine';
import { announceSaved, showToast } from '@/lib/ui/toast';
import { createClient } from '@/lib/supabase/client';
import { currentCycle, cycleCount, cycleRange, quranStartDate } from '@/lib/quran/cycle';
import { Celebrate, type Celebration } from '@/components/member/celebrate';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { useFesClock } from '@/lib/prayer/use-fes-clock';
import { NamesTab } from '@/components/member/names-tab';
import { useBadgeCounts } from '@/lib/badges/use-badges';

interface JuzState { juz: number; status: 'free' | 'mine' | 'taken'; done: boolean }
interface Progress { cycle: number; assigned: number; done: number }

function JuzView() {
  const { lang, isOnline } = useAppShell();
  const isAr = lang === 'ar';
  const nf = (n: number) => n.toLocaleString(isAr ? 'ar-u-nu-latn' : 'fr-FR');

  // undefined = encore en lecture ; null = aucun profil sur le téléphone.
  const profile = useLiveQuery(async () => (await offlineDb.profile.toCollection().first()) ?? null, []);
  const settings = useLiveQuery(() => offlineDb.quranSettings.toCollection().first(), []);
  const mine = useLiveQuery(() => offlineDb.quranJuz.toArray(), []) ?? [];

  const endDate = profile?.endDate || '2026-12-27';
  // Les périodes partent du début du Coran réglé par le gestionnaire (sinon du premier jour du voyage).
  const startDate = quranStartDate(profile?.startDate || '2026-12-18', endDate, settings?.startDate);
  const cycleDays = settings?.cycleDays ?? 2;
  const total = cycleCount(startDate, endDate, cycleDays);
  const { today } = useFesClock(60000);
  const [picked, setPicked] = useState<number | null>(null);
  const cycle = picked ?? currentCycle(startDate, endDate, cycleDays, today);
  const range = cycleRange(startDate, endDate, cycleDays, cycle);

  const [grid, setGrid] = useState<JuzState[] | null>(null);
  const [progress, setProgress] = useState<Progress[]>([]);
  const [celebrate, setCelebrate] = useState<Celebration | null>(null);
  // Khatma du groupe terminée : on le fête une fois par période et par appareil.
  useEffect(() => {
    const p = progress.find((x) => x.cycle === cycle);
    if (!p || p.done < 30 || !profile?.ziyaraId) return;
    const k = `ziyara_khatma_${profile.ziyaraId}_${cycle}`;
    try { if (localStorage.getItem(k)) return; localStorage.setItem(k, '1'); } catch { return; }
    setCelebrate({ kind: 'khatma', cycle });
  }, [progress, cycle, profile?.ziyaraId]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const myCycle = mine.filter((j) => j.cycle === cycle).sort((a, b) => a.juz - b.juz);

  const refreshOnline = useCallback(async () => {
    if (!profile?.ziyaraId || !navigator.onLine) return;
    const supabase = createClient();
    const [g, p] = await Promise.all([
      supabase.rpc('quran_cycle_state', { p_ziyara_id: profile.ziyaraId, p_cycle: cycle }),
      supabase.rpc('quran_progress', { p_ziyara_id: profile.ziyaraId }),
    ]);
    if (g.data) setGrid(g.data as JuzState[]);
    if (p.data) {
      setProgress(p.data as Progress[]);
      try { localStorage.setItem('quran_progress', JSON.stringify(p.data)); } catch {}
    }
  }, [profile?.ziyaraId, cycle]);

  useEffect(() => {
    try {
      const c = localStorage.getItem('quran_progress');
      if (c) setProgress(JSON.parse(c));
    } catch {}
  }, []);
  useEffect(() => { void refreshOnline(); }, [refreshOnline, isOnline]);
  // La grille suit en direct les attributions du gestionnaire (sinon un juz déjà attribué paraît libre jusqu'au rechargement).
  useEffect(() => {
    if (!profile?.ziyaraId) return;
    const sb = createClient();
    const ch = sb.channel(`quran-grid-${profile.ziyaraId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quran_juz' }, () => { void refreshOnline(); void flushOutboxAndPull(profile.ziyaraId); })
      .subscribe();
    const onVisible = () => { if (document.visibilityState === 'visible') void refreshOnline(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); void sb.removeChannel(ch); };
  }, [profile?.ziyaraId, refreshOnline]);

  const [savingJuz, setSavingJuz] = useState<string | null>(null);
  async function toggleDone(rowId: string, juz: number, done: boolean) {
    if (!profile?.ziyaraId || savingJuz) return;
    setSavingJuz(rowId);
    try {
      const id = await setQuranDoneOfflineFirst({ ziyaraId: profile.ziyaraId, juzRowId: rowId, cycle, juz, done });
      if (navigator.vibrate) navigator.vibrate(done ? 30 : 10);
      announceSaved(
        id,
        done
          ? (isAr ? `الجزء ${nf(juz)} : تمّت القراءة` : `Juz ${juz} enregistré comme terminé`)
          : (isAr ? `الجزء ${nf(juz)} : أُعيد إلى «لم يُنجز»` : `Juz ${juz} remis à lire`),
        isAr
      );
    } catch (e) {
      showToast({ tone: 'error', text: isAr ? 'لم يُحفظ. أعد المحاولة.' : 'Non enregistré. Réessayez.', detail: e instanceof Error ? e.message : undefined });
    } finally {
      setSavingJuz(null);
    }
    setTimeout(() => void refreshOnline(), 1500);
  }

  async function take(juz: number) {
    if (!profile?.ziyaraId) return;
    const ok = await confirmSheet(isAr ? `هل تأخذ الجزء ${nf(juz)} ؟` : `Prendre le juz ${juz} ?`);
    if (!ok) return;
    setBusy(true); setMsg(null);
    const { error } = await createClient().rpc('quran_take', { p_ziyara_id: profile.ziyaraId, p_cycle: cycle, p_juz: juz });
    if (error) setMsg({ ok: false, text: error.message });
    else {
      setMsg({ ok: true, text: isAr ? `الجزء ${nf(juz)} لك.` : `Le juz ${juz} est à vous.` });
      await flushOutboxAndPull(profile.ziyaraId);
    }
    await refreshOnline();
    setBusy(false);
  }

  async function release(juz: number) {
    if (!profile?.ziyaraId) return;
    if (!await confirmSheet(isAr ? 'إرجاع هذا الجزء ؟' : 'Rendre ce juz au groupe ?')) return;
    setBusy(true);
    const { error } = await createClient().rpc('quran_release', { p_ziyara_id: profile.ziyaraId, p_cycle: cycle, p_juz: juz });
    if (error) setMsg({ ok: false, text: error.message });
    else await flushOutboxAndPull(profile.ziyaraId);
    await refreshOnline();
    setBusy(false);
  }

  const prog = progress.find((p) => p.cycle === cycle);
  const card = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4';
  const mineCount = myCycle.length;
  const canPick = !!settings?.selfPick && mineCount < (settings?.maxSelfPick ?? 0);

  // Tant que le profil n'est pas lu, rien n'est affiché avec des dates ou un voyage par défaut.
  if (profile === undefined) {
    return <div role="status" className="py-16 text-center text-base text-[var(--text-secondary)]">{isAr ? 'جارٍ التحميل…' : 'Chargement…'}</div>;
  }

  if (settings && !settings.enabled) {
    return <div className={`${card} text-base text-[var(--text-secondary)]`}>{isAr ? 'قراءة القرآن غير مفعّلة لهذه الرحلة.' : 'La lecture du Coran n’est pas activée pour ce voyage.'}</div>;
  }

  return (
    <div className="space-y-4 pb-6">
      <h1 className="text-2xl font-bold">{isAr ? 'ختمة القرآن' : 'Coran en 30 juz'}</h1>

      <div className="flex items-center justify-between gap-2">
        <button type="button" disabled={cycle <= 1} onClick={() => setPicked(cycle - 1)} aria-label={isAr ? 'السابق' : 'Période précédente'}
          className="h-14 w-14 rounded-2xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xl disabled:opacity-40">‹</button>
        <div className="text-center">
          <div className="text-lg font-bold">{isAr ? `الختمة ${nf(cycle)} من ${nf(total)}` : `Coran n° ${cycle} sur ${total}`}</div>
          <div className="text-sm text-[var(--text-secondary)] tabular-nums">{range.from.slice(5)} → {range.to.slice(5)}</div>
        </div>
        <button type="button" disabled={cycle >= total} onClick={() => setPicked(cycle + 1)} aria-label={isAr ? 'التالي' : 'Période suivante'}
          className="h-14 w-14 rounded-2xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xl disabled:opacity-40">›</button>
      </div>

      <div className="rounded-2xl bg-[var(--hero-bg)] text-[var(--hero-text)] p-4">
        <div className="text-sm font-semibold text-[var(--hero-accent)]">{isAr ? 'تقدّم المجموعة' : 'Avancement du groupe'}</div>
        <div className="text-3xl font-semibold tabular-nums mt-1">{nf(prog?.done ?? 0)} / 30 <span className="text-base font-medium">{isAr ? 'جزءًا منجزًا' : 'juz terminés'}</span></div>
        <div className="h-2.5 rounded-full bg-white/15 mt-2 overflow-hidden"><div className="h-full rounded-full bg-[var(--hero-accent)]" style={{ width: `${((prog?.done ?? 0) / 30) * 100}%` }} /></div>
        <div className="text-xs mt-1.5 opacity-80 tabular-nums">{isAr ? `${nf(prog?.assigned ?? 0)} جزءًا مُسندًا` : `${prog?.assigned ?? 0} juz attribués sur 30`}</div>
      </div>

      {msg && <div role="status" className={`p-3.5 rounded-xl text-sm font-semibold ${msg.ok ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'bg-[var(--status-late-soft)] text-[var(--status-late)]'}`}>{msg.text}</div>}

      <section data-tour="coran-mine" className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--text-secondary)] px-1">{isAr ? 'أجزائي في هذه الفترة' : 'Mes juz pour cette période'}</h2>
        {myCycle.length === 0 ? (
          <div className={`${card} text-base text-[var(--text-secondary)]`}>
            {isAr ? 'لا جزء لك بعد. انتظر إسناد المسؤول أو اختر جزءًا حرًّا أدناه.' : 'Aucun juz pour le moment. Attendez l’attribution du gestionnaire ou choisissez un juz libre ci-dessous.'}
          </div>
        ) : (
          myCycle.map((j) => {
            const done = !!j.doneAt;
            return (
              <div key={j.id} className={`rounded-2xl border-2 p-4 flex items-center gap-3 ${done ? 'border-[var(--status-ok)] bg-[var(--status-ok-soft)]' : 'border-[var(--accent-gold)] bg-[var(--bg-elevated)]'}`}>
                <div className="flex-1 min-w-0">
                  <div className="text-2xl font-bold">{isAr ? `الجزء ${nf(j.juz)}` : `Juz ${j.juz}`}</div>
                  <div className="text-sm text-[var(--text-secondary)]">{done ? (isAr ? 'تمّت القراءة ✓' : 'Terminé ✓') : (isAr ? 'لم يُنجز بعد' : 'À lire')}</div>
                </div>
                <button type="button" disabled={savingJuz !== null} onClick={() => toggleDone(j.id, j.juz, !done)}
                  className={`h-14 px-5 rounded-2xl font-semibold text-[17px] disabled:opacity-60 ${done ? 'border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-elevated)]' : 'bg-[var(--accent-primary)] text-[var(--text-on-accent)]'}`}>
                  {done ? (isAr ? 'تراجع' : 'Annuler') : (isAr ? 'أنهيته' : 'Terminé')}
                </button>
                {j.assignedBy === 'self' && !done && (
                  <button type="button" disabled={busy || !isOnline} onClick={() => release(j.juz)} className="h-14 px-3 rounded-2xl border-[1.5px] border-[var(--border-subtle)] text-xs font-semibold disabled:opacity-40">
                    {isAr ? 'إرجاع' : 'Rendre'}
                  </button>
                )}
              </div>
            );
          })
        )}
      </section>

      {settings?.selfPick && (
        <section data-tour="coran-free" className={`${card} space-y-3`}>
          <h2 className="text-base font-bold">{isAr ? 'اختر جزءًا حرًّا' : 'Choisir un juz libre'}</h2>
          {!isOnline ? (
            <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'يلزم اتصال بالإنترنت لاختيار جزء.' : 'Il faut du réseau pour choisir un juz.'}</p>
          ) : !grid ? (
            <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'جارٍ التحميل…' : 'Chargement…'}</p>
          ) : (
            <>
              <p className="text-sm text-[var(--text-secondary)]">
                {canPick
                  ? (isAr ? 'المس رقمًا أخضر لأخذه.' : 'Touchez un numéro libre pour le prendre.')
                  : (isAr ? 'بلغت الحد الأقصى لهذه الفترة.' : 'Vous avez atteint le maximum pour cette période.')}
              </p>
              <div className="grid grid-cols-5 gap-2">
                {grid.map((g) => {
                  const free = g.status === 'free';
                  const cls = g.status === 'mine'
                    ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)] border-[var(--accent-primary)]'
                    : free
                    ? 'bg-[var(--bg-canvas)] border-[var(--accent-primary)] text-[var(--accent-primary)]'
                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] opacity-60';
                  return (
                    <button key={g.juz} type="button" disabled={!free || !canPick || busy} onClick={() => take(g.juz)}
                      aria-label={`Juz ${g.juz} ${g.status}`}
                      className={`h-14 rounded-xl border-[1.5px] text-lg font-bold tabular-nums ${cls} ${free && !canPick ? 'opacity-50' : ''}`}>
                      {nf(g.juz)}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-[var(--text-secondary)]">
                <span>● {isAr ? 'حرّ' : 'libre'}</span><span>■ {isAr ? 'لي' : 'à moi'}</span><span>▒ {isAr ? 'مأخوذ' : 'pris'}</span>
              </div>
            </>
          )}
        </section>
      )}
      <Celebrate c={celebrate} isAr={isAr} onClose={() => setCelebrate(null)} />
    </div>
  );
}

type Tab = 'juz' | 'noms';

/** Partie Coran : deux onglets, les juz et les noms à prier. */
export default function MemberQuranPage() {
  const { lang, isOnline } = useAppShell();
  const isAr = lang === 'ar';
  const profile = useLiveQuery(async () => (await offlineDb.profile.toCollection().first()) ?? null, []);
  const { names: namesBadge } = useBadgeCounts();
  const [tab, setTab] = useState<Tab>('juz');
  // Lien depuis une notification : /coran?tab=noms
  useEffect(() => {
    try { if (new URLSearchParams(window.location.search).get('tab') === 'noms') setTab('noms'); } catch {}
  }, []);

  const tabBtn = (active: boolean) => `relative flex-1 min-w-0 h-12 px-1 leading-tight rounded-xl text-sm font-semibold border-[1.5px] ${active ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)] border-[var(--accent-primary)]' : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)]'}`;

  return (
    <div className="space-y-4">
      <div className="flex gap-2" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'juz'} onClick={() => setTab('juz')} className={tabBtn(tab === 'juz')}>{isAr ? 'الأجزاء' : 'Juz'}</button>
        <button type="button" role="tab" aria-selected={tab === 'noms'} onClick={() => setTab('noms')} className={tabBtn(tab === 'noms')}>
          {isAr ? 'الأسماء' : 'Noms'}
          {namesBadge > 0 && tab !== 'noms' && (
            <span className="absolute -top-1.5 -end-1.5 min-w-5 h-5 px-1 rounded-full bg-[var(--status-late)] text-white text-[11px] font-bold flex items-center justify-center tabular-nums" aria-label={isAr ? 'جديد' : `${namesBadge} nouveau(x)`}>{namesBadge}</span>
          )}
        </button>
      </div>
      {tab === 'juz' ? (
        <JuzView />
      ) : profile ? (
        <div className="pb-6">
          <h1 className="text-2xl font-bold mb-4">{isAr ? 'أسماء للدعاء' : 'Noms pour qui prier'}</h1>
          <NamesTab ziyaraId={profile.ziyaraId} memberId={profile.memberId} isAr={isAr} isOnline={isOnline} />
        </div>
      ) : (
        <div role="status" className="py-16 text-center text-base text-[var(--text-secondary)]">{isAr ? 'جارٍ التحميل…' : 'Chargement…'}</div>
      )}
    </div>
  );
}
