import { db } from '../db/connection.js';
import { toMillimes } from '../../src/data/money.js';

// What left the café without being sold, in three separate totals (never mixed): items offered to
// customers (on a ticket, at 0), staff consumption (Consommation équipe, stock only) and losses
// (stock written off). Shown side by side in the Rapport Z and the Fiche de consommation.

export interface Giveaways {
  offered: { count: number; valueMil: number };
  staff: { count: number; items: number; costMil: number };
  losses: { count: number; costMil: number };
}

export const giveawaysBetween = (startIso: string, endIso: string): Giveaways => {
  const offered = db
    .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(gross_mil), 0) AS v FROM pos_order_lines WHERE offered_at IS NOT NULL AND status = 'active' AND offered_at >= ? AND offered_at < ?")
    .get(startIso, endIso) as { n: number; v: number };
  const staffRows = db.prepare('SELECT items FROM internal_consumptions WHERE created_at >= ? AND created_at < ?').all(startIso, endIso) as { items: string }[];
  const staffItems = staffRows.reduce((s, r) => {
    try {
      return s + (JSON.parse(r.items) as { qty: number }[]).reduce((t, i) => t + i.qty, 0);
    } catch {
      return s;
    }
  }, 0);
  const cost = (where: string) =>
    (db
      .prepare(`SELECT COUNT(DISTINCT COALESCE(l.source_id, l.id)) AS n, COALESCE(SUM(-l.quantity_delta * p.average_cost), 0) AS c FROM stock_ledger l JOIN stock_products p ON p.id = l.product_id WHERE l.status != 'Annulé' AND l.timestamp >= ? AND l.timestamp < ? AND ${where}`)
      .get(startIso, endIso) as { n: number; c: number });
  const staffCost = cost("l.source_type = 'internal_consumption'");
  const losses = cost("l.type = 'Perte'");
  return {
    offered: { count: offered.n, valueMil: offered.v },
    staff: { count: staffRows.length, items: staffItems, costMil: toMillimes(staffCost.c) },
    losses: { count: losses.n, costMil: toMillimes(losses.c) },
  };
};
