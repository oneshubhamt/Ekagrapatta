# Data and storage

All user data stays locally in the browser. Durable persistence uses **IndexedDB** (`ekagrapatta_db`, `IDB_VERSION = 5`) exclusively, paired with a strict 2-key **`localStorage`** boundary (`ekagrapatta.v5.live` and `ekagrapatta.v5.device`) for active timer reload recovery and pre-paint device preferences.

Constants live in [`src/ts/01-constants.ts`](../src/ts/01-constants.ts):

```ts
export const APP_VERSION = '<tag>';   // PWA version & SW cache tag (v<tag>)
export const SCHEMA_VERSION = 5;
export const IDB_NAME = 'ekagrapatta_db';
export const IDB_VERSION = 5;
```

## Storage layers

### IndexedDB (`ekagrapatta_db` v5 — 5 isolated stores, zero secondary indexes)

| Object store | Key path | Contents & write cadence |
| --- | --- | --- |
| `meta` | `key` | Cadence-split into 4 keyed records: `'clock'` (`extractMetaClock`: `version`, `seq`, `updatedAt`, `notesUpdatedAt`), `'config'` (`extractMetaConfig`: synced settings, excluding `lastBackupAt`), `'workspace'` (`extractMetaWorkspace`: `activeGoalContextId`, `activeDomainId`), and `'local'` (`extractMetaLocal`: unsynced per-profile `lastBackupAt`, `intentText`, `posture`, `lastRestIdx` excluded from backups/sync). |
| `goals` | `id` | Goals & Tracks with deterministic `sortOrder`, `status` (sole persisted truth for active North Star & Companion Tracks), `accentToken`, `phases[]`, `cycles[]`, `pauseState`, `domains[]`, and frozen `pattaSnapshot` closure cards. Updated via per-ID delta patches. |
| `days` | `date` | Sparse per-day records (`YYYY-MM-DD`) via `extractDay()` omitting default/empty fields and serializing `blocks[]` sparsely via `extractBlock()` (overtime derived from `Math.max(0, actualMin - plannedMin)`, daily totals and `recoveryWins` derived purely via `getDaySummary()`). Pristine empty days are pruned automatically on day/config mutations. |
| `calendar` | `id` | Local time anchors, multi-day spans, non-blocking timed point events (`timeMode: 'interval' | 'point' | 'allDay'`), recurrence rules (`RRULE`/`EXDATE`), milestones, optional Goal/Track links (`goalId`), and `.ics` imports isolated from focus logs. |
| `notes` | `key` | `{ key, body, updatedAt }` records validated by strict string-guarded `isValidNoteKey()` for Scratchpad (`'scratch'`), per-domain notes (`'domain:<domainId>'`), goal strategy notes (`'goal:<goalId>'`), and date-keyed Daily Diary entries (`'diary:<YYYY-MM-DD>'`; `NOTE_MAX_CHARS = 100000`, `MAX_NOTES = 5000`). Decoupled from `state` behind **`noteRepo`** (`storage.notes`): Stage 2A `getAllKeys()` index, per-key `get(key)` into a 32-entry LRU cache (`NOTE_CACHE_MAX = 32`, dirty entries pinned), and streaming `openCursor()` search/export. |

### `localStorage` (`ekagrapatta.v5.*` — strict 2-key boundary)

Every write routes through the single `lsSet()` helper in [`src/ts/02a-utils-pure.ts`](../src/ts/02a-utils-pure.ts) and is restricted to two `storageScope`-parameterized keys (`storageScope.liveKey` and `storageScope.devicePrefsKey`, enforced by `build.py --check`):

| Key | Constant | Purpose |
| --- | --- | --- |
| `ekagrapatta.v5.live` | `LIVE_KEY` | Reload-resilient running/overtime timer snapshot (`tabId`, `phase`, `mode`, `status`, `targetSec`, `accumulatedMs`, `segmentStartedAt`, `endsAt`, `overtimeChimed`, `overrideFocusMin`, `startedDateKey`, `activeBlockId`, active Goal/Domain/Posture/Intent, optional `restTitle`), protected by cross-tab `timer-ping`. |
| `ekagrapatta.v5.device` | `DEVICE_PREFS_KEY` | Synchronous pre-paint JSON store for device-local preferences (`theme`, `grayscale`, `textScale`, `chime`, `railState`, `railModules`, `designCraft`) read by `<head>` before first paint. Bypasses IDB/`clock.seq` and stays local across backup restores. |

