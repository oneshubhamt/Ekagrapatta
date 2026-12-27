# Architecture

**Ekagra Patta** uses a 100% strict TypeScript ES module source tree (`src/ts/01..16`, `src/ts/types/`) alongside modular HTML and CSS with strictly zero runtime dependencies, compiled by [`build.py`](../build.py) into a 100% offline, Firebase-ready Progressive Web App bundle (`dist/pwa/`).

---

## 1. Build pipeline & module graph

`build.py` reads [`src/index.template.html`](../src/index.template.html), collects `src/css/*.css`, bundles [`src/ts/16-bootstrap.ts`](../src/ts/16-bootstrap.ts) via `esbuild` (`--format=iife`, ES2023, browser target) into a standalone IIFE, verifies strict TypeScript (`tsc --noEmit` on `tsconfig.json` + `tsconfig.tests.json`), and resolves `{{CSS}}` and `{{JS}}` to emit `dist/pwa/` (`index.html`, `manifest.webmanifest`, content-hashed `sw.js`, and `icons/*`) while syncing `firebase.json` SHA-256 CSP hashes.

```mermaid
flowchart LR
  tpl["src/index.template.html"]
  css["src/css/01..08-*.css"]
  ts["src/ts/01..16-*.ts + types/"]
  bld["build.py (Python 3 + esbuild IIFE)"]
  pwa["src/pwa/ (manifest, sw, icons)"]
  out["dist/pwa/ (index.html, manifest, sw.js, icons)"]
  qa["tsc --noEmit + build.py QA + tests/qa_full.py + tests/behavioral.ts"]

  tpl --> bld
  css --> bld
  ts --> bld
  pwa --> bld
  bld --> out
  out --> qa
```

`esbuild` compiles the 33 ES modules starting at `16-bootstrap.ts` into a single standalone browser IIFE (with pre-paint theme detection running in a separate earlier `<script>` block inside `<head>`). Numeric filename prefixes (`01-`..`16-`) enforce strict top-down initialization and import order (`0` circular Tarjan SCCs, `0` upward filename-order imports), verified natively against ES `import` declarations by `tests/qa_full.py`.

---

## 2. Source layout

