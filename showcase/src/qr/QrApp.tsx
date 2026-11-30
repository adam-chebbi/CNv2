import { Clock, Ellipsis, MapPin, ReceiptText, ShoppingBag, UtensilsCrossed } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { computeCart } from '../../../src/data/pricing';
import { ThemeToggle } from '../components/ThemeToggle';
import { useRouter } from '../lib/router';
import { dt } from './api';
import { LangProvider, useT } from './i18n';
import { MenuView } from './MenuView';
import { LocationDialog, MoreView } from './MoreView';
import { BillView, OrderView, TrackView } from './OrderViews';
import { QrProvider, useQr } from './QrContext';
import { Button, Notice } from './ui';

// The pages opened by a table's QR code, on the public site: /q/<code>/menu, /commande, /suivi,
// /addition, /plus. Same look as the rest of cafenoir.tn, light and dark.

const PAGES = [
  { id: 'menu', label: 'Menu', icon: UtensilsCrossed },
  { id: 'commande', label: 'Commande', icon: ShoppingBag },
  { id: 'suivi', label: 'Suivi', icon: Clock },
  { id: 'addition', label: 'Addition', icon: ReceiptText },
  { id: 'plus', label: 'Plus', icon: Ellipsis },
] as const;
type PageId = (typeof PAGES)[number]['id'];

function Shell({ page }: { page: PageId }) {
  const { t } = useT();
  const { navigate, search } = useRouter();
  const { code, info, infoError, basket, catalog, menu, withPosition } = useQr();
  const go = (p: PageId) => navigate(`/q/${code}/${p}${search}`);
  const total = useMemo(() => {
    if (!catalog || basket.length === 0) return null;
    try {
      return computeCart(basket, catalog, menu?.offers ?? [], { now: new Date() }).totalMil;
    } catch {
      return null;
    }
  }, [basket, catalog, menu]);
  const items = basket.reduce((s, l) => s + l.quantity, 0);
  const needsLocation = info && !info.joined && info.geofence?.required !== false && info.features?.ordering !== false;

  useEffect(() => {
    document.title = info ? `${t('Table')} ${info.table.name} — Café Noir` : 'Café Noir';
  }, [info, t]);

  return (
    <div className="flex min-h-[100dvh] flex-col bg-page text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-page/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-3 px-5">
          <span className="flex items-center gap-2">
            <img src="/logo-icon.png" alt="" className="h-8 w-auto dark:hidden" />
            <img src="/logo-icon-dark.png" alt="" className="hidden h-8 w-auto dark:block" />
            <img src="/logo-text.png" alt="Café Noir" className="h-4 w-auto dark:hidden" />
            <img src="/logo-text-dark.png" alt="Café Noir" className="hidden h-4 w-auto dark:block" />
          </span>
          <span className="flex items-center gap-3">
            {info && <span className="text-[13px] font-medium text-muted">{t('Table')} <span className="font-serif text-[1.15rem] text-ink">{info.table.name}</span></span>}
            <ThemeToggle />
          </span>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-5 pb-[calc(10rem+env(safe-area-inset-bottom))] pt-5">
        {infoError && (
          <div className="mb-5">
            <Notice tone="error">{infoError}</Notice>
          </div>
        )}
        {needsLocation && page !== 'plus' && (
          <div className="mb-5 flex items-start gap-4 rounded-2xl border border-line bg-section p-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line text-brand"><MapPin size={18} /></span>
            <div className="flex-1">
              <p className="text-[14.5px] font-semibold text-ink">{t('Commander depuis votre table')}</p>
              <p className="mt-0.5 text-[13.5px] leading-relaxed text-muted">Autorisez la localisation pour commander : nous vérifions simplement que vous êtes au café.</p>
              <button type="button" onClick={() => void withPosition().catch(() => undefined)} className="mt-2 text-[14px] font-semibold text-ink underline decoration-brand decoration-2 underline-offset-4">
                {t('Autoriser la localisation')}
              </button>
            </div>
          </div>
        )}
        {page === 'menu' && <MenuView />}
        {page === 'commande' && <OrderView onSent={() => go('suivi')} onBrowse={() => go('menu')} />}
        {page === 'suivi' && <TrackView />}
        {page === 'addition' && <BillView />}
        {page === 'plus' && <MoreView />}
      </main>

      <div className="fixed inset-x-0 bottom-0 z-30">
        {page === 'menu' && items > 0 && (
          <div className="mx-auto max-w-3xl px-5 pb-3">
            <Button className="w-full shadow-lg shadow-black/10" onClick={() => go('commande')}>
              {t('Voir la commande')} · {items} · {total !== null ? dt(total) : ''}
            </Button>
          </div>
        )}
        <nav aria-label="Navigation de la table" className="border-t border-line bg-page/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
          <ul className="mx-auto grid max-w-3xl grid-cols-5">
            {PAGES.map((p) => {
              const Icon = p.icon;
              const on = p.id === page;
              return (
                <li key={p.id}>
                  <button type="button" onClick={() => go(p.id)} aria-current={on ? 'page' : undefined} className={`flex h-16 w-full flex-col items-center justify-center gap-1 text-[11.5px] font-medium transition-colors ${on ? 'text-ink' : 'text-subtle hover:text-ink'}`}>
                    <Icon size={20} strokeWidth={on ? 2.2 : 1.7} className={on ? 'text-brand' : ''} />
                    {t(p.label)}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
      <LocationDialog />
    </div>
  );
}

export function QrApp() {
  const { path, navigate, search } = useRouter();
  const m = /^\/q\/([^/]+)(?:\/([a-z]+))?$/.exec(path);
  const code = m ? decodeURIComponent(m[1]) : '';
  const page = (PAGES.find((p) => p.id === m?.[2])?.id ?? 'menu') as PageId;
  useEffect(() => {
    if (m && !m[2]) navigate(`/q/${m[1]}/menu${search}`);
  }, [m?.[1], m?.[2]]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!code) return null;
  return (
    <LangProvider>
      <QrProvider code={code}>
        <Shell page={page} />
      </QrProvider>
    </LangProvider>
  );
}

// Old printed stickers (/t/<token>) open the same pages.
export function LegacyTableRedirect() {
  const { path, navigate } = useRouter();
  useEffect(() => {
    const token = /^\/t\/([^/]+)/.exec(path)?.[1];
    navigate(token ? `/q/${token}/menu` : '/');
  }, [path, navigate]);
  return null;
}
