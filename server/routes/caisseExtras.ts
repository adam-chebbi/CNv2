import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/connection.js';
import { fromJson } from '../db/json.js';
import { asyncHandler, ApiError, notFound } from '../middleware/errors.js';
import { requireAnyPermission, requireAuth, type AuthedUser } from '../middleware/auth.js';
import { recordActivity } from '../lib/activity.js';
import { emitPosEvent } from '../lib/events.js';
import { runIdempotent } from '../lib/idempotency.js';
import { hasPermission } from '../lib/posAccess.js';
import { rule } from '../lib/rules.js';
import { registerTableStateProvider } from '../lib/floorState.js';
import { getSaleRow } from '../lib/posService.js';
import { registerActionProvider } from './serviceDesk.js';
import { computeSessionSummary, getOpenSession } from './cashSessions.js';
import { applySaleCorrection, correctionAmount } from './cancellations.js';
import { receiptIdentity } from './posCatalog.js';
import { formatDt } from '../../src/data/money.js';
import { PAYMENT_METHOD_LABELS, type PaymentMethod, type SessionSummary } from '../../src/data/cashSession.js';
import { zReportDocument, type ZReport } from '../../src/data/zReport.js';
import { giveawaysBetween } from '../lib/giveaways.js';

// Rapport Z, demandes de remboursement et alertes de durée (session de caisse, table ouverte).

export const caisseExtrasRouter = Router();
caisseExtrasRouter.use(requireAuth);

// --- Rapport Z ----------------------------------------------------------------------------------

interface SessionRow {
  id: string;
  register_id: string;
  status: 'open' | 'closed';
  opened_by: string;
  opened_at: string;
  opening_float_mil: number;
  closed_by: string | null;
  closed_at: string | null;
  expected_cash_mil: number | null;
  counted_cash_mil: number | null;
  difference_mil: number | null;
  summary_json: string | null;
}

