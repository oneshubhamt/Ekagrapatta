# Changelog

Notable changes to **Ekagra Patta** are recorded here alongside current-state specifications in `docs/`.

## va81 (`epva81`, `SCHEMA_VERSION = 5`) — Equal-Height Plan Month/Week/Day Sheet Diptych & Calibrated Row Morph

- Bumped `APP_VERSION` from `'a80'` to `'a81'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5`).
- **Equal-Height Desktop Plan Canvas (`src/css/01-tokens.css`, `src/css/07b-temporal.css`):**
  - Added `--plan-canvas-h: 32rem` (`512px` at 100% scale, scaling proportionally with `Aa` text size) inside `@media (min-width: 960px)` so `.plan-month-card` (both 5-row and 6-row months via `flex: 1` + `grid-auto-rows: minmax(3.9rem, 1fr)`), `.plan-week-ledger` (`7` evenly distributed `flex: 1 0 auto` rows), and `#plan-day-sheet` (`min-height: min(var(--plan-canvas-h), calc(100dvh - 84px))` with bottom-pinned `.plan-sheet-foot`) share the exact same desktop height — eliminating vertical height jumps and Horizon jitter during `Month ↔ Week` transitions while preserving natural mobile stacking below `960px`.
- **Horizon Overview Minimap UX (`src/js/11c-render-plan.js`, `src/js/15b-events-temporal.js`, `src/css/07b-temporal.css`):**
  - Anchored the Horizon window cleanly to `todayKey`'s month whenever the navigated date falls within the active 3m/6m/12m span (`resolveHorizonBaseKey()`), shading the current month with a calm neutral tint (`.hz-cur-month`) and the viewed Month or 7-day Week with a distinct sage viewport band + top accent cap (`.hz-active-band` / `.hz-active-cap`) that glides smoothly in-place via `syncHorizonViewportBand()` with zero SVG rebuilds.
  - Added full-column month jump targets (`.hz-month-hit`, clicking current month lands on Today), preserved the active `Agenda | Hours` Day Sheet tab on Horizon marker clicks, and turned left-gutter Goal/Track and Rhythm Seasons labels into direct Goal Manager / Settings shortcuts (`data-hz-open-goal`, `data-hz-open-seasons`).
- **Calibrated Month-Row Morph Origin (`src/js/13d-actions-plan.js`):**
  - Mapped `syncPlanWeekRowOrigin()`'s `--plan-clip-top`, `--plan-clip-bot`, and `--plan-week-origin-y` across the actual visual Month grid band (`8%..92%`, accounting for the weekday header and legend footer) for crisp 1:1 row unfolding/folding inside the fixed-height canvas.

## va80 (`epva80`, `SCHEMA_VERSION = 5`) — Plan Navigation Parity, Zero-Churn Day Sheet Headline & Final CLEER Consolidation

- Bumped `APP_VERSION` from `'a79'` to `'a80'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5`).
- **Complete Plan History Stack Synchronization (`src/js/13d-actions-plan.js`, `src/js/15b-events-temporal.js`):**
  - Wired `syncAppNav(hadEditor ? 'pop-if-match' : 'replace')` into `shiftPlanPeriod()`, `jumpPlanToday()`, and `selectPlanDate()` — backed by `canPopPlanLayerToBase()` date-synced silent pops in both the Navigation API and History API fallback (`src/js/14-platform.js`) so closing an inline editor or returning `Week → Month` after shifting dates cleanly unwinds the history entry and updates the base Plan entry's date.
  - Changed `setPlanMode()` to call `syncAppNav(clean === 'week' ? 'push' : 'pop-if-match')` so toggling `Month ↔ Week` back and forth unwinds cleanly instead of stacking duplicate Back entries.
  - Wired `syncAppNav('pop-if-match')` into all 5 implicit editor-close paths (`importIcsText`, `removeIcsFeed`, `deleteCalendarEvent`, `removePlanDateBlock`, and Dayline block selection in `activatePlanTimelineTarget`) so deleting or dismissing an actively edited event/block never leaves a stale `planEditor` entry in history.
- **Zero-Churn In-Place Plan Headline Footer (`src/js/11c-render-plan.js`):**
  - Updated `renderPlanDaySheet()` to reuse the existing `#plan-sheet-foot` `<input>`, status `<span>`, and Diary `<button>` in-place (updating `.value` only when `document.activeElement !== existingInp` or when switching dates), preventing focus drops and wiped `"Saved"` indicators during background note indexing or Day Sheet toggles.
- **Final CLEER Cleanup & CSS Deduplication (`src/js/11c-render-plan.js`, `src/js/13d-actions-plan.js`, `src/css/02-base.css`, `src/css/04-focus.css`, `src/css/05-modals.css`, `src/css/07b-temporal.css`, `src/css/08-responsive.css`):**
  - Simplified `parkPlanEditors()` by removing its obsolete `showSheet` parameter, removed the stray trailing comma in `renderPlanDaySheet()`, switched `shiftPlanPeriod()`'s month step to pure-integer `addCivilMonthsClamped()` (reducing `parseIsoDate()` calls to 7 Date-requiring sites), pruned dead `'horizon'` mode branches from `setPlanMode()` / `openPlanForDate()`, and grouped 10 exact-duplicate same-file CSS rule blocks across 5 stylesheets.

## va79 (`epva79`, `SCHEMA_VERSION = 5`) — Plan Audit Gap Closure, SVG Coercion Fix, Zero-Alloc Horizon Cache & Real QA Scanner

- Bumped `APP_VERSION` from `'a78'` to `'a79'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5`).
- **Fixed Remaining Native `.append()` Boolean-Coercion Bugs & Upgraded Static QA Guard (`src/js/08a-dayline.js`, `tests/qa_full.py`):**
  - Removed the two `pointClickable && svgEl('rect', ...)` direct arguments passed to `SVGGElement.append()` in vertical and horizontal timed point-marker rendering so `density === 'inspector'` never inserts a literal `"false"` `#text` node into `<g>`.
  - Replaced the broken regex in `tests/qa_full.py` with `find_native_dom_coercion_bugs()`, a quote-, comment-, and balanced-delimiter-aware top-level argument scanner covering `.replaceChildren()`, `.append()`, `.prepend()`, `.before()`, and `.after()` across all 27 JS modules (catching `&&`, `svgEl`, and falsy ternary `null`/`false`/`undefined` branches with zero false positives on safe nested `el()` children).
- **True Zero-Work `planHorizonCache` Fast-Path & Cross-Month Jump Parity (`src/js/11c-render-plan.js`, `src/js/15b-events-temporal.js`):**
  - Moved `planHorizonCache` (`stateRef`, `headerSig`, `svgSig`, `lastOpen`) ahead of `getHorizonSpanRange()`, goal/season array filters, and summary/tab DOM writes so date clicks, Day Sheet edits, collapse/re-expand toggles, and minute pulses reuse both the Horizon header and SVG with zero allocations.
  - Added `resetPlanTransientUi()` to the Week-mode `[data-hz-open-month]` jump so switching months via Horizon Arcs closes stale inline editors and selections (matching Month-mode behavior while preserving Day Sheet state on normal `Month ↔ Week` switches).
