import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/connection.js';
import { asyncHandler, ApiError, notFound } from '../middleware/errors.js';
import { requireAnyPermission, requireAuth, requirePermission, type AuthedUser } from '../middleware/auth.js';
import { recordActivity } from '../lib/activity.js';
import { hasPermission } from '../lib/posAccess.js';
import { allowedActions, buildShifts, CLOCK_LABELS, formatMinutes, stateAfter, tunisDate, type ClockAction, type ClockEvent } from '../../src/data/timeclock.js';
import { tunisClock } from '../../src/data/pricing.js';
import { employeeOfUser, recordEmployeeArrival } from '../lib/presence.js';
import { emitPosEvent } from '../lib/events.js';
import { rule } from '../lib/rules.js';
import { registerActionProvider } from './serviceDesk.js';
import { hashPassword } from '../lib/password.js';

// Équipe, pointage et historique des serveurs (cahier des charges §13).

export const teamRouter = Router();
teamRouter.use(requireAuth);

interface EventRow {
  id: string;
  user_id: string;
  user_name: string;
  action: ClockAction;
  occurred_at: string;
  original_at: string | null;
  status: 'active' | 'voided';
  incoherent: number;
  source: 'self' | 'manual';
  created_at: string;
  employee_id: string | null;
  method: string | null;
  distance_m: number | null;
  late_minutes: number | null;
  late_ack_at: string | null;
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// Tunisia is UTC+1 all year round: a Tunis day [D 00:00, D+1 00:00) in UTC.
export const tunisDayRange = (from: string, to: string): [string, string] => {
  const start = new Date(`${from}T00:00:00+01:00`).toISOString();
  const end = new Date(new Date(`${to}T00:00:00+01:00`).getTime() + 86_400_000).toISOString();
  return [start, end];
};

const defaultRange = (q: { from?: string; to?: string }) => {
  const today = tunisClock(new Date()).date;
  const from = q.from ?? tunisClock(new Date(Date.now() - 6 * 86_400_000)).date;
  return { from, to: q.to ?? today };
};

const activeEvents = (userId: string | null, from: string, to: string): EventRow[] => {
  // A shift may start the evening before the period: look one day back, then keep shifts by date.
  const [start, end] = tunisDayRange(tunisClock(new Date(Date.parse(`${from}T12:00:00Z`) - 86_400_000)).date, to);
  return (userId
    ? db.prepare("SELECT * FROM timeclock_events WHERE status = 'active' AND user_id = ? AND occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at").all(userId, start, end)
    : db.prepare("SELECT * FROM timeclock_events WHERE status = 'active' AND occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at").all(start, end)) as EventRow[];
};

const lastAction = (userId: string): ClockAction | null =>
  (db.prepare("SELECT action FROM timeclock_events WHERE user_id = ? AND status = 'active' ORDER BY occurred_at DESC LIMIT 1").get(userId) as { action: ClockAction } | undefined)?.action ?? null;

const shiftsFor = (rows: EventRow[], from: string, to: string) =>
  buildShifts(rows.map((r): ClockEvent => ({ id: r.id, action: r.action, at: r.occurred_at })))
    .filter((s) => s.date >= from && s.date <= to)
    .map((s) => ({ ...s, corrected: s.eventIds.some((id) => rows.find((r) => r.id === id)?.original_at || rows.find((r) => r.id === id)?.source === 'manual') }));

const serializeEvent = (r: EventRow) => ({
  id: r.id, action: r.action, at: r.occurred_at, originalAt: r.original_at, incoherent: r.incoherent === 1, source: r.source,
  method: r.method, distanceM: r.distance_m, lateMinutes: r.late_minutes, lateAcknowledged: Boolean(r.late_ack_at),
});

// A person who clocks: a login account, or an HR employee without one ("emp:<id>").
export const resolvePerson = (personId: string): { id: string; full_name: string; employeeId: string | null } | null => {
  if (personId.startsWith('emp:')) {
    const e = db.prepare('SELECT id, first_name, last_name FROM employees WHERE id = ?').get(personId.slice(4)) as { id: string; first_name: string; last_name: string } | undefined;
    return e ? { id: personId, full_name: `${e.first_name} ${e.last_name}`.trim(), employeeId: e.id } : null;
  }
  const u = db.prepare('SELECT id, full_name, employee_id FROM users WHERE id = ?').get(personId) as { id: string; full_name: string; employee_id: string | null } | undefined;
  return u ? { id: u.id, full_name: u.full_name, employeeId: u.employee_id } : null;
};

// --- Pointer -----------------------------------------------------------------------------------------

teamRouter.get('/timeclock/me', requirePermission('timeclock:self'), asyncHandler((req, res) => {
  const q = defaultRange(z.object({ from: date.optional(), to: date.optional() }).parse(req.query));
  const user = req.user!;
  const rows = activeEvents(user.id, q.from, q.to);
  const state = stateAfter(lastAction(user.id));
  res.json({ ...q, state, allowed: allowedActions(state), shifts: shiftsFor(rows, q.from, q.to), events: rows.map(serializeEvent) });
}));

// One clock action, whatever the way it was made (own account, login page): the time is the
// server's, a double tap within a minute is ignored, an out-of-sequence action is kept but flagged.
// An arrival writes the HR presence of the day and keeps how late it was against the planning.
export interface ClockInput {
  personId: string; // the login account, or "emp:<employee id>" for an employee without one
  personName: string;
  employeeId: string | null;
  action: ClockAction;
  method: 'account' | 'login_page';
  distanceM: number | null;
}

export const recordClock = (input: ClockInput): { state: ReturnType<typeof stateAfter>; allowed: ClockAction[]; recorded: boolean; at: string; lateMinutes: number | null } => {
  const previous = lastAction(input.personId);
  const recent = db
    .prepare("SELECT 1 FROM timeclock_events WHERE user_id = ? AND action = ? AND status = 'active' AND occurred_at > ?")
    .get(input.personId, input.action, new Date(Date.now() - 60_000).toISOString());
  const now = new Date().toISOString();
  let lateMinutes: number | null = null;
  if (!recent) {
    const incoherent = !allowedActions(stateAfter(previous)).includes(input.action);
    const id = randomUUID();
    db.transaction(() => {
      db.prepare(
        "INSERT INTO timeclock_events (id, user_id, user_name, action, occurred_at, incoherent, source, created_at, employee_id, method, distance_m) VALUES (?, ?, ?, ?, ?, ?, 'self', ?, ?, ?, ?)"
      ).run(id, input.personId, input.personName, input.action, now, incoherent ? 1 : 0, now, input.employeeId, input.method, input.distanceM);
      const how = input.method === 'login_page' ? ' (page de connexion)' : '';
      recordActivity('Pointage', CLOCK_LABELS[input.action], `${incoherent ? `${CLOCK_LABELS[input.action]} (hors séquence)` : CLOCK_LABELS[input.action]}${how}`, input.personName, {
        userId: input.personId.startsWith('emp:') ? undefined : input.personId,
        entityType: 'timeclock_event',
        entityId: id,
      });
      // The arrival is the HR presence of the day (Planning & Présence).
      if (input.action === 'in' && input.employeeId) {
        lateMinutes = recordEmployeeArrival(input.employeeId, now, input.personName).lateMinutes;
        if (lateMinutes !== null) db.prepare('UPDATE timeclock_events SET late_minutes = ? WHERE id = ?').run(lateMinutes, id);
      }
    })();
    emitPosEvent({ type: 'actions.changed' });
  }
  const state = stateAfter(lastAction(input.personId));
  return { state, allowed: allowedActions(state), recorded: !recent, at: now, lateMinutes };
};

// Logging in is never an arrival: the employee taps the action. The time is the server's (§13.2).
teamRouter.post('/timeclock', requirePermission('timeclock:self'), asyncHandler((req, res) => {
  const { action } = z.object({ action: z.enum(['in', 'break_start', 'break_end', 'out']) }).parse(req.body);
  const user = req.user!;
  const r = recordClock({ personId: user.id, personName: user.fullName, employeeId: employeeOfUser(user.id), action, method: 'account', distanceM: null });
  res.status(201).json({ state: r.state, allowed: r.allowed });
}));

// --- Team view and corrections -----------------------------------------------------------------------

teamRouter.get('/timeclock/team', requirePermission('timeclock:team'), asyncHandler((req, res) => {
  const q = defaultRange(z.object({ from: date.optional(), to: date.optional() }).parse(req.query));
  const rows = activeEvents(null, q.from, q.to);
  const byUser = new Map<string, EventRow[]>();
  rows.forEach((r) => byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r]));
  res.json({
    ...q,
    people: [...byUser.entries()].map(([userId, list]) => {
      const shifts = shiftsFor(list, q.from, q.to);
      return {
        userId,
        name: list[0].user_name,
        state: stateAfter(lastAction(userId)),
        workedMinutes: shifts.reduce((s, x) => s + (x.workedMinutes ?? 0), 0),
        incompleteShifts: shifts.filter((s) => s.workedMinutes === null).length,
        shifts,
        events: list.map(serializeEvent),
      };
    }),
  });
}));

