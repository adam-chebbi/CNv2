import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import './db/connection.js';
import { runSeed } from './seed/index.js';
import { authRouter } from './routes/auth.js';
import { productCatalogRouter } from './routes/productCatalog.js';
import { stockRouter } from './routes/stock.js';
import { salesRouter } from './routes/sales.js';
import { internalConsumptionRouter } from './routes/internalConsumption.js';
import { expensesRouter } from './routes/expenses.js';
import { purchasesRouter } from './routes/purchases.js';
import { hrRouter } from './routes/hr.js';
import { notificationsRouter } from './routes/notifications.js';
import { activityLogRouter } from './routes/activityLog.js';
import { dashboardRouter } from './routes/dashboard.js';
import { cashVerificationsRouter } from './routes/cashVerifications.js';
import { revenueEntriesRouter } from './routes/revenueEntries.js';
import { showcaseSettingsRouter } from './routes/showcaseSettings.js';
import { listPublicProducts, openCors, publicRouter } from './routes/public.js';
import { settingsRouter, applyPersistedSettingsAtBoot } from './routes/settings.js';
import { rolesRouter } from './routes/roles.js';
import { bootstrapRbac } from './rbac/bootstrap.js';
import { vitrineOnly } from './middleware/vitrineOnly.js';
import { linkCustomersByPhone } from './lib/customerLink.js';
import { errorMiddleware } from './middleware/errors.js';
import { eventsRouter } from './lib/events.js';
import { posCatalogRouter } from './routes/posCatalog.js';
import { cashSessionsRouter } from './routes/cashSessions.js';
import { posSalesRouter } from './routes/posSales.js';
import { floorRouter } from './routes/floor.js';
import { contentSecurityPolicy, opsRouter, requestMetrics } from './lib/ops.js';
import { floorDesignRouter } from './routes/floorDesign.js';
import { splitsRouter } from './routes/splits.js';
import { insightsRouter } from './routes/insights.js';
import { prepRouter } from './routes/prep.js';
import { clientRouter } from './routes/client.js';
import { serviceDeskRouter } from './routes/serviceDesk.js';
import { rulesRouter } from './routes/rules.js';
import { setReceiptIdentityProvider } from '../src/data/receipts.js';
import { receiptIdentity } from './routes/posCatalog.js';

setReceiptIdentityProvider(receiptIdentity);
import { cancellationsRouter } from './routes/cancellations.js';
import { customerAccountRouter } from './routes/customerAccount.js';
import { customersRouter } from './routes/customers.js';
import { reservationsPublicRouter, reservationsRouter } from './routes/reservations.js';
import { teamRouter } from './routes/team.js';
import { timeclockKioskRouter } from './routes/timeclockKiosk.js';
import { alertsRouter } from './routes/alerts.js';
import { posReportsRouter } from './routes/posReports.js';
import { equipmentRouter } from './routes/equipment.js';
import { setupStatusRouter } from './routes/setupStatus.js';
import { recetteRouter } from './routes/recette.js';
import { printingRouter } from './routes/printing.js';
import { agentRouter } from './routes/agent.js';
import { displaysPublicRouter, displaysRouter } from './routes/displays.js';
import { offlineRouter } from './routes/offline.js';
import { creditRouter } from './routes/credit.js';
import { clientLoyaltyRouter } from './routes/clientLoyalty.js';
import { caisseExtrasRouter } from './routes/caisseExtras.js';
import { purgeOldIdempotencyKeys } from './lib/idempotency.js';
import { ensureCsrfCookie, csrfProtection } from './middleware/csrf.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Everything that must hold before the first request is served. Idempotent; also called by the
// automated tests on their throwaway database.
export const prepareDatabase = (): void => {
  runSeed();
  // Re-applies any setting the server itself enforces (currently maxShifts) from what was last
  // persisted in app_settings — without this, a limit raised via Paramètres would silently reset to
  // its hardcoded default on every server restart/redeploy.
  applyPersistedSettingsAtBoot();
  // Ensures the Super Admin/Compte Saisie roles exist and every user has a role (see
  // server/rbac/bootstrap.ts) before any request is served — requireAuth depends on every user
  // having a role_id.
  bootstrapRbac();
  linkCustomersByPhone();
  purgeOldIdempotencyKeys();
};

