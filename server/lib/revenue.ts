import { db } from '../db/connection.js';
import { toMillimes } from '../../src/data/money.js';

// The one revenue function (single source of truth for the money): the till's finalised tickets,
// minus the credit notes (avoirs), plus the sales typed in or imported in the V1 screens and the
// day totals entered on "Calcul du quotidien" — the manual figures count only on days the till did
// not cover, so a day is never counted twice. Every screen showing takings reads this.

export interface DayRevenue {
  date: string;
  /** The till ran that day (a cash session was opened or a ticket was completed). */
  covered: boolean;
  ticketsMil: number;
  creditNotesMil: number;
  /** Till takings net of credit notes. */
  registerMil: number;
  /** V1 sales and day totals counted for this day (0 on covered days). */
  manualMil: number;
  /** Manual figures typed for a covered day: shown, never counted. */
  ignoredManualMil: number;
  totalMil: number;
  tickets: number;
  byMethod: { cash: number; card: number; voucher: number; credit: number; other: number };
}

export interface RevenueSummary {
  from: string;
  to: string;
  days: DayRevenue[];
  totals: Omit<DayRevenue, 'date' | 'covered'> & { coveredDays: number; manualDays: number };
}

// Tunisia is UTC+1 all year (no daylight saving since 2009).
const TUNIS_DAY = "date(datetime(%s, '+1 hour'))";
const day = (col: string) => TUNIS_DAY.replace('%s', col);

const rangeBounds = (from: string, to: string): [string, string] => [
  new Date(`${from}T00:00:00+01:00`).toISOString(),
  new Date(new Date(`${to}T00:00:00+01:00`).getTime() + 86_400_000).toISOString(),
];

const eachDay = (from: string, to: string): string[] => {
  const out: string[] = [];
  const d = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  while (d <= end && out.length < 1100) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
};

const V1_METHOD: Record<string, keyof DayRevenue['byMethod']> = {
  Espèces: 'cash',
  'Carte bancaire': 'card',
  Carte: 'card',
  'Ticket resto': 'voucher',
  'Ticket restaurant': 'voucher',
};

/** The days of [from, to] on which the till ran. */
export const tillCoveredDays = (from: string, to: string): Set<string> => {
  const [start, end] = rangeBounds(from, to);
  const rows = db
    .prepare(
      `SELECT ${day('opened_at')} AS d FROM cash_sessions WHERE opened_at >= ? AND opened_at < ?
       UNION SELECT ${day('completed_at')} FROM pos_sales WHERE status = 'completed' AND completed_at >= ? AND completed_at < ?`
    )
    .all(start, end, start, end) as { d: string }[];
  return new Set(rows.map((r) => r.d));
};

export const isTillCoveredDay = (date: string): boolean => tillCoveredDays(date, date).has(date);

