import { randomBytes } from 'node:crypto';
import { db } from '../db/connection.js';
import { readPosSettings } from '../routes/posCatalog.js';
import { pointsFor } from '../../src/data/loyalty.js';
import type { ReceiptExtras } from '../../src/data/receipts.js';
import { balanceOf, eligibleOfSale, listRewards, readLoyaltySettings } from './loyalty.js';
import { getSaleRow, saleDetail, type SaleRow } from './posService.js';
import { normalizeTnPhone } from './customerLink.js';
import { rule } from './rules.js';

// What a customer ticket says beyond the items: who served and cashed, how it was ordered (QR code
// of the table, waiter, counter), the customer with a masked phone, the loyalty points, and the
// link to the ticket's own page on the public site (QR code at the bottom). Never a Wi-Fi password.

/** "Sarah Mansour" → "Sarah M." (staff and customers are never printed in full). */
export const shortName = (full: string | null | undefined): string | null => {
  const parts = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
};

/** "98123456" → "98 123 ***": the last three digits are hidden. */
export const maskPhone = (raw: string | null | undefined): string | null => {
  const phone = normalizeTnPhone(raw) ?? (raw ?? '').replace(/\D/g, '');
  if (phone.length < 6) return null;
  const visible = phone.slice(0, -3);
  return `${visible.replace(/(\d{2})(\d{3})?(\d*)/, (_m, a: string, b?: string, c?: string) => [a, b, c].filter(Boolean).join(' '))} ***`;
};

/** The ticket's token, created the first time; unguessable (24 random bytes). */
export const receiptTokenOf = (saleId: string): string => {
  const row = db.prepare('SELECT receipt_token FROM pos_sales WHERE id = ?').get(saleId) as { receipt_token: string | null } | undefined;
  if (row?.receipt_token) return row.receipt_token;
  const token = randomBytes(24).toString('base64url');
  db.prepare('UPDATE pos_sales SET receipt_token = COALESCE(receipt_token, ?) WHERE id = ?').run(token, saleId);
  return (db.prepare('SELECT receipt_token FROM pos_sales WHERE id = ?').get(saleId) as { receipt_token: string }).receipt_token;
};

export const receiptUrlOf = (saleId: string): string | null => {
  const base = readPosSettings().publicAppUrl;
  return base ? `${base.replace(/\/$/, '')}/r/${receiptTokenOf(saleId)}` : null;
};

const CHANNEL_LABELS: Record<string, string> = { qr: 'QR code de la table', staff: 'Serveur', counter: 'Comptoir' };

/** How the items were ordered: "QR code de la table", "Serveur + QR code de la table"… */
export const originOf = (saleId: string): string | null => {
  const rows = db
    .prepare("SELECT channel, COUNT(*) AS n FROM pos_orders WHERE sale_id = ? AND status = 'validated' GROUP BY channel ORDER BY n DESC")
    .all(saleId) as { channel: string; n: number }[];
  const labels = rows.map((r) => CHANNEL_LABELS[r.channel] ?? r.channel);
  return labels.length ? labels.join(' + ') : null;
};

const isSplit = (saleId: string): boolean => Boolean(db.prepare('SELECT 1 FROM sale_splits WHERE sale_id = ? LIMIT 1').get(saleId));

/** Points this ticket earns (or earned): the ledger once credited, otherwise the rule. */
const pointsOfSale = (sale: SaleRow): number => {
  const credited = (db.prepare("SELECT COALESCE(SUM(points), 0) AS p FROM loyalty_ledger WHERE sale_id = ? AND type = 'earn'").get(sale.id) as { p: number }).p;
  if (credited > 0) return credited;
  const settings = readLoyaltySettings();
  if (!settings.enabled || isSplit(sale.id)) return 0;
  return pointsFor(Math.min(eligibleOfSale(sale), sale.total_mil), settings);
};

/** Until when a guest who was not identified can claim this ticket's points; null when not possible. */
export const claimWindow = (sale: SaleRow): { points: number; until: Date } | null => {
  const days = rule<number>('receipt_points_claim_days');
  if (days <= 0 || sale.status !== 'completed' || sale.customer_id || sale.points_claimed_at || !sale.completed_at) return null;
  if (!readLoyaltySettings().enabled || isSplit(sale.id)) return null;
  const until = new Date(Date.parse(sale.completed_at) + days * 86_400_000);
  if (until.getTime() < Date.now()) return null;
  const points = pointsOfSale(sale);
  return points > 0 ? { points, until } : null;
};