## Durability, windowed boot, recovery & multi-tab sync

- **Typed lane mutators & atomic delta patches:** State mutations route through ownership-scoped helpers (`storage.mutateDevice()`, `mutateLocal()`, `mutateConfig()`, `mutateWorkspace()`, `mutateDay()`, `mutateGoals()`, `mutateCalendar()`, generic discriminated `MutateResult<R>` variants `mutateDayWith<R>()` / `mutateGoalsWith<R>()`, and lock-serialized `async replaceAll()`). `applyStorePatch()` writes only touched/deleted IDs and affected `meta` records in one atomic IDB transaction serialized across both same-tab async ops and cross-tab Web Locks (`STORAGE_LOCK_NAME = 'ekagrapatta.v5.storage'`). Debounced writes flush immediately on `visibilitychange` (hidden), `pagehide`, and Service Worker reload via `storage.flushPending()`.
- **Symmetric auto-reopening IDB resilience:** All IDB read/write entry points across `05a`/`05b`/`05c` run through `transport.runWithDbRetry()`, automatically reopening stale/closed connections reclaimed by iPadOS/WebKit during background suspension. `openDb()` is `globalThis`-safe and purely additive (zero `deleteObjectStore` wipes).
- **On-demand O(1) 90-day windowed boot:** Stage 1 (`readIdbCore`) loads `meta`, `goals`, `calendar` (up to `MAX_CALENDAR_EVENTS = 2000`), and `[today - 91d .. future]` of `days` via `IDBKeyRange.lowerBound()` (`DAYS_BOOT_WINDOW_DAYS = 90` + 1-day Night-Owl cutoff cushion). Older days stay on disk until an on-demand caller (Insights, Plan past cutoff / Horizon, Goal Manager, older-day mutation, or fail-closed exports) calls `storage.ensureAllDaysHydrated()` (cooperative **60-day slices**, `OLDER_DAYS_CHUNK_SIZE = 60`, with 0ms urgent promotion).
- **Per-store revision tokens & noteRepo safety:** Lightweight per-store revisions (`storage.getRev()`) and unified `getCacheRevToken()` keep rolling 90-day `computeEnergyTide()` (`ENERGY_TIDE_WINDOW_DAYS = 90`) and `computeInsights()` memoized across unrelated edits. `noteRepo` orders queued `pendingReplaceNotes` ahead of incremental note flushes, excludes `pendingPreIndexDeletes` across `search()`, `exportAll()`, and `isPending()`, and notifies `onNoteCommitted` for absent pre-index clears upon index hydration.
- **Delta-only `BroadcastChannel` sync:** `SYNC_CHANNEL_NAME = 'ekagrapatta.v5.sync'` broadcasts mutated key lists so sibling tabs fetch only changed records via `readIdbKeys()`. Pure `meta:'local'` writes bypass `clock.seq` (`kind: 'local'`), device prefs sync via `kind: 'device'`, note commits advance `clock.notesUpdatedAt` strictly monotonically upon durable write, and full replacements emit `workspace:replaced` and bump `daysHydrateEpoch`.
- **Read-only, unavailable & daily-cap protection:** Switches to `'readonly'` mode if IDB `clock.version > SCHEMA_VERSION`, and degrades to warning-badged `'unavailable'` in-memory mode if IDB cannot open. `MAX_BLOCKS_PER_DAY = 120` is non-evicting (inscribing an existing planned block in place still succeeds at cap); on reload, `restoreLiveTimer()` keeps `LIVE_KEY` intact only in `'readonly'` mode and clears it with a daily-cap toast when writable.

## Canonical state shape (`SCHEMA_VERSION = 5`)

