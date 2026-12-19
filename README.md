# Ekagra Patta

**Ekagra Patta** (*ekāgra-paṭṭa*, "slate of one-pointed focus" — `epva2`, `SCHEMA_VERSION = 1`) is a local-first, zero-dependency focus and habit-reset workspace built from modular vanilla HTML/CSS/JS and compiled with standard-library Python 3 (`build.py`) into one 100% offline single-file HTML app (`dist/epva2.html`).

## Run & Rebuild

Day-to-day usage requires no server, npm, or internet connection — open `dist/epva2.html` directly in any modern browser.

```sh
python3 build.py                            # Build dist/epva2.html
python3 build.py --check                    # Build + static CLEER QA + full QA suite
python3 build.py --out path/to/ekagrapatta.html  # Optional custom output path
```

> **Offline & zero-dependency guarantee:** `dist/epva2.html` contains zero external URLs (only the SVG XML namespace `http://www.w3.org/2000/svg`), zero third-party runtime libraries, and zero CDN requests. All data stays locally in browser IndexedDB (`ekagrapatta_db`, v1) with lean emergency write-ahead journals in `localStorage` (`ekagrapatta.v1.*`).

## Features

- **Focus workspace (`#main-view-focus`):** Active Goal / Track focus strip (one active focus alongside quiet parked targets), unified Focus / Active Rest session stage with customizable interval presets (`10/5`–`50/10`), screen-free Rest Menu, distraction-free Focus Mode (`F`), daily floor with custom weekday floor templates (`Mo`–`Su`), environment guardrails checklist, posture tracking (`seated` / `standing`), session log with 1–5 focus ratings, and Manual Quick-Log modal.
- **Goal & Domain Manager (`#goal-manager-modal`):** Create, edit, park, archive, and switch goals or ongoing tracks and their domains with default posture settings.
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

`python3 build.py --check` builds `dist/epva2.html`, runs static CLEER QA in `build.py`, and invokes `tests/qa_full.py` (which executes `tests/behavioral.mjs` automatically when `node` is on `PATH`).

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — single-file build pipeline, module layout, UI contracts, and static QA invariants
- [Data & Storage](docs/DATA_AND_STORAGE.md) — IndexedDB (`ekagrapatta_db`), `localStorage` WAL keys, schema, backups, and exports
- [Changelog](CHANGELOG.md) — release history
- [Agent Rules](AGENTS.md) — CLEER engineering philosophy, pass discipline, ownership lanes, and branching rules

## Optional Future Scope

- Periodic real-browser QA sweeps across desktop and `360px` mobile viewports (Day, Night, Grayscale, offline `file://` hydration, and live IndexedDB reload).
- Optional Firebase Hosting deployment (`ekagrapatta` project ID) if online access or cross-device sync is later desired.
- Only consider migrating to ES modules, TypeScript, or PWA packaging if intentionally trading away zero-dependency single-file portability.
