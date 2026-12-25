#!/usr/bin/env python3
"""
Ekagra Patta va112 — Full Codebase & Behavioral QA Suite (Zero Dependencies)
--------------------------------------------------------------------------
Runs automatically inside `python3 build.py --check` or standalone:
  python3 tests/qa_full.py

Covers:
  1. Node.js Behavioral Test Suite (`tests/behavioral.mjs` + `tests/suites/*.mjs`)
  2. Schema, Storage, Modal & Behavioral-Export Symmetry (`extractMetaConfig`/`extractMetaWorkspace`/`extractDevicePrefs`/`extractDay`/`MODAL_IDS`/`__EKAGRA__`)
  3. Event-Delegation Data-Attribute Pairing across HTML + JS
  4. Full WCAG AA Contrast Audit across Day, Night, and 100% Grayscale
  5. Domain-Grouped Mobile, UX, Token Discipline, Schema v4 & Architecture Invariants
  6. Undeclared ALL_CAPS JS Constant Scanner (regex/template-aware via `build.py`)
  7. Mathematical Reference Invariants (percentile p25/p50/p75, weekly delta, CSV neutralization)
"""

from __future__ import annotations

import re
import shutil
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "src"
DIST_HTML = ROOT / "dist" / "pwa" / "index.html"
BEHAVIORAL_MJS = ROOT / "tests" / "behavioral.mjs"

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


def find_native_dom_coercion_bugs(js_text: str) -> list[tuple[int, str, str]]:
    """Scan direct top-level args to native DOM .replaceChildren/.append/.prepend/.before/.after calls
    for boolean/falsy coercion patterns (e.g. `cond && el(...)`, `cond && svgEl(...)`, `cond ? el(...) : null`).
    Quote-, comment-, and balanced-delimiter-aware so nested safe `el(..., cond && ...)` children never false-positive.
    """
    bugs: list[tuple[int, str, str]] = []
    n = len(js_text)
    for m in re.finditer(r"\.(replaceChildren|append|prepend|before|after)\(", js_text):
        method = m.group(1)
        start = m.end()
        line_no = js_text.count("\n", 0, m.start()) + 1
        depth = 1
        j = start
        in_s: str | None = None
        esc = False
        while j < n and depth > 0:
            ch = js_text[j]
            if esc:
                esc = False
            elif in_s is not None:
                if ch == "\\":
                    esc = True
                elif ch == in_s:
                    in_s = None
            else:
                if ch == "/" and j + 1 < n and js_text[j + 1] == "/":
                    nl = js_text.find("\n", j)
                    j = n if nl == -1 else nl
                    continue
                if ch == "/" and j + 1 < n and js_text[j + 1] == "*":
                    end_c = js_text.find("*/", j + 2)
                    j = n if end_c == -1 else end_c + 2
                    continue
                if ch in ("'", '"', "`"):
                    in_s = ch
                elif ch == "(":
                    depth += 1
                elif ch == ")":
                    depth -= 1
            j += 1
        if depth != 0:
            continue
        inner = js_text[start : j - 1]
        args: list[str] = []
        cur: list[str] = []
        d = 0
        in_s = None
        esc = False
        for ch in inner:
            if esc:
                cur.append(ch)
                esc = False
            elif in_s is not None:
                cur.append(ch)
                if ch == "\\":
                    esc = True
                elif ch == in_s:
                    in_s = None
            else:
                if ch in ("'", '"', "`"):
                    in_s = ch
                    cur.append(ch)
                elif ch in "([{":
                    d += 1
                    cur.append(ch)
                elif ch in ")]}":
                    d -= 1
                    cur.append(ch)
                elif ch == "," and d == 0:
                    args.append("".join(cur).strip())
                    cur = []
                else:
                    cur.append(ch)
        if cur:
            args.append("".join(cur).strip())
        for arg in args:
            if not arg or arg.startswith("..."):
                continue
            top_chars: list[str] = []
            td = 0
            ts: str | None = None
            te = False
            for ch in arg:
                if te:
                    te = False
                elif ts is not None:
                    if ch == "\\":
                        te = True
                    elif ch == ts:
                        ts = None
                else:
                    if ch in ("'", '"', "`"):
                        ts = ch
                    elif ch in "([{":
                        td += 1
                    elif ch in ")]}":
                        td -= 1
                    elif td == 0:
                        top_chars.append(ch)
            top = "".join(top_chars)
            has_and = "&&" in top
            has_falsy_ternary = "?" in top and bool(re.search(r":\s*(?:null|false|undefined)\b", top))
            if has_and or has_falsy_ternary:
                bugs.append((line_no, method, arg[:100]))
    return bugs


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
_FN_DEF_RE = re.compile(r"\bfunction\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(")
_FN_BRACE_SKIP_RE = re.compile(
    r"//[^\n]*"
    r"|/\*[\s\S]*?\*/"
    r"|'(?:\\[\s\S]|[^'\\\n])*'"
    r'|"(?:\\[\s\S]|[^"\\\n])*"'
    r"|`(?:\\[\s\S]|[^`\\])*`"
    r"|[{}]"
)


