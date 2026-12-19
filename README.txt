Anchor Focus & Habit Reset — v20 (afv20, Insights Precision & Analytical Depth)
=============================================================================

Architecture
------------
Zero-dependency vanilla HTML/CSS/JS modular source with a standard-library
Python 3 builder (`build.py`) and integrated behavioral & full-codebase QA
suite (`tests/behavioral.mjs` + `tests/qa_full.py`) compiling into one 100%
offline, single-file `dist/afv20.html`.

Data Compatibility
------------------
`afv20` keeps `SCHEMA_VERSION = 16` with `APP_VERSION = 20`. All existing
`afv16`–`afv19` IndexedDB stores (`anchor_db`) and JSON backups load
automatically with zero migration shims.

What's New in afv20 (Insights Precision & Analytical Depth)
-----------------------------------------------------------
1. Swiss-Instrument Visual & Layout Polish:
   - Native-scale 30/90-Day Heatmap (`14px` crisp tiles, fixed month-label
     collision bug so every month including `Oct` always renders) paired
     side-by-side with an interactive **Day Inspector & Recent Reflections**
     panel.
   - Top 4 KPI tiles enhanced with restrained pure-SVG micro-visuals: 7-day
     sparkline (`Focused Time`), average block depth & tracking mix
     (`Completed Blocks`), SVG hit-rate ring (`Daily Floor Hit Rate`), and
     7-day cadence dots (`Floor Streak`).
   - Balanced unrated empty state in `Focus Quality Breakdown` with a subtle
     5-tier ghost preview, honest 14-day band legend (hidden until 3+ active
     days), explicit `blk/d` units in Habit Correlations, and a compact
     single-row segmented backup cluster in the footer.
2. Core Analytical Upgrades:
   - **1-Line Period Synthesis (`#ins-synthesis`)** summarizing strategy
     alignment, weekly floor momentum, habit lift, and neglected domains at a
     glance.
   - **Single-Target Strategy Drift Detection** (flags active-goal drift even
     when 100% of time was logged under a single parked target) + one-click
     `Show All Goals` shortcut when Active Goal domain allocation is empty.
   - **Study Rhythm (`By Hour` | `Mon–Sun`)**: adds a Mon–Sun weekday average
     profile with custom `By Day` floor template markers and interactive
     hover/tap readouts on both 14-day Baseline and Rhythm charts.
   - **Focus Quality by Domain**: shows rated domain quality pills inside
     `Focus Quality Breakdown` and inline `· X.X/5` tags on domain allocation
     bars.
   - **Calm `Domain Staleness Radar`**: separates `New` (unstarted, neutral
     row) from genuinely `Stale` (`5+` days untouched, terracotta row).

How to Use & Rebuild
--------------------
- Day-to-day: Open `dist/afv20.html` directly in any browser (100% offline).
- Editing & verifying: Modify files under `src/` and run `python3 build.py --check`.
