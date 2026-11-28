#!/usr/bin/env node
// Café Noir quality department — command line (testv2-d2 only).
//   run start --kind <full|ui|functional|...>   run status   run end
//   superadmin                      first login of the Super Admin: sets a QA password (qa/.secrets.json)
//   finding add <draft.json>        validate + register (dedupe by key and by near-identical title)
//   finding list [--severity P1]    list the register
//   finding update QA-0003 --status fixed|wontfix|duplicate|open [--note ..]
//   report                          qa-reports/REPORT.md + TODO (root of the repository)
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Api, QA_DIR, REPORTS, ROOT, currentRun, runDir, writeJson } from './lib.mjs';

const [cmd, sub, ...rest] = process.argv.slice(2);
const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(`--${k}`); return i < 0 ? undefined : argv[i + 1]; };
const FIND = join(REPORTS, 'findings');
mkdirSync(FIND, { recursive: true });

const CATEGORIES = ['functional', 'ui', 'responsive', 'ux', 'accessibility', 'security', 'performance', 'edge-case', 'data-integrity', 'content', 'business-rule', 'culture'];
const TYPES = ['bug', 'missing-requirement', 'improvement'];
const SEVERITIES = ['P0', 'P1', 'P2', 'P3', 'P4'];
const ROLES = ['superadmin', 'direction', 'gerant', 'caisse', 'serveur', 'cuisine', 'bar', 'client', 'anonymous', 'all'];

const all = () => readdirSync(FIND).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(FIND, f), 'utf8')));
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 3);
const similar = (a, b) => { const A = new Set(norm(a)), B = new Set(norm(b)); const inter = [...A].filter((w) => B.has(w)).length; return inter / Math.max(1, Math.min(A.size, B.size)); };

function add(path) {
  const d = JSON.parse(readFileSync(path, 'utf8'));
  const drafts = Array.isArray(d) ? d : [d];
  for (const f of drafts) {
    const errs = [];
    for (const k of ['title', 'type', 'category', 'severity', 'area', 'description', 'expected', 'actual', 'steps', 'recommendation', 'reportedBy']) if (f[k] === undefined || f[k] === '') errs.push(`missing ${k}`);
    if (f.type && !TYPES.includes(f.type)) errs.push(`type ${f.type}`);
    if (f.category && !CATEGORIES.includes(f.category)) errs.push(`category ${f.category}`);
    if (f.severity && !SEVERITIES.includes(f.severity)) errs.push(`severity ${f.severity}`);
    if (f.area && (!f.area.screen || !Array.isArray(f.area.roles) || f.area.roles.some((r) => !ROLES.includes(r)))) errs.push('area {screen, roles[], viewports[]}');
    if (JSON.stringify(f).match(/password["']?\s*[:=]\s*["'][^"']{6,}|cfat_|BEGIN [A-Z ]*PRIVATE KEY/i) && !JSON.stringify(f).includes('demo1234')) errs.push('looks like it contains a secret');
    if (errs.length) { console.log(`REFUSED "${f.title}": ${errs.join(', ')}`); continue; }
    const existing = all();
    const dup = existing.find((e) => (f.key && e.key === f.key) || (e.area.screen === f.area.screen && similar(e.title, f.title) >= 0.7));
    if (dup) {
      dup.seenBy = [...new Set([...(dup.seenBy ?? [dup.reportedBy]), f.reportedBy])];
      dup.area.roles = [...new Set([...dup.area.roles, ...f.area.roles])];
      dup.area.viewports = [...new Set([...(dup.area.viewports ?? []), ...(f.area.viewports ?? [])])];
      if (SEVERITIES.indexOf(f.severity) < SEVERITIES.indexOf(dup.severity)) dup.severity = f.severity;
      writeJson(join(FIND, `${dup.id}.json`), dup);
      console.log(`MERGED into ${dup.id}: ${dup.title}`);
      continue;
    }
    const n = existing.reduce((m, e) => Math.max(m, Number(e.id.slice(3))), 0) + 1;
    const id = `QA-${String(n).padStart(4, '0')}`;
    writeJson(join(FIND, `${id}.json`), { id, status: 'open', run: currentRun(), createdAt: new Date().toISOString(), ...f });
    console.log(`${id} ${f.severity} ${f.title}`);
  }
}

