import type { AuthedUser } from '../middleware/auth.js';
import { db } from '../db/connection.js';
import { ApiError } from '../middleware/errors.js';

// Who may act on which table (cahier des charges §3.2 / §6.4): with tables:all, every table;
// otherwise only the tables of the sections currently assigned to the user. Enforced on reads,
// searches and actions alike — the screens only mirror it.

export const hasPermission = (user: AuthedUser, key: string): boolean => user.isSuperAdmin || user.permissions.includes(key);

export const canSeeAllTables = (user: AuthedUser): boolean => hasPermission(user, 'tables:all');

// The tables of the user's sections, adjusted by handovers at shift change: an occupied table
// handed to a colleague is theirs (and no longer the giver's) until it is released.
export const assignedTableIds = (userId: string): Set<string> => {
  const rows = db
    .prepare(
      `SELECT st.table_id FROM section_assignments sa JOIN section_tables st ON st.section_id = sa.section_id
       WHERE sa.waiter_id = ? AND sa.ends_at IS NULL`
    )
    .all(userId) as { table_id: string }[];
  const mine = new Set(rows.map((r) => r.table_id));
  const handed = db
    .prepare("SELECT table_id, primary_waiter_id FROM visits WHERE status = 'open' AND handed_over_at IS NOT NULL")
    .all() as { table_id: string; primary_waiter_id: string | null }[];
  handed.forEach((v) => {
    if (v.primary_waiter_id === userId) mine.add(v.table_id);
    else mine.delete(v.table_id);
  });
  return mine;
};

export const canAccessTable = (user: AuthedUser, tableId: string): boolean => canSeeAllTables(user) || assignedTableIds(user.id).has(tableId);

export const assertTableAccess = (user: AuthedUser, tableId: string): void => {
  if (!canAccessTable(user, tableId)) throw new ApiError(403, "Cette table n'est pas dans vos carrés.");
};

// The waiter in charge of a table right now (current section assignment), if any.
export const currentWaiterOfTable = (tableId: string): { id: string; name: string } | null => {
  const handed = db
    .prepare("SELECT primary_waiter_id AS id, primary_waiter_name AS name FROM visits WHERE table_id = ? AND status = 'open' AND handed_over_at IS NOT NULL AND primary_waiter_id IS NOT NULL")
    .get(tableId) as { id: string; name: string } | undefined;
  if (handed) return handed;
  const row = db
    .prepare(
      `SELECT sa.waiter_id AS id, sa.waiter_name AS name FROM section_tables st
       JOIN section_assignments sa ON sa.section_id = st.section_id AND sa.ends_at IS NULL
       WHERE st.table_id = ?`
    )
    .get(tableId) as { id: string; name: string } | undefined;
  return row ?? null;
};
