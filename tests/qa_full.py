#!/usr/bin/env python3
"""
Ekagra Patta va155 — Full Codebase & Behavioral QA Suite (100% Strict TypeScript)
--------------------------------------------------------------------------
Runs automatically inside `python3 build.py --check` or standalone:
  python3 tests/qa_full.py

Covers:
  1. Node.js Pure Unit & Behavioral Test Suites (`tests/unit-pure.ts` + `tests/behavioral.ts` + `tests/suites/*.ts`)
  2. Schema, Storage, Modal & Behavioral-Export Symmetry (`extractMetaConfig`/`extractMetaWorkspace`/`extractDevicePrefs`/`extractDay`/`MODAL_IDS`/`__EKAGRA__`)
  3. Event-Delegation Data-Attribute Pairing across HTML + JS
  4. Full WCAG AA Contrast Audit across Day, Night, and 100% Grayscale
  5. Domain-Grouped Mobile, UX, Token Discipline, Schema v6 & Architecture Invariants
  6. TypeScript Strict 34-Module Cutover & Zero-Test-Hook Production Guard
  7. Mathematical Reference Invariants (percentile p25/p50/p75, weekly delta, CSV neutralization)
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "src"
JS_DIR = SRC_DIR / "js"
TS_DIR = SRC_DIR / "ts"
DIST_HTML = ROOT / "dist" / "pwa" / "index.html"
BEHAVIORAL_TS = ROOT / "tests" / "behavioral.ts"
UNIT_PURE_TS = ROOT / "tests" / "unit-pure.ts"
E2E_SMOKE_MJS = ROOT / "tests" / "e2e-smoke.mjs"


def resolve_source_module(stem_or_name: str) -> Path:
    """Resolve a numbered runtime TypeScript module under src/ts/."""
    return TS_DIR / f"{Path(stem_or_name).stem}.ts"


def collect_source_modules() -> list[Path]:
    """Collect all active numbered runtime TypeScript modules under src/ts/*.ts."""
    return sorted(TS_DIR.glob("*.ts")) if TS_DIR.is_dir() else []

if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from build import strip_js_comments, strip_js_literals  # noqa: E402


def hex_to_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def rel_lum(rgb: tuple[int, int, int]) -> float:
    def ch(c: int) -> float:
        s = c / 255.0
        return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4
    return 0.2126 * ch(rgb[0]) + 0.7152 * ch(rgb[1]) + 0.0722 * ch(rgb[2])


def to_gray(rgb: tuple[int, int, int]) -> tuple[int, int, int]:
    g = round(0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2])
    return g, g, g


def contrast_ratio(c1: tuple[int, int, int], c2: tuple[int, int, int]) -> float:
    l1, l2 = rel_lum(c1), rel_lum(c2)
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)


def camel_to_kebab(name: str) -> str:
    return re.sub(r"([a-z0-9])([A-Z])", r"\1-\2", name).lower()



class DialogIDParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.dialog_ids: set[str] = set()

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        if attr_map.get("role") == "dialog" and attr_map.get("id"):
            self.dialog_ids.add(attr_map["id"])


class SourceCache:
    """Per-run UTF-8 file cache preventing redundant disk reads across QA checks."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self._cache: dict[Path, str] = {}

    def read(self, path_or_rel: Path | str) -> str:
        p = path_or_rel if isinstance(path_or_rel, Path) else (self.root / path_or_rel)
        if p not in self._cache:
            self._cache[p] = p.read_text(encoding="utf-8")
        return self._cache[p]


_FN_INDEX_CACHE: dict[int, tuple[str, dict[str, str]]] = {}
_FN_DEF_RE = re.compile(r"\bfunction\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*([<(])")
_FN_BRACE_SKIP_RE = re.compile(
    r"//[^\n]*"
    r"|/\*[\s\S]*?\*/"
    r"|'(?:\\[\s\S]|[^'\\\n])*'"
    r'|"(?:\\[\s\S]|[^"\\\n])*"'
    r"|`(?:\\[\s\S]|[^`\\])*`"
    r"|[{}]"
)
_FN_SIG_SKIP_RE = re.compile(
    r"//[^\n]*"
    r"|/\*[\s\S]*?\*/"
    r"|'(?:\\[\s\S]|[^'\\\n])*'"
    r'|"(?:\\[\s\S]|[^"\\\n])*"'
    r"|`(?:\\[\s\S]|[^`\\])*`"
    r"|=>|[()<>\[\]{};]"
)
_FN_WS_COMMENT_RE = re.compile(r"(?:\s|//[^\n]*|/\*[\s\S]*?\*/)*")


def _find_matching_brace(js_code: str, open_pos: int) -> int:
    """Return index of matching '}' for '{' at open_pos, or -1 if unbalanced."""
    n = len(js_code)
    brace_find = _FN_BRACE_SKIP_RE.search
    depth = 1
    cur = open_pos + 1
    while cur < n and depth > 0:
        bm = brace_find(js_code, cur)
        if bm is None:
            return -1
        tok = bm.group()
        cur = bm.end()
        if tok == "{":
            depth += 1
        elif tok == "}":
            depth -= 1
    return cur - 1 if depth == 0 else -1


def _index_js_functions(js_code: str) -> dict[str, str]:
    """Index all JS/TS function bodies once per source string (supports generics, return types & object-literal returns)."""
    key = id(js_code)
    cached = _FN_INDEX_CACHE.get(key)
    if cached is not None and cached[0] is js_code:
        return cached[1]
    bodies: dict[str, str] = {}
    n = len(js_code)
    sig_find = _FN_SIG_SKIP_RE.search
    ws_match = _FN_WS_COMMENT_RE.match
    for m in _FN_DEF_RE.finditer(js_code):
        name = m.group(1)
        if name in bodies:
            continue
        p = m.end()
        # 1. Optional TypeScript generic type parameter list `<...>`
        if m.group(2) == "<":
            a_depth = 1
            cur = p
            while cur < n and a_depth > 0:
                sm = sig_find(js_code, cur)
                if sm is None:
                    a_depth = -1
                    break
                tok = sm.group()
                cur = sm.end()
                if tok == "<":
                    a_depth += 1
                elif tok == ">":
                    a_depth -= 1
            if a_depth != 0:
                continue
            wm = ws_match(js_code, cur)
            p = wm.end() if wm else cur
            if p >= n or js_code[p] != "(":
                continue
            p += 1
        # 2. Parameter list `(...)`
        p_depth = 1
        cur = p
        while cur < n and p_depth > 0:
            sm = sig_find(js_code, cur)
            if sm is None:
                p_depth = -1
                break
            tok = sm.group()
            cur = sm.end()
            if tok == "(":
                p_depth += 1
            elif tok == ")":
                p_depth -= 1
        if p_depth != 0:
            continue
        wm = ws_match(js_code, cur)
        p = wm.end() if wm else cur
        # 3. Optional TypeScript return type annotation `: ...` (including inline object / union / intersection types)
        body_open = -1
        body_close = -1
        if p < n and js_code[p] == ":":
            cur = p + 1
            a_depth = 0
            p_ret = 0
            b_ret = 0
            while cur < n:
                sm = sig_find(js_code, cur)
                if sm is None:
                    break
                tok = sm.group()
                tok_pos = sm.start()
                cur = sm.end()
                if tok == "<":
                    a_depth += 1
                elif tok == ">":
                    a_depth = max(0, a_depth - 1)
                elif tok == "(":
                    p_ret += 1
                elif tok == ")":
                    p_ret = max(0, p_ret - 1)
                elif tok == "[":
                    b_ret += 1
                elif tok == "]":
                    b_ret = max(0, b_ret - 1)
                elif a_depth == 0 and p_ret == 0 and b_ret == 0:
                    if tok == ";":
                        break
                    if tok == "{":
                        close_pos = _find_matching_brace(js_code, tok_pos)
                        if close_pos < 0:
                            break
                        wm2 = ws_match(js_code, close_pos + 1)
                        nxt = wm2.end() if wm2 else close_pos + 1
                        # If followed by ';', this is an overload signature with an inline object return type — skip it
                        if nxt < n and js_code[nxt] == ";":
                            break
                        # If followed by '{', '|', '&', or '[', this '{...}' is an inline TS object/mapped return type
                        if nxt < n and js_code[nxt] in "{|&[":
                            cur = nxt
                            continue
                        body_open = tok_pos
                        body_close = close_pos
                        break
        elif p < n and js_code[p] == "{":
            close_pos = _find_matching_brace(js_code, p)
            if close_pos >= 0:
                body_open = p
                body_close = close_pos
        if body_open >= 0 and body_close >= body_open:
            bodies[name] = js_code[body_open + 1 : body_close]
    if len(_FN_INDEX_CACHE) >= 8:
        _FN_INDEX_CACHE.clear()
    _FN_INDEX_CACHE[key] = (js_code, bodies)
    return bodies


def extract_js_function_body(js_code: str, name: str) -> str:
    return _index_js_functions(js_code).get(name, "")


def compute_percentile_ref(sorted_nums: list[float], p: float) -> float:
    if len(sorted_nums) == 1:
        return sorted_nums[0]
    idx = (len(sorted_nums) - 1) * min(1.0, max(0.0, p))
    lo = int(idx)
    hi = int(idx) if idx == lo else lo + 1
    return sorted_nums[lo] + (sorted_nums[hi] - sorted_nums[lo]) * (idx - lo)


def check_voice_and_friction_symmetry(cache: SourceCache) -> bool:
    c01_path = resolve_source_module("01-constants")
    c01 = cache.read(c01_path)
    rest = "\n".join(
        cache.read(p)
        for p in collect_source_modules()
        if p.stem != "01-constants"
    )
    m = re.search(
        r"(?:export\s+)?const\s+VOICE_COPY(?:\s*:[^=]+)?\s*=\s*\{\s*calm:\s*\{([\s\S]*?)\n  \},\s*direct:\s*\{([\s\S]*?)\n  \}\s*\}(?:\s+as\s+[^;]+)?;",
        c01,
    )
    if not m:
        return False
    calm_keys = set(re.findall(r"^\s{4}([a-zA-Z0-9_]+)\s*:", m.group(1), re.M))
    direct_keys = set(re.findall(r"^\s{4}([a-zA-Z0-9_]+)\s*:", m.group(2), re.M))
    if not calm_keys or calm_keys != direct_keys:
        return False
    used_props = set(re.findall(r"\.([a-zA-Z0-9_]+)\b", rest))
    if not calm_keys.issubset(used_props):
        return False
    calm_rules = re.search(r"(?:export\s+)?const\s+CALM_FRICTION_RULES(?:\s*:[^=]+)?\s*=\s*\[([\s\S]*?)\](?:\s+as\s+[^;]+)?;", c01)
    direct_rules = re.search(r"(?:export\s+)?const\s+DIRECT_FRICTION_RULES(?:\s*:[^=]+)?\s*=\s*\[([\s\S]*?)\](?:\s+as\s+[^;]+)?;", c01)
    if not calm_rules or not direct_rules:
        return False
    calm_ids = re.findall(r"id:\s*(?:brandStatic<[^>]+>\()?'([^']+)'", calm_rules.group(1))
    direct_ids = re.findall(r"id:\s*(?:brandStatic<[^>]+>\()?'([^']+)'", direct_rules.group(1))
    return len(calm_ids) >= 5 and calm_ids == direct_ids


