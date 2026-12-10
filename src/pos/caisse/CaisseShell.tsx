import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Banknote, ChefHat, Coffee, HelpCircle, LayoutGrid, LogOut, Maximize, Menu, Minimize, ReceiptText, Wallet } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import type { CashSessionDetail } from '../api';
import { StaffNotifications } from '../StaffNotifications';
import { StaffConsumptionModal } from '../StaffConsumptionModal';
import { cx, time } from '../ui';

// Frame of the Caisse, an operating screen rather than a web page: it covers the whole screen
// (100dvh, no page scroll). A dark rail on the left holds the places of the till (sale, floor,
// tickets, cash session, kitchen, the back office); on phones the rail becomes a bottom bar. A
// slim strip on top shows who is at the till, the live requests and the full-screen switch. The
// tablet is kept awake while the Caisse is open.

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
    title={title ?? label}
    className={cx(
      'relative w-full min-h-[64px] rounded-2xl flex flex-col items-center justify-center gap-1 px-1 text-[12px] font-semibold leading-tight transition cursor-pointer',
      on ? 'bg-white/10 text-cn-primary' : 'text-gray-300 hover:bg-white/5 hover:text-white'
    )}
  >
    <Icon size={22} />
    <span className="truncate max-w-full">{label}</span>
    {sub && <span className={cx('text-[10.5px] font-bold -mt-0.5 truncate max-w-full', subTone === 'ok' ? 'text-emerald-300' : subTone === 'warn' ? 'text-amber-300' : 'text-rose-300')}>{sub}</span>}
  </button>
);

const BarItem: React.FC<{ icon: RailIcon; label: string; on?: boolean; tone?: 'ok' | 'warn'; onClick: () => void }> = ({ icon: Icon, label, on, tone, onClick }) => (
  <button
    onClick={onClick}
    aria-current={on ? 'page' : undefined}
    className={cx('relative flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 min-h-[56px] text-[11px] font-semibold cursor-pointer', on ? 'text-cn-primary' : 'text-gray-300')}
  >
    <Icon size={21} />
    <span className="truncate max-w-full">{label}</span>
    {tone && <span className={cx('absolute top-2 right-[calc(50%-18px)] w-2 h-2 rounded-full', tone === 'ok' ? 'bg-emerald-400' : 'bg-amber-400')} />}
  </button>
);

