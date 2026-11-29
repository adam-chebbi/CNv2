import { createHash } from 'node:crypto';
import type { Request } from 'express';

// Identity of a customer on the public pages: an optional signed-in customer account, resolved by
// the customer-account module (registered at boot). Customer sessions never grant access to any
// internal route — they live in a separate cookie read only by /api/client/*.

type CustomerResolver = (req: Request) => string | null;
let resolver: CustomerResolver = () => null;

export const setCustomerResolver = (fn: CustomerResolver): void => {
  resolver = fn;
};

export const currentCustomerId = (req: Request): string | null => resolver(req);

// A guest without an account who gave a phone number for loyalty (cookie of the loyalty module).
let loyaltyResolver: CustomerResolver = () => null;
export const setLoyaltyResolver = (fn: CustomerResolver): void => {
  loyaltyResolver = fn;
};
// Who earns the points of what this phone orders: the signed-in account, else the remembered phone.
export const guestCustomerId = (req: Request): string | null => resolver(req) ?? loyaltyResolver(req);

export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
