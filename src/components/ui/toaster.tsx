'use client';

import React, { useEffect, useState } from 'react';
import { Check, CloudOff, X } from 'lucide-react';
import { hideToast, subscribeToast, type ToastMsg } from '@/lib/ui/toast';

/** Affiche le message de confirmation en haut de l'écran (au-dessus du contenu, sans le cacher longtemps). */
export function Toaster() {
  const [t, setT] = useState<ToastMsg | null>(null);
  useEffect(() => subscribeToast(setT), []);
  if (!t) return null;
  const color =
    t.tone === 'ok' ? 'bg-[var(--status-ok)] text-white'
    : t.tone === 'pending' ? 'bg-[var(--accent-gold)] text-[var(--text-primary)]'
    : 'bg-[var(--status-late)] text-white';
  return (
    <div className="fixed inset-x-0 top-0 z-[1000] flex justify-center px-4 pointer-events-none" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)' }} role="status" aria-live="polite">
      <div key={t.id} data-testid="toast" className={`anim-toast pointer-events-auto flex items-center gap-3 rounded-2xl ps-3 pe-2 py-2.5 shadow-xl max-w-md w-full ${color}`}>
        <span className="h-8 w-8 shrink-0 rounded-full bg-white/25 flex items-center justify-center">
          {t.tone === 'pending' ? <CloudOff size={18} aria-hidden="true" /> : t.tone === 'error' ? <X size={18} aria-hidden="true" /> : <Check size={18} strokeWidth={3} aria-hidden="true" />}
        </span>
        <span className="flex-1 min-w-0">
          <span className="block font-semibold text-[15px] leading-tight">{t.text}</span>
          {t.detail && <span className="block text-[13px] opacity-90 leading-tight mt-0.5">{t.detail}</span>}
        </span>
        <button type="button" onClick={hideToast} aria-label="Fermer" className="h-9 w-9 shrink-0 rounded-full flex items-center justify-center hover:bg-white/15">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
