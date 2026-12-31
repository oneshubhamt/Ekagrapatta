# Architecture

**Ekagra Patta** uses a 100% strict TypeScript ES module source tree (`src/ts/core/`, `storage/`, `runtime/`, `timer/`, `views/`, `actions/`, `platform/`, `events/`, `types/`, and `bootstrap.ts`) alongside modular HTML and CSS with strictly zero runtime dependencies, compiled by [`build.py`](../build.py) into a 100% offline, Firebase-ready Progressive Web App bundle (`dist/pwa/`).

---

## 1. Build pipeline & module graph

`build.py` reads [`src/index.template.html`](../src/index.template.html), collects `src/css/*.css`, bundles [`src/ts/bootstrap.ts`](../src/ts/bootstrap.ts) via `esbuild` (`--format=iife`, ES2023, browser target) into a standalone IIFE, runs `tsc --noEmit` on `tsconfig.json` and `tsconfig.tests.json`, resolves `{{CSS}}` and `{{JS}}` to emit `dist/pwa/` (`index.html`, content-hashed `app.<hash>.css` & `app.<hash>.js`, `manifest.webmanifest`, content-hashed `sw.js`, `icons/*`), and keeps `firebase.json` CSP locked to `style-src 'self'` + the single pre-paint `<script>` SHA-256 hash.

```mermaid
flowchart LR
  tpl["src/index.template.html"]
  css["src/css/01..08-*.css"]
  ts["src/ts/{core,storage,runtime,timer,views,actions,platform,events,types} + bootstrap.ts"]
  bld["build.py (Python 3 + esbuild IIFE)"]
  pwa["src/pwa/ (manifest, sw, icons)"]
  out["dist/pwa/ (index.html, app.<hash>.css/js, manifest, sw.js, icons)"]
  qa["tsc --noEmit + build.py QA + qa_full.py + ast-audit.ts + unit-pure.ts + behavioral.ts"]

  tpl --> bld
  css --> bld
  ts --> bld
  pwa --> bld
  bld --> out
  out --> qa
```

