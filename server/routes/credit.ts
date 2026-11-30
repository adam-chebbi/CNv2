import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/connection.js';
import { asyncHandler, ApiError, notFound } from '../middleware/errors.js';
import { requireAnyPermission, requireAuth, type AuthedUser } from '../middleware/auth.js';
import { recordActivity } from '../lib/activity.js';
import { emitPosEvent } from '../lib/events.js';
import { runIdempotent } from '../lib/idempotency.js';
import { hasPermission } from '../lib/posAccess.js';
import { rule } from '../lib/rules.js';
import { getOpenSession } from './cashSessions.js';
import { formatDt } from '../../src/data/money.js';
import { ensureCustomerForPhone, findCustomerByPhone, normalizeTnPhone } from '../lib/customerLink.js';
import { balanceOf } from '../lib/loyalty.js';

// Ardoise (crédit client): a regular takes now and pays later. A sale is settled with the payment
// mode "Ardoise" (pos_payments.method = 'credit'), which charges the customer's account; what the
// customer brings back later is a settlement, in cash (into the drawer) or by card. The balance
// is always the sum of the ledger — never a stored number that could drift.

export const creditRouter = Router();
creditRouter.use(requireAuth);

interface AccountRow {
  id: string;
  name: string;
  phone: string | null;
  limit_mil: number | null;
  note: string | null;
  archived_at: string | null;
  customer_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export const creditBalanceOf = (accountId: string): number =>
  (db
    .prepare("SELECT COALESCE(SUM(CASE WHEN kind = 'charge' THEN amount_mil ELSE -amount_mil END), 0) AS b FROM credit_entries WHERE account_id = ?")
    .get(accountId) as { b: number }).b;

export const getCreditAccount = (id: string): AccountRow => {
  const row = db.prepare('SELECT * FROM credit_accounts WHERE id = ?').get(id) as AccountRow | undefined;
  if (!row) throw notFound('Ardoise');
  return row;
};

export const serializeCreditAccount = (a: AccountRow) => {
  const last = db.prepare('SELECT created_at FROM credit_entries WHERE account_id = ? ORDER BY created_at DESC LIMIT 1').get(a.id) as { created_at: string } | undefined;
  const oldestUnpaid = db.prepare("SELECT MIN(created_at) AS d FROM credit_entries WHERE account_id = ? AND kind = 'charge'").get(a.id) as { d: string | null };
  const balance = creditBalanceOf(a.id);
  return {
    id: a.id,
    name: a.name,
    phone: a.phone,
    customerId: a.customer_id,
    limitMil: a.limit_mil,
    note: a.note,
    archived: Boolean(a.archived_at),
    balanceMil: balance,
    availableMil: a.limit_mil === null ? null : Math.max(0, a.limit_mil - balance),
    lastMovementAt: last?.created_at ?? null,
    owingSince: balance > 0 ? oldestUnpaid.d : null,
    createdBy: a.created_by,
    createdAt: a.created_at,
  };
};

// Charges a sale on an account, inside the payment transaction (posSales). Refused over the limit.
export const chargeCreditAccount = (accountId: string, amountMil: number, saleId: string, paymentId: string, sessionId: string, user: AuthedUser): void => {
  const account = getCreditAccount(accountId);
  if (account.archived_at) throw new ApiError(409, 'Cette ardoise est fermée.');
  const balance = creditBalanceOf(account.id);
  if (account.limit_mil !== null && balance + amountMil > account.limit_mil) {
    throw new ApiError(409, `Plafond de l’ardoise dépassé : ${account.name} doit déjà ${formatDt(balance)} (plafond ${formatDt(account.limit_mil)}).`);
  }
  db.prepare(
    `INSERT INTO credit_entries (id, account_id, kind, amount_mil, sale_id, payment_id, session_id, created_by_id, created_by, created_at)
     VALUES (?, ?, 'charge', ?, ?, ?, ?, ?, ?, ?)`
  ).run(randomUUID(), account.id, amountMil, saleId, paymentId, sessionId, user.id, user.fullName, new Date().toISOString());
  db.prepare('UPDATE pos_payments SET credit_account_id = ? WHERE id = ?').run(account.id, paymentId);
};

const canUse = (user: AuthedUser) => hasPermission(user, 'pos:credit') || hasPermission(user, 'credit:manage');

creditRouter.get('/credit-accounts', requireAnyPermission('pos:credit', 'credit:manage'), asyncHandler((req, res) => {
  const q = z.object({ q: z.string().trim().max(80).optional(), archived: z.enum(['0', '1']).optional() }).parse(req.query);
  const rows = db.prepare(`SELECT * FROM credit_accounts ${q.archived === '1' ? '' : 'WHERE archived_at IS NULL'} ORDER BY name`).all() as AccountRow[];
  const needle = q.q?.toLowerCase().replace(/\s+/g, '');
  const filtered = needle ? rows.filter((r) => r.name.toLowerCase().replace(/\s+/g, '').includes(needle) || (r.phone ?? '').replace(/\s+/g, '').includes(needle)) : rows;
  res.json(filtered.map(serializeCreditAccount).sort((a, b) => b.balanceMil - a.balanceMil || a.name.localeCompare(b.name)));
}));

const accountSchema = z.object({
  name: z.string().trim().min(2, 'Indiquez le nom du client.').max(80),
  phone: z.string().trim().max(30).nullable().optional(),
  limitMil: z.number().int().min(0).max(10_000_000).nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
});

// Opening an ardoise looks the customer up by phone first: one customer record per phone, which
// carries the loyalty points, the ardoise and the bookings together.
creditRouter.get('/credit-accounts/lookup', requireAnyPermission('pos:credit', 'credit:manage'), asyncHandler((req, res) => {
  const { phone: raw } = z.object({ phone: z.string().trim().max(30) }).parse(req.query);
  const phone = normalizeTnPhone(raw);
  const customer = phone ? findCustomerByPhone(phone) : undefined;
  const account = customer ? (db.prepare('SELECT * FROM credit_accounts WHERE customer_id = ? AND archived_at IS NULL').get(customer.id) as AccountRow | undefined) : undefined;
  res.json({
    valid: Boolean(phone),
    customer: customer ? { id: customer.id, name: `${customer.first_name} ${customer.last_name}`.trim(), points: balanceOf(customer.id).available, hasAccount: customer.kind === 'account' } : null,
    account: account ? serializeCreditAccount(account) : null,
  });
}));

creditRouter.post('/credit-accounts', requireAnyPermission('pos:credit', 'credit:manage'), asyncHandler((req, res) => {
  const body = accountSchema.parse(req.body);
  const user = req.user!;
  const typed = body.phone ? body.phone.replace(/\s+/g, '') : null;
  const phone = normalizeTnPhone(typed) ?? typed;
  if (phone && db.prepare('SELECT 1 FROM credit_accounts WHERE phone = ? AND archived_at IS NULL').get(phone)) {
    throw new ApiError(409, 'Une ardoise existe déjà pour ce numéro.');
  }
  const customerId = ensureCustomerForPhone(phone, body.name);
  if (customerId && db.prepare('SELECT 1 FROM credit_accounts WHERE customer_id = ? AND archived_at IS NULL').get(customerId)) {
    throw new ApiError(409, 'Ce client a déjà une ardoise.');
  }
  // At the till, the limit is the default one; only the ardoise managers set another.
  const limit = hasPermission(user, 'credit:manage') && body.limitMil !== undefined ? body.limitMil : rule<number>('credit_default_limit') * 1000;
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare('INSERT INTO credit_accounts (id, name, phone, limit_mil, note, customer_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    id, body.name, phone, limit, body.note ?? null, customerId, user.fullName, now, now
  );
  recordActivity('Caisse', 'Ardoise ouverte', `${body.name}${phone ? ` (${phone})` : ''} — plafond ${limit === null ? 'aucun' : formatDt(limit)}`, user.fullName, { userId: user.id, entityType: 'credit_account', entityId: id });
  res.status(201).json(serializeCreditAccount(getCreditAccount(id)));
}));

creditRouter.put('/credit-accounts/:id', requireAnyPermission('credit:manage'), asyncHandler((req, res) => {
  const body = accountSchema.extend({ archived: z.boolean().optional() }).parse(req.body);
  const user = req.user!;
  const before = getCreditAccount(req.params.id);
  if (body.archived && creditBalanceOf(before.id) > 0) throw new ApiError(409, 'Ce client doit encore de l’argent : l’ardoise ne peut pas être fermée.');
  db.prepare('UPDATE credit_accounts SET name = ?, phone = ?, limit_mil = ?, note = ?, archived_at = ?, updated_at = ? WHERE id = ?').run(
    body.name,
    body.phone ? body.phone.replace(/\s+/g, '') : null,
    body.limitMil === undefined ? before.limit_mil : body.limitMil,
    body.note === undefined ? before.note : body.note,
    body.archived === undefined ? before.archived_at : body.archived ? new Date().toISOString() : null,
    new Date().toISOString(),
    before.id
  );
  const after = getCreditAccount(before.id);
  recordActivity('Caisse', 'Ardoise modifiée', `${after.name} — plafond ${after.limit_mil === null ? 'aucun' : formatDt(after.limit_mil)}${after.archived_at ? ' — fermée' : ''}`, user.fullName, {
    userId: user.id, entityType: 'credit_account', entityId: before.id,
    before: { name: before.name, limitMil: before.limit_mil, archived: Boolean(before.archived_at) },
    after: { name: after.name, limitMil: after.limit_mil, archived: Boolean(after.archived_at) },
  });
  res.json(serializeCreditAccount(after));
}));

creditRouter.get('/credit-accounts/:id', requireAnyPermission('pos:credit', 'credit:manage'), asyncHandler((req, res) => {
  const account = getCreditAccount(req.params.id);
  const entries = db
    .prepare(
      `SELECT e.*, s.ticket_number FROM credit_entries e LEFT JOIN pos_sales s ON s.id = e.sale_id
       WHERE e.account_id = ? ORDER BY e.created_at DESC LIMIT 300`
    )
    .all(account.id) as { id: string; kind: 'charge' | 'settlement'; amount_mil: number; sale_id: string | null; ticket_number: string | null; method: string | null; note: string | null; created_by: string; created_at: string }[];
  res.json({
    ...serializeCreditAccount(account),
    entries: entries.map((e) => ({ id: e.id, kind: e.kind, amountMil: e.amount_mil, saleId: e.sale_id, ticketNumber: e.ticket_number, method: e.method, note: e.note, createdBy: e.created_by, createdAt: e.created_at })),
  });
}));

const settlementSchema = z.object({
  sessionId: z.string().min(1),
  method: z.enum(['cash', 'card']),
  amountMil: z.number().int().positive().max(100_000_000),
  note: z.string().trim().max(200).optional(),
});

// The customer pays back (all or part). Cash goes into the drawer of the open session (an "entrée
// d'espèces", so the closing count expects it); a card settlement is listed in the Z report.
creditRouter.post('/credit-accounts/:id/settlements', requireAnyPermission('pos:credit', 'credit:manage'), (req, res) => {
  const body = settlementSchema.parse(req.body);
  const user = req.user!;
  if (!hasPermission(user, 'pos:collect') || !canUse(user)) throw new ApiError(403, "Vous n'avez pas la permission d'encaisser une ardoise.");
  runIdempotent(req, res, `credit-settle:${req.params.id}`, () => {
    const account = getCreditAccount(req.params.id);
    const session = getOpenSession(body.sessionId);
    const balance = creditBalanceOf(account.id);
    if (balance <= 0) throw new ApiError(409, `${account.name} ne doit rien.`);
    if (body.amountMil > balance) throw new ApiError(400, `Le montant dépasse ce que le client doit (${formatDt(balance)}).`);
    const now = new Date().toISOString();
    let movementId: string | null = null;
    if (body.method === 'cash') {
      movementId = randomUUID();
      db.prepare(
        `INSERT INTO cash_movements (id, session_id, type, amount_mil, reason, comment, created_by_id, created_by, created_at)
         VALUES (?, ?, 'in', ?, 'Règlement ardoise', ?, ?, ?, ?)`
      ).run(movementId, session.id, body.amountMil, account.name, user.id, user.fullName, now);
    }
    db.prepare(
      `INSERT INTO credit_entries (id, account_id, kind, amount_mil, session_id, method, movement_id, note, created_by_id, created_by, created_at)
       VALUES (?, ?, 'settlement', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(randomUUID(), account.id, body.amountMil, session.id, body.method, movementId, body.note ?? null, user.id, user.fullName, now);
    recordActivity('Caisse', 'Ardoise réglée', `${account.name} — ${formatDt(body.amountMil)} (${body.method === 'cash' ? 'espèces' : 'carte'}) — reste ${formatDt(balance - body.amountMil)}`, user.fullName, {
      userId: user.id, entityType: 'credit_account', entityId: account.id, after: { amountMil: body.amountMil, method: body.method },
    });
    return { status: 201, body: serializeCreditAccount(getCreditAccount(account.id)) };
  });
  emitPosEvent({ type: 'cash.changed' });
});
