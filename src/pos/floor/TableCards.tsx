import React from 'react';
import { Bell, CalendarClock, Check, Clock, Hand, Lock, MoreHorizontal, ReceiptText, Users } from 'lucide-react';
import type { LiveTable } from '../api';
import type { TableLook } from './FloorCanvas2D';
import { cx, elapsed } from '../ui';

// Service view for small screens (and on request elsewhere): every table as a big card, one tap to
// open it. The state is told three ways (colour, icon, words) so it reads at arm's length.

export type ServiceState = 'free' | 'busy' | 'reserved' | 'pending' | 'call' | 'bill' | 'ready' | 'locked';

export const serviceStateOf = (t: LiveTable): ServiceState => {
  if (!t.accessible) return 'locked';
  if (t.waiterCalled) return 'call';
  if (t.pendingOrders > 0) return 'pending';
  if (t.billRequested) return 'bill';
  if ((t.readyCount ?? 0) > 0) return 'ready';
  if (t.visit) return 'busy';
  if (t.upcomingReservation) return 'reserved';
  return 'free';
};

// Kit-coloured cards: the urgent states are the loud ones, a free table stays calm.
export const SERVICE_STYLE: Record<ServiceState, { card: string; chip: string; label: string; icon: React.ComponentType<{ size?: number; className?: string }> | null }> = {
  call: { card: 'bg-[#FBE3E0] border-[#D96B61] text-[#5c1f19]', chip: 'bg-[#D96B61] text-white', label: 'Appel serveur', icon: Hand },
  pending: { card: 'bg-[#FDEBD3] border-[#E58A3E] text-[#5a300b]', chip: 'bg-[#E58A3E] text-white', label: 'Commande à valider', icon: Bell },
  bill: { card: 'bg-[#FBF0D2] border-[#E5AD3E] text-[#5a420b]', chip: 'bg-[#E5AD3E] text-[#252A27]', label: 'Addition demandée', icon: ReceiptText },
  ready: { card: 'bg-[#DDF2E6] border-[#58B982] text-[#173f29]', chip: 'bg-[#58B982] text-white', label: 'Prêt à servir', icon: Check },
  busy: { card: 'bg-[#DCEEF3] border-[#55A9C0] text-[#163a44]', chip: 'bg-[#55A9C0] text-white', label: 'Occupée', icon: Users },
  reserved: { card: 'bg-[#ECE6F7] border-[#8E78C8] text-[#2f2350]', chip: 'bg-[#8E78C8] text-white', label: 'Réservée bientôt', icon: CalendarClock },
  free: { card: 'bg-[#F7F7F5] border-[#A4DEC2] text-[#252A27]', chip: 'bg-[#A4DEC2] text-[#252A27]', label: 'Libre', icon: null },
  locked: { card: 'bg-[#ECEEEA] border-[#ECEEEA] text-[#929A95]', chip: 'bg-[#929A95] text-white', label: 'Autre serveur', icon: Lock },
};

// Order of the status chips: what needs a person first.
export const STATE_ORDER: ServiceState[] = ['call', 'pending', 'bill', 'ready', 'busy', 'reserved', 'free'];

const money = (mil: number) => `${(mil / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} DT`;

