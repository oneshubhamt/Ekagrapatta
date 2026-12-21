# Ekagra Patta

**Ekagra Patta** (*ekāgra-paṭṭa*, "slate of one-pointed focus" — `epva40`, `SCHEMA_VERSION = 1`) is a local-first, zero-dependency workspace to cultivate habits and focus. Modular vanilla HTML/CSS/JS is compiled with standard-library Python 3 (`build.py`) into both a 100% offline single-file HTML app (`dist/epva40.html`) and a Firebase-ready Progressive Web App (`dist/pwa/`).

## Run, Rebuild & Deploy

Day-to-day usage requires no server, npm, or internet connection — open `dist/epva40.html` directly in any modern browser, or deploy `dist/pwa/` as an installable offline PWA.

```sh
python3 build.py                                  # Build dist/epva40.html + dist/pwa/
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

> **Offline & zero-dependency guarantee:** Both `dist/epva40.html` and `dist/pwa/` contain zero external runtime URLs or third-party libraries. All data stays locally in browser IndexedDB (`ekagrapatta_db`, v1) with automatic Persistent Storage, Web Locks, `BroadcastChannel` multi-tab sync, and lean `localStorage` write-ahead journals (see [Data & Storage](docs/DATA_AND_STORAGE.md)).

## Features

- **Dual distribution (Single-File + Installable PWA):** 100% offline single-file `dist/epva40.html` alongside a full PWA bundle (`dist/pwa/`) with Bindu Slate icons, app shortcuts (`?view=focus`, `?view=insights`, `?action=notes`) via `launch_handler` + `launchQueue`, offline-first content-hashed Service Worker (`sw.js`), and timer-safe **Install App** / **Update Ready** controls.
- **Unified Focus & Rest Stage (`#session-stage`):** Active Goal / Track strip (one active focus alongside parked targets), elapsed-anchored Timer FSM (Overtime-first or Auto-finish at `00:00`, unified `Done` / `D` shortcut, `10%`/`80%` partial-block accounting, `10/5`–`50/10` presets, and idle `±5m` / `±1m` nudges), distraction-free **Zen** mode (`F`), quiet Rest Ritual card with collapsible `Switch` drawer (`Edit Rituals` up to 12 custom items) and optional 1–5 post-block rating strip, plus daily floor & weekday templates (`Mo`–`Su`).
- **Workspace Panel & Logs (`#readiness-panel`):** Collapsible right panel (collapsed by default in Calm mode, open in Direct mode, with persisted toggle) combining Posture Mode, Quick Restarts / Urge Recovery (`#recovery-modal` 10m/15m sprints), Daytime Energy & Sleep Guard, and Environment Checklist, paired with Today's Session Log and Manual Quick-Log (`#manual-log-modal`).
- **Goal & Domain Manager (`#goal-manager-modal`):** Create, edit, park, archive, and switch goals or ongoing tracks and their domains with default posture settings.
- **Settings & Guide (`#settings-modal`):** **Calm** (default) vs. **Direct** tone toggle, Workspace Panel & module toggles, grouped **Tone & Workspace** controls, **Text Size** (`A− | 100% | A+`, `90%`–`120%`), **Experience & Flow** toggles (**Living Atmosphere & Horizon Ruler**, **Session Veil**, and **Rate Last Block in Rest**; Material Depth and native View Transitions are always-on defaults), collapsible **Rest Rituals** and **Daily Environment Checklist** accordions (with 1-click Calm/Direct presets), a compact **Backup & Storage** strip, and a concise 4-part **Guide**.
- **Dual Notes Drawer (`#notes-drawer`):** Slide-over Scratchpad and per-domain durable notes (`N`) with search, debounced isolated IndexedDB persistence, and single/all Markdown (`.md`) export.
- **Insights workspace (`#main-view-insights`):** Period Synthesis with parked-goal drift detection, 4 KPI tiles with inline-SVG micro-visuals, 30/90-day Heatmap + Day Inspector & Recent Reflections, 14-day Baseline (`p25`–`p75`), Focus Rhythm (`By Hour` | `Mon–Sun`), roving-tabindex keyboard chart navigation, Focus Quality Breakdown, Habit Correlations, and Domain Staleness Radar.
- **Themes & Data:** Day, Night, and Grayscale modes, Web Audio chime, Screen Wake Lock, formula-neutralized CSV export, full JSON backup export/copy/paste/import (losslessly accepts legacy `afv16`–`afv22` backups), and pre-paint theme restoration.

## Verification

```sh
python3 build.py --check
node tests/behavioral.mjs
python3 tests/qa_full.py
```

`python3 build.py --check` builds `dist/epva40.html` and `dist/pwa/`, runs static CLEER QA and PWA/Firebase QA in `build.py`, and invokes `tests/qa_full.py` (which executes `tests/behavioral.mjs` automatically when `node` is on `PATH`).

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — dual-target build pipeline, module layout, PWA assets, UI contracts, and static QA invariants
- [Data & Storage](docs/DATA_AND_STORAGE.md) — IndexedDB (`ekagrapatta_db`), `localStorage` WAL keys, schema, backups, and exports
- [Changelog](CHANGELOG.md) — release history
- [Agent Rules](AGENTS.md) — CLEER engineering philosophy, pass discipline, ownership lanes, and branching rules

## Optional Future Scope

- Periodic real-browser QA sweeps across desktop and `360px` mobile viewports (Day, Night, Grayscale, offline `file://` hydration, live IndexedDB reload, and installed PWA standalone mode).
- Optional end-to-end encrypted cross-device backup sync if multi-device state sharing is later desired.
