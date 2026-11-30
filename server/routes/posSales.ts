import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/connection.js';
import { asyncHandler, ApiError } from '../middleware/errors.js';
import { requireAnyPermission, requireAuth, requirePermission, type AuthedUser } from '../middleware/auth.js';
import { recordActivity } from '../lib/activity.js';
import { emitPosEvent } from '../lib/events.js';
import { runIdempotent } from '../lib/idempotency.js';
import { assertTableAccess, hasPermission } from '../lib/posAccess.js';
import {
  actorOf,
  activeLinesOfSale,
  createOrder,
  completeFreeSale,
  createSale,
  getSaleRow,
  priceCart,
  recomputeSale,
  recordPayment,
  saleDetail,
  storedLineToPriced,
  validateOrder,
  type LineRow,
  type SaleRow,
} from '../lib/posService.js';
import type { AppliedDiscount } from '../../src/data/pricing.js';
import { getOpenSession } from './cashSessions.js';
import { assertManualDiscountAllowed, cartLineSchema, manualDiscountSchema } from './posCatalog.js';
import { formatDt } from '../../src/data/money.js';
import { PAYMENT_METHOD_LABELS } from '../../src/data/cashSession.js';
import { applyTicketDiscounts, tunisClock } from '../../src/data/pricing.js';
import { loadActiveDiscountRules } from '../lib/posCatalog.js';
import { queueDrawer, queueReceipt } from '../lib/printing.js';
import { chargeCreditAccount, getCreditAccount } from './credit.js';
import { rule } from '../lib/rules.js';

// Ventes et encaissements (cahier des charges §2): counter sales, bills, payments, tickets.

export const posSalesRouter = Router();
posSalesRouter.use(requireAuth);

// A table bill can be read by whoever may act on that table; any other bill by the register.
export const assertSaleReadable = (user: NonNullable<Express.Request['user']>, sale: SaleRow): void => {
  if (['pos:sell', 'pos:collect', 'pos:history'].some((k) => hasPermission(user, k))) return;
  if (sale.visit_id && hasPermission(user, 'orders:take')) {
    const visit = db.prepare('SELECT table_id FROM visits WHERE id = ?').get(sale.visit_id) as { table_id: string } | undefined;
    if (visit) {
      assertTableAccess(user, visit.table_id);
      return;
    }
  }
  throw new ApiError(403, "Vous n'avez pas la permission de consulter cette vente.");
};

const counterSaleSchema = z.object({
  sessionId: z.string().min(1),
  serviceType: z.enum(['dine_in', 'takeaway']),
  lines: z.array(cartLineSchema).min(1).max(100),
  customerId: z.string().nullable().optional(),
  manualDiscount: manualDiscountSchema.nullable().optional(),
});

// Vente au comptoir / à emporter: no table, validated at once (lines go to preparation and the
// stock is consumed), then collected with one or more payments.
posSalesRouter.post('/sales/counter', requirePermission('pos:sell'), (req, res) => {
  const body = counterSaleSchema.parse(req.body);
  const user = req.user!;
  const by = actorOf(user);
  let saleId = '';
  runIdempotent(req, res, `counter-sale:${user.id}`, () => {
    const session = getOpenSession(body.sessionId);
    const cart = priceCart(body.lines, { customerId: body.customerId });
    const sale = createSale({ serviceType: body.serviceType, visitId: null, customerId: body.customerId ?? null, by, sessionId: session.id });
    saleId = sale.id;
    const order = createOrder({ channel: 'counter', serviceType: body.serviceType, visitId: null, saleId: sale.id, status: 'pending_validation', customerId: body.customerId, cart, createdBy: by });
    validateOrder(order.id, by);
    if (body.manualDiscount) applyManualDiscount(sale.id, body.manualDiscount, user);
    recordActivity('Caisse', 'Vente comptoir', `Vente ${body.serviceType === 'takeaway' ? 'à emporter' : 'sur place'} — ${formatDt(getSaleRow(sale.id).total_mil)}`, user.fullName, {
      userId: user.id,
      entityType: 'pos_sale',
      entityId: sale.id,
    });
    return { status: 201, body: saleDetail(sale.id) };
  });
  if (saleId) {
    emitPosEvent({ type: 'prep.changed' });
    emitPosEvent({ type: 'orders.changed' });
  }
});

