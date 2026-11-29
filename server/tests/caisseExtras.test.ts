import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { key, startTestServer, type ApiClient, type TestContext } from './helpers.ts';

// Ardoise, offert par article, demande de remboursement, rapport Z, alerte de session.

let ctx: TestContext;
let boss: ApiClient;
let cashier: ApiClient;
let manager: ApiClient;
let sessionId = '';
let coffeeId = '';

const CASHIER = ['pos:sell', 'pos:collect', 'pos:history', 'cash:view', 'cash:open', 'cash:close', 'pos:credit', 'pos:offer', 'pos:refund_request'];

before(async () => {
  ctx = await startTestServer();
  boss = await ctx.createUser('Patron', 'super-admin');
  cashier = await ctx.createUser('Caissière', CASHIER);
  manager = await ctx.createUser('Gérant', ['cancel:approve', 'actions:view', 'pos:history']);
  coffeeId = randomUUID();
  ctx.db.prepare("INSERT INTO catalog_articles (id, name, category, price, created_at) VALUES (?, 'Express', 'Café', 2.5, '2026-01-01')").run(coffeeId);
  const registers = await cashier.get('/api/pos/registers');
  sessionId = (await cashier.post('/api/pos/cash-sessions', { registerId: registers.body[0].id, openingFloatMil: 50_000 }, key())).body.id;
});
after(async () => {
  await ctx.close();
});

const counterSale = async (qty: number) =>
  (await cashier.post('/api/pos/sales/counter', { sessionId, serviceType: 'dine_in', lines: [{ articleId: coffeeId, quantity: qty }] }, key())).body;

test('ardoise: a sale put on the account, the limit refuses more, a cash settlement enters the drawer', async () => {
  const account = await cashier.post('/api/pos/credit-accounts', { name: 'Si Ahmed', phone: '98 123 456', limitMil: 1 });
  assert.equal(account.status, 201);
  assert.equal(account.body.limitMil, 50_000, 'the till gets the default limit (50 DT), not its own');
  assert.equal((await cashier.post('/api/pos/credit-accounts', { name: 'Autre', phone: '98123456' })).status, 409, 'one account per phone');

  const sale = await counterSale(4); // 10 DT
  assert.equal((await cashier.post(`/api/pos/sales/${sale.id}/payments`, { sessionId, method: 'credit', amountMil: 10_000 }, key())).status, 400, 'account required');
  const paid = await cashier.post(`/api/pos/sales/${sale.id}/payments`, { sessionId, method: 'credit', amountMil: 10_000, creditAccountId: account.body.id }, key());
  assert.equal(paid.status, 201);
  assert.equal(paid.body.sale.status, 'completed');
  const list = await cashier.get('/api/pos/credit-accounts?q=ahmed');
  assert.equal(list.body[0].balanceMil, 10_000);

  // 50 DT limit: 10 owed, another 44 refused.
  const big = await cashier.post('/api/pos/sales/counter', { sessionId, serviceType: 'dine_in', lines: [{ articleId: coffeeId, quantity: 18 }] }, key()); // 45 DT
  const refused = await cashier.post(`/api/pos/sales/${big.body.id}/payments`, { sessionId, method: 'credit', amountMil: 45_000, creditAccountId: account.body.id }, key());
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.message, /Plafond/);
  await cashier.post(`/api/pos/sales/${big.body.id}/payments`, { sessionId, method: 'cash', amountMil: 45_000 }, key());

  const before = (await cashier.get(`/api/pos/cash-sessions/${sessionId}`)).body.summary.expectedCashMil;
  assert.equal((await cashier.post(`/api/pos/credit-accounts/${account.body.id}/settlements`, { sessionId, method: 'cash', amountMil: 11_000 }, key())).status, 400, 'more than owed');
  const settled = await cashier.post(`/api/pos/credit-accounts/${account.body.id}/settlements`, { sessionId, method: 'cash', amountMil: 6_000 }, key());
  assert.equal(settled.status, 201);
  assert.equal(settled.body.balanceMil, 4_000);
  const after = (await cashier.get(`/api/pos/cash-sessions/${sessionId}`)).body.summary.expectedCashMil;
  assert.equal(after - before, 6_000, 'the cash settlement is expected at closing');
  assert.equal((await cashier.put(`/api/pos/credit-accounts/${account.body.id}`, { name: 'Si Ahmed', limitMil: 100_000 })).status, 403, 'limits are set by the ardoise managers');
});

