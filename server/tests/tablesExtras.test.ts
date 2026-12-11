import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { key, startTestServer, type ApiClient, type TestContext } from './helpers.ts';

// Séparer une partie d'une ligne, relève des tables, alerte de table ouverte trop longtemps.

let ctx: TestContext;
let boss: ApiClient;
let amine: ApiClient;
let sami: ApiClient;
let amineId = '';
let samiId = '';
let tables: string[] = [];
let coffeeId = '';

const WAITER = ['floor:view', 'orders:take', 'visits:manage', 'actions:view', 'tables:transfer', 'tables:handover', 'prep:update'];

before(async () => {
  ctx = await startTestServer();
  boss = await ctx.createUser('Patron', 'super-admin');
  amine = await ctx.createUser('Amine', WAITER);
  sami = await ctx.createUser('Sami', WAITER);
  amineId = (await amine.get('/api/auth/me')).body.user.id;
  samiId = (await sami.get('/api/auth/me')).body.user.id;
  coffeeId = randomUUID();
  ctx.db.prepare("INSERT INTO catalog_articles (id, name, category, price, created_at) VALUES (?, 'Express', 'Café', 2.5, '2026-01-01')").run(coffeeId);
  const area = await boss.post('/api/pos/floor/areas', { name: 'Salle' });
  for (const name of ['T1', 'T2', 'T3']) {
    tables.push((await boss.post('/api/pos/floor/tables', { areaId: area.body.id, name, shape: 'round', capacity: 4, x: 0, y: 0, width: 80, height: 80 })).body.id);
  }
  const section = await boss.post('/api/pos/floor/sections', { name: 'Terrasse', color: '#10b981', tableIds: tables });
  await boss.post(`/api/pos/floor/sections/${section.body.id}/assign`, { waiterId: amineId });
});
after(async () => {
  await ctx.close();
});

test('2 express on a table: 1 stays, 1 moves to a free table with its own bill', async () => {
  const visit = (await amine.post('/api/pos/visits', { tableId: tables[0], covers: 2 })).body.id;
  await amine.post(`/api/pos/visits/${visit}/orders`, { lines: [{ articleId: coffeeId, quantity: 2 }] }, key());
  const before = (await amine.get(`/api/pos/visits/${visit}`)).body;
  const line = before.sales[0].orders[0].lines[0];
  assert.equal(line.quantity, 2);
  assert.equal((await amine.post(`/api/pos/visits/${visit}/fork`, { toTableId: tables[1], items: [{ lineId: line.id, quantity: 2 }] })).status, 400, 'everything = transfer');
  assert.equal((await amine.post(`/api/pos/visits/${visit}/fork`, { toTableId: tables[1], items: [{ lineId: line.id, quantity: 3 }] })).status, 400);

  const forked = await amine.post(`/api/pos/visits/${visit}/fork`, { toTableId: tables[1], items: [{ lineId: line.id, quantity: 1 }] });
  assert.equal(forked.status, 201);
  const moved = forked.body.sales[0].orders.flatMap((o: { lines: { quantity: number; totalMil: number }[] }) => o.lines);
  assert.equal(moved.length, 1);
  assert.equal(moved[0].quantity, 1);
  assert.equal(forked.body.sales[0].totalMil, 2_500);
  const stayed = (await amine.get(`/api/pos/visits/${visit}`)).body.sales[0];
  assert.equal(stayed.totalMil, 2_500);
  assert.equal(stayed.orders[0].lines[0].quantity, 1);
});

test('handover: the waiter gives all his tables; the colleague serves them, the giver no longer can', async () => {
  const offer = await amine.get('/api/pos/floor/handover');
  assert.equal(offer.body.tables.length, 3);
  assert.equal((await amine.post('/api/pos/floor/handover', { toWaiterId: amineId, tableIds: tables })).status, 400);
  assert.equal((await sami.post('/api/pos/floor/handover', { toWaiterId: samiId, tableIds: tables, fromWaiterId: amineId })).status, 403, 'only a manager hands over someone else’s tables');
  const done = await amine.post('/api/pos/floor/handover', { toWaiterId: samiId, tableIds: tables });
  assert.equal(done.status, 200);
  assert.equal(done.body.to, 'Sami');
  assert.deepEqual(done.body.sections, ['Terrasse']);
  assert.equal(done.body.occupied, 2);

  const floorSami = await sami.get('/api/pos/floor');
  assert.ok(floorSami.body.tables.filter((t: { accessible: boolean }) => t.accessible).length === 3);
  const floorAmine = await amine.get('/api/pos/floor');
  assert.ok(floorAmine.body.tables.every((t: { accessible: boolean }) => !t.accessible));
  const log = ctx.db.prepare("SELECT description FROM activity_log WHERE action = 'Relève' ORDER BY timestamp DESC").get() as { description: string };
  assert.match(log.description, /Amine → Sami/);
});

test('handover of a single occupied table, without the whole section', async () => {
  // Sami gives T1 only back to Amine: the section stays with Sami, T1 follows Amine until released.
  const done = await sami.post('/api/pos/floor/handover', { toWaiterId: amineId, tableIds: [tables[0]] });
  assert.equal(done.status, 200);
  assert.deepEqual(done.body.sections, []);
  const floorAmine = await amine.get('/api/pos/floor');
  assert.deepEqual(floorAmine.body.tables.filter((t: { accessible: boolean }) => t.accessible).map((t: { name: string }) => t.name), ['T1']);
  const floorSami = await sami.get('/api/pos/floor');
  assert.equal(floorSami.body.tables.find((t: { name: string }) => t.name === 'T1').accessible, false);
});

test('a table without a new order for longer than the rule is flagged on the plan and in the actions; the Gérant changes the delay', async () => {
  const visit = ctx.db.prepare("SELECT id FROM visits WHERE table_id = ? AND status = 'open'").get(tables[1]) as { id: string };
  const old = new Date(Date.now() - 5 * 3600_000).toISOString();
  ctx.db.prepare('UPDATE visits SET opened_at = ? WHERE id = ?').run(old, visit.id);
  // Open for 5 h but its last order is recent: still busy, not flagged.
  const recent = ctx.db.prepare('SELECT COUNT(*) AS n FROM pos_orders WHERE visit_id = ?').get(visit.id) as { n: number };
  if (recent.n > 0) {
    assert.equal((await boss.get('/api/pos/floor')).body.tables.find((t: { id: string }) => t.id === tables[1]).longOpen, false);
    ctx.db.prepare('UPDATE pos_orders SET created_at = ? WHERE visit_id = ?').run(old, visit.id);
  }
  const floor = await boss.get('/api/pos/floor');
  assert.equal(floor.body.tables.find((t: { id: string }) => t.id === tables[1]).longOpen, true);
  const actions = await boss.get('/api/pos/actions');
  assert.ok(actions.body.some((a: { kind: string; refId: string }) => a.kind === 'long_table' && a.refId === visit.id));
  const gerant = await ctx.createUser('Gérant', ['rules:service']);
  assert.equal((await gerant.put('/api/pos/rules/table_open_alert_hours', { value: 6, reason: 'soirée match' })).status, 200);
  const after = await boss.get('/api/pos/floor');
  assert.equal(after.body.tables.find((t: { id: string }) => t.id === tables[1]).longOpen, false);
});
