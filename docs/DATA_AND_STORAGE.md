# Data and storage

All user data stays locally in the browser. Primary durable storage uses **IndexedDB** (`ekagrapatta_db`, `IDB_VERSION = 3`), paired with lean write-ahead journals and UI hints in **`localStorage`** under `ekagrapatta.v3.*` keys.

Constants live in [`src/js/01-constants.js`](../src/js/01-constants.js):

```js
const APP_VERSION = '<tag>';   // builds dist/epv<tag>.html
const SCHEMA_VERSION = 3;
const IDB_NAME = 'ekagrapatta_db';
const IDB_VERSION = 3;
```

## Storage layers

### IndexedDB (`ekagrapatta_db` v3 — 5 isolated stores)

| Object store | Key path | Indexes / contents |
| --- | --- | --- |
| `meta` | `key` | Single record keyed by `'settings'` from `extractMeta(state)` (`primaryGoalId`, `activeTrackIds[]`, `activeGoalContextId`, `activeDomainId`, `dayWindow`, `dayCutoffMin`, `focusMin`, `restMin`, `autoRest`, `timerEndBehavior`, `floorUnit`, `defaultRhythm`, `seasons[]`, `posture`, `intentText`, `theme`, `grayscale`, `textScale`, `chime`, `lastRestIdx`, `restActivities`, `restRatingPrompt`, `voice`, `frictionRules`, `lastBackupAt`, `railState`, `railModules`, `designCraft`, `version`, `seq`, `updatedAt`). |
| `goals` | `id` | Indexes `status`, `kind` (non-unique). Goals & Tracks with `accentToken`, `phases[]`, `cycles[]`, `pauseState`, `domains[]`, and frozen `pattaSnapshot` closure cards. Updated via per-ID delta patches. |
| `days` | `date` | Per-day records keyed by `YYYY-MM-DD` from `extractDay(date, d)` (`dayMode` nullable, history-safe `floorLocked: { value, unit } | null`, `floorPinned`, `napFree`, `recoveryWins`, `review`, `friction`, unified `blocks[]` stream, `updatedAt`). Zero denormalized counters — daily totals derive purely via `getDaySummary()`. |
| `calendar` | `id` | Indexes `startDate`, `source`, `externalUid` (non-unique). Local time anchors, multi-day spans, recurring rules, milestones, and `.ics` imports isolated from focus logs. |
| `notes` | `key` | Scratchpad (`'scratch'`), per-domain notes (`'domain:<domainId>'`), goal strategy notes (`'goal:<goalId>'`), and date-keyed daily diary entries (`'diary:<YYYY-MM-DD>'`, up to `NOTE_MAX_CHARS = 100000`, `MAX_NOTES = 5000`). Isolated debounced write lane + deferred Stage 2 boot hydration. |

### `localStorage` (`ekagrapatta.v3.*`)

Every write goes through the single `lsSet()` helper in [`src/js/02-utils.js`](../src/js/02-utils.js) and is restricted to these four key constants (enforced by `build.py --check`):

| Key | Constant | Purpose |
| --- | --- | --- |
| `ekagrapatta.v3.journal` | `JOURNAL_KEY` | Incremental write-ahead journal for small mutations (`WAL_MAX_BYTES = 160000`; full-fallback retains up to `FALLBACK_MAX_DAYS = 14` days). Bypassed for bulk `replaceAll` restores and bulk calendar imports when IndexedDB is healthy. |
| `ekagrapatta.v3.notes.wal` | `NOTE_WAL_KEY` | Isolated write-ahead journal for note edits/deletions (`NOTE_WAL_MAX_BYTES = 250000`). |
| `ekagrapatta.v3.live` | `LIVE_KEY` | Reload-resilient running/overtime timer snapshot (`tabId`, `phase`, `mode`, `status`, `targetSec`, `accumulatedMs`, `segmentStartedAt`, `endsAt`, `overtimeChimed`, `startedDateKey`, `activeBlockId`, active Goal/Domain/Posture/Intent), protected by cross-tab `timer-ping`. |
| `ekagrapatta.v3.theme` | `THEME_HINT_KEY` | Synchronous pre-paint `'light'` / `'dark'` (optional `:<90|95|110|120>` scale and `:gray` suffix) hint read by `<head>` before first paint. |

### Durability, delta-patching, 2-stage boot & multi-tab sync

