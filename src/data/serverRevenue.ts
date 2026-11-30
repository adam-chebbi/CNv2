import { useEffect, useState } from 'react';
import { apiGet } from '../api/client';
import type { ReportPeriod } from './reportsModel';

// The one revenue function lives on the server (server/lib/revenue.ts): till tickets minus credit
// notes, plus manual sales only on days the till did not cover. V1 reports read it from here.

export interface MonthRevenue {
  month: string;
  ticketsMil: number;
  creditNotesMil: number;
  registerMil: number;
  manualMil: number;
  ignoredManualMil: number;
  totalMil: number;
  tickets: number;
  byMethod: { cash: number; card: number; voucher: number; credit: number; other: number };
  coveredDays: number;
  manualDays: number;
}

export interface RevenueMonths {
  months: MonthRevenue[];
  current: MonthRevenue;
  previous: MonthRevenue | null;
  creditNotes: number;
  topProducts: { name: string; qty: number; revenueMil: number }[];
}

export const METHOD_LABELS: Record<keyof MonthRevenue['byMethod'], string> = {
  cash: 'Espèces',
  card: 'Carte bancaire',
  voucher: 'Ticket resto',
  credit: 'Ardoise',
  other: 'Autre / non précisé',
};

export const periodMonth = (p: ReportPeriod): string => `${p.year}-${String(p.monthIndex + 1).padStart(2, '0')}`;

export const useRevenueMonths = (period: ReportPeriod, months = 6): { data: RevenueMonths | null; error: string | null } => {
  const [state, setState] = useState<{ data: RevenueMonths | null; error: string | null }>({ data: null, error: null });
  const key = periodMonth(period);
  useEffect(() => {
    let live = true;
    apiGet<RevenueMonths>(`/pos/reports/revenue-months?month=${key}&months=${months}`)
      .then((data) => live && setState({ data, error: null }))
      .catch((e) => live && setState({ data: null, error: e instanceof Error ? e.message : 'Chiffre d’affaires indisponible.' }));
    return () => {
      live = false;
    };
  }, [key, months]);
  return state;
};

/** DT figure (the V1 reports work in dinars). */
export const dt = (mil: number): number => mil / 1000;
