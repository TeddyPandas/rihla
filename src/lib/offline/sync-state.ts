'use client';

import { useSyncExternalStore } from 'react';

/** État de synchronisation partagé (lu par l'indicateur sous « Salam », la bannière et le Profil). */
export type SyncPhase = 'idle' | 'syncing' | 'error';
export interface SyncState {
  phase: SyncPhase;
  lastSyncAt: number | null;
  lastError: string | null;
  rejected: number;
}

const LAST_KEY = 'ziyara_last_sync';
const LOG_KEY = 'ziyara_sync_log';
const MAX_LOG = 120;

function readLast(): number | null {
  try {
    const v = Number(localStorage.getItem(LAST_KEY));
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}

let state: SyncState = { phase: 'idle', lastSyncAt: null, lastError: null, rejected: 0 };
let hydrated = false;
const listeners = new Set<() => void>();

export function getSyncState(): SyncState {
  if (!hydrated && typeof window !== 'undefined') {
    hydrated = true;
    state = { ...state, lastSyncAt: readLast() };
  }
  return state;
}

export function setSyncState(patch: Partial<SyncState>) {
  state = { ...getSyncState(), ...patch };
  if (patch.lastSyncAt) {
    try { localStorage.setItem(LAST_KEY, String(patch.lastSyncAt)); } catch { /* ignore */ }
  }
  listeners.forEach((l) => l());
}

const SERVER_SNAPSHOT: SyncState = { phase: 'idle', lastSyncAt: null, lastError: null, rejected: 0 };

export function useSyncState(): SyncState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    getSyncState,
    () => SERVER_SNAPSHOT
  );
}

export interface LogLine { t: number; msg: string }

export function syncLog(msg: string) {
  try {
    const arr: LogLine[] = JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
    arr.push({ t: Date.now(), msg: msg.slice(0, 300) });
    localStorage.setItem(LOG_KEY, JSON.stringify(arr.slice(-MAX_LOG)));
  } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function readSyncLog(): LogLine[] {
  try { return JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch { return []; }
}

export function clearSyncLog() {
  try { localStorage.removeItem(LOG_KEY); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}