teamRouter.get('/timeclock/events/:id/corrections', requireAnyPermission('timeclock:team', 'timeclock:self'), asyncHandler((req, res) => {
  const event = db.prepare('SELECT * FROM timeclock_events WHERE id = ?').get(req.params.id) as EventRow | undefined;
  if (!event) throw notFound('Pointage');
  if (event.user_id !== req.user!.id && !hasPermission(req.user!, 'timeclock:team')) throw new ApiError(403, "Vous n'avez pas accès à ce pointage.");
  res.json(db.prepare('SELECT kind, before_at AS beforeAt, after_at AS afterAt, reason, created_by AS createdBy, created_at AS createdAt FROM timeclock_corrections WHERE event_id = ? ORDER BY created_at').all(event.id));
}));

const isoNotFuture = z.string().datetime({ offset: true }).refine((v) => Date.parse(v) <= Date.now() + 60_000, 'Une heure future ne peut pas être enregistrée.');
const reason = z.string().trim().min(3, 'Le motif est obligatoire.').max(300);

// Correction keeps the initial value (original_at) and the author (§13.3).
teamRouter.post('/timeclock/events/:id/correct', requirePermission('timeclock:correct'), asyncHandler((req, res) => {
  const body = z.object({ at: isoNotFuture.optional(), void: z.boolean().optional(), reason }).parse(req.body);
  const event = db.prepare('SELECT * FROM timeclock_events WHERE id = ?').get(req.params.id) as EventRow | undefined;
  if (!event || event.status !== 'active') throw notFound('Pointage');
  if (!body.at && !body.void) throw new ApiError(400, 'Indiquez la nouvelle heure ou l’annulation du pointage.');
  const user = req.user!;
  const now = new Date().toISOString();
  db.transaction(() => {
    if (body.void) {
      db.prepare("UPDATE timeclock_events SET status = 'voided' WHERE id = ?").run(event.id);
    } else {
      db.prepare('UPDATE timeclock_events SET occurred_at = ?, original_at = COALESCE(original_at, ?) WHERE id = ?').run(new Date(body.at!).toISOString(), event.occurred_at, event.id);
    }
    db.prepare('INSERT INTO timeclock_corrections (id, event_id, kind, before_at, after_at, reason, created_by_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      randomUUID(),
      event.id,
      body.void ? 'void' : 'edit',
      event.occurred_at,
      body.void ? null : new Date(body.at!).toISOString(),
      body.reason,
      user.id,
      user.fullName,
      now
    );
    recordActivity('Pointage', 'Correction', `${event.user_name} — ${CLOCK_LABELS[event.action]} ${body.void ? 'annulé' : `→ ${body.at}`} — ${body.reason}`, user.fullName, {
      userId: user.id,
      entityType: 'timeclock_event',
      entityId: event.id,
      before: { at: event.occurred_at },
      after: body,
    });
  })();
  res.json({ ok: true });
}));

