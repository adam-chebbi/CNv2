import React, { useEffect, useState } from 'react';
import { UserCheck } from 'lucide-react';
import { posApi, type CreditAccount } from './api';
import { Btn, Money } from './ui';

// Opening an ardoise looks the customer up by phone first: the same person keeps one record, with
// their loyalty points, their ardoise and their bookings.
export const PhoneCustomerHint: React.FC<{ phone: string; onName: (name: string) => void; onExisting?: (a: CreditAccount) => void }> = ({ phone, onName, onExisting }) => {
  const [hit, setHit] = useState<Awaited<ReturnType<typeof posApi.creditLookup>> | null>(null);
  useEffect(() => {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 8) {
      setHit(null);
      return;
    }
    const t = window.setTimeout(() => void posApi.creditLookup(phone).then((r) => {
      setHit(r);
      if (r.customer && !r.account) onName(r.customer.name);
    }).catch(() => setHit(null)), 300);
    return () => window.clearTimeout(t);
  }, [phone]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!hit) return null;
  if (!hit.valid) return <p className="text-xs text-amber-700">Numéro tunisien attendu (8 chiffres) pour retrouver le client.</p>;
  if (hit.account) {
    return (
      <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-sm space-y-1.5">
        <p><strong>{hit.account.name}</strong> a déjà une ardoise (doit <Money mil={hit.account.balanceMil} />).</p>
        {onExisting && <Btn size="sm" onClick={() => onExisting(hit.account!)}>Utiliser cette ardoise</Btn>}
      </div>
    );
  }
  if (hit.customer) {
    return (
      <p className="text-xs text-emerald-800 flex items-center gap-1.5">
        <UserCheck size={14} /> Client connu : {hit.customer.name} · {hit.customer.points} point(s). L’ardoise sera rattachée à sa fiche.
      </p>
    );
  }
  return <p className="text-xs text-gray-500">Nouveau client : une fiche sera créée avec ce numéro (points de fidélité, réservations).</p>;
};
