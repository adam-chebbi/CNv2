import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BellOff, BellRing, CheckCircle2, ClipboardList, Clock, HandPlatter, QrCode, Receipt, VolumeX, XCircle } from 'lucide-react';
import { apiGet } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { usePosEvents } from '../hooks/usePosEvents';
import { markRung, ringDue, snoozeAlerts, unlockSound, useSoundState, type AlertSound } from './alertSounds';
import { cx, time } from './ui';

// Notifications of the service staff, on every screen ("Roles, flows and screens"): the count of
// actions to handle, and the person's notifications (ready to serve, waiter call, bill asked,
// cancellation decided, new QR order, table without a new order). The server says which ones ring
// for this person (`sound`): the waiter for his tables, the till for QR orders and idle tables.
// A ringing alert repeats until it is handled, and always says why on screen.

export type NotificationKind = 'qr_order' | 'ready' | 'call_waiter' | 'bill' | 'cancel_approved' | 'cancel_rejected' | 'idle_table';
export interface StaffNotification {
  id: string;
  kind: NotificationKind;
  tableName: string | null;
  text: string;
  at: string;
  sound?: boolean;
}

const ICON: Record<NotificationKind, React.ComponentType<{ size?: number; className?: string }>> = {
  qr_order: QrCode,
  ready: HandPlatter,
  call_waiter: BellRing,
  bill: Receipt,
  cancel_approved: CheckCircle2,
  cancel_rejected: XCircle,
  idle_table: Clock,
};

// The sound of each kind, and how often it rings again while it lasts (0 = once).
const SOUND_OF: Record<NotificationKind, AlertSound> = {
  qr_order: 'qr_order',
  ready: 'ready',
  call_waiter: 'call_waiter',
  bill: 'bill',
  cancel_approved: 'other',
  cancel_rejected: 'other',
  idle_table: 'idle_table',
};
const REPEAT_MS: Record<NotificationKind, number> = {
  qr_order: 60_000,
  ready: 60_000,
  call_waiter: 60_000,
  bill: 60_000,
  cancel_approved: 0,
  cancel_rejected: 0,
  idle_table: 15 * 60_000,
};
const PRIORITY: AlertSound[] = ['call_waiter', 'qr_order', 'bill', 'ready', 'idle_table', 'other'];
const SHORT: Record<NotificationKind, string> = {
  qr_order: 'commande QR à valider',
  ready: 'prêt à servir',
  call_waiter: 'appel serveur',
  bill: 'addition demandée',
  cancel_approved: 'annulation acceptée',
  cancel_rejected: 'annulation refusée',
  idle_table: 'sans nouvelle commande',
};
const TONE: Record<NotificationKind, string> = {
  qr_order: 'text-blue-600',
  ready: 'text-emerald-600',
  call_waiter: 'text-red-500',
  bill: 'text-amber-500',
  cancel_approved: 'text-emerald-600',
  cancel_rejected: 'text-red-500',
  idle_table: 'text-amber-600',
};
const isAlert = (i: StaffNotification) => Boolean(i.sound) && REPEAT_MS[i.kind] > 0;
const targetOf = (i: StaffNotification) => (i.kind === 'cancel_approved' || i.kind === 'cancel_rejected' ? 'pos_cancellations' : 'pos_floor');

/** The person's notifications, live, with their sounds and reminders. */
export const useStaffAlerts = (enabled = true) => {
  const { hasPermission } = useAuth();
  const isStaff = enabled && ['floor:view', 'orders:take', 'actions:view', 'cancel:request', 'pos:sell'].some((k) => hasPermission(k));
  const [items, setItems] = useState<StaffNotification[]>([]);
  const [actionsCount, setActionsCount] = useState<number | null>(null);
  const first = useRef(true);

  const load = async () => {
    if (!isStaff) return;
    try {
      const r = await apiGet<{ items: StaffNotification[]; actionsCount: number | null }>('/pos/my-notifications');
      // Once-only notices already there when the screen opens are not news.
      if (first.current) markRung('staff', r.items.filter((i) => REPEAT_MS[i.kind] === 0).map((i) => i.id));
      first.current = false;
      setItems(r.items);
      setActionsCount(r.actionsCount);
    } catch {
      /* offline: keep the last state */
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStaff]);
  usePosEvents(['prep.changed', 'actions.changed', 'floor.changed', 'orders.changed'], () => void load(), 30_000);

  // Rings what is new, and again what is still waiting (every 60 s, every 15 min for idle tables).
  useEffect(() => {
    if (!isStaff) return;
    const tick = () => ringDue('staff', items.filter((i) => i.sound).map((i) => ({ id: i.id, sound: SOUND_OF[i.kind], repeatMs: REPEAT_MS[i.kind] })), PRIORITY);
    tick();
    const t = window.setInterval(tick, 5000);
    return () => window.clearInterval(t);
  }, [items, isStaff]);

  // Tab title shows the count while the tab is in the background.
  useEffect(() => {
    if (!isStaff) return;
    const base = document.title.replace(/^\(\d+\) /, '');
    document.title = items.length > 0 ? `(${items.length}) ${base}` : base;
  }, [items.length, isStaff]);

  return { isStaff, items, actionsCount, alerts: items.filter(isAlert) };
};
export type StaffAlerts = ReturnType<typeof useStaffAlerts>;

