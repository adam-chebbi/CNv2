import React, { useEffect, useMemo, useState } from 'react';
import { Bell, ChevronRight, Coffee, Gift, Heart, Info, KeyRound, Receipt, ShoppingBag, Star, UserRound } from 'lucide-react';
import { computeCart, type CartLineInput, type PricedArticle } from '../data/pricing';
import { formatDt } from '../data/money';
import { newIdempotencyKey } from '../hooks/usePosEvents';
import { addLine, CartLines, OptionPicker, toPricingCatalog } from '../pos/CartComposer';
import { Badge, Btn, cx, ErrorNote, inputCls, Modal, Money, useAction, useLoader } from '../pos/ui';
import { clientApi, rememberTable, takePendingCart, type CallReason, type ClientMenu, type ClientOrder, type LoyaltyCard, type Me } from './clientApi';
import { LangSwitch, useT } from './i18n';

// Page ouverte par le QR code d'une table (cahier des charges §4, §10). Anyone can read the menu;
// ordering, the bill and calling a waiter require the code the staff gives when opening the table.
// On a weak 4G connection the page shows at once: the menu last seen on this phone is drawn while
// the fresh one loads, and a skeleton stands in on the very first visit.

const STATUS: Record<ClientOrder['status'], { label: string; tone: 'amber' | 'green' | 'red' | 'gray' | 'blue' }> = {
  pending_validation: { label: 'Envoyée — en attente de validation', tone: 'amber' },
  awaiting_customer: { label: 'À confirmer par vous', tone: 'blue' },
  validated: { label: 'Validée', tone: 'green' },
  rejected: { label: 'Refusée', tone: 'red' },
  cancelled: { label: 'Annulée', tone: 'gray' },
};
const PREP: Record<string, string> = { to_prepare: 'Validée', in_progress: 'En préparation', ready: 'Prête', served: 'Servie', none: 'Validée' };

type Tab = 'menu' | 'cart' | 'orders' | 'bill' | 'more';

const CALL_CHOICES: { reason: CallReason; label: string; emoji: string }[] = [
  { reason: 'water', label: 'Eau', emoji: '💧' },
  { reason: 'sugar', label: 'Sucre', emoji: '🍬' },
  { reason: 'napkins', label: 'Serviettes', emoji: '🧻' },
  { reason: 'order', label: 'Commander', emoji: '📝' },
  { reason: 'bill_cash', label: 'Addition — espèces', emoji: '💵' },
  { reason: 'bill_card', label: 'Addition — carte', emoji: '💳' },
  { reason: 'other', label: 'Autre demande', emoji: '🙋' },
];

// Menu kept on the phone: shown at once on the next visit, refreshed in the background.
const MENU_CACHE = 'cn_menu_cache';
const readCachedMenu = (): ClientMenu | null => {
  try {
    const raw = localStorage.getItem(MENU_CACHE);
    return raw ? (JSON.parse(raw) as ClientMenu) : null;
  } catch {
    return null;
  }
};
const useMenu = () => {
  const [menu, setMenu] = useState<ClientMenu | null>(readCachedMenu);
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = (attempt = 0) =>
      clientApi
        .menu()
        .then((m) => {
          if (!alive) return;
          setMenu(m);
          setFresh(true);
          try {
            localStorage.setItem(MENU_CACHE, JSON.stringify(m));
          } catch {
            /* storage full: the menu is simply reloaded next time */
          }
        })
        .catch((e: Error) => {
          if (!alive) return;
          // Weak signal: try again a few times before showing an error.
          if (attempt < 3) window.setTimeout(() => void load(attempt + 1), 2000 * (attempt + 1));
          else setError(e.message);
        });
    void load();
    return () => {
      alive = false;
    };
  }, []);
  return { menu, fresh, error };
};

const MenuSkeleton: React.FC = () => {
  const { t } = useT();
  return (
    <div className="space-y-2" aria-busy="true" aria-label={t('Chargement du menu…')}>
      <div className="flex gap-2">
        {[64, 88, 72, 96].map((w, i) => <span key={i} className="h-10 rounded-full bg-gray-200 animate-pulse" style={{ width: w }} />)}
      </div>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="flex items-center gap-3 rounded-2xl bg-white border border-gray-100 p-3">
          <span className="w-16 h-16 rounded-xl bg-gray-200 animate-pulse" />
          <span className="flex-1 space-y-2">
            <span className="block h-4 w-2/3 rounded bg-gray-200 animate-pulse" />
            <span className="block h-3 w-1/3 rounded bg-gray-100 animate-pulse" />
          </span>
        </div>
      ))}
    </div>
  );
};