```text
package.json                 # Minimal devDependencies (typescript@^7.1, esbuild@^0.28, @types/node@^24; zero runtime deps)
package-lock.json            # Deterministic lockfile for reproducible `npm ci` builds
tsconfig.json                # Strict browser TS 7.1 config (types: [], strict, noUncheckedIndexedAccess, noImplicitReturns, verbatimModuleSyntax, erasableSyntaxOnly)
tsconfig.tests.json          # Scoped test TS config (extends tsconfig.json, types: ["node"], allowImportingTsExtensions)
build.py                     # Canonical orchestrator: tsc -> esbuild IIFE -> PWA assembler, CSP sync & QA (--check)
firebase.json                # Firebase Hosting config (serves dist/pwa with SHA-256 CSP, Trusted Types, COOP & cache headers)
.firebaserc                  # Default Firebase project alias (ekagrapatta)
src/
├── index.template.html      # HTML shell, PWA manifest/icon links, pre-paint theme script, views, drawer, modals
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
└── ts/                      # 100% strict TypeScript ES modules (33 runtime modules 01..16 + 9 type modules in types/)
    ├── types/               # 9 pure zero-runtime-byte TS modules (ids [Brand<T, B>], schema, calendar, selectors, analytics, storage, ui, platform, index)
    ├── 01-constants.ts      # APP_VERSION, SCHEMA_VERSION, schema caps, storage keys, static branded seeds, presets, defaults, voice copy
    ├── 02a-utils-pure.ts    # Pure DOM-free utilities: isRecord, isOneOf, brandId, isValidRating, lsGet/lsSet/lsDel, civil math, formatters, CSV & prefix-overloaded CSPRNG makeId()
    ├── 02b-dom.ts           # Runtime-checked DOM/SVG builders (byId/byIdAs, byInput/bySelect/byTextArea/byButton, onClick/onInput/onTextAreaInput/onChange/onSelectChange, EntityBrandedId dataId/attrId, validated dataDateKey/attrDateKey, eventEl/closestEl/closestFromEvent, shouldDeferDomRefresh, getVisibleFocusables, el, svgEl, buildRatingPills)
    ├── 03-schema.ts         # Schema v5 grouped 8-slot state, unknown-typed sanitizers, strict isValidNoteKey(), discriminated unions, isGoalTerminal() & getBlockDayInterval()
    ├── 03a-store.ts         # DOM-free sole exported live let store (state/setState, activeDateKey/setActiveDateKey), storeHooks, getCacheRevToken() & strict non-nullable goal/domain lookups
    ├── 03b-calendar.ts      # Pure standalone calendar engine: civil math, RRULE/EXDATE expansion, generic packOverlapLanes, open pockets & RFC 5545 .ics
    ├── 03c-selectors.ts     # Pure v5 selectors, getDayProjection() & privacy-safe buildWorkspaceSnapshot()
    ├── 04-analytics.ts      # buildLedgerDays, computePercentile, computeInsights (recap, band, rhythm, quality, drift)
    ├── 05a-storage-idb.ts   # Parameterized StorageScope, entity extractors, raw IDB v5 primitives, isRawNoteRow(), runWithDbRetry(), Web Locks & BroadcastChannel transport (zero DOM imports)
    ├── 05b-note-repo.ts     # Dedicated noteRepo factory (bounded 32-entry LRU, pre-index delete safety, streaming openCursor search/export; zero DOM imports)
    ├── 05c-storage-engine.ts # Storage engine orchestrator (typed lanes + mutateDayWith/mutateGoalsWith MutateResult<R>, per-store revisions, 90d windowed boot, delta sync, onWriteIdle; zero DOM imports)
    ├── 06-runtime.ts        # Partitioned UI stores (shellUi, focusUi, insightsUi, planUi, gm, notesUi, settingsUi, dataUi, mlUi), minute-aligned calendar guard, armSessionDelete/clearSessionDeleteArm, layer-group runtimeHooks & discriminated onBlockEvent()
    ├── 06b-platform-cues.ts # Leaf browser hardware cues: Screen Wake Lock & Web Audio chime with WebKit 'interrupted' recovery
    ├── 07-timer.ts          # Elapsed-anchored Timer FSM (TIMER_TRANSITIONS, Readonly<TimerState>), layer-group timerHooks, stepDefaultFocus/stepFocus, 10%/80% partial blocks, non-evicting daily block cap, activeBlockId & reload restore
    ├── 08a-dayline.ts       # Reusable pure-SVG Dayline engine (Ribbon/Studio/Inspector), Energy Tide gutter, Rest spacers, Unscheduled strip, Stream|List & surgical sub-panel pulse deferral
    ├── 08b-render-focus.ts  # Clock ticks/colon pulse, unified stage chrome, Zen mode, Rest Ritual drawer, Goal Strip, floor/panel/log & posture pill
    ├── 09a-render-goal-manager.ts # Goal/Track & Domain Manager renderer (5-state lifecycle, Phases, Cycles, Warm Pause & Completed Archive plates)
    ├── 09b-render-modals.ts # Settings & Guide (incl. focus-preserving Floor Rhythm/Seasons grids, Rest Rituals & Cues), Data Vault & Manual Quick-Log renderers (all .hidden-guarded)
    ├── 10-render-notes.ts   # Notes & Daily Diary drawer with discriminated EffectiveNoteTarget union, read-only guard, status, memoized abortable search & IME-safe textarea sync
    ├── 11a-insights-charts.ts # Pure SVG chart primitives & formatters (Heatmap with heatAligned anchor, KPIs, Rhythm, Baseline, Focus Quality, Correlations) & insightsChartCache
    ├── 11b-render-insights.ts # Insights Recent Reflections, Heatmap selection & renderInsightsView() orchestrator
    ├── 11c-render-plan-views.ts # Plan calendar views (Hairline Month Matrix, Single-Axis Week Ledger, Horizon Overview Minimap & caches)
    ├── 11d-render-plan-sheet.ts # Stationary Plan Day Sheet (Agenda|Hours), progressive-disclosure editors, single-row Week Today pulse, exact leading-day hydration & renderPlanView() orchestrator
    ├── 12-render-shell.ts   # Pure-DOM applyThemeSurface(), WORKSPACE_VIEWS + WORKSPACE_VIEW_IDS registry, setWorkspaceView(nextView, onAfterDom), lazy invalidateViews(scopes), shared syncFocusIfActive(renderFn), dual-voice sync & renderAll()
    ├── 13a-actions-focus.ts # Shell modals, Notes/Diary (async-safe scratch move & cutoff-aware MD exports), Focus/Guardrails, Today floor & manual log actions
    ├── 13b-actions-manage.ts # Settings prefs, Floor Rhythm/Seasons, Dayline Hours, Rest Rituals/Cues CRUD, CSV & v5 JSON backups
    ├── 13c-actions-goals.ts # Goal/Track & Domain 5-state lifecycle, Companion Tracks, Accent picker, Phases/Cycles CRUD & Archive/Warm-Pause actions
    ├── 13d-actions-dayline.ts # Focus Dayline sketching, drag/resize/nudge timing, shift-forward & load-into-Focus actions
    ├── 13e-actions-plan.ts  # Plan calendar navigation, Horizon minimap, RFC 5545 .ics import/export & Event/Sketch CRUD actions
    ├── 14-platform.ts       # Browser platform orchestration: launch params, Navigation API + History fallback (isNavSnapshot, isFallbackNavHistoryState, classifyNavTransition, async dateSyncedPop sync), Trusted Types SW & PWA lifecycle
    ├── 15a-events-core.ts   # Unidirectional core event wiring (Header, Timer, Notes, Goals, Guardrails, Settings, Global wake/resume & lifecycle)
    ├── 15b-events-temporal.ts # Unidirectional temporal event wiring (Dayline drag/resize, Plan calendar & Insights charts)
    └── 16-bootstrap.ts      # Wires events, hydrates device prefs synchronously before first render, launch params, PWA init, Navigation API init, calendar guard & guarded hydrate()
tests/
├── harness-entry.ts         # Standalone TS test entry importing 01..15b and mounting all 416 __EKAGRA__ exports (verified by tsconfig.tests.json)
├── types.ts                 # Shared strict TS contracts (MockElementLike, SandboxContext, SuiteContext, RegisterSuiteFn) + runtime-checked narrowers (must, at, asNavSnapshot, navState, historyState), brand helpers & bounded asRaw<T>
├── behavioral.ts            # Native Node 24+ TypeScript VM behavioral test harness (bundles harness-entry.ts in-memory via esbuild + smoke-boots dist/pwa/index.html)
├── suites/                  # Strictly typed domain-grouped behavioral test suites (01-schema-storage.ts..08-events.ts; 79 tests)
└── qa_full.py               # Zero-dependency domain-grouped full QA suite (invoked by build.py --check)
```

