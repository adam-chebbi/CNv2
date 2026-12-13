import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { buildTableLook, useTableSignals } from '../floor/tableLook';
import { Box, CalendarClock, LayoutGrid, Lock, Map as MapIcon, ShoppingBag, Users } from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { CounterChoice, counterElementsOf } from './CounterChoice';
import { posApi, type FloorAsset, type FloorState, type LiveTable } from '../api';
import { FloorCanvas2D, type TableLook } from '../floor/FloorCanvas2D';
import { serviceStateOf, StateChips, TableCard, type ServiceState } from '../floor/TableCards';
import { Btn, cx, ErrorNote, Loading, Modal, useAction, useNow } from '../ui';

const FloorScene3D = lazy(() => import('../floor/FloorScene3D').then((m) => ({ default: m.FloorScene3D })));

// Caisse and waiter — the service screen. Three ways to see the room, one gesture everywhere:
//  - Plan: the café drawn to scale, fitted (and turned on portrait screens), tables big to touch;
//  - Tables: every table as a large card, the default on phones;
//  - 3D: the room in volume, on tablets and terminals.
// One tap on a table opens its order (a free table first asks for the number of guests). The
// "…" of a card — or a long press on the plan — opens the table's actions. The status chips count
// the tables per state and highlight one state. The comptoir on the plan opens the counter sale.

type View = 'plan' | 'cards' | '3d';
const AREA_KEY = 'cn_caisse_area';
const VIEW_KEY = 'cn_caisse_view';
const readKey = (key: string): string => {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};
const writeKey = (key: string, v: string) => {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* per device only */
  }
};
const useMedia = (q: string) => {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
};

const naturalName = (a: LiveTable, b: LiveTable) => a.name.localeCompare(b.name, 'fr', { numeric: true });

