import { formatDt, type Millimes } from './money';

// Printed documents (amélioration 03): customer ticket, provisional bill, kitchen/bar ticket,
// cancellation ticket. Each document is a list of typed lines, rendered either as HTML (browser
// printing) or as ESC/POS bytes by the print agent — the same content whatever the printer.

export type ReceiptLine =
  | { t: 'text'; text: string; align?: 'left' | 'center' | 'right'; bold?: boolean; size?: 1 | 2; invert?: boolean }
  | { t: 'row'; left: string; right: string; bold?: boolean; size?: 1 | 2 }
  | { t: 'rule'; char?: '-' | '=' }
  | { t: 'box'; lines: string[] }
  | { t: 'qr'; data: string }
  | { t: 'logo' } // the café logo, black and white (public/receipt-logo.png, agent/receipt-logo.mjs)
  | { t: 'feed'; lines: number };

export interface PrintDocument {
  title: string;
  lines: ReceiptLine[];
  beep?: boolean; // kitchen printers: buzzer on arrival
  openDrawer?: boolean;
}

const PAYMENT_LABELS: Record<string, string> = { cash: 'Espèces', card: 'TPE', voucher: 'Ticket restaurant', credit: 'Ardoise' };
const DESTINATION_LABELS = { kitchen: 'CUISINE', bar: 'BAR' } as const;

const tunisTime = (iso: string, withDate = false): string =>
  new Date(iso).toLocaleString('fr-FR', withDate ? { timeZone: 'Africa/Tunis', dateStyle: 'short', timeStyle: 'short' } : { timeZone: 'Africa/Tunis', hour: '2-digit', minute: '2-digit' });

const money = (mil: Millimes): string => formatDt(mil, false);

// Words that make an instruction a possible allergy warning (shown framed and in bold).
// An allergy note names the risk ("allergie", "intolérant") or removes a real allergen ("sans gluten",
// "pas de noix"). Taste preferences ("sans sucre", "café au lait") are not allergies.
const ALLERGENS = ['gluten', 'lactose', 'lait', 'arachide', 'cacahu', 'noix', 'noisette', 'amande', 'œuf', 'oeuf', 'soja', 'sésame', 'sesame', 'poisson', 'crustac', 'fruits de mer', 'céleri', 'moutarde', 'pignon'];
export const looksLikeAllergyNote = (text: string | null | undefined): boolean => {
  if (!text) return false;
  const t = text.toLowerCase();
  if (/allerg|intol[ée]r|حساسية/.test(t)) return true;
  return ALLERGENS.some((a) => new RegExp(`(sans|pas de|pas d'|zéro|zero)[\\s]+(de[\\s]+)?${a}`).test(t));
};

// --- Kitchen / bar ticket -------------------------------------------------------------------------

export interface PrepTicketInput {
  destination: 'kitchen' | 'bar';
  label: string; // "T7" or "À emporter"
  tableName: string | null;
  orderNumber: number;
  pickupNumber: number | null;
  sentAt: string;
  waiter: string | null;
  covers: number | null;
  followUp: boolean; // a later dispatch for the same table
  urgent: boolean;
  lines: { quantity: number; name: string; variant: string | null; extras: string[]; instruction: string | null }[];
}

