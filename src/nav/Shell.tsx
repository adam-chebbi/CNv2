import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ChefHat, ChevronRight, ChevronsLeft, HelpCircle, ChevronsRight, Download, ExternalLink, LogOut, Menu, MonitorSmartphone, Settings, ShieldCheck, Store, TriangleAlert, X,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { HISTORIQUE_ACCESS_PERMISSION, HISTORIQUE_URL, MANAGE_ROLES_PERMISSION } from '../data/rbacModel';
import { useInstallPrompt } from '../hooks/useInstallPrompt';
import { StaffNotifications } from '../pos/StaffNotifications';
import { POS_PAGES } from '../pos/PosModule';
import { SCREEN_HELP } from '../pos/help';
import { cx } from '../pos/ui';
import { locate, stationHome, visibleSections, type NavSection, type NavTab } from './navModel';
import { HOME_TAB } from './menuModel';
import type { Go } from './Launcher';

// Back office frame, after the reference ERP the café chose: a light sidebar with the domains of
// the café (one entry each), two quick buttons that open the Caisse and the kitchen screen, the
// person at the bottom; the screens of the open domain are tabs above the content. On phones and
// portrait tablets the sidebar is a drawer opened from the top bar.

const LAST_TAB_KEY = 'cn_nav_last';
const lastTabOf = (sectionId: string): string | null => {
  try {
    return localStorage.getItem(`${LAST_TAB_KEY}:${sectionId}`);
  } catch {
    return null;
  }
};
const rememberTab = (sectionId: string, t: NavTab) => {
  try {
    localStorage.setItem(`${LAST_TAB_KEY}:${sectionId}`, `${t.tab}|${t.sub}`);
  } catch {
    /* per device only */
  }
};

/** Opens a section on the screen used last there, or its first screen. */
export const openSection = (section: NavSection, go: Go): void => {
  const last = lastTabOf(section.id);
  const t = section.tabs.find((x) => `${x.tab}|${x.sub}` === last) ?? section.tabs[0];
  go(t.tab, t.sub);
};

const initialsOf = (name?: string) => (name ?? '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();

// Opened in a new tab: the same signed-in account (shared session cookie) keeps the back office here.
const QuickLaunch: React.FC<{ collapsed: boolean }> = ({ collapsed }) => {
  const { hasPermission } = useAuth();
  const canRegister = hasPermission('pos:sell');
  const canKitchen = hasPermission('prep:kitchen') || hasPermission('prep:bar');
  if (!canRegister && !canKitchen) return null;
  const btn = cx(
    'flex-1 inline-flex items-center justify-center gap-2 min-h-[44px] rounded-xl border border-gray-200 bg-white text-sm font-semibold text-gray-800 hover:border-emerald-300 hover:bg-emerald-50 transition cursor-pointer',
    collapsed && 'px-0'
  );
  return (
    <div className={cx('flex gap-2 px-3 pb-3', collapsed && 'flex-col')}>
      {canRegister && (
        <a
          href={`/?tab=pos&sub=${POS_PAGES.register.id}`}
          target="_blank"
          rel="noopener"
          className={btn}
          title="Ouvrir la caisse dans un nouvel onglet"
          aria-label="Ouvrir la caisse dans un nouvel onglet"
        >
          <Store size={18} className="shrink-0 text-emerald-700" />
          {!collapsed && <span>Caisse</span>}
        </a>
      )}
      {canKitchen && (
        <a
          href={`/?tab=pos&sub=${hasPermission('prep:kitchen') ? POS_PAGES.kitchen.id : POS_PAGES.bar.id}`}
          target="_blank"
          rel="noopener"
          className={btn}
          title="Ouvrir l’écran cuisine et bar dans un nouvel onglet"
          aria-label="Ouvrir l’écran cuisine et bar dans un nouvel onglet"
        >
          <ChefHat size={18} className="shrink-0 text-emerald-700" />
          {!collapsed && <span>Cuisine</span>}
        </a>
      )}
    </div>
  );
};

const UserBlock: React.FC<{ go: Go; collapsed: boolean }> = ({ go, collapsed }) => {
  const { user, logout, hasPermission } = useAuth();
  const { canInstall, promptInstall } = useInstallPrompt();
  const [open, setOpen] = useState(false);
  const item = 'w-full flex items-center gap-2.5 px-3 min-h-[44px] rounded-xl text-sm text-gray-700 hover:bg-gray-100 cursor-pointer text-left';
  return (
    <div className="relative border-t border-gray-200 p-3">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={cx('w-full flex items-center gap-3 rounded-xl p-1.5 hover:bg-gray-100 cursor-pointer text-left', collapsed && 'justify-center')}
        title={collapsed ? user?.fullName : undefined}
      >
        <span className="w-10 h-10 shrink-0 rounded-full bg-cn-primary text-cn-ink text-sm font-bold flex items-center justify-center">{initialsOf(user?.fullName)}</span>
        {!collapsed && (
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-gray-900 truncate">{user?.fullName}</span>
            <span className="block text-xs text-gray-500 truncate">{user?.roleName}</span>
          </span>
        )}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div role="menu" className="absolute bottom-full left-3 mb-2 w-64 z-50 bg-white border border-gray-200 rounded-2xl shadow-lg p-2">
            {canInstall && (
              <button onClick={() => (setOpen(false), void promptInstall())} className={cx(item, 'text-emerald-700')}>
                <Download size={16} /> Installer l’application
              </button>
            )}
            <button onClick={() => (setOpen(false), go('account_sessions', ''))} className={item}>
              <MonitorSmartphone size={16} /> Mes sessions
            </button>
            {hasPermission('settings:manage') && (
              <button onClick={() => (setOpen(false), go('settings', ''))} className={item}>
                <Settings size={16} /> Paramètres
              </button>
            )}
            {hasPermission(MANAGE_ROLES_PERMISSION) && (
              <button onClick={() => (setOpen(false), go('roles_permissions', ''))} className={item}>
                <ShieldCheck size={16} /> Rôles & permissions
              </button>
            )}
            {hasPermission(HISTORIQUE_ACCESS_PERMISSION) && (
              <a href={HISTORIQUE_URL} target="_blank" rel="noreferrer" className={item}>
                <ExternalLink size={16} /> Historique & Comptage
              </a>
            )}
            <div className="h-px bg-gray-200 my-1" />
            <button onClick={() => void logout()} className={cx(item, 'text-rose-700 hover:bg-rose-50')}>
              <LogOut size={16} /> Changer d’utilisateur
            </button>
          </div>
        </>
      )}
    </div>
  );
};

