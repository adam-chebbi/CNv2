import React, { useEffect, useState } from 'react';
import { Check, Store } from 'lucide-react';
import { apiGet, apiPut } from '../api/client';
import { Btn, Card, ErrorNote, Field, inputCls, Loading, useAction } from '../pos/ui';

// Café identity printed on tickets, bills and Z reports: kept in the general Paramètres.

interface Identity {
  legalName: string;
  address: string;
  phone: string;
  website: string;
  taxId: string;
  tradeRegister: string;
  receiptThanks: string;
  openingHoursText: string;
}

export const CafeIdentitySection: React.FC = () => {
  const [s, setS] = useState<Identity | null>(null);
  const [saved, setSaved] = useState(false);
  const { busy, error, setError, run } = useAction();
  useEffect(() => {
    apiGet<Identity>('/pos/settings/identity')
      .then(setS)
      .catch((e) => setError(e instanceof Error ? e.message : 'Identité indisponible.'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return error ? <ErrorNote message={error} /> : <Loading />;
  const set = (patch: Partial<Identity>) => {
    setSaved(false);
    setS({ ...s, ...patch });
  };
  return (
    <Card
      title={<><Store size={16} className="text-emerald-600" /> Identité du café (tickets, additions, rapport Z)</>}
      actions={<Btn variant="primary" busy={busy} onClick={() => run(async () => { await apiPut('/pos/settings/identity', s); setSaved(true); })}>{saved ? <><Check size={14} /> Enregistré</> : 'Enregistrer'}</Btn>}
    >
      <ErrorNote message={error} onClose={() => setError(null)} />
      <p className="text-xs text-gray-500">En-tête et pied des tickets, additions et parts. Aucun mot de passe Wi-Fi n’est imprimé.</p>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Nom"><input className={inputCls} value={s.legalName} maxLength={80} onChange={(e) => set({ legalName: e.target.value })} /></Field>
        <Field label="Adresse"><input className={inputCls} value={s.address} maxLength={160} onChange={(e) => set({ address: e.target.value })} placeholder="Rue…, Menzah 9, 1013 Tunis" /></Field>
        <Field label="Téléphone"><input className={inputCls} value={s.phone} inputMode="tel" onChange={(e) => set({ phone: e.target.value })} placeholder="+216 71 000 000" /></Field>
        <Field label="Site web"><input className={inputCls} value={s.website} maxLength={80} onChange={(e) => set({ website: e.target.value.trim() })} placeholder="cafenoir.tn" /></Field>
        <Field label="Matricule fiscal"><input className={inputCls} value={s.taxId} maxLength={40} onChange={(e) => set({ taxId: e.target.value })} /></Field>
        <Field label="Registre de commerce"><input className={inputCls} value={s.tradeRegister} maxLength={40} onChange={(e) => set({ tradeRegister: e.target.value })} /></Field>
        <Field label="Message de remerciement"><input className={inputCls} value={s.receiptThanks} maxLength={80} onChange={(e) => set({ receiptThanks: e.target.value })} /></Field>
        <Field label="Horaires (bas du ticket)"><input className={inputCls} value={s.openingHoursText} maxLength={120} onChange={(e) => set({ openingHoursText: e.target.value })} placeholder="Tous les jours 7 h – 23 h" /></Field>
      </div>
    </Card>
  );
};