export const buildZReport = (sessionId: string): ZReport => {
  const s = db.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(sessionId) as SessionRow | undefined;
  if (!s) throw notFound('Session de caisse');
  const summary: SessionSummary = s.status === 'closed' && s.summary_json
    ? fromJson<SessionSummary>(s.summary_json, computeSessionSummary(s as never))
    : computeSessionSummary(s as never);
  const register = db.prepare('SELECT name FROM cash_registers WHERE id = ?').get(s.register_id) as { name: string } | undefined;
  const end = s.closed_at ?? new Date().toISOString();

  const sales = db
    .prepare("SELECT id, gross_mil, discount_mil, total_mil, vat_json FROM pos_sales WHERE session_id = ? AND status = 'completed'")
    .all(s.id) as { id: string; gross_mil: number; discount_mil: number; total_mil: number; vat_json: string }[];
  const vat = new Map<number, { baseMil: number; vatMil: number }>();
  sales.forEach((sale) =>
    fromJson<{ rate: number; baseMil: number; vatMil: number }[]>(sale.vat_json, []).forEach((v) => {
      const cur = vat.get(v.rate) ?? { baseMil: 0, vatMil: 0 };
      vat.set(v.rate, { baseMil: cur.baseMil + v.baseMil, vatMil: cur.vatMil + v.vatMil });
    })
  );
  const saleIds = sales.map((x) => x.id);
  const inSales = saleIds.length ? `IN (${saleIds.map(() => '?').join(',')})` : 'IN (NULL)';
  const offered = db
    .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(l.gross_mil), 0) AS v FROM pos_order_lines l JOIN pos_orders o ON o.id = l.order_id WHERE l.offered_at IS NOT NULL AND l.status = 'active' AND o.sale_id ${inSales}`)
    .get(...saleIds) as { n: number; v: number };
  const lineDiscounts = db
    .prepare(`SELECT COALESCE(SUM(l.item_discount_mil), 0) AS v FROM pos_order_lines l JOIN pos_orders o ON o.id = l.order_id WHERE l.status = 'active' AND o.status = 'validated' AND o.sale_id ${inSales}`)
    .get(...saleIds) as { v: number };
  const cancellations = db
    .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount_mil), 0) AS v FROM cancellation_requests WHERE status = 'approved' AND decided_at >= ? AND decided_at <= ?")
    .get(s.opened_at, end) as { n: number; v: number };
  const notes = db
    .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(amount_mil), 0) AS v FROM sale_adjustments WHERE created_at >= ? AND created_at <= ?')
    .get(s.opened_at, end) as { n: number; v: number };
  const refunded = db
    .prepare("SELECT COALESCE(SUM(-amount_mil), 0) AS v FROM pos_payments WHERE session_id = ? AND kind = 'refund'")
    .get(s.id) as { v: number };
  const settled = db
    .prepare("SELECT method, COALESCE(SUM(amount_mil), 0) AS v FROM credit_entries WHERE session_id = ? AND kind = 'settlement' GROUP BY method")
    .all(s.id) as { method: 'cash' | 'card'; v: number }[];
  const revenue = sales.reduce((t, x) => t + x.total_mil, 0);
  const paymentsByMethod = { cash: 0, card: 0, voucher: 0, credit: 0, ...summary.paymentsByMethod } as Record<PaymentMethod, number>;

  return {
    sessionId: s.id,
    registerName: register?.name ?? 'Caisse',
    status: s.status,
    openedBy: s.opened_by,
    openedAt: s.opened_at,
    closedBy: s.closed_by,
    closedAt: s.closed_at,
    printedAt: new Date().toISOString(),
    ticketCount: sales.length,
    averageTicketMil: sales.length ? Math.round(revenue / sales.length) : 0,
    grossMil: sales.reduce((t, x) => t + x.gross_mil, 0),
    discountMil: sales.reduce((t, x) => t + x.discount_mil, 0) + lineDiscounts.v,
    offeredMil: offered.v,
    offeredCount: offered.n,
    staffConsumption: (() => {
      const g = giveawaysBetween(s.opened_at, end);
      return { count: g.staff.count, items: g.staff.items, costMil: g.staff.costMil, lossCount: g.losses.count, lossCostMil: g.losses.costMil };
    })(),
    revenueMil: revenue,
    paymentsByMethod,
    vat: [...vat.entries()].sort((a, b) => a[0] - b[0]).map(([rate, v]) => ({ rate, ...v })),
    cancellations: { count: cancellations.n, amountMil: cancellations.v },
    creditNotes: { count: notes.n, amountMil: notes.v, refundedMil: refunded.v },
    ardoise: {
      chargedMil: paymentsByMethod.credit ?? 0,
      settledCashMil: settled.find((x) => x.method === 'cash')?.v ?? 0,
      settledCardMil: settled.find((x) => x.method === 'card')?.v ?? 0,
    },
    cash: {
      openingFloatMil: s.opening_float_mil,
      cashSalesMil: summary.cashSalesMil,
      cashInMil: summary.cashInMil,
      cashOutMil: summary.cashOutMil,
      cashRefundsMil: summary.cashRefundsMil,
      expectedMil: s.expected_cash_mil ?? summary.expectedCashMil,
      countedMil: s.counted_cash_mil,
      differenceMil: s.difference_mil,
    },
    openBills: (db.prepare("SELECT COUNT(*) AS n FROM pos_sales WHERE status = 'open' AND total_mil > 0").get() as { n: number }).n,
  };
};

caisseExtrasRouter.get('/cash-sessions/:id/z-report', requireAnyPermission('cash:view', 'cash:close'), asyncHandler((req, res) => {
  const report = buildZReport(req.params.id);
  res.json({ report, document: zReportDocument(report, receiptIdentity().name || 'Café Noir') });
}));

// --- Demandes de remboursement --------------------------------------------------------------------
// The cashier asks (lines, amount, mode, reason); a manager who did not ask decides. Approval runs the
// usual credit note and takes the refund from the session named in the request.

interface RefundRow {
  id: string;
  sale_id: string;
  line_ids: string;
  amount_mil: number;
  refund_mil: number;
  method: 'cash' | 'card' | 'voucher';
  session_id: string;
  stock_treatment: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  requester_id: string;
  requester_name: string;
  created_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
}

const serializeRefund = (r: RefundRow) => {
  const sale = getSaleRow(r.sale_id);
  return {
    id: r.id,
    saleId: r.sale_id,
    ticketNumber: sale.ticket_number,
    tableName: sale.table_name,
    lineIds: JSON.parse(r.line_ids) as string[],
    amountMil: r.amount_mil,
    refundMil: r.refund_mil,
    method: r.method,
    sessionId: r.session_id,
    stockTreatment: r.stock_treatment,
    reason: r.reason,
    status: r.status,
    requester: r.requester_name,
    createdAt: r.created_at,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    decisionNote: r.decision_note,
  };
};

const getRefund = (id: string): RefundRow => {
  const row = db.prepare('SELECT * FROM refund_requests WHERE id = ?').get(id) as RefundRow | undefined;
  if (!row) throw notFound('Demande de remboursement');
  return row;
};

const canDecideRefund = (user: AuthedUser) => hasPermission(user, 'pos:correct') || hasPermission(user, 'cancel:approve');

const refundSchema = z.object({
  saleId: z.string().min(1),
  lineIds: z.array(z.string()).min(1).max(200),
  reason: z.string().trim().min(3, 'Indiquez le motif.').max(300),
  method: z.enum(['cash', 'card', 'voucher']),
  refundMil: z.number().int().min(0).max(100_000_000),
  sessionId: z.string().min(1),
  stockTreatment: z.enum(['restored', 'loss', 'offered', 'prep_error', 'other', 'none']).default('none'),
});

caisseExtrasRouter.post('/refund-requests', requireAnyPermission('pos:refund_request'), (req, res) => {
  const body = refundSchema.parse(req.body);
  const user = req.user!;
  runIdempotent(req, res, `refund-request:${user.id}`, () => {
    const sale = getSaleRow(body.saleId);
    if (sale.status !== 'completed') throw new ApiError(409, 'Seul un ticket réglé peut être remboursé.');
    getOpenSession(body.sessionId);
    if (db.prepare("SELECT 1 FROM refund_requests WHERE sale_id = ? AND status = 'pending'").get(sale.id)) throw new ApiError(409, 'Une demande est déjà en attente pour ce ticket.');
    const amount = correctionAmount(sale.id, body.lineIds);
    if (amount <= 0) throw new ApiError(400, 'Choisissez au moins un article de ce ticket.');
    if (body.refundMil > amount) throw new ApiError(400, `Le remboursement ne peut pas dépasser ${formatDt(amount)}.`);
    const id = randomUUID();
    db.prepare(
      `INSERT INTO refund_requests (id, sale_id, line_ids, amount_mil, refund_mil, method, session_id, stock_treatment, reason, status, requester_id, requester_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
    ).run(id, sale.id, JSON.stringify(body.lineIds), amount, body.refundMil, body.method, body.sessionId, body.stockTreatment, body.reason, user.id, user.fullName, new Date().toISOString());
    recordActivity('Caisse', 'Demande de remboursement', `Ticket ${sale.ticket_number} — ${formatDt(body.refundMil)} (${PAYMENT_METHOD_LABELS[body.method]}) — ${body.reason}`, user.fullName, {
      userId: user.id, entityType: 'refund_request', entityId: id,
    });
    return { status: 201, body: serializeRefund(getRefund(id)) };
  });
  emitPosEvent({ type: 'actions.changed' });
});

