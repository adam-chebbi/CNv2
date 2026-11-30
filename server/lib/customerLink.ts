import { randomUUID } from 'node:crypto';
import { db } from '../db/connection.js';

// One customer record per person, keyed by phone number: the phone loyalty card, the ardoise and the
// bookings all point at the same row in `customers`. A phone-only customer (kind 'phone') has a
// placeholder email and never logs in; creating an account later with the same number upgrades it.

// Tunisian numbers: 8 digits (mobile 2x/4x/5x/9x, fixed 7x), with or without +216 / 00216.
export const normalizeTnPhone = (raw: string | null | undefined): string | null => {
  if (!raw) return null;
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00216')) d = d.slice(5);
  else if (d.startsWith('216') && d.length === 11) d = d.slice(3);
  return /^[2-9]\d{7}$/.test(d) ? d : null;
};

export const findCustomerByPhone = (phone: string): { id: string; first_name: string; last_name: string; kind: string } | undefined => {
  const rows = db.prepare("SELECT id, first_name, last_name, kind, phone FROM customers WHERE status = 'active' AND phone IS NOT NULL").all() as {
    id: string; first_name: string; last_name: string; kind: string; phone: string;
  }[];
  return rows.find((r) => normalizeTnPhone(r.phone) === phone);
};

/** The customer for this phone, created as a phone-only customer when there is none. Null for an invalid number. */
export const ensureCustomerForPhone = (rawPhone: string | null | undefined, fullName: string): string | null => {
  const phone = normalizeTnPhone(rawPhone);
  if (!phone) return null;
  const found = findCustomerByPhone(phone);
  if (found) return found.id;
  const [first, ...rest] = fullName.trim().split(/\s+/);
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO customers (id, first_name, last_name, email, phone, status, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', 'phone', ?, ?)`
  ).run(id, first || 'Client', rest.join(' '), `tel-${phone}@sans-compte.cafenoir.tn`, phone, now, now);
  return id;
};

/** Existing customer for this phone, never creates one (bookings link only when the phone matches). */
export const customerIdForPhone = (rawPhone: string | null | undefined): string | null => {
  const phone = normalizeTnPhone(rawPhone);
  return phone ? findCustomerByPhone(phone)?.id ?? null : null;
};

/** Links what was typed before the single record existed (ardoises, bookings). Idempotent. */
export const linkCustomersByPhone = (): void => {
  const accounts = db.prepare('SELECT id, name, phone FROM credit_accounts WHERE customer_id IS NULL AND phone IS NOT NULL').all() as { id: string; name: string; phone: string }[];
  accounts.forEach((a) => {
    const id = ensureCustomerForPhone(a.phone, a.name);
    if (id) db.prepare('UPDATE credit_accounts SET customer_id = ? WHERE id = ?').run(id, a.id);
  });
  const bookings = db.prepare('SELECT id, phone FROM reservations WHERE customer_id IS NULL AND phone IS NOT NULL').all() as { id: string; phone: string }[];
  bookings.forEach((b) => {
    const id = customerIdForPhone(b.phone);
    if (id) db.prepare('UPDATE reservations SET customer_id = ? WHERE id = ?').run(id, b.id);
  });
};
