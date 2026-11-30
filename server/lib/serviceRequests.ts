import { randomUUID } from 'node:crypto';
import { db } from '../db/connection.js';
import { registerTableStateProvider } from './floorState.js';

export type ServiceRequestType = 'call_waiter' | 'bill';

// Why the guest called, chosen on the phone, so the waiter brings the right thing in one trip.
export const CALL_REASONS = {
  water: 'Eau',
  sugar: 'Sucre',
  napkins: 'Serviettes',
  order: 'Commander',
  bill_cash: 'Addition — espèces',
  bill_card: 'Addition — carte',
  other: 'Autre demande',
} as const;
export type CallReason = keyof typeof CALL_REASONS;
export const reasonLabel = (reasons: string | null | undefined): string | null =>
  reasons ? reasons.split(',').map((r) => CALL_REASONS[r as CallReason] ?? r).join(', ') : null;
// Several taps with different reasons are kept together: "Eau, Sucre".
const mergeReasons = (current: string | null, next: string | null | undefined): string | null => {
  if (!next) return current;
  const set = new Set((current ?? '').split(',').filter(Boolean));
  set.add(next);
  return [...set].join(',');
};

export interface ServiceRequestRow {
  id: string;
  visit_id: string;
  table_id: string;
  type: ServiceRequestType;
  status: 'open' | 'in_progress' | 'done';
  press_count: number;
  reason: string | null;
  created_at: string;
  taken_by: string | null;
  taken_at: string | null;
  done_by: string | null;
  done_at: string | null;
}

export const serializeServiceRequest = (r: ServiceRequestRow) => ({
  id: r.id,
  visitId: r.visit_id,
  tableId: r.table_id,
  type: r.type,
  status: r.status,
  pressCount: r.press_count,
  reason: r.reason,
  reasonLabel: reasonLabel(r.reason),
  createdAt: r.created_at,
  takenBy: r.taken_by,
  takenAt: r.taken_at,
  doneBy: r.done_by,
  doneAt: r.done_at,
});

// Repeated taps while a request of the same type is active are grouped (§10.1).
export const createServiceRequest = (visitId: string, tableId: string, type: ServiceRequestType, reason?: CallReason | null) => {
  const active = db.prepare("SELECT * FROM service_requests WHERE visit_id = ? AND type = ? AND status != 'done'").get(visitId, type) as ServiceRequestRow | undefined;
  if (active) {
    const reasons = mergeReasons(active.reason, reason);
    db.prepare('UPDATE service_requests SET press_count = press_count + 1, reason = ? WHERE id = ?').run(reasons, active.id);
    return serializeServiceRequest({ ...active, press_count: active.press_count + 1, reason: reasons });
  }
  const id = randomUUID();
  db.prepare("INSERT INTO service_requests (id, visit_id, table_id, type, status, reason, created_at) VALUES (?, ?, ?, ?, 'open', ?, ?)").run(
    id,
    visitId,
    tableId,
    type,
    reason ?? null,
    new Date().toISOString()
  );
  return serializeServiceRequest(db.prepare('SELECT * FROM service_requests WHERE id = ?').get(id) as ServiceRequestRow);
};

// Floor plan colours: waiter called, bill requested.
// Floor plan colours: waiter called, bill requested, since when and why (escalation, reason shown).
registerTableStateProvider((_tableId, visitId) => {
  if (!visitId) {
    const call = db.prepare("SELECT created_at, reason FROM table_calls WHERE table_id = ? AND status != 'done' ORDER BY created_at LIMIT 1").get(_tableId) as { created_at: string; reason: string | null } | undefined;
    return { waiterCalled: Boolean(call), billRequested: false, callSince: call?.created_at ?? null, callReason: call ? reasonLabel(call.reason) : null };
  }
  const rows = db.prepare("SELECT type, created_at, reason FROM service_requests WHERE visit_id = ? AND status != 'done' ORDER BY created_at").all(visitId) as { type: ServiceRequestType; created_at: string; reason: string | null }[];
  const call = rows.find((r) => r.type === 'call_waiter');
  const bill = rows.find((r) => r.type === 'bill');
  return {
    waiterCalled: Boolean(call),
    billRequested: Boolean(bill),
    callSince: call?.created_at ?? null,
    callReason: call ? reasonLabel(call.reason) : null,
    billSince: bill?.created_at ?? null,
    billReason: bill ? reasonLabel(bill.reason) : null,
  };
});
