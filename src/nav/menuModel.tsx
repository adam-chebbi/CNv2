import type React from 'react';
import {
  Archive, ArrowLeftRight, Banknote, BarChart3, Bell, BookOpen, Boxes, Brain, Calculator, CalendarClock, CalendarDays, ChefHat, ClipboardCheck, Clock, Coffee, Download,
  FileText, FileUp, FolderTree, HeartHandshake, History, Landmark, LayoutDashboard, LayoutGrid, Library, LineChart, ListTree, Package, PenTool, Percent, PieChart,
  PlusCircle, Receipt, ReceiptText, Ruler, ScanLine, Settings2, ShoppingBag, ShoppingCart, SlidersHorizontal, Store, TrendingDown, Truck, UserRound, Users, Wallet,
} from 'lucide-react';
import { hubPermissions, POS_ADMIN_HUBS, POS_HUBS } from '../pos/PosModule';

// The application's menu, shared by the home screen (tiles), the section screens and the sidebar.
// The real enforcement of every right is server side; this only hides what a person can't open.

export interface SubMenuItem {
  id: string;
  label: string;
  // Which permission gates this page — a sub-item with none is always shown (nothing sensitive
  // behind it). The real enforcement is always server-side (requirePermission); this only keeps
  // the nav from listing pages a user's every request to would 403 on.
  permission?: string;
  // Shown when any of these rights is held (a menu entry grouping several screens).
  anyPermission?: string[];
}

export interface MenuItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string; size?: number }>;
  subItems?: SubMenuItem[];
  permission?: string;
}

export interface MenuSection {
  heading: string;
  items: MenuItem[];
}


