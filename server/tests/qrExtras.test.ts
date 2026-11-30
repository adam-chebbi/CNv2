import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ApiClient, key, startTestServer, type TestContext } from './helpers.ts';

// Appel serveur avec motif, fidélité sans compte (numéro de téléphone).

let ctx: TestContext;
let boss: ApiClient;
let waiter: ApiClient;
let phone: ApiClient;
let qrToken = '';
let tableId = '';
let visitId = '';
let coffeeId = '';
let sessionId = '';

before(async () => {
  ctx = await startTestServer();
  boss = await ctx.createUser('Patron', 'super-admin');
  waiter = await ctx.createUser('Amine', ['floor:view', 'orders:take', 'orders:validate', 'visits:manage', 'actions:view', 'tables:all']);
  phone = new ApiClient(ctx.baseUrl);
  coffeeId = randomUUID();
  ctx.db.prepare("INSERT INTO catalog_articles (id, name, category, price, created_at) VALUES (?, 'Express', 'Café', 2.5, '2026-01-01')").run(coffeeId);
  const area = await boss.post('/api/pos/floor/areas', { name: 'Terrasse' });
  const table = await boss.post('/api/pos/floor/tables', { areaId: area.body.id, name: 'T5', shape: 'round', capacity: 4, x: 0, y: 0, width: 80, height: 80 });
  qrToken = table.body.qrToken;
  tableId = table.body.id;
  await boss.put('/api/pos/loyalty/settings', { enabled: true, pointsPerDt: 1, validityDays: 0, excludedCategories: [], excludedArticleIds: [] });
  const registers = await boss.get('/api/pos/registers');
  sessionId = (await boss.post('/api/pos/cash-sessions', { registerId: registers.body[0].id, openingFloatMil: 0 }, key())).body.id;
});
after(async () => {
  await ctx.close();
});

test('calling without the code carries the reason; with the code, reasons add up and ring again', async () => {
  assert.equal((await phone.post(`/api/client/tables/${qrToken}/call`, { reason: 'nope' })).status, 400);
  assert.equal((await phone.post(`/api/client/tables/${qrToken}/call`, { reason: 'water' })).status, 201);
  const before = await waiter.get('/api/pos/my-notifications');
  assert.match(before.body.items.find((i: { kind: string }) => i.kind === 'call_waiter').text, /Eau/);

  const visit = await waiter.post('/api/pos/visits', { tableId, covers: 2 });
  visitId = visit.body.id;
  await phone.post(`/api/client/tables/${qrToken}/join`, { code: visit.body.joinCode });
  await phone.post(`/api/client/tables/${qrToken}/requests`, { type: 'call_waiter', reason: 'sugar' });
  const first = (await waiter.get('/api/pos/my-notifications')).body.items.find((i: { id: string }) => i.id.startsWith('sr:'));
  await phone.post(`/api/client/tables/${qrToken}/requests`, { type: 'call_waiter', reason: 'napkins' });
  const second = (await waiter.get('/api/pos/my-notifications')).body.items.find((i: { id: string }) => i.id.startsWith('sr:'));
  assert.notEqual(first.id, second.id, 'a new press is a new notification (the sound plays again)');
  assert.match(second.text, /Sucre, Serviettes/);
  const actions = await waiter.get('/api/pos/actions');
  assert.ok(actions.body.some((a: { kind: string; detail?: string }) => a.kind === 'call_waiter' && /Sucre, Serviettes/.test(a.detail ?? '')));

  await phone.post(`/api/client/tables/${qrToken}/requests`, { type: 'bill', reason: 'bill_card' });
  const bill = (await waiter.get('/api/pos/actions')).body.find((a: { kind: string }) => a.kind === 'bill');
  assert.match(bill.detail, /carte/);
});

test('loyalty without an account: a phone number earns the points of the table, recognised next time', async () => {
  assert.equal((await phone.get('/api/client/loyalty/card')).body.points, null);
  assert.equal((await phone.post('/api/client/loyalty/card', { phone: '12' })).status, 400);
  assert.equal((await phone.post('/api/client/loyalty/card', { phone: '1234 5678' })).status, 400, 'not a Tunisian number');
  const joined = await phone.post('/api/client/loyalty/card', { phone: '+216 98 123 456', firstName: 'Hela', qrToken });
  assert.equal(joined.status, 201);
  assert.equal(joined.body.points, 0);
  assert.equal(joined.body.phone, '98 ••• 456');

  // The phone orders, the team validates and the table pays: 4 express = 10 DT = 10 points.
  const order = await phone.post(`/api/client/tables/${qrToken}/orders`, { lines: [{ articleId: coffeeId, quantity: 4 }], location: { lat: 36.8465365, lng: 10.1536695 } }, key());
  assert.equal(order.status, 201);
  await waiter.post(`/api/pos/orders/${order.body.id}/accept`);
  const sale = (await waiter.get(`/api/pos/visits/${visitId}`)).body.sales[0];
  assert.ok(sale.customerId, 'the bill knows the guest');
  await boss.post(`/api/pos/sales/${sale.id}/payments`, { sessionId, method: 'cash', amountMil: 10_000 }, key());
  assert.equal((await phone.get('/api/client/loyalty/card')).body.points, 10);

  // At the till the guest is found by phone.
  const found = await boss.get('/api/pos/customers?q=98123456');
  assert.ok(found.body.some((c: { firstName: string }) => c.firstName === 'Hela'));

  // Creating an account later with the same phone keeps the points.
  const fresh = new ApiClient(ctx.baseUrl);
  const reg = await fresh.post('/api/client/account/register', { firstName: 'Hela', lastName: 'B.', email: 'hela@example.tn', password: 'motdepasse1', phone: '98 123 456', marketingConsent: false });
  assert.equal(reg.status, 201);
  const me = await fresh.get('/api/client/account/me');
  assert.equal(me.body.loyalty.available, 10);

  // "Ce n'est pas mon numéro": the phone forgets it.
  assert.equal((await phone.delete('/api/client/loyalty/card')).status, 204);
  assert.equal((await phone.get('/api/client/loyalty/card')).body.points, null);
});
