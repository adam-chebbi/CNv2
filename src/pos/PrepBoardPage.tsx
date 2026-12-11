import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, BarChart3, BellOff, BellRing, HelpCircle, LogOut, Maximize, Menu, Minimize, MoreHorizontal, PackageX, ChefHat, Coffee, History, Layers, Moon, Printer, Sun, Timer, VolumeX, ZoomIn, ZoomOut } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { useFullscreen, useWakeLock } from './caisse/CaisseShell';
import { isAlarming, type PrepAlert } from '../data/prepAlerts';
import { playSound, ringDue, snoozeAlerts, unlockSound, useSoundState } from './alertSounds';
import { apiGet } from '../api/client';
import { usePosEvents } from '../hooks/usePosEvents';
import { posApi, type PrepStatus } from './api';
import { PrintStatusBanner } from './PrintersPage';
import { printDocument } from './ticket';
import { Badge, Btn, cx, elapsed, Empty, ErrorNote, Loading, Modal, time, useAction, useLoader, useNow } from './ui';

// Écrans cuisine et bar (cahier des charges §5, amélioration 06). No price is ever shown here.
// Keyboard / bump bar: ← → ↑ ↓ select a ticket · Entrée advance · Retour arrière undo one step
// · P print the ticket · C combined view.

interface BoardLine {
  id: string;
  name: string;
  quantity: number;
  variant: string | null;
  extras: string[];
  instruction: string | null;
  status: PrepStatus;
  cancellationRequested: boolean;
  targetMinutes: number | null;
  allergyNote: boolean;
  allergens: string[];
  // Since when the line is in its state, and when its looping alarm starts (src/data/prepAlerts.ts).
  statusSince?: string;
  alertAt?: string;
  expectedMinutes?: number;
  alertReason?: PrepAlert['reason'];
}
interface BoardTicket {
  id: string;
  label: string;
  orderNumber: number;
  pickupNumber: number | null;
  sentAt: string;
  waiter: string | null;
  urgent: boolean;
  lines: BoardLine[];
}

const COLUMNS: { status: PrepStatus; title: string; next: PrepStatus; previous: PrepStatus | null; action: string }[] = [
  { status: 'to_prepare', title: 'À préparer', next: 'in_progress', previous: null, action: 'Commencer' },
  { status: 'in_progress', title: 'En préparation', next: 'ready', previous: 'to_prepare', action: 'Prête' },
  { status: 'ready', title: 'Prête', next: 'served', previous: 'in_progress', action: 'Servie' },
];

// Without a target time for the product: the station's rule (Paramètres → règles), orange at half.
const DEFAULT_LATE = { kitchen: 20, bar: 10 };

const PREFS_KEY = 'cn_kds_prefs';
const readPrefs = (): { dark: boolean; scale: number } => {
  try {
    const { dark = false, scale = 1 } = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as { dark?: boolean; scale?: number };
    return { dark, scale };
  } catch {
    return { dark: false, scale: 1 };
  }
};

