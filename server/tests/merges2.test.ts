import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { key, startTestServer, type ApiClient, type TestContext } from './helpers.ts';
import { tunisClock } from '../../src/data/pricing.ts';

// One person, one alert feed, limits in Règles, drawer expenses counted once, presets as roles.

let ctx: TestContext;
let boss: ApiClient;
let cashier: ApiClient;
let sessionId = '';
const today = tunisClock(new Date()).date;

before(async () => {
  ctx = await startTestServer();
  boss = await ctx.createUser('Patron', 'super-admin');
  cashier = await ctx.createUser('Rim', ['pos:sell', 'pos:collect', 'cash:view', 'cash:open', 'cash:movement', 'pos:discount', 'timeclock:self']);
  const registers = await cashier.get('/api/pos/registers');
  sessionId = (await cashier.post('/api/pos/cash-sessions', { registerId: registers.body[0].id, openingFloatMil: 20_000 }, key())).body.id;
});
after(async () => {
  await ctx.close();
});

test('one person: a login is linked to an HR record, clocking in writes the presence', async () => {
  const rim = ctx.db.prepare("SELECT id FROM users WHERE full_name = 'Rim'").get() as { id: string };
  const linked = await boss.post(`/api/users/${rim.id}/employee`, { create: true });
  assert.equal(linked.status, 200);
  assert.ok(linked.body.employeeName);
  assert.equal((await boss.post(`/api/users/${rim.id}/employee`, { create: true })).status, 409, 'one employee per login');
  assert.equal((await cashier.post('/api/pos/timeclock', { action: 'in' })).status, 201);
  const employeeId = (ctx.db.prepare('SELECT employee_id FROM users WHERE id = ?').get(rim.id) as { employee_id: string }).employee_id;
  const day = ctx.db.prepare('SELECT status FROM day_records WHERE employee_id = ? AND date = ?').get(employeeId, today) as { status: string } | undefined;
  assert.ok(day && ['Présent', 'Retard'].includes(day.status), 'the arrival is the HR presence of the day');
  const presence = (await boss.get(`/api/pos/team/presence?from=${today}&to=${today}`)).body.presence;
  assert.equal(presence[0].employeeId, employeeId);
});

test('limits live in Règles: the discount ceiling is a rule with a reason', async () => {
  const rules = (await boss.get('/api/pos/rules')).body;
  const list = Array.isArray(rules) ? rules : rules.rules;
  assert.ok(JSON.stringify(list).includes('manual_discount_max_percent'));
  assert.equal((await boss.put('/api/pos/rules/manual_discount_max_percent', { value: 10, reason: 'Moins de remises' })).status, 200);
  assert.equal((await boss.get('/api/pos/settings')).body.manualDiscountMaxPercent, 10);
  const identity = await boss.put('/api/pos/settings/identity', { legalName: 'Café Noir Menzah', address: '', phone: '', website: '', taxId: '', tradeRegister: '', receiptThanks: 'Merci', openingHoursText: '' });
  assert.equal(identity.status, 200);
  assert.equal(identity.body.legalName, 'Café Noir Menzah');
});

test('a cash-out paid from the drawer is the expense; the bank is not; a linked expense is not created twice', async () => {
  const count = () => (ctx.db.prepare("SELECT COUNT(*) AS n FROM expenses WHERE source_type = 'cash_movement'").get() as { n: number }).n;
  await cashier.post(`/api/pos/cash-sessions/${sessionId}/movements`, { type: 'out', amountMil: 3_500, reason: 'Pain', categoryName: 'Achats divers' }, key());
  assert.equal(count(), 1);
  await cashier.post(`/api/pos/cash-sessions/${sessionId}/movements`, { type: 'out', outKind: 'bank', amountMil: 50_000, reason: 'Dépôt banque' }, key());
  assert.equal(count(), 1, 'money to the bank is no expense');
  const movement = ctx.db.prepare("SELECT expense_id FROM cash_movements WHERE reason = 'Pain'").get() as { expense_id: string };
  const again = await cashier.post(`/api/pos/cash-sessions/${sessionId}/movements`, { type: 'out', amountMil: 3_500, reason: 'Pain bis', expenseId: movement.expense_id }, key());
  assert.equal(again.status, 409, 'an expense is linked to one cash-out only');

  // A supplier invoice paid in cash while the till is open leaves the drawer, linked to its expense.
  const supplierId = randomUUID();
  ctx.db.prepare("INSERT INTO suppliers (id, name, created_at) VALUES (?, 'Boulangerie', ?)").run(supplierId, today);
  const invoiceId = randomUUID();
  ctx.db.prepare(
    "INSERT INTO supplier_invoices (id, invoice_number, supplier_id, invoice_date, due_date, amount_ht, vat_amount, amount_ttc, amount_paid, payment_method, created_at) VALUES (?, 'F-1', ?, ?, ?, 10, 1.9, 11.9, 0, 'Espèces', ?)"
  ).run(invoiceId, supplierId, today, today, today);
  assert.equal((await boss.post(`/api/purchases/invoices/${invoiceId}/payment`, { amount: 11.9 })).status, 200);
  const out = ctx.db.prepare("SELECT m.amount_mil, e.source_type FROM cash_movements m JOIN expenses e ON e.id = m.expense_id WHERE m.reason LIKE 'Facture F-1%'").get() as { amount_mil: number; source_type: string };
  assert.equal(out.amount_mil, 11_900);
  assert.equal(out.source_type, 'invoice_payment');
});

test('one alert feed: home cards and the history of Notifications & Alertes', async () => {
  const product = ctx.db.prepare('SELECT id FROM stock_products LIMIT 1').get() as { id: string } | undefined;
  assert.ok(product, 'the seed has stock products');
  ctx.db.prepare("INSERT INTO stock_lots (id, product_id, lot_number, zone, quantity, expiry_date, received_at) VALUES (?, ?, 'L1', 'Réserve principale', 1, '2020-01-01', ?)").run(randomUUID(), product!.id, today);
  const feed = (await boss.get('/api/pos/alerts/feed')).body as { key: string; target: string }[];
  assert.ok(feed.some((a) => a.key === 'lots:expiry'));
  const open = (await boss.get('/api/pos/alerts/history?status=open')).body as { title: string }[];
  assert.ok(open.some((h) => /lot/.test(h.title)), 'a feed alert is kept in the history');
  ctx.db.prepare("DELETE FROM stock_lots WHERE lot_number = 'L1'").run();
  await boss.get('/api/pos/alerts/feed');
  const resolved = (await boss.get('/api/pos/alerts/history?status=resolved')).body as { title: string; resolvedAt: string }[];
  assert.ok(resolved.some((h) => /lot/.test(h.title) && h.resolvedAt), 'gone from the feed: resolved in the history');
  assert.ok(feed.every((a) => a.target === 'pos_actions' || a.target === 'pos_insights'));
});

test('presets are roles too; the Journal returns before / after values', async () => {
  const roles = ctx.db.prepare("SELECT name FROM roles WHERE name IN ('Gérant complet', 'Caissier confirmé', 'Chef de rang')").all() as { name: string }[];
  assert.equal(roles.length, 3);
  const log = (await boss.get('/api/activity-log')).body as { module: string; after?: unknown }[];
  assert.ok(log.some((e) => e.after !== undefined));
});
