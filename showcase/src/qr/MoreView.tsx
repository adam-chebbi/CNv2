import { Copy, ExternalLink, MapPin, Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTheme } from '../lib/theme';
import { ApiError, qrApi, type CallReason, type LoyaltyCard } from './api';
import { useT } from './i18n';
import { useQr } from './QrContext';
import { Button, Notice, SectionTitle, Sheet } from './ui';

// Plus: call a waiter with a reason, loyalty points by phone number, review (in the app, then on
// Google Maps with the text already copied), language and theme.

const REASONS: { id: CallReason; label: string }[] = [
  { id: 'water', label: 'Eau' },
  { id: 'sugar', label: 'Sucre' },
  { id: 'napkins', label: 'Serviettes' },
  { id: 'order', label: 'Passer commande' },
  { id: 'other', label: 'Autre' },
];

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl bg-card p-5 shadow-[0_1px_0_0] shadow-line/60">
      <h3 className="mb-4 font-serif text-[1.45rem] leading-tight text-ink">{title}</h3>
      {children}
    </section>
  );
}

export function LoyaltyBlock({ code }: { code?: string }) {
  const { t } = useT();
  const [card, setCard] = useState<LoyaltyCard | null>(null);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void qrApi.loyaltyCard().then(setCard).catch(() => setCard(null));
  }, []);
  if (card && !card.enabled) return null;
  return (
    <Block title={t('Mes points')}>
      {card?.points != null ? (
        <div>
          <p className="font-serif text-4xl tabular-nums text-ink">{card.points} <span className="font-sans text-[15px] text-muted">{t('points')}</span></p>
          <p className="mt-1 text-[14px] text-muted">{card.firstName}{card.phone ? ` · ${card.phone}` : ''}</p>
          {card.rewardsReady && card.rewardsReady.length > 0 && <p className="mt-3 text-[14px] text-ink">{t('Récompenses disponibles :')} {card.rewardsReady.map((r) => r.name).join(', ')}</p>}
          {card.nextReward && <p className="mt-2 text-[14px] text-muted">{t('Prochaine récompense :')} {card.nextReward.name}, {t('encore')} {card.nextReward.missing} {t('points')}.</p>}
          <div className="mt-4 flex flex-wrap gap-3">
            {window.location.pathname !== '/fidelite' && <a href="/fidelite" className="inline-flex min-h-[44px] items-center rounded-full border border-line px-5 text-[14px] font-semibold text-ink hover:border-brand">{t('Historique de mes achats')}</a>}
            <button type="button" className="text-[13px] text-muted underline-offset-4 hover:underline" onClick={() => void qrApi.forgetLoyalty().then(() => { setCard({ enabled: true, points: null }); window.dispatchEvent(new Event('cn-loyalty-changed')); })}>{t('Ce n’est pas mon numéro')}</button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            qrApi
              .joinLoyalty(phone, name, code)
              .then((c) => {
                setCard(c);
                window.dispatchEvent(new Event('cn-loyalty-changed'));
              })
              .catch((err: Error) => setError(err.message))
              .finally(() => setBusy(false));
          }}
        >
          <p className="text-[14px] leading-relaxed text-muted">Chaque dinar dépensé vous rapporte des points, sans compte : votre numéro suffit.</p>
          <input required inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={t('Votre numéro de téléphone')} aria-label={t('Votre numéro de téléphone')} className="min-h-[48px] w-full rounded-2xl border border-line bg-page px-4 text-[15px] text-ink outline-none focus:border-brand" />
          <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder={t('Prénom (facultatif)')} aria-label={t('Prénom (facultatif)')} className="min-h-[48px] w-full rounded-2xl border border-line bg-page px-4 text-[15px] text-ink outline-none focus:border-brand" />
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" busy={busy} className="w-full">{t('Voir mes points')}</Button>
        </form>
      )}
    </Block>
  );
}