// Completing a forgotten event (typically a departure) — entered by a manager, with a reason.
teamRouter.post('/timeclock/events', requirePermission('timeclock:correct'), asyncHandler((req, res) => {
  const body = z.object({ userId: z.string().min(1), action: z.enum(['in', 'break_start', 'break_end', 'out']), at: isoNotFuture, reason }).parse(req.body);
  const employee = resolvePerson(body.userId);
  if (!employee) throw notFound('Salarié');
  const user = req.user!;
  const id = randomUUID();
  const at = new Date(body.at).toISOString();
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare("INSERT INTO timeclock_events (id, user_id, user_name, action, occurred_at, source, created_at, employee_id, method) VALUES (?, ?, ?, ?, ?, 'manual', ?, ?, 'manual')").run(id, employee.id, employee.full_name, body.action, at, now, employee.employeeId);
    db.prepare("INSERT INTO timeclock_corrections (id, event_id, kind, after_at, reason, created_by_id, created_by, created_at) VALUES (?, ?, 'add', ?, ?, ?, ?, ?)").run(randomUUID(), id, at, body.reason, user.id, user.fullName, now);
    recordActivity('Pointage', 'Ajout', `${employee.full_name} — ${CLOCK_LABELS[body.action]} ${tunisDate(at)} — ${body.reason}`, user.fullName, { userId: user.id, entityType: 'timeclock_event', entityId: id, after: body });
    if (body.action === 'in' && employee.employeeId) recordEmployeeArrival(employee.employeeId, at, user.fullName);
  })();
  res.status(201).json({ id });
}));