`esbuild` compiles all 39 runtime ES modules starting at `bootstrap.ts` into a standalone browser IIFE emitted as `app.<hash>.js` (paired with `app.<hash>.css` and an inline pre-paint theme `<script>` in `<head>`). Explicit architectural directory layers (`core` < `storage` < `runtime` < `timer` < `views` < `actions` < `platform` < `events` < `bootstrap`) enforce strict top-down import order (`0` circular Tarjan SCCs, `0` upward layer edges), verified directly against ES `import` statements by `tests/qa_full.py`.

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
└── ts/                      # 100% strict TypeScript ES modules (39 runtime modules organized by layer + 10 type modules in types/)
    ├── types/               # 10 pure zero-runtime-byte TS modules (ids [Brand<T, B>], dom-ids.generated [DomElementMap], schema, calendar, selectors, analytics, storage, ui, platform, index)
    ├── core/constants.ts      # APP_VERSION, SCHEMA_VERSION, schema caps, storage keys, static branded seeds, presets, defaults, voice copy
    ├── core/utils.ts    # Pure DOM-free utilities: assertNever, isRecord, isReadonlyArray, isOneOf, isValidEntityId, parseEntityId, brandId, typedKeys/typedEntries/typedValues, isValidRating, lsGet/lsSet/lsDel, civil math, formatters, CSV & prefix-overloaded CSPRNG makeId()
    ├── core/dom.ts           # Runtime-checked DOM/SVG builders: byId/byIdAs/byIdOrNullAs, byInput/bySelect/byTextArea/byButton, onClick/onInput/onTextAreaInput/onChange/onSelectChange, validated dataId/attrId/dataDateKey/attrDateKey, DomElement closestEl/closestElAs/closestFromEvent/closestFromEventAs, zero-cast instanceof el(), svgEl, buildRatingPills
    ├── core/schema.ts         # Schema v6 8-slot state, unknown-typed sanitizers, isValidNoteKey()/parseNoteKey(), branded domain maps, exhaustive assertNever() unions, isGoalTerminal() & getBlockDayInterval()
    ├── core/store.ts         # DOM-free sole exported live let store (DeepReadonly<WorkspaceState> state, engine-only getMutableState(), initBootDevicePrefs(), setState, activeDateKey), atomic StoreHooks, getCacheRevToken() & overloaded goal/domain lookups
    ├── core/calendar.ts      # Pure standalone calendar engine: civil math, RRULE/EXDATE expansion, generic packOverlapLanes, open pockets & RFC 5545 .ics
    ├── core/selectors.ts     # Pure v6 selectors, exhaustive FocusBlock summarizer, getDayProjection() & privacy-safe buildWorkspaceSnapshot()
    ├── core/analytics.ts      # buildLedgerDays, computePercentile, computeInsights (recap, band, rhythm, quality, drift)
    ├── storage/idb.ts   # Parameterized StorageScope, entity extractors, branded IdbKeyPatch tuples, raw IDB v6 primitives, isRawNoteRow(), runWithDbRetry(), Web Locks & BroadcastChannel transport (DOM-free)
    ├── storage/note-repo.ts     # Dedicated noteRepo factory (32-entry LRU, pre-index delete safety, streaming openCursor search/export; DOM-free)
    ├── storage/rollback.ts # Atomic slice snapshot & rollback helpers (cloneBlockSnapshot, cloneDaySnapshot, cloneConfigSnapshot, createSliceRollback; DOM-free)
    ├── storage/dirty-flush.ts # DirtyBag helpers, buildIdbCommitBatch & debounced IDB flush controller (createDirtyFlushController; DOM-free)
    ├── storage/windowed-hydrator.ts # Chunked older-days background hydrator (hydrateOlderDaysLoop, createWindowedDaysHydrator; DOM-free)
    ├── storage/remote-sync.ts # Multi-tab targeted patch, full reload & read-only snapshot coordinator (createRemoteSyncCoordinator; DOM-free)
    ├── storage/engine.ts # Lean storage engine orchestrator (7 draft-injected mutation lanes + symmetric *With<R> MutateResult<R> parity, per-store revisions, 90d windowed boot, onWriteIdle; DOM-free)
    ├── runtime/state.ts        # Encapsulated read-only UI stores (9 private backing stores + invariant-enforcing reducers & resetAllUiStores), minute-aligned calendar guard, armSessionDelete/clearSessionDeleteArm, atomic non-nullable RuntimeHooks & discriminated onBlockEvent()
    ├── runtime/container.ts    # DOM-free L3 AppRuntime container (bound live facade & isolated multi-instance runtimes, resetForProfileSwitch/dispose lifecycle)
    ├── runtime/cues.ts # Leaf browser hardware cues: Screen Wake Lock & Web Audio chime with WebKit 'interrupted' recovery
    ├── timer/engine.ts          # DOM-free elapsed-anchored Timer FSM (exhaustive TimerAction switch, Readonly<TimerState>), atomic non-nullable TimerHooks, stepDefaultFocus/stepFocus, 10%/80% partial blocks, non-evicting daily cap, activeBlockId & reload restore
    ├── views/dayline.ts       # Pure-SVG Dayline engine (Ribbon/Studio/Inspector), Energy Tide gutter, Rest spacers, Unscheduled strip, Stream|List & surgical pulse deferral
    ├── views/focus.ts  # Clock ticks/colon pulse, unified stage chrome, Zen mode, Rest Ritual drawer, Goal Strip, floor/panel/log & posture pill
    ├── views/goal-manager.ts # Goal/Track & Domain Manager renderer (5-state lifecycle, Phases, Cycles, Warm Pause & Completed Archive plates)
    ├── views/modals.ts # Lazy <template> modal mount controller (ensureModalMounted, isModalMounted, registerModalMountHooks), Settings & Guide, Data Vault & Manual Quick-Log renderers (.hidden-guarded)
    ├── views/notes.ts   # Notes & Daily Diary drawer with EffectiveNoteTarget union, read-only guard, memoized abortable search & IME-safe textarea sync
    ├── views/insights-charts.ts # Pure SVG chart primitives & formatters (Heatmap, KPIs, Rhythm, Baseline, Focus Quality, Correlations) & insightsChartCache
    ├── views/insights.ts # Insights Recent Reflections, Heatmap selection & renderInsightsView() orchestrator
    ├── views/plan-views.ts # Plan calendar views (Month Matrix, Single-Axis Week Ledger, Horizon Overview Minimap & caches)
    ├── views/plan-sheet.ts # Stationary Plan Day Sheet (Agenda|Hours), progressive-disclosure editors, Week Today pulse, leading-day hydration & renderPlanView()
    ├── views/shell.ts   # applyThemeSurface(), WORKSPACE_VIEWS registry, setWorkspaceView(), store-driven coalesced reactive render scheduler (scheduleReactiveRender, batchUiUpdates, REACTIVE_SURFACES, sync/microtask flush), lazy invalidateViews(scopes), dual-voice sync & renderAll()
    ├── actions/focus.ts # Shell modals, Notes/Diary (scratch move & cutoff-aware MD exports), Focus/Guardrails, Today floor & manual log actions
    ├── actions/manage.ts # Settings prefs, Floor Rhythm/Seasons, Dayline Hours, Rest Rituals/Cues CRUD, CSV & v6 JSON backups
    ├── actions/goals.ts # Goal/Track & Domain 5-state lifecycle, Companion Tracks, Accent picker, Phases/Cycles CRUD & Archive/Warm-Pause actions
    ├── actions/dayline.ts # Focus Dayline sketching, drag/resize/nudge timing, shift-forward & load-into-Focus actions
    ├── actions/plan.ts  # Plan calendar navigation, Horizon minimap, RFC 5545 .ics import/export & Event/Sketch CRUD actions
    ├── platform/pwa.ts       # Launch params, Navigation API + History fallback (isNavSnapshot, isFallbackNavHistoryState, classifyNavTransition), Trusted Types SW & PWA lifecycle
    ├── events/core.ts   # Unidirectional core event wiring (Header, Timer, Notes, Goals, Guardrails, Settings, Global wake/resume & lifecycle)
    ├── events/temporal.ts # Unidirectional temporal event wiring (Dayline drag/resize, Plan calendar & Insights charts)
    ├── events/wire-hooks.ts    # Centralized idempotent composition root (wireAppHooks(): atomic StoreHooks, RuntimeHooks, TimerHooks, pulse handlers, storage listeners & exhaustive onBlockEvent)
    └── bootstrap.ts      # Calls wireAppHooks() + initBootDevicePrefs() before first render, wires events, launch params, PWA/Navigation init, calendar guard & guarded hydrate()
