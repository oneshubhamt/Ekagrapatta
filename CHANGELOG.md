# Changelog

All notable changes to **Ekagra Patta** (*ekāgra-paṭṭa*) are documented here. Release tags use `epv<tag>` (`APP_VERSION = '<tag>'`).

## va156 (`epva156`, `SCHEMA_VERSION = 6`) — Comprehensive `va112`→`va155` Audit Remediation

Resolves the **1 BLOCKER**, all **6 REGRESSIONs**, and all material **RISK** / **MINOR** items from the `va112`→`va155` differential regression audit:

- **Multi-Profile Scope Isolation & Disposed-Transport Guards (`05a-storage-idb.ts`, `05b-note-repo.ts`, `05c-storage-engine.ts` — B-1, Risks #1–#3, #10, M-12–M-14):** Added `disposed` flags to `createIdbConnectionManager()` and `createSyncChannelBridge()` (preventing disposed-DB resurrection and post-dispose channel reopens), `scopeEpoch` + captured `opTransport` guards across `hydrateUnlocked()`, `syncFromRemoteUnlocked()`, `flushNowUnlocked()`, `flushLocalNowUnlocked()`, `hydrateOlderDays()`, and `reconcileRemoteFullNotes()`, explicit `resolveExplicitProfileId()` rejecting punctuation-only IDs (`'!!!'`), `writeProfileRegistry()` return gating, abort-on-failed-flush protection in `rebindScope()`, preserved device prefs and stable per-tab `tabId` across `rebindScope()` (avoiding redundant remote-timer probe timeouts when returning to a profile in the same tab), guarded single-slot `Unsubscribe` handles, and skipped phantom `days.delete` queueing when a newly created day remains pristine.
- **Live UI & Midnight-Rollover Fixes (`src/css/02-base.css`, `06-runtime.ts`, `07-timer.ts`, `12-render-shell.ts`, `13a`, `13b`, `13c`, `13e`, `15a`, `15c` — R-1–R-6, Risks #5–#7, #9, M-1–M-10):** Raised `.swatch.swatch-tide, .dl-swatch.dl-swatch-tide` specificity to fix the 90-Day Tide / Dayline Rhythm legend pill cascade regression; reconciled `mlUi.goalId`/`domainId` and all modal/inline sub-editors in `reconcileUiSelectionsAfterSync()` + `saveManualLog()` + `ml-domain-chips`; made `buildTimerState()` lazy for `startedDateKey`/`segmentStartedAt` and resolved `idleStartDateKey` before snapshotting `timerState` in `START`; added non-destructive `detachTimerForProfileSwitch()` and active-element blur in `switchProfile()` so running timers survive profile switches and focused headlines never bleed across profiles; suppressed unhandled `ViewTransition.ready`/`updateCallbackDone` rejections; added no-op guards in `13c` and headline flush/clear parity across view transitions and `workspace:replaced`.
- **Production Minifier & Verification Hardening (`build.py`, `tests/` — Risk #11):** Hardened `minify_css()` for adjacent token comments (`1fr/*c*/1fr`) and empty custom properties (`--x: ;`), extended `build.py --minify --check` to verify zero external URLs, zero `__EKAGRA__` / unsafe DOM sinks, and the 1-`localStorage.setItem` boundary directly on the minified output, and added targeted regression tests for **B-1**, **R-2**, **R-3**, **R-4**, **R-5**, **R-6**, and **Risks #1/#2** across `unit-pure.ts` and Suites `01`, `02`, `04`.

## va155 (`epva155`, `SCHEMA_VERSION = 6`) — Modal Replacement Focus Fix & Residual Edge-Case Hardening

Targeted soundness fix resolving one regression introduced in `epva154` plus four minor residual edge cases:

- **Restored Modal-to-Modal Focus Trigger Preservation (`13a-actions-focus.ts`, `13b-actions-manage.ts`, `tests/suites/08-events.ts`):** Restored `closeModal()` so `{ skipFocusRestore: true }` during `openModal()` modal replacement preserves `lastFocusedModalTrigger`, and exported `clearLastFocusedModalTrigger()` for explicit teardown inside `profileContainer.switchProfile()` (preventing cross-profile focus bounce without losing trigger focus on chained modals).
- **Residual Edge-Case Polish (`13a`, `13d`, `13e`, `15a`):** Added no-op short-circuit to `toggleFrictionRule()`, flushed pending debounced day headlines before view switches in `loadPlannedBlockIntoFocus()` and `openPlanForDate()`, cleared `planUi.evtDraftGoalId` inside `togglePlanEvtMore()`, lifted `focusHeadlineDateKey` so `resetFocusHeadlineDirty()` clears it on `workspace:replaced`, and updated `tests/suites/07-plan.ts` (Test 52c) to re-read the immutable cloned `CalendarEvent` from `state.calendar` after `skipCalendarEventOccurrence()`.

## va154 (`epva154`, `SCHEMA_VERSION = 6`) — Regression Hardening Pass (`epva141` → `epva153` Audit)

Surgical bug-fix pass resolving all 6 regressions and edge cases surfaced by a full 5-pass regression analysis against `epva141`:

- **Eliminated Phantom Empty `DayRecord` Creation & No-Op IDB Writes (`07-timer.ts`, `13d-actions-dayline.ts`):** Pre-validated target existence, unchanged timing values, and `MAX_BLOCKS_PER_DAY` caps against `state.days[key]` before entering `storage.mutateDayWith()` in `deletePlannedBlock()`, `removeRestBlock()`, `updatePlannedBlockTiming()`, `upsertPlannedBlock()`, and `logRestBlock()`.
- **Post-Sync UI Selection Reconciliation (`13a-actions-focus.ts`, `15c-wire-hooks.ts`):** Added `reconcileUiSelectionsAfterSync()` (invoked after `maybeApplyRemoteSync()` and on `workspace:replaced`) so deleted blocks, trimmed rest rituals, removed domains, or removed goals never leave stale invisible selection/drawer flags swallowing `Escape`.
- **Lossless Headline Flush & Dirty-Flag Teardown (`14-platform.ts`, `15a-events-core.ts`, `15b-events-temporal.ts`, `15c-wire-hooks.ts`):** Flushed pending debounced day headlines before leaving Plan via `Escape`, nav tabs, or History/Navigation API transitions; reset `focusHeadlineDirty` and `planHeadlineDirtyKey` on `workspace:replaced`; cleared `lastFocusedModalTrigger` unconditionally once all modals close.
- **Multi-Tab Profile Delete Guard & Editor Consistency (`13b-actions-manage.ts`, `13c-actions-goals.ts`, `13e-actions-plan.ts`, `15a`, `15b`):** Guarded `profileContainer.deleteProfile()` against deleting the current tab's live bound `storage.getScope().profileId`, aligned `getSelectedGoal()` fallback across `13c`/`15a` with `09a`, cleared `planUi.evtDraftGoalId` on goal-select/time-mode changes, and added targeted regression tests in `tests/suites/01`, `05`, and `08`.

## va153 (`epva153`, `SCHEMA_VERSION = 6`) — CSS & SVG Deduplication and Production `--minify` Mode

Focused asset-size and production-bundle pass reducing shipped HTML/CSS footprint with zero visual or runtime behavior change:

- **Cascade-Safe Semantic CSS Deduplication (`src/css/02-base.css`–`08-responsive.css`):** Consolidated repeated semantic tone blocks (`--terra-soft`/`--sage-soft`/`--sage` active/fill tones), wrapped flex action rows, micro-typography, hairline dividers, shared SVG rules, and responsive `@media` column collapses while preserving exact specificity/source-order precedence for overlapping states (`.rest-hero.is-overtime`, `.ledger-cell.is-progress`, `.text-scale-val.is-custom`).
- **Shared SVG Close-Icon Sprite (`src/index.template.html`, `src/css/02-base.css`):** Replaced all 6 identical inline close-icon `<svg>` blocks with `<svg class="icon" aria-hidden="true"><use href="#ico-close"></use></svg>` backed by a single WebKit-safe `.svg-sprite` `<symbol id="ico-close">` (`-708 B`).
- **Production `--minify` Pipeline (`build.py`, `package.json`, `README.md`):** Added opt-in `python3 build.py --minify` (`npm run build:prod`) combining `esbuild --minify` with stdlib token-safe `minify_css()` and layout-safe `minify_html()`, recalculating Firebase CSP SHA-256 and SW cache hashes while keeping unminified static/behavioral QA verification intact under `--check`. Aligned `AGENTS.md` ask-first `SCHEMA_VERSION` note to `6`.

## va152 (`epva152`, `SCHEMA_VERSION = 6`) — CLEER Size Consolidation, Duplication Removal & Lifecycle Bug Fixes

Focused consolidation and soundness pass cutting runtime JS bloat and archival sprawl while fixing 5 verified edge-case bugs:

- **Bug Fixes (`14-platform.ts`, `15a-events-core.ts`, `13b-actions-manage.ts`, `13c-actions-goals.ts`, `08a-dayline.ts`, `README.md`):**
  - Flushed pending debounced day headlines inside `visibilitychange` (`document.hidden`) and PWA `flushAndReload()` so headlines are never lost on mobile tab suspension or Service Worker reload (verified in `tests/suites/08-events.ts`).
  - Passed `skipFocusRestore: true` when closing modals during `profileContainer.switchProfile()` to prevent cross-profile focus bounce; pre-validated phase/cycle targets in `13c-actions-goals.ts` before `storage.mutateGoalWith()` to prevent no-op `clock.seq` bumps; guarded `${state.workspace.activeDomainId || ''}` in `buildDaylinePulseKey()`; fixed the final `v5` mention in `README.md`.
- **Runtime JS Consolidation (`07-timer.ts`, `03-schema.ts`, `06-runtime.ts`, `10-render-notes.ts`, `13a`, `13b`, `16`):**
  - Consolidated all 15 hand-repeated `TimerState` object literals in `07-timer.ts` onto the single invariant-enforcing `buildTimerState()` / `patchTimerState()` path and retired dead `keepRecovery` (~11 KB / ~240 L reduction in shipped JS with identical 8-variant union compile-time guarantees).
  - Extracted shared `syncOrRestoreTimerAfterHydrate()` (`07-timer.ts`, deduplicating `13b` & `16`), `createDefaultDevicePrefs()` (`03-schema.ts`), `resetSettingsSubpanels()` (`06-runtime.ts`, deduplicating `06` & `13a`), and `resetNotesSearchState()` (`10-render-notes.ts`, deduplicating 3 blocks).
- **Changelog Hygiene (`CHANGELOG.md`):** Condensed `va141`–`va150` patch history into concise milestone summaries (~25 KB repo trim).

## va151 (`epva151`, `SCHEMA_VERSION = 6`) — Key-Isolated `mutateGoal` / `mutateCalendarEvent`, Orphan Profile Cleanup & E2E Hydration Fix

- Added key-isolated `storage.mutateGoal()` / `mutateGoalWith<R>()` (O(1) single-goal rollback snapshot; migrated all 12 single-goal sites in `13c-actions-goals.ts`) and `storage.mutateCalendarEvent()` (cloned single-event upsert/delete/abort; migrated all 3 single-event sites in `13e-actions-plan.ts`), locked in `BrandedIdNominalCheck`, `tests/qa_full.py`, and `tests/suites/04-ui-actions.ts`.
- Updated `removeProfileEntry()` (`05a-storage-idb.ts`) to delete orphaned `ekagrapatta.v6.<profileId>.live` keys and invoke `indexedDB.deleteDatabase(scope.dbName)` best-effort; hardened `tests/e2e-smoke.mjs` hydration/button waits; aligned Data Vault badge & docs to IndexedDB v6; narrowed 8 redundant `| null | undefined` parameters in `02a`/`08a`.

## Clean-Slate Schema v6, Discriminated `TimerState` Union & Multi-Profile Containerization (`va145`–`va150`, `SCHEMA_VERSION = 6`)

- **Schema v6 / IDB v6 (`va145`):** Bumped `SCHEMA_VERSION = 6`, `IDB_VERSION = 6`, `BackupPayloadV6`, and `ekagrapatta.v6.*` keys; retired all 25 `| ''` branded-ID & civil-date sentinels to `| null`; omitted null `goalId`/`domainId` in sparse `extractBlock()`.
- **8-Variant Discriminated `TimerState` Union (`va146`):** Replaced flat 17-field `TimerState` with `FocusTimerState | RestTimerState` across `idle | running | paused | overtime`, moved `tickIntervalId`/`doneArmTimerId` handles off `TimerState`, replaced all 109 in-place mutations with immutable transitions (`getTimer()`, `patchTimerState()`), and locked invariants via `TimerStateUnionCheck`.
- **Multi-Profile Containerization (`va147`):** Added device-level `ProfileRegistry` (`ekagrapatta.v6.profiles`, `MAX_PROFILES = 12`), `IdbTransport.dispose()`, dynamic `NoteRepo` transport, `storage.rebindScope()` / `dispose()`, dynamic `storage.getScope().liveKey`, 7-module cache resets, and zero-reload `profileContainer.switchProfile()` (Unit Suite 10 + Behavioral Test #55).
- **Live Node 24+ Verification Fixes (`va148`–`va150`):** Cleared all `tsconfig.json` + `tsconfig.tests.json` diagnostics and behavioral test failures (`tsc --noEmit` 0 errors, 10/10 pure unit, 80/80 behavioral).

## Pre-v3 Architectural Optimization & QA Modernization (`va141`–`va144`, `SCHEMA_VERSION = 5`)

- **Performance, Pure Renderers & Key-Isolated `mutateDay` (`va142`):** Debounced 1-line day headline saves (`HEADLINE_DEBOUNCE_MS = 200`), eliminated all 31 render-time UI-store writes across `07-timer` & `08a`–`11d`, moved 4 `focusUi` side effects onto `TimerHooks`, converted `storage.mutateDay` to `(day, read)` key isolation, and capped `dateFmtCache` at 32 entries.
- **Internal Monolith Decomposition & Type Placement (`va143`):** Split `createStorageEngine()`, `createIdbTransport()`, `wirePlanEvents()`, `computeInsights()`, `renderGoalManager()`, `renderSettingsModal()`, and `renderPlanHorizonView()` into focused named helpers (0 new runtime files); moved all 11 cross-module exported types into `src/ts/types/`; narrowed 7 `unknown` helpers.
- **QA De-Brittling, Pure-Unit Seam & Playwright E2E (`va144`):** Cut `tests/qa_full.py` function-body greps from `63` → `17`, expanded `tests/unit-pure.ts` (`5` → `9` suites), privatized 9 internal pure helpers, shrunk `tests/harness-entry.ts`, and added standalone `tests/e2e-smoke.mjs`.

## Strict TypeScript 7.1 Hardening & Composition Root (`va122`–`va141`, `SCHEMA_VERSION = 5`)

- Enforced all 14 strictest TS compiler flags across `tsconfig.json` and `tsconfig.tests.json` (`0 any`, `0 @ts-*`, `0 !`, `0 as unknown as`), nominal branded IDs (`Brand<T, B>`) + branded domain maps (`DaysMap`, `CalendarMap`, `FrictionMap`, `NotesMap`), `DeepReadonly<WorkspaceState>` + `ScopedDraft<K>` draft mutators with slice-snapshot rollback and restoring `Unsubscribe` handles, centralized IoC composition root (`15c-wire-hooks.ts`), and 100% TypeScript test harness (`tests/behavioral.ts` + `tests/suites/*.ts`).

## v2.5 Strict TypeScript Cutover (`va113`–`va121`, `SCHEMA_VERSION = 5`)

- Migrated all runtime JS modules to strict TypeScript ES modules (`src/ts/01..16`, `src/ts/types/`) bundled via `esbuild` into a zero-dependency standalone browser IIFE with zero `__EKAGRA__` hooks in production `dist/pwa/index.html`.

## Earlier Milestones (`va1`–`va112`, `SCHEMA_VERSION = 1` → `5`)

- **Pre-TS Hardening & Acyclic Modules (`va82`–`va112`):** Split `02-utils`/`08-render-focus`/`09-render-modals`/`11c-render-plan`/`13d-actions-plan` into a 0-SCC acyclic DAG; hardened WebKit/iPadOS wake resilience, auto-reopening IDB (`runWithDbRetry`), and Navigation API + History fallback.
- **Schema v2–v5 & Temporal Suite (`va41`–`va81`):** Pure IndexedDB 5-store cadence-split topology with 90-day windowed boot, `noteRepo` (32-entry LRU + streaming cursor), Interactive Dayline (`Stream | List`), 5-state Goal/Track lifecycle with Phases & Cycles, and native Plan calendar (`Month | Week | Horizon` + sticky Day Sheet + RRULE/EXDATE/`.ics`).
- **Schema v1 Foundation (`va1`–`va40`):** Offline zero-dependency PWA (`ekāgra-paṭṭa`), strict hashed CSP + Trusted Types, 368-check WCAG AA Day/Night/Grayscale design system, elapsed-anchored Focus/Rest timer with overtime & partial-block accounting, Dual-Voice copy, Insights charts, and Notes/Diary drawer.
