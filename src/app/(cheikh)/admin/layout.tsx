'use client';

import { Moon, Sun } from 'lucide-react';
import React from 'react';
import Link from 'next/link';
import { AdminTour } from '@/components/admin/admin-tour';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { getManagedZiyara } from '@/lib/ziyara/current';
import { useUnreadMessages } from '@/lib/messages/use-unread';
import { useAppShell } from '@/components/providers/app-shell-provider';
import { syncPushSubscription } from '@/lib/push/client';

export default function CheikhAdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { lang, setLang, theme, toggleTheme, palette, setPalette } = useAppShell();
  const isAr = lang === 'ar';
  const [zid, setZid] = useState<string | null>(null);
  const [zinfo, setZinfo] = useState<{ title: string; active: boolean } | null>(null);
  useEffect(() => { (async () => { const z = await getManagedZiyara<{ id: string; title_fr: string; is_active: boolean }>(createClient(), 'id, title_fr, is_active'); if (z) { setZid(z.id); setZinfo({ title: z.title_fr, active: z.is_active }); } })(); }, [pathname]);
  const unreadMsgs = useUnreadMessages(zid);
  // Téléphone du gestionnaire qui a accepté les notifications mais inconnu du serveur : on le réenregistre (une fois).
  useEffect(() => {
    if (!zid) return;
    void (async () => {
      const sb = createClient();
      const { data: { session } } = await sb.auth.getSession();
      if (!session?.user) return;
      const { data } = await sb.from('group_members').select('id').eq('ziyara_id', zid).eq('user_id', session.user.id).maybeSingle();
      if (data?.id) await syncPushSubscription(data.id as string);
    })();
  }, [zid]);

  // Rubriques : 4 entrées principales, chacune avec ses pages.
  const groups = [
    {
      key: 'suivi',
      label: isAr ? 'المتابعة' : 'Suivi',
      tabs: [
        { href: '/admin', label: isAr ? 'لوحة المتابعة' : 'Tableau de bord' },
        { href: '/admin/suivi', label: isAr ? 'المتابعة العامة' : 'Suivi global' },
        { href: '/admin/analytics', label: isAr ? 'الإحصائيات' : 'Graphiques' },
      ],
    },
    {
      key: 'zikr',
      label: isAr ? 'الذكر والقرآن' : 'Zikr & Coran',
      tabs: [
        { href: '/admin/zikr', label: isAr ? 'الأذكار والأهداف' : 'Zikr & Objectifs' },
        { href: '/admin/coran', label: isAr ? 'القرآن' : 'Coran' },
        { href: '/admin/redistribute', label: isAr ? 'إعادة التوزيع' : 'Redistribution' },
      ],
    },
    {
      key: 'groupe',
      label: isAr ? 'المجموعة' : 'Groupe',
      tabs: [
        { href: '/admin/voyage', label: isAr ? 'الرحلة' : 'Voyage' },
        { href: '/admin/members', label: isAr ? 'الأعضاء' : 'Membres' },
        { href: '/admin/chambres', label: isAr ? 'الغرف' : 'Chambres' },
        { href: '/admin/lieux', label: isAr ? 'الأماكن' : 'Lieux (carte)' },
      ],
    },
    {
      key: 'com',
      label: isAr ? 'التواصل' : 'Communication',
      tabs: [
        { href: '/admin/messages', label: isAr ? 'الرسائل' : 'Messages' },
        { href: '/admin/rappels', label: isAr ? 'تذكيرات' : 'Rappels' },
        { href: '/admin/informations', label: isAr ? 'المعلومات' : 'Informations' },
        { href: '/admin/biographies', label: isAr ? 'السير' : 'Biographies' },
      ],
    },
  ];
  const isIn = (href: string) => (href === '/admin' ? pathname === '/admin' : pathname === href || pathname.startsWith(href + '/'));
  const activeGroup = groups.find((g) => g.tabs.some((t) => isIn(t.href))) ?? groups[0];

  const chip =
    'h-11 min-w-11 px-3.5 rounded-xl border-[1.5px] border-white/25 text-sm font-semibold flex items-center justify-center text-[var(--hero-text)] hover:bg-white/10 transition-colors';

  return (
    <div className="min-h-dvh flex flex-col pb-12">
      <header className="sticky top-0 z-30 bg-[var(--hero-bg)] text-[var(--hero-text)] safe-top shadow-sm">
        <div className="max-w-5xl mx-auto px-4 pt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img src="/logo-zaadul-moussafir.png" width={40} height={40} alt="" className="h-10 w-10 rounded-xl shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--hero-accent)]">
                {isAr ? 'فضاء المسؤول' : 'Espace Gestionnaire'}
              </div>
              <h1 className="text-lg font-semibold leading-tight truncate">
                {isAr ? 'زاد المسافر' : 'Zaadul Moussafir'}
              </h1>
              {zinfo && (
                <Link href="/admin/voyage" className="text-xs text-[var(--hero-text)]/80 truncate block">
                  {isAr ? 'الرحلة: ' : 'Voyage géré : '}<span className="font-semibold">{zinfo.title}</span>
                  {!zinfo.active && <span className="ms-1.5 px-1.5 rounded bg-[var(--status-late)] text-white font-semibold">{isAr ? 'غير نشطة' : 'non actif'}</span>}
                </Link>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link href="/" className={chip}>
              {isAr ? 'واجهة المريد' : 'Vue Membre'}
            </Link>
            <button type="button" data-tour="adm-guide" onClick={() => window.dispatchEvent(new Event('ziyara:admin-tour'))} aria-label={isAr ? 'الدليل' : 'Guide'} title={isAr ? 'الدليل' : 'Guide'} className={chip}>?</button>
            <button
              type="button"
              onClick={() => setPalette(palette === 'A' ? 'B' : 'A')}
              aria-label={isAr ? 'تبديل الألوان' : 'Changer de palette'}
              title={isAr ? 'تبديل الألوان' : 'Changer de palette'}
              className={chip}
            >
              <span className="h-5 w-5 rounded-full border border-white/40" style={{ background: 'linear-gradient(135deg, var(--hero-bg) 50%, var(--hero-accent) 50%)' }} />
            </button>
            <button type="button" onClick={() => setLang(isAr ? 'fr' : 'ar')} lang={isAr ? 'fr' : 'ar'} className={chip}>
              {isAr ? 'FR' : 'عربي'}
            </button>
            <button type="button" onClick={toggleTheme} aria-label={isAr ? 'تغيير المظهر' : 'Changer de thème'} className={chip}>
              {theme === 'light' ? <Moon size={18} aria-hidden="true" /> : <Sun size={18} aria-hidden="true" />}
            </button>
          </div>
        </div>

        <nav data-tour="adm-rubriques" aria-label="Rubriques" className="max-w-5xl mx-auto grid grid-cols-4 gap-1 px-4 pt-3">
          {groups.map((g) => {
            const active = g.key === activeGroup.key;
            return (
              <Link
                key={g.key}
                href={g.tabs[0].href}
                aria-current={active ? 'true' : undefined}
                className={`h-11 px-1 rounded-xl text-[13px] sm:text-sm font-semibold flex items-center justify-center text-center leading-tight transition-colors ${
                  active ? 'bg-[var(--bg-canvas)] text-[var(--text-primary)]' : 'text-[var(--hero-text)]/80 hover:bg-white/10'
                }`}
              >
                {g.label}
                {g.key === 'com' && unreadMsgs > 0 && <span className="ms-1 min-w-5 h-5 px-1 rounded-full bg-[var(--status-late)] text-white text-[11px] font-bold flex items-center justify-center tabular-nums">{unreadMsgs}</span>}
              </Link>
            );
          })}
        </nav>
        <nav aria-label="Pages de la rubrique" className="max-w-5xl mx-auto flex gap-1 overflow-x-auto px-4 pt-2 no-scrollbar">
          {activeGroup.tabs.map((tab) => {
            const active = isIn(tab.href);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className={`shrink-0 h-10 px-4 rounded-t-xl text-sm font-semibold flex items-center transition-colors ${
                  active ? 'bg-[var(--bg-canvas)] text-[var(--text-primary)]' : 'text-[var(--hero-text)]/75 hover:text-[var(--hero-text)]'
                }`}
              >
                {tab.label}
                {tab.href === '/admin/messages' && unreadMsgs > 0 && <span className="ms-1.5 min-w-5 h-5 px-1 rounded-full bg-[var(--status-late)] text-white text-[11px] font-bold flex items-center justify-center tabular-nums">{unreadMsgs}</span>}
              </Link>
            );
          })}
        </nav>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 pt-5">{children}</main>
      <AdminTour isAr={isAr} ready={!!zid} />
    </div>
  );
}