// Never any price or amount: the kitchen and bar have no access to amounts (§3.2).
export const prepTicketDocument = (p: PrepTicketInput, duplicateNumber = 0): PrintDocument => {
  const lines: ReceiptLine[] = [
    { t: 'text', text: DESTINATION_LABELS[p.destination], align: 'center', bold: true, size: 2, invert: true },
  ];
  if (duplicateNumber > 0) lines.push({ t: 'text', text: `DUPLICATA n°${duplicateNumber}`, align: 'center', bold: true });
  if (p.urgent) lines.push({ t: 'text', text: '!!! URGENT !!!', align: 'center', bold: true, size: 2 });
  lines.push(
    { t: 'text', text: p.tableName ? `TABLE ${p.tableName}` : p.pickupNumber ? `RETRAIT n°${p.pickupNumber}` : p.label.toUpperCase(), align: 'center', bold: true, size: 2 },
    { t: 'text', text: `${p.followUp ? 'SUITE — ' : ''}Commande n°${p.orderNumber}`, align: 'center', bold: p.followUp },
    { t: 'text', text: [tunisTime(p.sentAt), p.waiter, p.covers ? `${p.covers} couvert(s)` : null].filter(Boolean).join(' · '), align: 'center' },
    { t: 'rule', char: '=' }
  );
  p.lines.forEach((l) => {
    lines.push({ t: 'text', text: `${l.quantity} × ${l.name.toUpperCase()}`, bold: true, size: 2 });
    if (l.variant) lines.push({ t: 'text', text: `   ${l.variant}` });
    l.extras.forEach((e) => lines.push({ t: 'text', text: `   + ${e}` }));
    if (l.instruction) lines.push({ t: 'box', lines: [`${looksLikeAllergyNote(l.instruction) ? 'ALLERGIE : ' : ''}${l.instruction}`] });
    lines.push({ t: 'rule' });
  });
  lines.push({ t: 'feed', lines: 2 });
  return { title: `${DESTINATION_LABELS[p.destination]} ${p.label} n°${p.orderNumber}`, lines, beep: true };
};

export interface CancelTicketInput {
  destination: 'kitchen' | 'bar';
  tableName: string | null;
  label: string;
  orderNumber: number;
  decidedAt: string;
  reason: string;
  lines: { quantity: number; name: string }[];
}

export const cancelTicketDocument = (c: CancelTicketInput): PrintDocument => ({
  title: `ANNULATION ${c.label}`,
  beep: true,
  lines: [
    { t: 'text', text: '*** ANNULÉ ***', align: 'center', bold: true, size: 2, invert: true },
    { t: 'text', text: c.tableName ? `TABLE ${c.tableName}` : c.label.toUpperCase(), align: 'center', bold: true, size: 2 },
    { t: 'text', text: `Commande n°${c.orderNumber} · ${tunisTime(c.decidedAt)}`, align: 'center' },
    { t: 'rule', char: '=' },
    ...c.lines.map((l): ReceiptLine => ({ t: 'text', text: `${l.quantity} × ${l.name.toUpperCase()}`, bold: true, size: 2 })),
    { t: 'box', lines: [`Motif : ${c.reason}`] },
    { t: 'feed', lines: 2 },
  ],
});

// --- Customer documents ---------------------------------------------------------------------------

export interface ReceiptSale {
  ticketNumber: string | null;
  status: string;
  serviceType: 'dine_in' | 'takeaway';
  tableName: string | null;
  pickupNumber?: number | null;
  offlineRef?: string | null;
  waiters: string[];
  createdAt: string;
  completedAt: string | null;
  grossMil: number;
  totalMil: number;
  paidMil: number;
  ticketDiscounts: { label: string; amountMil: number }[];
  vat: { rate: number; baseMil: number; vatMil: number }[];
  orders: { status: string; lines: ReceiptItem[] }[];
  payments: { kind: string; method: string; amountMil: number; tenderedMil: number | null; changeMil: number }[];
  /** Built by the server (who, where, how it was ordered, loyalty, link); absent offline. */
  extras?: ReceiptExtras | null;
}

export interface ReceiptItem {
  id?: string;
  status: string;
  quantity: number;
  displayName: string;
  name?: string;
  variant?: { label: string } | null;
  extras?: { name: string; priceMil: number }[];
  unitPriceMil?: number;
  grossMil: number;
  itemDiscounts: { label: string; amountMil: number }[];
}

