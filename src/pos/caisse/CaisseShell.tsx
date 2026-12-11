import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Banknote, ChefHat, Coffee, HelpCircle, LayoutGrid, LogOut, Maximize, Menu, Minimize, ReceiptText, Wallet } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import type { CashSessionDetail } from '../api';
import { StaffAlertBanner, StaffNotifications, useStaffAlerts } from '../StaffNotifications';
import { StaffConsumptionModal } from '../StaffConsumptionModal';
import { cx, time } from '../ui';

// Frame of the Caisse (and of the waiter's screen, the same one with fewer rights), an operating
// screen rather than a web page: it covers the whole screen (100dvh, no page scroll). A dark menu
// on the left, on every screen size (icons only on phones), holds the places of the till (sale,
// floor, tickets, cash session, kitchen), the live alerts, the full-screen switch and the account
// (team drink, help, change of user). No header: the space goes to the products and the order.
// While alerts ring, a red band on top says how many and why. The tablet is kept awake.

export type CaissePlace = 'counter' | 'plan' | 'tickets';

const FS_KEY = 'cn_caisse_fullscreen';

// "Ouverte 12:08" today; with the date when the session was opened another day, so a forgotten
// closing is visible at a glance.
const sessionLabel = (openedAt: string): string => {
  const opened = new Date(openedAt);
  const day = (d: Date) => d.toLocaleDateString('fr-FR', { timeZone: 'Africa/Tunis' });
  if (day(opened) === day(new Date())) return `Ouverte ${time(openedAt)}`;
  return `Ouverte le ${opened.toLocaleDateString('fr-FR', { timeZone: 'Africa/Tunis', day: '2-digit', month: '2-digit' })} — à clôturer`;
};

/** Full-screen switch shared by the Caisse and the kitchen / bar boards (remembered per device). */
export const useFullscreen = (storageKey: string) => {
  const [isFull, setIsFull] = useState(() => Boolean(document.fullscreenElement));
  useEffect(() => {
    const onChange = () => setIsFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    // Browsers only allow full screen after a tap: restore the device's choice on the first one.
    const restore = () => {
      let wanted = false;
      try {
        wanted = localStorage.getItem(storageKey) === '1';
      } catch {
        /* per device only */
      }
      if (wanted && !document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => undefined);
    };
    window.addEventListener('pointerdown', restore, { once: true });
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      window.removeEventListener('pointerdown', restore);
    };
  }, [storageKey]);
  const toggle = () => {
    const next = !document.fullscreenElement;
    try {
      localStorage.setItem(storageKey, next ? '1' : '0');
    } catch {
      /* per device only */
    }
    if (next) void document.documentElement.requestFullscreen?.().catch(() => undefined);
    else void document.exitFullscreen?.().catch(() => undefined);
  };
  return { isFull, toggle };
};

/** Screen Wake Lock: the tablet doesn't go to sleep while an operating screen is open. */
export const useWakeLock = () => {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    const take = () => {
      if (document.visibilityState === 'visible') void nav.wakeLock?.request('screen').then((l) => (lock = l)).catch(() => undefined);
    };
    take();
    document.addEventListener('visibilitychange', take);
    return () => {
      document.removeEventListener('visibilitychange', take);
      void lock?.release().catch(() => undefined);
    };
  }, []);
};

type RailIcon = React.ComponentType<{ size?: number; className?: string }>;

const RailItem: React.FC<{ icon: RailIcon; label: string; on?: boolean; sub?: string | null; subTone?: 'ok' | 'warn' | 'bad'; onClick: () => void; title?: string }> = ({
  icon: Icon,
  label,
  on,
  sub,
  subTone = 'ok',
  onClick,
  title,
}) => (
  <button
    onClick={onClick}
    aria-current={on ? 'page' : undefined}
    aria-label={title ?? label}
    title={title ?? label}
    className={cx(
      'relative w-full min-h-[48px] md:min-h-[60px] rounded-2xl flex flex-col items-center justify-center gap-0.5 md:gap-1 px-1 text-[12px] font-semibold leading-tight transition cursor-pointer',
      on ? 'bg-white/10 text-cn-primary' : 'text-gray-300 hover:bg-white/5 hover:text-white'
    )}
  >
    <Icon size={21} />
    <span className="hidden md:block truncate max-w-full">{label}</span>
    {sub && <span className={cx('hidden md:block text-[10.5px] font-bold -mt-0.5 truncate max-w-full', subTone === 'ok' ? 'text-emerald-300' : subTone === 'warn' ? 'text-amber-300' : 'text-rose-300')}>{sub}</span>}
    {sub && <span className={cx('md:hidden absolute top-2 right-2 w-2 h-2 rounded-full', subTone === 'ok' ? 'bg-emerald-400' : subTone === 'warn' ? 'bg-amber-400' : 'bg-rose-400')} />}
  </button>
);

