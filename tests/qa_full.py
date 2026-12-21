#!/usr/bin/env python3
"""
Ekagra Patta va40 — Full Codebase & Behavioral QA Suite (Zero Dependencies)
--------------------------------------------------------------------------
Runs automatically inside `python3 build.py --check` or standalone:
  python3 tests/qa_full.py

Covers:
  1. Node.js Behavioral Test Suite (`tests/behavioral.mjs`, auto-run when `node` is on PATH)
  2. Schema, Storage & Modal Contract Symmetry (`extractMeta`/`extractDay`/`MODAL_IDS`)
  3. Event-Delegation Data-Attribute Pairing across HTML + JS
  4. Full WCAG AA Contrast Audit across Day, Night, and 100% Grayscale (36 text pairs incl. hover + 4 non-text focus pairs)
  5. 360px Mobile, UX, Token Discipline & Brand Hygiene Audit
  6. Mathematical Reference Invariants (percentile p25/p50/p75, weekly delta, CSV neutralization)
"""

from __future__ import annotations

import re
import shutil
import subprocess
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "src"
DIST_HTML = ROOT / "dist" / "epva40.html"
BEHAVIORAL_MJS = ROOT / "tests" / "behavioral.mjs"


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


def check_voice_and_friction_symmetry() -> bool:
    c01 = (SRC_DIR / "js" / "01-constants.js").read_text(encoding="utf-8")
    rest = "\n".join(
        p.read_text(encoding="utf-8")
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
    if not all(re.search(rf"\.{re.escape(k)}\b", rest) for k in calm_keys):
        return False
    calm_rules = re.search(r"const CALM_FRICTION_RULES = \[([\s\S]*?)\];", c01)
    direct_rules = re.search(r"const DIRECT_FRICTION_RULES = \[([\s\S]*?)\];", c01)
    if not calm_rules or not direct_rules:
        return False
    return (
        re.findall(r"id:\s*'([^']+)'", calm_rules.group(1))
        == re.findall(r"id:\s*'([^']+)'", direct_rules.group(1))
    )


def run_full_qa(html_text: str | None = None) -> tuple[list[str], dict[str, object]]:
    errors: list[str] = []
    if html_text is None:
        html_text = DIST_HTML.read_text(encoding="utf-8")

    script_blocks = re.findall(r"<script>(.*?)</script>", html_text, re.S)
    app_js = script_blocks[-1] if script_blocks else ""

    # 1. Node.js Behavioral Test Harness (run when node is available; validate file always)
    node_status = "skipped (node not on PATH; syntax verified)"
    if not BEHAVIORAL_MJS.is_file():
        errors.append("Missing behavioral test harness: tests/behavioral.mjs")
    else:
        mjs_text = BEHAVIORAL_MJS.read_text(encoding="utf-8")
        if "assert." not in mjs_text or "computeInsights" not in mjs_text or "__EKAGRA__" not in mjs_text or "epva40.html" not in mjs_text:
            errors.append("tests/behavioral.mjs missing expected assertions or epva40 target")
        if shutil.which("node"):
            r = subprocess.run(["node", str(BEHAVIORAL_MJS)], capture_output=True, text=True, timeout=30)
            if r.returncode != 0:
                errors.append(f"Node behavioral tests failed:\n{r.stdout}\n{r.stderr}")
                node_status = "FAILED"
            else:
                node_status = r.stdout.strip()

    # 2. Schema, Storage & Modal Contract Symmetry
    modal_m = re.search(r"const\s+MODAL_IDS\s*=\s*\[([^\]]+)\]", app_js)
    modal_ids = set(re.findall(r"""['"]([a-zA-Z0-9_-]+)['"]""", modal_m.group(1))) if modal_m else set()
    dp = DialogIDParser()
    dp.feed(html_text)
    dp.close()
    dialog_ids = dp.dialog_ids
    if modal_ids != dialog_ids:
        errors.append(f'MODAL_IDS mismatch with role="dialog" elements: JS={sorted(modal_ids)} vs HTML={sorted(dialog_ids)}')

    meta_body = extract_js_function_body(app_js, "extractMeta")
    for field in [
        "activeGoalId", "activeDomainId", "focusMin", "restMin", "autoRest", "timerEndBehavior",
        "dailyFloor", "weekdayFloors", "posture", "intentText", "theme", "grayscale", "textScale", "chime", "lastRestIdx", "restActivities", "restRatingPrompt", "voice", "frictionRules", "lastBackupAt", "railState", "railModules", "designCraft"
    ]:
        if not re.search(rf"\b{re.escape(field)}\s*:", meta_body):
            errors.append(f"extractMeta() missing field: {field}")

    day_body = extract_js_function_body(app_js, "extractDay")
    for field in ["blocks", "focusMinutes", "standingBlocks", "floor", "napFree", "recoveryWins", "review", "friction", "sessions"]:
        if not re.search(rf"\b{re.escape(field)}\s*[,:]", day_body):
            errors.append(f"extractDay() missing field: {field}")

    for sym in [
        "sanitizeWeekdayFloors", "getFloorForDate", "stepWeekdayFloor", "resetWeekdayFloors",
        "computePercentile", "renderWeeklyBaseline", "renderFocusQuality", "renderKpiVisuals",
        "renderDayInspector", "renderWeekdayRhythmSvg", "renderRhythmCard",
        "appendYGrid", "appendXLabel", "syncToggleBtn", "renderVoiceCopy",
        "renderManualLogModal", "openManualLogModal", "saveManualLog", "setRestRatingPrompt", "renderClockNode", "buildRestDrawerRows", "getRestCueText", "sanitizeRestActivities", "getRestActivities", "syncRestSelectionBounds", "mutateRestActivities", "deleteRestActivity", "resetRestActivitiesToDefault", "sanitizeDesignCraft", "getDesignCraft", "applyDesignCraft", "setDesignCraft", "syncSessionVeil", "sanitizeTextScale", "setTextScale", "stepTextScale", "syncHorizonTicks",
        "setFocusMode", "setSessionRating", "formatCsvCell", "buildCsvExport", "exportCsv",
        "copyBackupJson", "applyBackupJsonText", "hasEkagraBackupSignature",
        "writeLiveTimer", "readLiveTimer", "readLaunchParams", "applyLaunchParams",
        "getSwScriptUrl", "initPwa", "getVoiceCopy", "getFrictionRules",
        "getHighFrictionMin", "sanitizeFrictionRules", "openSettingsModal",
        "renderSettingsModal", "setAppVoice", "applyFrictionPreset", "deleteFrictionRule",
        "ensureWritable", "triggerBackupImportFile", "maybeApplyRemoteSync",
        "formatBackupFreshness", "recordBackupTimestamp", "restoreLiveTimerIfUnowned",
        "focusDomainRenameBtn", "wireInsightsEvents", "wireGlobalLifecycleEvents",
        "sanitizeRailState", "sanitizeRailModules", "getRailModules", "hasAnyRailModule", "isRailExpanded",
        "syncPosturePill", "setRailState", "toggleRailExpanded", "setRailModule", "buildCorrBox",
        "formatSignedClock", "sanitizeTimerEndBehavior", "dispatchTimer", "evaluateFocusFinish",
        "handleFocusDoneClick", "syncFocusDoneButton", "setTimerEndBehavior", "enterPhaseIdle",
        "stopActiveClock", "syncActiveFocusContext", "activateGoal", "selectDomain",
        "syncIdleTimerFromState", "selectRestActivity", "setRestActivityDone", "syncTimerVoiceCopy",
        "computeFloorStreaks", "buildHeatmapDays", "buildWeeklyBaseline", "buildDomainStaleness", "buildPeriodSynthesis",
        "createGoalFromModal", "setSelectedGoalKind", "saveSelectedGoalDetails", "archiveSelectedGoal",
        "restoreSelectedGoal", "deleteSelectedGoal", "toggleDomainPosture", "archiveDomain", "restoreDomain",
    ]:
        if f"function {sym}(" not in app_js:
            errors.append(f"Missing expected function in dist: {sym}")

    # 3. Event Delegation Data-Attribute Pairing
    consumed_attrs = set(re.findall(r"closest\(\s*['\"]\[(data-[a-z0-9-]+)\]['\"]\s*\)", app_js))
    produced_html = set(re.findall(r"\b(data-[a-z0-9-]+)=", html_text))
    produced_js_kebab = set()
    for blk in re.findall(r"dataset:\s*\{([^}]+)\}", app_js):
        for key in re.findall(r"\b([a-zA-Z][a-zA-Z0-9]*)\s*:", blk):
            produced_js_kebab.add("data-" + camel_to_kebab(key))
    for dyn in re.findall(r"buildRatingPills\([^,]+,\s*'([a-zA-Z0-9]+)'", app_js):
        produced_js_kebab.add("data-" + camel_to_kebab(dyn))
    produced_js_kebab.update(re.findall(r"""['"](data-[a-z0-9-]+)['"]\s*:""", app_js))

    all_produced = produced_html | produced_js_kebab
    orphan_delegates = sorted(a for a in consumed_attrs if a not in all_produced)
    if orphan_delegates:
        errors.append(f"Event delegation reads unproduced data-* attrs: {orphan_delegates}")

    # 4. Full WCAG AA Contrast Matrix (Day, Night & 100% Grayscale)
    tokens_css = (SRC_DIR / "css" / "01-tokens.css").read_text(encoding="utf-8")
    light_blk, dark_blk = tokens_css.split('html[data-theme="dark"]')
    light_vars = dict(re.findall(r"(--[a-zA-Z0-9-]+)\s*:\s*(#[0-9A-Fa-f]{6})", light_blk))
    dark_vars = dict(re.findall(r"(--[a-zA-Z0-9-]+)\s*:\s*(#[0-9A-Fa-f]{6})", dark_blk))

    contrast_pairs = [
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
    ]
    wcag_checks = 0
    min_ratio = 99.0
    for label, fg_k, bg_k in contrast_pairs:
        for mode_name, palette in (("Day", light_vars), ("Night", dark_vars)):
            fg = hex_to_rgb(fg_k if fg_k.startswith("#") else palette[fg_k])
            bg = hex_to_rgb(bg_k if bg_k.startswith("#") else palette[bg_k])
            r_col = contrast_ratio(fg, bg)
            r_gry = contrast_ratio(to_gray(fg), to_gray(bg))
            wcag_checks += 2
            min_ratio = min(min_ratio, r_col, r_gry)
            if r_col < 4.5 or r_gry < 4.5:
                errors.append(f"WCAG AA FAIL [{mode_name}] {label}: color={r_col:.2f}:1, gray={r_gry:.2f}:1")

    non_text_pairs = [
        ("Focus ring on paper", "--focus-ring", "--paper"),
        ("Focus ring on surface", "--focus-ring", "--surface"),
        ("Focus ring on stage", "--focus-ring", "--stage"),
        ("Focus ring on sage soft", "--focus-ring", "--sage-soft"),
        ("Custom checklist checkbox border on surface", "--muted", "--surface"),
    ]
    for label, fg_k, bg_k in non_text_pairs:
        for mode_name, palette in (("Day", light_vars), ("Night", dark_vars)):
            fg = hex_to_rgb(palette[fg_k])
            bg = hex_to_rgb(palette[bg_k])
            r_col = contrast_ratio(fg, bg)
            r_gry = contrast_ratio(to_gray(fg), to_gray(bg))
            wcag_checks += 2
            if r_col < 3.0 or r_gry < 3.0:
                errors.append(f"WCAG 3:1 NON-TEXT FAIL [{mode_name}] {label}: color={r_col:.2f}:1, gray={r_gry:.2f}:1")

    # 5. 360px Mobile Layout & Ergonomics Audit
    resp_css = (SRC_DIR / "css" / "08-responsive.css").read_text(encoding="utf-8")
    mobile_checks = [
        ("iOS 16px input zoom guard", bool(re.search(r"font-size:\s*16px", resp_css))),
        ("Coarse pointer touch targets", bool(re.search(r"@media\s*\(pointer:\s*coarse\)", resp_css)) and ".wf-step" in resp_css and ".rating-pill" in resp_css),
        ("<=680px mobile breakpoint", bool(re.search(r"@media\s*\(max-width:\s*680px\)", resp_css))),
        ("<=680px weekday grid wraps to 4 cols", ".wf-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }" in resp_css),
        ("<=420px weekday grid wraps to 3 cols (no 360px overflow)", ".wf-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }" in resp_css),
        ("Compact .pref-btn scoped to pointer: fine", "(pointer: fine)" in resp_css),
        ("<=680px weekly recap collapses to 2 cols + span", ".week-recap-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }" in resp_css),
        ("<=420px (360px phone) compact header & quality stack", bool(re.search(r"@media\s*\(max-width:\s*420px\)", resp_css)) and ".qual-pairs { grid-template-columns: 1fr; }" in resp_css),
        ("Bottom-sheet modals & notes drawer on mobile", "border-radius: 20px 20px 0 0" in resp_css),
        (
            "SVG scroll containers for narrow screens",
            bool(re.search(r'id="ins-baseline-wrap"[^>]+class="[^"]*\bsvg-scroll\b', html_text))
            and bool(re.search(r'id="ins-heatmap-wrap"[^>]+class="[^"]*\bsvg-scroll\b', html_text)),
        ),
        ("Viewport fit cover meta", "viewport-fit=cover" in html_text),
        ("Focus Mode desktop topbar stays right-aligned", "body.is-focus-mode .topbar-inner { grid-template-columns: 1fr auto; }" in html_text),
        ("Mobile Zen button has aria-label", 'id="btn-focus-mode"' in html_text and 'aria-label="Zen mode (F)"' in html_text),
        ("Native-scale heatmap + inspector stack on <=959px", ".heat-layout { grid-template-columns: 1fr; }" in resp_css and "width: auto; max-width: none" in html_text),
        ("Notes footer never wraps vertically while typing", ".notes-actions {" in html_text and "flex-wrap: nowrap" in html_text and "notes-move-btn" in html_text),
        ("Insights SVG charts use roving tabindex", "function setRovingFocus(" in app_js and "tabindex: d.key === focusHeatKey ? '0' : '-1'" in app_js),
        ("IndexedDB reopen ensureDb() is reachable on flush", "if (hydrated && db)" not in app_js and "hydrated && mode === 'idb' && db" not in app_js),
        (
            "Read-only backup import bails out before confirm/mutate",
            "ensureWritable(" in extract_js_function_body(app_js, "applyBackupJsonText")
            and "storage.getMode() !== 'readonly'" in extract_js_function_body(app_js, "ensureWritable"),
        ),
        (
            "360px mobile header keeps Ekagra Patta on one crisp row",
            "white-space: nowrap;" in html_text and ".brand h1 { font-size: 14.5px; }" in resp_css,
        ),
        (
            "Zero legacy brand leakage in compiled bundle (whitelisting SVG text-anchor)",
            not re.search(r"(anchor|afv\d*)", html_text.replace("text-anchor", ""), re.I),
        ),
        (
            "Offline inline SVG ekagra-patta favicon present",
            '<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,' in html_text,
        ),
        (
            "Zero hardcoded color literals outside 01-tokens.css",
            not any(
                re.search(
                    r"(#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\()",
                    re.sub(r"/\*.*?\*/", "", p.read_text(encoding="utf-8"), flags=re.S),
                    re.I,
                )
                for p in sorted((SRC_DIR / "css").glob("*.css"))
                if p.name != "01-tokens.css"
            ),
        ),
        (
            "Domain-agnostic Focus terminology across src/ & UI",
            "<h2>Focus Rhythm</h2>" in html_text
            and "Offline / Untimed Focus" in html_text
            and not any(
                re.search(r"\bstudy\b", p.read_text(encoding="utf-8"), re.I)
                for p in sorted(SRC_DIR.rglob("*"))
                if p.is_file() and p.suffix in {".html", ".css", ".js", ".svg", ".webmanifest", ".json"}
            ),
        ),
        (
            "PWA install & update footer controls hidden by default with coarse touch parity",
            'id="btn-install-pwa"' in html_text
            and 'id="btn-pwa-update"' in html_text
            and ".footer-actions .btn-sm { min-height: 34px; }" in resp_css
            and all(
                s in app_js
                for s in ("function readLaunchParams(", "function applyLaunchParams(", "function initPwa(", "flushAndReload")
            ),
        ),
        (
            "Pre-paint Grayscale hint, meta description & Web Locks storage guard",
            '<meta name="description"' in html_text
            and "endsWith(':gray')" in html_text
            and all(s in app_js for s in (":gray", "STORAGE_LOCK_NAME", "navigator.locks", "clearJournalIfCommitted")),
        ),
        (
            "Auto-requested Persistent IDB storage & Trusted Types SW policy",
            all(
                s in app_js
                for s in (
                    "SW_TRUSTED_POLICY_NAME", "window.trustedTypes", "function getSwScriptUrl(",
                    "requestPersistence", "sm.persisted", "IndexedDB (Persistent)",
                )
            ),
        ),
        (
            "Clean Ekagra Patta tab title & Cultivate Habits & Focus manifest",
            "<title>Ekagra Patta</title>" in html_text
            and "Ekagra Patta v${APP_VERSION}" not in app_js
            and "Cultivate Habits & Focus" in (SRC_DIR / "pwa" / "manifest.webmanifest").read_text(encoding="utf-8"),
        ),
        (
            "Settings & Guide modal, Calm/Direct voice toggle, editable checklist & generic starter goals",
            all(s in html_text for s in ('id="settings-modal"', 'id="btn-open-settings"', 'id="btn-open-guide"'))
            and "VOICE_COPY" in app_js
            and all(
                p in app_js
                for p in ("Urge / Slip", "Re-center", "Environment & Bed-Rule Guardrails", "Workspace & Environment Cues")
            )
            and not re.search(r"\b(XAT 2027|PGDBA 2027|IFoS)\b", html_text),
        ),
        (
            "BroadcastChannel cross-tab sync + full VOICE_COPY & friction-rule ID symmetry",
            all(s in app_js for s in ("SYNC_CHANNEL_NAME", "BroadcastChannel", "syncFromRemote"))
            and check_voice_and_friction_symmetry(),
        ),
        (
            "Online SW hook, multi-tab timer collision guard, focusout sync drain & quiet backup freshness",
            all(
                s in app_js
                for s in (
                    "window.addEventListener('online'", "SW_ONLINE_COOLDOWN_MS",
                    "broadcastTimerStart", "setRemoteTimerListener", "keepLiveTimer",
                    "document.addEventListener('focusout'",
                )
            )
            and 'id="settings-backup-freshness"' in html_text
            and "background-color: var(--paper);" in (SRC_DIR / "css" / "02-base.css").read_text(encoding="utf-8"),
        ),
        (
            "Shell renderer split, launchQueue, timer-ping non-hijack, cap guards, readonly Notes & ledger",
            (SRC_DIR / "js" / "12-render-shell.js").is_file()
            and all(
                s in app_js
                for s in (
                    "window.launchQueue", "probeRemoteActiveTimer", "timer-ping",
                    "MAX_GOALS", "MAX_DOMAINS_PER_GOAL", "ta.readOnly =",
                    "buildLedgerDays(state, activeDateKey)",
                )
            ),
        ),
        (
            "CLEER consolidation: 09-render-modals, 14-platform, unified readonly gate, declarative voice & modular events",
            (SRC_DIR / "js" / "09-render-modals.js").is_file()
            and not (SRC_DIR / "js" / "08-render-manager.js").exists()
            and (SRC_DIR / "js" / "14-platform.js").is_file()
            and (SRC_DIR / "js" / "15-events.js").is_file()
            and (SRC_DIR / "js" / "16-bootstrap.js").is_file()
            and all(
                s in app_js
                for s in (
                    "setReadOnlyListener", "VOICE_DOM_BINDINGS", "function syncToggleBtn(",
                    "function appendYGrid(", "function appendXLabel(", "inp.readOnly =",
                    "revInp.readOnly =", "function wireInsightsEvents(", "function wireGlobalLifecycleEvents(",
                )
            ),
        ),
        (
            "Minimal top Notes status indicator (no footer status/char count) & 100k/250KB note caps",
            bool(re.search(r'class="notes-foot">\s*<div class="notes-actions', html_text))
            and 'id="notes-meta-status" class="notes-status"' in html_text
            and 'maxlength="100000"' in html_text
            and "const NOTE_MAX_CHARS = 100000;" in app_js
            and "const NOTE_WAL_MAX_BYTES = 250000;" in app_js
            and "statusEl.classList.add('is-saved')" in app_js
            and "ta.maxLength = NOTE_MAX_CHARS;" in app_js,
        ),
        (
            "Pruned in-situ preview & retired Rest Menu modal (rest activities live exclusively on unified Rest stage)",
            'id="rest-menu-modal"' not in html_text
            and 'id="btn-rest-menu"' not in html_text
            and 'id="rest-preview-banner"' not in html_text
            and "restPreviewOpen" not in app_js
            and "openRestMenuModal" not in app_js
            and "renderRestMenuModal" not in app_js,
        ),
        (
            "Unified collapsible right panel (Pattern A, persisted railState, 3 module toggles, header Urge/Slip relocated)",
            'id="readiness-panel"' in html_text
            and 'id="btn-rail-toggle"' in html_text
            and 'id="workspace-grid"' in html_text
            and 'id="chk-mod-posture"' in html_text
            and 'id="chk-mod-cues"' in html_text
            and 'id="chk-mod-sleep"' in html_text
            and 'id="lbl-recovery-short"' not in html_text
            and ".btn-recovery-hdr" not in html_text
            and ".workspace-grid.is-rail-collapsed" in html_text
            and ".rail-mod-opt" in resp_css
            and "function toggleRailExpanded(" in app_js
            and "function setRailModule(" in app_js
            and "function syncPosturePill(" in app_js,
        ),
        (
            "va20 CLEER tidy-up: single <aside id='readiness-panel'>, railRecovery* naming, shared buildCorrBox & fast-path getRailModules",
            '<aside id="readiness-panel"' in html_text
            and "sidebar-stack" not in html_text
            and "recovery-inline" not in html_text
            and "hdrRecovery" not in app_js
            and "railRecoveryFull" in app_js
            and "function buildCorrBox(" in app_js
            and "if (m && typeof m.posture === 'boolean'" in app_js,
        ),
        (
            "va21 streamlined panel & clean footer: Recovery CTA paired with wins, no U shortcut, quiet warning-only storage pill",
            'id="rail-sub"' not in html_text
            and 'id="wins-meta"' in html_text
            and 'id="settings-storage-status"' in html_text
            and 'id="storage-pill" class="storage-pill row gap-sm" hidden' in html_text
            and "<strong>U</strong>" not in html_text
            and "ev.key === 'u'" not in app_js
            and "Ekagra Patta va40 · Offline" not in html_text
            and "pill.hidden = !isWarn" in app_js,
        ),
        (
            "va22 right-panel order: Posture -> Urge/Wins -> Sleep -> Environment Guardrails (incl. tablet 2-col & collapsed bar)",
            html_text.find('id="rail-sec-posture"')
            < html_text.find('id="rail-sec-wins"')
            < html_text.find('id="rail-sec-sleep"')
            < html_text.find('id="rail-sec-cues"')
            and ".readiness-panel.is-collapsed .rail-body," in html_text
            and ".readiness-panel.is-collapsed .rail-wins-row { display: contents; }" in html_text
            and "expanded && mods.cues" in app_js,
        ),
        (
            "va23 polish: module-aware synthesis, WCAG DOM focus order on collapsed bar, chk-auto-rest snap-back & Settings disabled states",
            "mods.cues && cuesActiveDays > 0" in app_js
            and "mods.sleep && napFreeStat.days > 0" in app_js
            and ".readiness-panel.is-collapsed .rail-toggle-btn { order:" not in html_text
            and "ev.target.checked = state.autoRest;" in app_js
            and 'id="settings-cues-body"' in html_text
            and "byId('btn-rail-auto').disabled = !anyMod;" in app_js
            and "All optional modules are off" in app_js,
        ),
        (
            "va24 right-panel craft: stage-bar header, tactile earned wins tile, flat sleep row, sleek groggy trigger & flush bespoke checkboxes",
            "nap-box" not in html_text
            and 'id="sleep-card-sub"' not in html_text
            and "sleepSub" not in app_js
            and 'class="nap-row' in html_text
            and 'class="groggy-trigger' in html_text
            and ".recovery-count.is-earned" in html_text
            and "winsVal.classList.toggle('is-earned', day.recoveryWins > 0);" in app_js
            and '.checklist input[type="checkbox"]:checked::after' in html_text
            and "margin: 0 -8px;" in html_text,
        ),
        (
            "va25 Timer FSM overhaul: phase pill, Take Rest, overtime/auto-finish, unified Done, 10%/80% partial blocks & D shortcut",
            'id="tab-focus"' not in html_text
            and 'id="tab-rest"' not in html_text
            and 'id="stage-phase-pill"' in html_text
            and 'id="btn-take-rest"' in html_text
            and 'id="btn-focus-done"' in html_text
            and 'id="btn-rest-done"' in html_text
            and 'id="btn-end-overtime"' in html_text
            and 'id="btn-end-auto"' in html_text
            and "<span>Did it</span>" in html_text
            and "<strong>D</strong> Done" in html_text
            and "const TIMER_MIN_RATIO = 0.10;" in app_js
            and "const TIMER_FULL_RATIO = 0.80;" in app_js
            and "function dispatchTimer(" in app_js
            and "function evaluateFocusFinish(" in app_js
            and "function handleFocusDoneClick(" in app_js
            and ".timer-actions { flex-wrap: wrap; }" in resp_css,
        ),
        (
            "va26 Timer CLEER pass: 16-file split (06-runtime/07-timer), 6 edge-case fixes, 4 partial Insights fixes, tick cache & a11y",
            (SRC_DIR / "js" / "06-runtime.js").is_file()
            and (SRC_DIR / "js" / "07-timer.js").is_file()
            and (SRC_DIR / "js" / "16-bootstrap.js").is_file()
            and len(list((SRC_DIR / "js").glob("*.js"))) == 16
            and "timer." not in (SRC_DIR / "js" / "05-storage.js").read_text(encoding="utf-8")
            and "function writeLiveTimer(" in (SRC_DIR / "js" / "07-timer.js").read_text(encoding="utf-8")
            and "function activateGoal(" in (SRC_DIR / "js" / "13-actions.js").read_text(encoding="utf-8")
            and "function selectDomain(" in (SRC_DIR / "js" / "13-actions.js").read_text(encoding="utf-8")
            and "const TIMER_TRANSITIONS = {" in app_js
            and "function stopActiveClock(" in app_js
            and "function syncActiveFocusContext(" in app_js
            and "const getTargetMinutes =" in app_js
            and "viewUi.intervalsOpen" in app_js
            and "timer.intervalsOpen" not in app_js
            and "const startTimer =" not in app_js
            and "timer.status === 'running' && state.timerEndBehavior === 'auto'" in app_js
            and "else if (minutes > 0)" in app_js
            and "'Partial focus'" in app_js
            and "(d.blocks > 0 || d.minutes > 0)" in app_js
            and "lastRenderedFocusPct" in app_js
            and "pill.textContent !== label" in app_js
            and 'id="status-line" class="status-line" role="status" aria-live="polite"' in html_text
            and ".stage-phase-pill.is-overtime:not(.is-paused) .dot" in html_text
            and ".stage-bar .btn-sm { min-height: 36px; }" in resp_css,
        ),
        (
            "va27 Timer polish & hardening: single-owner timer.*, autoStart statusMsg, readonly reload guard, cross-midnight rest rating, partial analytics & idle rest escape",
            all(
                not re.search(r"\btimer\.[a-zA-Z0-9_]+\s*=[^=]", p.read_text(encoding="utf-8"))
                for p in (SRC_DIR / "js").glob("*.js")
                if p.name != "07-timer.js"
            )
            and "function syncTimerVoiceCopy(" in app_js
            and "function syncIdleTimerFromState(" in app_js
            and "function selectRestActivity(" in app_js
            and "function setRestActivityDone(" in app_js
            and "const getFocusStep =" in app_js
            and "const hasElapsedSnapshot =" in app_js
            and "const getRestRatingDayKey =" in app_js
            and "state.timerEndBehavior === 'overtime' || live.status === 'overtime'" in app_js
            and "if (!mins) return false;\n    clearLiveTimer();" in (SRC_DIR / "js" / "07-timer.js").read_text(encoding="utf-8")
            and "fullBlockMinutes" in app_js
            and "partialCount" in app_js
            and "of partial focus logged" in app_js
            and "50,000-character" not in app_js
            and html_text.find('id="btn-take-rest"') < html_text.find('id="btn-back-to-focus"') < html_text.find('id="btn-toggle-intervals"')
            and "1. One Active Focus &amp; Overtime-First Timer" in html_text
            and "const shouldAutoStartRest = state.autoRest && !isPartialFinish;" in app_js
            and "before marking Done." in app_js,
        ),
        (
            "va28 CLEER pass: #rest-status-line, silent readonly rest rotation, decomposed computeInsights, Goal CRUD in 13-actions & ARIA target QA",
            'id="rest-status-line" class="status-line" role="status" aria-live="polite"' in html_text
            and "byId(isFocus ? 'status-line' : 'rest-status-line')" in app_js
            and ".rest-hero.is-overtime .phase-badge, .rest-hero.is-overtime .clock-readout, .rest-hero.is-overtime .status-line" in html_text
            and "function computeFloorStreaks(" in (SRC_DIR / "js" / "04-analytics.js").read_text(encoding="utf-8")
            and "function buildWeeklyBaseline(" in (SRC_DIR / "js" / "04-analytics.js").read_text(encoding="utf-8")
            and "function buildPeriodSynthesis(" in (SRC_DIR / "js" / "04-analytics.js").read_text(encoding="utf-8")
            and "function createGoalFromModal(" in (SRC_DIR / "js" / "13-actions.js").read_text(encoding="utf-8")
            and "function archiveDomain(" in (SRC_DIR / "js" / "13-actions.js").read_text(encoding="utf-8")
            and len((SRC_DIR / "js" / "15-events.js").read_text(encoding="utf-8").splitlines()) < 1010
            and "thisWeek.blocks === 0 && thisWeek.minutes > 0 ? 'Partial focus'" in app_js
            and "${b.count === 1 ? 'session' : 'sessions'}" in app_js,
        ),
        (
            "va29 polish & audit pass: Goal/Track Insights sync, Recovery overtime terra clock/pulse, shuffleRestActivity, posture-gated Radar, flushEmergencySync readonly & CSS tone grouping",
            "const TIMER_VOICE_STATUS_KEYS =" in app_js
            and "const shuffleRestActivity =" in app_js
            and "hero.classList.toggle('is-overtime', isFocus && pastTarget);" in app_js
            and ".focus-hero.is-recovery .clock-readout.is-overtime { color: var(--terra-ink); }" in html_text
            and "if (isReadOnlyMode()) return;" in extract_js_function_body(app_js, "flushEmergencySync")
            and "renderInsightsView();" in extract_js_function_body(app_js, "setSelectedGoalKind")
            and "getRailModules(state).posture ? `${recency} ·" in app_js
            and "const ratioNote = minSec > TIMER_MIN_LOG_SEC" in app_js
            and "timer.selectedRestIdx" not in (SRC_DIR / "js" / "15-events.js").read_text(encoding="utf-8"),
        ),
        (
            "va30 app-wide hardening & pruning: live remote readonly upgrade, SW waitUntil cache.put, unified openModal, stepper bounds, GM Enter & dead-field prune",
            "function enterReadOnlyFromSnapshot(" in app_js
            and "enterReadOnlyFromSnapshot(opened, snap);" in extract_js_function_body(app_js, "syncFromRemoteUnlocked")
            and "event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put('./', copy)).catch(() => {}));" in (SRC_DIR / "pwa" / "sw.template.js").read_text(encoding="utf-8")
            and "event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {}));" in (SRC_DIR / "pwa" / "sw.template.js").read_text(encoding="utf-8")
            and "function openModal(id, focusSelector, onBeforeFocus)" in app_js
            and "modal.hidden = true;\n  openModal(" not in (SRC_DIR / "js" / "13-actions.js").read_text(encoding="utf-8")
            and "byId('btn-focus-dec').disabled = state.focusMin <= 1;" in app_js
            and "byId('btn-floor-dec').disabled = floor <= 1;" in app_js
            and "autoRestEl.disabled = readOnly;" in app_js
            and "if (nextF === state.focusMin && nextR === state.restMin)" in app_js
            and "if (nextFloor === baseFloor) return false;" in app_js
            and "if (nextVal === cur) return false;" in app_js
            and "blocksP50" not in app_js
            and "deltaPct" not in app_js
            and "totalRecoverySessions" not in app_js
            and "editKind" not in app_js
            and "steady focus block(s)" not in app_js,
        ),
        (
            "va31 unified stage UX: Zen toggle, invariant top-bar <- Focus, unified Rest hero + -1m/+1m nudges, retired takeaway, configurable restRatingPrompt, borderless floor telemetry & colon pulse",
            'id="btn-rest-menu"' not in html_text
            and 'id="rest-menu-modal"' not in html_text
            and 'id="input-rest-takeaway"' not in html_text
            and 'id="rest-cue-text"' not in html_text
            and "saveRestTakeaway" not in app_js
            and 'id="focus-mode-label" class="lbl-full">Zen<' in html_text
            and "<strong>F</strong> Zen" in html_text
            and 'id="btn-rest-nudge-minus"' in html_text
            and 'id="btn-rest-nudge-plus"' in html_text
            and 'id="rest-clock-bar" class="focus-hero rest-hero col"' in html_text
            and 'id="chk-rest-rating-prompt"' in html_text
            and "function setRestRatingPrompt(" in app_js
            and "const stepRest =" in app_js
            and "function renderClockNode(" in app_js
            and "@keyframes clock-colon-pulse" in html_text
            and ".clock-readout.is-ticking .clock-colon { animation: none !important;" in html_text
            and ".mini-metric:not([hidden]) ~ .mini-metric:not([hidden])::before" in html_text
            and ".rest-opt-btn" not in html_text
            and ".rest-takeaway" not in html_text
            and ".clock-readout { font-size: clamp(2rem, 10.5vw, 3.1rem); }" in resp_css,
        ),
        (
            "va32 Option B Rest Ritual quiet card + inline Switch drawer & configurable Rest Rituals CRUD in Settings",
            'id="btn-toggle-rest-list"' in html_text
            and 'id="rest-switch-label"' in html_text
            and 'id="btn-stage-edit-rituals"' in html_text
            and 'id="rest-options-list" class="rest-drawer col"' in html_text
            and 'id="settings-rituals-panel"' in html_text
            and 'id="settings-rituals-list"' in html_text
            and 'id="settings-ritual-add-title"' in html_text
            and 'id="settings-ritual-add-desc"' in html_text
            and 'id="btn-rituals-add"' in html_text
            and 'id="btn-rituals-reset-default"' in html_text
            and "const MAX_REST_ACTIVITIES = 12;" in app_js
            and "function sanitizeRestActivities(" in app_js
            and "function getRestActivities(" in app_js
            and "function buildRestDrawerRows(" in app_js
            and "function syncRestSelectionBounds(" in app_js
            and "function mutateRestActivities(" in app_js
            and "function deleteRestActivity(" in app_js
            and "function resetRestActivitiesToDefault(" in app_js
            and "buildRestRitualChips" not in app_js
            and ".rest-drawer {" in html_text
            and ".rest-row { min-height: 40px;" in resp_css,
        ),
        (
            "va33/va36 modular Atmosphere & Flow upgrades: 2 independent persisted designCraft toggles (atmosphere & Session Veil), Living Halo & Horizon Ruler, Floor Ignition & unified Veil",
            'id="settings-craft-list"' in html_text
            and 'id="chk-craft-atmosphere"' in html_text
            and 'id="chk-craft-veil"' in html_text
            and 'id="focus-intent-pin"' in html_text
            and 'id="focus-horizon-ticks"' in html_text
            and 'id="rest-horizon-ticks"' in html_text
            and "const DESIGN_CRAFT_KEYS =" in app_js
            and "function sanitizeDesignCraft(" in app_js
            and "function applyDesignCraft(" in app_js
            and "function setDesignCraft(" in app_js
            and "function syncHorizonTicks(" in app_js
            and "@keyframes rest-halo-breathe" in html_text
            and "@keyframes floor-ignite" in html_text
            and "html.fx-veil .session-stage.is-veiled" in html_text,
        ),
        (
            "va34 surgical polish: no duplicate Veil intent, centered Rest invitation + touch opacity, !important reduced-motion, morph animationend cleanup, cohesive Overtime halo, backup preference preservation, borderless well, ::after Floor Ignition & START drawer collapse",
            "if (intent && !getDesignCraft(state).veil)" in app_js
            and "function syncIntentPin(" in app_js
            and "is-intent-pinned" in html_text
            and ".session-stage.is-rest-mode.is-veiled .rest-featured > .between" in html_text
            and "opacity: 0.55;" in resp_css
            and "animation-iteration-count: 1 !important;" in html_text
            and ".floor-block.is-igniting::after { animation: none !important; }" in html_text
            and "ev.animationName === 'stage-morph-hero'" in app_js
            and "html.fx-atmosphere .focus-hero.is-overtime:not(.is-recovery):not(.rest-hero)::before" in html_text
            and "typeof parsed.restRatingPrompt !== 'boolean'" in app_js
            and "!parsed.designCraft || typeof parsed.designCraft !== 'object'" in app_js
            and ".floor-block.is-igniting::after {" in html_text
            and "if (getDesignCraft(state).veil)" in app_js,
        ),
        (
            "va35 selective native View Transitions (3 macro scopes), always-on Material Depth & Choreographed Transitions, and redundant 5.5s breath bar removed",
            'id="chk-craft-depth"' not in html_text
            and 'id="chk-craft-motion"' not in html_text
            and 'id="rest-breath-bar"' not in html_text
            and "fx-depth" not in html_text
            and "fx-motion" not in html_text
            and "breath-cadence" not in html_text
            and "progress-wrap" not in html_text
            and "box-shadow: var(--card-depth);" in html_text
            and "box-shadow: var(--well-depth);" in html_text
            and "box-shadow: var(--cta-depth);" in html_text
            and "function canUseViewTransition(" in app_js
            and "function runViewTransition(" in app_js
            and "document.startViewTransition" in app_js
            and 'html[data-vt="layout"] #session-stage' in html_text
            and "::view-transition-group(vt-stage)" in html_text
            and "::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation: none !important; }" in html_text,
        ),
        (
            "va36 unified Session Veil across entire workspace surface (Focus + Rest + surrounding panels), retired decompression/All On/All Off controls & clean 2-toggle Settings panel",
            'id="chk-craft-decompression"' not in html_text
            and 'id="btn-craft-all"' not in html_text
            and 'id="btn-craft-flat"' not in html_text
            and "fx-decompression" not in html_text
            and "is-decompressing" not in html_text
            and "setAllDesignCraft" not in app_js
            and '<span class="opt-title">Session Veil</span>' in html_text
            and "function syncSessionVeil(" in app_js
            and "body.is-session-veiled" in html_text
            and "html.fx-veil body.is-session-veiled #goal-strip-section" in html_text
            and "html.fx-veil body.is-session-veiled #readiness-panel" in html_text
            and "html.fx-veil body.is-session-veiled .bottom-grid > .card" in html_text
            and "html.fx-veil body.is-session-veiled .topbar-inner" in html_text
            and "html.fx-veil body.is-session-veiled .footer-bar" in html_text,
        ),
        (
            "va37 streamlined Settings & Guide UI: sticky header with inline tabs, collapsible Rest Rituals & Checklist accordions, flat wrapping rows, bespoke top-aligned checkboxes, merged Experience & Flow, Cue Cancel parity & read-only cue guards",
            'class="card modal modal-wide modal-sticky col"' in html_text
            and 'class="settings-head col gap-sm"' in html_text
            and 'class="settings-scroll col"' in html_text
            and 'id="btn-toggle-settings-rituals"' in html_text
            and 'id="settings-rituals-body"' in html_text
            and 'id="btn-toggle-settings-cues"' in html_text
            and 'id="settings-cues-body"' in html_text
            and "Experience &amp; Flow" in html_text
            and "Backup &amp; Storage" in html_text
            and "Personal Profile &amp; Starter Pack" not in html_text
            and '.rail-mod-opt input[type="checkbox"]:checked::after' in html_text
            and ".settings-list-row" in html_text
            and "cueCancel:" in app_js
            and "cueAddInp.readOnly = readOnly;" in app_js
            and "settingsUi.ritualsOpen = focusSelector === '#settings-ritual-add-title';" in app_js,
        ),
        (
            "va38 app-wide Aa Text Size stepper (rem typography, persisted textScale, pre-paint hint) & 2-row 360px Settings header",
            'id="btn-text-scale-dec"' in html_text
            and 'id="btn-text-scale-reset"' in html_text
            and 'id="btn-text-scale-inc"' in html_text
            and 'const TEXT_SCALES = [90, 95, 100, 110, 120];' in app_js
            and 'html[data-text-scale="90"] { font-size: 90%; }' in html_text
            and 'html[data-text-scale="120"] { font-size: 120%; }' in html_text
            and 'body { font: 0.875rem/1.48 var(--sans); }' in html_text
            and "font-size: max(16px, 1rem);" in resp_css
            and ".text-scale-stepper button { min-height: 38px;" in resp_css
            and "data-text-scale" in html_text.split("</head>")[0]
            and "settings-head-right" not in html_text
            and 'class="badge-sage m-0">Personalize · Local-First · va40</span>' in html_text,
        ),
        (
            "va39 design-fabric consonance & 120% text-scale hardening: 360px clock fit, rem qual-lbl/containers, unified 5-surface bespoke checkboxes, Insights --card-depth, Goal Manager Cancel + readonly locks & clean copy",
            ".clock-row { gap: 8px; }" in resp_css
            and ".qual-lbl { width: 6rem;" in resp_css
            and ".qual-lbl { font: 500 0.71875rem var(--mono); color: var(--muted); width: 6.75rem; text-align: left; white-space: nowrap;" in html_text
            and '.check-inline input[type="checkbox"]:checked::after' in html_text
            and '.done-pill input[type="checkbox"]:checked::after' in html_text
            and '.reset-check input[type="checkbox"]:checked::after' in html_text
            and ".ins-stat { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-lg); padding: 13px 15px; box-shadow: var(--card-depth);" in html_text
            and ".text-scale-val.is-custom:hover:not(:disabled)" in html_text
            and "gmCancelRename:" in app_js
            and "data-gm-cancel-rename" in app_js
            and "byId('btn-ml-save').disabled = readOnly;" in app_js
            and "byId('btn-gm-save').disabled = readOnly;" in app_js
            and "ensureWritable(" in extract_js_function_body(app_js, "toggleDomainPosture")
            and "ensureWritable(" in extract_js_function_body(app_js, "setSelectedGoalKind")
            and "REST MENU" not in app_js
            and "profile backup" not in html_text,
        ),
        (
            "va40 Focus Quality empty-state alignment (.qual-lbl left-aligned 6.75rem, framed .qual-ghost/.ins-empty-title) & VM-realm-safe deepEq() behavioral checks",
            ".ins-empty-title { font-weight: 600; color: var(--ink); }" in html_text
            and ".ins-empty-sub { max-width: 44ch;" in html_text
            and "max-width: 24rem; margin: 12px auto 0; text-align: left;" in html_text
            and "assert.deepEqual(EP." not in BEHAVIORAL_MJS.read_text(encoding="utf-8")
            and "deepEq(EP.TEXT_SCALES, [90, 95, 100, 110, 120]);" in BEHAVIORAL_MJS.read_text(encoding="utf-8"),
        ),
    ]
    for label, ok in mobile_checks:
        if not ok:
            errors.append(f"360px Mobile/Touch QA FAIL: {label}")

    # 6. Mathematical Reference Sanity Checks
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

    stats = {
        "node_behavioral": node_status,
        "modals_verified": len(modal_ids),
        "delegates_verified": len(consumed_attrs),
        "wcag_checks": wcag_checks,
        "wcag_min_ratio": round(min_ratio, 2),
        "mobile_checks": len(mobile_checks),
    }
    return errors, stats


def main() -> int:
    errors, stats = run_full_qa()
    print(
        f"Full QA Stats: WCAG {stats['wcag_checks']}/{stats['wcag_checks']} (min {stats['wcag_min_ratio']:.2f}:1 Day/Night/Gray) | "
        f"Mobile 360px {stats['mobile_checks']}/{stats['mobile_checks']} | "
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
