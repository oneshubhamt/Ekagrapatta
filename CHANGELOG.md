# Changelog

Notable changes to **Anchor Focus** are recorded here alongside current-state documentation in `docs/`.

## Unreleased — Pass 1 (data integrity, runtime safety & green baseline)

- Fixed Python 3.9 compatibility in `build.py` (`args.out.open("w", encoding="utf-8", newline="\n")`).
- Fixed `tests/behavioral.mjs` cross-realm VM `deepEqual` assertions via `structuredClone`, aligned Test #5 `bestHour.span` expectation to `'10:00–12:00'` (raw averages with `ratingCount >= 2`), made Tests #7–#8 weekday-independent, and added Tests #10–#12 covering validators, schema integrity, backup signatures, and live-timer guards (`12/12` passing).
- Hardened `src/js/02-utils.js` (`parseIsoDate` calendar round-trip & `<100` year handling, `clampInt` rejecting empty/`null`/boolean inputs, deferred `URL.revokeObjectURL`), `src/js/03-schema.js` (global safe domain IDs, `while` duplicate retries, filter-before-slice for `sanitizeDay` up to `100` sessions and `sanitizeNotes` up to `1201`, boolean rejection in `sanitizeWeekdayFloors`), `src/js/05-storage.js` (pre-hydrate flush guard, `clearNoteWalIfSafe`, `noteEpoch` vs `replaceAll`, shared `ensureDb()`, `onclose`/`InvalidStateError` recovery, `readonly` forward-schema protection, fallback `isReplaceAll` + delete tombstones, `noteWriteFailed` reporting, `acquireWakeLock` race guard, `ensureAudioCtx()` with `onended` cleanup), `src/js/06-timer.js` (`startedDateKey` midnight attribution, `restoreLiveTimer()` running/non-idle + `Number.isFinite` guards, `resetTimer({ resetPhase })`, session sorting & cap), `src/js/09-render-notes.js` (honest journal-full status), `src/js/11-actions.js` (`hasAnchorBackupSignature`, `skipFlush`, `resetTimer({ resetPhase: true })`, storage-mode toast, `reader.onerror`, ID re-resolution), `src/js/12-events.js` (modal `Tab` trap fallback, midnight `reviewDateKey`, ID re-resolution in Goal Manager mutations), and `src/js/13-bootstrap.js` (safe pre-start hydration sync).

## Unreleased (repository foundation)

- Initialized Git repository with `main` holding the original **Anchor Focus** `v20` (`afv20`) baseline and active development on `working`, keeping zero-dependency `build.py` and existing `anchor_db` / `anchor.v16.*` storage keys intact.
- Added `.editorconfig`, `.gitignore` (ignoring `dist/`, `.DS_Store`, Python bytecode, and local exports), `AGENTS.md`, `CLAUDE.md`, `README.md`, and `docs/` (`README.md`, `ARCHITECTURE.md`, `DATA_AND_STORAGE.md`, `PLAN.md`).
- Kept [`README.txt`](README.txt) untouched as the original `afv20` release note text.

## v20 (`afv20`, `SCHEMA_VERSION = 16`) — Insights Precision & Analytical Depth

- Maintained full data compatibility with `afv16`–`afv19` IndexedDB stores (`anchor_db` v2) and JSON backups with zero migration shims.
- **Visual & layout polish:** Native-scale 30/90-day Heatmap paired with an interactive Day Inspector & Recent Reflections panel; pure-SVG KPI micro-visuals (7-day sparkline, block depth and tracking mix, SVG floor hit-rate ring, 7-day cadence dots); balanced unrated Focus Quality Breakdown with 5-tier ghost preview, honest 14-day usual-band legend (requires 3+ active days), explicit `blk/d` correlation units, and compact single-row footer backup cluster.
- **Analytical upgrades:** 1-line Period Synthesis (`#ins-synthesis`), single-target strategy drift detection for parked goals, `Show All Goals` shortcut when Active Goal allocation is empty, Study Rhythm (`By Hour` | `Mon–Sun`) with weekday floor template markers and hover/tap readouts, Focus Quality by Domain tags, and Domain Staleness Radar separating `New` (unstarted) from `Stale` (`5+` days untouched).
- **Tooling & QA:** Modular single-file zero-dependency Python 3 builder (`build.py --check`) with integrated `tests/qa_full.py` (WCAG AA contrast across Day/Night/Grayscale, `360px` mobile ergonomics, contract symmetry, `data-*` pairing, math invariants) and `tests/behavioral.mjs` (9 Node 18+ behavioral test suites).
