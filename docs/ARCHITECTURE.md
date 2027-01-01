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

`esbuild` compiles the layered runtime ES modules (currently 43) starting at `bootstrap.ts` into a standalone browser IIFE emitted as `app.<hash>.js` (paired with `app.<hash>.css` and an inline pre-paint theme `<script>` in `<head>`). Explicit architectural directory layers (`core` < `storage` < `runtime` < `timer` < `views` < `actions` < `platform` < `events` < `bootstrap`) enforce strict top-down import order (`0` value/type circular Tarjan SCCs, `0` upward layer edges, `0` runtime-exported interfaces/types), verified directly against the TypeScript AST by `tests/ast-audit.ts`.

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
└── ts/                      # 100% strict TypeScript ES modules (8 canonical runtime layers + bootstrap.ts + flat types/)
    ├── types/               # 12 pure zero-runtime-byte TS modules (ids [Brand<T, B>], dom-ids.generated [DomElementMap, ModalDomIdMap, LazyModalId, EagerDom*Id, ModalDom*Id], schema, calendar, selectors, analytics, storage, timer, ui, runtime, platform, index; 0 value/type cycles)
    ├── core/constants.ts      # APP_VERSION, SCHEMA_VERSION, schema caps, storage keys, static branded seeds, presets, defaults, voice copy
    ├── core/utils.ts    # Pure DOM-free utilities: assertNever, isRecord, isReadonlyArray, isOneOf, isValidEntityId, parseEntityId, brandId, typedKeys/typedEntries/typedValues, isValidRating, lsGet/lsSet/lsDel, civil math, formatters, CSV & prefix-overloaded CSPRNG makeId()
    ├── core/dom.ts           # Runtime-checked DOM/SVG builders: eager-only byId/byInput/bySelect/byButton/setActiveTab + onClick/onInput/onChange/onSelectChange, modal-scoped modalDom<M>()/createModalBinder<M>(), byIdOrNull/byIdOrNullAs, validated dataId/attrId/dataDateKey/attrDateKey, DomElement closestEl/closestElAs/closestFromEvent/closestFromEventAs, zero-cast instanceof el(), btnEl(), svgEl(), createScopedListener(), buildRatingPills
    ├── core/schema.ts         # Schema v6 8-slot state, unknown-typed sanitizers, isValidNoteKey()/parseNoteKey(), branded domain maps, exhaustive assertNever() unions, isGoalTerminal() & getBlockDayInterval()
    ├── core/store.ts         # DOM-free sole exported live let store (DeepReadonly<WorkspaceState> state, engine-only getMutableState(), initBootDevicePrefs(), setState, activeDateKey), atomic StoreHooks, getCacheRevToken() & overloaded goal/domain lookups
    ├── core/calendar.ts      # Pure standalone calendar engine: civil math, RRULE/EXDATE expansion, generic packOverlapLanes, open pockets & RFC 5545 .ics
    ├── core/selectors.ts     # Pure v6 selectors, exhaustive FocusBlock summarizer, getDayProjection() & privacy-safe buildWorkspaceSnapshot()
    ├── core/analytics.ts      # buildLedgerDays, computePercentile, computeInsights (recap, band, rhythm, quality, drift)
    ├── storage/diagnostics.ts # Throw-safe, PII-redacted bounded local diagnostics ring buffer (recordDiagnostic, getDiagnostics, clearDiagnostics; zero IDB/DOM dependency)
    ├── storage/scope.ts     # Parameterized StorageScope, profile ID sanitization, ProfileRegistry CRUD & cross-tab isProfileActiveInOtherTab() probe (v3 Profile UI & Drive Sync seam; DOM-free)
    ├── storage/idb.ts       # Entity extractors, device prefs, branded IdbKeyPatch tuples, raw IDB v6 primitives, isRawNoteRow(), runWithDbRetry(), Web Locks (web-lock-fallback diagnostic) & BroadcastChannel transport (postSyncMessage auto-recovery, profile-ping; DOM-free)
    ├── storage/note-repo.ts     # Dedicated noteRepo factory (32-entry LRU, pre-index delete safety, streaming openCursor search/export; DOM-free)
    ├── storage/rollback.ts # Atomic slice snapshot & rollback helpers (cloneBlockSnapshot, cloneDaySnapshot, cloneConfigSnapshot, createSliceRollback; DOM-free)
    ├── storage/dirty-flush.ts # DirtyBag helpers, buildIdbCommitBatch & debounced IDB flush controller (createDirtyFlushController; DOM-free)
    ├── storage/windowed-hydrator.ts # Chunked older-days background hydrator (hydrateOlderDaysLoop, createWindowedDaysHydrator, epoch-guarded cancellable scheduleDeferredHydration; DOM-free)
    ├── storage/remote-sync.ts # Multi-tab targeted patch, full reload & read-only snapshot coordinator (createRemoteSyncCoordinator; DOM-free)
    ├── storage/engine.ts # Lean storage engine orchestrator (createStorageMutations() 7-lane draft mutators + symmetric *With<R> MutateResult<R> parity, 7 per-store revisions incl. 'local', 90d windowed boot, replaceAll/persist diagnostics, onWriteIdle; DOM-free)
    ├── runtime/state.ts        # Encapsulated read-only UI stores (9 private backing stores + invariant-enforcing reducers & resetAllUiStores), minute-aligned calendar guard, armSessionDelete/clearSessionDeleteArm, atomic non-nullable RuntimeHooks & discriminated onBlockEvent()
    ├── runtime/container.ts    # DOM-free L3 AppRuntime lifecycle & teardown coordinator (bound createAppRuntime() facade & tree-shakeable createIsolatedAppRuntime() for tests, resetForProfileSwitch/dispose lifecycle)
    ├── runtime/cues.ts # Leaf browser hardware cues: Screen Wake Lock & Web Audio chime with WebKit 'interrupted' recovery
    ├── timer/fsm.ts             # Pure side-effect-free Timer FSM, 8-variant TimerState builder, createIsolatedTimerAdapter(), elapsed/overtime math, 10%/80% partial evaluator, tick classifier & running/overtime/paused LiveTimerSnapshot parser (DOM-free)
    ├── timer/engine.ts          # Elapsed-anchored Timer runtime orchestration (setInterval, Wake Lock, cues, per-profile running/overtime/paused LIVE_KEY persistence, 'init' action guards, atomic TimerHooks, stepDefaultFocus/stepFocus, non-evicting daily cap & reload restore; DOM-free)
    ├── views/dayline.ts       # Pure-SVG Dayline engine (Ribbon/Studio/Inspector), Energy Tide gutter, Rest spacers, Unscheduled strip, Stream|List & surgical pulse deferral
    ├── views/focus.ts  # Clock ticks/colon pulse, unified stage chrome, Zen mode, Rest Ritual drawer, Goal Strip, floor/panel/log & posture pill
    ├── views/goal-manager.ts # Goal/Track & Domain Manager renderer (5-state lifecycle, Phases, Cycles, Warm Pause & Completed Archive plates)
    ├── views/modals.ts # Symmetric lazy <template> modal mount/reset controller (preserves inert <template>, aborts per-modal listeners on resetMountedModals), Settings & Guide, Data Vault (v3 Profile/Sync UI host) & Manual Quick-Log renderers (.hidden-guarded)
    ├── views/notes.ts   # Notes & Daily Diary drawer with EffectiveNoteTarget union, read-only guard, memoized abortable search & IME-safe textarea sync
    ├── views/insights-charts.ts # Pure SVG chart primitives & formatters (Heatmap, KPIs, Rhythm, Baseline, Focus Quality, Correlations) & insightsChartCache
    ├── views/insights.ts # Insights Recent Reflections, Heatmap selection & renderInsightsView() orchestrator
    ├── views/plan-views.ts # Plan calendar views (Month Matrix, Single-Axis Week Ledger, Horizon Overview Minimap & caches)
    ├── views/plan-sheet.ts # Stationary Plan Day Sheet (Agenda|Hours), progressive-disclosure editors, Week Today pulse, leading-day hydration & renderPlanView()
    ├── views/shell.ts   # applyThemeSurface(), SVG-safe header icon toggles (toggleAttribute), WORKSPACE_VIEWS registry, setWorkspaceView(), synchronous coalesced reactive render scheduler (scheduleReactiveRender, scheduleReactiveSurface, batchUiUpdates, requestGoalManagerInputSync, REACTIVE_SURFACES incl. 'local', voice, design-craft & 4 ReactiveModalSurfaceId modal surfaces), lazy invalidateViews(scopes), dual-voice sync & renderAll()
    ├── actions/focus.ts # Shell modals, Notes/Diary (scratch move & cutoff-aware MD exports), Focus/Guardrails, Today floor, manual log & 'init'/'readonly' ensureWritable() guard
    ├── actions/settings.ts # Settings modal tabs, Voice, Rail, Floor Rhythm/Seasons, Dayline Hours, Aa Text Scale, Design Craft & Rest Rituals/Cues CRUD
    ├── actions/data.ts  # Data Vault modal, CSV/v6 JSON/Diagnostics exports, Backup import, syncDevicePrefsFromStorage() & profileContainer (incl. deleteProfileSafe(); v3 ep-enc-v1 encryption, Drive Sync & Profile Switcher host)
    ├── actions/goals.ts # Goal/Track & Domain 5-state lifecycle, Companion Tracks, Accent picker, Phases/Cycles CRUD & Archive/Warm-Pause actions
    ├── actions/dayline.ts # Focus Dayline sketching, drag/resize/nudge timing, shift-forward & load-into-Focus actions
    ├── actions/plan.ts  # Plan calendar navigation, Horizon minimap, RFC 5545 .ics import/export & Event/Sketch CRUD actions
    ├── platform/pwa.ts       # Launch params, Navigation API + History fallback with typed parseNavSnapshot() boundary, Trusted Types SW & AbortController-backed PWA lifecycle teardown
    ├── events/core.ts   # Unidirectional core + per-modal AbortController event wiring, cross-profile window 'storage' device sync, clearStaleWakeTimer() & teardownModalEvents()
    ├── events/temporal.ts # Unidirectional temporal AbortController event wiring, wireEvents() & teardownDomEvents()
    ├── events/wire-hooks.ts    # Centralized idempotent composition root (wireAppHooks(): atomic StoreHooks, RuntimeHooks, TimerHooks, dispose reset hooks, storage listeners & exhaustive onBlockEvent)
    └── bootstrap.ts      # Calls wireAppHooks() + bindAppRuntime() + initBootDevicePrefs() -> renderAll() -> synchronous wireEvents() -> initPwa() -> startCalendarGuard() -> diagnostic-guarded storage.hydrate()
