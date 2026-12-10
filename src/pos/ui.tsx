import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Inbox, Loader2, X } from 'lucide-react';
import { formatDt } from '../data/money';
import { ApiError } from '../api/client';

// Small building blocks shared by the point-of-sale screens: large touch targets (≥ 44 px),
// the app's emerald accent, French labels.

/** Opens another screen of the app (a Caisse/Pilotage page id such as 'pos_sessions'). */
export const openPosScreen = (subId: string): void => {
  window.dispatchEvent(new CustomEvent('cn:open-pos', { detail: subId }));
};

export const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

export const Money: React.FC<{ mil: number; className?: string }> = ({ mil, className }) => <span className={cx('tabular-nums', className)}>{formatDt(mil)}</span>;

export const PageHeader: React.FC<{ icon: React.ComponentType<{ size?: number; className?: string }>; title: string; subtitle?: string; actions?: React.ReactNode }> = ({
  icon: Icon,
  title,
  subtitle,
  actions,
}) => (
  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
    <div className="flex items-center gap-3 min-w-0">
      <span className="w-11 h-11 shrink-0 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
        <Icon size={22} />
      </span>
      <div className="min-w-0">
        <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-gray-900 truncate">{title}</h1>
        {subtitle && <p className="text-xs text-gray-500 line-clamp-2">{subtitle}</p>}
      </div>
    </div>
    {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
  </div>
);

export const Card: React.FC<{ title?: React.ReactNode; actions?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ title, actions, className, children }) => (
  <section className={cx('p-4 sm:p-5 rounded-3xl bg-white border border-gray-100 shadow-xs space-y-3', className)}>
    {(title || actions) && (
      <div className="flex flex-wrap items-center justify-between gap-2">
        {title && <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">{title}</h2>}
        {actions}
      </div>
    )}
    {children}
  </section>
);

type BtnVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'warning';
const BTN: Record<BtnVariant, string> = {
  primary: 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 shadow-sm shadow-emerald-600/20',
  secondary: 'bg-white hover:bg-gray-50 text-gray-700 border-gray-200 shadow-2xs',
  danger: 'bg-rose-600 hover:bg-rose-700 text-white border-rose-600',
  warning: 'bg-amber-500 hover:bg-amber-600 text-white border-amber-500',
  ghost: 'bg-transparent hover:bg-gray-100 text-gray-600 border-transparent',
};

export const Btn: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md' | 'lg'; busy?: boolean }> = ({
  variant = 'secondary',
  size = 'md',
  busy,
  className,
  children,
  disabled,
  ...rest
}) => (
  <button
    {...rest}
    disabled={disabled || busy}
    className={cx(
      'inline-flex items-center justify-center gap-1.5 rounded-xl border font-semibold transition active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
      size === 'sm' && 'px-2.5 py-1.5 text-xs min-h-[34px]',
      size === 'md' && 'px-3.5 py-2 text-sm min-h-[44px]',
      size === 'lg' && 'px-5 py-3 text-base min-h-[56px]',
      BTN[variant],
      className
    )}
  >
    {busy && <Loader2 size={14} className="animate-spin" />}
    {children}
  </button>
);

export const Badge: React.FC<{ tone?: 'gray' | 'green' | 'amber' | 'red' | 'blue' | 'violet'; children: React.ReactNode }> = ({ tone = 'gray', children }) => {
  const tones = {
    gray: 'bg-gray-100 text-gray-700',
    green: 'bg-emerald-100 text-emerald-800',
    amber: 'bg-amber-100 text-amber-800',
    red: 'bg-red-100 text-red-700',
    blue: 'bg-sky-100 text-sky-800',
    violet: 'bg-violet-100 text-violet-800',
  };
  return <span className={cx('inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold', tones[tone])}>{children}</span>;
};

export const ErrorNote: React.FC<{ message: string | null; onClose?: () => void }> = ({ message, onClose }) =>
  message ? (
    <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 flex items-start gap-2">
      <AlertCircle size={16} className="mt-0.5 shrink-0" />
      <span className="flex-1">{message}</span>
      {onClose && (
        <button onClick={onClose} aria-label="Fermer" className="text-red-500 hover:text-red-700">
          <X size={14} />
        </button>
      )}
    </div>
  ) : null;

export const Loading: React.FC<{ label?: string }> = ({ label = 'Chargement…' }) => (
  <div className="flex items-center justify-center py-16 text-gray-400 gap-2 text-sm">
    <Loader2 size={16} className="animate-spin" /> {label}
  </div>
);