- **View Transition Layering, Explicit Reduced-Motion & UX Polish (`src/css/03-layout.css`, `src/css/02-base.css`, `src/js/13d-actions-plan.js`, `src/pwa/manifest.webmanifest`):**
  - Added `z-index: 1` to `html[data-vt="plan-collapse"]::view-transition-old(vt-plan-canvas)` so the collapsing Week ledger stays crisply on top as it folds back into its Month row.
  - Added `.plan-canvas-main.is-plan-expand` and `.plan-canvas-main.is-plan-collapse` to the explicit `prefers-reduced-motion` disable block, cleared fallback transition classes cleanly across both panes with reflow restart in `renderPlanWithTransition()`, scrolled `#plan-horizon-view` into view on `openPlanForDate(dk, 'horizon')`, and aligned the PWA Plan shortcut description with the unified Plan screen.

## va78 (`epva78`, `SCHEMA_VERSION = 5`) — Single-Screen Unified Plan, Stationary Day Sheet, Row-Anchored Month↔Week Morph & `"false"` Text-Node Fix

- Bumped `APP_VERSION` from `'a77'` to `'a78'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5`).
- **Fixed `"false"` Text-Node Bug in Plan Day Sheet (`src/js/11c-render-plan.js`, `tests/qa_full.py`):**
  - Replaced `planUi.rhythmOpen && el(...)` passed directly into native `byId('plan-sheet-bar').replaceChildren(...)` with an explicit `barNodes` array so closing Day Rhythm never renders a coerced `"false"` text node beneath the rhythm pill.
  - Added a static QA check across all JS modules in `tests/qa_full.py` forbidding `cond && el(...)` inside native `.replaceChildren()` / `.append()`.
- **Unified Single-Screen Plan Workspace (`src/index.template.html`, `src/css/07b-temporal.css`, `src/js/06-runtime.js`, `src/js/11c-render-plan.js`, `src/js/13d-actions-plan.js`, `src/js/14-platform.js`, `src/js/15a-events-core.js`, `src/js/15b-events-temporal.js`):**
  - Locked Month and Week views to the exact same `minmax(0, 7fr) minmax(300px, 5fr)` two-column stage (`1fr` stacked on `< 960px`) with the sticky Day Sheet always open on the right, retiring `planUi.weekSheetOpen`, `closePlanWeekSheet()`, the Week sheet `×` button, and conditional stage grid classes.
  - Collapsed the top calendar zoom switcher from 3 tabs to `Month | Week` and moved **Horizon Arcs** (`#plan-horizon-view`, with inline `3m | 6m | 12m` span bar and a collapsible `▾`/`▸` toggle expanded by default via `togglePlanHorizon()`) cleanly underneath the stage on one single Plan screen.
  - Added `planHorizonCache` to `renderPlanHorizonView()` so date clicks, block edits, and minute pulses reuse the Horizon SVG with zero rebuilds.
- **Row-Anchored Spatial Month ↔ Week Morph & Pinned Day Sheet (`src/css/03-layout.css`, `src/js/13d-actions-plan.js`, `src/js/15b-events-temporal.js`):**
  - Scoped `vt-plan-canvas` strictly to `#plan-month-view:not([hidden])` / `#plan-week-view:not([hidden])`, pinned `#plan-day-sheet` (`vt-plan-sheet`, `0ms`) so the right pane never flickers or moves, and gave `#plan-horizon-view` its own smooth glide (`vt-plan-horizon`).
  - Computed `--plan-week-origin-y`, `--plan-clip-top`, and `--plan-clip-bot` from the selected date's row in the Month grid (`syncPlanWeekRowOrigin()`) so `Month → Week` (`plan-expand`) unfolds out of that exact row via crisp `clip-path` + gentle scale and `Week → Month` (`plan-collapse`) folds back in, preserving any open Day Sheet editor or selected block across the switch (with CSS keyframe fallback and full `prefers-reduced-motion` support).

## va77 (`epva77`, `SCHEMA_VERSION = 5`) — Strict Audit Gap-Closure & Parity Hardening

- Bumped `APP_VERSION` from `'a76'` to `'a77'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5`).
- **Date-Scoped Plan Headline Commit Guard (`src/js/15b-events-temporal.js`):**
  - Guarded `syncPlanHeadlineCommitted()` with `inp.dataset.planHeadlineDate === dirtyKey` so a delayed IDB commit after switching dates can never stamp `Saved` onto another day's headline input.
- **Complete Notes Nav Sync & Live Track Strip Refresh (`src/js/13a-actions-focus.js`):**
  - Added `syncAppNav('replace')` to the already-open branch of `openNotesDrawer()` so programmatic tab/date/domain jumps while Notes is open stay synchronized with Back/Forward snapshots.
  - Added `renderGoalStrip()` to `renderDayViews()` so manually logging or deleting a session on Focus immediately updates active Track weekly cycle counts on the Goal Strip.
- **Hydrating Note Count Indicator & Full Planned-Block Invalidation Parity (`src/js/09-render-modals.js`, `src/js/13d-actions-plan.js`):**
  - Displayed `${nCnt}+ notes` in Data Vault while IndexedDB note-key hydration is in flight (mirroring `${dCnt}+ days`), flipping to the exact count as soon as `noteRepo.ensureIndex()` resolves.
  - Aligned `fillOpenPocketWithBlocks()` with all other planned-block mutators so past-date calls also invalidate `'insights'`.
- **Expanded Behavioral Coverage (`tests/suites/08-events.mjs`):**
  - Extended Tests `55c` and `55d` to assert Notes domain-pin Back/Forward restoration (including already-open `openNotesDrawer`), clean `applyBackupJsonText()` modal nav-stack pop, and `loadPlannedBlockIntoFocus(..., { switchToFocus: true })`.

## va76 (`epva76`, `SCHEMA_VERSION = 5`) — Cross-View Invalidation Parity, Cold Data Hydration & CLEER Final Polish

- Bumped `APP_VERSION` from `'a75'` to `'a76'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5`).
- **Cross-View State Invalidation Parity (`src/js/13d-actions-plan.js`):**
  - Updated `setDateDayMode()` to invalidate `'focus'` whenever a modified date falls within the past 6 days (`cleanKey < activeDateKey && cleanKey >= dateKeyOffset(activeDateKey, -6)`), keeping Focus's 7-Day Ledger synchronized after Plan Day Mode edits.
  - Updated `removeRestBlock()` to invalidate `'insights'` alongside `'focus'` and `'plan'`, and updated `pinUnscheduledBlock()`, `movePlanDateBlock()`, `resizePlanDateBlock()`, `savePlanSketch()`, and `removePlanDateBlock()` to invalidate `'insights'` whenever a past-date planned block is modified so Planned vs. Actual metrics never go stale.
