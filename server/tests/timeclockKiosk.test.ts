import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ApiClient, startTestServer, type TestContext } from './helpers.ts';
import { tunisClock } from '../../src/data/pricing.ts';

// Pointage from the login page: CIN + personal code (no list of names), only inside the café's
// radius; the presence, the planning and the Direction's alerts follow.

let ctx: TestContext;
let boss: ApiClient;
let waiter: ApiClient;
let kiosk: ApiClient;
const CAFE = { lat: 36.8465365, lng: 10.1536695 };
const INSIDE = { lat: 36.8468, lng: 10.1538, accuracy: 15 }; // about 30 m away
const FAR = { lat: 36.8065, lng: 10.1815, accuracy: 10 }; // Tunis centre, several km away
let leilaId = '';
let noPinId = '';
const LEILA_CIN = '19876543';
const NOUR_CIN = '17654321';

const addEmployee = (first: string, last: string, cin: string): string => {
  const id = randomUUID();
  ctx.db
    .prepare(
      "INSERT INTO employees (id, first_name, last_name, phone, poste, entry_date, status, salary, cin_number, cin_issue_date, created_at) VALUES (?, ?, ?, '20000000', 'Serveuse', '2026-01-01', 'Actif', 900, ?, '2020-01-01', ?)"
    )
    .run(id, first, last, cin, new Date().toISOString());
  return id;
};

before(async () => {
  ctx = await startTestServer();
  boss = await ctx.createUser('Direction', 'super-admin');
  waiter = await ctx.createUser('Walid', ['timeclock:self', 'floor:view', 'actions:view']);
  kiosk = new ApiClient(ctx.baseUrl); // the login page: no session
  ctx.db.prepare("INSERT OR REPLACE INTO pos_settings (key, value, updated_at, updated_by) VALUES ('cafe_latitude', ?, ?, 'test'), ('cafe_longitude', ?, ?, 'test')").run(
    String(CAFE.lat), new Date().toISOString(), String(CAFE.lng), new Date().toISOString()
  );
  leilaId = addEmployee('Leila', 'Ben Salah', LEILA_CIN);
  noPinId = addEmployee('Nour', 'Trabelsi', NOUR_CIN);
});
after(async () => {
  await ctx.close();
});

test('the window opens only for a device inside the café and gives no names', async () => {
  assert.equal((await kiosk.post('/api/timeclock-kiosk/open', {})).status, 428);
  const far = await kiosk.post('/api/timeclock-kiosk/open', { location: FAR });
  assert.equal(far.status, 403);
  assert.match(far.body.error.message, /uniquement sur place/);
  const inside = await kiosk.post('/api/timeclock-kiosk/open', { location: INSIDE });
  assert.equal(inside.status, 200);
  assert.deepEqual(Object.keys(inside.body).sort(), ['distanceM', 'ok']);
  assert.equal((await kiosk.post('/api/timeclock-kiosk/people', { location: INSIDE })).status >= 400, true); // the old name list is gone
});

test('the Direction gives the code; simple codes are refused; the code never reaches the journal', async () => {
  // No code yet: the same answer as a wrong code, nothing tells whether the CIN exists.
  const noCode = await kiosk.post('/api/timeclock-kiosk/check', { cin: LEILA_CIN, pin: '4821', location: INSIDE });
  assert.equal(noCode.status, 401);
  assert.equal(noCode.body.error.message, 'CIN ou code incorrect.');
  assert.equal((await waiter.put(`/api/pos/team/clock-pins/${leilaId}`, { pin: '4821' })).status, 403);
  assert.equal((await boss.put(`/api/pos/team/clock-pins/${leilaId}`, { pin: '1234' })).status, 400);
  assert.equal((await boss.put(`/api/pos/team/clock-pins/${leilaId}`, { pin: '6543' })).status, 400); // end of the CIN
  assert.equal((await boss.put(`/api/pos/team/clock-pins/${leilaId}`, { pin: '4821' })).status, 200);
  const stored = ctx.db.prepare('SELECT clock_pin_hash FROM employees WHERE id = ?').get(leilaId) as { clock_pin_hash: string };
  assert.notEqual(stored.clock_pin_hash, '4821');
  const journal = ctx.db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE description LIKE '%4821%' OR COALESCE(after_json, '') LIKE '%4821%'").get() as { n: number };
  assert.equal(journal.n, 0);
  const list = (await boss.get('/api/pos/team/clock-pins')).body as { employeeId: string; hasPin: boolean }[];
  assert.equal(list.find((p) => p.employeeId === leilaId)?.hasPin, true);
  assert.equal(list.find((p) => p.employeeId === noPinId)?.hasPin, false);
});

