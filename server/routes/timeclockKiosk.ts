import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/connection.js';
import { asyncHandler, ApiError } from '../middleware/errors.js';
import { rateLimit } from '../lib/rateLimit.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { assertClockInsideCafe, locationSchema } from '../lib/geofence.js';
import { logEvent } from '../lib/ops.js';
import { allowedActions, stateAfter, type ClockAction } from '../../src/data/timeclock.js';
import { recordClock } from './team.js';

// Pointage from the login page (no session). The window opens only for a device inside the café's
// radius, like QR ordering. No list of names: the employee types their CIN and their personal code,
// the server recognises them, and every action (arrival, break, departure) asks for both again.
// Unknown CIN, no code yet and wrong code all get the same answer. Wrong codes lock the employee's
// code for 15 minutes after 5 attempts; requests are rate-limited per address.

export const timeclockKioskRouter = Router();

const MAX_FAILED = 5;
const LOCK_MS = 15 * 60_000;
const digits = (v: string) => v.replace(/\D/g, '');

interface EmployeeRow {
  id: string;
  first_name: string;
  last_name: string;
  status: string;
  cin_number: string;
  clock_pin_hash: string | null;
  clock_pin_failed: number;
  clock_pin_locked_until: string | null;
}

const nameOf = (e: { first_name: string; last_name: string }) => `${e.first_name} ${e.last_name}`.trim();

// The login account linked to the employee, if any: its clock history is the same as "Mon pointage".
const personOf = (e: EmployeeRow): { personId: string; personName: string } => {
  const u = db.prepare('SELECT id, full_name FROM users WHERE employee_id = ? AND is_active = 1').get(e.id) as { id: string; full_name: string } | undefined;
  return u ? { personId: u.id, personName: u.full_name } : { personId: `emp:${e.id}`, personName: nameOf(e) };
};

const lastAction = (personId: string): ClockAction | null =>
  (db.prepare("SELECT action FROM timeclock_events WHERE user_id = ? AND status = 'active' ORDER BY occurred_at DESC LIMIT 1").get(personId) as { action: ClockAction } | undefined)?.action ??
  null;

const credentials = z.object({
  cin: z.string().regex(/^\s*\d{6,12}\s*$/, 'Numéro de CIN invalide.'),
  pin: z.string().regex(/^\d{4,6}$/, 'Code à 4 à 6 chiffres.'),
  location: locationSchema.optional(),
});

const BAD = 'CIN ou code incorrect.';
const LOCKED = 'Code bloqué après 5 erreurs. Réessayez dans 15 minutes ou demandez à la direction.';
// Compared when nobody matches, so an unknown CIN takes as long as a wrong code.
const DUMMY_HASH = hashPassword('kiosk-no-match');
const isLocked = (e: EmployeeRow) => Boolean(e.clock_pin_locked_until && Date.parse(e.clock_pin_locked_until) > Date.now());

// Checks place, then finds the active employee from the CIN and the code; counts failures.
const verify = (body: z.infer<typeof credentials>): { employee: EmployeeRow; distanceM: number | null } => {
  const distanceM = assertClockInsideCafe(body.location);
  const cin = digits(body.cin);
  const candidates = (
    db
      .prepare("SELECT id, first_name, last_name, status, cin_number, clock_pin_hash, clock_pin_failed, clock_pin_locked_until FROM employees WHERE status = 'Actif'")
      .all() as EmployeeRow[]
  ).filter((e) => digits(e.cin_number ?? '') === cin && e.clock_pin_hash);
  if (candidates.length === 0) {
    verifyPassword(body.pin, DUMMY_HASH);
    logEvent('warn', 'timeclock.pin_failed', { reason: 'unknown_cin' });
    throw new ApiError(401, BAD, 'BAD_PIN');
  }
  const open = candidates.filter((e) => !isLocked(e));
  if (open.length === 0) throw new ApiError(423, LOCKED, 'PIN_LOCKED');
  const match = open.find((e) => verifyPassword(body.pin, e.clock_pin_hash));
  if (!match) {
    let locked = false;
    for (const e of open) {
      const failed = e.clock_pin_failed + 1;
      const lock = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MS).toISOString() : null;
      if (lock) locked = true;
      db.prepare('UPDATE employees SET clock_pin_failed = ?, clock_pin_locked_until = ? WHERE id = ?').run(lock ? 0 : failed, lock, e.id);
      logEvent('warn', 'timeclock.pin_failed', { employeeId: e.id, locked: Boolean(lock) });
    }
    throw new ApiError(locked ? 423 : 401, locked ? LOCKED : BAD, locked ? 'PIN_LOCKED' : 'BAD_PIN');
  }
  if (match.clock_pin_failed > 0 || match.clock_pin_locked_until) db.prepare('UPDATE employees SET clock_pin_failed = 0, clock_pin_locked_until = NULL WHERE id = ?').run(match.id);
  return { employee: match, distanceM };
};

// Opening the window: only a device inside the café gets the form. Nothing about the staff is sent.
timeclockKioskRouter.post('/open', rateLimit('timeclock-open', 30, 60_000), asyncHandler((req, res) => {
  const { location } = z.object({ location: locationSchema.optional() }).parse(req.body ?? {});
  const distanceM = assertClockInsideCafe(location);
  res.json({ ok: true, distanceM });
}));

// CIN + code checked: where the employee stands (off, working, on break) and what they may tap.
timeclockKioskRouter.post('/check', rateLimit('timeclock-check', 20, 60_000), asyncHandler((req, res) => {
  const { employee } = verify(credentials.parse(req.body));
  const state = stateAfter(lastAction(personOf(employee).personId));
  res.json({ name: nameOf(employee), state, allowed: allowedActions(state) });
}));

timeclockKioskRouter.post('/clock', rateLimit('timeclock-clock', 20, 60_000), asyncHandler((req, res) => {
  const body = credentials.extend({ action: z.enum(['in', 'break_start', 'break_end', 'out']) }).parse(req.body);
  const { employee, distanceM } = verify(body);
  const person = personOf(employee);
  const r = recordClock({ ...person, employeeId: employee.id, action: body.action, method: 'login_page', distanceM });
  res.status(201).json({ name: nameOf(employee), state: r.state, allowed: r.allowed, at: r.at, recorded: r.recorded, lateMinutes: r.lateMinutes });
}));