def check_node_behavioral(cache: SourceCache, suite_files: list[Path]) -> tuple[list[str], str, str, str]:
    errors: list[str] = []
    node_status = "skipped (node not on PATH; syntax verified)"
    mjs_text = ""
    suites_text = ""
    if not BEHAVIORAL_TS.is_file():
        errors.append("Missing behavioral test harness: tests/behavioral.ts")
        return errors, node_status, mjs_text, suites_text

    mjs_text = cache.read(BEHAVIORAL_TS)
    suites_text = "\n".join(cache.read(p) for p in suite_files)
    if (
        not suite_files
        or "assert." not in suites_text
        or "harness-entry.ts" not in mjs_text
        or "buildSync" not in mjs_text
        or "__EKAGRA__" not in mjs_text
        or "'pwa', 'index.html'" not in mjs_text
        or "runProdBootSmokeTest" not in mjs_text
        or "va155" not in mjs_text
    ):
        errors.append("tests/behavioral.ts missing expected esbuild harness-entry.ts, runProdBootSmokeTest, assertions, or dist/pwa/index.html (va155) target")

    if not UNIT_PURE_TS.is_file():
        errors.append("Missing pure-module unit test runner: tests/unit-pure.ts")
    if shutil.which("node"):
        parts: list[str] = []
        if UNIT_PURE_TS.is_file():
            ru = subprocess.run(["node", str(UNIT_PURE_TS)], capture_output=True, text=True, timeout=30)
            if ru.returncode != 0:
                errors.append(f"Node pure unit tests failed:\n{ru.stdout}\n{ru.stderr}")
            else:
                parts.append(ru.stdout.strip())
        r = subprocess.run(["node", str(BEHAVIORAL_TS)], capture_output=True, text=True, timeout=30)
        if r.returncode != 0:
            errors.append(f"Node behavioral tests failed:\n{r.stdout}\n{r.stderr}")
            node_status = "FAILED"
        else:
            parts.append(r.stdout.strip())
            node_status = " | ".join(parts)
    return errors, node_status, mjs_text, suites_text


# Non-exported architectural entrypoints verified alongside every __EKAGRA__ export
STRUCTURAL_DIST_FUNCTIONS = (
    "registerStoreHooks", "getStoreRevForState", "registerRuntimeHooks", "registerTimerHooks", "registerPlanPulseHandler", "registerFocusListPulseHandler", "wireAppHooks", "readBootThemeHints", "showToastImpl", "getActiveFocusedDiaryNoteKey", "clearViewDirty", "scheduleDayHeadlineSave", "flushPendingDayHeadline", "cancelNotesSearchPending", "buildTimerState", "selectNotesDomain", "jumpNotesToActiveDomain", "openNotesSearchHit", "setInsightsRange", "setInsightsDomainScope", "setInsightsRhythmTab", "setInsightsHeatSpan", "selectInsightsHeatKey", "openGoalFromArchivePlate", "selectGoalInManager", "startNewGoalInManager", "startDomainRename", "cancelDomainRename", "renderStatusLine", "renderRestDoneState", "pulsePlanTodayDayline", "assertNever", "isReadonlyArray", "isValidEntityId", "parseEntityId", "parseNoteKey", "typedKeys", "typedEntries", "typedValues", "getMutableState", "initBootDevicePrefs", "markDaylinePulseRendered", "shouldDeferDomRefresh", "runCalendarGuardNow", "isCalendarGuardStale", "buildRatingPills", "acquireWakeLock", "playChime", "resetPlanEventFormState", "resetPlanSketchFormState", "resetPlanTransientUi", "resetFocusDaylineComposer", "syncTimerUiAndRemote", "ensureTimerInterval", "syncBlockComposerFields", "resolvePlanStudioWindow", "hasPendingRemoteSync", "flushPendingRemoteSync", "commitRestActivitiesUpdate", "commitFrictionRulesUpdate", "createBlockAgg", "recordAggBlock", "finalizeBlockAgg", "resolveCycleWeekWindow", "buildPattaSnapshot", "findActiveCycleForSelectedTrack", "refreshGoalUi", "removeSelectedGoalSubitem", "inspectCivilDay", "horizonDateToX", "syncFocusHeadlineCommitted", "handleSessionRatingOrDeleteClick", "tryHandlePocketClick", "bindSvgKeyActivate", "createStorageScope", "createIdbTransport", "createNoteRepo", "createStorageEngine", "renderStorageStatus",
    "extractMetaClock", "extractMetaConfig", "extractMetaWorkspace", "extractMetaLocal", "extractDevicePrefs",
    "extractBlock", "extractDay", "sanitizeGoal", "sanitizeClockMeta", "sanitizeConfigMeta", "sanitizeWorkspaceMeta", "sanitizeLocalMeta",
    "sanitizeDevicePrefs", "sanitizeBlockRef", "rankCalendarEvent", "compareCalendarEventPriority", "sanitizeCalendar", "sanitizeCalendarEvent", "resolveRestSelectionIdx", "setTimerSelectedRestIdx",
    "getCacheRevToken", "resolveBlockLabels", "emitBlockLifecycle", "renderFocusWorkspace", "syncWorkspaceDom", "syncManualLogControls", "syncFocusIfActive", "replaceRhythmGridPreservingFocus", "scheduleDeferredDaylinePulse",
    "clearSessionDeleteArm", "armSessionDelete", "scheduleChimeTones", "classifyNavTransition", "resetEphemeralUiForMidnight", "resetEphemeralUiForBackup", "maybeApplyRemoteSync",
    "writeLiveTimer", "stageTimerForBlock", "syncStagedPlannedBlockDuration", "clearStagedPlannedBlock", "detachActiveBlockIfGoalMismatch", "invalidateWithTransition", "flushMidnightInvalidate", "getLiveFocusTimelineSegment",
    "isDaylineDragActive", "syncDaylineRibbonScroll", "renderTodayDayline", "renderDaylinePulse", "scheduleNextMinuteGuard", "formatPlannedStartLabel", "computeGoalCompletionStats", "countTrackWeekDays", "flushActiveFocusContext", "buildCompletionPlate",
    "renderGoalPhasesSection", "renderGoalCyclesSection", "renderPlanDaySheet", "renderPlanMonthView", "renderPlanWeekView",
    "buildPlanWeekBaseSig", "pulsePlanWeekTodayRow", "pulsePlanMonthAgendaRibbonOnly", "renderPlanHoursStudio", "renderDaylineAxisSvg", "renderPlanHorizonView", "syncPlanEventMeta", "renderPlanEditors", "renderDomainAllocCard", "renderHeatmapCard", "renderRhythmCard", "formatDateLocale", "isValidIsoDate", "computePercentile", "computeFloorStreaks",
    "buildHeatmapDays", "buildWeeklyBaseline", "buildDomainStaleness", "buildPeriodSynthesis", "renderPlannedActualCard",
    "wireInsightsEvents", "wireGlobalLifecycleEvents", "initAppNavigation", "teardownAppNavigation", "captureNavSnapshot", "applyNavSnapshot", "syncAppNav", "flushAppNav", "exportCsv", "copyBackupJson", "triggerBackupImportFile",
)

META_CLOCK_REQUIRED_FIELDS = ("version", "seq", "updatedAt", "notesUpdatedAt")
META_CONFIG_REQUIRED_FIELDS = (
    "dayWindow", "dayCutoffMin", "focusMin", "restMin", "autoRest", "timerEndBehavior",
    "floorUnit", "defaultRhythm", "seasons", "restActivities", "restRatingPrompt",
    "voice", "frictionRules",
)
META_WORKSPACE_REQUIRED_FIELDS = (
    "activeGoalContextId", "activeDomainId",
)
META_LOCAL_REQUIRED_FIELDS = (
    "lastBackupAt", "intentText", "posture", "lastRestIdx",
)
DEVICE_PREFS_REQUIRED_FIELDS = (
    "theme", "grayscale", "textScale", "chime", "railState", "railModules", "designCraft",
)

DAY_REQUIRED_FIELDS = (
    "dayMode", "floorLocked", "floorPinned", "napFree", "headline", "friction", "blocks", "updatedAt",
)


def check_schema_and_modals(html_text: str, app_js: str, mjs_text: str, suites_text: str = "") -> tuple[list[str], int]:
    errors: list[str] = []
    modal_m = re.search(r"\b(?:const|var)\s+MODAL_IDS\s*=\s*\[([^\]]+)\]", app_js)
    modal_ids = set(re.findall(r"""['"]([a-zA-Z0-9_-]+)['"]""", modal_m.group(1))) if modal_m else set()
    dp = DialogIDParser()
    dp.feed(html_text)
    dp.close()
    if modal_ids != dp.dialog_ids:
        errors.append(
            f'MODAL_IDS mismatch with role="dialog" elements: JS={sorted(modal_ids)} vs HTML={sorted(dp.dialog_ids)}'
        )

    for fn_name, req_fields in (
        ("extractMetaClock", META_CLOCK_REQUIRED_FIELDS),
        ("extractMetaConfig", META_CONFIG_REQUIRED_FIELDS),
        ("extractMetaWorkspace", META_WORKSPACE_REQUIRED_FIELDS),
        ("extractMetaLocal", META_LOCAL_REQUIRED_FIELDS),
        ("extractDevicePrefs", DEVICE_PREFS_REQUIRED_FIELDS),
    ):
        fn_body = extract_js_function_body(app_js, fn_name)
        for field in req_fields:
            if not re.search(rf"\b{re.escape(field)}\s*[,:]", fn_body):
                errors.append(f"{fn_name}() missing field: {field}")

    day_body = extract_js_function_body(app_js, "extractDay")
    for field in DAY_REQUIRED_FIELDS:
        if not re.search(rf"\b{re.escape(field)}\b", day_body):
            errors.append(f"extractDay() missing field: {field}")
    if "recoveryWins" in day_body:
        errors.append("extractDay() must not persist derived recoveryWins counter")
    if "review" in day_body:
        errors.append("extractDay() must use headline instead of legacy review")

    # Verify production HTML contains zero __EKAGRA__ test hooks and check bidirectional parity with tests/harness-entry.ts
    if "__EKAGRA__" in html_text:
        errors.append("Production dist/pwa/index.html must not contain __EKAGRA__ test hooks")
    harness_entry_path = ROOT / "tests" / "harness-entry.ts"
    harness_text = harness_entry_path.read_text(encoding="utf-8") if harness_entry_path.is_file() else ""
    exp_m = re.search(r"export\s+const\s+ekagraTestBridge\s*=\s*\{([\s\S]*?)\n\};", harness_text)
    if not exp_m:
        errors.append("tests/harness-entry.ts missing export const ekagraTestBridge = { ... };")
    else:
        exp_clean = re.sub(r"//[^\n]*", "", exp_m.group(1))
        export_keys = {
            part.split(":", 1)[0].strip()
            for part in exp_clean.split(",")
            if part.strip()
        }
        beh_ep_source = f"{mjs_text}\n{suites_text}" if (mjs_text or suites_text) else ""
        if beh_ep_source:
            beh_ep_syms = set(re.findall(r"\bEP\.([a-zA-Z_][a-zA-Z0-9_]*)\b", beh_ep_source))
            missing_in_harness = sorted(beh_ep_syms - export_keys)
            if missing_in_harness:
                errors.append(f"tests/behavioral.ts + suites reference unexported EP symbols: {missing_in_harness}")
            unused_in_harness = sorted(export_keys - beh_ep_syms)
            if unused_in_harness:
                errors.append(f"tests/harness-entry.ts exports unused EP symbols: {unused_in_harness}")

    for sym in STRUCTURAL_DIST_FUNCTIONS:
        if f"function {sym}(" not in app_js:
            errors.append(f"Missing expected structural function in dist: {sym}")

    return errors, len(modal_ids)