test('outside the café, or with a wrong CIN or code, nothing is recorded', async () => {
  const far = await kiosk.post('/api/timeclock-kiosk/clock', { cin: LEILA_CIN, pin: '4821', location: FAR, action: 'in' });
  assert.equal(far.status, 403);
  const wrongCin = await kiosk.post('/api/timeclock-kiosk/clock', { cin: '11111111', pin: '4821', location: INSIDE, action: 'in' });
  assert.equal(wrongCin.status, 401);
  assert.equal(wrongCin.body.error.message, 'CIN ou code incorrect.');
  const unknown = await kiosk.post('/api/timeclock-kiosk/check', { cin: '12121212', pin: '4821', location: INSIDE });
  assert.equal(unknown.status, 401);
  assert.equal(unknown.body.error.message, 'CIN ou code incorrect.');
  const noPinYet = await kiosk.post('/api/timeclock-kiosk/check', { cin: NOUR_CIN, pin: '4821', location: INSIDE });
  assert.equal(noPinYet.body.error.message, 'CIN ou code incorrect.');
  const wrongPin = await kiosk.post('/api/timeclock-kiosk/clock', { cin: LEILA_CIN, pin: '4822', location: INSIDE, action: 'in' });
  assert.equal(wrongPin.status, 401);
  assert.equal(wrongPin.body.error.message, 'CIN ou code incorrect.'); // same message: no hint which one is wrong
  const n = ctx.db.prepare("SELECT COUNT(*) AS n FROM timeclock_events WHERE employee_id = ?").get(leilaId) as { n: number };
  assert.equal(n.n, 0);
});

test('a late arrival beyond 30 minutes writes the presence and alerts the Direction until seen', async () => {
  // Planned shift that started 45 minutes ago (Tunis time), on today's planning.
  const now = tunisClock(new Date());
  const start = tunisClock(new Date(Date.now() - 45 * 60_000));
  const sameDay = start.date === now.date;
  const shiftId = randomUUID();
  ctx.db.prepare('INSERT INTO shifts (id, name, start_time, end_time, created_at) VALUES (?, ?, ?, ?, ?)').run(shiftId, 'Matin', start.time.slice(0, 5), '23:59', new Date().toISOString());
  ctx.db
    .prepare("INSERT INTO day_records (id, employee_id, date, status, shift_ids, note, updated_at, updated_by) VALUES (?, ?, ?, 'Planifié', ?, NULL, ?, 'test')")
    .run(randomUUID(), leilaId, now.date, JSON.stringify([shiftId]), new Date().toISOString());

  const checked = await kiosk.post('/api/timeclock-kiosk/check', { cin: LEILA_CIN, pin: '4821', location: INSIDE });
  assert.equal(checked.status, 200);
  assert.equal(checked.body.name, 'Leila Ben Salah'); // recognised from the CIN and the code
  assert.equal(checked.body.state, 'off');
  assert.deepEqual(checked.body.allowed, ['in']);

  const clocked = await kiosk.post('/api/timeclock-kiosk/clock', { cin: ` ${LEILA_CIN} `, pin: '4821', location: INSIDE, action: 'in' });
  assert.equal(clocked.status, 201);
  assert.equal(clocked.body.state, 'working');
  const ev = ctx.db.prepare("SELECT * FROM timeclock_events WHERE employee_id = ? AND action = 'in'").get(leilaId) as {
    id: string; user_id: string; method: string; distance_m: number; late_minutes: number | null; occurred_at: string;
  };
  assert.equal(ev.method, 'login_page');
  assert.equal(ev.user_id, `emp:${leilaId}`); // no login account: the HR file is the person
  assert.ok(ev.distance_m < 100);
  assert.ok(Math.abs(Date.parse(ev.occurred_at) - Date.now()) < 10_000); // the server's time

  // A double tap is one arrival.
  await kiosk.post('/api/timeclock-kiosk/clock', { cin: LEILA_CIN, pin: '4821', location: INSIDE, action: 'in' });
  assert.equal((ctx.db.prepare("SELECT COUNT(*) AS n FROM timeclock_events WHERE employee_id = ? AND action = 'in'").get(leilaId) as { n: number }).n, 1);

  // Planning & Présence.
  const presence = (await boss.get(`/api/pos/team/presence?from=${now.date}&to=${now.date}`)).body.presence as { employeeId: string; start: string; lateMinutes: number | null }[];
  const mine = presence.find((p) => p.employeeId === leilaId);
  assert.ok(mine?.start);
  if (!sameDay) return; // just after midnight the planned start was yesterday: nothing more to check
  assert.ok((ev.late_minutes ?? 0) >= 44);
  assert.ok((mine!.lateMinutes ?? 0) >= 44);
  const day = ctx.db.prepare('SELECT status, note FROM day_records WHERE employee_id = ? AND date = ?').get(leilaId, now.date) as { status: string; note: string };
  assert.equal(day.status, 'Retard');
  assert.match(day.note, /Pointé à/);

  // The Direction sees it in "Actions à traiter" and in the alert feed; the waiter does not.
  const actions = (await boss.get('/api/pos/actions')).body as { kind: string; refId: string; title: string }[];
  const late = actions.find((a) => a.kind === 'late_arrival');
  assert.ok(late);
  assert.match(late!.title, /Leila Ben Salah/);
  assert.ok(((await boss.get('/api/pos/alerts/feed')).body as { key: string }[]).some((a) => a.key === 'service:late_arrival'));
  assert.equal(((await waiter.get('/api/pos/actions')).body as { kind: string }[]).some((a) => a.kind === 'late_arrival'), false);
  assert.equal((await waiter.post(`/api/pos/timeclock/events/${late!.refId}/ack-late`, {})).status, 403);
  assert.equal((await boss.post(`/api/pos/timeclock/events/${late!.refId}/ack-late`, {})).status, 200);
  assert.equal(((await boss.get('/api/pos/actions')).body as { kind: string }[]).some((a) => a.kind === 'late_arrival'), false);

  // The team view shows how and from where.
  const team = (await boss.get(`/api/pos/timeclock/team?from=${now.date}&to=${now.date}`)).body.people as { userId: string; events: { method: string; distanceM: number; lateMinutes: number }[] }[];
  const row = team.find((p) => p.userId === `emp:${leilaId}`);
  assert.equal(row?.events[0].method, 'login_page');
  assert.ok((row?.events[0].lateMinutes ?? 0) >= 44);
});

