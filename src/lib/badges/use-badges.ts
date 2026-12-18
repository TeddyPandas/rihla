'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { createClient } from '@/lib/supabase/client';
import { flushOutboxAndPull } from '@/lib/offline/sync-engine';

const K_COURAN = 'ziyara_seen_coran_at';
const K_NOTIFS = 'ziyara_seen_notifs_at';
const K_PROGRAMME = 'ziyara_seen_programme_at';
const K_INVOCATIONS = 'ziyara_seen_invocations_at';

function readTs(key: string, fallback: number): number {
  try { const v = localStorage.getItem(key); return v ? Number(v) || fallback : fallback; } catch { return fallback; }
}
function writeTs(key: string, ts: number) { try { localStorage.setItem(key, String(ts)); } catch {} }

// Compteurs partagés entre l'en-tête, la barre du bas et la page « Aujourd'hui ».
// names = noms à prier reçus et pas encore vus (gardé sur le serveur : seen_at).
// programme/invocations = fiches de ziyara_info modifiées ou ajoutées, par onglet de la page Informations.
type Counts = { coran: number; notifs: number; names: number; programme: number; invocations: number };
let counts: Counts = { coran: 0, notifs: 0, names: 0, programme: 0, invocations: 0 };
const listeners = new Set<() => void>();
// Derniers nombres lus sur le serveur : s'ils augmentent, une attribution vient d'arriver → mise à jour des objectifs.
let lastSeen: Counts | null = null;
function setCounts(patch: Partial<Counts>) {
  counts = { ...counts, ...patch };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const getSnapshot = () => counts;
const serverSnapshot: Counts = { coran: 0, notifs: 0, names: 0, programme: 0, invocations: 0 };

/** Lecture seule des pastilles (pour n'importe quel écran). */
export function useBadgeCounts(): Counts {
  return useSyncExternalStore(subscribe, getSnapshot, () => serverSnapshot);
}

/**
 * À appeler une fois (dans la mise en page membre) : interroge le serveur et écoute les nouveaux rappels en direct.
 * « Vu » est mémorisé sur l'appareil : la pastille disparaît quand on ouvre la page concernée.
 */
export function useNewBadges(ziyaraId: string | undefined | null, pathname: string, memberId?: string | null): Counts {
  const refresh = useCallback(async () => {
    if (!ziyaraId || typeof navigator === 'undefined' || !navigator.onLine) return;
    const sb = createClient();
    // Première ouverture sur ce téléphone : les notifications des dernières 24 h comptent comme nouvelles.
    if (!localStorage.getItem(K_NOTIFS)) writeTs(K_NOTIFS, Date.now() - 24 * 3600 * 1000);
    if (!localStorage.getItem(K_PROGRAMME)) writeTs(K_PROGRAMME, Date.now() - 24 * 3600 * 1000);
    if (!localStorage.getItem(K_INVOCATIONS)) writeTs(K_INVOCATIONS, Date.now() - 24 * 3600 * 1000);
    const seenCoran = new Date(readTs(K_COURAN, 0)).toISOString();
    const seenNotifs = new Date(readTs(K_NOTIFS, Date.now() - 24 * 3600 * 1000)).toISOString();
    const seenProgramme = new Date(readTs(K_PROGRAMME, Date.now() - 24 * 3600 * 1000)).toISOString();
    const seenInvocations = new Date(readTs(K_INVOCATIONS, Date.now() - 24 * 3600 * 1000)).toISOString();
    const me = memberId ?? '00000000-0000-0000-0000-000000000000';
    const infoFilter = `recipient_member_ids.is.null,recipient_member_ids.cs.{${me}}`;
    const [j, n, nm, pr, iv] = await Promise.all([
      // Seulement les juz de la personne (un gestionnaire voit ceux de tout le groupe).
      sb.from('quran_juz').select('id', { count: 'exact', head: true }).eq('ziyara_id', ziyaraId).eq('member_id', me).is('done_at', null).gt('created_at', seenCoran),
      sb.from('user_notifications').select('id', { count: 'exact', head: true }).eq('ziyara_id', ziyaraId).gt('created_at', seenNotifs),
      sb.from('prayer_name_assignments').select('id', { count: 'exact', head: true }).eq('ziyara_id', ziyaraId).eq('member_id', me).is('seen_at', null),
      sb.from('ziyara_info').select('id', { count: 'exact', head: true }).eq('ziyara_id', ziyaraId).eq('category', 'programme').gt('updated_at', seenProgramme).or(infoFilter),
      sb.from('ziyara_info').select('id', { count: 'exact', head: true }).eq('ziyara_id', ziyaraId).eq('category', 'invocations').gt('updated_at', seenInvocations).or(infoFilter),
    ]);
    // Table absente (migration pas encore passée) : on ignore l'erreur, la pastille reste à 0.
    if (!nm.error) setCounts({ names: nm.count ?? 0 });
    if (!j.error) setCounts({ coran: j.count ?? 0 });
    if (!n.error) setCounts({ notifs: n.count ?? 0 });
    if (!pr.error) setCounts({ programme: pr.count ?? 0 });
    if (!iv.error) setCounts({ invocations: iv.count ?? 0 });
    if (!j.error && !n.error) {
      const now = {
        coran: j.count ?? 0,
        notifs: n.count ?? 0,
        names: nm.error ? 0 : nm.count ?? 0,
        programme: pr.error ? 0 : pr.count ?? 0,
        invocations: iv.error ? 0 : iv.count ?? 0,
      };
      const grew = lastSeen !== null && (now.coran > lastSeen.coran || now.notifs > lastSeen.notifs || now.names > lastSeen.names);
      lastSeen = now;
      if (grew) void flushOutboxAndPull(ziyaraId);
    }
  }, [ziyaraId, memberId]);

  // En ouvrant la page concernée, on marque comme vu (ou on rafraîchit si on est ailleurs).
  // Programme/invocations se marquent « vu » par onglet, depuis la page Informations elle-même (voir clearProgrammeBadge/clearInvocationsBadge).
  useEffect(() => {
    if (pathname.startsWith('/coran')) { writeTs(K_COURAN, Date.now()); setCounts({ coran: 0 }); if (lastSeen) lastSeen = { ...lastSeen, coran: 0 }; }
    if (pathname.startsWith('/notifications')) { writeTs(K_NOTIFS, Date.now()); setCounts({ notifs: 0 }); if (lastSeen) lastSeen = { ...lastSeen, notifs: 0 }; }
    if (!pathname.startsWith('/coran') && !pathname.startsWith('/notifications')) void refresh();
  }, [pathname, refresh]);

  useEffect(() => {
    void refresh();
    const i = setInterval(() => { void refresh(); }, 20000);
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', onVisible);
    // En direct : un nouveau rappel ou une nouvelle attribution de juz fait apparaître la pastille aussitôt.
    const sb = createClient();
    const ch = ziyaraId
      ? sb.channel(`badges-${ziyaraId}`)
          .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'user_notifications' }, () => { void refresh(); })
          .on('postgres_changes', { event: '*', schema: 'public', table: 'quran_juz' }, () => { void refresh(); })
          .on('postgres_changes', { event: '*', schema: 'public', table: 'prayer_name_assignments' }, () => { void refresh(); })
          .on('postgres_changes', { event: '*', schema: 'public', table: 'ziyara_info' }, () => { void refresh(); })
          .subscribe()
      : null;
    return () => {
      clearInterval(i);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', onVisible);
      if (ch) void sb.removeChannel(ch);
    };
  }, [refresh, ziyaraId]);

  return useBadgeCounts();
}

