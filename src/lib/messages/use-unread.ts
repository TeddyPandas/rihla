'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

/** Nombre de messages non lus (rafraîchi toutes les 30 s, au retour du réseau et après lecture). */
export function useUnreadMessages(ziyaraId: string | undefined | null): number {
  const [n, setN] = useState(0);
  const refresh = useCallback(async () => {
    if (!ziyaraId || !navigator.onLine) return;
    const { data } = await createClient().rpc('message_unread_count', { p_ziyara_id: ziyaraId });
    if (typeof data === 'number') setN(data);
  }, [ziyaraId]);
  useEffect(() => {
    void refresh();
    const i = setInterval(() => { void refresh(); }, 30000);
    const sb = createClient();
    const ch = sb.channel(`unread-${ziyaraId}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, () => { void refresh(); }).subscribe();
    window.addEventListener('messages-read', refresh);
    window.addEventListener('online', refresh);
    return () => { void sb.removeChannel(ch); clearInterval(i); window.removeEventListener('messages-read', refresh); window.removeEventListener('online', refresh); };
  }, [refresh]);
  return n;
}
