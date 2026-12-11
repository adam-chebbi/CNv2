import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { key, startTestServer, type ApiClient, type TestContext } from './helpers.ts';

// Caisse and waiter on the same screen: who may change the menu, who hears which alert, and when
// the kitchen and bar alarms start.

let ctx: TestContext;
let boss: ApiClient;
let cashier: ApiClient;
let waiterA: ApiClient;
let waiterB: ApiClient;
let cook: ApiClient;
let dish = '';
let plain = '';
const tables: Record<string, string> = {};

const WAITER = ['floor:view', 'orders:take', 'visits:manage', 'actions:view', 'cancel:request', 'products:view', 'prep:update'];

before(async () => {
  ctx = await startTestServer();
  boss = await ctx.createUser('Direction', 'super-admin');
  cashier = await ctx.createUser('Caissière', ['pos:sell', 'pos:collect', 'pos:history', 'tables:all', 'floor:view', 'orders:take', 'visits:manage', 'actions:view', 'products:view']);
  waiterA = await ctx.createUser('Amine', WAITER);
  waiterB = await ctx.createUser('Sami', WAITER);
  cook = await ctx.createUser('Cuisine', ['prep:kitchen', 'prep:update']);
  dish = randomUUID();
  plain = randomUUID();
  ctx.db
    .prepare("INSERT INTO catalog_articles (id, name, category, price, prep_destination, prep_target_minutes, created_at) VALUES (?, 'Cheesecake', 'Desserts', 9, 'kitchen', 8, '2026-01-01')")
    .run(dish);
  ctx.db.prepare("INSERT INTO catalog_articles (id, name, category, price, prep_destination, created_at) VALUES (?, 'Omelette', 'Plats', 7, 'kitchen', '2026-01-01')").run(plain);
  const area = await boss.post('/api/pos/floor/areas', { name: 'Salle' });
  for (const [i, name] of ['T1', 'T2', 'T3'].entries()) {
    tables[name] = (await boss.post('/api/pos/floor/tables', { areaId: area.body.id, name, shape: 'square', capacity: 4, x: i * 120, y: 0, width: 80, height: 80 })).body.id;
  }
  const waiters = (await boss.get('/api/pos/floor/waiters')).body as { id: string; name: string }[];
  for (const [section, table, name] of [['Carré A', 'T1', 'Amine'], ['Carré B', 'T2', 'Sami']]) {
    const s = await boss.post('/api/pos/floor/sections', { name: section, tableIds: [tables[table]] });
    await boss.post(`/api/pos/floor/sections/${s.body.id}/assign`, { waiterId: waiters.find((w) => w.name === name)!.id });
  }
});
after(async () => {
  await ctx.close();
});

const order = async (who: ApiClient, table: string, articleId: string) => {
  // The table's open visit, or a new one.
  const open = ctx.db.prepare("SELECT id FROM visits WHERE table_id = ? AND status = 'open'").get(tables[table]) as { id: string } | undefined;
  const visitId = open?.id ?? (await who.post('/api/pos/visits', { tableId: tables[table], covers: 2 })).body.id;
  const sent = await who.post(`/api/pos/visits/${visitId}/orders`, { lines: [{ articleId, quantity: 1 }] }, key());
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const line = ctx.db.prepare('SELECT l.id FROM pos_order_lines l JOIN pos_orders o ON o.id = l.order_id WHERE o.visit_id = ? ORDER BY o.created_at DESC, l.position DESC').get(visitId) as { id: string };
  return { visitId: visitId as string, lineId: line.id };
};
type Note = { id: string; kind: string; tableName: string | null; sound: boolean };
const notes = async (who: ApiClient): Promise<Note[]> => (await who.get('/api/pos/my-notifications')).body.items;

test('the waiter cannot change the menu, on screen or through the API', async () => {
  assert.equal((await waiterA.get('/api/pos/catalog')).status, 200, 'reads the menu to take orders');
  assert.equal((await waiterA.patch(`/api/pos/catalog/articles/${dish}`, { availability: 'unavailable' })).status, 403, 'no out-of-stock switch');
  assert.equal((await waiterA.patch(`/api/pos/catalog/articles/${dish}`, { prepTargetMinutes: 3 })).status, 403);
  assert.equal((await waiterA.put('/api/pos/catalog/incompatibilities', { pairs: [] })).status, 403);
  assert.equal((await waiterA.post('/api/product-categories', { name: 'Nouvelle' })).status, 403, 'no product management');

  // The till may mark a product out of stock during service, but not hide it or change its prep time.
  assert.equal((await cashier.patch(`/api/pos/catalog/articles/${plain}`, { availability: 'unavailable' })).status, 200);
  assert.equal((await cashier.patch(`/api/pos/catalog/articles/${plain}`, { availability: 'hidden' })).status, 403);
  assert.equal((await cashier.patch(`/api/pos/catalog/articles/${plain}`, { prepTargetMinutes: 4 })).status, 403);
  assert.equal((await cashier.patch(`/api/pos/catalog/articles/${plain}`, { availability: 'available' })).status, 200);
  // The direction sets the expected preparation time.
  assert.equal((await boss.patch(`/api/pos/catalog/articles/${plain}`, { prepTargetMinutes: 12 })).status, 200);
  assert.equal((await boss.patch(`/api/pos/catalog/articles/${plain}`, { prepTargetMinutes: null })).status, 200);
});

