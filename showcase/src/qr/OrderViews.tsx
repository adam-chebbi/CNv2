import { Minus, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { computeCart } from '../../../src/data/pricing';
import { ApiError, dt, newKey, qrApi } from './api';
import { useT } from './i18n';
import { useQr } from './QrContext';
import { Button, Notice, SectionTitle } from './ui';

// Commande (the basket), Suivi (each order's progress) and Addition (the table's bill).

export function OrderView({ onSent, onBrowse }: { onSent: () => void; onBrowse: () => void }) {
  const { t } = useT();
  const { code, basket, setBasket, catalog, menu, info, withPosition, refreshVisit } = useQr();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState(newKey);
  const priced = useMemo(() => {
    if (!catalog || basket.length === 0) return null;
    try {
      return computeCart(basket, catalog, menu?.offers ?? [], { now: new Date() });
    } catch {
      return null;
    }
  }, [basket, catalog, menu]);
  const ordering = info?.features?.ordering !== false;

  const send = async () => {
    setError(null);
    let position;
    try {
      position = await withPosition();
    } catch {
      return; // the guest closed the location dialog
    }
    setBusy(true);
    try {
      await qrApi.order(code, basket, position, key);
      setBasket([]);
      setKey(newKey());
      await refreshVisit();
      onSent();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Une erreur est survenue.');
    } finally {
      setBusy(false);
    }
  };

  if (basket.length === 0) {
    return (
      <div className="py-16 text-center">
        <p className="font-serif text-2xl text-ink">{t('Votre commande est vide.')}</p>
        <Button variant="outline" className="mt-6" onClick={onBrowse}>{t('Parcourir le menu')}</Button>
      </div>
    );
  }

  return (
    <div>
      <SectionTitle>{t('Commande')}</SectionTitle>
      <ul className="divide-y divide-line rounded-2xl bg-card px-4 shadow-[0_1px_0_0] shadow-line/60">
        {basket.map((line, i) => {
          const p = priced?.lines[i];
          const article = catalog?.articles.get(line.articleId);
          return (
            <li key={i} className="flex items-center gap-3 py-4">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink">{p?.displayName ?? article?.name ?? '—'}</p>
                {line.instruction && <p className="text-[13px] text-muted">{line.instruction}</p>}
                <p className="mt-1 text-[13px] tabular-nums text-muted">{p ? dt(p.totalMil) : ''}</p>
              </div>
              <div className="flex items-center rounded-full border border-line">
                <button type="button" aria-label="Moins" onClick={() => setBasket((b) => (b[i].quantity <= 1 ? b.filter((_, j) => j !== i) : b.map((l, j) => (j === i ? { ...l, quantity: l.quantity - 1 } : l))))} className="flex h-10 w-10 items-center justify-center text-muted hover:text-ink">
                  {line.quantity <= 1 ? <Trash2 size={15} /> : <Minus size={15} />}
                </button>
                <span className="w-5 text-center text-[14px] font-semibold tabular-nums">{line.quantity}</span>
                <button type="button" aria-label="Plus" onClick={() => setBasket((b) => b.map((l, j) => (j === i ? { ...l, quantity: Math.min(20, l.quantity + 1) } : l)))} className="flex h-10 w-10 items-center justify-center text-muted hover:text-ink">
                  <Plus size={15} />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {priced && priced.discountMil > 0 && <p className="mt-4 flex justify-between text-[14px] text-muted"><span>Réductions</span><span className="tabular-nums">−{dt(priced.discountMil)}</span></p>}
      <p className="mt-4 flex items-baseline justify-between">
        <span className="text-[14px] text-muted">{t('Total')}</span>
        <span className="font-serif text-3xl tabular-nums text-ink">{priced ? dt(priced.totalMil) : '—'}</span>
      </p>
      {error && <div className="mt-4"><Notice tone="error">{error}</Notice></div>}
      {!ordering && <div className="mt-4"><Notice>La commande par téléphone est fermée pour le moment. Appelez un serveur depuis l’onglet Plus.</Notice></div>}
      <Button className="mt-6 w-full" busy={busy} disabled={!ordering || !priced} onClick={() => void send()}>{t('Envoyer la commande')}</Button>
      <p className="mt-3 text-center text-[12.5px] text-subtle">Notre équipe valide chaque commande avant de la préparer.</p>
    </div>
  );
}

const ORDER_STATUS: Record<string, string> = {
  pending_validation: 'En attente de validation',
  awaiting_customer: 'À confirmer de votre part',
  validated: 'Acceptée',
  rejected: 'Refusée',
  cancelled: 'Annulée',
};
const PREP: Record<string, string> = { to_prepare: 'Acceptée', in_progress: 'En préparation', ready: 'Prête', served: 'Servie' };
const STEPS = ['En attente de validation', 'Acceptée', 'En préparation', 'Prête', 'Servie'];

export function TrackView() {
  const { t } = useT();
  const { code, visit, refreshVisit } = useQr();
  const [busy, setBusy] = useState<string | null>(null);
  const orders = visit?.myOrders ?? [];
  if (orders.length === 0) return <div className="py-16 text-center font-serif text-2xl text-ink">{t('Aucune commande pour le moment.')}</div>;
  return (
    <div>
      <SectionTitle>{t('Suivi')}</SectionTitle>
      <div className="space-y-4">
        {orders.map((o) => {
          const active = o.lines.filter((l) => l.status === 'active');
          const stage =
            o.status !== 'validated'
              ? ORDER_STATUS[o.status]
              : active.every((l) => l.prepStatus === 'served')
                ? 'Servie'
                : active.some((l) => l.prepStatus === 'ready')
                  ? 'Prête'
                  : active.some((l) => l.prepStatus === 'in_progress')
                    ? 'En préparation'
                    : 'Acceptée';
          const step = STEPS.indexOf(stage);
          return (
            <article key={o.id} className="rounded-2xl bg-card p-5 shadow-[0_1px_0_0] shadow-line/60">
              <div className="flex items-baseline justify-between gap-3">
                <p className="font-serif text-xl text-ink">N° {o.number}</p>
                <p className="text-[13px] text-muted">{new Date(o.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Tunis' })}</p>
              </div>
              <p className="mt-1 text-[14px] font-semibold text-ink">{t(stage)}</p>
              {step >= 0 && (
                <div className="mt-3 flex gap-1.5" aria-hidden>
                  {STEPS.map((s, i) => <span key={s} className={`h-1 flex-1 rounded-full ${i <= step ? 'bg-brand' : 'bg-line'}`} />)}
                </div>
              )}
              {o.rejectionReason && <p className="mt-3 text-[14px] text-muted">{o.rejectionReason}</p>}
              {o.status === 'awaiting_customer' && o.changeRequest && <p className="mt-3 text-[14px] text-ink">{o.changeRequest}</p>}
              <ul className="mt-4 space-y-1.5 text-[14px]">
                {o.lines.map((l) => (
                  <li key={l.id} className={`flex justify-between gap-3 ${l.status !== 'active' ? 'text-subtle line-through' : 'text-muted'}`}>
                    <span>{l.quantity} × {l.displayName}{o.status === 'validated' && l.status === 'active' && PREP[l.prepStatus] ? ` — ${t(PREP[l.prepStatus])}` : ''}</span>
                    <span className="tabular-nums">{dt(l.totalMil)}</span>
                  </li>
                ))}
              </ul>
              {o.status === 'awaiting_customer' && (
                <div className="mt-4 flex gap-2">
                  <Button className="flex-1" busy={busy === o.id} onClick={() => { setBusy(o.id); void qrApi.confirm(code, o.id, true).then(refreshVisit).finally(() => setBusy(null)); }}>{t('Accepter')}</Button>
                  <Button variant="outline" className="flex-1" onClick={() => { setBusy(o.id); void qrApi.confirm(code, o.id, false).then(refreshVisit).finally(() => setBusy(null)); }}>{t('Refuser')}</Button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

export function BillView() {
  const { t } = useT();
  const { code, visit, info, withPosition, refreshVisit } = useQr();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const bill = visit?.bill;
  const due = bill ? bill.totalMil - bill.paidMil : 0;
  const asked = visit?.activeRequests.some((r) => r.type === 'bill');
  const ask = async (reason: 'bill_cash' | 'bill_card') => {
    setMessage(null);
    try {
      if (!info?.joined) await withPosition();
    } catch {
      return;
    }
    setBusy(true);
    try {
      await qrApi.request(code, 'bill', reason);
      await refreshVisit();
      setMessage({ tone: 'success', text: t('Addition demandée. Un serveur arrive.') });
    } catch (e) {
      setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : 'Une erreur est survenue.' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <SectionTitle>{t('Addition')}</SectionTitle>
      {!bill || (bill.lines.length === 0 && bill.pendingLines.length === 0) ? (
        <p className="py-10 text-center font-serif text-2xl text-ink">{t('Aucune commande pour le moment.')}</p>
      ) : (
        <div className="rounded-2xl bg-card p-5 shadow-[0_1px_0_0] shadow-line/60">
          <ul className="space-y-2 text-[14.5px]">
            {bill.lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-3 text-muted">
                <span>{l.quantity} × {l.displayName}</span>
                <span className="tabular-nums text-ink">{dt(l.totalMil)}</span>
              </li>
            ))}
          </ul>
          {bill.pendingLines.length > 0 && (
            <div className="mt-4 border-t border-line pt-3 text-[13.5px] text-subtle">
              <p className="mb-1 font-semibold">{t('En attente de validation :')}</p>
              {bill.pendingLines.map((l, i) => <p key={i}>{l.quantity} × {l.displayName}</p>)}
            </div>
          )}
          {bill.ticketDiscounts.map((d) => <p key={d.label} className="mt-3 flex justify-between text-[14px] text-muted"><span>{d.label}</span><span className="tabular-nums">−{dt(d.amountMil)}</span></p>)}
          <div className="mt-4 space-y-1 border-t border-line pt-4">
            {bill.paidMil > 0 && <p className="flex justify-between text-[14px] text-muted"><span>{t('Déjà réglé')}</span><span className="tabular-nums">{dt(bill.paidMil)}</span></p>}
            <p className="flex items-baseline justify-between"><span className="text-[14px] text-muted">{t('Reste à régler')}</span><span className="font-serif text-3xl tabular-nums text-ink">{dt(due)}</span></p>
          </div>
        </div>
      )}
      {message && <div className="mt-4"><Notice tone={message.tone}>{message.text}</Notice></div>}
      {info?.features?.bill !== false && due > 0 && !asked && (
        <div className="mt-6">
          <p className="mb-3 text-[14px] font-semibold text-ink">{t('Demander l’addition')}</p>
          <div className="grid grid-cols-2 gap-3">
            <Button variant="outline" busy={busy} onClick={() => void ask('bill_cash')}>{t('En espèces')}</Button>
            <Button variant="outline" busy={busy} onClick={() => void ask('bill_card')}>{t('Par carte')}</Button>
          </div>
        </div>
      )}
      {asked && !message && <div className="mt-4"><Notice tone="success">{t('Addition demandée. Un serveur arrive.')}</Notice></div>}
    </div>
  );
}