test('an arrival within 30 minutes of the planned start raises no alert', async () => {
  const id = addEmployee('Sana', 'Gharbi', '15554443');
  await boss.put(`/api/pos/team/clock-pins/${id}`, { pin: '7392' });
  const now = tunisClock(new Date());
  const start = tunisClock(new Date(Date.now() - 20 * 60_000));
  if (start.date !== now.date) return;
  const shiftId = randomUUID();
  ctx.db.prepare('INSERT INTO shifts (id, name, start_time, end_time, created_at) VALUES (?, ?, ?, ?, ?)').run(shiftId, 'Soir', start.time.slice(0, 5), '23:59', new Date().toISOString());
  ctx.db.prepare("INSERT INTO day_records (id, employee_id, date, status, shift_ids, note, updated_at, updated_by) VALUES (?, ?, ?, 'Planifié', ?, NULL, ?, 'test')").run(randomUUID(), id, now.date, JSON.stringify([shiftId]), new Date().toISOString());
  assert.equal((await kiosk.post('/api/timeclock-kiosk/clock', { cin: '15554443', pin: '7392', location: INSIDE, action: 'in' })).status, 201);
  const actions = (await boss.get('/api/pos/actions')).body as { kind: string; title: string }[];
  assert.equal(actions.some((a) => a.kind === 'late_arrival' && a.title.includes('Sana')), false);
});

test('five wrong codes lock the code for 15 minutes, even with the right one afterwards', async () => {
  for (let i = 0; i < 4; i++) {
    assert.equal((await kiosk.post('/api/timeclock-kiosk/check', { cin: LEILA_CIN, pin: '0001', location: INSIDE })).status, 401);
  }
  assert.equal((await kiosk.post('/api/timeclock-kiosk/check', { cin: LEILA_CIN, pin: '0001', location: INSIDE })).status, 423);
  assert.equal((await kiosk.post('/api/timeclock-kiosk/check', { cin: LEILA_CIN, pin: '4821', location: INSIDE })).status, 423);
  // A new code from the Direction unlocks it.
  await boss.put(`/api/pos/team/clock-pins/${leilaId}`, { pin: '5093' });
  assert.equal((await kiosk.post('/api/timeclock-kiosk/check', { cin: LEILA_CIN, pin: '5093', location: INSIDE })).status, 200);
});

test('a departure from the login page completes the shift; the Direction can correct an employee without account', async () => {
  // The departure asks for the CIN and the code again.
  assert.equal((await kiosk.post('/api/timeclock-kiosk/clock', { cin: LEILA_CIN, location: INSIDE, action: 'out' })).status, 400);
  assert.equal((await kiosk.post('/api/timeclock-kiosk/clock', { cin: LEILA_CIN, pin: '4821', location: INSIDE, action: 'out' })).status, 401);
  const out = await kiosk.post('/api/timeclock-kiosk/clock', { cin: LEILA_CIN, pin: '5093', location: INSIDE, action: 'out' });
  assert.equal(out.status, 201);
  assert.equal(out.body.state, 'off');
  const members = (await boss.get('/api/pos/team/members')).body as { id: string; name: string }[];
  assert.ok(members.some((m) => m.id === `emp:${leilaId}`));
  const added = await boss.post('/api/pos/timeclock/events', { userId: `emp:${noPinId}`, action: 'in', at: new Date(Date.now() - 3600_000).toISOString(), reason: 'Oubli de pointage' });
  assert.equal(added.status, 201);
});