tests/
├── unit-pure.ts             # Direct pure-module Node 24+ native TS unit tests (core/*, storage/{diagnostics,scope,idb,*}, runtime/container, timer/fsm via module.registerHooks; 14 suites)
├── e2e-smoke.mjs            # Standalone Playwright real-browser smoke (`npx -p playwright`/cached `_npx` resolution, system Chrome fallback, ViewTransition-safe waits, CSP/Trusted Types, 360px/1280px overflow, Focus/Plan/Insights/Notes)
├── harness-entry.ts         # Standalone TS test entry importing core..events, calling wireAppHooks() + bindAppRuntime(createAppRuntime()), and mounting all 416 __EKAGRA__ exports (with runtime/store/storage/noteRepo/timer/UI/caches consolidated under `EP.runtime`) (verified by tsconfig.tests.json)
├── types.ts                 # Shared strict TS contracts (MockElementLike, MockAddEventListenerOptions, SandboxContext, SuiteContext, RegisterSuiteFn), runtime narrowers, brand helpers & bounded asRaw<T>
├── behavioral.ts            # Native Node 24+ TypeScript VM behavioral harness with AbortController/{ signal } support (bundles harness-entry.ts once; runs each of the 88 tests sequentially in a fresh pre-hydrated VmSandbox + AppRuntime with dispose() + smoke-boots dist/pwa/index.html)
├── suites/                  # Strictly typed domain-grouped behavioral test suites (01-schema-storage.ts..08-events.ts; 88 tests)
├── ast-audit.ts             # Compiler-API TypeScript AST architecture, full value+type ESM DAG, single-writer & security audit (Node 24+)
└── qa_full.py               # Compiled-output HTML/CSS/WCAG/delegate/modal/bridge/math/PWA QA suite & 2-wave parallel Node runner orchestrator (invoked by build.py --check)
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
- **Strictest TypeScript (`tsc --noEmit` + `tests/ast-audit.ts`):** Enforces `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noUncheckedSideEffectImports`, `isolatedModules`, `verbatimModuleSyntax`, and `erasableSyntaxOnly` across all 68 `.ts` files (`tsconfig.json` with `types: []`; `tsconfig.tests.json` with `types: ["node"]`, `allowImportingTsExtensions: true`), backed by Compiler-API AST enforcement of zero `any`, `@ts-*`, `!`, `as unknown as`, or loose `==`/`!=` in `src/ts/`.
- **Compile-time type boundaries:** Nominal branded IDs (`Brand<T, B>`) + branded domain maps (`DaysMap`, `CalendarMap`, `FrictionMap`, `NotesMap`), generated `DomElementMap` + per-modal `ModalDomIdMap` (`609` IDs: `364` `EagerDomId` / `245` `LazyDomId` across 6 modals; eager-only `byId`/`byInput`/`bySelect`/`byButton`/`setActiveTab` + modal-scoped `modalDom<M>()`/`createModalBinder<M>()` (`ExactEqual<LazyModalId, ModalId>`), plus `SVGSVGElement`/`SVGSymbolElement`/`HTMLMetaElement`), `DeepReadonly<WorkspaceState>`, exhaustive `assertNever()` union switches, runtime-verified DOM/event narrowing (`byIdOrNullAs`, `closestElAs`, `closestFromEventAs`, strict `ElProps`), 7-lane `ScopedDraft<K>` + key-level `mutateDay(day, read)` `*With<R>` `MutateResult<R>` mutators, and bounded test-cast ceilings (`asRaw <= 23`, suite raw `as <= 10`).
- **Bundle, HTML & CSP security:** 1 inline pre-paint `<script>`, 0 inline `<style>`, and content-hashed external `app.<hash>.css` + `app.<hash>.js` (with zero `__EKAGRA__` hooks), balanced HTML tags, zero duplicate IDs, valid ARIA/`for` targets, no nested interactive elements, only `http://www.w3.org/2000/svg` as a URL (zero protocol-relative `//` URLs), zero inline `on*=`/`style=`, build-time SHA-256 CSP + Trusted Types (`ekagrapatta-sw`) + COOP in `firebase.json`, SW exact `${SCOPE_PATH}sw.js` + OAuth callback bypass (`isOAuthCallback`) + canonical app-shell cache guard (`isCanonicalAppShell`) + 10-hex static runtime cache scoping (`isCacheableStaticAsset`), strict unterminated-token delimiter checks (`build.py:check_js_delimiters`), zero `.innerHTML`/`["innerHTML"]`/`eval()`/`(0,eval)`/`document.write(ln)()`, and 100% strict equality (`===`/`!==`).
- **Native ESM DAG & layer discipline (`tests/ast-audit.ts`):** canonical 8-layer TS runtime + `bootstrap.ts` / flat `types/` / `9` CSS modules verified via directory & layer-prefix governance in the TypeScript Compiler API (`0` value+type circular Tarjan SCCs across all `src/ts/**/*.ts`, `0` upward edges, `0` unresolved imports, `0` runtime-exported interfaces/types, `0` unimported value exports incl. bare `export { ... }`, `0` unused `VOICE_COPY` keys, `0` cross-file `let` writes, `core/store.ts` sole live `let` owner, `0` direct/mutating `state.*` or `Object.assign(state...)` writes outside `core/store`/`storage/engine`, `0` direct UI-store writes outside `runtime/state.ts`, `0` top-level hook registrations outside `events/wire-hooks.ts`, and AST timer-handle teardown governance verifying every module-level `setTimeout`/`setInterval`/`requestAnimationFrame` `let` is cleared on BOTH `dispose` AND `profile-switch` via registered teardown hooks in `events/wire-hooks.ts` or `runtime/container.ts`), DOM-free core/storage/runtime/timer modules (incl. `storage/{diagnostics,scope}`, `timer/fsm`, and zero `window.*`/`globalThis.*` DOM leaks), persistence-free renderers (`views/*`) & unidirectional `events -> actions` (`events/{core,temporal}`, blocking `storage.mutate*`/`storage.replaceAll`/`noteRepo.{save,deleteMany}`/`storage.notes.*`), and exactly one `localStorage.setItem(` call (inside `lsSet`, restricted to `storage.getScope().liveKey`, `storageScope.devicePrefsKey`, and `storageScope.profilesKey`).
- **Compiled-output QA (`tests/qa_full.py`):** Verifies `APP_VERSION` alignment, `MODAL_IDS` vs. `role="dialog"` & lazy `<template>` symmetry (`6` dialogs / `6` templates), `data-*` delegate parity, bidirectional `__EKAGRA__` parity (`416` exports), 368-check WCAG AA contrast across Day/Night/Grayscale (min `4.89:1`), HTML/CSS/PWA/math invariants, and orchestrates `tests/ast-audit.ts`, `tests/unit-pure.ts` (`14` suites), and `tests/behavioral.ts` (`88` tests across 8 suites) automatically when `node` is on `PATH`.

