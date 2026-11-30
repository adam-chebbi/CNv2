import React, { useState } from 'react';
import { Bell, CheckCircle2 } from 'lucide-react';
import { apiGet } from '../api/client';
import { Badge, Btn, Card, cx, dateTime, Empty, ErrorNote, Loading, openPosScreen, PageHeader, useLoader } from './ui';

// Notifications & Alertes: the history of the one alert feed (the same alerts as the home cards,
// "Actions à traiter" and "Prévisions & alertes"), with when each appeared and when it ended.

interface HistoryRow {
  id: string;
  group: 'service' | 'stock';
  level: 'high' | 'medium';
  title: string;
  detail: string;
  target: 'pos_actions' | 'pos_insights';
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
}

const STATUS = [
  ['all', 'Toutes'],
  ['open', 'En cours'],
  ['resolved', 'Résolues'],
] as const;

export const AlertHistoryPage: React.FC = () => {
  const [status, setStatus] = useState<'all' | 'open' | 'resolved'>('all');
  // Reading the feed first brings the history up to date, then the history is listed.
  const rows = useLoader(async () => {
    await apiGet('/pos/alerts/feed').catch(() => undefined);
    return apiGet<HistoryRow[]>(`/pos/alerts/history?status=${status}`);
  }, [status]);
  return (
    <div className="space-y-4">
      <PageHeader
        icon={Bell}
        title="Notifications & Alertes"
        subtitle="Historique des alertes : service en direct (Actions à traiter), stock et achats (Prévisions & alertes)."
        actions={
          <div className="flex gap-2">
            <Btn size="sm" onClick={() => openPosScreen('pos_actions')}>Actions à traiter</Btn>
            <Btn size="sm" onClick={() => openPosScreen('pos_insights')}>Prévisions & alertes</Btn>
          </div>
        }
      />
      <div className="flex gap-1 p-1 rounded-2xl bg-gray-100 w-fit" role="group" aria-label="Statut">
        {STATUS.map(([v, label]) => (
          <button key={v} onClick={() => setStatus(v)} aria-pressed={status === v} className={cx('px-4 min-h-[40px] rounded-xl text-sm font-semibold', status === v ? 'bg-white shadow-sm text-gray-900' : 'text-gray-600')}>
            {label}
          </button>
        ))}
      </div>
      <ErrorNote message={rows.error} />
      <Card>
        {!rows.data ? (
          <Loading />
        ) : rows.data.length === 0 ? (
          <Empty>Aucune alerte.</Empty>
        ) : (
          <ul className="divide-y divide-gray-100">
            {rows.data.map((r) => (
              <li key={r.id} className="py-2.5 flex flex-wrap items-start gap-2">
                <span className="flex-1 min-w-[200px]">
                  <span className={cx('font-semibold text-sm', r.resolvedAt ? 'text-gray-600' : r.level === 'high' ? 'text-red-700' : 'text-amber-800')}>{r.title}</span>
                  <span className="block text-xs text-gray-500">{r.detail}</span>
                  <span className="block text-[11px] text-gray-400">
                    Apparue le {dateTime(r.firstSeenAt)}
                    {r.resolvedAt ? <> · résolue le {dateTime(r.resolvedAt)}</> : ' · en cours'}
                  </span>
                </span>
                <Badge tone={r.group === 'service' ? 'green' : 'blue'}>{r.group === 'service' ? 'Service' : 'Stock & achats'}</Badge>
                {r.resolvedAt ? (
                  <span className="text-emerald-700 text-xs inline-flex items-center gap-1"><CheckCircle2 size={13} /> Résolue</span>
                ) : (
                  <Btn size="sm" onClick={() => openPosScreen(r.target)}>Agir</Btn>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
};