- **Cold Data Modal Note Indexing (`src/js/13b-actions-manage.js`):**
  - Triggered `noteRepo.ensureIndex()` inside `openDataModal()` when IndexedDB note keys are not yet hydrated so the Data Vault note count updates immediately on cold open.
- **Zero Hidden-Focus DOM Churn & CLEER Cleanup (`src/js/13a-actions-focus.js`, `src/js/13d-actions-plan.js`, `src/js/15a-events-core.js`, `src/js/15b-events-temporal.js`, `src/js/11c-render-plan.js`):**
  - Marked `'focus'` dirty via `invalidateViews(['focus'])` instead of rebuilding hidden Focus DOM when logging, rating, or deleting sessions from Plan view, and added `{ switchToFocus: true }` to `loadPlannedBlockIntoFocus()` so launching a planned block from Plan avoids a wasted Plan re-render before switching to Focus.
  - Removed 3 duplicate storage listener registrations in `wireSyncAndNotesEvents()` already registered at module boot in `12-render-shell.js`, and fixed minor indentation drift in `13a-actions-focus.js` and `11c-render-plan.js`.

## va75 (`epva75`, `SCHEMA_VERSION = 5`) — Holistic Audit Bug Fixes, `file://` Navigation Guard & UX Polish

- Bumped `APP_VERSION` from `'a74'` to `'a75'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5`).
- **`file://` Navigation API Safety & Notes Context Restore (`src/js/14-platform.js`, `src/js/13a-actions-focus.js`, `src/js/15a-events-core.js`):**
  - Guarded `getNavigationApi()` against `file:` and opaque `'null'` origins so standalone `dist/epva75.html` opened directly from disk falls back cleanly to 2-arg History API instead of triggering full-page reloads on navigation.
  - Added `notesDiaryDate` and `notesDomainId` to Navigation API snapshots (`captureNavSnapshot` / `navSnapshotsEqual` / `applyNavSnapshot`) and `syncAppNav('replace')` on Diary date / Domain peek switches so browser Forward restores the exact note target.
- **Plan Rhythm Seasons Shortcut, Settings Cleanup & Backup Nav Pop (`src/js/13a-actions-focus.js`, `src/js/13b-actions-manage.js`, `src/js/15b-events-temporal.js`):**
  - Fixed `openSettingsModal()` so jumping from Plan `Tools → Rhythm Seasons` or Horizon `+ Season` expands `#btn-toggle-settings-seasons` and scrolls it into view; aligned `closeModal('settings-modal')` to reset season UI flags symmetrically.
  - Moved `applyBackupJsonText()` nav sync to `syncAppNav('pop-if-match')` after `resetEphemeralUiForBackup()` + `renderAll()` so restoring a backup leaves zero duplicate modal entries on the Back stack.
- **Plan Headline Dirty Guard & Commit Status Sync (`src/js/15a-events-core.js`, `src/js/15b-events-temporal.js`):**
  - Added `planHeadlineDirtyKey` + `syncPlanHeadlineCommitted()` wired into `storage.setStateCommitListener` so blurring an unchanged Plan day headline never writes to IndexedDB and debounced typing transitions cleanly from `Saving…` to `Saved`.
- **Guide/Manifest Copy Alignment & Compact-Phone Time Inputs (`src/index.template.html`, `src/pwa/manifest.webmanifest`, `src/css/08-responsive.css`):**
  - Updated Guide Card #2 and the PWA Plan shortcut description to match the `Month · Week · Horizon` + sticky `Day Sheet (Agenda | Hours)` workspace, and stacked `.plan-form-times` to 1 column at `<= 420px` so iOS `16px` time inputs never cramp on `360px` screens.

## va74 (`epva74`, `SCHEMA_VERSION = 5`) — Audit Remediation & Final CLEER Deduplication

- Bumped `APP_VERSION` from `'a73'` to `'a74'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5`).
- **True `O(1)` `.ics` Feed Cache & Programmatic Intent Default (`src/js/04b-calendar.js`, `src/js/13a-actions-focus.js`):**
  - Moved `icsFeedsCache` check ahead of `Object.values(cal)` in `getImportedIcsFeeds()` so cache hits allocate zero arrays regardless of calendar size.
  - Changed `setIntentText(rawVal, immediate = true)` default to synchronous live-timer sync for programmatic callers while keeping `#input-intent`'s live `input` listener debounced (`immediate = false`).
- **Week Scroll Reset & Stronger Plan Editor Mount Verification (`src/js/11c-render-plan.js`, `src/js/15b-events-temporal.js`, `tests/suites/08-events.mjs`):**
  - Flagged `#plan-week-ledger` on full DOM rebuild (`dataset.weekScrollReset = '1'`) so `lastWeekScrollLeft` resets cleanly across week transitions.
  - Updated Test `55d` to mount `#plan-agenda-pane` inside `#plan-day-sheet` and assert `origParent.dataset.planSlot === 'editor'` (`!== 'plan-editors-dock'`) with `0` re-appends during mode/disclosure toggles.
- **CLEER Helper Consolidation (`src/js/02-utils.js`, `src/js/03b-selectors.js`, `src/js/11c-render-plan.js`):**
  - Extracted `summarizeDayBlocks(dayRec, collectLists)` to eliminate the duplicated block-counting & `avgRating` loop between `getDaySummary()` and `getDayProjection()`.
  - Extracted `buildPlanBaseSig()` shared by `buildPlanMonthSig()` and `buildPlanWeekSig()`, and `getMondayDayNum()` in `02-utils.js` shared by `countTrackWeekDays()`, `computeCycleStats()`, `getMonthGridDates()`, and `getWeekDates()`.

## va73 (`epva73`, `SCHEMA_VERSION = 5`) — Final Performance & Interaction-Rate Polish Pass

- Bumped `APP_VERSION` from `'a72'` to `'a73'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5`).
- **Coalesced Intent Keystroke Live Sync (`src/js/07-timer.js`, `src/js/13a-actions-focus.js`, `src/js/15a-events-core.js`):**
  - Kept `#status-line` and `syncIntentPin()` synchronous on every `#input-intent` keystroke while debouncing keystroke-rate `writeLiveTimer()` + `renderDaylinePulse(true)` by `200ms` (`flushActiveFocusContext()` on `#input-intent` `blur`, auto-cancelled by `writeLiveTimer()` and `stopActiveClock()`), eliminating full Focus Dayline SVG rebuilds and synchronous `localStorage` writes on every character typed.
