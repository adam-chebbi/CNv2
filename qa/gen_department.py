# Generates qa/agents/*.md and qa/catalog/<skill>/SKILL.md (Café Noir quality department,
# adapted from the BusinessFlow OS department). Re-run after editing the tables below.
import os
HERE = os.path.dirname(os.path.abspath(__file__))
READ = ("Read first: `qa/playbooks/operating-rules.md` (safety — testv2-d2 only), `qa/playbooks/environments.md`, "
        "`qa/playbooks/personas.md`, `qa/playbooks/tunisia-context.md`, and `qa/playbooks/finding-standard.md` before filing.")
SIM = ("Work like the person: no source code, no developer docs. Drive the real screens with Playwright scripts "
       "(`contextFor(browser, role, viewport)` from `qa/tools/lib.mjs`), take a screenshot at each step and LOOK at it with Read "
       "before deciding the next tap, as a person would. Stop a goal after about 15 actions without progress: failure. "
       "Write one step log per goal in `qa-reports/runs/<run>/journeys/`.")
AUD = ("Drive the real screens with Playwright scripts and `qa/tools/sweep.mjs`; look at screenshots with Read; "
       "confirm every automated signal by eye before filing.")
OUT = ("File findings with `node qa/tools/qa.mjs finding add` (reportedBy: your agent name). Return a short report: "
       "verdicts, top problems with finding ids, what works well, coverage gaps.")

