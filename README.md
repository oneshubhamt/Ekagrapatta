# Ekagra Patta

**Ekagra Patta** (*ekāgra-paṭṭa*, "slate of one-pointed focus" — `epva184`, `SCHEMA_VERSION = 6`) is a local-first, zero-runtime-dependency workspace to cultivate steady habits, deep focus, and long-term orientation. Strict TypeScript ES modules organized by architectural layer (`src/ts/core/`, `storage/`, `runtime/`, `timer/`, `views/`, `actions/`, `platform/`, `events/`, `types/`, bundled via `esbuild` as a standalone IIFE) compile via `build.py` into a 100% offline, Firebase-ready Progressive Web App (`dist/pwa/`).

> **Offline & zero-dependency guarantee:** `dist/pwa/` contains zero external runtime URLs or third-party libraries. All data stays locally in IndexedDB (`ekagrapatta_db`, v6) with Persistent Storage, Web Locks, `BroadcastChannel` multi-tab sync, and a strict 3-key `localStorage` boundary for running/overtime/paused timer reload recovery, pre-paint device preferences, and multi-profile routing (see [Data & Storage](docs/DATA_AND_STORAGE.md)).

## Overview

- **Offline-first PWA:** Self-contained installable PWA (`dist/pwa/`) with content-hashed Service Worker precaching, OAuth-safe navigation bypass, app shortcuts, and timer-safe install/update controls.
- **Focus & Rest workspace:** Elapsed-anchored Focus/Rest timer with overtime & partial-block accounting, Zen mode (`F`), Rest Rituals with optional 1–5 rating, Today's Floor Dock (`Blocks | Minutes`), collapsible Readiness Panel (Posture, Quick Restart/Recovery, Daytime Sleep Guard, Environment Cues), interactive **Today's Dayline** (`Stream | List`, Unscheduled beads, Energy Tide gutter, Open Focus Pockets, Timed Point markers, 1-Line Day Headline), and 7-Day Rhythm Ledger.
- **Plan & native calendar:** Single-screen Plan workspace pairing `Month | Week` (row-anchored morph) with a stationary sticky Day Sheet (`Agenda | Hours` Day Studio) and collapsible `3m | 6m | 12m` Horizon Arcs, plus recurring local events (`Timed | Point | All-day`), Day Mode stamping, Rhythm Seasons, Goal Phases & Track Cycles, Open Runway pockets, and RFC 5545 `.ics` import/export.
- **Insights:** Multi-track period synthesis, KPI micro-charts, 30/90-day consistency heatmap, recent reflections, 14-day usual range, hourly & weekday Focus Rhythm, Planned-vs-Actual calibration, Focus Quality, Habit Correlations, and Domain Staleness Radar.
- **Goal & Track lifecycle:** 5-state lifecycle (`Planned`, `Active`, `Paused` with Warm Pause breadcrumbs, `Completed`, `Retired`), 1 North Star + up to 2 Companion Tracks, curated hairline accents, Phases, Cycles, Domains, and an immutable Completed Archive gallery.
- **Notes & Daily Diary (`N`):** Slide-over Scratchpad, per-Domain notes, and date-keyed Daily Diary with abortable newest-first cursor search and single/all Markdown (`.md`) export.
- **Settings, Data Vault & Accessibility:** Calm vs. Direct voice, Floor & Rhythm, Dayline Hours & Night-Owl cutoff, Day / Night / 100% Grayscale themes, `Aa` Text Size (`90%`–`120%`), Web Audio chime (with WebKit `'interrupted'` recovery), Screen Wake Lock, and a **Data** vault for storage health, strict v6 JSON backups, formula-safe CSV exports, and privacy-redacted local diagnostics.

## Build, Verify & Deploy

Day-to-day usage requires no npm, backend, or internet connection — install `dist/pwa/` as an offline PWA (via Firebase Hosting or a local static server).

```sh
npm ci                                            # One-time deterministic setup (tsc + esbuild, Node 24+)
npm run typecheck                                 # Strict tsc --noEmit (tsconfig.json + tsconfig.tests.json)
npm run audit                                     # Compiler-API TypeScript AST audit (tests/ast-audit.ts)
python3 build.py --check                          # Build dist/pwa/ + tsc + static/PWA QA + qa_full.py + AST + all tests
python3 build.py --minify                         # Production minified dist/pwa/ with hashed app.<hash>.css/js (npm run build:prod)
npm test                                          # Build dist/pwa/ + ast-audit.ts + unit-pure.ts (14) + behavioral.ts (88)
npm run check:release                             # Pre-release gate: --minify --check --e2e (Playwright + computed CSS)
node tests/e2e-smoke.mjs                          # Standalone Playwright real-browser smoke against dist/pwa/
python3 build.py --pwa-dir path/to/pwa            # Optional build-only to a custom PWA output directory
python3 -m http.server 8080 --directory dist/pwa  # Local preview
```

`firebase.json` serves `dist/pwa` with strict SW/HTML revalidation, build-time SHA-256 CSP + Trusted Types, COOP, and `Permissions-Policy` headers (see [Architecture](docs/ARCHITECTURE.md#4-runtime--static-qa-invariants)); `.firebaserc` targets the `ekagrapatta` project ID:

```sh
python3 build.py --minify --check && firebase deploy --only hosting
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — build pipeline, module layout, UI/modal contracts, static QA invariants, and PWA release checklist
- [Data & Storage](docs/DATA_AND_STORAGE.md) — IndexedDB v6 stores, 3-key `localStorage` boundary, schema, backups, and exports
- [Changelog](CHANGELOG.md) — current release and consolidated milestone history
- [Agent Rules](AGENTS.md) — CLEER philosophy, pass discipline, ownership lanes, and validation rules