tests/
├── unit-pure.ts             # Direct pure-module Node 24+ native TS unit tests (core/*, storage/*, and runtime/container via module.registerHooks; 13 suites)
├── e2e-smoke.mjs            # Standalone Playwright real-browser smoke (CSP/Trusted Types, 360px/1280px overflow, Focus/Plan/Insights/Notes)
├── harness-entry.ts         # Standalone TS test entry importing core..events, calling wireAppHooks() + bindAppRuntime(createAppRuntime()), and mounting all 417 __EKAGRA__ exports (with runtime/store/storage/noteRepo/timer/UI/caches consolidated under `EP.runtime`) (verified by tsconfig.tests.json)
├── types.ts                 # Shared strict TS contracts (MockElementLike, SandboxContext, SuiteContext, RegisterSuiteFn), runtime narrowers, brand helpers & bounded asRaw<T>
├── behavioral.ts            # Native Node 24+ TypeScript VM behavioral harness (compiles harness-entry.ts into a reusable vm.Script once; runs each test in a fresh VmSandbox + AppRuntime with dispose() + smoke-boots dist/pwa/index.html)
├── suites/                  # Strictly typed domain-grouped behavioral test suites (01-schema-storage.ts..08-events.ts; 83 tests)
├── ast-audit.ts             # Compiler-API TypeScript AST architecture, ESM DAG, single-writer & security audit (Node 24+)
└── qa_full.py               # Lean HTML/CSS/WCAG/delegate/PWA QA suite & Node runner orchestrator (invoked by build.py --check)
```

---

## 3. UI surfaces & modal contracts

Top-level views inside `<main>`:
- **`#main-view-plan`:** Single-screen Plan workspace pairing `Month | Week` (row-anchored `clip-path` View Transitions) with a stationary sticky Day Sheet (`#plan-day-sheet`: `Agenda | Hours` Day Studio, Day Rhythm pill, chronological stream with `"earlier"` / `"Shift"`, Open Runway pockets, 1-line headline + Diary link, progressive-disclosure Event/Block composers), collapsible `3m | 6m | 12m` Horizon Arcs, recurring local events (`Timed | Point | All-day`, `EXDATE`), and RFC 5545 `.ics` import/export.
- **`#main-view-focus`:** Goal/Track focus strip (`#goal-strip-section`), unified Focus / Active Rest stage (`#session-stage` with `Take Rest` / `← Focus`, interval tuner, `Zen`, Rest Ritual card + `Switch` drawer, Floor Dock), collapsible `#readiness-panel` (Posture, Recovery Sprint & Wins, Daytime Sleep Guard, Environment Checklist), and Today's interactive Dayline (`#today-dayline-card`, `Stream | List`).
- **`#main-view-insights`:** Period synthesis (`#ins-synthesis`), KPI cards with SVG micro-charts, Goal/Track allocation, 30/90-day Heatmap + Recent Reflections (`Inspect in Plan →`), 14-day Baseline (`p25`–`p75`), Focus Rhythm (`By Hour` + rolling 90-day `computeEnergyTide()` | `Mon–Sun`), Planned vs. Actual (`#ins-plan-actual-card`), Focus Quality, Habit Correlations, and Domain Staleness Radar.