// --- Waiter statistics (§13.4) -----------------------------------------------------------------------

export interface WaiterStats {
  userId: string | null;
  name: string;
  visitsServed: number;
  covers: number;
  revenueMil: number;
  ordersHandled: number;
  cancellationsRequested: number;
  workedMinutes: number;
  incompleteShifts: number;
}

// Rules: a table served = a closed visit credited to its main waiter at closing; revenue = settled
// lines credited to the waiter responsible when they were validated (a manager validating or
// collecting does not take the credit); lines without a known waiter are reported as such.
export const waiterStats = (from: string, to: string, onlyUserId?: string): WaiterStats[] => {
  const [start, end] = tunisDayRange(from, to);
  const visits = db
    .prepare("SELECT primary_waiter_id AS id, primary_waiter_name AS name, COUNT(*) AS n, COALESCE(SUM(covers), 0) AS covers FROM visits WHERE status = 'closed' AND closed_at >= ? AND closed_at < ? GROUP BY primary_waiter_id")
    .all(start, end) as { id: string | null; name: string | null; n: number; covers: number }[];
  const revenue = db
    .prepare(
      `SELECT l.responsible_waiter_id AS id, l.responsible_waiter_name AS name, SUM(l.gross_mil - l.item_discount_mil) AS revenue, COUNT(DISTINCT l.order_id) AS orders
       FROM pos_order_lines l JOIN pos_orders o ON o.id = l.order_id JOIN pos_sales s ON s.id = o.sale_id
       WHERE s.status = 'completed' AND s.completed_at >= ? AND s.completed_at < ? AND l.status = 'active'
       GROUP BY l.responsible_waiter_id`
    )
    .all(start, end) as { id: string | null; name: string | null; revenue: number; orders: number }[];
  const cancellations = db
    .prepare('SELECT requester_id AS id, requester_name AS name, COUNT(*) AS n FROM cancellation_requests WHERE created_at >= ? AND created_at < ? GROUP BY requester_id')
    .all(start, end) as { id: string; name: string; n: number }[];
  const clock = activeEvents(null, from, to);

  const ids = new Set<string | null>([...visits.map((v) => v.id), ...revenue.map((r) => r.id), ...cancellations.map((c) => c.id), ...clock.map((c) => c.user_id)]);
  const rows: WaiterStats[] = [...ids].map((id) => {
    const shifts = shiftsFor(clock.filter((c) => c.user_id === id), from, to);
    return {
      userId: id,
      name: (visits.find((v) => v.id === id)?.name ?? revenue.find((r) => r.id === id)?.name ?? cancellations.find((c) => c.id === id)?.name ?? clock.find((c) => c.user_id === id)?.user_name) || 'Non attribué',
      visitsServed: visits.find((v) => v.id === id)?.n ?? 0,
      covers: visits.find((v) => v.id === id)?.covers ?? 0,
      revenueMil: revenue.find((r) => r.id === id)?.revenue ?? 0,
      ordersHandled: revenue.find((r) => r.id === id)?.orders ?? 0,
      cancellationsRequested: cancellations.find((c) => c.id === id)?.n ?? 0,
      workedMinutes: shifts.reduce((s, x) => s + (x.workedMinutes ?? 0), 0),
      incompleteShifts: shifts.filter((s) => s.workedMinutes === null).length,
    };
  });
  return (onlyUserId ? rows.filter((r) => r.userId === onlyUserId) : rows).sort((a, b) => b.revenueMil - a.revenueMil);
};

