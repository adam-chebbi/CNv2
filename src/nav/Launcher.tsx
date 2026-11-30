import React, { useMemo, useState } from 'react';
import { HomePilotage } from './HomePilotage';
import { ChevronRight, Lock, Search, X } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { POS_ADMIN_HUBS, POS_HUBS } from '../pos/PosModule';
import { HOME_TAB, MENU_SECTIONS, itemVisibleBy, metaOf, subAllowedBy, tabOfItem, type MenuItem } from './menuModel';

// Home screen and section screens, in the style of the Historique app: big tiles with a picture
// and one line of explanation, nothing else. A tile opens a screen, or the tiles of its section.

export type Go = (tab: string, sub?: string) => void;

export const Tile: React.FC<{ id: string; label: string; onClick: () => void; size?: 'lg' | 'md'; badge?: number }> = ({ id, label, onClick, size = 'md', badge }) => {
  const meta = metaOf(id);
  const Icon = meta.icon;
  return (
    <button
      onClick={onClick}
      className={`relative text-left bg-white border border-gray-100 rounded-3xl shadow-xs hover:shadow-md hover:border-emerald-200 active:scale-[0.98] transition cursor-pointer flex ${
        size === 'lg' ? 'flex-col gap-3 p-4 sm:p-5 min-h-[132px]' : 'items-center gap-3 p-3.5 min-h-[76px]'
      }`}
    >
      <span className={`shrink-0 rounded-2xl flex items-center justify-center ${meta.tone} ${size === 'lg' ? 'w-12 h-12' : 'w-11 h-11'}`}>
        <Icon size={size === 'lg' ? 24 : 22} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block font-bold text-gray-900 leading-tight ${size === 'lg' ? 'text-base' : 'text-sm'}`}>{label}</span>
        {meta.hint && <span className="block text-xs text-gray-500 mt-0.5 leading-snug">{meta.hint}</span>}
      </span>
      {size === 'md' && <ChevronRight size={18} className="shrink-0 text-gray-300" />}
      {badge ? <span className="absolute top-3 right-3 min-w-[22px] h-[22px] px-1.5 rounded-full bg-rose-600 text-white text-[11px] font-bold flex items-center justify-center">{badge}</span> : null}
    </button>
  );
};

// Where a menu entry leads: straight to its screen, or to the tiles of its section.
const openItem = (item: MenuItem, go: Go) => go(tabOfItem(item.id), '');
const openSub = (item: MenuItem, subId: string, go: Go) => go(subId === 'sales' ? 'sales' : item.id, subId);

// The words people use in a café, so the search finds the screen even when they don't know its name.
const SEARCH_WORDS: Record<string, string[]> = {
  dashboard: ['recette', 'chiffre', 'ca du jour', 'aujourd', 'combien', 'journée'],
  pos: ['caisse', 'vendre', 'encaisser', 'ticket', 'table', 'commande', 'cuisine', 'bar', 'clôture', 'cloturer', 'fermer la caisse', 'ouvrir la caisse', 'session', 'écart', 'pointage', 'retard', 'heures', 'offert', 'remise', 'addition', 'ardoise', 'crédit', 'credit', 'kridi', 'rapport z', 'remboursement'],
  pos_admin: ['plus vendus', 'meilleures ventes', 'top', 'rapport', 'journal', 'prix', 'carte', 'menu', 'offre', 'happy hour', 'fidélité', 'points', 'imprimante', 'tiroir', 'qr', 'plan', 'tables', 'règles', 'clients', 'avis'],
  sales_mgmt: ['recette', 'ventes', 'chiffre', 'ca', 'plus vendus'],
  sales: ['recette', 'ventes', 'chiffre', 'ca'],
  sales_cash_check: ['écart', 'comptage', 'caisse du jour', 'fond de caisse'],
  stock: ['stock', 'commander', 'réassort', 'rupture', 'manque', 'inventaire', 'perte', 'casse', 'périmé', 'péremption'],
  stock_losses: ['perte', 'casse', 'cassé', 'périmé', 'jeté'],
  stock_lots: ['péremption', 'périmé', 'date limite', 'dlc'],
  stock_inventory: ['inventaire', 'comptage', 'compter'],
  purchases_mgmt: ['livraison', 'fournisseur', 'achat', 'facture', 'lait', 'délice', 'boulangerie', 'commander'],
  purchases_acquisitions: ['livraison', 'achat', 'commander', 'réception'],
  purchases_suppliers: ['fournisseur', 'délice', 'boulanger'],
  expenses_mgmt: ['dépense', 'charges', 'loyer', 'steg', 'sonede', 'électricité', 'eau'],
  staff_mgmt: ['employé', 'personnel', 'équipe', 'salaire', 'avance', 'planning', 'horaire', 'retard', 'absence', 'congé'],
  staff_schedule: ['planning', 'horaire', 'retard', 'présence', 'absence'],
  staff_finance: ['salaire', 'avance', 'paie'],
  products_recipes_mgmt: ['produit', 'prix', 'recette', 'ingrédient', 'allergène'],
  reports_mgmt: ['rapport', 'bilan', 'mois', 'fiscal', 'tva', 'export'],
  activity_log: ['journal', 'qui a', 'historique', 'annulé', 'supprimé'],
};

export const HomeLauncher: React.FC<{ go: Go }> = ({ go }) => {
  const { user, hasPermission } = useAuth();
  const [q, setQ] = useState('');
  const visible = itemVisibleBy(hasPermission);
  const allowed = subAllowedBy(hasPermission);
  const sections = MENU_SECTIONS.map((s) => ({ ...s, items: s.items.filter(visible) })).filter((s) => s.items.length > 0);

  // Shortcuts: the service screens the person may use, first.
  const can = (p: string | string[]) => (Array.isArray(p) ? p.some(hasPermission) : hasPermission(p));
  const shortcuts = [...POS_HUBS, ...POS_ADMIN_HUBS.slice(0, 1)].filter((h) => h.pages.some((p) => can(p.permission))).slice(0, 4);

  // Search across every screen the person may open.
  const results = useMemo(() => {
    const t = q.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (!t) return [];
    const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const out: { key: string; id: string; label: string; open: () => void }[] = [];
    const hit = (id: string, label: string) => fold(label).includes(t) || fold(metaOf(id).hint).includes(t) || (SEARCH_WORDS[id] ?? []).some((w) => fold(w).includes(t) || t.includes(fold(w)));
    sections.forEach((s) =>
      s.items.forEach((item) => {
        if (hit(item.id, item.label)) out.push({ key: item.id, id: tabOfItem(item.id), label: item.label, open: () => openItem(item, go) });
        item.subItems?.filter(allowed).forEach((sub) => {
          if (hit(sub.id, sub.label)) out.push({ key: `${item.id}:${sub.id}`, id: sub.id, label: sub.label, open: () => openSub(item, sub.id, go) });
        });
      })
    );
    return out.slice(0, 12);
  }, [q, sections]); // eslint-disable-line react-hooks/exhaustive-deps

  const hour = Number(new Date().toLocaleString('fr-FR', { hour: '2-digit', hour12: false, timeZone: 'Africa/Tunis' }));
  const hello = hour < 18 ? 'Bonjour' : 'Bonsoir';
  const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Tunis' });

  return (
    <div className="space-y-5 animate-fade-up">
      <section className="rounded-3xl bg-gray-900 text-white p-5 sm:p-6 relative overflow-hidden">
        <div className="absolute -right-10 -top-10 w-44 h-44 rounded-full bg-emerald-500/20 blur-2xl" aria-hidden />
        <p className="text-sm text-gray-400 capitalize">{today}</p>
        <h1 className="text-2xl sm:text-3xl font-extrabold mt-0.5">
          {hello}, {user?.fullName?.split(' ')[0] ?? ''}
        </h1>
        <p className="text-sm text-gray-400 mt-1">Que voulez-vous faire ?</p>
        <div className="relative mt-4">
          <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Chercher un écran : stock, ventes, caisse…"
            className="w-full pl-11 pr-10 py-3 rounded-2xl bg-white/10 border border-white/10 text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-400/50"
          />
          {q && (
            <button onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-gray-400" aria-label="Effacer">
              <X size={16} />
            </button>
          )}
        </div>
      </section>

      {q ? (
        <section className="space-y-2">
          <h2 className="text-sm font-bold text-gray-500 px-1">Résultats</h2>
          {results.length === 0 ? (
            <p className="text-sm text-gray-500 px-1">Aucun écran ne correspond à « {q} ».</p>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {results.map((r) => (
                <Tile key={r.key} id={r.id} label={r.label} onClick={r.open} />
              ))}
            </div>
          )}
        </section>
      ) : (
        <>
          <HomePilotage />
          {shortcuts.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-bold text-gray-500 px-1">Raccourcis</h2>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
                {shortcuts.map((h) => (
                  <Tile key={h.id} id={h.id} label={h.label} size="lg" onClick={() => go(POS_HUBS.includes(h) ? 'pos' : 'pos_admin', h.id)} />
                ))}
              </div>
            </section>
          )}
          {sections.map((s) => (
            <section key={s.heading} className="space-y-2">
              <h2 className="text-sm font-bold text-gray-500 px-1">{s.heading}</h2>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {s.items.map((item) => (
                  <Tile key={item.id} id={tabOfItem(item.id)} label={item.label} onClick={() => openItem(item, go)} />
                ))}
              </div>
            </section>
          ))}
        </>
      )}
    </div>
  );
};

/** The tiles of one section (an entry with several screens), shown before choosing a screen. */
export const SectionLauncher: React.FC<{ item: MenuItem; go: Go }> = ({ item, go }) => {
  const { hasPermission } = useAuth();
  const subs = (item.subItems ?? []).filter(subAllowedBy(hasPermission));
  const meta = metaOf(item.id);
  const Icon = meta.icon;
  return (
    <div className="space-y-4 animate-fade-up">
      <div className="flex items-center gap-3 px-1">
        <span className={`w-12 h-12 rounded-2xl flex items-center justify-center ${meta.tone}`}>
          <Icon size={24} />
        </span>
        <div>
          <h1 className="text-xl font-extrabold text-gray-900">{item.label}</h1>
          {meta.hint && <p className="text-sm text-gray-500">{meta.hint}</p>}
        </div>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3">
        {subs.map((s) => (
          <Tile key={s.id} id={s.id} label={s.label} size="lg" onClick={() => openSub(item, s.id, go)} />
        ))}
      </div>
      <button onClick={() => go(HOME_TAB, '')} className="text-sm font-semibold text-emerald-700 px-1">
        ← Retour à l’accueil
      </button>
    </div>
  );
};

/** Shown instead of a screen the person may not use (opened from an old link or a shared URL). */
export const NoAccess: React.FC<{ go: Go }> = ({ go }) => (
  <div className="max-w-md mx-auto mt-10 bg-white border border-gray-100 rounded-3xl shadow-xs p-6 text-center space-y-3 animate-fade-up">
    <span className="mx-auto w-14 h-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center">
      <Lock size={26} />
    </span>
    <h2 className="text-lg font-extrabold text-gray-900">Cet écran n’est pas pour votre poste</h2>
    <p className="text-sm text-gray-500">Votre compte n’a pas accès à cet écran. Si vous en avez besoin, demandez à la direction de vous donner ce droit.</p>
    <button onClick={() => go(HOME_TAB, '')} className="w-full min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer">
      Retour à l’accueil
    </button>
  </div>
);
