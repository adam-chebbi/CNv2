import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ApiClient, key, startTestServer, type TestContext } from './helpers.ts';

// Customer ticket like a café receipt (logo, who, how it was ordered, masked customer, points),
// its QR code to the ticket page on the public site, points claimed from the ticket, and the table
// released on its own once everything is paid.

let ctx: TestContext;
let boss: ApiClient;
let cashier: ApiClient;
let guest: ApiClient;
let sessionId = '';
let tableId = '';
let coffee = '';
let cake = '';
let yasmine = '';

before(async () => {
  ctx = await startTestServer();
  boss = await ctx.createUser('Direction', 'super-admin');
  cashier = await ctx.createUser('Sarah Mansour', 'super-admin');
  guest = new ApiClient(ctx.baseUrl);
  coffee = randomUUID();
  cake = randomUUID();
  ctx.db.prepare("INSERT INTO catalog_articles (id, name, category, price, created_at) VALUES (?, 'Express', 'Café', 3.5, '2026-01-01')").run(coffee);
  ctx.db.prepare("INSERT INTO catalog_articles (id, name, category, price, prep_destination, created_at) VALUES (?, 'Cheesecake', 'Dessert', 9.0, 'kitchen', '2026-01-01')").run(cake);
  yasmine = randomUUID();
  ctx.db
    .prepare("INSERT INTO customers (id, first_name, last_name, email, phone, status, created_at, updated_at) VALUES (?, 'Yasmine', 'Ben Ali', 'y@example.com', '98123456', 'active', '2026-01-01', '2026-01-01')")
    .run(yasmine);
  await boss.put('/api/pos/loyalty/settings', { enabled: true, pointsPerDt: 1, excludedCategories: [], excludedArticleIds: [], validityDays: 0 });
  await boss.post('/api/pos/loyalty/rewards', { name: 'Café offert', pointsCost: 50, kind: 'fixed', value: 3500 });
  const settings = (await boss.get('/api/pos/settings')).body;
  await boss.put('/api/pos/settings', { ...settings, publicAppUrl: 'https://cafenoir.tn', legalName: 'Café Noir', address: 'Menzah 9, Tunis', phone: '+216 71 000 000' });
  const reg = await boss.get('/api/pos/registers');
  sessionId = (await cashier.post('/api/pos/cash-sessions', { registerId: reg.body[0].id, openingFloatMil: 0 }, key())).body.id;
  const area = await boss.post('/api/pos/floor/areas', { name: 'Salle' });
  tableId = (await boss.post('/api/pos/floor/tables', { areaId: area.body.id, name: 'T4', shape: 'square', capacity: 4, x: 0, y: 0, width: 80, height: 80 })).body.id;
});
after(async () => {
  await ctx.close();
});

const tableBill = async (lines: { articleId: string; quantity: number }[]) => {
  const visit = (await cashier.post('/api/pos/visits', { tableId, covers: 2 })).body.id as string;
  const placed = await cashier.post(`/api/pos/visits/${visit}/orders`, { lines }, key());
  const sale = placed.body.sales.find((s: { status: string }) => s.status === 'open');
  return { visit, saleId: sale.id as string, lines: sale.orders[0].lines as { id: string; name: string }[] };
};
const pay = (saleId: string, amountMil: number) => cashier.post(`/api/pos/sales/${saleId}/payments`, { sessionId, method: 'cash', amountMil }, key());
const visitStatus = (id: string) => (ctx.db.prepare('SELECT status FROM visits WHERE id = ?').get(id) as { status: string }).status;
const tokenOf = (url: string) => url.split('/r/')[1];

// Loaded after the test server has chosen its own database (a top-level import would open the real one).
test('names and phones are shortened on the ticket', async () => {
  const { maskPhone, shortName } = await import('../lib/receiptView.ts');
  assert.equal(shortName('Sarah Mansour'), 'Sarah M.');
  assert.equal(shortName('Walid'), 'Walid');
  assert.equal(maskPhone('98123456'), '98 123 ***');
  assert.equal(maskPhone('+216 22 345 678'), '22 345 ***');
});