const ProductSheet: React.FC<{ article: ClientMenu['articles'][number]; menu: ClientMenu; canOrder: boolean; me: Me | null; onAdd: (l: CartLineInput) => void; onClose: () => void }> = ({ article, menu, canOrder, me, onAdd, onClose }) => {
  const { t } = useT();
  const pricing = useMemo(() => toPricingCatalog(menu), [menu]);
  const [picking, setPicking] = useState(false);
  const [faved, setFaved] = useState(false);
  const contains = article.allergens.filter((a) => a.state === 'contains');
  const free = article.allergens.filter((a) => a.state === 'free');
  if (picking) {
    return <OptionPicker article={article as PricedArticle} catalog={pricing} allowInstruction onCancel={() => setPicking(false)} onAdd={(l) => { onAdd(l); onClose(); }} />;
  }
  return (
    <Modal title={article.name} onClose={onClose}>
      {article.imageUrl && <img src={article.imageUrl} alt="" className="w-full h-48 object-cover rounded-xl" />}
      {article.description && <p className="text-sm text-gray-700">{article.description}</p>}
      <p className="text-lg font-bold"><Money mil={article.unitPriceMil} /></p>
      <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
        <p className="font-semibold flex items-center gap-1"><Info size={13} /> {t('Allergènes')}</p>
        {contains.length > 0 && <p>{t('Contient : {list}', { list: contains.map((a) => a.name).join(', ') })}</p>}
        {free.length > 0 && <p>{t('Ne contient pas (vérifié) : {list}', { list: free.map((a) => a.name).join(', ') })}</p>}
        {article.allergens.length === 0 && <p>{t("Information non disponible — demandez à l'équipe.")}</p>}
        <p>{t("Informations fournies par Café Noir. En cas d'allergie, demandez confirmation à l'équipe.")}</p>
      </div>
      <div className="flex gap-2">
        {article.availability === 'available' ? (
          canOrder ? (
            <Btn variant="primary" className="flex-1" onClick={() => (article.variants.length || article.extraIds.length ? setPicking(true) : (onAdd({ articleId: article.id, quantity: 1 }), onClose()))}>
              {t('Ajouter à ma commande')}
            </Btn>
          ) : (
            <p className="text-sm text-gray-600 flex-1">{t('Saisissez le code de la table pour commander.')}</p>
          )
        ) : (
          <p className="text-sm text-gray-500 flex-1">{t('Indisponible pour le moment.')}</p>
        )}
        {me && (
          <Btn aria-label={t('Ajouter aux favoris')} disabled={faved} onClick={() => void clientApi.addFavorite(article.id, article.variants[0]?.id).then(() => setFaved(true))}>
            <Heart size={16} fill={faved ? 'currentColor' : 'none'} />
          </Btn>
        )}
      </div>
    </Modal>
  );
};

// "Appeler un serveur" with what to bring: water, sugar, napkins, the bill in cash or by card…
const CallSheet: React.FC<{ onPick: (reason: CallReason) => void; onClose: () => void; busy: boolean }> = ({ onPick, onClose, busy }) => {
  const { t } = useT();
  return (
    <Modal title={t('Que souhaitez-vous ?')} onClose={onClose}>
      <div className="grid grid-cols-2 gap-2">
        {CALL_CHOICES.map((c) => (
          <button key={c.reason} disabled={busy} onClick={() => onPick(c.reason)} className={cx('min-h-[64px] rounded-2xl border-2 border-gray-200 bg-white px-3 text-start font-semibold flex items-center gap-2 active:scale-[0.98]', c.reason === 'other' && 'col-span-2')}>
            <span className="text-2xl" aria-hidden="true">{c.emoji}</span> {t(c.label)}
          </button>
        ))}
      </div>
    </Modal>
  );
};

