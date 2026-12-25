# Architecture

**Ekagra Patta** uses a zero-dependency modular vanilla HTML/CSS/JS source tree compiled by a standard-library Python 3 script ([`build.py`](../build.py)) into both a 100% offline single-file HTML bundle (`dist/epv<tag>.html`) and a Firebase-ready Progressive Web App bundle (`dist/pwa/`).

---

## 1. Build pipeline & concatenation order

`build.py` reads [`src/index.template.html`](../src/index.template.html), collects `src/css/*.css` and `src/js/*.js` in deterministic lexicographical order, and resolves `{{PWA_HEAD}}`, `{{CSS}}`, and `{{JS}}` to emit `dist/epv<tag>.html` (with an inline SVG favicon) plus `dist/pwa/` (`index.html`, `manifest.webmanifest`, content-hashed `sw.js`, and `icons/*`).

```mermaid
flowchart LR
  tpl["src/index.template.html"]
  css["src/css/01..08-*.css"]
  js["src/js/01..16-*.js"]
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

All JS modules share one outer script scope in the compiled bundle (with pre-paint theme detection running in a separate earlier `<script>` block inside `<head>`). Numeric filename prefixes (`01-`..`16-`) strictly control initialization order; declarations in lower-numbered files must be available before higher-numbered files execute.

---

## 2. Source layout

```text
build.py                     # Dual-target single-file + PWA assembler & CLEER QA runner (--check)
firebase.json                # Firebase Hosting config (serves dist/pwa with strict SW/icon cache rules)
.firebaserc                  # Default Firebase project alias (ekagrapatta)
src/
├── index.template.html      # HTML shell, {{PWA_HEAD}}, pre-paint theme script, views, drawer, modals
├── pwa/                     # Static PWA assets (manifest.webmanifest, sw.template.js, Bindu Slate icons/*)
├── css/                     # Ordered stylesheets (9 files)
│   ├── 01-tokens.css        # Light/dark color tokens, radii, typography, semantic palettes
│   ├── 02-base.css          # [hidden], grayscale filter, box-sizing, base controls
│   ├── 03-layout.css        # Sticky topbar, container, workspace grid, Zen layout
│   ├── 04-focus.css         # Goal/track strip, unified Focus/Rest stage, ritual drawer, floor/panel, logs
│   ├── 05-modals.css        # Footer action cluster, modal dialogs, Goal Manager, Settings editors, toast
│   ├── 06-notes.css         # Slide-over Notes & Daily Diary drawer
│   ├── 07-insights.css      # View switcher, KPIs, heatmaps, charts, quality, correlations
│   ├── 07b-temporal.css     # Shared Dayline SVG/ribbon/Studio, Stream|List, Focus Veil filament, [data-accent] styles
│   └── 08-responsive.css    # Coarse-pointer targets, iOS 16px guard, 959px/680px/420px breakpoints
└── js/                       # Ordered vanilla JS modules (27 files)
    ├── 01-constants.js       # APP_VERSION, SCHEMA_VERSION, schema caps, storage keys, presets, defaults, voice copy
    ├── 02-utils.js           # DOM/SVG helpers (el, svgEl, byId), lsGet/lsSet/lsDel, date/format/download helpers
    ├── 03-schema.js          # Schema v5 grouped 8-slot state ({ clock, config, workspace, local, device, goals, days, calendar }) & sanitization
    ├── 03b-selectors.js      # Pure v5 selectors, lookups, getDayProjection() & privacy-safe buildWorkspaceSnapshot()
    ├── 04-analytics.js       # buildLedgerDays, computePercentile, computeInsights (recap, band, rhythm, quality, drift)
    ├── 04b-calendar.js       # Pure standalone calendar engine: civil math, RRULE/EXDATE expansion, overlap lanes, open pockets & RFC 5545 .ics
    ├── 05a-storage-idb.js    # Parameterized StorageScope, entity extractors, raw IDB v5 primitives, Web Locks & BroadcastChannel transport (zero DOM)
    ├── 05b-note-repo.js      # Dedicated noteRepo factory (bounded 32-entry LRU cache, pre-index delete filter, streaming openCursor search/export; zero DOM)
    ├── 05c-storage-engine.js # Storage engine orchestrator (typed lanes, per-store revisions, on-demand 90d windowed boot, delta sync, injected UI hooks; zero DOM)
    ├── 06-runtime.js         # Runtime state, partitioned UI stores (shellUi, focusUi, insightsUi, planUi, gm, notesUi, settingsUi, dataUi, mlUi), onBlockEvent() hooks
    ├── 07-timer.js           # Elapsed-anchored Timer FSM (TIMER_TRANSITIONS), 10%/80% partial blocks, activeBlockId & reload restore
    ├── 08-render-focus.js    # Clock ticks/colon pulse, unified stage chrome, Zen mode, Rest Ritual drawer, Goal Strip, floor/panel/log
    ├── 08a-dayline.js        # Reusable pure-SVG Dayline engine (Ribbon/Studio/Inspector), 4px Energy Tide gutter, Rest spacers, Unscheduled strip & Stream|List
    ├── 09-render-modals.js   # Goal/Track & Domain Manager, Settings & Guide (incl. Rest Rituals & Cues), Data & Backups vault, and Manual Quick-Log renderers
    ├── 10-render-notes.js    # Notes & Daily Diary drawer target resolution, read-only guard, status, search (incl. goal:* & diary:*), textarea sync
    ├── 11a-insights-charts.js# Pure SVG chart primitives & formatters (Heatmap, KPIs, Rhythm, Baseline, Focus Quality, Correlations)
    ├── 11b-render-insights.js# Insights Recent Reflections, Heatmap selection & renderInsightsView() orchestrator
    ├── 11c-render-plan.js    # Native Calendar & Plan View (Hairline Month Matrix, Single-Axis Week Ledger, Unified Editorial Day Sheet & Horizon)
    ├── 12-render-shell.js    # Theme surface, registered WORKSPACE_VIEWS shell, lazy invalidateViews(scopes), dual-voice sync, renderAll()
    ├── 13a-actions-focus.js  # Shell modals, Notes/Diary, Focus/Guardrails, Today-only floor & manual log actions
    ├── 13b-actions-manage.js # Settings prefs, Floor Rhythm/Seasons, Dayline Hours, Rest Rituals/Cues CRUD, CSV & v5 JSON backups
    ├── 13c-actions-goals.js  # Goal/Track & Domain 5-state lifecycle, Companion Tracks, Accent picker, Phases/Cycles CRUD & Archive/Warm-Pause actions
    ├── 13d-actions-plan.js   # Dayline sketching, drag/resize timing & Plan/Calendar event CRUD actions
    ├── 14-platform.js        # Browser platform services: Screen Wake Lock, Web Audio chime, launch params, Navigation API (+ History fallback), Trusted Types SW & PWA
    ├── 15a-events-core.js    # Unidirectional core event wiring (Header, Timer, Notes, Goals, Guardrails, Settings, Global lifecycle)
    ├── 15b-events-temporal.js# Unidirectional temporal event wiring (Dayline drag/resize, Plan calendar & Insights charts)
    └── 16-bootstrap.js       # Wires events, hydrates device prefs synchronously before initial render, launch params, PWA init, Navigation API init, calendar guard, hydrate()
