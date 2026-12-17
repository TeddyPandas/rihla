'use client';

// Zikr & Objectifs — refonte :
//  • Liste des zikr en cartes (résumé en une phrase + actions).
//  • Assistant d'attribution en 4 étapes : 1. Créer (facultatif) · 2. Quoi · 3. Comment · 4. Qui, puis un résumé avant de valider.
//  • Historique : annuler une attribution, ajouter des participants.
// Les objectifs sont créés par les MÊMES fonctions qu'avant (update_zikr + assign_per_person / distribute_zikr) :
// le calcul côté membre ne change pas.

import { confirmSheet, promptSheet } from '@/components/ui/sheet-dialog';
import { NameSearch, nameMatch } from '@/components/admin/name-search';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { getManagedZiyara } from '@/lib/ziyara/current';
import { useAppShell } from '@/components/providers/app-shell-provider';
import type { TimeSlot } from '@/lib/offline/db';
import { listDays, previewDistribution } from '@/lib/distribution';
import { SlotPlanEditor, type SlotPlan } from '@/components/admin/slot-plan-editor';
import { kickPushDispatch } from '@/lib/push/kick';
import { fetchAll } from '@/lib/supabase/fetch-all';

interface ZikrDefRow {
  id: string; ziyara_id: string; name_fr: string; name_ar: string | null; arabic_text: string | null;
  scope: 'daily' | 'stay'; default_slot: TimeSlot; sort_order: number;
  distribution_mode: 'split' | 'per_person' | null; slot_plan: SlotPlan | null; carry_over: boolean | null;
  total_target: number | null; is_private: boolean | null;
}
interface AssignmentRow {
  id: string; zikr_id: string; kind: 'split' | 'per_person'; mode: 'daily' | 'stay' | 'day'; target_date: string | null;
  total: number; per_person: number | null; participants: number; cycles: number; surplus: number; member_ids: string[]; created_at: string;
}
interface SurplusRow { zikr_id: string; member_id: string; full_name: string | null; target: number; done: number; surplus: number }
interface MemberOption { id: string; full_name: string | null; phone_e164: string }

type Kind = 'per_person' | 'split';
type Period = 'daily' | 'stay' | 'day';

const PRAYERS: TimeSlot[] = ['prefajr', 'fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
const sec = 'rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5';
const inp = 'w-full h-12 px-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm';
const inpArea = 'w-full min-h-[96px] px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm';
const lbl = 'block text-xs font-semibold text-[var(--text-secondary)] mb-1';
const btn = 'h-10 px-4 rounded-xl border-[1.5px] border-[var(--border-subtle)] text-sm font-semibold';
const btnPrimary = 'h-12 px-6 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold text-sm disabled:opacity-50';

/** Choix sous forme de grandes cases (une seule réponse). */
function Choice<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { v: T; title: string; sub?: string }[] }) {
  return (
    <div className="grid gap-2">
      {options.map((o) => (
        <button key={o.v} type="button" onClick={() => onChange(o.v)} aria-pressed={value === o.v}
          className={`text-start rounded-xl border-[1.5px] px-4 py-3 ${value === o.v ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-soft)]' : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]'}`}>
          <div className="font-semibold text-sm">{o.title}</div>
          {o.sub && <div className="text-xs text-[var(--text-secondary)] mt-0.5">{o.sub}</div>}
        </button>
      ))}
    </div>
  );
}

