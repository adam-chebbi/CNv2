import React, { useEffect, useState } from 'react';
import { Settings2, Check } from 'lucide-react';
import type { PosSettings } from '../data/posSettings';
import { posApi } from './api';
import { DisplayLinks } from './DisplayLinks';
import { Btn, Card, ErrorNote, Field, inputCls, Loading, openPosScreen, PageHeader, useAction, useLoader } from './ui';

// Paramètres de la caisse et du service (cahier des charges §17.1, §20.3): the café's set-up only.
// Every limit and delay is a rule (Règles); the café identity is in the general Paramètres.

export const PosSettingsPage: React.FC = () => {
  const loaded = useLoader(() => posApi.settings(), []);
  const [s, setS] = useState<PosSettings | null>(null);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (loaded.data && !s) setS(loaded.data);
  }, [loaded.data, s]);
  if (!s) return loaded.error ? <ErrorNote message={loaded.error} /> : <Loading />;
  const set = (patch: Partial<PosSettings>) => {
    setSaved(false);
    setS({ ...s, ...patch });
  };
  return (
    <div className="space-y-4">
      <PageHeader
        icon={Settings2}
        title="Paramètres caisse & service"
        actions={<Btn variant="primary" busy={busy} onClick={() => run(async () => { setS(await posApi.saveSettings(s)); setSaved(true); })}>{saved ? <><Check size={14} /> Enregistré</> : 'Enregistrer'}</Btn>}
      />
      <ErrorNote message={error} />
      <p className="text-sm text-gray-600 rounded-2xl bg-gray-50 border border-gray-100 p-3">
        Plafonds et délais (remise, offert, ardoise, alertes, QR) : dans{' '}
        <button type="button" className="font-semibold text-emerald-700 hover:underline" onClick={() => openPosScreen('pos_rules')}>Règles</button>, avec l’historique et le motif de chaque changement.
        Identité du café imprimée sur les tickets : dans{' '}
        <button type="button" className="font-semibold text-emerald-700 hover:underline" onClick={() => window.dispatchEvent(new CustomEvent('cn:open', { detail: { tab: 'settings' } }))}>Paramètres</button>.
      </p>
      <Card title="Caisse">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Déconnexion automatique après inactivité (minutes, 0 = jamais)" hint="Recommandé sur les postes partagés (caisse, tablettes).">
            <input className={inputCls} inputMode="numeric" value={s.idleLogoutMinutes} onChange={(e) => set({ idleLogoutMinutes: Math.min(720, Number(e.target.value.replace(/\D/g, '')) || 0) })} />
          </Field>
          <Field label="Zone de stock consommée par les ventes">
            <select className={inputCls} value={s.consumptionZone} onChange={(e) => set({ consumptionZone: e.target.value as PosSettings['consumptionZone'] })}>
              <option>Réserve principale</option>
              <option>Dépôt</option>
            </select>
          </Field>
        </div>
      </Card>
      <Card title="Comportement de la caisse">
        <div className="space-y-2">
          {([
            ['autoPrintReceipt', 'Imprimer le ticket automatiquement dès que la vente est réglée'],
            ['releaseTableAfterPayment', 'Libérer la table automatiquement quand l’addition est entièrement réglée (dès que les plats en préparation sont prêts)'],
            ['returnToPlanAfterSend', 'Revenir au plan de salle après « Envoyer en préparation »'],
          ] as const).map(([key, label]) => (
            <label key={key} className="flex items-center gap-3 min-h-[44px] text-sm">
              <input type="checkbox" className="w-5 h-5" checked={s[key]} onChange={(e) => set({ [key]: e.target.checked } as Partial<PosSettings>)} /> {label}
            </label>
          ))}
          <Field label="Comptoir : nouvelle vente automatique après (secondes, 0 = jamais)">
            <input className={inputCls} inputMode="numeric" value={s.counterNextSaleSeconds} onChange={(e) => set({ counterNextSaleSeconds: Math.min(30, Number(e.target.value.replace(/\D/g, '')) || 0) })} />
          </Field>
        </div>
      </Card>
      <Card title="Clients & QR codes">
        <Field label="Adresse du site vitrine" hint="Imprimée dans les QR codes des tables, ex. https://cafenoir.tn. Jamais l’adresse du système : les clients ne la voient pas.">
          <input className={inputCls} value={s.publicAppUrl} onChange={(e) => set({ publicAppUrl: e.target.value.trim() })} />
        </Field>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Latitude du café" hint="Zone de commande QR : voir le rayon dans Règles."><input className={inputCls} inputMode="decimal" value={s.cafeLatitude} onChange={(e) => set({ cafeLatitude: Number(e.target.value.replace(',', '.')) || 0 })} /></Field>
          <Field label="Longitude du café"><input className={inputCls} inputMode="decimal" value={s.cafeLongitude} onChange={(e) => set({ cafeLongitude: Number(e.target.value.replace(',', '.')) || 0 })} /></Field>
        </div>
        <Field label="Lien de la page d'avis Google">
          <input className={inputCls} value={s.googleReviewUrl} onChange={(e) => set({ googleReviewUrl: e.target.value.trim() })} placeholder="https://g.page/r/…/review" />
        </Field>
      </Card>
      <DisplayLinks />
      <Card title="Réservations">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Ouverture"><input type="time" className={inputCls} value={s.openingTime} onChange={(e) => set({ openingTime: e.target.value })} /></Field>
          <Field label="Fermeture"><input type="time" className={inputCls} value={s.closingTime} onChange={(e) => set({ closingTime: e.target.value })} /></Field>
          <Field label="Durée d'une réservation (minutes)"><input className={inputCls} inputMode="numeric" value={s.reservationDurationMinutes} onChange={(e) => set({ reservationDurationMinutes: Number(e.target.value.replace(/\D/g, '')) || 15 })} /></Field>
          <Field label="Groupe maximum réservable en ligne"><input className={inputCls} inputMode="numeric" value={s.reservationMaxPeople} onChange={(e) => set({ reservationMaxPeople: Number(e.target.value.replace(/\D/g, '')) || 1 })} /></Field>
        </div>
      </Card>
    </div>
  );
};
