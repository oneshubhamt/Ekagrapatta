# Anchor Focus

**Anchor Focus** (`afv22`, `SCHEMA_VERSION = 16`) is a local-first, zero-dependency focus and habit-reset workspace built from modular vanilla HTML/CSS/JS and compiled with standard-library Python 3 (`build.py`) into one 100% offline single-file HTML app (`dist/afv22.html`).

## Run & Rebuild

Day-to-day usage requires no server, npm, or internet connection — open `dist/afv22.html` directly in any modern browser.

Rebuild and verify from the repository root:

```sh
python3 build.py
python3 build.py --check
```

Optional custom output path:

```sh
python3 build.py --out path/to/anchor.html
```

> **Offline & zero-dependency guarantee:** `dist/afv22.html` contains zero external URLs (only the SVG XML namespace `http://www.w3.org/2000/svg`), zero third-party runtime libraries, and zero CDN requests. All data stays locally in browser IndexedDB (`anchor_db`, v2) with lean emergency write-ahead journals in `localStorage` (`anchor.v16.*`).

## Current features

- **Focus workspace (`#main-view-focus`):** Active Goal / Track focus strip (one active focus at a time alongside quiet parked targets), unified Focus / Active Rest session stage with customizable interval presets (`10/5`–`50/10`), screen-free Rest Menu, distraction-free Focus Mode, daily floor with custom weekday floor templates (`Mo`–`Su`), environment guardrails/friction checklist, posture tracking (`seated` / `standing`), session log with 1–5 focus ratings, and Manual Quick-Log modal.
- **Goal & Domain Manager (`#goal-manager-modal`):** Create, edit, park, archive, and switch goals or ongoing tracks and their domains with default posture settings.
- **Urge / Slip Recovery (`#recovery-modal`):** Non-destructive 10m/15m recovery sprint flow without breaking day records.
- **Dual Notes Drawer (`#notes-drawer`):** Slide-over Scratchpad and per-domain durable notes with search, debounced isolated IndexedDB persistence, and single/all Markdown (`.md`) export.
- **Insights workspace (`#main-view-insights`):** 1-line Period Synthesis (`#ins-synthesis`) with single-target parked-goal drift detection, 4 KPI tiles with pure-SVG micro-visuals (7-day sparkline, block depth/mix, floor hit-rate ring, cadence dots), native-scale 30/90-day Heatmap paired with an interactive Day Inspector & Recent Reflections panel, 14-day Baseline (`p25`–`p75` usual range once 3+ active days exist), Study Rhythm (`By Hour` | `Mon–Sun` with weekday floor markers), Focus Quality Breakdown (including domain quality tags), Habit Correlations, and calm Domain Staleness Radar (`New` vs `Stale` at `5+` days).
- **Themes & Data:** Day, Night, and Grayscale display modes plus Web Audio chime toggle and WakeLock during active timers; formula-neutralized CSV export, full JSON backup export/copy/paste/import (compatible with `afv16`–`afv21` stores and backups), and pre-paint theme restoration.

## Verification

```sh
python3 build.py --check
node tests/behavioral.mjs
python3 tests/qa_full.py
```

`python3 build.py --check` builds `dist/afv22.html`, runs the static CLEER QA suite in `build.py`, and invokes `tests/qa_full.py` (which automatically executes `tests/behavioral.mjs` when `node` is on `PATH`).

## Documentation

- [Documentation map](docs/README.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Data and storage](docs/DATA_AND_STORAGE.md)
- [Product plan & notes](docs/PLAN.md)
- [Changelog](CHANGELOG.md)

Portable plain-text release notes are also kept in [`README.txt`](README.txt).

## Branches

Development happens on `working`; `main` stays at the original `afv20` baseline until changes are intentionally promoted. See [AGENTS.md](AGENTS.md) for contributor and AI agent rules.