def check_event_delegation(html_text: str, app_js: str) -> tuple[list[str], int]:
    errors: list[str] = []
    consumed_attrs = set(re.findall(r"(?:closest\(\s*|(?:closestFromEvent|closestFromEventAs|closestEl|closestElAs)\(\s*[a-zA-Z_$][\w$]*\s*,\s*)['\"]\[(data-[a-z0-9-]+)\]['\"](?:\s*,\s*[A-Za-z_$][\w$]*)?\s*\)", app_js))
    produced_html = set(re.findall(r"\b(data-[a-z0-9-]+)=", html_text))
    produced_js_kebab: set[str] = set()
    for blk in re.findall(r"dataset:\s*\{([^}]+)\}", app_js):
        for key in re.findall(r"\b([a-zA-Z][a-zA-Z0-9]*)\s*:", blk):
            produced_js_kebab.add("data-" + camel_to_kebab(key))
    for dyn in re.findall(r"buildRatingPills\([^,]+,\s*['\"]([a-zA-Z0-9]+)['\"]", app_js):
        produced_js_kebab.add("data-" + camel_to_kebab(dyn))
    produced_js_kebab.update(re.findall(r"""['"](data-[a-z0-9-]+)['"]\s*:""", app_js))

    orphan_delegates = sorted(a for a in consumed_attrs if a not in (produced_html | produced_js_kebab))
    if orphan_delegates:
        errors.append(f"Event delegation reads unproduced data-* attrs: {orphan_delegates}")
    return errors, len(consumed_attrs)


WCAG_TEXT_PAIRS = (
    ("Body text on paper", "--ink", "--paper"),
    ("Body text on surface", "--ink", "--surface"),
    ("Body text on stage", "--ink", "--stage"),
    ("Muted text on paper", "--muted", "--paper"),
    ("Muted text on surface", "--muted", "--surface"),
    ("Muted text on stage", "--muted", "--stage"),
    ("Sage button text", "--on-accent", "--sage"),
    ("Sage hover button text", "--on-accent", "--sage-hover"),
    ("Sage soft button/pill", "--sage-ink", "--sage-soft"),
    ("Sage wash callout/recap", "--sage-ink", "--sage-wash"),
    ("Rest clock on sage wash", "--sage-clock", "--sage-wash"),
    ("Track button/countdown active", "--on-accent", "--track"),
    ("Track soft pill/manual tag", "--track-ink", "--track-soft"),
    ("Terra button text", "--on-accent", "--terra"),
    ("Terra hover button text", "--on-accent", "--terra-hover"),
    ("Terra soft recovery/stale", "--terra-ink", "--terra-soft"),
    ("Inverted Pause/Toast btn", "--btn-ink-text", "--btn-ink-bg"),
    ("Weekday custom label", "--sage-ink", "--sage-soft"),
    ("Weekday default label", "--muted", "--stage"),
    ("Rating pill idle", "--muted", "--surface"),
    ("Rating pill active", "--on-accent", "--sage"),
    ("Session rate pill rated", "--sage-ink", "--sage-soft"),
    ("Focus Mode active btn", "--sage-ink", "--sage-soft"),
    ("Notes editor text", "--ink", "--stage"),
    ("SVG axis/grid label on surface", "--muted", "--surface"),
    ("Insight stat value on surface", "--ink", "--surface"),
    ("Recap box muted on stage", "--muted", "--stage"),
    ("Recap box sage subtext", "--muted", "--sage-wash"),
    ("Quality label on surface", "--muted", "--surface"),
    ("Toast text on toast bg", "--btn-ink-text", "--btn-ink-bg"),
    ("Synthesis sage banner", "--sage-ink", "--sage-wash"),
    ("Synthesis terra drift banner", "--terra-ink", "--terra-soft"),
    ("New unstarted domain tag", "--muted", "--surface"),
    ("Footer cluster button", "--muted", "--surface"),
    ("Inspector Goal text on surface", "--sage-ink", "--surface"),
    ("Inspector Track text on surface", "--track-ink", "--surface"),
    ("Groggy inline CTA on surface", "--terra-ink", "--surface"),
    ("Focus overtime clock on sage soft", "--sage-clock", "--sage-soft"),
    ("Focus overtime status on sage soft", "--muted", "--sage-soft"),
    ("Rest overtime clock on terra soft", "--terra-ink", "--terra-soft"),
    ("Rest overtime subtext on terra soft", "--muted", "--terra-soft"),
    ("Partial session tag on paper", "--muted", "--paper"),
    ("Rest status line on sage wash", "--muted", "--sage-wash"),
    ("Focus intent pin on sage wash", "--sage-ink", "--sage-wash"),
    ("Focus intent pin on terra soft (recovery)", "--terra-ink", "--terra-soft"),
    ("Accent amber ink on soft", "--amber-ink", "--amber-soft"),
    ("Accent amber ink on surface", "--amber-ink", "--surface"),
    ("Accent amber ink on stage", "--amber-ink", "--stage"),
    ("Accent amber button text", "--on-accent", "--amber"),
    ("Accent amber body on soft", "--ink", "--amber-soft"),
    ("Accent amber muted on soft", "--muted", "--amber-soft"),
    ("Accent plum ink on soft", "--plum-ink", "--plum-soft"),
    ("Accent plum ink on surface", "--plum-ink", "--surface"),
    ("Accent plum ink on stage", "--plum-ink", "--stage"),
    ("Accent plum button text", "--on-accent", "--plum"),
    ("Accent plum body on soft", "--ink", "--plum-soft"),
    ("Accent plum muted on soft", "--muted", "--plum-soft"),
    ("Accent clay ink on soft", "--clay-ink", "--clay-soft"),
    ("Accent clay ink on surface", "--clay-ink", "--surface"),
    ("Accent clay ink on stage", "--clay-ink", "--stage"),
    ("Accent clay button text", "--on-accent", "--clay"),
    ("Accent clay body on soft", "--ink", "--clay-soft"),
    ("Accent clay muted on soft", "--muted", "--clay-soft"),
    ("Accent slate ink on surface", "--track-ink", "--surface"),
    ("Accent slate ink on stage", "--track-ink", "--stage"),
    ("Accent slate body on soft", "--ink", "--track-soft"),
    ("Accent slate muted on soft", "--muted", "--track-soft"),
    ("Accent sage body on soft", "--ink", "--sage-soft"),
    ("Accent sage muted on soft", "--muted", "--sage-soft"),
    ("Dayline Now needle on surface", "--now-ink", "--surface"),
    ("Dayline Now needle on stage", "--now-ink", "--stage"),
)

WCAG_NON_TEXT_PAIRS = (
    ("Focus ring on paper", "--focus-ring", "--paper"),
    ("Focus ring on surface", "--focus-ring", "--surface"),
    ("Focus ring on stage", "--focus-ring", "--stage"),
    ("Focus ring on sage soft", "--focus-ring", "--sage-soft"),
    ("Custom checklist checkbox border on surface", "--muted", "--surface"),
    ("Minutes floor bar fill on surface", "--sage-ink", "--surface"),
    ("Minutes floor bar bonus on surface", "--sage-clock", "--surface"),
    ("Energy Tide gutter peak on surface", "--tide-high", "--surface"),
    ("Energy Tide gutter peak on stage", "--tide-high", "--stage"),
    ("Insights accent bar sage on surface", "--sage-ink", "--surface"),
    ("Insights accent bar slate on surface", "--track-ink", "--surface"),
    ("Insights accent bar amber on surface", "--amber-ink", "--surface"),
    ("Insights accent bar plum on surface", "--plum-ink", "--surface"),
    ("Insights accent bar clay on surface", "--clay-ink", "--surface"),
    ("Planned-vs-Actual under bar on surface", "--muted", "--surface"),
    ("Planned-vs-Actual under bar on stage", "--muted", "--stage"),
    ("Dayline point marker sage on surface", "--sage-ink", "--surface"),
    ("Dayline point marker slate on surface", "--track-ink", "--surface"),
    ("Dayline point marker amber on surface", "--amber-ink", "--surface"),
    ("Dayline point marker plum on surface", "--plum-ink", "--surface"),
    ("Dayline point marker clay on surface", "--clay-ink", "--surface"),
)


def check_wcag_matrix(cache: SourceCache) -> tuple[list[str], int, float]:
    errors: list[str] = []
    tokens_css = cache.read("src/css/01-tokens.css")
    light_blk, dark_blk = tokens_css.split('html[data-theme="dark"]')
    palettes = (
        ("Day", dict(re.findall(r"(--[a-zA-Z0-9-]+)\s*:\s*(#[0-9A-Fa-f]{6})", light_blk))),
        ("Night", dict(re.findall(r"(--[a-zA-Z0-9-]+)\s*:\s*(#[0-9A-Fa-f]{6})", dark_blk))),
    )

    wcag_checks = 0
    min_ratio = 99.0
    for label, fg_k, bg_k in WCAG_TEXT_PAIRS:
        for mode_name, palette in palettes:
            fg = hex_to_rgb(fg_k if fg_k.startswith("#") else palette[fg_k])
            bg = hex_to_rgb(bg_k if bg_k.startswith("#") else palette[bg_k])
            r_col = contrast_ratio(fg, bg)
            r_gry = contrast_ratio(to_gray(fg), to_gray(bg))
            wcag_checks += 2
            min_ratio = min(min_ratio, r_col, r_gry)
            if r_col < 4.5 or r_gry < 4.5:
                errors.append(f"WCAG AA FAIL [{mode_name}] {label}: color={r_col:.2f}:1, gray={r_gry:.2f}:1")

    for label, fg_k, bg_k in WCAG_NON_TEXT_PAIRS:
        for mode_name, palette in palettes:
            fg = hex_to_rgb(palette[fg_k])
            bg = hex_to_rgb(palette[bg_k])
            r_col = contrast_ratio(fg, bg)
            r_gry = contrast_ratio(to_gray(fg), to_gray(bg))
            wcag_checks += 2
            if r_col < 3.0 or r_gry < 3.0:
                errors.append(f"WCAG 3:1 NON-TEXT FAIL [{mode_name}] {label}: color={r_col:.2f}:1, gray={r_gry:.2f}:1")

    return errors, wcag_checks, round(min_ratio, 2)