const Sidebar: React.FC<{ go: Go; active: NavSection | null; collapsed: boolean; onToggleCollapsed?: () => void; onClose?: () => void }> = ({
  go,
  active,
  collapsed,
  onToggleCollapsed,
  onClose,
}) => {
  const { hasPermission } = useAuth();
  const sections = visibleSections(hasPermission);
  return (
    <div className="h-full flex flex-col bg-cn-surface">
      <div className={cx('flex items-center gap-2.5 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4', collapsed && 'justify-center px-2')}>
        <img src="/logo.png" alt="" className="h-8 w-auto shrink-0" />
        {!collapsed && (
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block text-[15px] font-extrabold tracking-tight text-gray-900">Café Noir</span>
            <span className="block text-xs text-gray-500">Gestion</span>
          </span>
        )}
        {onClose && (
          <button onClick={onClose} className="w-11 h-11 rounded-xl flex items-center justify-center text-gray-600 hover:bg-gray-100 cursor-pointer" aria-label="Fermer le menu">
            <X size={20} />
          </button>
        )}
      </div>
      <QuickLaunch collapsed={collapsed} />
      <nav className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar px-3 pb-3 space-y-0.5" aria-label="Menu principal">
        {sections.map((s) => {
          const Icon = s.icon;
          const on = active?.id === s.id;
          return (
            <button
              key={s.id}
              onClick={() => {
                openSection(s, go);
                onClose?.();
              }}
              aria-current={on ? 'page' : undefined}
              title={collapsed ? s.label : undefined}
              className={cx(
                'w-full flex items-center gap-3 min-h-[44px] px-3 rounded-xl text-sm transition cursor-pointer text-left',
                collapsed && 'justify-center px-0',
                on ? 'bg-cn-primary-soft text-emerald-800 font-bold' : 'text-gray-600 font-medium hover:bg-gray-100 hover:text-gray-900'
              )}
            >
              <Icon size={19} className={cx('shrink-0', on ? 'text-emerald-700' : 'text-gray-500')} />
              {!collapsed && <span className="truncate">{s.label}</span>}
            </button>
          );
        })}
      </nav>
      {onToggleCollapsed && (
        <div className={cx('px-3 pb-1', collapsed && 'flex justify-center')}>
          <button
            onClick={onToggleCollapsed}
            className="inline-flex items-center gap-2 min-h-[36px] px-3 rounded-lg text-xs font-semibold text-gray-500 hover:bg-gray-100 hover:text-gray-800 cursor-pointer"
            aria-label={collapsed ? 'Déplier le menu' : 'Replier le menu'}
            title={collapsed ? 'Déplier le menu' : 'Replier le menu'}
          >
            {collapsed ? <ChevronsRight size={16} /> : <><ChevronsLeft size={16} /> Replier</>}
          </button>
        </div>
      )}
      <UserBlock go={go} collapsed={collapsed} />
    </div>
  );
};