export const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex flex-col items-center text-center py-8 px-4 gap-2">
    <span className="w-12 h-12 rounded-2xl bg-gray-50 border border-gray-100 flex items-center justify-center">
      <Inbox size={20} className="text-gray-400" />
    </span>
    <p className="text-sm text-gray-500 max-w-xs">{children}</p>
  </div>
);

export const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; footer?: React.ReactNode }> = ({ title, onClose, children, wide, footer }) => {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Keyboard stays inside the dialog on top (Tab cycles, Escape closes only that one), focus moves
  // into it on open and back to where it was on close.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const focusables = () =>
      [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])];
    const first = focusables().find((el) => el.getAttribute('aria-label') !== 'Fermer') ?? focusables()[0];
    first?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      const dialogs = document.querySelectorAll('[role="dialog"]');
      if (dialogs[dialogs.length - 1] !== ref.current) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
      } else if (e.key === 'Tab') {
        const list = focusables();
        if (list.length === 0) return;
        const i = list.indexOf(document.activeElement as HTMLElement);
        if (e.shiftKey && (i <= 0)) { e.preventDefault(); list[list.length - 1].focus(); }
        else if (!e.shiftKey && (i === -1 || i === list.length - 1)) { e.preventDefault(); list[0].focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-gray-900/40 backdrop-blur-[2px] p-0 sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={cx('bg-white w-full rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92dvh] flex flex-col animate-sheet-up sm:animate-fade-up', wide ? 'sm:max-w-3xl' : 'sm:max-w-md')}>
        <div className="sm:hidden mx-auto mt-2 w-10 h-1.5 rounded-full bg-gray-200" aria-hidden />
        <div className="flex items-center justify-between gap-2 px-5 pt-3 pb-2">
          <h2 className="text-base font-extrabold text-gray-900">{title}</h2>
          <button onClick={onClose} aria-label="Fermer" className="w-11 h-11 rounded-xl hover:bg-gray-100 text-gray-500 flex items-center justify-center">
            <X size={18} />
          </button>
        </div>
        <div className="px-5 pb-4 pt-1 overflow-y-auto overscroll-contain space-y-3">{children}</div>
        {footer && <div className="px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-gray-100 flex flex-wrap justify-end gap-2 [&>*]:flex-1 sm:[&>*]:flex-none">{footer}</div>}
      </div>
    </div>
  );
};

export const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({ label, hint, children }) => (
  <label className="block min-w-0 space-y-1.5">
    <span className="text-xs font-semibold text-gray-700">{label}</span>
    {children}
    {hint && <span className="block text-[11px] text-gray-400">{hint}</span>}
  </label>
);

export const inputCls = 'w-full rounded-xl border border-gray-200 px-3 py-2.5 text-sm min-h-[46px] text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 bg-white transition disabled:bg-gray-50';

// Loads data, exposes a reload and the last error. Keeps the previous data while reloading so
// live screens don't flicker on every event.
// Browser/network errors ("Failed to fetch", JSON parse…) mean nothing to the staff: say what to do.
export const friendlyError = (err: unknown): string => {
  if (err instanceof ApiError) return err.message;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 'Pas de connexion internet. Vérifiez le wifi puis réessayez.';
  return 'Le serveur ne répond pas. Patientez quelques secondes puis réessayez.';
};

export const useLoader = <T,>(load: () => Promise<T>, deps: unknown[] = []) => {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loadRef = useRef(load);
  loadRef.current = load;
  const reload = useCallback(async () => {
    try {
      const result = await loadRef.current();
      setData(result);
      setError(null);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    setLoading(true);
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, setData, error, setError, loading, reload };
};

// Runs an action, reports its error, prevents double submission.
export const useAction = () => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(friendlyError(err));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
};

export const time = (iso: string): string => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Tunis' });
export const dateTime = (iso: string): string =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Tunis' });

// "il y a 12 min" — refreshed by the caller's own re-renders.
export const elapsed = (iso: string, now = Date.now()): string => {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  return durationLabel(minutes);
};

/** 45 min · 2 h 05 · 3 j 4 h — a visit forgotten for days reads as days, not as « 431 h 05 ». */
export const durationLabel = (minutes: number): string => {
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
  return `${Math.floor(minutes / 1440)} j ${Math.floor((minutes % 1440) / 60)} h`;
};

export const useNow = (intervalMs = 30_000): number => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(t);
  }, [intervalMs]);
  return now;
};
