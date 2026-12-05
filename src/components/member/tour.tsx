'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';

/**
 * Guide pas à pas (coach marks) : fond assombri, zone mise en lumière, flèche et court texte.
 * Démarre seul à la première ouverture ; « Guide de l'application » dans le menu le relance (événement ziyara:tour).
 */

const DONE_KEY = 'ziyara_tour_v1_done';

// Invite d'installation Android/Chrome, capturée dès le chargement.
type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let installEvt: InstallPrompt | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e as InstallPrompt; });
}

type Sheet = 'open' | 'closed' | 'any';
interface Step {
  id: string;
  route?: string;
  target?: string; // valeur de data-tour ; absent = message centré
  sheet?: Sheet; // état voulu du compteur (page Aujourd'hui)
  optional?: boolean; // si la zone n'existe pas, on passe l'étape
  fr: { title: string; body: string };
  ar: { title: string; body: string };
  special?: 'install';
}

const STEPS: Step[] = [
  { id: 'welcome', route: '/', sheet: 'closed',
    fr: { title: 'Bienvenue dans Zaadul Moussafir', body: 'Ce petit guide vous montre l’essentiel en deux minutes. Appuyez sur « Suivant ». Vous pourrez le revoir à tout moment depuis le Menu.' },
    ar: { title: 'مرحبًا بكم في زاد المسافر', body: 'هذا الدليل القصير يعرّفك بالأساسيات في دقيقتين. اضغط «التالي». يمكنك إعادته في أي وقت من القائمة.' } },
  { id: 'install', special: 'install',
    fr: { title: 'Installer l’application', body: '' }, ar: { title: 'تثبيت التطبيق', body: '' } },
  { id: 'progress', route: '/', target: 'progress', sheet: 'closed', optional: true,
    fr: { title: 'Ma progression', body: 'Le pourcentage de vos zikr faits pour le jour choisi.' },
    ar: { title: 'تقدّمي', body: 'نسبة ما أنجزته من أذكار في اليوم المختار.' } },
  { id: 'days', route: '/', target: 'days', sheet: 'closed', optional: true,
    fr: { title: 'Le jour', body: 'Touchez un jour pour voir ses zikr. Par défaut, c’est aujourd’hui.' },
    ar: { title: 'اليوم', body: 'المس يومًا لترى أذكاره. افتراضيًا يظهر اليوم الحالي.' } },
  { id: 'zikr', route: '/', target: 'zikr-card', sheet: 'closed', optional: true,
    fr: { title: 'Vos zikr', body: 'Chaque carte montre « Ma part » (le nombre qui vous a été attribué) et ce qu’il reste. Touchez une carte pour l’ouvrir : on l’ouvre ensemble.' },
    ar: { title: 'أذكارك', body: 'كل بطاقة تُظهر «حصتي» (العدد المسند إليك) وما تبقّى. المس البطاقة لفتحها، سنفتحها معًا.' } },
  { id: 'plus', route: '/', target: 'sheet-plus', sheet: 'open', optional: true,
    fr: { title: 'Compter', body: 'Touchez ce gros bouton à chaque zikr : +1 à chaque fois.' },
    ar: { title: 'العدّ', body: 'المس هذا الزر الكبير مع كل ذكر: +1 في كل مرة.' } },
  { id: 'quick', route: '/', target: 'sheet-quick', sheet: 'open', optional: true,
    fr: { title: 'Ajouter vite', body: 'Ces boutons ajoutent un paquet d’un coup. La flèche à gauche annule le dernier ajout.' },
    ar: { title: 'إضافة سريعة', body: 'هذه الأزرار تضيف دفعة واحدة. السهم على اليسار يلغي آخر إضافة.' } },
  { id: 'rest', route: '/', target: 'sheet-rest', sheet: 'open', optional: true,
    fr: { title: 'J’ai fait toute ma part', body: 'Vous avez déjà récité le nombre qui vous était attribué ? Touchez « Valider tout le reste » : votre part est complétée d’un coup.' },
    ar: { title: 'أتممت حصتي', body: 'أتممت العدد المسند إليك؟ المس «إتمام المتبقي» فتكتمل حصتك دفعة واحدة.' } },
  { id: 'free', route: '/', target: 'sheet-free', sheet: 'open', optional: true,
    fr: { title: 'Un nombre précis', body: 'Ou tapez le nombre exact que vous avez fait, puis « Ajouter ».' },
    ar: { title: 'عدد محدد', body: 'أو اكتب العدد الذي أنجزته بالضبط ثم «أضف».' } },
  { id: 'save', route: '/', target: 'sheet-save', sheet: 'open', optional: true,
    fr: { title: 'Enregistrer', body: 'Toujours finir par « Enregistrer ». Sans réseau, c’est gardé sur le téléphone et envoyé dès que la connexion revient.' },
    ar: { title: 'حفظ', body: 'اختم دائمًا بـ«حفظ». بدون إنترنت يُحفظ على الهاتف ويُرسل عند عودة الاتصال.' } },
  { id: 'infos', route: '/', target: 'infos', sheet: 'closed', optional: true,
    fr: { title: 'Informations', body: 'Le programme du voyage, les hôtels, votre chambre et les infos pratiques : formules de ziyara, invocations utiles…' },
    ar: { title: 'معلومات', body: 'برنامج الرحلة والفنادق وغرفتك والمعلومات العملية: صيغ الزيارة والأدعية…' } },
  { id: 'notifs', route: '/', target: 'notifs', sheet: 'closed', optional: true,
    fr: { title: 'Rappels', body: 'Les rappels du gestionnaire arrivent ici. Une pastille rouge signale un nouveau rappel.' },
    ar: { title: 'التذكيرات', body: 'تصل هنا تذكيرات المسؤول. النقطة الحمراء تعني تذكيرًا جديدًا.' } },
  { id: 'nav-coran', route: '/', target: 'nav-coran', sheet: 'closed', optional: true,
    fr: { title: 'Coran', body: 'La lecture du Coran en 30 juz, partagée entre les membres du groupe.' },
    ar: { title: 'القرآن', body: 'ختمة القرآن في 30 جزءًا، موزّعة بين أفراد المجموعة.' } },
  { id: 'coran-mine', route: '/coran', target: 'coran-mine', optional: true,
    fr: { title: 'Mes juz', body: 'Les juz qui vous sont attribués. Quand vous avez fini la lecture, touchez « Terminé ».' },
    ar: { title: 'أجزائي', body: 'الأجزاء المسندة إليك. عند إتمام القراءة المس «أنهيته».' } },
  { id: 'coran-free', route: '/coran', target: 'coran-free', optional: true,
    fr: { title: 'Prendre un juz', body: 'Pas de juz ? Touchez un numéro libre pour le prendre.' },
    ar: { title: 'اختيار جزء', body: 'ليس لديك جزء؟ المس رقمًا حرًّا لأخذه.' } },
  { id: 'push', route: '/notifications', target: 'push', optional: true,
    fr: { title: 'Notifications du téléphone', body: 'Touchez « Activer » pour recevoir les rappels même app fermée. Sur iPhone, l’app doit d’abord être installée sur l’écran d’accueil.' },
    ar: { title: 'إشعارات الهاتف', body: 'المس «تفعيل» لتصلك التذكيرات حتى والتطبيق مغلق. على الآيفون يجب أولًا تثبيت التطبيق على الشاشة الرئيسية.' } },
  { id: 'msg', route: '/messages', target: 'msg-new', optional: true,
    fr: { title: 'Écrire au gestionnaire', body: 'Touchez le nom d’un gestionnaire pour lui écrire. Votre message est privé. Vous pouvez aussi envoyer une photo.' },
    ar: { title: 'راسل المسؤول', body: 'المس اسم المسؤول لمراسلته. رسالتك خاصة، ويمكنك إرسال صورة.' } },
  { id: 'nav-msg', route: '/messages', target: 'nav-messages', optional: true,
    fr: { title: 'Nouveaux messages', body: 'Une pastille rouge ici signale un message non lu.' },
    ar: { title: 'رسائل جديدة', body: 'النقطة الحمراء هنا تعني رسالة غير مقروءة.' } },
  { id: 'menu', route: '/', target: 'menu', sheet: 'closed', optional: true,
    fr: { title: 'Le Menu', body: 'Réserve du groupe, biographies, carte des lieux, historique, profil… et ce guide, à revoir quand vous voulez.' },
    ar: { title: 'القائمة', body: 'احتياطي المجموعة، السير، خريطة الأماكن، السجل، الملف الشخصي… وهذا الدليل متى شئت.' } },
  { id: 'end', route: '/', sheet: 'closed',
    fr: { title: 'C’est parti !', body: 'Bonne ziyara. Qu’Allah l’accepte de chacun de nous.' },
    ar: { title: 'هيا بنا!', body: 'زيارة مباركة، تقبّل الله منّا ومنكم.' } },
];