tests/
├── behavioral.mjs           # Zero-dependency Node 18+ VM behavioral test harness entry point
├── suites/                  # Domain-grouped behavioral test suites (01-schema-storage..08-events)
└── qa_full.py               # Zero-dependency domain-grouped full QA suite (invoked by build.py --check)
```

---

## 3. UI surfaces & modal contracts

Top-level views inside `<main>`:
- **`#main-view-plan`:** Single-screen Unified Plan workspace: a constant `7fr : 5fr` two-column stage pairing `Month | Week` (hairline-ruled 7-column Month matrix or single-axis 7-day Week ledger with row-anchored `clip-path` expand/collapse transitions) on the left with an always-open stationary sticky Day Sheet (`#plan-day-sheet`: `Agenda | Hours` inline Day Studio, compact Day Rhythm pill, unified chronological stream, Open Runway pockets, auto-saving 1-line headline + Diary link, and progressive-disclosure Event/Block composers) on the right, plus a full-width collapsible pure-SVG `3m | 6m | 12m` Horizon Arcs strip underneath (`planHorizonCache`, wide label gutter, countdown badges, Seasons row, Deadline Overlaps & Warm Pause cues), local recurring Calendar Events (`Timed | Point | All-day`, `EXDATE`), and RFC 5545 `.ics` import/export.
- **`#main-view-focus`:** Goal/Track focus strip (`#goal-strip-section`), unified Focus / Active Rest session stage (`#session-stage`, invariant top bar with `Take Rest` / `← Focus`, interval tuner, and `Zen`, quiet Rest Ritual card with collapsible `Switch` drawer, and Floor Dock), collapsible right panel (`#readiness-panel` ordered Posture Mode → `Re-center` / `Urge / Slip` & Recovery Wins → Daytime Energy / Sleep Guard → Environment Checklist), and Today's interactive Dayline (`#today-dayline-card`, unified `Stream | List`).
- **`#main-view-insights`:** Period synthesis (`#ins-synthesis`, Companion Tracks exempt from drift), KPI cards with pure-SVG micro-visuals, Goal/Track allocation with `[data-accent]` bars, 30/90-day Heatmap + Recent Reflections (with 1-tap `Inspect in Plan →` handoff), 14-day Baseline (`p25`–`p75`), Focus Rhythm (`By Hour` with shared rolling 90-day `computeEnergyTide()` strip | `Mon–Sun`), **Planned vs. Actual Rhythm** (`#ins-plan-actual-card`), Focus Quality Breakdown, Habit Correlations, and Domain Staleness Radar.

