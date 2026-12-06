// Découpage de l'objectif d'un jour selon le plan « après chaque prière ».
// Utilisé à l'identique par l'écran membre et par le tableau de bord du gestionnaire.

export interface PlanItem<S extends string = string> {
  slot: S;
  qty: number;
}

export interface SlotPart<S extends string = string> {
  /** Créneau du plan, ou 'anytime' pour la part reçue (libre dans la journée). */
  slot: S | 'anytime';
  target: number;
  done: number;
  /** true : quantité reçue en cours de séjour (redistribution, report de la veille). */
  extra: boolean;
}

/**
 * Sépare un objectif en part « programme » et part « reçue ».
 * La part reçue est la partie positive de l'ajustement (redistribution reçue, report de la veille) :
 * elle n'est pas répartie sur les prières, elle est à faire librement dans la journée.
 * Une part donnée (ajustement négatif) réduit le programme. Le total reste max(0, initial + ajustement).
 */
export function goalParts(initialTarget: number, adjustedDelta: number): { base: number; extra: number } {
  if (adjustedDelta >= 0) return { base: Math.max(0, initialTarget), extra: adjustedDelta };
  return { base: Math.max(0, initialTarget + adjustedDelta), extra: 0 };
}

/**
 * Répartit le programme (base) sur les créneaux du plan, au prorata des quantités du plan,
 * puis ajoute la part reçue en « libre dans la journée ».
 * Ce qui est fait remplit d'abord les créneaux du plan dans l'ordre, puis la part reçue.
 * Sans part reçue, le dernier créneau absorbe un éventuel surplus (comportement inchangé).
 */
export function splitDayGoal<S extends string>(plan: PlanItem<S>[], base: number, extra: number, done: number): SlotPart<S>[] {
  const out: SlotPart<S>[] = [];
  const sum = plan.reduce((a, p) => a + p.qty, 0) || 1;
  let left = base;
  let doneLeft = done;
  plan.forEach((p, i) => {
    const last = i === plan.length - 1;
    const t = last ? left : Math.min(left, Math.floor((base * p.qty) / sum));
    left -= t;
    const dn = last && extra <= 0 ? Math.max(0, doneLeft) : Math.min(t, Math.max(0, doneLeft));
    doneLeft -= dn;
    out.push({ slot: p.slot, target: t, done: dn, extra: false });
  });
  if (extra > 0) out.push({ slot: 'anytime', target: extra, done: Math.max(0, doneLeft), extra: true });
  return out;
}