---

## 4b. v3 Architecture Launchpad Seams

`epva185` intentionally establishes clean, zero-churn extension seams for the v3 roadmap without adding speculative runtime code:

| v3 Capability | Designated Module / Store Seam | Existing Foundation in `epva185` |
| --- | --- | --- |
| **Client-Side Encrypted Backups (`ep-enc-v1`)** | `src/ts/storage/crypto.ts` (L2 storage, Web Crypto `crypto.subtle`) + `src/ts/actions/data.ts` | `buildBackupPayload()`, `hasEkagraBackupSignature()`, `applyBackupJsonText()`, and lock-serialized `storage.replaceAll()`. |
| **Manual Google Drive Sync** | `src/ts/platform/sync-drive.ts` (L7 platform) + `meta:'sync'` record in `STORE_META` (`storage/idb.ts`) | `STORE_META` (`keyPath: 'key'`) accepts `'sync'` with zero IDB version bump; `storage/scope.ts` isolates per-profile sync metadata; `sw.template.js` bypasses OAuth callbacks (`isOAuthCallback`) and guards shell caching (`isCanonicalAppShell`); `batchUiUpdates()` coalesces multi-slice pulls into one DOM flush. |
| **Multi-Profile Switcher UI** | `src/ts/actions/data.ts` (`profileContainer`) + `src/ts/views/modals.ts` (`#data-modal`) | `src/ts/storage/scope.ts` (`createStorageScope`, `ProfileRegistry` CRUD, `isProfileActiveInOtherTab()`), `profileContainer.deleteProfileSafe()`, paused-timer `LIVE_KEY` persistence, cross-profile `storage` device-pref sync, `storage.rebindScope()`, `AppRuntime.resetForProfileSwitch()`, and leak-free `AbortController` teardown. |
| **Plans, Spaced Revision & Markdown Notes** | `block.ref`, `onBlockEvent()` (`workspace:replaced` / `block:*`), `noteRepo` | Pure `timer/fsm.ts`, `getDayProjection().cues[]`, privacy-filtered `buildWorkspaceSnapshot()`, and `!body.trim()` note whitespace parity. |

