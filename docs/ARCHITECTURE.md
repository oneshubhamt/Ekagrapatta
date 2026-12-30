# Architecture

**Ekagra Patta** uses a 100% strict TypeScript ES module source tree (`src/ts/01..16`, `src/ts/types/`) alongside modular HTML and CSS with strictly zero runtime dependencies, compiled by [`build.py`](../build.py) into a 100% offline, Firebase-ready Progressive Web App bundle (`dist/pwa/`).

---

## 1. Build pipeline & module graph

`build.py` reads [`src/index.template.html`](../src/index.template.html), collects `src/css/*.css`, bundles [`src/ts/16-bootstrap.ts`](../src/ts/16-bootstrap.ts) via `esbuild` (`--format=iife`, ES2023, browser target) into a standalone IIFE, runs `tsc --noEmit` on `tsconfig.json` and `tsconfig.tests.json`, resolves `{{CSS}}` and `{{JS}}` to emit `dist/pwa/` (`index.html`, `manifest.webmanifest`, content-hashed `sw.js`, `icons/*`), and syncs `firebase.json` SHA-256 CSP hashes.

```mermaid
flowchart LR
  tpl["src/index.template.html"]
  css["src/css/01..08-*.css"]
  ts["src/ts/01..16-*.ts + types/"]
  bld["build.py (Python 3 + esbuild IIFE)"]
  pwa["src/pwa/ (manifest, sw, icons)"]
  out["dist/pwa/ (index.html, manifest, sw.js, icons)"]
  qa["tsc --noEmit + build.py QA + qa_full.py + unit-pure.ts + behavioral.ts"]

  tpl --> bld
  css --> bld
  ts --> bld
  pwa --> bld
  bld --> out
  out --> qa
```

`esbuild` compiles all 34 runtime ES modules starting at `16-bootstrap.ts` into a single standalone browser IIFE (with pre-paint theme detection running in an earlier `<head>` `<script>` block). Numeric filename prefixes (`01-`..`16-`) enforce strict top-down initialization and import order (`0` circular Tarjan SCCs, `0` upward filename-order edges), verified directly against ES `import` statements by `tests/qa_full.py`.

---

## 2. Source layout

