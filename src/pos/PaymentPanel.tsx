import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PhoneCustomerHint } from './PhoneCustomerHint';
import { BadgePercent, Banknote, Check, CreditCard, Gift, NotebookPen, Printer, Split, Ticket, UserRound, X } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { changeDue } from '../data/pricing';
import { CASH_STEP_MILLIMES, formatDt, parseDtInput } from '../data/money';
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from '../data/cashSession';
import { newIdempotencyKey } from '../hooks/usePosEvents';
import { posApi, type CreditAccount, type CustomerSummary, type OrderLine, type SaleDetail, type SalePart } from './api';
import { SplitPayView, SplitSetupModal } from './SplitBill';
import { printBill, printTicket } from './ticket';
import { Badge, Btn, cx, ErrorNote, Field, inputCls, Modal, Money, useAction } from './ui';

// Encaissement d'une vente ou d'une addition (cahier des charges §2.5): one or several payments,
// change for cash, manual discount within the ceiling, customer identification and rewards. The
// sale is declared settled only when the payments cover the total.

const METHOD_ICON: Record<PaymentMethod, React.ComponentType<{ size?: number }>> = { cash: Banknote, card: CreditCard, voucher: Ticket, credit: NotebookPen };

// Ardoise: pick the regular's account (or open one with a name and a phone), see what they already
// owe and what is left under their limit, then put what is due on it.
const CreditPicker: React.FC<{ due: number; selected: CreditAccount | null; onSelect: (a: CreditAccount | null) => void }> = ({ due, selected, onSelect }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CreditAccount[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (selected) return;
    const t = window.setTimeout(() => void posApi.creditAccounts(query.trim()).then(setResults).catch(() => setResults([])), 200);
    return () => window.clearTimeout(t);
  }, [query, selected]);
  if (selected) {
    const over = selected.availableMil !== null && due > selected.availableMil;
    return (
      <div className={cx('rounded-xl border p-3 space-y-1', over ? 'border-red-300 bg-red-50' : 'border-emerald-200 bg-emerald-50')}>
        <div className="flex items-center justify-between gap-2">
          <p className="font-semibold">{selected.name}{selected.phone && <span className="font-normal text-gray-600"> · {selected.phone}</span>}</p>
          <button onClick={() => onSelect(null)} aria-label="Changer de client" className="w-10 h-10 flex items-center justify-center rounded-lg hover:bg-white/60"><X size={16} /></button>
        </div>
        <p className="text-sm">Doit déjà : <Money mil={selected.balanceMil} /></p>
        <p className="text-sm">{selected.limitMil === null ? 'Pas de plafond' : <>Encore possible : <Money mil={selected.availableMil ?? 0} /> (plafond <Money mil={selected.limitMil} />)</>}</p>
        {over && <p className="text-sm font-semibold text-red-700">Le plafond serait dépassé : encaissez une partie autrement ou demandez à la direction de relever le plafond.</p>}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <ErrorNote message={error} />
      {creating ? (
        <div className="rounded-xl border border-gray-200 p-3 space-y-2">
          <Field label="Téléphone"><input className={inputCls} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="ex. 98 123 456" /></Field>
          <PhoneCustomerHint phone={phone} onName={setName} onExisting={(a) => { onSelect(a); setCreating(false); }} />
          <Field label="Nom du client"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="ex. Si Ahmed (voisin)" /></Field>
          <div className="flex gap-2">
            <Btn size="sm" onClick={() => setCreating(false)}>Annuler</Btn>
            <Btn size="sm" variant="primary" busy={busy} disabled={name.trim().length < 2} onClick={() => run(async () => { onSelect(await posApi.createCreditAccount({ name: name.trim(), phone: phone.trim() || null })); setCreating(false); })}>
              Ouvrir l’ardoise
            </Btn>
          </div>
        </div>
      ) : (
        <>
          <input className={inputCls} placeholder="Nom ou téléphone du client…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Rechercher une ardoise" />
          <ul className="max-h-48 overflow-y-auto divide-y divide-gray-100">
            {results.slice(0, 8).map((a) => (
              <li key={a.id}>
                <button onClick={() => onSelect(a)} className="w-full min-h-[44px] flex justify-between items-center gap-2 px-2 text-left text-sm hover:bg-gray-50 rounded-lg">
                  <span>{a.name}{a.phone && <span className="text-gray-500"> · {a.phone}</span>}</span>
                  <span className={cx('tabular-nums', a.balanceMil > 0 ? 'text-amber-700 font-semibold' : 'text-gray-500')}>{a.balanceMil > 0 ? <>doit <Money mil={a.balanceMil} /></> : 'à jour'}</span>
                </button>
              </li>
            ))}
            {results.length === 0 && <li className="text-sm text-gray-500 py-2">Aucune ardoise trouvée.</li>}
          </ul>
          <Btn size="sm" onClick={() => { setCreating(true); setName(query.replace(/[0-9 +]/g, '').trim()); setPhone(query.replace(/[^0-9 +]/g, '').trim()); }}>
            <NotebookPen size={14} /> Nouvelle ardoise
          </Btn>
        </>
      )}
    </div>
  );
};

