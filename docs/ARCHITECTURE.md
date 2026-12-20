# Architecture

**Ekagra Patta** uses a zero-dependency modular vanilla HTML/CSS/JS source tree compiled by a standard-library Python 3 script ([`build.py`](../build.py)) into both a 100% offline single-file HTML bundle (`dist/epv<tag>.html`) and a Firebase-ready Progressive Web App bundle (`dist/pwa/`).

---

## 1. Build pipeline & concatenation order

`build.py` reads [`src/index.template.html`](../src/index.template.html), collects `src/css/*.css` and `src/js/*.js` in deterministic lexicographical order, and resolves `{{PWA_HEAD}}`, `{{CSS}}`, and `{{JS}}` to emit `dist/epv<tag>.html` (with an inline SVG favicon) plus `dist/pwa/` (`index.html`, `manifest.webmanifest`, content-hashed `sw.js`, and `icons/*`).

```mermaid
flowchart LR
  tpl["src/index.template.html"]
  css["src/css/01..08-*.css"]
  js["src/js/01..15-*.js"]
  bld["build.py (Python 3 stdlib)"]
  pwa["src/pwa/ (manifest, sw, icons)"]
  out["dist/epv<tag>.html + dist/pwa/"]
  qa["build.py QA + tests/qa_full.py + tests/behavioral.mjs"]

  tpl --> bld
  css --> bld
  js --> bld
  pwa --> bld
  bld --> out
  out --> qa
```

All JS modules share one outer script scope in the compiled bundle (with pre-paint theme detection running in a separate earlier `<script>` block inside `<head>`). Numeric filename prefixes (`01-`..`15-`) strictly control initialization order; declarations in lower-numbered files must be available before higher-numbered files execute.

---

## 2. Source layout

```text
build.py                     # Dual-target single-file + PWA assembler & CLEER QA runner (--check)
firebase.json                # Firebase Hosting config (serves dist/pwa with strict SW/icon cache rules)
.firebaserc                  # Default Firebase project alias (ekagrapatta)
src/
├── index.template.html      # HTML shell, {{PWA_HEAD}}, pre-paint theme script, views, drawer, modals
├── pwa/                     # Static PWA assets (manifest.webmanifest, sw.template.js, Bindu Slate icons/*)
├── css/                     # Ordered stylesheets (8 files)
│   ├── 01-tokens.css        # Light/dark color tokens, radii, typography, semantic palettes
│   ├── 02-base.css          # [hidden], grayscale filter, box-sizing, base controls
│   ├── 03-layout.css        # Sticky topbar, container, workspace grid
│   ├── 04-focus.css         # Goal/track strip, session stage, floor/guardrails, logs
│   ├── 05-modals.css        # Footer action cluster, modal dialogs, Goal Manager, toast
│   ├── 06-notes.css         # Slide-over Dual Notes drawer
│   ├── 07-insights.css      # View switcher, KPIs, heatmaps, charts, quality, correlations
│   └── 08-responsive.css    # Coarse-pointer targets, iOS 16px guard, 680px/420px/959px breakpoints
└── js/                      # Ordered vanilla JS modules (15 files)
    ├── 01-constants.js      # APP_VERSION, SCHEMA_VERSION, schema caps, storage keys, presets, weekdays, starter goals
    ├── 02-utils.js          # DOM helpers (el, svgEl, byId), lsGet/lsSet/lsDel, date/duration/download helpers
    ├── 03-schema.js         # Default state, sanitization, weekday floor resolution, goal/domain/note lookups
    ├── 04-analytics.js      # buildLedgerDays, computePercentile, computeInsights (recap, band, rhythm, quality, drift)
    ├── 05-storage.js        # IndexedDB v1 + Web Locks + lean WAL + BroadcastChannel sync/timer-probe + unified read-only gate
    ├── 06-timer.js          # Runtime state, timer/recovery sprint engine, non-hijack live restore, midnight rollover guard
    ├── 07-render-focus.js   # Clock ticks, stage chrome, Focus Mode, Goal Strip, floor/stats, guardrails, session log
    ├── 08-render-modals.js  # Goal/Track & Domain Manager, Settings & Guide, Manual Quick-Log, and Rest Menu modal renderers
    ├── 09-render-notes.js   # Dual Notes drawer target resolution, read-only guard, status, search, textarea sync
    ├── 10-render-insights.js# Insights Day Inspector, shared SVG axis helpers, charts, KPIs, Focus Quality, Correlations, Radar
    ├── 11-render-shell.js   # Theme surface, workspace view switcher, toggle helpers, declarative dual-voice sync, renderAll()
    ├── 12-actions.js        # Modal lifecycle, goal/note/floor/log actions, CSV/JSON/Markdown exports, backup import
    ├── 13-platform.js       # Browser platform services: Screen Wake Lock, Web Audio chime, launch params, Trusted Types SW & PWA
    ├── 14-events.js         # Domain-scoped delegated event binders (wireInsightsEvents..wireGlobalLifecycleEvents -> wireEvents)
    └── 15-bootstrap.js      # wires events, initial render, launch params, PWA init, calendar guard, async hydrate()
tests/
├── behavioral.mjs           # Zero-dependency Node 18+ VM behavioral tests (26 suites)
└── qa_full.py               # Zero-dependency full QA suite (invoked by build.py --check)
```

