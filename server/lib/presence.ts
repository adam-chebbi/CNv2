import { randomUUID } from 'node:crypto';
import { db } from '../db/connection.js';
import { tunisClock } from '../../src/data/pricing.js';

// One person = one HR employee record (+ optionally one login, users.employee_id). Clocking in at
// the till writes that person's presence in the HR planning: "Présent", or "Retard" when the
// arrival is later than the planned shift's start plus a tolerance. A day already marked as worked
// keeps its first status; corrections stay in the timeclock history.

const LATE_TOLERANCE_MIN = 10;
const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
};

export const employeeOfUser = (userId: string): string | null =>
  (db.prepare('SELECT employee_id FROM users WHERE id = ?').get(userId) as { employee_id: string | null } | undefined)?.employee_id ?? null;

export const recordArrivalPresence = (userId: string, atIso: string, by: string): { status: string } | null => {
  const employeeId = employeeOfUser(userId);
  if (!employeeId) return null;
  const { date, time } = tunisClock(new Date(atIso));
  const existing = db.prepare('SELECT id, status, shift_ids, note FROM day_records WHERE employee_id = ? AND date = ?').get(employeeId, date) as
    | { id: string; status: string; shift_ids: string; note: string | null }
    | undefined;
  if (existing && ['Présent', 'Retard', 'Doublage'].includes(existing.status)) return { status: existing.status };
  const shiftIds: string[] = existing ? JSON.parse(existing.shift_ids || '[]') : [];
  const starts = shiftIds
    .map((id) => (db.prepare('SELECT start_time FROM shifts WHERE id = ?').get(id) as { start_time: string } | undefined)?.start_time)
    .filter((t): t is string => Boolean(t))
    .sort();
  const late = starts.length > 0 && toMinutes(time) > toMinutes(starts[0]) + LATE_TOLERANCE_MIN;
  const status = late ? 'Retard' : 'Présent';
  const note = [existing?.note, `Pointé à ${time}${existing && existing.status === 'Repos' ? ' (jour de repos)' : ''}`].filter(Boolean).join(' · ');
  const now = new Date().toISOString();
  if (existing) {
    db.prepare('UPDATE day_records SET status = ?, note = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(status, note, now, by, existing.id);
  } else {
    db.prepare('INSERT INTO day_records (id, employee_id, date, status, shift_ids, recurring_plan_id, note, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)').run(
      randomUUID(), employeeId, date, status, '[]', note, now, by
    );
  }
  return { status };
};
