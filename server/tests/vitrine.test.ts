import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ApiClient, key, startTestServer, type TestContext } from './helpers.ts';
import { tunisClock } from '../../src/data/pricing.ts';

// QR stickers printed once, ordering only from the café (100 m), booking on the plan, history by
// phone, accounts retired, customer API reachable only through the public site.

const CAFE = { lat: 36.8465365, lng: 10.1536695, accuracy: 10 };
const HOME = { lat: 36.8065, lng: 10.1815, accuracy: 10 }; // ~5 km away

let ctx: TestContext;
let boss: ApiClient;
let tableId = '';
let otherTableId = '';
let articleId = '';

before(async () => {
  ctx = await startTestServer();
  boss = await ctx.createUser('Patron', 'super-admin');
  const area = await boss.post('/api/pos/floor/areas', { name: 'Salle' });
  tableId = (await boss.post('/api/pos/floor/tables', { areaId: area.body.id, name: 'T1', shape: 'square', capacity: 4, x: 50, y: 50, width: 80, height: 80, rotation: 0 })).body.id;
  otherTableId = (await boss.post('/api/pos/floor/tables', { areaId: area.body.id, name: 'T2', shape: 'round', capacity: 2, x: 250, y: 50, width: 70, height: 70, rotation: 0 })).body.id;
  articleId = randomUUID();
  ctx.db.prepare("INSERT INTO catalog_articles (id, name, category, price, created_at) VALUES (?, 'Express', 'Café', 2.5, '2026-01-01')").run(articleId);
});
after(async () => {
  await ctx.close();
});

const slotOf = (id: string) => (ctx.db.prepare('SELECT code FROM qr_slots WHERE table_id = ?').get(id) as { code: string }).code;

test('a sticker is printed once: reassigned or switched off from the back office', async () => {
  const code = slotOf(tableId);
  const phone = new ApiClient(ctx.baseUrl);
  assert.equal((await phone.get(`/api/client/tables/${code}`)).body.table.name, 'T1');
  assert.equal((await boss.patch(`/api/pos/floor/qr-slots/${code}`, { tableId: otherTableId })).status, 200);
  assert.equal((await phone.get(`/api/client/tables/${code}`)).body.table.name, 'T2', 'same sticker, new table');
  await boss.patch(`/api/pos/floor/qr-slots/${code}`, { tableId });
  const spare = await boss.post('/api/pos/floor/qr-slots', { count: 2 });
  assert.equal(spare.body.length, 2);
  assert.equal((await phone.get(`/api/client/tables/${spare.body[0].code}`)).status, 409, 'a spare sticker opens no table yet');
  await boss.patch(`/api/pos/floor/qr-slots/${spare.body[1].code}`, { status: 'disabled' });
  assert.equal((await phone.get(`/api/client/tables/${spare.body[1].code}`)).status, 410);
  const legacy = (ctx.db.prepare('SELECT qr_token FROM dining_tables WHERE id = ?').get(tableId) as { qr_token: string }).qr_token;
  assert.equal((await phone.get(`/api/client/tables/${legacy}`)).body.table.name, 'T1', 'old printed codes still open their table');
});

test('ordering only from the café: 100 m, the table opens by itself', async () => {
  const code = slotOf(tableId);
  const far = new ApiClient(ctx.baseUrl);
  assert.equal((await far.post(`/api/client/tables/${code}/join`, { location: HOME })).status, 403);
  const near = new ApiClient(ctx.baseUrl);
  const joined = await near.post(`/api/client/tables/${code}/join`, { location: CAFE });
  assert.equal(joined.status, 200);
  assert.ok(ctx.db.prepare("SELECT 1 FROM visits WHERE table_id = ? AND status = 'open'").get(tableId), 'the visit opened from the café');
  const lines = [{ articleId, quantity: 1 }];
  assert.equal((await near.post(`/api/client/tables/${code}/orders`, { lines }, key())).status, 428, 'no position, no order');
  assert.equal((await near.post(`/api/client/tables/${code}/orders`, { lines, location: HOME }, key())).status, 403);
  assert.equal((await near.post(`/api/client/tables/${code}/orders`, { lines, location: CAFE }, key())).status, 201);
});

