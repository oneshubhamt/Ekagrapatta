# Product plan & notes

**Status:** Repository foundation initialized on top of the **Anchor Focus** `v20` (`afv20`, `SCHEMA_VERSION = 16`) zero-dependency single-file baseline.

## Baseline established

- Git repository initialized with `main` pinned to the original `afv20` source baseline (`README.txt`, `build.py`, `src/`, `tests/`) and active setup/development on `working`.
- Repository operational files added to match workspace conventions: `.editorconfig`, `.gitignore`, `AGENTS.md`, `CLAUDE.md`, `README.md`, `CHANGELOG.md`, and `docs/` (`README.md`, `ARCHITECTURE.md`, `DATA_AND_STORAGE.md`, `PLAN.md`).
- Zero-dependency `build.py` builder and offline single-file `dist/afv20.html` distribution preserved unchanged (no Vite, TypeScript, npm, or PWA tooling added).

## Architectural notes (current state)

- `src/js/01-constants.js`–`13-bootstrap.js` are concatenated into one shared script scope by `build.py`, relying on numeric filename ordering rather than ES module imports.
- Static QA in `build.py` and `tests/qa_full.py` enforces DOM/CSS/JS hygiene, WCAG AA contrast across Day/Night/Grayscale, `360px` mobile rules, `MODAL_IDS` symmetry, `data-*` pairing, and `localStorage` write boundaries.
- `README.txt` remains at the repo root alongside `README.md` to preserve the original `afv20` release note text verbatim.

## Known baseline environment issues (observed, not yet modified)

- **`build.py` (line 427) on Python 3.9.6:** `Path.write_text(..., newline="\n")` raises `TypeError` because the `newline` parameter requires Python 3.10+.
- **`tests/behavioral.mjs` (line 118) under Node `v24.21.0`:** `assert.deepEqual` (from `node:assert/strict`) fails across `node:vm` realm prototypes (`Values have same structure but are not reference-equal`). Static checks in `tests/qa_full.py` pass (`WCAG 128/128`, `min 4.89:1`, `Mobile 360px 12/12`, `Modals 5`, `Delegates 29`).

## Optional future maintenance scope (not planned/unbuilt)

- Fix Python 3.9 compatibility in `build.py` (`args.out.open("w", encoding="utf-8", newline="\n")`) and cross-realm object equality in `tests/behavioral.mjs`.
- Expand `tests/behavioral.mjs` as new analytics, timer recovery, or Notes edge cases are added.
- Run periodic real-browser QA checks on `dist/afv20.html` across desktop and mobile (`360px`) viewports (Day, Night, Grayscale, offline `file://` hydration).
- Only consider migrating to ES modules, TypeScript, or PWA packaging if the owner explicitly decides to trade away the zero-dependency single-file `build.py` design.

## Principles to keep

- Local-first storage (`anchor_db` v2 + lean `anchor.v16.*` WAL) and transparent JSON/CSV/Markdown exports.
- Zero required external CDN, npm, or backend runtime dependencies; 100% offline single-file portability (`dist/afv20.html`).
- Honest focus accounting and calm, non-destructive recovery (separating `New` vs `Stale`, manual vs timer vs recovery blocks, and weekday floor overrides).