- **Zero-Scan Track Strip & Memoized Goal Completion Stats (`src/js/03b-selectors.js`, `src/js/08-render-focus.js`):**
  - Added an `O(7)` `countTrackWeekDays()` helper for `renderGoalStrip()` (7 direct `state.days[dk]` lookups instead of scanning full multi-year history via `computeCycleStats()`), converted `computeCycleStats()` week bounds to pure integer civil math, and memoized `computeGoalCompletionStats()` (`goalCompletionCache`) on `(stateRef, daysRef, daysRev, goalsRev, dayCount, goalId, domSig)`.
- **Zero-Churn Plan Editors, Integer Month/Week Grids, Closed Tools Gate & rAF Week Scroll Sync (`src/js/11c-render-plan.js`, `src/js/15b-events-temporal.js`):**
  - Converted `getMonthGridDates()` and `getWeekDates()` to pure integer Gregorian math (zero `new Date()` allocations even before `planMonthCache`/`planWeekCache` checks).
  - Guarded `parkPlanEditors()` and `mountPlanEditorInSheet()` with parent-identity checks so in-place editor updates (`Timed | Point | All-day`, `Repeat`, `More options ▾`, Hours pane renders) never detach/re-append the live form or drop focus.
  - Gated `[data-plan-stamp-pick]` and `#plan-ics-feeds` DOM writes behind `if (toolsOpen)` while keeping the `Tools` button badge live, and replaced Week horizontal scroll sync with an `O(1)` `lastWeekScrollLeft` guard + `requestAnimationFrame` coalescing to prevent 7× secondary scroll event cascades.

## va72 (`epva72`, `SCHEMA_VERSION = 5`) — Second-Order Performance, Zero-Date Analytics & CLEER Consolidation

- Bumped `APP_VERSION` from `'a71'` to `'a72'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5`).
- **Zero-Expansion `renderFloorAndStats()` (`src/js/08-render-focus.js`):**
  - Replaced `getDayProjection(state, activeDateKey)` with direct `getDaySummary()` + `resolveDayRhythm()` + `getDayFloorProgress()` lookups so Floor `+`/`−` clicks and Focus renders no longer expand `state.calendar` or horizon markers redundantly.
- **Incremental Week Ledger Reuse & Memoized `.ics` Feeds (`src/js/04b-calendar.js`, `src/js/11c-render-plan.js`):**
  - Added `planWeekCache` (`buildPlanWeekSig()`) to `renderPlanWeekView()` so docking the Week Day Sheet, switching days, toggling `Agenda | Hours`, or opening inline editors reuses all 8 Week DOM rows (axis + 7 SVGs) in place and only flips `.is-selected`.
  - Memoized `getImportedIcsFeeds()` (`icsFeedsCache`) on `(stateRef, calRef, calendarRev, count)` so `renderPlanView()` no longer scans `state.calendar` on every interaction.
- **Zero-`Date` Analytics & Single-Pass `avgRating` (`src/js/02-utils.js`, `src/js/03b-selectors.js`, `src/js/04-analytics.js`):**
  - Added lazy locale lookup tables `getShortMonthName()` (12 entries) and `getShortWeekdayName()` (7 entries) in `02-utils.js`, converting `buildLedgerDays()`, `buildHeatmapDays()`, and `buildWeeklyBaseline()` to pure integer civil math with zero `Date` allocations across all 111 days.
  - Computed `avgRating` directly inside `getDaySummary()` and `getDayProjection()`, removing the 90× per-day `getInscribedFocusBlocks()` filter+sort in `buildHeatmapDays()`, removing redundant work in `recentHeadlines`, and retiring `avgSessionRating()`.
- **Straggler Cleanup, Zero-Alloc Heatmap Hover & CLEER Pruning (`src/js/03-schema.js`, `src/js/11c-render-plan.js`, `src/js/13b-actions-manage.js`, `src/js/13d-actions-plan.js`, `src/js/15b-events-temporal.js`, `src/index.template.html`, `src/css/07b-temporal.css`):**
  - Replaced the last 6 straggler `parseIsoDate()` validation/weekday checks with `isValidIsoDate()` / `getCivilWeekday()`, reused each heatmap cell's pre-rendered `aria-label` in `previewHeatCell()` for zero-allocation hover previews, pruned 3 unreferenced HTML DOM IDs (`#plan-horizon-title`, `#plan-studio-editor-slot`, `#ins-pa-sub`), and consolidated 6 exact-duplicate rule blocks in `07b-temporal.css`.

## va71 (`epva71`, `SCHEMA_VERSION = 5`) — Hot-Path Performance & Zero-Churn Rendering Pass

- Bumped `APP_VERSION` from `'a70'` to `'a71'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5`).
- **Zero-Reflow Dayline Drag/Resize (`src/js/15b-events-temporal.js`):**
  - Cached SVG bounding metrics (`readDragMetrics()`) and day cutoff bounds once when drag crosses the 5px threshold, and gated live readout text mutations to snapped 5-minute changes, eliminating 60–120Hz synchronous `getBoundingClientRect()` reflows mid-drag.
- **Debounced Notes Search & Abortable IDB Cursor (`src/js/05a-storage-idb.js`, `src/js/05b-note-repo.js`, `src/js/10-render-notes.js`, `src/js/15a-events-core.js`):**
  - Added a `150ms` typing debounce on `#notes-search-input` in IndexedDB mode (with instant clear on empty/close) and threaded a `shouldContinue` staleness guard into `noteRepo.search()` and `iterateNotesIdb()` so superseded full-store cursors stop immediately on the next keystroke.
- **Incremental Month Grid Reuse & Single-Pass Projections (`src/js/03b-selectors.js`, `src/js/08a-dayline.js`, `src/js/11c-render-plan.js`):**
  - Added a data signature cache (`planMonthCache`) to `renderPlanMonthView()` so clicking dates within the same month or interacting with the Day Sheet (`Agenda | Hours`, `Day Rhythm`, `+ Event`, `+ Block`) reuses all 35–42 Month cell DOM nodes in place and flips `.is-selected` only on the two affected cells.
  - Collapsed `getDayProjection()` from 5 separate `day.blocks` traversals + 3 unconditional sorts into a single pass (sorting only buckets with `> 1` item), retired now-redundant `getInscribedRestBlocks()`, and passed precomputed `eventSpans`/`pockets` from `renderPlanDaySheet()` into `renderDaylineSvg()` to eliminate duplicate open-pocket calculations.
- **Targeted Insights Card Renderers & Single-Pass `computeInsights()` (`src/js/04-analytics.js`, `src/js/11b-render-insights.js`, `src/js/15b-events-temporal.js`):**
  - Extracted `renderInsBars()`, `renderDomainAllocCard()`, and `renderHeatmapCard()` alongside `renderRhythmCard()`, routing `By Hour | Mon–Sun`, `Active Goal | All Goals`, and `30d | 90d` clicks to their target card instead of rebuilding all 9 cards and 6 SVGs.
  - Consolidated `computeInsights()`'s per-day loop to hoist `dayCutoffMin`, derive `engaged` directly without re-running `getDaySummary()`/`countActiveFriction()`, use `getCivilWeekday()`, and accumulate inscribed focus/rest/pending blocks in one pass without intermediate `.filter().sort()` arrays.
