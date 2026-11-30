import { formatDt, type Millimes } from './money';
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from './cashSession';
import type { PrintDocument, ReceiptLine } from './receipts';

// Rapport Z: the end-of-session summary printed after « Clôturer » — takings per payment mode,
// VAT, discounts and items offered, cancellations and credit notes, ardoise, cash count and gap.
// Built by the server (figures) and printed on 80 mm paper by the browser or the print agent.

export interface ZReport {
  sessionId: string;
  registerName: string;
  status: 'open' | 'closed';
  openedBy: string;
  openedAt: string;
  closedBy: string | null;
  closedAt: string | null;
  printedAt: string;
  ticketCount: number;
  averageTicketMil: Millimes;
  grossMil: Millimes; // before discounts
  discountMil: Millimes; // offers, manual discounts, loyalty rewards (items offered included)
  offeredMil: Millimes; // items offered one by one
  offeredCount: number;
  /** Staff consumption and losses during the session — separate from items offered. */
  staffConsumption?: { count: number; items: number; costMil: Millimes; lossCount: number; lossCostMil: Millimes };
  revenueMil: Millimes; // settled sales of the session, all modes (ardoise included)
  paymentsByMethod: Record<PaymentMethod, Millimes>;
  vat: { rate: number; baseMil: Millimes; vatMil: Millimes }[];
  cancellations: { count: number; amountMil: Millimes };
  creditNotes: { count: number; amountMil: Millimes; refundedMil: Millimes };
  ardoise: { chargedMil: Millimes; settledCashMil: Millimes; settledCardMil: Millimes };
  cash: {
    openingFloatMil: Millimes;
    cashSalesMil: Millimes;
    cashInMil: Millimes;
    cashOutMil: Millimes;
    cashRefundsMil: Millimes;
    expectedMil: Millimes;
    countedMil: Millimes | null;
    differenceMil: Millimes | null;
  };
  openBills: number;
}

const m = (v: Millimes) => formatDt(v, false);
const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { timeZone: 'Africa/Tunis', dateStyle: 'short', timeStyle: 'short' });

export const zReportDocument = (z: ZReport, cafeName = 'Café Noir'): PrintDocument => {
  const row = (left: string, right: string, bold = false): ReceiptLine => ({ t: 'row', left, right, bold });
  const lines: ReceiptLine[] = [
    { t: 'text', text: cafeName, align: 'center', bold: true, size: 2 },
    { t: 'text', text: z.status === 'closed' ? 'RAPPORT Z — CLÔTURE' : 'RAPPORT X — PROVISOIRE', align: 'center', bold: true, invert: true },
    { t: 'text', text: z.registerName, align: 'center' },
    { t: 'rule' },
    row('Ouverture', `${when(z.openedAt)} ${z.openedBy}`),
    row('Clôture', z.closedAt ? `${when(z.closedAt)} ${z.closedBy ?? ''}` : '— en cours —'),
    { t: 'rule' },
    { t: 'text', text: 'VENTES', bold: true },
    row('Tickets', String(z.ticketCount)),
    row('Ticket moyen', m(z.averageTicketMil)),
    row('Brut', m(z.grossMil)),
    row('Remises et offerts', `-${m(z.discountMil)}`),
    ...(z.offeredCount > 0 ? [row(`  dont offerts (${z.offeredCount})`, `-${m(z.offeredMil)}`)] : []),
    row('CHIFFRE D’AFFAIRES', m(z.revenueMil), true),
    { t: 'rule' },
    { t: 'text', text: 'RÈGLEMENTS', bold: true },
    ...(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((k) => row(PAYMENT_METHOD_LABELS[k], m(z.paymentsByMethod[k] ?? 0))),
    { t: 'rule' },
    { t: 'text', text: 'TVA', bold: true },
    ...(z.vat.length ? z.vat.map((v) => row(`${Math.round(v.rate * 100)} % sur ${m(v.baseMil)}`, m(v.vatMil))) : [row('—', '0,000')]),
    { t: 'rule' },
    { t: 'text', text: 'SORTIES SANS VENTE', bold: true },
    row(`Offerts (${z.offeredCount})`, m(z.offeredMil)),
    row(`Conso. équipe (${z.staffConsumption?.items ?? 0}) coût`, m(z.staffConsumption?.costMil ?? 0)),
    row(`Pertes (${z.staffConsumption?.lossCount ?? 0}) coût`, m(z.staffConsumption?.lossCostMil ?? 0)),
    { t: 'rule' },
    { t: 'text', text: 'CORRECTIONS', bold: true },
    row(`Annulations (${z.cancellations.count})`, m(z.cancellations.amountMil)),
    row(`Avoirs (${z.creditNotes.count})`, m(z.creditNotes.amountMil)),
    row('  dont remboursé', m(z.creditNotes.refundedMil)),
    { t: 'rule' },
    { t: 'text', text: 'ARDOISES', bold: true },
    row('Mis sur ardoise', m(z.ardoise.chargedMil)),
    row('Réglé en espèces', m(z.ardoise.settledCashMil)),
    row('Réglé par carte', m(z.ardoise.settledCardMil)),
    { t: 'rule' },
    { t: 'text', text: 'ESPÈCES', bold: true },
    row('Fond de caisse', m(z.cash.openingFloatMil)),
    row('+ Ventes espèces', m(z.cash.cashSalesMil)),
    row('+ Entrées', m(z.cash.cashInMil)),
    row('- Sorties', m(z.cash.cashOutMil)),
    row('- Remboursements', m(z.cash.cashRefundsMil)),
    row('ATTENDU', m(z.cash.expectedMil), true),
    row('COMPTÉ', z.cash.countedMil === null ? '—' : m(z.cash.countedMil), true),
    row('ÉCART', z.cash.differenceMil === null ? '—' : m(z.cash.differenceMil), true),
    ...(z.ardoise.settledCardMil > 0 ? [{ t: 'text' as const, text: `TPE attendu : ${m(z.paymentsByMethod.card + z.ardoise.settledCardMil)} (ventes + ardoises)` }] : []),
    ...(z.openBills > 0 ? [{ t: 'box' as const, lines: [`${z.openBills} addition(s) encore ouverte(s)`] }] : []),
    { t: 'rule', char: '=' },
    { t: 'text', text: `Imprimé le ${when(z.printedAt)}`, align: 'center' },
    { t: 'feed', lines: 3 },
  ];
  return { title: `Rapport Z ${z.registerName}`, lines };
};
