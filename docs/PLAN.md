# Product plan & notes

**Status:** **Anchor Focus** `v21` (`afv21`, `SCHEMA_VERSION = 16`) built on the zero-dependency single-file architecture (Passes 1–3 complete).

## Baseline established

- Git repository initialized with `main` pinned to the original `afv20` source baseline (`README.txt`, `build.py`, `src/`, `tests/`) and active setup/development on `working`.
- Repository operational files added to match workspace conventions: `.editorconfig`, `.gitignore`, `AGENTS.md`, `CLAUDE.md`, `README.md`, `CHANGELOG.md`, and `docs/` (`README.md`, `ARCHITECTURE.md`, `DATA_AND_STORAGE.md`, `PLAN.md`).
- Zero-dependency `build.py` builder and offline single-file `dist/afv21.html` distribution preserved unchanged (no Vite, TypeScript, npm, or PWA tooling added).

## Architectural notes (current state)

- `src/js/01-constants.js`–`13-bootstrap.js` are concatenated into one shared script scope by `build.py`, relying on numeric filename ordering rather than ES module imports.
- Static QA in `build.py` and `tests/qa_full.py` enforces DOM/CSS/JS hygiene, WCAG AA contrast across Day/Night/Grayscale, `360px` mobile rules, `MODAL_IDS` symmetry, `data-*` pairing, and `localStorage` write boundaries.
- `README.txt` remains at the repo root alongside `README.md` to preserve the original `afv20` release note text verbatim.

## Pass 1 completed (data integrity, runtime safety & green baseline)

- Fixed Python 3.9 compatibility in `build.py` (`args.out.open("w", encoding="utf-8", newline="\n")`) and cross-realm VM assertions + date-independent floor tests (#7, #8) + Test #5 `'10:00–12:00'` expectation in `tests/behavioral.mjs`.
- Fixed IndexedDB/WAL races (`hydrate()` pre-hydrate flush guard, `clearNoteWalIfSafe`, `noteEpoch` vs `replaceAll`, shared `ensureDb()`, `onclose`/`InvalidStateError` recovery, `readonly` forward-schema guard, fallback tombstones and `isReplaceAll` handling, `noteWriteFailed` honest status), `acquireWakeLock` race, `ensureAudioCtx()` reuse/disconnect, and `restoreLiveTimer()` / `startedDateKey` midnight consistency.
- Fixed backup import signature validation (`hasAnchorBackupSignature`), `skipFlush` + `resetTimer({ resetPhase: true })` + storage-mode toast + `reader.onerror`, modal `Tab` focus trap when focus leaves the dialog, midnight `reviewDateKey` capture, detached `preHydrateOps` closures in Goal Manager, `parseIsoDate` calendar round-trip, `clampInt` empty/null/boolean rejection, cross-goal domain ID hygiene, `sanitizeDay`/`sanitizeNotes` filtering before cap, and deferred `URL.revokeObjectURL`.

## Pass 2 completed (UI, accessibility, contrast, mobile & state sync)

- Fixed `#insights-live-pill` Day hover contrast, Night `--sage-hover` / `--terra-hover` / `--focus-ring` WCAG AA/non-text contrast, Night SVG contrast, opacity-dimmed `.goal-card` / `.gm-tab.is-archived`, focus-outline clipping, `360px` `.wf-grid` overflow (`3` cols `<= 420px`), coarse-pointer `.pref-btn` cascade, grayscale `Track` tag, `prefers-reduced-motion`, `-webkit-backdrop-filter`, `100vh` fallbacks, wrapped `.action-cluster`, and pre-paint theme `localStorage` isolation.
- Hardened ARIA semantics (`role="group"`/`aria-pressed` on filter controls, `role="tabpanel"` + roving `tabindex` + arrow/`Home`/`End` on true tablists, `#gm-add-domain-input` label, disclosure `aria-controls`, `h2` heading order) and made heatmap cells & SVG chart bars keyboard/screen-reader accessible.
- Fixed Goal Manager focus/sync/delete-toast gaps, `ev.repeat`/`isContentEditable` shortcut guards, Manual Log integer & future-time validation, dynamic nudge button labels/bounds, active-goal `domListBlocks >= 4`, heatmap month-label padding & `90d->30d` selection cleanup, pinned Baseline/Rhythm readouts, orphan note search hits & archived domain `<option>`, `insertScratchStamp()` overflow guard, drawer search hide on close, and Day Review `Saving…`/`Saved` status.
- Note on **M18**: Kept `adjustFloor()` pruning matching weekday overrides to preserve existing `tests/behavioral.mjs` Test #8 contract.

## Pass 3 completed (tooling hardening & CLEER consolidation)

- Hardened `build.py` (full token-aware `check_js_delimiters()`, `strip_js_comments()`, `AuditHTMLParser._audit_attrs()`, all-script `localStorage.setItem` guard, CSS comment stripping, bounded `is-*` modifier check, comment-stripped dead-function scan) and `tests/qa_full.py` (`timeout=30`, `DialogIDParser`, brace-matching `extract_js_function_body()`, `152` WCAG checks including hover and `--focus-ring`, `14/14` mobile checks, non-stripping percentile check).
- Consolidated shared helpers (`isValidRating`, `resolveSessionLabels`, `countActiveFriction`, `getDayFloor`, `resetNotesSearch`, `formatHourBucketReadout`, `formatWeekdayReadout`, `renderDayViews`), replaced 5 modal backdrop listeners with a `MODAL_IDS` loop, cached unchanged `renderClockTick()` text/title writes, short-circuited non-empty note scans, removed verified redundant code/attributes, and merged shared `.badge-terra, .badge-sage` CSS rules (`dist/afv20.html`: `356,698 B` → `355,285 B`).
- Ran headless Chrome `--dump-dom` smoke render on `dist/afv20.html` (pre-bump build, same runtime code; zero JS errors, Goal Strip and `role="tabpanel"` rendered). Full interactive manual QA across Day, Night, Grayscale, `360px` mobile, and IndexedDB reload remains recommended for periodic verification.

## Optional future maintenance scope (not yet executed)

- Expand interactive/automated browser QA (Day/Night/Grayscale visual screenshots, `360px` mobile check, IndexedDB reload persistence, backup import round-trip).
- Run periodic real-browser QA checks on `dist/afv21.html` across desktop and mobile (`360px`) viewports (Day, Night, Grayscale, offline `file://` hydration).
- Only consider migrating to ES modules, TypeScript, or PWA packaging if the owner explicitly decides to trade away the zero-dependency single-file `build.py` design.

## Principles to keep

- Local-first storage (`anchor_db` v2 + lean `anchor.v16.*` WAL) and transparent JSON/CSV/Markdown exports.
- Zero required external CDN, npm, or backend runtime dependencies; 100% offline single-file portability (`dist/afv21.html`).
- Honest focus accounting and calm, non-destructive recovery (separating `New` vs `Stale`, manual vs timer vs recovery blocks, and weekday floor overrides).
