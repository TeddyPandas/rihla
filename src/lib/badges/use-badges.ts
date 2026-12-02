'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

const K_COURAN = 'ziyara_seen_coran_at';
const K_NOTIFS = 'ziyara_seen_notifs_at';

function readTs(key: string, fallback: number): number {
  try {
    const v = localStorage.getItem(key);
    if (v) return Number(v) || fallback;
    return fallback;
  } catch {
    return fallback;
  }
}
function writeTs(key: string, ts: number) {
  try { localStorage.setItem(key, String(ts)); } catch {}
}

/**
 * Pastilles rouges : nouveaux juz attribués (Coran) et nouvelles notifications/rappels.
 * « Vu » est mémorisé sur l'appareil : la pastille disparaît quand on ouvre la page concernée.
 */
export function useNewBadges(ziyaraId: string | undefined | null, pathname: string) {
  const [coran, setCoran] = useState(0);
  const [notifs, setNotifs] = useState(0);

  const refresh = useCallback(async () => {
    if (!ziyaraId || typeof navigator === 'undefined' || !navigator.onLine) return;
    const sb = createClient();
    // Première fois : les juz déjà attribués comptent comme nouveaux ; les anciennes notifications, non.
    if (!localStorage.getItem(K_NOTIFS)) writeTs(K_NOTIFS, Date.now());
    const seenCoran = new Date(readTs(K_COURAN, 0)).toISOString();
    const seenNotifs = new Date(readTs(K_NOTIFS, Date.now())).toISOString();

    const [j, n] = await Promise.all([
      sb.from('quran_juz').select('id', { count: 'exact', head: true }).eq('ziyara_id', ziyaraId).is('done_at', null).gt('created_at', seenCoran),
      sb.from('user_notifications').select('id', { count: 'exact', head: true }).eq('ziyara_id', ziyaraId).gt('created_at', seenNotifs),
    ]);
    if (!j.error) setCoran(j.count ?? 0);
    if (!n.error) setNotifs(n.count ?? 0);
  }, [ziyaraId]);

  // En ouvrant la page concernée, on marque comme vu.
  useEffect(() => {
    if (pathname.startsWith('/coran')) { writeTs(K_COURAN, Date.now()); setCoran(0); }
    if (pathname.startsWith('/notifications')) { writeTs(K_NOTIFS, Date.now()); setNotifs(0); }
  }, [pathname]);

  useEffect(() => {
    void refresh();
    const i = setInterval(() => { void refresh(); }, 45000);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(i); window.removeEventListener('online', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [refresh]);

  // Après avoir ouvert une page, ne pas réafficher la pastille au prochain rafraîchissement.
  useEffect(() => {
    if (pathname.startsWith('/coran') || pathname.startsWith('/notifications')) return;
    void refresh();
  }, [pathname, refresh]);

  return { coran, notifs };
}
