import { randomBytes, randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { db } from '../db/connection.js';
import { asyncHandler, ApiError, notFound } from '../middleware/errors.js';
import { rateLimit } from '../lib/rateLimit.js';
import { currentCustomerId, setLoyaltyResolver, sha256 } from '../lib/clientIdentity.js';
import { balanceOf, creditEarn, listRewards, readLoyaltySettings } from '../lib/loyalty.js';
import { getSaleRow, saleDetail, type SaleRow } from '../lib/posService.js';
import { claimWindow, maskPhone, receiptExtras, shortName } from '../lib/receiptView.js';
import { readPosSettings } from './posCatalog.js';
import { emitPosEvent } from '../lib/events.js';

// Fidélité sans compte: a guest gives a phone number on the table page and earns points on what the
// table pays, without creating an online account. The phone is remembered by a long-lived cookie
// (only its hash is kept), so the next visit is recognised at once. Staff find the guest by phone
// at the till to apply a reward. Creating an account later with the same phone keeps the points.

export const clientLoyaltyRouter = Router();

const LOYALTY_COOKIE = 'cn_loyalty';
const isProd = process.env.NODE_ENV === 'production';

// Phone helpers are shared with the ardoise and the bookings (one customer record per phone).
export { normalizeTnPhone, findCustomerByPhone } from '../lib/customerLink.js';
import { normalizeTnPhone, findCustomerByPhone } from '../lib/customerLink.js';
import { resolveQr } from '../lib/qrSlots.js';

const loyaltyCustomerId = (req: Request): string | null => {
  const token = req.cookies?.[LOYALTY_COOKIE];
  if (!token) return null;
  const row = db
    .prepare("SELECT d.customer_id FROM loyalty_devices d JOIN customers c ON c.id = d.customer_id WHERE d.token_hash = ? AND c.status = 'active'")
    .get(sha256(token)) as { customer_id: string } | undefined;
  return row?.customer_id ?? null;
};
// Orders and table joins use the signed-in account first, then the phone remembered here.
setLoyaltyResolver(loyaltyCustomerId);

const mask = (phone: string | null): string | null => (phone ? `${phone.slice(0, 2)} ••• ${phone.slice(-3)}` : null);

const card = (customerId: string) => {
  const c = db.prepare('SELECT id, first_name, phone, kind FROM customers WHERE id = ?').get(customerId) as { id: string; first_name: string; phone: string | null; kind: string } | undefined;
  if (!c) throw notFound('Client');
  const settings = readLoyaltySettings();
  const { available } = balanceOf(c.id);
  const rewards = listRewards(true);
  const next = rewards.filter((r) => r.pointsCost > available).sort((a, b) => a.pointsCost - b.pointsCost)[0] ?? null;
  return {
    enabled: settings.enabled,
    firstName: c.first_name,
    phone: mask(normalizeTnPhone(c.phone)),
    hasAccount: c.kind === 'account',
    points: available,
    pointsPerDt: settings.pointsPerDt,
    rewardsReady: rewards.filter((r) => r.pointsCost <= available).map((r) => ({ id: r.id, name: r.name, pointsCost: r.pointsCost })),
    nextReward: next ? { name: next.name, pointsCost: next.pointsCost, missing: next.pointsCost - available } : null,
  };
};

clientLoyaltyRouter.get('/loyalty/card', asyncHandler((req, res) => {
  const id = currentCustomerId(req) ?? loyaltyCustomerId(req);
  res.set('Cache-Control', 'no-store');
  res.json(id ? card(id) : { enabled: readLoyaltySettings().enabled, points: null });
}));

const remember = (res: Response, customerId: string): void => {
  const token = randomBytes(24).toString('base64url');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO loyalty_devices (token_hash, customer_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)').run(sha256(token), customerId, now, now);
  res.cookie(LOYALTY_COOKIE, token, { httpOnly: true, secure: isProd, sameSite: 'lax', path: '/api/client', maxAge: 400 * 86_400_000 });
};

// The customer for a phone number, created as a guest (no account) when there is none.
const guestCustomer = (phone: string, firstName?: string): { id: string; first_name: string; last_name: string; kind: string } => {
  const found = findCustomerByPhone(phone);
  if (found) return found;
  const id = randomUUID();
  const now = new Date().toISOString();
  // No email: a placeholder keeps the unique email column filled; the guest never logs in with it.
  db.prepare(
    `INSERT INTO customers (id, first_name, last_name, email, phone, status, kind, created_at, updated_at) VALUES (?, ?, '', ?, ?, 'active', 'phone', ?, ?)`
  ).run(id, firstName || 'Client', `tel-${phone}@sans-compte.cafenoir.tn`, phone, now, now);
  return { id, first_name: firstName || 'Client', last_name: '', kind: 'phone' };
};

clientLoyaltyRouter.post('/loyalty/card', rateLimit('loyalty-card', 8, 60 * 60_000), asyncHandler((req, res) => {
  const body = z.object({ phone: z.string().trim().min(8).max(20), firstName: z.string().trim().max(40).optional(), qrToken: z.string().max(100).optional() }).parse(req.body);
  if (!readLoyaltySettings().enabled) throw new ApiError(403, 'Le programme de fidélité est en pause.');
  const phone = normalizeTnPhone(body.phone);
  if (!phone) throw new ApiError(400, 'Numéro invalide : 8 chiffres, par exemple 98 123 456.');
  const customer = guestCustomer(phone, body.firstName);
  remember(res, customer.id);
  // This phone's table: its orders and the open bill now earn points for this guest.
  if (body.qrToken) {
    const visitToken = req.cookies?.cn_visit;
    if (visitToken) {
      let tableId: string | null = null;
      try {
        tableId = resolveQr(body.qrToken).id;
      } catch {
        tableId = null;
      }
      const device = db
        .prepare("SELECT d.id, d.visit_id FROM visit_devices d JOIN visits v ON v.id = d.visit_id WHERE d.token_hash = ? AND d.revoked_at IS NULL AND v.status = 'open' AND v.table_id = ?")
        .get(sha256(visitToken), tableId) as { id: string; visit_id: string } | undefined;
      if (device) {
        db.prepare('UPDATE visit_devices SET customer_id = COALESCE(customer_id, ?) WHERE id = ?').run(customer.id, device.id);
        db.prepare("UPDATE pos_orders SET customer_id = COALESCE(customer_id, ?) WHERE device_id = ? AND status IN ('pending_validation', 'awaiting_customer')").run(customer.id, device.id);
        db.prepare("UPDATE pos_sales SET customer_id = ? WHERE visit_id = ? AND status = 'open' AND customer_id IS NULL AND paid_mil = 0").run(customer.id, device.visit_id);
        emitPosEvent({ type: 'orders.changed', visitId: device.visit_id });
      }
    }
  }
  res.status(201).json(card(customer.id));
}));

// "Ce n'est pas mon téléphone": forget the number on this device (the points stay on the number).
clientLoyaltyRouter.delete('/loyalty/card', asyncHandler((req, res) => {
  const token = req.cookies?.[LOYALTY_COOKIE];
  if (token) db.prepare('DELETE FROM loyalty_devices WHERE token_hash = ?').run(sha256(token));
  res.clearCookie(LOYALTY_COOKIE, { path: '/api/client' });
  res.status(204).end();
}));

// Points and purchase history of the customer known on this device (phone number, no account).
clientLoyaltyRouter.get('/loyalty/history', asyncHandler((req, res) => {
  const id = currentCustomerId(req) ?? loyaltyCustomerId(req);
  res.set('Cache-Control', 'no-store');
  if (!id) {
    res.json({ known: false });
    return;
  }
  const sales = db
    .prepare("SELECT id, ticket_number, completed_at, total_mil, table_name FROM pos_sales WHERE customer_id = ? AND status = 'completed' ORDER BY completed_at DESC LIMIT 60")
    .all(id) as { id: string; ticket_number: string | null; completed_at: string; total_mil: number; table_name: string | null }[];
  const lines = db.prepare(
    "SELECT l.display_name AS name, l.quantity AS qty FROM pos_order_lines l JOIN pos_orders o ON o.id = l.order_id WHERE o.sale_id = ? AND l.status = 'active' AND o.status = 'validated'"
  );
  const points = db.prepare("SELECT COALESCE(SUM(points), 0) AS p FROM loyalty_ledger WHERE customer_id = ? AND sale_id = ? AND type = 'earn'");
  res.json({
    known: true,
    card: card(id),
    purchases: sales.map((s) => ({
      id: s.id,
      ticketNumber: s.ticket_number,
      at: s.completed_at,
      totalMil: s.total_mil,
      tableName: s.table_name,
      items: (lines.all(s.id) as { name: string; qty: number }[]).map((l) => `${l.qty} × ${l.name}`),
      pointsEarned: (points.get(id, s.id) as { p: number }).p,
    })),
  });
}));

// --- Ticket page (QR code printed at the bottom of every customer ticket) -------------------------
// /r/<token> on the public site: what was ordered, how (QR code, waiter, counter), the totals and
// the points. The token is unguessable; the page never shows a full name, a full phone number, a
// balance that belongs to someone else, nor any Wi-Fi password.

const saleOfToken = (token: string): SaleRow => {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw notFound('Ticket');
  const sale = db.prepare("SELECT * FROM pos_sales WHERE receipt_token = ? AND status = 'completed'").get(token) as SaleRow | undefined;
  if (!sale) throw notFound('Ticket');
  return sale;
};

const PAYMENT_LABELS: Record<string, string> = { cash: 'Espèces', card: 'Carte (TPE)', voucher: 'Ticket restaurant', credit: 'Ardoise' };

const receiptView = (req: Request, sale: SaleRow, viewer?: string | null) => {
  const detail = saleDetail(sale.id);
  const extras = receiptExtras(sale.id);
  const settings = readPosSettings();
  const lines = detail.orders.filter((o) => o.status === 'validated').flatMap((o) => o.lines.filter((l) => l.status === 'active'));
  const deviceCustomer = viewer ?? currentCustomerId(req) ?? loyaltyCustomerId(req);
  const mine = Boolean(deviceCustomer && deviceCustomer === sale.customer_id);
  const loyalty = extras.loyalty;
  const claim = claimWindow(sale);
  const deviceCard = deviceCustomer && claim ? (db.prepare('SELECT phone FROM customers WHERE id = ?').get(deviceCustomer) as { phone: string | null } | undefined) : undefined;
  return {
    cafe: { name: settings.legalName || 'Café Noir', address: settings.address, phone: settings.phone, website: settings.website, thanks: settings.receiptThanks, openingHours: settings.openingHoursText },
    ticketNumber: sale.ticket_number,
    at: sale.completed_at,
    service: sale.table_name
      ? { kind: 'table' as const, label: `Table ${sale.table_name}`, covers: extras.covers }
      : { kind: sale.service_type === 'takeaway' ? ('takeaway' as const) : ('counter' as const), label: sale.service_type === 'takeaway' ? 'À emporter' : 'Sur place', covers: null },
    pickupNumber: detail.pickupNumber,
    orderNumbers: extras.orderNumbers,
    origin: extras.origin,
    channels: [...new Set(detail.orders.filter((o) => o.status === 'validated').map((o) => o.channel))],
    cashier: extras.cashier,
    waiters: detail.waiters.map((w) => shortName(w) ?? w),
    customer: extras.customer,
    items: lines.map((l) => {
      const extrasMil = l.extras.reduce((t, e) => t + e.priceMil * l.quantity, 0);
      return {
        quantity: l.quantity,
        name: l.name,
        variant: l.variant?.label ?? null,
        extras: l.extras.map((e) => ({ name: e.name, priceMil: e.priceMil * l.quantity })),
        baseMil: l.grossMil - extrasMil,
        grossMil: l.grossMil,
        discounts: l.itemDiscounts.map((d) => ({ label: d.label, amountMil: d.amountMil })),
      };
    }),
    subtotalMil: lines.reduce((t, l) => t + l.grossMil, 0),
    ticketDiscounts: detail.ticketDiscounts.map((d) => ({ label: d.label, amountMil: d.amountMil })),
    vat: detail.vat.map((v) => ({ rate: v.rate, vatMil: v.vatMil })),
    totalMil: detail.totalMil,
    payments: detail.payments.filter((p) => p.kind !== 'refund').map((p) => ({ method: PAYMENT_LABELS[p.method] ?? p.method, amountMil: p.amountMil, changeMil: p.changeMil })),
    loyalty:
      loyalty?.kind === 'member'
        ? // Someone else's balance is never shown: only the points of this ticket, unless it is this device's card.
          { kind: 'member' as const, earned: loyalty.earned, redeemed: loyalty.redeemed, balance: mine ? loyalty.balance : null, next: mine ? loyalty.next : null }
        : claim
          ? { kind: 'claim' as const, points: claim.points, until: claim.until.toISOString(), deviceCard: deviceCard ? maskPhone(deviceCard.phone) : null }
          : null,
    reviewUrl: settings.googleReviewUrl || null,
  };
};

clientLoyaltyRouter.get('/receipts/:token', rateLimit('receipt-view', 60, 60_000), asyncHandler((req, res) => {
  const sale = saleOfToken(req.params.token);
  res.set('Cache-Control', 'no-store');
  res.json(receiptView(req, sale));
}));

// A guest not identified at the till gets the points of their ticket, once, within the delay set
// in the rules: with their phone number, or with the card already known on this phone.
clientLoyaltyRouter.post('/receipts/:token/claim', rateLimit('receipt-claim', 6, 60 * 60_000), asyncHandler((req, res) => {
  const body = z.object({ phone: z.string().trim().min(8).max(20).optional(), firstName: z.string().trim().max(40).optional() }).parse(req.body ?? {});
  const sale = saleOfToken(req.params.token);
  const claim = claimWindow(sale);
  if (!claim) throw new ApiError(409, sale.customer_id || sale.points_claimed_at ? 'Les points de ce ticket ont déjà été attribués.' : 'Les points de ce ticket ne peuvent plus être récupérés.');
  let customerId: string | null = null;
  if (body.phone) {
    const phone = normalizeTnPhone(body.phone);
    if (!phone) throw new ApiError(400, 'Numéro invalide : 8 chiffres, par exemple 98 123 456.');
    customerId = guestCustomer(phone, body.firstName).id;
  } else customerId = currentCustomerId(req) ?? loyaltyCustomerId(req);
  if (!customerId) throw new ApiError(400, 'Indiquez votre numéro de téléphone.');
  const now = new Date().toISOString();
  db.transaction(() => {
    // One claim per ticket, whatever the race: the row changes only if nobody has it yet.
    const taken = db.prepare('UPDATE pos_sales SET customer_id = ?, points_claimed_at = ? WHERE id = ? AND customer_id IS NULL AND points_claimed_at IS NULL').run(customerId, now, sale.id);
    if (taken.changes !== 1) throw new ApiError(409, 'Les points de ce ticket ont déjà été attribués.');
    creditEarn(customerId!, claim.points, sale.id, null, `Ticket ${sale.ticket_number} (QR du ticket)`, 'Client — QR du ticket');
  })();
  if (body.phone && !(loyaltyCustomerId(req) === customerId)) remember(res, customerId);
  // The card that just claimed is this device's card from now on.
  res.status(201).json(receiptView(req, getSaleRow(sale.id), customerId));
}));