Modal / drawer dialogs (`MODAL_IDS` in `src/ts/actions/focus.ts` — checked for exact symmetry against `role="dialog"` by `tests/qa_full.py`):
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
- **Strictest TypeScript (`tsc --noEmit` + `tests/ast-audit.ts`):** Enforces `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noUncheckedSideEffectImports`, `isolatedModules`, `verbatimModuleSyntax`, and `erasableSyntaxOnly` across all 62 `.ts` files (`tsconfig.json` with `types: []`; `tsconfig.tests.json` with `types: ["node"]`, `allowImportingTsExtensions: true`), backed by Compiler-API AST enforcement of zero `any`, `@ts-*`, `!`, `as unknown as`, or loose `==`/`!=` in `src/ts/`.
- **Compile-time type boundaries:** Nominal branded IDs (`Brand<T, B>`) + branded domain maps (`DaysMap`, `CalendarMap`, `FrictionMap`, `NotesMap`), `DeepReadonly<WorkspaceState>`, exhaustive `assertNever()` union switches, runtime-verified DOM/event narrowing (`byIdAs`, `byIdOrNullAs`, `closestElAs`, `closestFromEventAs`, strict `ElProps`), 7-lane `ScopedDraft<K>` + key-level `mutateDay(day, read)` `*With<R>` `MutateResult<R>` mutators, and a bounded `asRaw` test-adapter ceiling (`<= 23`).
- **Bundle, HTML & CSP security:** 1 inline pre-paint `<script>`, 0 inline `<style>`, and content-hashed external `app.<hash>.css` + `app.<hash>.js` (with zero `__EKAGRA__` hooks), balanced HTML tags, zero duplicate IDs, valid ARIA/`for` targets, no nested interactive elements, only `http://www.w3.org/2000/svg` as a URL, zero inline `on*=`/`style=`, build-time SHA-256 CSP + Trusted Types (`ekagrapatta-sw`) + COOP in `firebase.json`, zero `.innerHTML`/`eval()`/`document.write()`, and 100% strict equality (`===`/`!==`).
- **Native ESM DAG & layer discipline (`tests/ast-audit.ts`):** `39` TS runtime / `10` TS type / `9` CSS modules verified via the TypeScript Compiler API (`0` circular Tarjan SCCs, `0` upward edges, `0` unresolved imports, `0` unimported value exports, `0` cross-file `let` writes, `core/store.ts` sole live `let` owner, `0` direct `state.*` writes outside `core/store`/`storage/engine`, `0` direct UI-store writes outside `runtime/state.ts`, `0` top-level hook registrations outside `events/wire-hooks.ts`), DOM-free core/storage/runtime/timer modules, persistence-free renderers (`views/*`), unidirectional `events -> actions` (`events/{core,temporal}`), and exactly one `localStorage.setItem(` call (inside `lsSet`, restricted to `storage.getScope().liveKey`, `storageScope.devicePrefsKey`, and `storageScope.profilesKey`).
- **Full QA (`tests/qa_full.py`):** Verifies `APP_VERSION` alignment, `MODAL_IDS` vs. `role="dialog"` & lazy `<template>` symmetry (`6` dialogs / `6` templates), `data-*` delegate parity (`106` delegates), bidirectional `__EKAGRA__` parity (`417` exports), 368-check WCAG AA contrast across Day/Night/Grayscale (min `4.89:1`), PWA manifest/icon/SW/CSP/Firebase checks, and orchestrates `tests/ast-audit.ts`, `tests/unit-pure.ts` (`13` suites), and `tests/behavioral.ts` (`83` tests across 8 suites) automatically when `node` is on `PATH`.