```text
package.json                 # Minimal devDependencies (typescript@^7.1, esbuild@^0.28, @types/node@^24; zero runtime deps)
package-lock.json            # Deterministic lockfile for reproducible `npm ci` builds
tsconfig.json                # Strictest browser TS 7.1 config (types: [], strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes, noPropertyAccessFromIndexSignature, noUncheckedSideEffectImports, verbatimModuleSyntax, erasableSyntaxOnly)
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
└── ts/                      # 100% strict TypeScript ES modules (34 runtime modules 01..16 + 9 type modules in types/)
    ├── types/               # 9 pure zero-runtime-byte TS modules (ids [Brand<T, B>], schema, calendar, selectors, analytics, storage, ui, platform, index)
    ├── 01-constants.ts      # APP_VERSION, SCHEMA_VERSION, schema caps, storage keys, static branded seeds, presets, defaults, voice copy
    ├── 02a-utils-pure.ts    # Pure DOM-free utilities: assertNever, isRecord, isReadonlyArray, isOneOf, isValidEntityId, parseEntityId, brandId, typedKeys/typedEntries/typedValues, isValidRating, lsGet/lsSet/lsDel, civil math, formatters, CSV & prefix-overloaded CSPRNG makeId()
    ├── 02b-dom.ts           # Runtime-checked DOM/SVG builders: byId/byIdAs/byIdOrNullAs, byInput/bySelect/byTextArea/byButton, onClick/onInput/onTextAreaInput/onChange/onSelectChange, validated dataId/attrId/dataDateKey/attrDateKey, DomElement closestEl/closestElAs/closestFromEvent/closestFromEventAs, zero-cast instanceof el(), svgEl, buildRatingPills
    ├── 03-schema.ts         # Schema v6 8-slot state, unknown-typed sanitizers, isValidNoteKey()/parseNoteKey(), branded domain maps, exhaustive assertNever() unions, isGoalTerminal() & getBlockDayInterval()
    ├── 03a-store.ts         # DOM-free sole exported live let store (DeepReadonly<WorkspaceState> state, engine-only getMutableState(), initBootDevicePrefs(), setState, activeDateKey), atomic StoreHooks, getCacheRevToken() & overloaded goal/domain lookups
    ├── 03b-calendar.ts      # Pure standalone calendar engine: civil math, RRULE/EXDATE expansion, generic packOverlapLanes, open pockets & RFC 5545 .ics
    ├── 03c-selectors.ts     # Pure v6 selectors, exhaustive FocusBlock summarizer, getDayProjection() & privacy-safe buildWorkspaceSnapshot()
    ├── 04-analytics.ts      # buildLedgerDays, computePercentile, computeInsights (recap, band, rhythm, quality, drift)
    ├── 05a-storage-idb.ts   # Parameterized StorageScope, entity extractors, branded IdbKeyPatch tuples, raw IDB v6 primitives, isRawNoteRow(), runWithDbRetry(), Web Locks & BroadcastChannel transport (DOM-free)
    ├── 05b-note-repo.ts     # Dedicated noteRepo factory (32-entry LRU, pre-index delete safety, streaming openCursor search/export; DOM-free)
    ├── 05c-storage-engine.ts # Storage engine orchestrator (7 draft-injected mutation lanes + symmetric *With<R> MutateResult<R> parity, per-store revisions, 90d windowed boot, delta sync, onWriteIdle; DOM-free)
    ├── 06-runtime.ts        # Partitioned UI stores (9 stores with normalized T | null sentinels), minute-aligned calendar guard, armSessionDelete/clearSessionDeleteArm, atomic non-nullable RuntimeHooks & discriminated onBlockEvent()
    ├── 06b-platform-cues.ts # Leaf browser hardware cues: Screen Wake Lock & Web Audio chime with WebKit 'interrupted' recovery
    ├── 07-timer.ts          # DOM-free elapsed-anchored Timer FSM (exhaustive TimerAction switch, Readonly<TimerState>), atomic non-nullable TimerHooks, stepDefaultFocus/stepFocus, 10%/80% partial blocks, non-evicting daily cap, activeBlockId & reload restore
    ├── 08a-dayline.ts       # Pure-SVG Dayline engine (Ribbon/Studio/Inspector), Energy Tide gutter, Rest spacers, Unscheduled strip, Stream|List & surgical pulse deferral
    ├── 08b-render-focus.ts  # Clock ticks/colon pulse, unified stage chrome, Zen mode, Rest Ritual drawer, Goal Strip, floor/panel/log & posture pill
    ├── 09a-render-goal-manager.ts # Goal/Track & Domain Manager renderer (5-state lifecycle, Phases, Cycles, Warm Pause & Completed Archive plates)
    ├── 09b-render-modals.ts # Settings & Guide (Floor Rhythm/Seasons grids, Rest Rituals & Cues), Data Vault & Manual Quick-Log renderers (.hidden-guarded)
    ├── 10-render-notes.ts   # Notes & Daily Diary drawer with EffectiveNoteTarget union, read-only guard, memoized abortable search & IME-safe textarea sync
    ├── 11a-insights-charts.ts # Pure SVG chart primitives & formatters (Heatmap, KPIs, Rhythm, Baseline, Focus Quality, Correlations) & insightsChartCache
    ├── 11b-render-insights.ts # Insights Recent Reflections, Heatmap selection & renderInsightsView() orchestrator
    ├── 11c-render-plan-views.ts # Plan calendar views (Month Matrix, Single-Axis Week Ledger, Horizon Overview Minimap & caches)
    ├── 11d-render-plan-sheet.ts # Stationary Plan Day Sheet (Agenda|Hours), progressive-disclosure editors, Week Today pulse, leading-day hydration & renderPlanView()
    ├── 12-render-shell.ts   # applyThemeSurface(), WORKSPACE_VIEWS registry, setWorkspaceView(), lazy invalidateViews(scopes), syncFocusIfActive(), dual-voice sync & renderAll()
    ├── 13a-actions-focus.ts # Shell modals, Notes/Diary (scratch move & cutoff-aware MD exports), Focus/Guardrails, Today floor & manual log actions
    ├── 13b-actions-manage.ts # Settings prefs, Floor Rhythm/Seasons, Dayline Hours, Rest Rituals/Cues CRUD, CSV & v6 JSON backups
    ├── 13c-actions-goals.ts # Goal/Track & Domain 5-state lifecycle, Companion Tracks, Accent picker, Phases/Cycles CRUD & Archive/Warm-Pause actions
    ├── 13d-actions-dayline.ts # Focus Dayline sketching, drag/resize/nudge timing, shift-forward & load-into-Focus actions
    ├── 13e-actions-plan.ts  # Plan calendar navigation, Horizon minimap, RFC 5545 .ics import/export & Event/Sketch CRUD actions
    ├── 14-platform.ts       # Launch params, Navigation API + History fallback (isNavSnapshot, isFallbackNavHistoryState, classifyNavTransition), Trusted Types SW & PWA lifecycle
    ├── 15a-events-core.ts   # Unidirectional core event wiring (Header, Timer, Notes, Goals, Guardrails, Settings, Global wake/resume & lifecycle)
    ├── 15b-events-temporal.ts # Unidirectional temporal event wiring (Dayline drag/resize, Plan calendar & Insights charts)
    ├── 15c-wire-hooks.ts    # Centralized idempotent composition root (wireAppHooks(): atomic StoreHooks, RuntimeHooks, TimerHooks, pulse handlers, storage listeners & exhaustive onBlockEvent)
    └── 16-bootstrap.ts      # Calls wireAppHooks() + initBootDevicePrefs() before first render, wires events, launch params, PWA/Navigation init, calendar guard & guarded hydrate()
tests/
├── unit-pure.ts             # Direct pure-module Node 24+ native TS unit tests (01..05a via module.registerHooks; 10 suites)
├── e2e-smoke.mjs            # Standalone Playwright real-browser smoke (CSP/Trusted Types, 360px/1280px overflow, Focus/Plan/Insights/Notes)
├── harness-entry.ts         # Standalone TS test entry importing 01..15c, calling wireAppHooks(), and mounting all 417 __EKAGRA__ exports (verified by tsconfig.tests.json)
├── types.ts                 # Shared strict TS contracts (MockElementLike, SandboxContext, SuiteContext, RegisterSuiteFn), runtime narrowers, brand helpers & bounded asRaw<T>
├── behavioral.ts            # Native Node 24+ TypeScript VM behavioral harness (bundles harness-entry.ts in-memory via esbuild + smoke-boots dist/pwa/index.html)
├── suites/                  # Strictly typed domain-grouped behavioral test suites (01-schema-storage.ts..08-events.ts; 79 tests)
└── qa_full.py               # Zero-dependency domain-grouped full QA suite (invoked by build.py --check)
```