---

## 3. UI surfaces & modal contracts

Top-level views inside `<main>`:
- **`#main-view-plan`:** Single-screen Unified Plan workspace pairing `Month | Week` (7-column Month matrix or single-axis 7-day Week ledger with row-anchored `clip-path` View Transitions) on the left with a stationary sticky Day Sheet (`#plan-day-sheet`: `Agenda | Hours` inline Day Studio, Day Rhythm pill, chronological stream with `"earlier"` / `"Shift"` parity, Open Runway pockets, overnight-safe 1-line headline + Diary link, and progressive-disclosure Event/Block composers) on the right, plus collapsible pure-SVG `3m | 6m | 12m` Horizon Arcs underneath, recurring local events (`Timed | Point | All-day`, `EXDATE`), and RFC 5545 `.ics` import/export.
- **`#main-view-focus`:** Goal/Track focus strip (`#goal-strip-section`), unified Focus / Active Rest stage (`#session-stage` with `Take Rest` / `← Focus`, interval tuner, `Zen`, quiet Rest Ritual card with `Switch` drawer, and Floor Dock), collapsible `#readiness-panel` (Posture Mode, Recovery Sprint & Wins, Daytime Energy / Sleep Guard, Environment Checklist), and Today's interactive Dayline (`#today-dayline-card`, `Stream | List`).
- **`#main-view-insights`:** Period synthesis (`#ins-synthesis`), KPI cards with SVG micro-visuals, Goal/Track allocation, 30/90-day Heatmap + Recent Reflections (`Inspect in Plan →`), 14-day Baseline (`p25`–`p75`), Focus Rhythm (`By Hour` with rolling 90-day `computeEnergyTide()` | `Mon–Sun`), Planned vs. Actual Rhythm (`#ins-plan-actual-card`), Focus Quality, Habit Correlations, and Domain Staleness Radar.

