import type React from 'react';
import {
  BarChart3, Boxes, ChefHat, Eye, FileUp, KeyRound, LayoutDashboard, Megaphone, Settings2, UtensilsCrossed, Users, Wallet, LayoutGrid,
} from 'lucide-react';
import { POS_PAGES } from '../pos/PosModule';
import { HOME_TAB, MENU_SECTIONS } from './menuModel';

// The sidebar of the back office: one entry per domain, and inside each one the tabs of all the
// screens of that domain (everything about money under "Argent", everything about the menu under
// "Carte"…). Each tab opens an existing screen through its usual (tab, sub) address, so deep
// links, notifications and the browser history keep working. Rights are enforced by the server;
// this only hides what a person can't open.

export interface NavTab {
  label: string;
  tab: string;
  sub: string;
  /** Any of these rights shows the tab; none means always shown. */
  any?: string[];
}

export interface NavSection {
  id: string;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  tabs: NavTab[];
}

type PageKey = keyof typeof POS_PAGES;
const pos = (key: PageKey, label?: string): NavTab => {
  const p = POS_PAGES[key];
  return { label: label ?? p.label, tab: 'pos', sub: p.id, any: Array.isArray(p.permission) ? p.permission : [p.permission] };
};
// A screen of the former menu, with the right it already required there.
const screen = (tab: string, sub: string, label: string): NavTab => {
  const item = MENU_SECTIONS.flatMap((s) => s.items).find((i) => i.id === tab);
  const subItem = item?.subItems?.find((s) => s.id === sub);
  const any = subItem?.anyPermission ?? (subItem?.permission ? [subItem.permission] : item?.permission ? [item.permission] : undefined);
  return { label, tab, sub, any };
};

export const NAV_SECTIONS: NavSection[] = [
  {
    id: 'home',
    label: 'Tableau de bord',
    icon: LayoutDashboard,
    tabs: [
      { label: 'Accueil', tab: HOME_TAB, sub: '' },
      { label: 'Pilotage', tab: 'overview', sub: '', any: ['dashboard:view'] },
      pos('insights'),
      { label: 'Alertes de gestion', tab: 'notifications', sub: '', any: ['notifications:view'] },
    ],
  },
  {
    id: 'reports',
    label: 'Rapports',
    icon: BarChart3,
    tabs: [
      pos('salesReport', 'Ventes de la caisse'),
      screen('reports_mgmt', 'report_monthly', 'Mensuel'),
      screen('reports_mgmt', 'report_sales', 'Ventes'),
      screen('reports_mgmt', 'report_purchases', 'Achats'),
      screen('reports_mgmt', 'report_expenses', 'Dépenses'),
      screen('reports_mgmt', 'report_stocks', 'Stocks'),
      screen('reports_mgmt', 'report_finance', 'Financier'),
      screen('reports_mgmt', 'report_tax', 'Fiscal'),
      screen('reports_mgmt', 'report_export', 'Export'),
      screen('reports_mgmt', 'report_archive', 'Archive'),
    ],
  },
  {
    id: 'money',
    label: 'Argent',
    icon: Wallet,
    tabs: [
      pos('tickets'),
      pos('sessions', 'Sessions de caisse'),
      pos('ardoise'),
      screen('expenses_mgmt', 'expenses', 'Dépenses'),
      screen('expenses_mgmt', 'expenses_categories', 'Catégories'),
      screen('purchases_mgmt', 'purchases_suppliers', 'Fournisseurs'),
      screen('purchases_mgmt', 'purchases_invoices', 'Factures'),
      screen('sales_mgmt', 'sales_cash_check', 'Calcul du quotidien'),
      screen('sales_mgmt', 'sales_manual_add', 'Saisie manuelle'),
      { label: 'Ventes saisies', tab: 'sales', sub: 'sales', any: ['sales:view'] },
    ],
  },
  {
    id: 'menu',
    label: 'Carte',
    icon: UtensilsCrossed,
    tabs: [
      screen('products_recipes_mgmt', 'prm_products', 'Produits'),
      screen('products_recipes_mgmt', 'prm_add_product', 'Fiche produit'),
      screen('products_recipes_mgmt', 'prm_subrecipes', 'Sous-recettes'),
      screen('products_recipes_mgmt', 'prm_catalog', 'Catalogue'),
      pos('menu'),
      pos('consumption'),
    ],
  },
  {
    id: 'stock',
    label: 'Stock & achats',
    icon: Boxes,
    tabs: [
      screen('stock', 'stock_overview', 'Stock'),
      screen('stock', 'stock_movements', 'Mouvements'),
      screen('stock', 'stock_inventory', 'Inventaires'),
      screen('stock', 'stock_losses', 'Pertes'),
      screen('stock', 'stock_lots', 'Lots & péremptions'),
      screen('stock', 'stock_units', 'Unités'),
      screen('purchases_mgmt', 'purchases_acquisitions', 'Achats & réceptions'),
      screen('purchases_mgmt', 'purchases_ocr', 'OCR des factures'),
    ],
  },
  {
    id: 'marketing',
    label: 'Clients & offres',
    icon: Megaphone,
    tabs: [pos('offers'), pos('customers'), pos('loyalty'), pos('feedback')],
  },
  {
    id: 'service',
    label: 'Salle & service',
    icon: LayoutGrid,
    tabs: [pos('floor'), pos('actions'), pos('reservations'), pos('cancellations')],
  },
  {
    // Opens the full-screen kitchen / bar boards (their own frame, with the station switch).
    id: 'kitchen',
    label: 'Cuisine & bar',
    icon: ChefHat,
    tabs: [pos('kitchen'), pos('bar')],
  },
  {
    id: 'control',
    label: 'Contrôle',
    icon: Eye,
    tabs: [pos('journal', 'Journal de service'), { label: 'Journal d’activité', tab: 'activity_log', sub: '', any: ['activity_log:view'] }],
  },
  {
    id: 'staff',
    label: 'Équipe',
    icon: Users,
    tabs: [
      screen('staff_mgmt', 'staff_employees', 'Employés'),
      screen('staff_mgmt', 'staff_schedule', 'Planning & présence'),
      screen('staff_mgmt', 'staff_finance', 'Suivi financier'),
      pos('team', 'Pointage de l’équipe'),
      pos('timeclock'),
    ],
  },
  {
    id: 'access',
    label: 'Accès',
    icon: KeyRound,
    tabs: [
      { label: 'Rôles & permissions', tab: 'roles_permissions', sub: '', any: ['roles:manage'] },
      { label: 'Mes sessions', tab: 'account_sessions', sub: '' },
    ],
  },
  {
    id: 'settings',
    label: 'Réglages',
    icon: Settings2,
    tabs: [
      { label: 'Paramètres', tab: 'settings', sub: '', any: ['settings:manage'] },
      pos('setup'),
      pos('settings', 'Caisse'),
      pos('rules'),
      pos('printers'),
      pos('equipment'),
      pos('designer', 'Concepteur de salle'),
      pos('floorEditor'),
      pos('recette'),
    ],
  },
  {
    id: 'import',
    label: 'Import de données',
    icon: FileUp,
    tabs: [
      screen('data_import', 'import_sales', 'Ventes'),
      screen('data_import', 'import_stock', 'Stock'),
      screen('data_import', 'import_products', 'Produits'),
      screen('data_import', 'import_subrecipes', 'Sous-recettes'),
      screen('data_import', 'import_purchases', 'Achats'),
      screen('data_import', 'import_suppliers', 'Fournisseurs'),
      screen('data_import', 'import_invoices', 'Factures'),
    ],
  },
];