test('a dish ready rings for the waiter of the table only; the till rings for tables nobody serves', async () => {
  const t1 = await order(waiterA, 'T1', dish);
  const t3 = await order(cashier, 'T3', plain);
  for (const l of [t1.lineId, t3.lineId]) {
    assert.equal((await cook.post(`/api/pos/prep/lines/${l}/status`, { status: 'in_progress' })).status, 200);
    assert.equal((await cook.post(`/api/pos/prep/lines/${l}/status`, { status: 'ready' })).status, 200);
  }

  const a = (await notes(waiterA)).filter((n) => n.kind === 'ready');
  assert.deepEqual(a.map((n) => [n.tableName, n.sound]), [['T1', true]], 'his table, with sound');
  assert.equal((await notes(waiterB)).filter((n) => n.kind === 'ready').length, 0, 'not the other carré');

  const till = (await notes(cashier)).filter((n) => n.kind === 'ready');
  assert.equal(till.find((n) => n.tableName === 'T1')?.sound, false, 'T1 has its waiter: shown, silent');
  assert.equal(till.find((n) => n.tableName === 'T3')?.sound, true, 'T3 has no waiter: the till rings');

  // Served: the reminder stops by itself.
  assert.equal((await waiterA.post(`/api/pos/prep/lines/${t1.lineId}/status`, { status: 'served' })).status, 200);
  assert.equal((await notes(waiterA)).filter((n) => n.kind === 'ready').length, 0);
});

test('a table without a new order for hours rings at the till, not for the waiter', async () => {
  const t2 = await order(waiterB, 'T2', plain);
  const old = new Date(Date.now() - 5 * 3600_000).toISOString();
  ctx.db.prepare('UPDATE visits SET opened_at = ? WHERE id = ?').run(old, t2.visitId);
  ctx.db.prepare('UPDATE pos_orders SET created_at = ? WHERE visit_id = ?').run(old, t2.visitId);

  const idle = (await notes(cashier)).filter((n) => n.kind === 'idle_table');
  assert.deepEqual(idle.map((n) => [n.tableName, n.sound]), [['T2', true]]);
  assert.equal((await notes(waiterB)).filter((n) => n.kind === 'idle_table').length, 0);
  const actions = (await boss.get('/api/pos/actions')).body as { kind: string; tableName: string }[];
  assert.ok(actions.some((x) => x.kind === 'long_table' && x.tableName === 'T2'), 'also in Actions à traiter');

  // Open for 5 h but ordering again: not idle any more.
  assert.equal((await waiterB.post(`/api/pos/visits/${t2.visitId}/orders`, { lines: [{ articleId: plain, quantity: 1 }] }, key())).status, 201);
  assert.equal((await notes(cashier)).filter((n) => n.kind === 'idle_table').length, 0);
});

test('kitchen alarms: 5 min to start, the expected time to cook, 5 min to serve', async () => {
  const { prepAlertOf } = await import('../../src/data/prepAlerts.ts');
  const rules = { waitMinutes: 5, readyMinutes: 5, stationDefaultMinutes: 20 };
  const since = '2026-06-01T12:00:00.000Z';
  assert.deepEqual(prepAlertOf({ status: 'to_prepare', since, targetMinutes: 8 }, rules), { alertAt: '2026-06-01T12:05:00.000Z', expectedMinutes: 8, reason: 'waiting' });
  assert.equal(prepAlertOf({ status: 'in_progress', since, targetMinutes: 8 }, rules).alertAt, '2026-06-01T12:08:00.000Z');
  assert.equal(prepAlertOf({ status: 'in_progress', since, targetMinutes: null }, rules).alertAt, '2026-06-01T12:20:00.000Z', 'station default');
  assert.equal(prepAlertOf({ status: 'ready', since, targetMinutes: 8 }, rules).reason, 'not_served');

  // On the board: each line carries since when it is in its state and when its alarm starts.
  const t = await order(waiterA, 'T1', dish);
  type Line = { id: string; status: string; statusSince: string; alertAt: string; expectedMinutes: number; alertReason: string };
  const line = async (): Promise<Line> => ((await cook.get('/api/pos/prep/kitchen')).body.tickets as { lines: Line[] }[]).flatMap((x) => x.lines).find((l) => l.id === t.lineId)!;
  const waiting = await line();
  assert.equal(Date.parse(waiting.alertAt) - Date.parse(waiting.statusSince), 5 * 60_000);
  assert.equal(waiting.expectedMinutes, 8);
  assert.equal(waiting.alertReason, 'waiting');

  await cook.post(`/api/pos/prep/lines/${t.lineId}/status`, { status: 'in_progress' });
  const cooking = await line();
  assert.equal(cooking.alertReason, 'slow');
  assert.equal(Date.parse(cooking.alertAt) - Date.parse(cooking.statusSince), 8 * 60_000, 'the product’s own time');

  // Sent back to « À préparer »: the 5 minutes count again from now.
  await cook.post(`/api/pos/prep/lines/${t.lineId}/status`, { status: 'to_prepare' });
  const back = await line();
  assert.ok(Date.now() - Date.parse(back.statusSince) < 60_000);

  // The rules can be changed (Préparation): 3 min before the « À préparer » alarm.
  assert.equal((await boss.put('/api/pos/rules/prep_wait_alert_minutes', { value: 3, reason: 'Service du soir plus rapide' })).status, 200);
  const after = await line();
  assert.equal(Date.parse(after.alertAt) - Date.parse(after.statusSince), 3 * 60_000);
});
