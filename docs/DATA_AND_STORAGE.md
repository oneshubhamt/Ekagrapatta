# Data and storage

All user data stays locally in the browser. Primary durable storage uses **IndexedDB** (`ekagrapatta_db`, `IDB_VERSION = 1`), paired with lean write-ahead journals and UI hints in **`localStorage`** under `ekagrapatta.v1.*` keys.

Constants live in [`src/js/01-constants.js`](../src/js/01-constants.js):

```js
const APP_VERSION = '<tag>';   // builds dist/epv<tag>.html
const SCHEMA_VERSION = 1;
const IDB_NAME = 'ekagrapatta_db';
const IDB_VERSION = 1;
```

## Storage layers

### IndexedDB (`ekagrapatta_db` v1)

| Object store | Key path | Indexes / contents |
| --- | --- | --- |
| `meta` | `key` | Single record keyed by `'settings'` from `extractMeta(state)` (active goal/domain, timer prefs & `timerEndBehavior`, floor & weekday templates, posture, intent, theme/grayscale/`textScale`/chime, `lastRestIdx`, `restActivities`, `restRatingPrompt`, `voice`, `frictionRules`, `lastBackupAt`, `railState`, `railModules`, `designCraft`, `version`, `seq`, `updatedAt`). |
| `goals` | `id` | Index `status` (non-unique). Goal/track objects with nested `domains`. |
| `days` | `date` | Per-day records keyed by `YYYY-MM-DD` from `extractDay(date, d)`. |
| `notes` | `key` | Scratchpad (`'scratch'`) and per-domain durable notes (`'domain:<domainId>'`). Persisted on an isolated debounce/WAL pipeline so note typing never rewrites `meta`/`goals`/`days`. |

### `localStorage` (`ekagrapatta.v1.*`)

Every write goes through the single `lsSet()` helper in [`src/js/02-utils.js`](../src/js/02-utils.js) and is restricted to these four key constants (enforced by `build.py --check`):

| Key | Constant | Purpose |
| --- | --- | --- |
| `ekagrapatta.v1.journal` | `JOURNAL_KEY` | Lean write-ahead journal for `meta`, `goals`, and modified `days` (capped by `WAL_MAX_BYTES = 160000`; full-fallback retains up to `FALLBACK_MAX_DAYS = 14` recent days). |
| `ekagrapatta.v1.notes.wal` | `NOTE_WAL_KEY` | Isolated write-ahead journal for note edits/deletions (capped by `NOTE_WAL_MAX_BYTES = 250000`). |
| `ekagrapatta.v1.live` | `LIVE_KEY` | Active running/overtime timer snapshot (`tabId`, `phase`, `mode`, `status`, `targetSec`, `accumulatedMs`, `segmentStartedAt`, `endsAt`, `overtimeChimed`, `startedDateKey`, active Goal/Domain/Posture/Intent) — written on timer start/overtime/update, cleared on pause/reset/finish, auto-discarded past `LIVE_MAX_STALE_MS = 12h`, and protected from hijacking by cross-tab `timer-ping`. |
| `ekagrapatta.v1.theme` | `THEME_HINT_KEY` | Pre-paint `'light'` / `'dark'` (optional `:<90|95|110|120>` scale and `:gray` suffix) theme, text-scale & grayscale hint read by the inline `<head>` script before first paint. |

### Durability, multi-tab coordination & failure modes

