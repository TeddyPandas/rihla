'use client';

import { BookOpen, BookUser, Bell, CalendarDays, CircleHelp, Download, History, Info, ChevronLeft, Map as MapIcon, Menu, MessageCircle, ShoppingBasket, Sun, User, type LucideIcon } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useUnreadMessages } from '@/lib/messages/use-unread';
import { useNewBadges } from '@/lib/badges/use-badges';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { offlineDb } from '@/lib/offline/db';
import { flushOutboxAndPull, installProfile } from '@/lib/offline/sync-engine';
import { syncPushSubscription } from '@/lib/push/client';
import { useSyncState } from '@/lib/offline/sync-state';
import { SyncBadge } from '@/components/member/sync-badge';
import { Toaster } from '@/components/ui/toaster';
import { MemberTour } from '@/components/member/tour';
import { createClient } from '@/lib/supabase/client';
import { getManagedZiyara, pickMemberRow } from '@/lib/ziyara/current';
import { useAppShell } from '@/components/providers/app-shell-provider';

export default function MemberLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { lang, setLang, isOnline, t } = useAppShell();
  const isAr = lang === 'ar';
  const [syncing, setSyncing] = useState(false);

  const profile = useLiveQuery(() => offlineDb.profile.toCollection().first(), []);
  const outboxCount = useLiveQuery(() => offlineDb.outbox.count(), []) ?? 0;
  const syncState = useSyncState();
  const syncingNow = syncing || syncState.phase === 'syncing';
  const hasPending = outboxCount > 0;

  useEffect(() => {
    async function bootstrapProfile() {
      if (!navigator.onLine) return;
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;

      const { data: rows } = await supabase
        .from('group_members')
        .select('id, ziyara_id, full_name, role, ziyaras(title_fr, title_ar, start_date, end_date, is_active)')
        .eq('user_id', user.id);
      const member = pickMemberRow(rows);

      if (member && member.ziyaras) {
        const z = Array.isArray(member.ziyaras) ? member.ziyaras[0] : member.ziyaras;
        // Remplace le profil (et efface l'ancien voyage du téléphone si le voyage a changé).
        await installProfile({
          memberId: member.id,
          ziyaraId: member.ziyara_id,
          ziyaraTitleFr: z.title_fr,
          ziyaraTitleAr: z.title_ar,
          startDate: z.start_date,
          endDate: z.end_date,
          fullName: member.full_name || '',
          role: member.role,
        });
        // Téléphone qui a accepté les notifications mais inconnu du serveur : on le réenregistre.
        void syncPushSubscription(member.id);
        setSyncing(true);
        try {
          await flushOutboxAndPull(member.ziyara_id);
        } catch (err) {
          console.error('[sync] échec', err);
        } finally {
          setSyncing(false);
        }
      }
    }
    void bootstrapProfile();
  }, []);

  useEffect(() => {
    if (!profile?.ziyaraId) return;
    const triggerSync = async () => {
      if (!navigator.onLine) return;
      setSyncing(true);
      try {
        await flushOutboxAndPull(profile.ziyaraId);
      } catch (err) {
        console.error('[sync] échec', err);
      } finally {
        setSyncing(false);
      }
    };

    if (isOnline) void triggerSync();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void triggerSync();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [isOnline, profile?.ziyaraId]);

  // Nouveaux essais automatiques : tant qu'il reste des saisies à envoyer et que le réseau est là,
  // on retente peu après la reconnexion, puis toutes les 15 secondes.
  useEffect(() => {
    if (!profile?.ziyaraId || !isOnline || !hasPending) return;
    const id = profile.ziyaraId;
    const first = setTimeout(() => { void flushOutboxAndPull(id); }, 1500);
    const iv = setInterval(() => { void flushOutboxAndPull(id); }, 15000);
    return () => { clearTimeout(first); clearInterval(iv); };
  }, [isOnline, hasPending, profile?.ziyaraId]);

  // Tant que l'app est affichée, les objectifs sont relus chaque minute (une attribution faite par le
  // gestionnaire apparaît sans recharger la page).
  useEffect(() => {
    if (!profile?.ziyaraId || !isOnline) return;
    const id = profile.ziyaraId;
    const iv = setInterval(() => {
      if (document.visibilityState === 'visible') void flushOutboxAndPull(id);
    }, 60000);
    return () => clearInterval(iv);
  }, [isOnline, profile?.ziyaraId]);

  // Dès la première visite avec du réseau, on charge les pages principales pour
  // que le service worker les garde et qu'elles s'ouvrent ensuite hors ligne.
  useEffect(() => {
    if (!isOnline || !('serviceWorker' in navigator)) return;
    let cancelled = false;
    void navigator.serviceWorker.ready.then(async () => {
      for (const path of ['/', '/pot', '/informations', '/historique', '/notifications', '/biographie', '/profil', '/coran', '/export', '/messages', '/carte']) {
        if (cancelled) return;
        try {
          await fetch(path, { credentials: 'include' });
        } catch {}
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOnline]);

  const [menuOpen, setMenuOpen] = useState(false);
  const unreadMsgs = useUnreadMessages(profile?.ziyaraId);
  const { coran: juzBadge, notifs: notifBadge, names: namesBadge } = useNewBadges(profile?.ziyaraId, pathname, profile?.memberId);
  // La pastille « Coran » compte les nouveaux juz et les noms à prier pas encore vus.
  const coranBadge = juzBadge + namesBadge;
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const svg = (Icon: LucideIcon, size = 24) => <Icon size={size} strokeWidth={1.9} aria-hidden="true" />;
  const ICONS = {
    sun: Sun, basket: ShoppingBasket, info: Info, cal: CalendarDays, history: History, bell: Bell, user: User,
    chat: MessageCircle, book: BookOpen, bio: BookUser, map: MapIcon, help: CircleHelp, download: Download, menu: Menu,
  };

  const navItems = [
    { href: '/', label: isAr ? 'اليوم' : "Aujourd'hui", icon: ICONS.sun },
    { href: '/messages', label: isAr ? 'الرسائل' : 'Messages', icon: ICONS.chat, badge: unreadMsgs },
    { href: '/coran', label: isAr ? 'القرآن' : 'Coran', icon: ICONS.book, badge: coranBadge },
  ];
  const drawerItems = [
    { href: '/pot', label: isAr ? 'احتياطي المجموعة' : 'Réserve du groupe', icon: ICONS.basket },
    { href: '/informations', label: isAr ? 'معلومات' : 'Informations', icon: ICONS.info },
    { href: '/carte', label: isAr ? 'الخريطة' : 'Carte des lieux', icon: ICONS.map },
    { href: '/export', label: isAr ? 'تصدير أذكاري' : 'Exporter mes zikr', icon: ICONS.download },
    { href: '/historique', label: t.navHistory, icon: ICONS.history },
    { href: '/notifications', label: isAr ? 'التنبيهات والتذكيرات' : 'Notifications et rappels', icon: ICONS.bell, badge: notifBadge },
    { href: '/biographie', label: isAr ? 'السير' : 'Biographies', icon: ICONS.bio },
    { href: '/profil', label: t.navProfile, icon: ICONS.user },
    { href: '/#guide', label: isAr ? 'دليل التطبيق' : 'Guide de l’application', icon: ICONS.help },
  ];
  const menuActive = drawerItems.some((d) => pathname.startsWith(d.href));

  return (
    <div className="min-h-dvh flex flex-col pb-28">
      {(!isOnline || outboxCount > 0 || syncingNow) && (
        <div
          role="status"
          className={`safe-top sticky top-0 z-30 px-4 py-2.5 text-sm font-medium flex items-center justify-center gap-2 ${
            !isOnline
              ? 'bg-[var(--status-offline-soft)] text-[var(--status-offline)]'
              : 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
          }`}
        >
          {!isOnline ? t.offline : syncingNow ? t.syncing : null}
          {outboxCount > 0 && (
            <span className="tabular-nums font-semibold">
              {isOnline && !syncingNow ? '' : '· '}
              {outboxCount} {t.pendingMutations}
            </span>
          )}
        </div>
      )}

      <main className="flex-1 max-w-lg md:max-w-2xl w-full mx-auto px-5 pt-4 safe-top">
        <div className="mb-5 space-y-1">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <img src="/logo-zaadul-moussafir.png" width={36} height={36} alt="" className="h-9 w-9 rounded-xl shrink-0" />
              <div className="text-sm text-[var(--text-secondary)] truncate">
                {profile ? (isAr ? profile.ziyaraTitleAr : profile.ziyaraTitleFr) : t.appName}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {profile?.role === 'cheikh' && (
                <Link
                  href="/admin"
                  className="h-10 px-3.5 rounded-xl bg-[var(--accent-gold-soft)] text-[var(--accent-gold-text)] text-sm font-semibold flex items-center"
                >
                  {t.navAdmin}
                </Link>
              )}
              <button
                type="button"
                onClick={() => setLang(isAr ? 'fr' : 'ar')}
                lang={isAr ? 'fr' : 'ar'}
                className="h-10 px-3.5 rounded-xl border-[1.5px] border-[var(--border-subtle)] text-sm font-semibold"
              >
                {isAr ? 'FR' : 'عربي'}
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="text-[26px] font-semibold leading-tight min-w-0 truncate">
              {profile?.fullName
                ? isAr
                  ? `السلام عليكم، ${profile.fullName}`
                  : `Salam, ${profile.fullName.split(' ')[0]}`
                : t.appName}
            </div>
            <SyncBadge ziyaraId={profile?.ziyaraId} />
          </div>
          {syncState.lastError && isOnline && <div className="text-[13px] text-[var(--status-late)]">{syncState.lastError}</div>}
        </div>
        {!['/', '/messages', '/coran'].includes(pathname) && (
          <button
            type="button"
            onClick={() => { if (window.history.length > 1) router.back(); else router.push('/'); }}
            className="-ms-2 mb-2 h-11 pe-3 ps-1 inline-flex items-center gap-0.5 rounded-xl text-[15px] font-semibold text-[var(--accent-primary)]"
          >
            <ChevronLeft size={24} className="rtl:rotate-180" aria-hidden="true" />
            {isAr ? 'رجوع' : 'Retour'}
          </button>
        )}
        {children}
      </main>
      <Toaster />

      <nav
        aria-label="Navigation"
        className="fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] safe-bottom"
      >
        <div className="max-w-lg md:max-w-2xl mx-auto grid grid-cols-4">
          {navItems.map((item) => {
            const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                data-tour={`nav-${item.href.slice(1) || 'home'}`}
                aria-current={active ? 'page' : undefined}
                className={`h-[72px] flex flex-col items-center justify-center gap-1 text-[13px] font-semibold text-center leading-tight transition-colors ${
                  active ? 'text-[var(--accent-primary)]' : 'text-[var(--text-secondary)]'
                }`}
              >
                <span className={`relative h-8 w-14 rounded-full flex items-center justify-center ${active ? 'bg-[var(--accent-primary-soft)]' : ''}`}>
                  {svg(item.icon, 26)}
                  {'badge' in item && (item as { badge?: number }).badge ? <span className="absolute top-0 end-2 min-w-5 h-5 px-1 rounded-full bg-[var(--status-late)] text-white text-[11px] font-bold flex items-center justify-center tabular-nums">{(item as { badge?: number }).badge}</span> : null}
                </span>
                {item.label}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            data-tour="menu"
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            className={`h-[72px] flex flex-col items-center justify-center gap-1 text-[13px] font-semibold ${
              menuActive ? 'text-[var(--accent-primary)]' : 'text-[var(--text-secondary)]'
            }`}
          >
            <span className={`relative h-8 w-14 rounded-full flex items-center justify-center ${menuActive ? 'bg-[var(--accent-primary-soft)]' : ''}`}>
              {svg(ICONS.menu, 26)}
              {notifBadge > 0 && <span className="absolute top-0 end-1 min-w-5 h-5 px-1 rounded-full bg-[var(--status-late)] text-white text-[11px] font-bold flex items-center justify-center tabular-nums">{notifBadge}</span>}
            </span>
            {isAr ? 'القائمة' : 'Menu'}
          </button>
        </div>
      </nav>

      <div
        className={`fixed inset-0 z-40 ${menuOpen ? '' : 'pointer-events-none'}`}
        aria-hidden={!menuOpen}
      >
        <button
          type="button"
          tabIndex={menuOpen ? 0 : -1}
          aria-label={isAr ? 'إغلاق' : 'Fermer'}
          onClick={() => setMenuOpen(false)}
          className={`absolute inset-0 bg-black/40 transition-opacity duration-200 ${menuOpen ? 'opacity-100' : 'opacity-0'}`}
        />
        <aside
          role="dialog"
          aria-label="Menu"
          className={`absolute top-0 bottom-0 start-0 w-[82%] max-w-sm bg-[var(--bg-elevated)] shadow-xl flex flex-col safe-top transition-transform duration-200 ease-out ${
            menuOpen ? 'translate-x-0' : isAr ? 'translate-x-full' : '-translate-x-full'
          }`}
        >
          <div className="flex items-center justify-between px-5 h-16 border-b border-[var(--border-subtle)]">
            <div className="text-lg font-bold truncate">{profile?.fullName || t.appName}</div>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              aria-label={isAr ? 'إغلاق' : 'Fermer'}
              className="h-12 w-12 rounded-full flex items-center justify-center text-2xl text-[var(--text-secondary)]"
            >
              ×
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {drawerItems.map((item) => {
              const active = pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => { setMenuOpen(false); if (item.href === '/#guide') window.dispatchEvent(new Event('ziyara:tour')); }}
                  aria-current={active ? 'page' : undefined}
                  className={`min-h-[68px] rounded-2xl border-[1.5px] px-4 flex items-center gap-4 text-lg font-semibold ${
                    active
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                  }`}
                >
                  <span className="text-[var(--accent-primary)]">{svg(item.icon, 28)}</span>
                  <span className="flex-1">{item.label}</span>
                  {'badge' in item && (item as { badge?: number }).badge ? <span className="min-w-6 h-6 px-1.5 rounded-full bg-[var(--status-late)] text-white text-xs font-bold flex items-center justify-center tabular-nums">{(item as { badge?: number }).badge}</span> : null}
                </Link>
              );
            })}
          </div>
        </aside>
      </div>
      <MemberTour isAr={isAr} ready={!!profile?.ziyaraId} />
    </div>
  );
}