caisseExtrasRouter.get('/refund-requests', requireAnyPermission('pos:refund_request', 'pos:correct', 'cancel:approve'), asyncHandler((req, res) => {
  const user = req.user!;
  const status = z.enum(['pending', 'approved', 'rejected']).optional().parse(req.query.status);
  const rows = (status
    ? db.prepare('SELECT * FROM refund_requests WHERE status = ? ORDER BY created_at DESC LIMIT 200').all(status)
    : db.prepare('SELECT * FROM refund_requests ORDER BY created_at DESC LIMIT 200').all()) as RefundRow[];
  res.json((canDecideRefund(user) ? rows : rows.filter((r) => r.requester_id === user.id)).map(serializeRefund));
}));

caisseExtrasRouter.post('/refund-requests/:id/approve', requireAnyPermission('pos:correct', 'cancel:approve'), asyncHandler((req, res) => {
  const user = req.user!;
  const request = getRefund(req.params.id);
  if (request.status !== 'pending') throw new ApiError(409, 'Cette demande a déjà été traitée.');
  if (request.requester_id === user.id) throw new ApiError(403, 'Vous ne pouvez pas décider de votre propre demande.');
  const result = db.transaction(() => {
    const correction = applySaleCorrection(
      request.sale_id,
      {
        lineIds: JSON.parse(request.line_ids),
        reason: `${request.reason} (demandé par ${request.requester_name})`,
        stockTreatment: request.stock_treatment as never,
        refund: request.refund_mil > 0 ? { sessionId: request.session_id, method: request.method, amountMil: request.refund_mil } : null,
      },
      user
    );
    db.prepare("UPDATE refund_requests SET status = 'approved', decided_by_id = ?, decided_by = ?, decided_at = ?, adjustment_id = ? WHERE id = ?").run(
      user.id, user.fullName, new Date().toISOString(), correction.adjustmentId, request.id
    );
    return serializeRefund(getRefund(request.id));
  })();
  emitPosEvent({ type: 'actions.changed' });
  emitPosEvent({ type: 'cash.changed' });
  res.json(result);
}));