export const MENU_SECTIONS: MenuSection[] = [
  {
    heading: "Vue d'ensemble",
    items: [
      { id: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard, permission: 'dashboard:view' },
      { id: 'notifications', label: 'Notifications & Alertes', icon: Bell, permission: 'notifications:view' },
    ],
  },
  {
    heading: 'Caisse & service',
    items: [
      { id: 'pos', label: 'Caisse & service', icon: Store, subItems: POS_HUBS.map((h) => ({ id: h.id, label: h.label, anyPermission: hubPermissions(h) })) },
      { id: 'pos_admin', label: 'Paramétrage caisse', icon: SlidersHorizontal, subItems: POS_ADMIN_HUBS.map((h) => ({ id: h.id, label: h.label, anyPermission: hubPermissions(h) })) },
    ],
  },
  {
    heading: 'Ventes et recettes',
    items: [
      {
        id: 'sales_mgmt',
        label: 'Gestion des ventes',
        icon: Receipt,
        subItems: [
          { id: 'sales', label: 'Ventes', permission: 'sales:view' },
          { id: 'sales_manual_add', label: 'Ajoute Manuelle Ventes', permission: 'sales:create' },
          { id: 'sales_cash_check', label: 'Calcul du quotidien', permission: 'sales:cash_check' },
        ],
      },
      {
        id: 'stock',
        label: 'Stock',
        icon: Boxes,
        subItems: [
          { id: 'stock_overview', label: 'Stock', permission: 'stock:view' },
          { id: 'stock_movements', label: 'Mouvements', permission: 'stock:manage' },
          { id: 'stock_inventory', label: 'Inventaires', permission: 'stock:manage' },
          { id: 'stock_losses', label: 'Pertes & ajustements', permission: 'stock:manage' },
          { id: 'stock_lots', label: 'Lots & péremptions', permission: 'stock:view' },
          { id: 'stock_units', label: 'Unités', permission: 'stock:manage' },
        ],
      },
      {
        id: 'products_recipes_mgmt',
        label: 'Gestion des produits',
        icon: ChefHat,
        subItems: [
          { id: 'prm_products', label: 'Produits', permission: 'products:view' },
          { id: 'prm_add_product', label: 'Ajout produits', permission: 'products:manage' },
          { id: 'prm_subrecipes', label: 'Sous-recettes', permission: 'products:manage' },
          { id: 'prm_catalog', label: 'Catalogue', permission: 'products:view' },
        ],
      },
    ],
  },
  {
    heading: 'Achat et dépenses',
    items: [
      {
        id: 'expenses_mgmt',
        label: 'Gestion des dépenses',
        icon: Receipt,
        subItems: [
          { id: 'expenses', label: 'Dépenses', permission: 'expenses:view' },
          { id: 'expenses_categories', label: 'Catégories de dépenses', permission: 'expenses:categories' },
        ],
      },
      {
        id: 'purchases_mgmt',
        label: 'Gestion des achats',
        icon: ShoppingCart,
        subItems: [
          { id: 'purchases_acquisitions', label: 'Achats et acquisitions', permission: 'purchases:view' },
          { id: 'purchases_suppliers', label: 'Listes des fournisseurs', permission: 'purchases:suppliers' },
          { id: 'purchases_invoices', label: 'Factures', permission: 'purchases:view' },
          { id: 'purchases_ocr', label: 'OCR des factures', permission: 'purchases:ocr' },
        ],
      },
    ],
  },
  {
    heading: 'Rapports et analyses',
    items: [
      {
        id: 'reports_mgmt',
        label: 'Rapports de gestion',
        icon: BarChart3,
        subItems: [
          { id: 'report_monthly', label: 'Rapport mensuel de gestion', permission: 'reports:view' },
          { id: 'report_sales', label: 'Rapport sur les ventes', permission: 'reports:view' },
          { id: 'report_purchases', label: 'Rapport achats & fournisseurs', permission: 'reports:view' },
          { id: 'report_expenses', label: 'Rapport sur les dépenses', permission: 'reports:view' },
          { id: 'report_stocks', label: 'Rapport sur les stocks', permission: 'reports:view' },
          { id: 'report_finance', label: 'Rapport financier', permission: 'reports:financial' },
          { id: 'report_tax', label: 'Rapport fiscal', permission: 'reports:financial' },
          { id: 'report_export', label: 'Export', permission: 'reports:view' },
          { id: 'report_archive', label: 'Archive', permission: 'reports:view' },
        ],
      },
    ],
  },
  {
    heading: 'Équipe et accès',
    items: [
      {
        id: 'staff_mgmt',
        label: 'Gestion du personnel',
        icon: Users,
        subItems: [
          { id: 'staff_employees', label: 'Employés', permission: 'hr:view' },
          { id: 'staff_schedule', label: 'Planning & Présence', permission: 'hr:view' },
          { id: 'staff_finance', label: 'Suivi financier', permission: 'hr:financial' },
        ],
      },
    ],
  },
  {
    heading: 'Réglages',
    items: [
      {
        // One import page: pick what to import, then the same three steps (file → preview with
        // errors → confirm). For history and the first set-up; the till records the day itself.
        id: 'data_import',
        label: 'Import de données',
        icon: FileUp,
        subItems: [
          { id: 'import_sales', label: 'Ventes', permission: 'sales:create' },
          { id: 'import_stock', label: 'Stock', permission: 'stock:import' },
          { id: 'import_products', label: 'Produits', permission: 'products:import' },
          { id: 'import_subrecipes', label: 'Sous-recettes', permission: 'products:import' },
          { id: 'import_purchases', label: 'Achats', permission: 'purchases:import' },
          { id: 'import_suppliers', label: 'Fournisseurs', permission: 'purchases:import' },
          { id: 'import_invoices', label: 'Factures', permission: 'purchases:import' },
        ],
      },
    ],
  },
  {
    heading: "Journal d'activité",
    items: [
      {
        id: 'activity_log',
        label: "Journal d'activité",
        icon: History,
        permission: 'activity_log:view',
      },
    ],
  },
];

// --- Pictures and one-line explanations for the tiles ---------------------------------------------

type Icon = React.ComponentType<{ className?: string; size?: number }>;
export interface ScreenMeta {
  icon: Icon;
  hint: string;
  tone: string; // tile colour: background + icon colour
}

const T = {
  emerald: 'bg-emerald-50 text-emerald-700',
  blue: 'bg-blue-50 text-blue-700',
  amber: 'bg-amber-50 text-amber-700',
  violet: 'bg-violet-50 text-violet-700',
  rose: 'bg-rose-50 text-rose-700',
  sky: 'bg-sky-50 text-sky-700',
  gray: 'bg-gray-100 text-gray-700',
};