- **Pure-Integer Civil Date Math & 250ms Clock Fast-Path (`src/js/02-utils.js`, `src/js/04b-calendar.js`, `src/js/08-render-focus.js`, all JS modules):**
  - Unified `isLeapYear()`, `daysInCivilMonth()`, `parseIsoParts()`, `isValidIsoDate()`, `civilDayNumber()`, `getCivilWeekday()`, `dateKeyOffset()`, and `daysBetweenIso()` on allocation-free pure integer Gregorian math in `02-utils.js` (removing duplicates from `04b-calendar.js`) and switched boolean `parseIsoDate()` validations across the codebase to `isValidIsoDate()`.
  - Added an unchanged-tick fast path (`lastClockTickSig`) to `renderClockTick()` so 3 of every 4 250ms timer ticks skip redundant DOM queries and mutations while preserving minute-boundary `renderDaylinePulse()` checks.

## va70 (`epva70`, `SCHEMA_VERSION = 5`) — Architectural Plan Redesign (Unified Day Sheet, Hairline Month Matrix & Single-Axis Week Ledger)

- Bumped `APP_VERSION` from `'a69'` to `'a70'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5`).
- **Unified Command Bar & 3-Scale Temporal Zoom (`src/index.template.html`, `src/css/07b-temporal.css`, `src/js/11c-render-plan.js`, `src/js/13d-actions-plan.js`):**
  - Collapsed Plan's stacked double header into a single editorial command bar (`.plan-bar`) pairing period typography + hairline `‹ | Today | ›` navigation with `Month | Week | Horizon` zoom tabs and a contextual `Tools ▾` drawer (Stamp bar, Rhythm Seasons shortcut, `.ics` import/export & feed chips; compacts cleanly when Stamp is hidden in Horizon).
  - Folded vertical **Day Studio** directly into a single sticky **`#plan-day-sheet`** (`Agenda | Hours` inline WAI-ARIA tab switch) that stays docked beside Month and opens on-demand beside Week (`closePlanWeekSheet()`), preserving the active `Agenda | Hours` tab when gliding across dates and keeping full `openPlanForDate(dk, 'day')` handoffs from Focus and Insights.
- **Hairline Paper Month Matrix & Single-Axis Week Ledger (`src/js/08a-dayline.js`, `src/js/11c-render-plan.js`, `src/css/07b-temporal.css`, `src/js/15b-events-temporal.js`):**
  - Upgraded the Month calendar from 35 disconnected boxed cells to a hairline-ruled paper frame (`.plan-month-frame`) with soft weekend tinting, a circular sage Today badge, and subtle 2px quartile floor-progress hairlines.
  - Replaced 7 stacked Week cards (and 7× repeated hour axes) with one cohesive **Week Timeline Ledger** (`#plan-week-ledger`) sharing a single top hour ruler (`renderDaylineAxisSvg()` + shared `getDaylineHorizontalGeom()` + compact `density: 'week'` + synchronized horizontal scrolling) across one unified week time-window so Monday–Sunday hour columns align vertically.
- **Editorial Day Sheet, Chronological Stream & Progressive-Disclosure Composers (`src/js/06-runtime.js`, `src/js/11c-render-plan.js`, `src/js/13a-actions-focus.js`, `src/js/13d-actions-plan.js`, `src/js/15a-events-core.js`, `src/js/15b-events-temporal.js`):**
  - Replaced 5 stacked empty-state inspector sections with a compact `Day Rhythm` disclosure pill (`togglePlanRhythmPicker()`), a single quiet `+ Block / + Event / + Log` action strip, one chronological time-ordered stream (`buildPlanAgendaItems()` merging events, planned blocks, keyboard-accessible completed blocks, and rest spacers), a single serene empty state, and a zero-churn auto-saving 1-line headline footer (`saveDayHeadlineText(..., skipPlanRender)`) beside `Diary`.
  - Streamlined `#plan-event-editor` to surface Title, `Timed | Point | All-day`, Kind, and Date/Time first, folding End Date, Linked Goal, and Repeat behind a `More options ▾` disclosure (`togglePlanEvtMore()`, auto-expanded when editing events that use them); added subtle dashed half-hour hairlines to the vertical Hours studio canvas.
- **Refined Horizon Strip (`src/js/11c-render-plan.js`, `src/css/07b-temporal.css`):**
  - Automatically hides the empty `Rhythm Seasons` row when 0 seasons exist in range (with a `+ Season` header link), widens the label gutter (`196px`) so full goal names read cleanly without premature truncation, and adds inline countdown badges (`12d`, `Today`) beside target diamonds plus a collision-free top `Today` marker.
- **Insights Heatmap Hover Stability (`src/css/07-insights.css`, `src/css/07b-temporal.css`, `src/css/08-responsive.css`):**
  - Replaced content-sized `minmax(0, auto)` on `.heat-layout` with fixed fractional tracks (`minmax(0, 5fr) minmax(0, 6fr)`), moved `.ins-heat-foot` into `07-insights.css` with a non-wrapping button, and reserved a 2-line `min-height: 2.125rem` on `.ins-heat-readout` so hovering heatmap cells never resizes the right-hand `Recent Reflections` panel or shifts the legend vertically.
- **Navigation API & History Back/Forward Integration (`src/js/14-platform.js`, `src/js/12-render-shell.js`, `src/js/13a-actions-focus.js`, `src/js/13b-actions-manage.js`, `src/js/13c-actions-goals.js`, `src/js/13d-actions-plan.js`, `src/js/15a-events-core.js`, `src/js/16-bootstrap.js`):**
  - Integrated the W3C **Navigation API** (`window.navigation`, `ev.intercept({ focusReset: 'manual', scroll: 'manual', handler })`, `updateCurrentEntry`, `navigate`, `back`) with an automatic **History API** (`pushState`/`replaceState` + `popstate`) fallback so phone swipe-back and desktop Back/Forward navigate cleanly across panes (`Plan | Focus | Insights`), Plan zoom scales (`Month | Week | Horizon`), Week Day Sheet, inline `Agenda | Hours` Studio, inline Event/Block editors, Zen Mode, and all 6 modals/drawers (including Notes Search and Goal Manager Archive) without closing the app.
  - Microtask-coalesced history synchronization (`syncAppNav` / `flushAppNav`) keeps every modal/view mutation synchronous, silently pops modal entries when closed via `×`/`Esc`/backdrop/Save, suppresses duplicate View Transitions when the browser already runs a swipe-back visual transition (`ev.hasUAVisualTransition`), flushes Notes drafts on Back close, and never intercepts page reloads, file downloads, or root exits.
