'use client';

import React, { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { offlineDb } from '@/lib/offline/db';

/**
 * Une seule copie de l'app touche à la mémoire du téléphone à la fois.
 *
 * Pourquoi : un onglet en arrière-plan peut être endormi par le navigateur (Samsung Internet notamment)
 * au milieu d'une lecture de la mémoire locale ; celle-ci reste alors verrouillée pour l'onglet utilisé
 * (saisies qui tardent, « délai dépassé »).
 *
 * Deux règles :
 * 1. Quand un onglet devient visible, il le signale aux autres ; ceux-ci démontent l'app et ferment leur
 *    accès à la mémoire, puis affichent « Reprendre ici ».
 * 2. Un onglet caché depuis plus de 3 minutes se met aussi en veille (sans message) ; il se rouvre tout seul
 *    quand on revient dessus.
 */
const CHANNEL = 'ziyara-onglet-actif';
/** Seul l'espace membre (y compris la « Vue Membre » du gestionnaire) est concerné : le gestionnaire
 * peut garder plusieurs onglets d'administration ouverts. */
function isMemberPath(p: string | null): boolean {
  return !!p && !p.startsWith('/admin') && !p.startsWith('/login') && !p.startsWith('/onboarding');
}
const SLEEP_AFTER_MS = 3 * 60 * 1000;

type Mode = 'active' | 'released' | 'asleep';

export function SingleTabGuard({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<Mode>('active');
  const modeRef = useRef<Mode>('active');
  const tabId = useRef<string>('');
  const chanRef = useRef<BroadcastChannel | null>(null);
  const pathname = usePathname();
  const memberRef = useRef(isMemberPath(pathname));
  memberRef.current = isMemberPath(pathname);

  function go(next: Mode) {
    modeRef.current = next;
    setMode(next);
  }

  // Après le démontage de l'app (plus aucune lecture en cours), on ferme l'accès à la mémoire.
  // Il se rouvrira tout seul à la prochaine lecture, une fois l'app remontée.
  useEffect(() => {
    if (mode === 'active') return;
    const t = setTimeout(() => {
      try { offlineDb.close({ disableAutoOpen: false }); } catch { /* déjà fermée */ }
    }, 50);
    return () => clearTimeout(t);
  }, [mode]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    tabId.current = crypto.randomUUID();
    const chan = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null;
    chanRef.current = chan;

    const claim = () => { if (memberRef.current) chan?.postMessage({ type: 'claim', id: tabId.current }); };

    if (chan) {
      chan.onmessage = (ev: MessageEvent) => {
        const d = ev.data as { type?: string; id?: string } | null;
        if (!d || d.id === tabId.current) return;
        if (d.type === 'claim' && modeRef.current === 'active' && memberRef.current) go('released');
        // Un nouvel onglet ouvert en arrière-plan demande qui est actif : l'onglet affiché répond.
        if (d.type === 'ping' && modeRef.current === 'active' && document.visibilityState === 'visible') claim();
      };
    }

    if (document.visibilityState === 'visible') claim();
    else chan?.postMessage({ type: 'ping', id: tabId.current });

    let sleepTimer: ReturnType<typeof setTimeout> | null = null;
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        if (sleepTimer) clearTimeout(sleepTimer);
        sleepTimer = setTimeout(() => {
          if (document.visibilityState === 'hidden' && modeRef.current === 'active' && memberRef.current) go('asleep');
        }, SLEEP_AFTER_MS);
      } else {
        if (sleepTimer) { clearTimeout(sleepTimer); sleepTimer = null; }
        // Retour sur un onglet simplement en veille : il reprend tout seul.
        if (modeRef.current === 'asleep') { go('active'); claim(); }
        else if (modeRef.current === 'active') claim();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (sleepTimer) clearTimeout(sleepTimer);
      chan?.close();
    };
  }, []);

  // En arrivant dans l'espace membre (depuis la connexion ou l'administration), cet onglet devient l'actif.
  useEffect(() => {
    if (isMemberPath(pathname) && modeRef.current === 'active' && document.visibilityState === 'visible') {
      chanRef.current?.postMessage({ type: 'claim', id: tabId.current });
    }
  }, [pathname]);

  if (mode === 'active') return <>{children}</>;
  if (mode === 'asleep') return <div className="min-h-dvh" />;

  const isAr = typeof document !== 'undefined' && document.documentElement.lang === 'ar';
  return (
    <div className="min-h-dvh flex items-center justify-center p-6" role="alertdialog" aria-labelledby="onglet-titre">
      <div className="max-w-sm w-full rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 text-center space-y-4 shadow-lg">
        <h1 id="onglet-titre" className="text-lg font-bold text-[var(--text-primary)]">
          {isAr ? 'التطبيق مفتوح في نافذة أخرى' : "L'app était ouverte ailleurs"}
        </h1>
        <p className="text-[15px] text-[var(--text-secondary)]">
          {isAr
            ? 'لتجنّب التعارض، يعمل التطبيق في نافذة واحدة فقط في كل مرة.'
            : "Pour éviter les blocages, l'app ne fonctionne que dans un seul onglet à la fois."}
        </p>
        <button
          type="button"
          data-testid="reprendre-ici"
          onClick={() => { go('active'); chanRef.current?.postMessage({ type: 'claim', id: tabId.current }); }}
          className="w-full h-14 rounded-2xl bg-[var(--accent-primary)] text-white font-semibold text-[17px]"
        >
          {isAr ? 'المتابعة هنا' : 'Reprendre ici'}
        </button>
      </div>
    </div>
  );
}