const q = (id: string) => document.querySelector<HTMLElement>(`[data-tour="${id}"]`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(id: string, ms = 2500): Promise<HTMLElement | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const el = q(id);
    if (el && el.getBoundingClientRect().height > 0) return el;
    await sleep(100);
  }
  return null;
}

async function setSheet(want: Sheet | undefined) {
  if (!want || want === 'any') return;
  const open = !!q('sheet-plus');
  if (want === 'open' && !open) { q('zikr-card')?.click(); await waitFor('sheet-plus', 1500); await sleep(250); }
  if (want === 'closed' && open) { q('sheet-close')?.click(); await sleep(350); }
}

function platform(): 'ios' | 'samsung' | 'android' | 'other' {
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/SamsungBrowser/.test(ua)) return 'samsung';
  if (/Android/.test(ua)) return 'android';
  return 'other';
}
const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

type Rect = { top: number; left: number; width: number; height: number };

export function MemberTour({ isAr, ready }: { isAr: boolean; ready: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [idx, setIdx] = useState<number | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const [busy, setBusy] = useState(false);
  const elRef = useRef<HTMLElement | null>(null);
  const dirRef = useRef(1);
  const [plat, setPlat] = useState<'ios' | 'samsung' | 'android' | 'other'>('other');
  const [canPrompt, setCanPrompt] = useState(false);

  // Démarrage : première ouverture, ou /?tour=1 depuis le menu.
  useEffect(() => {
    if (!ready || idx !== null) return;
    const asked = new URLSearchParams(window.location.search).get('tour') === '1';
    let done = false;
    try { done = localStorage.getItem(DONE_KEY) === '1'; } catch {}
    if (asked || (!done && pathname === '/')) {
      if (asked) window.history.replaceState(null, '', '/');
      const t = setTimeout(() => { dirRef.current = 1; setIdx(0); }, asked ? 300 : 1200);
      return () => clearTimeout(t);
    }
  }, [ready, pathname, idx]);

  useEffect(() => {
    const start = () => { if (window.location.hash === '#guide') window.history.replaceState(null, '', window.location.pathname); dirRef.current = 1; setIdx((i) => (i === null ? 0 : i)); };
    window.addEventListener('ziyara:tour', start);
    return () => window.removeEventListener('ziyara:tour', start);
  }, []);

  const finish = useCallback(async () => {
    try { localStorage.setItem(DONE_KEY, '1'); } catch {}
    setIdx(null); setRect(null); elRef.current = null;
    await setSheet('closed');
  }, []);

  const measure = useCallback(() => {
    const el = elRef.current;
    if (!el) return setRect(null);
    const r = el.getBoundingClientRect();
    const pad = 8;
    setRect({ top: r.top - pad, left: r.left - pad, width: r.width + pad * 2, height: r.height + pad * 2 });
  }, []);

  // Préparer l'étape : bonne page, état du compteur, zone à éclairer.
  useEffect(() => {
    if (idx === null) return;
    let cancelled = false;
    const step = STEPS[idx];
    void (async () => {
      setBusy(true);
      if (step.special === 'install') {
        if (isStandalone()) { setBusy(false); setIdx((i) => (i === null ? i : Math.max(0, Math.min(STEPS.length - 1, i + dirRef.current)))); return; }
        setPlat(platform()); setCanPrompt(!!installEvt);
      }
      if (step.route && window.location.pathname !== step.route) {
        await setSheet('closed');
        router.push(step.route);
        const end = Date.now() + 8000;
        while (window.location.pathname !== step.route && Date.now() < end) await sleep(80);
        await sleep(300);
      }
      if (cancelled) return;
      if (step.route === '/') await setSheet(step.sheet);
      if (cancelled) return;
      if (step.target) {
        const el = await waitFor(step.target);
        if (cancelled) return;
        if (!el) {
          if (step.optional) { setIdx((i) => (i === null ? i : Math.max(0, Math.min(STEPS.length - 1, i + dirRef.current)))); return; }
          elRef.current = null; setRect(null);
        } else {
          el.scrollIntoView({ block: 'center', behavior: 'smooth' });
          await sleep(420);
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

  const installBody = () => {
    const ios = (
      <ol className="list-decimal ps-5 space-y-1.5">
        <li>{isAr ? 'افتح التطبيق في Safari.' : 'Ouvrez l’app dans Safari.'}</li>
        <li>{isAr ? 'المس زر المشاركة (مربع بسهم إلى الأعلى) أسفل الشاشة.' : 'Touchez le bouton Partager (carré avec une flèche vers le haut), en bas de l’écran.'}</li>
        <li>{isAr ? 'اختر «إضافة إلى الشاشة الرئيسية» ثم «إضافة».' : 'Choisissez « Sur l’écran d’accueil », puis « Ajouter ».'}</li>
        <li>{isAr ? 'افتح التطبيق من أيقونته على الشاشة الرئيسية.' : 'Ouvrez ensuite l’app depuis son icône sur l’écran d’accueil.'}</li>
      </ol>
    );
    const samsung = (
      <ol className="list-decimal ps-5 space-y-1.5">
        <li>{isAr ? 'في متصفح سامسونج المس القائمة ≡ أسفل الشاشة.' : 'Dans Samsung Internet, touchez le menu ≡ en bas de l’écran.'}</li>
        <li>{isAr ? 'اختر «إضافة الصفحة إلى» ثم «الشاشة الرئيسية».' : 'Choisissez « Ajouter la page à », puis « Écran d’accueil ».'}</li>
        <li>{isAr ? 'في Chrome: القائمة ⋮ ثم «تثبيت التطبيق».' : 'Avec Chrome : menu ⋮ en haut à droite, puis « Installer l’application » (ou « Ajouter à l’écran d’accueil »).'}</li>
      </ol>
    );
    return (
      <div className="space-y-3 text-[15px] leading-relaxed">
        <p>{isAr ? 'ثبّت التطبيق على الشاشة الرئيسية: يفتح كتطبيق عادي ويعمل بدون إنترنت.' : 'Installez l’app sur l’écran d’accueil : elle s’ouvre comme une vraie application et marche sans réseau.'}</p>
        {canPrompt && (
          <button type="button" onClick={async () => { await installEvt?.prompt(); installEvt = null; setCanPrompt(false); }} className="w-full h-12 rounded-xl bg-[var(--accent-primary)] text-[var(--text-on-accent)] font-semibold">
            {isAr ? 'تثبيت الآن' : 'Installer maintenant'}
          </button>
        )}
        <div className="flex gap-1 bg-[var(--bg-surface)] p-1 rounded-xl">
          {(['ios', 'samsung'] as const).map((p) => {
            const on = (plat === 'ios' ? 'ios' : 'samsung') === p;
            return <button key={p} type="button" onClick={() => setPlat(p)} className={`flex-1 h-10 rounded-lg text-sm font-semibold ${on ? 'bg-[var(--accent-primary)] text-[var(--text-on-accent)]' : ''}`}>{p === 'ios' ? 'iPhone' : 'Samsung / Android'}</button>;
          })}
        </div>
        {plat === 'ios' ? ios : samsung}
      </div>
    );
  };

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
          <button type="button" onClick={finish} className="h-11 px-5 rounded-full bg-[var(--bg-elevated)] text-sm font-semibold shadow-lg">
            {isAr ? 'تخطٍّ الدليل' : 'Passer le guide'}
          </button>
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
          {step.special === 'install' ? installBody() : <p className="text-[15px] leading-relaxed">{txt.body}</p>}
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
