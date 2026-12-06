'use client';

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/**
 * Remplace les boîtes système (confirm / prompt / alert) par un panneau qui monte du bas.
 * Usage : `if (!(await confirmSheet('Supprimer ?', { danger: true }))) return;`
 */
type Req =
  | { kind: 'confirm'; message: string; confirmLabel?: string; danger?: boolean; resolve: (v: boolean) => void }
  | { kind: 'prompt'; message: string; defaultValue?: string; resolve: (v: string | null) => void }
  | { kind: 'alert'; message: string; resolve: () => void };

let current: Req | null = null;
const listeners = new Set<() => void>();
const set = (r: Req | null) => { current = r; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

const looksDanger = (m: string) => /supprim|effac|retir|annuler cette|حذف|مسح|إلغاء/i.test(m);

export function confirmSheet(message: string, opts?: { confirmLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => set({ kind: 'confirm', message, confirmLabel: opts?.confirmLabel, danger: opts?.danger ?? looksDanger(message), resolve }));
}
export function promptSheet(message: string, defaultValue?: string): Promise<string | null> {
  return new Promise((resolve) => set({ kind: 'prompt', message, defaultValue, resolve }));
}
export function alertSheet(message: string): Promise<void> {
  return new Promise((resolve) => set({ kind: 'alert', message, resolve }));
}

export function SheetDialogHost() {
  const req = useSyncExternalStore(subscribe, () => current, () => null);
  const [shown, setShown] = useState(false);
  const [val, setVal] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const isAr = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';

  useEffect(() => {
    if (!req) { setShown(false); return; }
    setVal(req.kind === 'prompt' ? req.defaultValue ?? '' : '');
    const t = requestAnimationFrame(() => setShown(true));
    const f = setTimeout(() => (req.kind === 'prompt' ? inputRef.current?.focus() : okRef.current?.focus()), 220);
    return () => { cancelAnimationFrame(t); clearTimeout(f); };
  }, [req]);

  if (!req) return null;

  const close = (result: 'ok' | 'cancel') => {
    const r = req;
    setShown(false);
    setTimeout(() => {
      set(null);
      if (r.kind === 'confirm') r.resolve(result === 'ok');
      else if (r.kind === 'prompt') r.resolve(result === 'ok' ? val : null);
      else r.resolve();
    }, 180);
  };
  const danger = req.kind === 'confirm' && req.danger;
  const okLabel = req.kind === 'confirm' ? (req.confirmLabel ?? (danger ? (isAr ? 'تأكيد' : 'Confirmer') : (isAr ? 'نعم' : 'Oui'))) : (isAr ? 'حسنًا' : 'OK');

  return (
    <div className="fixed inset-0 z-[1200]" role="dialog" aria-modal="true" aria-label={req.message.slice(0, 80)} onKeyDown={(e) => { if (e.key === 'Escape') close('cancel'); }}>
      <div className={`absolute inset-0 bg-black/45 transition-opacity duration-200 ${shown ? 'opacity-100' : 'opacity-0'}`} onClick={() => close('cancel')} />
      <div className={`absolute inset-x-0 bottom-0 mx-auto max-w-lg rounded-t-3xl bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-2xl px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] transition-transform duration-200 ease-out ${shown ? 'translate-y-0' : 'translate-y-full'}`}>
        <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-[var(--border-subtle)]" aria-hidden="true" />
        <p className="text-[16px] leading-relaxed whitespace-pre-line">{req.message}</p>
        {req.kind === 'prompt' && (
          <input ref={inputRef} value={val} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') close('ok'); }}
            className="mt-4 w-full h-12 px-3 rounded-xl border-[1.5px] border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-base" />
        )}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-2">
          {req.kind !== 'alert' && (
            <button type="button" onClick={() => close('cancel')} className="order-2 sm:order-1 h-12 w-full rounded-xl border-[1.5px] border-[var(--border-subtle)] font-semibold">
              {isAr ? 'إلغاء' : 'Annuler'}
            </button>
          )}
          <button ref={okRef} type="button" onClick={() => close('ok')}
            className={`order-1 sm:order-2 h-12 w-full rounded-xl font-semibold ${danger ? 'bg-[var(--status-late)] text-white' : 'bg-[var(--accent-primary)] text-[var(--text-on-accent)]'}`}>
            {okLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
