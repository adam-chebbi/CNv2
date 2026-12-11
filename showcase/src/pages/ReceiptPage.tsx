import { Award, CalendarClock, Check, CreditCard, Gift, MapPin, Phone, QrCode, ShoppingBag, Store, Star, UserRound, UtensilsCrossed } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ThemeToggle } from '../components/ThemeToggle';
import { Link } from '../lib/router';
import { ApiError, dt, qrApi, type ReceiptView } from '../qr/api';
import { Button, Notice } from '../qr/ui';

// /r/<token>: the page opened by the QR code printed at the bottom of a ticket. What was ordered
// and how (QR code of the table, waiter, counter), the totals, the payment and the points. A guest
// who was not identified at the till can add this ticket's points to their card here, once.

const when = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { timeZone: 'Africa/Tunis', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Africa/Tunis', day: 'numeric', month: 'long' });
const pts = (n: number) => `${n} point${n > 1 ? 's' : ''}`;

const CHANNEL: Record<string, { label: string; icon: typeof QrCode }> = {
  qr: { label: 'Commandé depuis le QR code de la table', icon: QrCode },
  staff: { label: 'Commandé auprès du serveur', icon: UserRound },
  counter: { label: 'Commandé au comptoir', icon: Store },
};

function Row({ left, right, strong, muted }: { left: ReactNode; right: ReactNode; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 ${strong ? 'text-[1.35rem] font-semibold text-ink' : muted ? 'text-[13.5px] text-muted' : 'text-[15px] text-ink'}`}>
      <span className="min-w-0">{left}</span>
      <span className="shrink-0 tabular-nums">{right}</span>
    </div>
  );
}

const Rule = () => <div aria-hidden className="my-4 border-t border-dashed border-line" />;

function Loyalty({ token, data, onChange }: { token: string; data: ReceiptView; onChange: (v: ReceiptView) => void }) {
  const [phone, setPhone] = useState('');
  const [firstName, setFirstName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const l = data.loyalty;
  if (!l) return null;

  const claim = async (e?: FormEvent, withPhone = true) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const points = l.kind === 'claim' ? l.points : 0;
      onChange(await qrApi.claimReceipt(token, withPhone ? phone : undefined, withPhone ? firstName : undefined));
      setDone(points);
      window.dispatchEvent(new Event('cn-loyalty-changed'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Une erreur est survenue.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-6 rounded-3xl border border-line bg-card p-6 shadow-[0_1px_0_0] shadow-line/60">
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand/15 text-ink">
          <Award size={20} />
        </span>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-subtle">Fidélité</p>
          <p className="font-serif text-[1.45rem] leading-tight text-ink">
            {l.kind === 'member' ? (l.earned > 0 ? `+${pts(l.earned)} avec ce ticket` : 'Ticket sur votre carte') : `${pts(l.points)} à gagner`}
          </p>
        </div>
      </div>

      {done !== null && (
        <div className="mt-4">
          <Notice tone="success">
            <span className="inline-flex items-center gap-2">
              <Check size={16} /> {pts(done)} ajoutés à votre carte. Ce téléphone s’en souviendra pour la prochaine fois.
            </span>
          </Notice>
        </div>
      )}

      {l.kind === 'member' ? (
        <div className="mt-4 space-y-2 text-[15px] text-muted">
          {l.redeemed.map((r) => (
            <p key={r} className="flex items-center gap-2">
              <Gift size={16} className="text-accent" /> Récompense utilisée : <span className="text-ink">{r}</span>
            </p>
          ))}
          {l.balance !== null && (
            <p>
              Solde de votre carte : <span className="font-semibold text-ink">{pts(l.balance)}</span>
            </p>
          )}
          {l.next && (
            <p>
              Plus que <span className="font-semibold text-ink">{pts(l.next.missing)}</span> pour : {l.next.name}
            </p>
          )}
          <Link to="/fidelite" className="inline-flex min-h-[44px] items-center text-[14px] font-semibold text-ink underline decoration-line underline-offset-4 hover:decoration-brand">
            Voir ma carte et mes achats
          </Link>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <p className="flex items-center gap-2 text-[14px] text-muted">
            <CalendarClock size={16} /> À récupérer avant le {day(l.until)}, une seule fois.
          </p>
          {l.deviceCard && (
            <Button busy={busy} onClick={() => void claim(undefined, false)} className="w-full">
              Ajouter à ma carte ({l.deviceCard})
            </Button>
          )}
          <form onSubmit={(e) => void claim(e)} className="space-y-3">
            {l.deviceCard && <p className="text-[13px] text-subtle">Ou avec un autre numéro :</p>}
            <label className="block">
              <span className="mb-1 block text-[13px] font-medium text-muted">Votre numéro de téléphone</span>
              <span className="relative block">
                <Phone size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-subtle" />
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/[^\d+ ]/g, '').slice(0, 16))}
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="98 123 456"
                  className="min-h-[48px] w-full rounded-2xl border border-line bg-page pl-11 pr-4 text-[16px] text-ink placeholder:text-subtle focus:border-brand focus:outline-none"
                  required
                />
              </span>
            </label>
            <label className="block">
              <span className="mb-1 block text-[13px] font-medium text-muted">Prénom (facultatif)</span>
              <input
                value={firstName}
                onChange={(e) => setFirstName(e.target.value.slice(0, 40))}
                autoComplete="given-name"
                className="min-h-[48px] w-full rounded-2xl border border-line bg-page px-4 text-[16px] text-ink focus:border-brand focus:outline-none"
              />
            </label>
            <Button type="submit" busy={busy} variant={l.deviceCard ? 'outline' : 'primary'} disabled={phone.replace(/\D/g, '').length < 8} className="w-full">
              Gagner {pts(l.points)}
            </Button>
            <p className="text-[12.5px] leading-relaxed text-subtle">Sans compte ni mot de passe : votre numéro sert seulement à votre carte de fidélité.</p>
          </form>
        </div>
      )}
      {error && (
        <div className="mt-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </section>
  );
}

export function ReceiptPage({ token }: { token: string }) {
  const [data, setData] = useState<ReceiptView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Votre ticket — Café Noir';
    qrApi
      .receipt(token)
      .then(setData)
      .catch((e) => setError(e instanceof ApiError && e.status === 404 ? 'Ce ticket est introuvable. Vérifiez le QR code imprimé en bas du ticket.' : 'Le ticket ne peut pas être affiché pour le moment. Réessayez dans un instant.'));
  }, [token]);

  return (
    <div className="flex min-h-[100dvh] flex-col bg-page text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-page/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-2xl items-center justify-between gap-3 px-5">
          <Link to="/" className="flex items-center gap-2" aria-label="Café Noir — accueil">
            <img src="/logo-icon.png" alt="" className="h-8 w-auto dark:hidden" />
            <img src="/logo-icon-dark.png" alt="" className="hidden h-8 w-auto dark:block" />
            <img src="/logo-text.png" alt="Café Noir" className="h-4 w-auto dark:hidden" />
            <img src="/logo-text-dark.png" alt="Café Noir" className="hidden h-4 w-auto dark:block" />
          </Link>
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-5 py-8 sm:py-12">
        <p className="text-[11px] font-semibold uppercase tracking-[0.25em] text-subtle">Votre ticket</p>
        <h1 className="mt-2 font-serif text-[2.3rem] leading-[1.05] text-ink sm:text-5xl">Merci pour votre visite</h1>

        {error ? (
          <div className="mt-8">
            <Notice tone="error">{error}</Notice>
          </div>
        ) : !data ? (
          <div className="mt-8 space-y-3" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-2xl bg-section" />
            ))}
          </div>
        ) : (
          <>
            <p className="mt-3 text-[15px] capitalize text-muted">{when(data.at)}</p>

            {/* How it was ordered, where, by whom. */}
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              {data.channels.map((c) => {
                const C = CHANNEL[c];
                if (!C) return null;
                return (
                  <p key={c} className="flex items-center gap-3 rounded-2xl border border-line bg-card px-4 py-3 text-[14px] text-ink">
                    <C.icon size={18} className="shrink-0 text-accent" /> {C.label}
                  </p>
                );
              })}
              <p className="flex items-center gap-3 rounded-2xl border border-line bg-card px-4 py-3 text-[14px] text-ink">
                {data.service.kind === 'table' ? <UtensilsCrossed size={18} className="shrink-0 text-accent" /> : <ShoppingBag size={18} className="shrink-0 text-accent" />}
                {data.service.label}
                {data.service.covers ? ` · ${data.service.covers} couvert${data.service.covers > 1 ? 's' : ''}` : ''}
                {data.pickupNumber ? ` · retrait n° ${data.pickupNumber}` : ''}
              </p>
            </div>

            {/* The ticket itself. */}
            <article className="mt-6 rounded-3xl border border-line bg-card p-6 shadow-[0_1px_0_0] shadow-line/60 sm:p-8">
              <div className="text-center">
                <img src="/logo-icon.png" alt="" className="mx-auto h-12 w-auto dark:hidden" />
                <img src="/logo-icon-dark.png" alt="" className="mx-auto hidden h-12 w-auto dark:block" />
                <p className="mt-2 font-serif text-2xl text-ink">{data.cafe.name}</p>
                {data.cafe.address && (
                  <p className="mt-1 inline-flex items-center gap-1.5 text-[13.5px] text-muted">
                    <MapPin size={14} /> {data.cafe.address}
                  </p>
                )}
                {data.cafe.phone && <p className="text-[13.5px] text-muted">Tél. {data.cafe.phone}</p>}
              </div>
              <Rule />
              <div className="space-y-1.5">
                <Row left="Ticket n°" right={data.ticketNumber ?? '—'} muted />
                {data.orderNumbers.length > 0 && <Row left={data.orderNumbers.length > 1 ? 'Commandes n°' : 'Commande n°'} right={data.orderNumbers.join(', ')} muted />}
                {data.cashier && <Row left="Caissier" right={data.cashier} muted />}
                {data.waiters.length > 0 && <Row left={data.waiters.length > 1 ? 'Serveurs' : 'Serveur'} right={data.waiters.join(', ')} muted />}
                {data.customer && <Row left="Client" right={data.customer} muted />}
              </div>
              <Rule />
              <ul className="space-y-3">
                {data.items.map((it, i) => (
                  <li key={i}>
                    <Row
                      left={
                        <>
                          <span className="mr-2 inline-block min-w-[1.5rem] tabular-nums text-muted">{it.quantity}</span>
                          {it.name}
                          {it.variant ? <span className="text-muted"> ({it.variant})</span> : null}
                        </>
                      }
                      right={dt(it.baseMil)}
                    />
                    {it.extras.map((e) => (
                      <Row key={e.name} left={<span className="pl-8">+ {e.name}</span>} right={e.priceMil > 0 ? dt(e.priceMil) : ''} muted />
                    ))}
                    {it.discounts.map((d) => (
                      <Row key={d.label} left={<span className="pl-8">{d.label}</span>} right={`-${dt(d.amountMil)}`} muted />
                    ))}
                  </li>
                ))}
              </ul>
              <Rule />
              <div className="space-y-1.5">
                <Row left="Sous-total" right={dt(data.subtotalMil)} muted />
                {data.ticketDiscounts.map((d) => (
                  <Row key={d.label} left={d.label} right={`-${dt(d.amountMil)}`} muted />
                ))}
                {data.vat.map((v) => (
                  <Row key={v.rate} left={`dont TVA ${Math.round(v.rate * 100)} %`} right={dt(v.vatMil)} muted />
                ))}
                <div className="pt-2">
                  <Row left="Total" right={dt(data.totalMil)} strong />
                </div>
              </div>
              {data.payments.length > 0 && (
                <>
                  <Rule />
                  <div className="space-y-1.5">
                    {data.payments.map((p, i) => (
                      <div key={i}>
                        <Row
                          left={
                            <span className="inline-flex items-center gap-2">
                              <CreditCard size={15} className="text-subtle" /> {p.method}
                            </span>
                          }
                          right={dt(p.amountMil)}
                          muted
                        />
                        {p.changeMil > 0 && <Row left="Monnaie rendue" right={dt(p.changeMil)} muted />}
                      </div>
                    ))}
                  </div>
                </>
              )}
              <Rule />
              <p className="text-center font-serif text-xl text-ink">{data.cafe.thanks || 'Merci et à bientôt !'}</p>
              {data.cafe.openingHours && <p className="mt-1 text-center text-[13px] text-muted">{data.cafe.openingHours}</p>}
            </article>

            <Loyalty token={token} data={data} onChange={setData} />

            <div className="mt-6 flex flex-wrap gap-3">
              {data.reviewUrl && (
                <a href={data.reviewUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[48px] items-center gap-2 rounded-full border border-line px-6 text-[14px] font-semibold text-ink hover:border-brand">
                  <Star size={16} /> Donner mon avis
                </a>
              )}
              <Link to="/menu" className="inline-flex min-h-[48px] items-center gap-2 rounded-full border border-line px-6 text-[14px] font-semibold text-ink hover:border-brand">
                <UtensilsCrossed size={16} /> Voir la carte
              </Link>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
