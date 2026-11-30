import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, BellRing, Boxes, LayoutDashboard } from 'lucide-react';
import { apiGet } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { formatDt } from '../data/money';
import { tunisClock } from '../data/pricing';
import { usePosEvents } from '../hooks/usePosEvents';

// The home page's dashboard is the Pilotage one (fed by the till): today's figures, then the alert
// cards of the one feed. Live service opens "Actions à traiter"; stock and purchases open
// "Prévisions & alertes". Notifications & Alertes keeps their history.

interface FeedAlert {
  key: string;
  group: 'service' | 'stock';
  level: 'high' | 'medium';
  title: string;
  detail: string;
  count: number;
  target: 'pos_actions' | 'pos_insights';
}

interface Today {
  revenue: { totalMil: number };
  tickets: number;
  live: { openTables: number; openBillsDueMil: number };
}

const open = (sub: string) => window.dispatchEvent(new CustomEvent('cn:open-pos', { detail: sub }));

export const HomePilotage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canDash = hasPermission('dashboard:view');
  const canAlerts = ['actions:view', 'insights:view', 'stock:view', 'dashboard:view'].some(hasPermission);
  const [today, setToday] = useState<Today | null>(null);
  const [feed, setFeed] = useState<FeedAlert[] | null>(null);
  const load = () => {
    const d = tunisClock(new Date()).date;
    if (canDash) void apiGet<Today>(`/pos/dashboard?from=${d}&to=${d}`).then(setToday).catch(() => undefined);
    if (canAlerts) void apiGet<FeedAlert[]>('/pos/alerts/feed').then(setFeed).catch(() => setFeed([]));
  };
  useEffect(load, [canDash, canAlerts]); // eslint-disable-line react-hooks/exhaustive-deps
  usePosEvents(['orders.changed', 'actions.changed', 'cash.changed', 'floor.changed'], load, 60_000);
  if (!canDash && !canAlerts) return null;

  const service = (feed ?? []).filter((a) => a.group === 'service');
  const stock = (feed ?? []).filter((a) => a.group === 'stock');
  const Group: React.FC<{ title: string; icon: React.ReactNode; items: FeedAlert[]; target: string; empty: string }> = ({ title, icon, items, target, empty }) => (
    <button
      type="button"
      onClick={() => open(target)}
      className="text-left rounded-2xl bg-white border border-gray-100 p-4 hover:border-emerald-300 transition space-y-2 min-h-[120px]"
    >
      <p className="text-sm font-bold text-gray-900 flex items-center gap-2">{icon} {title} <ArrowRight size={14} className="ml-auto text-gray-400" /></p>
      {items.length === 0 ? (
        <p className="text-xs text-gray-500">{empty}</p>
      ) : (
        <ul className="space-y-1">
          {items.slice(0, 4).map((a) => (
            <li key={a.key} className={`text-xs flex items-start gap-1.5 ${a.level === 'high' ? 'text-red-700 font-semibold' : 'text-amber-800'}`}>
              <AlertTriangle size={12} className="shrink-0 mt-0.5" /> {a.title}
            </li>
          ))}
          {items.length > 4 && <li className="text-xs text-gray-500">+ {items.length - 4} autre(s)</li>}
        </ul>
      )}
    </button>
  );

  return (
    <section className="space-y-2" aria-label="Pilotage du jour">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-sm font-bold text-gray-500">Aujourd’hui</h2>
        {canDash && (
          <button type="button" onClick={() => open('pos_dashboard')} className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1 hover:underline">
            <LayoutDashboard size={13} /> Tableau de bord complet
          </button>
        )}
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {canDash && (
          <div className="rounded-2xl bg-white border border-gray-100 p-4 lg:col-span-2 grid grid-cols-3 gap-2">
            <div>
              <p className="text-[11px] text-gray-500">Chiffre d’affaires</p>
              <p className="text-lg font-extrabold tabular-nums">{today ? formatDt(today.revenue.totalMil) : '…'}</p>
            </div>
            <div>
              <p className="text-[11px] text-gray-500">Tickets</p>
              <p className="text-lg font-extrabold tabular-nums">{today ? today.tickets : '…'}</p>
            </div>
            <div>
              <p className="text-[11px] text-gray-500">Tables ouvertes</p>
              <p className="text-lg font-extrabold tabular-nums">{today ? today.live.openTables : '…'}</p>
              {today && today.live.openBillsDueMil > 0 && <p className="text-[11px] text-gray-500">{formatDt(today.live.openBillsDueMil)} à encaisser</p>}
            </div>
          </div>
        )}
        {canAlerts && hasPermission('actions:view') && (
          <Group title="Service en direct" icon={<BellRing size={15} className="text-emerald-600" />} items={service} target="pos_actions" empty="Rien à traiter pour l’instant." />
        )}
        {canAlerts && (hasPermission('insights:view') || hasPermission('stock:view') || canDash) && (
          <Group title="Stock & achats" icon={<Boxes size={15} className="text-sky-600" />} items={stock} target="pos_insights" empty="Aucune alerte de stock ni d’achat." />
        )}
      </div>
    </section>
  );
};