---

## 5. Real-device PWA release checklist

Run this 6-step check alongside `python3 build.py --minify --check --e2e` (`npm run check:release`) before promoting a release via `firebase deploy --only hosting`:

1. **Automated gate & Node suites:** Run `python3 build.py --check` (confirming `0 errors`, `tsc --noEmit` 0 errors, `tests/ast-audit.ts` 0 errors, `12/12` pure TS unit tests, `80/80` Node behavioral tests, and `npm run check:release` Playwright E2E + computed-style checks pass).
2. **Waiting → `Update Ready` lifecycle:** With DevTools **Update on reload** off, open build `v<N>`, deploy `v<N+1>`, confirm **Update Ready** appears without interrupting an active timer, and verify clicking it flushes state and reloads cleanly.
3. **Cold offline launch & reconnect:** Enable **Network → Offline**, reload the installed PWA cold on desktop Chromium and iOS/iPadOS Home Screen, confirm full offline operation, then reconnect and verify `online` update discovery.
4. **Cross-browser CSP & Trusted Types:** Verify zero CSP, COOP, or Trusted Types console errors across Chromium, Firefox, and Safari.
5. **iOS/iPadOS standalone & overnight wake:** Verify status-bar tinting tracks Day/Night/Grayscale (`--paper`), background/reopen mid-timer restores `LIVE_KEY`, locked-screen chimes resume from WebKit `'interrupted'` audio state, and overnight wake advances Today's Dayline and Plan Now markers.
6. **Two-tab `BroadcastChannel` sync & timer safety:** Edit blocks/notes/voice in Tab A (verifying Tab B updates without clobbering active inputs), and start a timer in Tab A while Tab B is running (verifying Tab B pauses cleanly without clearing `ekagrapatta.v6.live`).
