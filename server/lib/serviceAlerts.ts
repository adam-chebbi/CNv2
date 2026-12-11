import { db } from '../db/connection.js';
import { rule } from './rules.js';

// Occupied tables that have ordered nothing for longer than the rule `table_open_alert_hours`
// (4 h by default), counted from the last order, or from the opening when nothing was ordered.
// A table that keeps ordering is busy, not forgotten: it is not signalled however long it stays.
// Used by "Actions à traiter", the plan and the cashier's reminder.

export interface IdleVisit {
  id: string;
  tableId: string;
  tableName: string;
  openedAt: string;
  lastOrderAt: string | null;
  idleSince: string;
  primaryWaiterName: string | null;
}

export const idleCutoff = (now = Date.now()): string => new Date(now - rule<number>('table_open_alert_hours') * 3600_000).toISOString();

export const idleVisits = (now = Date.now()): IdleVisit[] => {
  const rows = db
    .prepare(
      `SELECT v.id, v.opened_at, v.primary_waiter_name, t.id AS table_id, t.name AS table_name,
              (SELECT MAX(o.created_at) FROM pos_orders o WHERE o.visit_id = v.id) AS last_order_at
       FROM visits v JOIN dining_tables t ON t.id = v.table_id
       WHERE v.status = 'open'`
    )
    .all() as { id: string; opened_at: string; primary_waiter_name: string | null; table_id: string; table_name: string; last_order_at: string | null }[];
  const cutoff = idleCutoff(now);
  return rows
    .map((r) => ({
      id: r.id,
      tableId: r.table_id,
      tableName: r.table_name,
      openedAt: r.opened_at,
      lastOrderAt: r.last_order_at,
      idleSince: r.last_order_at && r.last_order_at > r.opened_at ? r.last_order_at : r.opened_at,
      primaryWaiterName: r.primary_waiter_name,
    }))
    .filter((v) => v.idleSince < cutoff)
    .sort((a, b) => a.idleSince.localeCompare(b.idleSince));
};

export const isVisitIdle = (visitId: string, now = Date.now()): boolean => {
  const r = db
    .prepare("SELECT v.opened_at, (SELECT MAX(o.created_at) FROM pos_orders o WHERE o.visit_id = v.id) AS last_order_at FROM visits v WHERE v.id = ? AND v.status = 'open'")
    .get(visitId) as { opened_at: string; last_order_at: string | null } | undefined;
  if (!r) return false;
  const since = r.last_order_at && r.last_order_at > r.opened_at ? r.last_order_at : r.opened_at;
  return since < idleCutoff(now);
};
