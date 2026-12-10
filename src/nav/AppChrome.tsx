import React, { useState } from 'react';
import { ArrowLeft, Bell, TriangleAlert, Download, ExternalLink, House, KeyRound, LayoutGrid, LogOut, MonitorSmartphone, Settings, ShieldCheck, Store } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { HISTORIQUE_ACCESS_PERMISSION, HISTORIQUE_URL, MANAGE_ROLES_PERMISSION } from '../data/rbacModel';
import { useInstallPrompt } from '../hooks/useInstallPrompt';
import { StaffNotifications } from '../pos/StaffNotifications';
import { HOME_TAB, parentOf, tabOfItem } from './menuModel';
import type { Go } from './Launcher';

// Header and phone bottom bar in the style of the Historique app: one light bar on top (back,
// logo, title, notifications, account), content in one centred column, and on phones a bottom
// bar with the three places people go most.

export const AppHeader: React.FC<{ tab: string; sub: string; title: string; go: Go }> = ({ tab, sub, title, go }) => {
  const { user, logout, hasPermission } = useAuth();
  const { canInstall, promptInstall } = useInstallPrompt();
  const [menu, setMenu] = useState(false);
  const home = tab === HOME_TAB;
  // Back: from a screen to its section's tiles, from a section to home.
  const parent = parentOf(tab);
  const back = () => {
    if (parent?.subItems?.length && sub && !(tab === 'pos' || tab === 'pos_admin') && tab !== 'sales') go(tabOfItem(parent.id), '');
    else if ((tab === 'pos' || tab === 'pos_admin') && sub) go(tab, '');
    else go(HOME_TAB, '');
  };
  const initials = (user?.fullName ?? '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const item = 'w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm text-gray-700 hover:bg-gray-50 cursor-pointer';

  return (
    <header className="shrink-0 bg-white/95 backdrop-blur-md border-b border-gray-100 px-3 sm:px-6 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 z-20">
      <div className="max-w-6xl mx-auto flex items-center gap-2 min-h-[44px]">
        {home ? (
          <img src="/logo.png" alt="Café Noir" className="h-8 w-auto shrink-0" />
        ) : (
          <button onClick={back} className="w-11 h-11 shrink-0 rounded-xl border border-gray-200 flex items-center justify-center text-gray-700 hover:bg-gray-50 cursor-pointer" aria-label="Retour">
            <ArrowLeft size={20} />
          </button>
        )}
        <div className="flex-1 min-w-0">
          {!home && <p className="text-base sm:text-lg font-extrabold text-gray-900 truncate">{title}</p>}
        </div>
        {!home && (
          <button onClick={() => go(HOME_TAB, '')} className="hidden sm:flex w-11 h-11 rounded-xl border border-gray-200 items-center justify-center text-gray-700 hover:bg-gray-50 cursor-pointer" aria-label="Accueil" title="Accueil">
            <House size={19} />
          </button>
        )}
        <StaffNotifications onOpen={(s) => go('pos', s)} />
        {hasPermission('notifications:view') && (
          <button onClick={() => go('notifications', '')} className="hidden sm:flex w-11 h-11 rounded-xl border border-gray-200 items-center justify-center text-gray-700 hover:bg-gray-50 cursor-pointer" aria-label="Alertes de gestion" title="Alertes de gestion (stock, caisse, péremptions)">
            <TriangleAlert size={19} />
          </button>
        )}
        <div className="relative">
          <button onClick={() => setMenu(!menu)} className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-700 text-sm font-bold flex items-center justify-center cursor-pointer" aria-label="Mon compte">
            {initials}
          </button>
          {menu && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setMenu(false)} />
              <div className="absolute right-0 mt-2 w-64 z-40 bg-white border border-gray-100 rounded-2xl shadow-lg p-2">
                <p className="px-3 pt-1.5 text-sm font-bold text-gray-900 truncate">{user?.fullName}</p>
                <p className="px-3 pb-2 text-xs text-gray-500 truncate">{user?.roleName}</p>
                {canInstall && (
                  <button onClick={() => (setMenu(false), void promptInstall())} className={`${item} text-emerald-700`}>
                    <Download size={16} /> Installer l’application
                  </button>
                )}
                <button onClick={() => (setMenu(false), go('account_sessions', ''))} className={item}>
                  <MonitorSmartphone size={16} /> Mes sessions
                </button>
                {hasPermission('settings:manage') && (
                  <button onClick={() => (setMenu(false), go('settings', ''))} className={item}>
                    <Settings size={16} /> Paramètres
                  </button>
                )}
                {hasPermission(MANAGE_ROLES_PERMISSION) && (
                  <button onClick={() => (setMenu(false), go('roles_permissions', ''))} className={item}>
                    <ShieldCheck size={16} /> Rôles & permissions
                  </button>
                )}
                {hasPermission(HISTORIQUE_ACCESS_PERMISSION) && (
                  <a href={HISTORIQUE_URL} target="_blank" rel="noreferrer" className={item}>
                    <ExternalLink size={16} /> Historique & Comptage
                  </a>
                )}
                <div className="h-px bg-gray-100 my-1" />
                <button onClick={() => void logout()} className={`${item} text-rose-600 hover:bg-rose-50`}>
                  <LogOut size={16} /> Changer d’utilisateur
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
};

/** Phones and tablets: the three places people go most, always one tap away. */
export const BottomNav: React.FC<{ tab: string; sub: string; go: Go }> = ({ tab, sub, go }) => {
  const { hasPermission } = useAuth();
  const items: { key: string; label: string; icon: React.ComponentType<{ size?: number }>; active: boolean; onClick: () => void }[] = [
    { key: 'home', label: 'Accueil', icon: House, active: tab === HOME_TAB, onClick: () => go(HOME_TAB, '') },
  ];
  if (hasPermission('pos:sell')) items.push({ key: 'caisse', label: 'Caisse', icon: Store, active: tab === 'pos' && sub === 'pos_register', onClick: () => go('pos', 'pos_register') });
  if (hasPermission('floor:view')) items.push({ key: 'salle', label: 'Salle', icon: LayoutGrid, active: tab === 'pos' && sub === 'pos_room', onClick: () => go('pos', 'pos_room') });
  if (hasPermission('notifications:view')) items.push({ key: 'alerts', label: 'Alertes', icon: TriangleAlert, active: tab === 'notifications', onClick: () => go('notifications', '') });
  items.push({ key: 'me', label: 'Compte', icon: KeyRound, active: tab === 'settings' || tab === 'account_sessions', onClick: () => go('account_sessions', '') });
  return (
    <nav className="md:hidden shrink-0 bg-white/95 backdrop-blur-md border-t border-gray-100 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] z-20">
      <div className="max-w-xl mx-auto grid" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map(({ key, label, icon: Icon, active, onClick }) => (
          <button key={key} onClick={onClick} className={`flex flex-col items-center justify-center gap-0.5 min-h-[52px] rounded-xl text-[11px] font-semibold cursor-pointer ${active ? 'text-emerald-700' : 'text-gray-500'}`}>
            <span className={`w-12 h-7 rounded-full flex items-center justify-center ${active ? 'bg-emerald-50' : ''}`}>
              <Icon size={20} />
            </span>
            {label}
          </button>
        ))}
      </div>
    </nav>
  );
};