- **Unified per-ID delta-patch pipeline:** `applyStorePatch()` commits only mutated and explicitly deleted IDs across `goals`, `days`, and `calendar` inside a single atomic IndexedDB transaction.
- **Two-stage boot hydration:** Stage 1 (`readIdbCore`) hydrates `meta`, `goals`, `days`, and `calendar` for instant first paint; Stage 2 (`ensureNotesHydrated`) defers heavy `notes` reads until browser idle, Notes Drawer open, or Backup/Markdown export.
- **Direct-to-IDB bulk commits:** `replaceAll` backup restores and bulk imports commit directly to IndexedDB under `STORAGE_LOCK_NAME = 'ekagrapatta.v3.storage'` without passing large payloads through the 160 KB `localStorage` WAL.
- **Surgical `BroadcastChannel` invalidation:** `SYNC_CHANNEL_NAME = 'ekagrapatta.v3.sync'` broadcasts mutated key lists (`changed: { meta, goals, deletedGoals, days, deletedDays, calendar, deletedCalendar, notes }`) so sibling tabs fetch only changed records via `readIdbKeys()` (falling back to full read only on `replaceAll`).
- **Fallback & read-only protection:** Falls back cleanly to `localStorage` journals if IndexedDB is unavailable, and switches immediately to `'readonly'` mode if IndexedDB `meta.version > SCHEMA_VERSION`.

## Canonical state shape (`SCHEMA_VERSION = 3`)

Produced by `createDefaultState()` and validated by `sanitizeState()` in [`src/js/03-schema.js`](../src/js/03-schema.js):

- **Goals & Tracks (`goals[]`):** `status` in `'planned' | 'active' | 'paused' | 'completed' | 'retired'`, curated `accentToken` (`'sage' | 'slate' | 'amber' | 'plum' | 'clay'`), `phases[]` (max 8), `cycles[]` (max 24), `pauseState`, `pattaSnapshot`, and `domains[]` (max 30, `>= 1` non-archived while active). Invariant: at most **1** active Goal (`primaryGoalId`) plus up to **2** active Companion Tracks (`activeTrackIds[]`).
- **Unified Dayline Blocks (`days[YYYY-MM-DD].blocks[]`, max 120):** Polymorphic stream progressing `'bead' -> 'anchored' -> 'inscribed'` with DST-safe `plannedStartMin` (`0..1439`), exact epoch `startAt` / `endAt`, `plannedMin`, `actualMin`, `overtimeMin`, single `source` enum (`'timer' | 'manual' | 'recovery' | 'partial'`), `rating` (`1..5`), optional `archivedLabel`, and nullable `ref: { kind, id } | null` extensibility seam for future Plans / Spaced Revision.
- **Pure selectors & calendar engine ([`src/js/03b-selectors.js`](../src/js/03b-selectors.js), [`src/js/04b-calendar.js`](../src/js/04b-calendar.js)):** `getDaySummary(dayRec)`, `resolveDayRhythm(state, dateKey, rec)` (resolving active Workspace Season or `meta.defaultRhythm`, `blocks | minutes` unit, Explicit vs. Relative Day Mode, and history-safe `floorLocked`), `getDayFloorProgress()`, `isDayFloorMet()`, `getInscribedFocusBlocks(dayRec)`, `getInscribedRestBlocks(dayRec)`, `getUnscheduledBeads(dayRec)`, `getActiveFocusGoalIds(state)`, `getCompletedArchivePlates(state)`, `resolveBlockLabels(blk)`, `state.seq`-memoized `computeEnergyTide(state, todayIso)` (shared across Dayline gutter and Insights Rhythm), `getDayProjection(state, dateKey)`, `buildWorkspaceSnapshot(state, dateKey, { includePrivateText })`, plus standalone civil math, `RRULE`/`EXDATE` expansion (`expandCalendarRange()`), greedy overlap lanes (`packOverlapLanes()`), open pockets (`computeOpenPockets()`), and RFC 5545 `.ics` parsing/export (`parseIcsText()`, `buildIcsExport()`).

## Backups & exports

- **Strict v3 JSON backup (`ekagrapatta-v<tag>-backup-YYYY-MM-DD.json`):** Generated by `buildBackupPayload()` with envelope `{ app: 'ekagrapatta', schemaVersion: 3, exportedAt, meta, goals, days, calendar, notes }`. Validated strictly by `hasEkagraBackupSignature()` with zero legacy shims.
- **CSV export (`ekagrapatta-v<tag>-sessions-YYYY-MM-DD.csv`):** Formula-neutralized (`formatCsvCell()`) per-block session rows derived from `getInscribedFocusBlocks()` and `getDaySummary()`.
- **RFC 5545 `.ics` import & export (`ekagrapatta-plan-YYYY-MM-DD.ics`):** Dependency-free `VEVENT` parser (CRLF unfolding, `VALUE=DATE` exclusive `DTEND`, `RRULE` `COUNT`→`UNTIL`, `EXDATE`, master/detached `RECURRENCE-ID` + `STATUS:CANCELLED`, idempotent `externalUid` upsert via `bulk: true` WAL bypass) and UTF-8 75-octet folded exporter.