// "Offert" on one item: a reason in one tap, within the person's daily ceiling (checked by the server).
// Staff drinks are not offers: they go through "Consommation équipe" (internal consumption).
const OFFER_REASONS = ['Client habitué', 'Attente trop longue', 'Erreur de commande', 'Offert par la maison'];
// line = null: "Tout offrir", every line still due, under the same daily ceiling.
const OfferLineModal: React.FC<{ sale: SaleDetail; line: OrderLine | null; onDone: (s: SaleDetail) => void; onClose: () => void }> = ({ sale, line, onDone, onClose }) => {
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const amount = line ? line.grossMil : sale.lines.filter((l) => l.status === 'active' && !l.offered).reduce((s, l) => s + l.grossMil, 0);
  return (
    <Modal
      title={line ? `Offrir ${line.quantity} × ${line.displayName}` : 'Tout offrir'}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Annuler</Btn>
          <Btn variant="primary" busy={busy} disabled={reason.trim().length < 2} onClick={() => run(async () => { onDone(line ? await posApi.offerLine(sale.id, line.id, reason.trim()) : await posApi.offerAll(sale.id, reason.trim())); onClose(); })}>
            <Gift size={16} /> Offrir (<Money mil={amount} />)
          </Btn>
        </>
      }
    >
      <ErrorNote message={error} />
      <div className="flex flex-wrap gap-2">
        {OFFER_REASONS.map((r) => (
          <button key={r} onClick={() => setReason(r)} className={cx('min-h-[44px] px-3 rounded-full border text-sm font-semibold', reason === r ? 'border-emerald-500 bg-emerald-50' : 'border-gray-200')}>{r}</button>
        ))}
      </div>
      <Field label="Motif"><input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <p className="text-xs text-gray-500">{line ? 'L’article reste' : 'Les articles restent'} sur le ticket à 0 ; compté dans « offerts » du rapport Z, dans votre plafond du jour. Boisson du personnel : utilisez « Équipe » en haut de la caisse.</p>
    </Modal>
  );
};