export const CaisseShell: React.FC<{
  session: CashSessionDetail | null;
  onSession?: () => void;
  place?: CaissePlace;
  onPlace?: (p: CaissePlace) => void;
  children: React.ReactNode;
}> = ({ session, onSession, place, onPlace, children }) => {
  const { user, logout, hasPermission } = useAuth();
  const [staffOpen, setStaffOpen] = useState(false);
  const [me, setMe] = useState(false);
  const { isFull, toggle: toggleFull } = useFullscreen(FS_KEY);
  const alerts = useStaffAlerts();
  useWakeLock();

  const label = session ? sessionLabel(session.openedAt) : 'Caisse fermée';
  const late = Boolean(session) && label.includes('à clôturer');
  const sessionSub = session ? (late ? 'À clôturer' : time(session.openedAt)) : 'Fermée';
  const sessionTone: 'ok' | 'warn' | 'bad' = !session ? 'warn' : late ? 'bad' : 'ok';
  const canSell = hasPermission('pos:sell');
  const canTickets = hasPermission('pos:history');
  const kitchenSub = hasPermission('prep:kitchen') ? 'pos_kitchen' : hasPermission('prep:bar') ? 'pos_bar' : null;
  const openMenu = () => window.dispatchEvent(new Event('cn:open-menu'));
  const go = (p: CaissePlace) => onPlace?.(p);
  // A notification about a table opens the plan of this screen, the rest its own screen.
  const openSub = (sub: string) => (sub === 'pos_floor' && onPlace ? onPlace('plan') : window.dispatchEvent(new CustomEvent('cn:open-pos', { detail: sub })));
  const initials = (user?.fullName ?? '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const menuItem = 'w-full flex items-center gap-2.5 px-3 min-h-[44px] rounded-xl text-sm text-gray-700 hover:bg-gray-100 text-left cursor-pointer';

  // Rendered on top of the page itself, so no surrounding layout can scroll or cover it.
  return createPortal(
    <div className="fixed inset-0 z-[35] flex bg-cn-bg h-[100dvh] overflow-hidden">
      <nav
        className="w-14 md:w-[92px] shrink-0 flex flex-col items-stretch gap-0.5 md:gap-1 bg-cn-rail px-1 md:px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] overflow-y-auto overflow-x-hidden no-scrollbar"
        aria-label="Caisse"
      >
        <button onClick={openMenu} className="mx-auto mb-1 md:mb-2 w-11 h-11 md:w-12 md:h-12 shrink-0 rounded-2xl bg-cn-primary text-cn-ink flex items-center justify-center cursor-pointer" title="Menu (Alt+M)" aria-label="Ouvrir le menu">
          <Menu size={22} />
        </button>
        {onPlace && canSell && <RailItem icon={Banknote} label="Vente" title="Vente au comptoir (F3)" on={place === 'counter'} onClick={() => go('counter')} />}
        {onPlace && <RailItem icon={LayoutGrid} label="Salle" title="Plan de salle (F1)" on={place === 'plan'} onClick={() => go('plan')} />}
        {onPlace && canTickets && <RailItem icon={ReceiptText} label="Tickets" on={place === 'tickets'} onClick={() => go('tickets')} />}
        {onSession && <RailItem icon={Wallet} label="Session" sub={sessionSub} subTone={sessionTone} onClick={onSession} title={`Session de caisse : ${label}`} />}
        {kitchenSub && <RailItem icon={ChefHat} label="Cuisine" onClick={() => window.dispatchEvent(new CustomEvent('cn:open-pos', { detail: kitchenSub }))} title="Écran cuisine et bar" />}
        <span className="flex-1 min-h-2" />
        <StaffNotifications rail alerts={alerts} onOpen={openSub} />
        <RailItem icon={isFull ? Minimize : Maximize} label={isFull ? 'Réduire' : 'Plein écran'} onClick={toggleFull} title={isFull ? 'Quitter le plein écran' : 'Plein écran'} />
        <div className="relative">
          <button
            onClick={() => setMe(!me)}
            aria-expanded={me}
            aria-label={`Mon compte : ${user?.fullName ?? ''}`}
            title={`${user?.fullName ?? ''} — compte, aide, changer d’utilisateur`}
            className="w-full min-h-[48px] md:min-h-[60px] rounded-2xl flex flex-col items-center justify-center gap-1 text-gray-300 hover:bg-white/5 cursor-pointer"
          >
            <span className="w-9 h-9 shrink-0 rounded-full bg-cn-primary text-cn-ink text-xs font-bold flex items-center justify-center">{initials}</span>
          </button>
          {me && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMe(false)} />
              <div role="menu" className="fixed z-50 left-[3.75rem] md:left-[6rem] bottom-2 w-64 max-w-[calc(100vw-4.5rem)] bg-white border border-gray-200 rounded-2xl shadow-lg p-2">
                <p className="px-3 pt-1 text-sm font-bold text-gray-900 truncate">{user?.fullName}</p>
                <p className="px-3 pb-2 text-xs text-gray-500 truncate">{user?.roleName}</p>
                {onSession && (
                  <button onClick={() => (setMe(false), onSession())} className={menuItem}>
                    <Wallet size={16} /> {label}
                  </button>
                )}
                <button onClick={() => (setMe(false), setStaffOpen(true))} className={menuItem}>
                  <Coffee size={16} /> Consommation équipe
                </button>
                <button onClick={() => (setMe(false), window.dispatchEvent(new Event('cn:open-help')))} className={menuItem}>
                  <HelpCircle size={16} /> Aide : comment ça marche
                </button>
                <button onClick={() => (setMe(false), toggleFull())} className={menuItem}>
                  {isFull ? <Minimize size={16} /> : <Maximize size={16} />} {isFull ? 'Quitter le plein écran' : 'Plein écran'}
                </button>
                <button onClick={() => void logout()} className={cx(menuItem, 'text-rose-700 hover:bg-rose-50')}>
                  <LogOut size={16} /> Changer d’utilisateur
                </button>
              </div>
            </>
          )}
        </div>
      </nav>

      <div className="flex-1 min-w-0 flex flex-col pt-[env(safe-area-inset-top)]">
        <StaffAlertBanner alerts={alerts} onOpen={openSub} />
        <div className="flex-1 min-h-0 flex flex-col">{children}</div>
      </div>
      {staffOpen && <StaffConsumptionModal onClose={() => setStaffOpen(false)} />}
    </div>,
    document.body
  );
};
