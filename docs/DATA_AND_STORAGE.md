# Data and storage

All user data stays locally in the browser. Durable persistence uses **IndexedDB** (`ekagrapatta_db`, `IDB_VERSION = 6`) exclusively, paired with a strict 3-key **`localStorage`** boundary (`ekagrapatta.v6[.<profileId>].live`, `ekagrapatta.v6.device`, and `ekagrapatta.v6.profiles`) for active timer reload recovery, pre-paint device preferences, and multi-profile container routing.

Constants live in [`src/ts/core/constants.ts`](../src/ts/core/constants.ts):

```ts
export const APP_VERSION = '<tag>';   // PWA version & SW cache tag (v<tag>)
export const SCHEMA_VERSION = 6;
export const IDB_NAME = 'ekagrapatta_db';
export const IDB_VERSION = 6;
```

## Storage layers

### IndexedDB (`ekagrapatta_db[_<profileId>]` v6 — 5 isolated stores, zero secondary indexes)

| Object store | Key path | Contents & write cadence |
| --- | --- | --- |
| `meta` | `key` | Cadence-split into 4 keyed records: `'clock'` (`extractMetaClock`: `version`, `seq`, `updatedAt`, `notesUpdatedAt`), `'config'` (`extractMetaConfig`: synced settings, excluding `lastBackupAt`), `'workspace'` (`extractMetaWorkspace`: `activeGoalContextId`, `activeDomainId`), and `'local'` (`extractMetaLocal`: unsynced per-profile `lastBackupAt`, `intentText`, `posture`, `lastRestIdx`, excluded from backups/sync). |
| `goals` | `id` | Goals & Tracks with deterministic `sortOrder`, `status` (sole persisted truth for active North Star & Companion Tracks), `accentToken`, `phases[]`, `cycles[]`, `pauseState`, `domains[]`, and frozen `pattaSnapshot` closure cards. Updated via per-ID delta patches. |
| `days` | `date` | Sparse per-day records (`YYYY-MM-DD`) via `extractDay()` / `extractBlock()` omitting default/empty fields (overtime derived from `Math.max(0, actualMin - plannedMin)`; daily totals and `recoveryWins` derived purely via `getDaySummary()`). Pristine empty days prune automatically on day/config mutations. |
| `calendar` | `id` | Local time anchors, multi-day spans, non-blocking timed point events (`timeMode: 'interval' | 'point' | 'allDay'`), recurrence rules (`RRULE`/`EXDATE`), milestones, optional Goal/Track links (`goalId`), and `.ics` imports isolated from focus logs. |
| `notes` | `key` | `{ key, body, updatedAt }` records keyed by nominal `NoteKey` (`isValidNoteKey()` / `parseNoteKey()`) for Scratchpad (`'scratch'`), per-domain (`'domain:<domainId>'`), goal strategy (`'goal:<goalId>'`), and Daily Diary (`'diary:<YYYY-MM-DD>'`; `NOTE_MAX_CHARS = 100000`, `MAX_NOTES = 5000`). Managed behind **`noteRepo`** (`storage.notes`, returning branded `NotesMap`): Stage 2A `getAllKeys()` index, 32-entry LRU cache (`NOTE_CACHE_MAX = 32`, dirty entries pinned), and streaming `openCursor()` search/export. |

### `localStorage` (`ekagrapatta.v6.*` — strict 3-key boundary)

Every write routes through the single `lsSet()` helper in [`src/ts/core/utils.ts`](../src/ts/core/utils.ts) and is restricted to three `storageScope`-parameterized keys (`storage.getScope().liveKey`, `storageScope.devicePrefsKey`, and `storageScope.profilesKey`, enforced by `build.py --check`):

| Key | Constant | Purpose |
| --- | --- | --- |
| `ekagrapatta.v6[.<profileId>].live` | `LIVE_KEY` | Per-profile reload-resilient running/overtime timer snapshot (`tabId`, `phase`, `mode`, `status`, `targetSec`, `accumulatedMs`, `segmentStartedAt`, `endsAt`, `overtimeChimed`, `overrideFocusMin`, `startedDateKey`, `activeBlockId`, active Goal/Domain/Posture/Intent, optional `restTitle`), protected by cross-tab `timer-ping`. |
| `ekagrapatta.v6.device` | `DEVICE_PREFS_KEY` | Synchronous pre-paint JSON store for device-local preferences (`theme`, `grayscale`, `textScale`, `chime`, `railState`, `railModules`, `designCraft`) read by `<head>` before first paint. Hydrated at boot via `initBootDevicePrefs()`, bypasses IDB/`clock.seq`, and stays local across backup restores & profile switches. |
| `ekagrapatta.v6.profiles` | `PROFILES_KEY` | Device-local `ProfileRegistry` (`activeProfileId`, `profiles[]`, max `MAX_PROFILES = 12`) mapping profile IDs to isolated IndexedDB databases (`ekagrapatta_db_<profileId>`), Web Locks, and `BroadcastChannel` scopes for live zero-reload `profileContainer.switchProfile()`. |