---

## 3. UI surfaces & modal contracts

Top-level views inside `<main>`:
- **`#main-view-focus`:** Goal/Track focus strip (`#goal-strip-section`), unified Focus/Active Rest session stage (`#session-stage`), collapsible unified right panel (`#readiness-panel` combining Posture Mode, Environment Checklist, Daytime Energy / Sleep Guard, and `Re-center` / `Urge / Slip`), floor/weekday templates, and session log.
- **`#main-view-insights`:** Period synthesis (`#ins-synthesis`), KPI cards with pure-SVG micro-visuals, 30/90-day Heatmap + Day Inspector & Recent Reflections, 14-day Baseline (`p25`–`p75`), Focus Rhythm (`By Hour` | `Mon–Sun`), Focus Quality Breakdown, Habit Correlations, and Domain Staleness Radar.

Modal / drawer dialogs (`MODAL_IDS` in `src/js/12-actions.js` — checked for exact symmetry against `role="dialog"` elements by `tests/qa_full.py`):
- `#notes-drawer` (Dual Scratchpad & Domain Note slide-over)
- `#goal-manager-modal` (Goals/Tracks & Domains CRUD)
- `#manual-log-modal` (Manual focus block logging with rating)
- `#paste-backup-modal` (Paste JSON backup restore)
- `#recovery-modal` (Non-destructive 10m/15m gentle re-center / urge-slip recovery sprint)
- `#rest-menu-modal` (Focus-only floating screen-free Rest Menu preview & quick pre-pick)
- `#settings-modal` (Preferences: Calm/Direct voice toggle, Workspace Panel & Modules configurator, editable daily checklist & backup shortcuts + built-in Guide tab)

All charts and micro-visuals are rendered as pure inline SVG created safely via `svgEl()` (no charting library and no HTML string injection).

---

## 4. Runtime & static QA invariants

