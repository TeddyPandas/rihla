'use client';

import { Check, TriangleAlert } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useLiveQuery } from 'dexie-react-hooks';
import { offlineDb, type LocalGroupSummary, type LocalZikrDef, type TimeSlot } from '@/lib/offline/db';
import {
  recordZikrEntryOfflineFirst,
  cancelZikrEntryOfflineFirst,
} from '@/lib/offline/sync-engine';
import { announceSaved, showToast } from '@/lib/ui/toast';
import { syncLog } from '@/lib/offline/sync-state';
import { getFesPrayerTimes } from '@/lib/prayer/fes-schedule';
import { goalParts, splitDayGoal, eligibleSlots, minusMinutes, PREFAJR_MINUTES, type ReceivedPart } from '@/lib/slots';
import { useFesClock } from '@/lib/prayer/use-fes-clock';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { CounterSheet } from '@/components/member/counter-sheet';
import { useBadgeCounts } from '@/lib/badges/use-badges';
import { Celebrate, type Celebration } from '@/components/member/celebrate';
import { MapCard } from '@/components/map/map-card';

interface CardView {
  key: string;
  zikr: LocalZikrDef;
  slot: TimeSlot;
  effectiveTarget: number;
  donePersonal: number;
  remaining: number;
  pct: number;
  groupSummary?: LocalGroupSummary;
  /** Programme (initial) et part reçue en cours de séjour, pour le découpage par créneau. */
  baseTarget?: number;
  extraTarget?: number;
  /** Sommes des objectifs initiaux et des ajustements du jour (redistributions, report). */
  initialSum?: number;
  deltaSum?: number;
  /** Carte de la part reçue : libre dans la journée. */
  extra?: boolean;
}

const PRAYER_IDX: Record<string, number> = { prefajr: 0, morning: 0, fajr: 1, dhuhr: 2, asr: 3, maghrib: 4, isha: 5, night: 6 };

const SLOT_ORDER: TimeSlot[] = [
  'prefajr',
  'morning',
  'fajr',
  'dhuhr',
  'asr',
  'maghrib',
  'isha',
  'night',
  'anytime',
];