export const tabAllowed = (hasPermission: (k: string) => boolean) => (t: NavTab): boolean => !t.any || t.any.some(hasPermission);

/** The sections a person may open, each with only its allowed tabs. */
export const visibleSections = (hasPermission: (k: string) => boolean): NavSection[] =>
  NAV_SECTIONS.map((s) => ({ ...s, tabs: s.tabs.filter(tabAllowed(hasPermission)) })).filter((s) => s.tabs.length > 0);

// Rights that make someone part of the management (Direction, Gérant…): they get the back office.
const MANAGEMENT_RIGHTS = [
  'dashboard:view', 'notifications:view', 'historique:access', 'settings:manage', 'roles:manage', 'reports:view',
  'hr:view', 'stock:view', 'purchases:view', 'expenses:view', 'products:manage', 'sales:view', 'insights:view', 'activity_log:view',
];

/** A till, waiter or kitchen/bar account (Caisse, Serveur, Cuisine, Bar): it works on its station and never sees the back office. */
export const isStationOnly = (hasPermission: (k: string) => boolean): boolean =>
  (hasPermission('pos:sell') || hasPermission('orders:take') || hasPermission('prep:kitchen') || hasPermission('prep:bar')) && !MANAGEMENT_RIGHTS.some(hasPermission);

/** The station screen of such an account: the Caisse (the waiter has the same screen), or its preparation board. */
export const stationHome = (hasPermission: (k: string) => boolean): string =>
  hasPermission('pos:sell') || hasPermission('orders:take') ? POS_PAGES.register.id : hasPermission('prep:kitchen') ? POS_PAGES.kitchen.id : POS_PAGES.bar.id;

/** The section and tab of the open screen, matched on (tab, sub) — or on the tab alone. */
export const locate = (tab: string, sub: string, sections: NavSection[] = NAV_SECTIONS): { section: NavSection; tab: NavTab } | null => {
  const norm = (t: string) => (t === 'pos_admin' ? 'pos' : t);
  for (const section of sections) {
    const exact = section.tabs.find((t) => norm(t.tab) === norm(tab) && t.sub === sub);
    if (exact) return { section, tab: exact };
  }
  // Former addresses: sales_mgmt with the sales list, a section opened without a screen.
  if (tab === 'sales_mgmt' && (sub === 'sales' || sub === '')) return locate('pos', POS_PAGES.salesReport.id, sections);
  for (const section of sections) {
    const byTab = section.tabs.find((t) => norm(t.tab) === norm(tab) && t.tab !== 'pos');
    if (byTab) return { section, tab: byTab };
  }
  return null;
};

/** The screens shown in their own full-screen frame (no sidebar): the Caisse and the boards. */
export const FULL_SCREEN_POS = new Set<string>([POS_PAGES.register.id, POS_PAGES.kitchen.id, POS_PAGES.bar.id]);