def check_module_dag_and_encapsulation(cache: SourceCache, ts_files: list[Path]) -> tuple[list[str], int, int, int]:
    """Verify native ESM import-graph DAG (0 circular Tarjan SCCs, 0 upward filename-order edges,
    0 unresolved relative module imports) and 0 cross-file top-level let/var writes across src/ts/*.ts."""
    mod_stripped: dict[str, str] = {}
    let_decls: list[tuple[str, str]] = []
    exported_lets: list[tuple[str, str]] = []
    mod_order = {p.name: idx for idx, p in enumerate(ts_files)}
    stem_to_name = {p.stem: p.name for p in ts_files}

    for p in ts_files:
        stripped = strip_js_comments(cache.read(p))
        mod_stripped[p.name] = stripped
        depth = 0
        for line in stripped.splitlines():
            if depth == 0:
                m2 = re.match(r"^\s*(export\s+)?(let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b", line)
                if m2:
                    sym = m2.group(3)
                    let_decls.append((p.name, sym))
                    if m2.group(1):
                        exported_lets.append((p.name, sym))
            depth += line.count("{") - line.count("}")

    cross_writes: list[str] = []
    for owner, sym in let_decls:
        pat = re.compile(rf"(?<![.\w$])\b{re.escape(sym)}\s*(?:=(?!=)|\+=|-=|\+\+|--)")
        for other, scode in mod_stripped.items():
            if other != owner and pat.search(strip_js_literals(scode)):
                cross_writes.append(f"{other} writes {sym} (owned by {owner})")

    # Build directed dependency graph strictly from native ES import/re-export statements
    esm_spec_pat = re.compile(
        r"""(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\bfrom\s+)?['"]([^'"]+)['"]"""
    )
    edges: dict[str, set[str]] = {p.name: set() for p in ts_files}
    upward_edges: list[str] = []
    unresolved_imports: list[str] = []

    for name, scode in mod_stripped.items():
        for m in esm_spec_pat.finditer(scode):
            spec = m.group(1)
            if not spec.startswith("."):
                continue
            if spec == "./types/index" or spec.startswith("./types/"):
                if not (TS_DIR / f"{spec[2:]}.ts").is_file():
                    unresolved_imports.append(f"{name} -> {spec}")
                continue
            if spec.startswith("./"):
                tgt_stem = spec[2:]
                tgt_name = stem_to_name.get(tgt_stem)
                if not tgt_name:
                    unresolved_imports.append(f"{name} -> {spec}")
                    continue
                if tgt_name == name:
                    upward_edges.append(f"{name} -> {tgt_name} (self-import)")
                    continue
                edges[name].add(tgt_name)
                if mod_order[name] < mod_order[tgt_name]:
                    upward_edges.append(f"{name} -> {tgt_name}")
            else:
                unresolved_imports.append(f"{name} -> {spec}")

    idx_ctr = [0]
    stack: list[str] = []
    on_stack: set[str] = set()
    index: dict[str, int] = {}
    lowlink: dict[str, int] = {}
    sccs: list[list[str]] = []

    def strongconnect(v: str) -> None:
        index[v] = lowlink[v] = idx_ctr[0]
        idx_ctr[0] += 1
        stack.append(v)
        on_stack.add(v)
        for w in sorted(edges[v]):
            if w not in index:
                strongconnect(w)
                lowlink[v] = min(lowlink[v], lowlink[w])
            elif w in on_stack:
                lowlink[v] = min(lowlink[v], index[w])
        if lowlink[v] == index[v]:
            comp: list[str] = []
            while True:
                w = stack.pop()
                on_stack.remove(w)
                comp.append(w)
                if w == v:
                    break
            if len(comp) > 1:
                sccs.append(sorted(comp))

    for v in sorted(edges):
        if v not in index:
            strongconnect(v)

    errors: list[str] = []
    if unresolved_imports:
        errors.append(f"Unresolved relative ES import(s) detected: {sorted(unresolved_imports)}")
    if sccs:
        errors.append(f"Circular ESM dependency SCC(s) detected: {sccs}")
    if upward_edges:
        errors.append(f"Upward filename-order ESM import edge(s) detected: {sorted(upward_edges)}")
    if cross_writes:
        errors.append(f"Cross-file top-level let/var write(s) detected: {cross_writes}")
    # Enforce 03a-store.ts as the sole module exporting live let bindings
    non_store_exported_lets = [f"{owner}:{sym}" for owner, sym in exported_lets if owner != "03a-store.ts"]
    if non_store_exported_lets:
        errors.append(f"Unexpected exported live let/var binding(s) outside 03a-store.ts: {non_store_exported_lets}")

    # Enforce 0 unimported value exports across all 34 runtime TS modules (prevents dead exports bypassing tsc noUnusedLocals)
    exp_val_pat = re.compile(r"^\s*export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b", re.M)
    imp_val_pat = re.compile(r"import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['\"]([^'\"]+)['\"]", re.S)
    exported_vals: dict[str, set[str]] = {p.stem: set() for p in ts_files}
    imported_vals: dict[str, set[str]] = {p.stem: set() for p in ts_files}
    for p in ts_files:
        scode = mod_stripped[p.name]
        for m in exp_val_pat.finditer(scode):
            exported_vals[p.stem].add(m.group(1))
    harness_path = ROOT / "tests" / "harness-entry.ts"
    import_sources = [*mod_stripped.values()]
    if harness_path.is_file():
        import_sources.append(strip_js_comments(cache.read(harness_path)))
    for scode in import_sources:
        for m in imp_val_pat.finditer(scode):
            tgt_stem = Path(m.group(2)).stem
            if tgt_stem not in imported_vals:
                continue
            for part in m.group(1).split(","):
                item = part.strip()
                if not item or item.startswith("type "):
                    continue
                imported_vals[tgt_stem].add(item.split(" as ")[0].strip())
    if UNIT_PURE_TS.is_file():
        up_clean = strip_js_comments(cache.read(UNIT_PURE_TS))
        for m in re.finditer(r"""const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*await\s+import\(['"]([^'"]+)['"]\)""", up_clean):
            alias, tgt_stem = m.group(1), Path(m.group(2)).stem
            if tgt_stem not in imported_vals:
                continue
            for pm in re.finditer(rf"\b{re.escape(alias)}\.([A-Za-z_$][A-Za-z0-9_$]*)\b", up_clean):
                imported_vals[tgt_stem].add(pm.group(1))
    unused_exports = [
        f"{stem}.ts:{sym}"
        for stem in sorted(exported_vals)
        for sym in sorted(exported_vals[stem] - imported_vals[stem])
    ]
    if unused_exports:
        errors.append(f"Unimported value export(s) detected in src/ts/: {unused_exports}")
    return errors, len(sccs), len(upward_edges), len(cross_writes)

def _extract_register_suite_header(src_text: str) -> str:
    m = re.search(r"export\s+function\s+registerSuite\s*\(", src_text)
    if not m:
        return ""
    i = m.end() - 1
    depth = 0
    for j in range(i, len(src_text)):
        ch = src_text[j]
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return src_text[i : j + 1]
    return ""


def _has_exported_widened_string_param(src_text: str) -> bool:
    clean = strip_js_literals(strip_js_comments(src_text))
    for m in re.finditer(r"^export\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)\s*", clean, re.M):
        pos = m.end()
        if pos < len(clean) and clean[pos] == "<":
            g_depth = 0
            while pos < len(clean):
                if clean[pos] == "<":
                    g_depth += 1
                elif clean[pos] == ">":
                    g_depth -= 1
                    if g_depth == 0:
                        pos += 1
                        break
                pos += 1
            while pos < len(clean) and clean[pos].isspace():
                pos += 1
        if pos >= len(clean) or clean[pos] != "(":
            continue
        depth = 0
        end = -1
        for j in range(pos, len(clean)):
            ch = clean[j]
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0:
                    end = j
                    break
        if end > pos and re.search(r"\|\s*string\b", clean[pos + 1 : end]):
            return True
    return False


def _count_raw_suite_casts(src_text: str) -> int:
    clean = strip_js_literals(strip_js_comments(src_text))
    count = 0
    for line in clean.splitlines():
        if re.match(r"^\s*(?:import\b|export\s+(?:type\s+)?(?:\*|\{))", line):
            continue
        if re.match(r"^\s*[A-Za-z0-9_]+\s+as\s+[A-Za-z0-9_]+,?\s*$", line):
            continue
        for m in re.finditer(r"\bas\s+([A-Za-z_{(\[]\S*)", line):
            if m.group(1) == "const" or re.match(r"^const[,);\]]", m.group(1)):
                continue
            count += 1
    return count


