import { useEffect, useState } from 'react';
import { usePosEvents, type TableSignal } from '../../hooks/usePosEvents';
import type { LiveTable } from '../api';
import type { TableLook } from './FloorCanvas2D';

// The live service view: one look per table for the 2D and 3D plans (state colour, icon, waiting
// time, escalation) and the short animations triggered by what just happened at a table.

type State = 'free' | 'busy' | 'reserved' | 'pending' | 'call' | 'bill' | 'locked';

export const LOOK_COLORS: Record<State, { fill: string; stroke: string; halo: string | null }> = {
  free: { fill: '#ecfdf5', stroke: '#34d399', halo: null },
  busy: { fill: '#e0f2fe', stroke: '#0ea5e9', halo: '#0ea5e9' },
  reserved: { fill: '#ede9fe', stroke: '#8b5cf6', halo: '#8b5cf6' },
  pending: { fill: '#ffedd5', stroke: '#f97316', halo: '#f97316' },
  call: { fill: '#fee2e2', stroke: '#ef4444', halo: '#ef4444' },
  bill: { fill: '#fef9c3', stroke: '#eab308', halo: '#eab308' },
  locked: { fill: '#f3f4f6', stroke: '#d1d5db', halo: null },
};

const stateOf = (t: LiveTable): State => {
  if (!t.accessible) return 'locked';
  if (t.waiterCalled) return 'call';
  if (t.pendingOrders > 0) return 'pending';
  if (t.billRequested) return 'bill';
  if (t.visit) return 'busy';
  if (t.upcomingReservation) return 'reserved';
  return 'free';
};

const minutesSince = (iso: string | null | undefined, now: number): number | null => (iso ? Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000)) : null);
const short = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`);
// Escalation after a few minutes without anyone acting: 1 = orange, 2 = red.
const level = (m: number | null, warn: number, alert: number): 0 | 1 | 2 => (m === null ? 0 : m >= alert ? 2 : m >= warn ? 1 : 0);

export interface SignalFx {
  signal: TableSignal;
  at: number;
}

export const buildTableLook = (live: LiveTable | undefined, now: number, fx?: SignalFx | null, focus?: boolean): TableLook => {
  if (!live) return { fill: '#fff', stroke: '#999' };
  const state = stateOf(live);
  const c = LOOK_COLORS[state];
  const lines: string[] = [];
  let icon: TableLook['icon'] = undefined;
  let lvl: 0 | 1 | 2 = 0;
  let badge: string | undefined;

  if (live.accessible) {
    if (state === 'call') {
      const m = minutesSince(live.callSince, now);
      icon = 'call';
      lvl = level(m, 2, 5);
      badge = m !== null ? short(m) : undefined;
      lines.push(live.callReason ? `Appel · ${live.callReason}` : 'Appel serveur');
    } else if (state === 'pending') {
      const m = minutesSince(live.pendingSince, now);
      icon = 'qr';
      lvl = level(m, 3, 6);
      badge = live.pendingOrders > 1 ? `${live.pendingOrders}` : m !== null ? short(m) : undefined;
      lines.push('Commande QR à valider');
    } else if (state === 'bill') {
      const m = minutesSince(live.billSince, now);
      icon = 'bill';
      lvl = level(m, 5, 10);
      badge = m !== null ? short(m) : undefined;
      lines.push(live.billReason ? `Addition · ${live.billReason}` : 'Addition demandée');
    } else if ((live.readyCount ?? 0) > 0) {
      const m = minutesSince(live.readySince, now);
      icon = 'ready';
      lvl = level(m, 2, 4);
      badge = `${live.readyCount}`;
      lines.push(`${live.readyCount} prêt${(live.readyCount ?? 0) > 1 ? 's' : ''} à servir`);
    } else if (state === 'busy') {
      lines.push(`${short(minutesSince(live.visit?.openedAt, now) ?? 0)}${live.visit?.covers ? ` · ${live.visit.covers} p.` : ''}`);
      if (live.longOpen) {
        icon = 'long';
        lvl = 1;
        lines.push('Ouverte longtemps');
      }
    } else if (state === 'reserved' && live.upcomingReservation) {
      icon = 'reserved';
      lines.push(`Résa ${live.upcomingReservation.time}`);
    }
  }
  const stroke = lvl === 2 ? '#dc2626' : lvl === 1 ? '#ea580c' : live.longOpen && live.accessible && state === 'busy' ? '#d97706' : c.stroke;
  return {
    fill: c.fill,
    stroke,
    halo: lvl === 2 ? '#dc2626' : c.halo,
    pulse: state === 'call' || lvl === 2,
    lines,
    dim: state === 'locked',
    icon,
    level: lvl,
    badge,
    fx: fx && now - fx.at < 7000 ? fx : null,
    focus,
  };
};

/** The last signal of each table (QR order, call, bill, dish ready, guests seated), for ~7 seconds. */
export const useTableSignals = (): Record<string, SignalFx> => {
  const [signals, setSignals] = useState<Record<string, SignalFx>>({});
  usePosEvents(['table.signal'], (e) => {
    if (!e?.tableId || !e.signal) return;
    setSignals((s) => ({ ...s, [e.tableId!]: { signal: e.signal!, at: Date.now() } }));
  }, 3_600_000);
  // Forget old ones so the plan stops animating.
  useEffect(() => {
    const id = window.setInterval(() => {
      setSignals((s) => {
        const now = Date.now();
        const kept: Record<string, SignalFx> = Object.fromEntries((Object.entries(s) as [string, SignalFx][]).filter(([, v]) => now - v.at < 8000));
        return Object.keys(kept).length === Object.keys(s).length ? s : kept;
      });
    }, 2000);
    return () => window.clearInterval(id);
  }, []);
  return signals;
};

const FOCUS_KEY = 'cn_focus_table';
/** "Voir sur le plan" from Actions à traiter: the plan opens on that table and highlights it. */
export const focusTableOnPlan = (tableId: string): void => {
  try {
    sessionStorage.setItem(FOCUS_KEY, JSON.stringify({ tableId, at: Date.now() }));
  } catch {
    /* the plan simply opens */
  }
  window.dispatchEvent(new CustomEvent('cn:open-pos', { detail: 'pos_floor' }));
  window.dispatchEvent(new CustomEvent('cn:focus-table', { detail: tableId }));
};
export const takeFocusedTable = (): string | null => {
  try {
    const raw = sessionStorage.getItem(FOCUS_KEY);
    sessionStorage.removeItem(FOCUS_KEY);
    const v = raw ? (JSON.parse(raw) as { tableId: string; at: number }) : null;
    return v && Date.now() - v.at < 15_000 ? v.tableId : null;
  } catch {
    return null;
  }
};