Modal / drawer dialogs (`MODAL_IDS` in `src/js/13a-actions-focus.js` — checked for exact symmetry against `role="dialog"` elements by `tests/qa_full.py`):
- `#notes-drawer` (Scratchpad, Domain Note & Date-Keyed Daily Diary slide-over)
- `#goal-manager-modal` (5-state Goal/Track lifecycle, 1 North Star + Companion Tracks, Accent picker, Goal Phases, Track Cycles, Warm Pause breadcrumbs, Completed Archive gallery & Domains CRUD)
- `#manual-log-modal` (Manual focus block logging with rating)
- `#data-modal` (Canonical Data & Backups vault: local storage health, vault summary, full JSON backup export/import/copy + inline collapsible Paste JSON drawer, and CSV export)
- `#recovery-modal` (Non-destructive 10m/15m gentle re-center / urge-slip recovery sprint)
- `#settings-modal` (Preferences: Calm/Direct voice toggle, Workspace Panel & Modules configurator, 2-row sticky header with Preferences/Guide tabs, grouped Tone & Workspace controls, Floor & Rhythm configurator (`Blocks | Minutes` units, `Explicit | Relative` Day Modes, `Mo–Su` weekly rhythm, collapsible Rhythm Seasons accordion), Dayline Hours & Rollover configurator (Early/Standard/Night Owl/Full 24h presets + custom start/end/cutoff), app-wide Aa Text Size stepper (`90%`–`120%`), Experience & Flow toggles (Living Atmosphere, Session Veil, Rest rating prompt; Depth & VTs always-on), collapsible Rest Rituals & Daily Environment Checklist accordions + built-in Guide tab)

All charts and micro-visuals are rendered as pure inline SVG created safely via `svgEl()` (no charting library and no HTML string injection).

---

## 4. Runtime & static QA invariants