caisseExtrasRouter.post('/refund-requests/:id/reject', requireAnyPermission('pos:correct', 'cancel:approve'), asyncHandler((req, res) => {
  const { note } = z.object({ note: z.string().trim().min(2, 'Indiquez la raison du refus.').max(300) }).parse(req.body);
  const user = req.user!;
  const request = getRefund(req.params.id);
  if (request.status !== 'pending') throw new ApiError(409, 'Cette demande a déjà été traitée.');
  if (request.requester_id === user.id) throw new ApiError(403, 'Vous ne pouvez pas décider de votre propre demande.');
  db.prepare("UPDATE refund_requests SET status = 'rejected', decided_by_id = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?").run(
    user.id, user.fullName, new Date().toISOString(), note, request.id
  );
  recordActivity('Caisse', 'Remboursement refusé', `Ticket ${getSaleRow(request.sale_id).ticket_number} — ${note}`, user.fullName, { userId: user.id, entityType: 'refund_request', entityId: request.id });
  emitPosEvent({ type: 'actions.changed' });
  res.json(serializeRefund(getRefund(request.id)));
}));

// --- Actions à traiter ------------------------------------------------------------------------------

registerActionProvider((user) => {
  if (!canDecideRefund(user)) return [];
  const rows = db.prepare("SELECT * FROM refund_requests WHERE status = 'pending' ORDER BY created_at").all() as RefundRow[];
  return rows
    .filter((r) => r.requester_id !== user.id)
    .map((r) => {
      const sale = getSaleRow(r.sale_id);
      return {
        id: `refund:${r.id}`,
        kind: 'refund' as const,
        title: `Remboursement : ticket ${sale.ticket_number}`,
        detail: `${formatDt(r.refund_mil)} (${PAYMENT_METHOD_LABELS[r.method]}) — ${r.reason} (${r.requester_name})`,
        tableName: sale.table_name,
        status: r.status,
        createdAt: r.created_at,
        refId: r.id,
      };
    });
});

// A cash session left open too long (forgotten closing).
registerActionProvider((user) => {
  if (!['cash:view', 'cash:close', 'pos:settings'].some((k) => hasPermission(user, k))) return [];
  const hours = rule<number>('cash_session_alert_hours');
  const since = new Date(Date.now() - hours * 3600_000).toISOString();
  const rows = db
    .prepare("SELECT s.id, s.opened_at, s.opened_by, r.name FROM cash_sessions s JOIN cash_registers r ON r.id = s.register_id WHERE s.status = 'open' AND s.opened_at < ?")
    .all(since) as { id: string; opened_at: string; opened_by: string; name: string }[];
  return rows.map((s) => ({
    id: `stale-session:${s.id}`,
    kind: 'stale_session' as const,
    title: `${s.name} ouverte depuis plus de ${hours} h`,
    detail: `Ouverte par ${s.opened_by} — pensez à clôturer.`,
    status: 'open',
    createdAt: s.opened_at,
    refId: s.id,
  }));
});

// A table open longer than the rule says (forgotten release, guests gone without paying).
const longOpenSince = () => new Date(Date.now() - rule<number>('table_open_alert_hours') * 3600_000).toISOString();

registerActionProvider(() => {
  const hours = rule<number>('table_open_alert_hours');
  const rows = db
    .prepare("SELECT v.id, v.opened_at, v.primary_waiter_name, t.id AS table_id, t.name FROM visits v JOIN dining_tables t ON t.id = v.table_id WHERE v.status = 'open' AND v.opened_at < ? ORDER BY v.opened_at")
    .all(longOpenSince()) as { id: string; opened_at: string; primary_waiter_name: string | null; table_id: string; name: string }[];
  return rows.map((v) => ({
    id: `long-table:${v.id}`,
    kind: 'long_table' as const,
    title: `Table ouverte depuis plus de ${hours} h`,
    detail: v.primary_waiter_name ? `Serveur : ${v.primary_waiter_name}` : 'Vérifiez si la table doit être libérée.',
    tableId: v.table_id,
    tableName: v.name,
    status: 'open',
    createdAt: v.opened_at,
    refId: v.id,
  }));
});

registerTableStateProvider((_tableId, visitId) => {
  if (!visitId) return { longOpen: false };
  const v = db.prepare('SELECT opened_at FROM visits WHERE id = ?').get(visitId) as { opened_at: string } | undefined;
  return { longOpen: Boolean(v && v.opened_at < longOpenSince()) };
});