// Fidélité sans compte: a phone number is enough; the phone is recognised on the next visit.
const LoyaltyBox: React.FC<{ token: string; me: Me | null }> = ({ token, me }) => {
  const { t } = useT();
  const [card, setCard] = useState<LoyaltyCard | null>(null);
  const [phone, setPhone] = useState('');
  const [firstName, setFirstName] = useState('');
  const { busy, error, setError, run } = useAction();
  useEffect(() => {
    void clientApi.loyaltyCard().then(setCard).catch(() => setCard(null));
  }, [me?.id]);
  if (!card || !card.enabled) return null;
  return (
    <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-2">
      <h2 className="font-semibold flex items-center gap-2"><Gift size={16} className="text-emerald-700" /> {t('Fidélité')}</h2>
      <ErrorNote message={error} onClose={() => setError(null)} />
      {card.points === null ? (
        <>
          <p className="text-sm text-gray-600">{t('Gagnez des points avec votre numéro de téléphone, sans créer de compte.')}</p>
          <div className="grid grid-cols-2 gap-2">
            <input className={inputCls} inputMode="tel" autoComplete="tel" dir="ltr" placeholder="98 123 456" aria-label={t('Votre numéro')} value={phone} onChange={(e) => setPhone(e.target.value)} />
            <input className={inputCls} autoComplete="given-name" placeholder={t('Prénom (facultatif)')} aria-label={t('Prénom (facultatif)')} value={firstName} onChange={(e) => setFirstName(e.target.value)} />
          </div>
          <Btn variant="primary" className="w-full" busy={busy} disabled={phone.replace(/\D/g, '').length < 8} onClick={() => run(async () => setCard(await clientApi.joinLoyalty(phone, firstName.trim() || undefined, token)))}>
            {t('Gagner des points')}
          </Btn>
        </>
      ) : (
        <>
          <p className="text-3xl font-extrabold text-emerald-700">{t('{n} points', { n: card.points })}</p>
          {card.phone && <p className="text-xs text-gray-500" dir="ltr">{card.firstName} · {card.phone}</p>}
          {card.rewardsReady && card.rewardsReady.length > 0 && <p className="text-sm font-semibold text-emerald-800">{t('Récompense disponible : {reward} — demandez-la à la caisse.', { reward: card.rewardsReady[0].name })}</p>}
          {card.nextReward && <p className="text-sm">{t('Plus que {n} points pour : {reward}', { n: card.nextReward.missing, reward: card.nextReward.name })}</p>}
          <p className="text-xs text-gray-500">{t('Les points de cette table sont crédités au règlement.')}</p>
          {!card.hasAccount && (
            <button className="text-xs text-gray-500 underline min-h-[44px]" onClick={() => run(async () => { await clientApi.forgetLoyalty(); setCard({ enabled: true, points: null }); })}>
              {t("Ce n'est pas mon numéro")}
            </button>
          )}
        </>
      )}
    </div>
  );
};