export interface ReceiptExtras {
  orderNumbers: number[];
  cashier: string | null; // "Sarah M."
  registerName: string | null;
  covers: number | null;
  origin: string | null; // "QR code de la table", "Serveur", "Comptoir"…
  customer: string | null; // "Yasmine B. · 22 345 ***"
  loyalty:
    | { kind: 'member'; earned: number; balance: number; redeemed: string[]; next: { name: string; missing: number } | null }
    | { kind: 'claim'; points: number; until: string }
    | null;
  receiptUrl: string | null; // public page of this ticket (QR code at the bottom)
}

// The café's credentials printed on every customer document, from the settings (never in the
// code). No Wi-Fi password is ever printed.
export interface ReceiptIdentity {
  name: string;
  address: string;
  phone: string;
  website: string;
  taxId: string; // matricule fiscal
  tradeRegister: string; // registre de commerce
  thanks: string;
  openingHours: string;
}
export const DEFAULT_IDENTITY: ReceiptIdentity = { name: 'Café Noir', address: '', phone: '', website: '', taxId: '', tradeRegister: '', thanks: 'Merci et à bientôt !', openingHours: '' };
let identityProvider: () => ReceiptIdentity = () => DEFAULT_IDENTITY;
/** The server reads the settings; the browser passes what it loaded. */
export const setReceiptIdentityProvider = (provider: () => ReceiptIdentity): void => {
  identityProvider = provider;
};

const header = (withLogo = false): ReceiptLine[] => {
  const id = identityProvider();
  const contact = [id.phone && `Tél. ${id.phone}`, id.website].filter(Boolean).join(' · ');
  const legal = [id.taxId && `MF ${id.taxId}`, id.tradeRegister && `RC ${id.tradeRegister}`].filter(Boolean).join(' · ');
  return [
    // The logo carries the name; without it (bills, tests) the name is printed in large type.
    withLogo ? { t: 'logo' } : { t: 'text', text: (id.name || 'Café Noir').toUpperCase(), align: 'center', bold: true, size: 2 },
    ...(id.address ? [{ t: 'text', text: id.address, align: 'center' } as ReceiptLine] : []),
    ...(contact ? [{ t: 'text', text: contact, align: 'center' } as ReceiptLine] : []),
    ...(legal ? [{ t: 'text', text: legal, align: 'center' } as ReceiptLine] : []),
    { t: 'feed', lines: 1 },
  ];
};

const footer = (reviewUrl?: string | null): ReceiptLine[] => {
  const id = identityProvider();
  const lines: ReceiptLine[] = [{ t: 'feed', lines: 1 }, { t: 'text', text: id.thanks || 'Merci et à bientôt !', align: 'center', bold: true }];
  if (id.openingHours) lines.push({ t: 'text', text: id.openingHours, align: 'center' });
  if (reviewUrl) lines.push({ t: 'feed', lines: 1 }, { t: 'qr', data: reviewUrl }, { t: 'text', text: `Votre avis compte${id.website ? ` · ${id.website}` : ''}`, align: 'center' });
  return lines;
};

const activeLines = (sale: ReceiptSale) => sale.orders.filter((o) => o.status === 'validated').flatMap((o) => o.lines.filter((l) => l.status === 'active'));

// Quantity in its own column, name, price on the right; discounts indented under their line.
const itemLines = (sale: ReceiptSale): ReceiptLine[] =>
  activeLines(sale).flatMap((l): ReceiptLine[] => [
    { t: 'row', left: `${String(l.quantity).padStart(2, ' ')}  ${l.displayName}`, right: money(l.grossMil) },
    ...l.itemDiscounts.map((d): ReceiptLine => ({ t: 'row', left: `      ${d.label}`, right: `-${money(d.amountMil)}` })),
  ]);