posSalesRouter.get('/sales/:id', asyncHandler((req, res) => {
  const sale = getSaleRow(req.params.id);
  assertSaleReadable(req.user!, sale);
  res.json(saleDetail(sale.id));
}));

const applyManualDiscount = (saleId: string, discount: z.infer<typeof manualDiscountSchema> | null, user: NonNullable<Express.Request['user']>): void => {
  const sale = getSaleRow(saleId);
  if (sale.status !== 'open') throw new ApiError(409, 'Cette vente est déjà réglée.');
  if (discount) {
    // Measures the discount on the bill as it stands, to check it against the ceiling.
    const lines = activeLinesOfSale(saleId).map(storedLineToPriced);
    const withoutManual = applyTicketDiscounts(lines, loadActiveDiscountRules(), { now: new Date(), customerId: sale.customer_id });
    const withManual = applyTicketDiscounts(lines, loadActiveDiscountRules(), { now: new Date(), customerId: sale.customer_id, manualDiscount: discount });
    assertManualDiscountAllowed(user, discount, withoutManual.totalMil, withoutManual.totalMil - withManual.totalMil);
    if (withManual.totalMil < sale.paid_mil) throw new ApiError(409, 'La remise rendrait le total inférieur à ce qui est déjà réglé.');
  }
  db.prepare('UPDATE pos_sales SET manual_discount_json = ? WHERE id = ?').run(discount ? JSON.stringify(discount) : null, saleId);
  const after = recomputeSale(saleId);
  recordActivity('Caisse', 'Remise manuelle', discount ? `Remise ${discount.kind === 'percent' ? `${discount.value / 100} %` : formatDt(discount.value)} — ${discount.reason}` : 'Remise retirée', user.fullName, {
    userId: user.id,
    entityType: 'pos_sale',
    entityId: saleId,
    before: sale.manual_discount_json ? JSON.parse(sale.manual_discount_json) : null,
    after: { discount, totalMil: after.total_mil },
  });
};

posSalesRouter.post('/sales/:id/manual-discount', requirePermission('pos:discount'), asyncHandler((req, res) => {
  const { discount } = z.object({ discount: manualDiscountSchema.nullable() }).parse(req.body);
  db.transaction(() => applyManualDiscount(req.params.id, discount, req.user!))();
  emitPosEvent({ type: 'orders.changed' });
  res.json(saleDetail(req.params.id));
}));

// --- Offert par article --------------------------------------------------------------------------
// One item of an open bill is offered (a coffee for a regular, a staff drink): the line keeps its
// price on the ticket and gets a discount of the same amount, with who, when and why. Within a daily
// ceiling per person (rule offer_daily_limit); the Direction (pos:settings) has none.

const OFFER_ID = 'offered';

const offeredTodayBy = (userId: string): number => {
  const dayStart = new Date(`${tunisClock(new Date()).date}T00:00:00+01:00`).toISOString();
  return (db.prepare("SELECT COALESCE(SUM(gross_mil), 0) AS v FROM pos_order_lines WHERE offered_by_id = ? AND offered_at >= ? AND status = 'active'").get(userId, dayStart) as { v: number }).v;
};

const lineOfOpenSale = (saleId: string, lineId: string): LineRow => {
  const sale = getSaleRow(saleId);
  if (sale.status !== 'open') throw new ApiError(409, 'Cette vente est déjà réglée.');
  const line = activeLinesOfSale(saleId).find((l) => l.id === lineId);
  if (!line) throw new ApiError(404, 'Article introuvable sur cette addition.');
  return line;
};