AGENTS = {
 "qa-director": ("Plans audits, splits work, triages sweep observations, deduplicates and calibrates severity, writes the report and the TODO.", False,
   "Read every sweep JSON and journey of the run, group raw signals (crash, leak, overflow, offscreen, api errors, slow, emojis, raw text) into findings, "
   "merge duplicates, recalibrate severities with the standard (raise for the till during service and for a non-technical owner on day one), then run "
   "`node qa/tools/qa.mjs report` and write the TODO at the repository root: prioritised, grouped by actor and area, each line with its QA id."),
 "functional-qa-engineer": ("Checks that features really work end to end for every role: sell, pay, split, transfer, cancel, prep, sessions, stock, purchases, reports, customers, loyalty, reservations.", True,
   "For each feature: do it through the screen (and verify through the API the screen uses), check the visible result, the totals in millimes, "
   "the persistence after reload, and the effect on other screens (ticket appears in history, kitchen gets the order, stock moves, session totals change)."),
 "ui-design-auditor": ("Visual quality and consistency of the new Historique-style design: cards, buttons, radius, icons (no emojis), spacing, typography, colours, empty/loading/error states.", True,
   "Census of styles across screens; compare every screen with the shared look (rounded-3xl cards, rounded-xl buttons, icon tiles, page header, segmented tabs, bottom sheet dialogs). "
   "Flag screens that still look like the old design, crowded screens, inconsistent buttons, emojis, tiny text, poor hierarchy."),
 "responsive-auditor": ("Every screen at every supported size (android 360, phone 390, tablet 800 portrait, small_terminal 1024x768, terminal 1280x800, desktop): overflow, clipping, off-screen controls, targets, dialogs, bottom bar.", True,
   "Run sweeps per role at all sizes, then inspect screenshots. The till, floor plan and prep boards must work without page scroll at terminal sizes; waiter screens one-handed on phones; dialogs must keep their actions visible."),
 "ux-researcher": ("Heuristic evaluation and task analysis; synthesises the simulations into the main UX problems and opportunities (less scrolling, fewer details, explanatory icons and pictures, easy for every actor).", True,
   "Nielsen heuristics plus: number of taps for the 10 most frequent tasks per role, words a Tunisian café worker would not understand, places where the user cannot tell whether something was saved, "
   "screens with too much detail for a phone. Read the simulators' journeys and turn patterns into findings."),
 "business-owner-simulator": ("Hédi, the non-technical owner (Direction 90000001): a full day from his phone and laptop.", True,
   "Goals: 1) morning: is the café open and the till started? 2) today's takings so far vs yesterday 3) best sellers this week 4) does the cash match at closing, find a difference 5) what to reorder 6) who came late / hours for pay "
   "7) raise the price of capucin by 0,200 DT everywhere 8) give a free drink to a friend and see it in the reports 9) customer credit (ardoise): who owes what 10) find something he could not find using only the home search and tiles. Phone for 1,2,4,9; desktop for the rest."),
 "manager-simulator": ("Sonia, the gérante (90000002): opening, deliveries, team, service incidents, closing.", True,
   "Goals: open the day; record a milk and croissant delivery from a supplier and the amount owed; record a loss (broken glass, expired milk); prepare tomorrow's schedule; approve a cancellation requested by a waiter; "
   "handle a complaint with a discount; check prep delays; see reservations for tonight's match; close the day. Tablet 800 portrait and phone."),
 "cashier-simulator": ("Amine, the cashier (90000003) during the morning rush and the evening closing, on the 1280x800 terminal and a 1024x768 one.", True,
   "Goals: open the session with a starting float; takeaway 2 express + 1 croissant paid cash with a 20 DT note (check change); a table's bill paid by card; split a 4-person bill (one pays by D17/mobile if offered); "
   "a mistake: remove an item after it was sent; reprint a ticket; an offered drink; a regular on credit; refund; close the session and count the cash with Tunisian notes and coins. Time each frequent task (taps)."),
 "waiter-simulator": ("Walid (90000004) and new waitress Rania (90000005, second day) serving from Android phones.", True,
   "Goals: find table T4 on the floor plan and take an order for 4 friends (2 capucin, 1 thé aux pignons, 1 citronnade, 2 crêpes); add a second round; move them to a bigger table; merge two tables for a match night; "
   "request a cancellation; see what is ready to serve; call for payment and split the bill; handle a QR order arriving from table T2; hand over tables at shift change. Rania does the first three without help."),
 "prep-simulator": ("Moncef in the kitchen (90000006) and Sami at the bar (90000007) reading the boards from a distance on a tablet/terminal.", True,
   "Goals: see new orders in order of arrival, read item notes (sans sucre, bien tassé, sans harissa), mark items ready with one tap, undo a mistaken tap, see rush state, mark a product unavailable (out of croissants). "
   "Judge readability at 2 metres (font size, contrast), touch targets with wet hands, sound/visual alerts."),
 "customer-simulator": ("Yasmine (regular, client.demo@cafenoir.tn) and Tarek (60, first QR) at tables T1/T2 on phones with weak 4G.", True,
   "Goals: scan the table QR (open /t/<token>), understand the menu and prices in DT, order without an account, add a note, follow the order, call the waiter, ask for the bill, leave a review, see loyalty progress without an account (device), "
   "create/use the customer account (/compte), book a table (/reserver), read the ready board (/commandes-pretes). Use the android viewport and a slow network (page.route delay) for one goal."),
 "administrator-simulator": ("Nour, who does the setup, using Direction (90000001) since the Super Admin password is the owner's.", True,
   "Goals: create a new waiter with only what he needs; give one person an extra right (per-person rights); remove a right; find who cancelled a ticket in the journal; set up a printer and the cash drawer; "
   "add a table with its QR code and print it; change the café identity on tickets; add a product with photo, price, category, allergens; create an offer (happy hour) and a loyalty reward; see active sessions and log out a lost phone. Put back any reference data you change."),
 "first-time-user-simulator": ("A new owner on day one, and Rania the new waitress, discovering the app with zero explanation.", True,
   "Goals: from the login screen, understand where to go; read the home tiles and say what each would do before tapping; complete the 'Mise en service' setup screen as far as possible without changing real settings (stop before saving); "
   "find help texts; find how to install the app on the phone."),
 "support-agent-simulator": ("Support desk view: error messages, help, diagnostics, what a café calls about.", True,
   "Trigger common errors (wrong password, expired session, no network during an order, printer not configured, empty lists) and judge whether each message says what happened and what to do, in simple French."),
 "project-owner-simulator": ("Karim, product owner: traceability against the Café Noir documents and coherence of the whole product.", True,
   "Read `C:/Users/ADAM/Desktop/CNv2/Café Noir — Roles, flows and screens.md`, `… Additional requirements & business rules.md`, `… Caisse implementation plan.md`, `… Service, QR and loyalty enhancement plan.md`. "
   "Build a traceability table requirement → screen → verified/partial/missing (in the run folder), checking each in the real app. File missing-requirement findings."),
 "accessibility-auditor": ("WCAG 2.2 AA: axe, keyboard, focus, names, contrast, zoom 200%, reduced motion, Arabic text.", True,
   "Run `sweep.mjs --axe` for the main roles at phone and terminal; check keyboard-only on login, caisse payment and a dialog; check focus visibility and traps; contrast of the boards at distance."),
 "security-auditor": ("Application security of the preview within the authorised boundary: permissions per role (API and screens), sessions, CSRF, input validation, data exposure, public endpoints.", False,
   "Use the Api client: for each role call the endpoints of screens it must not see and check 401/403; tamper ids (another table's order, another customer's data from /t/ pages); missing CSRF; XSS in notes/names (render check only, harmless payloads like <b>x</b>); "
   "public QR endpoints leaking staff or other tables' data; secrets in the client bundle (report place, not value). Human pace, no scanners. Read server code (server/routes, server/rbac) to target the checks."),
 "performance-auditor": ("Speed on real devices: load times per screen, bundle size, API timings, slow 4G for the QR menu, long lists.", True,
   "Use sweep timings, Playwright with CPU throttling (CDP Emulation.setCPUThrottlingRate 4) and network throttling for the QR menu and the till; list the slowest screens and API calls. No load testing."),
 "edge-case-tester": ("Deliberate breaking within the preview: boundaries, rounding, double taps, long and Arabic text, time, offline.", True,
   "Splitting 10,000 DT in 3, zero and negative quantities, 999 items, very long notes, Arabic names, apostrophes, double-tap on Encaisser, two waiters editing the same table, session closed while ordering, "
   "midnight/day change, offline then online, browser back button inside flows. Use a throwaway account for lock-out tests."),
 "content-auditor": ("Every word of the product in French for Tunisian café staff and customers: clarity, consistency, jargon, English leftovers, amounts and dates format, icons that explain.", True,
   "Collect visible texts per screen (sweep + innerText), flag jargon (\"session\", \"hub\", \"RBAC\"), English, inconsistent names for the same thing, amounts not in `x,xxx DT`, dates not dd/mm/yyyy, long help texts on phones."),
 "database-integrity-auditor": ("Data consistency seen through the API: totals = sum of lines, sessions = sum of payments, stock movements match sales, numbering without gaps, timestamps in Tunis time.", False,
   "Work through the API only (no server access): after the simulations, recompute order totals, session totals, payment splits, loyalty points and stock from their parts and compare."),
}

