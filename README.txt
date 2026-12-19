Anchor Focus & Habit Reset — v22 (afv22, Reliability, Accessibility & Notes UX Fix)
===================================================================================

Architecture
------------
Zero-dependency vanilla HTML/CSS/JS modular source with a standard-library
Python 3 builder (`build.py`) and integrated behavioral & full-codebase QA
suite (`tests/behavioral.mjs` + `tests/qa_full.py`) compiling into one 100%
offline, single-file `dist/afv22.html`.

Data Compatibility
------------------
`afv22` keeps `SCHEMA_VERSION = 16` with `APP_VERSION = 22`. All existing
`afv16`–`afv21` IndexedDB stores (`anchor_db`) and JSON backups load
automatically with zero migration shims.

What's New in afv22
-------------------
1. Fixed Notes Drawer Bottom Toolbar Vertical Expansion:
   - Separated `#notes-meta-status` onto a fixed-height 1-line truncated strip
     above a non-wrapping `.notes-actions` row (with truncated `.notes-move-btn`
     and touch-friendly coarse min-height), eliminating vertical toolbar jitter
     when typing changes `Empty` to `N chars · Saved HH:MM`.
2. Fixed 3 Runtime & Storage Bugs from v21:
   - Day Review (`#input-day-review`): added `reviewDirty` + `storage.setStateCommitListener()`
     so typing no longer sticks on `Saving…` and `blur`/`Enter` reliably flushes
     and updates to `Saved` without creating phantom empty day records.
   - IndexedDB Self-Healing Reopen: fixed all 6 flush triggers in `05-storage.js`
     from `hydrated && db` to `hydrated && mode === 'idb'` so `ensureDb()`
     actually reopens closed/reset DB handles.
   - Read-Only Backup Import Guard: `applyBackupJsonText()` now bails out before
     prompting or mutating live state when `storage.getMode() === 'readonly'`.
3. Keyboard & Midnight Polish:
   - Replaced ~116 SVG chart tab stops in Insights with roving `tabindex` +
     Arrow/`Home`/`End` navigation (`setRovingFocus()`), reducing Insights
     charts to 3 clean tab stops while keeping full keyboard exploration.
   - Cleared `viewUi.pinnedBaseKey` and `viewUi.pinnedRhythmKey` on midnight
     rollover (`checkMidnightRollover()`).

How to Use & Rebuild
--------------------
- Day-to-day: Open `dist/afv22.html` directly in any browser (100% offline).
- Editing & verifying: Modify files under `src/` and run `python3 build.py --check`.