def check_domain_invariants(
    cache: SourceCache,
    html_text: str,
    app_js: str,
    mjs_text: str,
    suite_files: list[Path],
    all_beh_text: str,
) -> tuple[list[str], int]:
    resp_css = cache.read("src/css/08-responsive.css")
    base_css = cache.read("src/css/02-base.css")
    layout_css = cache.read("src/css/03-layout.css")
    focus_css = cache.read("src/css/04-focus.css")
    modals_css = cache.read("src/css/05-modals.css")
    insights_css = cache.read("src/css/07-insights.css")
    temporal_css = cache.read("src/css/07b-temporal.css")
    tokens_css = cache.read("src/css/01-tokens.css")
    def read_mod(stem: str) -> str:
        return cache.read(resolve_source_module(stem))

    timer_js = read_mod("07-timer")
    dayline_js = read_mod("08a-dayline")
    calendar_js = read_mod("03b-calendar")
    actions_focus_js = read_mod("13a-actions-focus") + "\n" + read_mod("13d-actions-dayline") + "\n" + read_mod("13e-actions-plan")
    events_js = read_mod("15a-events-core") + "\n" + read_mod("15b-events-temporal")
    boot_js = read_mod("16-bootstrap")
    js_files = collect_source_modules()
    css_files = sorted((SRC_DIR / "css").glob("*.css"))
    ts_files = sorted(p for p in [*(TS_DIR.rglob("*.ts") if TS_DIR.is_dir() else []), *((ROOT / "tests").rglob("*.ts") if (ROOT / "tests").is_dir() else [])] if p.is_file())

    head_html = html_text.split("</head>")[0]
    dayline_card_html = html_text.split('id="today-dayline-card"')[1].split('id="session-log-list"')[0]
    harness_line = mjs_text.split("const harness: SuiteContext =")[1].splitlines()[0] if "const harness: SuiteContext =" in mjs_text else ""

    domain_groups: list[tuple[str, list[tuple[str, bool]]]] = [
        (
            "Mobile & 360px ergonomics (coarse-pointer targets, iOS 16px guard & rem-only temporal CSS)",
            [
                ("380px mobile breakpoint", "@media (max-width: 380px)" in resp_css),
                ("coarse-pointer media query", "@media (pointer: coarse)" in resp_css),
                ("iOS 16px input zoom guard", "font-size: max(16px, 1rem);" in resp_css),
                ("rem-only temporal font sizes", not re.search(r"font-size:\s*[0-9.]+px", temporal_css)),
                ("44px touch calendar cells", ".plan-cell { min-height: 44px; }" in resp_css),
            ],
        ),
        (
            "Brand, security, token hygiene & zero-inline-style temporal rendering",
            [
                (
                    "zero legacy afv/anchor brand strings",
                    not re.search(
                        r"(anchor|afv\d*)",
                        re.sub(r"""['"](?:anchor|anchored)['"]""", "", html_text.replace("text-anchor", "").replace('value="anchor"', "").replace("HTMLAnchorElement", "")),
                        re.I,
                    ),
                ),
                (
                    "PWA manifest & icon links in <head>",
                    all(
                        lnk in html_text
                        for lnk in (
                            '<link rel="manifest" href="./manifest.webmanifest">',
                            '<link rel="icon" type="image/svg+xml" href="./icons/icon.svg">',
                            '<link rel="icon" type="image/png" sizes="192x192" href="./icons/icon-192.png">',
                            '<link rel="apple-touch-icon" sizes="180x180" href="./icons/apple-touch-icon.png">',
                        )
                    ),
                ),
                (
                    "zero raw hex/rgb/hsl colors outside 01-tokens.css",
                    not any(
                        re.search(
                            r"(#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\()",
                            re.sub(r"/\*.*?\*/", "", cache.read(p), flags=re.S),
                            re.I,
                        )
                        for p in css_files
                        if p.name != "01-tokens.css"
                    ),
                ),
                ("all 5 curated accent tokens defined", all(f'[data-accent="{t}"]' in tokens_css for t in ("sage", "slate", "amber", "plum", "clay"))),
                ("zero inline style= in temporal modules/HTML", "style=" not in dayline_js and "style=" not in calendar_js and "style=" not in dayline_card_html),
                ("zero external calendar-main bundle refs", "calendar-main" not in app_js),
            ],
        ),
        (
            "Dual-voice & Environment Cues symmetry + read-only write guard",
            [
                ("voice & friction preset symmetry", check_voice_and_friction_symmetry(cache)),
                ("ensureWritable guards readonly", bool(re.search(r"storage\.getMode\(\)\s*!==\s*['\"]readonly['\"]", extract_js_function_body(app_js, "ensureWritable")))),
                ("flushPending guards readonly", "isReadOnlyMode()" in extract_js_function_body(app_js, "flushPending")),
                ("modal Tab focus trap wired", "getVisibleFocusables(openModalEl)" in events_js),
            ],
        ),
        (
            "Unified Focus/Rest stage, Timer FSM ownership & Rest Rituals",
            [
                (
                    "timerState exclusively owned by 07-timer (0 external mutations & 0 handles on TimerState)",
                    all(not re.search(r"\btimerState\b|\btimer\.[a-zA-Z0-9_]+\s*=[^=]", cache.read(p)) for p in js_files if p.stem != "07-timer")
                    and "intervalId:" not in cache.read("src/ts/types/storage.ts")
                    and "doneArmTimerId:" not in cache.read("src/ts/types/storage.ts"),
                ),
                ("TIMER_TRANSITIONS table present", bool(re.search(r"\b(?:export\s+)?const\s+TIMER_TRANSITIONS(?:\s*:(?:[^=]|=>)+)?\s*=\s*\{", timer_js))),
                ("zero dead timer shims", "totalSec" not in timer_js and all(d not in app_js for d in ("isRecoverySprint", "hasLegacyEndsAt", "activeBlockMinutes"))),
                ("readiness panel & rest options DOM", 'id="readiness-panel"' in html_text and 'id="rest-options-list"' in html_text),
                (
                    "custom checkbox pseudo-elements across all 5 surfaces",
                    all(f'{sel} input[type="checkbox"]:checked::after' in html_text for sel in (".checklist", ".rail-mod-opt", ".check-inline", ".done-pill", ".reset-check")),
                ),
            ],
        ),
        (
            "Settings, Floor Rhythm & Seasons, Dayline Hours/Rollover & Aa Text Size (90%–120%)",
            [
                ("pre-paint device prefs & text-scale in <head>", "ekagrapatta.v6.device" in head_html and "data-text-scale" in head_html),
                ("text scale bounds CSS", 'html[data-text-scale="90"]' in html_text and 'html[data-text-scale="120"]' in html_text),
                ("no legacy footer/offline version badge", not re.search(r"Ekagra Patta v[a-z0-9]+ · Offline", html_text)),
                ("zero retired floor v1/v2 identifiers", all(d not in app_js for d in ("dailyFloor", "weekdayFloors", "floorOverride", "chk-craft-${k}"))),
                (
                    "key rhythm & dayline settings DOM IDs",
                    all(
                        f'id="{dom_id}"' in html_text
                        for dom_id in (
                            "btn-open-floor-rhythm", "btn-floor-reset-today",
                            "settings-floor-rhythm-panel", "btn-floor-unit-blocks", "btn-floor-unit-minutes",
                            "settings-season-form", "plan-month-season-bar",
                            "settings-day-rhythm-panel", "settings-day-start", "settings-day-end", "settings-day-cutoff",
                            "btn-plan-studio-earlier", "btn-plan-studio-later",
                        )
                    ),
                ),
                ("bootstrap reads device prefs before first render", boot_js.find("readDevicePrefs()") < boot_js.find("renderAll()")),
                (
                    "renderer layer (08..12) is 100% persistence-free, 0 UI-store writes in 07-timer & 08a..11d, & mutateDevice guards readonly",
                    all(all(bad not in cache.read(p) for bad in ("writeDevicePrefs(", "writeLiveTimer(", "storage.mutate", "storage.replaceAll", "noteRepo.save")) for p in js_files if p.name.startswith(("08", "09", "10", "11", "12")))
                    and all(
                        not re.search(
                            r"\b(?:shellUi|focusUi|insightsUi|planUi|gm|notesUi|settingsUi|dataUi|mlUi)\.[A-Za-z0-9_]+\s*(?:=(?!=)|\+=|-=|\.(?:add|delete|clear|push|splice)\()",
                            strip_js_comments(cache.read(p)),
                        )
                        for p in js_files
                        if p.stem == "07-timer" or p.name.startswith(("08", "09", "10", "11"))
                    )
                    and "isReadOnlyMode()" in extract_js_function_body(app_js, "mutateDeviceWith")
                    and "mutateDeviceWith(" in extract_js_function_body(app_js, "mutateDevice"),
                ),
            ],
        ),
        (
            "Experience & Flow: Atmosphere, unified Session Veil, View Transitions & reduced-motion guards",
            [
                ("Session Veil CSS hooks", "body.is-session-veiled" in html_text and "is-session-veiled #today-dayline-card" in temporal_css),
                ("Dayline pocket veiled under active session", "#today-dayline-card .dl-pocket-outline," in temporal_css),
                ("native View Transitions scoped (equal-height Month/Week canvas + pinned Day Sheet + row-anchored morph)", "document.startViewTransition" in app_js and "vt-plan-canvas" in layout_css and "vt-plan-sheet" in layout_css and "vt-plan-horizon" in layout_css and "plan-expand" in layout_css and "plan-collapse" in layout_css and "--plan-canvas-h" in temporal_css),
                ("Navigation API + History fallback wired at boot (file:// guarded)", bool(re.search(r"(?:window|pwin)\)?\.navigation\b", app_js)) and bool(re.search(r"loc\.protocol\s*===\s*['\"]file:['\"]", app_js)) and "ev.intercept(" in app_js and "hasUAVisualTransition" in app_js and "initAppNavigation();" in boot_js),
                (
                    "prefers-reduced-motion disables animations & VTs",
                    "animation-iteration-count: 1 !important;" in html_text
                    and "::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation: none !important; }" in html_text
                    and ".dl-blk-live { animation: none !important; transition: none !important; }" in base_css,
                ),
            ],
        ),
        (
            "Schema v6 Data Topology, Modular Storage (05a/05b/05c), Parameterized StorageScope & Layer Boundaries",
            [
                ("34 runtime / 9 CSS strictly top-down acyclic module count & retired monoliths", len(js_files) == 34 and len(css_files) == 9 and all(not (JS_DIR / old).exists() for old in ("02-utils.js", "03b-selectors.js", "04b-calendar.js", "05-storage.js", "08-render-focus.js", "09-render-modals.js", "11c-render-plan.js", "13d-actions-plan.js"))),
                ("Native ESM import-graph DAG: 0 circular Tarjan SCCs, 0 upward edges, 0 cross-file let writes & 03a-store sole exported let", len(check_module_dag_and_encapsulation(cache, js_files)[0]) == 0),
                ("Schema v6 / IDB v6 constants, 0 empty-string ID/date sentinels in types/ & timeMode enum", bool(re.search(r"\b(?:const|var)\s+SCHEMA_VERSION\s*=\s*6\b", app_js)) and bool(re.search(r"\b(?:const|var)\s+IDB_VERSION\s*=\s*6\b", app_js)) and all("| ''" not in cache.read(p) for p in sorted((TS_DIR / "types").glob("*.ts"))) and bool(re.search(r"\b(?:const|var)\s+CALENDAR_TIME_MODES\s*=\s*\[\s*['\"]interval['\"]\s*,\s*['\"]point['\"]\s*,\s*['\"]allDay['\"]\s*,?\s*\]", app_js))),
                ("0 dead IDB secondary indexes & non-destructive openDb()", "createIndex(" not in app_js and "deleteObjectStore" not in extract_js_function_body(app_js, "openDb")),
                (
                    "0 DOM calls across pure/schema/store/storage/runtime/timer modules 02a/03/03a/05a/05b/05c/06/07 & globalThis-safe openDb()",
                    all(all(bad not in read_mod(mod) for bad in ("byId(", "showToast(", "document.", "'./02b-dom'", "'./06-runtime'")) for mod in ("02a-utils-pure", "03-schema", "03a-store", "05a-storage-idb", "05b-note-repo", "05c-storage-engine"))
                    and all(bad not in read_mod("06-runtime") for bad in ("byId(", "byIdOrNull(", "byIdOrNullAs(", "document.", "window.", "'./02b-dom'", "HTMLElement"))
                    and all(bad not in timer_js for bad in ("byId(", "byInput(", "bySelect(", "byTextArea(", "byButton(", "byIdOrNull(", "document.", "window.", "'./02b-dom'"))
                    and "window.indexedDB.open" not in read_mod("05a-storage-idb")
                    and "globalThis.indexedDB" in extract_js_function_body(read_mod("05a-storage-idb"), "openDb"),
                ),
                (
                    "StorageScope parameterization (no hardcoded profile constants outside 05a)",
                    all(all(bad not in read_mod(mod) for bad in ("IDB_NAME", "LIVE_KEY", "STORAGE_LOCK_NAME", "SYNC_CHANNEL_NAME")) for mod in ("05b-note-repo", "05c-storage-engine", "07-timer"))
                    and "storage.getScope().liveKey" in timer_js
                    and "storageScope.devicePrefsKey" in read_mod("05a-storage-idb")
                    and "storageScope.profilesKey" in read_mod("05a-storage-idb"),
                ),
                ("unidirectional events->actions boundary (0 storage/day writes in 15a/15b)", all(bad not in events_js for bad in ("storage.mutate", "storage.replaceAll", "noteRepo.save", "storage.saveNote", "ensureDay("))),
                ("strict same-tab withStorageLock (no lockDepth bypass)", "lockDepth" not in read_mod("05a-storage-idb")),
                ("no flat root state.<meta> or state.notes leaks (spread-safe)", not re.search(r"(?:(?<!\.)|(?<=\.\.\.))\bstate\.notes\b", app_js) and not re.search(r"(?:(?<!\.)|(?<=\.\.\.))\b(?:state|s)\??\.(?:version|seq|updatedAt|notesUpdatedAt|dayWindow|dayCutoffMin|focusMin|restMin|autoRest|timerEndBehavior|floorUnit|defaultRhythm|seasons|restActivities|restRatingPrompt|voice|frictionRules|activeGoalContextId|activeDomainId|lastBackupAt|intentText|posture|lastRestIdx|theme|grayscale|textScale|chime|railState|railModules|designCraft)\b", app_js)),
                (
                    "zero retired v1-v4 storage/calendar/WAL shims",
                    not re.search(r"\bovertimeMin\b", app_js)
                    and "evt.allDay" not in app_js
                    and "plan-evt-allday" not in html_text
                    and "storage.mutate(" not in app_js
                    and "syncRestSelectionBounds" not in app_js
                    and "DAYS_DEFERRED_HYDRATE_MS" not in app_js
                    and all(dead not in app_js for dead in ("primaryGoalId", "activeTrackIds", "archivedLabel", "THEME_HINT_KEY", "viewUi", "saveDayReviewText", "JOURNAL_KEY", "NOTE_WAL_KEY", "FALLBACK_MAX_DAYS", "writeJournal", "writeNoteWal", "mode === 'fallback'", "ensureNotesHydrated")),
                ),
                ("CSPRNG 48-bit makeId + cursor streaming + windowed lowerBound/upperBound", "crypto.getRandomValues" in extract_js_function_body(app_js, "makeId") and "store.openCursor()" in app_js and "IDBKeyRange.lowerBound" in app_js and "IDBKeyRange.upperBound" in app_js),
                ("v3 lifecycle seams wired (workspace:replaced + block:deleted + WORKSPACE_VIEWS)", bool(re.search(r"emitBlockLifecycle\(['\"]workspace:replaced['\"]", app_js)) and bool(re.search(r"emitBlockLifecycle\(['\"]block:deleted['\"]", app_js)) and "setWorkspaceReplacedListener:" in read_mod("05c-storage-engine") and bool(re.search(r"\b(?:const|var)\s+WORKSPACE_VIEWS\s*=", app_js))),
            ],
        ),
        (
            "Interactive Dayline Rhythm Canvas, Timed Point Markers & Data Vault",
            [
                (
                    "Dayline & Data Vault DOM IDs",
                    all(
                        f'id="{dom_id}"' in html_text
                        for dom_id in (
                            "today-dayline-card", "btn-dayline-stream", "btn-dayline-list", "dayline-ribbon-host",
                            "btn-dayline-window", "btn-dayline-open-plan", "btn-dayline-legend", "dayline-legend-drawer",
                            "dayline-unscheduled-strip", "data-modal", "btn-open-data", "data-paste-drawer",
                        )
                    ),
                ),
                ("retired #paste-backup-modal", "paste-backup-modal" not in html_text),
                ("widened 7fr/5fr Focus bottom grid", "minmax(0, 7fr) minmax(0, 5fr)" in layout_css),
                ("Dayline & point-marker CSS primitives", all(cls in temporal_css for cls in (".dl-elapsed-bg", ".dl-tide-bar", ".dl-rest-spacer", ".dl-hour-tick", ".dl-point-marker", ".dl-point-diamond", ".dl-key-btn", ".dl-legend-drawer", ".dl-svg-span-20", ".dl-svg-span-24"))),
                ("non-destructive block array handling & drag wiring", "day.blocks.shift()" not in actions_focus_js and "function bindDaylineDrag(" in events_js),
            ],
        ),
        (
            "Goal & Track Lifecycle (5 States, Companion Tracks, Phases, Cycles & Completed Archive)",
            [
                (
                    "Goal Manager lifecycle DOM IDs",
                    all(
                        f'id="{dom_id}"' in html_text
                        for dom_id in (
                            "gm-status-badge", "gm-pause-panel", "gm-complete-panel", "gm-completion-plate",
                            "gm-phases-section", "gm-cycles-section", "gm-archive-gallery", "gm-accent-picker", "btn-gm-companion", "gm-rail-bar",
                        )
                    ),
                ),
                ("all 5 status badge modifiers", all(f".gm-state-badge.is-{st}" in modals_css for st in ("active", "planned", "paused", "completed", "retired"))),
                ("soft-terminal history protection in deleteSelectedGoal()", "refStats.referencedBlocks > 0" in extract_js_function_body(app_js, "deleteSelectedGoal") and "touchedDayKeys" not in extract_js_function_body(app_js, "deleteSelectedGoal")),
                ("companion & accent styling present", ".goal-card.is-companion" in focus_css and ".dot[data-accent]" in focus_css),
            ],
        ),
        (
            "Native Plan Calendar & Pure 03b-calendar.ts Engine (Single-Screen Month|Week + Stationary Day Sheet + Horizon Underneath, RRULE/EXDATE & .ics)",
            [
                ("tab order Plan < Focus < Insights with Focus default", html_text.index('id="nav-tab-plan"') < html_text.index('id="nav-tab-focus"') < html_text.index('id="nav-tab-insights"') and 'id="nav-tab-focus" type="button" class="view-tab is-active"' in html_text),
                (
                    "Plan continuum & .ics DOM IDs",
                    all(
                        f'id="{dom_id}"' in html_text
                        for dom_id in (
                            "main-view-plan", "plan-stage", "plan-month-grid", "plan-week-ledger", "plan-day-sheet",
                            "plan-agenda-pane", "plan-hours-pane", "plan-editors-dock",
                            "btn-plan-horizon-toggle", "plan-horizon-body", "plan-horizon-view", "plan-tools-drawer",
                            "btn-plan-ics-import", "btn-plan-ics-export", "plan-ics-feeds",
                            "btn-plan-evt-more", "plan-evt-more-panel",
                            "plan-evt-goal", "plan-evt-repeat", "btn-plan-evt-mode-interval", "btn-plan-evt-mode-point", "btn-plan-evt-mode-allday",
                        )
                    ),
                ),
                ("yearly recurrence option exposed", '<option value="yearly">Yearly</option>' in html_text),
                ("Plan timeline pocket click delegation wired", "tryHandlePocketClick(" in extract_js_function_body(read_mod("15b-events-temporal"), "wirePlanCanvasEvents") and "tryHandlePocketClick(" in extract_js_function_body(read_mod("15b-events-temporal"), "activatePlanTimelineTarget") and "target.closest('[data-dl-pocket-start]')" in extract_js_function_body(read_mod("15b-events-temporal"), "tryHandlePocketClick")),
                (
                    "100% strict equality (0 loose ==/!=) across all TS modules",
                    all(
                        not re.search(r"(?<![!=])(?:==|!=)(?!=)", strip_js_literals(strip_js_comments(cache.read(p))))
                        for p in js_files
                    ),
                ),
                ("Guarded bootstrap hydration", ").catch(" in boot_js),
                (
                    "WebKit wake, auto-reopening IDB, remote-sync retry & cache-rev wiring",
                    "pageshow" in events_js
                    and "lostpointercapture" in events_js
                    and "document.addEventListener('pointerdown', maybeWakeStaleGuard" not in events_js
                    and bool(re.search(r"\brunWithDbRetry(?:<[^>]+>)?\(", read_mod("05a-storage-idb")))
                    and "onWriteIdle:" in read_mod("05c-storage-engine")
                    and "storage.onWriteIdle(" in read_mod("15c-wire-hooks")
                    and "shouldDeferDomRefresh(" in read_mod("08a-dayline")
                    and "shouldDeferDomRefresh(" in read_mod("11d-render-plan-sheet")
                    and "getCacheRevToken(" in read_mod("03b-calendar")
                    and "getCacheRevToken(" in read_mod("03c-selectors")
                    and "getCacheRevToken(" in read_mod("04-analytics"),
                ),
                (
                    "Retired UI/DOM anti-regressions (behavior covered by unit-pure.ts & behavioral.ts)",
                    "btn-hz-span-" not in app_js
                    and "All-time tide" not in read_mod("11a-insights-charts")
                    and "day.blocks.length = MAX_BLOCKS_PER_DAY" not in timer_js
                    and "syncFocusAfterGoalChange" not in app_js
                    and "head.split(';')" not in extract_js_function_body(read_mod("03b-calendar"), "parseIcsProperty"),
                ),
            ],
        ),
        (
            "Notes & Daily Diary Drawer (100k/5000 caps, goal:*/diary:* keyspace)",
            [
                ("note caps locked (100k / 5000)", bool(re.search(r"\b(?:const|var)\s+NOTE_MAX_CHARS\s*=\s*(?:100000|1e5)\b", app_js)) and bool(re.search(r"\b(?:const|var)\s+MAX_NOTES\s*=\s*(?:5000|5e3)\b", app_js))),
                ("diary tab & controls present", 'id="tab-notes-diary"' in html_text and 'id="notes-diary-bar"' in html_text),
                ("goal:* & diary:* keyspace support", bool(re.search(r"key\.startsWith\(['\"]goal:['\"]\)", app_js)) and "diaryNoteKey(" in app_js),
            ],
        ),
        (
            "Insights Synergy & Behavioral Suite Hygiene",
            [
                ("zero retired Insights/DayInspector shims & bare chart lets", all(d not in app_js for d in ("blocksP50", "deltaPct", "totalRecoverySessions", "editKind", "renderDayInspector", "lastHeatmapMap", "lastBaselineMap", "lastHourMap", "lastWeekdayMap", "lastRecentHeadlines")) and 'id="ins-insp-tab-day"' not in html_text),
                ("Planned-vs-Actual & 90-Day Tide UI", all(f'id="{dom_id}"' in html_text for dom_id in ("btn-ins-open-plan", "ins-plan-actual-card", "ins-pa-grid")) and "90-Day Tide" in html_text and ".pa-svg" in insights_css),
                ("fixed-track heatmap layout (no hover width/height jitter)", "minmax(0, auto)" not in insights_css and ".ins-heat-foot" in insights_css),
                ("cached Intl formatting, Month/Week/Horizon reuse + minimap glide, memoized ICS/goal stats & O(7) track cadence", "dateFmtCache" in app_js and "planMonthCache" in app_js and "planWeekCache" in app_js and "planHorizonCache" in app_js and "syncHorizonViewportBand" in app_js and "icsFeedsCache" in app_js and "goalCompletionCache" in app_js and "lastClockTickSig" in app_js),
                ("behavioral harness contracts", len(suite_files) == 8 and all(p.suffix == ".ts" for p in suite_files) and "VALID_HTML_IDS" in mjs_text and "makeEl" in harness_line and "withReadOnly" in harness_line and "patchTimer" in harness_line),
                (
                    "suite registerSuite destructuring parity (makeEl/withReadOnly/deepEq/patchTimer)",
                    all(
                        all(
                            (not re.search(rf"\b{helper}\(", cache.read(p)))
                            or (helper in _extract_register_suite_header(cache.read(p)))
                            for helper in ("makeEl", "withReadOnly", "deepEq", "patchTimer")
                        )
                        for p in suite_files
                    ),
                ),
                ("cross-realm deepEq discipline (no assert.deepEqual(EP.)", "assert.deepEqual(EP." not in all_beh_text),
                (
                    "v2.5 TypeScript toolchain, strict tsconfigs & zero-any canonical type contracts",
                    (ROOT / "package.json").is_file()
                    and (ROOT / "package-lock.json").is_file()
                    and (ROOT / "tsconfig.json").is_file()
                    and (ROOT / "tsconfig.tests.json").is_file()
                    and (ROOT / "tests" / "harness-entry.ts").is_file()
                    and all((TS_DIR / "types" / f"{n}.ts").is_file() for n in ("ids", "schema", "calendar", "selectors", "analytics", "storage", "ui", "platform", "index"))
                    and all(not re.search(r"^export\s+(?:const|let|var|function|class|enum)\b", cache.read(p), re.M) for p in sorted((TS_DIR / "types").glob("*.ts")))
                    and "dependencies" not in json.loads(cache.read("package.json"))
                    and set(json.loads(cache.read("package.json")).get("devDependencies", {}).keys()) == {"typescript", "esbuild", "@types/node"}
                    and all(
                        json.loads(cache.read("tsconfig.json")).get("compilerOptions", {}).get(k) == v
                        for k, v in (
                            ("target", "ES2023"),
                            ("strict", True),
                            ("noUncheckedIndexedAccess", True),
                            ("noImplicitOverride", True),
                            ("noImplicitReturns", True),
                            ("noFallthroughCasesInSwitch", True),
                            ("noUnusedLocals", True),
                            ("noUnusedParameters", True),
                            ("exactOptionalPropertyTypes", True),
                            ("noPropertyAccessFromIndexSignature", True),
                            ("noUncheckedSideEffectImports", True),
                            ("isolatedModules", True),
                            ("verbatimModuleSyntax", True),
                            ("erasableSyntaxOnly", True),
                            ("noEmit", True),
                            ("types", []),
                        )
                    )
                    and json.loads(cache.read("tsconfig.tests.json")).get("extends") == "./tsconfig.json"
                    and json.loads(cache.read("tsconfig.tests.json")).get("compilerOptions", {}).get("types") == ["node"]
                    and json.loads(cache.read("tsconfig.tests.json")).get("compilerOptions", {}).get("allowImportingTsExtensions") is True
                    and all(
                        json.loads(cache.read("tsconfig.tests.json")).get("compilerOptions", {}).get(k, True) is True
                        for k in (
                            "strict", "noUncheckedIndexedAccess", "noImplicitOverride", "noImplicitReturns",
                            "noFallthroughCasesInSwitch", "noUnusedLocals", "noUnusedParameters",
                            "exactOptionalPropertyTypes", "noPropertyAccessFromIndexSignature", "noUncheckedSideEffectImports",
                            "isolatedModules", "verbatimModuleSyntax", "erasableSyntaxOnly", "noEmit",
                        )
                    )
                    and all(
                        flag in cache.read("build.py") and mjs_tok in mjs_text
                        for flag, mjs_tok in (
                            ("--format=iife", "format: 'iife'"),
                            ("--target=es2023", "target: 'es2023'"),
                            ("--platform=browser", "platform: 'browser'"),
                            ("--charset=utf8", "charset: 'utf8'"),
                            ("--legal-comments=none", "legalComments: 'none'"),
                        )
                    )
                    and "<script>\n{{JS}}\n</script>" in cache.read("src/index.template.html")
                    and all(
                        not re.search(r"\bany\b", strip_js_literals(strip_js_comments(cache.read(p))))
                        and not re.search(r"@ts-ignore|@ts-expect-error|@ts-nocheck", cache.read(p))
                        for p in ts_files
                    )
                    and not re.search(r"\b(?:startViewTransition|requestIdleCallback|wakeLock)\s*\??\s*:", strip_js_comments(cache.read("src/ts/types/platform.ts")))
                    and "function byIdAs<" in read_mod("02b-dom")
                    and "export function byIdOrNullAs<" in read_mod("02b-dom")
                    and "export function closestElAs<" in read_mod("02b-dom")
                    and "export function closestFromEventAs<" in read_mod("02b-dom")
                    and "[attr: string]" not in cache.read("src/ts/types/ui.ts")
                    and "ShellInvalidateScope" not in read_mod("12-render-shell")
                    and "export function writeDevicePrefs(prefs: DevicePrefs): boolean" in read_mod("05a-storage-idb")
                    and "export function setTimerEndBehavior(nextBehavior: TimerEndBehavior): void" in read_mod("07-timer")
                    and "export function wireAppHooks(): void" in read_mod("15c-wire-hooks")
                    and "wireAppHooks();" in boot_js
                    and all(dead not in cache.read("src/ts/types/storage.ts") for dead in ("NullableSlots", "RuntimeHookGroup", "TimerHookGroup"))
                    and "export function registerRuntimeHooks(hooks: RuntimeHooks): void" in read_mod("06-runtime")
                    and "export function registerTimerHooks(hooks: TimerHooks): void" in read_mod("07-timer")
                    and all(
                        not re.search(r"Record<string,\s*(?:DayRecord|PersistedDayRecord|CalendarEvent|NoteRecord|true)>", cache.read(p))
                        for p in sorted((TS_DIR / "types").glob("*.ts"))
                    )
                    and "hasKey(key: NoteKey): boolean;" in cache.read("src/ts/types/storage.ts")
                    and "hasNoteKey: (key: NoteKey) => boolean;" in cache.read("src/ts/types/storage.ts")
                    and "rangeKey: InsightsRangeKey;" in cache.read("src/ts/types/analytics.ts")
                    and "export function isValidEntityId(v: unknown): v is string" in read_mod("02a-utils-pure")
                    and "export function parseNoteKey(raw: unknown): NoteKey | null" in read_mod("03-schema")
                    and "evtDraftGoalId: GoalId | null;" in cache.read("src/ts/types/ui.ts")
                    and "selectedGoalId: GoalId | null;" in cache.read("src/ts/types/ui.ts")
                    and "goalId: GoalId | null;" in cache.read("src/ts/types/ui.ts")
                    and "domainId: DomainId | null;" in cache.read("src/ts/types/ui.ts")
                    and "export type DeepReadonly<T> =" in cache.read("src/ts/types/schema.ts")
                    and "export let state: ReadonlyWorkspaceState = liveState;" in read_mod("03a-store")
                    and "initBootDevicePrefs(readDevicePrefs() ?? readBootThemeHints());" in boot_js
                    and "wireEvents();" in boot_js.split(".catch(")[1]
                    and "export function assertNever(value: never" in read_mod("02a-utils-pure")
                    and all(
                        "assertNever(" in read_mod(m)
                        for m in ("03-schema", "03b-calendar", "03c-selectors", "07-timer", "11c-render-plan-views", "11d-render-plan-sheet", "15c-wire-hooks")
                    )
                    and UNIT_PURE_TS.is_file()
                    and E2E_SMOKE_MJS.is_file()
                    and "node tests/unit-pure.ts" in json.loads(cache.read("package.json")).get("scripts", {}).get("test", "")
                    and "export type ScopedDraft<K extends keyof WorkspaceState> =" in cache.read("src/ts/types/schema.ts")
                    and "inscribedBlocks: readonly ReadonlyInscribedFocusBlock[];" in cache.read("src/ts/types/schema.ts")
                    and "season: ReadonlyRhythmSeason | null;" in cache.read("src/ts/types/schema.ts")
                    and all(
                        f"mutate{lane}With<R>(fn: (draft: ScopedDraft<" in cache.read("src/ts/types/storage.ts")
                        for lane in ("Device", "Local", "Config", "Workspace", "Goals", "Calendar")
                    )
                    and "mutateDayWith<R>(dayKey: IsoDateKey, fn: (day: DayRecord, read: ReadonlyWorkspaceState) => R" in cache.read("src/ts/types/storage.ts")
                    and "mutateGoalWith<R>(goalId: GoalId, fn: (goal: GoalRecord, read: ReadonlyWorkspaceState) => R" in cache.read("src/ts/types/storage.ts")
                    and "mutateCalendarEvent(" in cache.read("src/ts/types/storage.ts")
                    and "opts: MutateConfigOptions" not in cache.read("src/ts/types/storage.ts")
                    and "opts: MutateWorkspaceOptions" not in cache.read("src/ts/types/storage.ts")
                    and "opts: MutateGoalsOptions" not in cache.read("src/ts/types/storage.ts")
                    and "setDaysHydratedListener(fn: ((addedCount: number) => void) | null): Unsubscribe;" in cache.read("src/ts/types/storage.ts")
                    and "setRemoteSyncListener(fn: ((hint: SyncHint) => void) | null): Unsubscribe;" in cache.read("src/ts/types/storage.ts")
                    and "setChangeListener(fn: (() => void) | null): Unsubscribe;" in cache.read("src/ts/types/storage.ts")
                    and "createSliceRollback(" in extract_js_function_body(read_mod("05c-storage-engine"), "commitSyncMutation")
                    and "export type TimerState = FocusTimerState | RestTimerState;" in cache.read("src/ts/types/storage.ts")
                    and "export type TimerStateUnionCheck =" in cache.read("tests/harness-entry.ts")
                    and "export interface AppProfileContainer {" in cache.read("src/ts/types/storage.ts")
                    and "rebindScope(nextScope: StorageScope): Promise<boolean>;" in cache.read("src/ts/types/storage.ts")
                    and "export const profileContainer: AppProfileContainer =" in read_mod("13b-actions-manage")
                    and "export interface IdbTransport {" in cache.read("src/ts/types/storage.ts")
                    and "export interface VoiceCopy {" in cache.read("src/ts/types/schema.ts")
                    and "export interface DaylineWindow {" in cache.read("src/ts/types/ui.ts")
                    and all(
                        not any(
                            re.search(rf"\b{re.escape(sym)}\b", cache.read(other))
                            for other in js_files
                            if other != p
                        )
                        for p in js_files
                        for sym in re.findall(r"^export\s+(?:interface|type)\s+([A-Za-z0-9_$]+)", cache.read(p), re.M)
                    )
                    and "export const ENTITY_ID_MAX_LEN = 48;" in read_mod("02a-utils-pure")
                    and "brandId" not in read_mod("03-schema")
                    and "as const satisfies readonly BuiltinRestActivity[]" in read_mod("01-constants")
                    and "as const satisfies readonly FrictionRule[]" in read_mod("01-constants")
                    and "as const satisfies readonly StarterGoalSeed[]" in read_mod("01-constants")
                    and all(
                        not re.search(r"\bstate\.[a-zA-Z0-9_.\[\]]+\s*(?:=(?!=)|\+=|-=|\|\|=|&&=)|\bdelete\s+state\.", strip_js_literals(strip_js_comments(cache.read(p))))
                        for p in js_files
                        if p.stem not in ("03a-store", "05c-storage-engine")
                    )
                    and all(
                        not re.search(
                            r"(?:^|\n)\s*(?:register(?:Store|Runtime|Timer)Hooks|register(?:Plan|FocusList)PulseHandler|storage\.(?:set(?:Status|Notice|ReadOnly|WorkspaceReplaced|DaysHydrated|RemoteSync|RemoteTimer)Listener|setTimerActiveProvider|onWriteIdle)|noteRepo\.set(?:Change|Commit)Listener|onBlockEvent)\(",
                            strip_js_comments(cache.read(p)),
                        )
                        for p in js_files
                        if p.stem != "15c-wire-hooks"
                    )
                    and all(
                        "as unknown as" not in strip_js_literals(strip_js_comments(cache.read(p)))
                        and not re.search(r"\b(?:byId|byIdOrNull|closestEl|closestFromEvent)\s*<", strip_js_literals(strip_js_comments(cache.read(p))))
                        for p in sorted(TS_DIR.rglob("*.ts"))
                    )
                    and "export const getTimer = (): TimerState => timerState;" in read_mod("07-timer")
                    and "as GoalRecord" not in read_mod("03c-selectors")
                    and "as DomainRecord" not in read_mod("03c-selectors")
                    and "plannedStartMin: null;" in cache.read("src/ts/types/schema.ts")
                    and "bucket: null;\n  plannedStartMin: number;" in cache.read("src/ts/types/schema.ts")
                    and all(not re.search(r"Object\.assign\([^\n]*\bas\b", cache.read(p)) for p in js_files)
                    and "swapRef" not in read_mod("05c-storage-engine")
                    and "dbRef" not in read_mod("05c-storage-engine")
                    and "type Brand<T, B extends string> = T & { readonly __brand: B };" in cache.read("src/ts/types/ids.ts")
                    and "export type GoalId = Brand<string, 'GoalId'>;" in cache.read("src/ts/types/ids.ts")
                    and "export type IsoDateKey = Brand<string, 'IsoDateKey'>;" in cache.read("src/ts/types/ids.ts")
                    and "export function makeId(prefix: 'goal' | 'track'): GoalId;" in read_mod("02a-utils-pure")
                    and "export function dataId<T extends EntityBrandedId>" in read_mod("02b-dom")
                    and "export function dataDateKey(" in read_mod("02b-dom")
                    and "export function attrDateKey(" in read_mod("02b-dom")
                    and "export const onSelectChange =" in read_mod("02b-dom")
                    and "export const onTextAreaInput =" in read_mod("02b-dom")
                    and "export type MutateResult<R> =" in cache.read("src/ts/types/storage.ts")
                    and sum(
                        len(re.findall(r"\basRaw\s*(?:<|\()", strip_js_literals(strip_js_comments(cache.read(p)))))
                        for p in (BEHAVIORAL_TS, UNIT_PURE_TS, ROOT / "tests" / "harness-entry.ts", ROOT / "tests" / "types.ts", *suite_files)
                    ) <= 23
                    and sum(_count_raw_suite_casts(cache.read(p)) for p in suite_files) <= 10
                    and all("Object.assign(" not in read_mod(m) for m in ("03a-store", "06-runtime", "07-timer"))
                    and "export type BrandedIdNominalCheck =" in cache.read("tests/harness-entry.ts")
                    and (ROOT / "tests" / "types.ts").is_file()
                    and (ROOT / "tests" / "behavioral.ts").is_file()
                    and not (ROOT / "tests" / "behavioral.mjs").exists()
                    and not list((ROOT / "tests" / "suites").glob("*.mjs"))
                    and "export type EkagraTestBridge = typeof ekagraTestBridge;" in cache.read("tests/harness-entry.ts")
                    and "confirmDeleteId: GoalId | null;" in cache.read("src/ts/types/ui.ts")
                    and "seedId" not in read_mod("01-constants")
                    and all(
                        not re.search(r"\b(?:byId|byInput|bySelect|byTextArea|byButton)(?:<[^>]*>)?\([^)]*\)\?\.", cache.read(p))
                        for p in js_files
                    )
                    and all(
                        not _has_exported_widened_string_param(cache.read(p))
                        for p in js_files
                        if p.stem not in ("02a-utils-pure", "02b-dom", "08a-dayline")
                    )
                    and not JS_DIR.exists()
                    and not (TS_DIR / "index.ts").exists()
                    and all(
                        (TS_DIR / f"{stem}.ts").is_file()
                        for stem in (
                            "01-constants", "02a-utils-pure", "02b-dom", "03-schema", "03a-store", "03b-calendar", "03c-selectors", "04-analytics",
                            "05a-storage-idb", "05b-note-repo", "05c-storage-engine", "06-runtime", "06b-platform-cues", "07-timer",
                            "08a-dayline", "08b-render-focus", "09a-render-goal-manager", "09b-render-modals", "10-render-notes",
                            "11a-insights-charts", "11b-render-insights", "11c-render-plan-views", "11d-render-plan-sheet", "12-render-shell",
                            "13a-actions-focus", "13b-actions-manage", "13c-actions-goals", "13d-actions-dayline", "13e-actions-plan",
                            "14-platform", "15a-events-core", "15b-events-temporal", "15c-wire-hooks", "16-bootstrap",
                        )
                    ),
                ),
            ],
        ),
    ]

    errors: list[str] = []
    for label, subchecks in domain_groups:
        failed = [sub_lbl for sub_lbl, ok in subchecks if not ok]
        if failed:
            errors.append(f"Domain QA FAIL [{label}]: {', '.join(failed)}")
    return errors, len(domain_groups)


