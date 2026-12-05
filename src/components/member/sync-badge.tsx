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

  const cls = 'inline-flex items-center gap-1.5 text-[13px] font-semibold rounded-full px-3 min-h-9 whitespace-nowrap';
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
          ? isAr ? `${pending} في الانتظار` : `${pending} en attente`
          : isAr ? 'إعادة المحاولة' : 'Réessayer'}
      </button>
    );
  } else {
    node = (
      <span className={`${cls} ${ok}`}>
        <span aria-hidden="true">✓</span>
        {isAr ? 'تمت المزامنة' : 'Synchronisé'}
      </span>
    );
  }

  return (
    <div className="shrink-0" aria-live="polite">{node}</div>
  );
}