export default function CheikhZikrConfigPage() {
  const { lang, t } = useAppShell();
  const isAr = lang === 'ar';
  const nf = (n: number) => n.toLocaleString(isAr ? 'ar-u-nu-latn' : 'fr-FR');
  const zName = (z?: ZikrDefRow | null) => (z ? (isAr ? (z.name_ar || z.name_fr) : z.name_fr) : '');

  const [ziyara, setZiyara] = useState<{ id: string; start_date: string; end_date: string } | null>(null);
  const [zikrs, setZikrs] = useState<ZikrDefRow[]>([]);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [surplus, setSurplus] = useState<SurplusRow[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [withLines, setWithLines] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Liste : renommage, surplus, historique
  const [renameId, setRenameId] = useState<string | null>(null);
  const [rnFr, setRnFr] = useState(''); const [rnAr, setRnAr] = useState(''); const [rnText, setRnText] = useState(''); const [rnPrivate, setRnPrivate] = useState(false);
  const [openSurplus, setOpenSurplus] = useState<string | null>(null);
  const [moreFor, setMoreFor] = useState<string | null>(null);
  const [histZikr, setHistZikr] = useState<string>('');
  const [showNames, setShowNames] = useState<string | null>(null);
  const [addFor, setAddFor] = useState<string | null>(null);
  const [addSel, setAddSel] = useState<Set<string>>(new Set());
  const [removeFor, setRemoveFor] = useState<string | null>(null);

  // Assistant : 1 Créer · 2 Quoi · 3 Comment · 4 Qui · 5 Résumé
  const [wiz, setWiz] = useState<number>(0); // 0 = fermé
  const [nFr, setNFr] = useState(''); const [nAr, setNAr] = useState(''); const [nText, setNText] = useState(''); const [nPrivate, setNPrivate] = useState(false);
  const [zikrId, setZikrId] = useState('');
  const [kind, setKind] = useState<Kind>('per_person');
  const [period, setPeriod] = useState<Period>('daily');
  const [day, setDay] = useState('');
  const [fromDay, setFromDay] = useState(''); // « chaque jour » : date de début (vide = dès le début du séjour)
  const [withPrayers, setWithPrayers] = useState<'no' | 'yes'>('no');
  const [plan, setPlan] = useState<SlotPlan>([]);           // chacun : nombre exact par prière
  const [splitPrayers, setSplitPrayers] = useState<TimeSlot[]>([]); // réparti : prières en parts égales
  const [slot, setSlot] = useState<TimeSlot>('anytime');
  const [qty, setQty] = useState('');
  const [perDayTotal, setPerDayTotal] = useState(false); // réparti + chaque jour : montant saisi = montant par jour (pas le total du séjour)
  const [carry, setCarry] = useState(true);
  const [who, setWho] = useState<Set<string>>(new Set());
  const [mq, setMq] = useState('');
  const [busy, setBusy] = useState(false);

  const loadData = useCallback(async () => {
    const supabase = createClient();
    const zData = await getManagedZiyara(supabase);
    if (!zData) return;
    setZiyara(zData);
    setDay((p) => p || zData.start_date);
    const [defsRes, memRes, asgRes, linesRes, sp] = await Promise.all([
      supabase.from('zikr_definitions').select('*').eq('ziyara_id', zData.id).order('sort_order'),
      supabase.from('group_members').select('id, full_name, phone_e164').eq('ziyara_id', zData.id).order('created_at'),
      supabase.from('goal_assignments').select('*').eq('ziyara_id', zData.id).order('created_at', { ascending: false }),
      // Lecture par pages : une attribution peut compter des centaines de lignes (personnes × jours).
      fetchAll((a, b) => supabase.from('goal_assignment_lines').select('id, assignment_id').eq('ziyara_id', zData.id).order('id').range(a, b)),
      supabase.rpc('zikr_surplus', { p_ziyara_id: zData.id }),
    ]);
    if (defsRes.data) setZikrs(defsRes.data as ZikrDefRow[]);
    if (memRes.data) setMembers(memRes.data);
    if (asgRes.data) setAssignments(asgRes.data as AssignmentRow[]);
    setWithLines(new Set((linesRes.data ?? []).map((l) => l.assignment_id as string)));
    setSurplus(((sp.data ?? []) as SurplusRow[]).map((r) => ({ ...r, target: Number(r.target), done: Number(r.done), surplus: Number(r.surplus) })));
  }, []);

  useEffect(() => { void loadData(); }, [loadData]);

  const days = useMemo(() => (ziyara ? listDays(ziyara.start_date, ziyara.end_date) : []), [ziyara]);
  const runDays = useMemo(() => (fromDay ? days.filter((d) => d >= fromDay) : days), [days, fromDay]);
  const memberName = (id: string) => { const m = members.find((x) => x.id === id); return m?.full_name || m?.phone_e164 || '?'; };
  const fmtDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(isAr ? 'ar-u-nu-latn' : 'fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const slotLabel = (s: TimeSlot) => t.slots[s];

  // ——— Phrases en langage simple ———
  function asgSentence(a: AssignmentRow): string {
    const when = a.mode === 'daily' ? (isAr ? 'كل يوم' : 'chaque jour')
      : a.mode === 'day' ? (isAr ? `يوم ${a.target_date}` : `le ${a.target_date ? fmtDate(a.target_date) : '?'}`)
      : (isAr ? 'لكامل الزيارة' : 'sur tout le séjour');
    if (a.kind === 'per_person') {
      return isAr ? `${nf(a.per_person ?? 0)} لكل شخص ${when} · ${a.participants} أشخاص · المجموع ${nf(a.total)}`
        : `${nf(a.per_person ?? 0)} par personne ${when} · ${a.participants} personne(s) · total ${nf(a.total)}`;
    }
    return isAr ? `إجمالي ${nf(a.total)} مقسَّم ${when} بين ${a.participants} أشخاص${a.surplus > 0 ? ` · الباقي لك ${nf(a.surplus)}` : ''}`
      : `Total ${nf(a.total)} réparti ${when} entre ${a.participants} personne(s)${a.surplus > 0 ? ` · reste pour vous ${nf(a.surplus)}` : ''}`;
  }
  function planSentence(z: ZikrDefRow): string | null {
    if (!z.slot_plan?.length) return null;
    const names = z.slot_plan.map((p) => slotLabel(p.slot).replace(/^Après /, '')).join(', ');
    if (!isEqualPlan(z)) {
      return isAr ? `بعد: ${z.slot_plan.map((p) => `${slotLabel(p.slot)} ${nf(p.qty)}`).join('، ')}` : `Après ${z.slot_plan.map((p) => `${slotLabel(p.slot).replace(/^Après /, '')} ${nf(p.qty)}`).join(', ')}`;
    }
    return isAr ? `بعد الصلوات: ${names}` : `Après ${names} (parts égales)`;
  }

  // ——— Renommer (nom, formule, privé) : le reste des réglages est conservé ———
  function startRename(z: ZikrDefRow) {
    setRenameId(z.id); setRnFr(z.name_fr); setRnAr(z.name_ar ?? ''); setRnText(z.arabic_text ?? ''); setRnPrivate(z.is_private ?? false);
  }
  async function saveRename(z: ZikrDefRow) {
    const supabase = createClient();
    const { error } = await supabase.rpc('update_zikr', {
      p_zikr_id: z.id, p_name_fr: rnFr.trim(), p_name_ar: rnAr.trim() || null, p_arabic_text: rnText.trim() || null,
      p_default_slot: z.default_slot, p_slot_plan: z.slot_plan?.length ? z.slot_plan : null, p_carry_over: z.carry_over,
    });
    if (error) return setMsg({ ok: false, text: error.message });
    const { error: e2 } = await supabase.from('zikr_definitions').update({ is_private: rnPrivate }).eq('id', z.id);
    if (e2) return setMsg({ ok: false, text: e2.message });
    setRenameId(null);
    setMsg({ ok: true, text: isAr ? 'تم الحفظ.' : 'Zikr modifié.' });
    await loadData();
  }

  async function handleClear(z: ZikrDefRow) {
    const ok = await confirmSheet(isAr
      ? `حذف كل أهداف «${z.name_ar}» وإعادة توزيعاتها؟ تبقى التسجيلات.`
      : `Remettre « ${z.name_fr} » à zéro ? Les objectifs et redistributions sont supprimés, les saisies déjà faites sont conservées.`);
    if (!ok) return;
    const { error } = await createClient().rpc('clear_zikr_goals', { p_zikr_id: z.id });
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: isAr ? 'تمت إعادة التعيين.' : 'Objectifs remis à zéro. Vous pouvez les attribuer à nouveau.' });
    await loadData();
  }

  // Supprimer un zikr : efface aussi ses objectifs, redistributions, Réserve et TOUTES les saisies des membres.
  // S'il y a déjà des saisies, il faut retaper le nom du zikr pour confirmer.
  async function handleDelete(z: ZikrDefRow) {
    const supabase = createClient();
    const { count } = await supabase.from('zikr_entries').select('id', { count: 'exact', head: true }).eq('zikr_id', z.id).eq('status', 'active');
    const n = count ?? 0;
    const name = zName(z);
    if (n === 0) {
      const ok = await confirmSheet(
        isAr ? `حذف «${name}» نهائيًا؟ تُحذف أهدافه وإعادة توزيعاته. لا توجد تسجيلات بعد.` : `Supprimer « ${name} » définitivement ? Ses objectifs et redistributions seront effacés. Aucune récitation n'a encore été enregistrée.`,
        { confirmLabel: isAr ? 'حذف' : 'Supprimer', danger: true }
      );
      if (!ok) return;
    } else {
      const typed = await promptSheet(
        isAr
          ? `تنبيه: ${nf(n)} تسجيل(ات) للأعضاء على «${name}» ستُحذف نهائيًا ولا يمكن استرجاعها. للتأكيد، اكتب اسم الذكر بالضبط: ${name}`
          : `Attention : ${nf(n)} récitation(s) enregistrée(s) par les membres sur « ${name} » seront effacées définitivement, sans retour possible. Pour confirmer, retapez exactement le nom du zikr : ${name}`,
        ''
      );
      if (typed === null) return;
      if (typed.trim() !== name.trim()) {
        setMsg({ ok: false, text: isAr ? 'الاسم غير مطابق: لم يُحذف شيء.' : 'Le nom ne correspond pas : rien n’a été supprimé.' });
        return;
      }
    }
    const { error } = await supabase.from('zikr_definitions').delete().eq('id', z.id);
    if (error) return setMsg({ ok: false, text: error.message });
    if (renameId === z.id) setRenameId(null);
    if (zikrId === z.id) setZikrId('');
    setMsg({ ok: true, text: isAr ? `تم حذف «${name}».` : `« ${name} » a été supprimé. Les téléphones des membres se mettront à jour à leur prochaine synchronisation.` });
    await loadData();
  }

  // ——— Historique : annuler, ajouter des participants ———
  async function cancelAssignment(a: AssignmentRow) {
    const z = zikrs.find((x) => x.id === a.zikr_id);
    const ok = await confirmSheet(
      isAr ? `إلغاء هذا التعيين لـ«${zName(z)}»؟ تُسحب الكميات التي أضافها فقط، وتبقى التسجيلات.` : `Annuler cette attribution de « ${zName(z)} » ? Seules les quantités qu'elle avait ajoutées sont retirées ; les récitations déjà faites sont conservées.`,
      { confirmLabel: isAr ? 'إلغاء التعيين' : 'Annuler l’attribution', danger: true }
    );
    if (!ok) return;
    const { error } = await createClient().rpc('cancel_assignment', { p_assignment_id: a.id });
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: isAr ? 'تم إلغاء التعيين.' : 'Attribution annulée.' });
    await loadData();
  }
  async function addParticipants(a: AssignmentRow) {
    if (addSel.size === 0) return;
    const { error } = await createClient().rpc('add_assignment_participants', { p_assignment_id: a.id, p_member_ids: Array.from(addSel) });
    if (error) return setMsg({ ok: false, text: error.message });
    setMsg({ ok: true, text: isAr ? `أُضيف ${addSel.size} مشارك(ين) بنفس الإعدادات.` : `${addSel.size} participant(s) ajouté(s), avec les mêmes réglages.` });
    setAddFor(null); setAddSel(new Set());
    if (ziyara) kickPushDispatch(ziyara.id);
    await loadData();
  }
  async function removeParticipant(a: AssignmentRow, memberId: string) {
    const z = zikrs.find((x) => x.id === a.zikr_id);
    const name = memberName(memberId);
    const warn = a.kind === 'split'
      ? (isAr ? `سيُعاد توزيع المجموع على باقي المشاركين.` : `Le total sera recalculé et partagé entre les participants restants.`)
      : (isAr ? `سيُحذف فقط ما يخصه.` : `Seule sa part est retirée ; les autres ne changent pas.`);
    const ok = await confirmSheet(
      isAr ? `إخراج ${name} من تعيين «${zName(z)}»؟ ${warn}` : `Retirer ${name} de cette attribution de « ${zName(z)} » ? ${warn}`,
      { confirmLabel: isAr ? 'إخراج' : 'Retirer', danger: true }
    );
    if (!ok) return;
    const { error } = await createClient().rpc('remove_assignment_participant', { p_assignment_id: a.id, p_member_id: memberId });
    if (error) return setMsg({ ok: false, text: error.message });
    setMsg({ ok: true, text: isAr ? `تم إخراج ${name}.` : `${name} retiré(e) de l'attribution.` });
    setRemoveFor(null);
    if (ziyara) kickPushDispatch(ziyara.id);
    await loadData();
  }

  // ——— Assistant ———
  const chosen = zikrs.find((z) => z.id === zikrId) ?? null;
  const prayerMode = period !== 'stay' && withPrayers === 'yes';
  const planDaily = plan.reduce((a, p) => a + p.qty, 0);
  const qtyNum = kind === 'per_person' && prayerMode ? planDaily : parseInt(qty, 10);
  const effPlan: SlotPlan | null = !prayerMode ? null
    : kind === 'per_person' ? (plan.length ? plan : null)
    : (splitPrayers.length ? PRAYERS.filter((p) => splitPrayers.includes(p)).map((p) => ({ slot: p, qty: 1 })) : null);
  const nWho = who.size;
  const cycles = period === 'daily' ? runDays.length : 1;
  // Si « réparti » + « chaque jour » + l'option « ce montant chaque jour » est cochée : le montant saisi est le
  // montant À PARTAGER CHAQUE JOUR (répété), pas le total du séjour. distribute_zikr (et son aperçu) attendent
  // toujours un total pour tout le séjour, donc on le calcule ici : total = montant/jour × nombre de jours.
  const splitTotal = kind === 'split' && period === 'daily' && perDayTotal ? qtyNum * cycles : qtyNum;
  const preview = kind === 'split' && splitTotal > 0 && nWho > 0
    ? previewDistribution({ total: splitTotal, mode: period, days: runDays, day, participants: nWho })
    : null;

  // Plan « parts égales » (réparti) ou nombres exacts (chacun) ?
  const isEqualPlan = (z?: ZikrDefRow | null) => !!z?.slot_plan?.length && (z.distribution_mode === 'split' || z.slot_plan.every((p) => p.qty === 1));
  function loadZikrConfig(z: ZikrDefRow) {
    setKind(z.distribution_mode ?? 'per_person');
    setPeriod(z.scope === 'stay' ? 'stay' : 'daily');
    setWithPrayers(z.slot_plan?.length ? 'yes' : 'no');
    setPlan(z.slot_plan?.length && !isEqualPlan(z) ? z.slot_plan : []);
    setSplitPrayers(isEqualPlan(z) ? z.slot_plan!.map((p) => p.slot) : []);
    setSlot(z.slot_plan?.length ? 'anytime' : z.default_slot);
    setCarry(z.carry_over ?? true);
  }

  function openWizard(startAt: 1 | 3, z?: ZikrDefRow) {
    setMsg(null);
    setNFr(''); setNAr(''); setNText(''); setNPrivate(false);
    setZikrId(z?.id ?? '');
    if (z) loadZikrConfig(z);
    else { setKind('per_person'); setPeriod('daily'); setWithPrayers('no'); setPlan([]); setSplitPrayers([]); setSlot('anytime'); setCarry(true); }
    setQty(''); setFromDay(''); setPerDayTotal(false);
    setWho(new Set(members.map((m) => m.id))); setMq('');
    setWiz(startAt);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function closeWizard() { setWiz(0); }

  async function createZikr() {
    if (!ziyara || !nFr.trim()) return;
    setBusy(true);
    const { data, error } = await createClient().from('zikr_definitions').insert({
      ziyara_id: ziyara.id, name_fr: nFr.trim(), name_ar: nAr.trim() || null, arabic_text: nText.trim() || null,
      scope: 'daily', default_slot: 'anytime', sort_order: zikrs.length + 1, slot_plan: null, carry_over: true, is_private: nPrivate,
    }).select('id').single();
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message });
    await loadData();
    setZikrId(data.id as string);
    setWiz(2);
  }

  // Garde-fou : le réglage « prières » est propre au zikr entier. Une fois le zikr attribué, toute nouvelle
  // attribution doit garder le même réglage (mêmes prières, mêmes proportions, ou « dans la journée »),
  // sinon les quantités des attributions se mélangeraient (ex. 200 après la prière qui deviendraient 350).
  const ratioSig = (pl: SlotPlan | null | undefined) => {
    if (!pl?.length) return '';
    const sum = pl.reduce((a, p) => a + p.qty, 0) || 1;
    return pl.map((p) => `${p.slot}:${(p.qty / sum).toFixed(4)}`).sort().join('|');
  };
  const describePlan = (pl: SlotPlan | null | undefined) => {
    if (!pl?.length) return isAr ? '«خلال اليوم»' : '« dans la journée »';
    return isAr ? `«بعد ${pl.map((p) => slotLabel(p.slot)).join('، ')}»` : `« ${pl.map((p) => slotLabel(p.slot).toLowerCase()).join(', ')} »`;
  };
  const alreadyAssigned = !!chosen && (chosen.total_target ?? 0) > 0;
  const newPlanForZikr: SlotPlan | null = period !== 'stay' ? effPlan : null;
  const prayersIncomplete = prayerMode && !effPlan; // l'utilisateur n'a pas encore choisi ses prières
  const conflict = alreadyAssigned && !prayersIncomplete && ratioSig(newPlanForZikr) !== ratioSig(chosen!.slot_plan);
  function separateZikr() {
    if (!chosen) return;
    const suffixFr = newPlanForZikr ? ' – après prière' : ' – dans la journée';
    const suffixAr = newPlanForZikr ? ' – بعد الصلاة' : ' – خلال اليوم';
    setNFr(chosen.name_fr + suffixFr); setNAr(chosen.name_ar + suffixAr); setNText(chosen.arabic_text ?? ''); setNPrivate(chosen.is_private ?? false);
    setZikrId(''); setWiz(1);
  }

  const step3Valid = !conflict && !!chosen && qtyNum > 0 && (period !== 'day' || !!day) && (period !== 'daily' || runDays.length > 0)
    && (!prayerMode || (kind === 'per_person' ? plan.length > 0 : splitPrayers.length > 0));

  async function validate() {
    if (!ziyara || !chosen || !step3Valid || nWho === 0) return;
    setBusy(true); setMsg(null);
    const supabase = createClient();
    const fromParam = period === 'daily' && fromDay && days.length > 0 && fromDay > days[0] ? fromDay : null;
    const up = await supabase.rpc('update_zikr', {
      p_zikr_id: chosen.id, p_name_fr: chosen.name_fr, p_name_ar: chosen.name_ar, p_arabic_text: chosen.arabic_text,
      p_default_slot: prayerMode ? 'anytime' : slot,
      p_slot_plan: period !== 'stay' ? effPlan : null,
      p_carry_over: kind === 'per_person' ? false : carry,
    });
    if (up.error) { setBusy(false); return setMsg({ ok: false, text: up.error.message }); }
    const res = kind === 'per_person'
      ? await supabase.rpc('assign_per_person', {
          p_ziyara_id: ziyara.id, p_zikr_id: chosen.id, p_quantity: qtyNum, p_mode: period,
          p_day: period === 'day' ? day : null, p_member_ids: Array.from(who),
          p_slot_plan: period !== 'stay' ? effPlan : null, p_slot: prayerMode ? 'anytime' : slot, p_from: fromParam,
        })
      : await supabase.rpc('distribute_zikr', {
          p_ziyara_id: ziyara.id, p_zikr_id: chosen.id, p_total: splitTotal, p_mode: period,
          p_day: period === 'day' ? day : null, p_member_ids: Array.from(who), p_slot: prayerMode ? 'anytime' : slot, p_from: fromParam,
        });
    setBusy(false);
    if (res.error) return setMsg({ ok: false, text: res.error.message });
    kickPushDispatch(ziyara.id); // fait sonner les téléphones des personnes concernées
    setMsg({ ok: true, text: isAr ? `✔ تم التعيين: «${zName(chosen)}».` : `✔ Attribution enregistrée pour « ${zName(chosen)} ». Les membres concernés sont prévenus.` });
    setWiz(0);
    await loadData();
  }

  // Résumé en langage simple
  function summary(): string {
    if (!chosen) return '';
    const name = zName(chosen);
    const prayerTxt = prayerMode
      ? kind === 'per_person'
        ? (isAr ? ` (${plan.map((p) => `${nf(p.qty)} ${slotLabel(p.slot)}`).join('، ')})` : ` (${plan.map((p) => `${nf(p.qty)} ${slotLabel(p.slot).toLowerCase()}`).join(', ')})`)
        : (isAr ? `، مقسّم بالتساوي ${splitPrayers.map(slotLabel).join('، ')}` : `, en parts égales ${splitPrayers.map((s) => slotLabel(s).toLowerCase()).join(', ')}`)
      : (slot !== 'anytime' ? (isAr ? ` · ${slotLabel(slot)}` : ` · ${slotLabel(slot).toLowerCase()}`) : '');
    const when = period === 'daily'
      ? (isAr ? `كل يوم من ${fmtDate(runDays[0])} إلى ${fmtDate(runDays[runDays.length - 1])}` : `chaque jour, du ${fmtDate(runDays[0])} au ${fmtDate(runDays[runDays.length - 1])}`)
      : period === 'day' ? (isAr ? `يوم ${fmtDate(day)}` : `le ${fmtDate(day)}`)
      : (isAr ? 'مرة واحدة لكامل الزيارة' : 'une fois, sur tout le séjour');
    if (kind === 'per_person') {
      const total = qtyNum * nWho * cycles;
      return isAr
        ? `كل واحد من ${nWho} أشخاص سيؤدي ${nf(qtyNum)} «${name}»${prayerTxt}، ${when}. مجموع المجموعة: ${nf(total)}.`
        : `${nWho === 1 ? 'La personne choisie fera' : `Chacune des ${nWho} personnes fera`} ${nf(qtyNum)} « ${name} »${prayerTxt}, ${when}. Total du groupe : ${nf(total)}.`;
    }
    const dailyNote = (kind === 'split' && period === 'daily' && perDayTotal)
      ? (isAr ? ` (أي ${nf(qtyNum)} كل يوم × ${cycles} يومًا)` : ` (soit ${nf(qtyNum)} chaque jour, répété sur ${cycles} jours)`)
      : '';
    return isAr
      ? `يُقسَّم إجمالي ${nf(splitTotal)} «${name}»${dailyNote} بين ${nWho} أشخاص، ${when}${prayerTxt}. حصة كل واحد: ${nf(preview?.sharePerParticipant ?? 0)}${(preview?.surplusTotal ?? 0) > 0 ? ` · الباقي لك: ${nf(preview!.surplusTotal)}` : ''}.`
      : `Un total de ${nf(splitTotal)} « ${name} »${dailyNote} sera ${nWho === 1 ? 'confié à la personne choisie' : `réparti entre ${nWho} personnes`}, ${when}${prayerTxt}. Part de chacun : ${nf(preview?.sharePerParticipant ?? 0)}${(preview?.surplusTotal ?? 0) > 0 ? ` · reste pour vous : ${nf(preview!.surplusTotal)}` : ''}${period === 'daily' ? (carry ? '. Le non-fait sera reporté au lendemain' : '. Pas de report au lendemain') : ''}.`;
  }
  const warnings: string[] = [];
  if (chosen && (chosen.total_target ?? 0) > 0) {
    warnings.push(isAr ? `هذا الذكر لديه بالفعل ${nf(chosen.total_target ?? 0)} موزَّع: هذا التعيين يُضاف إليه ولا يستبدله.` : `Ce zikr a déjà ${nf(chosen.total_target ?? 0)} attribués : cette attribution s'AJOUTE, elle ne remplace pas.`);
  }
  if (chosen?.is_private) warnings.push(isAr ? 'ذكر خاص: لا يراه إلا المختارون.' : 'Zikr privé : seules les personnes choisies le verront.');

  const steps = [isAr ? 'إنشاء' : 'Créer', isAr ? 'ماذا' : 'Quoi', isAr ? 'كيف' : 'Comment', isAr ? 'من' : 'Qui', isAr ? 'ملخص' : 'Résumé'];

  return (
    <div className="space-y-6">
      {msg && (
        <div role="status" className={`p-3.5 rounded-xl text-sm font-semibold ${msg.ok ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'bg-[var(--status-late-soft)] text-[var(--status-late)]'}`}>{msg.text}</div>
      )}

      {/* ——— Assistant ——— */}
      {wiz > 0 && (
        <section className={sec} aria-label={isAr ? 'تعيين ذكر' : 'Attribuer un zikr'}>
          <div className="flex items-center justify-between gap-3 mb-4">
            <h2 className="text-xl font-bold text-[var(--accent-primary)]">{isAr ? 'تعيين ذكر' : 'Attribuer un zikr'}</h2>
            <button type="button" onClick={closeWizard} className="text-sm font-semibold text-[var(--text-secondary)]">{isAr ? 'إغلاق' : 'Fermer'}</button>
          </div>
          <ol className="flex flex-wrap gap-1.5 mb-5 text-xs font-semibold">
            {steps.map((s, i) => (
              <li key={s} className={`px-2.5 py-1 rounded-full ${wiz === i + 1 ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)]' : wiz > i + 1 ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'}`}>
                {i + 1}. {s}
              </li>
            ))}
          </ol>

          {wiz === 1 && (
            <div className="space-y-4">
              <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'أنشئ ذكرًا جديدًا، أو تجاوز هذه الخطوة لاستعمال ذكر موجود.' : 'Créez un nouveau zikr, ou passez cette étape pour utiliser un zikr existant.'}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div><label className={lbl}>Nom en français</label><input type="text" value={nFr} onChange={(e) => setNFr(e.target.value)} className={inp} /></div>
                <div><label className={lbl}>الاسم بالعربية</label><input type="text" dir="rtl" value={nAr} onChange={(e) => setNAr(e.target.value)} className={inp} /></div>
                <div className="sm:col-span-2"><label className={lbl}>{isAr ? 'الصيغة الكاملة (اختياري)' : 'Formule complète (optionnel)'}</label><textarea dir="auto" rows={3} value={nText} onChange={(e) => setNText(e.target.value)} className={`${inpArea} text-base`} /></div>
                <label className="sm:col-span-2 flex items-start gap-3 text-sm">
                  <input type="checkbox" className="h-5 w-5 mt-0.5 accent-[var(--accent-primary)]" checked={nPrivate} onChange={(e) => setNPrivate(e.target.checked)} />
                  <span>{isAr ? 'ذكر خاص: لا يراه إلا من تسنده إليهم' : 'Zikr privé : visible seulement par les personnes à qui vous l’attribuez'}</span>
                </label>
              </div>
              <div className="flex flex-wrap gap-3">
                <button type="button" disabled={busy || !nFr.trim()} onClick={() => void createZikr()} className={btnPrimary}>{isAr ? 'إنشاء ومتابعة' : 'Créer et continuer'}</button>
                <button type="button" onClick={() => setWiz(2)} className={`${btn} h-12`}>{isAr ? 'تجاوز: ذكر موجود' : 'Passer : zikr existant'}</button>
              </div>
            </div>
          )}

          {wiz === 2 && (
            <div className="space-y-4">
              <p className="text-sm font-semibold">{isAr ? 'أي ذكر تريد تعيينه؟' : 'Quel zikr voulez-vous attribuer ?'}</p>
              <div className="grid gap-2">
                {zikrs.map((z) => (
                  <button key={z.id} type="button" onClick={() => setZikrId(z.id)} aria-pressed={zikrId === z.id}
                    className={`text-start rounded-xl border-[1.5px] px-4 py-3 ${zikrId === z.id ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-soft)]' : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]'}`}>
                    <div className="font-semibold text-sm">{zName(z)}</div>
                    <div className="text-xs text-[var(--text-secondary)]">{(z.total_target ?? 0) > 0 ? (isAr ? `موزَّع: ${nf(z.total_target ?? 0)}` : `Déjà attribué : ${nf(z.total_target ?? 0)}`) : (isAr ? 'لم يُعيَّن بعد' : 'Pas encore attribué')}</div>
                  </button>
                ))}
                {zikrs.length === 0 && <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'لا أذكار: ارجع وأنشئ واحدًا.' : 'Aucun zikr : revenez à l’étape 1 pour en créer un.'}</p>}
              </div>
              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={() => setWiz(1)} className={`${btn} h-12`}>{isAr ? 'رجوع' : '‹ Retour'}</button>
                <button type="button" disabled={!zikrId} onClick={() => {
                  const z = zikrs.find((x) => x.id === zikrId);
                  if (z) loadZikrConfig(z); // reprendre la configuration actuelle du zikr
                  setWiz(3);
                }} className={btnPrimary}>{isAr ? 'التالي' : 'Suivant ›'}</button>
              </div>
            </div>
          )}

          {wiz === 3 && chosen && (
            <div className="space-y-5">
              <p className="text-sm"><b>{zName(chosen)}</b></p>
              <div>
                <p className={lbl}>{isAr ? 'كيف يُحسب؟' : 'Comment compter ?'}</p>
                <Choice value={kind} onChange={(v) => setKind(v)} options={[
                  { v: 'per_person', title: isAr ? 'كل واحد يؤدي نفس العدد' : 'Chacun fait le même nombre', sub: isAr ? 'مثال: 500 لكل شخص' : 'Exemple : 500 par personne' },
                  { v: 'split', title: isAr ? 'إجمالي للمجموعة يُقسَّم' : 'Un total pour le groupe, à répartir', sub: isAr ? 'مثال: 100 000 تُقسَّم على الجميع' : 'Exemple : 100 000 partagés entre tous' },
                ]} />
              </div>
              <div>
                <p className={lbl}>{isAr ? 'على أي مدة؟' : 'Sur quelle période ?'}</p>
                <Choice value={period} onChange={(v) => setPeriod(v)} options={[
                  { v: 'daily', title: isAr ? 'كل يوم من الزيارة' : 'Chaque jour du séjour' },
                  { v: 'stay', title: isAr ? 'مرة واحدة لكامل الزيارة' : 'Une fois, sur tout le séjour' },
                  { v: 'day', title: isAr ? 'يوم واحد فقط' : 'Un seul jour' },
                ]} />
                {period === 'daily' && (
                  <div className="mt-2"><label className={lbl}>{isAr ? 'ابتداءً من (اختياري)' : 'À partir du (optionnel)'}</label>
                    <input type="date" min={ziyara?.start_date} max={ziyara?.end_date} value={fromDay} onChange={(e) => setFromDay(e.target.value)} className={`${inp} tabular-nums`} />
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">{isAr ? 'إن تُرك فارغًا: من بداية الزيارة.' : 'Laissé vide : dès le premier jour du séjour.'}</p></div>
                )}
                {period === 'day' && (
                  <div className="mt-2"><label className={lbl}>{isAr ? 'التاريخ' : 'Jour'}</label>
                    <input type="date" min={ziyara?.start_date} max={ziyara?.end_date} value={day} onChange={(e) => setDay(e.target.value)} className={`${inp} tabular-nums`} /></div>
                )}
              </div>
              {period !== 'stay' && (
                <div>
                  <p className={lbl}>{isAr ? 'مرتبط بالصلوات؟' : 'Lié aux prières ?'}</p>
                  <Choice value={withPrayers} onChange={(v) => setWithPrayers(v)} options={[
                    { v: 'no', title: isAr ? 'لا، خلال اليوم' : 'Non, à faire dans la journée' },
                    { v: 'yes', title: isAr ? 'نعم، بعد صلوات معينة' : 'Oui, après certaines prières' },
                  ]} />
                </div>
              )}
              {prayerMode && kind === 'per_person' && (
                <SlotPlanEditor value={plan} onChange={setPlan} hint={isAr ? 'العدد الدقيق بعد كل صلاة، لكل شخص.' : 'Nombre exact à faire après chaque prière, par personne.'} />
              )}
              {prayerMode && kind === 'split' && (
                <div>
                  <p className={lbl}>{isAr ? 'بعد أي صلوات؟ (أجزاء متساوية)' : 'Après quelles prières ? (la part de chacun est divisée en parts égales)'}</p>
                  <div className="flex flex-wrap gap-2">
                    {PRAYERS.map((p) => {
                      const on = splitPrayers.includes(p);
                      return (
                        <button key={p} type="button" aria-pressed={on} onClick={() => setSplitPrayers((prev) => on ? prev.filter((x) => x !== p) : [...prev, p])}
                          className={`h-10 px-3 rounded-xl border-[1.5px] text-sm font-semibold ${on ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]' : 'border-[var(--border-subtle)]'}`}>
                          {slotLabel(p)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {!prayerMode && (
                <div><label className={lbl}>{isAr ? 'الوقت المقترح (اختياري)' : 'Moment conseillé (optionnel)'}</label>
                  <select value={slot} onChange={(e) => setSlot(e.target.value as TimeSlot)} className={inp}>
                    {Object.entries(t.slots).filter(([k]) => k !== 'morning').map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select></div>
              )}
              {!(kind === 'per_person' && prayerMode) ? (
                <div>
                  <label className={lbl}>{kind === 'per_person'
                    ? (period === 'daily' ? (isAr ? 'كم لكل شخص في اليوم؟' : 'Combien par personne et par jour ?') : period === 'day' ? (isAr ? 'كم لكل شخص في ذلك اليوم؟' : 'Combien par personne, ce jour-là ?') : (isAr ? 'كم لكل شخص لكامل الزيارة؟' : 'Combien par personne, pour tout le séjour ?'))
                    : (period === 'daily' ? (isAr ? 'الإجمالي للمجموعة (يُقسَّم على أيام الزيارة)' : 'Total pour le groupe (réparti sur les jours du séjour)') : (isAr ? 'الإجمالي للمجموعة' : 'Total pour le groupe'))}</label>
                  <input type="number" min={1} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} className={`${inp} text-base font-bold tabular-nums`} />
                  {kind === 'split' && period === 'daily' && (
                    <div className="mt-3">
                      <Choice value={perDayTotal ? 'perday' : 'whole'} onChange={(v) => setPerDayTotal(v === 'perday')} options={[
                        { v: 'whole', title: isAr ? 'إجمالي لكل مدة الزيارة' : 'Montant pour tout le séjour', sub: isAr ? 'يُقسَّم مرة واحدة على كل الأيام' : 'divisé une seule fois entre les jours' },
                        { v: 'perday', title: isAr ? 'هذا المبلغ كل يوم' : 'Ce montant, chaque jour', sub: isAr ? 'نفس المبلغ يُقسَّم على الجميع كل يوم' : 'le même montant est partagé entre tous, chaque jour' },
                      ]} />
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-sm">{isAr ? 'لكل شخص في اليوم:' : 'Par personne et par jour :'} <b className="tabular-nums">{nf(planDaily)}</b></p>
              )}
              {kind === 'split' && period === 'daily' && (
                <label className="flex items-center gap-3 text-sm">
                  <input type="checkbox" className="h-5 w-5 accent-[var(--accent-primary)]" checked={carry} onChange={(e) => setCarry(e.target.checked)} />
                  {isAr ? 'ترحيل غير المنجز إلى اليوم التالي' : 'Reporter le non-fait au lendemain'}
                </label>
              )}
              {conflict && chosen && (
                <div role="alert" className="rounded-xl border-[1.5px] border-[var(--status-late)] bg-[var(--status-late-soft)] p-3.5 text-sm space-y-3">
                  <p>
                    {isAr
                      ? `«${zName(chosen)}» معيَّن بالفعل ${describePlan(chosen.slot_plan)}. لكي لا تختلط الكميات، يجب أن يتبع التعيين الجديد نفس الإعداد. لإعداد آخر، أنشئ ذكرًا منفصلًا.`
                      : `« ${zName(chosen)} » est déjà attribué ${describePlan(chosen.slot_plan)}. Pour que les quantités ne se mélangent pas, une nouvelle attribution doit suivre le même réglage. Pour un autre réglage, créez un zikr séparé.`}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => loadZikrConfig(chosen)} className={btn}>{isAr ? 'استعمال إعداد الذكر' : 'Reprendre le réglage du zikr'}</button>
                    <button type="button" onClick={separateZikr} className={btn}>{isAr ? 'إنشاء ذكر منفصل' : 'Créer un zikr séparé'}</button>
                  </div>
                </div>
              )}
              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={() => setWiz(2)} className={`${btn} h-12`}>{isAr ? 'رجوع' : '‹ Retour'}</button>
                <button type="button" disabled={!step3Valid} onClick={() => setWiz(4)} className={btnPrimary}>{isAr ? 'التالي' : 'Suivant ›'}</button>
              </div>
            </div>
          )}

          {wiz === 4 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{isAr ? 'المشاركون' : 'Participants'} ({who.size}/{members.length})</span>
                <span className="flex gap-3 text-xs font-semibold">
                  <button type="button" className="text-[var(--accent-primary)]" onClick={() => setWho((prev) => new Set([...prev, ...members.filter((m) => nameMatch(m, mq)).map((m) => m.id)]))}>{isAr ? 'الكل' : mq ? 'Tous les résultats' : 'Tous'}</button>
                  <button type="button" className="text-[var(--text-secondary)]" onClick={() => setWho(new Set())}>{isAr ? 'لا أحد' : 'Aucun'}</button>
                </span>
              </div>
              <NameSearch value={mq} onChange={setMq} isAr={isAr} />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto">
                {members.filter((m) => nameMatch(m, mq)).map((m) => (
                  <label key={m.id} className="flex items-center gap-3 min-h-12 px-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm">
                    <input type="checkbox" checked={who.has(m.id)} onChange={() => setWho((prev) => { const n = new Set(prev); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })} className="w-5 h-5 accent-[var(--accent-primary)]" />
                    <span>{m.full_name || m.phone_e164}</span>
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={() => setWiz(3)} className={`${btn} h-12`}>{isAr ? 'رجوع' : '‹ Retour'}</button>
                <button type="button" disabled={who.size === 0} onClick={() => setWiz(5)} className={btnPrimary}>{isAr ? 'الملخص' : 'Voir le résumé ›'}</button>
              </div>
            </div>
          )}

          {wiz === 5 && chosen && (
            <div className="space-y-4">
              <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 text-sm leading-relaxed" data-testid="wizard-summary">
                {summary()}
              </div>
              {warnings.length > 0 && (
                <ul role="alert" className="rounded-xl border-[1.5px] border-[var(--status-late)] bg-[var(--status-late-soft)] p-3.5 text-sm space-y-1">
                  {warnings.map((w) => <li key={w}>• {w}</li>)}
                </ul>
              )}
              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={() => setWiz(4)} className={`${btn} h-12`}>{isAr ? 'رجوع' : '‹ Retour'}</button>
                <button type="button" disabled={busy} onClick={() => void validate()} className={btnPrimary}>{busy ? '…' : isAr ? 'تأكيد التعيين' : 'Valider l’attribution'}</button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ——— Liste des zikr ——— */}
      <section className={sec}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <h2 className="text-xl font-bold text-[var(--accent-primary)]">{isAr ? 'أذكار الزيارة' : 'Zikr du voyage'}</h2>
          <div className="flex flex-wrap gap-2">
            <button type="button" data-tour="adm-zikr-new" onClick={() => openWizard(1)} className="h-10 px-4 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] text-sm font-semibold">{isAr ? '+ ذكر جديد' : '+ Nouveau zikr'}</button>
            <button type="button" data-tour="adm-zikr-assign" onClick={() => { openWizard(1); setWiz(2); }} className={btn}>{isAr ? 'تعيين ذكر' : 'Attribuer un zikr'}</button>
          </div>
        </div>
        <div className="space-y-3">
          {zikrs.map((z) => {
            const mine = assignments.filter((a) => a.zikr_id === z.id);
            const rows = surplus.filter((r) => r.zikr_id === z.id);
            const sum = rows.reduce((a, r) => a + r.surplus, 0);
            return (
              <div key={z.id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4" data-zikr-card={z.id}>
                {renameId === z.id ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div><label className={lbl}>Nom en français</label><input value={rnFr} onChange={(e) => setRnFr(e.target.value)} className={inp} /></div>
                    <div><label className={lbl}>الاسم بالعربية</label><input dir="rtl" value={rnAr} onChange={(e) => setRnAr(e.target.value)} className={inp} /></div>
                    <div className="sm:col-span-2"><label className={lbl}>{isAr ? 'الصيغة الكاملة (اختياري)' : 'Formule complète (optionnel)'}</label><textarea dir="auto" rows={3} value={rnText} onChange={(e) => setRnText(e.target.value)} className={inpArea} /></div>
                    <label className="sm:col-span-2 flex items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5 accent-[var(--accent-primary)]" checked={rnPrivate} onChange={(e) => setRnPrivate(e.target.checked)} />{isAr ? 'ذكر خاص' : 'Zikr privé'}</label>
                    <div className="sm:col-span-2 flex gap-2">
                      <button type="button" disabled={!rnFr.trim()} onClick={() => void saveRename(z)} className={btnPrimary}>{isAr ? 'حفظ' : 'Enregistrer'}</button>
                      <button type="button" onClick={() => setRenameId(null)} className={`${btn} h-12`}>{isAr ? 'إلغاء' : 'Annuler'}</button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="font-semibold">{zName(z)}{z.is_private ? <span className="ms-2 text-xs font-normal text-[var(--text-secondary)]">{isAr ? '· خاص' : '· privé'}</span> : null}</div>
                      <div className="text-xs tabular-nums font-semibold text-[var(--accent-primary)]">{(z.total_target ?? 0) > 0 ? (isAr ? `موزَّع: ${nf(z.total_target ?? 0)}` : `Attribué : ${nf(z.total_target ?? 0)}`) : <span className="text-[var(--text-secondary)] font-normal">{isAr ? 'لم يُعيَّن بعد' : 'Pas encore attribué'}</span>}</div>
                    </div>
                    {mine.slice(0, 2).map((a) => <div key={a.id} className="text-xs text-[var(--text-secondary)] mt-1 tabular-nums">{asgSentence(a)}</div>)}
                    {mine.length > 2 && <div className="text-xs text-[var(--text-secondary)] mt-1">{isAr ? `+${mine.length - 2} تعيينات أخرى` : `+ ${mine.length - 2} autre(s) attribution(s)`}</div>}
                    {planSentence(z) && <div className="text-xs mt-1">{planSentence(z)}</div>}
                    {rows.length > 0 && (
                      <div className="mt-1 text-xs tabular-nums">
                        <button type="button" onClick={() => setOpenSurplus(openSurplus === z.id ? null : z.id)} className="font-semibold text-[var(--accent-gold-text)]">
                          {isAr ? `فائض: +${nf(sum)} (${rows.length} شخص)` : `Surplus : +${nf(sum)} (${rows.length} personne(s)) ${openSurplus === z.id ? '▲' : '▼'}`}
                        </button>
                        {openSurplus === z.id && (
                          <ul className="mt-1 space-y-0.5 text-[var(--text-secondary)]">
                            {rows.map((r) => <li key={r.member_id}>{r.full_name ?? '?'} : {nf(r.done)} / {nf(r.target)} (+{nf(r.surplus)})</li>)}
                          </ul>
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2 mt-3">
                      <button type="button" onClick={() => openWizard(3, z)} className="h-10 px-4 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] text-sm font-semibold">{isAr ? 'تعيين' : 'Attribuer'}</button>
                      <button type="button" onClick={() => startRename(z)} className={btn}>{isAr ? 'تعديل الاسم' : 'Renommer'}</button>
                      <button type="button" onClick={() => { setHistZikr(z.id); document.getElementById('zikr-history')?.scrollIntoView({ behavior: 'smooth' }); }} className={btn}>{isAr ? `التعيينات (${mine.length})` : `Attributions (${mine.length})`}</button>
                      <button type="button" aria-label={isAr ? 'المزيد' : 'Plus d’actions'} aria-expanded={moreFor === z.id} onClick={() => setMoreFor(moreFor === z.id ? null : z.id)} className={`${btn} px-3`}>⋯</button>
                    </div>
                    {moreFor === z.id && (
                      <div className="flex flex-wrap gap-2 mt-2">
                        <button type="button" onClick={() => void handleClear(z)} className="h-10 px-4 rounded-xl border-[1.5px] border-[var(--status-late)] text-[var(--status-late)] text-sm font-semibold">{isAr ? 'تصفير' : 'Remettre à zéro'}</button>
                        <button type="button" onClick={() => void handleDelete(z)} className="h-10 px-4 rounded-xl bg-[var(--status-late)] text-white text-sm font-semibold">{isAr ? 'حذف' : 'Supprimer'}</button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
          {zikrs.length === 0 && <p className="text-sm text-[var(--text-secondary)] py-2">{isAr ? 'لا أذكار بعد.' : 'Aucun zikr pour le moment. Touchez « + Nouveau zikr ».'}</p>}
        </div>
      </section>

      {/* ——— Historique ——— */}
      <section className={sec} id="zikr-history">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
          <h2 className="text-xl font-bold text-[var(--accent-primary)]">{isAr ? 'التعيينات المنجزة' : 'Attributions effectuées'}</h2>
          <select value={histZikr} onChange={(e) => setHistZikr(e.target.value)} className="h-10 px-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-sm">
            <option value="">{isAr ? 'كل الأذكار' : 'Tous les zikr'}</option>
            {zikrs.map((z) => <option key={z.id} value={z.id}>{zName(z)}</option>)}
          </select>
        </div>
        <p className="text-xs text-[var(--text-secondary)] mb-3">{isAr ? 'كل تعيين يُضاف إلى السابق. الأحدث أولًا.' : 'Chaque attribution s’ajoute aux précédentes. Les plus récentes en premier.'}</p>
        {(() => {
          const list = assignments.filter((a) => !histZikr || a.zikr_id === histZikr);
          if (list.length === 0) return <p className="text-sm text-[var(--text-secondary)]">{isAr ? 'لا تعيينات.' : 'Aucune attribution.'}</p>;
          return (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {list.map((a) => {
                const z = zikrs.find((x) => x.id === a.zikr_id);
                const when = new Date(a.created_at).toLocaleString(isAr ? 'ar-u-nu-latn' : 'fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
                const canAct = withLines.has(a.id);
                const notIn = members.filter((m) => !a.member_ids.includes(m.id));
                return (
                  <li key={a.id} className="py-3 text-sm space-y-1" data-assignment={a.id}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-semibold">{zName(z)}</span>
                      <span className="text-xs text-[var(--text-secondary)] tabular-nums">{when}</span>
                    </div>
                    <div className="tabular-nums">{asgSentence(a)}</div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold">
                      <button type="button" onClick={() => setShowNames(showNames === a.id ? null : a.id)} className="text-[var(--accent-primary)]">
                        {showNames === a.id ? (isAr ? 'إخفاء الأسماء' : 'Masquer les noms') : (isAr ? 'عرض الأسماء' : 'Voir les participants')}
                      </button>
                      {canAct && notIn.length > 0 && (
                        <button type="button" onClick={() => { setAddFor(addFor === a.id ? null : a.id); setAddSel(new Set()); setRemoveFor(null); }} className="text-[var(--accent-primary)]">{isAr ? '+ إضافة مشاركين' : '+ Ajouter des participants'}</button>
                      )}
                      {canAct && a.member_ids.length > 1 && (
                        <button type="button" onClick={() => { setRemoveFor(removeFor === a.id ? null : a.id); setAddFor(null); }} className="text-[var(--status-late)]">{isAr ? '− إخراج مشارك' : '− Retirer un participant'}</button>
                      )}
                      {canAct && <button type="button" onClick={() => void cancelAssignment(a)} className="text-[var(--status-late)]">{isAr ? 'إلغاء هذا التعيين' : 'Annuler cette attribution'}</button>}
                    </div>
                    {!canAct && <div className="text-xs text-[var(--text-secondary)] italic">{isAr ? 'تعيين قديم: للتراجع استعمل «تصفير».' : 'Attribution ancienne : pour revenir en arrière, utilisez « Remettre à zéro » sur le zikr.'}</div>}
                    {showNames === a.id && <div className="text-xs text-[var(--text-secondary)]">{a.member_ids.map(memberName).join(', ')}</div>}
                    {addFor === a.id && (
                      <div className="mt-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2">
                        <p className="text-xs text-[var(--text-secondary)]">{isAr ? `نفس الإعدادات: ${nf(a.per_person ?? 0)} لكل شخص.` : `Mêmes réglages : ${nf(a.per_person ?? 0)} par personne, même période.`}</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto">
                          {notIn.map((m) => (
                            <label key={m.id} className="flex items-center gap-3 min-h-11 px-3 rounded-xl border border-[var(--border-subtle)] text-sm">
                              <input type="checkbox" checked={addSel.has(m.id)} onChange={() => setAddSel((prev) => { const n = new Set(prev); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })} className="w-5 h-5 accent-[var(--accent-primary)]" />
                              <span>{m.full_name || m.phone_e164}</span>
                            </label>
                          ))}
                        </div>
                        <button type="button" disabled={addSel.size === 0} onClick={() => void addParticipants(a)} className={btnPrimary}>{isAr ? `إضافة (${addSel.size})` : `Ajouter (${addSel.size})`}</button>
                      </div>
                    )}
                    {removeFor === a.id && (
                      <div className="mt-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2">
                        <p className="text-xs text-[var(--text-secondary)]">{a.kind === 'split'
                          ? (isAr ? 'عند الإخراج، يُعاد حساب حصة كل من يبقى.' : 'Au retrait, la part de chacun des participants restants est recalculée.')
                          : (isAr ? 'عند الإخراج، يُحذف ما يخصه فقط.' : 'Au retrait, seule sa part à lui est retirée.')}</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto">
                          {a.member_ids.map((mid) => (
                            <div key={mid} className="flex items-center justify-between gap-2 min-h-11 px-3 rounded-xl border border-[var(--border-subtle)] text-sm">
                              <span>{memberName(mid)}</span>
                              <button type="button" onClick={() => void removeParticipant(a, mid)} className="text-xs font-semibold text-[var(--status-late)]">{isAr ? 'إخراج' : 'Retirer'}</button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          );
        })()}
      </section>
    </div>
  );
}