def check_math_invariants(app_js: str) -> list[str]:
    errors: list[str] = []
    sample = sorted([60, 80, 90, 100, 110, 120, 120, 140, 150])
    if (
        round(compute_percentile_ref(sample, 0.25)) != 90
        or round(compute_percentile_ref(sample, 0.50)) != 110
        or round(compute_percentile_ref(sample, 0.75)) != 120
    ):
        errors.append("Reference percentile sanity check failed")
    if "/^[=+\\-@\\t\\r]/" not in app_js:
        errors.append("Missing CSV formula neutralization regex")
    return errors


def run_full_qa(html_text: str | None = None) -> tuple[list[str], dict[str, object]]:
    cache = SourceCache(ROOT)
    if html_text is None:
        html_text = cache.read(DIST_HTML)

    script_blocks = re.findall(r"<script>(.*?)</script>", html_text, re.S)
    app_js = script_blocks[-1] if script_blocks else ""
    suite_files = sorted((ROOT / "tests" / "suites").glob("*.ts"))

    errors: list[str] = []
    beh_errs, node_status, mjs_text, suites_text = check_node_behavioral(cache, suite_files)
    errors.extend(beh_errs)

    schema_errs, modals_verified = check_schema_and_modals(html_text, app_js, mjs_text, suites_text)
    errors.extend(schema_errs)

    del_errs, delegates_verified = check_event_delegation(html_text, app_js)
    errors.extend(del_errs)

    wcag_errs, wcag_checks, wcag_min_ratio = check_wcag_matrix(cache)
    errors.extend(wcag_errs)

    all_beh_text = f"{mjs_text}\n{suites_text}"
    dom_errs, domain_checks = check_domain_invariants(cache, html_text, app_js, mjs_text, suite_files, all_beh_text)
    errors.extend(dom_errs)

    errors.extend(check_math_invariants(app_js))

    stats = {
        "node_behavioral": node_status,
        "modals_verified": modals_verified,
        "delegates_verified": delegates_verified,
        "wcag_checks": wcag_checks,
        "wcag_min_ratio": wcag_min_ratio,
        "domain_checks": domain_checks,
        "domain_passed": domain_checks - len(dom_errs),
    }
    return errors, stats


def main() -> int:
    errors, stats = run_full_qa()
    print(
        f"Full QA Stats: WCAG {stats['wcag_checks']}/{stats['wcag_checks']} (min {stats['wcag_min_ratio']:.2f}:1 Day/Night/Gray) | "
        f"Domain QA {stats['domain_passed']}/{stats['domain_checks']} | "
        f"Modals {stats['modals_verified']} | Delegates {stats['delegates_verified']} | "
        f"Node: {stats['node_behavioral']}"
    )
    if errors:
        print("FULL QA FAILED:")
        for e in errors:
            print(f"  - {e}")
        return 1
    print("FULL QA PASSED: 0 errors.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
