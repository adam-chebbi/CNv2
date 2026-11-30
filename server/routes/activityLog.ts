import { Router } from 'express';
import { db } from '../db/connection.js';
import { asyncHandler } from '../middleware/errors.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import type { ActivityLogEntry } from '../../src/data/activityLog.js';

interface LogRow { id: string; timestamp: string; user: string; module: string; action: string; description: string; entity_type?: string | null; entity_id?: string | null; before_json?: string | null; after_json?: string | null }
const parse = (v: string | null | undefined): unknown => {
  if (!v) return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};
// The one Journal: every module, with the values before / after of sensitive operations.
const rowToEntry = (r: LogRow): ActivityLogEntry => ({
  id: r.id,
  timestamp: r.timestamp,
  user: r.user,
  module: r.module,
  action: r.action,
  description: r.description,
  entity: r.entity_type ? `${r.entity_type}:${r.entity_id ?? ''}` : null,
  before: parse(r.before_json),
  after: parse(r.after_json),
});

export const activityLogRouter = Router();
activityLogRouter.use(requireAuth);

activityLogRouter.get('/', requirePermission('activity_log:view'), asyncHandler((_req, res) => {
  const rows = db.prepare('SELECT * FROM activity_log ORDER BY timestamp DESC').all() as LogRow[];
  res.json(rows.map(rowToEntry));
}));
