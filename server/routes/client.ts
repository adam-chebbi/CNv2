import { randomBytes, randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { db } from '../db/connection.js';
import { asyncHandler, ApiError, notFound } from '../middleware/errors.js';
import { emitPosEvent, signalTable } from '../lib/events.js';
import { runIdempotent } from '../lib/idempotency.js';
import { rateLimit } from '../lib/rateLimit.js';
import { currentCustomerId, guestCustomerId, sha256 } from '../lib/clientIdentity.js';
import { loadActiveDiscountRules, loadPricingCatalog } from '../lib/posCatalog.js';
import {
  activeLinesOfSale,
  createOrder,
  getOrderRow,
  linesOfOrder,
  priceCart,
  serializeLine,
  type OrderRow,
} from '../lib/posService.js';
import { cartLineSchema, readPosSettings } from './posCatalog.js';
import { rule } from '../lib/rules.js';
import { CALL_REASONS, createServiceRequest, type CallReason } from '../lib/serviceRequests.js';
import { fromJson } from '../db/json.js';
import { resolveQr } from '../lib/qrSlots.js';
import { assertInsideCafe, geofenceInfo, locationSchema } from '../lib/geofence.js';
import { openVisit } from './floor.js';
import type { AppliedDiscount } from '../../src/data/pricing.js';

// Public pages reached from the QR code on each table (cahier des charges §4, §10). No staff
// session is involved: reading the menu is open to anyone; acting on the table requires having
// joined the current visit with the code the staff gave (cookie cn_visit, valid for that visit
// only). Mounted before every authenticated router.

export const clientRouter = Router();

// Google Maps place of Café Noir (used when no review link is set in Paramètres caisse).
export const DEFAULT_GOOGLE_REVIEW_URL = 'https://maps.google.com/?cid=3023911836218399463';

const VISIT_COOKIE = 'cn_visit';
const isProd = process.env.NODE_ENV === 'production';
const MAX_JOIN_FAILURES = 8;

interface TableRow {
  id: string;
  name: string;
  qr_token: string;
}
interface VisitRow {
  id: string;
  table_id: string;
  status: string;
  join_code: string;
  join_failures: number;
}

// The scanned code is a sticker code (or an old printed token): see server/lib/qrSlots.ts.
const tableByToken = (qrToken: string): TableRow => resolveQr(qrToken);

const openVisitOf = (tableId: string): VisitRow | undefined =>
  db.prepare("SELECT id, table_id, status, join_code, join_failures FROM visits WHERE table_id = ? AND status = 'open'").get(tableId) as VisitRow | undefined;

// The device's membership of the table's CURRENT visit. The table always comes from the QR code,
// never from the phone (§4.2): a token for another table, or for a closed visit, is worthless.
const joinedDevice = (req: Request, table: TableRow): { deviceId: string; visitId: string } | null => {
  const token = req.cookies?.[VISIT_COOKIE];
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT d.id, d.visit_id FROM visit_devices d JOIN visits v ON v.id = d.visit_id
       WHERE d.token_hash = ? AND d.revoked_at IS NULL AND v.status = 'open' AND v.table_id = ?`
    )
    .get(sha256(token), table.id) as { id: string; visit_id: string } | undefined;
  return row ? { deviceId: row.id, visitId: row.visit_id } : null;
};

const requireJoined = (req: Request, table: TableRow): { deviceId: string; visitId: string } => {
  const device = joinedDevice(req, table);
  if (!device) throw new ApiError(401, 'Saisissez le code de la table, communiqué par notre équipe.', 'VISIT_CODE_REQUIRED');
  return device;
};

// --- Menu (open to everyone) ---------------------------------------------------------------------

clientRouter.get('/menu', asyncHandler((_req, res) => {
  const catalog = loadPricingCatalog();
  const categories = (db.prepare('SELECT name FROM product_categories ORDER BY created_at ASC, rowid ASC').all() as { name: string }[]).map((c) => c.name);
  const allergens = db.prepare('SELECT article_id, allergen, state FROM product_allergens').all() as { article_id: string; allergen: string; state: string }[];
  res.set('Cache-Control', 'no-cache');
  res.json({
    categories,
    articles: [...catalog.articles.values()]
      .filter((a) => a.availability !== 'hidden')
      .map((a) => ({ ...a, allergens: allergens.filter((x) => x.article_id === a.id).map((x) => ({ name: x.allergen, state: x.state })) })),
    extras: [...catalog.extras.values()],
    incompatibleExtras: catalog.incompatibleExtras,
    // Public offers only (never targeted ones), so the cart shows the total the team will apply.
    // Without who created them or when: the phone only needs what changes the price.
    offers: loadActiveDiscountRules()
      .filter((d) => !d.customerIds && !d.identifiedCustomersOnly)
      .map((d) => {
        const { createdBy: _by, createdAt: _at, updatedAt: _up, ...rest } = d as typeof d & { createdBy?: unknown; createdAt?: unknown; updatedAt?: unknown };
        return rest;
      }),
  });
}));

// Product photo (public, like the menu). Long cache: the URL changes when the photo changes.
clientRouter.get('/images/:articleId', asyncHandler((req, res) => {
  const row = db.prepare('SELECT image_url FROM catalog_articles WHERE id = ?').get(req.params.articleId) as { image_url: string | null } | undefined;
  const m = row?.image_url?.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/);
  if (!m) throw notFound('Image');
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.type(m[1]).send(Buffer.from(m[2], 'base64'));
}));

clientRouter.get('/faq', asyncHandler((_req, res) => {
  const rows = db.prepare('SELECT id, question, answer, article_id FROM faq_entries WHERE published = 1 ORDER BY sort, updated_at').all() as {
    id: string;
    question: string;
    answer: string;
    article_id: string | null;
  }[];
  res.json(rows.map((r) => ({ id: r.id, question: r.question, answer: r.answer, articleId: r.article_id })));
}));

// --- Table page --------------------------------------------------------------------------------

clientRouter.get('/tables/:qrToken', asyncHandler((req, res) => {
  const table = tableByToken(req.params.qrToken);
  const visit = openVisitOf(table.id);
  const settings = readPosSettings();
  res.json({
    table: { name: table.name },
    visitOpen: Boolean(visit),
    joined: Boolean(joinedDevice(req, table)),
    googleReviewUrl: settings.googleReviewUrl || DEFAULT_GOOGLE_REVIEW_URL,
    features: { ordering: rule<boolean>('qr_ordering'), bill: rule<boolean>('qr_bill'), feedback: rule<boolean>('qr_feedback') },
    geofence: geofenceInfo(),
  });
}));

// Operating rules on phone orders (configuration engine): switch, follow-up orders, pending limit.
const assertQrOrderAllowed = (visitId: string): void => {
  if (!rule<boolean>('qr_ordering')) throw new ApiError(403, 'La commande par téléphone est fermée pour le moment. Appelez un serveur.');
  const counts = db
    .prepare(
      `SELECT SUM(CASE WHEN status IN ('pending_validation', 'awaiting_customer') THEN 1 ELSE 0 END) AS pending,
              SUM(CASE WHEN status IN ('pending_validation', 'awaiting_customer', 'validated') THEN 1 ELSE 0 END) AS sent
       FROM pos_orders WHERE visit_id = ? AND channel = 'qr'`
    )
    .get(visitId) as { pending: number | null; sent: number | null };
  if (!rule<boolean>('qr_add_after_order') && (counts.sent ?? 0) > 0) throw new ApiError(409, 'Pour ajouter des articles, appelez un serveur.');
  if ((counts.pending ?? 0) >= rule<number>('qr_max_pending')) throw new ApiError(429, 'Veuillez patienter, l’équipe arrive pour vos commandes en attente.');
};

// Joining the table's visit: from the café (position inside the order zone; the table opens by
// itself if the team has not opened it yet), or with the code the team gives.
clientRouter.post('/tables/:qrToken/join', rateLimit('visit-join', 20, 10 * 60_000), asyncHandler((req, res) => {
  const { code, location } = z.object({ code: z.string().trim().min(1).max(10).optional(), location: locationSchema.optional() }).parse(req.body);
  const table = tableByToken(req.params.qrToken);
  let visit = openVisitOf(table.id);
  if (location) {
    assertInsideCafe(location);
    if (!visit) {
      visit = db.transaction(() => openVisit(table.id, null, { id: 'qr', name: `Client — ${table.name}` }))() as unknown as VisitRow;
      signalTable(table.id, 'seated');
    }
    if (!visit) throw new ApiError(409, "Cette table n'est pas encore ouverte. Demandez à notre équipe.");
    emitPosEvent({ type: 'floor.changed' });
  } else {
    if (!code) throw new ApiError(400, 'Autorisez la localisation pour commander depuis votre table.');
    if (!visit) throw new ApiError(409, "Cette table n'est pas encore ouverte. Demandez à notre équipe.");
    if (visit.join_failures >= MAX_JOIN_FAILURES) throw new ApiError(429, 'Trop de codes erronés. Demandez un nouveau code à notre équipe.');
    if (code !== visit.join_code) {
      db.prepare('UPDATE visits SET join_failures = join_failures + 1 WHERE id = ?').run(visit.id);
      throw new ApiError(400, 'Code incorrect.');
    }
  }
  const token = randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO visit_devices (id, visit_id, token_hash, customer_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
    randomUUID(),
    visit.id,
    sha256(token),
    guestCustomerId(req),
    new Date().toISOString()
  );
  res.cookie(VISIT_COOKIE, token, { httpOnly: true, secure: isProd, sameSite: 'lax', path: '/api/client', maxAge: 12 * 3600_000 });
  res.json({ joined: true });
}));

const orderView = (o: OrderRow) => ({
  id: o.id,
  number: o.order_number,
  status: o.status,
  createdAt: o.created_at,
  changeRequest: o.change_request,
  rejectionReason: o.rejection_reason,
  totalMil: o.sent_total_mil,
  lines: linesOfOrder(o.id).map((l) => {
    const s = serializeLine(l);
    return { id: s.id, displayName: s.displayName, quantity: s.quantity, instruction: s.instruction, totalMil: s.totalMil, prepStatus: s.prepStatus, status: s.status };
  }),
});

// What the phone shows: its own orders with their state, and the table bill (accepted items only,
// pending items listed apart — §10.2).
clientRouter.get('/tables/:qrToken/visit', asyncHandler((req, res) => {
  const table = tableByToken(req.params.qrToken);
  const device = requireJoined(req, table);
  const mine = db.prepare('SELECT * FROM pos_orders WHERE visit_id = ? AND device_id = ? ORDER BY order_number DESC').all(device.visitId, device.deviceId) as OrderRow[];
  // A bill settled before this phone joined belongs to earlier guests of the table (a visit the team
  // forgot to release): it is not shown to the newcomer.
  const joinedAt = (db.prepare('SELECT created_at FROM visit_devices WHERE id = ?').get(device.deviceId) as { created_at: string } | undefined)?.created_at ?? '';
  const sales = db
    .prepare("SELECT id, total_mil, paid_mil, discount_mil, ticket_discounts_json, status FROM pos_sales WHERE visit_id = ? AND status != 'cancelled' AND NOT (status = 'completed' AND completed_at IS NOT NULL AND completed_at < ?) ORDER BY created_at")
    .all(device.visitId, joinedAt) as {
    id: string;
    total_mil: number;
    paid_mil: number;
    discount_mil: number;
    ticket_discounts_json: string;
    status: string;
  }[];
  const accepted = sales.flatMap((s) => activeLinesOfSale(s.id).map(serializeLine));
  const pending = db
    .prepare("SELECT * FROM pos_orders WHERE visit_id = ? AND status IN ('pending_validation', 'awaiting_customer') ORDER BY order_number")
    .all(device.visitId) as OrderRow[];
  const requests = db.prepare("SELECT type, status, reason FROM service_requests WHERE visit_id = ? AND status != 'done'").all(device.visitId) as { type: string; status: string; reason: string | null }[];
  res.json({
    tableName: table.name,
    myOrders: mine.map(orderView),
    bill: {
      lines: accepted.map((l) => ({ displayName: l.displayName, quantity: l.quantity, grossMil: l.grossMil, totalMil: l.totalMil, discounts: l.itemDiscounts })),
      pendingLines: pending.flatMap((o) => linesOfOrder(o.id).map(serializeLine)).map((l) => ({ displayName: l.displayName, quantity: l.quantity, totalMil: l.totalMil })),
      ticketDiscounts: sales.flatMap((s) => fromJson<AppliedDiscount[]>(s.ticket_discounts_json, [])),
      totalMil: sales.reduce((s, x) => s + x.total_mil, 0),
      paidMil: sales.reduce((s, x) => s + x.paid_mil, 0),
    },
    activeRequests: requests,
  });
}));

const clientOrderSchema = z.object({ lines: z.array(cartLineSchema).min(1).max(50), note: z.string().trim().max(300).optional(), location: locationSchema.optional() });

// A QR order always starts "En attente de validation": nothing is prepared nor consumed before the
// team accepts it (§4.3). A double tap or a reconnection resends the same Idempotency-Key and gets
// the same order back (§4.4).
clientRouter.post('/tables/:qrToken/orders', rateLimit('qr-order', 30, 10 * 60_000), (req: Request, res: Response) => {
  const body = clientOrderSchema.parse(req.body);
  const table = tableByToken(req.params.qrToken);
  const device = requireJoined(req, table);
  // Only from the café: the position is checked again for every order.
  assertInsideCafe(body.location);
  assertQrOrderAllowed(device.visitId);
  let created = false;
  runIdempotent(req, res, `qr-order:${device.deviceId}`, () => {
    const cart = priceCart(body.lines);
    const order = createOrder({
      channel: 'qr',
      serviceType: 'dine_in',
      visitId: device.visitId,
      saleId: null,
      status: 'pending_validation',
      customerId: guestCustomerId(req) ?? ((db.prepare('SELECT customer_id FROM visit_devices WHERE id = ?').get(device.deviceId) as { customer_id: string | null } | undefined)?.customer_id ?? null),
      deviceId: device.deviceId,
      note: body.note,
      cart,
      createdBy: { id: null, name: `Client — ${table.name}` },
    });
    created = true;
    return { status: 201, body: orderView(order) };
  });
  if (created) {
    signalTable(table.id, 'qr_order');
    emitPosEvent({ type: 'orders.changed', visitId: device.visitId });
    emitPosEvent({ type: 'actions.changed' });
    emitPosEvent({ type: 'floor.changed' });
  }
});

// The team changed the order (content or price): the customer confirms or drops it (§4.3).
clientRouter.post('/tables/:qrToken/orders/:orderId/confirm', asyncHandler((req, res) => {
  const { accept } = z.object({ accept: z.boolean() }).parse(req.body);
  const table = tableByToken(req.params.qrToken);
  const device = requireJoined(req, table);
  const order = getOrderRow(req.params.orderId);
  if (order.visit_id !== device.visitId || order.device_id !== device.deviceId) throw notFound('Commande');
  if (order.status !== 'awaiting_customer') throw new ApiError(409, "Cette commande n'attend pas de confirmation.");
  db.prepare('UPDATE pos_orders SET status = ?, updated_at = ? WHERE id = ?').run(accept ? 'pending_validation' : 'cancelled', new Date().toISOString(), order.id);
  emitPosEvent({ type: 'orders.changed', visitId: device.visitId });
  emitPosEvent({ type: 'actions.changed' });
  res.json(orderView(getOrderRow(order.id)));
}));

clientRouter.post('/tables/:qrToken/requests', rateLimit('service-request', 30, 10 * 60_000), asyncHandler((req, res) => {
  const { type, reason } = z
    .object({ type: z.enum(['call_waiter', 'bill']), reason: z.enum(Object.keys(CALL_REASONS) as [CallReason, ...CallReason[]]).optional() })
    .parse(req.body);
  // Calling a waiter is never switched off: a person stays one tap away.
  if (type === 'bill' && !rule<boolean>('qr_bill')) throw new ApiError(403, 'Pour régler, demandez à un serveur.');
  const table = tableByToken(req.params.qrToken);
  const device = requireJoined(req, table);
  const request = db.transaction(() => createServiceRequest(device.visitId, table.id, type, reason))();
  signalTable(table.id, type === 'bill' ? 'bill' : 'call');
  emitPosEvent({ type: 'actions.changed' });
  emitPosEvent({ type: 'floor.changed' });
  res.status(201).json(request);
}));

// Calling a waiter before having the table code: a guest who just sat down is never stuck.
clientRouter.post('/tables/:qrToken/call', rateLimit('table-call', 6, 10 * 60_000), asyncHandler((req, res) => {
  const { reason } = z.object({ reason: z.enum(Object.keys(CALL_REASONS) as [CallReason, ...CallReason[]]).optional() }).parse(req.body ?? {});
  const table = tableByToken(req.params.qrToken);
  const joined = joinedDevice(req, table);
  const openVisit = db.prepare("SELECT id FROM visits WHERE table_id = ? AND status = 'open'").get(table.id) as { id: string } | undefined;
  if (joined || openVisit) {
    db.transaction(() => createServiceRequest(joined?.visitId ?? openVisit!.id, table.id, 'call_waiter', reason))();
  } else {
    const active = db.prepare("SELECT id, reason FROM table_calls WHERE table_id = ? AND status != 'done'").get(table.id) as { id: string; reason: string | null } | undefined;
    const merged = (current: string | null) => (reason ? [...new Set([...(current ?? '').split(',').filter(Boolean), reason])].join(',') : current);
    if (active) db.prepare('UPDATE table_calls SET press_count = press_count + 1, reason = ? WHERE id = ?').run(merged(active.reason), active.id);
    else db.prepare("INSERT INTO table_calls (id, table_id, status, reason, created_at) VALUES (?, ?, 'open', ?, ?)").run(randomUUID(), table.id, reason ?? null, new Date().toISOString());
  }
  signalTable(table.id, 'call');
  emitPosEvent({ type: 'actions.changed' });
  emitPosEvent({ type: 'floor.changed' });
  res.status(201).json({ ok: true });
}));

const feedbackSchema = z.object({
  qrToken: z.string().optional(),
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional(),
});

// Internal review, available whatever the rating — the Google link is shown next to it (§10.4).
clientRouter.post('/feedback', rateLimit('feedback', 5, 60 * 60_000), asyncHandler((req, res) => {
  const body = feedbackSchema.parse(req.body);
  if (body.qrToken && !rule<boolean>('qr_feedback')) throw new ApiError(403, 'Les avis ne sont pas ouverts pour le moment.');
  let visitId: string | null = null;
  let tableName: string | null = null;
  if (body.qrToken) {
    const table = tableByToken(body.qrToken);
    tableName = table.name;
    visitId = joinedDevice(req, table)?.visitId ?? null;
  }
  const now = new Date().toISOString();
  const id = randomUUID();
  db.prepare(
    `INSERT INTO feedback (id, visit_id, table_name, customer_id, rating, comment, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'to_handle', ?, ?)`
  ).run(id, visitId, tableName, currentCustomerId(req), body.rating, body.comment || null, now, now);
  emitPosEvent({ type: 'actions.changed' });
  res.status(201).json({ id, googleReviewUrl: readPosSettings().googleReviewUrl || null });
}));