- **Cached Locale Date Formatting & Harness Isolation (`src/js/02-utils.js`, `src/js/04-analytics.js`, `src/js/11c-render-plan.js`, `src/js/15b-events-temporal.js`, `tests/behavioral.mjs`):**
  - Added lazy `Intl.DateTimeFormat` caching (`formatDateLocale()`) across `formatDateNice()`, `04-analytics.js`, and `11c-render-plan.js`, eliminating thousands of uncached `toLocaleDateString()` ICU constructions during Month/Insights rendering and Node behavioral runs.
  - Restored direct `#plan-studio-host` click/keyboard listeners, upgraded `tests/behavioral.mjs` `MockElement` to a shared prototype with static HTML parent-ID bubbling (`HTML_ID_PARENT`), and expanded `resetTestEnv()` to reset all ephemeral UI stores between tests.

## va69 (`epva69`, `SCHEMA_VERSION = 5`) — Clean Calendar `timeMode` Schema (`interval | point | allDay`) & Live Timed Point Events

- Bumped `APP_VERSION` from `'a68'` to `'a69'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5`).
- **Clean Calendar Timing Discriminant (`01-constants.js`, `03-schema.js`):**
  - Replaced `calendar[id].allDay: boolean` with explicit 3-state `timeMode: 'interval' | 'point' | 'allDay'` (`CALENDAR_TIME_MODES`), eliminating multi-day `startMin === endMin` sentinel ambiguity and impossible state combinations before v3 Tasks/Reminders ship.
  - Enforced strict canonical invariants in `sanitizeCalendarEvent()`: `'allDay'` stores `startMin: null, endMin: null`; `'point'` locks `endDate = startDate`, `startMin: 0..1439`, `endMin: null`; `'interval'` enforces positive span (`endDate > startDate || endMin > startMin`).
- **Non-Blocking Timed Point Events Across Dayline, Plan & `.ics` (`03b-selectors.js`, `04b-calendar.js`, `06-runtime.js`, `07b-temporal.css`, `08a-dayline.js`, `11c-render-plan.js`, `13d-actions-plan.js`, `15b-events-temporal.js`, `src/index.template.html`):**
  - Routed `'point'` events strictly out of hatched `getDaylineEventSpans()` / `computeOpenPockets()` (so timed markers never fragment open focus pockets) and into unified `getDayProjection().cues[]` (`kind: 'point'`) plus Night-Owl-aware `getDaylinePointMarkers()` and `computeEffectiveDayWindow()`.
  - Rendered Timed Point Events on horizontal and vertical Daylines as accessible, interactive hairline pins with hollow WCAG-AA `--acc-ink` diamonds (`.dl-point-marker`, `.dl-point-pin`, `.dl-point-diamond`, `.dl-point-hit`, `--surface` label halo + vertical label collision avoidance, `inspectDaylinePointMarker()` tap/keyboard inspection on Focus & edit handoff in Plan, Focus-Veil compliant, with `◇ Point` added to the collapsible Key legend).
  - Upgraded `#plan-event-editor` from an `All-day` checkbox to a 3-way **`Timed | Point | All-day`** selector (`setPlanEventTimeMode()`), hiding End Date & End Time in `Point` mode and rendering `◇ HH:MM` badges in Plan lists and Week cues.
  - Upgraded RFC 5545 `.ics` parsing and export (`04b-calendar.js`) to preserve zero-duration timed events (`DTEND === DTSTART`, `DURATION:PT0M`/`PT0S`, or `DTSTART`-only per RFC 5545 §3.6.1) cleanly as `timeMode: 'point'` without inflating them to +60m (while rounding sub-minute positive durations like `PT30S` up to 1m intervals), and export point events with `DTEND === DTSTART`; extracted shared `resetPlanEventFormState()` helper in `13d-actions-plan.js`.
- **QA, Tests & Docs (`build.py`, `tests/qa_full.py`, `tests/behavioral.mjs`, `tests/suites/01`, `04`, `05`, `06`, `07`, `README.md`, `docs/DATA_AND_STORAGE.md`):**
  - Migrated calendar test fixtures to `timeMode`, added permanent static QA guards (`CALENDAR_TIME_MODES`, zero `evt.allDay` / `plan-evt-allday` leaks, `getDaylinePointMarkers`, `setPlanEventTimeMode`, `.dl-point-marker`/`.dl-point-diamond`), and added behavioral assertions for Point CRUD, non-blocking Open Pockets, Night-Owl point spillover, Dayline rendering, and RFC 5545 zero-duration `.ics` round-trips.

## va68 (`epva68`, `SCHEMA_VERSION = 5`) — Dedicated `Data` Vault Modal & Dayline Ruler Ergonomics Pass

- Bumped `APP_VERSION` from `'a67'` to `'a68'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5` unchanged; 100% compatible with existing `epva67` IndexedDB v5 stores and strict v5 JSON backups).
- **Dedicated `#data-modal` Vault & Lean 3-Button Footer (`src/index.template.html`, `05-modals.css`, `06-runtime.js`, `09-render-modals.js`, `12-render-shell.js`, `13a-actions-focus.js`, `13b-actions-manage.js`, `15a-events-core.js`):**
  - Collapsed the 7-button dual-cluster footer down to one clean 3-button utility cluster (`[ Settings | Data | Guide ]`), eliminating constant bottom-bar visual noise and establishing a dedicated vault ready for v3 Encryption, Multi-Profile Switching, and Manual Google Drive Sync.
  - Consolidated Local Storage Health (`#data-storage-status`, `#data-backup-freshness`, `#data-vault-summary`), Full JSON Backup (`Download Backup (.json)`, `Restore from File`, `Copy JSON`, collapsible inline `Paste JSON ▾` drawer), and `Export Sessions CSV` into `#data-modal`; retired standalone `#paste-backup-modal` (keeping total `MODAL_IDS` at 6) and removed the duplicated `Backup & Storage` strip from `#settings-modal`.
- **Dayline Ruler Ergonomics & Visual Hierarchy Upgrade (`03-layout.css`, `07b-temporal.css`, `08-responsive.css`, `08-render-focus.js`, `08a-dayline.js`, `15b-events-temporal.js`):**
  - Widened Focus's `.bottom-grid` to `minmax(0, 7fr) minmax(0, 5fr)` on desktop (aligning `Today's Dayline` directly under `#session-stage` for ~23% more horizontal runway and collapsing to full-width at `<= 959px` tablet portrait).
  - Moved focused time out of the header button cluster into quiet borderless tabular mono subtitle telemetry (`Thu 24 Dec · 0m focused` / `2 blocks · 50m`) for strict interactive-vs-passive separation, leaving only `[ Stream | List ]`, `+ Plan`, and `+ Log` on the header right.
  - Tuned horizontal ribbon SVG viewBox to ~1:1 CSS pixels (`580×89`, `trackH = 50`, scale-locked `720`/`860` tiers for >17h/>20h), replaced 17 uniform spreadsheet gridlines with major hairlines + 6px minor architectural ruler ticks (`.dl-hour-tick`), moved the 4px Energy Tide strip to a softened bottom marginalia gutter (`y = 80`) completely clear of the `Now` pinhead, enlarged Open Focus Pocket chips (`+ N×25m`) to legible centered `22px` pills (`0.6875rem`), and streamlined the ribbon footer to 1 crisp line (`status` + clickable `06:00–23:00` Settings portal + `Plan Day ↗` Day Studio handoff + collapsible `Key` legend drawer).
