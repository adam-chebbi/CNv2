// Shared harness of the Café Noir quality department.
// Every browser and API call is restricted to the new-design preview (testv2-d2.cafenoir.tn):
// production, testv2, Historique and every other host are refused.
import { chromium } from 'playwright';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASE = 'https://testv2-d2.cafenoir.tn';
const HOST = new URL(BASE).host;
export const QA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = resolve(QA_DIR, '..');
export const REPORTS = join(ROOT, 'qa-reports');

/** Hosts a page may load from: the preview itself and the font/CDN hosts the app uses. Nothing else. */
const ALLOWED_HOSTS = [HOST, 'fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'unpkg.com'];
export function assertPreview(url) {
  const u = new URL(url, BASE);
  if (u.host !== HOST) throw new Error(`Refused: ${u.host} is outside the audit boundary (only ${HOST}).`);
  return u.href;
}

// Demo accounts of the preview database (copy of testv2). The Super Admin password lives in
// qa/.secrets.json (untracked), written by `qa.mjs superadmin`.
export const ACCOUNTS = {
  direction: { id: '90000001', password: 'demo1234', label: 'Direction (propriétaire)' },
  gerant: { id: '90000002', password: 'demo1234', label: 'Gérant' },
  caisse: { id: '90000003', password: 'demo1234', label: 'Caissier' },
  serveur: { id: '90000004', password: 'demo1234', label: 'Serveur 1' },
  serveur2: { id: '90000005', password: 'demo1234', label: 'Serveur 2' },
  cuisine: { id: '90000006', password: 'demo1234', label: 'Cuisine' },
  bar: { id: '90000007', password: 'demo1234', label: 'Bar' },
};
export function account(role) {
  if (role === 'superadmin') {
    const f = join(QA_DIR, '.secrets.json');
    if (!existsSync(f)) throw new Error('Run `node qa/tools/qa.mjs superadmin` first.');
    return { id: '12345678', password: JSON.parse(readFileSync(f, 'utf8')).superadmin, label: 'Super Admin' };
  }
  const a = ACCOUNTS[role];
  if (!a) throw new Error(`Unknown role ${role}`);
  return a;
}
export const CUSTOMER = { email: 'client.demo@cafenoir.tn', password: 'demo1234' };
export const TABLE_QR = { T1: 'Kmj3Qax5ozJzpRpw', T2: 'EQ-wFEezbTwX3afB', T3: 'IQcF7qHjvldWAKqk', T4: 'dXa5JXN7TdMZtY83', T5: 'ff4lSsRnRnJjNQB0' };

// Devices people really use in Tunisian cafés.
export const VIEWPORTS = {
  phone: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, // waiter / customer phone
  android: { width: 360, height: 760, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, // common cheap Android
  tablet: { width: 800, height: 1280, isMobile: true, hasTouch: true, deviceScaleFactor: 1.5 }, // Android tablet portrait
  terminal: { width: 1280, height: 800, isMobile: false, hasTouch: true, deviceScaleFactor: 1 }, // caisse terminal / tablet landscape
  small_terminal: { width: 1024, height: 768, isMobile: false, hasTouch: true, deviceScaleFactor: 1 },
  desktop: { width: 1440, height: 900, isMobile: false, hasTouch: false, deviceScaleFactor: 1 }, // owner's laptop
};

// ---------------------------------------------------------------------------------------------
// HTTP API client (cookie jar + CSRF), for simulations that do not need the screen.
export class Api {
  constructor() { this.cookies = new Map(); }
  cookieHeader() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '); }
  store(res) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      this.cookies.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
    }
  }
  async req(method, path, body, extra = {}) {
    const url = assertPreview(path);
    if (!this.cookies.has('csrf_token') && method !== 'GET') await this.req('GET', '/api/auth/me').catch(() => {});
    const t0 = Date.now();
    const res = await fetch(url, {
      method,
      redirect: 'manual',
      headers: { 'content-type': 'application/json', cookie: this.cookieHeader(), 'x-csrf-token': this.cookies.get('csrf_token') ?? '', 'user-agent': 'CafeNoir-QA/1.0', ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    this.store(res);
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, ms: Date.now() - t0, body: json };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b ?? {}); }
  put(p, b) { return this.req('PUT', p, b ?? {}); }
  patch(p, b) { return this.req('PATCH', p, b ?? {}); }
  del(p) { return this.req('DELETE', p); }
  async login(role) {
    const a = account(role);
    await this.get('/api/auth/me');
    const r = await this.post('/api/auth/login', { identifier: a.id, password: a.password });
    if (r.status !== 200) throw new Error(`login ${role} -> ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
    return r.body.user;
  }
}

// ---------------------------------------------------------------------------------------------
// Browser
export async function launch(opts = {}) {
  return chromium.launch({ headless: opts.headed ? false : true });
}

/** A browser context for one role at one size, signed in (session cookie reused between runs). */
export async function contextFor(browser, role, viewportName = 'terminal', opts = {}) {
  const vp = VIEWPORTS[viewportName];
  const authDir = join(REPORTS, '.auth');
  mkdirSync(authDir, { recursive: true });
  const statePath = join(authDir, `${role}.json`);
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    isMobile: vp.isMobile, hasTouch: vp.hasTouch, deviceScaleFactor: vp.deviceScaleFactor,
    locale: opts.locale ?? 'fr-TN', timezoneId: 'Africa/Tunis',
    storageState: role && role !== 'anonymous' && existsSync(statePath) ? statePath : undefined,
    serviceWorkers: 'block',
  });
  await ctx.route('**/*', (route) => {
    const h = new URL(route.request().url()).host;
    return ALLOWED_HOSTS.includes(h) ? route.continue() : route.abort();
  });
  if (role && role !== 'anonymous') {
    const p = await ctx.newPage();
    const me = await p.request.get(`${BASE}/api/auth/me`);
    if (me.status() !== 200) {
      const a = account(role);
      const csrf = (await ctx.cookies()).find((c) => c.name === 'csrf_token')?.value;
      const r = await p.request.post(`${BASE}/api/auth/login`, { data: { identifier: a.id, password: a.password }, headers: { 'x-csrf-token': csrf ?? '' } });
      if (r.status() !== 200) throw new Error(`login ${role} -> ${r.status()} ${(await r.text()).slice(0, 200)}`);
      await ctx.storageState({ path: statePath });
    }
    await p.close();
  }
  return ctx;
}

/** Collects console errors, page crashes and failed requests of a page. */
export function observe(page) {
  const log = { console: [], pageErrors: [], failed: [], api: [] };
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') log.console.push(`${m.type()}: ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => log.pageErrors.push(String(e).slice(0, 400)));
  page.on('requestfailed', (r) => { const u = r.url(); if (u.startsWith(BASE)) log.failed.push(`${r.failure()?.errorText} ${u.replace(BASE, '')}`); });
  page.on('response', (r) => { const u = r.url(); if (u.startsWith(`${BASE}/api/`) && r.status() >= 400) log.api.push(`${r.status()} ${r.request().method()} ${u.replace(BASE, '')}`); });
  return log;
}

/** Layout checks a person would notice: sideways scroll, controls cut off, tiny targets, emojis, raw errors. */
export async function layoutChecks(page, { touch = true } = {}) {
  return page.evaluate((touch) => {
    const out = { overflowX: 0, offscreen: [], smallTargets: [], clipped: [], emojis: [], englishOrRaw: [], textLen: 0 };
    const de = document.documentElement;
    out.overflowX = Math.max(0, de.scrollWidth - window.innerWidth);
    const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const name = (el) => (el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 50);
    for (const el of document.querySelectorAll('button, a[href], [role="button"], input, select, textarea')) {
      if (!vis(el)) continue;
      const r = el.getBoundingClientRect();
      // only things inside a scroll container can be legitimately off-screen; flag elements beyond the right edge of a non-scrolling ancestor
      if (r.left >= window.innerWidth - 2 || r.right > window.innerWidth + 4) {
        let p = el.parentElement, scrolls = false;
        while (p) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth) { scrolls = true; break; } p = p.parentElement; }
        if (!scrolls) out.offscreen.push(name(el));
      }
      if (touch && el.type !== 'checkbox' && el.type !== 'radio' && (r.width < 40 || r.height < 40) && el.tagName !== 'A') out.smallTargets.push(`${name(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    for (const el of document.querySelectorAll('h1,h2,h3,p,span,td,th,label,button')) {
      if (!vis(el) || el.children.length) continue;
      const s = getComputedStyle(el);
      if (el.scrollWidth > el.clientWidth + 2 && s.textOverflow !== 'ellipsis' && /(hidden|clip)/.test(s.overflow + s.overflowX)) out.clipped.push(el.innerText.trim().slice(0, 50));
    }
    const text = document.body.innerText;
    out.textLen = text.length;
    out.emojis = [...new Set(text.match(/\p{Extended_Pictographic}/gu) ?? [])].slice(0, 10);
    out.englishOrRaw = [...new Set(text.match(/\b(undefined|null|NaN|Invalid Date|\[object Object\]|Error:|TypeError|Loading\.\.\.|Submit|Cancel|Save|Delete|Something went wrong)\b/g) ?? [])];
    out.smallTargets = [...new Set(out.smallTargets)].slice(0, 15);
    out.offscreen = [...new Set(out.offscreen)].slice(0, 15);
    out.clipped = [...new Set(out.clipped)].slice(0, 15);
    return out;
  }, touch);
}

export async function settle(page, ms = 600) {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

export function runDir(runId) {
  const d = join(REPORTS, 'runs', runId);
  mkdirSync(join(d, 'screens'), { recursive: true });
  mkdirSync(join(d, 'findings'), { recursive: true });
  mkdirSync(join(d, 'journeys'), { recursive: true });
  return d;
}
export function currentRun() {
  const f = join(REPORTS, 'CURRENT_RUN');
  return existsSync(f) ? readFileSync(f, 'utf8').trim() : null;
}
export function writeJson(p, data) { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(data, null, 2)); }
