import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { key, startTestServer, type ApiClient, type TestContext } from './helpers.ts';
import { tunisClock } from '../../src/data/pricing.ts';

// One closing, one revenue function, one refund, one way to offer, one customer record per phone.

let ctx: TestContext;
let boss: ApiClient;
let cashier: ApiClient;
let sessionId = '';
let coffeeId = '';
const today = tunisClock(new Date()).date;

const CASHIER = ['pos:sell', 'pos:collect', 'pos:history', 'cash:view', 'cash:open', 'cash:close', 'pos:credit', 'pos:offer', 'pos:discount'];

before(async () => {
  ctx = await startTestServer();
  boss = await ctx.createUser('Patron', 'super-admin');
  cashier = await ctx.createUser('Caissière', CASHIER);
  coffeeId = randomUUID();
  ctx.db.prepare("INSERT INTO catalog_articles (id, name, category, price, created_at) VALUES (?, 'Express', 'Café', 2.5, '2026-01-01')").run(coffeeId);
  const registers = await cashier.get('/api/pos/registers');
  sessionId = (await cashier.post('/api/pos/cash-sessions', { registerId: registers.body[0].id, openingFloatMil: 20_000 }, key())).body.id;
});
after(async () => {
  await ctx.close();
});

const counterSale = async (qty: number) =>
  (await cashier.post('/api/pos/sales/counter', { sessionId, serviceType: 'dine_in', lines: [{ articleId: coffeeId, quantity: qty }] }, key())).body;

const insertV1Sale = (date: string, amount: number) =>
  ctx.db
    .prepare(
      `INSERT INTO sales_transactions (sale_number, service_type, table_or_area, items, items_count, items_summary, payment_method, barista, total_amount, date, time, month, year, status)
       VALUES (?, 'Sur place', 'Comptoir', ?, 1, '1x Express', 'Espèces', 'X', ?, ?, '10:00', 'Jan', 2026, 'Payé')`
    )
    .run(`M-${randomUUID().slice(0, 6)}`, JSON.stringify([{ name: 'Express', qty: 1, price: amount, category: 'Café' }]), amount, date);

test('one revenue: till tickets net of credit notes; manual sales count only on days without a till', async () => {
  const sale = await counterSale(4); // 10 DT
  await cashier.post(`/api/pos/sales/${sale.id}/payments`, { sessionId, method: 'cash', amountMil: 10_000 }, key());
  insertV1Sale(today, 7); // typed by hand on a till day: shown, never counted
  insertV1Sale('2026-01-15', 30); // a day before the till

  const day = (await boss.get(`/api/pos/reports/revenue?from=${today}&to=${today}`)).body;
  assert.equal(day.days[0].covered, true);
  assert.equal(day.totals.registerMil, 10_000);
  assert.equal(day.totals.manualMil, 0);
  assert.equal(day.totals.ignoredManualMil, 7_000);
  assert.equal(day.totals.totalMil, 10_000);

  const old = (await boss.get('/api/pos/reports/revenue?from=2026-01-15&to=2026-01-15')).body;
  assert.equal(old.totals.totalMil, 30_000, 'a day without a till keeps its manual sales');

  // The Pilotage and the V1 monthly view give the same figure.
  const dash = (await boss.get(`/api/pos/dashboard?from=${today}&to=${today}`)).body;
  assert.equal(dash.revenue.totalMil, day.totals.totalMil);
  const months = (await boss.get(`/api/pos/reports/revenue-months?month=${today.slice(0, 7)}&months=1`)).body;
  assert.equal(months.current.totalMil, (await boss.get(`/api/pos/reports/revenue?from=${today.slice(0, 8)}01&to=${today}`)).body.totals.totalMil);
  assert.equal(dash.sessions.list, undefined, 'the dashboard links to Sessions de caisse instead of listing them');
});

