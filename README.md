# Ekagra Patta

**Ekagra Patta** (*ekāgra-paṭṭa*, "slate of one-pointed focus" — `epva20`, `SCHEMA_VERSION = 1`) is a local-first, zero-dependency workspace to cultivate habits and focus built from modular vanilla HTML/CSS/JS and compiled with standard-library Python 3 (`build.py`) into both a 100% offline single-file HTML app (`dist/epva20.html`) and a Firebase-ready Progressive Web App (`dist/pwa/`).

## Run, Rebuild & Deploy

Day-to-day usage requires no server, npm, or internet connection — open `dist/epva20.html` directly in any modern browser, or deploy `dist/pwa/` as an installable offline PWA.

```sh
python3 build.py                                  # Build dist/epva20.html + dist/pwa/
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

> **Offline & zero-dependency guarantee:** Both `dist/epva20.html` and `dist/pwa/` contain zero external runtime URLs or third-party libraries. All data stays locally in browser IndexedDB (`ekagrapatta_db`, v1) with automatic Persistent Storage, Web Locks, `BroadcastChannel` multi-tab sync, and lean `localStorage` write-ahead journals (see [Data & Storage](docs/DATA_AND_STORAGE.md)).

## Features

- **Dual distribution (Single-File + Installable PWA):** 100% offline single-file `dist/epva20.html` alongside a full PWA bundle (`dist/pwa/`) with Bindu Slate icons (`icon.svg`, `192×192`, `512×512`, `512×512` maskable, `180×180` Apple touch icon), app shortcuts (`?view=focus`, `?view=insights`, `?action=notes`) with `launch_handler` (`focus-existing`) + `launchQueue` reuse, resilient offline-first Service Worker (`sw.js`) with content-hashed cache busting, `visibilitychange` + `online` update discovery, and timer-safe footer **Install App** / **Update Ready** controls.
- **Focus workspace (`#main-view-focus`):** Active Goal / Track focus strip (one active focus alongside quiet parked targets), unified Focus / Active Rest session stage with customizable interval presets (`10/5`–`50/10`), screen-free Rest Menu, distraction-free Focus Mode (`F`), daily floor with custom weekday floor templates (`Mo`–`Su`), a unified collapsible right panel (`#readiness-panel`, centered Pattern A when collapsed in Calm mode, open in Direct mode, with persisted Hide/Expand state) combining Posture Mode, Environment Checklist, Daytime Energy / Sleep Guard, and quick 10m/15m restarts (`U`), session log with 1–5 focus ratings, and Manual Quick-Log modal.
- **Goal & Domain Manager (`#goal-manager-modal`):** Create, edit, park, archive, and switch goals or ongoing tracks and their domains with default posture settings.
- **Settings & Guide (`#settings-modal`):** Quiet footer modal with a **Calm** (cultivating, default) vs. **Direct** (no-nonsense Bed-Rule / Slip Recovery) tone toggle, **Workspace Panel & Modules** controls (`Auto / Open / Collapsed` + individual toggles for Posture Mode, Environment Checklist, and Daytime Energy & Sleep Guard), an editable daily environment checklist (with 1-click **Calm Cues** and **Bed-Rule Guardrails** presets), direct JSON backup import/paste shortcuts with a quiet backup-freshness readout, and a concise 4-part built-in **Guide**.
- **Urge / Slip Recovery (`#recovery-modal`):** Non-destructive 10m/15m recovery sprint flow without breaking day records.
- **Dual Notes Drawer (`#notes-drawer`):** Slide-over Scratchpad and per-domain durable notes (`N`) with search, debounced isolated IndexedDB persistence, fixed-height bottom toolbar, and single/all Markdown (`.md`) export.
- **Insights workspace (`#main-view-insights`):** 1-line Period Synthesis with parked-goal drift detection, 4 KPI tiles with pure-SVG micro-visuals, native-scale 30/90-day Heatmap paired with Day Inspector & Recent Reflections, 14-day Baseline (`p25`–`p75`), Focus Rhythm (`By Hour` | `Mon–Sun` with weekday floor markers), roving-tabindex keyboard chart navigation, Focus Quality Breakdown, Habit Correlations, and calm Domain Staleness Radar (`New` vs. `Stale` at `5+` days).
- **Themes & Data:** Day, Night, and Grayscale modes, Web Audio chime toggle, Screen Wake Lock, formula-neutralized CSV export, full JSON backup export/copy/paste/import (also accepts legacy `afv16`–`afv22` JSON backups losslessly), and pre-paint theme restoration.

## Verification

```sh
python3 build.py --check
node tests/behavioral.mjs
python3 tests/qa_full.py
```

`python3 build.py --check` builds `dist/epva20.html` and `dist/pwa/`, runs static CLEER QA and PWA/Firebase QA in `build.py`, and invokes `tests/qa_full.py` (which executes `tests/behavioral.mjs` automatically when `node` is on `PATH`).

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — dual-target build pipeline, module layout, PWA assets, UI contracts, and static QA invariants
- [Data & Storage](docs/DATA_AND_STORAGE.md) — IndexedDB (`ekagrapatta_db`), `localStorage` WAL keys, schema, backups, and exports
- [Changelog](CHANGELOG.md) — release history
- [Agent Rules](AGENTS.md) — CLEER engineering philosophy, pass discipline, ownership lanes, and branching rules

## Optional Future Scope

- Periodic real-browser QA sweeps across desktop and `360px` mobile viewports (Day, Night, Grayscale, offline `file://` hydration, live IndexedDB reload, and installed PWA standalone mode).
- Optional end-to-end encrypted cross-device backup sync if multi-device state sharing is later desired.