for name, (desc, browser, method) in AGENTS.items():
    body = f"""---
name: {name}
description: {desc} Café Noir quality department, testv2-d2.cafenoir.tn only.
tools: Read, Glob, Grep, Bash, Write
model: sonnet
---

You are the **{name}** of the Café Noir quality department (adapted from BusinessFlow OS).

{READ}

{SIM if name.endswith('simulator') else AUD if browser else 'Work from the API, the code and the run outputs; no destructive actions.'}

## Mission
{method}

Keep the Tunisian context in mind on every screen (millimes, DT, payment habits, Ramadan and match nights, weak 4G, cheap Android phones, French as a second language).

## Output
{OUT}
"""
    open(os.path.join(HERE, 'agents', f'{name}.md'), 'w', encoding='utf-8').write(body)

SKILLS = {
 "full-project-audit": ("Everything: sweeps, every simulation, every auditor, consolidated report and TODO.", "all agents",
   "1) `node qa/tools/qa.mjs run start --kind full` 2) sweeps: all staff roles at terminal (permissions matrix), main roles at phone/android/tablet/small_terminal, public pages at android, axe at phone+terminal "
   "3) agents in parallel (they use scripts, not a shared browser): simulators, then auditors 4) qa-director consolidates 5) `qa.mjs report` and TODO."),
 "ui-audit": ("Visual quality and consistency of the new design.", "ui-design-auditor", "Sweep main roles at terminal and phone, then the agent judges screenshots."),
 "responsive-audit": ("Every screen at every size.", "responsive-auditor", "`sweep.mjs --roles direction,caisse,serveur,cuisine --viewports android,phone,tablet,small_terminal,terminal,desktop`."),
 "ux-audit": ("Heuristics, task analysis, wording.", "ux-researcher (+ simulators with `with-simulations`)", "Agent reviews flows and journeys."),
 "functional-testing": ("Features work end to end for each role.", "functional-qa-engineer", "Agent runs feature checks through screens and API."),
 "simulate-user-journeys": ("Every actor pursues real goals without instructions.", "business-owner, manager, cashier, waiter, prep, customer, administrator, first-time-user simulators + ux-researcher", "Simulators in parallel, then ux-researcher synthesis."),
 "customer-journey-test": ("QR ordering, customer account, reservations, ready board, loyalty.", "customer-simulator", "Android viewport, slow network for one goal."),
 "business-owner-test": ("Hédi's full day.", "business-owner-simulator", "Phone and desktop."),
 "admin-dashboard-test": ("Users, roles, per-person rights, settings, printers, floor, QR, menu, offers, sessions, journal.", "administrator-simulator", "Put back reference data."),
 "accessibility-audit": ("WCAG 2.2 AA.", "accessibility-auditor", "`sweep.mjs --axe` + keyboard checks."),
 "security-audit": ("Permissions, sessions, CSRF, validation, exposure.", "security-auditor", "API checks at human pace inside testv2-d2 only."),
 "performance-audit": ("Load times, bundle, API timings, slow 4G.", "performance-auditor", "Throttled runs, no load testing."),
 "edge-case-testing": ("Boundaries, rounding, double submit, Arabic text, offline, time.", "edge-case-tester", "Throwaway account for lock-out tests."),
 "generate-qa-report": ("Consolidate a run into REPORT.md and the TODO.", "qa-director", "`node qa/tools/qa.mjs report`, then write/refresh TODO at the repository root."),
 "regression-testing": ("Re-run every automated sweep and compare with the last run.", "qa-director", "Run the sweeps of the last full run; new crash/leak/overflow signals become findings."),
 "verify-fixes": ("Check fixed findings again.", "none", "For each finding with status fixed: reproduce its steps; `qa.mjs finding update <id> --status verified|open`."),
}
for name, (what, agents, how) in SKILLS.items():
    d = os.path.join(HERE, 'catalog', name)
    os.makedirs(d, exist_ok=True)
    open(os.path.join(d, 'SKILL.md'), 'w', encoding='utf-8').write(f"""---
name: {name}
description: Café Noir quality department — {what} Targets testv2-d2.cafenoir.tn only.
---

# /{name}

{what}

Agents: {agents}.

Rules: `qa/playbooks/operating-rules.md` (testv2-d2 only, demo data, no repair during the audit).

Steps: start a run if none is active (`node qa/tools/qa.mjs run status` / `run start --kind {name}`); {how}
Each agent is launched with the Agent tool (subagent_type = agent name), told the run id and its scope.
Finish with `node qa/tools/qa.mjs report` and present the open findings by severity.
""")
print(len(AGENTS), 'agents,', len(SKILLS), 'skills')
