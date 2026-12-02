'use client';

import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { offlineDb } from '@/lib/offline/db';
import { flushOutboxAndPull } from '@/lib/offline/sync-engine';
import { useSyncState } from '@/lib/offline/sync-state';
import { useAppShell } from '@/components/providers/app-shell-provider';

/** État de synchronisation, affiché sous « Salam » : synchronisé, en attente (avec bouton pour forcer), hors-ligne ou erreur. */
export function SyncBadge({ ziyaraId }: { ziyaraId: string | undefined }) {
  const { lang, isOnline } = useAppShell();
  const isAr = lang === 'ar';
  const pending = useLiveQuery(() => offlineDb.outbox.count(), []) ?? 0;
  const sync = useSyncState();
  const [busy, setBusy] = useState(false);
  const syncing = busy || sync.phase === 'syncing';

  async function force() {
    if (!ziyaraId || syncing) return;
    setBusy(true);
    try {
      await flushOutboxAndPull(ziyaraId);
    } finally {
      setBusy(false);
    }
  }

  const time = sync.lastSyncAt
    ? new Date(sync.lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;
  const cls = 'inline-flex items-center gap-2 text-[14px] font-semibold rounded-full px-3 min-h-9';
  const ok = 'bg-[var(--status-ok-soft)] text-[var(--status-ok)]';
  const warn = 'bg-[var(--status-offline-soft)] text-[var(--status-offline)]';

  let node: React.ReactNode;
  if (!isOnline) {
    node = (
      <span className={`${cls} ${warn}`}>
        {isAr ? 'بدون إنترنت' : 'Hors-ligne'}
        {pending > 0 && <span className="tabular-nums">· {pending} {isAr ? 'في الانتظار' : 'en attente'}</span>}
      </span>
    );
  } else if (syncing) {
    node = <span className={`${cls} ${ok}`}>{isAr ? 'جارٍ المزامنة…' : 'Synchronisation…'}</span>;
  } else if (pending > 0 || sync.phase === 'error') {
    node = (
      <button type="button" onClick={force} className={`${cls} ${warn} min-h-11`}>
        <span aria-hidden="true">⟳</span>
        {pending > 0
          ? isAr ? `${pending} لم تُرسل · اضغط للمزامنة` : `${pending} pas encore synchronisée${pending > 1 ? 's' : ''} · Appuyez pour synchroniser`
          : isAr ? 'اضغط للمزامنة' : 'Appuyez pour synchroniser'}
      </button>
    );
  } else {
    node = (
      <span className={`${cls} ${ok}`}>
        <span aria-hidden="true">✓</span>
        {isAr ? 'تمت المزامنة' : 'Synchronisé'}
        {time && <span className="tabular-nums font-medium opacity-80">· {time}</span>}
      </span>
    );
  }

  return (
    <div className="pt-1 space-y-1" aria-live="polite">
      {node}
      {isOnline && sync.lastError && (
        <div className="text-[13px] text-[var(--status-late)]">{sync.lastError}</div>
      )}
    </div>
  );
}