export const CaisseShell: React.FC<{
  session: CashSessionDetail | null;
  onSession: () => void;
  place?: CaissePlace;
  onPlace?: (p: CaissePlace) => void;
  children: React.ReactNode;
}> = ({ session, onSession, place, onPlace, children }) => {
  const { user, logout, hasPermission } = useAuth();
  const [staffOpen, setStaffOpen] = useState(false);
  const [me, setMe] = useState(false);
  const { isFull, toggle: toggleFull } = useFullscreen(FS_KEY);
  useWakeLock();

  const label = session ? sessionLabel(session.openedAt) : 'Caisse fermée';
  const late = Boolean(session) && label.includes('à clôturer');
  const sessionSub = session ? (late ? 'À clôturer' : time(session.openedAt)) : 'Fermée';
  const sessionTone: 'ok' | 'warn' | 'bad' = !session ? 'warn' : late ? 'bad' : 'ok';
  const canTickets = hasPermission('pos:history');
  const kitchenSub = hasPermission('prep:kitchen') ? 'pos_kitchen' : hasPermission('prep:bar') ? 'pos_bar' : null;
  const openMenu = () => window.dispatchEvent(new Event('cn:open-menu'));
  const go = (p: CaissePlace) => onPlace?.(p);
  const initials = (user?.fullName ?? '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const strip = 'inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-2.5 rounded-xl border border-gray-200 bg-white text-sm font-semibold text-gray-700 hover:bg-gray-100 cursor-pointer';

  // Rendered on top of the page itself, so no surrounding layout can scroll or cover it.
  return createPortal(
    <div className="fixed inset-0 z-[35] flex bg-cn-bg h-[100dvh] overflow-hidden">
      {/* Rail (tablets and computers) */}
      <nav className="hidden md:flex w-[92px] shrink-0 flex-col items-stretch gap-1 bg-cn-rail px-2 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3" aria-label="Caisse">
        <button onClick={openMenu} className="mx-auto mb-2 w-12 h-12 rounded-2xl bg-cn-primary text-cn-ink flex items-center justify-center cursor-pointer" title="Menu (Alt+M)" aria-label="Ouvrir le menu">
          <Menu size={22} />
        </button>
        {onPlace && <RailItem icon={Banknote} label="Vente" title="Vente au comptoir (F3)" on={place === 'counter'} onClick={() => go('counter')} />}
        {onPlace && <RailItem icon={LayoutGrid} label="Salle" title="Plan de salle (F1)" on={place === 'plan'} onClick={() => go('plan')} />}
        {onPlace && canTickets && <RailItem icon={ReceiptText} label="Tickets" on={place === 'tickets'} onClick={() => go('tickets')} />}
        <RailItem icon={Wallet} label="Session" sub={sessionSub} subTone={sessionTone} onClick={onSession} title={`Session de caisse : ${label}`} />
        {kitchenSub && <RailItem icon={ChefHat} label="Cuisine" onClick={() => window.dispatchEvent(new CustomEvent('cn:open-pos', { detail: kitchenSub }))} title="Écran cuisine et bar" />}
        <RailItem icon={Coffee} label="Équipe" onClick={() => setStaffOpen(true)} title="Consommation équipe (boisson du personnel)" />
        <span className="flex-1" />
        <RailItem icon={HelpCircle} label="Aide" onClick={() => window.dispatchEvent(new Event('cn:open-help'))} title="Comment ça marche" />
        <RailItem icon={isFull ? Minimize : Maximize} label={isFull ? 'Réduire' : 'Plein écran'} onClick={toggleFull} title={isFull ? 'Quitter le plein écran' : 'Plein écran'} />
      </nav>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 shrink-0 flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 bg-white border-b border-gray-200 pt-[env(safe-area-inset-top)]">
          <button onClick={openMenu} className={cx(strip, 'md:hidden')} aria-label="Ouvrir le menu" title="Menu (Alt+M)">
            <Menu size={18} />
          </button>
          <div className="relative min-w-0">
            <button onClick={() => setMe(!me)} aria-expanded={me} className="flex items-center gap-2 min-h-[44px] pl-1 pr-2 rounded-xl hover:bg-gray-100 text-left cursor-pointer min-w-0" title="Changer d’utilisateur">
              <span className="w-9 h-9 shrink-0 rounded-full bg-cn-primary text-cn-ink text-xs font-bold flex items-center justify-center">{initials}</span>
              <span className="hidden sm:block min-w-0 leading-tight">
                <span className="block text-sm font-bold text-gray-900 truncate">Café Noir · Caisse</span>
                <span className="block text-xs text-gray-500 truncate">{user?.fullName}</span>
              </span>
            </button>
            {me && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setMe(false)} />
                <div role="menu" className="absolute left-0 top-full mt-1 z-50 w-64 bg-white border border-gray-200 rounded-2xl shadow-lg p-2">
                  <p className="px-3 pt-1 text-sm font-bold text-gray-900 truncate">{user?.fullName}</p>
                  <p className="px-3 pb-2 text-xs text-gray-500 truncate">{user?.roleName}</p>
                  <button onClick={() => (setMe(false), setStaffOpen(true))} className="md:hidden w-full flex items-center gap-2.5 px-3 min-h-[44px] rounded-xl text-sm text-gray-700 hover:bg-gray-100 text-left">
                    <Coffee size={16} /> Consommation équipe
                  </button>
                  <button onClick={() => (setMe(false), window.dispatchEvent(new Event('cn:open-help')))} className="md:hidden w-full flex items-center gap-2.5 px-3 min-h-[44px] rounded-xl text-sm text-gray-700 hover:bg-gray-100 text-left">
                    <HelpCircle size={16} /> Aide : comment ça marche
                  </button>
                  <button onClick={() => void logout()} className="w-full flex items-center gap-2.5 px-3 min-h-[44px] rounded-xl text-sm text-rose-700 hover:bg-rose-50 text-left">
                    <LogOut size={16} /> Changer d’utilisateur
                  </button>
                </div>
              </>
            )}
          </div>
          <span className="flex-1" />
          <button
            onClick={onSession}
            className={cx(strip, 'hidden sm:inline-flex', sessionTone === 'ok' ? 'text-emerald-800 border-emerald-200 bg-emerald-50' : 'text-amber-800 border-amber-200 bg-amber-50')}
            aria-label="Session de caisse : mouvements, clôture"
            title="Session de caisse : mouvements, clôture"
          >
            <Wallet size={16} /> <span className="hidden lg:inline">{label}</span>
          </button>
          <StaffNotifications onOpen={(sub) => window.dispatchEvent(new CustomEvent('cn:open-pos', { detail: sub }))} />
          <button onClick={toggleFull} className={cx(strip, 'md:hidden')} aria-label={isFull ? 'Quitter le plein écran' : 'Plein écran'} title={isFull ? 'Quitter le plein écran' : 'Plein écran'}>
            {isFull ? <Minimize size={18} /> : <Maximize size={18} />}
          </button>
        </header>
        <div className="flex-1 min-h-0 flex flex-col">{children}</div>
        {/* Bottom bar (phones) */}
        <nav className="md:hidden shrink-0 flex bg-cn-rail px-1 pb-[env(safe-area-inset-bottom)]" aria-label="Caisse">
          {onPlace && <BarItem icon={Banknote} label="Vente" on={place === 'counter'} onClick={() => go('counter')} />}
          {onPlace && <BarItem icon={LayoutGrid} label="Salle" on={place === 'plan'} onClick={() => go('plan')} />}
          {onPlace && canTickets && <BarItem icon={ReceiptText} label="Tickets" on={place === 'tickets'} onClick={() => go('tickets')} />}
          <BarItem icon={Wallet} label="Session" tone={sessionTone === 'ok' ? 'ok' : 'warn'} onClick={onSession} />
          {kitchenSub && <BarItem icon={ChefHat} label="Cuisine" onClick={() => window.dispatchEvent(new CustomEvent('cn:open-pos', { detail: kitchenSub }))} />}
        </nav>
      </div>
      {staffOpen && <StaffConsumptionModal onClose={() => setStaffOpen(false)} />}
    </div>,
    document.body
  );
};