- **Persistent storage:** After IndexedDB hydration succeeds (and on `appinstalled`), `storage.requestPersistence()` checks `navigator.storage.persisted()` and calls `navigator.storage.persist()`, updating `#settings-storage-status` in Settings while keeping the footer `#storage-pill` hidden unless a warning/fallback/read-only state occurs.
- **Web Locks serialization:** Async IndexedDB boot, recovery, and flush cycles (`hydrate()`, `flushNow()`, `flushNotesNow()`) serialize across tabs via `STORAGE_LOCK_NAME = 'ekagrapatta.v1.storage'`, falling back cleanly when `navigator.locks` is unavailable or rejects.
- **Cross-tab sync (`BroadcastChannel`):** `SYNC_CHANNEL_NAME = 'ekagrapatta.v1.sync'` broadcasts IndexedDB commits (`type: 'committed'`, deferred while modals/inputs are active), pauses concurrent timers in sibling tabs (`type: 'timer-started'` with `keepLiveTimer: true` so `ekagrapatta.v1.live` stays intact), and probes active remote timers on boot (`timer-ping` / `timer-alive`, `TIMER_PROBE_MS = 120ms`). WAL cleanup verifies committed `seq`/`ts` so concurrent tabs never drop newer writes.
- **Fallback & read-only modes:** If IndexedDB is unavailable, `storage` drops into `'fallback'` mode using the `localStorage` journals and warns the user to export backups regularly. If IndexedDB `meta.version > SCHEMA_VERSION` (either at boot or during live remote sync), `storage` enters `'readonly'` mode without overwriting IDB or WALs (`storage.mutate()` / `storage.saveNote()` return `false` and inputs lock `readOnly`).

## State shape (`SCHEMA_VERSION = 1`)

Produced by `createDefaultState()` and validated on load and import by `sanitizeState()` in [`src/js/03-schema.js`](../src/js/03-schema.js):

```js
{
  version: 1,
  seq: number,
  updatedAt: numberEpochMs,
  activeGoalId: string,
  activeDomainId: string,
  goals: [
    {
      id: string,                     // max 48 chars
      kind: 'goal' | 'track',
      name: string,                   // max 48 chars
      targetDate: 'YYYY-MM-DD' | '',
      tentative: string,              // max 40 chars
      status: 'active' | 'parked' | 'archived', // invariant: exactly one 'active'
      domains: [
        {
          id: string,                 // max 48 chars
          name: string,               // max 40 chars
          defaultPosture: 'seated' | 'standing',
          archived: boolean
        }
      ]
    }
  ],
  focusMin: number,                   // 1..180, default 25
  restMin: number,                    // 1..60, default 5
  autoRest: boolean,                  // default true
  timerEndBehavior: 'overtime' | 'auto', // default 'overtime'
  dailyFloor: number,                 // 1..16, default 4
  weekdayFloors: Record<'0'..'6', number>, // optional per-weekday floor overrides (1..16)
  posture: 'seated' | 'standing',
  intentText: string,                 // max 100 chars
  theme: 'light' | 'dark',
  grayscale: boolean,
  textScale: 90 | 95 | 100 | 110 | 120, // default 100; rem root scaling + pre-paint hint
  chime: boolean,                     // default true
  lastRestIdx: number,                // index into active rest rituals list
  restActivities: { id, title, desc }[] | null, // null = voice-linked defaults (up to 12 custom)
  restRatingPrompt: boolean,          // default true; show 1-5 rating strip in Rest
  voice: 'calm' | 'direct',           // default 'calm' (runtime UI copy tone)
  frictionRules: [                    // null (uses voice default) or 1..12 custom items
    { id: string, text: string }
  ] | null,
  lastBackupAt: numberEpochMs,        // 0 until first JSON export/copy (quiet Settings freshness readout)
  railState: 'auto' | 'open' | 'collapsed', // default 'auto' (Calm: collapsed, Direct: open)
  railModules: { posture: boolean, cues: boolean, sleep: boolean }, // all true by default
  designCraft: { atmosphere: boolean, veil: boolean }, // all true by default (depth & transitions always-on)
  days: {
    ['YYYY-MM-DD']: {
      blocks: number,                 // 0..100
      focusMinutes: number,           // 0..1440
      standingBlocks: number,         // 0..100
      floor: number,                  // 1..16 (resolved from weekdayFloors or dailyFloor)
      napFree: boolean,               // default true
      recoveryWins: number,           // 0..50
      review: string,                 // max 200 chars
      friction: Record<ruleId, true>, // safe rule IDs from active frictionRules
      sessions: [                     // max 100 per day (aligned with blocks cap)
        {
          ts: numberEpochMs,
          time: string,               // 'HH:MM'
          goalId: string,
          goalName: string,
          domainId: string,
          domainName: string,
          intent: string,             // max 100 chars
          minutes: number,            // 1..240
          posture: 'seated' | 'standing',
          isRecovery: boolean,
          isManual: boolean,
          isPartial: boolean,         // true when finished between 10% (>=60s) and <80% of target
          plannedMinutes: number | null,
          rating: 1 | 2 | 3 | 4 | 5 | null
        }
      ]
    }
  },
  notes: {
    ['scratch' | 'domain:<domainId>']: {
      key: string,
      body: string,                   // max 100,000 chars (NOTE_MAX_CHARS)
      updatedAt: numberEpochMs,
      domainId?: string,              // present for domain notes
      goalId?: string                 // optional goal link for domain notes
    }
  }
}
```

