import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlarmClock, ArrowLeft, Check, Coffee, IdCard, KeyRound, LoaderCircle, LogIn, LogOut, MapPin, RotateCcw, ShieldCheck, UserRound, X } from 'lucide-react';
import { apiPost } from '../api/client';

// Pointage from the login page. The window opens only inside the café (the device shares its
// position, checked by the server, same radius rule as QR ordering). No list of names: the employee
// types their CIN and personal code and the server recognises them. Every action (arrival, break,
// departure) asks for both again; nothing is kept on the device.

type ClockAction = 'in' | 'break_start' | 'break_end' | 'out';
type ClockState = 'off' | 'working' | 'on_break';
interface Position { lat: number; lng: number; accuracy?: number; at: number }

const ACTIONS: Record<ClockAction, { label: string; done: string; icon: React.ComponentType<{ size?: number; className?: string }>; tone: string }> = {
  in: { label: 'Arrivée', done: 'Arrivée enregistrée', icon: LogIn, tone: 'bg-emerald-600 hover:bg-emerald-700' },
  break_start: { label: 'Début de pause', done: 'Pause commencée', icon: Coffee, tone: 'bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-200' },
  break_end: { label: 'Fin de pause', done: 'Retour de pause enregistré', icon: RotateCcw, tone: 'bg-sky-100 hover:bg-sky-200 text-sky-900 border border-sky-200' },
  out: { label: 'Départ', done: 'Départ enregistré', icon: LogOut, tone: 'bg-gray-900 hover:bg-gray-800 text-white' },
};
const STATE_LABEL: Record<ClockState, string> = { off: 'Pas encore pointé', working: 'En service', on_break: 'En pause' };

const POSITION_MAX_AGE = 2 * 60_000;
// A recognised employee who walks away: the form is cleared after this long without a tap.
const IDLE_RESET_MS = 45_000;

const locate = (): Promise<Position> =>
  new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('Cet appareil ne donne pas sa position : le pointage n’est pas possible ici.'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy), at: Date.now() }),
      (err) =>
        reject(
          new Error(
            err.code === err.PERMISSION_DENIED
              ? 'Autorisez la localisation pour pointer : elle sert seulement à vérifier que vous êtes au café.'
              : 'Position introuvable. Rapprochez-vous d’une fenêtre ou activez la localisation, puis réessayez.'
          )
        ),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 }
    );
  });

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Tunis' });

