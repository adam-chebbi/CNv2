import React, { useState } from 'react';
import { CalendarOff, Lock } from 'lucide-react';
import { apiGet } from '../../api/client';
import { tunisClock } from '../../data/pricing';
import { Badge, Btn, Card, cx, Empty, ErrorNote, Field, inputCls, Loading, Money, time, useLoader } from '../../pos/ui';

// Calcul du quotidien, read-only: the till's closings, by day and by service. The closing itself is
// done once, at the till (Caisse → Clôturer). Manual entry remains only for days without a till.

export interface ClosingService {
  id: string;
  status: 'open' | 'closed';
  service: 'Matin' | 'Soir';
  register: string | null;
  openedAt: string;
  openedBy: string;
  closedAt: string | null;
  closedBy: string | null;
  tickets: number;
  cardMil: number;
  voucherMil: number;
  cashMil: number;
  creditMil: number;
  movementsMil: number;
  openingFloatMil: number;
  expectedCashMil: number | null;
  countedCashMil: number | null;
  differenceMil: number | null;
  comment: string | null;
}

export interface ClosingDay {
  date: string;
  covered: boolean;
  totalMil: number;
  manualMil: number;
  ignoredManualMil: number;
  services: ClosingService[];
}

const today = () => tunisClock(new Date()).date;
const daysAgo = (n: number) => tunisClock(new Date(Date.now() - n * 86_400_000)).date;
const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

const Gap: React.FC<{ mil: number | null }> = ({ mil }) =>
  mil === null ? <span className="text-gray-400">—</span> : <Money mil={mil} className={cx('font-semibold', mil < 0 ? 'text-red-600' : mil > 0 ? 'text-amber-600' : 'text-emerald-700')} />;

export const DailyClosingsView: React.FC<{ onManualDay: (date: string) => void }> = ({ onManualDay }) => {
  const [range, setRange] = useState({ from: daysAgo(13), to: today() });
  const data = useLoader(() => apiGet<{ days: ClosingDay[] }>(`/pos/reports/daily-closings?from=${range.from}&to=${range.to}`), [range]);
  const days = (data.data?.days ?? []).filter((d) => d.services.length > 0 || d.manualMil > 0 || d.date >= daysAgo(2));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-end">
        <Field label="Du"><input type="date" className={inputCls} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
        <Field label="Au"><input type="date" className={inputCls} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
        <Btn size="sm" onClick={() => setRange({ from: daysAgo(6), to: today() })}>7 jours</Btn>
        <Btn size="sm" onClick={() => setRange({ from: `${today().slice(0, 8)}01`, to: today() })}>Mois</Btn>
      </div>
      <ErrorNote message={data.error} />
      {!data.data ? (
        <Loading />
      ) : days.length === 0 ? (
        <Empty>Aucune clôture sur cette période.</Empty>
      ) : (
        days.map((d) => {
          const sum = (f: (s: ClosingService) => number) => d.services.reduce((t, s) => t + f(s), 0);
          return (
            <Card
              key={d.date}
              title={<span className="capitalize">{dayLabel(d.date)}</span>}
              actions={
                d.covered ? (
                  <span className="text-sm font-semibold">CA <Money mil={d.totalMil} /></span>
                ) : (
                  <div className="flex items-center gap-2">
                    <Badge tone="amber"><CalendarOff size={12} className="inline -mt-0.5" /> Jour sans caisse</Badge>
                    {d.manualMil > 0 && <span className="text-sm font-semibold">Saisi <Money mil={d.manualMil} /></span>}
                    <Btn size="sm" onClick={() => onManualDay(d.date)}>Saisir ce jour</Btn>
                  </div>
                )
              }
            >
              {d.services.length === 0 ? (
                <p className="text-xs text-gray-500">La caisse n'a pas été ouverte ce jour.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs min-w-[640px]">
                    <thead>
                      <tr className="text-left text-gray-500">
                        <th className="py-1.5 font-semibold">Service</th>
                        <th className="py-1.5 font-semibold text-right">Tickets</th>
                        <th className="py-1.5 font-semibold text-right">TPE</th>
                        <th className="py-1.5 font-semibold text-right">Ticket resto</th>
                        <th className="py-1.5 font-semibold text-right">Espèces</th>
                        <th className="py-1.5 font-semibold text-right">Ardoise</th>
                        <th className="py-1.5 font-semibold text-right">Espèces comptées</th>
                        <th className="py-1.5 font-semibold text-right">Écart</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.services.map((s) => (
                        <tr key={s.id} className="border-t border-gray-100 align-top">
                          <td className="py-1.5">
                            <p className="font-semibold text-gray-900">
                              {s.service} · {time(s.openedAt)}–{s.closedAt ? time(s.closedAt) : '…'}
                              {s.status === 'open' && <Badge tone="blue">Ouverte</Badge>}
                            </p>
                            <p className="text-gray-500">{s.openedBy}{s.closedBy && s.closedBy !== s.openedBy ? ` → ${s.closedBy}` : ''}{s.register ? ` · ${s.register}` : ''}</p>
                            {s.comment && <p className="text-gray-500 italic">« {s.comment} »</p>}
                          </td>
                          <td className="py-1.5 text-right">{s.tickets}</td>
                          <td className="py-1.5 text-right"><Money mil={s.cardMil} /></td>
                          <td className="py-1.5 text-right"><Money mil={s.voucherMil} /></td>
                          <td className="py-1.5 text-right"><Money mil={s.cashMil} /></td>
                          <td className="py-1.5 text-right"><Money mil={s.creditMil} /></td>
                          <td className="py-1.5 text-right">{s.countedCashMil === null ? <span className="text-gray-400">—</span> : <Money mil={s.countedCashMil} />}</td>
                          <td className="py-1.5 text-right"><Gap mil={s.differenceMil} /></td>
                        </tr>
                      ))}
                    </tbody>
                    {d.services.length > 1 && (
                      <tfoot>
                        <tr className="border-t-2 border-gray-200 font-bold">
                          <td className="py-1.5">Journée</td>
                          <td className="py-1.5 text-right">{sum((s) => s.tickets)}</td>
                          <td className="py-1.5 text-right"><Money mil={sum((s) => s.cardMil)} /></td>
                          <td className="py-1.5 text-right"><Money mil={sum((s) => s.voucherMil)} /></td>
                          <td className="py-1.5 text-right"><Money mil={sum((s) => s.cashMil)} /></td>
                          <td className="py-1.5 text-right"><Money mil={sum((s) => s.creditMil)} /></td>
                          <td className="py-1.5 text-right"><Money mil={sum((s) => s.countedCashMil ?? 0)} /></td>
                          <td className="py-1.5 text-right"><Gap mil={sum((s) => s.differenceMil ?? 0)} /></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
              {d.covered && d.ignoredManualMil > 0 && (
                <p className="text-[11px] text-amber-700 flex items-center gap-1">
                  <Lock size={11} /> <Money mil={d.ignoredManualMil} /> saisi(s) à la main ce jour-là ne sont pas comptés : la caisse fait foi.
                </p>
              )}
            </Card>
          );
        })
      )}
    </div>
  );
};