test('a paid table is free again at once, and the ticket reads like a café receipt', async () => {
  const { visit, saleId } = await tableBill([{ articleId: coffee, quantity: 2 }]);
  assert.equal((await cashier.post(`/api/pos/sales/${saleId}/customer`, { customerId: yasmine, confirmedByCustomer: true })).status, 200);
  const paid = await pay(saleId, 10_000);
  assert.equal(paid.status, 201);
  assert.equal(visitStatus(visit), 'closed', 'the table is released by itself');
  const table = (await cashier.get('/api/pos/floor')).body.tables?.find?.((t: { id: string }) => t.id === tableId);
  if (table) assert.equal(table.visit ?? null, null);

  const doc = (await cashier.get(`/api/pos/sales/${saleId}/receipt-document`)).body as { lines: { t: string; text?: string; left?: string; right?: string; data?: string }[] };
  assert.equal(doc.lines[0].t, 'logo');
  const text = JSON.stringify(doc.lines);
  for (const part of ['Menzah 9, Tunis', 'Caissier :', 'Sarah M.', 'Table T4 · 2 couverts', 'Commandé :', 'Serveur', 'Client :', 'Yasmine B. · 98 123 ***', 'FIDÉLITÉ', '+7 points avec ce ticket', 'Solde : 7 points', 'Plus que 43 points pour : Café offert']) {
    assert.ok(text.includes(part), part);
  }
  assert.ok(!text.includes('98123456'), 'the full phone number is never printed');
  assert.ok(!/wi-?fi|mot de passe/i.test(text));
  const qr = doc.lines.find((l) => l.t === 'qr');
  assert.match(qr!.data!, /^https:\/\/cafenoir\.tn\/r\/[A-Za-z0-9_-]{30,}$/);

  // The ticket page: items, how it was ordered; someone else's balance is not shown.
  const view = await guest.get(`/api/client/receipts/${tokenOf(qr!.data!)}`);
  assert.equal(view.status, 200);
  assert.equal(view.body.ticketNumber, (ctx.db.prepare('SELECT ticket_number FROM pos_sales WHERE id = ?').get(saleId) as { ticket_number: string }).ticket_number);
  assert.deepEqual(view.body.channels, ['staff']);
  assert.equal(view.body.items[0].name, 'Express');
  assert.equal(view.body.totalMil, 7_000);
  assert.equal(view.body.customer, 'Yasmine B. · 98 123 ***');
  assert.equal(view.body.loyalty.kind, 'member');
  assert.equal(view.body.loyalty.earned, 7);
  assert.equal(view.body.loyalty.balance, null, 'not this device’s card');
  assert.ok(!JSON.stringify(view.body).includes('98123456'));
  assert.equal((await guest.get('/api/client/receipts/not-a-real-token-at-all-000')).status, 404);
});

