# Instructions for AI agents

These rules apply to every AI coding agent working in this repository. Only the repository owner's explicit instruction in the current conversation overrides them.

## Engineering philosophy: CLEER

- **Clean:** Clear module boundaries, readable naming, zero debug hooks or commented-out blocks.
- **Lean:** Strictly zero external runtime dependencies or URLs; build-time devDependencies are capped to `typescript`, `esbuild`, and `@types/node` (strict TypeScript + `esbuild` toolchain) orchestrated by Python 3 stdlib (`build.py`).
- **Efficient:** Avoid redundant DOM churn, unnecessary IndexedDB writes, or duplicate logic.
- **Elegant:** Simple, cohesive abstractions; uniform handling of goals/tracks, themes, and modalities.
- **Robust & Reliable:** Preserve `ekagrapatta_db` (IndexedDB v5), `ekagrapatta.v5.*` `localStorage` compatibility, 100% offline PWA portability (`dist/pwa/`), and automated QA gates.

## Mandatory 5-step pass discipline

Execute these five steps in order on every pass:
1. **Audit:** Inspect current source modules, call sites, styles, DOM IDs, data attributes, and tests before editing.
2. **Plan & Objectives:** Map every objective to concrete files and invariants.
3. **Implement:** Edit cleanly within assigned file ownership without regressing runtime behavior.
4. **Verify:** Check every objective explicitly (`python3 build.py --check`, plus `node tests/behavioral.ts` and `python3 tests/qa_full.py`).
5. **Targeted QA:** Exercise affected UI surfaces across Day, Night, and Grayscale themes and mobile (`360px`) / desktop widths; report actual observed results.

## Zero dead code & zero duplication

- Remove dead functions, unused CSS variables/classes, and obsolete shims (`build.py --check` enforces this).
- Extract shared helpers rather than copy-pasting logic across modules or views.
- Keep `README.md`, `docs/ARCHITECTURE.md`, `docs/DATA_AND_STORAGE.md`, and `CHANGELOG.md` aligned with actual code.

## File-ownership boundaries (parallel workers)

Stay strictly inside your assigned lane; agree on shared contracts (`SCHEMA_VERSION`, `MODAL_IDS`, `extractMetaConfig`/`extractMetaWorkspace`/`extractDevicePrefs`/`extractDay`, `data-*` attributes) before parallel edits:

| Lane | Allowed paths |
| --- | --- |
| **Build, PWA, TS config & docs** | `build.py`, `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.tests.json`, `src/ts/types/**`, `firebase.json`, `.firebaserc`, `src/pwa/**`, `.editorconfig`, `.gitignore`, `AGENTS.md`, `CLAUDE.md`, `CHANGELOG.md`, `README.md`, `docs/**` |
| **HTML & styles** | `src/index.template.html`, `src/css/**` |
| **Core, calendar engine, selectors & analytics** | `src/ts/01-constants.ts`–`03c-selectors.ts`, `src/ts/04-analytics.ts` |
| **Storage, runtime, cues & timer** | `src/ts/05a-storage-idb.ts`–`07-timer.ts` |
| **Renderers** | `src/ts/08a-dayline.ts`, `src/ts/08b-render-focus.ts`, `src/ts/09a-render-goal-manager.ts`, `src/ts/09b-render-modals.ts`, `src/ts/10-render-notes.ts`, `src/ts/11a-insights-charts.ts`, `src/ts/11b-render-insights.ts`, `src/ts/11c-render-plan-views.ts`, `src/ts/11d-render-plan-sheet.ts`, `src/ts/12-render-shell.ts` |
| **Actions, platform & events** | `src/ts/13a-actions-focus.ts`, `src/ts/13b-actions-manage.ts`, `src/ts/13c-actions-goals.ts`, `src/ts/13d-actions-dayline.ts`, `src/ts/13e-actions-plan.ts`, `src/ts/14-platform.ts`, `src/ts/15a-events-core.ts`, `src/ts/15b-events-temporal.ts`, `src/ts/16-bootstrap.ts` |
| **QA & tests** | `tests/**` |

## Versioning rule (mandatory)

When code, UI, accessibility, storage, or tooling changes merit a release:
- Bump `APP_VERSION` (`src/ts/01-constants.ts`, e.g., `'a2'` -> `'a3'` -> `'1'`) and sync matching `v<tag>` / `epv<tag>` strings in `src/index.template.html` (Settings modal badge; keep `<title>Ekagra Patta</title>` and the footer clean), `build.py` (docstring & CLI help), `tests/harness-entry.ts`, `tests/behavioral.ts`, `tests/suites/01-schema-storage.ts`, `tests/qa_full.py`, `README.md`, and `CHANGELOG.md`. (`build.py --check` enforces `APP_VERSION` alignment.)
- Keep `SCHEMA_VERSION` (`5`) unchanged unless persisted data breaks compatibility; prepend a release entry to `CHANGELOG.md`.

## Hard invariants & ask-first boundaries

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the module tree and [docs/DATA_AND_STORAGE.md](docs/DATA_AND_STORAGE.md) for the storage schema.

- **Runtime & module invariants:** Zero external URLs (only `http://www.w3.org/2000/svg`), zero inline `on*=` or `style=` attributes, zero `.innerHTML` / `eval()` / `document.write()`, exactly one `localStorage.setItem(` call (inside `lsSet`), strict erasable TypeScript (`0` `any`, `0` `@ts-*`, `0` `!`, `"erasableSyntaxOnly": true`), cohesive concern-based modules (`src/ts/01..16`, no arbitrary line-count cap — split only when responsibilities genuinely diverge), and `0` circular/upward ESM DAG edges or cross-file `let` writes. The compiled bundle in `dist/` must never depend on `tests/` or `docs/`.
- **Branches:** Do all work on `working`; never commit, force-push, or merge to `main` without explicit owner approval.
- **Ask first** before deleting/moving tracked files beyond scope, rewriting git history, changing `SCHEMA_VERSION` (`5`) or the `ekagrapatta_db` / `ekagrapatta.v5.*` storage layout, breaking backup compatibility, or adding npm/bundler/external dependencies.
- **Privacy & honesty:** Never commit secrets, personal exports (`.json`, `.csv`, `.md`, `.ics`), `node_modules/`, `__pycache__/`, or `dist/`. Report only what was actually changed and run; state plainly if any check was skipped or failed.

## Validation

```sh
npm run typecheck          # Strict tsc --noEmit (tsconfig.json + tsconfig.tests.json)
python3 build.py --check   # Builds dist/pwa/ + tsc --noEmit + static/PWA QA + qa_full.py + behavioral.ts
node tests/behavioral.ts   # Standalone Node 24+ VM behavioral suite (79 tests across 8 suites)
python3 tests/qa_full.py   # Standalone full QA suite
```

For UI, SVG chart, timer, Notes drawer, or storage changes, also open the compiled bundle in a real browser across **Day**, **Night**, and **Grayscale** themes and mobile (`360px`) / desktop widths.
