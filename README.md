# Ekagra Patta

**Ekagra Patta** (*ekāgra-paṭṭa*, "slate of one-pointed focus" — `epva131`, `SCHEMA_VERSION = 5`) is a local-first workspace with strictly zero runtime dependencies to cultivate steady habits, deep focus, and long-term orientation. Strict TypeScript ES modules (`src/ts/01..16`, `src/ts/types/`, bundled via `esbuild` as a standalone IIFE) are compiled via `build.py` into a 100% offline, Firebase-ready Progressive Web App (`dist/pwa/`).

## Run, Rebuild & Deploy

Day-to-day usage requires no npm, backend, or internet connection — install `dist/pwa/` as an offline PWA (via Firebase Hosting or a local static server).

```sh
npm ci                                            # One-time deterministic setup (tsc + esbuild, Node 24+)
python3 build.py                                  # Build dist/pwa/
python3 build.py --check                          # Build + tsc --noEmit + static CLEER QA + PWA QA + full QA suite
python3 build.py --pwa-dir path/to/pwa            # Optional custom PWA output directory
python3 -m http.server 8080 --directory dist/pwa  # Local preview
```

### Firebase Hosting (PWA)

`firebase.json` serves `dist/pwa` with strict SW/HTML revalidation, build-time SHA-256 CSP + Trusted Types, COOP, and `Permissions-Policy` headers (see [Architecture](docs/ARCHITECTURE.md#4-runtime--static-qa-invariants)); `.firebaserc` is preconfigured for the `ekagrapatta` project ID.

```sh
python3 build.py --check
firebase deploy --only hosting
```

> **Offline & zero-dependency guarantee:** `dist/pwa/` contains zero external runtime URLs or third-party libraries. All data stays locally in browser IndexedDB (`ekagrapatta_db`, v5) with automatic Persistent Storage, Web Locks, `BroadcastChannel` multi-tab sync, and a strict 2-key `localStorage` boundary for active timer reload recovery and pre-paint device preferences (see [Data & Storage](docs/DATA_AND_STORAGE.md)).

## Overview

- **Offline-first PWA:** Self-contained installable PWA (`dist/pwa/`) with content-hashed Service Worker precaching, app shortcuts, and timer-safe install/update controls.
- **Focus & Rest workspace:** Elapsed-anchored Focus/Rest timer with overtime & partial-block accounting, Zen mode (`F`), Rest Rituals with optional 1–5 rating, Today's Floor Dock (`Blocks | Minutes`), collapsible Readiness Panel (Posture, Quick Restart/Recovery, Daytime Sleep Guard, Environment Cues), interactive **Today's Dayline** (`Stream | List`, Unscheduled beads, Energy Tide gutter, Open Focus Pockets, Timed Point markers, 1-Line Day Headline), and 7-Day Rhythm Ledger.
- **Plan & native calendar:** Single-screen Plan workspace pairing `Month | Week` (row-anchored expand/collapse morph) with a stationary sticky Day Sheet (`Agenda | Hours` Day Studio) and collapsible `3m | 6m | 12m` Horizon Arcs, plus recurring local events (`Timed | Point | All-day`), Day Mode stamping, Rhythm Seasons, Goal Phases & Track Cycles, Open Runway pockets, and RFC 5545 `.ics` import/export.
- **Insights:** Multi-track period synthesis, KPI micro-charts, 30/90-day consistency heatmap, recent reflections, 14-day usual range, hourly & weekday Focus Rhythm, Planned-vs-Actual calibration, Focus Quality, Habit Correlations, and Domain Staleness Radar.
- **Goal & Track lifecycle:** 5-state lifecycle (`Planned`, `Active`, `Paused` with Warm Pause breadcrumbs, `Completed`, `Retired`), 1 North Star + up to 2 Companion Tracks, curated hairline accents, Phases, Cycles, Domains, and an immutable Completed Archive gallery.
- **Notes & Daily Diary (`N`):** Slide-over Scratchpad, per-Domain notes, and date-keyed Daily Diary with abortable newest-first cursor search and single/all Markdown (`.md`) export.
- **Settings, Data Vault & Accessibility:** Calm vs. Direct voice, Floor & Rhythm, Dayline Hours & Night-Owl cutoff, Day / Night / 100% Grayscale themes, `Aa` Text Size (`90%`–`120%`), Web Audio chime (with iPadOS `'interrupted'` recovery), Screen Wake Lock, and a dedicated **Data** vault for local storage health, strict v5 JSON backups (file & clipboard), and formula-safe CSV exports.

## Verification

```sh
npm ci                     # Deterministic local setup for tsc + esbuild devDependencies (Node 24+)
npm run typecheck          # Standalone strict tsc --noEmit (tsconfig.json + tsconfig.tests.json)
python3 build.py --check   # Build + tsc --noEmit + static CLEER QA + PWA QA + qa_full.py + behavioral.ts
node tests/behavioral.ts   # Standalone Node 24+ VM behavioral suite (79 tests across 8 suites)
python3 tests/qa_full.py   # Standalone full QA suite
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — build pipeline, module layout, UI/modal contracts, static QA invariants, and PWA release checklist
- [Data & Storage](docs/DATA_AND_STORAGE.md) — IndexedDB v5 stores, 2-key `localStorage` boundary, schema, backups, and exports
- [Changelog](CHANGELOG.md) — current release and consolidated milestone history
- [Agent Rules](AGENTS.md) — CLEER engineering philosophy, pass discipline, ownership lanes, and validation rules