// A waiter sees only their own figures — the filter is applied here, not in the screen (§3.2).
teamRouter.get('/stats/waiters/me', requirePermission('stats:self'), asyncHandler((req, res) => {
  const q = defaultRange(z.object({ from: date.optional(), to: date.optional() }).parse(req.query));
  const user = req.user!;
  const mine = waiterStats(q.from, q.to, user.id)[0];
  res.json({ ...q, stats: mine ?? { userId: user.id, name: user.fullName, visitsServed: 0, covers: 0, revenueMil: 0, ordersHandled: 0, cancellationsRequested: 0, workedMinutes: 0, incompleteShifts: 0 } });
}));

teamRouter.get('/stats/waiters', requirePermission('stats:team'), asyncHandler((req, res) => {
  const q = defaultRange(z.object({ from: date.optional(), to: date.optional() }).parse(req.query));
  res.json({ ...q, rows: waiterStats(q.from, q.to) });
}));

teamRouter.get('/team/members', requireAnyPermission('timeclock:correct', 'timeclock:team'), asyncHandler((_req, res) => {
  const accounts = db.prepare('SELECT id, full_name AS name FROM users WHERE is_active = 1').all() as { id: string; name: string }[];
  // HR employees without a login account clock in from the login page: they can be corrected too.
  const withoutAccount = db
    .prepare("SELECT 'emp:' || e.id AS id, e.first_name || ' ' || e.last_name AS name FROM employees e WHERE e.status = 'Actif' AND NOT EXISTS (SELECT 1 FROM users u WHERE u.employee_id = e.id)")
    .all() as { id: string; name: string }[];
  res.json([...accounts, ...withoutAccount].sort((a, b) => a.name.localeCompare(b.name, 'fr')));
}));