---

## 5. Real-device PWA release checklist

Run this 6-step check alongside `python3 build.py --minify --check --e2e` (`npm run check:release`) before promoting a release via `firebase deploy --only hosting`:

1. **Automated gate & Node suites:** Run `python3 build.py --check` (confirming `0 errors`, `tsc --noEmit` 0 errors, `tests/ast-audit.ts` 0 errors, `14/14` pure TS unit tests, `88/88` Node behavioral tests, and `npm run check:release` Playwright E2E + computed-style checks pass).
2. **Waiting → `Update Ready` lifecycle:** With DevTools **Update on reload** off, open build `v<N>`, deploy `v<N+1>`, confirm **Update Ready** appears without interrupting an active timer, and verify clicking it flushes state and reloads cleanly.
3. **Cold offline launch & reconnect:** Enable **Network → Offline**, reload the installed PWA cold on desktop Chromium and iOS/iPadOS Home Screen, confirm full offline operation, then reconnect and verify `online` update discovery.
4. **Cross-browser CSP & Trusted Types:** Verify zero CSP, COOP, or Trusted Types console errors across Chromium, Firefox, and Safari.
5. **iOS/iPadOS standalone & overnight wake:** Verify status-bar tinting tracks Day/Night/Grayscale (`--paper`), background/reopen mid-timer restores `LIVE_KEY`, locked-screen chimes resume from WebKit `'interrupted'` audio state, and overnight wake advances Today's Dayline and Plan Now markers.
6. **Two-tab `BroadcastChannel` sync, cross-profile prefs & timer safety:** Edit blocks/notes/voice in Tab A (verifying Tab B updates without clobbering active inputs), toggle Theme/Sound across tabs (verifying `<svg>` header icons flip and `window 'storage'` syncs across profiles), pause a timer and reload (verifying paused `LIVE_KEY` restoration), and start a timer in Tab A while Tab B is running (verifying Tab B pauses cleanly without overwriting Tab A's running `ekagrapatta.v6.live`).
