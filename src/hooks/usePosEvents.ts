import { useEffect, useRef } from 'react';

export type PosEventType =
  | 'orders.changed'
  | 'prep.changed'
  | 'floor.changed'
  | 'actions.changed'
  | 'catalog.changed'
  | 'cash.changed'
  | 'reservations.changed'
  | 'print.changed'
  | 'display.changed'
  // Something happened at one table (animated on the floor plan): never any personal data.
  | 'table.signal';

export interface PosEvent {
  type: PosEventType;
  visitId?: string;
  orderId?: string;
  destination?: string;
  tableId?: string;
  signal?: TableSignal;
}

export type TableSignal = 'qr_order' | 'call' | 'bill' | 'ready' | 'seated';

// One event stream for the whole page, shared by every screen that listens: a browser keeps at
// most 6 connections per site over HTTP/1.1, and one stream per listener (the Caisse has several)
// used them all, leaving the data requests waiting. Opened with the first listener, closed with
// the last one.
type Listener = (event: PosEvent) => void;
const listeners = new Set<Listener>();
let shared: EventSource | null = null;
const subscribe = (listener: Listener): (() => void) => {
  listeners.add(listener);
  if (!shared && typeof EventSource !== 'undefined') {
    shared = new EventSource('/api/events', { withCredentials: true });
    shared.onmessage = (message) => {
      let event: PosEvent;
      try {
        event = JSON.parse(message.data) as PosEvent;
      } catch {
        return; // Ignore malformed frames; the periodic refresh keeps the screens correct.
      }
      listeners.forEach((l) => l(event));
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && shared) {
      shared.close();
      shared = null;
    }
  };
};

// Calls `onEvent` whenever the server announces a change of one of `types` (Server-Sent Events on
// /api/events). If the stream is unavailable (proxy, flaky network), the screen still converges:
// `onEvent` is also called every `fallbackMs` as a plain refresh.
export const usePosEvents = (types: PosEventType[], onEvent: (event: PosEvent | null) => void, fallbackMs = 20_000): void => {
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;
  const typesKey = types.join(',');

  useEffect(() => {
    const wanted = new Set(typesKey.split(','));
    const unsubscribe = subscribe((event) => {
      if (wanted.has(event.type)) handlerRef.current(event);
    });
    const timer = window.setInterval(() => handlerRef.current(null), fallbackMs);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [typesKey, fallbackMs]);
};

// One key per user intention: generate it when the cart/payment form opens, reuse it on every
// retry of that same submission, and renew it only after a success.
export const newIdempotencyKey = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
