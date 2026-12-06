'use client';

import React, { useEffect } from 'react';
import { Check } from 'lucide-react';

export type Celebration = { kind: 'card'; title: string } | { kind: 'day' } | { kind: 'khatma'; cycle: number };

/** Moments de réussite : petit message pour une carte, panneau pour la journée ou la khatma. */
export function Celebrate({ c, isAr, onClose }: { c: Celebration | null; isAr: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!c) return;
    try { navigator.vibrate?.(c.kind === 'card' ? 25 : [30, 60, 30]); } catch {}
    if (c.kind === 'card') { const t = setTimeout(onClose, 2600); return () => clearTimeout(t); }
  }, [c, onClose]);
  if (!c) return null;

  if (c.kind === 'card') {
    return (
      <div className="fixed inset-x-0 bottom-24 z-[900] flex justify-center px-4 pointer-events-none" role="status">
        <div className="anim-toast flex items-center gap-3 rounded-full bg-[var(--status-ok)] text-white ps-2 pe-5 h-12 shadow-xl">
          <span className="anim-pop h-8 w-8 rounded-full bg-white/20 flex items-center justify-center"><Check size={20} strokeWidth={3} aria-hidden="true" /></span>
          <span className="font-semibold text-[15px]">{c.title} · {isAr ? 'ما شاء الله' : 'terminé'}</span>
        </div>
      </div>
    );
  }

  const title = c.kind === 'day' ? (isAr ? 'أتممت حصتك لهذا اليوم' : 'Votre part du jour est accomplie') : (isAr ? `أتمّت المجموعة الختمة ${c.cycle}` : `Le groupe a terminé le Coran n° ${c.cycle}`);
  return (
    <div className="fixed inset-0 z-[1100]" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/45" onClick={onClose} />
      <div className="sheet-up absolute inset-x-0 bottom-0 mx-auto max-w-lg rounded-t-3xl bg-[var(--bg-elevated)] px-6 pt-8 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-center shadow-2xl">
        <div className="anim-pop mx-auto h-20 w-20 rounded-full bg-[var(--status-ok)] text-white flex items-center justify-center shadow-lg">
          <Check size={44} strokeWidth={3} aria-hidden="true" />
        </div>
        <div className="mt-4 font-arabic-script text-3xl font-bold text-[var(--accent-gold-text)]" lang="ar" dir="rtl">ما شاء الله</div>
        <h2 className="mt-2 text-xl font-bold">{title}</h2>
        <p className="mt-2 text-[15px] text-[var(--text-secondary)]">
          {isAr ? 'تقبّل الله منّا ومنكم.' : 'Qu’Allah l’accepte de nous et de vous.'}
        </p>
        <button type="button" onClick={onClose} className="mt-6 h-12 w-full rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold">
          {isAr ? 'آمين' : 'Amine'}
        </button>
      </div>
    </div>
  );
}
