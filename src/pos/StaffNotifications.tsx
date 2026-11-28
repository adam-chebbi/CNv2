import React, { useEffect, useRef, useState } from 'react';
import { BellRing, ClipboardList, CheckCircle2, HandPlatter, QrCode, Receipt, VolumeX, XCircle } from 'lucide-react';
import { apiGet } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { usePosEvents } from '../hooks/usePosEvents';
import { cx, time } from './ui';

// Top-bar badges of the service staff, on every screen ("Roles, flows and screens"): the count of
// actions to handle, and the person's notifications (ready to serve, waiter call, bill asked,
// cancellation decided, new QR order). A sound plays when something new arrives, different for a
// QR order and a waiter call.

type Kind = 'qr_order' | 'ready' | 'call_waiter' | 'bill' | 'cancel_approved' | 'cancel_rejected';
interface Item {
  id: string;
  kind: Kind;
  tableName: string | null;
  text: string;
  at: string;
}

const ICON: Record<Kind, React.ComponentType<{ size?: number; className?: string }>> = {
  qr_order: QrCode,
  ready: HandPlatter,
  call_waiter: BellRing,
  bill: Receipt,
  cancel_approved: CheckCircle2,
  cancel_rejected: XCircle,
};

// One audio context for the page. Browsers keep it suspended until a user gesture: the
// "Activer le son" button resumes it, and stays visible while sound is blocked.
let audio: AudioContext | null = null;
const audioCtx = (): AudioContext | null => {
  try {
    audio ??= new AudioContext();
    return audio;
  } catch {
    return null;
  }
};
// Each kind of alert has its own sound, so staff know what happened without looking:
// - new QR order: a soft rising three-note chime (do-mi-sol);
// - waiter call: an insistent bell, two quick high double rings;
// - anything else (ready to serve, bill, cancellation decided): one short beep.
type Note = { freq: number; at: number; dur: number; wave: OscillatorType; gain: number };
const SOUNDS: Record<'qr_order' | 'call_waiter' | 'other', Note[]> = {
  qr_order: [
    { freq: 1047, at: 0, dur: 0.18, wave: 'sine', gain: 0.35 },
    { freq: 1319, at: 0.16, dur: 0.18, wave: 'sine', gain: 0.35 },
    { freq: 1568, at: 0.32, dur: 0.4, wave: 'sine', gain: 0.35 },
  ],
  call_waiter: [0, 0.14, 0.5, 0.64].map((at) => ({ freq: 1760, at, dur: 0.1, wave: 'square' as OscillatorType, gain: 0.18 })),
  other: [{ freq: 880, at: 0, dur: 0.15, wave: 'sine', gain: 0.3 }],
};
const PRIORITY: (keyof typeof SOUNDS)[] = ['call_waiter', 'qr_order', 'other'];
const lastPlayed: Partial<Record<keyof typeof SOUNDS, number>> = {};
const play = (sound: keyof typeof SOUNDS) => {
  const ctx = audioCtx();
  // Several events of the same kind within a few seconds play one sound, not a burst.
  if (!ctx || ctx.state !== 'running' || Date.now() - (lastPlayed[sound] ?? 0) < 3000) return;
  lastPlayed[sound] = Date.now();
  const t0 = ctx.currentTime;
  for (const n of SOUNDS[sound]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = n.wave;
    o.frequency.value = n.freq;
    // Short fade in and out so the notes don't click.
    g.gain.setValueAtTime(0, t0 + n.at);
    g.gain.linearRampToValueAtTime(n.gain, t0 + n.at + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + n.at + n.dur);
    o.connect(g).connect(ctx.destination);
    o.start(t0 + n.at);
    o.stop(t0 + n.at + n.dur + 0.02);
  }
};
const soundFor = (kind: Kind): keyof typeof SOUNDS => (kind === 'qr_order' || kind === 'call_waiter' ? kind : 'other');

export const StaffNotifications: React.FC<{ onOpen: (subId: string) => void }> = ({ onOpen }) => {
  const { hasPermission } = useAuth();
  const isStaff = ['floor:view', 'orders:take', 'actions:view', 'cancel:request'].some((k) => hasPermission(k));
  const [items, setItems] = useState<Item[]>([]);
  const [actionsCount, setActionsCount] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(() => audioCtx()?.state !== 'running');
  const known = useRef<Set<string> | null>(null);

  // Tab title shows the count while the tab is in the background.
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, '');
    document.title = items.length > 0 ? `(${items.length}) ${base}` : base;
  }, [items.length]);

  const load = async () => {
    if (!isStaff) return;
    try {
      const r = await apiGet<{ items: Item[]; actionsCount: number | null }>('/pos/my-notifications');
      if (known.current) {
        // A call and a QR order arriving together play both sounds, one after the other.
        const fresh = new Set(r.items.filter((i) => !known.current!.has(i.id)).map((i) => soundFor(i.kind)));
        PRIORITY.filter((s) => fresh.has(s)).forEach((s, i) => window.setTimeout(() => play(s), i * 1200));
      }
      known.current = new Set(r.items.map((i) => i.id));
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

  if (!isStaff) return null;
  return (
    <div className="relative flex items-center gap-1.5">
      {soundBlocked && (
        <button
          onClick={() => void audioCtx()?.resume().then(() => setSoundBlocked(audioCtx()?.state !== 'running'))}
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
          className="relative inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] justify-center px-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800"
        >
          <ClipboardList size={15} />
          <span className="hidden sm:inline">Actions</span>
          <span className={cx('min-w-[20px] px-1 rounded-full text-[11px] font-bold text-center', actionsCount > 0 ? 'bg-red-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-500')}>{actionsCount}</span>
        </button>
      )}
      <button
        onClick={() => setOpen(!open)}
        title="Mes notifications"
        aria-label={`Mes notifications (${items.length})`}
        className="relative w-11 h-11 flex items-center justify-center rounded-xl border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800"
      >
        <BellRing size={16} />
        {items.length > 0 && <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">{items.length}</span>}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-2 z-50 w-[min(22rem,calc(100vw-2rem))] max-h-[70vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#151D2A] border border-gray-100 dark:border-gray-800 shadow-xl p-2">
            <p className="px-2 py-1.5 text-xs font-semibold text-gray-500">Mes notifications</p>
            {items.length === 0 ? (
              <p className="px-2 py-6 text-sm text-center text-gray-400">Rien à signaler.</p>
            ) : (
              <ul>
                {items.map((i) => {
                  const Icon = ICON[i.kind];
                  return (
                    <li key={i.id}>
                      <button
                        onClick={() => {
                          setOpen(false);
                          onOpen(i.kind === 'cancel_approved' || i.kind === 'cancel_rejected' ? 'pos_cancellations' : 'pos_floor');
                        }}
                        className="w-full flex items-start gap-2.5 p-2 rounded-xl text-left hover:bg-gray-50 dark:hover:bg-gray-800"
                      >
                        <Icon size={18} className={cx('shrink-0 mt-0.5', i.kind === 'cancel_rejected' || i.kind === 'call_waiter' ? 'text-red-500' : i.kind === 'bill' ? 'text-amber-500' : i.kind === 'qr_order' ? 'text-blue-600' : 'text-emerald-600')} />
                        <span className="text-sm text-gray-800 dark:text-gray-200">
                          {i.tableName && <strong>{i.tableName} · </strong>}
                          {i.text}
                          <span className="block text-[11px] text-gray-400">{time(i.at)}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
};