`python3 build.py --check` enforces all of the following on the assembled `dist/epv<tag>.html`:
- **Single-file structure:** Exactly 1 `<style>` block and 2 `<script>` blocks (pre-paint theme hint + app code), balanced HTML tags, no duplicate DOM IDs, and no nested interactive elements.
- **No external runtime surface:** Only `http://www.w3.org/2000/svg` is allowed as a URL; zero inline `on*=` handlers and zero inline `style=` attributes.
- **Safe DOM, Trusted Types & JS hygiene:** Zero `.innerHTML`, `.outerHTML`, `insertAdjacentHTML`, `eval()`, `new Function()`, `document.write()`, `importScripts()`, `setTimeout(string)`, or `setInterval(string)`; Firebase Hosting sets `Cross-Origin-Opener-Policy: same-origin` and enforces build-time SHA-256 script/style CSP hashes (zero `'unsafe-inline'`) plus `require-trusted-types-for 'script'; trusted-types ekagrapatta-sw` with `getSwScriptUrl()` guarding `serviceWorker.register()` (note: if any optional Firebase JS SDK is ever added later, its policy name must also be allowlisted in `trusted-types`); balanced JS delimiters outside strings/comments/regexes/templates across both the compiled bundle and `tests/behavioral.mjs`.
- **Zero legacy shims & dead code:** Forbids legacy identifiers (`autoStartRest`, `soundEnabled`, `raw.note`, `needsVersionBump`), checks unused/undefined CSS custom properties, unused CSS classes (excluding dynamic `heat-l0`–`4`), missing `is-*` state modifiers, and potentially dead JS functions.
- **Storage write boundary:** `localStorage.setItem(` appears exactly once (inside `lsSet`), and `lsSet()` writes only approved key constants (`JOURNAL_KEY`, `NOTE_WAL_KEY`, `LIVE_KEY`, `THEME_HINT_KEY`).
- **Version & pre-paint alignment:** `APP_VERSION` matches `DEFAULT_OUT` (`epv{APP_VERSION}.html`) and the footer, while `<title>` stays clean (`Ekagra Patta`); theme script in `<head>` references `ekagrapatta.v{SCHEMA_VERSION}.theme`.
- **Full QA (`tests/qa_full.py`):** Verifies `MODAL_IDS` vs `role="dialog"` symmetry (`7`), `extractMeta()`/`extractDay()` schema fields (including `lastBackupAt`, `railState`, and `railModules`), consumed vs produced `data-*` event-delegation attributes (`34`), WCAG contrast across `160` checks (`36` text pairs incl. hover + `4` non-text `--focus-ring` pairs × Day/Night × color/100% Grayscale; baseline min text `4.89:1`), `36` `360px` mobile/UX/PWA/voice/hygiene rules, bidirectional PWA manifest (`launch_handler`)/icon/PNG-header/SW (`CORE_PRECACHE_URLS` atomic + `ICON_PRECACHE_URLS` best-effort)/CSP/COOP/Firebase static verification, percentile/CSV math invariants, and executes `tests/behavioral.mjs` (`26` suites) when `node` is on `PATH`.

---

## 5. Real-device PWA release checklist

Because Lighthouse retired its legacy PWA audit category, run this 6-step release check alongside `python3 build.py --check` before promoting a new release via `firebase deploy --only hosting`:

1. **Automated gate & live Node VM:** Run `python3 build.py --check` (confirming `0 errors` and live `26/26` Node behavioral suites pass).
2. **Waiting → `Update Ready` lifecycle:** With DevTools **Application → Service Workers → Update on reload** turned **off**, open the previous installed build (`va(N)`), deploy `va(N+1)`, confirm **Update Ready** appears calmly without interrupting a running timer, and verify clicking it flushes the timer and reloads cleanly.
3. **Cold offline launch & reconnect check:** Enable **Network → Offline**, reload the installed PWA cold on desktop Chromium and iOS Safari Home Screen (via Safari Web Inspector), confirm full offline operation, then go back online and verify `online` update discovery.
4. **Cross-browser CSP & Trusted Types check:** Open DevTools Console on Chromium, Firefox (148+), and Safari (26+) to confirm zero CSP, COOP, or Trusted Types violations.
5. **iOS standalone status-bar & background persistence:** Toggle Day, Night, and Grayscale in standalone mode to confirm status-bar tinting tracks `--paper` (`#F6F5F1` / `#131514`), and background/reopen the app mid-timer to confirm `LIVE_KEY` restoration.
6. **Two-tab BroadcastChannel sync & timer safety:** Open two tabs side-by-side, log blocks and edit notes/voice in Tab A (verifying Tab B updates cleanly without clobbering active inline inputs), and start a timer in Tab A while Tab B is running (verifying Tab B pauses cleanly without clearing `ekagrapatta.v1.live`).