export default function MemberProgramPage() {
  const { lang, t, arSize } = useAppShell();
  const isAr = lang === 'ar';

  // undefined = encore en lecture ; null = aucun profil sur le téléphone.
  const profile = useLiveQuery(async () => (await offlineDb.profile.toCollection().first()) ?? null, []);
  const { notifs: notifBadge, programme: programmeBadge, invocations: invocationsBadge } = useBadgeCounts();
  const infosBadge = programmeBadge + invocationsBadge;
  const zikrDefs = useLiveQuery(() => offlineDb.zikrDefs.orderBy('sortOrder').toArray(), []) ?? [];
  const goals = useLiveQuery(() => offlineDb.goals.toArray(), []) ?? [];
  const received = useLiveQuery(() => offlineDb.received.toArray(), []) ?? [];
  const entries = useLiveQuery(() => offlineDb.entries.toArray(), []) ?? [];
  const groupSummary = useLiveQuery(() => offlineDb.groupSummary.toArray(), []) ?? [];

  // Date et heure de Fès qui avancent seules (l'app peut rester ouverte toute la nuit).
  const { today: fesToday, time: fesTime } = useFesClock();
  const startDate = profile?.startDate || '2026-12-19';
  const endDate = profile?.endDate || '2026-12-27';
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const selectedDate =
    pickedDate && pickedDate >= startDate && pickedDate <= endDate
      ? pickedDate
      : fesToday >= startDate && fesToday <= endDate
      ? fesToday
      : startDate;

  const [lastNotif, setLastNotif] = useState<{ fr: string; ar: string } | null>(null);
  useEffect(() => {
    // Mémorisée par voyage : la dernière notification d'un ancien voyage ne doit pas s'afficher dans le nouveau.
    const key = `last_notif:${profile?.ziyaraId ?? ''}`;
    try {
      const c = profile?.ziyaraId ? localStorage.getItem(key) : null;
      setLastNotif(c ? JSON.parse(c) : null);
      localStorage.removeItem('last_notif'); // ancienne clé, non liée au voyage
    } catch {}
    if (!navigator.onLine || !profile?.ziyaraId) return;
    void (async () => {
      try {
        const { data } = await createClient()
          .from('user_notifications')
          .select('title_fr, title_ar')
          .eq('ziyara_id', profile.ziyaraId)
          .order('created_at', { ascending: false })
          .limit(1);
        if (data && data[0]) {
          const v = { fr: data[0].title_fr, ar: data[0].title_ar };
          setLastNotif(v);
          localStorage.setItem(key, JSON.stringify(v));
        } else if (data) {
          setLastNotif(null);
          localStorage.removeItem(key);
        }
      } catch {}
    })();
  }, [profile?.ziyaraId]);

  const [activeCard, setActiveCard] = useState<CardView | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [celebrate, setCelebrate] = useState<Celebration | null>(null);
  const closeCelebrate = useCallback(() => setCelebrate(null), []);

  const prayerTimes = useMemo(() => getFesPrayerTimes(selectedDate), [selectedDate]);

  const stayDates = useMemo(() => {
    const start = startDate;
    const end = endDate;
    const list: string[] = [];
    const cur = new Date(`${start}T00:00:00Z`);
    const last = new Date(`${end}T00:00:00Z`);
    while (cur <= last) {
      list.push(cur.toISOString().slice(0, 10));
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return list;
  }, [startDate, endDate]);

  // Parts reçues d'un zikr pour un jour, chacune avec les créneaux du plan qui restaient à sa réception.
  const receivedParts = useCallback(
    (plan: { slot: TimeSlot; qty: number }[], zikrId: string, day: string): ReceivedPart[] => {
      const pt = getFesPrayerTimes(day) as unknown as Record<string, string>;
      return received
        .filter((r) => r.zikrId === zikrId && r.toDate === day)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((r) => ({ qty: r.quantity, eligible: eligibleSlots(plan, day, r.createdAt, pt) }));
    },
    [received]
  );

  const baseCards = useMemo(() => {
    return zikrDefs.map((z) => {
      const matchingGoals = goals.filter(
        (g) => g.zikrId === z.id && (g.targetDate === selectedDate || g.targetDate === null)
      );
      const effectiveTarget = matchingGoals.reduce(
        (acc, g) => acc + Math.max(0, g.initialTarget + g.adjustedDelta),
        0
      );
      let baseTarget = 0, extraTarget = 0, initialSum = 0, deltaSum = 0;
      for (const g of matchingGoals) {
        const p = goalParts(g.initialTarget, g.adjustedDelta);
        baseTarget += p.base;
        extraTarget += p.extra;
        initialSum += g.initialTarget;
        deltaSum += g.adjustedDelta;
      }
      const slot: TimeSlot = matchingGoals[0]?.slot || z.defaultSlot || 'anytime';

      const donePersonal = entries
        .filter(
          (e) =>
            e.zikrId === z.id &&
            e.source === 'personal' &&
            e.status === 'active' &&
            (z.scope === 'stay' || e.entryDate === selectedDate)
        )
        .reduce((acc, e) => acc + e.quantity, 0);

      const remaining = Math.max(0, effectiveTarget - donePersonal);
      const pct = effectiveTarget > 0 ? Math.min(100, Math.round((donePersonal / effectiveTarget) * 100)) : 100;
      const gSum = groupSummary.find((s) => s.zikrId === z.id);

      return {
        key: z.id,
        zikr: z,
        slot,
        effectiveTarget,
        donePersonal,
        remaining,
        pct,
        groupSummary: gSum,
        baseTarget,
        extraTarget,
        initialSum,
        deltaSum,
      } as CardView;
    });
  }, [zikrDefs, goals, entries, selectedDate, groupSummary]);

  // Un zikr avec un plan « après chaque prière » est affiché en une carte par créneau :
  // l'objectif du jour est découpé selon les quantités du plan, et le fait remplit les créneaux dans l'ordre.
  const zikrCards = useMemo(() => {
    const out: CardView[] = [];
    for (const c of baseCards) {
      const plan = c.zikr.slotPlan;
      if (!plan || plan.length === 0 || c.effectiveTarget <= 0) {
        out.push(c);
        continue;
      }
      // Une part reçue (redistribution) est répartie sur les prières restantes à sa réception ;
      // le report de la veille forme une carte « Libre dans la journée ».
      const rec = receivedParts(plan, c.zikr.id, selectedDate);
      for (const part of splitDayGoal(plan, c.initialSum ?? c.effectiveTarget, c.deltaSum ?? 0, c.donePersonal, rec)) {
        out.push({
          ...c,
          key: part.extra ? `${c.zikr.id}:extra` : `${c.zikr.id}:${part.slot}`,
          slot: part.slot as TimeSlot,
          effectiveTarget: part.target,
          donePersonal: part.done,
          remaining: Math.max(0, part.target - part.done),
          pct: part.target > 0 ? Math.min(100, Math.round((part.done / part.target) * 100)) : 100,
          extra: part.extra,
        });
      }
    }
    return out;
  }, [baseCards, receivedParts, selectedDate]);

  const groupedBySlot = useMemo(() => {
    return SLOT_ORDER.map((slot) => ({
      slot,
      items: zikrCards.filter((c) => c.slot === slot && c.effectiveTarget > 0),
    })).filter((g) => g.items.length > 0);
  }, [zikrCards]);

  // Retard par jour (jours passés et créneaux déjà dépassés aujourd'hui), avec le même découpage par créneau que les cartes.
  const lateByDay = useMemo(() => {
    const pt = getFesPrayerTimes(fesToday) as unknown as Record<string, string>;
    const now = fesTime;
    let curIdx = -1;
    for (const sl of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']) if (pt[sl] && now >= pt[sl]) curIdx = PRAYER_IDX[sl];
    const out = new Map<string, number>();
    for (const d of stayDates) {
      if (d > fesToday) continue;
      let n = 0;
      for (const z of zikrDefs) {
        if (z.scope === 'stay') continue;
        const dayGoals = goals.filter((g) => g.zikrId === z.id && g.targetDate === d);
        const target = dayGoals.reduce((a, g) => a + Math.max(0, g.initialTarget + g.adjustedDelta), 0);
        if (target <= 0) continue;
        const done = entries.filter((e) => e.zikrId === z.id && e.source === 'personal' && e.status === 'active' && e.entryDate === d).reduce((a, e) => a + e.quantity, 0);
        if (done >= target) continue;
        const plan = z.slotPlan;
        if (!plan || plan.length === 0) { if (d < fesToday) n++; continue; }
        const ini = dayGoals.reduce((a, g) => a + g.initialTarget, 0);
        const dlt = dayGoals.reduce((a, g) => a + g.adjustedDelta, 0);
        for (const part of splitDayGoal(plan, ini, dlt, done, receivedParts(plan, z.id, d))) {
          if (part.target - part.done <= 0) continue;
          // La part reçue (libre dans la journée) n'est en retard qu'une fois le jour passé.
          if (d < fesToday || (!part.extra && (PRAYER_IDX[part.slot] ?? 9) < curIdx)) n++;
        }
      }
      if (n > 0) out.set(d, n);
    }
    return out;
  }, [stayDates, fesToday, fesTime, zikrDefs, goals, entries, receivedParts]);
  const lateToday = lateByDay.get(fesToday) ?? 0;
  const lateDaysBefore = [...lateByDay.keys()].filter((d) => d < fesToday);

  const todayEntries = useMemo(() => {
    return entries
      .filter((e) => e.entryDate === selectedDate && e.source === 'personal')
      .sort((a, b) => b.createdAtClient.localeCompare(a.createdAtClient));
  }, [entries, selectedDate]);

  async function handleSave(qty: number) {
    if (!activeCard || !profile?.ziyaraId || qty <= 0) return;
    const card = activeCard;
    const zName = isAr ? (card.zikr.nameAr || card.zikr.nameFr) : card.zikr.nameFr;
    const label = isAr ? `حُفظ: ${qty.toLocaleString('ar-u-nu-latn')} ${zName}` : `${qty.toLocaleString('fr-FR')} ${zName} enregistré`;
    setSubmitting(true);
    setSaveError(null);
    // Enregistrement local. Chaque saisie a son identifiant unique : elle ne peut pas compter deux fois.
    const saving = recordZikrEntryOfflineFirst({
      ziyaraId: profile.ziyaraId,
      zikrId: card.zikr.id,
      entryDate: selectedDate,
      quantity: qty,
      source: 'personal',
    });
    // S'il tarde (mémoire du téléphone occupée), on libère l'écran et on le dit ; la confirmation suit.
    let slow = false;
    const slowTimer = setTimeout(() => {
      slow = true;
      syncLog('enregistrement local lent : en attente');
      showToast({ tone: 'pending', text: isAr ? 'جارٍ الحفظ…' : 'Enregistrement en cours…', detail: zName }, 60000);
      setActiveCard(null);
      setSubmitting(false);
    }, 6000);
    try {
      const saved = await saving;
      clearTimeout(slowTimer);
      announceSaved(saved.clientMutationId, label, isAr);
      if (!slow) {
        // Moment de réussite : carte terminée, ou toute la journée.
        const gain = Math.min(qty, card.remaining);
        const dayLeft = totals.target - totals.done;
        if (card.remaining > 0 && gain >= card.remaining) {
          if (dayLeft > 0 && dayLeft - gain <= 0) setCelebrate({ kind: 'day' });
          else setCelebrate({ kind: 'card', title: zName });
        }
        setActiveCard(null);
      }
    } catch (e) {
      clearTimeout(slowTimer);
      syncLog(`enregistrement local en erreur : ${e instanceof Error ? e.message : String(e)}`);
      showToast({ tone: 'error', text: isAr ? 'تعذّر الحفظ. أعد المحاولة.' : 'Enregistrement impossible. Réessayez.', detail: zName }, 6000);
      setActiveCard(null);
    } finally {
      if (!slow) setSubmitting(false);
    }
  }

  async function handleCancelEntry(clientMutationId: string) {
    if (!profile?.ziyaraId) return;
    const id = await cancelZikrEntryOfflineFirst({
      ziyaraId: profile.ziyaraId,
      targetClientMutationId: clientMutationId,
    });
    if (id) announceSaved(id, isAr ? 'أُلغي الإدخال' : 'Saisie annulée', isAr);
  }

  const totals = baseCards.reduce(
    (acc, c) => {
      if (c.effectiveTarget > 0) {
        acc.target += c.effectiveTarget;
        acc.done += Math.min(c.donePersonal, c.effectiveTarget);
        acc.count += 1;
        if (c.remaining === 0) acc.completed += 1;
      }
      return acc;
    },
    { target: 0, done: 0, count: 0, completed: 0 }
  );
  const heroPct = totals.target > 0 ? Math.round((totals.done / totals.target) * 100) : 0;
  const locale = isAr ? 'ar-u-nu-latn' : 'fr-FR';
  const nf = (n: number) => n.toLocaleString(locale);

  // Une carte de zikr (cliquable pour ouvrir le compteur).
  const renderCard = (card: CardView) => {
              const { zikr, effectiveTarget, donePersonal, remaining, pct, groupSummary: gs } = card;
              const completed = remaining === 0;
              const started = donePersonal > 0;
              const late = !completed && (selectedDate < fesToday || (selectedDate === fesToday && card.slot !== 'anytime' && slotPhase(card.slot) === 'late'));
              const badge = completed
                ? { cls: 'bg-[var(--status-ok-soft)] text-[var(--status-ok)]', label: isAr ? 'مكتمل' : 'Fait' }
                : late
                ? { cls: 'bg-[var(--status-late)] text-white', label: isAr ? 'متأخر' : 'En retard' }
                : started
                ? { cls: 'bg-[var(--accent-gold-soft)] text-[var(--accent-gold-text)]', label: isAr ? 'جارٍ' : 'En cours' }
                : { cls: 'bg-[var(--bg-surface)] text-[var(--text-secondary)]', label: isAr ? 'لم يبدأ' : 'Pas commencé' };
              return (
                <button
                  key={card.key}
                  type="button"
                  data-tour={card.key === tourKey ? 'zikr-card' : undefined}
                  onClick={() => setActiveCard(card)}
                  className={`w-full text-start rounded-2xl border-[1.5px] bg-[var(--bg-elevated)] p-4 space-y-3 transition-colors ${
                    late ? 'border-[var(--status-late)] border-2' : 'border-[var(--border-subtle)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-base font-semibold">{isAr ? (zikr.nameAr || zikr.nameFr) : zikr.nameFr}</div>
                      {zikr.arabicText && (
                        <p lang="ar" dir="rtl" className="font-arabic-script text-xl leading-relaxed text-[var(--accent-gold-text)] mt-0.5 whitespace-pre-line">
                          {zikr.arabicText}
                        </p>
                      )}
                      <div className="mt-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--accent-primary)]">
                        {card.extra ? (isAr ? 'حصة أُسندت إليّ · خلال اليوم' : 'Part reçue · dans la journée') : zikr.slotPlan?.length ? (isAr ? 'حصتي لهذا الوقت' : 'Ma part pour ce créneau') : zikr.scope === 'stay' ? (isAr ? 'حصتي للزيارة' : 'Ma part du séjour') : (isAr ? 'حصتي اليوم' : 'Ma part du jour')}
                      </div>
                      <div className="tabular-nums flex items-baseline gap-2 flex-wrap">
                        <span className="text-[28px] leading-tight font-bold">{nf(donePersonal)}</span>
                        <span className="text-lg font-semibold text-[var(--text-secondary)]">{isAr ? `من ${nf(effectiveTarget)}` : `sur ${nf(effectiveTarget)}`}</span>
                        {!completed && (
                          <span className="text-sm font-semibold text-[var(--accent-gold-text)]">
                            {isAr ? `المتبقي ${nf(remaining)}` : `reste ${nf(remaining)}`}
                          </span>
                        )}
                        {donePersonal > effectiveTarget && (
                          <span className="text-sm font-semibold text-[var(--status-ok)]">
                            {isAr ? `+${nf(donePersonal - effectiveTarget)} زيادة` : `+${nf(donePersonal - effectiveTarget)} en plus`}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className={`shrink-0 px-3 py-1 rounded-full text-xs font-semibold ${badge.cls}`}>{badge.label}</span>
                  </div>
                  <div className="h-3 rounded-full bg-[var(--bg-surface)] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${pct}%`, backgroundColor: completed ? 'var(--status-ok)' : 'var(--accent-gold)' }}
                    />
                  </div>
                </button>
              );
  };

  // Créneau en cours (aujourd'hui) : la dernière prière passée. Il est affiché en premier.
  const nowSlot = useMemo(() => {
    if (selectedDate !== fesToday) return null;
    const now = fesTime;
    let cur: TimeSlot | null = null;
    for (const sl of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as TimeSlot[]) {
      const tm = (prayerTimes as unknown as Record<string, string>)[sl];
      if (tm && now >= tm) cur = sl;
    }
    // Avant la première prière du jour : « Avant Fajr » est en cours dès 3 h avant Fajr.
    if (cur === null && prayerTimes.fajr && now >= minusMinutes(prayerTimes.fajr, PREFAJR_MINUTES)) cur = 'prefajr';
    return cur;
  }, [selectedDate, fesToday, fesTime, prayerTimes]);
  // Ordre d'affichage : Maintenant → Dans la journée → En retard → Plus tard → créneaux entièrement faits.
  const slotPhase = useCallback((slot: TimeSlot): 'now' | 'free' | 'late' | 'later' => {
    if (slot === 'anytime') return 'free';
    if (slot === nowSlot) return 'now';
    if (selectedDate < fesToday) return 'late';
    if (selectedDate > fesToday) return 'later';
    const cur = nowSlot ? PRAYER_IDX[nowSlot] : 0;
    return (PRAYER_IDX[slot] ?? 9) < cur ? 'late' : 'later';
  }, [nowSlot, selectedDate, fesToday]); // eslint-disable-line react-hooks/exhaustive-deps
  const orderedSlots = useMemo(() => {
    const rank = { now: 0, free: 1, late: 2, later: 3 } as const;
    const allDone = (g: { items: CardView[] }) => g.items.every((c) => c.remaining === 0);
    return [...groupedBySlot].sort((a, b) =>
      (allDone(a) ? 1 : 0) - (allDone(b) ? 1 : 0) ||
      rank[slotPhase(a.slot)] - rank[slotPhase(b.slot)] ||
      SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot));
  }, [groupedBySlot, slotPhase]);
  // Cible du guide : la première carte encore à faire.
  const tourKey = (orderedSlots.flatMap((g) => g.items).find((c) => c.remaining > 0) ?? orderedSlots[0]?.items[0])?.key;

  // Créneaux dépliés/repliés : par défaut, seul le créneau en cours, « libre dans la journée »
  // et les créneaux en retard (avec quelque chose à faire) sont dépliés. Le reste est replié.
  // Une fois affichés, l'utilisateur peut plier/déplier librement sans que ça se réinitialise.
  const [openSlots, setOpenSlots] = useState<Set<TimeSlot>>(new Set());
  const lastInitDateRef = React.useRef<string | null>(null);
  useEffect(() => {
    if (groupedBySlot.length === 0) return;
    if (lastInitDateRef.current === selectedDate) return;
    lastInitDateRef.current = selectedDate;
    const initial = new Set<TimeSlot>();
    for (const { slot, items } of groupedBySlot) {
      const phase = slotPhase(slot);
      const hasPending = items.some((c) => c.remaining > 0);
      if (phase === 'now' || phase === 'free' || (phase === 'late' && hasPending)) initial.add(slot);
    }
    setOpenSlots(initial);
  }, [selectedDate, groupedBySlot, slotPhase]);

  // Si un créneau passe « en retard » pendant que la page reste ouverte (la prière suivante
  // commence), on le déplie en plus — sans jamais replier ce que la personne a déjà plié/déplié.
  const prevNowSlotRef = React.useRef(nowSlot);
  useEffect(() => {
    if (prevNowSlotRef.current === nowSlot) return;
    prevNowSlotRef.current = nowSlot;
    setOpenSlots((prev) => {
      const next = new Set(prev);
      for (const { slot, items } of groupedBySlot) {
        const phase = slotPhase(slot);
        const hasPending = items.some((c) => c.remaining > 0);
        if (phase === 'now' || (phase === 'late' && hasPending)) next.add(slot);
      }
      return next;
    });
  }, [nowSlot, groupedBySlot, slotPhase]);

  const toggleSlotOpen = useCallback((slot: TimeSlot) => {
    setOpenSlots((prev) => {
      const next = new Set(prev);
      if (next.has(slot)) next.delete(slot); else next.add(slot);
      return next;
    });
  }, []);

  // Tant que le profil n'est pas lu, rien n'est affiché avec des dates ou un voyage par défaut.
  if (profile === undefined) {
    return <div role="status" className="py-16 text-center text-base text-[var(--text-secondary)]">{isAr ? 'جارٍ التحميل…' : 'Chargement…'}</div>;
  }

  return (
    <div className="space-y-5 pb-6">
      {saveError && (
        <div role="alert" className="rounded-2xl border-[1.5px] border-[var(--status-late)] bg-[var(--bg-elevated)] p-4 text-[15px] font-semibold flex items-start gap-3">
          <span className="flex-1">{saveError}</span>
          <button type="button" onClick={() => setSaveError(null)} aria-label="Fermer" className="h-9 w-9 shrink-0 rounded-full border border-[var(--border-subtle)]">×</button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <section data-tour="progress" className="rounded-[20px] bg-[var(--hero-bg)] text-[var(--hero-text)] p-4 flex flex-col justify-between gap-2 min-h-[116px]">
          <div className="text-sm font-semibold text-[var(--hero-accent)]">
            {isAr ? 'تقدمي' : 'Ma progression'}
          </div>
          <div className="text-4xl font-semibold tabular-nums leading-none">
            {heroPct}
            {isAr ? '٪' : ' %'}
          </div>
          <div>
            {totals.target > 0 && heroPct >= 60 && totals.done < totals.target && (
              <div className="text-sm font-semibold text-[var(--hero-accent)] mb-0.5">
                {isAr ? `بقي ${nf(totals.target - totals.done)} لإتمام يومك` : `Plus que ${nf(totals.target - totals.done)} pour finir la journée`}
              </div>
            )}
            <div className="text-sm tabular-nums mb-1.5">
              {totals.count > 0
                ? isAr
                  ? `${totals.completed} من ${totals.count} مكتمل`
                  : `${totals.completed} sur ${totals.count} terminé${totals.completed > 1 ? 's' : ''}`
                : isAr
                ? 'لا أهداف'
                : 'Aucun objectif'}
            </div>
            <div className="h-2.5 rounded-full bg-white/15 overflow-hidden">
              <div className="h-full rounded-full bg-[var(--hero-accent)] transition-all duration-300" style={{ width: `${heroPct}%` }} />
            </div>
          </div>
        </section>
        <Link
          data-tour="infos"
          href="/informations"
          className="relative rounded-[20px] border-2 border-[var(--accent-gold)] bg-[var(--bg-elevated)] p-4 flex flex-col justify-between gap-2 min-h-[116px]"
        >
          {infosBadge > 0 && (
            <span className="absolute top-2.5 end-2.5 min-w-5 h-5 px-1 rounded-full bg-[var(--status-late)] text-white text-[11px] font-bold flex items-center justify-center tabular-nums">
              {infosBadge}
            </span>
          )}
          <span className="text-sm font-semibold text-[var(--accent-gold-text)]">
            {isAr ? 'معلومات' : 'Informations'}
          </span>
          <span className="flex flex-col gap-1.5">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--accent-primary)" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" /><path d="M12 11v6" /><circle cx="12" cy="7.6" r=".6" fill="currentColor" />
            </svg>
            <span className="text-[15px] font-bold leading-tight">
              {isAr ? 'أدعية، البرنامج، الإقامة' : 'Invocations, programme, hébergement'}
            </span>
          </span>
          <span className="text-xs text-[var(--text-secondary)]">{isAr ? 'المس للفتح' : 'Touchez pour ouvrir'}</span>
        </Link>
      </div>

      {(lateToday > 0 || lateDaysBefore.length > 0) && (
        <button
          type="button"
          onClick={() => { const d = lateDaysBefore[0] ?? fesToday; setPickedDate(d); }}
          className="w-full min-h-14 rounded-2xl bg-[var(--status-late-soft)] border-[1.5px] border-[var(--status-late)] px-4 py-2.5 flex items-center gap-3 text-start"
        >
          <TriangleAlert size={24} className="text-[var(--status-late)] shrink-0" aria-hidden="true" />
          <span className="flex-1 text-[15px] leading-snug">
            <span className="block font-bold text-[var(--status-late)]">{isAr ? 'لديك تأخير' : 'Vous avez du retard'}</span>
            <span className="block text-sm">
              {[
                lateToday > 0 ? (isAr ? `${lateToday} اليوم` : `${lateToday} créneau${lateToday > 1 ? 'x' : ''} aujourd’hui`) : null,
                lateDaysBefore.length > 0 ? (isAr ? `${lateDaysBefore.length} يوم سابق` : `${lateDaysBefore.length} jour${lateDaysBefore.length > 1 ? 's' : ''} précédent${lateDaysBefore.length > 1 ? 's' : ''}`) : null,
              ].filter(Boolean).join(' · ')}
            </span>
          </span>
          <span className="text-sm font-semibold text-[var(--status-late)] whitespace-nowrap">{isAr ? 'عرض' : 'Voir'} ›</span>
        </button>
      )}

      <Link
        data-tour="notifs"
        href="/notifications"
        className="min-h-14 rounded-2xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 flex items-center gap-3"
      >
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="var(--accent-gold-text)" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15L6 17z" /><path d="M10 21a2 2 0 0 0 4 0" />
        </svg>
        <span className="flex-1 text-base font-semibold leading-snug truncate">
          {lastNotif ? (isAr ? lastNotif.ar : lastNotif.fr) : isAr ? 'التنبيهات' : 'Mes notifications'}
        </span>
        {notifBadge > 0 && <span className="min-w-6 h-6 px-1.5 rounded-full bg-[var(--status-late)] text-white text-xs font-bold flex items-center justify-center tabular-nums">{notifBadge}</span>}
        <span aria-hidden="true" className="text-[var(--text-secondary)]">›</span>
      </Link>

      <div data-tour="days" className="flex gap-2 overflow-x-auto pt-1.5 pe-1.5 pb-1 no-scrollbar">
        {stayDates.map((d, idx) => {
          const active = d === selectedDate;
          return (
            <button
              key={d}
              type="button"
              onClick={() => setPickedDate(d)}
              aria-pressed={active}
              className={`relative shrink-0 h-14 px-4 rounded-xl border-[1.5px] text-xs font-semibold tabular-nums transition-colors ${
                active
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--text-on-accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
              }`}
            >
              {lateByDay.has(d) && <span aria-label={isAr ? 'متأخر' : 'en retard'} className="absolute -top-1 -end-1 h-3.5 w-3.5 rounded-full bg-[var(--status-late)] ring-2 ring-[var(--bg-canvas)]" />}
              <div>{isAr ? `اليوم ${idx + 1}` : `Jour ${idx + 1}`}</div>
              <div className="opacity-80">{d.slice(5)}</div>
            </button>
          );
        })}
      </div>

      <section aria-label={isAr ? 'مواقيت الصلاة' : 'Horaires de prière'} className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5">
        <div className="text-xs font-semibold text-[var(--accent-gold-text)] mb-1">{isAr ? 'مواقيت الصلاة • فاس' : 'Horaires de prière • Fès'}</div>
        <div className="flex justify-between gap-1 text-center tabular-nums">
          {([
            ['fajr', isAr ? 'الفجر' : 'Fajr', prayerTimes.fajr],
            ['dhuhr', isAr ? 'الظهر' : 'Dhuhr', prayerTimes.dhuhr],
            ['asr', isAr ? 'العصر' : 'Asr', prayerTimes.asr],
            ['maghrib', isAr ? 'المغرب' : 'Maghrib', prayerTimes.maghrib],
            ['isha', isAr ? 'العشاء' : 'Isha', prayerTimes.isha],
          ] as const).map(([k, label, time]) => (
            <div key={k} className={`flex-1 rounded-lg py-1 ${nowSlot === k ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)]' : ''}`}>
              <div className="text-[11px] opacity-80">{label}</div>
              <div className="text-sm font-bold">{time}</div>
            </div>
          ))}
        </div>
      </section>


      {groupedBySlot.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 text-center text-base text-[var(--text-secondary)]">
          {isAr ? 'لا توجد أذكار مبرمجة لهذا اليوم بعد.' : 'Aucun objectif de zikr configuré pour cette journée.'}
        </div>
      ) : (
        orderedSlots.map(({ slot, items }) => {
          const pending = items.filter((c) => c.remaining > 0);
          const done = items.filter((c) => c.remaining === 0);
          const isNow = slot === nowSlot;
          const isOpen = openSlots.has(slot);
          return (
            <section key={slot} className="space-y-3">
              <button
                type="button"
                onClick={() => toggleSlotOpen(slot)}
                aria-expanded={isOpen}
                className="w-full text-sm font-semibold text-[var(--text-secondary)] px-1 py-1 flex items-center gap-2"
              >
                {isNow && <span className="px-2 py-0.5 rounded-full bg-[var(--accent-primary)] text-[var(--text-on-accent)] text-xs">{isAr ? 'الآن' : 'Maintenant'}</span>}
                {!isNow && pending.length > 0 && slotPhase(slot) === 'late' && <span className="px-2 py-0.5 rounded-full bg-[var(--status-late-soft)] text-[var(--status-late)] text-xs">{isAr ? 'متأخر' : 'En retard'}</span>}
                {!isNow && pending.length > 0 && slotPhase(slot) === 'later' && selectedDate === fesToday && <span className="px-2 py-0.5 rounded-full bg-[var(--bg-surface)] text-xs">{isAr ? 'لاحقًا' : 'Plus tard'}</span>}
                <span className="flex-1 text-left">{t.slots[slot]}</span>
                <span className="text-xs font-normal text-[var(--text-secondary)]">
                  {isAr ? (isOpen ? 'اضغط للطي' : 'اضغط للعرض') : (isOpen ? 'Appuyer pour plier' : 'Appuyer pour déplier')}
                </span>
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`}><path d="M6 9l6 6 6-6" /></svg>
              </button>
              {isOpen && (
                <>
                  {pending.map((card) => renderCard(card))}
                  {done.length > 0 && (
                    <details className="group rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                      <summary className="list-none cursor-pointer min-h-12 px-4 flex items-center gap-2 text-sm font-semibold text-[var(--status-ok)] [&::-webkit-details-marker]:hidden">
                        <Check size={18} aria-hidden="true" />
                        <span className="flex-1">{isAr ? `${done.length} مكتمل` : `${done.length} terminé${done.length > 1 ? 's' : ''}${pending.length === 0 ? ' · tout est fait' : ''}`}</span>
                        <span aria-hidden="true" className="text-[var(--text-secondary)] transition-transform group-open:rotate-90">›</span>
                      </summary>
                      <div className="p-2 pt-0 space-y-2">{done.map((card) => renderCard(card))}</div>
                    </details>
                  )}
                </>
              )}
            </section>
          );
        })
      )}

      <MapCard ziyaraId={profile?.ziyaraId} isAr={isAr} />

      {todayEntries.length > 0 && (
        <section className="space-y-2 pt-2">
          <h2 className="text-sm font-semibold text-[var(--text-secondary)] px-1">
            {isAr ? 'سجل اليوم' : 'Historique des saisies du jour'}
          </h2>
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] divide-y divide-[var(--border-subtle)]">
            {todayEntries.map((entry) => {
              const z = zikrDefs.find((d) => d.id === entry.zikrId);
              const isCancelled = entry.status === 'cancelled';
              return (
                <div
                  key={entry.clientMutationId}
                  className="p-3.5 flex items-center justify-between gap-3"
                >
                  <div className={isCancelled ? 'opacity-50 line-through' : ''}>
                    <div className="text-sm font-semibold">
                      {z ? (isAr ? (z.nameAr || z.nameFr) : z.nameFr) : 'Zikr'} —{' '}
                      <span className="tabular-nums font-bold">
                        +{entry.quantity.toLocaleString()}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                      {new Date(entry.createdAtClient).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      {!entry.synced && ` • ${isAr ? 'محلي' : 'En attente de sync'}`}
                      {isCancelled && ` • ${isAr ? 'ملغى' : 'Annulée'}`}
                    </div>
                  </div>
                  {!isCancelled && (
                    <button
                      type="button"
                      onClick={() => handleCancelEntry(entry.clientMutationId)}
                      className="h-10 px-3 rounded-xl border border-[var(--status-late)] text-[var(--status-late)] text-xs font-semibold"
                    >
                      {isAr ? 'إلغاء' : 'Annuler'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {activeCard && (
        <CounterSheet
          zikr={activeCard.zikr}
          target={activeCard.effectiveTarget}
          done={activeCard.donePersonal}
          arSize={arSize}
          submitting={submitting}
          onClose={() => setActiveCard(null)}
          onSave={handleSave}
        />
      )}
      <Celebrate c={celebrate} isAr={isAr} onClose={closeCelebrate} />
    </div>
  );
}
