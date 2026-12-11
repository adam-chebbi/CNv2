import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/connection.js';
import { asyncHandler } from '../middleware/errors.js';
import { requireAnyPermission, requireAuth, type AuthedUser } from '../middleware/auth.js';
import { hasPermission } from '../lib/posAccess.js';
import { actionsFor, type ActionItem } from './serviceDesk.js';
import { computeInsightAlerts } from './insights.js';
import { tunisClock } from '../../src/data/pricing.js';

// One alert feed. Live service (QR orders, calls, cancellations, refunds, tables and sessions open
// too long) is handled in "Actions à traiter"; stock, purchases and cash in "Prévisions & alertes".
// The home page shows the feed as cards; "Notifications & Alertes" is its history (alert_log):
// when each alert appeared and when it was resolved, not a separate source.

export const alertsRouter = Router();
alertsRouter.use(requireAuth);

export interface FeedAlert {
  key: string;
  group: 'service' | 'stock';
  level: 'high' | 'medium';
  title: string;
  detail: string;
  count: number;
  target: 'pos_actions' | 'pos_insights';
}

const SERVICE_LABELS: Record<ActionItem['kind'], [string, string, 'high' | 'medium']> = {
  qr_order: ['commande QR à valider', 'commandes QR à valider', 'high'],
  call_waiter: ['appel serveur', 'appels serveur', 'high'],
  bill: ['addition demandée', 'additions demandées', 'medium'],
  cancellation: ['annulation à décider', 'annulations à décider', 'medium'],
  refund: ['remboursement à décider', 'remboursements à décider', 'medium'],
  reservation: ['réservation à traiter', 'réservations à traiter', 'medium'],
  feedback: ['avis client à traiter', 'avis clients à traiter', 'medium'],
  missing_covers: ['table sans couverts', 'tables sans couverts', 'medium'],
  offline_sale: ['vente hors ligne à vérifier', 'ventes hors ligne à vérifier', 'medium'],
  stale_session: ['session de caisse trop longue', 'sessions de caisse trop longues', 'high'],
  long_table: ['table ouverte trop longtemps', 'tables ouvertes trop longtemps', 'medium'],
  late_arrival: ['arrivée en retard', 'arrivées en retard', 'high'],
};
// Pure service flow (they come and go within minutes): shown live, not kept in the history.
const LIVE_ONLY = new Set(['qr_order', 'call_waiter', 'bill']);

const today = () => tunisClock(new Date()).date;

const stockAndPurchases = (): FeedAlert[] => {
  const out: FeedAlert[] = computeInsightAlerts().map((a) => ({
    key: `insight:${a.kind}:${a.title}`,
    group: 'stock',
    level: a.level,
    title: a.title,
    detail: a.detail,
    count: 1,
    target: 'pos_insights',
  }));
  const overdue = db
    .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(amount_ttc - amount_paid), 0) AS due FROM supplier_invoices WHERE amount_paid < amount_ttc - 0.0005 AND due_date < ?')
    .get(today()) as { n: number; due: number };
  if (overdue.n > 0) {
    out.push({ key: 'invoices:overdue', group: 'stock', level: 'high', title: `${overdue.n} facture(s) fournisseur échue(s)`, detail: `${overdue.due.toFixed(3)} DT restent à payer.`, count: overdue.n, target: 'pos_insights' });
  }
  const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const lots = db.prepare('SELECT COUNT(*) AS n FROM stock_lots WHERE quantity > 0 AND expiry_date <= ?').get(soon) as { n: number };
  if (lots.n > 0) {
    out.push({ key: 'lots:expiry', group: 'stock', level: 'medium', title: `${lots.n} lot(s) périmé(s) ou à consommer sous 3 jours`, detail: 'Voir le stock par lot.', count: lots.n, target: 'pos_insights' });
  }
  return out;
};

const seesService = (user: AuthedUser) => hasPermission(user, 'actions:view');
const seesStock = (user: AuthedUser) => hasPermission(user, 'insights:view') || hasPermission(user, 'stock:view') || hasPermission(user, 'dashboard:view');