test('one closing: manual counting is refused on a till day, the daily view lists the sessions by service', async () => {
  const refused = await boss.post('/api/revenue-entries', { date: today, amount: 50, paymentMethod: 'Espèces' });
  assert.equal(refused.status, 409);
  assert.equal((await boss.post('/api/revenue-entries', { date: '2026-01-16', amount: 50, paymentMethod: 'Espèces' })).status, 201, 'a day without a till still accepts it');
  const view = (await boss.get(`/api/pos/reports/daily-closings?from=${today}&to=${today}`)).body;
  assert.equal(view.days[0].services.length, 1);
  assert.equal(view.days[0].services[0].cashMil, 10_000);
});

test('one refund right: V1 refund needs pos:correct and is refused on a till day', async () => {
  const id = Number(insertV1Sale(today, 4).lastInsertRowid);
  const oldId = Number(insertV1Sale('2026-01-17', 4).lastInsertRowid);
  const legacy = await ctx.createUser('Ancien', ['sales:view']);
  assert.equal((await legacy.post(`/api/sales/transactions/${oldId}/refund`)).status, 403);
  assert.equal((await boss.post(`/api/sales/transactions/${id}/refund`)).status, 409, 'refunded at the till by an avoir');
  assert.equal((await boss.post(`/api/sales/transactions/${oldId}/refund`)).status, 200);
  const keys = (await boss.get('/api/roles/permissions')).body as { key: string }[] | undefined;
  if (Array.isArray(keys)) assert.ok(!keys.some((k) => k.key === 'sales:refund'));
});

test('offer: "Tout offrir" under the daily ceiling, no 100 % discount, no staff drink as an offer', async () => {
  const sale = await counterSale(2); // 5 DT
  assert.equal((await cashier.post(`/api/pos/sales/${sale.id}/offer-all`, { reason: 'Boisson de l’équipe' })).status, 400);
  const all = await cashier.post(`/api/pos/sales/${sale.id}/offer-all`, { reason: 'Client habitué' });
  assert.equal(all.status, 200);
  assert.equal(all.body.totalMil, 0);

  const big = await counterSale(8); // 20 DT: over what is left of the 20 DT ceiling
  assert.equal((await cashier.post(`/api/pos/sales/${big.id}/offer-all`, { reason: 'Client habitué' })).status, 409);
  const full = await boss.post(`/api/pos/sales/${big.id}/manual-discount`, { discount: { kind: 'percent', value: 10000, reason: 'Maison' } });
  assert.equal(full.status, 409, 'a whole ticket at 0 is an offer, not a discount');

  // Staff drink from the till: internal consumption, then three separate totals.
  const staff = await cashier.post('/api/internal-consumption', { employee: 'Caissière', items: [{ productId: coffeeId, name: 'Express', qty: 1 }] });
  assert.equal(staff.status, 201);
  const report = (await boss.get(`/api/pos/reports/consumption?from=${today}&to=${today}`)).body;
  assert.equal(report.giveaways.offered.valueMil, 5_000);
  assert.equal(report.giveaways.staff.items, 1);
  const z = (await boss.get(`/api/pos/cash-sessions/${sessionId}/z-report`)).body;
  assert.equal(z.report.staffConsumption.items, 1);
});

test('one customer per phone: the ardoise and the bookings join the loyalty record', async () => {
  const loyal = ctx.db.prepare("INSERT INTO customers (id, first_name, last_name, email, phone, status, kind, created_at, updated_at) VALUES (?, 'Ahmed', 'B', 'tel-98111222@sans-compte.cafenoir.tn', '98111222', 'active', 'phone', ?, ?)");
  const customerId = randomUUID();
  loyal.run(customerId, new Date().toISOString(), new Date().toISOString());
  const lookup = (await cashier.get('/api/pos/credit-accounts/lookup?phone=98%20111%20222')).body;
  assert.equal(lookup.customer.id, customerId);
  const account = await cashier.post('/api/pos/credit-accounts', { name: 'Si Ahmed', phone: '+216 98 111 222' });
  assert.equal(account.status, 201);
  assert.equal(account.body.customerId, customerId);
  // A new number creates the customer record.
  const fresh = await cashier.post('/api/pos/credit-accounts', { name: 'Hedi Ben Salah', phone: '22 333 444' });
  assert.ok(fresh.body.customerId);
  const file = (await boss.get(`/api/pos/customers/${customerId}`)).body;
  assert.equal(file.ardoise.id, account.body.id);
});
