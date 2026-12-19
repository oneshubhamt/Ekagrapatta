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

## Pass 1 completed (data integrity, runtime safety & green baseline)

- Fixed Python 3.9 compatibility in `build.py` (`args.out.open("w", encoding="utf-8", newline="\n")`) and cross-realm VM assertions + date-independent floor tests (#7, #8) + Test #5 `'10:00–12:00'` expectation in `tests/behavioral.mjs`.
- Fixed IndexedDB/WAL races (`hydrate()` pre-hydrate flush guard, `clearNoteWalIfSafe`, `noteEpoch` vs `replaceAll`, shared `ensureDb()`, `onclose`/`InvalidStateError` recovery, `readonly` forward-schema guard, fallback tombstones and `isReplaceAll` handling, `noteWriteFailed` honest status), `acquireWakeLock` race, `ensureAudioCtx()` reuse/disconnect, and `restoreLiveTimer()` / `startedDateKey` midnight consistency.
- Fixed backup import signature validation (`hasAnchorBackupSignature`), `skipFlush` + `resetTimer({ resetPhase: true })` + storage-mode toast + `reader.onerror`, modal `Tab` focus trap when focus leaves the dialog, midnight `reviewDateKey` capture, detached `preHydrateOps` closures in Goal Manager, `parseIsoDate` calendar round-trip, `clampInt` empty/null/boolean rejection, cross-goal domain ID hygiene, `sanitizeDay`/`sanitizeNotes` filtering before cap, and deferred `URL.revokeObjectURL`.

## Optional future maintenance scope (not yet executed)

- **Pass 2:** UI/accessibility/contrast/mobile fixes (Day `#insights-live-pill` hover, Night hover/`:focus-visible` contrast, `360px` `.wf-grid` overflow, keyboard-accessible SVG cells/bars, WAI-ARIA tablists/labels/`aria-controls`, opacity-dimming contrast, focus-outline clipping, `.pref-btn` touch-target cascade, grayscale Goal/Track cues, `prefers-reduced-motion`, Goal Manager/Notes/Manual Log fixes, pinned chart readouts, heatmap label padding).
- **Pass 3:** `build.py` lexer / `tests/qa_full.py` hardening, CLEER JS/CSS consolidation, dead-code removal, and real-browser QA across Day, Night, Grayscale, `360px` mobile, and desktop.
- Run periodic real-browser QA checks on `dist/afv20.html` across desktop and mobile (`360px`) viewports (Day, Night, Grayscale, offline `file://` hydration).
- Only consider migrating to ES modules, TypeScript, or PWA packaging if the owner explicitly decides to trade away the zero-dependency single-file `build.py` design.

## Principles to keep

- Local-first storage (`anchor_db` v2 + lean `anchor.v16.*` WAL) and transparent JSON/CSV/Markdown exports.
- Zero required external CDN, npm, or backend runtime dependencies; 100% offline single-file portability (`dist/afv20.html`).
- Honest focus accounting and calm, non-destructive recovery (separating `New` vs `Stale`, manual vs timer vs recovery blocks, and weekday floor overrides).
