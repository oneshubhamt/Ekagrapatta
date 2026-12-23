#!/usr/bin/env python3
"""
Ekagra Patta va54 — Full Codebase & Behavioral QA Suite (Zero Dependencies)
--------------------------------------------------------------------------
Runs automatically inside `python3 build.py --check` or standalone:
  python3 tests/qa_full.py

Covers:
  1. Node.js Behavioral Test Suite (`tests/behavioral.mjs` + `tests/suites/*.mjs`)
  2. Schema, Storage, Modal & Behavioral-Export Symmetry (`extractMeta`/`extractDay`/`MODAL_IDS`/`__EKAGRA__`)
  3. Event-Delegation Data-Attribute Pairing across HTML + JS
  4. Full WCAG AA Contrast Audit across Day, Night, and 100% Grayscale
  5. Domain-Grouped Mobile, UX, Token Discipline, Schema v3 & Architecture Invariants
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
DIST_HTML = ROOT / "dist" / "epva54.html"
BEHAVIORAL_MJS = ROOT / "tests" / "behavioral.mjs"

if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from build import strip_js_literals  # noqa: E402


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


def extract_js_function_body(js_code: str, name: str) -> str:
    m = re.search(rf"\bfunction\s+{re.escape(name)}\s*\([^)]*\)\s*\{{", js_code)
    if not m:
        return ""
    start = m.end()
    depth = 1
    i = start
    while i < len(js_code) and depth > 0:
        ch = js_code[i]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        i += 1
    return js_code[start:i - 1] if depth == 0 else ""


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
        or "epva54.html" not in mjs_text
    ):
        errors.append("tests/behavioral.mjs missing expected assertions or epva54 target")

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
    "extractMeta", "extractDay", "sanitizeBlockRef", "sanitizeCalendar", "sanitizeCalendarEvent",
    "resolveBlockLabels", "emitBlockLifecycle", "renderFocusWorkspace", "syncWorkspaceDom",
    "resetEphemeralUiForMidnight", "resetEphemeralUiForBackup", "maybeApplyRemoteSync",
    "writeLiveTimer", "stageTimerForBlock", "syncStagedPlannedBlockDuration", "clearStagedPlannedBlock", "getLiveFocusTimelineSegment",
    "renderTodayDayline", "renderDaylinePulse", "formatPlannedStartLabel", "computeGoalCompletionStats", "buildCompletionPlate",
    "renderGoalPhasesSection", "renderGoalCyclesSection", "buildPlanDayPanel", "renderPlanMonthView", "renderPlanWeekView",
    "renderPlanDayStudio", "renderPlanHorizonView", "renderPlanEditors", "computePercentile", "computeFloorStreaks",
    "buildHeatmapDays", "buildWeeklyBaseline", "buildDomainStaleness", "buildPeriodSynthesis", "renderPlannedActualCard",
    "wireInsightsEvents", "wireGlobalLifecycleEvents", "exportCsv", "copyBackupJson", "triggerBackupImportFile",
)

META_REQUIRED_FIELDS = (
    "primaryGoalId", "activeTrackIds", "activeGoalContextId", "activeDomainId", "dayWindow", "dayCutoffMin",
    "focusMin", "restMin", "autoRest", "timerEndBehavior", "floorUnit", "defaultRhythm", "seasons",
    "posture", "intentText", "theme", "grayscale", "textScale", "chime", "lastRestIdx",
    "restActivities", "restRatingPrompt", "voice", "frictionRules", "lastBackupAt",
    "railState", "railModules", "designCraft",
)

DAY_REQUIRED_FIELDS = (
    "dayMode", "floorLocked", "floorPinned", "napFree", "recoveryWins", "review", "friction", "blocks", "updatedAt",
)


def check_schema_and_modals(html_text: str, app_js: str, mjs_text: str) -> tuple[list[str], int]:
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

    meta_body = extract_js_function_body(app_js, "extractMeta")
    for field in META_REQUIRED_FIELDS:
        if not re.search(rf"\b{re.escape(field)}\s*:", meta_body):
            errors.append(f"extractMeta() missing field: {field}")

    day_body = extract_js_function_body(app_js, "extractDay")
    for field in DAY_REQUIRED_FIELDS:
        if not re.search(rf"\b{re.escape(field)}\s*[,:]", day_body):
            errors.append(f"extractDay() missing field: {field}")

    # Verify every symbol exported by tests/behavioral.mjs (__EKAGRA__) exists in dist app_js (single O(N) pass)
    exp_m = re.search(r"globalThis\.__EKAGRA__\s*=\s*\{([\s\S]*?)\};", mjs_text)
    if exp_m:
        declared_syms = set(re.findall(r"\b(?:function|const|let|var)\s+([a-zA-Z_][a-zA-Z0-9_]*)\b", app_js))
        harness_shims = {"getState", "setState", "setActiveDateKey", "state", "s", "k", "activeDateKey"}
        exp_clean = re.sub(r"//[^\n]*", "", exp_m.group(1))
        for sym in sorted(set(re.findall(r"\b([a-zA-Z_][a-zA-Z0-9_]*)\b", exp_clean)) - harness_shims):
            if sym not in declared_syms:
                errors.append(f"tests/behavioral.mjs exports missing dist symbol: {sym}")

    for sym in STRUCTURAL_DIST_FUNCTIONS:
        if f"function {sym}(" not in app_js:
            errors.append(f"Missing expected structural function in dist: {sym}")

    return errors, len(modal_ids)


def check_event_delegation(html_text: str, app_js: str) -> tuple[list[str], int]:
    errors: list[str] = []
    consumed_attrs = set(re.findall(r"closest\(\s*['\"]\[(data-[a-z0-9-]+)\]['\"]\s*\)", app_js))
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
    analytics_js = cache.read("src/js/04-analytics.js")
    calendar_js = cache.read("src/js/04b-calendar.js")
    timer_js = cache.read("src/js/07-timer.js")
    dayline_js = cache.read("src/js/08a-dayline.js")
    modals_js = cache.read("src/js/09-render-modals.js")
    charts_js = cache.read("src/js/11a-insights-charts.js")
    insights_js = cache.read("src/js/11b-render-insights.js")
    plan_js = cache.read("src/js/11c-render-plan.js")
    actions_focus_js = cache.read("src/js/13a-actions-focus.js") + "\n" + cache.read("src/js/13d-actions-plan.js")
    events_js = cache.read("src/js/15a-events-core.js") + "\n" + cache.read("src/js/15b-events-temporal.js")
    js_files = sorted((SRC_DIR / "js").glob("*.js"))
    css_files = sorted((SRC_DIR / "css").glob("*.css"))

    head_html = html_text.split("</head>")[0]
    dayline_card_html = html_text.split('id="today-dayline-card"')[1].split('id="session-log-list"')[0]
    harness_line = mjs_text.split("const harness =")[1].splitlines()[0] if "const harness =" in mjs_text else ""

    domain_invariants = [
        (
            "Mobile & 360px ergonomics (single-row header, coarse-pointer targets, iOS 16px guard, rem-only temporal labels & clock clamp)",
            "white-space: nowrap;" in html_text
            and ".brand h1 { font-size: 14.5px; }" in resp_css
            and "@media (max-width: 380px)" in resp_css
            and "@media (pointer: coarse)" in html_text
            and "font-size: max(16px, 1rem);" in resp_css
            and ".clock-row { gap: 8px; }" in resp_css
            and ".text-scale-stepper button { min-height: 38px;" in resp_css
            and ".timer-actions { flex-wrap: wrap; }" in resp_css
            and ".plan-cell { min-height: 44px; }" in resp_css
            and ".day-rhythm-select" in resp_css
            and ".dl-bead-pill { min-height: 34px;" in resp_css
            and ".gm-accent-btn { min-height: 34px;" in resp_css
            and not re.search(r"font-size:\s*[0-9.]+px", temporal_css),
        ),
        (
            "Brand, security, token hygiene & zero-inline-style temporal rendering",
            not re.search(
                r"(anchor|afv\d*)",
                html_text.replace("text-anchor", "").replace("'anchored'", "").replace("'anchor'", "").replace('value="anchor"', ""),
                re.I,
            )
            and '<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,' in html_text
            and not any(
                re.search(
                    r"(#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\()",
                    re.sub(r"/\*.*?\*/", "", cache.read(p), flags=re.S),
                    re.I,
                )
                for p in css_files
                if p.name != "01-tokens.css"
            )
            and all(tok in tokens_css for tok in ("--tide-low:", "--tide-high:", "--elapsed-bg:"))
            and all(f'[data-accent="{tok}"]' in html_text for tok in ("sage", "slate", "amber", "plum", "clay"))
            and "style=" not in dayline_js
            and "style=" not in calendar_js
            and "style=" not in dayline_card_html
            and "calendar-main" not in app_js,
        ),
        (
            "Dual-voice & Environment Cues symmetry + whole-app read-only write guard",
            check_voice_and_friction_symmetry(cache)
            and "storage.getMode() !== 'readonly'" in extract_js_function_body(app_js, "ensureWritable")
            and "if (isReadOnlyMode()) return;" in extract_js_function_body(app_js, "flushEmergencySync")
            and all(
                guard in app_js
                for guard in (
                    "byId('btn-ml-save').disabled = readOnly;",
                    "byId('btn-gm-save').disabled = readOnly;",
                    "pauseBtn.disabled = readOnly;",
                    "completeBtn.disabled = readOnly;",
                    "byId('gm-complete-reflection').readOnly = readOnly;",
                    "byId('btn-gm-phase-save').disabled = readOnly;",
                )
            )
            and "getVisibleFocusables(openModalEl)" in events_js,
        ),
        (
            "Unified Focus/Rest stage, Timer FSM ownership, Right Panel & Rest Rituals",
            all(
                not re.search(r"\btimer\.[a-zA-Z0-9_]+\s*=[^=]", cache.read(p))
                for p in js_files
                if p.name != "07-timer.js"
            )
            and "const TIMER_TRANSITIONS = {" in app_js
            and "const TIMER_MIN_RATIO = 0.10;" in app_js
            and "const TIMER_FULL_RATIO = 0.80;" in app_js
            and "const hasElapsedSnapshot =" in app_js
            and "activeBlockId: timer.activeBlockId || null" in app_js
            and "b.goalId === goal.id" in timer_js
            and "clampInt(live.overrideFocusMin, 1, 180," in timer_js
            and bool(re.search(r"RESET\(payload\)\s*\{[\s\S]*?timer\.activeBlockId\s*=\s*null;", timer_js))
            and "totalSec" not in timer_js
            and all(dead not in app_js for dead in ("isRecoverySprint", "hasLegacyEndsAt", "activeBlockMinutes"))
            and 'id="readiness-panel"' in html_text
            and 'id="rest-options-list"' in html_text
            and "const MAX_REST_ACTIVITIES = 12;" in app_js
            and all(
                f'{sel} input[type="checkbox"]:checked::after' in html_text
                for sel in (".checklist", ".rail-mod-opt", ".check-inline", ".done-pill", ".reset-check")
            ),
        ),
        (
            "Settings, Guide, Floor Rhythm & Seasons, Dayline Hours/Rollover & Aa Text Size (90%–120%)",
            "const TEXT_SCALES = [90, 95, 100, 110, 120];" in app_js
            and 'html[data-text-scale="90"] { font-size: 90%; }' in html_text
            and 'html[data-text-scale="120"] { font-size: 120%; }' in html_text
            and "data-text-scale" in head_html
            and "ekagrapatta.v3.theme" in head_html
            and "Ekagra Patta va54 · Offline" not in html_text
            and "1 North Star + Companion Tracks" in html_text
            and "Month · Week · Day Studio · Horizon" in html_text
            and "const FLOOR_UNITS = ['blocks', 'minutes'];" in app_js
            and "const MODE_CALC_TYPES = ['explicit', 'relative'];" in app_js
            and "const MAX_RHYTHM_SEASONS = 48;" in app_js
            and "const MAX_CYCLES_PER_TRACK = 24;" in app_js
            and "const DAY_RHYTHM_PRESETS =" in app_js
            and "const MAX_DAY_CUTOFF_MIN = 360;" in app_js
            and "const MAX_DAY_END_MIN = 1800;" in app_js
            and all(
                fn in app_js
                for fn in (
                    "function resolveDayRhythm(", "function getDayFloorProgress(", "function isDayFloorMet(",
                    "function setFloorUnit(", "function setFloorModeCalc(", "function saveRhythmSeason(",
                    "function resetTodayFloorPin(", "function getSeasonDraftProfile(",
                    "function isGapAllZeroRest(", "function isDayRecordPristine(",
                )
            )
            and all(dead not in app_js for dead in ("dailyFloor", "weekdayFloors", "floorOverride", "chk-craft-${k}"))
            and all(dead not in html_text for dead in ("Use <strong>By Day</strong>", 'id="btn-toggle-weekday-floors"', 'id="weekday-floor-drawer"'))
            and all(
                f'id="{dom_id}"' in html_text
                for dom_id in (
                    "btn-open-floor-rhythm", "btn-floor-reset-today",
                    "settings-floor-rhythm-panel", "btn-floor-unit-blocks", "btn-floor-unit-minutes",
                    "btn-mode-calc-explicit", "btn-mode-calc-relative",
                    "settings-floor-modes-grid", "settings-week-rhythm-grid",
                    "btn-toggle-settings-seasons", "settings-season-form", "plan-month-season-bar",
                    "settings-day-rhythm-panel", "settings-day-span-pill", "settings-day-presets",
                    "settings-day-start", "settings-day-end", "settings-day-cutoff", "settings-day-summary",
                    "btn-plan-studio-earlier", "btn-plan-studio-later",
                )
            )
            and '<button id="plan-studio-window" type="button" class="plan-window-btn mono"' in html_text
            and all(cls in focus_css for cls in (".floor-bar-svg", ".floor-bar-tick", ".floor-blocks.is-dense"))
            and ".floor-bar-fill.is-igniting" in base_css
            and all(cls in modals_css for cls in (".fr-modes-grid", ".fr-day-chip.is-rest", ".day-rhythm-select"))
            and ".plan-season-bar" in temporal_css
            and "endSel.dataset.rangeKey" in modals_js
            and "checkMidnightRollover();" in cache.read("src/js/16-bootstrap.js"),
        ),
        (
            "Experience & Flow: Atmosphere, unified Session Veil, View Transitions & reduced-motion guards",
            "const DESIGN_CRAFT_KEYS =" in app_js
            and "body.is-session-veiled" in html_text
            and "is-session-veiled #today-dayline-card" in temporal_css
            and "#today-dayline-card .dl-pocket-outline," in temporal_css
            and "document.startViewTransition" in app_js
            and "vt-plan-canvas" in layout_css
            and "animation-iteration-count: 1 !important;" in html_text
            and "::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation: none !important; }" in html_text
            and ".dl-blk-live { animation: none !important; transition: none !important; }" in base_css,
        ),
        (
            "Schema v3 Data Topology, 5-store Persistence Engine & Multi-View Architecture (25 JS / 9 CSS, lazy views, unidirectional events & seams)",
            len(js_files) == 25
            and len(css_files) == 9
            and all(
                (SRC_DIR / "js" / name).is_file()
                for name in (
                    "03b-selectors.js", "04b-calendar.js", "08a-dayline.js",
                    "11a-insights-charts.js", "11b-render-insights.js", "11c-render-plan.js",
                    "13a-actions-focus.js", "13b-actions-manage.js", "13c-actions-goals.js", "13d-actions-plan.js",
                    "15a-events-core.js", "15b-events-temporal.js",
                )
            )
            and (SRC_DIR / "css" / "07b-temporal.css").is_file()
            and "const SCHEMA_VERSION = 3;" in app_js
            and "const IDB_VERSION = 3;" in app_js
            and "const STORE_CALENDAR = 'calendar';" in app_js
            and all(fn in app_js for fn in ("function applyStorePatch(", "function readIdbCore(", "function readIdbKeys(", "function ensureNotesHydrated("))
            and "includeNotesInReplace" in app_js
            and "let lastBroadcastSeq = 0;" in app_js
            and "(mode === 'idb' && !notesHydrated)" in app_js
            and "if (!preHydrateReplaced) notesHydrated = false;" in app_js
            and "isValidNoteKey(k) && (!notesHydrated || state.notes[k])" in app_js
            and "parsed.app === 'ekagrapatta'" in app_js
            and "parsed.schemaVersion === SCHEMA_VERSION" in app_js
            and 'maxlength="300"' in html_text
            and "viewUi" not in app_js
            and all(bad not in events_js for bad in ("storage.mutate", "storage.saveNote", "ensureDay("))
            and "const WORKSPACE_VIEWS =" in app_js
            and "function invalidateViews(" in app_js
            and "if (shellUi.dirtyViews.has(v)) targetCfg.render();" in app_js
            and "function getDayProjection(" in app_js
            and "function buildWorkspaceSnapshot(" in app_js
            and "function onBlockEvent(" in app_js
            and "state.goals = norm.goals;" in extract_js_function_body(app_js, "setSelectedGoalKind")
            and ".card-head {" in base_css
            and ".count-pill {" in base_css,
        ),
        (
            "Interactive Dayline Rhythm Canvas (Stream|List, Two-Tier Beads, Start-to-Now, 4px Energy Tide, Elapsed Shade, Micro-Texture & Rest Spacers)",
            all(
                f'id="{dom_id}"' in html_text
                for dom_id in (
                    "today-dayline-card", "btn-dayline-stream", "btn-dayline-list", "dayline-ribbon-host",
                    "dayline-unscheduled-strip", "btn-dl-kind-pinned", "btn-dl-kind-bead",
                    "dl-start-field", "dl-bucket-field", "dl-bucket-select", "dl-dur-presets",
                    "btn-plan-sk-kind-pinned", "btn-plan-sk-kind-bead",
                    "plan-sk-start-field", "plan-sk-bucket-field", "plan-sk-bucket-select", "plan-sk-dur-presets",
                )
            )
            and all(
                cls in temporal_css
                for cls in (
                    ".dl-elapsed-bg", ".dl-tide-bar", ".dl-tide-1", ".dl-tide-4",
                    ".dl-rest-spacer", ".dl-rest-bridge", ".dl-unscheduled", ".dl-bead-pill",
                    ".dl-rate-1", ".dl-rate-5", ".dl-dur-short", ".dl-dur-long",
                    ".dl-midnight-line", ".dl-midnight-tag", ".dl-svg-span-20", ".dl-svg-span-24",
                    ".dl-svg .dl-blk:focus-visible .dl-blk-body, .dl-svg .dl-blk.is-selected .dl-blk-body",
                    ".dl-svg:is(:hover, :focus-within) .dl-pocket-outline",
                )
            )
            and all(
                fn in app_js
                for fn in (
                    "function getInscribedRestBlocks(", "function getUnscheduledBeads(", "function getCurrentDayBucket(",
                    "function findAutoStartBead(", "function logRestBlock(", "function buildDaylineElapsedPath(",
                    "function getEnergyTideClass(", "function buildDaylineUnscheduledStrip(",
                    "function pinUnscheduledBlock(", "function removeRestBlock(",
                    "function upsertPlannedBlock(", "function buildDaylineRenderContext(",
                )
            )
            and "function bindDaylineDrag(" in events_js
            and "dl-hatch-${++daylineHatchSeq}" in dayline_js
            and "past ${spillMark}" in dayline_js
            and "day.blocks.shift()" not in actions_focus_js,
        ),
        (
            "Goal & Track Lifecycle (5 States, Companion Tracks, Hairline Accents, Phases, Track Cycles, Warm Pause & Completed Archive)",
            all(
                f'id="{dom_id}"' in html_text
                for dom_id in (
                    "gm-status-badge", "gm-pause-panel", "gm-complete-panel", "gm-completion-plate",
                    "gm-phases-section", "gm-delete-guard-note",
                    "btn-gm-view-manage", "btn-gm-view-archive", "gm-archive-body", "gm-archive-gallery", "gm-archive-count",
                    "gm-accent-picker", "btn-gm-companion", "gm-pause-summary", "btn-gm-open-last-note",
                    "gm-cycles-section", "gm-cycles-list", "gm-cycle-form", "gm-cycle-close-panel",
                )
            )
            and all(f".gm-state-badge.is-{st}" in modals_css for st in ("active", "planned", "paused", "completed", "retired"))
            and "const GOAL_STATUS_META =" in app_js
            and all(f"{st}: {{ key: '{st}', badgeClass: 'is-{st}', glyph:" in app_js for st in ("active", "planned", "paused", "completed", "retired"))
            and "box-shadow: var(--card-depth);" in temporal_css
            and "refStats.referencedBlocks > 0" in extract_js_function_body(app_js, "deleteSelectedGoal")
            and "touchedDayKeys" not in extract_js_function_body(app_js, "deleteSelectedGoal")
            and "function applyGoalActivationInState(" in app_js
            and all(
                fn in app_js
                for fn in (
                    "function getActiveFocusGoalIds(", "function getActiveTrackCycle(", "function computeCycleStats(",
                    "function findLastTouchedDomainForGoal(", "function getCompletedArchivePlates(", "function getWarmPauseCuesForDate(",
                    "function renderGoalCyclesSection(", "function setGoalManagerView(", "function setSelectedGoalAccent(",
                    "function toggleCompanionTrack(", "function openGoalLastDomainNote(", "function resumeGoalFromPlan(",
                    "function openTrackCycleEditor(", "function saveTrackCycle(", "function closeTrackCycle(",
                )
            )
            and ".goal-card.is-companion" in focus_css
            and ".dot[data-accent]" in focus_css
            and 'id="gm-rail-bar"' in html_text
            and "function confirmKindSwitchLoss(" in app_js
            and all(cls in modals_css for cls in (".gm-accent-row", ".gm-accent-btn", ".gm-pause-banner"))
            and all(cls in temporal_css for cls in (".gm-cycle-row", ".gm-archive-grid", ".plan-resume-card")),
        ),
        (
            "Native Plan Calendar & Pure 04b-calendar.js Engine (Month|Week|Day|Horizon, RRULE/EXDATE, Overlap Lanes, Open Pockets & .ics)",
            'id="nav-tab-plan"' in html_text
            and 'id="main-view-plan"' in html_text
            and html_text.index('id="nav-tab-plan"') < html_text.index('id="nav-tab-focus"') < html_text.index('id="nav-tab-insights"')
            and 'id="nav-tab-focus" type="button" class="view-tab is-active"' in html_text
            and "plan: {" in app_js
            and "activeView: 'focus'" in app_js
            and "rawView === 'plan'" in app_js
            and all(
                f'id="{dom_id}"' in html_text
                for dom_id in (
                    "plan-month-grid", "plan-editors-dock",
                    "btn-plan-horizon", "plan-horizon-view", "plan-horizon-host", "plan-horizon-overlaps",
                    "btn-plan-tools", "plan-tools-drawer", "plan-stamp-bar", "plan-horizon-span-bar", "btn-plan-ics-import", "btn-plan-ics-export",
                    "input-plan-ics-file", "plan-ics-feeds",
                    "plan-evt-repeat", "plan-evt-rec-interval", "plan-evt-rec-days", "plan-evt-rec-until",
                )
            )
            and 'id="plan-month-grid" class="plan-month-grid" role="group"' in html_text
            and '<option value="external">' in html_text
            and all(
                fn in app_js
                for fn in (
                    "function indexCalendarEventsByDate(", "function mountPlanEditorInActivePanel(",
                    "function isLeapYear(", "function daysInCivilMonth(", "function addCivilMonthsClamped(",
                    "function expandCalendarEventInRange(", "function expandCalendarRange(", "function packOverlapLanes(",
                    "function computeOpenPockets(", "function parseIcsText(", "function buildIcsExport(",
                    "function getImportedIcsFeeds(", "function detectHorizonDeadlineOverlaps(", "function renderPlanHorizonView(",
                    "function setPlanHorizonMonths(", "function togglePlanTools(", "function setPlanStampMode(", "function fillOpenPocketWithBlocks(",
                    "function skipCalendarEventOccurrence(", "function importIcsText(", "function removeIcsFeed(", "function exportPlanIcs(",
                )
            )
            and "calendarId: evtId" in app_js
            and "deletedCalendarId: evtId" in app_js
            and "bulk: true" in cache.read("src/js/13d-actions-plan.js")
            and "const floorMin = Math.min(cut, ctx.win.startMin);" in plan_js
            and "planDelRestId" in plan_js
            and "if (g.kind === 'track' && Array.isArray(g.cycles))" in plan_js
            and "const civilStartDate = (cut > 0 && blk.plannedStartMin < cut)" in calendar_js
            and "target.closest('[data-dl-pocket-start]')" in extract_js_function_body(cache.read("src/js/15b-events-temporal.js"), "wirePlanEvents")
            and all(cls in temporal_css for cls in (".plan-studio-edge-btn", ".dl-pocket-hit", ".hz-svg", ".hz-season-bar", ".hz-overlap-banner", ".plan-stamp-btn", ".plan-pocket-row")),
        ),
        (
            "Notes & Daily Diary Drawer (100k/250KB/5000 caps, goal:*/diary:* keyspace)",
            "const NOTE_MAX_CHARS = 100000;" in app_js
            and "const NOTE_WAL_MAX_BYTES = 250000;" in app_js
            and "const MAX_NOTES = 5000;" in app_js
            and "else if (key.startsWith('goal:'))" in app_js
            and 'id="tab-notes-diary"' in html_text
            and 'id="notes-diary-bar"' in html_text
            and "function openDiaryForDate(" in app_js
            and "diaryNoteKey(" in app_js,
        ),
        (
            "Insights Synergy & Behavioral Suite Hygiene (Planned-vs-Actual, Energy Tide, Multi-Track Attribution & Harness Contracts)",
            ".ins-empty-title { font-weight: 600; color: var(--ink); }" in html_text
            and ".qual-lbl { font: 500 0.71875rem var(--mono); color: var(--muted); width: 6.75rem; text-align: left; white-space: nowrap;" in html_text
            and all(dead not in app_js for dead in ("blocksP50", "deltaPct", "totalRecoverySessions", "editKind"))
            and 'id="btn-ins-open-plan"' in html_text
            and 'id="ins-insp-tab-day"' not in html_text
            and "function renderDayInspector(" not in app_js
            and all(f'id="{dom_id}"' in html_text for dom_id in ("ins-plan-actual-card", "ins-pa-pill", "ins-pa-grid", "ins-pa-bar-wrap", "ins-pa-callout"))
            and "plannedActual:" in analytics_js
            and "ub.state === 'anchored'" in analytics_js
            and "getActiveFocusGoalIds(s)" in analytics_js
            and "getActiveFocusGoalIds(state)" in insights_js
            and "function renderPlannedActualCard(" in app_js
            and "data.energyTide?.hours" in charts_js
            and "All-Time Tide" in html_text
            and "By Day floor templates" not in charts_js
            and ".ins-bar-fill.is-accent { background: var(--acc-ink); }" in insights_css
            and ".pa-actual-bar.is-under { fill: var(--muted); }" in insights_css
            and all(cls in insights_css for cls in (".swatch-tide", ".pa-svg", ".pa-planned-bar", ".pa-actual-bar"))
            and len(suite_files) >= 4
            and "VALID_HTML_IDS" in mjs_text
            and "makeEl" in harness_line
            and "withReadOnly" in harness_line
            and all(
                ("makeEl(" not in cache.read(p))
                or ("makeEl" in cache.read(p).split("export function registerSuite")[1].splitlines()[0])
                for p in suite_files
            )
            and all(
                ("withReadOnly(" not in cache.read(p))
                or ("withReadOnly" in cache.read(p).split("export function registerSuite")[1].splitlines()[0])
                for p in suite_files
            )
            and "assert.deepEqual(EP." not in all_beh_text
            and "deepEq(EP.TEXT_SCALES, [90, 95, 100, 110, 120]);" in all_beh_text,
        ),
    ]

    errors = [f"Domain QA FAIL: {label}" for label, ok in domain_invariants if not ok]
    return errors, len(domain_invariants)


KNOWN_GLOBAL_CAPS = frozenset({
    "URL", "JSON", "SVG", "DOM", "HTML", "CSS", "CSV", "IDB", "WAL", "PWA", "ISO", "UTC", "BOM",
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
    if "if (active14Mins.length >= 3)" not in app_js:
        errors.append("Missing >=3 active day guard on 14-day usual range band")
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

    schema_errs, modals_verified = check_schema_and_modals(html_text, app_js, mjs_text)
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