// Staff drinks are internal consumption (Consommation équipe at the till), never an offer.
const offerReason = z
  .string()
  .trim()
  .min(2, 'Indiquez pourquoi cet article est offert.')
  .max(120)
  .refine((r) => !/(boisson|conso\w*)\s+(de\s+l['’]\s*)?[ée]quipe|personnel/i.test(r), 'Une boisson de l’équipe se saisit dans « Consommation équipe », pas en offert.');

const assertOfferCeiling = (user: AuthedUser, amountMil: number) => {
  if (hasPermission(user, 'pos:settings')) return;
  const ceiling = rule<number>('offer_daily_limit') * 1000;
  const used = offeredTodayBy(user.id);
  if (used + amountMil > ceiling) {
    throw new ApiError(409, `Plafond « offert » du jour atteint : ${formatDt(used)} déjà offert sur ${formatDt(ceiling)}. Demandez à la direction.`);
  }
};

const offerLineRow = (user: AuthedUser, sale: ReturnType<typeof getSaleRow>, line: LineRow, reason: string) => {
    const discounts = (JSON.parse(line.item_discounts_json) as AppliedDiscount[]).filter((d) => d.discountId !== OFFER_ID);
    const others = discounts.reduce((s, d) => s + d.amountMil, 0);
    discounts.push({ source: 'manual', discountId: OFFER_ID, label: `Offert — ${reason}`, amountMil: line.gross_mil - others });
    db.prepare('UPDATE pos_order_lines SET item_discounts_json = ?, item_discount_mil = ?, offered_by_id = ?, offered_by = ?, offered_at = ?, offer_reason = ? WHERE id = ?').run(
      JSON.stringify(discounts), line.gross_mil, user.id, user.fullName, new Date().toISOString(), reason, line.id
    );
    recordActivity('Caisse', 'Article offert', `${line.quantity} × ${line.display_name} (${formatDt(line.gross_mil)}) — ${reason}${sale.table_name ? ` — ${sale.table_name}` : ''}`, user.fullName, {
      userId: user.id, entityType: 'pos_sale', entityId: sale.id, after: { lineId: line.id, amountMil: line.gross_mil, reason },
    });
};

posSalesRouter.post('/sales/:id/lines/:lineId/offer', requirePermission('pos:offer'), asyncHandler((req, res) => {
  const { reason } = z.object({ reason: offerReason }).parse(req.body);
  const user = req.user!;
  db.transaction(() => {
    const sale = getSaleRow(req.params.id);
    assertSaleReadable(user, sale);
    const line = lineOfOpenSale(sale.id, req.params.lineId);
    if (line.offered_at) throw new ApiError(409, 'Cet article est déjà offert.');
    assertOfferCeiling(user, line.gross_mil);
    offerLineRow(user, sale, line, reason);
    const after = recomputeSale(sale.id);
    if (after.total_mil < after.paid_mil) throw new ApiError(409, 'Le total deviendrait inférieur à ce qui est déjà réglé.');
  })();
  emitPosEvent({ type: 'orders.changed' });
  emitPosEvent({ type: 'floor.changed' });
  res.json(saleDetail(req.params.id));
}));

// "Tout offrir": every line still due, in one tap, under the same daily ceiling as one item.
posSalesRouter.post('/sales/:id/offer-all', requirePermission('pos:offer'), asyncHandler((req, res) => {
  const { reason } = z.object({ reason: offerReason }).parse(req.body);
  const user = req.user!;
  db.transaction(() => {
    const sale = getSaleRow(req.params.id);
    assertSaleReadable(user, sale);
    if (sale.status !== 'open') throw new ApiError(409, 'Cette vente est déjà réglée.');
    if (sale.paid_mil > 0) throw new ApiError(409, 'Un règlement a déjà été encaissé sur cette addition : offrez les articles un par un.');
    const lines = activeLinesOfSale(sale.id).filter((l) => !l.offered_at && l.gross_mil > 0);
    if (lines.length === 0) throw new ApiError(409, 'Aucun article à offrir sur cette addition.');
    assertOfferCeiling(user, lines.reduce((s, l) => s + l.gross_mil, 0));
    lines.forEach((l) => offerLineRow(user, sale, l, reason));
    recomputeSale(sale.id);
  })();
  emitPosEvent({ type: 'orders.changed' });
  emitPosEvent({ type: 'floor.changed' });
  res.json(saleDetail(req.params.id));
}));

posSalesRouter.delete('/sales/:id/lines/:lineId/offer', requirePermission('pos:offer'), asyncHandler((req, res) => {
  const user = req.user!;
  db.transaction(() => {
    const sale = getSaleRow(req.params.id);
    const line = lineOfOpenSale(sale.id, req.params.lineId);
    if (!line.offered_at) throw new ApiError(409, "Cet article n'est pas offert.");
    if (line.offered_by_id !== user.id && !hasPermission(user, 'pos:settings')) throw new ApiError(403, 'Seule la personne qui a offert cet article (ou la direction) peut revenir dessus.');
    const discounts = (JSON.parse(line.item_discounts_json) as AppliedDiscount[]).filter((d) => d.discountId !== OFFER_ID);
    db.prepare('UPDATE pos_order_lines SET item_discounts_json = ?, item_discount_mil = ?, offered_by_id = NULL, offered_by = NULL, offered_at = NULL, offer_reason = NULL WHERE id = ?').run(
      JSON.stringify(discounts), discounts.reduce((s, d) => s + d.amountMil, 0), line.id
    );
    recomputeSale(sale.id);
    recordActivity('Caisse', 'Offert retiré', `${line.quantity} × ${line.display_name} — de nouveau dû`, user.fullName, { userId: user.id, entityType: 'pos_sale', entityId: sale.id });
  })();
  emitPosEvent({ type: 'orders.changed' });
  emitPosEvent({ type: 'floor.changed' });
  res.json(saleDetail(req.params.id));
}));

posSalesRouter.post('/sales/:id/close-free', requirePermission('pos:collect'), asyncHandler((req, res) => {
  const user = req.user!;
  const sale = db.transaction(() => {
    const done = completeFreeSale(req.params.id, actorOf(user));
    recordActivity('Caisse', 'Ticket offert', `Ticket ${done.ticket_number} clôturé à 0 (articles offerts)`, user.fullName, { userId: user.id, entityType: 'pos_sale', entityId: done.id });
    return done;
  })();
  emitPosEvent({ type: 'cash.changed' });
  emitPosEvent({ type: 'floor.changed' });
  res.json(saleDetail(sale.id));
}));

const paymentSchema = z.object({
  sessionId: z.string().min(1),
  method: z.enum(['cash', 'card', 'voucher', 'credit']),
  amountMil: z.number().int().positive().max(100_000_000),
  note: z.string().trim().max(200).optional(),
  // Ardoise: the customer account the amount is charged to.
  creditAccountId: z.string().min(1).optional(),
});

posSalesRouter.post('/sales/:id/payments', requirePermission('pos:collect'), (req, res) => {
  const body = paymentSchema.parse(req.body);
  const user = req.user!;
  runIdempotent(req, res, `payment:${req.params.id}`, () => {
    // A split bill is settled part by part (amélioration 08).
    if (db.prepare('SELECT 1 FROM sale_splits WHERE sale_id = ? LIMIT 1').get(req.params.id)) throw new ApiError(409, 'Cette addition est partagée : encaissez part par part.');
    const session = getOpenSession(body.sessionId);
    if (body.method === 'credit') {
      if (!hasPermission(user, 'pos:credit')) throw new ApiError(403, "Vous n'avez pas la permission de mettre une vente sur l'ardoise.");
      if (!body.creditAccountId) throw new ApiError(400, 'Choisissez le client de l’ardoise.');
    }
    const { sale, payment } = recordPayment(req.params.id, session.id, body, actorOf(user));
    if (body.method === 'credit') {
      chargeCreditAccount(body.creditAccountId!, payment.amount_mil, sale.id, payment.id, session.id, user);
      const account = getCreditAccount(body.creditAccountId!);
      payment.note = `Ardoise — ${account.name}`;
      db.prepare('UPDATE pos_payments SET note = ? WHERE id = ?').run(payment.note, payment.id);
    }
    // Cash: the drawer opens if one is connected to this register's printer (amélioration 04).
    if (body.method === 'cash') queueDrawer(session.register_id, payment.id, user.fullName);
    recordActivity(
      'Caisse',
      'Règlement',
      `${PAYMENT_METHOD_LABELS[body.method]} ${formatDt(payment.amount_mil)}${payment.change_mil ? ` (rendu ${formatDt(payment.change_mil)})` : ''}${sale.ticket_number ? ` — ticket ${sale.ticket_number}` : ''}`,
      user.fullName,
      { userId: user.id, entityType: 'pos_sale', entityId: sale.id, after: { method: body.method, amountMil: payment.amount_mil, changeMil: payment.change_mil } }
    );
    return { status: 201, body: { sale: saleDetail(sale.id), payment: { id: payment.id, amountMil: payment.amount_mil, changeMil: payment.change_mil } } };
  });
  emitPosEvent({ type: 'cash.changed' });
  emitPosEvent({ type: 'floor.changed' });
});

// Ticket search: by number, Tunis date, table, status.
posSalesRouter.get('/sales', requirePermission('pos:history'), asyncHandler((req, res) => {
  const q = z
    .object({
      number: z.string().trim().optional(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      table: z.string().trim().optional(),
      status: z.enum(['open', 'completed', 'cancelled']).optional(),
      sessionId: z.string().optional(),
    })
    .parse(req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.number) {
    where.push('ticket_number LIKE ?');
    params.push(`%${q.number}%`);
  }
  if (q.table) {
    where.push('table_name LIKE ?');
    params.push(`%${q.table}%`);
  }
  if (q.status) {
    where.push('status = ?');
    params.push(q.status);
  }
  if (q.sessionId) {
    where.push('session_id = ?');
    params.push(q.sessionId);
  }
  if (q.date) {
    // created_at is UTC; widen the window by a day on each side, then keep the Tunis date exactly.
    const d = new Date(`${q.date}T00:00:00Z`);
    where.push('created_at >= ? AND created_at < ?');
    params.push(new Date(d.getTime() - 86_400_000).toISOString(), new Date(d.getTime() + 2 * 86_400_000).toISOString());
  }
  const rows = db
    .prepare(`SELECT * FROM pos_sales ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT 300`)
    .all(...params) as SaleRow[];
  const filtered = q.date ? rows.filter((r) => tunisClock(new Date(r.completed_at ?? r.created_at)).date === q.date) : rows;
  res.json(
    filtered.map((s) => ({
      id: s.id,
      ticketNumber: s.ticket_number,
      status: s.status,
      serviceType: s.service_type,
      tableName: s.table_name,
      totalMil: s.total_mil,
      paidMil: s.paid_mil,
      createdAt: s.created_at,
      completedAt: s.completed_at,
      createdBy: s.created_by,
      reprintCount: s.reprint_count,
    }))
  );
}));

// Printing never creates a sale nor sends anything to preparation (§2.6). The first print is the
// original; every later one is a numbered duplicate and needs pos:reprint.
posSalesRouter.post('/sales/:id/print', requireAnyPermission('pos:sell', 'pos:collect', 'pos:reprint'), asyncHandler((req, res) => {
  const user = req.user!;
  const sale = getSaleRow(req.params.id);
  if (sale.status !== 'completed') throw new ApiError(409, "Le ticket n'est disponible qu'une fois la vente réglée.");
  const printed = (db.prepare('SELECT COUNT(*) AS n FROM pos_ticket_prints WHERE sale_id = ?').get(sale.id) as { n: number }).n;
  const duplicate = printed > 0;
  let queued = false;
  if (duplicate && !hasPermission(user, 'pos:reprint')) throw new ApiError(403, "Vous n'avez pas la permission de réimprimer un ticket.");
  db.transaction(() => {
    db.prepare('INSERT INTO pos_ticket_prints (id, sale_id, duplicate, printed_by, printed_at) VALUES (?, ?, ?, ?, ?)').run(
      randomUUID(),
      sale.id,
      duplicate ? 1 : 0,
      user.fullName,
      new Date().toISOString()
    );
    // On the register's printer when one is configured; otherwise the screen prints via the browser.
    queued = queueReceipt(sale.id, duplicate ? printed : 0, user.fullName);
    if (duplicate) {
      db.prepare('UPDATE pos_sales SET reprint_count = reprint_count + 1 WHERE id = ?').run(sale.id);
      recordActivity('Caisse', 'Réimpression', `Duplicata du ticket ${sale.ticket_number}`, user.fullName, { userId: user.id, entityType: 'pos_sale', entityId: sale.id });
    }
  })();
  res.json({ duplicate, duplicateNumber: duplicate ? printed : 0, queued, sale: saleDetail(sale.id) });
}));