export const SCREEN_META: Record<string, ScreenMeta> = {
  overview: { icon: LayoutDashboard, hint: 'Chiffres du jour et du mois', tone: T.emerald },
  notifications: { icon: Bell, hint: 'Stocks bas, factures, alertes', tone: T.rose },
  pos: { icon: Store, hint: 'Caisse, salle, préparation', tone: T.emerald },
  pos_admin: { icon: SlidersHorizontal, hint: 'Plan, carte, réglages', tone: T.gray },
  sales_mgmt: { icon: Receipt, hint: 'Ventes et calcul du jour', tone: T.blue },
  stock: { icon: Boxes, hint: 'Produits en stock, inventaires', tone: T.amber },
  products_recipes_mgmt: { icon: ChefHat, hint: 'Produits et recettes', tone: T.violet },
  expenses_mgmt: { icon: Wallet, hint: 'Dépenses du café', tone: T.rose },
  purchases_mgmt: { icon: ShoppingCart, hint: 'Achats et fournisseurs', tone: T.sky },
  reports_mgmt: { icon: BarChart3, hint: 'Rapports et exports', tone: T.blue },
  staff_mgmt: { icon: Users, hint: 'Employés et planning', tone: T.violet },
  activity_log: { icon: History, hint: 'Qui a fait quoi', tone: T.gray },
  data_import: { icon: FileUp, hint: 'Ventes, stock, produits, achats…', tone: T.gray },
  import_sales: { icon: ShoppingBag, hint: 'Historique des ventes', tone: T.blue },
  import_stock: { icon: Boxes, hint: 'Inventaire, ingrédients, mouvements', tone: T.amber },
  import_products: { icon: Package, hint: 'Produits et prix', tone: T.violet },
  import_subrecipes: { icon: ListTree, hint: 'Préparations de base', tone: T.amber },
  import_purchases: { icon: ShoppingCart, hint: 'Commandes d’achat', tone: T.sky },
  import_suppliers: { icon: Truck, hint: 'Carnet des fournisseurs', tone: T.blue },
  import_invoices: { icon: FileText, hint: 'Factures fournisseurs', tone: T.amber },

  // Caisse & service
  pos_register: { icon: Banknote, hint: 'Encaisser, plan de salle, comptoir', tone: T.emerald },
  pos_room: { icon: LayoutGrid, hint: 'Tables, demandes, réservations', tone: T.sky },
  pos_prep: { icon: Coffee, hint: 'Écrans cuisine et bar', tone: T.amber },
  pos_history: { icon: ReceiptText, hint: 'Retrouver un ticket, sessions', tone: T.blue },
  pos_staff: { icon: Clock, hint: 'Arrivée, pause, départ', tone: T.violet },
  // Paramétrage caisse
  pos_reports: { icon: Brain, hint: 'Tableau de bord, prévisions', tone: T.emerald },
  pos_plan: { icon: PenTool, hint: 'Dessiner la salle, QR codes', tone: T.sky },
  pos_catalog: { icon: BookOpen, hint: 'Carte, prix, offres', tone: T.amber },
  pos_clients: { icon: HeartHandshake, hint: 'Clients, fidélité, avis', tone: T.rose },
  pos_config: { icon: Settings2, hint: 'Imprimantes, règles, paramètres', tone: T.gray },
  // Ventes
  sales: { icon: ShoppingBag, hint: 'Liste des ventes', tone: T.blue },
  sales_manual_add: { icon: PlusCircle, hint: 'Saisir une vente à la main', tone: T.emerald },
  sales_import: { icon: FileUp, hint: 'Importer un fichier', tone: T.gray },
  sales_cash_check: { icon: Calculator, hint: 'Compter la caisse du jour', tone: T.amber },
  // Stock
  stock_overview: { icon: Boxes, hint: 'Quantités en stock', tone: T.amber },
  stock_movements: { icon: ArrowLeftRight, hint: 'Entrées, sorties, transferts', tone: T.blue },
  stock_inventory: { icon: ClipboardCheck, hint: 'Compter le stock', tone: T.emerald },
  stock_losses: { icon: TrendingDown, hint: 'Casse, pertes, ajustements', tone: T.rose },
  stock_lots: { icon: CalendarClock, hint: 'Dates de péremption', tone: T.violet },
  stock_units: { icon: Ruler, hint: 'kg, L, pièce…', tone: T.gray },
  stock_import: { icon: FileUp, hint: 'Importer un fichier', tone: T.gray },
  // Produits
  prm_products: { icon: Package, hint: 'Liste des produits', tone: T.violet },
  prm_add_product: { icon: PlusCircle, hint: 'Créer un produit', tone: T.emerald },
  prm_subrecipes: { icon: ListTree, hint: 'Préparations de base', tone: T.amber },
  prm_catalog: { icon: Library, hint: 'Catalogue complet', tone: T.blue },
  prm_import: { icon: FileUp, hint: 'Importer un fichier', tone: T.gray },
  // Dépenses
  expenses: { icon: Wallet, hint: 'Saisir et voir les dépenses', tone: T.rose },
  expenses_categories: { icon: FolderTree, hint: 'Familles de dépenses', tone: T.gray },
  // Achats
  purchases_acquisitions: { icon: ShoppingCart, hint: 'Commandes et réceptions', tone: T.sky },
  purchases_suppliers: { icon: Truck, hint: 'Carnet des fournisseurs', tone: T.blue },
  purchases_invoices: { icon: FileText, hint: 'Factures fournisseurs', tone: T.amber },
  purchases_ocr: { icon: ScanLine, hint: 'Photographier une facture', tone: T.emerald },
  purchases_import: { icon: FileUp, hint: 'Importer un fichier', tone: T.gray },
  // Rapports
  report_monthly: { icon: CalendarDays, hint: 'Le mois en un coup d’œil', tone: T.emerald },
  report_sales: { icon: LineChart, hint: 'Ventes par période', tone: T.blue },
  report_purchases: { icon: Truck, hint: 'Achats et fournisseurs', tone: T.sky },
  report_expenses: { icon: PieChart, hint: 'Où va l’argent', tone: T.rose },
  report_stocks: { icon: Boxes, hint: 'Valeur et mouvements du stock', tone: T.amber },
  report_finance: { icon: Landmark, hint: 'Résultat et marges', tone: T.violet },
  report_tax: { icon: Percent, hint: 'TVA et fiscalité', tone: T.gray },
  report_export: { icon: Download, hint: 'Excel, CSV, PDF', tone: T.gray },
  report_archive: { icon: Archive, hint: 'Anciens rapports', tone: T.gray },
  // Personnel
  staff_employees: { icon: UserRound, hint: 'Fiches des employés', tone: T.violet },
  staff_schedule: { icon: CalendarDays, hint: 'Planning et présences', tone: T.blue },
  staff_finance: { icon: Banknote, hint: 'Salaires et avances', tone: T.emerald },
};

