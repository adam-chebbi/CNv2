// Every screen of the staff app with the permission that opens it (mirrors src/nav/menuModel.tsx
// and src/pos/PosModule.tsx). `any` = one of these permissions is enough.
const pos = (sub, perm, label) => ({ tab: 'pos', sub, any: [].concat(perm), label });
const adm = (sub, perm, label) => ({ tab: 'pos_admin', sub, any: [].concat(perm), label });
const m = (tab, sub, perm, label) => ({ tab, sub, any: perm ? [perm] : [], label });

export const SCREENS = [
  { tab: 'dashboard', sub: '', any: [], label: 'Accueil (tuiles)' },
  m('overview', '', 'dashboard:view', 'Tableau de bord'),
  m('notifications', '', 'notifications:view', 'Alertes de gestion'),
  // Caisse & service
  pos('pos_register', 'pos:sell', 'Caisse'),
  pos('pos_floor', 'floor:view', 'Plan de salle'),
  pos('pos_actions', 'actions:view', 'Actions à traiter'),
  pos('pos_reservations', 'reservations:view', 'Réservations'),
  pos('pos_cancellations', 'cancel:request', 'Annulations'),
  pos('pos_kitchen', 'prep:kitchen', 'Cuisine'),
  pos('pos_bar', 'prep:bar', 'Bar'),
  pos('pos_tickets', 'pos:history', 'Tickets'),
  pos('pos_sessions', 'cash:view', 'Sessions de caisse'),
  pos('pos_timeclock', 'timeclock:self', 'Mon pointage'),
  pos('pos_team', 'timeclock:team', 'Équipe'),
  // Paramétrage caisse
  adm('pos_dashboard', 'dashboard:view', 'Pilotage'),
  adm('pos_sales_report', 'reports:view', 'Rapport des ventes'),
  adm('pos_insights', 'insights:view', 'Prévisions & alertes'),
  adm('pos_journal', 'activity_log:view', 'Journal'),
  adm('pos_floor_designer', ['floor:manage', 'floor:assets'], 'Concepteur 2D/3D'),
  adm('pos_floor_editor', 'floor:manage', 'Tables & QR codes'),
  adm('pos_menu', 'products:manage', 'Carte & disponibilités'),
  adm('pos_offers', 'offers:manage', 'Réductions & offres'),
  adm('pos_consumption', 'stock:view', 'Fiche de consommation'),
  adm('pos_customers', 'customers:view', 'Clients'),
  adm('pos_loyalty', 'loyalty:manage', 'Fidélité'),
  adm('pos_feedback', 'feedback:manage', 'FAQ & avis'),
  adm('pos_setup', 'pos:settings', 'Mise en service'),
  adm('pos_settings', 'pos:settings', 'Paramètres caisse'),
  adm('pos_rules', 'rules:service', 'Règles'),
  adm('pos_printers', 'pos:settings', 'Imprimantes & tiroir'),
  adm('pos_equipment', 'equipment:view', 'Machines'),
  adm('pos_recette', 'pos:settings', 'Recette'),
  // Gestion
  m('sales_mgmt', 'sales', 'sales:view', 'Ventes'),
  m('sales_mgmt', 'sales_manual_add', 'sales:create', 'Ajout manuel ventes'),
  m('sales_mgmt', 'sales_cash_check', 'sales:cash_check', 'Calcul du quotidien'),
  m('stock', 'stock_overview', 'stock:view', 'Stock'),
  m('stock', 'stock_movements', 'stock:manage', 'Mouvements de stock'),
  m('stock', 'stock_inventory', 'stock:manage', 'Inventaires'),
  m('stock', 'stock_losses', 'stock:manage', 'Pertes & ajustements'),
  m('stock', 'stock_lots', 'stock:view', 'Lots & péremptions'),
  m('stock', 'stock_units', 'stock:manage', 'Unités'),
  m('products_recipes_mgmt', 'prm_products', 'products:view', 'Produits'),
  m('products_recipes_mgmt', 'prm_add_product', 'products:manage', 'Ajout produits'),
  m('products_recipes_mgmt', 'prm_subrecipes', 'products:manage', 'Sous-recettes'),
  m('products_recipes_mgmt', 'prm_catalog', 'products:view', 'Catalogue'),
  m('expenses_mgmt', 'expenses', 'expenses:view', 'Dépenses'),
  m('expenses_mgmt', 'expenses_categories', 'expenses:categories', 'Catégories de dépenses'),
  m('purchases_mgmt', 'purchases_acquisitions', 'purchases:view', 'Achats'),
  m('purchases_mgmt', 'purchases_suppliers', 'purchases:suppliers', 'Fournisseurs'),
  m('purchases_mgmt', 'purchases_invoices', 'purchases:view', 'Factures'),
  m('purchases_mgmt', 'purchases_ocr', 'purchases:ocr', 'OCR factures'),
  m('reports_mgmt', 'report_monthly', 'reports:view', 'Rapport mensuel'),
  m('reports_mgmt', 'report_sales', 'reports:view', 'Rapport ventes'),
  m('reports_mgmt', 'report_finance', 'reports:financial', 'Rapport financier'),
  m('reports_mgmt', 'report_tax', 'reports:financial', 'Rapport fiscal'),
  m('staff_mgmt', 'staff_employees', 'hr:view', 'Employés'),
  m('staff_mgmt', 'staff_schedule', 'hr:view', 'Planning & présence'),
  m('staff_mgmt', 'staff_finance', 'hr:financial', 'Suivi financier RH'),
  m('activity_log', '', 'activity_log:view', 'Journal d’activité'),
  m('settings', '', null, 'Paramètres'),
  m('account_sessions', '', null, 'Mes sessions'),
  m('roles_permissions', '', 'roles:manage', 'Rôles & permissions'),
];

export const PUBLIC_PAGES = [
  { path: '/t/Kmj3Qax5ozJzpRpw', label: 'QR table T1 (menu client)' },
  { path: '/compte', label: 'Espace client' },
  { path: '/reserver', label: 'Réserver une table' },
  { path: '/commandes-pretes', label: 'Écran commandes prêtes' },
  { path: '/', label: 'Connexion personnel' },
];

export const url = (s) => `/?tab=${s.tab}${s.sub ? `&sub=${s.sub}` : ''}`;
export const slug = (s) => `${s.tab}${s.sub ? '-' + s.sub : ''}`;