Produced by `createDefaultState()` and validated by `sanitizeState()` in [`src/ts/03-schema.ts`](../src/ts/03-schema.ts). In-memory `state` mirrors on-disk ownership across 8 explicit top-level slots: `{ clock, config, workspace, local, device, goals, days, calendar }`:

- **Goals & Tracks (`goals[]`, max 40):** Deterministic `sortOrder`, `status` (`'planned' | 'active' | 'paused' | 'completed' | 'retired'`), `accentToken` (`'sage' | 'slate' | 'amber' | 'plum' | 'clay'`), `phases[]` (max 8), `cycles[]` (max 24), `pauseState`, `pattaSnapshot`, and `domains[]` (max 30, `>= 1` active while open). Invariant: `goal.status === 'active'` is the sole persisted truth — at most **1** active North Star (`getPrimaryGoal()`) plus up to **2** active Companion Tracks (`getActiveCompanionTracks()`).
- **Unified Dayline Blocks (`days[YYYY-MM-DD].blocks[]`, max 120):** Polymorphic stream (`'bead' -> 'anchored' -> 'inscribed'`) with 48-bit CSPRNG IDs (`makeId()`), DST-safe `plannedStartMin` (`0..1439`), exact epoch `startAt`/`endAt`, `plannedMin`, `actualMin`, `source` (`'timer' | 'manual' | 'recovery' | 'partial'`), `rating` (`1..5`), and nullable `ref: { kind, id } | null` extensibility seam.
- **Pure selectors & calendar engine (`03b-calendar.ts`, `03c-selectors.ts`, `04-analytics.ts`):** `getDaySummary()`, `resolveDayRhythm()`, `getDayFloorProgress()`, `isDayFloorMet()`, `getInscribedFocusBlocks()`, `getUnscheduledBeads()`, `getCompletedArchivePlates()`, `resolveBlockLabels()`, `computeEnergyTide()`, `computeInsights()`, `getDayProjection()`, `getDaylinePointMarkers()`, `buildWorkspaceSnapshot()`, plus civil date math, `RRULE`/`EXDATE` expansion (`expandCalendarRange()`), overlap lanes (`packOverlapLanes()`), open pockets (`computeOpenPockets()`), and RFC 5545 `.ics` parsing/export (`parseIcsText()`, `buildIcsExport()`).

## Backups & exports

All export filenames and timestamps resolve cutoff-aware logical dates via `getActiveDateKey()`:

- **Strict v5 JSON backup (`ekagrapatta-v<tag>-backup-YYYY-MM-DD.json`):** Generated by `buildBackupPayload()` as `{ app: 'ekagrapatta', schemaVersion: 5, exportedAt, meta: { config, workspace }, goals, days, calendar, notes }` (internal IDB `key` fields stripped) and validated strictly by `hasEkagraBackupSignature()`. Importing awaits `storage.replaceAll()` before confirming persistence and preserves device preferences (`state.device`) and local operational state (`state.local`).
- **CSV export (`ekagrapatta-v<tag>-sessions-YYYY-MM-DD.csv`):** Formula-neutralized (`formatCsvCell()`) per-block session rows with `day_headline` and derived `recovery_wins`.
- **Markdown notes export (`ekagrapatta-*-YYYY-MM-DD.md`):** Single-note (`exportCurrentNoteMd()`) and full-archive (`exportAllNotesMd()` / `buildAllNotesMarkdown()`) exports streamed from `noteRepo`.
- **RFC 5545 `.ics` import & export (`ekagrapatta-plan-YYYY-MM-DD.ics`):** Dependency-free `VEVENT` parser (CRLF unfolding, quote-aware parameter splitting, single-pass RFC 5545 unescaping, `VALUE=DATE` exclusive `DTEND`, `RRULE` `COUNT`→`UNTIL`, `EXDATE`, detached `RECURRENCE-ID` + `STATUS:CANCELLED`, idempotent `externalUid` upsert + same-feed pruning + smart `MAX_CALENDAR_EVENTS = 2000` eviction preserving `goalId` links, zero-duration timed point events, and `DAILY`/`WEEKLY`/`MONTHLY`/`YEARLY` recurrence) and UTF-8 75-octet folded exporter.
