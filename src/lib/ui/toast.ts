'use client';

import { offlineDb } from '@/lib/offline/db';

/** Petit message de confirmation en bas de l'écran (un seul à la fois). */
export interface ToastMsg {
  id: number;
  text: string;
  detail?: string;
  tone: 'ok' | 'pending' | 'error';
}

let current: ToastMsg | null = null;
let seq = 0;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<(t: ToastMsg | null) => void>();

function emit() {
  listeners.forEach((l) => l(current));
}

export function subscribeToast(l: (t: ToastMsg | null) => void): () => void {
  listeners.add(l);
  l(current);
  return () => { listeners.delete(l); };
}

function schedule(ms: number) {
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { current = null; emit(); }, ms);
}

export function showToast(t: Omit<ToastMsg, 'id'>, ms = 3500): number {
  current = { ...t, id: ++seq };
  emit();
  schedule(ms);
  return current.id;
}

export function updateToast(id: number, patch: Partial<Omit<ToastMsg, 'id'>>, ms = 2500) {
  if (!current || current.id !== id) return;
  current = { ...current, ...patch };
  emit();
  schedule(ms);
}

export function hideToast() {
  current = null;
  emit();
}

/**
 * Confirme une action enregistrée sur le téléphone, puis indique quand le serveur l'a reçue.
 * Hors connexion : le message le dit clairement (rien n'est perdu, l'envoi se fera au retour du réseau).
 */
export function announceSaved(clientMutationId: string | null, text: string, isAr: boolean) {
  const online = typeof navigator === 'undefined' || navigator.onLine;
  const id = showToast(
    {
      text,
      tone: online ? 'ok' : 'pending',
      detail: online
        ? (isAr ? 'جارٍ الإرسال…' : 'Envoi en cours…')
        : (isAr ? 'محفوظ في الهاتف · سيُرسل عند عودة الشبكة' : 'Enregistré sur le téléphone · envoi au retour du réseau'),
    },
    online ? 8000 : 5000
  );
  if (!online || !clientMutationId) return;
  // Le message passe à « envoyé » dès que l'action a quitté la file d'attente.
  const started = Date.now();
  const check = async () => {
    try {
      const left = await offlineDb.outbox.where('clientMutationId').equals(clientMutationId).count();
      if (left === 0) {
        updateToast(id, { detail: isAr ? 'أُرسل ✓' : 'Envoyé ✓' });
        return;
      }
    } catch { /* lecture impossible : on réessaie */ }
    if (Date.now() - started < 7500) setTimeout(() => void check(), 500);
  };
  setTimeout(() => void check(), 400);
}
