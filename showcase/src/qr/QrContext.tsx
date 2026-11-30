import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CartLineInput, PricingCatalog } from '../../../src/data/pricing';
import { ApiError, qrApi, type ClientMenu, type Position, type TableInfo, type VisitView } from './api';

// Everything the table pages share: the table behind the sticker, the menu, the basket kept on
// the phone, the current visit, and the position check that opens ordering.

const MENU_CACHE = 'cafenoir-qr-menu';
const basketKey = (code: string) => `cafenoir-qr-basket:${code}`;

const readJson = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (key: string, value: unknown): void => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode: kept for this visit only */
  }
};

type LocateState = 'idle' | 'asking' | 'locating' | 'denied' | 'outside' | 'error';

interface QrValue {
  code: string;
  info: TableInfo | null;
  infoError: string | null;
  menu: ClientMenu | null;
  menuError: boolean;
  catalog: PricingCatalog | null;
  basket: CartLineInput[];
  setBasket: (next: CartLineInput[] | ((p: CartLineInput[]) => CartLineInput[])) => void;
  visit: VisitView | null;
  refreshVisit: () => Promise<void>;
  /** Resolves with a fresh position once the phone is joined to the table from the café. */
  withPosition: () => Promise<Position>;
  locate: { state: LocateState; message: string | null; start: () => void; cancel: () => void };
}

const QrContext = createContext<QrValue | null>(null);

export function QrProvider({ code, children }: { code: string; children: ReactNode }) {
  const [info, setInfo] = useState<TableInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [menu, setMenu] = useState<ClientMenu | null>(() => readJson<ClientMenu | null>(MENU_CACHE, null));
  const [menuError, setMenuError] = useState(false);
  const [basket, setBasketState] = useState<CartLineInput[]>(() => readJson<CartLineInput[]>(basketKey(code), []));
  const [visit, setVisit] = useState<VisitView | null>(null);
  const [locState, setLocState] = useState<LocateState>('idle');
  const [locMessage, setLocMessage] = useState<string | null>(null);
  const pending = useRef<{ resolve: (p: Position) => void; reject: (e: Error) => void } | null>(null);
  const lastFix = useRef<{ at: number; pos: Position } | null>(null);

  const setBasket = useCallback(
    (next: CartLineInput[] | ((p: CartLineInput[]) => CartLineInput[])) =>
      setBasketState((prev) => {
        const value = typeof next === 'function' ? next(prev) : next;
        writeJson(basketKey(code), value);
        return value;
      }),
    [code]
  );

  // Menu first (from the phone's copy at once, then fresh), table info in parallel.
  useEffect(() => {
    let live = true;
    const load = (attempt: number) =>
      qrApi
        .menu()
        .then((m) => {
          if (!live) return;
          setMenu(m);
          setMenuError(false);
          writeJson(MENU_CACHE, m);
        })
        .catch(() => {
          if (!live) return;
          if (attempt < 3) window.setTimeout(() => load(attempt + 1), 1500 * (attempt + 1));
          else setMenuError(true);
        });
    load(0);
    qrApi
      .table(code)
      .then((i) => live && setInfo(i))
      .catch((e: Error) => live && setInfoError(e.message));
    return () => {
      live = false;
    };
  }, [code]);

  const refreshVisit = useCallback(async () => {
    try {
      setVisit(await qrApi.visit(code));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setVisit(null);
    }
  }, [code]);

  useEffect(() => {
    if (!info?.joined) return;
    void refreshVisit();
    const id = window.setInterval(() => void refreshVisit(), 12_000);
    return () => window.clearInterval(id);
  }, [info?.joined, refreshVisit]);

  const catalog = useMemo<PricingCatalog | null>(
    () => (menu ? { articles: new Map(menu.articles.map((a) => [a.id, a])), extras: new Map(menu.extras.map((e) => [e.id, e])), incompatibleExtras: menu.incompatibleExtras } : null),
    [menu]
  );

  // Asking for the position: the dialog explains why first; the browser prompt comes on "Autoriser".
  const fail = (state: LocateState, message: string) => {
    setLocState(state);
    setLocMessage(message);
  };
  const start = useCallback(() => {
    if (!navigator.geolocation) return fail('error', 'Votre navigateur ne permet pas la localisation. Demandez à notre équipe.');
    setLocState('locating');
    setLocMessage(null);
    navigator.geolocation.getCurrentPosition(
      async (p) => {
        const pos: Position = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) };
        try {
          if (!info?.joined) {
            await qrApi.join(code, pos);
            setInfo((i) => (i ? { ...i, joined: true, visitOpen: true } : i));
          }
          lastFix.current = { at: Date.now(), pos };
          setLocState('idle');
          pending.current?.resolve(pos);
          pending.current = null;
        } catch (e) {
          const err = e as ApiError;
          fail(err.code === 'OUTSIDE_CAFE' ? 'outside' : 'error', err.message);
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) fail('denied', 'La localisation est bloquée. Autorisez-la pour ce site dans les réglages de votre navigateur, puis réessayez.');
        else fail('error', 'Position introuvable. Activez la localisation du téléphone et réessayez.');
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 }
    );
  }, [code, info?.joined]);

  const cancel = useCallback(() => {
    setLocState('idle');
    setLocMessage(null);
    pending.current?.reject(new Error('cancelled'));
    pending.current = null;
  }, []);

  const withPosition = useCallback((): Promise<Position> => {
    const fix = lastFix.current;
    if (fix && info?.joined && Date.now() - fix.at < 90_000) return Promise.resolve(fix.pos);
    return new Promise<Position>((resolve, reject) => {
      pending.current = { resolve, reject };
      setLocMessage(null);
      setLocState('asking');
    });
  }, [info?.joined]);

  const value: QrValue = {
    code,
    info,
    infoError,
    menu,
    menuError: menuError && !menu,
    catalog,
    basket,
    setBasket,
    visit,
    refreshVisit,
    withPosition,
    locate: { state: locState, message: locMessage, start, cancel },
  };
  return <QrContext.Provider value={value}>{children}</QrContext.Provider>;
}

export function useQr(): QrValue {
  const ctx = useContext(QrContext);
  if (!ctx) throw new Error('useQr must be used inside <QrProvider>');
  return ctx;
}