test('booking on the plan: future only, table chosen, always confirmed by the team', async () => {
  const phone = new ApiClient(ctx.baseUrl);
  const tomorrow = tunisClock(new Date(Date.now() + 86_400_000)).date;
  const plan = await phone.get(`/api/client/reservations/plan?date=${tomorrow}&time=12:00&people=3`);
  assert.equal(plan.status, 200);
  const t1 = plan.body.tables.find((t: { id: string }) => t.id === tableId);
  const t2 = plan.body.tables.find((t: { id: string }) => t.id === otherTableId);
  assert.equal(t1.status, 'free');
  assert.equal(t2.status, 'size', 'too small for 3');
  assert.equal((await phone.get('/api/client/reservations/plan?date=2020-01-01&time=12:00&people=2')).status, 400, 'no past dates');
  const booked = await phone.post('/api/client/reservations', { name: 'Amel', phone: '22 333 444', date: tomorrow, time: '12:00', people: 3, tableId });
  assert.equal(booked.status, 201);
  assert.equal(booked.body.status, 'pending');
  const again = await phone.get(`/api/client/reservations/plan?date=${tomorrow}&time=12:30&people=3`);
  assert.equal(again.body.tables.find((t: { id: string }) => t.id === tableId).status, 'taken', 'a requested table is held');
  // The team sees the chosen table, and confirming keeps it.
  const actions = (await boss.get('/api/pos/actions')).body as { refId: string; detail: string; tableName: string | null }[];
  const item = actions.find((x) => x.refId === booked.body.id)!;
  assert.match(item.detail, /table choisie sur le plan : T1/);
  const staffView = (await boss.get(`/api/pos/reservations?from=${tomorrow}&to=${tomorrow}`)).body as { id: string; requestedTableName: string }[];
  assert.equal(staffView.find((r) => r.id === booked.body.id)!.requestedTableName, 'T1');
  const confirmed = await boss.post(`/api/pos/reservations/${booked.body.id}/status`, { status: 'confirmed' });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.tableId, tableId, 'confirmed on the table the guest picked');
});

test('loyalty and history by phone, without an account; accounts are retired', async () => {
  const phone = new ApiClient(ctx.baseUrl);
  assert.equal((await phone.get('/api/client/loyalty/history')).body.known, false);
  await phone.post('/api/client/loyalty/card', { phone: '98 765 432', firstName: 'Sami' });
  const history = (await phone.get('/api/client/loyalty/history')).body;
  assert.equal(history.known, true);
  assert.ok(Array.isArray(history.purchases));
  process.env.CLIENT_ACCOUNTS = '0';
  try {
    assert.equal((await phone.post('/api/client/account/register', { firstName: 'A', lastName: 'B', email: 'a@b.tn', password: 'motdepasse123' })).status, 410);
  } finally {
    process.env.CLIENT_ACCOUNTS = '1';
  }
});

test('the customer API answers only through the public site', async () => {
  process.env.VITRINE_PROXY_KEY = 'secret-de-test';
  try {
    const direct = new ApiClient(ctx.baseUrl);
    assert.equal((await direct.get('/api/client/menu')).status, 404);
    assert.equal((await direct.get('/api/public/site-info')).status, 404);
    const viaSite = await fetch(`${ctx.baseUrl}/api/client/menu`, { headers: { 'x-vitrine-key': 'secret-de-test' } });
    assert.equal(viaSite.status, 200);
    assert.equal((await direct.get('/api/client/ready-board')).status, 200, 'the café screens keep working');
    const picture = await (await fetch(`${ctx.baseUrl}/api/client/images/no-such-article`)).json() as { error?: { message?: string } };
    assert.notEqual(picture.error?.message, 'Not found', 'the register can load product pictures');
  } finally {
    delete process.env.VITRINE_PROXY_KEY;
  }
});

test('live floor plan: each table event is signalled, with since when it waits', async () => {
  const { onPosEvent } = await import('../lib/events.ts');
  const seen: { tableId?: string; signal?: string }[] = [];
  const stop = onPosEvent((e) => e.type === 'table.signal' && seen.push({ tableId: e.tableId, signal: e.signal }));
  const code = slotOf(tableId);
  const phone = new ApiClient(ctx.baseUrl);
  await phone.post(`/api/client/tables/${code}/join`, { location: CAFE });
  await phone.post(`/api/client/tables/${code}/orders`, { lines: [{ articleId, quantity: 1 }], location: CAFE }, key());
  await phone.post(`/api/client/tables/${code}/requests`, { type: 'call_waiter', reason: 'water' });
  await new Promise((r) => setTimeout(r, 20));
  stop();
  assert.ok(seen.some((x) => x.tableId === tableId && x.signal === 'qr_order'));
  assert.ok(seen.some((x) => x.tableId === tableId && x.signal === 'call'));
  const live = (await boss.get('/api/pos/floor')).body.tables.find((t: { id: string }) => t.id === tableId);
  assert.ok(live.pendingSince, 'since when the QR order waits');
  assert.ok(live.callSince);
  assert.equal(live.callReason, 'Eau');
});