---

## 3. UI surfaces & modal contracts

Top-level views inside `<main>`:
- **`#main-view-plan`:** Single-screen Plan workspace pairing `Month | Week` (row-anchored `clip-path` View Transitions) with a stationary sticky Day Sheet (`#plan-day-sheet`: `Agenda | Hours` Day Studio, Day Rhythm pill, chronological stream with `"earlier"` / `"Shift"`, Open Runway pockets, 1-line headline + Diary link, progressive-disclosure Event/Block composers), collapsible `3m | 6m | 12m` Horizon Arcs, recurring local events (`Timed | Point | All-day`, `EXDATE`), and RFC 5545 `.ics` import/export.
- **`#main-view-focus`:** Goal/Track focus strip (`#goal-strip-section`), unified Focus / Active Rest stage (`#session-stage` with `Take Rest` / `← Focus`, interval tuner, `Zen`, Rest Ritual card + `Switch` drawer, Floor Dock), collapsible `#readiness-panel` (Posture, Recovery Sprint & Wins, Daytime Sleep Guard, Environment Checklist), and Today's interactive Dayline (`#today-dayline-card`, `Stream | List`).
- **`#main-view-insights`:** Period synthesis (`#ins-synthesis`), KPI cards with SVG micro-charts, Goal/Track allocation, 30/90-day Heatmap + Recent Reflections (`Inspect in Plan →`), 14-day Baseline (`p25`–`p75`), Focus Rhythm (`By Hour` + rolling 90-day `computeEnergyTide()` | `Mon–Sun`), Planned vs. Actual (`#ins-plan-actual-card`), Focus Quality, Habit Correlations, and Domain Staleness Radar.

Modal / drawer dialogs (`MODAL_IDS` in `src/ts/13a-actions-focus.ts` — checked for exact symmetry against `role="dialog"` by `tests/qa_full.py`):
- **`#notes-drawer`:** Slide-over Scratchpad, per-Domain notes, and date-keyed Daily Diary with abortable cursor search and `.md` export.
- **`#goal-manager-modal`:** 5-state Goal/Track lifecycle, 1 North Star + up to 2 Companion Tracks, Accent picker, Goal Phases, Track Cycles, Warm Pause breadcrumbs, Completed Archive gallery, and Domains CRUD.
- **`#manual-log-modal`:** Manual focus block logging with duration presets, posture, and 1–5 rating.
- **`#data-modal`:** Local storage health, vault summary, strict v6 JSON backup export/import/copy + inline Paste JSON drawer, and formula-safe CSV export.
- **`#recovery-modal`:** Non-destructive 10m/15m re-center / urge-slip recovery sprint launcher.
- **`#settings-modal`:** Preferences/Guide modal housing Voice (Calm/Direct), Workspace Panel & Modules, Floor & Rhythm (`Blocks | Minutes`, `Explicit | Relative` Day Modes, `Mo–Su` schedule, Rhythm Seasons), Dayline Hours & Night-Owl cutoff, `Aa` Text Size (`90%`–`120%`), Experience & Flow toggles (Atmosphere, Session Veil, Rest rating prompt), and Rest Rituals & Environment Checklist accordions.

All charts and micro-visuals are pure inline SVG constructed safely via `svgEl()` (no charting library, no HTML string injection).

---

## 4. Runtime & static QA invariants

