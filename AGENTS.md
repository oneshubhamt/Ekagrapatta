# Instructions for AI agents

These rules apply to every AI coding agent working in this repository. Only the repository owner's explicit instruction in the current conversation overrides them.

## Engineering philosophy: CLEER

- **Clean:** Clear module boundaries, readable naming, zero debug hooks or commented-out blocks.
- **Lean:** Strictly zero external runtime dependencies or URLs; build-time `devDependencies` are capped to `typescript`, `esbuild`, and `@types/node`, orchestrated by Python 3 stdlib (`build.py`).
- **Efficient:** Avoid redundant DOM churn, unnecessary IndexedDB writes, or duplicate logic.
- **Elegant:** Simple, cohesive abstractions; uniform handling of goals/tracks, themes, and modalities.
- **Robust & Reliable:** Preserve `ekagrapatta_db` (IndexedDB v6), `ekagrapatta.v6.*` `localStorage` compatibility, 100% offline PWA portability (`dist/pwa/`), and automated QA gates.

## Mandatory 5-step pass discipline

Execute these five steps in order on every pass:
1. **Audit:** Inspect current source modules, call sites, styles, DOM IDs, data attributes, and tests before editing.
2. **Plan & Objectives:** Map every objective to concrete files and invariants.
3. **Implement:** Edit cleanly within assigned file ownership without regressing runtime behavior.
4. **Verify:** Check every objective explicitly (`npm run typecheck` and `python3 build.py --check`, which runs static/PWA QA, `tests/qa_full.py`, `tests/ast-audit.ts`, `tests/unit-pure.ts`, and `tests/behavioral.ts`).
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
| **Core, calendar engine, selectors & analytics** | `src/ts/core/**` |
| **Storage, runtime, cues & timer** | `src/ts/storage/**`, `src/ts/runtime/**`, `src/ts/timer/**` |
| **Renderers** | `src/ts/views/**` |
| **Actions, platform, events & wiring** | `src/ts/actions/**`, `src/ts/platform/**`, `src/ts/events/**`, `src/ts/bootstrap.ts` |
| **QA & tests** | `tests/**` |

## Versioning rule (mandatory)

When code, UI, accessibility, storage, or tooling changes merit a release:
- Bump `APP_VERSION` (`src/ts/core/constants.ts`, e.g., `'a140'` -> `'a141'` -> `'1'`) and sync matching `v<tag>` / `epv<tag>` strings in `src/index.template.html` (Settings modal badge; keep `<title>Ekagra Patta</title>` and the footer clean), `build.py` (docstring & CLI help), `tests/ast-audit.ts`, `tests/unit-pure.ts`, `tests/harness-entry.ts`, `tests/behavioral.ts`, `tests/suites/01-schema-storage.ts`, `tests/qa_full.py`, `tests/e2e-smoke.mjs`, `README.md`, `docs/ARCHITECTURE.md`, and `CHANGELOG.md`. (`build.py --check` enforces `APP_VERSION` alignment.)
- Keep `SCHEMA_VERSION` (`6`) unchanged unless persisted data breaks compatibility; prepend a release entry to `CHANGELOG.md`.

## Hard invariants & ask-first boundaries

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the module tree and [docs/DATA_AND_STORAGE.md](docs/DATA_AND_STORAGE.md) for the storage schema.

- **Security & DOM:** Zero external URLs (only `http://www.w3.org/2000/svg`), zero inline `on*=` or `style=` attributes, zero `.innerHTML` / `eval()` / `document.write(ln)()` / protocol-relative URLs, and exactly one `localStorage.setItem(` call (inside `lsSet`).
- **Strict TypeScript:** Zero `any`, `@ts-*`, `!`, or `as unknown as` in `src/ts/`; enforce `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noUncheckedSideEffectImports`, `verbatimModuleSyntax`, and `erasableSyntaxOnly`.
- **Architecture & boundaries:** `DeepReadonly<WorkspaceState>` (`state` read-only outside `storage.mutate*(draft => ...)`), eager-only `byId`/`byInput`/`bySelect`/`byButton`/`setActiveTab` + modal-scoped `modalDom<M>()`/`createModalBinder<M>()` for lazy modals, centralized non-nullable hook wiring (`events/wire-hooks.ts`), phase-aware AST timer-teardown governance (`dispose` + `profile-switch`), cohesive concern-based modules across the 8 canonical runtime layers + `bootstrap.ts` and flat `src/ts/types/` (enforced via directory/layer-prefix governance), `0` circular/upward ESM/type DAG edges or cross-file `let` writes, and `dist/` must never depend on `tests/` or `docs/`.
- **Branches & ask-first:** Do all work on `working`; never commit, force-push, or merge to `main` without explicit owner approval. Ask first before deleting/moving tracked files beyond scope, rewriting git history, changing `SCHEMA_VERSION` (`6`) or the `ekagrapatta_db` / `ekagrapatta.v6.*` layout, breaking backup compatibility, or adding dependencies.
- **Privacy & honesty:** Never commit secrets, personal exports (`.json`, `.csv`, `.md`, `.ics`), `node_modules/`, `__pycache__/`, or `dist/`. Report only what was actually changed and run; state plainly if any check was skipped or failed.

## Validation

```sh
npm run typecheck          # Strict tsc --noEmit (tsconfig.json + tsconfig.tests.json)
npm run audit              # Compiler-API TypeScript AST architecture & safety audit (tests/ast-audit.ts)
python3 build.py --check   # Build dist/pwa/ + tsc --noEmit + static/PWA QA + qa_full.py + ast-audit.ts + unit-pure.ts + behavioral.ts
npm test                   # Build dist/pwa/ + node tests/ast-audit.ts + node tests/unit-pure.ts + node tests/behavioral.ts
node tests/unit-pure.ts    # Direct pure-module Node 24+ native TS unit tests (core/*, storage/*, runtime/container, timer/fsm; 14 suites)
node tests/e2e-smoke.mjs   # Playwright real-browser smoke & computed-style QA against dist/pwa/
npm run check:release      # Pre-release gate: --minify --check --e2e (hashed app.*.css/js + Playwright)
node tests/behavioral.ts   # Standalone VM behavioral suite (88 tests across 8 suites; requires dist/pwa/)
python3 tests/qa_full.py   # Standalone full QA suite (requires dist/pwa/)
```

For UI, SVG chart, timer, Notes drawer, or storage changes, also open the compiled bundle in a real browser across **Day**, **Night**, and **Grayscale** themes and mobile (`360px`) / desktop widths.