test('offert par article: discounted to zero with a reason, daily ceiling, undo by the same person', async () => {
  const sale = await counterSale(2); // 5 DT
  const lineId = sale.orders[0].lines[0].id;
  assert.equal((await cashier.post(`/api/pos/sales/${sale.id}/lines/${lineId}/offer`, { reason: '' })).status, 400);
  const offered = await cashier.post(`/api/pos/sales/${sale.id}/lines/${lineId}/offer`, { reason: 'Client habitué' });
  assert.equal(offered.status, 200);
  assert.equal(offered.body.totalMil, 0);
  assert.equal(offered.body.orders[0].lines[0].offered.reason, 'Client habitué');
  assert.equal((await cashier.post(`/api/pos/sales/${sale.id}/lines/${lineId}/offer`, { reason: 'bis' })).status, 409);
  const undone = await cashier.delete(`/api/pos/sales/${sale.id}/lines/${lineId}/offer`);
  assert.equal(undone.body.totalMil, 5_000);

  // Ceiling of 20 DT per person per day: a 25 DT line is refused for the cashier, not the Direction.
  const big = await cashier.post('/api/pos/sales/counter', { sessionId, serviceType: 'dine_in', lines: [{ articleId: coffeeId, quantity: 10 }] }, key());
  const bigLine = big.body.orders[0].lines[0].id;
  const refused = await cashier.post(`/api/pos/sales/${big.body.id}/lines/${bigLine}/offer`, { reason: 'Tournée' });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.message, /Plafond/);
  assert.equal((await boss.post(`/api/pos/sales/${big.body.id}/lines/${bigLine}/offer`, { reason: 'Tournée du patron' })).status, 200);
  assert.equal((await cashier.delete(`/api/pos/sales/${big.body.id}/lines/${bigLine}/offer`)).status, 403, 'only who offered it (or the Direction) undoes it');
  await cashier.post(`/api/pos/sales/${sale.id}/payments`, { sessionId, method: 'cash', amountMil: 5_000 }, key());
  // Everything offered: the ticket is closed at 0 and numbered.
  const free = await cashier.post(`/api/pos/sales/${big.body.id}/close-free`);
  assert.equal(free.status, 200);
  assert.equal(free.body.status, 'completed');
  assert.ok(free.body.ticketNumber);
});

test('refund request: the cashier asks, the manager approves, the credit note and the refund follow', async () => {
  const sale = await counterSale(2);
  await cashier.post(`/api/pos/sales/${sale.id}/payments`, { sessionId, method: 'cash', amountMil: 5_000 }, key());
  const lineId = sale.orders[0].lines[0].id;
  assert.equal((await cashier.post(`/api/pos/sales/${sale.id}/corrections`, { lineIds: [lineId], reason: 'x', stockTreatment: 'none', refund: null }, key())).status, 403);
  const asked = await cashier.post('/api/pos/refund-requests', { saleId: sale.id, lineIds: [lineId], reason: 'Café froid', method: 'cash', refundMil: 5_000, sessionId }, key());
  assert.equal(asked.status, 201);
  assert.equal(asked.body.status, 'pending');
  const actions = await manager.get('/api/pos/actions');
  assert.ok(actions.body.some((a: { kind: string; refId: string }) => a.kind === 'refund' && a.refId === asked.body.id));
  assert.equal((await cashier.post(`/api/pos/refund-requests/${asked.body.id}/approve`)).status, 403);
  const approved = await manager.post(`/api/pos/refund-requests/${asked.body.id}/approve`);
  assert.equal(approved.status, 200);
  assert.equal(approved.body.status, 'approved');
  const summary = (await cashier.get(`/api/pos/cash-sessions/${sessionId}`)).body.summary;
  assert.equal(summary.cashRefundsMil, 5_000);
  assert.equal((await manager.post(`/api/pos/refund-requests/${asked.body.id}/approve`)).status, 409);
});

test('rapport Z: takings per mode with the ardoise, offered items, credit notes and the count', async () => {
  const z = await cashier.get(`/api/pos/cash-sessions/${sessionId}/z-report`);
  assert.equal(z.status, 200);
  assert.equal(z.body.report.status, 'open');
  assert.equal(z.body.report.paymentsByMethod.credit, 10_000);
  assert.equal(z.body.report.ardoise.settledCashMil, 6_000);
  assert.equal(z.body.report.offeredCount, 1);
  assert.equal(z.body.report.offeredMil, 25_000);
  assert.equal(z.body.report.creditNotes.count, 1);
  assert.ok(z.body.document.lines.length > 20);
  const expected = (await cashier.get(`/api/pos/cash-sessions/${sessionId}`)).body.summary.expectedCashMil;
  const closed = await cashier.post(`/api/pos/cash-sessions/${sessionId}/close`, { countedCashMil: expected }, key());
  assert.equal(closed.status, 200);
  const zClosed = await cashier.get(`/api/pos/cash-sessions/${sessionId}/z-report`);
  assert.equal(zClosed.body.report.status, 'closed');
  assert.equal(zClosed.body.report.cash.differenceMil, 0);
});

test('a cash session open longer than the rule is an action for the Direction', async () => {
  const registers = await cashier.get('/api/pos/registers');
  const opened = await cashier.post('/api/pos/cash-sessions', { registerId: registers.body[0].id, openingFloatMil: 0 }, key());
  ctx.db.prepare('UPDATE cash_sessions SET opened_at = ? WHERE id = ?').run(new Date(Date.now() - 13 * 3600_000).toISOString(), opened.body.id);
  assert.equal(opened.status, 201, JSON.stringify(opened.body));
  const actions = await boss.get('/api/pos/actions');
  assert.ok(actions.body.some((a: { kind: string; refId: string }) => a.kind === 'stale_session' && a.refId === opened.body.id), JSON.stringify(actions.body));
});