/** Ticket number and time on one row; table and waiter (or takeaway number) on the next. */
const context = (sale: ReceiptSale, title: string, at: string): ReceiptLine[] => {
  const parts: ReceiptLine[] = [{ t: 'row', left: title, right: tunisTime(at, true) }];
  const where = sale.tableName ? `Table ${sale.tableName}` : sale.serviceType === 'takeaway' ? 'À emporter' : 'Sur place';
  parts.push({ t: 'row', left: where, right: sale.waiters.length ? `Serveur ${sale.waiters.join(', ')}` : '' });
  if (sale.pickupNumber) parts.push({ t: 'text', text: `RETRAIT N° ${sale.pickupNumber}`, align: 'center', bold: true, size: 2 });
  return parts;
};

/** Sub-total (when discounts apply), discounts, TOTAL in large type, VAT per rate. */
const totals = (sale: ReceiptSale): ReceiptLine[] => {
  const discounts = activeLines(sale).reduce((s, l) => s + l.itemDiscounts.reduce((t, d) => t + d.amountMil, 0), 0) + sale.ticketDiscounts.reduce((s, d) => s + d.amountMil, 0);
  const lines: ReceiptLine[] = [];
  if (discounts > 0) {
    lines.push({ t: 'row', left: 'Sous-total', right: money(activeLines(sale).reduce((s, l) => s + l.grossMil, 0)) });
    sale.ticketDiscounts.forEach((d) => lines.push({ t: 'row', left: d.label, right: `-${money(d.amountMil)}` }));
  }
  lines.push({ t: 'row', left: 'TOTAL', right: formatDt(sale.totalMil), bold: true, size: 2 });
  sale.vat.forEach((v) => lines.push({ t: 'row', left: `  dont TVA ${Math.round(v.rate * 100)} %`, right: money(v.vatMil) }));
  return lines;
};

