import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { buildTableLook, takeFocusedTable, useTableSignals } from './floor/tableLook';
import { ArrowRightLeft, Bell, CalendarClock, Check, Clock, Hand, LayoutGrid, Receipt, ReceiptText, ShoppingBag } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { usePosEvents } from '../hooks/usePosEvents';
import { posApi, type LiveTable } from './api';
import { useCashSession } from './CashSessionControls';
import { FloorCanvas2D, type TableLook } from './floor/FloorCanvas2D';
import { TableOrderOverlay } from './caisse/TableOrderOverlay';
import { COUNTER_REQUEST_KEY, CounterChoice, counterElementsOf } from './caisse/CounterChoice';
import { VisitPanel } from './VisitPanel';
import { Btn, Card, cx, elapsed, Empty, ErrorNote, Field, inputCls, Loading, Modal, Money, PageHeader, time, useAction, useLoader, useNow } from './ui';

// Plan de salle en service (cahier des charges §6.2): each table shows its state at a glance, in 2D
// (to scale, drawn by the floor designer) or 3D (loaded on demand).

const FloorScene3D = lazy(() => import('./floor/FloorScene3D'));

const VIEW_KEY = 'cn_floor_view';
const readView = (): '2d' | '3d' => {
  try {
    return localStorage.getItem(VIEW_KEY) === '3d' ? '3d' : '2d';
  } catch {
    return '2d';
  }
};

export type TableState = 'free' | 'busy' | 'reserved' | 'pending' | 'call' | 'bill' | 'locked';

export const tableState = (t: LiveTable): TableState => {
  if (!t.accessible) return 'locked';
  if (t.waiterCalled) return 'call';
  if (t.pendingOrders > 0) return 'pending';
  if (t.billRequested) return 'bill';
  if (t.visit) return 'busy';
  if (t.upcomingReservation) return 'reserved';
  return 'free';
};

export const COLORS: Record<TableState, { fill: string; stroke: string; halo: string | null }> = {
  free: { fill: '#ecfdf5', stroke: '#34d399', halo: null },
  busy: { fill: '#e0f2fe', stroke: '#0ea5e9', halo: '#0ea5e9' },
  reserved: { fill: '#ede9fe', stroke: '#8b5cf6', halo: '#8b5cf6' },
  pending: { fill: '#ffedd5', stroke: '#f97316', halo: '#f97316' },
  call: { fill: '#fee2e2', stroke: '#ef4444', halo: '#ef4444' },
  bill: { fill: '#fef9c3', stroke: '#eab308', halo: '#eab308' },
  locked: { fill: '#f3f4f6', stroke: '#d1d5db', halo: null },
};

const TILE_ICONS = { qr: Bell, call: Hand, bill: ReceiptText, ready: Check, reserved: CalendarClock, long: Clock } as const;

export const STYLE: Record<TableState, { cls: string; label: string }> = {
  free: { cls: 'bg-emerald-50 border-emerald-400 text-emerald-900', label: 'Libre' },
  busy: { cls: 'bg-sky-100 border-sky-500 text-sky-900', label: 'Occupée' },
  reserved: { cls: 'bg-violet-100 border-violet-500 text-violet-900', label: 'Réservée bientôt' },
  pending: { cls: 'bg-orange-100 border-orange-500 text-orange-900', label: 'Commande à valider' },
  call: { cls: 'bg-red-100 border-red-500 text-red-900 animate-pulse', label: 'Appel serveur' },
  bill: { cls: 'bg-yellow-100 border-yellow-500 text-yellow-900', label: 'Addition demandée' },
  locked: { cls: 'bg-gray-100 border-gray-300 text-gray-400', label: 'Hors de vos carrés' },
};

const OpenTableModal: React.FC<{ table: LiveTable; onClose: () => void; onOpened: (visitId: string) => void }> = ({ table, onClose, onOpened }) => {
  const [covers, setCovers] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Modal
      title={`Ouvrir la table ${table.name}`}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Annuler</Btn>
          <Btn variant="primary" busy={busy} onClick={() => run(async () => onOpened((await posApi.openVisit(table.id, covers ? Number(covers) : null)).id))}>
            Ouvrir
          </Btn>
        </>
      }
    >
      <ErrorNote message={error} />
      {table.upcomingReservation && (
        <p className="text-sm p-2 rounded-lg bg-violet-50 text-violet-800">
          Réservée à {table.upcomingReservation.time} pour {table.upcomingReservation.name} ({table.upcomingReservation.people} pers.). Pour installer ces clients, utilisez l'écran Réservations.
        </p>
      )}
      <Field label="Nombre de couverts" hint={`Capacité : ${table.capacity}. Peut être saisi plus tard, mais avant de libérer la table.`}>
        <input className={inputCls} inputMode="numeric" value={covers} onChange={(e) => setCovers(e.target.value.replace(/\D/g, ''))} autoFocus />
      </Field>
    </Modal>
  );
};