export const TablePage: React.FC<{ token: string; me: Me | null }> = ({ token, me }) => {
  const { t } = useT();
  const table = useLoader(() => clientApi.table(token), [token]);
  const { menu: m, fresh, error: menuError } = useMenu();
  const faq = useLoader(() => clientApi.faq(), []);
  const [visit, setVisit] = useState<Awaited<ReturnType<typeof clientApi.visit>> | null>(null);
  const [tab, setTab] = useState<Tab>('menu');
  const [category, setCategory] = useState('');
  const [sheet, setSheet] = useState<ClientMenu['articles'][number] | null>(null);
  const [calling, setCalling] = useState(false);
  // The cart survives a reload or a lost connection (kept per table on this phone, emptied once sent).
  const cartKey = `cn_qr_cart:${token}`;
  const [lines, setLines] = useState<CartLineInput[]>(() => {
    const pending = takePendingCart();
    if (pending.length) return pending;
    try {
      return JSON.parse(localStorage.getItem(cartKey) ?? '[]') as CartLineInput[];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      if (lines.length) localStorage.setItem(cartKey, JSON.stringify(lines));
      else localStorage.removeItem(cartKey);
    } catch {
      /* private mode: the cart simply is not kept */
    }
  }, [cartKey, lines]);
  const [added, setAdded] = useState<string | null>(null);
  const [called, setCalled] = useState(false);
  useEffect(() => {
    if (!added) return;
    const timer = window.setTimeout(() => setAdded(null), 2200);
    return () => window.clearTimeout(timer);
  }, [added]);
  const [code, setCode] = useState('');
  const [sendKey, setSendKey] = useState(newIdempotencyKey);
  const [notice, setNotice] = useState<string | null>(null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [reviewSent, setReviewSent] = useState(false);
  const { busy, error, setError, run } = useAction();

  useEffect(() => rememberTable(token), [token]);
  const joined = Boolean(table.data?.joined);

  // Order tracking: refreshed every 5 s while the page is open.
  useEffect(() => {
    if (!joined) return;
    const load = () => void clientApi.visit(token).then(setVisit).catch(() => undefined);
    load();
    const timer = window.setInterval(load, 5000);
    return () => window.clearInterval(timer);
  }, [joined, token]);

  const preview = useMemo(() => {
    if (!m || lines.length === 0) return null;
    try {
      return computeCart(lines, toPricingCatalog(m), m.offers, { now: new Date() });
    } catch {
      return null;
    }
  }, [m, lines]);

  if (table.error && !table.data) return <ErrorNote message={table.error ?? t('Table introuvable. Scannez à nouveau le QR code.')} />;
  const categories = m ? m.categories.filter((c) => m.articles.some((a) => a.category === c)) : [];
  const shown = m ? m.articles.filter((a) => !category || a.category === category) : [];
  const awaiting = visit?.myOrders.filter((o) => o.status === 'awaiting_customer') ?? [];
  const itemCount = lines.reduce((n, l) => n + l.quantity, 0);
  const requested = (type: 'call_waiter' | 'bill') => visit?.activeRequests.some((r) => r.type === type);

  const join = () => run(async () => { await clientApi.join(token, code.trim()); setCode(''); await table.reload(); });
  const send = () =>
    run(async () => {
      await clientApi.order(token, lines, sendKey);
      setLines([]);
      setSendKey(newIdempotencyKey());
      setNotice(t("Commande envoyée. L'équipe va la valider."));
      setTab('orders');
      setVisit(await clientApi.visit(token));
    });
  const call = (reason: CallReason) =>
    run(async () => {
      const label = t(CALL_CHOICES.find((c) => c.reason === reason)?.label ?? '');
      if (!joined) {
        await clientApi.callWithoutCode(token, reason);
        setCalled(true);
        setNotice(t('Un serveur a été prévenu, il arrive avec le code de la table.'));
      } else {
        await clientApi.request(token, reason.startsWith('bill_') ? 'bill' : 'call_waiter', reason);
        setNotice(t('Un serveur arrive : {reason}.', { reason: label }));
        setVisit(await clientApi.visit(token));
      }
      setCalling(false);
    });

  return (
    <div className="space-y-4 pb-44">
      <header className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-serif text-2xl font-bold">{t('Café Noir')}</p>
          <p className="text-sm text-gray-600">{table.data ? t('Table {name}', { name: table.data.table.name }) : '…'}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <LangSwitch />
          <a href="/compte" className="inline-flex items-center gap-1 min-h-[44px] text-sm text-emerald-700 font-semibold">
            <UserRound size={16} /> {me ? me.firstName : t('Mon compte')}
          </a>
        </div>
      </header>
      <ErrorNote message={error ?? (m ? null : menuError)} onClose={() => setError(null)} />
      {m && !fresh && menuError && <p className="text-xs text-gray-500">{t('Connexion lente : menu enregistré sur ce téléphone, mis à jour dès que possible.')}</p>}
      {notice && <p role="status" className="p-3 rounded-xl bg-emerald-50 text-emerald-800 text-sm">{notice}</p>}

      {table.data && !joined && (
        <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-2">
          <p className="text-sm font-semibold flex items-center gap-2"><KeyRound size={16} /> {t('Pour commander depuis la table')}</p>
          {table.data.visitOpen ? (
            <>
              <p className="text-xs text-gray-600">{t('Saisissez le code à 4 chiffres que notre équipe vous a donné.')}</p>
              <div className="flex gap-2">
                <input className={cx(inputCls, 'text-center text-xl tracking-[0.4em] font-bold')} dir="ltr" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} aria-label={t('Code de la table')} />
                <Btn variant="primary" busy={busy} disabled={code.length < 4} onClick={join}>{t('Valider')}</Btn>
              </div>
            </>
          ) : (
            <p className="text-xs text-gray-600">{t("La table n'est pas encore ouverte : un membre de l'équipe va vous accueillir. Vous pouvez consulter le menu.")}</p>
          )}
          <Btn className="w-full" busy={busy} disabled={called} onClick={() => setCalling(true)}>
            <Bell size={16} /> {called ? t('Serveur prévenu') : t('Appeler un serveur')}
          </Btn>
        </div>
      )}

      {awaiting.map((o) => (
        <div key={o.id} className="rounded-2xl border-2 border-sky-400 bg-sky-50 p-4 space-y-2">
          <p className="font-semibold">{t('Votre commande n°{n} a été modifiée', { n: o.number })}</p>
          <p className="text-sm">« {o.changeRequest} »</p>
          <ul className="text-sm">{o.lines.map((l) => <li key={l.id}>{l.quantity} × {l.displayName} — <Money mil={l.totalMil} /></li>)}</ul>
          <p className="text-sm font-semibold">{t('Nouveau total : ')}<Money mil={o.totalMil} /></p>
          <div className="flex gap-2">
            <Btn variant="primary" busy={busy} onClick={() => run(async () => { await clientApi.confirm(token, o.id, true); setVisit(await clientApi.visit(token)); })}>{t('Je confirme')}</Btn>
            <Btn busy={busy} onClick={() => run(async () => { await clientApi.confirm(token, o.id, false); setVisit(await clientApi.visit(token)); })}>{t('Je ne veux plus')}</Btn>
          </div>
        </div>
      ))}

      {tab === 'menu' && (
        !m ? <MenuSkeleton /> : (
          <section className="space-y-3">
            <div className="flex gap-2 overflow-x-auto pb-1">
              <button onClick={() => setCategory('')} className={cx('shrink-0 px-4 min-h-[44px] rounded-full text-sm font-semibold border', !category ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-300 bg-white')}>{t('Tout')}</button>
              {categories.map((c) => (
                <button key={c} onClick={() => setCategory(c)} className={cx('shrink-0 px-4 min-h-[44px] rounded-full text-sm font-semibold border', category === c ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-300 bg-white')}>{c}</button>
              ))}
            </div>
            <ul className="space-y-2">
              {shown.map((a) => (
                <li key={a.id}>
                  <button onClick={() => setSheet(a)} className={cx('w-full flex items-center gap-3 rounded-2xl bg-white border border-gray-200 p-3 text-start', a.availability !== 'available' && 'opacity-60')}>
                    {a.imageUrl ? <img src={a.imageUrl} alt="" loading="lazy" decoding="async" className="w-16 h-16 rounded-xl object-cover" /> : <span className="w-16 h-16 shrink-0 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center"><Coffee size={26} /></span>}
                    <span className="flex-1 min-w-0">
                      <span className="block font-semibold">{a.name}</span>
                      {a.description && <span className="block text-xs text-gray-500 truncate">{a.description}</span>}
                      <span className="block text-sm">{a.availability === 'available' ? <Money mil={a.unitPriceMil} /> : t('Indisponible')}</span>
                    </span>
                    <ChevronRight size={18} className="text-gray-400 rtl:rotate-180" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )
      )}

      {tab === 'cart' && m && (
        <section className="rounded-2xl bg-white border border-gray-200 p-4 space-y-3">
          <h2 className="font-semibold">{t('Ma commande')}</h2>
          {table.data?.features?.ordering === false && (
            <p className="text-sm rounded-xl bg-amber-50 border border-amber-200 text-amber-900 p-3">{t('La commande par téléphone est fermée pour le moment. Appelez un serveur, il prendra votre commande.')}</p>
          )}
          <CartLines catalog={m} lines={lines} onChange={setLines} />
          {preview && (
            <div className="border-t border-gray-100 pt-2 text-sm space-y-1">
              {preview.discountMil > 0 && <p className="flex justify-between text-emerald-700"><span>{t('Réductions')}</span><span>−<Money mil={preview.discountMil} /></span></p>}
              <p className="flex justify-between text-lg font-bold"><span>{t('Total')}</span><Money mil={preview.totalMil} /></p>
            </div>
          )}
          <p className="text-xs text-gray-500">{t("Votre commande sera vérifiée par l'équipe avant préparation. Le paiement se fait auprès de l'équipe.")}</p>
          <Btn variant="primary" size="lg" className="w-full" busy={busy} disabled={!joined || lines.length === 0} onClick={send}>
            {t("Envoyer à l'équipe")}
          </Btn>
        </section>
      )}

      {tab === 'orders' && (
        <section className="space-y-2">
          {!joined ? <p className="text-sm text-gray-600">{t('Saisissez le code de la table pour suivre vos commandes.')}</p> : (visit?.myOrders ?? []).length === 0 ? <p className="text-sm text-gray-500">{t('Aucune commande envoyée depuis ce téléphone.')}</p> : (
            visit!.myOrders.map((o) => (
              <div key={o.id} className="rounded-2xl bg-white border border-gray-200 p-3 space-y-1">
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-sm">{t('Commande n°{n}', { n: o.number })}</p>
                  <Badge tone={STATUS[o.status].tone}>{t(STATUS[o.status].label)}</Badge>
                </div>
                {o.rejectionReason && <p className="text-xs text-red-600">{o.rejectionReason}</p>}
                <ul className="text-sm">
                  {o.lines.map((l) => (
                    <li key={l.id} className="flex justify-between gap-2">
                      <span className={l.status !== 'active' ? 'line-through text-gray-400' : ''}>{l.quantity} × {l.displayName}</span>
                      {o.status === 'validated' && l.status === 'active' && <span className="text-xs text-gray-600">{t(PREP[l.prepStatus] ?? '')}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </section>
      )}

      {tab === 'bill' && (
        <section className="rounded-2xl bg-white border border-gray-200 p-4 space-y-2">
          <h2 className="font-semibold">{t('Addition de la table')}</h2>
          {!joined || !visit ? <p className="text-sm text-gray-600">{t("Saisissez le code de la table pour consulter l'addition.")}</p> : (
            <>
              <ul className="text-sm">
                {visit.bill.lines.map((l, i) => (
                  <li key={i} className="flex justify-between"><span>{l.quantity} × {l.displayName}</span><Money mil={l.totalMil} /></li>
                ))}
              </ul>
              {visit.bill.ticketDiscounts.map((d, i) => <p key={i} className="text-sm text-emerald-700 flex justify-between"><span>{d.label}</span><span>−<Money mil={d.amountMil} /></span></p>)}
              <p className="flex justify-between font-bold text-lg border-t border-gray-100 pt-2"><span>{t('Total')}</span><Money mil={visit.bill.totalMil} /></p>
              {visit.bill.paidMil > 0 && <p className="flex justify-between text-sm"><span>{t('Déjà réglé')}</span><Money mil={visit.bill.paidMil} /></p>}
              {visit.bill.pendingLines.length > 0 && (
                <div className="text-xs text-gray-500">
                  <p className="font-semibold">{t("En attente de l’accord de l’équipe (pas encore dans le total) :")}</p>
                  {visit.bill.pendingLines.map((l, i) => (
                    <p key={i} className="flex justify-between gap-2">
                      <span className="min-w-0 break-words">{l.quantity} × {l.displayName}</span>
                      <span className="shrink-0 tabular-nums">{formatDt(l.totalMil)}</span>
                    </p>
                  ))}
                </div>
              )}
              {table.data?.features?.bill !== false ? (
                requested('bill') ? (
                  <p className="text-sm font-semibold text-emerald-700">{t("L'équipe arrive pour le règlement")}</p>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <Btn variant="primary" busy={busy} onClick={() => call('bill_cash')}><Receipt size={16} /> {t('Addition — espèces')}</Btn>
                    <Btn variant="primary" busy={busy} onClick={() => call('bill_card')}><Receipt size={16} /> {t('Addition — carte')}</Btn>
                  </div>
                )
              ) : (
                <p className="text-sm text-gray-600">{t('Pour régler, appelez un serveur avec le bouton ci-dessous.')}</p>
              )}
              <p className="text-xs text-gray-500">{t("Le règlement se fait auprès de l'équipe (espèces, carte, ticket restaurant). Aucun paiement en ligne.")}</p>
            </>
          )}
        </section>
      )}

      {tab === 'more' && (
        <section className="space-y-3">
          <LoyaltyBox token={token} me={me} />
          <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-3">
            <h2 className="font-semibold flex items-center gap-2"><Star size={16} /> {t('Votre avis')}</h2>
            {table.data?.features?.feedback === false ? null : reviewSent ? <p className="text-sm text-emerald-700">{t('Merci pour votre retour !')}</p> : (
              <>
                <div className="flex gap-1" role="radiogroup" aria-label={t('Note')}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} role="radio" aria-checked={n === rating} aria-label={t('{n} étoile(s)', { n })} onClick={() => setRating(n)} className="p-1 min-w-[44px] min-h-[44px] text-amber-500"><Star size={30} fill={n <= rating ? 'currentColor' : 'none'} /></button>
                  ))}
                </div>
                <textarea className={cx(inputCls, 'min-h-[80px]')} dir="auto" placeholder={t('Un commentaire pour Café Noir (facultatif)')} value={comment} onChange={(e) => setComment(e.target.value)} />
                <Btn variant="primary" busy={busy} disabled={rating === 0} onClick={() => run(async () => { await clientApi.feedback(rating, comment.trim(), token); setReviewSent(true); })}>{t('Envoyer à Café Noir')}</Btn>
              </>
            )}
            {table.data?.googleReviewUrl && (
              <a href={table.data.googleReviewUrl} target="_blank" rel="noreferrer" className="block text-center text-sm font-semibold text-emerald-700 underline">{t('Laisser aussi un avis sur Google')}</a>
            )}
          </div>
          <div className="rounded-2xl bg-white border border-gray-200 p-4 space-y-2">
            <h2 className="font-semibold">{t('Questions fréquentes')}</h2>
            {(faq.data ?? []).length === 0 ? <p className="text-sm text-gray-500">{t('Demandez à notre équipe, elle vous renseignera.')}</p> : faq.data!.map((q) => (
              <details key={q.id} className="text-sm"><summary className="font-semibold cursor-pointer py-1">{q.question}</summary><p className="text-gray-700 pb-2">{q.answer}</p></details>
            ))}
            <p className="text-xs text-gray-500">{t("Vos préférences ne remplacent pas une confirmation auprès de l'équipe pour une demande particulière.")}</p>
          </div>
          <a href="/reserver" className="block text-center text-sm font-semibold text-emerald-700 underline">{t('Réserver une table pour une autre fois')}</a>
        </section>
      )}

      {joined && (
        <button
          onClick={() => setCalling(true)}
          className={cx('fixed end-4 z-30 rounded-full bg-gray-900 text-white px-4 min-h-[52px] shadow-lg flex items-center gap-2 text-sm font-semibold', tab === 'menu' && itemCount > 0 ? 'bottom-[132px]' : 'bottom-24')}
        >
          <Bell size={18} /> {requested('call_waiter') ? t('Serveur prévenu') : t('Appeler un serveur')}
        </button>
      )}

      {/* What was just added, and a way to the cart from the menu, always in view. */}
      {added && (
        <div role="status" className="fixed left-1/2 -translate-x-1/2 top-4 z-40 rounded-full bg-gray-900 text-white text-sm font-semibold px-4 py-2 shadow-lg animate-fade-up max-w-[90vw] truncate">
          {t('Ajouté : {name}', { name: added })}
        </div>
      )}
      {tab === 'menu' && itemCount > 0 && (
        <button onClick={() => setTab('cart')} className="fixed inset-x-3 bottom-[68px] z-30 min-h-[52px] rounded-2xl bg-emerald-600 text-white shadow-lg px-4 flex items-center gap-3 font-semibold">
          <ShoppingBag size={18} />
          <span className="flex-1 text-start">{t('Voir ma commande · {n} article(s)', { n: itemCount })}</span>
          {preview && <Money mil={preview.totalMil} />}
        </button>
      )}
      <nav className="fixed bottom-0 inset-x-0 z-30 bg-white border-t border-gray-200 grid grid-cols-5 text-[11px] font-semibold pb-[env(safe-area-inset-bottom)]">
        {([['menu', 'Menu'], ['cart', 'Commande'], ['orders', 'Suivi'], ['bill', 'Addition'], ['more', 'Plus']] as [Tab, string][]).map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined} className={cx('relative min-h-[60px] flex flex-col items-center justify-center gap-1', tab === id ? 'text-emerald-700' : 'text-gray-500')}>
            {id === 'cart' ? <ShoppingBag size={18} /> : id === 'bill' ? <Receipt size={18} /> : id === 'more' ? <Star size={18} /> : id === 'orders' ? <Bell size={18} /> : <Info size={18} />}
            {t(label)}
            {id === 'cart' && itemCount > 0 && (
              <span className="absolute top-1.5 left-1/2 ml-2 min-w-[20px] h-5 px-1 rounded-full bg-emerald-600 text-white text-[11px] font-bold flex items-center justify-center">{itemCount}</span>
            )}
          </button>
        ))}
      </nav>

      {calling && <CallSheet busy={busy} onPick={call} onClose={() => setCalling(false)} />}
      {sheet && m && <ProductSheet article={sheet} menu={m} canOrder={joined} me={me} onAdd={(l) => { setLines((p) => addLine(p, l)); setNotice(null); setAdded(sheet.name); }} onClose={() => setSheet(null)} />}
    </div>
  );
};