def _index_js_functions(js_code: str) -> dict[str, str]:
    """Index all JS function bodies once per source string (skipping braces inside strings/comments)."""
    key = id(js_code)
    cached = _FN_INDEX_CACHE.get(key)
    if cached is not None and cached[0] is js_code:
        return cached[1]
    bodies: dict[str, str] = {}
    n = len(js_code)
    brace_find = _FN_BRACE_SKIP_RE.search
    for m in _FN_DEF_RE.finditer(js_code):
        name = m.group(1)
        if name in bodies:
            continue
        p = m.end()
        p_depth = 1
        while p < n and p_depth > 0:
            ch = js_code[p]
            if ch == "(":
                p_depth += 1
            elif ch == ")":
                p_depth -= 1
            p += 1
        while p < n and js_code[p].isspace():
            p += 1
        if p >= n or js_code[p] != "{":
            continue
        start = p + 1
        depth = 1
        cur = start
        while cur < n and depth > 0:
            bm = brace_find(js_code, cur)
            if bm is None:
                depth = -1
                break
            tok = bm.group()
            cur = bm.end()
            if tok == "{":
                depth += 1
            elif tok == "}":
                depth -= 1
        if depth == 0:
            bodies[name] = js_code[start : cur - 1]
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
    c01 = cache.read("src/js/01-constants.js")
    rest = "\n".join(
        cache.read(p)
        for p in sorted((SRC_DIR / "js").glob("*.js"))
        if p.name != "01-constants.js"
    )
    m = re.search(
        r"const VOICE_COPY = \{\s*calm:\s*\{([\s\S]*?)\n  \},\s*direct:\s*\{([\s\S]*?)\n  \}\s*\};",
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
    calm_rules = re.search(r"const CALM_FRICTION_RULES = \[([\s\S]*?)\];", c01)
    direct_rules = re.search(r"const DIRECT_FRICTION_RULES = \[([\s\S]*?)\];", c01)
    if not calm_rules or not direct_rules:
        return False
    return (
        re.findall(r"id:\s*'([^']+)'", calm_rules.group(1))
        == re.findall(r"id:\s*'([^']+)'", direct_rules.group(1))
    )


def check_node_behavioral(cache: SourceCache, suite_files: list[Path]) -> tuple[list[str], str, str, str]:
    errors: list[str] = []
    node_status = "skipped (node not on PATH; syntax verified)"
    mjs_text = ""
    suites_text = ""
    if not BEHAVIORAL_MJS.is_file():
        errors.append("Missing behavioral test harness: tests/behavioral.mjs")
        return errors, node_status, mjs_text, suites_text

    mjs_text = cache.read(BEHAVIORAL_MJS)
    suites_text = "\n".join(cache.read(p) for p in suite_files)
    if (
        not suite_files
        or "assert." not in suites_text
        or "computeInsights" not in mjs_text
        or "__EKAGRA__" not in mjs_text
        or "'pwa', 'index.html'" not in mjs_text
        or "va112" not in mjs_text
    ):
        errors.append("tests/behavioral.mjs missing expected assertions or dist/pwa/index.html (va112) target")

    if shutil.which("node"):
        r = subprocess.run(["node", str(BEHAVIORAL_MJS)], capture_output=True, text=True, timeout=30)
        if r.returncode != 0:
            errors.append(f"Node behavioral tests failed:\n{r.stdout}\n{r.stderr}")
            node_status = "FAILED"
        else:
            node_status = r.stdout.strip()
    return errors, node_status, mjs_text, suites_text


# Non-exported architectural entrypoints verified alongside every __EKAGRA__ export
STRUCTURAL_DIST_FUNCTIONS = (
    "registerStoreHooks", "getStoreRevForState", "registerRuntimeHooks", "registerTimerHooks", "registerPlanPulseHandler", "registerFocusListPulseHandler", "markDaylinePulseRendered", "shouldDeferDomRefresh", "runCalendarGuardNow", "isCalendarGuardStale", "buildRatingPills", "acquireWakeLock", "playChime", "resetPlanEventFormState", "resetPlanSketchFormState", "resetPlanTransientUi", "resetFocusDaylineComposer", "syncTimerUiAndRemote", "ensureTimerInterval", "syncBlockComposerFields", "resolvePlanStudioWindow", "hasPendingRemoteSync", "flushPendingRemoteSync", "commitRestActivitiesUpdate", "commitFrictionRulesUpdate", "createBlockAgg", "recordAggBlock", "finalizeBlockAgg", "resolveCycleWeekWindow", "buildPattaSnapshot", "findActiveCycleForSelectedTrack", "refreshGoalUi", "removeSelectedGoalSubitem", "inspectCivilDay", "horizonDateToX", "syncFocusHeadlineCommitted", "handleSessionRatingOrDeleteClick", "tryHandlePocketClick", "bindSvgKeyActivate", "createStorageScope", "createIdbTransport", "createNoteRepo", "createStorageEngine", "renderStorageStatus",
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
    modal_m = re.search(r"const\s+MODAL_IDS\s*=\s*\[([^\]]+)\]", app_js)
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

    # Verify every symbol exported by tests/behavioral.mjs (__EKAGRA__) exists in dist app_js (single O(N) pass)
    exp_m = re.search(r"globalThis\.__EKAGRA__\s*=\s*\{([\s\S]*?)\};", mjs_text)
    if exp_m:
        declared_syms = set(re.findall(r"\b(?:function|const|let|var)\s+([a-zA-Z_][a-zA-Z0-9_]*)\b", app_js))
        harness_shims = {"getState", "setState", "setActiveDateKey", "state", "s", "k", "activeDateKey"}
        exp_clean = re.sub(r"//[^\n]*", "", exp_m.group(1))
        for sym in sorted(set(re.findall(r"\b([a-zA-Z_][a-zA-Z0-9_]*)\b", exp_clean)) - harness_shims):
            if sym not in declared_syms:
                errors.append(f"tests/behavioral.mjs exports missing dist symbol: {sym}")
        # Bidirectional check: parse exact top-level __EKAGRA__ keys and verify every EP.<sym> in suites exists (and zero dead exports)
        flat_chars: list[str] = []
        brace_depth = 0
        for ch in exp_clean:
            if ch == "{":
                brace_depth += 1
            elif ch == "}":
                brace_depth -= 1
            elif brace_depth == 0:
                flat_chars.append(ch)
        export_keys = {
            part.split(":", 1)[0].strip()
            for part in "".join(flat_chars).split(",")
            if part.strip()
        }
        if suites_text:
            suite_ep_syms = set(re.findall(r"\bEP\.([a-zA-Z_][a-zA-Z0-9_]*)\b", suites_text))
            missing_in_harness = sorted(suite_ep_syms - export_keys)
            if missing_in_harness:
                errors.append(f"tests/suites reference unexported EP symbols: {missing_in_harness}")
            unused_in_harness = sorted(export_keys - suite_ep_syms)
            if unused_in_harness:
                errors.append(f"tests/behavioral.mjs exports unused EP symbols: {unused_in_harness}")

    for sym in STRUCTURAL_DIST_FUNCTIONS:
        if f"function {sym}(" not in app_js:
            errors.append(f"Missing expected structural function in dist: {sym}")

    return errors, len(modal_ids)


def check_event_delegation(html_text: str, app_js: str) -> tuple[list[str], int]:
    errors: list[str] = []
    consumed_attrs = set(re.findall(r"(?:closest\(\s*|closestFromEvent\(\s*[a-zA-Z_$][\w$]*\s*,\s*)['\"]\[(data-[a-z0-9-]+)\]['\"]\s*\)", app_js))
    produced_html = set(re.findall(r"\b(data-[a-z0-9-]+)=", html_text))
    produced_js_kebab: set[str] = set()
    for blk in re.findall(r"dataset:\s*\{([^}]+)\}", app_js):
        for key in re.findall(r"\b([a-zA-Z][a-zA-Z0-9]*)\s*:", blk):
            produced_js_kebab.add("data-" + camel_to_kebab(key))
    for dyn in re.findall(r"buildRatingPills\([^,]+,\s*'([a-zA-Z0-9]+)'", app_js):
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




def check_module_dag_and_encapsulation(cache: SourceCache, js_files: list[Path]) -> tuple[list[str], int, int, int]:
    """Verify 0 circular module dependencies (Tarjan SCC), 0 upward filename-order edges, and 0 cross-file let/var writes."""
    mod_stripped: dict[str, str] = {}
    decl_owner: dict[str, str] = {}
    let_decls: list[tuple[str, str]] = []

    for p in js_files:
        raw = cache.read(p)
        stripped = strip_js_comments(raw)
        mod_stripped[p.name] = stripped
        depth = 0
        for line in stripped.splitlines():
            if depth == 0:
                m = re.match(r"^\s*(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(", line)
                if m:
                    decl_owner[m.group(1)] = p.name
                else:
                    m2 = re.match(r"^\s*(const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b", line)
                    if m2:
                        decl_owner[m2.group(2)] = p.name
                        if m2.group(1) in ("let", "var"):
                            let_decls.append((p.name, m2.group(2)))
            depth += line.count("{") - line.count("}")

    cross_writes: list[str] = []
    for owner, sym in let_decls:
        pat = re.compile(rf"(?<![.\w$])\b{re.escape(sym)}\s*(?:=(?!=)|\+=|-=|\+\+|--)")
        for other, scode in mod_stripped.items():
            if other != owner and pat.search(scode):
                cross_writes.append(f"{other} writes {sym} (owned by {owner})")

    mod_order = {p.name: idx for idx, p in enumerate(js_files)}
    edges: dict[str, set[str]] = {p.name: set() for p in js_files}
    upward_edges: list[str] = []
    for name, scode in mod_stripped.items():
        clean = strip_js_literals(scode)
        clean_no_spread = clean.replace("...", "   ")
        clean_no_prop = re.sub(r"\.\s*[A-Za-z_$][A-Za-z0-9_$]*", "", clean_no_spread)
        clean_no_keys = re.sub(r"(?<![\w$])([A-Za-z_$][A-Za-z0-9_$]*)\s*:(?!:)", ":", clean_no_prop)
        for tok in set(re.findall(r"\b[A-Za-z_$][A-Za-z0-9_$]*\b", clean_no_keys)):
            owner = decl_owner.get(tok)
            if owner and owner != name:
                edges[name].add(owner)
                if mod_order[name] < mod_order[owner]:
                    upward_edges.append(f"{name} -> {owner} ({tok})")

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
    if sccs:
        errors.append(f"Circular module dependency SCC(s) detected: {sccs}")
    if upward_edges:
        errors.append(f"Upward filename-order dependency edge(s) detected: {sorted(upward_edges)}")
    if cross_writes:
        errors.append(f"Cross-file top-level let/var write(s) detected: {cross_writes}")
    return errors, len(sccs), len(upward_edges), len(cross_writes)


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
    timer_js = cache.read("src/js/07-timer.js")
    dayline_js = cache.read("src/js/08a-dayline.js")
    calendar_js = cache.read("src/js/03b-calendar.js")
    actions_focus_js = cache.read("src/js/13a-actions-focus.js") + "\n" + cache.read("src/js/13d-actions-dayline.js") + "\n" + cache.read("src/js/13e-actions-plan.js")
    events_js = cache.read("src/js/15a-events-core.js") + "\n" + cache.read("src/js/15b-events-temporal.js")
    boot_js = cache.read("src/js/16-bootstrap.js")
    js_files = sorted((SRC_DIR / "js").glob("*.js"))
    css_files = sorted((SRC_DIR / "css").glob("*.css"))

    head_html = html_text.split("</head>")[0]
    dayline_card_html = html_text.split('id="today-dayline-card"')[1].split('id="session-log-list"')[0]
    harness_line = mjs_text.split("const harness =")[1].splitlines()[0] if "const harness =" in mjs_text else ""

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
                        html_text.replace("text-anchor", "").replace("'anchored'", "").replace("'anchor'", "").replace('value="anchor"', ""),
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
                ("ensureWritable guards readonly", "storage.getMode() !== 'readonly'" in extract_js_function_body(app_js, "ensureWritable")),
                ("flushPending guards readonly", "isReadOnlyMode()" in extract_js_function_body(app_js, "flushPending")),
                ("modal Tab focus trap wired", "getVisibleFocusables(openModalEl)" in events_js),
            ],
        ),
        (
            "Unified Focus/Rest stage, Timer FSM ownership & Rest Rituals",
            [
                (
                    "timer.* mutations exclusively owned by 07-timer.js",
                    all(not re.search(r"\btimer\.[a-zA-Z0-9_]+\s*=[^=]", cache.read(p)) for p in js_files if p.name != "07-timer.js"),
                ),
                ("TIMER_TRANSITIONS table present", "const TIMER_TRANSITIONS = {" in timer_js),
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
                ("pre-paint device prefs & text-scale in <head>", "ekagrapatta.v5.device" in head_html and "data-text-scale" in head_html),
                ("text scale bounds CSS", 'html[data-text-scale="90"]' in html_text and 'html[data-text-scale="120"]' in html_text),
                ("no legacy footer/offline version badge", "Ekagra Patta va112 · Offline" not in html_text),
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
                ("renderer layer (08..12) is 100% persistence-free & mutateDevice guards readonly", all(all(bad not in cache.read(p) for bad in ("writeDevicePrefs(", "writeLiveTimer(", "storage.mutate", "storage.replaceAll", "noteRepo.save")) for p in js_files if p.name.startswith(("08", "09", "10", "11", "12"))) and "isReadOnlyMode()" in extract_js_function_body(app_js, "mutateDevice")),
            ],
        ),
        (
            "Experience & Flow: Atmosphere, unified Session Veil, View Transitions & reduced-motion guards",
            [
                ("Session Veil CSS hooks", "body.is-session-veiled" in html_text and "is-session-veiled #today-dayline-card" in temporal_css),
                ("Dayline pocket veiled under active session", "#today-dayline-card .dl-pocket-outline," in temporal_css),
                ("native View Transitions scoped (equal-height Month/Week canvas + pinned Day Sheet + row-anchored morph)", "document.startViewTransition" in app_js and "vt-plan-canvas" in layout_css and "vt-plan-sheet" in layout_css and "vt-plan-horizon" in layout_css and "plan-expand" in layout_css and "plan-collapse" in layout_css and "--plan-canvas-h" in temporal_css),
                ("Navigation API + History fallback wired at boot (file:// guarded)", "window.navigation" in app_js and "loc.protocol === 'file:'" in app_js and "ev.intercept(" in app_js and "hasUAVisualTransition" in app_js and "initAppNavigation();" in boot_js),
                (
                    "prefers-reduced-motion disables animations & VTs",
                    "animation-iteration-count: 1 !important;" in html_text
                    and "::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation: none !important; }" in html_text
                    and ".dl-blk-live { animation: none !important; transition: none !important; }" in base_css,
                ),
            ],
        ),
        (
            "Schema v5 Data Topology, Modular Storage (05a/05b/05c), Parameterized StorageScope & Layer Boundaries",
            [
                ("33 JS / 9 CSS strictly top-down acyclic module count & retired monoliths", len(js_files) == 33 and len(css_files) == 9 and all(not (SRC_DIR / "js" / old).exists() for old in ("02-utils.js", "03b-selectors.js", "04b-calendar.js", "05-storage.js", "08-render-focus.js", "09-render-modals.js", "11c-render-plan.js", "13d-actions-plan.js"))),
                ("0 circular Tarjan SCCs, 0 upward filename-order edges & 0 cross-file let writes", len(check_module_dag_and_encapsulation(cache, js_files)[0]) == 0),
                ("Schema v5 / IDB v5 constants & timeMode enum", "const SCHEMA_VERSION = 5;" in app_js and "const IDB_VERSION = 5;" in app_js and "const CALENDAR_TIME_MODES = ['interval', 'point', 'allDay'];" in app_js),
                ("0 dead IDB secondary indexes & non-destructive openDb()", "createIndex(" not in app_js and "deleteObjectStore" not in extract_js_function_body(app_js, "openDb")),
                (
                    "0 DOM calls across pure/store/storage modules 02a/03a/05a/05b/05c & globalThis-safe openDb()",
                    all(all(bad not in cache.read(f"src/js/{mod}") for bad in ("byId(", "showToast(", "document.")) for mod in ("02a-utils-pure.js", "03a-store.js", "05a-storage-idb.js", "05b-note-repo.js", "05c-storage-engine.js"))
                    and "window.indexedDB.open" not in cache.read("src/js/05a-storage-idb.js")
                    and "globalThis.indexedDB" in extract_js_function_body(cache.read("src/js/05a-storage-idb.js"), "openDb"),
                ),
                (
                    "StorageScope parameterization (no hardcoded profile constants outside 05a)",
                    all(all(bad not in cache.read(f"src/js/{mod}") for bad in ("IDB_NAME", "LIVE_KEY", "STORAGE_LOCK_NAME", "SYNC_CHANNEL_NAME")) for mod in ("05b-note-repo.js", "05c-storage-engine.js", "07-timer.js"))
                    and "storageScope.liveKey" in timer_js
                    and "storageScope.devicePrefsKey" in cache.read("src/js/05a-storage-idb.js"),
                ),
                ("unidirectional events->actions boundary (0 storage/day writes in 15a/15b)", all(bad not in events_js for bad in ("storage.mutate", "storage.replaceAll", "noteRepo.save", "storage.saveNote", "ensureDay("))),
                ("strict same-tab withStorageLock (no lockDepth bypass)", "lockDepth" not in cache.read("src/js/05a-storage-idb.js")),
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
                ("v3 lifecycle seams wired (workspace:replaced + block:deleted + WORKSPACE_VIEWS)", "emitBlockLifecycle('workspace:replaced'" in app_js and "emitBlockLifecycle('block:deleted'" in app_js and "setWorkspaceReplacedListener:" in cache.read("src/js/05c-storage-engine.js") and "const WORKSPACE_VIEWS =" in app_js),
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
            "Native Plan Calendar & Pure 03b-calendar.js Engine (Single-Screen Month|Week + Stationary Day Sheet + Horizon Underneath, RRULE/EXDATE & .ics)",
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
                ("Plan timeline pocket click delegation wired", "tryHandlePocketClick(" in extract_js_function_body(cache.read("src/js/15b-events-temporal.js"), "wirePlanEvents") and "target.closest('[data-dl-pocket-start]')" in extract_js_function_body(cache.read("src/js/15b-events-temporal.js"), "tryHandlePocketClick")),
                ("Zero native replaceChildren/append boolean-coercion bugs across all JS modules", not any(find_native_dom_coercion_bugs(cache.read(p)) for p in js_files)),
                ("Zero malformed dotted object-literal keys across all JS modules", not any(re.search(r"(?:^|[{,])\s*[A-Za-z_$][A-Za-z0-9_$]*\.[A-Za-z_$][A-Za-z0-9_$.]*\s*:(?!:)", l) and "?" not in l for p in js_files for l in strip_js_literals(strip_js_comments(cache.read(p))).splitlines())),
                ("100% strict equality (0 loose ==/!=) & 0 ev.target/ev.currentTarget narrowing traps across all JS modules", all(not re.search(r"(?<![!=])(?:==|!=)(?!=)", strip_js_literals(strip_js_comments(cache.read(p)))) and not re.search(r"\bev\.(?:target\.|currentTarget\.)[a-zA-Z_$]", strip_js_comments(cache.read(p))) for p in js_files) and all(not re.search(r"\bev\??\.(?:target\??\.|currentTarget\??\.)[a-zA-Z_$]|(?:[=(,]\s*)ev\.target\b(?!\s*===)", strip_js_comments(cache.read(f"src/js/{m}"))) for m in ("15a-events-core.js", "15b-events-temporal.js"))),
                ("Explicit noImplicitAny-safe hook/voice dispatch & guarded bootstrap hydration", "node[target]" not in cache.read("src/js/12-render-shell.js") and "Object.keys(runtimeHooks)" not in cache.read("src/js/06-runtime.js") and "Object.keys(timerHooks)" not in cache.read("src/js/07-timer.js") and ").catch(" in boot_js),
                ("iPadOS/WebKit wake resilience (pageshow/focus/coalesced resume, gesture-safe watchdog, active timer interval restart & symmetric auto-reopening IDB read/write), surgical focus deferral, drag capture cleanup & Horizon span sync", "pageshow" in events_js and "isCalendarGuardStale(" in events_js and "runCalendarGuardNow(" in events_js and "ensureTimerInterval(true)" in events_js and "void storage.flushPending();" in events_js and "lostpointercapture" in events_js and "btn-hz-span-" not in app_js and "runWithDbRetry(" in cache.read("src/js/05a-storage-idb.js") and cache.read("src/js/05b-note-repo.js").count("transport.runWithDbRetry(") >= 7 and "dataset.heatSpan" in cache.read("src/js/11a-insights-charts.js") and "dataset.heatAligned" in cache.read("src/js/11a-insights-charts.js") and "ta.dataset.noteKey" in cache.read("src/js/10-render-notes.js") and "skipFocusRestore" in actions_focus_js and "getActiveDateKey()" in extract_js_function_body(cache.read("src/js/13e-actions-plan.js"), "openPlanForDate") and "getRestRatingDayKey()" in extract_js_function_body(actions_focus_js, "setSessionRating") and "closedHours" in extract_js_function_body(cache.read("src/js/14-platform.js"), "canPopLayerToBase") and "closedNotesSearch" in extract_js_function_body(cache.read("src/js/14-platform.js"), "canPopLayerToBase") and "clearStagedPlannedBlock(" in extract_js_function_body(cache.read("src/js/13c-actions-goals.js"), "archiveDomain") and "/\\\\([\\\\,;nN])/g" in extract_js_function_body(cache.read("src/js/03b-calendar.js"), "unescapeIcsText") and cache.read("src/js/05c-storage-engine.js").count("transport.runWithDbRetry(") >= 8 and "ev.pointerType === 'mouse' && ev.buttons === 0" in events_js and "document.addEventListener('pointerdown', maybeWakeStaleGuard" not in events_js and "shouldDeferDomRefresh(" in cache.read("src/js/08a-dayline.js") and "shouldDeferDomRefresh(" in cache.read("src/js/11d-render-plan-sheet.js") and "planRibbonDate" in cache.read("src/js/11d-render-plan-sheet.js") and "onMidnightResetTimer" in timer_js and "checkMidnightRollover();" in cache.read("src/js/12-render-shell.js") and "checkMidnightRollover();" in extract_js_function_body(actions_focus_js, "setFocusMode") and "pendingReplaceNotes !== null" in extract_js_function_body(cache.read("src/js/05b-note-repo.js"), "flushNotesNowUnlocked") and "checkMidnightRollover(true);" in extract_js_function_body(cache.read("src/js/06-runtime.js"), "getActiveDateKey") and "day.blocks.length = MAX_BLOCKS_PER_DAY" not in timer_js and "detachActiveBlockIfGoalMismatch(" in cache.read("src/js/13c-actions-goals.js") and "getDateKeyFn: getActiveDateKey" not in events_js and "planUi.evtRecWeekdays = []" in extract_js_function_body(cache.read("src/js/06-runtime.js"), "resetPlanEventFormState") and "head.split(';')" not in extract_js_function_body(cache.read("src/js/03b-calendar.js"), "parseIcsProperty") and "weekScrollReset" in extract_js_function_body(cache.read("src/js/15b-events-temporal.js"), "wirePlanEvents") and "plan-evt-goal" in extract_js_function_body(cache.read("src/js/15b-events-temporal.js"), "wirePlanEvents") and "hadEditor ? 'replace' : 'push'" in extract_js_function_body(cache.read("src/js/13e-actions-plan.js"), "openCalendarEventEditor") and "hadEditor ? 'replace' : 'push'" in extract_js_function_body(cache.read("src/js/13e-actions-plan.js"), "openPlanSketchEditor") and "s.config.focusMin" in extract_js_function_body(cache.read("src/js/08a-dayline.js"), "renderDaylineSvg") and "Finish or reset the active timer" in extract_js_function_body(cache.read("src/js/13d-actions-dayline.js"), "loadPlannedBlockIntoFocus") and "renderFocusWorkspace();" in extract_js_function_body(cache.read("src/js/13d-actions-dayline.js"), "loadPlannedBlockIntoFocus") and "!hostEl.contains(dragState.svg)" in extract_js_function_body(cache.read("src/js/15b-events-temporal.js"), "bindDaylineDrag") and "renderDaylineComposer();" in extract_js_function_body(cache.read("src/js/13c-actions-goals.js"), "renderAfterGoalLifecycleChange") and "if (!checkMidnightRollover()) invalidateViews(['all']);" in extract_js_function_body(cache.read("src/js/13b-actions-manage.js"), "setDayRhythm") and "if (insightsUi.pinnedBaseKey && !pinnedB)" in extract_js_function_body(cache.read("src/js/11a-insights-charts.js"), "renderWeeklyBaseline") and "syncPlanEventMeta();" in extract_js_function_body(cache.read("src/js/11d-render-plan-sheet.js"), "renderPlanEditors") and "syncPlanEventMeta" in extract_js_function_body(cache.read("src/js/15b-events-temporal.js"), "wirePlanEvents") and "clearPendingMidnightInvalidate();" in extract_js_function_body(cache.read("src/js/12-render-shell.js"), "invalidateViews") and "closedHours" in extract_js_function_body(cache.read("src/js/13e-actions-plan.js"), "selectPlanDate") and "if (dragState && dragState.moved) return;" in extract_js_function_body(cache.read("src/js/15b-events-temporal.js"), "bindDaylineDrag") and "if (!name) return null;" in extract_js_function_body(cache.read("src/js/03b-calendar.js"), "parseIcsProperty") and "pointercancel" in extract_js_function_body(cache.read("src/js/15a-events-core.js"), "wireGlobalLifecycleEvents") and "isDaylineDragActive()" in extract_js_function_body(cache.read("src/js/15a-events-core.js"), "wireGlobalLifecycleEvents") and "if (inputsOnly) return false;" in extract_js_function_body(cache.read("src/js/02b-dom.js"), "shouldDeferDomRefresh") and "scheduleNextMinuteGuard()" in extract_js_function_body(cache.read("src/js/06-runtime.js"), "startCalendarGuard") and "dlCenteredAligned" in extract_js_function_body(cache.read("src/js/08a-dayline.js"), "syncDaylineRibbonScroll") and "pulsePlanWeekTodayRow(" in cache.read("src/js/11d-render-plan-sheet.js") and "planShiftBlockId" in cache.read("src/js/11d-render-plan-sheet.js") and "planShiftBlockId" in extract_js_function_body(cache.read("src/js/15b-events-temporal.js"), "wirePlanEvents") and "getLogicalDateKey(new Date(), cutoffMin)" in extract_js_function_body(cache.read("src/js/03-schema.js"), "sanitizeCalendar") and "getCacheRevToken(" in cache.read("src/js/03b-calendar.js") and "getCacheRevToken(" in cache.read("src/js/03c-selectors.js") and "getCacheRevToken(" in cache.read("src/js/04-analytics.js") and "if (!sameDate && !isFocusedInp)" in extract_js_function_body(cache.read("src/js/11d-render-plan-sheet.js"), "renderPlanDaySheet") and "syncPlanHeadlineDateAfterBlur(" in extract_js_function_body(cache.read("src/js/15b-events-temporal.js"), "wirePlanEvents") and "bindPlanDrag(" in extract_js_function_body(cache.read("src/js/15b-events-temporal.js"), "wirePlanEvents") and "scheduleDeferredDaylinePulse" in events_js and "syncManualLogControls(" in cache.read("src/js/15a-events-core.js") and "syncFocusIfActive(" in cache.read("src/js/13c-actions-goals.js") and "syncFocusAfterGoalChange" not in app_js and "getLogicalDateKey(new Date(closedAt)" in extract_js_function_body(cache.read("src/js/09a-render-goal-manager.js"), "buildCompletionPlate") and "interrupted" in cache.read("src/js/06b-platform-cues.js") and "scheduleChimeTones(" in extract_js_function_body(cache.read("src/js/06b-platform-cues.js"), "playChime") and "timer.phase === 'focus' || autoClaimedBead || timer.activeBlockId" in timer_js and "getDefaultSketchStartMin()" in extract_js_function_body(cache.read("src/js/13e-actions-plan.js"), "openPlanSketchEditor") and "clearSessionDeleteArm()" in extract_js_function_body(cache.read("src/js/06-runtime.js"), "resetEphemeralUiForMidnight") and "checkMidnightRollover();" in extract_js_function_body(cache.read("src/js/14-platform.js"), "applyNavSnapshot") and "All-time tide" not in cache.read("src/js/11a-insights-charts.js") and "planEvtGoalSig" in extract_js_function_body(cache.read("src/js/11d-render-plan-sheet.js"), "renderPlanEditors") and "readOnly && d.id !== activeDomId" in extract_js_function_body(cache.read("src/js/11b-render-insights.js"), "renderInsightsView") and "clearStagedPlannedBlock()" in extract_js_function_body(timer_js, "setDurations") and "shellUi.activeView === 'focus'" in extract_js_function_body(timer_js, "setDurations") and "if (storage.getMode() === 'readonly') return false;" in extract_js_function_body(timer_js, "restoreLiveTimer") and "pendingPreIndexDeletes.has(row.key)" in extract_js_function_body(cache.read("src/js/05b-note-repo.js"), "searchNotesUnlocked") and "pendingPreIndexDeletes.has(row.key)" in extract_js_function_body(cache.read("src/js/05b-note-repo.js"), "exportAllNotesUnlocked") and "absentPreIndexDeletes" in extract_js_function_body(cache.read("src/js/05b-note-repo.js"), "hydrateNoteIndexUnlocked") and "classifyNavTransition(" in extract_js_function_body(cache.read("src/js/14-platform.js"), "flushAppNav") and "appNavSilentPopIdx !== null" in extract_js_function_body(cache.read("src/js/14-platform.js"), "flushAppNav") and "willOpenPlanEditor" in extract_js_function_body(cache.read("src/js/14-platform.js"), "applyNavSnapshot") and extract_js_function_body(cache.read("src/js/06-runtime.js"), "scheduleNextMinuteGuard").count("scheduleNextMinuteGuard(") == 0 and "if (!anyDeferred) lastDaylinePulseKey" in extract_js_function_body(cache.read("src/js/08a-dayline.js"), "renderTodayDayline") and "return selDeferred;" in extract_js_function_body(cache.read("src/js/11d-render-plan-sheet.js"), "renderPlanHoursStudio") and "getMonthGridDates(cursorKey)[0]?.dateKey" in extract_js_function_body(cache.read("src/js/11d-render-plan-sheet.js"), "renderPlanView") and "if (isTimerRunning()) invalidateViews(['plan']);" in extract_js_function_body(actions_focus_js, "setIntentText") and "syncFocusIfActive(" in extract_js_function_body(actions_focus_js, "selectDomain") and "syncFocusIfActive(" in extract_js_function_body(actions_focus_js, "setPosture") and "if (!blk) return false;" in extract_js_function_body(cache.read("src/js/13d-actions-dayline.js"), "openDaylineComposer") and "if (!existing) return false;" in extract_js_function_body(cache.read("src/js/13e-actions-plan.js"), "openPlanSketchEditor") and "else { renderPlanEditors(" not in cache.read("src/js/13e-actions-plan.js") and "ta.readOnly = true;" in extract_js_function_body(actions_focus_js, "moveScratchToActiveDomain") and "getActiveDateKey()" in extract_js_function_body(actions_focus_js, "exportCurrentNoteMd") and "getActiveDateKey()" in extract_js_function_body(actions_focus_js, "exportAllNotesMd") and cache.read("src/js/15b-events-temporal.js").count("clearSessionDeleteArm()") >= 6 and "stepDefaultFocus(-1)" in cache.read("src/js/15a-events-core.js") and "stepDefaultFocus(1)" in cache.read("src/js/15a-events-core.js") and "invalidateViews(liveActive ? ['insights', 'plan'] : ['insights']);" in extract_js_function_body(cache.read("src/js/13c-actions-goals.js"), "toggleDomainPosture") and "pill.disabled = storage.getMode() === 'readonly';" in extract_js_function_body(cache.read("src/js/08b-render-focus.js"), "syncPosturePill") and "if (phaseId && !existing) return false;" in extract_js_function_body(cache.read("src/js/13c-actions-goals.js"), "openGoalPhaseEditor") and "if (editId && !existing) return false;" in extract_js_function_body(cache.read("src/js/13b-actions-manage.js"), "openRhythmSeasonForm") and "if (byId('manual-log-modal').hidden) return;" in extract_js_function_body(cache.read("src/js/09b-render-modals.js"), "renderManualLogModal") and "a[href], [tabindex=\"0\"]" in extract_js_function_body(cache.read("src/js/02b-dom.js"), "getVisibleFocusables") and cache.read("src/js/09b-render-modals.js").count("replaceRhythmGridPreservingFocus(") >= 4 and cache.read("src/js/13b-actions-manage.js").count("syncFocusIfActive(") >= 6 and "if (evtId && !existing) return false;" in extract_js_function_body(cache.read("src/js/13e-actions-plan.js"), "openCalendarEventEditor") and "pendingPreIndexDeletes.has(k)" in cache.read("src/js/05b-note-repo.js") and "onAfterDom" in extract_js_function_body(cache.read("src/js/12-render-shell.js"), "setWorkspaceView") and "pinnedDiaryDate" in extract_js_function_body(cache.read("src/js/06-runtime.js"), "resetEphemeralUiForMidnight") and "resetEphemeralUiForMidnight(false)" in extract_js_function_body(cache.read("src/js/06-runtime.js"), "resetEphemeralUiForBackup") and "onInlineEditorClosed" in cache.read("src/js/06-runtime.js") and "scheduleInlineEditorRemoteFlush()" in extract_js_function_body(cache.read("src/js/06-runtime.js"), "resetPlanEventFormState") and "scheduleInlineEditorRemoteFlush()" in extract_js_function_body(cache.read("src/js/06-runtime.js"), "resetPlanSketchFormState") and "scheduleInlineEditorRemoteFlush()" in extract_js_function_body(cache.read("src/js/06-runtime.js"), "resetFocusDaylineComposer") and "focusUi.daylineComposerOpen = false;" not in cache.read("src/js/13d-actions-dayline.js") and "focusUi.daylineComposerOpen = false;" not in cache.read("src/js/15b-events-temporal.js") and "shellUi.activeView !== 'plan'" in extract_js_function_body(timer_js, "syncTimerUiAndRemote") and "syncFocusIfActive" in extract_js_function_body(timer_js, "syncTimerUiAndRemote") and "checkMidnightRollover();" in extract_js_function_body(cache.read("src/js/13e-actions-plan.js"), "openPlanSketchEditor") and "checkMidnightRollover();" in extract_js_function_body(cache.read("src/js/13e-actions-plan.js"), "openCalendarEventEditor") and "checkMidnightRollover();" in extract_js_function_body(actions_focus_js, "openModal") and "checkMidnightRollover();" in extract_js_function_body(actions_focus_js, "openNotesDrawer") and "hasInlineEditor" in extract_js_function_body(actions_focus_js, "maybeApplyRemoteSync") and "onInlineEditorClosed: flushPendingRemoteSync" in actions_focus_js and "warmRunningChimeAudio" in extract_js_function_body(cache.read("src/js/15a-events-core.js"), "wireGlobalLifecycleEvents") and "onPointerUpWake" in extract_js_function_body(cache.read("src/js/15a-events-core.js"), "wireGlobalLifecycleEvents") and "syncFocusIfActive(" in extract_js_function_body(actions_focus_js, "toggleFrictionRule") and "syncFocusIfActive(" in extract_js_function_body(actions_focus_js, "toggleNapFree") and "syncFocusIfActive(" in extract_js_function_body(actions_focus_js, "adjustFloor") and "syncFocusIfActive(" in extract_js_function_body(actions_focus_js, "resetTodayFloorPin") and "isSyncBusyOrDirty(" in extract_js_function_body(actions_focus_js, "maybeApplyRemoteSync") and "onWriteIdle:" in cache.read("src/js/05c-storage-engine.js") and "storage.onWriteIdle('remote-sync-retry', scheduleWriteIdleRemoteFlush)" in actions_focus_js and "clearPendingRemoteSync();" in extract_js_function_body(cache.read("src/js/13b-actions-manage.js"), "applyBackupJsonText") and "isLostConnAbort" in extract_js_function_body(cache.read("src/js/05a-storage-idb.js"), "resetDbIfClosed") and "matchedIdx" in extract_js_function_body(timer_js, "restoreLiveTimer") and "active instanceof HTMLElement" in extract_js_function_body(cache.read("src/js/09b-render-modals.js"), "replaceRhythmGridPreservingFocus") and "node instanceof HTMLButtonElement" in extract_js_function_body(cache.read("src/js/09b-render-modals.js"), "replaceRhythmGridPreservingFocus") and cache.read("src/js/15b-events-temporal.js").count("ev.relatedTarget instanceof Node") >= 2 and "getRev: () => noteDataRev" in cache.read("src/js/05b-note-repo.js") and "notesSearchRenderedSig" in extract_js_function_body(cache.read("src/js/10-render-notes.js"), "renderNotesSearch") and "notesSearchPendingSig" in extract_js_function_body(cache.read("src/js/10-render-notes.js"), "renderNotesSearch") and "renderAll()" not in extract_js_function_body(cache.read("src/js/13b-actions-manage.js"), "setRailModule") and "invalidateViews(['focus', 'insights'])" in extract_js_function_body(cache.read("src/js/13b-actions-manage.js"), "setRailModule") and "ins-qual-sub" in extract_js_function_body(cache.read("src/js/13b-actions-manage.js"), "setRailModule") and "if (!checkMidnightRollover()) renderInsightsView();" in extract_js_function_body(cache.read("src/js/15b-events-temporal.js"), "wireInsightsEvents") and "if (checkMidnightRollover()) return;" in extract_js_function_body(cache.read("src/js/15b-events-temporal.js"), "wireInsightsEvents") and "checkMidnightRollover();" in extract_js_function_body(cache.read("src/js/13e-actions-plan.js"), "selectPlanDate")),
            ],
        ),
        (
            "Notes & Daily Diary Drawer (100k/5000 caps, goal:*/diary:* keyspace)",
            [
                ("note caps locked (100k / 5000)", "const NOTE_MAX_CHARS = 100000;" in app_js and "const MAX_NOTES = 5000;" in app_js),
                ("diary tab & controls present", 'id="tab-notes-diary"' in html_text and 'id="notes-diary-bar"' in html_text),
                ("goal:* & diary:* keyspace support", "key.startsWith('goal:')" in app_js and "diaryNoteKey(" in app_js),
            ],
        ),
        (
            "Insights Synergy & Behavioral Suite Hygiene",
            [
                ("zero retired Insights/DayInspector shims & bare chart lets", all(d not in app_js for d in ("blocksP50", "deltaPct", "totalRecoverySessions", "editKind", "renderDayInspector", "lastHeatmapMap", "lastBaselineMap", "lastHourMap", "lastWeekdayMap", "lastRecentHeadlines")) and 'id="ins-insp-tab-day"' not in html_text),
                ("Planned-vs-Actual & 90-Day Tide UI", all(f'id="{dom_id}"' in html_text for dom_id in ("btn-ins-open-plan", "ins-plan-actual-card", "ins-pa-grid")) and "90-Day Tide" in html_text and ".pa-svg" in insights_css),
                ("fixed-track heatmap layout (no hover width/height jitter)", "minmax(0, auto)" not in insights_css and ".ins-heat-foot" in insights_css),
                ("cached Intl formatting, Month/Week/Horizon reuse + minimap glide, memoized ICS/goal stats & O(7) track cadence", "dateFmtCache" in app_js and "planMonthCache" in app_js and "planWeekCache" in app_js and "planHorizonCache" in app_js and "syncHorizonViewportBand" in app_js and "icsFeedsCache" in app_js and "goalCompletionCache" in app_js and "lastClockTickSig" in app_js),
                ("behavioral harness contracts", len(suite_files) >= 4 and "VALID_HTML_IDS" in mjs_text and "makeEl" in harness_line and "withReadOnly" in harness_line),
                (
                    "suite registerSuite destructuring parity (makeEl/withReadOnly/deepEq)",
                    all(
                        all(
                            (f"{helper}(" not in cache.read(p))
                            or (helper in cache.read(p).split("export function registerSuite")[1].splitlines()[0])
                            for helper in ("makeEl", "withReadOnly", "deepEq")
                        )
                        for p in suite_files
                    ),
                ),
                ("cross-realm deepEq discipline (no assert.deepEqual(EP.)", "assert.deepEqual(EP." not in all_beh_text),
            ],
        ),
    ]

    errors: list[str] = []
    for label, subchecks in domain_groups:
        failed = [sub_lbl for sub_lbl, ok in subchecks if not ok]
        if failed:
            errors.append(f"Domain QA FAIL [{label}]: {', '.join(failed)}")
    return errors, len(domain_groups)