export const metaOf = (id: string, fallback?: Icon): ScreenMeta => SCREEN_META[id] ?? { icon: fallback ?? LayoutGrid, hint: '', tone: T.gray };

// The home screen is the launcher: the former dashboard lives under "overview".
export const HOME_TAB = 'dashboard';
export const tabOfItem = (id: string) => (id === 'dashboard' ? 'overview' : id);

export const subAllowedBy = (hasPermission: (k: string) => boolean) => (sub: SubMenuItem): boolean =>
  sub.anyPermission ? sub.anyPermission.some(hasPermission) : !sub.permission || hasPermission(sub.permission);

export const itemVisibleBy = (hasPermission: (k: string) => boolean) => (item: MenuItem): boolean =>
  item.subItems?.length ? item.subItems.some(subAllowedBy(hasPermission)) : !item.permission || hasPermission(item.permission);

/** The menu entry a screen belongs to (for the header title and the back button). */
export const parentOf = (tab: string): MenuItem | undefined => {
  for (const sec of MENU_SECTIONS) for (const item of sec.items) if (tabOfItem(item.id) === tab || (item.id === 'sales_mgmt' && tab === 'sales')) return item;
  return undefined;
};

/** Whether the open screen may be shown to this person (deep links included). Data is always
 *  refused by the server; this keeps people from landing on an empty module that looks real. */
export const screenAllowed = (tab: string, sub: string, hasPermission: (k: string) => boolean): boolean => {
  if (tab === HOME_TAB || tab === 'account_sessions') return true;
  if (tab === 'settings') return hasPermission('settings:manage');
  const item = parentOf(tab);
  if (!item) return true;
  const subItem = sub ? item.subItems?.find((x) => x.id === sub) : undefined;
  return subItem ? subAllowedBy(hasPermission)(subItem) : itemVisibleBy(hasPermission)(item);
};

/** Title of the open screen, for the header. */
export const screenTitle = (tab: string, sub: string): string => {
  if (tab === HOME_TAB) return 'Accueil';
  const item = parentOf(tab);
  if (item) return item.subItems?.find((x) => x.id === sub)?.label ?? item.label;
  const extra: Record<string, string> = { settings: 'Paramètres', account_sessions: 'Mes sessions', roles_permissions: 'Rôles & permissions' };
  return extra[tab] ?? '';
};
