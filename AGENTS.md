# Instructions for AI agents

These rules apply to every AI coding agent working in this repository. The repository owner's explicit instruction in the current conversation is the only thing that overrides them.

## Engineering philosophy: CLEER

Every change must follow **CLEER**:
- **Clean:** Clear module boundaries, readable naming, no leftover debug hooks or commented-out blocks.
- **Lean:** Zero external runtime or build dependencies; standard-library Python 3 and vanilla HTML/CSS/JS only.
- **Efficient:** Avoid redundant DOM churn, unnecessary IndexedDB writes, or duplicate logic across renderers.
- **Elegant:** Simple, cohesive abstractions over clever hacks; uniform handling of goals/tracks, themes, and modalities.
- **Robust & Reliable:** Preserve `anchor_db` (IndexedDB v2) and `anchor.v16.*` `localStorage` compatibility, 100% offline single-file portability, and automated QA checks.

## Mandatory 5-step pass discipline

Every pass MUST strictly execute these five steps in order:
1. **Audit:** Inspect current source modules, call sites, styles, DOM IDs, data attributes, and tests before touching files.
2. **Plan & Objectives list:** Map every objective to concrete files and invariants; publish the checklist.
3. **Implement:** Execute cleanly within assigned file ownership without breaking runtime behavior.
4. **Verify:** Check every pass objective explicitly (`python3 build.py --check`, plus `node tests/behavioral.mjs` and `python3 tests/qa_full.py` as needed).
5. **Targeted QA:** Exercise affected UI surfaces in a real browser across Day, Night, and Grayscale themes and mobile (`360px`) / desktop widths, and report actual observed results.

## Zero dead code & zero duplication

- Remove dead functions, unused CSS custom properties/classes, and obsolete shims rather than leaving them behind (`build.py --check` enforces this).
- Extract shared helpers when two blocks duplicate logic; never copy-paste logic across modules or views.
- Keep current-state documentation (`README.md`, `docs/*.md`, `CHANGELOG.md`) aligned with the actual code.

## Strict file-ownership boundaries (parallel workers)

When multiple agents or workers operate in parallel, each worker MUST stay strictly inside its assigned path boundary and never modify files owned by another lane:

| Ownership lane | Allowed paths | Notes |
| --- | --- | --- |
| **Build & root config** | `build.py`, `.editorconfig`, `.gitignore`, `AGENTS.md`, `CLAUDE.md`, `CHANGELOG.md`, `README.md`, `README.txt`, `docs/**` | Single-file Python builder, static QA checks, repo docs |
| **HTML shell & styles** | `src/index.template.html`, `src/css/**` | Markup skeleton, design tokens, layout, responsive rules |
| **Core schema & analytics** | `src/js/01-constants.js`, `src/js/02-utils.js`, `src/js/03-schema.js`, `src/js/04-analytics.js` | Constants, DOM/format helpers, state sanitization, Insights math |
| **Storage & timer engine** | `src/js/05-storage.js`, `src/js/06-timer.js` | IndexedDB v2 + WAL persistence, audio chime, WakeLock, timer state |
| **Renderers** | `src/js/07-render-focus.js`, `src/js/08-render-manager.js`, `src/js/09-render-notes.js`, `src/js/10-render-insights.js` | Focus view, Goal Manager, Dual Notes drawer, Insights SVGs |
| **Actions, events & bootstrap** | `src/js/11-actions.js`, `src/js/12-events.js`, `src/js/13-bootstrap.js` | Modal controller, exports/backups, delegated event wiring, startup |
| **QA & tests** | `tests/**` | Node behavioral harness (`behavioral.mjs`) and full QA (`qa_full.py`) |

Shared contracts (global identifiers, `SCHEMA_VERSION`, `MODAL_IDS`, `extractMeta`/`extractDay` fields, `data-*` delegation attributes) must be agreed before parallel edits; workers must never edit outside their lane without explicit handoff.

## Versioning rule (mandatory)

Whenever relevant code, behavior, UI, accessibility, storage, or tooling changes are made — or a release/archive is prepared and a version bump is rightfully merited:
- Bump `APP_VERSION` (`const APP_VERSION = <N>` in `src/js/01-constants.js`) and update matching `v<N>` / `afv<N>` references across `src/index.template.html` (`<title>` and footer), `build.py` (`DEFAULT_OUT` and docstrings/CLI help), `tests/behavioral.mjs`, `tests/qa_full.py`, `AGENTS.md`, `README.md`, `docs/*.md`, and `CHANGELOG.md`. (`build.py --check` enforces alignment between `APP_VERSION`, `DEFAULT_OUT`, `<title>`, and the footer.)
- Keep `SCHEMA_VERSION` (`16`) unchanged unless the persisted data schema breaks compatibility; add a new dated/titled section at the top of `CHANGELOG.md` summarizing the release.
- Commit on `working` first (keeping `main` untouched unless the owner explicitly asks to propagate/merge to `main`).

## Branches