KNOWN_GLOBAL_CAPS = frozenset({
    "URL", "JSON", "SVG", "DOM", "HTML", "CSS", "CSV", "IDB", "PWA", "ISO", "UTC", "BOM",
    "MAX_SAFE_INTEGER", "MIN_SAFE_INTEGER", "EPSILON", "NaN", "INPUT", "TEXTAREA", "SELECT",
    "BUTTON", "BODY", "DIV", "SPAN", "START", "PAUSE", "TOGGLE", "RESET", "FINISH",
    "TAKE_REST", "RETURN_TO_FOCUS", "TICK",
})


def check_undeclared_caps(app_js: str, js_literals_clean: str | None = None) -> list[str]:
    """Verify every ALL_CAPS constant referenced in app_js is declared (regex/template-aware)."""
    js_clean = js_literals_clean if js_literals_clean is not None else strip_js_literals(app_js)
    decl_caps = set(re.findall(r"\b(?:const|let|var)\s+([A-Z][A-Z0-9_]{2,})\b", js_clean))
    obj_caps = set(re.findall(r"\b([A-Z][A-Z0-9_]{2,})\s*[:(]", js_clean))
    undef_caps = sorted({
        m.group(1)
        for m in re.finditer(r"(?<![.\w$])([A-Z][A-Z0-9_]{2,})\b(?!\s*:)", js_clean)
        if m.group(1) not in decl_caps and m.group(1) not in obj_caps and m.group(1) not in KNOWN_GLOBAL_CAPS
    })
    return [f"Undeclared ALL_CAPS JS constant(s): {undef_caps}"] if undef_caps else []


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


def run_full_qa(html_text: str | None = None, app_js_literals: str | None = None) -> tuple[list[str], dict[str, object]]:
    cache = SourceCache(ROOT)
    if html_text is None:
        html_text = cache.read(DIST_HTML)

    script_blocks = re.findall(r"<script>(.*?)</script>", html_text, re.S)
    app_js = script_blocks[-1] if script_blocks else ""
    suite_files = sorted((ROOT / "tests" / "suites").glob("*.mjs"))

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

    errors.extend(check_undeclared_caps(app_js, app_js_literals))
    errors.extend(check_math_invariants(app_js))

    stats = {
        "node_behavioral": node_status,
        "modals_verified": modals_verified,
        "delegates_verified": delegates_verified,
        "wcag_checks": wcag_checks,
        "wcag_min_ratio": wcag_min_ratio,
        "domain_checks": domain_checks,
    }
    return errors, stats


def main() -> int:
    errors, stats = run_full_qa()
    print(
        f"Full QA Stats: WCAG {stats['wcag_checks']}/{stats['wcag_checks']} (min {stats['wcag_min_ratio']:.2f}:1 Day/Night/Gray) | "
        f"Domain QA {stats['domain_checks']}/{stats['domain_checks']} | "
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