## Validation, compatibility & recovery

- **`sanitizeState()`** enforces schema bounds without migration shims: exactly one goal/track stays `'active'`, lists cap at `MAX_GOALS = 40`, `MAX_DOMAINS_PER_GOAL = 30`, `MAX_FRICTION_RULES = 12`, and `MAX_REST_ACTIVITIES = 12`, each goal retains at least one non-archived domain (falling back to `'Core Focus'`), invalid day keys are dropped, and `weekdayFloors` keeps integer overrides in `1..16` for keys `'0'` (Sun)–`'6'` (Sat).
- **Backup compatibility:** Clean IndexedDB namespace (`ekagrapatta_db`, `SCHEMA_VERSION = 1`) with zero runtime migration shims; legacy `afv16`–`afv22` JSON backups still import losslessly through `hasEkagraBackupSignature()` and `sanitizeState()`.
- **Floor resolution:** `getFloorForDate(state, dateKey)` returns the weekday override if defined, else `dailyFloor`. Adjusting `dailyFloor` prunes redundant matching entries from `weekdayFloors`.
- **WAL recovery on startup:** During `storage.hydrate()`, any `ekagrapatta.v1.journal` entry with higher `seq`/`ts` (or missing IDB store) and any newer `ekagrapatta.v1.notes.wal` entry are merged into IndexedDB, then cleared once committed.
- **Midnight rollover:** `startCalendarGuard()` checks every 30s (`30000ms`) so crossing midnight switches `activeDateKey` and clears transient selection state.

## Backups & exports

All export actions live in [`src/js/13-actions.js`](../src/js/13-actions.js) and trigger local downloads/clipboard copies:

- **JSON backup (`Export` / `Copy` / `Import` / `Paste`):** Downloads `ekagrapatta-v<tag>-backup-YYYY-MM-DD.json` containing the full `state` (`goals`, `days`, `notes`, settings). Importing validates via `sanitizeState()`, requires confirmation before replacing current data, and commits via `replaceAll` to IndexedDB + WAL.
- **CSV export (`CSV`):** Downloads `ekagrapatta-v<tag>-sessions-YYYY-MM-DD.csv` (`date, time, goal, kind, domain, intent, minutes, posture, source, rating_1to5, day_blocks, day_floor, day_minutes, nap_free, recovery_wins, day_review`). Every cell passes through `formatCsvCell()`, neutralizing spreadsheet formula injection prefixes (`=`, `+`, `-`, `@`, `	`, `
`) with a leading `'`.
- **Markdown notes export (`Export .md` / `All .md`):** Downloads either the active Scratchpad/Domain Note or a combined Markdown file of all non-empty notes.
- Because `file://` URLs can isolate IndexedDB/`localStorage` by path, export a JSON backup before moving or renaming the compiled HTML file, or migrate into a hosted `dist/pwa/` HTTPS origin via one **Export** / **Import** (or **Copy** / **Paste**) JSON backup.