// Builds the Express application without listening — server/index.ts listens on PORT, the tests
// listen on an ephemeral port.
export const createApp = (): express.Express => {
  const app = express();
  // nginx sits in front of this process on the same host — trust its X-Forwarded-For so req.ip
  // reflects the real client IP (used for session/device logging) instead of nginx's own address.
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  // Security headers on every response (also set by nginx in production; harmless twice).
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=15552000');
    next();
  });
  app.use(contentSecurityPolicy);
  app.use(requestMetrics);
  app.use(express.json({ limit: '15mb' }));
  app.use(cookieParser());
  // Runs on every request (app shell + API) so the CSRF cookie is already set before the first
  // state-changing request — see server/middleware/csrf.ts.
  app.use(ensureCsrfCookie);
  // Print agents authenticate with their own token (no cookie): outside the CSRF guard.
  app.use('/api/agent', agentRouter);
  // Health probe and CSP reports: public, no session, no CSRF token (amélioration 10).
  app.use('/api', opsRouter);
  app.use('/api', csrfProtection);

  app.use('/api/auth', authRouter);
  app.use('/api/events', eventsRouter);
  // Pointage from the login page: no session (CIN + personal code, inside the café only). Mounted
  // above the routers that require a session on the bare '/api' prefix.
  app.use('/api/timeclock-kiosk', timeclockKioskRouter);
  // Must stay ABOVE every router that does `router.use(requireAuth)` on the bare '/api' prefix
  // (productCatalogRouter, expensesRouter, settingsRouter, rolesRouter…): those run for any
  // /api/* path before Express reaches later mounts, so a public route mounted after them would
  // answer 401 to the storefront.
  // Reached only through the public showcase site (server/middleware/vitrineOnly.ts).
  app.use(['/api/public', '/api/client', '/api/products'], vitrineOnly);
  app.use('/api/public', publicRouter);
  // Customer pages (QR code on the tables, loyalty, bookings): no staff session, same reason.
  app.use('/api/client', clientRouter);
  app.use('/api/client', displaysPublicRouter);
  app.use('/api/client', customerAccountRouter);
  app.use('/api/client', reservationsPublicRouter);
  app.use('/api/client', clientLoyaltyRouter);
  // Same catalog under the shorter, storefront-friendly URL (exact path only — no /api/products/:id).
  app.get('/api/products', openCors, listPublicProducts);
  app.use('/api', productCatalogRouter);
  app.use('/api/stock', stockRouter);
  app.use('/api/sales', salesRouter);
  app.use('/api/internal-consumption', internalConsumptionRouter);
  app.use('/api', expensesRouter);
  app.use('/api/purchases', purchasesRouter);
  app.use('/api/hr', hrRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/activity-log', activityLogRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/cash-verifications', cashVerificationsRouter);
  app.use('/api/revenue-entries', revenueEntriesRouter);
  app.use('/api/showcase-settings', showcaseSettingsRouter);
  app.use('/api', settingsRouter);
  app.use('/api', rolesRouter);

  // Point of sale (caisse, salle, commandes, préparation, clients).
  app.use('/api/pos', posCatalogRouter);
  app.use('/api/pos', cashSessionsRouter);
  app.use('/api/pos', posSalesRouter);
  app.use('/api/pos', floorRouter);
  app.use('/api/pos', floorDesignRouter);
  app.use('/api/pos', splitsRouter);
  app.use('/api/pos', insightsRouter);
  app.use('/api/pos', rulesRouter);
  app.use('/api/pos', prepRouter);
  app.use('/api/pos', serviceDeskRouter);
  app.use('/api/pos', cancellationsRouter);
  app.use('/api/pos', customersRouter);
  app.use('/api/pos', reservationsRouter);
  app.use('/api/pos', teamRouter);
  app.use('/api/pos', alertsRouter);
  app.use('/api/pos', posReportsRouter);
  app.use('/api/pos', equipmentRouter);
  app.use('/api/pos', setupStatusRouter);
  app.use('/api/pos', recetteRouter);
  app.use('/api/pos', printingRouter);
  app.use('/api/pos', displaysRouter);
  app.use('/api/pos', offlineRouter);
  app.use('/api/pos', creditRouter);
  app.use('/api/pos', caisseExtrasRouter);

  // An unknown API route is an error, not the app's HTML page.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { message: 'Ressource introuvable.' } });
  });
  app.use(errorMiddleware);

  const distDir = path.join(__dirname, '..', 'dist');
  // Hashed build assets never change: cache them for a year; the HTML shell is always revalidated
  // so a new version is picked up on the next load.
  app.use(
    express.static(distDir, {
      setHeaders: (res, file) => {
        res.setHeader('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    })
  );
  app.get(/.*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(distDir, 'index.html'));
  });
  return app;
};
