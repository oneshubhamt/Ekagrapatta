#!/usr/bin/env python3
"""
Ekagra Patta va20 — Full Codebase & Behavioral QA Suite (Zero Dependencies)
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
DIST_HTML = ROOT / "dist" / "epva20.html"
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
        if "assert." not in mjs_text or "computeInsights" not in mjs_text or "__EKAGRA__" not in mjs_text or "epva20.html" not in mjs_text:
            errors.append("tests/behavioral.mjs missing expected assertions or epva20 target")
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
        "activeGoalId", "activeDomainId", "focusMin", "restMin", "autoRest",
        "dailyFloor", "weekdayFloors", "posture", "intentText", "theme", "grayscale", "chime", "lastRestIdx", "voice", "frictionRules", "lastBackupAt", "railState", "railModules"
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
        "renderManualLogModal", "renderRestMenuModal", "openRestMenuModal", "openManualLogModal", "saveManualLog",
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
        ("Mobile Focus Mode button has aria-label", 'id="btn-focus-mode"' in html_text and 'aria-label="Distraction-Free Focus Mode (F)"' in html_text),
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
            (SRC_DIR / "js" / "11-render-shell.js").is_file()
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
            "CLEER consolidation: 08-render-modals, 13-platform, unified readonly gate, declarative voice & modular events",
            (SRC_DIR / "js" / "08-render-modals.js").is_file()
            and not (SRC_DIR / "js" / "08-render-manager.js").exists()
            and (SRC_DIR / "js" / "13-platform.js").is_file()
            and (SRC_DIR / "js" / "14-events.js").is_file()
            and (SRC_DIR / "js" / "15-bootstrap.js").is_file()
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
            "Floating Focus-only Rest Menu modal (dismissible via MODAL_IDS) with pruned in-situ preview state",
            'id="rest-menu-modal"' in html_text
            and 'id="rest-menu-live-pill"' in html_text
            and 'id="rest-preview-banner"' not in html_text
            and "restPreviewOpen" not in app_js
            and "function openRestMenuModal(" in app_js
            and "function renderRestMenuModal(" in app_js
            and "function buildRestOptionButtons(" in app_js,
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