- **QA, Tests & Docs (`build.py`, `tests/qa_full.py`, `tests/behavioral.mjs`, `tests/suites/01`, `03`, `05`, `README.md`, `docs/ARCHITECTURE.md`):**
  - Added permanent static QA guards for `#data-modal`, retired `#paste-backup-modal`, `7fr/5fr` `.bottom-grid`, `.dl-hour-tick`, and collapsible Dayline legend; added behavioral assertions for `openDataModal()`, `toggleDataPasteDrawer()`, `renderDataModal()`, and `#dayline-legend-drawer`.

## va67 (`epva67`, `SCHEMA_VERSION = 5`) — Lock Serialization Fix, `workspace:replaced` Seam & Symmetric Cap/Overflow Hardening

- Bumped `APP_VERSION` from `'a66'` to `'a67'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5` unchanged; 100% compatible with existing `epva66` IndexedDB v5 stores and strict v5 JSON backups).
- **Strict Same-Tab `withStorageLock()` Serialization (`05a-storage-idb.js`):**
  - Removed the module-global `lockDepth` re-entrancy counter from `withStorageLock()` so concurrent same-tab async operations (`flushNow()`, `flushLocalNow()`, `notesApi.flush()`, `replaceAll()`, `hydrateOlderDays()`, `syncFromRemote()`, and `flushPending()`) serialize strictly through `localLockChain` and `navigator.locks` without lock bypass or mid-flight `replaceAll()` abort races.
- **Wired `workspace:replaced` Lifecycle Seam (`05c-storage-engine.js`, `06-runtime.js`, `12-render-shell.js`, `15a-events-core.js`):**
  - Added DOM-free `storage.setWorkspaceReplacedListener(fn)` emitting `{ source, committed, hasNotes }` outside the storage lock on `storage.replaceAll()` and full-snapshot `storage.syncFromRemote()` replacements, bridged to `emitBlockLifecycle('workspace:replaced', payload)` (filtered in `12-render-shell.js` to avoid premature double-renders before `resetEphemeralUiForBackup()` + `renderAll()`).
- **Symmetric `MAX_NOTES = 5000` Enforcement (`03-schema.js`, `05b-note-repo.js`, `05c-storage-engine.js`, `13a-actions-focus.js`):**
  - Upgraded `sanitizeNotes()` to deduplicate and retain the newest `MAX_NOTES` entries by `updatedAt` descending on overflow (matching `sanitizeCalendar()`).
  - Enforced the `MAX_NOTES` cap live on brand-new note creation in `noteRepo.save()` via DOM-free `emitNotice` (allowing edits/deletes of existing notes at cap) and guarded `moveScratchToDomainNote()` against clearing Scratchpad if the destination note save is refused.
- **Pure Rest Selection Resolver & Symmetric `.ics` Overflow Eviction (`03-schema.js`, `07-timer.js`, `13b-actions-manage.js`, `13d-actions-plan.js`):**
  - Replaced mutating `syncRestSelectionBounds()` with pure `resolveRestSelectionIdx()` + timer-owned `setTimerSelectedRestIdx()` so `state.local.lastRestIdx` is mutated exclusively inside explicit `storage.mutateConfig(..., { local: true, immediate: true })` callbacks while preserving 100% `timer.*` ownership in `07-timer.js`.
  - Extracted shared `rankCalendarEvent()` / `compareCalendarEventPriority()` helpers in `03-schema.js` and aligned live `importIcsText()` overflow handling with `sanitizeCalendar()` so incoming future `.ics` events cleanly evict lowest-ranked stale past `.ics` entries while protecting local, recurring, future, and goal-linked events.
- **QA, Tests & Docs (`build.py`, `tests/qa_full.py`, `tests/behavioral.mjs`, `tests/suites/01`, `07`, `docs/DATA_AND_STORAGE.md`, `README.md`):**
  - Added permanent static QA guards in `tests/qa_full.py` and behavioral assertions in Suites 1 and 7 verifying same-tab lock mutual exclusion, `workspace:replaced` emissions, `MAX_NOTES` overflow/live guard, pure `resolveRestSelectionIdx()`, and symmetric live `.ics` priority eviction.

## va66 (`epva66`, `SCHEMA_VERSION = 5`) — Modular Storage Split (`05a`/`05b`/`05c`), Parameterized `StorageScope` & Zero DOM Coupling

- Bumped `APP_VERSION` from `'a65'` to `'a66'` (`SCHEMA_VERSION = 5` / `IDB_VERSION = 5` unchanged; 100% compatible with existing `epva65` IndexedDB v5 stores, strict v5 JSON backups, and default single-profile key names).
- **Split `05-storage.js` Monolith into 3 Cohesive, DOM-Free Modules (`05a-storage-idb.js`, `05b-note-repo.js`, `05c-storage-engine.js`):**
  - `src/js/05a-storage-idb.js`: Parameterized `createStorageScope(profileId)` + default `storageScope`, pure entity extractors, device prefs helpers (`readDevicePrefs`/`writeDevicePrefs`), raw IndexedDB v5 transaction/cursor/delta-patch transport (`createIdbTransport`), Web Locks serializer, and `BroadcastChannel` transport + timer probing.
  - `src/js/05b-note-repo.js`: Standalone `createNoteRepo(ctx)` factory owning the bounded 32-entry LRU cache, `noteKeysIndex`, `pendingPreIndexDeletes`, debounced flush lane, and lock-serialized `openCursor()` search/export (exposing only the clean public `notesApi` on `storage.notes` / `noteRepo`).
  - `src/js/05c-storage-engine.js`: `createStorageEngine(scope)` orchestrating typed lanes, per-store revision counters, strictly on-demand 90-day windowed day hydration, cross-tab sync, and injectable UI callbacks (`setStatusListener`, `setNoticeListener`, `setReadOnlyListener`, `getScope`, `getStatus`).
