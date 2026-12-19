# Architecture

**Anchor Focus** (`afv21`) uses a zero-dependency modular vanilla HTML/CSS/JS source tree compiled by a standard-library Python 3 script ([`build.py`](../build.py)) into one 100% offline single-file HTML bundle (`dist/afv21.html`).

---

## 1. Build pipeline & concatenation order

`build.py` reads [`src/index.template.html`](../src/index.template.html), collects `src/css/*.css` and `src/js/*.js` in deterministic lexicographical order, and replaces the single `{{CSS}}` and `{{JS}}` markers to produce `dist/afv21.html`.

```mermaid
flowchart LR
  tpl["src/index.template.html"]
  css["src/css/01..08-*.css"]
  js["src/js/01..13-*.js"]
  bld["build.py (Python 3 stdlib)"]
  out["dist/afv21.html (offline single-file)"]
  qa["build.py QA + tests/qa_full.py + tests/behavioral.mjs"]

  tpl --> bld
  css --> bld
  js --> bld
  bld --> out
  out --> qa
```

All JS modules share one outer script scope in the compiled bundle (with pre-paint theme detection running in a separate earlier `<script>` block inside `<head>`). Numeric filename prefixes (`01-`..`13-`) strictly control initialization order; declarations in lower-numbered files must be available before higher-numbered files execute.

---

## 2. Source layout

```text
build.py                     # Single-file assembler + static CLEER QA runner (--check)
src/
├── index.template.html      # HTML shell, pre-paint theme script, views, drawer, modals
├── css/                     # Ordered stylesheets (8 files, 896 lines)
│   ├── 01-tokens.css        # Light/dark color tokens, radii, typography, semantic palettes
│   ├── 02-base.css          # [hidden], grayscale filter, box-sizing, base controls
│   ├── 03-layout.css        # Sticky topbar, container, workspace grid
│   ├── 04-focus.css         # Goal/track strip, session stage, floor/guardrails, logs
│   ├── 05-modals.css        # Footer action cluster, modal dialogs, Goal Manager, toast
│   ├── 06-notes.css         # Slide-over Dual Notes drawer
│   ├── 07-insights.css      # View switcher, KPIs, heatmaps, charts, quality, correlations
│   └── 08-responsive.css    # Coarse-pointer targets, iOS 16px guard, 680px/420px/959px breakpoints
└── js/                      # Ordered vanilla JS modules (13 files, 5,782 lines)
    ├── 01-constants.js      # APP_VERSION, SCHEMA_VERSION, storage keys, presets, weekdays, starter goals
    ├── 02-utils.js          # DOM helpers (el, svgEl, byId), lsGet/lsSet/lsDel, date/duration/download helpers
    ├── 03-schema.js         # Default state, sanitization, weekday floor resolution, goal/domain/note lookups
    ├── 04-analytics.js      # buildLedgerDays, computePercentile, computeInsights (recap, band, rhythm, quality, drift)
    ├── 05-storage.js        # IndexedDB v2 + lean WAL persistence (isolated notes pipeline), WakeLock, Web Audio chime
    ├── 06-timer.js          # Runtime state, timer/recovery sprint engine, UI ephemeral state, midnight rollover guard
    ├── 07-render-focus.js   # Clock ticks, stage chrome, Focus Mode, Goal Strip, floor/stats, guardrails, session log
    ├── 08-render-manager.js # Goal/Track & Domain Manager modal rendering
    ├── 09-render-notes.js   # Dual Notes drawer target resolution, status, search, textarea sync
    ├── 10-render-insights.js# Theme surface, view switching, Day Inspector, pure-SVG charts, KPIs, header controls, renderAll
    ├── 11-actions.js        # Modal lifecycle, goal/note actions, CSV/JSON/Markdown exports & backup import
    ├── 12-events.js         # Delegated event listeners and keyboard/visibility/storage guards (wireEvents)
    └── 13-bootstrap.js      # wires events, initial render, calendar guard, async storage.hydrate() + live timer restore
tests/
├── behavioral.mjs           # Zero-dependency Node 18+ VM behavioral tests (12 suites)
└── qa_full.py               # Zero-dependency full QA suite (invoked by build.py --check)
```

---

## 3. UI surfaces & modal contracts

Top-level views inside `<main>`:
- **`#main-view-focus`:** Goal/Track focus strip (`#goal-strip-section`), unified Focus/Active Rest session stage (`#session-stage`), floor/weekday templates, guardrails, and session log.
- **`#main-view-insights`:** Period synthesis (`#ins-synthesis`), KPI cards with pure-SVG micro-visuals, 30/90-day Heatmap + Day Inspector & Recent Reflections, 14-day Baseline (`p25`–`p75`), Study Rhythm (`By Hour` | `Mon–Sun`), Focus Quality Breakdown, Habit Correlations, and Domain Staleness Radar.

Modal / drawer dialogs (`MODAL_IDS` in `src/js/11-actions.js` — checked for exact symmetry against `role="dialog"` elements by `tests/qa_full.py`):
- `#notes-drawer` (Dual Scratchpad & Domain Note slide-over)
- `#goal-manager-modal` (Goals/Tracks & Domains CRUD)
- `#manual-log-modal` (Manual focus block logging with rating)
- `#paste-backup-modal` (Paste JSON backup restore)
- `#recovery-modal` (Non-destructive 10m/15m urge/slip recovery sprint)

All charts and micro-visuals are rendered as pure inline SVG created safely via `svgEl()` (no charting library and no HTML string injection).

---

## 4. Runtime & static QA invariants

`python3 build.py --check` enforces all of the following on the assembled `dist/afv21.html`:
- **Single-file structure:** Exactly 1 `<style>` block and 2 `<script>` blocks (pre-paint theme hint + app code), balanced HTML tags, no duplicate DOM IDs, and no nested interactive elements.
- **No external runtime surface:** Only `http://www.w3.org/2000/svg` is allowed as a URL; zero inline `on*=` handlers and zero inline `style=` attributes.
- **Safe DOM & JS hygiene:** Zero `.innerHTML`, `eval()`, or `document.write()`; balanced JS delimiters outside strings/comments/regexes/templates across both the compiled bundle and `tests/behavioral.mjs`.
- **Zero legacy shims & dead code:** Forbids legacy identifiers (`autoStartRest`, `soundEnabled`, `raw.note`, `needsVersionBump`), checks unused/undefined CSS custom properties, unused CSS classes (excluding dynamic `heat-l0`–`4`), missing `is-*` state modifiers, and potentially dead JS functions.
- **Storage write boundary:** `localStorage.setItem(` appears exactly once (inside `lsSet`), and `lsSet()` writes only approved key constants (`JOURNAL_KEY`, `NOTE_WAL_KEY`, `LIVE_KEY`, `THEME_HINT_KEY`).
- **Version & pre-paint alignment:** `APP_VERSION` matches `DEFAULT_OUT` (`afv{APP_VERSION}.html`), `<title>`, and the footer; theme script in `<head>` references `anchor.v{SCHEMA_VERSION}.theme`.
- **Full QA (`tests/qa_full.py`):** Verifies `MODAL_IDS` vs `role="dialog"` symmetry (`5`), `extractMeta()`/`extractDay()` schema fields, consumed vs produced `data-*` event-delegation attributes (`29`), WCAG contrast across `152` checks (`34` text pairs incl. hover + `4` non-text `--focus-ring` pairs × Day/Night × color/100% Grayscale; baseline min text `4.89:1`), `14` `360px` mobile/touch rules, percentile/CSV math invariants, and executes `tests/behavioral.mjs` when `node` is on `PATH`.