test('a guest not identified at the till claims the ticket’s points once, with their phone', async () => {
  const { saleId } = await tableBill([{ articleId: coffee, quantity: 4 }]);
  await pay(saleId, 14_000);
  const doc = (await cashier.get(`/api/pos/sales/${saleId}/receipt-document`)).body as { lines: { t: string; text?: string; data?: string }[] };
  const text = JSON.stringify(doc.lines);
  assert.ok(text.includes('Gagnez 14 points avec ce ticket'));
  assert.match(text, /Scannez le QR code avant le \d{2}\/\d{2}\/\d{4}/);
  const token = tokenOf(doc.lines.find((l) => l.t === 'qr')!.data!);

  const view = await guest.get(`/api/client/receipts/${token}`);
  assert.equal(view.body.loyalty.kind, 'claim');
  assert.equal(view.body.loyalty.points, 14);
  assert.equal((await guest.post(`/api/client/receipts/${token}/claim`, {})).status, 400, 'a phone number is needed');
  assert.equal((await guest.post(`/api/client/receipts/${token}/claim`, { phone: '123' })).status, 400);
  const claimed = await guest.post(`/api/client/receipts/${token}/claim`, { phone: '22 345 678', firstName: 'Amel' });
  assert.equal(claimed.status, 201);
  assert.equal(claimed.body.loyalty.kind, 'member');
  assert.equal(claimed.body.loyalty.balance, 14, 'this device now holds the card');
  const customerId = (ctx.db.prepare('SELECT customer_id FROM pos_sales WHERE id = ?').get(saleId) as { customer_id: string }).customer_id;
  assert.ok(customerId);
  assert.equal((ctx.db.prepare("SELECT COALESCE(SUM(points), 0) AS p FROM loyalty_ledger WHERE customer_id = ? AND type = 'earn'").get(customerId) as { p: number }).p, 14);

  // Twice, or by someone else: refused, and nothing more is credited.
  const again = await new ApiClient(ctx.baseUrl).post(`/api/client/receipts/${token}/claim`, { phone: '55 111 222' });
  assert.equal(again.status, 409);
  assert.equal((ctx.db.prepare("SELECT COUNT(*) AS n FROM loyalty_ledger WHERE sale_id = ? AND type = 'earn'").get(saleId) as { n: number }).n, 1);
});

test('after the delay, the points of a ticket can no longer be claimed', async () => {
  const { saleId } = await tableBill([{ articleId: coffee, quantity: 1 }]);
  await pay(saleId, 3_500);
  const token = tokenOf(((await cashier.get(`/api/pos/sales/${saleId}/receipt-document`)).body.lines as { t: string; data?: string }[]).find((l) => l.t === 'qr')!.data!);
  ctx.db.prepare('UPDATE pos_sales SET completed_at = ? WHERE id = ?').run(new Date(Date.now() - 8 * 86_400_000).toISOString(), saleId);
  assert.equal((await guest.get(`/api/client/receipts/${token}`)).body.loyalty, null);
  assert.equal((await guest.post(`/api/client/receipts/${token}/claim`, { phone: '22 345 678' })).status, 409);
});

test('a paid table is free even while a dish is still being prepared; the kitchen keeps the dish', async () => {
  const { visit, saleId, lines } = await tableBill([{ articleId: cake, quantity: 1 }]);
  await pay(saleId, 9_000);
  assert.equal(visitStatus(visit), 'closed');
  const cakeLine = lines.find((l) => l.name === 'Cheesecake')!.id;
  assert.equal((ctx.db.prepare('SELECT prep_status FROM pos_order_lines WHERE id = ?').get(cakeLine) as { prep_status: string }).prep_status, 'to_prepare');
  const board = (await boss.get('/api/pos/prep/kitchen')).body;
  const text = JSON.stringify(board);
  if (board?.tickets) assert.ok(text.includes('Cheesecake') && text.includes('T4'), 'the kitchen still sees the dish for T4');
  // The next guests can sit at once.
  assert.equal((await cashier.post('/api/pos/visits', { tableId, covers: 3 })).status, 201);
  const next = ctx.db.prepare("SELECT id FROM visits WHERE table_id = ? AND status = 'open'").get(tableId) as { id: string };
  assert.equal((await cashier.post(`/api/pos/visits/${next.id}/close`, {})).status, 200);
});

test('with the setting off, the table stays open until released by hand', async () => {
  const settings = (await boss.get('/api/pos/settings')).body;
  await boss.put('/api/pos/settings', { ...settings, releaseTableAfterPayment: false });
  const { visit, saleId } = await tableBill([{ articleId: coffee, quantity: 1 }]);
  await pay(saleId, 3_500);
  assert.equal(visitStatus(visit), 'open');
  assert.equal((await cashier.post(`/api/pos/visits/${visit}/close`, {})).status, 200);
  assert.equal(visitStatus(visit), 'closed');
  await boss.put('/api/pos/settings', { ...settings, releaseTableAfterPayment: true });
});