/** À appeler quand le membre ouvre l'onglet « Noms » : la pastille disparaît tout de suite. */
export function clearNamesBadge() {
  setCounts({ names: 0 });
  if (lastSeen) lastSeen = { ...lastSeen, names: 0 };
}

/**
 * À appeler quand le membre ouvre l'onglet « Programme » de la page Informations.
 * Renvoie la date de la visite précédente (avant remise à zéro), en millisecondes,
 * pour que la page puisse marquer « Nouveau » les fiches modifiées depuis cette date-là.
 */
export function clearProgrammeBadge(): number {
  const previous = readTs(K_PROGRAMME, Date.now());
  writeTs(K_PROGRAMME, Date.now());
  setCounts({ programme: 0 });
  if (lastSeen) lastSeen = { ...lastSeen, programme: 0 };
  return previous;
}

/**
 * À appeler quand le membre ouvre l'onglet « Invocations » de la page Informations.
 * Renvoie la date de la visite précédente (avant remise à zéro), en millisecondes,
 * pour que la page puisse marquer « Nouveau » les fiches modifiées depuis cette date-là.
 */
export function clearInvocationsBadge(): number {
  const previous = readTs(K_INVOCATIONS, Date.now());
  writeTs(K_INVOCATIONS, Date.now());
  setCounts({ invocations: 0 });
  if (lastSeen) lastSeen = { ...lastSeen, invocations: 0 };
  return previous;
}
