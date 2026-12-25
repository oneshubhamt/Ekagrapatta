# Instructions for AI agents

These rules apply to every AI coding agent working in this repository. Only the repository owner's explicit instruction in the current conversation overrides them.

## Engineering philosophy: CLEER

- **Clean:** Clear module boundaries, readable naming, zero debug hooks or commented-out blocks.
- **Lean:** Zero external runtime or build dependencies; Python 3 stdlib and vanilla HTML/CSS/JS only.
- **Efficient:** Avoid redundant DOM churn, unnecessary IndexedDB writes, or duplicate logic.
- **Elegant:** Simple, cohesive abstractions; uniform handling of goals/tracks, themes, and modalities.
- **Robust & Reliable:** Preserve `ekagrapatta_db` (IndexedDB v5), `ekagrapatta.v5.*` `localStorage` compatibility, 100% offline PWA portability (`dist/pwa/`), and automated QA gates.

## Mandatory 5-step pass discipline

Execute these five steps in order on every pass:
1. **Audit:** Inspect current source modules, call sites, styles, DOM IDs, data attributes, and tests before editing.
2. **Plan & Objectives:** Map every objective to concrete files and invariants.
3. **Implement:** Edit cleanly within assigned file ownership without regressing runtime behavior.
4. **Verify:** Check every objective explicitly (`python3 build.py --check`, plus `node tests/behavioral.mjs` and `python3 tests/qa_full.py`).
5. **Targeted QA:** Exercise affected UI surfaces across Day, Night, and Grayscale themes and mobile (`360px`) / desktop widths; report actual observed results.

## Zero dead code & zero duplication

- Remove dead functions, unused CSS variables/classes, and obsolete shims (`build.py --check` enforces this).
- Extract shared helpers rather than copy-pasting logic across modules or views.
- Keep `README.md`, `docs/ARCHITECTURE.md`, `docs/DATA_AND_STORAGE.md`, and `CHANGELOG.md` aligned with actual code.

## File-ownership boundaries (parallel workers)

Stay strictly inside your assigned lane; agree on shared contracts (`SCHEMA_VERSION`, `MODAL_IDS`, `extractMetaConfig`/`extractMetaWorkspace`/`extractDevicePrefs`/`extractDay`, `data-*` attributes) before parallel edits:

| Lane | Allowed paths |
| --- | --- |
| **Build, PWA & docs** | `build.py`, `firebase.json`, `.firebaserc`, `src/pwa/**`, `.editorconfig`, `.gitignore`, `AGENTS.md`, `CLAUDE.md`, `CHANGELOG.md`, `README.md`, `docs/**` |
| **HTML & styles** | `src/index.template.html`, `src/css/**` |
| **Core, calendar engine, selectors & analytics** | `src/js/01-constants.js`–`03c-selectors.js`, `src/js/04-analytics.js` |
| **Storage, runtime, cues & timer** | `src/js/05a-storage-idb.js`–`07-timer.js` |
| **Renderers** | `src/js/08a-dayline.js`, `src/js/08b-render-focus.js`, `src/js/09a-render-goal-manager.js`, `src/js/09b-render-modals.js`, `src/js/10-render-notes.js`, `src/js/11a-insights-charts.js`, `src/js/11b-render-insights.js`, `src/js/11c-render-plan-views.js`, `src/js/11d-render-plan-sheet.js`, `src/js/12-render-shell.js` |
| **Actions, platform & events** | `src/js/13a-actions-focus.js`, `src/js/13b-actions-manage.js`, `src/js/13c-actions-goals.js`, `src/js/13d-actions-dayline.js`, `src/js/13e-actions-plan.js`, `src/js/14-platform.js`, `src/js/15a-events-core.js`, `src/js/15b-events-temporal.js`, `src/js/16-bootstrap.js` |
| **QA & tests** | `tests/**` |

## Versioning rule (mandatory)

When code, UI, accessibility, storage, or tooling changes merit a release:
- Bump `APP_VERSION` (`src/js/01-constants.js`, e.g., `'a2'` -> `'a3'` -> `'1'`) and sync matching `v<tag>` / `epv<tag>` strings in `src/index.template.html` (Settings modal badge; keep `<title>Ekagra Patta</title>` and the footer clean), `build.py` (docstring & CLI help), `tests/behavioral.mjs`, `tests/suites/01-schema-storage.mjs`, `tests/qa_full.py`, `README.md`, and `CHANGELOG.md`. (`build.py --check` enforces `APP_VERSION` alignment.)
- Keep `SCHEMA_VERSION` (`5`) unchanged unless persisted data breaks compatibility; prepend a release entry to `CHANGELOG.md`.

## Hard invariants & ask-first boundaries

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the module tree and [docs/DATA_AND_STORAGE.md](docs/DATA_AND_STORAGE.md) for the storage schema.

- **Runtime & module invariants:** Zero external URLs (only `http://www.w3.org/2000/svg`), zero inline `on*=` or `style=` attributes, zero `.innerHTML` / `eval()` / `document.write()`, exactly one `localStorage.setItem(` call (inside `lsSet`), cohesive concern-based JS modules (no arbitrary line-count cap — split only when responsibilities genuinely diverge), and `0` circular/upward DAG edges or cross-file `let` writes. The compiled bundle in `dist/` must never depend on `tests/` or `docs/`.
- **Branches:** Do all work on `working`; never commit, force-push, or merge to `main` without explicit owner approval.
- **Ask first** before deleting/moving tracked files beyond scope, rewriting git history, changing `SCHEMA_VERSION` (`5`) or the `ekagrapatta_db` / `ekagrapatta.v5.*` storage layout, breaking backup compatibility, or adding npm/bundler/external dependencies.
- **Privacy & honesty:** Never commit secrets, personal exports (`.json`, `.csv`, `.md`, `.ics`), `__pycache__/`, or `dist/`. Report only what was actually changed and run; state plainly if any check was skipped or failed.

## Validation

```sh
python3 build.py --check   # Builds dist/pwa/ + static/PWA QA + qa_full.py + behavioral.mjs
node tests/behavioral.mjs  # Standalone Node 18+ VM behavioral suite
python3 tests/qa_full.py   # Standalone full QA suite
```

For UI, SVG chart, timer, Notes drawer, or storage changes, also open the compiled bundle in a real browser across **Day**, **Night**, and **Grayscale** themes and mobile (`360px`) / desktop widths.
