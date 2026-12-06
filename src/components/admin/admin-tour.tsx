'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';

/**
 * Guide pas à pas (coach marks) : fond assombri, zone mise en lumière, flèche et court texte.
 * Guide du gestionnaire. Démarre seul à la première ouverture de /admin ; le bouton « ? » de l'en-tête le relance.
 */

const DONE_KEY = 'ziyara_admin_tour_v1_done';

interface Step {
  id: string;
  route?: string;
  target?: string; // valeur de data-tour ; absent = message centré
  optional?: boolean; // si la zone n'existe pas, on passe l'étape
  fr: { title: string; body: string };
  ar: { title: string; body: string };
}

const STEPS: Step[] = [
  { id: 'welcome', route: '/admin',
    fr: { title: 'Bienvenue dans l’espace gestionnaire', body: 'En 10 étapes, voici comment suivre le groupe et agir. Pour revoir ce guide plus tard : le bouton « ? » en haut.' },
    ar: { title: 'مرحبًا بك في فضاء المسؤول', body: 'في 10 خطوات: كيف تتابع المجموعة وتتصرف. لإعادة هذا الدليل لاحقًا: الزر «؟» في الأعلى.' } },
  { id: 'rubriques', route: '/admin', target: 'adm-rubriques',
    fr: { title: 'Les 4 rubriques', body: 'Suivi (tableau de bord, graphiques), Zikr & Coran, Groupe (voyage, membres, chambres, lieux) et Communication (messages, rappels, informations). Les pages de chaque rubrique s’affichent juste en dessous.' },
    ar: { title: 'الأقسام الأربعة', body: 'المتابعة، الأذكار والقرآن، المجموعة، والتواصل. تظهر صفحات كل قسم تحته مباشرة.' } },
  { id: 'filters', route: '/admin', target: 'adm-filters', optional: true,
    fr: { title: 'Tableau de bord', body: 'Tout se met à jour en direct. Filtrez par jour, par zikr ou par membre : les chiffres et la liste des retards suivent.' },
    ar: { title: 'لوحة المتابعة', body: 'كل شيء يتحدث مباشرة. صفِّ حسب اليوم أو الذكر أو العضو.' } },
  { id: 'late', route: '/admin', target: 'adm-late', optional: true,
    fr: { title: 'Membres en retard', body: 'Touchez un nom pour voir ses retards : jour, zikr et créneau. « Réattribuer » sur une ligne ouvre directement la redistribution, déjà remplie.' },
    ar: { title: 'المتأخرون', body: 'المس اسمًا لترى تأخره: اليوم والذكر والوقت. «إسناد» يفتح إعادة التوزيع جاهزة.' } },
  { id: 'redis', route: '/admin/redistribute', target: 'adm-redis-take', optional: true,
    fr: { title: 'Réattribuer un retard', body: '1. Cochez ce que vous reprenez (une case = une personne, un jour) et la quantité. 2. Plus bas, choisissez à qui le donner : à parts égales ou une quantité par personne. L’aperçu dit quand tout est attribué.' },
    ar: { title: 'إعادة إسناد التأخير', body: '١. حدّد ما تسترجعه والكمية. ٢. في الأسفل اختر من يستلم: بالتساوي أو كمية لكل شخص.' } },
  { id: 'zikr', route: '/admin/zikr', target: 'adm-zikr-new', optional: true,
    fr: { title: 'Créer et attribuer un zikr', body: '« + Nouveau zikr » ouvre un assistant en 4 étapes : Créer, Quoi, Comment (par personne ou total réparti, après les prières ou dans la journée), Qui, puis un résumé avant de valider. Chaque zikr a ses actions : Attribuer, Renommer, Attributions, et sous « ⋯ » : Remettre à zéro, Supprimer.' },
    ar: { title: 'إنشاء ذكر وتعيينه', body: '«+ ذكر جديد» يفتح مساعدًا من 4 خطوات: إنشاء، ماذا، كيف، من، ثم ملخص قبل التأكيد. ولكل ذكر أزراره: تعيين، تعديل الاسم، التعيينات، تصفير، حذف.' } },
  { id: 'coran', route: '/admin/coran', target: 'adm-coran-grid', optional: true,
    fr: { title: 'Coran', body: 'Chaque juz affiche la personne qui l’a. Touchez un ou plusieurs juz, puis « Attribuer à… ». Vert = terminé, or = à lire, rouge = en retard.' },
    ar: { title: 'القرآن', body: 'كل جزء يُظهر صاحبه. المس جزءًا أو أكثر ثم «إسناد إلى…». أخضر = منجز، ذهبي = للقراءة، أحمر = متأخر.' } },
  { id: 'members', route: '/admin/members', target: 'adm-members-add', optional: true,
    fr: { title: 'Membres', body: 'Ajoutez une personne avec son numéro : elle reçoit un mot de passe provisoire. La liste en dessous a une recherche par nom.' },
    ar: { title: 'الأعضاء', body: 'أضف شخصًا برقمه فيتلقى كلمة مرور مؤقتة. القائمة في الأسفل فيها بحث بالاسم.' } },
  { id: 'rappels', route: '/admin/rappels', target: 'adm-rappels', optional: true,
    fr: { title: 'Rappels et messages', body: 'Envoyez un rappel à tout le groupe ou à quelques personnes : il arrive sur leur téléphone avec une pastille rouge. Pour écrire à un seul membre : Communication > Messages > « Écrire à un membre ».' },
    ar: { title: 'التذكيرات والرسائل', body: 'أرسل تذكيرًا للجميع أو لبعضهم فيصل إلى هواتفهم. لمراسلة عضو: التواصل ← الرسائل ← «اكتب إلى مريد».' } },
  { id: 'infos', route: '/admin/informations', target: 'adm-infos', optional: true,
    fr: { title: 'Ce que voient les membres', body: 'Programme, infos pratiques, formules et invocations : modifiez-les ici. Les biographies et les lieux de la carte sont dans les pages voisines. Bonne ziyara !' },
    ar: { title: 'ما يراه الأعضاء', body: 'البرنامج والمعلومات والأدعية تُعدَّل هنا. السير وأماكن الخريطة في الصفحات المجاورة. زيارة مباركة!' } },
];

