import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRightLeft, Banknote, Bell, ChevronRight, ClipboardList, Hand, History, KeyRound, Merge, MoreHorizontal, PauseCircle, Printer, Receipt, RotateCcw, Send, ShoppingBag, Split, Trash2, Users, Utensils, X, Zap,
} from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import type { PosSettings } from '../../data/posSettings';
import type { CartLineInput, DiscountRule } from '../../data/pricing';
import { computeCart, tunisClock } from '../../data/pricing';
import { newIdempotencyKey, usePosEvents } from '../../hooks/usePosEvents';
import { posApi, type CashSessionDetail, type OrderLine, type PosCatalog, type SaleDetail, type SaleSummary } from '../api';
import { addLine, CartLines, ProductGrid, toPricingCatalog, type GridTab } from '../CartComposer';
import { PREP_LABELS, PREP_TONES } from '../labels';
import { isNetworkError } from '../offline';
import { OfflineSaleModal } from '../OfflineRegister';
import { PaymentPanel } from '../PaymentPanel';
import { TableTransferModal } from '../TableTransfer';
import { printBill } from '../ticket';
import { CancelRequestModal, QrPendingBanner, VisitPanel } from '../VisitPanel';
import { Badge, Btn, cx, elapsed, ErrorNote, Loading, Modal, Money, time, useAction, useLoader, useNow } from '../ui';

