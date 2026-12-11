// Calcul des périodes (cycles) de lecture du Coran : un Coran entier (30 juz) par période.

/** Premier jour du Coran : la date réglée par le gestionnaire si elle est dans le séjour, sinon le premier jour du voyage. */
export function quranStartDate(tripStart: string, tripEnd: string, setting?: string | null): string {
  if (setting && setting >= tripStart && setting <= tripEnd) return setting;
  return tripStart;
}

export function daysBetween(a: string, b: string): number {
  const da = Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
  const db = Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10));
  return Math.round((db - da) / 86400000);
}

export function addDays(date: string, n: number): string {
  const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + n));
  return d.toISOString().slice(0, 10);
}

/** Nombre de périodes dans le séjour. */
export function cycleCount(startDate: string, endDate: string, cycleDays: number): number {
  const total = daysBetween(startDate, endDate) + 1;
  return Math.max(1, Math.min(60, Math.ceil(total / Math.max(1, cycleDays))));
}

/** Période en cours (bornée au séjour) pour une date donnée. */
export function currentCycle(startDate: string, endDate: string, cycleDays: number, today: string): number {
  const n = cycleCount(startDate, endDate, cycleDays);
  const idx = Math.floor(daysBetween(startDate, today) / Math.max(1, cycleDays)) + 1;
  return Math.max(1, Math.min(n, idx));
}

/** Premier et dernier jour d'une période. */
export function cycleRange(startDate: string, endDate: string, cycleDays: number, cycle: number): { from: string; to: string } {
  const from = addDays(startDate, (cycle - 1) * cycleDays);
  const to0 = addDays(from, cycleDays - 1);
  return { from, to: to0 > endDate ? endDate : to0 };
}
