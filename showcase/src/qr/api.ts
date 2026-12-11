import type { AppliedDiscount, CartLineInput, DiscountRule, PricedArticle, PricedExtra } from '../../../src/data/pricing';

// Customer API, reached on this site's own address (/api/client/*, forwarded by its nginx). The
// visitor never sees, nor calls, any other address.

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

const csrf = (): string | null => document.cookie.match(/(?:^|; )csrf_token=([^;]*)/)?.[1] ?? null;

async function call<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') {
    // The CSRF cookie is set by the first answer; a write right at the start fetches it first.
    if (!csrf()) await fetch('/api/client/menu', { method: 'HEAD', credentials: 'same-origin' }).catch(() => undefined);
    const token = csrf();
    if (token) headers['X-CSRF-Token'] = decodeURIComponent(token);
  }
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  let res: Response;
  try {
    res = await fetch(`/api/client${path}`, { method, headers, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
  } catch {
    throw new ApiError(0, 'Connexion impossible. Vérifiez le réseau et réessayez.');
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { error?: { message?: string; code?: string } } | null;
  if (!res.ok) throw new ApiError(res.status, data?.error?.message ?? 'Une erreur est survenue.', data?.error?.code);
  return data as T;
}

export const newKey = (): string => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export type MenuArticle = PricedArticle & { allergens: { name: string; state: 'contains' | 'free' }[] };
export interface ClientMenu {
  categories: string[];
  articles: MenuArticle[];
  extras: PricedExtra[];
  incompatibleExtras: [string, string][];
  offers: DiscountRule[];
}
export interface TableInfo {
  table: { name: string };
  visitOpen: boolean;
  joined: boolean;
  googleReviewUrl: string | null;
  features?: { ordering: boolean; bill: boolean; feedback: boolean };
  geofence?: { required: boolean; radiusM: number };
}
export interface ClientOrder {
  id: string;
  number: number;
  status: 'pending_validation' | 'awaiting_customer' | 'validated' | 'rejected' | 'cancelled';
  createdAt: string;
  changeRequest: string | null;
  rejectionReason: string | null;
  totalMil: number;
  lines: { id: string; displayName: string; quantity: number; instruction: string | null; totalMil: number; prepStatus: string; status: string }[];
}
export interface VisitView {
  tableName: string;
  myOrders: ClientOrder[];
  bill: {
    lines: { displayName: string; quantity: number; grossMil: number; totalMil: number; discounts: AppliedDiscount[] }[];
    pendingLines: { displayName: string; quantity: number; totalMil: number }[];
    ticketDiscounts: AppliedDiscount[];
    totalMil: number;
    paidMil: number;
  };
  activeRequests: { type: 'call_waiter' | 'bill'; status: string; reason?: string | null }[];
}
export type CallReason = 'water' | 'sugar' | 'napkins' | 'order' | 'bill_cash' | 'bill_card' | 'other';
export interface Position {
  lat: number;
  lng: number;
  accuracy?: number;
}
export interface LoyaltyCard {
  enabled: boolean;
  points: number | null;
  firstName?: string;
  phone?: string | null;
  pointsPerDt?: number;
  rewardsReady?: { id: string; name: string; pointsCost: number }[];
  nextReward?: { name: string; pointsCost: number; missing: number } | null;
}
export interface LoyaltyHistory {
  known: boolean;
  card?: LoyaltyCard;
  purchases?: { id: string; ticketNumber: string | null; at: string; totalMil: number; tableName: string | null; items: string[]; pointsEarned: number }[];
}
export interface PlanTable {
  id: string;
  areaId: string;
  name: string;
  shape: string;
  capacity: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  status: 'free' | 'taken' | 'size' | 'uncertain';
}
export interface BookingPlan {
  areas: { id: string; name: string; geometry: { widthCm: number; depthCm: number } }[];
  elements: { areaId: string; kind: string; x: number; y: number; width: number; height: number; rotation: number }[];
  tables: PlanTable[];
}

const t = (code: string) => `/tables/${encodeURIComponent(code)}`;

export const qrApi = {
  menu: () => call<ClientMenu>('GET', '/menu'),
  table: (code: string) => call<TableInfo>('GET', t(code)),
  join: (code: string, location: Position) => call<{ joined: boolean }>('POST', `${t(code)}/join`, { location }),
  visit: (code: string) => call<VisitView>('GET', `${t(code)}/visit`),
  order: (code: string, lines: CartLineInput[], location: Position, key: string) => call<ClientOrder>('POST', `${t(code)}/orders`, { lines, location }, key),
  confirm: (code: string, orderId: string, accept: boolean) => call<ClientOrder>('POST', `${t(code)}/orders/${orderId}/confirm`, { accept }),
  request: (code: string, type: 'call_waiter' | 'bill', reason?: CallReason) => call('POST', `${t(code)}/requests`, { type, reason }),
  call: (code: string, reason?: CallReason) => call('POST', `${t(code)}/call`, { reason }),
  feedback: (rating: number, comment: string, code?: string) => call<{ id: string; googleReviewUrl: string | null }>('POST', '/feedback', { rating, comment: comment || undefined, qrToken: code }),
  loyaltyCard: () => call<LoyaltyCard>('GET', '/loyalty/card'),
  joinLoyalty: (phone: string, firstName?: string, code?: string) => call<LoyaltyCard>('POST', '/loyalty/card', { phone, firstName: firstName || undefined, qrToken: code }),
  forgetLoyalty: () => call('DELETE', '/loyalty/card'),
  history: () => call<LoyaltyHistory>('GET', '/loyalty/history'),
  plan: (date: string, time: string, people: number) => call<BookingPlan>('GET', `/reservations/plan?date=${date}&time=${encodeURIComponent(time)}&people=${people}`),
  reserve: (r: { name: string; phone: string; date: string; time: string; people: number; comment?: string; tableId?: string; website?: string }) =>
    call<{ id: string; status: string; message: string }>('POST', '/reservations', r),
  receipt: (token: string) => call<ReceiptView>('GET', `/receipts/${encodeURIComponent(token)}`),
  claimReceipt: (token: string, phone?: string, firstName?: string) =>
    call<ReceiptView>('POST', `/receipts/${encodeURIComponent(token)}/claim`, { phone: phone || undefined, firstName: firstName || undefined }),
};

// The page of a printed ticket (/r/<token>): what was ordered, how, the totals and the points.
export interface ReceiptView {
  cafe: { name: string; address: string; phone: string; website: string; thanks: string; openingHours: string };
  ticketNumber: string | null;
  at: string;
  service: { kind: 'table' | 'takeaway' | 'counter'; label: string; covers: number | null };
  pickupNumber: number | null;
  orderNumbers: number[];
  origin: string | null;
  channels: ('qr' | 'staff' | 'counter')[];
  cashier: string | null;
  waiters: string[];
  customer: string | null;
  items: { quantity: number; name: string; variant: string | null; extras: { name: string; priceMil: number }[]; baseMil: number; grossMil: number; discounts: { label: string; amountMil: number }[] }[];
  subtotalMil: number;
  ticketDiscounts: { label: string; amountMil: number }[];
  vat: { rate: number; vatMil: number }[];
  totalMil: number;
  payments: { method: string; amountMil: number; changeMil: number }[];
  loyalty:
    | { kind: 'member'; earned: number; redeemed: string[]; balance: number | null; next: { name: string; missing: number } | null }
    | { kind: 'claim'; points: number; until: string; deviceCard: string | null }
    | null;
  reviewUrl: string | null;
}

export const imageSrc = (url: string | undefined | null): string | null => (url ? url : null);
export const dt = (mil: number): string => `${(mil / 1000).toFixed(3).replace('.', ',')} DT`;