// Relève: at the end of a shift a waiter gives their tables (and whole sections) to a colleague in
// one step. A manager (tables:assign) can do it for anyone who left without doing it.
export const HandoverModal: React.FC<{ onClose: () => void; onDone: (message: string) => void }> = ({ onClose, onDone }) => {
  const { hasPermission, user } = useAuth();
  const canAssign = hasPermission('tables:assign');
  const waiters = useLoader(() => posApi.waiters(), []);
  const [from, setFrom] = useState<string>('');
  const mine = useLoader(() => posApi.handoverTables(from || undefined), [from]);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [to, setTo] = useState('');
  const { busy, error, run } = useAction();
  const tables = mine.data?.tables ?? [];
  // By default every table of the person leaves with the shift.
  const chosen = picked ?? new Set(tables.map((t) => t.id));
  const fromId = mine.data?.fromId ?? user?.id;
  const colleagues = (waiters.data ?? []).filter((w) => w.id !== fromId);
  const toggle = (id: string) => {
    const n = new Set(chosen);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setPicked(n);
  };
  return (
    <Modal
      title="Passer mes tables (relève)"
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Annuler</Btn>
          <Btn
            variant="primary"
            busy={busy}
            disabled={!to || chosen.size === 0}
            onClick={() =>
              run(async () => {
                const r = await posApi.handover({ toWaiterId: to, tableIds: [...chosen], fromWaiterId: from || undefined });
                onDone(`${r.tables.length} table(s) passée(s) à ${r.to}${r.occupied ? `, dont ${r.occupied} occupée(s)` : ''}. Ses notifications suivent.`);
              })
            }
          >
            <ArrowRightLeft size={16} /> Passer {chosen.size} table(s)
          </Btn>
        </>
      }
    >
      <ErrorNote message={error ?? mine.error} />
      {canAssign && (
        <Field label="Tables de">
          <select className={inputCls} value={from} onChange={(e) => { setFrom(e.target.value); setPicked(null); }}>
            <option value="">Moi</option>
            {(waiters.data ?? []).filter((w) => w.id !== user?.id).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </Field>
      )}
      {mine.loading ? <Loading /> : tables.length === 0 ? <Empty>Aucune table à passer.</Empty> : (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
          {tables.map((t) => (
            <button key={t.id} onClick={() => toggle(t.id)} aria-pressed={chosen.has(t.id)} className={cx('min-h-[56px] rounded-xl border-2 text-sm font-bold flex flex-col items-center justify-center', chosen.has(t.id) ? 'border-emerald-600 bg-emerald-50' : 'border-gray-200 text-gray-500')}>
              {t.name}
              <span className="text-[10px] font-normal">{t.occupied ? 'occupée' : 'libre'}</span>
            </button>
          ))}
        </div>
      )}
      <Field label="À qui ?">
        <select className={inputCls} value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Choisir un collègue…</option>
          {colleagues.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      </Field>
      <p className="text-xs text-gray-500">Les tables occupées restent au collègue jusqu’à leur libération ; un carré passé en entier lui est réattribué. Tout est noté au journal.</p>
    </Modal>
  );
};

export const FloorPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const floor = useLoader(() => posApi.floor(), []);
  const ready = useLoader(() => posApi.readyToServe(), []);
  const cash = useCashSession();
  const [areaId, setAreaId] = useState<string>('');
  const [openTable, setOpenTable] = useState<LiveTable | null>(null);
  const [visitId, setVisitId] = useState<string | null>(null);
  // Staff who take orders land on the table terminal; others get the detail panel.
  const [terminalId, setTerminalId] = useState<string | null>(null);
  const openVisitView = (id: string) => (hasPermission('orders:take') ? setTerminalId(id) : setVisitId(id));
  const { busy, error, run } = useAction();
  const now = useNow();
  const [view, setViewState] = useState<'2d' | '3d'>(readView);
  // Textures and 3D models are only downloaded for the 3D view: the 2D service plan uses colours.
  const assets = useLoader(() => (view === '3d' ? posApi.floorAssets().catch(() => []) : Promise.resolve([])), [view]);
  const [handover, setHandover] = useState(false);
  const [doneNotice, setDoneNotice] = useState<string | null>(null);
  const [lockedNotice, setLockedNotice] = useState<string | null>(null);
  // Phones get big table tiles: the drawn plan is unreadable at 360 px and its textures are heavy.
  const [isPhone, setIsPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const on = () => setIsPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const setView = (v: '2d' | '3d') => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // per-device preference only
    }
  };
  // Live service view: icon, waiting time, escalation and the last event of each table.
  const signals = useTableSignals();
  const [focusId, setFocusId] = useState<string | null>(null);
  const focusTable = (id: string) => {
    const t = floor.data?.tables.find((x) => x.id === id);
    if (t) setAreaId(t.areaId);
    setFocusId(id);
    window.setTimeout(() => setFocusId((f) => (f === id ? null : f)), 5000);
  };
  useEffect(() => {
    if (!floor.data) return;
    const pending = takeFocusedTable();
    if (pending) focusTable(pending);
    const on = (e: Event) => focusTable((e as CustomEvent<string>).detail);
    window.addEventListener('cn:focus-table', on);
    return () => window.removeEventListener('cn:focus-table', on);
  }, [Boolean(floor.data)]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Mes tables": only the tables of my sections stay in colour, the rest of the room is greyed.
  const { user } = useAuth();
  const [mineOnly, setMineOnly] = useState(() => {
    try {
      return localStorage.getItem('cn_floor_mine') === '1';
    } catch {
      return false;
    }
  });
  const toggleMine = () =>
    setMineOnly((v) => {
      try {
        localStorage.setItem('cn_floor_mine', v ? '0' : '1');
      } catch {
        /* this device only */
      }
      return !v;
    });
  const mySections = useMemo(() => new Set((floor.data?.sections ?? []).filter((x) => x.waiterId === user?.id).flatMap((x) => x.tableIds)), [floor.data, user?.id]);
  const look = useCallback(
    (t: { id: string }): TableLook => {
      const l = buildTableLook(floor.data?.tables.find((x) => x.id === t.id), now, signals[t.id], focusId === t.id);
      return mineOnly && mySections.size > 0 && !mySections.has(t.id) && focusId !== t.id ? { ...l, dim: true } : l;
    },
    [floor.data, now, signals, focusId, mineOnly, mySections]
  );

  usePosEvents(['floor.changed', 'orders.changed', 'actions.changed', 'prep.changed', 'reservations.changed'], () => {
    void floor.reload();
    void ready.reload();
  }, 15_000);
  useEffect(() => {
    if (!areaId && floor.data?.areas[0]) setAreaId(floor.data.areas[0].id);
  }, [floor.data, areaId]);

  if (floor.loading) return <Loading />;
  const data = floor.data;
  const tables = data?.tables.filter((t) => t.areaId === areaId) ?? [];
  const elements = data?.elements.filter((e) => e.areaId === areaId) ?? [];
  const area = data?.areas.find((a) => a.id === areaId) ?? null;

  const onTable = (t: LiveTable) => {
    if (!t.accessible) {
      setLockedNotice(`${t.name} n’est pas dans vos carrés. Demandez au gérant de vous l’attribuer si vous devez la servir.`);
      return;
    }
    setLockedNotice(null);
    if (t.visit) openVisitView(t.visit.id);
    else if (hasPermission('visits:manage')) setOpenTable(t);
  };
  const onTableId = (id: string) => {
    const t = data?.tables.find((x) => x.id === id);
    if (t) onTable(t);
  };
  // The comptoir drawn on the plan opens the counter sale of the Caisse (people who sell only).
  const [counterAsk, setCounterAsk] = useState(false);
  const counterIds = new Set(counterElementsOf(elements).map((e) => e.id));
  const onElement = hasPermission('pos:sell') ? (el: { id: string }) => counterIds.has(el.id) && setCounterAsk(true) : undefined;
  const openCounter = (t: 'dine_in' | 'takeaway') => {
    setCounterAsk(false);
    try {
      sessionStorage.setItem(COUNTER_REQUEST_KEY, t);
    } catch {
      /* the Caisse opens on its plan */
    }
    window.dispatchEvent(new CustomEvent('cn:open-pos', { detail: 'pos_register' }));
  };

  return (
    <div className="space-y-4">
      <PageHeader
        icon={LayoutGrid}
        title="Plan de salle"
        subtitle={cash.session ? `Caisse ouverte (${cash.session.registerName})` : "Caisse non ouverte : l'encaissement se fait après ouverture"}
        actions={(hasPermission('tables:handover') || hasPermission('tables:assign')) && <Btn onClick={() => setHandover(true)}><ArrowRightLeft size={16} /> Passer mes tables</Btn>}
      />
      <ErrorNote message={error ?? floor.error} />
      {counterAsk && <CounterChoice onClose={() => setCounterAsk(false)} onPick={openCounter} />}
      {doneNotice && <p role="status" className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm">{doneNotice}</p>}
      {data && data.tables.some((t) => t.longOpen && t.accessible) && (
        <p className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-sm flex items-center gap-2">
          <Clock size={16} /> Sans nouvelle commande depuis longtemps : {data.tables.filter((t) => t.longOpen && t.accessible).map((t) => t.name).join(', ')}. Vérifiez si elles doivent être libérées.
        </p>
      )}
      {data && data.tables.length > 0 && data.tables.every((t) => !t.accessible) && (
        <p className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-sm">
          Aucune table ne vous est attribuée pour le moment. Demandez au gérant de vous donner un carré (Paramétrage caisse → Plan de salle).
        </p>
      )}
      {lockedNotice && (
        <p role="status" className="p-3 rounded-2xl bg-gray-100 border border-gray-200 text-gray-800 text-sm">{lockedNotice}</p>
      )}
      {!data || data.areas.length === 0 ? (
        <Card>
          <Empty>Aucun espace n'est encore dessiné. La direction crée le plan dans « Paramétrage caisse → Plan de salle ».</Empty>
        </Card>
      ) : (
        <div className="grid xl:grid-cols-[1fr_280px] gap-4 items-start">
          <Card>
            <div className="flex gap-2 overflow-x-auto items-center">
              {data.areas.map((a) => (
                <button key={a.id} onClick={() => setAreaId(a.id)} className={cx('px-4 min-h-[40px] rounded-full text-sm font-semibold border shrink-0', a.id === areaId ? 'bg-emerald-600 text-white border-emerald-600' : 'border-gray-200')}>
                  {a.name}
                </button>
              ))}
              <span className="flex-1" />
              {data.sections.some((x) => x.waiterId === user?.id) && (
                <button type="button" onClick={toggleMine} aria-pressed={mineOnly} className={cx('px-3 min-h-[40px] rounded-full text-sm font-semibold border shrink-0', mineOnly ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-200')}>
                  Mes tables
                </button>
              )}
            </div>
            {area && isPhone && (
              <div className="grid grid-cols-2 min-[420px]:grid-cols-3 gap-2">
                {tables.length === 0 && <Empty>Aucune table dans cet espace.</Empty>}
                {tables.map((t) => {
                  const st = tableState(t);
                  const tl = look(t);
                  const TileIcon = tl.icon ? TILE_ICONS[tl.icon] : null;
                  const due = t.visit && t.accessible && t.billTotalMil > 0 ? t.billTotalMil - t.billPaidMil : 0;
                  return (
                    <button key={t.id} onClick={() => onTable(t)} className={cx('relative min-h-[88px] rounded-2xl border-2 p-2.5 text-left flex flex-col justify-between', STYLE[st].cls, tl.level === 2 && 'ring-4 ring-red-500/60', tl.fx && 'tile-flash', tl.focus && 'ring-4 ring-emerald-500', tl.dim && st !== 'locked' && 'opacity-40')}>
                      <span className="flex items-start justify-between gap-1">
                        <span className="text-xl font-extrabold leading-none">{t.name}</span>
                        {TileIcon && (
                          <span className={cx('w-7 h-7 rounded-full flex items-center justify-center text-white shrink-0', tl.level === 2 ? 'bg-red-600' : tl.level === 1 ? 'bg-orange-600' : 'bg-gray-900')} aria-hidden>
                            <TileIcon size={15} />
                          </span>
                        )}
                      </span>
                      <span className="text-[11px] font-semibold leading-tight">{tl.lines?.[0] && tl.icon ? tl.lines[0] : STYLE[st].label}{tl.badge && tl.icon ? ` · ${tl.badge}` : ''}</span>
                      {t.visit && t.accessible && (
                        <span className="text-xs tabular-nums">
                          {t.visit.covers ? `${t.visit.covers} p. · ` : ''}
                          {due > 0 ? `${(due / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} DT` : elapsed(t.visit.openedAt, Date.now())}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            {area && !isPhone && (
              <div className="relative">
                {view === '3d' ? (
                  <Suspense fallback={<Loading />}>
                    <FloorScene3D className="h-[62vh] min-h-[360px]" geometry={area.geometry} tables={tables} elements={elements} assets={assets.data ?? []} look={look} onTable={onTableId} onElement={onElement} />
                  </Suspense>
                ) : (
                  <FloorCanvas2D flat className="h-[62vh] min-h-[360px]" geometry={area.geometry} tables={tables} elements={elements} assets={assets.data ?? []} look={look} onTable={onTableId} onElement={onElement} isElementActive={(el) => Boolean(onElement) && counterIds.has(el.id)} />
                )}
                <div className="absolute left-2 top-2 flex rounded-lg bg-white/90 shadow border border-gray-200 overflow-hidden text-xs font-semibold">
                  {(['2d', '3d'] as const).map((v) => (
                    <button key={v} onClick={() => setView(v)} className={cx('px-3 py-2', view === v ? 'bg-emerald-600 text-white' : 'text-gray-700')}>
                      {v.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-3 text-[11px] text-gray-600">
              {(Object.keys(STYLE) as TableState[]).map((s) => (
                <span key={s} className="flex items-center gap-1">
                  <span className={cx('w-3 h-3 rounded border-2', STYLE[s].cls)} /> {STYLE[s].label}
                </span>
              ))}
            </div>
          </Card>
          <Card title="Prêt à servir">
            {(ready.data ?? []).length === 0 ? (
              <Empty>Rien en attente.</Empty>
            ) : (
              <ul className="space-y-2">
                {[...new Set(ready.data!.map((l) => l.tableName ?? 'Comptoir'))].map((table) => {
                  const items = ready.data!.filter((l) => (l.tableName ?? 'Comptoir') === table);
                  const sameDay = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();
                  return (
                    <li key={table} className="rounded-xl border border-gray-100 p-2 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <strong className="flex-1 text-sm">{table}</strong>
                        {hasPermission('prep:update') && items.length > 1 && (
                          <Btn size="sm" busy={busy} onClick={() => run(async () => { for (const l of items) await posApi.prepLine(l.id, 'served'); await ready.reload(); })}>
                            Tout servir
                          </Btn>
                        )}
                      </div>
                      {items.map((l) => (
                        <div key={l.id} className="flex items-center gap-2 text-sm">
                          <span className="flex-1 min-w-0">
                            {l.quantity} × {l.name}
                            {l.instruction && <span className="block text-xs font-semibold text-orange-700" dir="auto">« {l.instruction} »</span>}
                            <span className="block text-xs text-gray-500">prêt {sameDay(l.readyAt) ? `à ${time(l.readyAt)}` : `le ${new Date(l.readyAt).toLocaleDateString('fr-FR')}`}</span>
                          </span>
                          {hasPermission('prep:update') && (
                            <Btn size="sm" busy={busy} onClick={() => run(async () => { await posApi.prepLine(l.id, 'served'); await ready.reload(); })}>
                              Servi
                            </Btn>
                          )}
                        </div>
                      ))}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      )}
      {handover && (
        <HandoverModal
          onClose={() => setHandover(false)}
          onDone={(m) => {
            setHandover(false);
            setDoneNotice(m);
            void floor.reload();
          }}
        />
      )}
      {openTable && (
        <OpenTableModal
          table={openTable}
          onClose={() => setOpenTable(null)}
          onOpened={(id) => {
            setOpenTable(null);
            openVisitView(id);
            void floor.reload();
          }}
        />
      )}
      {terminalId && (
        <TableOrderOverlay
          visitId={terminalId}
          session={cash.session}
          onSessionChanged={() => void cash.refresh()}
          onClose={(message) => {
            setTerminalId(null);
            if (message) setDoneNotice(message);
            void floor.reload();
          }}
        />
      )}
      {visitId && (
        <VisitPanel
          visitId={visitId}
          sessionId={cash.session?.id ?? null}
          onOpenOrder={hasPermission('orders:take') ? (id) => { setVisitId(null); setTerminalId(id); } : undefined}
          onClose={() => {
            setVisitId(null);
            void floor.reload();
          }}
        />
      )}
    </div>
  );
};
