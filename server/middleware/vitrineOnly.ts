import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

// The customer API (menu, QR table, loyalty, bookings) and the public catalogue are reached only
// through the public showcase site: its nginx forwards /api/* here with a shared secret header.
// Called on the system's own address, they answer 404, as if they did not exist. Unset key
// (development, tests): open, as before.

const HEADER = 'x-vitrine-key';
// The café's own screens (ready board, customer display) run on the system address, and so do the
// product pictures the register and the waiter screens show (the same ones as the public menu).
const STAFF_SCREEN = /^\/(ready-board|display\/[^/]+|images\/[^/]+)$/;

const same = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export const vitrineOnly = (req: Request, res: Response, next: NextFunction): void => {
  const key = process.env.VITRINE_PROXY_KEY;
  if (!key) return next();
  if (req.baseUrl === '/api/client' && STAFF_SCREEN.test(req.path)) return next();
  if (req.baseUrl === '/api/products' && req.path !== '/') return next();
  const given = req.get(HEADER);
  if (given && same(given, key)) return next();
  res.status(404).json({ error: { message: 'Not found' } });
};