// Planning & Présence: the real clock-ins of each HR employee (through their login), next to the
// planned schedule.
teamRouter.get('/team/presence', requireAnyPermission('hr:view', 'hr:manage', 'timeclock:team'), asyncHandler((req, res) => {
  const q = defaultRange(z.object({ from: date.optional(), to: date.optional() }).parse(req.query));
  // Each clock event belongs to an HR employee: through its own column (login page, newer events)
  // or through the login account linked to the employee.
  const linked = new Map((db.prepare('SELECT id, employee_id FROM users WHERE employee_id IS NOT NULL').all() as { id: string; employee_id: string }[]).map((u) => [u.id, u.employee_id]));
  const rows = activeEvents(null, q.from, q.to) as (EventRow & { employee_id?: string | null; late_minutes?: number | null })[];
  const byEmployee = new Map<string, typeof rows>();
  rows.forEach((r) => {
    const emp = r.employee_id ?? linked.get(r.user_id) ?? (r.user_id.startsWith('emp:') ? r.user_id.slice(4) : null);
    if (emp) byEmployee.set(emp, [...(byEmployee.get(emp) ?? []), r]);
  });
  const out: { employeeId: string; date: string; start: string | null; end: string | null; workedMinutes: number | null; lateMinutes: number | null; events: { action: ClockAction; at: string }[] }[] = [];
  byEmployee.forEach((list, employeeId) => {
    shiftsFor(list, q.from, q.to).forEach((s) => {
      const events = list.filter((r) => s.eventIds.includes(r.id));
      const arrival = events.find((r) => r.action === 'in');
      out.push({
        employeeId, date: s.date, start: s.start, end: s.end, workedMinutes: s.workedMinutes,
        lateMinutes: arrival?.late_minutes ?? null,
        events: events.map((r) => ({ action: r.action, at: r.occurred_at })),
      });
    });
  });
  res.json({ ...q, presence: out });
}));

// --- Codes de pointage (login page) ------------------------------------------------------------------

const pinSchema = z.string().regex(/^\d{4,6}$/, 'Le code compte 4 à 6 chiffres.');
const TRIVIAL = new Set(['0000', '1111', '1234', '12345', '123456', '4321', '0123', '9999', '00000', '000000', '111111', '654321']);
const assertGoodPin = (pin: string, cin: string) => {
  if (TRIVIAL.has(pin) || /^(\d)\1+$/.test(pin)) throw new ApiError(400, 'Code trop simple : évitez les suites et les chiffres répétés.');
  if (cin.replace(/\D/g, '').endsWith(pin)) throw new ApiError(400, 'Le code ne doit pas reprendre la fin du CIN.');
};

// Active employees with the state of their code; the Direction gives each one their code.
teamRouter.get('/team/clock-pins', requireAnyPermission('hr:manage', 'timeclock:correct'), asyncHandler((_req, res) => {
  const rows = db
    .prepare("SELECT id, first_name, last_name, poste, clock_pin_hash IS NOT NULL AS has_pin, clock_pin_updated_at, clock_pin_locked_until FROM employees WHERE status = 'Actif' ORDER BY first_name, last_name")
    .all() as { id: string; first_name: string; last_name: string; poste: string; has_pin: number; clock_pin_updated_at: string | null; clock_pin_locked_until: string | null }[];
  res.json(rows.map((r) => ({
    employeeId: r.id, name: `${r.first_name} ${r.last_name}`.trim(), poste: r.poste, hasPin: r.has_pin === 1, updatedAt: r.clock_pin_updated_at,
    locked: Boolean(r.clock_pin_locked_until && Date.parse(r.clock_pin_locked_until) > Date.now()),
  })));
}));

teamRouter.put('/team/clock-pins/:employeeId', requireAnyPermission('hr:manage', 'timeclock:correct'), asyncHandler((req, res) => {
  const { pin } = z.object({ pin: pinSchema }).parse(req.body);
  const e = db.prepare('SELECT id, first_name, last_name, cin_number FROM employees WHERE id = ?').get(req.params.employeeId) as { id: string; first_name: string; last_name: string; cin_number: string } | undefined;
  if (!e) throw notFound('Salarié');
  assertGoodPin(pin, e.cin_number);
  const now = new Date().toISOString();
  db.prepare('UPDATE employees SET clock_pin_hash = ?, clock_pin_failed = 0, clock_pin_locked_until = NULL, clock_pin_updated_at = ? WHERE id = ?').run(hashPassword(pin), now, e.id);
  // The code itself is never written in the journal.
  recordActivity('Pointage', 'Code de pointage', `${e.first_name} ${e.last_name} — code défini`, req.user!.fullName, { userId: req.user!.id, entityType: 'employee', entityId: e.id });
  res.json({ ok: true, updatedAt: now });
}));

