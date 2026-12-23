# Ekagra Patta

**Ekagra Patta** (*ekāgra-paṭṭa*, "slate of one-pointed focus" — `epva54`, `SCHEMA_VERSION = 3`) is a local-first, zero-dependency workspace to cultivate habits and focus. Modular vanilla HTML/CSS/JS is compiled with standard-library Python 3 (`build.py`) into both a 100% offline single-file HTML app (`dist/epva54.html`) and a Firebase-ready Progressive Web App (`dist/pwa/`).

## Run, Rebuild & Deploy

Day-to-day usage requires no server, npm, or internet connection — open `dist/epva54.html` directly in any modern browser, or deploy `dist/pwa/` as an installable offline PWA.

```sh
python3 build.py                                  # Build dist/epva54.html + dist/pwa/
python3 build.py --check                          # Build + static CLEER QA + PWA QA + full QA suite
python3 build.py --out path/to/ekagrapatta.html   # Optional custom single-file output path
python3 build.py --no-pwa                         # Optional single-file-only build
```

### Firebase Hosting (PWA)

`firebase.json` serves `dist/pwa` with strict SW/HTML revalidation, build-time SHA-256 CSP + Trusted Types, COOP, and `Permissions-Policy` headers (see [Architecture](docs/ARCHITECTURE.md#4-runtime--static-qa-invariants)); `.firebaserc` is preconfigured for the `ekagrapatta` project ID.

```sh
python3 build.py --check
firebase deploy --only hosting
```

> **Offline & zero-dependency guarantee:** Both `dist/epva54.html` and `dist/pwa/` contain zero external runtime URLs or third-party libraries. All data stays locally in browser IndexedDB (`ekagrapatta_db`, v3) with automatic Persistent Storage, Web Locks, `BroadcastChannel` multi-tab sync, and lean `localStorage` write-ahead journals (see [Data & Storage](docs/DATA_AND_STORAGE.md)).

## Features

- **Dual distribution (Single-File + Installable PWA):** 100% offline single-file `dist/epva54.html` alongside a full PWA bundle (`dist/pwa/`) with Bindu Slate icons, app shortcuts (`?view=plan`, `?view=focus`, `?view=insights`, `?action=notes`) via `launch_handler` + `launchQueue`, offline-first content-hashed Service Worker (`sw.js`), and timer-safe **Install App** / **Update Ready** controls.
- **Unified Focus & Rest Stage (`#session-stage`):** Active Goal / Track strip (one active focus alongside companion tracks & planned/paused targets), elapsed-anchored Timer FSM (Overtime-first or Auto-finish at `00:00`, unified `Done` / `D` shortcut, `10%`/`80%` partial-block accounting, `10/5`–`50/10` presets, and idle `±5m` / `±1m` nudges), distraction-free **Zen** mode (`F`), quiet Rest Ritual card with collapsible `Switch` drawer (`Edit Rituals` up to 12 custom items) and optional 1–5 post-block rating strip, plus Today-only daily floor steppers (`Blocks` discrete slots or `Minutes` continuous progress bar with quarter ticks) and a `Rhythm…` Settings portal.
- **Workspace Panel & Logs (`#readiness-panel`):** Collapsible right panel (collapsed by default in Calm mode, open in Direct mode, with persisted toggle) combining Posture Mode, Quick Restarts / Urge Recovery (`#recovery-modal` 10m/15m sprints), Daytime Energy & Sleep Guard, and Environment Checklist, paired with Today's interactive **Dayline** (`#today-dayline-card`, unified `Stream | List` switcher with pure-SVG proportional timeline, Two-Tier **Unscheduled** bucket items with Start-to-Now pickup & **Pin to time**, 4px gutter **Energy Tide** rhythm bar, rating/duration micro-texture, screen-free **Rest** breathing spacers, `+ Plan` sketches, 1-tap Focus load, and calm **Shift forward** / **Remove**) and Manual Quick-Log (`#manual-log-modal`).
- **Goal & Track Lifecycle Manager (`#goal-manager-modal`):** Full 5-state lifecycle (`Planned`, `Active`, `Paused` with optional resume date & breadcrumb linked back to the last Domain Note, `Completed`, `Retired`) with 1 North Star + up to 2 active **Companion Tracks** (exempt from drift warnings), hairline `[data-accent]` picker, non-color state glyphs, **Goal Phases** timeline strip & editor, **Track Cycles** weekly cadence & periodic snapshots, unified **Completed Archive** gallery of frozen `--card-depth` summary plates, soft-terminal history protection for referenced goals/domains, and per-domain default posture settings.
- **Settings & Guide (`#settings-modal`):** **Calm** (default) vs. **Direct** tone toggle, Workspace Panel & module toggles, **Floor & Rhythm** (`Blocks | Minutes` units, `Explicit | Relative` Day Modes, `Mo–Su` weekly rhythm chips, and non-overlapping **Rhythm Seasons** accordion), **Dayline Hours & Rollover** presets (**Early** / **Standard** / **Night Owl** / **Full 24h**, custom Start/End hours up to `06:00 (+1)`, and `00:00`–`06:00` logical day cutoff), **Text Size** (`A− | 100% | A+`, `90%`–`120%`), **Experience & Flow** toggles (**Living Atmosphere & Horizon Ruler**, **Session Veil**, and **Rate Last Block in Rest**; Material Depth and native View Transitions are always-on defaults), collapsible **Rest Rituals** and **Daily Environment Checklist** accordions (with 1-click Calm/Direct presets), a compact **Backup & Storage** strip, and a concise 4-part **Guide**.
- **Notes & Daily Diary Drawer (`#notes-drawer`):** Slide-over `Scratchpad | Domain | Diary` (`N`) with date-keyed daily diary entries (`diary:YYYY-MM-DD`, `Shift+Click` jump across saved entries), `+ Time` stamping, newest-first search, debounced isolated IndexedDB persistence (`MAX_NOTES = 5000`), and single/all Markdown (`.md`) export.
- **Plan & Native Calendar (`#main-view-plan`):** 3-tab `Plan | Focus | Insights` navigation (with `Focus` opening first by default) and restrained native View Transitions across the 4-level zoom continuum (`Month | Week | Day | Horizon` 3m/6m/12m) and `‹`/`›` paging; pure standalone calendar engine (`04b-calendar.js`) with leap-safe civil math, `DAILY`/`WEEKLY`/`MONTHLY` RRULE + `EXDATE` recurrence, overlap lane packing, hover **Open Focus Pockets** with 1-tap block-chain filling, Horizon strip displaying Goal arcs, Phase boundaries, Deadline Overlaps, Warm Pause resume cues, and Workspace Rhythm Seasons bands, 1-tap Month/Week Day Mode stamping, RFC 5545 `.ics` import (idempotent by `UID`) & export, past-day `+ Log`/rating/removal, 1-tap `Open Diary` handoff, and clickable Focus 7-Day Ledger drilldown.
- **Insights workspace (`#main-view-insights`):** Period Synthesis with multi-track attribution (Companion Tracks exempt from Strategy Drift), 4 KPI tiles with inline-SVG micro-visuals, 30/90-day Heatmap + Recent Reflections (linking directly into Plan for past-day inspection), 14-day Baseline (`p25`–`p75`), Focus Rhythm (`By Hour` overlaid with shared all-time `computeEnergyTide()` strip | `Mon–Sun`), **Planned vs. Actual Rhythm** calibration (actual vs. planned duration, Dayline follow-through, start-shift & overtime/rest telemetry), roving-tabindex keyboard chart navigation, Focus Quality Breakdown, Habit Correlations, and Domain Staleness Radar.
- **Themes & Data:** Day, Night, and Grayscale modes, Web Audio chime, Screen Wake Lock, formula-neutralized CSV export, full JSON backup export/copy/paste/import (strict Schema v3 envelope), and pre-paint theme restoration.

## Verification

```sh
python3 build.py --check
node tests/behavioral.mjs
python3 tests/qa_full.py
```

`python3 build.py --check` builds `dist/epva54.html` and `dist/pwa/`, runs static CLEER QA and PWA/Firebase QA in `build.py`, and invokes `tests/qa_full.py` (which executes `tests/behavioral.mjs` automatically when `node` is on `PATH`).

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — dual-target build pipeline, module layout, PWA assets, UI contracts, and static QA invariants
- [Data & Storage](docs/DATA_AND_STORAGE.md) — IndexedDB (`ekagrapatta_db`), `localStorage` WAL keys, schema, backups, and exports
- [Changelog](CHANGELOG.md) — release history
- [Agent Rules](AGENTS.md) — CLEER engineering philosophy, pass discipline, ownership lanes, and branching rules

## Optional Future Scope

- Periodic real-browser QA sweeps across desktop and `360px` mobile viewports (Day, Night, Grayscale, offline `file://` hydration, live IndexedDB reload, and installed PWA standalone mode).
- Optional end-to-end encrypted cross-device backup sync if multi-device state sharing is later desired.
