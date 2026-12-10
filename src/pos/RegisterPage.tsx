import React, { lazy, Suspense, useEffect, useState } from 'react';
import { CheckCircle2, Store } from 'lucide-react';
import { setReceiptIdentityProvider } from '../data/receipts';
import type { DiscountRule } from '../data/pricing';
import { usePosEvents } from '../hooks/usePosEvents';
import { posApi } from './api';
import { CaisseShell, type CaissePlace } from './caisse/CaisseShell';
import { OrderScreen, type OrderTarget } from './caisse/OrderScreen';
import { PlanScreen } from './caisse/PlanScreen';
import { OpenSessionForm, SessionBar, useCashSession } from './CashSessionControls';
import { OfflineBanner } from './OfflineRegister';
import { PrintStatusBanner } from './PrintersPage';
import { withCache } from './offline';
import { Card, ErrorNote, Loading, Modal, useLoader } from './ui';

// The tickets of the day, inside the Caisse frame (the cashier stays on the till).
const TicketsPage = lazy(() => import('./TicketsPage').then((m) => ({ default: m.TicketsPage })));

// La Caisse (plan "Café Noir — Caisse implementation plan"): full screen, opens on the floor plan.
// A table opens its order screen; "Comptoir" opens a takeaway sale. Flow 1: no cash session →
// open it first.

export const RegisterPage: React.FC = () => {
  const cash = useCashSession();
  const catalog = useLoader(() => withCache('catalog', () => posApi.catalog()), []);
  const discounts = useLoader(() => withCache('discounts', () => posApi.discounts()), []);
  const floor = useLoader(() => posApi.floor(), []);
  // The register plan is drawn in plain colours: no texture library to download (2D only).
  const favorites = useLoader(() => posApi.favorites().catch(() => [] as string[]), []);
  const settings = useLoader(() => withCache('settings', () => posApi.settings()), []);
  const [target, setTargetState] = useState<OrderTarget | null>(null);
  // Opening a table or the counter adds a history step, so the Android / browser back button
  // returns to the plan instead of leaving the till in the middle of service.
  const setTarget = (next: OrderTarget | null) => {
    if (next && !(window.history.state as { caisseOrder?: boolean } | null)?.caisseOrder) {
      window.history.pushState({ ...(window.history.state ?? {}), caisseOrder: true }, '', window.location.href);
    }
    setTargetState(next);
  };
  useEffect(() => {
    const onPop = () => {
      if (!(window.history.state as { caisseOrder?: boolean } | null)?.caisseOrder) setTargetState(null);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [toast, setToast] = useState<string | null>(null);
  const [sessionPanel, setSessionPanel] = useState(false);
  const [ticketsOpen, setTicketsOpen] = useState(false);

  usePosEvents(['catalog.changed'], () => {
    void catalog.reload();
    void discounts.reload();
  });
  usePosEvents(['cash.changed'], () => void cash.refresh(), 60_000);
  usePosEvents(['floor.changed', 'orders.changed', 'actions.changed', 'prep.changed', 'reservations.changed'], () => void floor.reload(), 15_000);

  // Receipts printed from this device (offline included) carry the café's identity too.
  useEffect(() => {
    const s = settings.data;
    if (s) setReceiptIdentityProvider(() => ({ name: s.legalName, address: s.address, phone: s.phone, website: s.website, taxId: s.taxId, tradeRegister: s.tradeRegister, thanks: s.receiptThanks, openingHours: s.openingHoursText }));
  }, [settings.data]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const onSent = (e: Event) => {
      const n = (e as CustomEvent<number>).detail;
      setToast(`Connexion revenue : ${n} vente${n > 1 ? 's' : ''} hors ligne envoyée${n > 1 ? 's' : ''}.`);
      void cash.refresh();
    };
    window.addEventListener('cn-offline-sent', onSent);
    return () => window.removeEventListener('cn-offline-sent', onSent);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // F3: comptoir from anywhere in the Caisse.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F3' && !document.querySelector('[role="dialog"]')) {
        e.preventDefault();
        setTicketsOpen(false);
        setTarget({ kind: 'counter' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const session = cash.session;
  const back = (message?: string) => {
    if ((window.history.state as { caisseOrder?: boolean } | null)?.caisseOrder) window.history.back();
    setTargetState(null);
    void floor.reload();
    if (message) setToast(message);
  };

  // Where the rail points: the counter sale, the floor plan (a table's order belongs to it), the tickets.
  const place: CaissePlace = ticketsOpen ? 'tickets' : target?.kind === 'counter' ? 'counter' : 'plan';
  const onPlace = (p: CaissePlace) => {
    if (p === 'tickets') return setTicketsOpen(true);
    setTicketsOpen(false);
    if (p === 'counter') setTarget({ kind: 'counter' });
    else if (target) back();
  };

  let content: React.ReactNode;
  if (ticketsOpen)
    content = (
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-5 app-content">
        <div className="max-w-5xl mx-auto">
          <Suspense fallback={<Loading />}>
            <TicketsPage />
          </Suspense>
        </div>
      </div>
    );
  else if (cash.loading || catalog.loading) content = <Loading />;
  else if (!session)
    content = (
      <div className="flex-1 min-h-0 overflow-y-auto p-4 flex items-start justify-center">
        <Card title="Ouverture de la caisse" className="w-full max-w-lg mt-6">
          <p className="text-sm text-gray-600">Comptez l’argent du tiroir (fond de caisse), tapez le montant, puis « Ouvrir ».</p>
          <OpenSessionForm registers={cash.registers} registerId={cash.registerId} onChoose={cash.chooseRegister} onOpened={(s) => cash.setSession(s)} />
        </Card>
      </div>
    );
  else if (!catalog.data) content = <ErrorNote message={catalog.error ?? 'Carte indisponible.'} />;
  else if (target)
    content = (
      <OrderScreen
        key={target.kind === 'table' ? target.visitId : 'counter'}
        target={target}
        catalog={catalog.data}
        discounts={(discounts.data ?? []) as unknown as DiscountRule[]}
        favorites={favorites.data ?? []}
        session={session}
        settings={settings.data}
        onBack={back}
        onSessionChanged={() => void cash.refresh()}
      />
    );
  else
    content = (
      <PlanScreen
        floor={floor.data}
        assets={[]}
        error={floor.error}
        onOpen={(visitId, opts) => setTarget({ kind: 'table', visitId, ...opts })}
        onCounter={() => setTarget({ kind: 'counter' })}
      />
    );

  return (
    <CaisseShell session={session} onSession={() => setSessionPanel(true)} place={place} onPlace={onPlace}>
      <div className="shrink-0 empty:hidden">
        <OfflineBanner />
        <PrintStatusBanner />
      </div>
      {content}
      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 rounded-2xl bg-gray-900 text-white px-5 py-3 text-sm font-semibold shadow-xl flex items-center gap-2" role="status">
          <CheckCircle2 size={18} className="text-emerald-400" /> {toast}
        </div>
      )}
      {sessionPanel && (
        <Modal title="Session de caisse" onClose={() => setSessionPanel(false)} wide>
          {session ? (
            <SessionBar
              session={session}
              onChange={(s) => {
                if (s) cash.setSession(s);
                else {
                  void cash.refresh();
                  setSessionPanel(false);
                }
              }}
            />
          ) : (
            <p className="text-sm text-gray-600 flex items-center gap-2">
              <Store size={16} /> La caisse est fermée : ouvrez-la pour encaisser.
            </p>
          )}
        </Modal>
      )}
    </CaisseShell>
  );
};