Modal / drawer dialogs (`MODAL_IDS` in `src/ts/13a-actions-focus.ts` — checked for exact symmetry against `role="dialog"` elements by `tests/qa_full.py`):
- **`#notes-drawer`:** Slide-over Scratchpad, per-Domain notes, and date-keyed Daily Diary with abortable cursor search and `.md` export.
- **`#goal-manager-modal`:** 5-state Goal/Track lifecycle, 1 North Star + up to 2 Companion Tracks, Accent picker, Goal Phases, Track Cycles, Warm Pause breadcrumbs, Completed Archive gallery, and Domains CRUD.
- **`#manual-log-modal`:** Manual focus block logging with duration presets, posture, and 1–5 rating.
- **`#data-modal`:** Local storage health, vault summary, strict v5 JSON backup export/import/copy + inline Paste JSON drawer, and formula-safe CSV export.
- **`#recovery-modal`:** Non-destructive 10m/15m re-center / urge-slip recovery sprint launcher.
- **`#settings-modal`:** Sticky Preferences/Guide modal housing Voice (Calm/Direct), Workspace Panel & Modules, Floor & Rhythm (`Blocks | Minutes`, `Explicit | Relative` Day Modes, `Mo–Su` weekly schedule, Rhythm Seasons), Dayline Hours & Night-Owl cutoff, `Aa` Text Size (`90%`–`120%`), Experience & Flow toggles (Atmosphere, Session Veil, Rest rating prompt), and collapsible Rest Rituals & Environment Checklist accordions.

All charts and micro-visuals are pure inline SVG constructed safely via `svgEl()` (no charting library, no HTML string injection).

---

## 4. Runtime & static QA invariants