`python3 build.py --check` enforces all of the following on `dist/pwa/` and `src/`:
- **Strictest TypeScript (`tsc --noEmit`):** Enforces `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noUncheckedSideEffectImports`, `isolatedModules`, `verbatimModuleSyntax`, and `erasableSyntaxOnly` across all 55 `.ts` files (`tsconfig.json` with `types: []`; `tsconfig.tests.json` with `types: ["node"]`, `allowImportingTsExtensions: true`), with zero `any`, `@ts-*`, `!`, or `as unknown as` in `src/ts/`.
- **Compile-time type boundaries:** Nominal branded IDs (`Brand<T, B>`) + branded domain maps (`DaysMap`, `CalendarMap`, `FrictionMap`, `NotesMap`), `DeepReadonly<WorkspaceState>`, exhaustive `assertNever()` union switches, runtime-verified DOM/event narrowing (`byIdAs`, `byIdOrNullAs`, `closestElAs`, `closestFromEventAs`, strict `ElProps`), 7-lane `ScopedDraft<K>` + key-level `mutateDay(day, read)` `*With<R>` `MutateResult<R>` mutators, and a bounded `asRaw` test-adapter ceiling (`<= 23`).
- **Bundle, HTML & CSP security:** Exactly 1 `<style>` and 2 `<script>` blocks (pre-paint theme hint + standalone `esbuild` IIFE with zero `__EKAGRA__` hooks), balanced HTML tags, zero duplicate IDs, valid ARIA/`for` targets, no nested interactive elements, only `http://www.w3.org/2000/svg` as a URL, zero inline `on*=`/`style=`, build-time SHA-256 CSP + Trusted Types (`ekagrapatta-sw`) + COOP in `firebase.json`, zero `.innerHTML`/`eval()`/`document.write()`, and 100% strict equality (`===`/`!==`).
- **Native ESM DAG & layer discipline:** `34` TS runtime / `9` TS type / `9` CSS modules verified directly against ES `import` declarations (`0` circular Tarjan SCCs, `0` upward edges, `0` unresolved imports, `0` unimported value exports, `0` cross-file `let` writes, `03a-store.ts` sole live `let` owner, `0` direct `state.*` writes outside `03a-store`/`05c-storage-engine`, `0` top-level hook registrations outside `15c-wire-hooks.ts`), DOM-free core/storage/timer modules (`02a`, `03`, `03a`, `05a`, `05b`, `05c`, `06`, `07`), persistence-free renderers (`08a`..`12`), unidirectional `events -> actions` (`15a`/`15b`), and exactly one `localStorage.setItem(` call (inside `lsSet`, restricted to `storageScope.liveKey` and `storageScope.devicePrefsKey`).
- **Full QA (`tests/qa_full.py`):** Verifies `APP_VERSION` alignment, `MODAL_IDS` vs. `role="dialog"` symmetry (`6` dialogs), schema extractor symmetry, `data-*` delegate parity (`106` delegates), bidirectional `__EKAGRA__` parity (`417` exports), 368-check WCAG AA contrast across Day/Night/Grayscale (min `4.89:1`), PWA manifest/icon/SW/CSP/Firebase checks, and runs `tests/unit-pure.ts` (`10` suites) + `tests/behavioral.ts` (`80` tests across 8 suites) automatically when `node` is on `PATH`.

---

## 5. Real-device PWA release checklist

Run this 6-step check alongside `python3 build.py --check` before promoting a release via `firebase deploy --only hosting`:

1. **Automated gate & Node suites:** Run `python3 build.py --check` (confirming `0 errors`, `tsc --noEmit` 0 errors, `4/4` pure TS unit tests, and `79/79` Node behavioral tests pass).
2. **Waiting → `Update Ready` lifecycle:** With DevTools **Update on reload** off, open build `v<N>`, deploy `v<N+1>`, confirm **Update Ready** appears without interrupting an active timer, and verify clicking it flushes state and reloads cleanly.
3. **Cold offline launch & reconnect:** Enable **Network → Offline**, reload the installed PWA cold on desktop Chromium and iOS/iPadOS Home Screen, confirm full offline operation, then reconnect and verify `online` update discovery.
4. **Cross-browser CSP & Trusted Types:** Verify zero CSP, COOP, or Trusted Types console errors across Chromium, Firefox, and Safari.
5. **iOS/iPadOS standalone & overnight wake:** Verify status-bar tinting tracks Day/Night/Grayscale (`--paper`), background/reopen mid-timer restores `LIVE_KEY`, locked-screen chimes resume from WebKit `'interrupted'` audio state, and overnight wake advances Today's Dayline and Plan Now markers.
6. **Two-tab `BroadcastChannel` sync & timer safety:** Edit blocks/notes/voice in Tab A (verifying Tab B updates without clobbering active inputs), and start a timer in Tab A while Tab B is running (verifying Tab B pauses cleanly without clearing `ekagrapatta.v6.live`).
