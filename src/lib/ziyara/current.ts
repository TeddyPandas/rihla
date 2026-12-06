import type { SupabaseClient } from '@supabase/supabase-js';

export const ADMIN_ZIYARA_KEY = 'ziyara_admin_current';

/**
 * Le voyage choisi dans « Voyage » est mémorisé avec le voyage qui était actif à ce moment-là.
 * Si le voyage actif change ensuite, ce choix est oublié : on revient au voyage actif.
 */
interface Selection { id: string; activeAt: string | null }

function readSelection(): Selection | null {
  try {
    const raw = localStorage.getItem(ADMIN_ZIYARA_KEY);
    if (!raw) return null;
    if (raw.startsWith('{')) {
      const v = JSON.parse(raw) as Selection;
      return v && typeof v.id === 'string' ? v : null;
    }
    return { id: raw, activeAt: '?' }; // ancien format : on ne sait pas, il sera réinitialisé
  } catch { return null; }
}

export function getSelectedZiyaraId(): string | null {
  return readSelection()?.id ?? null;
}
/** activeId : voyage actif au moment du choix (null s'il n'y en a pas). */
export function setSelectedZiyaraId(id: string, activeId: string | null) {
  try { localStorage.setItem(ADMIN_ZIYARA_KEY, JSON.stringify({ id, activeAt: activeId })); } catch { /* ignore */ }
}
export function clearSelectedZiyaraId() {
  try { localStorage.removeItem(ADMIN_ZIYARA_KEY); } catch { /* ignore */ }
}

/** Voyage que le gestionnaire est en train de gérer : sélection mémorisée (si le voyage actif n'a pas changé depuis), sinon voyage actif, sinon le plus récent. */
export async function getManagedZiyara<T = { id: string; start_date: string; end_date: string }>(
  supabase: SupabaseClient,
  columns = 'id, start_date, end_date'
): Promise<T | null> {
  const sel = readSelection();
  const { data: active } = await supabase.from('ziyaras').select(columns).eq('is_active', true).limit(1).maybeSingle();
  const activeId = (active as { id?: string } | null)?.id ?? null;
  if (sel) {
    if (sel.activeAt !== activeId) {
      clearSelectedZiyaraId();
    } else if (sel.id === activeId) {
      return active as unknown as T;
    } else {
      const { data } = await supabase.from('ziyaras').select(columns).eq('id', sel.id).maybeSingle();
      if (data) return data as unknown as T;
    }
  }
  if (active) return active as unknown as T;
  const { data: last } = await supabase.from('ziyaras').select(columns).order('start_date', { ascending: false }).limit(1).maybeSingle();
  return (last as unknown as T) ?? null;
}

/** Parmi les lignes « membre » d'un utilisateur (une par voyage), choisit celle du voyage actif, sinon du plus récent. */
export function pickMemberRow<T extends { ziyaras?: unknown }>(rows: T[] | null | undefined): T | null {
  if (!rows || rows.length === 0) return null;
  const z = (r: T) => (Array.isArray(r.ziyaras) ? r.ziyaras[0] : r.ziyaras) as { is_active?: boolean; start_date?: string } | null;
  const active = rows.find((r) => z(r)?.is_active);
  if (active) return active;
  return [...rows].sort((a, b) => (z(b)?.start_date ?? '').localeCompare(z(a)?.start_date ?? ''))[0];
}