// A short list of counter tickets (on hold or paid today) in the products column. One big row per
// ticket: number and time on the left, amount and the action on the right.
const SalesList: React.FC<{ rows: SaleSummary[] | null; loading: boolean; error: string | null; empty: string; action: string; onOpen: (id: string) => void }> = ({ rows, loading, error, empty, action, onOpen }) => {
  if (error) return <ErrorNote message={error} />;
  if (loading && !rows) return <Loading />;
  if (!rows || rows.length === 0) return <p className="text-sm text-gray-500 text-center py-10 px-4">{empty}</p>;
  return (
    <ul className="space-y-2">
      {rows.map((s) => (
        <li key={s.id}>
          <button onClick={() => onOpen(s.id)} className="w-full min-h-[64px] rounded-xl border border-gray-200 bg-white px-3 py-2 flex items-center gap-3 text-left hover:border-emerald-400 active:scale-[0.99] transition">
            <span className="w-11 h-11 shrink-0 rounded-xl bg-gray-100 flex items-center justify-center text-gray-600">
              {s.serviceType === 'takeaway' ? <ShoppingBag size={18} /> : <Utensils size={18} />}
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-bold truncate">{s.ticketNumber ?? 'Ticket sans numéro'}</span>
              <span className="block text-xs text-gray-500 truncate">
                {time(s.completedAt ?? s.createdAt)} · {s.serviceType === 'takeaway' ? 'À emporter' : 'Sur place'}
                {s.reprintCount > 0 ? ` · ${s.reprintCount} duplicata${s.reprintCount > 1 ? 's' : ''}` : ''}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <Money mil={s.status === 'open' ? s.totalMil - s.paidMil : s.totalMil} className="block text-base font-extrabold tabular-nums" />
              <span className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-0.5">{action} <ChevronRight size={13} /></span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
};

// Caisse — screen B: products on the left (the only part that scrolls), the ticket on the right,
// main buttons fixed at the bottom. Same screen for a table and for the comptoir (takeaway).

export type OrderTarget = { kind: 'counter'; serviceType?: 'dine_in' | 'takeaway' } | { kind: 'table'; visitId: string; justOpened?: boolean; menu?: boolean };

interface Props {
  target: OrderTarget;
  catalog: PosCatalog;
  discounts: DiscountRule[];
  favorites: string[];
  session: CashSessionDetail | null;
  settings: PosSettings | null;
  onBack: (toast?: string) => void;
  onSessionChanged: () => void;
}

// --- Drafts kept on the device (comptoir and each table) ---------------------------------------

type Draft = { lines: CartLineInput[]; serviceType: 'dine_in' | 'takeaway' };
const draftKey = (t: OrderTarget) => (t.kind === 'counter' ? 'cn_register_draft' : `cn_table_draft:${t.visitId}`);
const readDraft = (t: OrderTarget): Draft => {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(t)) ?? 'null') as Draft | null;
    if (d && Array.isArray(d.lines)) return { lines: d.lines, serviceType: d.serviceType === 'dine_in' ? 'dine_in' : 'takeaway' };
  } catch {
    /* unreadable: start empty */
  }
  return { lines: [], serviceType: 'takeaway' };
};
const writeDraft = (t: OrderTarget, d: Draft): void => {
  try {
    if (d.lines.length === 0) localStorage.removeItem(draftKey(t));
    else localStorage.setItem(draftKey(t), JSON.stringify(d));
  } catch {
    /* private mode */
  }
};
const LAST_KEY = 'cn_register_last';
const toInput = (l: OrderLine): CartLineInput => ({ articleId: l.articleId, quantity: l.quantity, variantId: l.variant?.id, extraIds: l.extras.map((e) => e.id), instruction: l.instruction ?? undefined });

export const OrderScreen: React.FC<Props> = ({ target, catalog, discounts, favorites, session, settings, onBack, onSessionChanged }) => {
  const { hasPermission } = useAuth();
  const isTable = target.kind === 'table';
  const [lines, setLinesState] = useState<CartLineInput[]>(() => readDraft(target).lines);
  const [serviceType, setServiceType] = useState<'dine_in' | 'takeaway'>(() => (target.kind === 'counter' && target.serviceType) || readDraft(target).serviceType);
  useEffect(() => writeDraft(target, { lines, serviceType }), [lines, serviceType]); // eslint-disable-line react-hooks/exhaustive-deps
  const setLines = (next: CartLineInput[] | ((p: CartLineInput[]) => CartLineInput[])) => setLinesState(next);
  const [pendingQty, setPendingQty] = useState(0);
  const [cancelLine, setCancelLine] = useState<{ type: 'line' | 'order' | 'visit'; id: string; label: string } | null>(null);
  // Rush mode is remembered on this register (busy hours: match night, Ramadan evenings).
  const [rush, setRush] = useState(() => {
    try {
      return localStorage.getItem('cn_rush') === '1';
    } catch {
      return false;
    }
  });
  const toggleRush = () =>
    setRush((r) => {
      try {
        localStorage.setItem('cn_rush', r ? '0' : '1');
      } catch {
        /* not kept */
      }
      return !r;
    });
  const add = (l: CartLineInput) => {
    setLines((p) => addLine(p, l));
    setPendingQty(0);
  };
  const [saleKey, setSaleKey] = useState(newIdempotencyKey);
  const [paying, setPaying] = useState<SaleDetail | null>(null);
  // A counter sale whose payment window was closed before paying: it can be taken up again.
  const [unpaid, setUnpaid] = useState<SaleDetail | null>(null);
  // Coming back to the counter: a counter ticket of mine left unpaid (payment window closed, page
  // reloaded, back to the plan) is offered again instead of staying "Ouverte" in the tickets.
  useEffect(() => {
    if (isTable || !hasPermission('pos:history')) return;
    let alive = true;
    void posApi
      .searchSales({ status: 'open' })
      .then(async (list) => {
        const mine = list
          .filter((x) => !x.tableName && x.paidMil === 0 && x.totalMil > 0)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
        if (mine && alive) setUnpaid(await posApi.sale(mine.id));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [offline, setOffline] = useState(false);
  const [panel, setPanel] = useState<null | 'details' | 'transfer' | 'merge' | 'fork' | 'menu'>(isTable && target.menu ? 'menu' : null);
  const [codeBanner, setCodeBanner] = useState(isTable && Boolean(target.justOpened));
  const [urgent, setUrgent] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const now = useNow();
  const { busy, error, setError, run } = useAction();

  // Table: the visit, its sends and requests, live.
  const visit = useLoader(() => (isTable ? posApi.visit(target.visitId) : Promise.resolve(null)), [isTable ? target.visitId : 'counter']);
  usePosEvents(['orders.changed', 'prep.changed', 'floor.changed', 'actions.changed'], () => isTable && void visit.reload(), 20_000);
  const actions = useLoader(() => (isTable && hasPermission('actions:view') ? posApi.actions() : Promise.resolve([])), [isTable ? target.visitId : 'counter']);
  usePosEvents(['actions.changed'], () => isTable && void actions.reload());
  const v = visit.data;
  // Comptoir: tickets left unpaid ("En attente") and today's paid sales ("Récentes").
  const canHistory = !isTable && hasPermission('pos:history');
  const onHold = useLoader(() => (canHistory ? posApi.searchSales({ status: 'open' }) : Promise.resolve([] as SaleSummary[])), ['hold']);
  const recent = useLoader(() => (canHistory ? posApi.searchSales({ date: tunisClock(new Date()).date }) : Promise.resolve([] as SaleSummary[])), ['recent']);
  usePosEvents(['orders.changed', 'cash.changed'], () => {
    if (!canHistory) return;
    void onHold.reload();
    void recent.reload();
  }, 30_000);
  const holdRows = (onHold.data ?? []).filter((s) => !s.tableName && s.totalMil > s.paidMil).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const recentRows = (recent.data ?? []).filter((s) => s.status === 'completed').sort((a, b) => (b.completedAt ?? b.createdAt).localeCompare(a.completedAt ?? a.createdAt)).slice(0, 40);
  const [viewing, setViewing] = useState<SaleDetail | null>(null);
  useEffect(() => {
    if (v && v.status === 'closed') onBack(`Table ${v.table.name} libérée.`);
  }, [v?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const openSale = v?.sales.find((s) => s.status === 'open') ?? null;
  const sends = (openSale?.orders ?? []).filter((o) => o.status === 'validated');
  const requests = (actions.data ?? []).filter((a) => v && a.tableId === v.table.id && (a.kind === 'call_waiter' || a.kind === 'bill'));

  const pricing = useMemo(() => toPricingCatalog(catalog), [catalog]);
  const preview = useMemo(() => {
    if (lines.length === 0) return null;
    try {
      return computeCart(lines, pricing, discounts, { now: new Date() });
    } catch {
      return null;
    }
  }, [lines, pricing, discounts]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    lines.forEach((l) => m.set(l.articleId, (m.get(l.articleId) ?? 0) + l.quantity));
    return m;
  }, [lines]);

  // Customer display next to the register mirrors the comptoir cart (amélioration 07).
  const registerId = session?.registerId ?? null;
  useEffect(() => {
    if (isTable || !registerId || paying) return;
    const t = window.setTimeout(() => {
      const state = preview
        ? { mode: 'cart', lines: preview.lines.map((l) => ({ name: l.displayName, quantity: l.quantity, totalMil: l.totalMil })), discountMil: preview.discountMil, totalMil: preview.totalMil }
        : { mode: 'idle' };
      void posApi.publishDisplay(registerId, state).catch(() => undefined);
    }, 300);
    return () => window.clearTimeout(t);
  }, [preview, registerId, paying, isTable]);

  // --- Actions ------------------------------------------------------------------------------------

  const payCounter = () =>
    run(async () => {
      if (!session) throw new Error('Ouvrez la caisse avant d’encaisser.');
      if (lines.length === 0) return;
      if (!navigator.onLine) return setOffline(true);
      try {
        const sale = await posApi.counterSale({ sessionId: session.id, serviceType, lines }, saleKey);
        try {
          localStorage.setItem(LAST_KEY, JSON.stringify(lines));
        } catch {
          /* not kept */
        }
        setLines([]);
        setSaleKey(newIdempotencyKey());
        setUnpaid(null);
        setPaying(sale);
      } catch (err) {
        if (isNetworkError(err)) setOffline(true);
        else throw err;
      }
    });

  const send = () =>
    run(async () => {
      if (!v || lines.length === 0) return;
      const n = lines.reduce((s, l) => s + l.quantity, 0);
      visit.setData(await posApi.staffOrder(v.id, lines, saleKey, urgent));
      // Cleared in storage right now: returning to the plan unmounts this screen before the effect
      // that saves the draft could run, and the sent lines would come back as "Nouveau".
      writeDraft(target, { lines: [], serviceType });
      setLines([]);
      setUrgent(false);
      setSaleKey(newIdempotencyKey());
      if (settings?.returnToPlanAfterSend ?? true) onBack(`Envoyé en préparation — ${n} article${n > 1 ? 's' : ''} pour ${v.table.name}.`);
    });

  const payTable = () => {
    if (!openSale) return;
    if (!session) return setError('Ouvrez la caisse avant d’encaisser.');
    setPaying(openSale);
  };

  const encaisser = () => (isTable ? payTable() : void payCounter());
  const canPayTable = Boolean(openSale && openSale.dueMil > 0 && lines.length === 0 && hasPermission('pos:collect'));

  const lastOrder = (() => {
    try {
      return JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as CartLineInput[] | null;
    } catch {
      return null;
    }
  })();
  const lastRound = [...sends].reverse().find((o) => o.channel !== 'qr' && o.lines.some((l) => l.status === 'active'));

  // Out of stock during service: the till and the people who manage the menu, never a waiter.
  const canToggleAvailability = hasPermission('pos:sell') || hasPermission('products:manage');
  const toggleAvailability = (articleId: string, current: string) =>
    run(async () => {
      if (!window.confirm(current === 'available' ? 'Marquer ce produit comme épuisé ?' : 'Remettre ce produit en vente ?')) return;
      await posApi.setArticle(articleId, { availability: current === 'available' ? 'unavailable' : 'available' });
    });

  // Keyboard: F1/Échap plan, F2 search, F8 encaisser, a digit before a product = quantity.
  const keys = useRef({ encaisser, back: () => onBack() });
  keys.current = { encaisser, back: () => onBack() };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (paying || document.querySelector('[role="dialog"]')) return;
      const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName);
      if (e.key === 'F1' || (e.key === 'Escape' && !inField)) {
        e.preventDefault();
        keys.current.back();
      } else if (e.key === 'F2') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'F8' || (e.ctrlKey && e.key === 'Enter')) {
        e.preventDefault();
        keys.current.encaisser();
      } else if (!inField && /^[1-9]$/.test(e.key)) {
        setPendingQty((q) => Math.min(99, q * 10 + Number(e.key)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paying]);

  if (isTable && !v) return <div className="flex-1 flex items-center justify-center">{visit.error ? <ErrorNote message={visit.error} /> : <Loading />}</div>;

  const title = isTable && v ? `Table ${v.table.name}` : 'Comptoir';
  const subtitle = isTable && v ? [v.covers ? `${v.covers} couvert${v.covers > 1 ? 's' : ''}` : 'Couverts à saisir', elapsed(v.openedAt, now), v.primaryWaiter].filter(Boolean).join(' · ') : serviceType === 'takeaway' ? 'À emporter' : 'Sur place';
  const total = (openSale?.dueMil ?? 0) + (preview?.totalMil ?? 0);

  // --- Ticket pane -----------------------------------------------------------------------------------

  const ticket = (
    <div className="@container flex flex-col h-full min-h-0 w-full min-w-0 bg-white overflow-hidden">
      <div className="px-2 @[260px]:px-4 py-2 @[260px]:py-3 border-b border-gray-100 flex items-center gap-1 @[260px]:gap-2 shrink-0">
        <div className="flex-1 min-w-0">
          <p className="text-base @[260px]:text-lg font-bold truncate">{title}</p>
          <p className="text-xs text-gray-500 truncate">{subtitle}</p>
        </div>
        {isTable && (
          <Btn variant="ghost" className="shrink-0 !px-2 min-w-[44px]" onClick={() => setPanel('menu')} aria-label="Menu de la table">
            <MoreHorizontal size={18} />
          </Btn>
        )}
      </div>

      {!isTable && (
        <div className="grid grid-cols-2 gap-1 @[260px]:gap-2 px-2 @[260px]:px-4 pt-2 @[260px]:pt-3 shrink-0">
          {(['takeaway', 'dine_in'] as const).map((t) => (
            <button key={t} onClick={() => setServiceType(t)} aria-pressed={serviceType === t} className={cx('min-h-[44px] px-1 rounded-xl border text-xs @[260px]:text-sm font-semibold flex flex-col @[260px]:flex-row items-center justify-center gap-0.5 @[260px]:gap-2 leading-tight', serviceType === t ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-gray-200')}>
              {t === 'takeaway' ? <ShoppingBag size={16} /> : <Utensils size={16} />} {t === 'takeaway' ? 'À emporter' : 'Sur place'}
            </button>
          ))}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 @[260px]:px-4 py-2 space-y-3">
        {codeBanner && v?.joinCode && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 flex items-center gap-3">
            <KeyRound size={18} className="text-emerald-700 shrink-0" />
            <p className="flex-1 text-sm text-emerald-900">
              Code pour commander au téléphone : <strong className="text-xl tracking-[0.25em]">{v.joinCode}</strong>
            </p>
            <button onClick={() => setCodeBanner(false)} aria-label="Masquer" className="w-11 h-11 shrink-0 flex items-center justify-center text-emerald-700"><X size={16} /></button>
          </div>
        )}
        {requests.map((r) => (
          <div key={r.id} className={cx('rounded-xl border p-3 flex flex-wrap items-center gap-2', r.kind === 'call_waiter' ? 'bg-red-50 border-red-200' : 'bg-yellow-50 border-yellow-200')}>
            {r.kind === 'call_waiter' ? <Bell size={18} className="text-red-600" /> : <Receipt size={18} className="text-yellow-700" />}
            <p className="flex-1 text-sm font-semibold">
              {r.kind === 'call_waiter' ? 'Appel serveur' : 'Addition demandée'}{r.detail ? ` — ${r.detail}` : ''} · il y a {elapsed(r.createdAt, now)}
            </p>
            {r.status === 'open' && <Btn size="sm" className="min-h-[44px]" busy={busy} onClick={() => run(async () => { await posApi.takeRequest(r.refId); await actions.reload(); })}><Hand size={14} /> J’y vais</Btn>}
            <Btn size="sm" variant="primary" className="min-h-[44px] min-w-[44px]" busy={busy} onClick={() => run(async () => { await posApi.doneRequest(r.refId); await actions.reload(); })}>Fait</Btn>
          </div>
        ))}
        {v && <QrPendingBanner orders={v.pendingOrders} onChanged={() => void visit.reload()} />}

        {sends.map((o, i) => (
          <div key={o.id}>
            <div className="flex items-center gap-2 mb-1">
              <p className="flex-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                Envoi {i + 1} · {time(o.createdAt)} {o.channel === 'qr' ? '· téléphone' : ''}
              </p>
              {hasPermission('orders:take') && o.lines.some((l) => l.status === 'active' && l.fireStatus === 'hold') && (
                <Btn size="sm" variant="primary" busy={busy} onClick={() => run(async () => { await posApi.fireOrder(o.id); await visit.reload(); })}>Envoyer la suite</Btn>
              )}
            </div>
            <ul className="space-y-1">
              {o.lines.map((l) => (
                <li key={l.id} className={cx('flex flex-wrap items-center gap-x-2 gap-y-1 text-sm', l.status !== 'active' && 'line-through text-gray-400')}>
                  <span className="w-6 text-right font-semibold">{l.quantity}</span>
                  <span className="flex-1 min-w-[5rem] truncate">{l.displayName}</span>
                  {l.status === 'active' && l.cancellationRequested ? <Badge tone="red">Annulation demandée</Badge> : l.status === 'active' && (l.fireStatus === 'hold' ? <Badge tone="violet">Suite</Badge> : l.prepStatus !== 'none' && <Badge tone={PREP_TONES[l.prepStatus]}>{PREP_LABELS[l.prepStatus]}</Badge>)}
                  <Money mil={l.totalMil} className="w-16 text-right tabular-nums" />
                  {l.status === 'active' && l.prepStatus === 'ready' && hasPermission('prep:update') && (
                    <Btn size="sm" busy={busy} onClick={() => run(async () => { await posApi.prepLine(l.id, 'served'); await visit.reload(); })}>Servie</Btn>
                  )}
                  {l.status === 'active' && !l.cancellationRequested && openSale && hasPermission('cancel:request') && (
                    <button onClick={() => setCancelLine({ type: 'line', id: l.id, label: `${l.quantity} × ${l.displayName}` })} aria-label={`Annuler ${l.displayName}`} title="Demander l’annulation" className="shrink-0 w-11 h-11 -my-1 flex items-center justify-center rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50"><X size={14} /></button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}

        {unpaid && !isTable && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">
            <p className="text-sm font-semibold text-amber-900">Ticket pas encore encaissé : <Money mil={unpaid.dueMil ?? unpaid.totalMil} /></p>
            <Btn variant="primary" className="w-full" onClick={() => { setPaying(unpaid); setUnpaid(null); }}>
              <Banknote size={16} /> Reprendre l’encaissement
            </Btn>
          </div>
        )}
        <div>
          {isTable && (sends.length > 0 || lines.length > 0) && <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 mb-1">Nouveau</p>}
          <CartLines catalog={catalog} lines={lines} onChange={setLines} />
          {lines.length === 0 && !isTable && lastOrder && lastOrder.length > 0 && (
            <Btn size="sm" variant="ghost" className="w-full min-h-[44px]" onClick={() => setLines(lastOrder)}>
              <RotateCcw size={14} /> Refaire la dernière commande
            </Btn>
          )}
          {lines.length === 0 && isTable && lastRound && hasPermission('orders:take') && (
            <Btn size="sm" variant="ghost" className="w-full min-h-[44px]" onClick={() => setLines(lastRound.lines.filter((l) => l.status === 'active').map(toInput))}>
              <RotateCcw size={14} /> Encore une tournée (comme l’envoi {sends.indexOf(lastRound) + 1})
            </Btn>
          )}
        </div>
      </div>

      <div className="border-t border-gray-100 p-2 @[260px]:p-3 space-y-2 shrink-0">
        {preview && preview.discountMil > 0 && (
          <p className="flex justify-between text-sm text-emerald-700"><span>Réductions</span><span>−<Money mil={preview.discountMil} /></span></p>
        )}
        {isTable && openSale && openSale.paidMil > 0 && (
          <p className="flex justify-between text-sm text-gray-600"><span>Déjà réglé</span><Money mil={openSale.paidMil} /></p>
        )}
        <p className="flex flex-wrap justify-between items-baseline gap-x-2">
          <span className="text-sm font-semibold text-gray-600">{isTable ? 'À régler' : 'Total'}</span>
          <span className="text-xl @[300px]:text-3xl font-extrabold tabular-nums"><Money mil={total} /></span>
        </p>
        {isTable ? (
          <>
            {lines.length > 0 && (
              <div className="flex flex-col @[300px]:flex-row @[300px]:items-center gap-2">
                <button onClick={() => setUrgent(!urgent)} className={cx('min-h-[44px] @[300px]:min-h-[52px] px-3 rounded-xl border text-sm font-semibold flex items-center justify-center gap-1.5', urgent ? 'border-red-500 bg-red-50 text-red-700' : 'border-gray-200 text-gray-600')} aria-pressed={urgent}>
                  <Zap size={15} /> Urgent
                </button>
                {hasPermission('orders:take') && (
                  <Btn variant="primary" size="lg" className="flex-1 !px-2" busy={busy} onClick={send}>
                    <Send size={18} /> Envoyer<span className="hidden @[340px]:inline"> en préparation</span>
                  </Btn>
                )}
              </div>
            )}
            {lines.length === 0 && !hasPermission('pos:collect') && (
              <p className="text-xs text-gray-500 text-center">L’encaissement se fait à la caisse.</p>
            )}
            {lines.length === 0 && hasPermission('pos:collect') && (
              <Btn variant="primary" size="lg" className="w-full !px-2 flex-wrap" disabled={!canPayTable} onClick={payTable}>
                <Banknote size={20} /> Encaisser <span className="hidden @[260px]:inline"><Money mil={openSale?.dueMil ?? 0} /></span>
                <kbd className="hidden lg:inline ml-1 px-1.5 rounded bg-white/20 text-[11px] font-mono">F8</kbd>
              </Btn>
            )}
            <div className={cx('grid gap-1 @[260px]:gap-2', hasPermission('pos:collect') ? 'grid-cols-3' : 'grid-cols-2')}>
              <Btn size="sm" className="min-h-[44px] !px-1" title="Imprimer l’addition" aria-label="Imprimer l’addition" disabled={!openSale || openSale.totalMil === 0} busy={busy} onClick={() => run(async () => { const r = await posApi.printBill(openSale!.id, registerId, session?.id ?? null); if (!r.queued) await printBill(openSale!, r.document); })}>
                <Printer size={14} /> <span className="hidden @[300px]:inline">Addition</span>
              </Btn>
              {hasPermission('pos:collect') && (
                <Btn size="sm" className="min-h-[44px] !px-1" title="Partager l’addition" aria-label="Partager l’addition" disabled={!openSale || (openSale.totalMil === 0 && !openSale.orders.some((o) => o.status === 'validated' && o.lines.some((l) => l.status === 'active')))} onClick={payTable}>
                  <Split size={14} /> <span className="hidden @[300px]:inline">Partager</span>
                </Btn>
              )}
              <Btn size="sm" className="min-h-[44px] !px-1" title="Détails de la table" aria-label="Détails de la table" onClick={() => setPanel('details')}>
                <ClipboardList size={14} /> <span className="hidden @[300px]:inline">Détails</span>
              </Btn>
            </div>
          </>
        ) : (
          <>
            <Btn variant="primary" size="lg" className="w-full !px-2" busy={busy} disabled={lines.length === 0 || !hasPermission('pos:sell')} onClick={() => void payCounter()}>
              <Banknote size={20} /> Encaisser <span className="hidden @[260px]:inline">{preview && <Money mil={preview.totalMil} />}</span>
              <kbd className="hidden lg:inline ml-1 px-1.5 rounded bg-white/20 text-[11px] font-mono">F8</kbd>
            </Btn>
            {lines.length > 0 && (
              <Btn size="sm" variant="ghost" className="w-full min-h-[44px]" onClick={() => setLines([])}>
                <Trash2 size={14} /> Vider le ticket
              </Btn>
            )}
          </>
        )}
      </div>
    </div>
  );

  return (
    // Always three columns side by side (the Caisse menu, the products, the order), on every screen:
    // they shrink on a phone but never stack, and only the lists inside them scroll.
    <div className="flex-1 min-h-0 flex">
      {/* Products */}
      <div className="flex-1 min-w-0 flex flex-col p-1.5 sm:p-3 gap-2">
        <ErrorNote message={error ?? visit.error} onClose={() => setError(null)} />
        <div className="flex-1 min-h-0">
          <ProductGrid
            fill
            catalog={catalog}
            favorites={favorites}
            counts={counts}
            searchRef={searchRef}
            pendingQty={pendingQty}
            rush={rush}
            onAdd={add}
            onLongPress={canToggleAvailability ? (a) => void toggleAvailability(a.id, a.availability) : undefined}
            toolbarStart={
              <Btn className="!px-2.5 sm:!px-3.5 min-w-[48px] min-h-[48px] shrink-0" onClick={() => onBack()} aria-label="Retour au plan de salle" title="Plan (F1 / Échap)">
                <ArrowLeft size={18} /> <span className="hidden @[620px]:inline">Plan</span>
              </Btn>
            }
            toolbarEnd={
              <>
                {pendingQty > 0 && (
                  <button onClick={() => setPendingQty(0)} className="shrink-0 min-h-[48px] px-3 rounded-xl bg-gray-900 text-white text-sm font-bold" title="Quantité du prochain produit (touchez pour annuler)">
                    × {pendingQty}
                  </button>
                )}
                <button
                  onClick={() => toggleRush()}
                  aria-pressed={rush}
                  aria-label="Mode rush"
                  title={rush ? 'Mode rush activé : un appui ajoute la taille par défaut, les tailles sont sur la carte' : 'Mode rush : ajouter sans ouvrir la fenêtre des tailles'}
                  className={cx('shrink-0 min-h-[48px] min-w-[48px] justify-center px-2 @[620px]:px-3 rounded-xl text-sm font-bold inline-flex items-center gap-1.5 border transition', rush ? 'bg-amber-500 text-white border-amber-500' : 'border-gray-200 bg-white text-gray-600')}
                >
                  <Zap size={16} /> <span className="hidden @[620px]:inline">Rush</span>
                </button>
              </>
            }
            extraTabs={
              canHistory
                ? ([
                    {
                      id: 'hold',
                      label: 'En attente',
                      icon: PauseCircle,
                      count: holdRows.length,
                      render: () => (
                        <SalesList
                          rows={holdRows}
                          loading={onHold.loading}
                          error={onHold.error}
                          empty="Aucun ticket en attente. Un ticket du comptoir fermé sans encaissement revient ici."
                          action="Encaisser"
                          onOpen={(id) => run(async () => { setUnpaid(null); setPaying(await posApi.sale(id)); })}
                        />
                      ),
                    },
                    {
                      id: 'recent',
                      label: 'Récentes',
                      icon: History,
                      render: () => (
                        <SalesList
                          rows={recentRows}
                          loading={recent.loading}
                          error={recent.error}
                          empty="Aucune vente encaissée aujourd’hui."
                          action="Voir / réimprimer"
                          onOpen={(id) => run(async () => setViewing(await posApi.sale(id)))}
                        />
                      ),
                    },
                  ] satisfies GridTab[])
                : []
            }
          />
        </div>
      </div>

      <aside className="flex w-[clamp(152px,44vw,300px)] md:w-[clamp(260px,36vw,360px)] xl:w-[420px] shrink-0 border-l border-gray-200 min-h-0 min-w-0 overflow-hidden" aria-label="Commande">{ticket}</aside>

      {paying && (
        <PaymentPanel
          sale={paying}
          sessionId={session?.id ?? null}
          registerId={registerId}
          autoPrint={settings?.autoPrintReceipt}
          autoCloseSeconds={isTable ? 0 : (settings?.counterNextSaleSeconds ?? 4)}
          closeLabel={isTable ? 'Retour au plan' : 'Nouvelle vente'}
          onBackToPlan={isTable ? undefined : () => { setPaying(null); onSessionChanged(); onBack(); }}
          onSettled={() => {
            onSessionChanged();
            // The server frees the table itself once everything is paid (Réglages → Caisse & service).
          }}
          onClose={() => {
            const settled = paying.status === 'completed';
            if (!isTable && !settled) setUnpaid(paying);
            setPaying(null);
            onSessionChanged();
            if (canHistory) {
              void onHold.reload();
              void recent.reload();
            }
            if (isTable) {
              void visit.reload().then(() => undefined);
              // Fully paid table: back to the plan.
              void posApi.visit(v!.id).then((fresh) => {
                const open = fresh.sales.find((s) => s.status === 'open');
                if (fresh.status === 'closed' || !open || open.dueMil === 0) onBack(fresh.status === 'closed' ? `Table ${fresh.table.name} réglée et libérée.` : `Table ${fresh.table.name} réglée.`);
              }).catch(() => undefined);
            } else if (settled) searchRef.current?.focus();
          }}
        />
      )}
      {viewing && <PaymentPanel sale={viewing} sessionId={session?.id ?? null} registerId={registerId} onClose={() => { setViewing(null); void recent.reload(); }} />}
      {offline && session && preview && (
        <OfflineSaleModal
          cart={preview}
          lines={lines}
          serviceType={serviceType}
          sessionId={session.id}
          registerId={session.registerId}
          onClose={() => setOffline(false)}
          onRecorded={() => {
            setOffline(false);
            setLines([]);
            setSaleKey(newIdempotencyKey());
          }}
        />
      )}
      {panel === 'menu' && v && (
        <Modal title={`Table ${v.table.name}`} onClose={() => setPanel(null)}>
          <div className="grid grid-cols-2 gap-2">
            <MenuTile icon={ClipboardList} label="Détails" hint="Code client, couverts, annuler la visite" onClick={() => setPanel('details')} />
            <MenuTile icon={Users} label="Couverts" hint={v.covers ? `${v.covers} personnes` : 'À saisir'} onClick={() => setPanel('details')} />
            <MenuTile icon={ArrowRightLeft} label="Déplacer" hint={hasPermission('tables:transfer') ? 'Vers une table libre' : 'Demandez au gérant'} disabled={!hasPermission('tables:transfer')} onClick={() => setPanel('transfer')} />
            <MenuTile icon={Merge} label="Fusionner" hint={hasPermission('tables:transfer') ? 'Avec une table occupée' : 'Demandez au gérant'} disabled={!hasPermission('tables:transfer')} onClick={() => setPanel('merge')} />
            <MenuTile icon={Split} label="Séparer" hint={hasPermission('tables:transfer') ? 'Des articles vers une autre table' : 'Demandez au gérant'} disabled={!hasPermission('tables:transfer') || sends.length === 0} onClick={() => setPanel('fork')} />
            <MenuTile
              icon={X}
              label="Libérer la table"
              hint={openSale && openSale.dueMil > 0 ? 'Après règlement' : 'Table réglée'}
              disabled={!hasPermission('visits:manage') || Boolean(openSale && openSale.dueMil > 0)}
              onClick={() => run(async () => { await posApi.closeVisit(v.id); setPanel(null); onBack(`Table ${v.table.name} libérée.`); })}
            />
          </div>
        </Modal>
      )}
      {cancelLine && (
        <CancelRequestModal
          target={cancelLine}
          onClose={() => setCancelLine(null)}
          onDone={() => {
            setCancelLine(null);
            void visit.reload();
          }}
        />
      )}
      {panel === 'details' && v && (
        <VisitPanel
          visitId={v.id}
          sessionId={session?.id ?? null}
          onClose={() => {
            setPanel(null);
            void visit.reload();
          }}
        />
      )}
      {(panel === 'transfer' || panel === 'merge' || panel === 'fork') && v && (
        <TableTransferModal
          visit={v}
          initialMode={panel}
          onClose={() => setPanel(null)}
          onDone={(next) => {
            setPanel(null);
            if (panel === 'fork') {
              void visit.reload();
              onBack(`Articles séparés vers la table ${next.table.name}.`);
            } else onBack(panel === 'transfer' ? `Table déplacée vers ${next.table.name}.` : `Tables fusionnées dans ${next.table.name}.`);
          }}
        />
      )}
    </div>
  );
};

const MenuTile: React.FC<{ icon: React.ComponentType<{ size?: number; className?: string }>; label: string; hint: string; disabled?: boolean; onClick: () => void }> = ({ icon: Icon, label, hint, disabled, onClick }) => (
  <button disabled={disabled} onClick={onClick} className="min-h-[88px] rounded-xl border border-gray-200 bg-white p-3 text-left flex flex-col gap-1 hover:border-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed">
    <Icon size={20} className="text-gray-700" />
    <span className="text-sm font-bold">{label}</span>
    <span className="text-xs text-gray-500">{hint}</span>
  </button>
);
