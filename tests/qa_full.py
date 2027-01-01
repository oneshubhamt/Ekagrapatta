#!/usr/bin/env python3
"""
Ekagra Patta va185 — Full Codebase & Behavioral QA Suite (100% Strict TypeScript)
---------------------------------------------------------------------------------
Runs automatically inside `python3 build.py --check` or standalone:
  python3 tests/qa_full.py

Focused on what Python excels at (while Compiler-API AST checks live in `tests/ast-audit.ts`):
  1. Subprocess orchestration of `tests/ast-audit.ts`, `tests/unit-pure.ts`, and `tests/behavioral.ts`
  2. Modal & `<template>` symmetry (`MODAL_IDS` vs `role="dialog"`, 6 lazy `<template>` shells, zero `__EKAGRA__` in prod, bidirectional `ekagraTestBridge` parity)
  3. Event-delegation `data-*` attribute pairing across HTML + JS
  4. Full 368-check WCAG AA contrast matrix across Day, Night, and 100% Grayscale
  5. HTML, CSS token/mobile/brand hygiene, strict `package.json`/`tsconfig*.json` locks & suite discipline
  6. Mathematical reference sanity (percentile p25/p50/p75, CSV formula neutralization)
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "src"
JS_DIR = SRC_DIR / "js"
TS_DIR = SRC_DIR / "ts"
DIST_HTML = ROOT / "dist" / "pwa" / "index.html"
AST_AUDIT_TS = ROOT / "tests" / "ast-audit.ts"
BEHAVIORAL_TS = ROOT / "tests" / "behavioral.ts"
UNIT_PURE_TS = ROOT / "tests" / "unit-pure.ts"
E2E_SMOKE_MJS = ROOT / "tests" / "e2e-smoke.mjs"

# Note: TS module inventory, layer DAG, and zero-cycle AST invariants are enforced exclusively by tests/ast-audit.ts.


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


def compute_percentile_ref(sorted_nums: list[float], p: float) -> float:
    if len(sorted_nums) == 1:
        return sorted_nums[0]
    idx = (len(sorted_nums) - 1) * min(1.0, max(0.0, p))
    lo = int(idx)
    hi = int(idx) if idx == lo else lo + 1
    return sorted_nums[lo] + (sorted_nums[hi] - sorted_nums[lo]) * (idx - lo)


def _run_node_script(label: str, script_path: Path, timeout_sec: int = 60) -> tuple[list[str], str]:
    try:
        r = subprocess.run(["node", str(script_path)], cwd=ROOT, capture_output=True, text=True, timeout=timeout_sec)
    except subprocess.TimeoutExpired as exc:
        return [f"Node {label} timed out after {exc.timeout}s ({script_path.name})"], "FAILED"
    if r.returncode != 0:
        return [f"Node {label} failed ({script_path.name}):\n{r.stdout}\n{r.stderr}"], "FAILED"
    out_line = r.stdout.strip().splitlines()[-1] if r.stdout.strip() else f"{label} passed"
    return [], out_line


def run_behavioral_suite() -> tuple[list[str], str]:
    if not BEHAVIORAL_TS.is_file():
        return ["Missing behavioral test harness: tests/behavioral.ts"], "FAILED"
    if not shutil.which("node"):
        return [], "skipped (node not on PATH; static checks verified)"
    return _run_node_script("behavioral tests", BEHAVIORAL_TS)


def check_node_suites(
    cache: SourceCache,
    suite_files: list[Path],
    *,
    mjs_text: str | None = None,
    suites_text: str | None = None,
    include_behavioral: bool = True,
) -> tuple[list[str], str, str, str]:
    errors: list[str] = []
    node_status = "skipped (node not on PATH; static checks verified)"
    if not AST_AUDIT_TS.is_file():
        errors.append("Missing Compiler-API AST audit script: tests/ast-audit.ts")
    if not UNIT_PURE_TS.is_file():
        errors.append("Missing pure-module unit test runner: tests/unit-pure.ts")
    if not BEHAVIORAL_TS.is_file():
        errors.append("Missing behavioral test harness: tests/behavioral.ts")
        return errors, node_status, mjs_text or "", suites_text or ""

    if mjs_text is None:
        mjs_text = cache.read(BEHAVIORAL_TS)
    if suites_text is None:
        suites_text = "\n".join(cache.read(p) for p in suite_files)
    if (
        not suite_files
        or "assert." not in suites_text
        or "harness-entry.ts" not in mjs_text
        or "buildSync" not in mjs_text
        or "__EKAGRA__" not in mjs_text
        or "'pwa', 'index.html'" not in mjs_text
        or "runProdBootSmokeTest" not in mjs_text
        or "va185" not in mjs_text
    ):
        errors.append("tests/behavioral.ts missing expected esbuild harness-entry.ts, runProdBootSmokeTest, assertions, or dist/pwa/index.html (va185) target")

    if shutil.which("node"):
        # Wave 1: lightweight AST audit + pure unit tests in parallel
        wave1_specs = [
            (label, script_path)
            for label, script_path in (
                ("AST audit", AST_AUDIT_TS),
                ("pure unit tests", UNIT_PURE_TS),
            )
            if script_path.is_file()
        ]
        parts: list[str] = []
        failed_any = False
        if wave1_specs:
            with ThreadPoolExecutor(max_workers=len(wave1_specs)) as ex:
                wave1_results = list(ex.map(lambda s: _run_node_script(s[0], s[1]), wave1_specs))
            for errs_one, status_one in wave1_results:
                if errs_one:
                    errors.extend(errs_one)
                    failed_any = True
                else:
                    parts.append(status_one)

        # Wave 2: behavioral.ts runs uncontended in its single-process runner (unless caller schedules Wave 2 itself)
        if include_behavioral and BEHAVIORAL_TS.is_file():
            beh_errs, beh_status = run_behavioral_suite()
            if beh_errs:
                errors.extend(beh_errs)
                failed_any = True
            else:
                parts.append(beh_status)
        node_status = "FAILED" if failed_any else " | ".join(parts)
    return errors, node_status, mjs_text, suites_text


def check_modals_and_bridge(html_text: str, app_js: str, mjs_text: str, suites_text: str = "") -> tuple[list[str], int]:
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

    if "__EKAGRA__" in html_text:
        errors.append("Production dist/pwa/index.html must not contain __EKAGRA__ test hooks")

    harness_entry_path = ROOT / "tests" / "harness-entry.ts"
    harness_text = harness_entry_path.read_text(encoding="utf-8") if harness_entry_path.is_file() else ""
    exp_m = re.search(r"export\s+const\s+ekagraTestBridge\s*=\s*\{([\s\S]*?)\n\};", harness_text)
    if not exp_m:
        errors.append("tests/harness-entry.ts missing export const ekagraTestBridge = { ... };")
    else:
        exp_clean = re.sub(r"//[^\n]*", "", exp_m.group(1))
        export_keys = {part.split(":", 1)[0].strip() for part in exp_clean.split(",") if part.strip()}
        beh_ep_source = f"{mjs_text}\n{suites_text}" if (mjs_text or suites_text) else ""
        if beh_ep_source:
            beh_ep_syms = set(re.findall(r"\bEP\.([a-zA-Z_][a-zA-Z0-9_]*)\b", beh_ep_source))
            missing_in_harness = sorted(beh_ep_syms - export_keys)
            if missing_in_harness:
                errors.append(f"tests/behavioral.ts + suites reference unexported EP symbols: {missing_in_harness}")
            unused_in_harness = sorted(export_keys - beh_ep_syms)
            if unused_in_harness:
                errors.append(f"tests/harness-entry.ts exports unused EP symbols: {unused_in_harness}")

    return errors, len(modal_ids)


def check_event_delegation(html_text: str, app_js: str) -> tuple[list[str], int]:
    errors: list[str] = []
    consumed_attrs = set(re.findall(
        r"(?:closest\(\s*|(?:closestFromEvent|closestFromEventAs|closestEl|closestElAs)\(\s*[a-zA-Z_$][\w$]*\s*,\s*)['\"]\[(data-[a-z0-9-]+)\]['\"](?:\s*,\s*[A-Za-z_$][\w$]*)?\s*\)",
        app_js,
    ))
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
    tpl_html = cache.read("src/index.template.html")
    pkg = json.loads(cache.read("package.json"))
    tsc_cfg = json.loads(cache.read("tsconfig.json")).get("compilerOptions", {})
    tsc_tests = json.loads(cache.read("tsconfig.tests.json"))
    tsc_tests_opts = tsc_tests.get("compilerOptions", {})

    css_files = sorted((SRC_DIR / "css").glob("*.css"))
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
            "Brand, PWA links, CSS token hygiene & zero-inline-style temporal markup",
            [
                (
                    "zero legacy afv/anchor brand strings",
                    not re.search(
                        r"(anchor|afv\d*)",
                        re.sub(
                            r"""['"](?:anchor|anchored)['"]""",
                            "",
                            html_text.replace("text-anchor", "").replace('value="anchor"', "").replace("HTMLAnchorElement", ""),
                        ),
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
                        re.search(r"(#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\()", re.sub(r"/\*.*?\*/", "", cache.read(p), flags=re.S), re.I)
                        for p in css_files
                        if p.name != "01-tokens.css"
                    ),
                ),
                ("all 5 curated accent tokens defined", all(f'[data-accent="{t}"]' in tokens_css for t in ("sage", "slate", "amber", "plum", "clay"))),
                ("zero inline style= in Dayline HTML", "style=" not in dayline_card_html),
                ("zero external calendar-main bundle refs", "calendar-main" not in app_js),
            ],
        ),
        (
            "HTML Surfaces, Lazy <template> Modals, Text Scale & Reduced-Motion CSS",
            [
                ("all 6 modal bodies wrapped in lazy <template id=\"tpl-modal-*\">", all(f'id="tpl-modal-{m}"' in tpl_html for m in ("goal-manager", "notes", "manual-log", "data", "recovery", "settings"))),
                ("pre-paint device prefs & text-scale in <head>", "ekagrapatta.v6.device" in head_html and "data-text-scale" in head_html),
                ("text scale bounds CSS (90%..120%)", 'html[data-text-scale="90"]' in html_text and 'html[data-text-scale="120"]' in html_text),
                ("no legacy footer/offline version badge", not re.search(r"Ekagra Patta v[a-z0-9]+ · Offline", html_text)),
                ("custom checkbox pseudo-elements across all 5 surfaces", all(f'{sel} input[type="checkbox"]:checked::after' in html_text for sel in (".checklist", ".rail-mod-opt", ".check-inline", ".done-pill", ".reset-check"))),
                ("Session Veil, View Transition & reduced-motion CSS hooks", "body.is-session-veiled" in html_text and "is-session-veiled #today-dayline-card" in temporal_css and "vt-plan-canvas" in layout_css and "vt-plan-sheet" in layout_css and "--plan-canvas-h" in temporal_css and "animation-iteration-count: 1 !important;" in html_text and "::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation: none !important; }" in html_text and ".dl-blk-live { animation: none !important; transition: none !important; }" in base_css),
            ],
        ),
        (
            "Core Workspace DOM Contracts (Focus, Dayline, Plan, Insights, Goals, Notes, Data)",
            [
                ("tab order Plan < Focus < Insights with Focus default", html_text.index('id="nav-tab-plan"') < html_text.index('id="nav-tab-focus"') < html_text.index('id="nav-tab-insights"') and 'id="nav-tab-focus" type="button" class="view-tab is-active"' in html_text),
                ("Focus, Rhythm & Dayline DOM IDs", all(f'id="{dom_id}"' in html_text for dom_id in ("readiness-panel", "rest-options-list", "btn-open-floor-rhythm", "btn-floor-reset-today", "settings-floor-rhythm-panel", "btn-floor-unit-blocks", "btn-floor-unit-minutes", "settings-season-form", "plan-month-season-bar", "settings-day-rhythm-panel", "today-dayline-card", "btn-dayline-stream", "btn-dayline-list", "dayline-ribbon-host", "dayline-unscheduled-strip", "data-modal", "btn-open-data", "data-paste-drawer")) and "paste-backup-modal" not in html_text and "minmax(0, 7fr) minmax(0, 5fr)" in layout_css),
                ("Goal Lifecycle, Notes & Insights DOM/CSS", all(f'id="{dom_id}"' in html_text for dom_id in ("gm-status-badge", "gm-pause-panel", "gm-complete-panel", "gm-completion-plate", "gm-phases-section", "gm-cycles-section", "gm-archive-gallery", "gm-accent-picker", "btn-gm-companion", "tab-notes-diary", "notes-diary-bar", "btn-ins-open-plan", "ins-plan-actual-card", "ins-pa-grid")) and all(f".gm-state-badge.is-{st}" in modals_css for st in ("active", "planned", "paused", "completed", "retired")) and ".goal-card.is-companion" in focus_css and ".dot[data-accent]" in focus_css and "minmax(0, auto)" not in insights_css and ".pa-svg" in insights_css),
                ("Plan continuum, .ics & yearly recurrence DOM", all(f'id="{dom_id}"' in html_text for dom_id in ("main-view-plan", "plan-stage", "plan-month-grid", "plan-week-ledger", "plan-day-sheet", "plan-agenda-pane", "plan-hours-pane", "plan-editors-dock", "plan-horizon-view", "plan-tools-drawer", "btn-plan-ics-import", "btn-plan-ics-export", "plan-evt-goal", "plan-evt-repeat", "btn-plan-evt-mode-interval", "btn-plan-evt-mode-point", "btn-plan-evt-mode-allday")) and '<option value="yearly">Yearly</option>' in html_text and "plan-evt-allday" not in html_text),
                ("zero retired v1-v4 identifiers in compiled bundle", not re.search(r"\bovertimeMin\b", app_js) and all(dead not in app_js for dead in ("evt.allDay", "storage.mutate(", "syncRestSelectionBounds", "DAYS_DEFERRED_HYDRATE_MS", "primaryGoalId", "activeTrackIds", "archivedLabel", "THEME_HINT_KEY", "viewUi", "saveDayReviewText", "JOURNAL_KEY", "NOTE_WAL_KEY", "FALLBACK_MAX_DAYS", "dailyFloor", "weekdayFloors", "floorOverride", "blocksP50", "renderDayInspector", "btn-hz-span-", "syncFocusAfterGoalChange"))),
            ],
        ),
        (
            "Toolchain, Strict TS Config, Module Layout & Test Suite Hygiene",
            [
                ("9 CSS modules & retired legacy src/js/ + src/ts/index.ts", len(css_files) == 9 and not JS_DIR.exists() and not (TS_DIR / "index.ts").exists()),
                ("zero runtime dependencies & minimal devDependencies", "dependencies" not in pkg and set(pkg.get("devDependencies", {}).keys()) == {"typescript", "esbuild", "@types/node"} and "check:release" in pkg.get("scripts", {}) and "ast-audit.ts" in pkg.get("scripts", {}).get("audit", "") and "unit-pure.ts" in pkg.get("scripts", {}).get("test", "")),
                ("strict tsconfig.json & tsconfig.tests.json flags locked", all(tsc_cfg.get(k) == v for k, v in (("target", "ES2023"), ("strict", True), ("noUncheckedIndexedAccess", True), ("noImplicitOverride", True), ("noImplicitReturns", True), ("noFallthroughCasesInSwitch", True), ("noUnusedLocals", True), ("noUnusedParameters", True), ("exactOptionalPropertyTypes", True), ("noPropertyAccessFromIndexSignature", True), ("noUncheckedSideEffectImports", True), ("isolatedModules", True), ("verbatimModuleSyntax", True), ("erasableSyntaxOnly", True), ("noEmit", True), ("types", []))) and tsc_tests.get("extends") == "./tsconfig.json" and tsc_tests_opts.get("types") == ["node"] and tsc_tests_opts.get("allowImportingTsExtensions") is True),
                ("esbuild IIFE flag parity & external hashed assets", all(flag in cache.read("build.py") and mjs_tok in mjs_text for flag, mjs_tok in (("--format=iife", "format: 'iife'"), ("--target=es2023", "target: 'es2023'"), ("--platform=browser", "platform: 'browser'"), ("--charset=utf8", "charset: 'utf8'"), ("--legal-comments=none", "legalComments: 'none'"))) and "{{APP_CSS}}" in cache.read("src/pwa/sw.template.js") and "{{APP_JS}}" in cache.read("src/pwa/sw.template.js") and "--e2e" in cache.read("build.py") and "getComputedStyle" in cache.read(E2E_SMOKE_MJS) and ".dl-swatch.dl-swatch-tide" in cache.read(E2E_SMOKE_MJS)),
                ("behavioral suite contracts & cross-realm deepEq discipline", len(suite_files) == 8 and all(p.suffix == ".ts" for p in suite_files) and not (ROOT / "tests" / "behavioral.mjs").exists() and not list((ROOT / "tests" / "suites").glob("*.mjs")) and "VALID_HTML_IDS" in mjs_text and "new vm.Script(coreCode" in mjs_text and "resetTestEnv" not in mjs_text and all(tok in harness_line for tok in ("makeEl", "withReadOnly", "patchTimer")) and "assert.deepEqual(EP." not in all_beh_text and all(all((not re.search(rf"\b{helper}\(", cache.read(p))) or (helper in _extract_register_suite_header(cache.read(p))) for helper in ("makeEl", "withReadOnly", "deepEq", "patchTimer")) for p in suite_files)),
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


def run_full_qa(html_text: str | None = None, *, include_behavioral: bool = True) -> tuple[list[str], dict[str, object]]:
    cache = SourceCache(ROOT)
    if html_text is None:
        html_text = cache.read(DIST_HTML)
        ext_css_m = re.search(r'<link\s+rel="stylesheet"\s+href="\./(app\.[a-f0-9]{10}\.css)">', html_text)
        if ext_css_m and (DIST_HTML.parent / ext_css_m.group(1)).is_file():
            css_blob = (DIST_HTML.parent / ext_css_m.group(1)).read_text(encoding="utf-8")
            html_text = html_text.replace(ext_css_m.group(0), f"<style>\n{css_blob}\n</style>", 1)
        ext_js_m = re.search(r'<script\s+src="\./(app\.[a-f0-9]{10}\.js)"(?:\s+defer)?></script>', html_text)
        if ext_js_m and (DIST_HTML.parent / ext_js_m.group(1)).is_file():
            js_blob = (DIST_HTML.parent / ext_js_m.group(1)).read_text(encoding="utf-8")
            html_text = html_text.replace(ext_js_m.group(0), f"<script>\n{js_blob}\n</script>", 1)

    script_blocks = re.findall(r"<script>(.*?)</script>", html_text, re.S)
    app_js = script_blocks[-1] if script_blocks else ""
    suite_files = sorted((ROOT / "tests" / "suites").glob("*.ts"))

    # Pre-read behavioral files on main thread so SourceCache stays strictly single-threaded
    # while Node subprocess suites run concurrently with Python static/WCAG/domain QA.
    mjs_text = cache.read(BEHAVIORAL_TS) if BEHAVIORAL_TS.is_file() else ""
    suites_text = "\n".join(cache.read(p) for p in suite_files) if suite_files else ""

    with ThreadPoolExecutor(max_workers=1) as node_ex:
        node_fut = node_ex.submit(check_node_suites, cache, suite_files, mjs_text=mjs_text, suites_text=suites_text, include_behavioral=include_behavioral)
        modal_errs, modals_verified = check_modals_and_bridge(html_text, app_js, mjs_text, suites_text)
        del_errs, delegates_verified = check_event_delegation(html_text, app_js)
        wcag_errs, wcag_checks, wcag_min_ratio = check_wcag_matrix(cache)
        all_beh_text = f"{mjs_text}\n{suites_text}"
        dom_errs, domain_checks = check_domain_invariants(cache, html_text, app_js, mjs_text, suite_files, all_beh_text)
        math_errs = check_math_invariants(app_js)
        beh_errs, node_status, _mjs_text, _suites_text = node_fut.result()

    errors: list[str] = []
    errors.extend(beh_errs)
    errors.extend(modal_errs)
    errors.extend(del_errs)
    errors.extend(wcag_errs)
    errors.extend(dom_errs)
    errors.extend(math_errs)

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