const NotificationList: React.FC<{ items: StaffNotification[]; onPick: (i: StaffNotification) => void }> = ({ items, onPick }) =>
  items.length === 0 ? (
    <p className="px-2 py-6 text-sm text-center text-gray-400">Rien à signaler.</p>
  ) : (
    <ul>
      {items.map((i) => {
        const Icon = ICON[i.kind];
        return (
          <li key={i.id}>
            <button onClick={() => onPick(i)} className={cx('w-full flex items-start gap-2.5 p-2 min-h-[44px] rounded-xl text-left hover:bg-gray-50', isAlert(i) && 'bg-red-50/60')}>
              <Icon size={18} className={cx('shrink-0 mt-0.5', TONE[i.kind])} />
              <span className="text-sm text-gray-800">
                {i.tableName && <strong>{i.tableName} · </strong>}
                {i.text}
                <span className="block text-[11px] text-gray-400">{time(i.at)}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );

/**
 * The band on top of the service screens while alerts ring: how many, and why (« T4 — appel
 * serveur »). It stays as long as the cause exists; « Couper 2 min » silences the sound only.
 */
export const StaffAlertBanner: React.FC<{ alerts: StaffAlerts; onOpen?: (subId: string) => void }> = ({ alerts, onOpen }) => {
  const sound = useSoundState();
  const list = alerts.alerts;
  if (list.length === 0 && !(sound.blocked && alerts.isStaff)) return null;
  const reasons = list.slice(0, 3).map((i) => `${i.tableName ? `${i.tableName} — ` : ''}${SHORT[i.kind]}`);
  return (
    <div role="alert" className={cx('shrink-0 flex flex-wrap items-center gap-2 px-2 sm:px-3 py-1.5 border-b', list.length > 0 ? 'bg-red-600 text-white border-red-700' : 'bg-amber-50 text-amber-900 border-amber-200')}>
      {list.length > 0 && (
        <button onClick={() => onOpen?.(targetOf(list[0]))} className="flex-1 min-w-0 min-h-[44px] flex items-center gap-2 text-left cursor-pointer">
          <BellRing size={18} className="shrink-0 animate-pulse" />
          <span className="min-w-0 text-xs sm:text-sm font-semibold leading-tight line-clamp-2">
            {list.length} alerte{list.length > 1 ? 's' : ''} : {reasons.join(' · ')}
            {list.length > 3 ? ` · +${list.length - 3}` : ''}
          </span>
        </button>
      )}
      {sound.blocked ? (
        <button onClick={() => void unlockSound()} className={cx('inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl text-sm font-bold cursor-pointer', list.length > 0 ? 'bg-white text-red-700' : 'bg-amber-500 text-white')}>
          <VolumeX size={16} /> Activer le son
        </button>
      ) : sound.snoozeLeft > 0 ? (
        <span className="inline-flex items-center gap-1.5 min-h-[44px] px-3 text-sm font-semibold"><BellOff size={16} /> Son coupé {Math.ceil(sound.snoozeLeft / 1000)} s</span>
      ) : (
        list.length > 0 && (
          <button onClick={() => snoozeAlerts(2)} className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl bg-white/15 hover:bg-white/25 text-sm font-bold cursor-pointer">
            <BellOff size={16} /> Couper 2 min
          </button>
        )
      )}
    </div>
  );
};

/**
 * Badges of the top bar (or of the Caisse menu, `rail`): actions to handle and the person's
 * notifications. Pass `alerts` when the screen already follows them, so they are loaded once.
 */
export const StaffNotifications: React.FC<{ onOpen: (subId: string) => void; alerts?: StaffAlerts; rail?: boolean }> = ({ onOpen, alerts, rail = false }) => {
  const own = useStaffAlerts(!alerts);
  const { isStaff, items, actionsCount } = alerts ?? own;
  const sound = useSoundState();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);

  if (!isStaff) return null;
  const pick = (i: StaffNotification) => {
    setOpen(false);
    onOpen(targetOf(i));
  };

  if (rail) {
    const railBtn = 'relative w-full min-h-[48px] md:min-h-[56px] rounded-2xl flex flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-semibold leading-tight text-gray-300 hover:bg-white/5 hover:text-white cursor-pointer';
    const pos = anchor.current?.getBoundingClientRect();
    return (
      <>
        {sound.blocked && (
          <button onClick={() => void unlockSound()} className={cx(railBtn, 'text-amber-300')} title="Le navigateur bloque le son des alertes" aria-label="Activer le son">
            <VolumeX size={20} /> <span className="hidden md:block">Son</span>
          </button>
        )}
        {actionsCount !== null && (
          <button onClick={() => onOpen('pos_actions')} className={railBtn} title="Actions à traiter" aria-label={`Actions à traiter (${actionsCount})`}>
            <ClipboardList size={20} /> <span className="hidden md:block">Actions</span>
            {actionsCount > 0 && <span className="absolute top-1 right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">{actionsCount}</span>}
          </button>
        )}
        <button ref={anchor} onClick={() => setOpen(!open)} className={railBtn} title="Mes notifications" aria-label={`Mes notifications (${items.length})`} aria-expanded={open}>
          <BellRing size={20} /> <span className="hidden md:block">Alertes</span>
          {items.length > 0 && <span className="absolute top-1 right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">{items.length}</span>}
        </button>
        {open &&
          createPortal(
            <>
              <div className="fixed inset-0 z-[60]" onClick={() => setOpen(false)} />
              <div
                className="fixed z-[61] w-[min(22rem,calc(100vw-5rem))] max-h-[70dvh] overflow-y-auto rounded-2xl bg-white border border-gray-100 shadow-xl p-2"
                style={{ left: (pos?.right ?? 64) + 8, bottom: Math.max(8, window.innerHeight - (pos?.bottom ?? window.innerHeight - 8)) }}
              >
                <p className="px-2 py-1.5 text-xs font-semibold text-gray-500">Mes notifications</p>
                <NotificationList items={items} onPick={pick} />
              </div>
            </>,
            document.body
          )}
      </>
    );
  }

  return (
    <div className="relative flex items-center gap-1.5">
      {sound.blocked && (
        <button
          onClick={() => void unlockSound()}
          title="Le navigateur bloque le son des alertes"
          className="inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] justify-center px-2.5 rounded-xl border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-800 hover:bg-amber-100"
        >
          <VolumeX size={15} /> <span className="hidden sm:inline">Activer le son</span>
        </button>
      )}
      {actionsCount !== null && (
        <button
          onClick={() => onOpen('pos_actions')}
          title="Actions à traiter"
          className="relative inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] justify-center px-2.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50"
        >
          <ClipboardList size={15} />
          <span className="hidden sm:inline">Actions</span>
          <span className={cx('min-w-[20px] px-1 rounded-full text-[11px] font-bold text-center', actionsCount > 0 ? 'bg-red-600 text-white' : 'bg-gray-100 text-gray-500')}>{actionsCount}</span>
        </button>
      )}
      <button
        onClick={() => setOpen(!open)}
        title="Mes notifications"
        aria-label={`Mes notifications (${items.length})`}
        className="relative w-11 h-11 flex items-center justify-center rounded-xl border border-gray-200 text-gray-700 hover:bg-gray-50"
      >
        <BellRing size={16} />
        {items.length > 0 && <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">{items.length}</span>}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-2 z-50 w-[min(22rem,calc(100vw-2rem))] max-h-[70vh] overflow-y-auto rounded-2xl bg-white border border-gray-100 shadow-xl p-2">
            <p className="px-2 py-1.5 text-xs font-semibold text-gray-500">Mes notifications</p>
            <NotificationList items={items} onPick={pick} />
          </div>
        </>
      )}
    </div>
  );
};