export const dateFr = (d: Date): string => d.toLocaleDateString('fr-FR', { timeZone: 'Africa/Tunis', day: '2-digit', month: '2-digit', year: 'numeric' });

/** Loyalty block: the identified customer's points, or the invitation to claim them. */
export const loyaltyOfSale = (sale: SaleRow): ReceiptExtras['loyalty'] => {
  if (!readLoyaltySettings().enabled) return null;
  if (sale.customer_id) {
    const earned = sale.status === 'completed' ? pointsOfSale(sale) : 0;
    const credited = (db.prepare("SELECT 1 FROM loyalty_ledger WHERE sale_id = ? AND type = 'earn' LIMIT 1").get(sale.id) as unknown) !== undefined;
    // Printed in the same instant the sale is settled: the points may not be written yet.
    const balance = balanceOf(sale.customer_id).available + (credited ? 0 : earned);
    const redeemed = (db.prepare('SELECT r.name FROM sale_rewards sr JOIN loyalty_rewards r ON r.id = sr.reward_id WHERE sr.sale_id = ?').all(sale.id) as { name: string }[]).map((r) => r.name);
    const next = listRewards(true).filter((r) => r.pointsCost > balance).sort((a, b) => a.pointsCost - b.pointsCost)[0];
    return { kind: 'member', earned, balance, redeemed, next: next ? { name: next.name, missing: next.pointsCost - balance } : null };
  }
  const claim = claimWindow(sale);
  return claim ? { kind: 'claim', points: claim.points, until: dateFr(claim.until) } : null;
};

export const customerLabel = (customerId: string | null): string | null => {
  if (!customerId) return null;
  const c = db.prepare('SELECT first_name, last_name, phone FROM customers WHERE id = ?').get(customerId) as { first_name: string; last_name: string; phone: string | null } | undefined;
  if (!c) return null;
  // First name and the initial of the family name ("Ben Ali" → "B.").
  const initial = c.last_name.trim()[0];
  const name = c.first_name.trim() ? `${c.first_name.trim()}${initial ? ` ${initial.toUpperCase()}.` : ''}` : null;
  return [name, maskPhone(c.phone)].filter(Boolean).join(' · ') || null;
};

export const receiptExtras = (saleId: string): ReceiptExtras => {
  const sale = getSaleRow(saleId);
  const orderNumbers = (db.prepare("SELECT order_number FROM pos_orders WHERE sale_id = ? AND status = 'validated' ORDER BY order_number").all(saleId) as { order_number: number }[]).map((o) => o.order_number);
  const cashierFull =
    sale.completed_by ??
    (db.prepare("SELECT created_by FROM pos_payments WHERE sale_id = ? AND kind != 'refund' ORDER BY created_at DESC LIMIT 1").get(saleId) as { created_by: string } | undefined)?.created_by ??
    null;
  const registerName = sale.session_id
    ? ((db.prepare('SELECT r.name FROM cash_sessions s JOIN cash_registers r ON r.id = s.register_id WHERE s.id = ?').get(sale.session_id) as { name: string } | undefined)?.name ?? null)
    : null;
  const covers = sale.visit_id ? ((db.prepare('SELECT covers FROM visits WHERE id = ?').get(sale.visit_id) as { covers: number | null } | undefined)?.covers ?? null) : null;
  return {
    orderNumbers,
    cashier: shortName(cashierFull),
    registerName,
    covers,
    origin: originOf(saleId),
    customer: customerLabel(sale.customer_id),
    loyalty: loyaltyOfSale(sale),
    // Only a settled sale has a ticket page; a bill in progress has no link yet.
    receiptUrl: sale.status === 'completed' ? receiptUrlOf(saleId) : null,
  };
};

/** Sale detail plus the receipt extras: what every printed customer ticket is built from. */
export const receiptSale = (saleId: string) => {
  const detail = saleDetail(saleId);
  return { ...detail, waiters: detail.waiters.map((w) => shortName(w) ?? w), extras: receiptExtras(saleId) };
};