const sevOrder = (a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.id.localeCompare(b.id);

function report() {
  const list = all().filter((f) => f.status !== 'duplicate').sort(sevOrder);
  const open = list.filter((f) => f.status === 'open');
  const by = (k) => open.reduce((m, f) => ((m[k(f)] = (m[k(f)] ?? 0) + 1), m), {});
  const lines = [`# Rapport qualité — Café Noir (testv2-d2.cafenoir.tn)`, '', `Run: ${currentRun()} — ${new Date().toISOString().slice(0, 16)} — ${open.length} constats ouverts`, '',
    `Par gravité: ${Object.entries(by((f) => f.severity)).sort().map(([k, v]) => `${k} ${v}`).join(', ')}`,
    `Par catégorie: ${Object.entries(by((f) => f.category)).map(([k, v]) => `${k} ${v}`).join(', ')}`, ''];
  for (const f of list) {
    lines.push(`## ${f.id} [${f.severity}] ${f.title}`, `- ${f.type} / ${f.category} — écran: ${f.area.screen} — rôles: ${f.area.roles.join(', ')}${f.area.viewports?.length ? ` — tailles: ${f.area.viewports.join(', ')}` : ''} — statut: ${f.status}`,
      `- Constat: ${f.description}`, `- Attendu: ${f.expected}`, `- Obtenu: ${f.actual}`, `- Étapes: ${f.steps.join(' → ')}`, `- Recommandation: ${f.recommendation}${f.effort ? ` (effort ${f.effort})` : ''}`,
      `- Signalé par: ${[...new Set([f.reportedBy, ...(f.seenBy ?? [])])].join(', ')}${f.evidence?.length ? ` — preuves: ${f.evidence.map((e) => e.path ?? e.ref ?? e.text).join('; ')}` : ''}`, '');
  }
  writeFileSync(join(REPORTS, 'REPORT.md'), lines.join('\n'));
  console.log(`REPORT.md: ${list.length} findings`);
}

const runs = join(REPORTS, 'runs');
if (cmd === 'run' && sub === 'start') {
  const id = `${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}-${opt('kind') ?? 'full'}`;
  runDir(id);
  writeFileSync(join(REPORTS, 'CURRENT_RUN'), id);
  console.log(id);
} else if (cmd === 'run' && sub === 'status') {
  const id = currentRun();
  console.log(id ?? 'no run', id && existsSync(join(runs, id)) ? readdirSync(join(runs, id)).join(' ') : '');
} else if (cmd === 'run' && sub === 'end') {
  report();
} else if (cmd === 'superadmin') {
  const f = join(QA_DIR, '.secrets.json');
  const secrets = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  const temp = opt('temp');
  if (!temp) { console.log('usage: qa.mjs superadmin --temp <temporary password>'); process.exit(1); }
  const api = new Api();
  await api.get('/api/auth/me');
  const r = await api.post('/api/auth/login', { identifier: '12345678', password: temp });
  console.log('login', r.status, r.body?.user?.mustChangePassword ? '(must change password)' : '');
  if (r.status !== 200) process.exit(1);
  const next = `Qa-${randomBytes(9).toString('base64url')}`;
  const c = await api.post('/api/auth/change-password', { currentPassword: temp, newPassword: next });
  console.log('change-password', c.status, typeof c.body === 'object' ? JSON.stringify(c.body).slice(0, 160) : '');
  if (c.status < 300) { secrets.superadmin = next; writeFileSync(f, JSON.stringify(secrets, null, 2)); console.log('saved in qa/.secrets.json'); }
} else if (cmd === 'finding' && sub === 'add') {
  add(rest[0]);
} else if (cmd === 'finding' && sub === 'list') {
  for (const f of all().filter((f) => !opt('severity') || f.severity === opt('severity')).sort(sevOrder)) console.log(`${f.id} ${f.severity} ${f.status.padEnd(7)} ${f.category.padEnd(14)} ${f.area.screen.slice(0, 28).padEnd(28)} ${f.title}`);
} else if (cmd === 'finding' && sub === 'update') {
  const p = join(FIND, `${rest[0]}.json`);
  const f = JSON.parse(readFileSync(p, 'utf8'));
  if (opt('status')) f.status = opt('status');
  if (opt('note')) f.notes = [...(f.notes ?? []), opt('note')];
  writeJson(p, f);
  console.log(f.id, f.status);
} else if (cmd === 'report') {
  report();
} else {
  console.log(readFileSync(new URL(import.meta.url)).toString().split('\n').slice(1, 9).join('\n'));
}