## Durability, windowed boot, recovery & multi-tab sync

- **Compile-time read-only state & 7-lane draft mutators:** Exported `state` is `DeepReadonly<WorkspaceState>` (`ReadonlyWorkspaceState`) with branded domain maps (`DaysMap`, `CalendarMap`, `FrictionMap`, `NotesMap`); all runtime mutations route through `ScopedDraft<K>` + key-isolated single-entity lanes (`mutateDay(dayKey, (day, read) => ...)`, `mutateGoal(goalId, (goal, read) => ...)`, `mutateCalendarEvent(evtId, (evt, read) => ...)`) alongside collection/config lanes (`mutateDevice()`, `mutateLocal()`, `mutateConfig()`, `mutateWorkspace()`, `mutateGoals()`, `mutateCalendar()`, symmetric `*With<R>()` returning discriminated `MutateResult<R>` on every lane, slice-snapshot rollback on throw or no-target return, debounced headline commits, and lock-serialized `async replaceAll()`). `applyStorePatch()` writes only touched/deleted IDs and affected `meta` records in one atomic IDB transaction serialized across same-tab async ops and cross-tab Web Locks (`STORAGE_LOCK_NAME = 'ekagrapatta.v6.storage'`). Debounced writes flush on `visibilitychange` (hidden), `pagehide`, and Service Worker reload via `storage.flushPending()`.
- **Auto-reopening IDB resilience:** All IDB read/write entry points across `storage/idb.ts`, `storage/note-repo.ts`, and `storage/engine.ts` run through `transport.runWithDbRetry()`, reopening stale/closed connections reclaimed by iPadOS/WebKit during background suspension. `openDb()` is `globalThis`-safe and purely additive (zero `deleteObjectStore` wipes).
- **On-demand O(1) 90-day windowed boot:** Stage 1 (`readIdbCore`) loads `meta`, `goals`, `calendar` (max `MAX_CALENDAR_EVENTS = 2000`), and `[today - 91d .. future]` of `days` via `IDBKeyRange.lowerBound()` (`DAYS_BOOT_WINDOW_DAYS = 90` + 1-day Night-Owl cushion). Older days hydrate on demand via `storage.ensureAllDaysHydrated()` in cooperative **60-day slices** (`OLDER_DAYS_CHUNK_SIZE = 60`, 0ms urgent promotion).
- **Per-store revisions & `noteRepo` safety:** Per-store revisions (`storage.getRev()`) and `getCacheRevToken()` keep rolling 90-day `computeEnergyTide()` (`ENERGY_TIDE_WINDOW_DAYS = 90`) and `computeInsights()` memoized across unrelated edits. `noteRepo` orders queued `pendingReplaceNotes` ahead of incremental flushes, excludes `pendingPreIndexDeletes` across `search()`/`exportAll()`/`isPending()`, and notifies `onNoteCommitted` for absent pre-index clears upon index hydration.
- **Delta-only `BroadcastChannel` sync:** `SYNC_CHANNEL_NAME = 'ekagrapatta.v6.sync'` broadcasts mutated key lists so sibling tabs fetch only changed records via branded `readIdbKeys()` (`IdbKeyPatch`). Pure `meta:'local'` writes bypass `clock.seq` (`kind: 'local'`), device prefs sync via `kind: 'device'`, note commits advance `clock.notesUpdatedAt` monotonically on durable write, and full replacements emit `workspace:replaced` and bump `daysHydrateEpoch`.
- **Read-only, unavailable & daily-cap protection:** Enters `'readonly'` if IDB `clock.version > SCHEMA_VERSION`, and degrades to warning-badged `'unavailable'` in-memory mode if IDB cannot open. `MAX_BLOCKS_PER_DAY = 120` is non-evicting (inscribing an existing planned block in place still succeeds at cap); on reload, `restoreLiveTimer()` preserves `LIVE_KEY` only in `'readonly'` mode and clears it with a cap toast when writable.