export const ClockInModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [shown, setShown] = useState(false);
  const [position, setPosition] = useState<Position | null>(null);
  const [opened, setOpened] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cin, setCin] = useState('');
  const [pin, setPin] = useState('');
  const [checked, setChecked] = useState<{ name: string; state: ClockState; allowed: ClockAction[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ name: string; action: ClockAction; at: string; lateMinutes: number | null } | null>(null);
  const cinRef = useRef<HTMLInputElement>(null);

  // Opening animation, then closing animation before unmounting.
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(t);
  }, []);
  const close = useCallback(() => {
    setShown(false);
    setTimeout(onClose, 200);
  }, [onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  const freshPosition = useCallback(async (): Promise<Position> => {
    if (position && Date.now() - position.at < POSITION_MAX_AGE) return position;
    const p = await locate();
    setPosition(p);
    return p;
  }, [position]);
  const locationBody = (p: Position) => ({ lat: p.lat, lng: p.lng, accuracy: p.accuracy });

  // The form is shown only once the server has confirmed the device is inside the café.
  const load = useCallback(async () => {
    setLoadError(null);
    setOpened(false);
    try {
      const p = await locate();
      setPosition(p);
      await apiPost('/timeclock-kiosk/open', { location: locationBody(p) });
      setOpened(true);
      setTimeout(() => cinRef.current?.focus(), 220);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // After a successful action, the modal closes by itself.
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(close, 6000);
    return () => clearTimeout(t);
  }, [done, close]);

  const reset = useCallback(() => {
    setChecked(null);
    setCin('');
    setPin('');
    setError(null);
    setTimeout(() => cinRef.current?.focus(), 50);
  }, []);
  useEffect(() => {
    if (!checked) return;
    const t = setTimeout(reset, IDLE_RESET_MS);
    return () => clearTimeout(t);
  }, [checked, reset]);

  const credentials = async () => ({ cin: cin.trim(), pin, location: locationBody(await freshPosition()) });

  const check = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setChecked(await apiPost('/timeclock-kiosk/check', await credentials()));
    } catch (err) {
      setError((err as Error).message);
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  const clock = async (action: ClockAction) => {
    setBusy(true);
    setError(null);
    try {
      const r = await apiPost<{ name: string; at: string; lateMinutes: number | null }>('/timeclock-kiosk/clock', { ...(await credentials()), action });
      setDone({ name: r.name, action, at: r.at, lateMinutes: r.lateMinutes });
      setPin('');
      setCin('');
      setChecked(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full min-h-[48px] rounded-xl border border-gray-200 bg-white px-4 text-base text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="clock-title">
      <div className={`absolute inset-0 bg-gray-900/40 backdrop-blur-[2px] transition-opacity duration-200 ${shown ? 'opacity-100' : 'opacity-0'}`} onClick={close} />
      <div
        className={`relative w-full sm:max-w-md max-h-[92dvh] flex flex-col bg-cn-bg rounded-t-3xl sm:rounded-3xl shadow-2xl border border-gray-200 transition-all duration-200 ease-out motion-reduce:transition-none ${
          shown ? 'opacity-100 translate-y-0 sm:scale-100' : 'opacity-0 translate-y-6 sm:translate-y-0 sm:scale-95'
        }`}
      >
        <header className="shrink-0 flex items-center gap-3 px-5 pt-5 pb-3">
          <span className="w-11 h-11 rounded-2xl bg-cn-primary text-cn-ink flex items-center justify-center">
            <AlarmClock size={22} />
          </span>
          <div className="flex-1 min-w-0">
            <h2 id="clock-title" className="text-lg font-extrabold text-gray-900">Pointage</h2>
            <p className="text-xs text-gray-500 flex items-center gap-1">
              <MapPin size={12} /> Uniquement depuis le café
            </p>
          </div>
          <button onClick={close} className="w-11 h-11 rounded-xl hover:bg-gray-100 flex items-center justify-center text-gray-600 cursor-pointer" aria-label="Fermer">
            <X size={20} />
          </button>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 pb-5">
          {done ? (
            <div className="py-6 flex flex-col items-center text-center gap-3 animate-fade-up" role="status">
              <span className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                <Check size={34} />
              </span>
              <p className="text-xl font-extrabold text-gray-900">{ACTIONS[done.action].done}</p>
              <p className="text-gray-600">
                {done.name} · <span className="font-bold tabular-nums">{hhmm(done.at)}</span>
              </p>
              {done.action === 'in' && done.lateMinutes !== null && done.lateMinutes > 10 && (
                <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                  Arrivée {done.lateMinutes} min après le début prévu de votre service.
                </p>
              )}
              <button onClick={close} className="mt-2 min-h-[48px] px-6 rounded-xl bg-emerald-600 hover:bg-emerald-700 font-semibold cursor-pointer">
                Terminer
              </button>
            </div>
          ) : loadError ? (
            <div className="py-6 text-center space-y-3 animate-fade-up">
              <span className="mx-auto w-14 h-14 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center">
                <MapPin size={26} />
              </span>
              <p className="text-sm text-gray-700">{loadError}</p>
              <button onClick={() => void load()} className="min-h-[48px] px-5 rounded-xl border border-gray-200 bg-white font-semibold hover:bg-gray-50 cursor-pointer">
                Réessayer
              </button>
            </div>
          ) : !opened ? (
            <div className="py-10 flex flex-col items-center gap-3 text-gray-500 text-sm">
              <LoaderCircle size={26} className="animate-spin text-emerald-600" />
              Vérification de la position…
            </div>
          ) : checked ? (
            <div className="space-y-4 animate-fade-up">
              <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-white px-4 py-3">
                <span className="w-10 h-10 shrink-0 rounded-full bg-cn-primary-soft text-emerald-800 flex items-center justify-center">
                  <UserRound size={20} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block font-bold text-gray-900 truncate">Bonjour {checked.name}</span>
                  <span className="block text-xs text-gray-500">{STATE_LABEL[checked.state]}</span>
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {checked.allowed.map((a) => {
                  const A = ACTIONS[a];
                  return (
                    <button
                      key={a}
                      disabled={busy}
                      onClick={() => void clock(a)}
                      className={`min-h-[64px] rounded-2xl font-bold flex flex-col items-center justify-center gap-1 disabled:opacity-60 cursor-pointer ${A.tone} ${checked.allowed.length === 1 ? 'col-span-2' : ''}`}
                    >
                      <A.icon size={20} />
                      {A.label}
                    </button>
                  );
                })}
              </div>
              {error && (
                <p role="alert" className="text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  {error}
                </p>
              )}
              <button onClick={reset} className="w-full min-h-[44px] rounded-xl text-sm font-semibold text-gray-600 hover:bg-gray-100 inline-flex items-center justify-center gap-1.5 cursor-pointer">
                <ArrowLeft size={15} /> Ce n’est pas moi
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void check(e)} className="space-y-3 animate-fade-up">
              <p className="text-sm text-gray-600 flex items-start gap-2">
                <ShieldCheck size={16} className="shrink-0 mt-0.5 text-emerald-600" />
                Saisissez votre CIN et votre code à chaque pointage : arrivée, pause et départ.
              </p>
              <label className="block">
                <span className="block text-xs font-semibold text-gray-600 mb-1">Numéro de CIN</span>
                <span className="relative block">
                  <IdCard size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    ref={cinRef}
                    value={cin}
                    onChange={(e) => setCin(e.target.value.replace(/[^\d]/g, '').slice(0, 12))}
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="8 chiffres"
                    className={`${field} pl-9`}
                    required
                    minLength={6}
                  />
                </span>
              </label>
              <label className="block">
                <span className="block text-xs font-semibold text-gray-600 mb-1">Code de pointage</span>
                <span className="relative block">
                  <KeyRound size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="password"
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="4 à 6 chiffres"
                    className={`${field} pl-9 tracking-[0.3em]`}
                    required
                    minLength={4}
                  />
                </span>
              </label>
              {error && (
                <p role="alert" className="text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={busy || cin.length < 6 || pin.length < 4}
                className="w-full min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-700 font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {busy && <LoaderCircle size={16} className="animate-spin" />}
                Continuer
              </button>
              <p className="text-xs text-gray-500 pt-1">
                Pas encore de code ? Demandez-le à la direction. L’heure enregistrée est celle du système ; votre position sert seulement à vérifier que vous êtes au café.
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