`python3 build.py --check` enforces all of the following on `dist/pwa/` and `src/`:
- **Strict TypeScript (`tsc --noEmit`):** Enforces `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`, `isolatedModules`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, zero `any`, zero `@ts-ignore`/`@ts-expect-error`, and zero `!` non-null assertions across all 53 `.ts` files (`tsconfig.json` with `types: []` and `tsconfig.tests.json` with `types: ["node"]` + `allowImportingTsExtensions: true`), alongside nominal branded IDs (`Brand<T, B>`), runtime-checked DOM getters/event wrappers, `MutateResult<R>` zero-box mutators, and a bounded `asRaw` test-adapter ceiling.
- **Bundle & HTML integrity:** Exactly 1 `<style>` block and 2 `<script>` blocks (pre-paint theme hint + standalone `esbuild` IIFE with zero `__EKAGRA__` test hooks), balanced HTML tags, zero duplicate DOM IDs, valid `aria-controls`/`aria-labelledby`/`for` targets, and no nested interactive elements.
- **Zero external runtime surface & strict CSP:** Only `http://www.w3.org/2000/svg` is permitted as a URL; zero inline `on*=` or `style=` attributes; Firebase Hosting enforces `Cross-Origin-Opener-Policy: same-origin`, build-time SHA-256 script/style CSP hashes (zero `'unsafe-inline'`), and `require-trusted-types-for 'script'; trusted-types ekagrapatta-sw` with `getSwScriptUrl()` guarding `serviceWorker.register()`.
- **Safe DOM & JS hygiene:** Zero `.innerHTML`, `.outerHTML`, `insertAdjacentHTML`, `eval()`, `new Function()`, `document.write()`, `importScripts()`, or string-eval timers; 100% strict equality (`===`/`!==`); zero `EventTarget` narrowing traps in `15a`/`15b`; and balanced delimiters across the compiled bundle and all TS/test files.
- **Native ESM DAG & boundary discipline:** Cohesive concern-based modules (`33` TS runtime / `9` TS type / `9` CSS, zero legacy `src/js/`), verified directly against ES `import` statements (`0` circular Tarjan SCCs, `0` upward filename-order edges, `0` unresolved relative imports, `0` unimported value exports, `0` cross-file top-level `let` writes, `03a-store.ts` sole module exporting live `let` bindings), DOM-free core/storage modules (`02a`, `03a`, `05a`, `05b`, `05c`), 100% persistence-free renderers (`08a`..`12`), and unidirectional `events -> actions` boundaries (`15a`/`15b`).
- **Zero dead code & strict storage boundary:** `tsc` + `esbuild` tree-shaking plus static QA forbid unused/undefined CSS vars, unused CSS classes, and retired shims; enforces exactly one `localStorage.setItem(` call (inside `lsSet`) restricted to `storageScope.liveKey` and `storageScope.devicePrefsKey`.
- **Version alignment & Full QA (`tests/qa_full.py`):** Verifies `APP_VERSION` alignment (Settings badge, SW cache tag, test targets), `MODAL_IDS` vs. `role="dialog"` symmetry (`6` dialogs), schema extractor symmetry, `data-*` delegate parity (`106` delegates), bidirectional `__EKAGRA__` test export parity (`416` exports in `tests/harness-entry.ts`), 368-check WCAG AA contrast across Day/Night/Grayscale (min `4.89:1`), PWA manifest/icon/SW/CSP/Firebase checks, and runs `tests/behavioral.ts` (`79` tests across 8 suites) automatically when `node` is on `PATH`.

---

## 5. Real-device PWA release checklist

Run this 6-step check alongside `python3 build.py --check` before promoting a release via `firebase deploy --only hosting`:

1. **Automated gate & Node VM suite:** Run `python3 build.py --check` (confirming `0 errors`, `tsc --noEmit` 0 errors, and `79/79` Node behavioral tests pass).
2. **Waiting → `Update Ready` lifecycle:** With DevTools **Update on reload** off, open build `v<N>`, deploy `v<N+1>`, confirm **Update Ready** appears without interrupting an active timer, and verify clicking it flushes state and reloads cleanly.
3. **Cold offline launch & reconnect:** Enable **Network → Offline**, reload the installed PWA cold on desktop Chromium and iOS/iPadOS Home Screen, confirm full offline operation, then reconnect and verify `online` update discovery.
4. **Cross-browser CSP & Trusted Types:** Verify zero CSP, COOP, or Trusted Types console errors across Chromium, Firefox, and Safari.
5. **iOS/iPadOS standalone & overnight wake:** Verify status-bar tinting tracks Day/Night/Grayscale (`--paper`), background/reopen mid-timer restores `LIVE_KEY`, locked-screen chimes resume from WebKit `'interrupted'` audio state, and overnight wake advances Today's Dayline and Plan Now markers.
6. **Two-tab `BroadcastChannel` sync & timer safety:** Edit blocks/notes/voice in Tab A (verifying Tab B updates without clobbering active inputs), and start a timer in Tab A while Tab B is running (verifying Tab B pauses cleanly without clearing `ekagrapatta.v5.live`).
