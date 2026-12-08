// Découpage de l'objectif d'un jour selon le plan « après chaque prière ».
// Utilisé à l'identique par l'écran membre et par le tableau de bord du gestionnaire.

export interface PlanItem<S extends string = string> {
  slot: S;
  qty: number;
}

export interface SlotPart<S extends string = string> {
  /** Créneau du plan, ou 'anytime' pour la part libre dans la journée (report de la veille). */
  slot: S | 'anytime';
  target: number;
  done: number;
  /** true : carte « Libre dans la journée » (report de la veille, ou part reçue après la dernière prière du plan). */
  extra: boolean;
}

/** Une part reçue d'une redistribution, avec les créneaux du plan qui restaient à l'heure de réception. */
export interface ReceivedPart {
  qty: number;
  /** Indices (dans le plan) des créneaux encore à venir ou en cours à la réception. Vide : libre dans la journée. */
  eligible: number[];
}

/**
 * Sépare un objectif en part « programme » et part « reçue ».
 * La part reçue est la partie positive de l'ajustement (redistribution reçue, report de la veille).
 * Une part donnée (ajustement négatif) réduit le programme. Le total reste max(0, initial + ajustement).
 */
export function goalParts(initialTarget: number, adjustedDelta: number): { base: number; extra: number } {
  if (adjustedDelta >= 0) return { base: Math.max(0, initialTarget), extra: adjustedDelta };
  return { base: Math.max(0, initialTarget + adjustedDelta), extra: 0 };
}

/**
 * Répartit l'objectif du jour sur les créneaux du plan.
 * - Le programme (objectif initial) est réparti au prorata des quantités du plan.
 * - Une part retirée (redistribution donnée) est enlevée d'abord sur les créneaux les plus anciens encore à faire.
 * - Une part reçue est répartie à parts égales sur les créneaux qui restaient à sa réception
 *   (la prière en cours comprise), le surplus de la division allant au dernier ; s'il n'en restait aucun,
 *   elle va dans « Libre dans la journée ».
 * - Le reste de l'ajustement positif (report de la veille) va dans « Libre dans la journée ».
 * Ce qui est fait remplit les créneaux dans l'ordre, puis la carte libre ; la dernière carte absorbe un surplus.
 */
export function splitDayGoal<S extends string>(
  plan: PlanItem<S>[],
  initialTarget: number,
  adjustedDelta: number,
  done: number,
  received: ReceivedPart[] = []
): SlotPart<S>[] {
  const { base, extra } = goalParts(initialTarget, adjustedDelta);
  const prog = Math.max(0, initialTarget);
  const n = plan.length;
  const targets: number[] = new Array(n).fill(0);
  const sum = plan.reduce((a, p) => a + p.qty, 0) || 1;
  let left = prog;
  plan.forEach((p, i) => {
    const t = i === n - 1 ? left : Math.min(left, Math.floor((prog * p.qty) / sum));
    targets[i] = t;
    left -= t;
  });

  // Part retirée : sur les créneaux les plus anciens encore à faire (ce qui est déjà fait reste à sa place).
  let removed = prog - base;
  let pre = Math.max(0, done);
  const open = targets.map((t) => { const f = Math.min(t, pre); pre -= f; return t - f; });
  for (let i = 0; i < n && removed > 0; i++) {
    const r = Math.min(open[i], removed);
    targets[i] -= r;
    removed -= r;
  }
  for (let i = 0; i < n && removed > 0; i++) {
    const r = Math.min(targets[i], removed);
    targets[i] -= r;
    removed -= r;
  }

  // Parts reçues, dans l'ordre de réception, sans dépasser l'ajustement positif réel.
  let budget = extra;
  let anytime = 0;
  for (const r of received) {
    const q = Math.min(Math.max(0, r.qty), budget);
    if (q <= 0) continue;
    budget -= q;
    const el = r.eligible.filter((i) => i >= 0 && i < n).sort((a, b) => a - b);
    if (el.length === 0) { anytime += q; continue; }
    const each = Math.floor(q / el.length);
    el.forEach((i, k) => { targets[i] += k === el.length - 1 ? q - each * (el.length - 1) : each; });
  }
  anytime += budget;

  const out: SlotPart<S>[] = [];
  let doneLeft = Math.max(0, done);
  plan.forEach((p, i) => {
    const lastCard = i === n - 1 && anytime <= 0;
    const dn = lastCard ? doneLeft : Math.min(targets[i], doneLeft);
    doneLeft -= dn;
    out.push({ slot: p.slot, target: targets[i], done: dn, extra: false });
  });
  if (anytime > 0) out.push({ slot: 'anytime', target: anytime, done: doneLeft, extra: true });
  return out;
}

/** Heure de début d'un créneau un jour donné (heure de Fès, « HH:MM »). */
export function slotStart(slot: string, pt: Record<string, string>): string {
  if (slot === 'morning') return pt.sunrise ?? '07:00';
  if (slot === 'night') return '22:30';
  return pt[slot] ?? '23:59';
}

/**
 * Créneaux du plan encore à faire quand une part est reçue à l'instant `receivedAt` (ISO, heure de Fès = UTC)
 * pour le jour `day` : la prière en cours (déjà entrée) et les suivantes.
 */
export function eligibleSlots(plan: PlanItem[], day: string, receivedAt: string, pt: Record<string, string>): number[] {
  const all = plan.map((_, i) => i);
  const rDay = receivedAt.slice(0, 10);
  if (rDay < day) return all;
  if (rDay > day) return [];
  const t = receivedAt.slice(11, 16);
  let cur = '00:00';
  for (const s of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']) if (pt[s] && t >= pt[s]) cur = pt[s];
  return all.filter((i) => slotStart(plan[i].slot, pt) >= cur);
}