const minutesSince = (iso: string | undefined, now: number) => (iso ? Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000)) : 0);
const dur = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`);
const ALARM_TEXT: Record<PrepAlert['reason'], (m: number) => string> = {
  waiting: (m) => `attend depuis ${dur(m)} (à préparer)`,
  slow: (m) => `en préparation depuis ${dur(m)}, plus que prévu`,
  not_served: (m) => `prête depuis ${dur(m)}, pas servie`,
};
const lineAlarming = (l: BoardLine, now: number) => Boolean(l.alertAt) && isAlarming({ alertAt: l.alertAt! }, now);

// Under each line: the expected time, the countdown while it is being made, how long it waits.
const lineClock = (l: BoardLine, now: number): string | null => {
  if (!l.statusSince) return null;
  const expected = l.expectedMinutes ?? l.targetMinutes;
  if (l.status === 'to_prepare') return expected ? `Prévu ${expected} min` : null;
  if (l.status === 'in_progress' && expected) {
    const left = Math.ceil((Date.parse(l.statusSince) + expected * 60_000 - now) / 60_000);
    return left > 0 ? `Reste ${left} min sur ${expected}` : `Dépassé de ${dur(-left)} (prévu ${expected} min)`;
  }
  if (l.status === 'ready') return `Prête depuis ${dur(minutesSince(l.statusSince, now))}`;
  return null;
};

const columnOf = (t: BoardTicket): PrepStatus => {
  const statuses = t.lines.map((l) => l.status);
  if (statuses.includes('to_prepare')) return 'to_prepare';
  if (statuses.includes('in_progress')) return 'in_progress';
  return 'ready';
};

// Lateness against each product's own target time (the slowest line decides).
const lateness = (t: BoardTicket, now: number, defaultLate: number): 'ok' | 'warn' | 'late' => {
  const minutes = (now - Date.parse(t.sentAt)) / 60_000;
  let level: 'ok' | 'warn' | 'late' = 'ok';
  t.lines.forEach((l) => {
    const late = l.targetMinutes ?? defaultLate;
    const warn = l.targetMinutes ? l.targetMinutes * 0.75 : defaultLate / 2;
    if (minutes >= late) level = 'late';
    else if (minutes >= warn && level === 'ok') level = 'warn';
  });
  return level;
};

const PrepBoardScreen: React.FC<{ destination: 'kitchen' | 'bar' }> = ({ destination }) => {
  const board = useLoader(() => apiGet<{ tickets: BoardTicket[] }>(`/pos/prep/${destination}`), [destination]);
  const rules = useLoader(() => apiGet<Record<string, number | boolean>>('/pos/rules/values'), []);
  const defaultLate = Number(rules.data?.[destination === 'kitchen' ? 'prep_late_kitchen' : 'prep_late_bar'] ?? DEFAULT_LATE[destination]);
  const [prefs, setPrefsState] = useState(readPrefs);
  const [combined, setCombined] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [panel, setPanel] = useState<'recent' | 'metrics' | 'stock' | null>(null);
  const [tools, setTools] = useState(false);
  const [mobileCol, setMobileCol] = useState<PrepStatus>('to_prepare');
  const { hasPermission, logout } = useAuth();
  const { isFull, toggle: toggleFull } = useFullscreen('cn_kds_fullscreen');
  useWakeLock();
  // The last step taken, undoable with one tap for a few seconds (wet hands, wrong card).
  const [lastMove, setLastMove] = useState<{ ticket: BoardTicket; label: string } | null>(null);
  useEffect(() => {
    if (!lastMove) return;
    const t = window.setTimeout(() => setLastMove(null), 8000);
    return () => window.clearTimeout(t);
  }, [lastMove]);
  const known = useRef<{ ids: Set<string>; cancels: Set<string> } | null>(null);
  const { error, run } = useAction();
  const now = useNow(5_000);
  const sound = useSoundState();
  usePosEvents(['prep.changed'], () => void board.reload(), 10_000);

  const setPrefs = (p: Partial<typeof prefs>) => {
    const next = { ...prefs, ...p };
    setPrefsState(next);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // per-device convenience only
    }
  };

  const tickets = board.data?.tickets ?? [];
  // Visual order: column by column, as the cook reads the screen.
  const ordered = useMemo(() => COLUMNS.flatMap((c) => tickets.filter((t) => columnOf(t) === c.status)), [tickets]);

  // Distinct sounds: new dispatch (once), urgent dispatch, new cancellation request.
  useEffect(() => {
    if (!board.data) return;
    const ids = new Set(tickets.map((t) => t.id));
    const cancels = new Set(tickets.flatMap((t) => t.lines.filter((l) => l.cancellationRequested).map((l) => l.id)));
    if (known.current) {
      const added = tickets.filter((t) => !known.current!.ids.has(t.id));
      if (added.some((t) => t.urgent)) playSound('urgent_prep');
      else if (added.length) playSound('new_prep');
      if ([...cancels].some((id) => !known.current!.cancels.has(id))) window.setTimeout(() => playSound('cancel'), 900);
    }
    known.current = { ids, cancels };
    if (selected && !ids.has(selected)) setSelected(null);
  }, [board.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Late lines: the alarm loops until each one changes state (« Couper 2 min » only snoozes it).
  const alarms = useMemo(
    () => tickets.flatMap((t) => t.lines.filter((l) => lineAlarming(l, now)).map((l) => ({ ticket: t, line: l }))),
    [tickets, now]
  );
  useEffect(() => {
    if (alarms.length === 0) return;
    const ring = () => ringDue('prep', [{ id: `prep-alarm:${destination}`, sound: 'alarm', repeatMs: 4000 }], ['alarm']);
    ring();
    const t = window.setInterval(ring, 1000);
    return () => window.clearInterval(t);
  }, [alarms.length > 0, destination]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = useCallback(
    (ticket: BoardTicket, direction: 'next' | 'previous') =>
      run(async () => {
        const col = COLUMNS.find((c) => c.status === columnOf(ticket))!;
        const to = direction === 'next' ? col.next : col.previous;
        if (!to) return;
        await posApi.prepTicket(ticket.id, to);
        if (direction === 'next') setLastMove({ ticket: { ...ticket, status: to } as BoardTicket, label: `Passé en « ${COLUMNS.find((c) => c.status === to)?.title ?? ''} »` });
        else setLastMove(null);
        await board.reload();
      }),
    [run, board]
  );

  const print = useCallback(
    (ticketId: string) =>
      run(async () => {
        const r = await posApi.reprintPrepTicket(ticketId);
        if (!r.queued) await printDocument(r.document);
      }),
    [run]
  );

  // Bump bar / keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const index = ordered.findIndex((t) => t.id === selected);
      if (['ArrowRight', 'ArrowDown'].includes(e.key)) setSelected(ordered[Math.min(ordered.length - 1, index + 1)]?.id ?? null);
      else if (['ArrowLeft', 'ArrowUp'].includes(e.key)) setSelected(ordered[Math.max(0, index - 1)]?.id ?? ordered[0]?.id ?? null);
      else if (e.key === 'Enter' && index >= 0) void move(ordered[index], 'next');
      else if (e.key === 'Backspace' && index >= 0) void move(ordered[index], 'previous');
      else if (e.key.toLowerCase() === 'p' && index >= 0) void print(ordered[index].id);
      else if (e.key.toLowerCase() === 'c') setCombined((c) => !c);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ordered, selected, move, print]);

  const consolidated = useMemo(() => {
    const map = new Map<string, { name: string; toPrepare: number; inProgress: number }>();
    tickets.forEach((t) =>
      t.lines.forEach((l) => {
        if (l.status !== 'to_prepare' && l.status !== 'in_progress') return;
        const key = [l.name, l.variant, ...l.extras].filter(Boolean).join(' · ');
        const entry = map.get(key) ?? { name: key, toPrepare: 0, inProgress: 0 };
        if (l.status === 'to_prepare') entry.toPrepare += l.quantity;
        else entry.inProgress += l.quantity;
        map.set(key, entry);
      })
    );
    return [...map.values()].sort((a, b) => b.toPrepare + b.inProgress - (a.toPrepare + a.inProgress));
  }, [tickets]);

  if (board.loading) return createPortal(<div className="fixed inset-0 z-[35] bg-cn-bg flex items-center justify-center"><Loading /></div>, document.body);
  const Icon = destination === 'kitchen' ? ChefHat : Coffee;
  const dark = prefs.dark;
  const inWork = tickets.filter((t) => columnOf(t) !== 'ready').length;
  const stations = [
    { id: 'kitchen' as const, label: 'Cuisine', sub: 'pos_kitchen', icon: ChefHat, allowed: hasPermission('prep:kitchen') },
    { id: 'bar' as const, label: 'Bar', sub: 'pos_bar', icon: Coffee, allowed: hasPermission('prep:bar') },
  ].filter((s) => s.allowed);
  const chip = cx(
    'inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 rounded-xl border text-sm font-semibold cursor-pointer',
    dark ? 'border-gray-700 bg-gray-900 text-gray-100 hover:bg-gray-800' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-100'
  );
  const tool = cx('w-full flex items-center gap-2.5 px-3 min-h-[44px] rounded-xl text-sm text-left cursor-pointer', dark ? 'hover:bg-gray-800' : 'hover:bg-gray-100');

  const card = (t: BoardTicket, col: (typeof COLUMNS)[number]) => {
    const late = col.status === 'ready' ? 'ok' : lateness(t, now, defaultLate);
    const allergy = t.lines.some((l) => l.allergyNote || l.allergens.length > 0);
    const ringing = t.lines.some((l) => lineAlarming(l, now));
    return (
      <article
        key={t.id}
        onClick={() => setSelected(t.id)}
        className={cx(
          'rounded-2xl border-2 p-3 space-y-2 shadow-sm break-inside-avoid',
          dark ? 'bg-gray-900' : 'bg-white',
          ringing ? cx('border-red-600 ring-4 ring-red-500/40', dark ? 'bg-red-950' : 'bg-red-50') : late === 'late' ? 'border-red-500' : late === 'warn' ? 'border-orange-400' : dark ? 'border-gray-700' : 'border-gray-200',
          t.urgent && 'ring-4 ring-red-500/60',
          selected === t.id && 'outline outline-4 outline-sky-400'
        )}
      >
        <header className="flex items-center justify-between gap-2">
          <p className="text-lg font-black leading-tight">{t.pickupNumber ? `Retrait n°${t.pickupNumber}` : t.label}</p>
          <span className={cx('shrink-0 text-sm font-bold tabular-nums px-2 py-0.5 rounded-lg', late === 'late' ? 'bg-red-500 text-white' : late === 'warn' ? 'bg-orange-100 text-orange-800' : 'opacity-70')}>{elapsed(t.sentAt, now)}</span>
        </header>
        <div className="flex flex-wrap items-center gap-1">
          {t.urgent && <Badge tone="red">URGENT</Badge>}
          {allergy && <Badge tone="red"><AlertTriangle size={11} /> ALLERGIE</Badge>}
          <span className="text-xs opacity-70">n°{t.orderNumber} · {time(t.sentAt)}{t.waiter && ` · ${t.waiter}`}</span>
        </div>
        <ul className="space-y-1">
          {t.lines.map((l) => {
            const step = COLUMNS.find((c) => c.status === l.status);
            return (
              <li key={l.id}>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (step) void run(async () => { await posApi.prepLine(l.id, step.next); await board.reload(); });
                  }}
                  className={cx('w-full text-left rounded-lg px-2 py-1.5 text-base min-h-[44px]', l.status === 'ready' ? (dark ? 'bg-emerald-900/60' : 'bg-emerald-50') : l.status === 'in_progress' ? (dark ? 'bg-sky-900/60' : 'bg-sky-50') : dark ? 'bg-gray-800' : 'bg-gray-50')}
                >
                  <strong className="text-lg">{l.quantity} ×</strong> {l.name}
                  {l.extras.length > 0 && <span className="block text-sm opacity-80">+ {l.extras.join(', ')}</span>}
                  {l.instruction && <span className={cx('flex items-start gap-1 text-sm font-bold', l.allergyNote ? 'text-red-500' : 'text-orange-500')}><AlertTriangle size={14} className="shrink-0 mt-0.5" /> {l.instruction}</span>}
                  {l.allergens.length > 0 && <span className="block text-xs text-red-500">Contient : {l.allergens.join(', ')}</span>}
                  {lineAlarming(l, now) && l.alertReason ? (
                    <span className="flex items-center gap-1 text-sm font-bold text-red-600"><BellRing size={14} className="shrink-0 animate-pulse" /> {ALARM_TEXT[l.alertReason](minutesSince(l.statusSince, now))}</span>
                  ) : (
                    lineClock(l, now) && <span className="flex items-center gap-1 text-xs opacity-70"><Timer size={12} className="shrink-0" /> {lineClock(l, now)}</span>
                  )}
                  {l.cancellationRequested && <span className="block"><Badge tone="red">ANNULATION DEMANDÉE</Badge></span>}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex gap-2">
          <Btn size="lg" variant={col.status === 'ready' ? 'secondary' : 'primary'} className="flex-1" onClick={(e) => { e.stopPropagation(); void move(t, 'next'); }}>
            {col.action}
          </Btn>
          <Btn size="lg" aria-label="Imprimer le bon" onClick={(e) => { e.stopPropagation(); void print(t.id); }}><Printer size={18} /></Btn>
        </div>
      </article>
    );
  };

  // Its own full-screen frame, like the Caisse: header with the station, the counts and the tools;
  // the three columns fill the rest of the screen and each one scrolls on its own.
  return createPortal(
    <div className={cx('fixed inset-0 z-[35] flex flex-col h-[100dvh] overflow-hidden', dark ? 'bg-gray-950 text-gray-100' : 'bg-cn-bg text-gray-900')} style={{ fontSize: `${prefs.scale}rem` }}>
      <header className={cx('shrink-0 flex items-center gap-2 px-2 sm:px-3 min-h-[60px] pt-[env(safe-area-inset-top)] border-b', dark ? 'bg-gray-900 border-gray-800' : 'bg-white border-gray-200')} style={{ fontSize: '1rem' }}>
        <button onClick={() => window.dispatchEvent(new Event('cn:open-menu'))} className={chip} aria-label="Ouvrir le menu" title="Menu">
          <Menu size={18} />
        </button>
        {stations.length > 1 ? (
          <div className={cx('flex p-1 rounded-xl', dark ? 'bg-gray-800' : 'bg-gray-100')} role="tablist" aria-label="Poste">
            {stations.map((s) => (
              <button
                key={s.id}
                role="tab"
                aria-selected={s.id === destination}
                onClick={() => s.id !== destination && window.dispatchEvent(new CustomEvent('cn:open-pos', { detail: s.sub }))}
                className={cx('inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg text-sm font-bold cursor-pointer', s.id === destination ? 'bg-gray-900 text-white' : dark ? 'text-gray-300' : 'text-gray-600')}
              >
                <s.icon size={16} /> {s.label}
              </button>
            ))}
          </div>
        ) : (
          <p className="flex items-center gap-2 text-base font-extrabold"><Icon size={20} /> {destination === 'kitchen' ? 'Cuisine' : 'Bar'}</p>
        )}
        <p className="hidden lg:block text-sm opacity-70 ml-1">{inWork} en cours · touchez une ligne ou un bouton pour avancer</p>
        <span className="flex-1" />
        <button onClick={() => setPanel('stock')} className={chip} title="Produits en rupture"><PackageX size={16} /><span className="hidden sm:inline">Rupture</span></button>
        {sound.blocked ? (
          <button onClick={() => void unlockSound()} className={cx(chip, 'border-amber-300 bg-amber-50 text-amber-800')} title="Le navigateur bloque le son des alertes">
            <VolumeX size={16} /><span className="hidden sm:inline">Activer le son</span>
          </button>
        ) : (
          <button onClick={() => snoozeAlerts(2)} disabled={sound.snoozeLeft > 0} className={chip} title="Couper le son 2 minutes (les alertes restent affichées)">
            <BellOff size={16} /><span className="hidden sm:inline">{sound.snoozeLeft > 0 ? `Coupé ${Math.ceil(sound.snoozeLeft / 1000)} s` : 'Couper 2 min'}</span>
          </button>
        )}
        <div className="relative">
          <button onClick={() => setTools(!tools)} className={chip} aria-label="Plus d’outils" aria-expanded={tools}><MoreHorizontal size={16} /></button>
          {tools && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setTools(false)} />
              <div role="menu" className={cx('absolute right-0 top-full mt-1 z-50 w-64 rounded-2xl border shadow-lg p-2', dark ? 'bg-gray-900 border-gray-700' : 'bg-white border-gray-200')}>
                <button className={tool} onClick={() => (setTools(false), setCombined(!combined))}><Layers size={16} /> {combined ? 'Masquer la vue consolidée' : 'Vue consolidée'}</button>
                <button className={tool} onClick={() => (setTools(false), setPanel('recent'))}><History size={16} /> Bons terminés</button>
                <button className={tool} onClick={() => (setTools(false), setPanel('metrics'))}><BarChart3 size={16} /> Temps de préparation</button>
                <button className={tool} onClick={() => setPrefs({ scale: Math.max(0.8, Math.round((prefs.scale - 0.1) * 10) / 10) })}><ZoomOut size={16} /> Texte plus petit</button>
                <button className={tool} onClick={() => setPrefs({ scale: Math.min(1.6, Math.round((prefs.scale + 0.1) * 10) / 10) })}><ZoomIn size={16} /> Texte plus grand</button>
                <button className={tool} onClick={() => setPrefs({ dark: !dark })}>{dark ? <Sun size={16} /> : <Moon size={16} />} Contraste {dark ? 'clair' : 'sombre'}</button>
                <button className={tool} onClick={() => (setTools(false), window.dispatchEvent(new Event('cn:open-help')))}><HelpCircle size={16} /> Aide : comment ça marche</button>
                <button className={cx(tool, 'text-rose-600')} onClick={() => void logout()}><LogOut size={16} /> Changer d’utilisateur</button>
              </div>
            </>
          )}
        </div>
        <button onClick={toggleFull} className={chip} aria-label={isFull ? 'Quitter le plein écran' : 'Plein écran'} title={isFull ? 'Quitter le plein écran' : 'Plein écran'}>
          {isFull ? <Minimize size={18} /> : <Maximize size={18} />}
        </button>
      </header>

      {alarms.length > 0 && (
        <div role="alert" className="shrink-0 flex items-center gap-2 px-3 py-2 bg-red-600 text-white" style={{ fontSize: '1rem' }}>
          <BellRing size={18} className="shrink-0 animate-pulse" />
          <p className="flex-1 min-w-0 text-sm font-semibold leading-tight">
            {alarms.length} alerte{alarms.length > 1 ? 's' : ''} :{' '}
            {alarms.slice(0, 3).map(({ ticket, line }) => `${ticket.pickupNumber ? `Retrait n°${ticket.pickupNumber}` : ticket.label} — ${line.name} ${ALARM_TEXT[line.alertReason ?? 'waiting'](minutesSince(line.statusSince, now))}`).join(' · ')}
            {alarms.length > 3 ? ` · +${alarms.length - 3}` : ''}
          </p>
        </div>
      )}
      <div className="shrink-0 empty:hidden px-3 pt-2 space-y-2" style={{ fontSize: '1rem' }}>
        <PrintStatusBanner />
        <ErrorNote message={error ?? board.error} />
      </div>
      {combined && (
        <div className={cx('shrink-0 mx-3 mt-2 rounded-2xl border p-3 max-h-[30dvh] overflow-y-auto', dark ? 'border-gray-700 bg-gray-900' : 'border-gray-200 bg-white')}>
          <p className="text-sm font-bold uppercase tracking-wide mb-2">À produire en tout</p>
          {consolidated.length === 0 ? <Empty>Rien en cours.</Empty> : (
            <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-2">
              {consolidated.map((c) => (
                <div key={c.name} className={cx('rounded-xl p-2', dark ? 'bg-gray-800' : 'bg-gray-50')}>
                  <p className="text-2xl font-black">{c.toPrepare + c.inProgress}</p>
                  <p className="text-sm font-semibold leading-tight">{c.name}</p>
                  {c.inProgress > 0 && <p className="text-xs opacity-70">dont {c.inProgress} en cours</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Phones: one column at a time, chosen here. */}
      <div className="md:hidden shrink-0 grid grid-cols-3 gap-1 p-2" role="tablist" aria-label="Colonnes">
        {COLUMNS.map((col) => {
          const n = tickets.filter((t) => columnOf(t) === col.status).length;
          const on = mobileCol === col.status;
          return (
            <button key={col.status} role="tab" aria-selected={on} onClick={() => setMobileCol(col.status)} className={cx('min-h-[48px] rounded-xl text-sm font-bold cursor-pointer', on ? 'bg-gray-900 text-white' : dark ? 'bg-gray-900 text-gray-300' : 'bg-white border border-gray-200 text-gray-700')}>
              {col.title} <span className="opacity-70">({n})</span>
            </button>
          );
        })}
      </div>

      <div className="flex-1 min-h-0 grid md:grid-cols-[2fr_1fr_1fr] gap-3 p-3 pt-0 md:pt-3">
        {COLUMNS.map((col) => {
          const list = tickets.filter((t) => columnOf(t) === col.status);
          return (
            <section key={col.status} className={cx('min-h-0 flex-col rounded-2xl', mobileCol === col.status ? 'flex' : 'hidden md:flex', dark ? 'bg-gray-900/40' : 'bg-cn-surface-2/60')} aria-label={col.title}>
              <h2 className="hidden md:flex shrink-0 items-center justify-between px-3 pt-3 pb-2 text-sm font-bold uppercase tracking-wide opacity-80">
                {col.title}
                <span className={cx('min-w-[28px] h-7 px-2 rounded-full flex items-center justify-center text-sm normal-case', dark ? 'bg-gray-800' : 'bg-white')}>{list.length}</span>
              </h2>
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 pb-3 pt-2 md:pt-0">
                {list.length === 0 ? (
                  <p className="text-sm opacity-60 py-10 text-center">Aucune commande</p>
                ) : (
                  <div className={cx('grid gap-3 items-start', col.status === 'to_prepare' && 'xl:grid-cols-2 2xl:grid-cols-3')}>{list.map((t) => card(t, col))}</div>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {lastMove && (
        <div role="status" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 rounded-2xl bg-gray-900 text-white pl-4 pr-2 py-2 shadow-xl" style={{ fontSize: '1rem' }}>
          <span className="text-sm">{lastMove.label}</span>
          <button onClick={() => { const t = lastMove.ticket; setLastMove(null); void move(t, 'previous'); }} className="min-h-[44px] px-4 rounded-xl bg-white text-gray-900 font-bold">
            Annuler
          </button>
        </div>
      )}
      {panel === 'stock' && <StockToggles destination={destination} onClose={() => setPanel(null)} />}
      {panel === 'recent' && <RecentPanel destination={destination} onClose={() => setPanel(null)} onRecalled={() => void board.reload()} />}
      {panel === 'metrics' && <MetricsPanel destination={destination} onClose={() => setPanel(null)} />}
    </div>,
    document.body
  );
};

const RecentPanel: React.FC<{ destination: 'kitchen' | 'bar'; onClose: () => void; onRecalled: () => void }> = ({ destination, onClose, onRecalled }) => {
  const recent = useLoader(() => apiGet<{ id: string; label: string; sentAt: string; orderNumber: number; readyAt: string | null; summary: string }[]>(`/pos/prep/${destination}/recent`), [destination]);
  const { busy, error, run } = useAction();
  return (
    <Modal title="Bons terminés (3 dernières heures)" onClose={onClose} wide>
      <ErrorNote message={error ?? recent.error} />
      {(recent.data ?? []).length === 0 ? <Empty>Aucun bon terminé.</Empty> : (
        <ul className="divide-y divide-gray-100 text-sm">
          {recent.data!.map((r) => (
            <li key={r.id} className="py-2 flex flex-wrap items-center gap-2">
              <span className="flex-1"><strong>{r.label}</strong> n°{r.orderNumber} · envoyé {time(r.sentAt)}{r.readyAt && ` · prêt ${time(r.readyAt)}`}<span className="block text-xs text-gray-600">{r.summary}</span></span>
              <Btn size="sm" busy={busy} onClick={() => run(async () => { await posApi.prepTicket(r.id, 'in_progress'); onRecalled(); await recent.reload(); })}>Rappeler</Btn>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
};

const MetricsPanel: React.FC<{ destination: 'kitchen' | 'bar'; onClose: () => void }> = ({ destination, onClose }) => {
  const metrics = useLoader(() => apiGet<{ destination: string; name: string; count: number; avgMinutes: number; maxMinutes: number; targetMinutes: number | null; late: number }[]>('/pos/prep-metrics?days=7'), []);
  const rows = (metrics.data ?? []).filter((m) => m.destination === destination);
  return (
    <Modal title="Temps de préparation (7 derniers jours)" onClose={onClose} wide>
      <ErrorNote message={metrics.error} />
      {rows.length === 0 ? <Empty>Pas encore de données.</Empty> : (
        <table className="w-full text-sm">
          <thead className="text-xs text-gray-500 text-left"><tr><th className="py-1">Produit</th><th>Préparés</th><th>Moyenne</th><th>Max</th><th>Objectif</th><th>En retard</th></tr></thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((m) => (
              <tr key={m.name}>
                <td className="py-1">{m.name}</td><td>{m.count}</td>
                <td className={cx(m.targetMinutes && m.avgMinutes > m.targetMinutes && 'text-red-600 font-semibold')}>{m.avgMinutes} min</td>
                <td>{m.maxMinutes} min</td><td>{m.targetMinutes ? `${m.targetMinutes} min` : '—'}</td><td>{m.late}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
};

export const KitchenBoardPage: React.FC = () => <PrepBoardScreen destination="kitchen" />;
export const BarBoardPage: React.FC = () => <PrepBoardScreen destination="bar" />;

/** Kitchen / bar: mark what this station makes as sold out, and back, in one tap. */
const StockToggles: React.FC<{ destination: 'kitchen' | 'bar'; onClose: () => void }> = ({ destination, onClose }) => {
  const catalog = useLoader(() => posApi.catalog(), []);
  const { busy, error, run } = useAction();
  const mine = (catalog.data?.articles ?? []).filter((a) => a.availability !== 'hidden' && (a.prepDestination ?? 'bar') === destination);
  return (
    <Modal title="Produits en rupture" onClose={onClose}>
      <p className="text-sm text-gray-600">Touchez un produit qui manque : la caisse, les serveurs et le menu QR ne le proposent plus jusqu’à ce que vous le remettiez.</p>
      <ErrorNote message={error ?? catalog.error} />
      {catalog.loading ? <Loading /> : mine.length === 0 ? <Empty>Aucun produit pour ce poste.</Empty> : (
        <ul className="grid grid-cols-2 gap-2">
          {mine.map((a) => {
            const out = a.availability === 'unavailable';
            return (
              <li key={a.id}>
                <button
                  disabled={busy}
                  onClick={() => run(async () => { await posApi.setArticle(a.id, { availability: out ? 'available' : 'unavailable' }); await catalog.reload(); })}
                  className={cx('w-full min-h-[56px] rounded-xl border-2 px-3 text-left text-sm font-semibold', out ? 'border-red-400 bg-red-50 text-red-800' : 'border-gray-200 bg-white text-gray-800')}
                >
                  {a.name}
                  <span className="block text-xs font-normal">{out ? 'En rupture : toucher pour remettre' : 'Disponible'}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
};
