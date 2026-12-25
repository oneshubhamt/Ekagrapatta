# Ekagra Patta

**Ekagra Patta** (*ekāgra-paṭṭa*, "slate of one-pointed focus" — `epva81`, `SCHEMA_VERSION = 5`) is a local-first, zero-dependency workspace to cultivate steady habits, deep focus, and long-term orientation. Modular vanilla HTML/CSS/JS is compiled with standard-library Python 3 (`build.py`) into both a 100% offline single-file HTML app (`dist/epva81.html`) and a Firebase-ready Progressive Web App (`dist/pwa/`).

## Run, Rebuild & Deploy

Day-to-day usage requires no server, npm, or internet connection — open `dist/epva81.html` directly in any modern browser, or deploy `dist/pwa/` as an installable offline PWA.

```sh
python3 build.py                                  # Build dist/epva81.html + dist/pwa/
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

> **Offline & zero-dependency guarantee:** Both `dist/epva81.html` and `dist/pwa/` contain zero external runtime URLs or third-party libraries. All data stays locally in browser IndexedDB (`ekagrapatta_db`, v5) with automatic Persistent Storage, Web Locks, `BroadcastChannel` multi-tab sync, and a strict 2-key `localStorage` boundary for active timer reload recovery and pre-paint device preferences (see [Data & Storage](docs/DATA_AND_STORAGE.md)).

## Overview

- **Dual offline distribution:** Portable single-file `dist/epva81.html` alongside an installable PWA (`dist/pwa/`) with offline-first Service Worker, app shortcuts, and timer-safe install/update controls.
- **Focus & Rest workspace:** Elapsed-anchored Focus/Rest timer with overtime & partial-block accounting, distraction-free Zen mode (`F`), Rest Rituals with optional post-block rating, Today's Floor Dock (`Blocks` or `Minutes`), collapsible Readiness Panel (Posture, Quick Restart/Recovery, Daytime Sleep Guard, Environment Cues), interactive **Today's Dayline** (`Stream | List`, Unscheduled items, Energy Tide gutter, Open Focus Pockets, Timed Point markers, and 1-Line Day Headline), and clickable 7-Day Rhythm Ledger.
- **Plan & native calendar:** Single-screen unified Plan workspace pairing `Month | Week` (with row-anchored expand/collapse morph) on the left, an always-open stationary sticky Day Sheet (`Agenda | Hours` inline vertical Day Studio) on the right, and collapsible `3m | 6m | 12m` Horizon Arcs underneath, plus recurring local events (`Timed | Point | All-day`), Day Mode stamping, Workspace Rhythm Seasons, Goal Phases & Track Cycles, Open Runway pockets, and RFC 5545 `.ics` import/export.
- **Insights:** Multi-track period synthesis, KPI micro-charts, 30/90-day consistency heatmap, recent reflections, 14-day usual range, hourly & weekday Focus Rhythm, Planned-vs-Actual calibration, Focus Quality, Habit Correlations, and Domain Staleness Radar.
- **Goal & Track lifecycle:** 5-state lifecycle (`Planned`, `Active`, `Paused` with Warm Pause breadcrumbs, `Completed`, `Retired`), 1 North Star + up to 2 Companion Tracks, curated hairline accents, Phases, Cycles, Domains, and an immutable Completed Archive gallery.
- **Notes & Daily Diary (`N`):** Slide-over Scratchpad, per-Domain notes, and date-keyed Daily Diary with newest-first search and single/all Markdown (`.md`) export.
- **Settings, Data Vault & Accessibility:** Calm vs. Direct voice, Floor & Rhythm, Dayline Hours & Night-Owl rollover, Day / Night / 100% Grayscale themes, `Aa` Text Size (`90%`–`120%`), Web Audio chime, Screen Wake Lock, and a dedicated **Data** modal housing local storage health, strict v5 JSON backups (file & clipboard), and formula-safe CSV exports.

## Verification

```sh
python3 build.py --check   # Build + static CLEER QA + PWA QA + qa_full.py + behavioral.mjs
node tests/behavioral.mjs  # Standalone Node 18+ VM behavioral suite
python3 tests/qa_full.py   # Standalone full QA suite
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — build pipeline, module layout, UI/modal contracts, static QA invariants, and PWA release checklist
- [Data & Storage](docs/DATA_AND_STORAGE.md) — IndexedDB v5 stores, 2-key `localStorage` boundary, schema, backups, and exports
- [Changelog](CHANGELOG.md) — recent releases and archived milestones
- [Agent Rules](AGENTS.md) — CLEER engineering philosophy, pass discipline, ownership lanes, and validation rules