const CustomerBox: React.FC<{ sale: SaleDetail; onChange: (s: SaleDetail) => void }> = ({ sale, onChange }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CustomerSummary[]>([]);
  const [confirming, setConfirming] = useState<CustomerSummary | null>(null);
  const [rewards, setRewards] = useState<Awaited<ReturnType<typeof posApi.saleRewards>> | null>(null);
  const { busy, error, run } = useAction();

  useEffect(() => {
    if (sale.customerId) void posApi.saleRewards(sale.id).then(setRewards).catch(() => setRewards(null));
    else setRewards(null);
  }, [sale.id, sale.customerId, sale.totalMil]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) {
      setResults([]);
      return;
    }
    const t = window.setTimeout(() => void posApi.searchCustomers(q).then(setResults).catch(() => setResults([])), 250);
    return () => window.clearTimeout(t);
  }, [query]);

  if (sale.status !== 'open') return null;
  return (
    <div className="rounded-xl border border-gray-100 p-3 space-y-2">
      <p className="text-xs font-semibold text-gray-600 flex items-center gap-1.5">
        <UserRound size={14} /> Client fidèle
      </p>
      <ErrorNote message={error} />
      {sale.customerId ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Badge tone="green">Client identifié · {rewards?.available ?? '…'} points</Badge>
            {sale.paidMil === 0 && (
              <Btn size="sm" variant="ghost" busy={busy} onClick={() => run(async () => onChange(await posApi.setSaleCustomer(sale.id, null)))}>
                Retirer
              </Btn>
            )}
          </div>
          {rewards && rewards.rewards.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {rewards.rewards.map((r) => (
                <Btn
                  key={r.id}
                  size="sm"
                  variant={r.applied ? 'primary' : 'secondary'}
                  disabled={sale.paidMil > 0 || (!r.applied && rewards.available < r.pointsCost)}
                  busy={busy}
                  onClick={() => run(async () => onChange(r.applied ? await posApi.removeReward(sale.id, r.id) : await posApi.applyReward(sale.id, r.id)))}
                >
                  <Gift size={13} /> {r.name} ({r.pointsCost} pts)
                </Btn>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          <input className={inputCls} placeholder="Téléphone, email ou nom…" value={query} onChange={(e) => setQuery(e.target.value)} />
          {results.map((c) => (
            <button key={c.id} onClick={() => setConfirming(c)} className="w-full text-left px-3 py-2 rounded-lg hover:bg-gray-50 text-sm">
              {c.firstName} {c.lastName} <span className="text-gray-500">· {c.phone ?? c.email}</span>
            </button>
          ))}
        </>
      )}
      {confirming && (
        <Modal
          title="Confirmation du client"
          onClose={() => setConfirming(null)}
          footer={
            <>
              <Btn onClick={() => setConfirming(null)}>Annuler</Btn>
              <Btn
                variant="primary"
                busy={busy}
                onClick={() =>
                  run(async () => {
                    onChange(await posApi.setSaleCustomer(sale.id, confirming.id));
                    setConfirming(null);
                    setQuery('');
                  })
                }
              >
                Le client confirme
              </Btn>
            </>
          }
        >
          <p className="text-sm">
            Demandez au client de confirmer qu'il s'agit bien de son compte : <strong>{confirming.firstName} {confirming.lastName}</strong> ({confirming.phone ?? confirming.email}).
          </p>
        </Modal>
      )}
    </div>
  );
};

const DiscountBox: React.FC<{ sale: SaleDetail; onChange: (s: SaleDetail) => void }> = ({ sale, onChange }) => {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'percent' | 'fixed'>('percent');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  if (sale.status !== 'open' || sale.paidMil > 0) return null;
  const parsed = kind === 'percent' ? Math.round(Number(value.replace(',', '.')) * 100) : parseDtInput(value) ?? 0;
  return (
    <>
      <Btn size="sm" onClick={() => setOpen(true)}>
        <BadgePercent size={14} /> {sale.manualDiscount ? 'Modifier la remise' : 'Remise'}
      </Btn>
      {open && (
        <Modal
          title="Remise manuelle"
          onClose={() => setOpen(false)}
          footer={
            <>
              {sale.manualDiscount && (
                <Btn variant="ghost" busy={busy} onClick={() => run(async () => { onChange(await posApi.manualDiscount(sale.id, null)); setOpen(false); })}>
                  Retirer la remise
                </Btn>
              )}
              <Btn
                variant="primary"
                busy={busy}
                disabled={!parsed || parsed <= 0 || !reason.trim()}
                onClick={() => run(async () => { onChange(await posApi.manualDiscount(sale.id, { kind, value: parsed, reason: reason.trim() })); setOpen(false); })}
              >
                Appliquer
              </Btn>
            </>
          }
        >
          <ErrorNote message={error} />
          <p className="text-xs text-gray-500">Pour offrir, utilisez le cadeau sur un article ou « Tout offrir » : un seul plafond du jour.</p>
          <div className="flex flex-wrap gap-2">
            {['Client habitué', 'Attente trop longue', 'Erreur de commande', 'Geste commercial'].map((r) => (
              <button key={r} onClick={() => setReason(r)} className={cx('min-h-[40px] px-3 rounded-full border text-xs font-semibold', reason === r ? 'border-emerald-500 bg-emerald-50' : 'border-gray-200')}>
                {r}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(['percent', 'fixed'] as const).map((k) => (
              <button key={k} onClick={() => setKind(k)} className={cx('min-h-[44px] rounded-xl border text-sm font-semibold', kind === k ? 'border-emerald-500 bg-emerald-50' : 'border-gray-200')}>
                {k === 'percent' ? 'Pourcentage' : 'Montant'}
              </button>
            ))}
          </div>
          <Field label={kind === 'percent' ? 'Pourcentage (%)' : 'Montant (DT)'}>
            <input className={inputCls} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
          </Field>
          <Field label="Motif (obligatoire)">
            <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="ex. client habitué, attente" />
          </Field>
        </Modal>
      )}
    </>
  );
};

export const PaymentPanel: React.FC<{
  sale: SaleDetail;
  sessionId: string | null;
  registerId?: string | null;
  onClose: () => void;
  onUpdated?: (s: SaleDetail) => void;
  // Caisse: called once when the bill is fully paid; ticket printed and window closed by itself.
  onSettled?: (s: SaleDetail) => void;
  autoPrint?: boolean;
  autoCloseSeconds?: number;
  closeLabel?: string;
  onBackToPlan?: () => void;
}> = ({ sale: initial, sessionId, registerId, onClose, onUpdated, onSettled, autoPrint, autoCloseSeconds = 0, closeLabel = 'Nouvelle vente', onBackToPlan }) => {
  const { hasPermission } = useAuth();
  const [sale, setSale] = useState(initial);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [amount, setAmount] = useState('');
  const [lastChange, setLastChange] = useState<number | null>(null);
  const [payKey, setPayKey] = useState(newIdempotencyKey);
  const [printed, setPrinted] = useState(initial.printCount > 0);
  const [printNote, setPrintNote] = useState<string | null>(null);
  const [parts, setParts] = useState<SalePart[]>([]);
  const [splitting, setSplitting] = useState(false);
  const [creditAccount, setCreditAccount] = useState<CreditAccount | null>(null);
  const [offering, setOffering] = useState<OrderLine | null>(null);
  const [offerAll, setOfferAll] = useState(false);
  const { busy, error, run } = useAction();
  const methods = (Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).filter((m) => m !== 'credit' || hasPermission('pos:credit'));
  const canOfferLines = hasPermission('pos:offer');
  useEffect(() => {
    void posApi.saleSplits(initial.id).then(setParts).catch(() => setParts([]));
  }, [initial.id]);

  const update = (s: SaleDetail) => {
    setSale(s);
    onUpdated?.(s);
  };

  // Customer display (amélioration 07): what is due, what was paid, the change.
  useEffect(() => {
    if (!registerId) return;
    const lines = sale.orders.filter((o) => o.status === 'validated').flatMap((o) => o.lines.filter((l) => l.status === 'active')).map((l) => ({ name: l.displayName, quantity: l.quantity, totalMil: l.totalMil }));
    void posApi
      .publishDisplay(registerId, {
        mode: sale.status === 'completed' ? 'thanks' : 'payment',
        lines,
        discountMil: sale.discountMil,
        totalMil: sale.totalMil,
        paidMil: sale.paidMil,
        dueMil: sale.dueMil,
        changeMil: lastChange ?? 0,
        pickupNumber: sale.pickupNumber ?? null,
      })
      .catch(() => undefined);
  }, [sale, lastChange, registerId]);
  const entered = parseDtInput(amount);
  const due = sale.dueMil;
  const effective = entered ?? due;
  const previewChange = method === 'cash' && entered !== null ? changeDue(due, entered) : 0;
  const quick = useMemo(() => {
    const roundUp = (step: number) => Math.ceil(due / step) * step;
    return [...new Set([due, roundUp(CASH_STEP_MILLIMES * 20), roundUp(5000), roundUp(10_000), roundUp(20_000), 50_000].filter((v) => v >= due && v > 0))].slice(0, 5);
  }, [due]);

  const pay = () =>
    run(async () => {
      if (!sessionId) throw new Error("Aucune session de caisse ouverte : ouvrez la caisse avant d'encaisser.");
      if (method === 'credit' && !creditAccount) throw new Error('Choisissez le client de l’ardoise.');
      const res = await posApi.pay(sale.id, { sessionId, method, amountMil: method === 'credit' ? due : effective, creditAccountId: method === 'credit' ? creditAccount!.id : undefined }, payKey);
      setPayKey(newIdempotencyKey());
      setLastChange(res.payment.changeMil);
      setAmount('');
      update(res.sale);
    });

  const print = () =>
    run(async () => {
      const res = await posApi.print(sale.id);
      update(res.sale);
      setPrinted(true);
      // Printed by the register printer through the print agent, or here through the browser.
      if (!res.queued) await printTicket(res.sale, res.duplicateNumber);
      setPrintNote(res.queued ? `${res.duplicate ? `Duplicata n°${res.duplicateNumber}` : 'Ticket'} envoyé à l’imprimante de la caisse.` : `${res.duplicate ? `Duplicata n°${res.duplicateNumber}` : 'Ticket'} : impression lancée sur cet appareil.`);
    });

  const lines = sale.orders.filter((o) => o.status === 'validated').flatMap((o) => o.lines.filter((l) => l.status === 'active'));

  // Fully paid: settle hook, automatic ticket, then the next sale opens by itself (comptoir).
  const [countdown, setCountdown] = useState<number | null>(null);
  const settledOnce = useRef(initial.status === 'completed');
  useEffect(() => {
    if (sale.status !== 'completed' || settledOnce.current) return;
    settledOnce.current = true;
    onSettled?.(sale);
    if (autoPrint && !printed) void print();
    if (autoCloseSeconds > 0) setCountdown(autoCloseSeconds);
  }, [sale.status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      onClose();
      return;
    }
    const t = window.setTimeout(() => setCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [countdown]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard: F9 cash at the exact amount, Entrée encaisser, F10 print / reprint the ticket.
  const keys = useRef({ pay, print, cashExact: () => undefined as unknown });
  keys.current = {
    pay,
    print,
    cashExact: () => {
      setMethod('cash');
      setAmount('');
      return run(async () => {
        if (!sessionId) throw new Error("Aucune session de caisse ouverte : ouvrez la caisse avant d'encaisser.");
        const res = await posApi.pay(sale.id, { sessionId, method: 'cash', amountMil: due }, payKey);
        setPayKey(newIdempotencyKey());
        setLastChange(res.payment.changeMil);
        update(res.sale);
      });
    },
  };
  const canPay = sale.status !== 'completed' && parts.length === 0 && hasPermission('pos:collect') && due > 0;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (busy) return;
      if (e.key === 'F9' && canPay && document.querySelectorAll('[role="dialog"]').length <= 1) {
        e.preventDefault();
        void keys.current.cashExact();
      } else if (e.key === 'Enter' && canPay && (e.target === document.body || (e.target as HTMLElement).dataset?.payInput !== undefined) && document.querySelectorAll('[role="dialog"]').length <= 1) {
        e.preventDefault();
        void keys.current.pay();
      } else if (e.key === 'F10' && sale.status === 'completed') {
        e.preventDefault();
        void keys.current.print();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, canPay, sale.status]);

  return (
    <Modal title={sale.status === 'completed' ? `Ticket ${sale.ticketNumber}` : sale.tableName ? `Addition — ${sale.tableName}` : 'Encaissement'} onClose={onClose} wide>
      <ErrorNote message={error} />
      {sale.status !== 'completed' && lines.some((l) => l.cancellationRequested) && (
        <p className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm">
          Une annulation attend la décision du gérant sur cette addition. Faites-la valider avant d’encaisser, sinon l’article reste dû.
        </p>
      )}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="space-y-2">
          <ul className="text-sm divide-y divide-gray-100 max-h-72 overflow-y-auto">
            {lines.map((l) => (
              <li key={l.id} className="py-1.5 flex justify-between items-start gap-2">
                <span className="min-w-0 flex-1">
                  {l.quantity} × {l.displayName}
                  {l.itemDiscounts.map((d) => (
                    <span key={d.label} className="block text-xs text-emerald-700">{d.label} −<Money mil={d.amountMil} /></span>
                  ))}
                  {l.offered && <span className="block text-[11px] text-gray-500">par {l.offered.by}</span>}
                </span>
                <Money mil={l.grossMil} className="font-medium" />
                {canOfferLines && sale.status === 'open' && (
                  l.offered ? (
                    <button onClick={() => run(async () => update(await posApi.unofferLine(sale.id, l.id)))} aria-label={`Annuler l’offert sur ${l.displayName}`} title="Annuler l’offert" className="shrink-0 w-11 h-11 -my-2 flex items-center justify-center rounded-lg text-emerald-700 hover:bg-gray-100"><Gift size={16} fill="currentColor" /></button>
                  ) : (
                    <button onClick={() => setOffering(l)} aria-label={`Offrir ${l.displayName}`} title="Offrir cet article" className="shrink-0 w-11 h-11 -my-2 flex items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100"><Gift size={16} /></button>
                  )
                )}
              </li>
            ))}
          </ul>
          {canOfferLines && sale.status === 'open' && sale.paidMil === 0 && lines.filter((l) => !l.offered).length > 1 && (
            <Btn size="sm" onClick={() => setOfferAll(true)}>
              <Gift size={14} /> Tout offrir
            </Btn>
          )}
          {sale.ticketDiscounts.map((d) => (
            <p key={d.label} className="text-sm text-emerald-700 flex justify-between">
              <span>{d.label}</span> <span>−<Money mil={d.amountMil} /></span>
            </p>
          ))}
          <div className="border-t border-gray-200 pt-2 space-y-1 text-sm">
            <p className="flex justify-between text-base font-bold"><span>Total</span> <Money mil={sale.totalMil} /></p>
            <p className="flex justify-between text-gray-600"><span>Déjà réglé</span> <Money mil={sale.paidMil} /></p>
            <p className={cx('flex justify-between font-semibold', due > 0 ? 'text-amber-700' : 'text-emerald-700')}>
              <span>Reste à régler</span> <Money mil={due} />
            </p>
          </div>
          {sale.payments.length > 0 && (
            <ul className="text-xs text-gray-500 space-y-0.5">
              {sale.payments.map((p) => (
                <li key={p.id}>
                  {p.method === 'credit' && p.note ? p.note : PAYMENT_METHOD_LABELS[p.method]} {formatDt(p.amountMil)}
                  {p.changeMil > 0 && ` (rendu ${formatDt(p.changeMil)})`}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-3">
          {sale.status === 'completed' ? (
            <div className="space-y-3 text-center py-4">
              <span className="mx-auto w-16 h-16 rounded-full bg-emerald-600 text-white flex items-center justify-center"><Check size={34} strokeWidth={3} /></span>
              <p className="text-emerald-700 font-bold text-xl">Vente réglée</p>
              {sale.ticketNumber && <p className="text-sm text-gray-500">Ticket {sale.ticketNumber}</p>}
              {lastChange !== null && lastChange > 0 && (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 py-3">
                  <p className="text-sm font-semibold text-amber-800">Monnaie à rendre</p>
                  <p className="text-5xl font-extrabold text-amber-900 tabular-nums"><Money mil={lastChange} /></p>
                </div>
              )}
              {sale.pickupNumber ? <p className="text-lg font-bold">Retrait n° {sale.pickupNumber}</p> : null}
              {countdown !== null && <p className="text-xs text-gray-400">Nouvelle vente dans {countdown} s</p>}
              {printNote && <p role="status" className="text-sm font-semibold text-emerald-700">{printNote}</p>}
              <Btn variant="primary" size="lg" onClick={print} busy={busy} disabled={printed && !hasPermission('pos:reprint')}>
                <Printer size={18} /> {printed ? 'Réimprimer (duplicata)' : 'Imprimer le ticket'}
              </Btn>
              <div className="flex flex-wrap justify-center gap-2">
                <Btn size="lg" variant="primary" onClick={onClose}>{closeLabel}</Btn>
                {onBackToPlan && <Btn size="lg" onClick={onBackToPlan}>Plan de salle</Btn>}
              </div>
            </div>
          ) : sale.totalMil === 0 && sale.paidMil === 0 && lines.length > 0 ? (
            <div className="space-y-3 text-center py-4">
              <Gift size={36} className="mx-auto text-emerald-600" />
              <p className="font-semibold">Tout est offert : rien à encaisser.</p>
              <Btn variant="primary" size="lg" busy={busy} disabled={!hasPermission('pos:collect')} onClick={() => run(async () => update(await posApi.closeFreeSale(sale.id)))}>
                Clôturer le ticket à 0
              </Btn>
            </div>
          ) : parts.length > 0 ? (
            <SplitPayView sale={sale} parts={parts} sessionId={sessionId} onParts={setParts} onSale={update} />
          ) : (
            <>
              <div className={cx('grid gap-2', methods.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3')}>
                {methods.map((m) => {
                  const Icon = METHOD_ICON[m];
                  return (
                    <button
                      key={m}
                      onClick={() => setMethod(m)}
                      className={cx('min-h-[64px] rounded-xl border flex flex-col items-center justify-center gap-1 text-xs font-semibold', method === m ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-gray-200')}
                    >
                      <Icon size={20} /> {PAYMENT_METHOD_LABELS[m]}
                    </button>
                  );
                })}
              </div>
              {method === 'credit' ? (
                <CreditPicker due={due} selected={creditAccount} onSelect={setCreditAccount} />
              ) : (
                <Field label={method === 'cash' ? 'Montant reçu (DT)' : 'Montant (DT)'} hint={method === 'card' ? 'Saisie manuelle : le TPE n’est pas relié au logiciel.' : undefined}>
                  <input data-pay-input className={cx(inputCls, 'text-lg font-semibold')} inputMode="decimal" placeholder={formatDt(due, false)} value={amount} onChange={(e) => setAmount(e.target.value)} />
                </Field>
              )}
              {method === 'cash' && (
                <div className="flex flex-wrap gap-2">
                  {quick.map((v) => (
                    <Btn key={v} size="sm" variant={v === due ? 'primary' : 'secondary'} onClick={() => setAmount(formatDt(v, false))}>
                      {v === due && 'Montant exact · '}
                      <Money mil={v} />
                    </Btn>
                  ))}
                </div>
              )}
              {entered !== null && entered < due && method === 'cash' && (
                <p className="text-sm font-semibold text-amber-700">
                  Paiement partiel : il restera <Money mil={due - entered} /> à régler.
                </p>
              )}
              {method === 'cash' && previewChange > 0 && (
                <p className="text-lg font-bold text-emerald-700">
                  Monnaie à rendre : <Money mil={previewChange} />
                </p>
              )}
              <Btn variant="primary" size="lg" className="w-full" busy={busy} disabled={!hasPermission('pos:collect') || effective <= 0 || (method === 'credit' && !creditAccount)} onClick={pay}>
                {method === 'credit' ? 'Mettre sur l’ardoise' : 'Encaisser'} <Money mil={method === 'cash' ? Math.min(effective, due) : method === 'credit' ? due : effective} />
                <kbd className="hidden lg:inline ml-1 px-1.5 rounded bg-white/20 text-[11px] font-mono">Entrée</kbd>
              </Btn>
              <p className="text-[11px] text-gray-400 hidden lg:block">Raccourcis : F9 espèces au montant exact · Entrée encaisser · F10 imprimer le ticket.</p>
              <div className="flex flex-wrap gap-2">
                {hasPermission('pos:discount') && <DiscountBox sale={sale} onChange={update} />}
                <Btn size="sm" busy={busy} onClick={() => run(async () => { const r = await posApi.printBill(sale.id, registerId ?? null, sessionId); if (!r.queued) await printBill(sale, r.document); })}>
                  <Printer size={14} /> Imprimer l'addition
                </Btn>
                {sale.paidMil === 0 && sale.totalMil > 0 && hasPermission('pos:collect') && (
                  <Btn size="sm" onClick={() => setSplitting(true)}>
                    <Split size={14} /> Partager l'addition
                  </Btn>
                )}
              </div>
              <CustomerBox sale={sale} onChange={update} />
            </>
          )}
        </div>
      </div>
      {offering && <OfferLineModal sale={sale} line={offering} onDone={update} onClose={() => setOffering(null)} />}
      {offerAll && <OfferLineModal sale={sale} line={null} onDone={update} onClose={() => setOfferAll(false)} />}
      {splitting && (
        <SplitSetupModal
          sale={sale}
          onClose={() => setSplitting(false)}
          onDone={(p) => {
            setParts(p);
            setSplitting(false);
          }}
        />
      )}
    </Modal>
  );
};
