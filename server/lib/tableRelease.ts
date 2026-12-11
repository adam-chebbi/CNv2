import { db } from '../db/connection.js';
import { recordActivity } from './activity.js';
import { emitPosEvent } from './events.js';
import { runVisitClosedHooks, visitCloseBlockers } from './floorState.js';
import { currentWaiterOfTable } from './posAccess.js';
import { onSaleCompleted } from './posService.js';
import { readPosSettings } from '../routes/posCatalog.js';

// Releasing a table, by hand ("Libérer la table") or automatically once everything ordered at the
// table is paid: the table is free again for the next order. Closing the visit invalidates every
// phone that joined it (§4.1).

interface VisitRow {
  id: string;
  table_id: string;
  status: string;
  covers: number | null;
  primary_waiter_id: string | null;
  primary_waiter_name: string | null;
}

/** Closes an open visit. Run inside a transaction; the caller checked the blockers. */
export const closeVisitNow = (visitId: string, by: { id: string | null; name: string }, label = 'Table libérée'): void => {
  const visit = db.prepare('SELECT id, table_id, status, covers, primary_waiter_id, primary_waiter_name FROM visits WHERE id = ?').get(visitId) as VisitRow | undefined;
  if (!visit || visit.status !== 'open') return;
  const now = new Date().toISOString();
  const table = db.prepare('SELECT name FROM dining_tables WHERE id = ?').get(visit.table_id) as { name: string } | undefined;
  // The visit is credited to the waiter in charge at closing (§13.4).
  const waiter = currentWaiterOfTable(visit.table_id) ?? (visit.primary_waiter_name ? { id: visit.primary_waiter_id, name: visit.primary_waiter_name } : null);
  db.prepare("UPDATE visits SET status = 'closed', closed_at = ?, closed_by = ?, primary_waiter_id = ?, primary_waiter_name = ? WHERE id = ?").run(
    now,
    by.name,
    waiter?.id ?? null,
    waiter?.name ?? null,
    visit.id
  );
  db.prepare('UPDATE visit_devices SET revoked_at = ? WHERE visit_id = ? AND revoked_at IS NULL').run(now, visit.id);
  db.prepare("UPDATE service_requests SET status = 'done', done_by = ?, done_at = ? WHERE visit_id = ? AND status != 'done'").run(by.name, now, visit.id);
  // An empty bill (everything cancelled) is closed with the visit.
  db.prepare("UPDATE pos_sales SET status = 'cancelled' WHERE visit_id = ? AND status = 'open' AND total_mil = 0").run(visit.id);
  runVisitClosedHooks(visit.id, by.name);
  recordActivity('Salle', label, `${table?.name ?? 'Table'}${visit.covers ? ` — ${visit.covers} couvert(s)` : ''}`, by.name, {
    userId: by.id ?? undefined,
    entityType: 'visit',
    entityId: visit.id,
  });
};

const AUTO = { id: null, name: 'Automatique (addition réglée)' };

/**
 * The table is released on its own when: the setting is on (Réglages → Caisse & service), something
 * was paid at this visit, and nothing is left to pay or to validate. Dishes still being prepared stay
 * on the kitchen and bar screens with their table name; the table is free for the next guests.
 */
export const releaseVisitIfDone = (visitId: string): boolean => {
  if (!readPosSettings().releaseTableAfterPayment) return false;
  const visit = db.prepare("SELECT id FROM visits WHERE id = ? AND status = 'open'").get(visitId);
  if (!visit) return false;
  const paid = db.prepare("SELECT 1 FROM pos_sales WHERE visit_id = ? AND status = 'completed' LIMIT 1").get(visitId);
  if (!paid) return false;
  const openWithItems = db
    .prepare(
      `SELECT 1 FROM pos_sales s JOIN pos_orders o ON o.sale_id = s.id JOIN pos_order_lines l ON l.order_id = o.id
       WHERE s.visit_id = ? AND s.status = 'open' AND l.status = 'active' LIMIT 1`
    )
    .get(visitId);
  if (openWithItems) return false;
  if (visitCloseBlockers(visitId).length > 0) return false;
  closeVisitNow(visitId, AUTO, 'Table libérée automatiquement');
  emitPosEvent({ type: 'floor.changed' });
  emitPosEvent({ type: 'actions.changed' });
  return true;
};

// The bill of a table is fully paid: release it when nothing is left.
onSaleCompleted((sale) => {
  if (sale.visit_id) releaseVisitIfDone(sale.visit_id);
});