/** The screens of the open domain, as tabs above the content. */
export const SectionTabs: React.FC<{ section: NavSection; current: NavTab | null; go: Go }> = ({ section, current, go }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);
  if (section.tabs.length < 2) return null;
  return (
    <div ref={ref} className="cn-tabs flex gap-1 overflow-x-auto -mb-px" role="tablist" aria-label={section.label}>
      {section.tabs.map((t) => {
        const on = current === t;
        return (
          <button
            key={`${t.tab}|${t.sub}`}
            role="tab"
            aria-selected={on}
            aria-current={on ? 'page' : undefined}
            onClick={() => {
              rememberTab(section.id, t);
              go(t.tab, t.sub);
            }}
            className={cx(
              'shrink-0 px-3 min-h-[44px] text-sm whitespace-nowrap border-b-2 transition cursor-pointer',
              on ? 'border-emerald-600 text-gray-900 font-bold' : 'border-transparent text-gray-500 font-medium hover:text-gray-900 hover:border-gray-300'
            )}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
};

export const AppShell: React.FC<{
  tab: string;
  sub: string;
  title: string;
  go: Go;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  children: React.ReactNode;
  bottomNav?: React.ReactNode;
}> = ({ tab, sub, title, go, collapsed, onToggleCollapsed, children, bottomNav }) => {
  const { hasPermission } = useAuth();
  const [drawer, setDrawer] = useState(false);
  const sections = visibleSections(hasPermission);
  const here = locate(tab, sub, sections);
  useEffect(() => setDrawer(false), [tab, sub]);
  useEffect(() => {
    if (here) rememberTab(here.section.id, here.tab);
  }, [here?.section.id, here?.tab]); // eslint-disable-line react-hooks/exhaustive-deps
  // Escape closes the drawer.
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer]);
  const heading = here?.section.label ?? title;
  const iconBtn = 'w-11 h-11 shrink-0 rounded-xl border border-gray-200 bg-white flex items-center justify-center text-gray-700 hover:bg-gray-100 cursor-pointer';

  return (
    <div className="h-[100dvh] flex bg-cn-bg text-gray-800 overflow-hidden">
      <aside className={cx('hidden lg:block shrink-0 border-r border-gray-200 transition-[width] duration-150', collapsed ? 'w-[84px]' : 'w-[248px]')}>
        <Sidebar go={go} active={here?.section ?? null} collapsed={collapsed} onToggleCollapsed={onToggleCollapsed} />
      </aside>
      {drawer && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="absolute inset-0 bg-black/40" onClick={() => setDrawer(false)} />
          <aside className="relative w-[min(86vw,300px)] h-full shadow-2xl animate-fade-up" role="dialog" aria-label="Menu">
            <Sidebar go={go} active={here?.section ?? null} collapsed={false} onClose={() => setDrawer(false)} />
          </aside>
        </div>
      )}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="shrink-0 bg-cn-bg/95 backdrop-blur-md border-b border-gray-200 px-3 sm:px-6 pt-[max(0.5rem,env(safe-area-inset-top))] z-20">
          <div className="flex items-center gap-2 min-h-[52px]">
            <button onClick={() => setDrawer(true)} className={cx(iconBtn, 'lg:hidden')} aria-label="Ouvrir le menu" aria-expanded={drawer}>
              <Menu size={20} />
            </button>
            <div className="flex-1 min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold text-gray-900 truncate">{heading}</h1>
            </div>
            {tab === 'pos' && SCREEN_HELP[sub] && (
              <button onClick={() => window.dispatchEvent(new Event('cn:open-help'))} className={iconBtn} aria-label="Aide : comment ça marche" title="Comment ça marche">
                <HelpCircle size={19} />
              </button>
            )}
            <StaffNotifications onOpen={(s) => go('pos', s)} />
            {hasPermission('notifications:view') && (
              <button onClick={() => go('notifications', '')} className={cx(iconBtn, 'hidden sm:flex')} aria-label="Alertes de gestion" title="Alertes de gestion (stock, caisse, péremptions)">
                <TriangleAlert size={19} />
              </button>
            )}
          </div>
          {here ? <SectionTabs section={here.section} current={here.tab} go={go} /> : <div className="h-2" />}
        </header>
        <main id="app-main-scroll-area" className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar">
          <div className="max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 pb-8 space-y-5 app-content">{children}</div>
        </main>
        {bottomNav}
      </div>
    </div>
  );
};

// Frame of a till or kitchen/bar account (Caisse, Cuisine, Bar): no back office. Its menu button
// lists only the screens its rights open (tickets, ardoise, bookings, clocking in…), each shown
// full screen with a way straight back to its station.
export const StationShell: React.FC<{ tab: string; sub: string; go: Go; children: React.ReactNode }> = ({ tab, sub, go, children }) => {
  const { user, logout, hasPermission } = useAuth();
  const home = stationHome(hasPermission);
  const isHome = (t: NavTab) => t.tab === HOME_TAB || (t.tab === 'pos' && t.sub === home);
  const sections = visibleSections(hasPermission)
    .map((s) => ({ ...s, tabs: s.tabs.filter((t) => !isHome(t)) }))
    .filter((s) => s.tabs.length > 0);
  const here = locate(tab, sub, sections);
  const isMenu = tab === HOME_TAB || tab === 'dashboard';
  const backLabel = hasPermission('pos:sell') ? 'Retour à la caisse' : hasPermission('orders:take') ? 'Retour au plan de salle' : 'Retour à l’écran';
  const iconBtn = 'w-11 h-11 shrink-0 rounded-xl border border-gray-200 bg-white flex items-center justify-center text-gray-700 hover:bg-gray-100 cursor-pointer';
  return (
    <div className="h-[100dvh] flex flex-col bg-cn-bg text-gray-800 overflow-hidden">
      <header className="shrink-0 bg-cn-bg/95 backdrop-blur-md border-b border-gray-200 px-3 sm:px-6 pt-[max(0.5rem,env(safe-area-inset-top))] z-20">
        <div className="flex items-center gap-2 min-h-[56px]">
          <button
            onClick={() => go('pos', home)}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] min-w-[44px] px-3 rounded-xl bg-cn-primary text-cn-ink text-sm font-bold hover:bg-cn-primary-hover cursor-pointer"
          >
            <ArrowLeft size={18} /> <span className="hidden sm:inline">{backLabel}</span>
          </button>
          <div className="flex-1 min-w-0 px-1">
            <h1 className="text-base sm:text-lg font-extrabold text-gray-900 truncate">{isMenu ? 'Menu' : here?.tab.label ?? 'Menu'}</h1>
            {!isMenu && here && <p className="text-xs text-gray-500 truncate">{here.section.label}</p>}
          </div>
          {!isMenu && (
            <button onClick={() => go(HOME_TAB, '')} className={iconBtn} aria-label="Menu" title="Menu">
              <Menu size={19} />
            </button>
          )}
          <StaffNotifications onOpen={(s) => go('pos', s)} />
          <button onClick={() => void logout()} className={iconBtn} aria-label="Changer d’utilisateur" title={`${user?.fullName ?? ''} · Changer d’utilisateur`}>
            <LogOut size={18} />
          </button>
        </div>
      </header>
      <main id="app-main-scroll-area" className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar">
        <div className="max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 pb-8 space-y-5 app-content">
          {isMenu ? (
            <div className="space-y-6">
              <div className="flex items-center gap-3 rounded-2xl border border-gray-200 bg-white p-4">
                <span className="w-11 h-11 shrink-0 rounded-full bg-cn-primary text-cn-ink text-sm font-bold flex items-center justify-center">{initialsOf(user?.fullName)}</span>
                <span className="min-w-0">
                  <span className="block font-bold text-gray-900 truncate">{user?.fullName}</span>
                  <span className="block text-sm text-gray-500 truncate">{user?.roleName}</span>
                </span>
              </div>
              {sections.map((s) => {
                const Icon = s.icon;
                return (
                  <section key={s.id} aria-label={s.label}>
                    <h2 className="flex items-center gap-2 text-sm font-bold text-gray-600 mb-2">
                      <Icon size={16} className="text-emerald-700" /> {s.label}
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {s.tabs.map((t) => (
                        <button
                          key={`${t.tab}|${t.sub}`}
                          onClick={() => go(t.tab, t.sub)}
                          className="flex items-center justify-between gap-2 min-h-[56px] px-4 rounded-2xl border border-gray-200 bg-white text-left text-sm font-semibold text-gray-800 hover:border-emerald-300 hover:bg-emerald-50 cursor-pointer"
                        >
                          <span className="truncate">{t.label}</span>
                          <ChevronRight size={16} className="shrink-0 text-gray-400" />
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            children
          )}
        </div>
      </main>
    </div>
  );
};

/** The back office for the management, the station frame for till and kitchen/bar accounts. */
export const AppFrame: React.FC<React.ComponentProps<typeof AppShell> & { station: boolean }> = ({ station, ...props }) =>
  station ? (
    <StationShell tab={props.tab} sub={props.sub} go={props.go}>
      {props.children}
    </StationShell>
  ) : (
    <AppShell {...props} />
  );