- Never commit or push to `main`. Do all work on `working` (or an explicitly assigned branch).
- Never force-push, rebase or amend commits on a shared branch unless the owner asks or you created that branch in the current task and nobody else uses it.
- Never delete `main`. Never delete branches or tags you did not create in the current task.
- Never merge, approve or close a pull request unless asked.

## Ask the owner first

Stop and ask before you:

- delete, overwrite or move tracked files beyond what the requested change needs;
- rewrite git history in any form;
- change repository settings, branch protection, workflows, deployment configuration or release identity;
- change `APP_VERSION` (`21`), `SCHEMA_VERSION` (`16`), the IndexedDB database/store layout (`anchor_db` v2: `meta`, `goals`, `days`, `notes`), or the `anchor.v16.*` `localStorage` keys (`journal`, `notes.wal`, `live`, `theme`), or break compatibility with existing saved data/backups;
- introduce npm packages, build bundlers, external runtime dependencies, or network URLs beyond the zero-dependency offline single-file `build.py` setup.

## Data and secrets

- Never commit secrets, tokens, credentials, personal focus backups/exports (`.json`, `.csv`, `.md`), installed dependencies (`node_modules/`), Python bytecode (`__pycache__/`), or generated build output (`dist/`).
- Treat the owner's session logs, reflections, notes, goals, and backups as private. Never upload or share them.

## Honesty

- Report only what you actually changed and checked. Say plainly when a check was skipped or failed; never claim an unrun check passed.

## This repository: Anchor Focus

- **Anchor Focus** (`afv21`, `<title>Anchor v21 — Focus & Habit Reset</title>`, `APP_VERSION = 21`, `SCHEMA_VERSION = 16`) compiles modular vanilla HTML/CSS/JS via standard-library Python 3 (`build.py`) into one 100% offline single-file bundle: `dist/afv21.html`.
- Keep zero external URLs (only `http://www.w3.org/2000/svg` is allowed), zero inline `on*=` handlers, zero inline `style=` attributes, zero `.innerHTML` / `eval()` / `document.write()`, and exactly one `localStorage.setItem(` call (inside `lsSet`).
- Preserve `anchor_db` (IndexedDB v2) and `anchor.v16.*` `localStorage` keys (`anchor.v16.journal`, `anchor.v16.notes.wal`, `anchor.v16.live`, `anchor.v16.theme`), plus compatibility with `afv16`–`afv20` backups.
- `tests/` contains development-only checks (`tests/behavioral.mjs` and `tests/qa_full.py`). The compiled `dist/afv21.html` must never depend on `tests/` or `docs/`.

### Current layout map (`afv21`)

| File / directory | Purpose |
| --- | --- |
| `build.py` | Zero-dependency Python 3 single-file builder (`--check` runs static QA + `tests/qa_full.py`) |
| `src/index.template.html` | HTML shell with pre-paint theme script, sticky header, Focus/Insights views, Notes drawer, and modals (`{{CSS}}` / `{{JS}}` markers) |
| `src/css/01-tokens.css`–`08-responsive.css` | Ordered CSS layers (tokens, base, layout, focus, modals, notes, insights, responsive/touch ergonomics) |
| `src/js/01-constants.js`–`04-analytics.js` | Ordered constants, safe DOM/date utilities, clean v16 schema sanitization, and longitudinal Insights analytics |
| `src/js/05-storage.js`–`06-timer.js` | IndexedDB v2 + lean `localStorage` WAL engine (isolated notes pipeline), WakeLock, chime audio, and timer state engine |
| `src/js/07-render-focus.js`–`10-render-insights.js` | View renderers for Focus workspace, Goal/Domain Manager, Dual Notes drawer, and Insights SVGs/header controls |
| `src/js/11-actions.js`–`13-bootstrap.js` | Modal controller, CSV/JSON/Markdown exports, delegated event wiring, and startup hydration |
| `tests/behavioral.mjs` | Zero-dependency Node 18+ VM behavioral test harness (12 suites covering schema, validators, floors, logging, Insights, backup/timer guards, CSV neutralization) |
| `tests/qa_full.py` | Zero-dependency full QA suite (runs `behavioral.mjs`, contract symmetry, `data-*` pairing, WCAG AA Day/Night/Gray, 360px mobile, math invariants) |
| `dist/afv21.html` | Generated 100% offline single-file app (gitignored) |

## Validation

Run these checks from the repository root after edits:

```sh
python3 build.py --check
```

Standalone test runners (both are already invoked by `build.py --check`):

```sh
node tests/behavioral.mjs
python3 tests/qa_full.py
```

For UI, SVG chart, timer, Notes drawer, or storage changes, also open `dist/afv21.html` in a real browser across **Day**, **Night**, and **Grayscale** themes and mobile (`360px`) / desktop widths, and verify zero console errors, timer start/pause/recovery sprint, manual quick-log and ratings, Notes persistence, CSV/JSON export, and IndexedDB hydration.