export function ReviewBlock({ code, googleUrl }: { code?: string; googleUrl: string | null }) {
  const { t } = useT();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [sent, setSent] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(comment.trim());
    } catch {
      const area = document.createElement('textarea');
      area.value = comment.trim();
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    setCopied(true);
  };
  return (
    <Block title={t('Votre avis')}>
      {!sent ? (
        <div className="space-y-4">
          <div className="flex gap-1" role="radiogroup" aria-label="Note sur 5">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} sur 5`} onClick={() => setRating(n)} className="flex h-11 w-11 items-center justify-center text-brand">
                <Star size={26} strokeWidth={1.6} fill={n <= rating ? 'currentColor' : 'none'} />
              </button>
            ))}
          </div>
          <textarea value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} rows={4} placeholder={t('Votre commentaire (facultatif)')} aria-label={t('Votre commentaire (facultatif)')} className="w-full rounded-2xl border border-line bg-page px-4 py-3 text-[15px] text-ink outline-none focus:border-brand" />
          {error && <Notice tone="error">{error}</Notice>}
          <Button
            className="w-full"
            busy={busy}
            disabled={rating === 0}
            onClick={() => {
              setBusy(true);
              setError(null);
              qrApi
                .feedback(rating, comment.trim(), code)
                .then(() => setSent(true))
                .catch((e: ApiError) => setError(e.message))
                .finally(() => setBusy(false));
            }}
          >
            {t('Envoyer')}
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <Notice tone="success">{t('Merci pour votre avis.')}</Notice>
          {googleUrl && (
            <>
              <p className="text-[14px] leading-relaxed text-muted">Vous pouvez aussi le publier sur notre page Google Maps : copiez votre texte, puis collez-le dans l’avis.</p>
              {comment.trim() && (
                <Button variant="outline" className="w-full" onClick={() => void copy()}>
                  <Copy size={16} /> {copied ? t('Copié') : t('Copier mon avis')}
                </Button>
              )}
              <a href={googleUrl} target="_blank" rel="noopener noreferrer" onClick={() => comment.trim() && void copy()} className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-brand px-6 text-[14px] font-semibold text-on-brand hover:brightness-95">
                <ExternalLink size={16} /> {t('Publier aussi sur Google Maps')}
              </a>
              {copied && <p className="text-center text-[13px] text-muted">{t('Votre avis est copié : collez-le sur Google.')}</p>}
            </>
          )}
        </div>
      )}
    </Block>
  );
}

export function MoreView() {
  const { t, lang, setLang } = useT();
  const { theme, toggle } = useTheme();
  const { code, info } = useQr();
  const [reason, setReason] = useState<CallReason | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const callWaiter = () => {
    setBusy(true);
    setMessage(null);
    qrApi
      .call(code, reason ?? undefined)
      .then(() => setMessage({ tone: 'success', text: t('Un serveur arrive.') }))
      .catch((e: ApiError) => setMessage({ tone: 'error', text: e.message }))
      .finally(() => setBusy(false));
  };
  return (
    <div className="space-y-5">
      <SectionTitle>{t('Plus')}</SectionTitle>
      <Block title={t('Appeler un serveur')}>
        <p className="mb-3 text-[14px] text-muted">{t('Pourquoi ?')}</p>
        <div className="mb-4 grid grid-cols-2 gap-2">
          {REASONS.map((r) => (
            <button key={r.id} type="button" aria-pressed={reason === r.id} onClick={() => setReason(reason === r.id ? null : r.id)} className={`min-h-[48px] rounded-2xl border px-4 text-start text-[14.5px] transition-colors ${reason === r.id ? 'border-brand text-ink' : 'border-line text-muted hover:text-ink'}`}>
              {t(r.label)}
            </button>
          ))}
        </div>
        {message && <div className="mb-4"><Notice tone={message.tone}>{message.text}</Notice></div>}
        <Button className="w-full" busy={busy} onClick={callWaiter}>{t('Appeler un serveur')}</Button>
      </Block>
      <LoyaltyBlock code={code} />
      {info?.features?.feedback !== false && <ReviewBlock code={code} googleUrl={info?.googleReviewUrl ?? null} />}
      <Block title={`${t('Langue')} · ${t('Thème')}`}>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" aria-pressed={lang === 'fr'} onClick={() => setLang('fr')} className={`min-h-[48px] rounded-2xl border text-[14.5px] ${lang === 'fr' ? 'border-brand text-ink' : 'border-line text-muted'}`}>Français</button>
          <button type="button" aria-pressed={lang === 'ar'} onClick={() => setLang('ar')} className={`min-h-[48px] rounded-2xl border text-[14.5px] ${lang === 'ar' ? 'border-brand text-ink' : 'border-line text-muted'}`}>العربية</button>
        </div>
        <Button variant="outline" className="mt-3 w-full" onClick={toggle}>{theme === 'dark' ? t('Mode clair') : t('Mode sombre')}</Button>
      </Block>
    </div>
  );
}

// Asked before ordering: why the position is needed, then the browser's own prompt.
export function LocationDialog() {
  const { t } = useT();
  const { locate } = useQr();
  const open = locate.state !== 'idle';
  return (
    <Sheet
      open={open}
      onClose={locate.cancel}
      label={t('Commander depuis votre table')}
      footer={
        <div className="flex flex-col gap-2">
          <Button busy={locate.state === 'locating'} onClick={locate.start}>{locate.state === 'asking' ? t('Autoriser la localisation') : t('Réessayer')}</Button>
          <Button variant="quiet" onClick={locate.cancel}>{t('Plus tard')}</Button>
        </div>
      }
    >
      <div className="flex gap-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-line text-brand"><MapPin size={20} /></span>
        <p className="text-[15px] leading-relaxed text-muted">
          {t('Pour commander, nous vérifions que vous êtes bien au café. Votre position sert uniquement à cette vérification et n’est pas conservée.')}
        </p>
      </div>
      {locate.state === 'locating' && <p className="mt-4 text-[14px] text-muted">{t('Localisation en cours…')}</p>}
      {locate.message && <div className="mt-4"><Notice tone="error">{locate.message}</Notice></div>}
    </Sheet>
  );
}
