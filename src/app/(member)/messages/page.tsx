'use client';

import React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { offlineDb } from '@/lib/offline/db';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { MessagesView } from '@/components/messages/messages-view';

export default function MemberMessagesPage() {
  const { lang, isOnline } = useAppShell();
  const isAr = lang === 'ar';
  const profile = useLiveQuery(() => offlineDb.profile.toCollection().first(), []);
  return (
    <div className="space-y-4 pb-6">
      <h1 className="text-2xl font-bold">{isAr ? 'الرسائل' : 'Messages'}</h1>
      {!isOnline ? (
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-[var(--text-secondary)]">{isAr ? 'الرسائل تحتاج إلى اتصال بالإنترنت.' : 'La messagerie demande du réseau.'}</div>
      ) : profile?.ziyaraId ? (
        <MessagesView ziyaraId={profile.ziyaraId} isManager={false} isAr={isAr} myMemberId={profile.memberId ?? null} />
      ) : null}
    </div>
  );
}
