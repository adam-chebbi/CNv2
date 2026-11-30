import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { DiscountRule } from '../../data/pricing';
import { usePosEvents } from '../../hooks/usePosEvents';
import { posApi, type CashSessionDetail } from '../api';
import { withCache } from '../offline';
import { ErrorNote, Loading, useLoader } from '../ui';
import { OrderScreen } from './OrderScreen';

// The one order screen, opened over the floor plan (waiters) or from "Actions à traiter": the same
// OrderScreen the till uses full screen. It hides what the person may not do (no payment without
// pos:collect).
export const TableOrderOverlay: React.FC<{ visitId: string; session: CashSessionDetail | null; onClose: (message?: string) => void; onSessionChanged?: () => void }> = ({
  visitId,
  session,
  onClose,
  onSessionChanged,
}) => {
  const catalog = useLoader(() => withCache('catalog', () => posApi.catalog()), []);
  const discounts = useLoader(() => withCache('discounts', () => posApi.discounts()), []);
  const favorites = useLoader(() => posApi.favorites().catch(() => [] as string[]), []);
  const settings = useLoader(() => withCache('settings', () => posApi.settings()), []);
  usePosEvents(['catalog.changed'], () => {
    void catalog.reload();
    void discounts.reload();
  });
  // The page behind does not scroll while the order screen is open.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-[36] flex flex-col bg-gray-50 h-[100dvh] overflow-hidden" role="region" aria-label="Commande de la table">
      {catalog.loading ? (
        <Loading />
      ) : !catalog.data ? (
        <div className="p-4"><ErrorNote message={catalog.error ?? 'Carte indisponible.'} /></div>
      ) : (
        <OrderScreen
          key={visitId}
          target={{ kind: 'table', visitId }}
          catalog={catalog.data}
          discounts={(discounts.data ?? []) as unknown as DiscountRule[]}
          favorites={favorites.data ?? []}
          session={session}
          settings={settings.data}
          onBack={onClose}
          onSessionChanged={() => onSessionChanged?.()}
        />
      )}
    </div>,
    document.body
  );
};