export const PlanScreen: React.FC<{
  floor: FloorState | null;
  assets: FloorAsset[];
  error: string | null;
  onOpen: (visitId: string, opts?: { justOpened?: boolean; menu?: boolean }) => void;
  // The counter sale, on the spot or takeaway; absent for a profile that doesn't sell at the counter.
  onCounter?: (serviceType: 'dine_in' | 'takeaway') => void;
}> = ({ floor, assets, error, onOpen, onCounter }) => {
  const { hasPermission } = useAuth();
  const now = useNow();
  const areas = floor?.areas ?? [];
  const phone = useMedia('(max-width: 639px)');
  const [areaId, setAreaIdState] = useState(() => readKey(AREA_KEY));
  const setAreaId = (id: string) => {
    setAreaIdState(id);
    writeKey(AREA_KEY, id);
  };
  const [viewPref, setViewPref] = useState<View | ''>(() => readKey(VIEW_KEY) as View | '');
  // Phones: the cards (a drawn room is unreadable at 360 px). 3D only where there is room for it.
  const view: View = phone ? (viewPref === 'plan' ? 'plan' : 'cards') : viewPref || 'plan';
  const setView = (v: View) => {
    setViewPref(v);
    writeKey(VIEW_KEY, v);
  };
  useEffect(() => {
    if (areas.length && !areas.some((a) => a.id === areaId)) setAreaIdState(areas[0].id);
  }, [areas, areaId]);
  const area = areas.find((a) => a.id === areaId) ?? null;
  const allTables = floor?.tables ?? [];
  const tables = allTables.filter((t) => t.areaId === area?.id);
  const elements = (floor?.elements ?? []).filter((e) => e.areaId === area?.id);
  const [opening, setOpening] = useState<LiveTable | null>(null);
  const [counterAsk, setCounterAsk] = useState(false);
  const counterEls = counterElementsOf(elements);
  const anyCounter = counterElementsOf(floor?.elements ?? []).length > 0;
  const [notice, setNotice] = useState<string | null>(null);
  const [only, setOnly] = useState<ServiceState | null>(null);
  const seeAll = hasPermission('tables:all') || hasPermission('pos:sell');
  // 3D needs the textures and models; downloaded only when the 3D view is chosen.
  const [assets3d, setAssets3d] = useState<FloorAsset[] | null>(null);
  useEffect(() => {
    if (view !== '3d' || assets3d) return;
    posApi.floorAssets().then(setAssets3d, () => setAssets3d([]));
  }, [view, assets3d]);

  const signals = useTableSignals();
  const look = useCallback(
    (t: { id: string }): TableLook => {
      const live = floor?.tables.find((x) => x.id === t.id);
      const l = buildTableLook(live, now, signals[t.id]);
      return only && live && serviceStateOf(live) !== only ? { ...l, dim: true } : l;
    },
    [floor, now, signals, only]
  );

  const tap = (t: LiveTable) => {
    if (!t.accessible) {
      setNotice(`La table ${t.name} est servie par ${t.visit?.primaryWaiter ?? 'un autre carré'}.`);
      return;
    }
    if (t.visit) onOpen(t.visit.id);
    else if (hasPermission('visits:manage')) setOpening(t);
    else setNotice('Votre profil ne permet pas d’ouvrir une table.');
  };
  const menu = (t: LiveTable) => {
    if (t.visit && t.accessible) onOpen(t.visit.id, { menu: true });
  };
  const byId = (id: string) => floor?.tables.find((x) => x.id === id);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const urgent = (t: LiveTable) => ['call', 'pending', 'bill', 'ready'].includes(serviceStateOf(t));
  const counts = useMemo(() => Object.fromEntries(areas.map((a) => [a.id, allTables.filter((t) => t.areaId === a.id && urgent(t)).length])), [areas, allTables]); // eslint-disable-line react-hooks/exhaustive-deps
  // The chips count what is on screen: the whole café on the cards, the shown area on the plan.
  const scope = view === 'cards' ? allTables : tables;

  const views: { id: View; label: string; icon: typeof MapIcon }[] = [
    { id: 'plan', label: 'Plan', icon: MapIcon },
    { id: 'cards', label: 'Tables', icon: LayoutGrid },
    ...(phone ? [] : [{ id: '3d' as View, label: '3D', icon: Box }]),
  ];

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2 p-2 sm:p-3">
      <ErrorNote message={error} />
      <div className="flex items-center gap-2 shrink-0">
        {areas.length > 0 && (
          <div className="flex rounded-2xl bg-[#ECEEEA] p-1 shrink-0" role="tablist" aria-label="Affichage de la salle">
            {views.map((v) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={view === v.id}
                onClick={() => setView(v.id)}
                className={cx('min-h-[44px] min-w-[48px] justify-center px-3 sm:px-4 rounded-xl text-sm font-bold flex items-center gap-1.5 transition-colors', view === v.id ? 'bg-white text-[#252A27] shadow-sm' : 'text-[#555D58]')}
              >
                <v.icon size={18} /> <span className={cx(phone && v.id !== view && 'sr-only')}>{v.label}</span>
              </button>
            ))}
          </div>
        )}
        <div className="flex gap-2 overflow-x-auto flex-1 min-w-0">
          {view !== 'cards' && areas.length > 1 &&
            areas.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setAreaId(a.id)}
                className={cx('relative shrink-0 px-4 min-h-[52px] rounded-2xl text-[15px] font-bold border-2', a.id === area?.id ? 'bg-[#252A27] text-white border-[#252A27]' : 'bg-white border-[#ECEEEA] text-[#252A27]')}
              >
                {a.name}
                {counts[a.id] > 0 && <span className="absolute -top-1.5 -right-1.5 min-w-[22px] h-[22px] px-1 rounded-full bg-[#D96B61] text-white text-[11px] font-bold flex items-center justify-center">{counts[a.id]}</span>}
              </button>
            ))}
          {view !== 'cards' && areas.length === 1 && <p className="text-base font-bold text-[#252A27] px-1 self-center">{areas[0].name}</p>}
        </div>
        {/* No comptoir drawn on any plan, or the cards view: the counter sale stays one tap away. */}
        {onCounter && areas.length > 0 && (!anyCounter || view === 'cards') && (
          <Btn variant="primary" size="lg" onClick={() => setCounterAsk(true)} className="shrink-0">
            <ShoppingBag size={20} /> <span className={cx(phone && 'sr-only')}>Comptoir</span>
          </Btn>
        )}
      </div>

      {areas.length > 0 && <StateChips tables={scope} active={only} onPick={setOnly} />}

      {notice && <p role="status" className="shrink-0 rounded-xl bg-[#252A27] text-white text-sm px-4 py-2.5 flex items-center gap-2"><Lock size={15} /> {notice}</p>}

      {areas.length === 0 ? (
        <div className="flex-1 min-h-0 rounded-2xl border-2 border-dashed border-gray-200 bg-white flex flex-col items-center justify-center gap-3 text-center p-6">
          <ShoppingBag size={40} className="text-emerald-600" />
          <p className="text-lg font-bold">Aucun plan de salle pour l’instant</p>
          <p className="text-sm text-gray-500 max-w-sm">Les ventes se font au comptoir. La direction dessine la salle dans « Paramétrage caisse → Plan de salle ».</p>
          {onCounter && (
            <Btn variant="primary" size="lg" onClick={() => setCounterAsk(true)}>
              <ShoppingBag size={20} /> Ouvrir le comptoir
            </Btn>
          )}
        </div>
      ) : view === 'cards' ? (
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain -mx-1 px-1 space-y-4 pb-2">
          {areas.map((a) => {
            const list = allTables.filter((t) => t.areaId === a.id).sort(naturalName);
            if (list.length === 0) return null;
            return (
              <section key={a.id} aria-label={a.name}>
                {areas.length > 1 && <h2 className="text-xs font-bold uppercase tracking-wider text-[#555D58] mb-2 px-1">{a.name}</h2>}
                <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2.5">
                  {list.map((t) => (
                    <TableCard key={t.id} table={t} look={look(t)} now={now} showWaiter={seeAll} dim={Boolean(only) && serviceStateOf(t) !== only} onTap={() => tap(t)} onMenu={() => menu(t)} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        area && (
          <div className="flex-1 min-h-0 relative flex flex-col">
            {view === '3d' ? (
              assets3d ? (
                <Suspense fallback={<Loading />}>
                  <FloorScene3D
                    className="flex-1 min-h-0 rounded-2xl overflow-hidden"
                    geometry={area.geometry}
                    tables={tables}
                    elements={elements}
                    assets={assets3d}
                    look={look}
                    onTable={(id) => {
                      const t = byId(id);
                      if (t) tap(t);
                    }}
                    onElement={onCounter ? (el) => counterEls.some((c) => c.id === el.id) && setCounterAsk(true) : undefined}
                  />
                </Suspense>
              ) : (
                <Loading />
              )
            ) : (
              <FloorCanvas2D
                className="flex-1 min-h-0"
                fixed
                flat
                geometry={area.geometry}
                tables={tables}
                elements={elements}
                assets={assets}
                look={look}
                onTable={(id) => {
                  const t = byId(id);
                  if (t) tap(t);
                }}
                onTableLongPress={(id) => {
                  const t = byId(id);
                  if (t) menu(t);
                }}
                isElementActive={(el) => Boolean(onCounter) && counterEls.some((c) => c.id === el.id)}
                onElement={() => setCounterAsk(true)}
              />
            )}
          </div>
        )
      )}

      {areas.length > 0 && view !== 'cards' && (
        <p className="shrink-0 text-[13px] text-[#555D58] px-1 leading-snug">
          Touchez une table pour l’ouvrir{view === 'plan' ? ' · appui long : déplacer, fusionner, séparer' : ''}
          {onCounter && counterEls.length > 0 ? ' · touchez le comptoir pour vendre au comptoir' : ''}.
        </p>
      )}

      {opening && <CoversModal table={opening} onClose={() => setOpening(null)} onOpened={(id) => { setOpening(null); onOpen(id, { justOpened: true }); }} />}
      {counterAsk && onCounter && (
        <CounterChoice
          onClose={() => setCounterAsk(false)}
          onPick={(t) => {
            setCounterAsk(false);
            onCounter(t);
          }}
        />
      )}
    </div>
  );
};

// Number of guests on a keypad: one tap opens the table and its order screen.
const CoversModal: React.FC<{ table: LiveTable; onClose: () => void; onOpened: (visitId: string) => void }> = ({ table, onClose, onOpened }) => {
  const [other, setOther] = useState('');
  const { busy, error, run } = useAction();
  const open = (covers: number | null) => run(async () => onOpened((await posApi.openVisit(table.id, covers)).id));
  const max = Math.max(table.capacity, 8);
  return (
    <Modal title={`Table ${table.name} — combien de personnes ?`} onClose={onClose}>
      <ErrorNote message={error} />
      {table.upcomingReservation && (
        <p className="text-sm p-3 rounded-xl bg-violet-50 text-violet-900 flex items-center gap-2">
          <CalendarClock size={16} /> Réservée à {table.upcomingReservation.time} pour {table.upcomingReservation.name} ({table.upcomingReservation.people} pers.)
        </p>
      )}
      <div className="grid grid-cols-4 gap-2">
        {Array.from({ length: Math.min(max, 12) }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            disabled={busy}
            onClick={() => void open(n)}
            className={cx('min-h-[64px] rounded-xl border-2 text-2xl font-bold', n === table.upcomingReservation?.people ? 'border-violet-400 bg-violet-50' : 'border-gray-200 bg-white hover:border-emerald-500 active:bg-emerald-50')}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <input className="flex-1 rounded-xl border border-gray-200 px-3 min-h-[48px] text-lg" inputMode="numeric" placeholder="Plus de 12…" value={other} onChange={(e) => setOther(e.target.value.replace(/\D/g, '').slice(0, 3))} />
        <Btn variant="primary" busy={busy} disabled={!other || Number(other) < 1} onClick={() => void open(Number(other))}>
          <Users size={16} /> Ouvrir
        </Btn>
      </div>
      <p className="text-xs text-gray-500">Capacité : {table.capacity} places.</p>
    </Modal>
  );
};