export const revenueBetween = (from: string, to: string): RevenueSummary => {
  const [start, end] = rangeBounds(from, to);
  const covered = tillCoveredDays(from, to);
  const blank = (date: string): DayRevenue => ({
    date,
    covered: covered.has(date),
    ticketsMil: 0,
    creditNotesMil: 0,
    registerMil: 0,
    manualMil: 0,
    ignoredManualMil: 0,
    totalMil: 0,
    tickets: 0,
    byMethod: { cash: 0, card: 0, voucher: 0, credit: 0, other: 0 },
  });
  const days = new Map(eachDay(from, to).map((d) => [d, blank(d)]));
  const at = (d: string) => days.get(d) ?? days.set(d, blank(d)).get(d)!;

  (db.prepare(`SELECT ${day('completed_at')} AS d, COUNT(*) AS n, SUM(total_mil) AS t FROM pos_sales WHERE status = 'completed' AND completed_at >= ? AND completed_at < ? GROUP BY d`).all(start, end) as { d: string; n: number; t: number }[]).forEach((r) => {
    at(r.d).ticketsMil = r.t;
    at(r.d).tickets = r.n;
  });
  (db.prepare(`SELECT ${day('created_at')} AS d, SUM(amount_mil) AS a FROM sale_adjustments WHERE created_at >= ? AND created_at < ? GROUP BY d`).all(start, end) as { d: string; a: number }[]).forEach((r) => {
    at(r.d).creditNotesMil = r.a;
  });
  (db.prepare(`SELECT ${day('created_at')} AS d, method, SUM(amount_mil) AS a FROM pos_payments WHERE created_at >= ? AND created_at < ? GROUP BY d, method`).all(start, end) as { d: string; method: string; a: number }[]).forEach((r) => {
    const k = (['cash', 'card', 'voucher', 'credit'] as const).find((m) => m === r.method) ?? 'other';
    at(r.d).byMethod[k] += r.a;
  });

  const manual = [
    ...(db.prepare("SELECT date AS d, payment_method AS m, SUM(total_amount) AS a FROM sales_transactions WHERE status = 'Payé' AND date >= ? AND date <= ? GROUP BY d, m").all(from, to) as { d: string; m: string | null; a: number }[]),
    ...(db.prepare('SELECT revenue_date AS d, payment_method AS m, SUM(amount) AS a FROM revenue_entries WHERE revenue_date >= ? AND revenue_date <= ? GROUP BY d, m').all(from, to) as { d: string; m: string | null; a: number }[]),
  ];
  manual.forEach((r) => {
    const row = at(r.d);
    const mil = toMillimes(r.a);
    if (row.covered) {
      row.ignoredManualMil += mil;
      return;
    }
    row.manualMil += mil;
    row.byMethod[(r.m && V1_METHOD[r.m]) || 'other'] += mil;
  });

  const list = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  list.forEach((r) => {
    r.registerMil = r.ticketsMil - r.creditNotesMil;
    r.totalMil = r.registerMil + r.manualMil;
  });
  const sum = (f: (r: DayRevenue) => number) => list.reduce((s, r) => s + f(r), 0);
  return {
    from,
    to,
    days: list,
    totals: {
      ticketsMil: sum((r) => r.ticketsMil),
      creditNotesMil: sum((r) => r.creditNotesMil),
      registerMil: sum((r) => r.registerMil),
      manualMil: sum((r) => r.manualMil),
      ignoredManualMil: sum((r) => r.ignoredManualMil),
      totalMil: sum((r) => r.totalMil),
      tickets: sum((r) => r.tickets),
      byMethod: {
        cash: sum((r) => r.byMethod.cash),
        card: sum((r) => r.byMethod.card),
        voucher: sum((r) => r.byMethod.voucher),
        credit: sum((r) => r.byMethod.credit),
        other: sum((r) => r.byMethod.other),
      },
      coveredDays: list.filter((r) => r.covered).length,
      manualDays: list.filter((r) => !r.covered && r.manualMil > 0).length,
    },
  };
};

/** Best sellers by revenue, from the same sources and the same day rule as revenueBetween. */
export const topProductsBetween = (from: string, to: string, limit = 10): { name: string; qty: number; revenueMil: number }[] => {
  const [start, end] = rangeBounds(from, to);
  const covered = tillCoveredDays(from, to);
  const map = new Map<string, { name: string; qty: number; revenueMil: number }>();
  const add = (name: string, qty: number, mil: number) => {
    const cur = map.get(name) ?? { name, qty: 0, revenueMil: 0 };
    cur.qty += qty;
    cur.revenueMil += mil;
    map.set(name, cur);
  };
  (db
    .prepare(
      `SELECT l.name, SUM(l.quantity) AS q, SUM(l.gross_mil - l.item_discount_mil) AS m
       FROM pos_order_lines l JOIN pos_orders o ON o.id = l.order_id JOIN pos_sales s ON s.id = o.sale_id
       WHERE s.status = 'completed' AND s.completed_at >= ? AND s.completed_at < ? AND l.status = 'active' AND o.status = 'validated'
       GROUP BY l.name`
    )
    .all(start, end) as { name: string; q: number; m: number }[]).forEach((r) => add(r.name, r.q, r.m));
  (db.prepare("SELECT date, items FROM sales_transactions WHERE status = 'Payé' AND date >= ? AND date <= ?").all(from, to) as { date: string; items: string }[]).forEach((t) => {
    if (covered.has(t.date)) return;
    try {
      (JSON.parse(t.items) as { name: string; qty: number; price: number }[]).forEach((it) => add(it.name, it.qty, toMillimes(it.qty * it.price)));
    } catch {
      /* malformed legacy row */
    }
  });
  return [...map.values()].sort((a, b) => b.revenueMil - a.revenueMil).slice(0, limit);
};
