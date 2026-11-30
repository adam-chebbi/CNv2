import { useEffect, useState } from 'react';
import { qrApi, dt, type LoyaltyHistory } from '../qr/api';
import { LangProvider } from '../qr/i18n';
import { LoyaltyBlock } from '../qr/MoreView';

// Fidélité without an account: the phone number (remembered on this device) gives the points and
// the purchase history.

function History() {
  const [data, setData] = useState<LoyaltyHistory | null>(null);
  useEffect(() => {
    const load = () => void qrApi.history().then(setData).catch(() => setData({ known: false }));
    load();
    const id = window.setInterval(load, 30_000);
    window.addEventListener('cn-loyalty-changed', load);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('cn-loyalty-changed', load);
    };
  }, []);
  if (!data?.known) return null;
  return (
    <section className="mt-10">
      <h2 className="font-serif text-[1.9rem] leading-tight text-ink">Historique de mes achats</h2>
      {(data.purchases ?? []).length === 0 ? (
        <p className="mt-4 text-[15px] text-muted">Aucun achat pour le moment.</p>
      ) : (
        <ul className="mt-6 divide-y divide-line rounded-2xl bg-card px-5 shadow-[0_1px_0_0] shadow-line/60">
          {data.purchases!.map((p) => (
            <li key={p.id} className="py-4">
              <div className="flex items-baseline justify-between gap-3">
                <p className="font-medium text-ink">
                  {new Date(p.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Tunis' })}
                  {p.tableName ? <span className="text-muted"> · Table {p.tableName}</span> : null}
                </p>
                <p className="tabular-nums text-ink">{dt(p.totalMil)}</p>
              </div>
              <p className="mt-1 text-[13.5px] leading-relaxed text-muted">{p.items.join(', ')}</p>
              {p.pointsEarned > 0 && <p className="mt-1 text-[13px] text-subtle">{p.pointsEarned} points gagnés</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function LoyaltyPage() {
  return (
    <LangProvider>
      <div className="mx-auto max-w-2xl px-5 py-14 sm:px-8 lg:py-20">
        <p className="text-[11px] font-semibold uppercase tracking-[0.25em] text-subtle">Fidélité</p>
        <h1 className="mt-3 font-serif text-[2.6rem] leading-[1.05] text-ink sm:text-5xl">Vos points Café Noir</h1>
        <p className="mb-8 mt-4 text-[16px] leading-relaxed text-muted">Sans compte ni mot de passe : votre numéro de téléphone suffit. Ce téléphone s’en souvient pour la prochaine fois.</p>
        <LoyaltyBlock />
        <History />
      </div>
    </LangProvider>
  );
}
