'use client';

import { useEffect, useState } from 'react';
import { getFesCurrentTime, getFesTodayDate } from './fes-schedule';

/**
 * Date et heure de Fès qui avancent toutes seules : recalculées toutes les 30 secondes et au retour
 * dans l'application (une app restée ouverte la nuit doit passer au nouveau jour à son réveil).
 */
export function useFesClock(intervalMs = 30000): { today: string; time: string } {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const iv = setInterval(tick, intervalMs);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(iv);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', tick);
    };
  }, [intervalMs]);
  const d = new Date(now);
  return { today: getFesTodayDate(d), time: getFesCurrentTime(d) };
}
