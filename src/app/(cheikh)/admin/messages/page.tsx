'use client';

import React, { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { getManagedZiyara } from '@/lib/ziyara/current';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { MessagesView } from '@/components/messages/messages-view';

export default function AdminMessagesPage() {
  const { lang } = useAppShell();
  const isAr = lang === 'ar';
  const [zid, setZid] = useState<string | null>(null);
  const [me, setMe] = useState<string | null>(null);
  useEffect(() => {
    (async () => {
      const s = createClient();
      const z = await getManagedZiyara(s);
      if (!z) return;
      const { data } = await s.rpc('current_member_id', { p_ziyara_id: z.id });
      setMe((data as string) ?? null);
      setZid(z.id);
    })();
  }, []);
  return zid ? <MessagesView ziyaraId={zid} isManager isAr={isAr} myMemberId={me} /> : null;
}
