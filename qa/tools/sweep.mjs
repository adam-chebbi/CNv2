// Automated sweep: every screen, for each role and size, on testv2-d2 only.
// node qa/tools/sweep.mjs --roles direction,caisse --viewports phone,terminal [--axe] [--screens pos_register,stock_overview] [--public]
import AxeBuilder from '@axe-core/playwright';
import { join } from 'node:path';
import { BASE, contextFor, currentRun, launch, layoutChecks, observe, runDir, settle, writeJson } from './lib.mjs';
import { PUBLIC_PAGES, SCREENS, slug, url } from './screens.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const flag = (k) => process.argv.includes(`--${k}`);
const roles = arg('roles', 'direction').split(',');
const viewports = arg('viewports', 'terminal').split(',');
const only = arg('screens', '') ? arg('screens').split(',') : null;
const run = currentRun() ?? 'adhoc';
const dir = runDir(run);
const out = [];

const browser = await launch();
for (const role of roles) {
  for (const vpName of viewports) {
    const ctx = await contextFor(browser, role, vpName);
    const page = await ctx.newPage();
    const me = role === 'anonymous' ? null : await (await page.request.get(`${BASE}/api/auth/me`)).json();
    const perms = new Set(me?.user?.permissions ?? []);
    const superAdmin = !!me?.user?.isSuperAdmin;
    const list = flag('public') ? PUBLIC_PAGES.map((p) => ({ ...p, public: true })) : SCREENS.filter((s) => !only || only.includes(s.sub || s.tab));
    for (const s of list) {
      const target = s.public ? s.path : url(s);
      const expected = s.public || superAdmin || s.any.length === 0 || s.any.some((p) => perms.has(p));
      const log = observe(page);
      const t0 = Date.now();
      let navError = null;
      try { await page.goto(BASE + target, { waitUntil: 'domcontentloaded', timeout: 30000 }); } catch (e) { navError = String(e).slice(0, 200); }
      await settle(page, 900);
      const ms = Date.now() - t0;
      const finalUrl = page.url().replace(BASE, '');
      const title = await page.locator('header p.font-extrabold, h1').first().innerText({ timeout: 1500 }).catch(() => '');
      const bodyText = (await page.locator('body').innerText().catch(() => '')).slice(0, 4000);
      const denied = /accès refusé|pas (l’|l')?autoris|non autoris|permission|interdit/i.test(bodyText) && bodyText.length < 1500;
      const crashed = /erreur inattendue|something went wrong|une erreur est survenue|ErrorBoundary/i.test(bodyText) || log.pageErrors.length > 0;
      const landedElsewhere = !s.public && !finalUrl.includes(`tab=${s.tab}`);
      const layout = await layoutChecks(page, { touch: vpName !== 'desktop' }).catch((e) => ({ error: String(e) }));
      let axe = null;
      if (flag('axe') && expected) {
        try {
          const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
          axe = r.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, help: v.help, sample: v.nodes[0]?.target?.join(' ') }));
        } catch (e) { axe = [{ id: 'axe-failed', help: String(e).slice(0, 120) }]; }
      }
      const shot = `screens/${role}-${vpName}-${s.public ? s.label.replace(/[^a-z0-9]+/gi, '_') : slug(s)}.png`;
      if (expected || !denied) await page.screenshot({ path: join(dir, shot), fullPage: false }).catch(() => {});
      const rec = { role, viewport: vpName, screen: s.label, url: target, finalUrl, title, expected, denied, landedElsewhere, crashed, navError, ms, layout, axe, ...log, screenshot: shot };
      // a screen shown with content to a role without its permission is a potential leak
      rec.leak = !expected && !denied && !landedElsewhere && bodyText.length > 400;
      out.push(rec);
      page.removeAllListeners('console'); page.removeAllListeners('pageerror'); page.removeAllListeners('requestfailed'); page.removeAllListeners('response');
      const flags = [crashed && 'CRASH', rec.leak && 'LEAK?', layout.overflowX > 0 && `overflowX=${layout.overflowX}`, log.api.length && `api:${log.api.length}`, layout.offscreen?.length && `offscreen:${layout.offscreen.length}`, ms > 4000 && `slow ${ms}ms`].filter(Boolean);
      console.log(`${role.padEnd(10)} ${vpName.padEnd(14)} ${(s.label).padEnd(28)} ${expected ? (denied ? 'DENIED-BUT-EXPECTED' : 'ok') : denied || landedElsewhere ? 'refused' : 'shown'} ${flags.join(' ')}`);
    }
    await ctx.close();
  }
}
await browser.close();
const file = join(dir, `sweep-${roles.join('_')}-${viewports.join('_')}${flag('public') ? '-public' : ''}.json`);
writeJson(file, out);
console.log(`\n${out.length} observations -> ${file}`);