export const TableCard: React.FC<{
  table: LiveTable;
  look: TableLook;
  now: number;
  showWaiter?: boolean;
  dim?: boolean;
  onTap: () => void;
  onMenu?: () => void;
}> = ({ table: t, look, now, showWaiter, dim, onTap, onMenu }) => {
  const st = serviceStateOf(t);
  const s = SERVICE_STYLE[st];
  const Icon = s.icon;
  const due = t.visit && t.accessible ? t.billTotalMil - t.billPaidMil : 0;
  const detail = look.icon && look.lines?.[0] ? look.lines[0] : s.label;
  const late = look.level === 2;
  return (
    <div className={cx('relative transition-opacity', dim && 'opacity-30')}>
      <button
        type="button"
        onClick={onTap}
        aria-label={`Table ${t.name} — ${detail}`}
        className={cx(
          'w-full h-full min-h-[116px] rounded-2xl border-[3px] p-3 text-left flex flex-col gap-1 active:scale-[0.98] transition-transform',
          s.card,
          late && 'ring-4 ring-[#D96B61]/50',
          look.fx && 'tile-flash',
          look.focus && 'ring-4 ring-[#58B982]'
        )}
      >
        <span className="flex items-start justify-between gap-2">
          <span className="text-[28px] font-extrabold leading-none tracking-tight">{t.name}</span>
          {Icon && st !== 'busy' && (
            <span className={cx('w-9 h-9 rounded-full flex items-center justify-center shrink-0', s.chip, late && 'fx-pulse-fast')} aria-hidden>
              <Icon size={19} />
            </span>
          )}
        </span>
        <span className="text-sm font-bold leading-tight">
          {detail}
          {look.badge && look.icon && look.icon !== 'ready' ? ` · ${look.badge}` : ''}
        </span>
        {t.visit && t.accessible ? (
          <span className="mt-auto flex flex-wrap items-center gap-x-2 text-[13px] font-semibold tabular-nums opacity-80 pr-11">
            {t.visit.covers ? <span className="inline-flex items-center gap-1"><Users size={13} /> {t.visit.covers}</span> : null}
            <span className="inline-flex items-center gap-1"><Clock size={13} /> {elapsed(t.visit.openedAt, now)}</span>
            {due > 0 && <span>{money(due)}</span>}
          </span>
        ) : st === 'reserved' && t.upcomingReservation ? (
          <span className="mt-auto text-[13px] font-semibold">{t.upcomingReservation.time} · {t.upcomingReservation.name}</span>
        ) : st === 'locked' ? (
          <span className="mt-auto text-[13px] font-semibold">{t.visit?.primaryWaiter ?? 'Hors de vos carrés'}</span>
        ) : (
          <span className="mt-auto text-[13px] font-semibold opacity-70">{t.capacity} places</span>
        )}
        {showWaiter && t.visit?.primaryWaiter && st !== 'locked' && <span className="text-xs font-medium opacity-70 truncate pr-11">{t.visit.primaryWaiter}</span>}
      </button>
      {onMenu && t.visit && t.accessible && (
        <button
          type="button"
          onClick={onMenu}
          aria-label={`Actions de la table ${t.name} : déplacer, fusionner, séparer`}
          className="absolute right-2 bottom-2 w-11 h-11 rounded-xl bg-white/80 border border-black/10 flex items-center justify-center text-[#252A27] active:bg-white"
        >
          <MoreHorizontal size={22} />
        </button>
      )}
    </div>
  );
};

// One chip per state present: the count, and a tap that highlights those tables only.
export const StateChips: React.FC<{
  tables: LiveTable[];
  active: ServiceState | null;
  onPick: (s: ServiceState | null) => void;
}> = ({ tables, active, onPick }) => {
  const counts = new Map<ServiceState, number>();
  tables.forEach((t) => {
    const st = serviceStateOf(t);
    counts.set(st, (counts.get(st) ?? 0) + 1);
  });
  const shown = STATE_ORDER.filter((s) => (counts.get(s) ?? 0) > 0);
  if (shown.length === 0) return null;
  return (
    <div className="flex gap-2 overflow-x-auto shrink-0 -mx-1 px-1 pb-0.5" role="toolbar" aria-label="Filtrer les tables par état">
      {shown.map((s) => {
        const st = SERVICE_STYLE[s];
        const Icon = st.icon;
        const on = active === s;
        return (
          <button
            key={s}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(on ? null : s)}
            className={cx(
              'shrink-0 min-h-[44px] pl-1.5 pr-3.5 rounded-full border-2 flex items-center gap-2 text-sm font-bold transition-colors',
              on ? 'bg-[#252A27] border-[#252A27] text-white' : 'bg-white border-[#ECEEEA] text-[#252A27]'
            )}
          >
            <span className={cx('min-w-[30px] h-[30px] px-1.5 rounded-full flex items-center justify-center gap-1 text-[13px] tabular-nums', st.chip)}>
              {Icon && <Icon size={14} />}
              {counts.get(s)}
            </span>
            {s === 'busy' ? 'Occupées' : s === 'free' ? 'Libres' : s === 'reserved' ? 'Réservées' : st.label}
          </button>
        );
      })}
    </div>
  );
};