`python3 build.py --check` enforces all of the following on the assembled `dist/epv<tag>.html` and `dist/pwa/`:
- **Single-file structure:** Exactly 1 `<style>` block and 2 `<script>` blocks (pre-paint theme hint + app code), balanced HTML tags, no duplicate DOM IDs, valid `aria-controls`/`aria-labelledby`/`for` ID targets, and no nested interactive elements.
- **No external runtime surface:** Only `http://www.w3.org/2000/svg` is allowed as a URL; zero inline `on*=` handlers and zero inline `style=` attributes.
- **Safe DOM, Trusted Types & JS hygiene:** Zero `.innerHTML`, `.outerHTML`, `insertAdjacentHTML`, `eval()`, `new Function()`, `document.write()`, `importScripts()`, `setTimeout(string)`, or `setInterval(string)`; Firebase Hosting sets `Cross-Origin-Opener-Policy: same-origin` and enforces build-time SHA-256 script/style CSP hashes (zero `'unsafe-inline'`) plus `require-trusted-types-for 'script'; trusted-types ekagrapatta-sw` with `getSwScriptUrl()` guarding `serviceWorker.register()` (if any optional Firebase JS SDK is added later, its policy name must also be allowlisted); balanced JS delimiters outside strings/comments/regexes/templates across both the compiled bundle and `tests/behavioral.mjs` + `tests/suites/*.mjs` (via a shared scanner in `build.py` reused by `tests/qa_full.py`).
- **Zero legacy shims & dead code:** Forbids legacy identifiers (`autoStartRest`, `soundEnabled`, `raw.note`, `needsVersionBump`), checks unused/undefined CSS custom properties, unused CSS classes (excluding dynamic `heat-l0`–`4`), missing `is-*` state modifiers, and dead JS functions.
- **Storage write boundary:** `localStorage.setItem(` appears exactly once (inside `lsSet`), and `lsSet()` writes only approved scoped keys (`storageScope.liveKey`, `storageScope.devicePrefsKey`).
- **Version & pre-paint alignment:** `APP_VERSION` matches `DEFAULT_OUT` (`epv{APP_VERSION}.html`) and the Settings modal badge, while `<title>` stays clean (`Ekagra Patta`) and the footer stays uncluttered; pre-paint script in `<head>` references `ekagrapatta.v{SCHEMA_VERSION}.device`.
- **Full QA (`tests/qa_full.py`):** Verifies `MODAL_IDS` vs `role="dialog"` symmetry (`6` dialogs), `extractMetaClock()`/`extractMetaConfig()`/`extractMetaWorkspace()`/`extractDevicePrefs()`/`extractDay()` schema symmetry, zero dead IndexedDB secondary indexes, consumed vs produced `data-*` event-delegation attributes, bidirectional `__EKAGRA__` behavioral export parity, WCAG AA contrast across Day/Night and 100% Grayscale (baseline min `4.89:1`), `360px` mobile/UX/PWA/voice/hygiene rules, bidirectional PWA manifest (`launch_handler`)/icon/PNG-header/SW/CSP/COOP/Firebase verification, percentile/CSV math invariants, and runs `tests/behavioral.mjs` automatically when `node` is on `PATH`.

---

## 5. Real-device PWA release checklist

Because Lighthouse retired its legacy PWA audit category, run this 6-step check alongside `python3 build.py --check` before promoting a release via `firebase deploy --only hosting`:

1. **Automated gate & live Node VM:** Run `python3 build.py --check` (confirming `0 errors` and all Node behavioral suites pass).
2. **Waiting → `Update Ready` lifecycle:** With DevTools **Application → Service Workers → Update on reload** off, open the previous installed build (`va(N)`), deploy `va(N+1)`, confirm **Update Ready** appears calmly without interrupting a running timer, and verify clicking it flushes the timer and reloads cleanly.
3. **Cold offline launch & reconnect check:** Enable **Network → Offline**, reload the installed PWA cold on desktop Chromium and iOS Safari Home Screen, confirm full offline operation, then go back online and verify `online` update discovery.
4. **Cross-browser CSP & Trusted Types check:** Open DevTools Console on Chromium, Firefox, and Safari to confirm zero CSP, COOP, or Trusted Types violations.
5. **iOS standalone status-bar & background persistence:** Toggle Day, Night, and Grayscale in standalone mode to confirm status-bar tinting tracks `--paper` (`#F6F5F1` / `#131514`), and background/reopen mid-timer to confirm `LIVE_KEY` restoration.
6. **Two-tab BroadcastChannel sync & timer safety:** Open two tabs side-by-side, log blocks and edit notes/voice in Tab A (verifying Tab B updates without clobbering active inline inputs), and start a timer in Tab A while Tab B is running (verifying Tab B pauses cleanly without clearing `ekagrapatta.v5.live`).