// The employee changes their own code from "Mon pointage" (their account must be linked to their file).
teamRouter.put('/timeclock/me/pin', requirePermission('timeclock:self'), asyncHandler((req, res) => {
  const { pin } = z.object({ pin: pinSchema }).parse(req.body);
  const employeeId = employeeOfUser(req.user!.id);
  if (!employeeId) throw new ApiError(409, 'Votre compte n’est pas relié à une fiche salarié : demandez à la direction.');
  const e = db.prepare('SELECT cin_number FROM employees WHERE id = ?').get(employeeId) as { cin_number: string };
  assertGoodPin(pin, e.cin_number);
  db.prepare('UPDATE employees SET clock_pin_hash = ?, clock_pin_failed = 0, clock_pin_locked_until = NULL, clock_pin_updated_at = ? WHERE id = ?').run(hashPassword(pin), new Date().toISOString(), employeeId);
  recordActivity('Pointage', 'Code de pointage', `${req.user!.fullName} — code modifié`, req.user!.fullName, { userId: req.user!.id, entityType: 'employee', entityId: employeeId });
  res.json({ ok: true });
}));

teamRouter.get('/timeclock/me/pin', requirePermission('timeclock:self'), asyncHandler((req, res) => {
  const employeeId = employeeOfUser(req.user!.id);
  const has = employeeId ? Boolean((db.prepare('SELECT clock_pin_hash FROM employees WHERE id = ?').get(employeeId) as { clock_pin_hash: string | null } | undefined)?.clock_pin_hash) : false;
  res.json({ linked: Boolean(employeeId), hasPin: has });
}));

// --- Late arrivals: an action for the Direction until seen ------------------------------------------

const seesLateArrivals = (user: AuthedUser) => user.isSuperAdmin || hasPermission(user, 'timeclock:team');

registerActionProvider((user) => {
  if (!seesLateArrivals(user)) return [];
  const threshold = rule<number>('timeclock_late_alert_min');
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const rows = db
    .prepare("SELECT id, user_name, occurred_at, late_minutes FROM timeclock_events WHERE action = 'in' AND status = 'active' AND late_minutes > ? AND late_ack_at IS NULL AND occurred_at >= ? ORDER BY occurred_at")
    .all(threshold, since) as { id: string; user_name: string; occurred_at: string; late_minutes: number }[];
  return rows.map((r) => {
    const { date, time } = tunisClock(new Date(r.occurred_at));
    return {
      id: `late:${r.id}`,
      kind: 'late_arrival' as const,
      title: `${r.user_name} — arrivée avec ${formatMinutes(r.late_minutes)} de retard`,
      detail: `Pointé le ${date.split('-').reverse().join('/')} à ${time}, après le début du service prévu.`,
      status: 'open',
      createdAt: r.occurred_at,
      refId: r.id,
    };
  });
});

teamRouter.post('/timeclock/events/:id/ack-late', asyncHandler((req, res) => {
  const user = req.user!;
  if (!seesLateArrivals(user)) throw new ApiError(403, 'Action non autorisée.');
  const r = db.prepare('UPDATE timeclock_events SET late_ack_at = ?, late_ack_by = ? WHERE id = ? AND late_ack_at IS NULL').run(new Date().toISOString(), user.fullName, req.params.id);
  if (r.changes === 0) throw notFound('Pointage');
  emitPosEvent({ type: 'actions.changed' });
  res.json({ ok: true });
}));