- **Multi-profile containerization & live scope rebinding (`storage/*`, `actions/manage.ts`):** `storage.rebindScope(nextScope)` flushes outgoing dirty data, calls `transport.dispose()` (closing the prior IDB connection and `BroadcastChannel` and resolving any pending timer probes), resets `noteRepo` and dirty bags, re-attaches all registered sync/timer listeners onto the new profile's transport, hydrates the target profile's isolated IDB database, and emits `workspace:replaced` (`source: 'profile-switch'`). `profileContainer.switchProfile()` coordinates headline flush, timer reset, full module cache invalidation via `resetRegisteredCaches()`, scope rebinding, and UI re-render with zero cross-profile bleed and no page reload.

## Canonical state shape (`SCHEMA_VERSION = 6`)

Produced by `createDefaultState()` and validated by `sanitizeState()` in [`src/ts/core/schema.ts`](../src/ts/core/schema.ts). In-memory `state` mirrors on-disk ownership across 8 explicit top-level slots: `{ clock, config, workspace, local, device, goals, days, calendar }`:

- **Goals & Tracks (`goals[]`, max `MAX_GOALS = 40`):** Deterministic `sortOrder`, `status` (`'planned' | 'active' | 'paused' | 'completed' | 'retired'`), `accentToken` (`'sage' | 'slate' | 'amber' | 'plum' | 'clay'`), `phases[]` (max `8`), `cycles[]` (max `24`), `pauseState`, `pattaSnapshot`, and `domains[]` (max `30`, `>= 1` active while open). Invariant: `goal.status === 'active'` is the sole persisted truth — at most **1** active North Star (`getPrimaryGoal()`) plus up to **2** active Companion Tracks (`getActiveCompanionTracks()`).
- **Unified Dayline Blocks (`days[YYYY-MM-DD].blocks[]`, max `120`):** Polymorphic stream (`'bead' -> 'anchored' -> 'inscribed'`) with 48-bit CSPRNG IDs (`makeId()`), DST-safe `plannedStartMin` (`0..1439`), exact epoch `startAt`/`endAt`, `plannedMin`, `actualMin`, `source` (`'timer' | 'manual' | 'recovery' | 'partial'`), `rating` (`1..5`), and nullable `ref: { kind, id } | null` extensibility seam.
- **Pure selectors & calendar engine (`core/calendar.ts`, `core/selectors.ts`, `core/analytics.ts`):** `getDaySummary()`, `resolveDayRhythm()`, `getDayFloorProgress()`, `isDayFloorMet()`, `getInscribedFocusBlocks()`, `getUnscheduledBeads()`, `getCompletedArchivePlates()`, `resolveBlockLabels()`, `computeEnergyTide()`, `computeInsights()`, `getDayProjection()`, `getDaylinePointMarkers()`, `buildWorkspaceSnapshot()`, plus civil date math, `RRULE`/`EXDATE` expansion (`expandCalendarRange()`), overlap lanes (`packOverlapLanes()`), open pockets (`computeOpenPockets()`), and RFC 5545 `.ics` parsing/export (`parseIcsText()`, `buildIcsExport()`).

## Backups & exports

All export filenames and timestamps resolve cutoff-aware logical dates via `getActiveDateKey()`:

- **Strict v6 JSON backup (`ekagrapatta-v<tag>-backup-YYYY-MM-DD.json`):** Generated by `buildBackupPayload()` as `{ app: 'ekagrapatta', schemaVersion: 6, exportedAt, meta: { config, workspace }, goals, days, calendar, notes }` (internal IDB `key` fields stripped) and validated by `hasEkagraBackupSignature()`. Importing awaits `storage.replaceAll()` before confirming persistence and preserves `state.device` and `state.local`.
- **CSV export (`ekagrapatta-v<tag>-sessions-YYYY-MM-DD.csv`):** Formula-neutralized (`formatCsvCell()`) per-block session rows with `day_headline` and derived `recovery_wins`.
- **Markdown notes export (`ekagrapatta-*-YYYY-MM-DD.md`):** Single-note (`exportCurrentNoteMd()`) and full-archive (`exportAllNotesMd()` / `buildAllNotesMarkdown()`) exports streamed from `noteRepo`.
- **RFC 5545 `.ics` import & export (`ekagrapatta-plan-YYYY-MM-DD.ics`):** Dependency-free `VEVENT` parser (CRLF unfolding, quote-aware parameter splitting, single-pass RFC 5545 unescaping, `VALUE=DATE` exclusive `DTEND`, `RRULE` `COUNT`→`UNTIL`, `EXDATE`, detached `RECURRENCE-ID` + `STATUS:CANCELLED`, idempotent `externalUid` upsert + same-feed pruning + smart `MAX_CALENDAR_EVENTS = 2000` eviction preserving `goalId` links, zero-duration timed point events, and `DAILY`/`WEEKLY`/`MONTHLY`/`YEARLY` recurrence) and UTF-8 75-octet folded exporter.