export const alertFeedFor = (user: AuthedUser): FeedAlert[] => {
  const feed: FeedAlert[] = [];
  if (seesService(user)) {
    const byKind = new Map<ActionItem['kind'], number>();
    actionsFor(user).forEach((a) => byKind.set(a.kind, (byKind.get(a.kind) ?? 0) + 1));
    byKind.forEach((n, kind) => {
      const [one, many, level] = SERVICE_LABELS[kind] ?? [kind, kind, 'medium'];
      feed.push({ key: `service:${kind}`, group: 'service', level, title: `${n} ${n > 1 ? many : one}`, detail: 'À traiter dans « Actions à traiter ».', count: n, target: 'pos_actions' });
    });
  }
  if (seesStock(user)) feed.push(...stockAndPurchases());
  return feed.sort((a, b) => (a.level === b.level ? 0 : a.level === 'high' ? -1 : 1));
};

// Keeps alert_log in step with the feed: a new alert opens a row, a vanished one is resolved. Only
// the half of the feed the person sees can be declared resolved by their visit.
const recordHistory = (feed: FeedAlert[], scope: 'service' | 'stock' | 'all'): void => {
  const now = new Date().toISOString();
  const tracked = feed.filter((a) => !(a.group === 'service' && LIVE_ONLY.has(a.key.slice('service:'.length))));
  const open = db.prepare('SELECT id, key FROM alert_log WHERE resolved_at IS NULL').all() as { id: string; key: string }[];
  const openKeys = new Map(open.map((o) => [o.key, o.id]));
  db.transaction(() => {
    tracked.forEach((a) => {
      const id = openKeys.get(a.key);
      if (id) db.prepare('UPDATE alert_log SET last_seen_at = ?, title = ?, detail = ?, level = ? WHERE id = ?').run(now, a.title, a.detail, a.level, id);
      else {
        db.prepare('INSERT INTO alert_log (id, key, grp, level, title, detail, target, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
          randomUUID(), a.key, a.group, a.level, a.title, a.detail, a.target, now, now
        );
      }
    });
    const seen = new Set(tracked.map((a) => a.key));
    open.forEach((o) => {
      const grp = o.key.startsWith('service:') ? 'service' : 'stock';
      if (!seen.has(o.key) && (scope === 'all' || scope === grp)) db.prepare('UPDATE alert_log SET resolved_at = ? WHERE id = ?').run(now, o.id);
    });
  })();
};

alertsRouter.get('/alerts/feed', asyncHandler((req, res) => {
  const user = req.user!;
  const feed = alertFeedFor(user);
  const service = seesService(user);
  const stock = seesStock(user);
  if (service || stock) recordHistory(feed, service && stock ? 'all' : service ? 'service' : 'stock');
  res.json(feed);
}));

alertsRouter.get('/alerts/history', requireAnyPermission('actions:view', 'insights:view', 'stock:view', 'dashboard:view', 'notifications:view'), asyncHandler((req, res) => {
  const q = z.object({ status: z.enum(['open', 'resolved', 'all']).default('all') }).parse(req.query);
  const where = q.status === 'open' ? 'WHERE resolved_at IS NULL' : q.status === 'resolved' ? 'WHERE resolved_at IS NOT NULL' : '';
  const rows = db.prepare(`SELECT * FROM alert_log ${where} ORDER BY resolved_at IS NOT NULL, first_seen_at DESC LIMIT 500`).all() as {
    id: string; key: string; grp: string; level: string; title: string; detail: string; target: string; first_seen_at: string; last_seen_at: string; resolved_at: string | null;
  }[];
  res.json(
    rows.map((r) => ({ id: r.id, group: r.grp, level: r.level, title: r.title, detail: r.detail, target: r.target, firstSeenAt: r.first_seen_at, lastSeenAt: r.last_seen_at, resolvedAt: r.resolved_at }))
  );
}));