const seconds = (iso: string): string =>
  new Date(iso).toLocaleString('fr-FR', { timeZone: 'Africa/Tunis', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

// Each item, then its paid options under it ("+ Lait d'avoine   0,500"), like a café receipt:
// the base price (with its size) on the item, each extra on its own line, discounts last.
const detailedItems = (sale: ReceiptSale): ReceiptLine[] =>
  activeLines(sale).flatMap((l): ReceiptLine[] => {
    if (l.name === undefined || l.unitPriceMil === undefined) return itemLines({ ...sale, orders: [{ status: 'validated', lines: [l] }] });
    const extras = l.extras ?? [];
    const extrasMil = extras.reduce((s, e) => s + e.priceMil * l.quantity, 0);
    const name = l.variant?.label ? `${l.name} (${l.variant.label})` : l.name;
    return [
      { t: 'row', left: `${String(l.quantity).padStart(2, ' ')}  ${name}`, right: money(l.grossMil - extrasMil) },
      ...extras.map((e): ReceiptLine => ({ t: 'row', left: `      + ${e.name}`, right: e.priceMil > 0 ? money(e.priceMil * l.quantity) : '' })),
      ...l.itemDiscounts.map((d): ReceiptLine => ({ t: 'row', left: `      ${d.label}`, right: `-${money(d.amountMil)}` })),
    ];
  });

// Who and where: ticket and order numbers, cashier, register, table, waiter, how it was ordered,
// the customer (phone masked).
const contextRows = (sale: ReceiptSale, x: ReceiptExtras | null | undefined): ReceiptLine[] => {
  const rows: ReceiptLine[] = [];
  const add = (left: string, right: string | null | undefined) => {
    if (right) rows.push({ t: 'row', left, right });
  };
  add('Ticket n° :', sale.ticketNumber ?? sale.offlineRef ?? '—');
  if (x?.orderNumbers.length) add(x.orderNumbers.length > 1 ? 'Commandes n° :' : 'Commande n° :', x.orderNumbers.join(', '));
  add('Caissier :', x?.cashier);
  add('Caisse :', x?.registerName);
  add(
    'Service :',
    sale.tableName
      ? `Table ${sale.tableName}${x?.covers ? ` · ${x.covers} couvert${x.covers > 1 ? 's' : ''}` : ''}`
      : sale.serviceType === 'takeaway'
        ? 'À emporter'
        : 'Sur place'
  );
  if (sale.waiters.length) add(sale.waiters.length > 1 ? 'Serveurs :' : 'Serveur :', sale.waiters.join(', '));
  add('Commandé :', x?.origin);
  add('Client :', x?.customer);
  return rows;
};

const loyaltyLines = (x: ReceiptExtras | null | undefined): ReceiptLine[] => {
  const l = x?.loyalty;
  if (!l) return [];
  const pts = (n: number) => `${n} point${n > 1 ? 's' : ''}`;
  const lines: ReceiptLine[] = [{ t: 'text', text: 'FIDÉLITÉ', align: 'center', bold: true }];
  if (l.kind === 'member') {
    l.redeemed.forEach((r) => lines.push({ t: 'text', text: `Récompense utilisée : ${r}`, align: 'center' }));
    if (l.earned > 0) lines.push({ t: 'text', text: `+${pts(l.earned)} avec ce ticket`, align: 'center' });
    lines.push({ t: 'text', text: `Solde : ${pts(l.balance)}`, align: 'center', bold: true });
    if (l.next) lines.push({ t: 'text', text: `Plus que ${pts(l.next.missing)} pour : ${l.next.name}`, align: 'center' });
  } else {
    lines.push(
      { t: 'text', text: `Gagnez ${pts(l.points)} avec ce ticket`, align: 'center', bold: true },
      { t: 'text', text: `Scannez le QR code avant le ${l.until}`, align: 'center' }
    );
  }
  lines.push({ t: 'rule', char: '=' });
  return lines;
};

/** Sub-total, discounts, VAT included per rate, then the TOTAL in large type. */
const receiptTotals = (sale: ReceiptSale): ReceiptLine[] => {
  const items = activeLines(sale);
  const pad = '          ';
  const lines: ReceiptLine[] = [{ t: 'row', left: `${pad}Sous-total`, right: money(items.reduce((s, l) => s + l.grossMil, 0)) }];
  const itemDiscounts = items.reduce((s, l) => s + l.itemDiscounts.reduce((t, d) => t + d.amountMil, 0), 0);
  if (itemDiscounts > 0) lines.push({ t: 'row', left: `${pad}Remises`, right: `-${money(itemDiscounts)}` });
  sale.ticketDiscounts.forEach((d) => lines.push({ t: 'row', left: `${pad}${d.label}`, right: `-${money(d.amountMil)}` }));
  sale.vat.forEach((v) => lines.push({ t: 'row', left: `${pad}dont TVA ${Math.round(v.rate * 100)} %`, right: money(v.vatMil) }));
  lines.push({ t: 'row', left: 'TOTAL', right: formatDt(sale.totalMil), bold: true, size: 2 });
  return lines;
};

// Customer ticket, laid out like a café receipt: logo, address, date; who and where; items with
// their options; totals; payments; loyalty; and a QR code to the ticket's own page on the public
// site (never a Wi-Fi password).
export const receiptDocument = (sale: ReceiptSale, duplicateNumber = 0, reviewUrl?: string | null): PrintDocument => {
  const x = sale.extras;
  const lines: ReceiptLine[] = [];
  if (duplicateNumber > 0) lines.push({ t: 'text', text: `DUPLICATA n°${duplicateNumber}`, align: 'center', bold: true, invert: true });
  lines.push(
    ...header(true).filter((l) => l.t !== 'feed'),
    { t: 'text', text: seconds(sale.completedAt ?? sale.createdAt), align: 'center' },
    { t: 'rule', char: '=' },
    ...contextRows(sale, x)
  );
  if (sale.pickupNumber) lines.push({ t: 'text', text: `RETRAIT N° ${sale.pickupNumber}`, align: 'center', bold: true, size: 2 });
  lines.push({ t: 'rule', char: '=' }, ...detailedItems(sale), { t: 'rule', char: '=' }, ...receiptTotals(sale), { t: 'rule', char: '=' });
  sale.payments.forEach((p) => {
    if (p.kind === 'refund') lines.push({ t: 'row', left: `Remboursement ${PAYMENT_LABELS[p.method] ?? p.method}`, right: money(p.amountMil) });
    else {
      lines.push({ t: 'row', left: `${PAYMENT_LABELS[p.method] ?? p.method}${p.tenderedMil ? ` (reçu ${money(p.tenderedMil)})` : ''}`, right: money(p.amountMil) });
      if (p.changeMil) lines.push({ t: 'row', left: 'Monnaie rendue', right: money(p.changeMil) });
    }
  });
  if (sale.payments.length) lines.push({ t: 'rule', char: '=' });
  lines.push(...loyaltyLines(x));
  const id = identityProvider();
  lines.push({ t: 'feed', lines: 1 }, { t: 'text', text: id.thanks || 'Merci et à bientôt !', align: 'center', bold: true });
  if (id.openingHours) lines.push({ t: 'text', text: id.openingHours, align: 'center' });
  // The ticket's own page on the public site; without one, the review link as before.
  if (x?.receiptUrl) lines.push({ t: 'feed', lines: 1 }, { t: 'qr', data: x.receiptUrl }, { t: 'text', text: 'Votre ticket et vos points en ligne', align: 'center' });
  else if (reviewUrl) lines.push({ t: 'feed', lines: 1 }, { t: 'qr', data: reviewUrl }, { t: 'text', text: `Votre avis compte${id.website ? ` · ${id.website}` : ''}`, align: 'center' });
  lines.push({ t: 'feed', lines: 2 });
  return { title: `Ticket ${sale.ticketNumber ?? ''}`, lines };
};

export interface SplitPart {
  part: number;
  parts: number;
  label: string | null;
  amountMil: number;
  paidMil: number;
  /** items of this payer (split by item); null for an equal or free-amount share */
  lineIds: string[] | null;
  payments: ReceiptSale['payments'];
}

// One payer's receipt when the bill is split (amélioration 08): their items or their share.
export const splitReceiptDocument = (sale: ReceiptSale, p: SplitPart): PrintDocument => {
  const lines: ReceiptLine[] = [...header(), { t: 'rule' }];
  lines.push(
    ...context(sale, `${sale.ticketNumber ? `Ticket ${sale.ticketNumber}` : 'Addition'} · part ${p.part}/${p.parts}`, new Date().toISOString()),
    ...(p.label ? [{ t: 'text', text: p.label, align: 'center', bold: true } as ReceiptLine] : []),
    { t: 'rule', char: '=' }
  );
  if (p.lineIds) {
    const mine = new Set(p.lineIds);
    lines.push(...itemLines({ ...sale, orders: sale.orders.map((o) => ({ ...o, lines: o.lines.filter((l) => l.id && mine.has(l.id)) })) }));
  } else lines.push({ t: 'row', left: `Part ${p.part} sur ${p.parts} de l'addition`, right: money(p.amountMil) }, { t: 'row', left: 'Total de la table', right: money(sale.totalMil) });
  lines.push({ t: 'rule' }, { t: 'row', left: 'VOTRE PART', right: formatDt(p.amountMil), bold: true, size: 2 }, { t: 'rule' });
  p.payments.forEach((pay) => {
    lines.push({ t: 'row', left: `${PAYMENT_LABELS[pay.method] ?? pay.method}${pay.tenderedMil ? ` (reçu ${money(pay.tenderedMil)})` : ''}`, right: money(pay.amountMil) });
    if (pay.changeMil) lines.push({ t: 'row', left: 'Monnaie rendue', right: money(pay.changeMil) });
  });
  if (p.paidMil < p.amountMil) lines.push({ t: 'row', left: 'Reste à régler', right: money(p.amountMil - p.paidMil), bold: true });
  lines.push({ t: 'rule' }, ...footer(), { t: 'feed', lines: 2 });
  return { title: `Part ${p.part}/${p.parts}`, lines };
};

// Provisional bill: never a sales receipt, never numbered (§2.6).
export const billDocument = (sale: ReceiptSale): PrintDocument => ({
  title: `Addition ${sale.tableName ?? ''}`,
  lines: [
    ...header(),
    { t: 'text', text: 'ADDITION', align: 'center', bold: true, size: 2, invert: true },
    { t: 'text', text: 'Non valable comme ticket de caisse', align: 'center' },
    { t: 'rule' },
    ...context(sale, 'Addition', new Date().toISOString()),
    { t: 'rule', char: '=' },
    ...itemLines(sale),
    { t: 'rule' },
    ...totals(sale),
    ...(sale.paidMil > 0
      ? ([
          { t: 'row', left: 'Déjà réglé', right: money(sale.paidMil) },
          { t: 'row', left: 'Reste à régler', right: formatDt(sale.totalMil - sale.paidMil), bold: true },
        ] as ReceiptLine[])
      : []),
    { t: 'feed', lines: 2 },
  ],
});

export const testDocument = (printerName: string): PrintDocument => ({
  title: 'Page de test',
  beep: true,
  lines: [
    ...header(),
    { t: 'text', text: 'PAGE DE TEST', align: 'center', bold: true, size: 2, invert: true },
    { t: 'text', text: printerName, align: 'center' },
    { t: 'text', text: tunisTime(new Date().toISOString(), true), align: 'center' },
    { t: 'rule' },
    { t: 'row', left: 'Accents : éèêàçùô', right: '12,500' },
    { t: 'box', lines: ['Cadre d’instruction'] },
    { t: 'qr', data: 'https://cafenoir.tn' },
    { t: 'feed', lines: 2 },
  ],
});

// --- HTML rendering (browser printing, 80 mm) -----------------------------------------------------

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export const renderHtml = (doc: PrintDocument, qrImages: Record<string, string> = {}, logoSrc = '/receipt-logo.png'): string => {
  const body = doc.lines
    .map((l) => {
      switch (l.t) {
        case 'text':
          return `<p class="${[l.align ?? 'left', l.bold ? 'b' : '', l.size === 2 ? 'big' : '', l.invert ? 'inv' : ''].join(' ')}">${esc(l.text)}</p>`;
        case 'row':
          return `<p class="row ${l.bold ? 'b' : ''} ${l.size === 2 ? 'big' : ''}"><span>${esc(l.left)}</span><span>${esc(l.right)}</span></p>`;
        case 'rule':
          return `<hr class="${l.char === '=' ? 'double' : ''}">`;
        case 'box':
          return `<div class="box">${l.lines.map(esc).join('<br>')}</div>`;
        case 'qr':
          return qrImages[l.data] ? `<p class="center"><img src="${qrImages[l.data]}" alt="" width="110" height="110"></p>` : '';
        case 'logo':
          return `<p class="center logo"><img src="${esc(logoSrc)}" alt="Café Noir" width="150"></p>`;
        case 'feed':
          return '<div class="feed"></div>';
      }
    })
    .join('\n');
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${esc(doc.title)}</title><style>
@page { size: 80mm auto; margin: 3mm; }
body { font: 12px/1.45 'Courier New', monospace; width: 74mm; margin: 0 auto; color: #000; }
p { margin: 0; } .center { text-align: center; } .right { text-align: right; } .b { font-weight: bold; }
.big { font-size: 17px; } .inv { background: #000; color: #fff; padding: 2px 0; }
.row { display: flex; justify-content: space-between; gap: 6px; } .row span:first-child { white-space: pre-wrap; } .row span:last-child { white-space: nowrap; }
hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; } hr.double { border-top: 3px double #000; } .feed { height: 6px; }
.logo { margin: 2px 0 6px; }
.box { border: 2px solid #000; padding: 3px 5px; margin: 3px 0; font-weight: bold; font-size: 14px; }
</style></head><body>${body}</body></html>`;
};
