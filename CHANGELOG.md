# Changelog

Notable changes to **Anchor Focus** are recorded here alongside current-state documentation in `docs/`.

## Unreleased (repository foundation)

- Initialized Git repository with `main` holding the original **Anchor Focus** `v20` (`afv20`) baseline and active development on `working`, keeping zero-dependency `build.py` and existing `anchor_db` / `anchor.v16.*` storage keys intact.
- Added `.editorconfig`, `.gitignore` (ignoring `dist/`, `.DS_Store`, Python bytecode, and local exports), `AGENTS.md`, `CLAUDE.md`, `README.md`, and `docs/` (`README.md`, `ARCHITECTURE.md`, `DATA_AND_STORAGE.md`, `PLAN.md`).
- Kept [`README.txt`](README.txt) untouched as the original `afv20` release note text.

## v20 (`afv20`, `SCHEMA_VERSION = 16`) — Insights Precision & Analytical Depth

- Maintained full data compatibility with `afv16`–`afv19` IndexedDB stores (`anchor_db` v2) and JSON backups with zero migration shims.
- **Visual & layout polish:** Native-scale 30/90-day Heatmap paired with an interactive Day Inspector & Recent Reflections panel; pure-SVG KPI micro-visuals (7-day sparkline, block depth and tracking mix, SVG floor hit-rate ring, 7-day cadence dots); balanced unrated Focus Quality Breakdown with 5-tier ghost preview, honest 14-day usual-band legend (requires 3+ active days), explicit `blk/d` correlation units, and compact single-row footer backup cluster.
- **Analytical upgrades:** 1-line Period Synthesis (`#ins-synthesis`), single-target strategy drift detection for parked goals, `Show All Goals` shortcut when Active Goal allocation is empty, Study Rhythm (`By Hour` | `Mon–Sun`) with weekday floor template markers and hover/tap readouts, Focus Quality by Domain tags, and Domain Staleness Radar separating `New` (unstarted) from `Stale` (`5+` days untouched).
- **Tooling & QA:** Modular single-file zero-dependency Python 3 builder (`build.py --check`) with integrated `tests/qa_full.py` (WCAG AA contrast across Day/Night/Grayscale, `360px` mobile ergonomics, contract symmetry, `data-*` pairing, math invariants) and `tests/behavioral.mjs` (9 Node 18+ behavioral test suites).