- **Parameterized `StorageScope` & Decoupled UI Callbacks (`07-timer.js`, `12-render-shell.js`, `15a-events-core.js`, `build.py`):**
  - Routed all runtime IndexedDB, Web Lock, `BroadcastChannel`, live timer (`07-timer.js`), and device preference accesses through `storageScope` (eliminating hardcoded `IDB_NAME`, `LIVE_KEY`, `STORAGE_LOCK_NAME`, and `SYNC_CHANNEL_NAME` outside `createStorageScope()`); updated `build.py`'s strict 2-key `ALLOWED_LS_KEYS` boundary to `storageScope.liveKey` and `storageScope.devicePrefsKey`.
  - Moved storage status pill rendering out of storage into `renderStorageStatus()` in `12-render-shell.js` and injected `setStatusListener(renderStorageStatus)` / `setNoticeListener(showToast)` (wired at module load before `hydrate()` and re-affirmed in `15a-events-core.js`).
- **QA, Tests & Docs (`build.py`, `tests/qa_full.py`, `tests/behavioral.mjs`, `tests/suites/01`, `docs/ARCHITECTURE.md`, `docs/DATA_AND_STORAGE.md`, `AGENTS.md`, `README.md`):**
  - Added permanent static QA guards in `tests/qa_full.py` enforcing 27 JS / 9 CSS modules, zero DOM calls (`byId`, `showToast`, `document.`) across `05a`/`05b`/`05c`, and zero hardcoded profile constants across `05b`/`05c`/`07-timer.js`; added `createStorageScope()` guest + named-profile isolation and listener tests in `tests/suites/01-schema-storage.mjs`.

## Earlier v2 & Schema v5 Milestones (`va41`–`va65`, `SCHEMA_VERSION = 2` → `5`)

- **Foundation (`va41`–`va42`, Schema v2):** Introduced the 5-store IndexedDB topology (`meta`, `goals`, `days`, `calendar`, `notes`), polymorphic Dayline `blocks[]` (`bead -> anchored -> inscribed`) with nullable `ref: { kind, id } | null`, 5-state Goal/Track lifecycle schema, per-ID delta-patching (`applyStorePatch`), lazy `WORKSPACE_VIEWS`, partitioned UI stores, unidirectional event-to-action boundaries, and `getDayProjection()` / `buildWorkspaceSnapshot()` / `onBlockEvent()` extensibility seams.
- **Stage A & A+ (`va43`–`va46`):** Shipped the interactive pure-SVG Focus Dayline (`08a-dayline.js`), full 5-state Goal/Track Manager with Goal Phases, native Plan calendar (`Month | Week | Day Studio`), date-keyed Daily Diary (`diary:YYYY-MM-DD`), and customizable Dayline hours + Night-Owl logical day rollover (`dayCutoffMin`).
- **Milestone v1.5 (`va47`, Schema v3):** Added Floor Units (`Blocks | Minutes`), `Explicit | Relative` Day Modes, `Mo–Su` weekly rhythm schedules, non-overlapping Workspace Rhythm Seasons (max 48), history-safe `floorLocked`, and Rest-Day streak bridging.
- **Stage B & Mobile Polish (`va48`–`va54`):** Added Two-Tier Unscheduled beads with Start-to-Now pickup, 4px Energy Tide gutter, tactile rating/duration micro-texture, screen-free Rest spacers, Companion Tracks + Track Cycles + Warm Pause + Completed Archive plates, standalone pure calendar engine (`04b-calendar.js` with `RRULE`/`EXDATE`, overlap lanes, Open Focus Pockets, Horizon zoom, and RFC 5545 `.ics`), Planned-vs-Actual Insights synergy, 360px mobile density polish, and full WCAG AA contrast parity.
- **Schema v4 Topology Refinement (`va55`–`va57`, Schema v4):** Cadence-split `meta` (`clock`/`config`/`workspace`), synchronous pre-paint `localStorage` device prefs, deterministic `sortOrder`, single-source active `goal.status`, dropped 5 dead IDB secondary indexes, delta-only `BroadcastChannel` sync, central pristine-day pruning, sparse `extractBlock()`, two-tier lazy notes, derived `recoveryWins`, `day.review` → `day.headline`, CSPRNG 48-bit `makeId()`, non-destructive `openDb()`, `block:deleted` hook, and parent-grouped `goal:` Markdown export.
- **Schema v5 Pure IDB, `noteRepo` & Windowed Boot (`va58`–`va62`, Schema v5):** Retired legacy `localStorage` fallback DB and dual-WAL machinery (strict 2-key `localStorage` boundary: `LIVE_KEY` + `DEVICE_PREFS_KEY`); split unsynced operational state into `meta:'local'` bypassing `clock.seq`; added `clock.notesUpdatedAt`; dropped persisted `overtimeMin` and duplicate `pattaSnapshot.closedAt`; unified lean rest blocks and sparse `extractDay()`; replaced `state.notes` with dedicated `noteRepo` (bounded 32-entry LRU + lock-serialized `openCursor()` search/export); raised `MAX_CALENDAR_EVENTS = 2000`; implemented O(1) 90-day `IDBKeyRange` windowed `days` boot, cooperative 60-day chunked history hydration, and fail-closed export guards.
- **Pre-v3 Topology Hardening (`va63`–`va65`, Schema v5):** Grouped 8-slot in-memory `state` with typed lane mutators (`mutateDevice`, `mutateLocal`, `mutateConfig`, `mutateWorkspace`, `mutateDay`, `mutateGoals`, `mutateCalendar`, lock-serialized async `replaceAll()`); committed-only monotonic `clock.notesUpdatedAt` and stale-history cross-tab race protection; strictly on-demand older-day hydration (retired 2.5s auto-timer), rolling 90-day `computeEnergyTide()`, per-store revision counters (`storage.getRev()`), `!body.trim()` note whitespace parity + disk-filtered `pendingPreIndexDeletes`, active-rule friction filtering, `.ics` same-feed UID reconciliation, smart `MAX_CALENDAR_EVENTS` overflow ranking, yearly recurrence, key-stripped backup JSON, and +1-day Night-Owl boot cushion.

## Earlier Schema v1 Milestones (`va1`–`va40`, `SCHEMA_VERSION = 1`)

- Established the zero-dependency Python 3 single-file + Firebase PWA build pipeline (`build.py`), strict SHA-256 CSP + Trusted Types security posture, and 200-check Day/Night/Grayscale WCAG AA contrast matrix.
- Built the unified Focus & Rest stage (`#session-stage`), elapsed-anchored Timer FSM (Overtime-first / Auto-finish, `10%`/`80%` partial blocks, `D` / `F` / `N` shortcuts), collapsible right panel (`#readiness-panel`), Dual Notes drawer (`100k`/`250KB` caps), longitudinal Insights workspace (Weekly Recap, 14-day `p25`–`p75` Usual Band, Focus Rhythm, Focus Quality, Habit Correlations, Domain Staleness Radar), Experience & Flow craft (Living Atmosphere, unified Session Veil, selective native View Transitions), and app-wide `Aa` `rem` Text Size stepper (`90%`–`120%`).