const q = (id: string) => document.querySelector<HTMLElement>(`[data-tour="${id}"]`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(id: string, ms = 2500): Promise<HTMLElement | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const el = q(id);
    if (el && el.getBoundingClientRect().height > 0) return el;
    await sleep(50);
  }
  return null;
}


type Rect = { top: number; left: number; width: number; height: number };

export function AdminTour({ isAr, ready }: { isAr: boolean; ready: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [idx, setIdx] = useState<number | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const [busy, setBusy] = useState(false);
  const elRef = useRef<HTMLElement | null>(null);
  const dirRef = useRef(1);

  // Démarrage : première ouverture, ou /?tour=1 depuis le menu.
  useEffect(() => {
    if (!ready || idx !== null) return;
    const asked = new URLSearchParams(window.location.search).get('tour') === '1';
    let done = false;
    try { done = localStorage.getItem(DONE_KEY) === '1'; } catch {}
    if (asked || (!done && pathname === '/admin')) {
      if (asked) window.history.replaceState(null, '', '/admin');
      const t = setTimeout(() => { dirRef.current = 1; setIdx(0); }, asked ? 300 : 1200);
      return () => clearTimeout(t);
    }
  }, [ready, pathname, idx]);

  useEffect(() => {
    const start = () => { if (window.location.hash === '#guide') window.history.replaceState(null, '', window.location.pathname); dirRef.current = 1; setIdx((i) => (i === null ? 0 : i)); };
    window.addEventListener('ziyara:admin-tour', start);
    return () => window.removeEventListener('ziyara:admin-tour', start);
  }, []);

  const finish = useCallback(async () => {
    try { localStorage.setItem(DONE_KEY, '1'); } catch {}
    if (window.location.hash === '#guide') window.history.replaceState(null, '', window.location.pathname);
    setIdx(null); setRect(null); elRef.current = null;
  }, []);

  // Précharge toutes les pages du guide dès son ouverture : les étapes suivantes s'affichent plus vite.
  useEffect(() => {
    if (idx === null) return;
    [...new Set(STEPS.map((x) => x.route).filter(Boolean) as string[])].forEach((r) => { try { router.prefetch(r); } catch {} });
  }, [idx === null, router]); // eslint-disable-line react-hooks/exhaustive-deps

  const measure = useCallback(() => {
    const el = elRef.current;
    if (!el) return setRect(null);
    const r = el.getBoundingClientRect();
    const pad = 8;
    // Grande section : on n'éclaire que son haut, pour laisser la place à la bulle en dessous.
    const maxH = Math.round(window.innerHeight * 0.4);
    setRect({ top: r.top - pad, left: r.left - pad, width: r.width + pad * 2, height: Math.min(r.height + pad * 2, maxH) });
  }, []);

  // Préparer l'étape : bonne page, état du compteur, zone à éclairer.
  useEffect(() => {
    if (idx === null) return;
    let cancelled = false;
    const step = STEPS[idx];
    void (async () => {
      setBusy(true);
      if (step.route && window.location.pathname !== step.route) {
        router.push(step.route);
        const end = Date.now() + 8000;
        while (window.location.pathname !== step.route && Date.now() < end) await sleep(80);
        await sleep(120);
      }
      if (cancelled) return;
      if (cancelled) return;
      if (step.target) {
        const el = await waitFor(step.target);
        if (cancelled) return;
        if (!el) {
          if (step.optional) { setIdx((i) => (i === null ? i : Math.max(0, Math.min(STEPS.length - 1, i + dirRef.current)))); return; }
          elRef.current = null; setRect(null);
        } else {
          // La page peut encore charger du contenu au-dessus : on recale jusqu'à ce que la zone soit stable.
          for (let k = 0; k < 4; k++) {
            const r0 = el.getBoundingClientRect();
            const tall = r0.height > window.innerHeight * 0.4;
            const want = tall ? 200 : (window.innerHeight - r0.height) / 2;
            if (Math.abs(r0.top - want) < 24) break;
            window.scrollTo({ top: window.scrollY + r0.top - want, behavior: 'auto' });
            await sleep(220);
            if (cancelled) return;
          }
          await sleep(80);
          if (cancelled) return;
          elRef.current = el; measure();
        }
      } else { elRef.current = null; setRect(null); }
      setBusy(false);
    })();
    return () => { cancelled = true; };
  }, [idx, router, measure]);

  useLayoutEffect(() => {
    if (idx === null) return;
    const on = () => measure();
    window.addEventListener('resize', on);
    window.addEventListener('scroll', on, true);
    const iv = setInterval(on, 500);
    return () => { window.removeEventListener('resize', on); window.removeEventListener('scroll', on, true); clearInterval(iv); };
  }, [idx, measure]);

  if (idx === null) return null;
  const step = STEPS[idx];
  const txt = isAr ? step.ar : step.fr;
  const last = idx === STEPS.length - 1;
  const go = (d: number) => { dirRef.current = d; elRef.current = null; setIdx((i) => (i === null ? i : Math.max(0, Math.min(STEPS.length - 1, i + d)))); };

  // Placement de la bulle : sous la zone s'il y a la place, sinon au-dessus.
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 400;
  const bubbleW = Math.min(360, vw - 24);
  const below = rect ? rect.top + rect.height + 260 < vh || rect.top < 260 : false;
  const bubbleTop = rect ? (below ? Math.min(rect.top + rect.height + 22, vh - 230) : Math.max(12, rect.top - 22)) : vh / 2;
  const cx = rect ? rect.left + rect.width / 2 : vw / 2;
  const bubbleLeft = Math.max(12, Math.min(vw - bubbleW - 12, cx - bubbleW / 2));


  return (
    <div className="fixed inset-0 z-[1000]" dir={isAr ? 'rtl' : 'ltr'} role="dialog" aria-modal="true" aria-label={txt.title}>
      {/* Fond sombre + zone éclairée (le trou est fait par l'ombre portée). */}
      {rect && !busy ? (
        <div
          className="absolute rounded-2xl pointer-events-none transition-all duration-300 ease-out"
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height, boxShadow: '0 0 0 9999px rgba(10,16,12,.72)', outline: '2.5px solid var(--hero-accent)' }}
        />
      ) : (
        <div className="absolute inset-0" style={{ background: 'rgba(10,16,12,.72)' }} />
      )}
      {/* Bloque les touches sur l'app pendant le guide. */}
      <div className="absolute inset-0" onClick={(e) => e.stopPropagation()} />

      {rect && !busy && (
        <svg className="absolute pointer-events-none" style={{ left: cx - 14, top: below ? rect.top + rect.height + 2 : rect.top - 24, transform: below ? 'none' : 'rotate(180deg)' }} width="28" height="22" viewBox="0 0 28 22">
          <path d="M14 2 L26 20 H2 Z" fill="var(--bg-elevated)" />
        </svg>
      )}

      {busy && (
        <div className="absolute inset-x-0 bottom-24 flex justify-center">
          <div className="flex items-center gap-3 h-12 ps-4 pe-1.5 rounded-full bg-[var(--bg-elevated)] shadow-lg">
            <span className="h-5 w-5 rounded-full border-2 border-[var(--accent-primary)] border-t-transparent animate-spin" aria-hidden="true" />
            <span className="text-sm font-semibold">{isAr ? 'جارٍ التحميل…' : 'Chargement…'}</span>
            <button type="button" onClick={finish} className="h-9 px-3 rounded-full text-sm font-semibold text-[var(--text-secondary)]">
              {isAr ? 'تخطٍّ' : 'Passer'}
            </button>
          </div>
        </div>
      )}
      {!busy && (
        <div
          className="absolute rounded-2xl bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-2xl p-5 space-y-3"
          style={rect
            ? { width: bubbleW, left: bubbleLeft, top: below ? bubbleTop : undefined, bottom: below ? undefined : vh - bubbleTop }
            : { width: bubbleW, left: (vw - bubbleW) / 2, top: '50%', transform: 'translateY(-50%)', maxHeight: '86dvh', overflowY: 'auto' }}
        >
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold flex-1">{txt.title}</h2>
            <span className="text-xs font-semibold text-[var(--text-secondary)] tabular-nums" dir="ltr">{idx + 1} / {STEPS.length}</span>
          </div>
          <p className="text-[15px] leading-relaxed">{txt.body}</p>
          <div className="flex items-center gap-2 pt-1">
            {!last && (
              <button type="button" onClick={finish} className="h-11 px-2 text-sm font-semibold text-[var(--text-secondary)]">
                {isAr ? 'تخطٍّ' : 'Passer'}
              </button>
            )}
            <span className="flex-1" />
            {idx > 0 && (
              <button type="button" onClick={() => go(-1)} className="h-11 px-4 rounded-xl border-[1.5px] border-[var(--border-subtle)] text-sm font-semibold">
                {isAr ? 'السابق' : 'Précédent'}
              </button>
            )}
            <button type="button" onClick={() => (last ? finish() : go(1))} className="h-11 px-5 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] text-sm font-semibold">
              {last ? (isAr ? 'إنهاء' : 'Terminer') : isAr ? 'التالي' : 'Suivant'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
