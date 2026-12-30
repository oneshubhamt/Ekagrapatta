#!/usr/bin/env python3
"""
Ekagra Patta va156 — Modular PWA Builder (v2.5 Strict TypeScript Pipeline)
--------------------------------------------------------------------------
Stitches src/index.template.html + src/css/*.css + esbuild-bundled
src/ts/ ES modules (standalone IIFE via src/ts/16-bootstrap.ts) in deterministic order into:
  dist/pwa/ — 100% offline, Firebase-ready Progressive Web App bundle
              (index.html, manifest.webmanifest, sw.js, icons/*)

Usage:
  python3 build.py                   # Build unminified dist/pwa/
  python3 build.py --minify          # Build minified production dist/pwa/ (deploy only)
  python3 build.py --check           # Build + run full CLEER static, PWA & behavioral QA suite
  python3 build.py --pwa-dir path    # Custom PWA output directory (default: dist/pwa)
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import json
import re
import shutil
import struct
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parent
SRC_DIR = ROOT / "src"
TEMPLATE_PATH = SRC_DIR / "index.template.html"
CSS_DIR = SRC_DIR / "css"
JS_DIR = SRC_DIR / "js"
TS_DIR = SRC_DIR / "ts"
TS_BOOT_ENTRY = TS_DIR / "16-bootstrap.ts"
TSCONFIG_PATH = ROOT / "tsconfig.json"
TSCONFIG_TESTS_PATH = ROOT / "tsconfig.tests.json"
PWA_SRC_DIR = SRC_DIR / "pwa"
DEFAULT_PWA_DIR = ROOT / "dist" / "pwa"

REQUIRED_PWA_HEAD_LINKS = (
    '<link rel="manifest" href="./manifest.webmanifest">',
    '<link rel="icon" type="image/svg+xml" href="./icons/icon.svg">',
    '<link rel="icon" type="image/png" sizes="192x192" href="./icons/icon-192.png">',
    '<link rel="apple-touch-icon" sizes="180x180" href="./icons/apple-touch-icon.png">',
)

VOID_TAGS = frozenset({
    "area", "base", "br", "col", "embed", "hr", "img", "input",
    "link", "meta", "param", "source", "track", "wbr",
})
ALLOWED_URLS = frozenset({"http://www.w3.org/2000/svg"})
ALLOWED_LS_KEYS = frozenset({"storage.getScope().liveKey", "storageScope.devicePrefsKey", "storageScope.profilesKey"})
ESBUILD_BUNDLE_ARGS = (
    "--bundle",
    "--format=iife",
    "--target=es2023",
    "--platform=browser",
    "--charset=utf8",
    "--legal-comments=none",
)


def indent_block(text: str, prefix: str = "  ") -> str:
    return "\n".join((prefix + line) if line else "" for line in text.rstrip("\n").splitlines())

HTML_BLOCK_TAGS = frozenset({
    "html", "head", "body", "meta", "link", "title", "style", "script",
    "header", "nav", "main", "section", "article", "aside", "footer",
    "div", "form", "fieldset", "legend", "ul", "ol", "li", "dl", "dt", "dd",
    "table", "thead", "tbody", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6",
    "p", "hr", "br", "dialog", "option", "optgroup",
    "svg", "defs", "symbol", "path", "line", "rect", "circle", "polygon", "polyline", "use",
})


def minify_css(css_text: str) -> str:
    """Token-safe CSS minifier preserving strings, calc()/clamp() spacing, media queries, and selectors."""
    out: list[str] = []
    i = 0
    n = len(css_text)
    block_stack: list[str] = []   # 'at' for @media/@supports/@keyframes, 'decl' for rule body
    paren_stack: list[bool] = []  # True when inside calc()/min()/max()/clamp()
    at_prelude = False
    pending_space = False

    def last_ch() -> str:
        return out[-1][-1] if out else ""

    def emit_space_if_needed(next_ch: str) -> None:
        nonlocal pending_space
        if not pending_space or not out:
            pending_space = False
            return
        prev = last_ch()
        in_math = any(paren_stack)
        in_decl = bool(block_stack) and block_stack[-1] == "decl"
        if prev in "{};,>~" or next_ch in "{};,>~":
            pending_space = False
            return
        if prev == "(" or next_ch == ")":
            pending_space = False
            return
        if prev == ":" and (in_decl or (at_prelude and paren_stack)):
            pending_space = False
            return
        if not in_math and (prev == "+" or next_ch == "+"):
            pending_space = False
            return
        out.append(" ")
        pending_space = False

    while i < n:
        ch = css_text[i]
        if ch == "/" and i + 1 < n and css_text[i + 1] == "*":
            end = css_text.find("*/", i + 2)
            i = n if end == -1 else end + 2
            if out and last_ch() not in "{};,>~(:+":
                pending_space = True
            continue
        if ch in ("'", '"'):
            emit_space_if_needed(ch)
            j = i + 1
            while j < n:
                if css_text[j] == "\\":
                    j += 2
                    continue
                if css_text[j] == ch:
                    j += 1
                    break
                j += 1
            out.append(css_text[i:j])
            i = j
            continue
        if ch.isspace():
            pending_space = True
            i += 1
            continue
        if ch == "@":
            at_prelude = True
        if ch == "{":
            pending_space = False
            block_stack.append("at" if at_prelude else "decl")
            at_prelude = False
            out.append("{")
            i += 1
            continue
        if ch == "}":
            if pending_space and block_stack and block_stack[-1] == "decl" and last_ch() == ":":
                if re.search(r"(?:^|[{;])--[a-zA-Z0-9_-]+:$", "".join(out[-48:])):
                    out.append(" ")
            pending_space = False
            if out and out[-1] == ";":
                out.pop()
            if block_stack:
                block_stack.pop()
            out.append("}")
            i += 1
            continue
        if ch == ";":
            if pending_space and block_stack and block_stack[-1] == "decl" and last_ch() == ":":
                if re.search(r"(?:^|[{;])--[a-zA-Z0-9_-]+:$", "".join(out[-48:])):
                    out.append(" ")
            pending_space = False
            at_prelude = False
            if not (out and out[-1] == ";"):
                out.append(";")
            i += 1
            continue
        if ch == "(":
            emit_space_if_needed("(")
            tail = "".join(out[-8:]).lower()
            is_math = bool(re.search(r"(?:calc|min|max|clamp)$", tail))
            paren_stack.append(is_math)
            out.append("(")
            i += 1
            continue
        if ch == ")":
            pending_space = False
            if paren_stack:
                paren_stack.pop()
            out.append(")")
            i += 1
            continue
        emit_space_if_needed(ch)
        out.append(ch)
        i += 1

    return "".join(out).strip()


def minify_html(html_text: str) -> str:
    """Layout-safe HTML minifier preserving <script>, <style>, <pre>, <textarea>, and inline text spacing."""
    preserved: list[str] = []

    def stash(m: re.Match[str]) -> str:
        idx = len(preserved)
        preserved.append(m.group(0))
        return f"\x00EPRAW{idx}\x00"

    body = re.sub(
        r"<(script|style|pre|textarea)\b[^>]*>[\s\S]*?</\1>",
        stash,
        html_text,
        flags=re.I,
    )
    body = re.sub(r"<!--(?![\s\S]*?<!\[)[\s\S]*?-->", "", body)

    tokens = re.split(r"(<[^>]+>)", body)
    out: list[str] = []

    def tag_name(tok: str) -> str:
        m = re.match(r"</?([a-zA-Z0-9-]+)", tok)
        return m.group(1).lower() if m else ""

    for idx, tok in enumerate(tokens):
        if not tok:
            continue
        if tok.startswith("<"):
            out.append(tok)
            continue
        if not tok.strip():
            prev_tag = tag_name(tokens[idx - 1]) if idx > 0 else ""
            next_tag = tag_name(tokens[idx + 1]) if idx + 1 < len(tokens) else ""
            if prev_tag in HTML_BLOCK_TAGS or next_tag in HTML_BLOCK_TAGS or not prev_tag or not next_tag:
                continue
            out.append(" ")
        else:
            collapsed = re.sub(r"[ \t\r\n]+", " ", tok)
            prev_tag = tag_name(tokens[idx - 1]) if idx > 0 else ""
            next_tag = tag_name(tokens[idx + 1]) if idx + 1 < len(tokens) else ""
            if prev_tag in HTML_BLOCK_TAGS:
                collapsed = collapsed.lstrip(" ")
            if next_tag in HTML_BLOCK_TAGS:
                collapsed = collapsed.rstrip(" ")
            out.append(collapsed)

    result = "".join(out).strip() + "\n"
    for idx, raw_blk in enumerate(preserved):
        result = result.replace(f"\x00EPRAW{idx}\x00", raw_blk, 1)
    return result


def collect_ordered_files(directory: Path, ext: str, required: bool = True) -> list[Path]:
    if not directory.is_dir():
        if required:
            raise FileNotFoundError(f"Missing module directory: {directory}")
        return []
    files = sorted(p for p in directory.iterdir() if p.is_file() and p.suffix == ext)
    if required and not files:
        raise FileNotFoundError(f"No *{ext} modules found in {directory}")
    return files


def find_local_bin(name: str) -> list[str] | None:
    bin_dir = ROOT / "node_modules" / ".bin"
    for candidate in (bin_dir / name, bin_dir / f"{name}.cmd"):
        if candidate.is_file():
            return [str(candidate)]
    npx = shutil.which("npx")
    if npx and (ROOT / "node_modules").is_dir():
        return [npx, "--no-install", name]
    return None


def bundle_ts_entry(entry: Path, *, minify: bool = False) -> str:
    esbuild_cmd = find_local_bin("esbuild")
    if not esbuild_cmd:
        raise RuntimeError(
            "esbuild not found in node_modules. Run `npm ci` (or `npm install`) before bundling TypeScript modules."
        )
    cmd = [
        *esbuild_cmd,
        str(entry),
        *ESBUILD_BUNDLE_ARGS,
        *(("--minify",) if minify else ()),
    ]
    res = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"esbuild failed on {entry.relative_to(ROOT)}:\n{res.stderr or res.stdout}")
    return res.stdout


def run_tsc_check() -> tuple[list[str], str]:
    if not (TSCONFIG_PATH.is_file() and TS_DIR.is_dir()):
        return [], "skipped (no tsconfig.json)"
    if not shutil.which("node"):
        return [
            "Node.js not found on PATH; cannot run tsc --noEmit. Install Node 24+ and run `npm ci` first."
        ], "MISSING node"
    tsc_cmd = find_local_bin("tsc")
    if not tsc_cmd:
        return [
            "TypeScript toolchain not installed (node_modules/.bin/tsc missing). Run `npm ci` (or `npm install`) first."
        ], "MISSING node_modules"
    configs = [p for p in (TSCONFIG_PATH, TSCONFIG_TESTS_PATH) if p.is_file()]
    errors: list[str] = []
    for cfg in configs:
        res = subprocess.run([*tsc_cmd, "--noEmit", "-p", str(cfg)], cwd=ROOT, capture_output=True, text=True)
        if res.returncode != 0:
            out = (res.stdout + "\n" + res.stderr).strip()
            errors.append(f"tsc --noEmit -p {cfg.name} failed:\n{out}")
    if errors:
        return errors, "FAILED"
    return [], f"0 errors ({', '.join(c.name for c in configs)})"


def extract_app_version(js_text: str) -> str:
    m = re.search(r"\b(?:const|var)\s+APP_VERSION\s*=\s*['\"]?([a-zA-Z0-9]+)['\"]?", js_text)
    if not m:
        raise ValueError("Missing APP_VERSION constant in bundled app script")
    return m.group(1)


def assemble(*, minify: bool = False) -> tuple[str, list[Path], list[Path], str]:
    if not TEMPLATE_PATH.is_file():
        raise FileNotFoundError(f"Missing template: {TEMPLATE_PATH}")

    template = TEMPLATE_PATH.read_text(encoding="utf-8")
    for marker in ("{{CSS}}", "{{JS}}"):
        if template.count(marker) != 1:
            raise ValueError(f"Template must contain exactly one {marker} marker")

    css_files = collect_ordered_files(CSS_DIR, ".css")
    if JS_DIR.is_dir() and any(JS_DIR.glob("*.js")):
        raise RuntimeError(f"Legacy JS files still present in {JS_DIR}; all runtime modules must live in {TS_DIR}")
    if not TS_BOOT_ENTRY.is_file():
        raise FileNotFoundError(f"Missing TypeScript bootstrap entry: {TS_BOOT_ENTRY}")

    ts_runtime_files = collect_ordered_files(TS_DIR, ".ts", required=True)
    raw_css = "\n\n".join(
        indent_block(p.read_text(encoding="utf-8")) for p in css_files
    )
    css_bundle = minify_css(raw_css) if minify else raw_css
    js_bundle = bundle_ts_entry(TS_BOOT_ENTRY, minify=minify).rstrip("\n")
    source_modules = ts_runtime_files

    version_src = (TS_DIR / "01-constants.ts").read_text(encoding="utf-8") if minify else js_bundle
    app_version = extract_app_version(version_src)

    if minify:
        # Minify HTML shell before injecting minified CSS/JS (exact marker replacement, zero regex escaping risk)
        tpl_min = minify_html(template)
        tpl_min = re.sub(r"<style>\s*\{\{CSS\}\}\s*</style>", "<style>{{CSS}}</style>", tpl_min, count=1)
        tpl_min = re.sub(r"<script>\s*\{\{JS\}\}\s*</script>", "<script>{{JS}}</script>", tpl_min, count=1)
        pwa_html = tpl_min.replace("{{CSS}}", css_bundle, 1).replace("{{JS}}", js_bundle, 1)
    else:
        pwa_html = template.replace("{{CSS}}", css_bundle, 1).replace("{{JS}}", js_bundle, 1)
    return pwa_html, css_files, source_modules, app_version


def compute_csp_header(pwa_html: str) -> str:
    def sha256_src(text: str) -> str:
        digest = base64.b64encode(hashlib.sha256(text.encode("utf-8")).digest()).decode("ascii")
        return f"'sha256-{digest}'"

    script_hashes = [sha256_src(s) for s in re.findall(r"<script>(.*?)</script>", pwa_html, re.S)]
    style_hashes = [sha256_src(s) for s in re.findall(r"<style>(.*?)</style>", pwa_html, re.S)]
    if len(script_hashes) != 2 or len(style_hashes) != 1:
        raise ValueError(f"Expected 2 <script> and 1 <style> blocks for CSP hashing, found {len(script_hashes)}/{len(style_hashes)}")
    return (
        "default-src 'none'; "
        f"script-src 'self' {' '.join(script_hashes)}; "
        f"style-src {' '.join(style_hashes)}; "
        "img-src 'self' data:; "
        "connect-src 'self'; "
        "manifest-src 'self'; "
        "worker-src 'self'; "
        "base-uri 'self'; "
        "form-action 'none'; "
        "frame-ancestors 'none'; "
        "trusted-types ekagrapatta-sw; "
        "require-trusted-types-for 'script'"
    )


def write_utf8_lf(path: Path, text: str) -> None:
    with path.open("w", encoding="utf-8", newline="\n") as out_file:
        out_file.write(text)


def sync_firebase_csp(pwa_html: str) -> None:
    fb_path = ROOT / "firebase.json"
    if not fb_path.is_file():
        return
    fb = json.loads(fb_path.read_text(encoding="utf-8"))
    expected_csp = compute_csp_header(pwa_html)
    changed = False
    for rule in fb.get("hosting", {}).get("headers", []):
        if rule.get("source") == "**":
            for hdr in rule.get("headers", []):
                if hdr.get("key") == "Content-Security-Policy" and hdr.get("value") != expected_csp:
                    hdr["value"] = expected_csp
                    changed = True
    if changed:
        write_utf8_lf(fb_path, json.dumps(fb, indent=2) + "\n")


def build_pwa_bundle(pwa_html: str, pwa_dir: Path, app_version: str) -> tuple[str, list[Path]]:
    manifest_src = PWA_SRC_DIR / "manifest.webmanifest"
    sw_tpl_src = PWA_SRC_DIR / "sw.template.js"
    icons_src = PWA_SRC_DIR / "icons"
    for req in (manifest_src, sw_tpl_src, icons_src):
        if not req.exists():
            raise FileNotFoundError(f"Missing PWA source asset: {req}")

    # Hermetic rebuild: clear stale files before emitting dist/pwa/
    if pwa_dir.exists():
        shutil.rmtree(pwa_dir)
    icons_out = pwa_dir / "icons"
    icons_out.mkdir(parents=True, exist_ok=True)

    index_out = pwa_dir / "index.html"
    write_utf8_lf(index_out, pwa_html)

    manifest_out = pwa_dir / "manifest.webmanifest"
    shutil.copyfile(manifest_src, manifest_out)

    icon_files: list[Path] = []
    for src_icon in sorted(p for p in icons_src.iterdir() if p.is_file()):
        dst_icon = icons_out / src_icon.name
        shutil.copyfile(src_icon, dst_icon)
        icon_files.append(dst_icon)

    # Deterministic content hash across precached assets for automatic SW cache busting
    hasher = hashlib.sha256()
    for asset in [index_out, manifest_out, *icon_files]:
        hasher.update(asset.relative_to(pwa_dir).as_posix().encode("utf-8"))
        hasher.update(b"\0")
        hasher.update(asset.read_bytes())
        hasher.update(b"\0")
    cache_name = f"ekagrapatta-v{app_version}-{hasher.hexdigest()[:10]}"

    sw_text = (
        sw_tpl_src.read_text(encoding="utf-8")
        .replace("{{APP_VERSION}}", app_version)
        .replace("{{CACHE_NAME}}", cache_name)
    )
    sw_out = pwa_dir / "sw.js"
    write_utf8_lf(sw_out, sw_text)
    sync_firebase_csp(pwa_html)
    return cache_name, [index_out, manifest_out, sw_out, *icon_files]


def read_png_header(path: Path) -> tuple[int, int, int]:
    data = path.read_bytes()
    if len(data) < 26 or data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
        raise ValueError(f"Invalid PNG header: {path.name}")
    width, height = struct.unpack(">II", data[16:24])
    color_type = data[25]
    return width, height, color_type


def run_pwa_qa(pwa_dir: Path, app_version: str, expected_html: str) -> tuple[list[str], dict[str, object]]:
    errors: list[str] = []
    index_path = pwa_dir / "index.html"
    manifest_path = pwa_dir / "manifest.webmanifest"
    sw_path = pwa_dir / "sw.js"

    if not index_path.is_file():
        return [f"Missing PWA index: {index_path}"], {"pwa_files": 0, "pwa_icons": 0}

    pwa_html = index_path.read_text(encoding="utf-8")
    if pwa_html != expected_html:
        errors.append("dist/pwa/index.html diverges from freshly assembled PWA HTML")
    missing_head_links = [lnk for lnk in REQUIRED_PWA_HEAD_LINKS if lnk not in pwa_html]
    if missing_head_links:
        errors.append(f"PWA index.html missing required head link(s): {missing_head_links}")

    # Manifest validation
    manifest_icons_count = 0
    if not manifest_path.is_file():
        errors.append("Missing dist/pwa/manifest.webmanifest")
    else:
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            errors.append(f"Invalid manifest.webmanifest JSON: {exc}")
            manifest = {}
        if manifest.get("display") != "standalone":
            errors.append(f"Manifest display expected 'standalone', got {manifest.get('display')!r}")
        lh_modes = manifest.get("launch_handler", {}).get("client_mode", [])
        if isinstance(lh_modes, str):
            lh_modes = [lh_modes]
        if "focus-existing" not in lh_modes:
            errors.append("Manifest missing launch_handler.client_mode including 'focus-existing'")
        if manifest.get("id") != manifest.get("start_url") or manifest.get("id") != "./":
            errors.append(f"Manifest id ({manifest.get('id')!r}) should match start_url ('./')")
        if manifest.get("theme_color") != "#F6F5F1" or manifest.get("background_color") != "#F6F5F1":
            errors.append("Manifest theme_color/background_color should match Day --paper (#F6F5F1)")
        icons = manifest.get("icons", [])
        manifest_icons_count = len(icons)
        purposes = {i.get("purpose", "") for i in icons}
        sizes = {i.get("sizes", "") for i in icons}
        if "maskable" not in purposes:
            errors.append("Manifest missing maskable icon entry")
        for req_sz in ("any", "192x192", "512x512"):
            if req_sz not in sizes:
                errors.append(f"Manifest missing icon size: {req_sz}")
        for entry in icons:
            rel = entry.get("src", "").lstrip("./")
            if not rel or not (pwa_dir / rel).is_file():
                errors.append(f"Manifest icon file missing in dist/pwa: {entry.get('src')!r}")
        for sc in manifest.get("shortcuts", []):
            for sc_icon in sc.get("icons", []):
                rel = sc_icon.get("src", "").lstrip("./")
                if not rel or not (pwa_dir / rel).is_file():
                    errors.append(f"Manifest shortcut icon missing: {sc_icon.get('src')!r}")

    # Icon PNG / SVG integrity checks (stdlib only)
    expected_pngs = {
        "icon-192.png": (192, 192, None),
        "icon-512.png": (512, 512, None),
        "icon-512-maskable.png": (512, 512, 2),   # color_type 2 = opaque RGB
        "apple-touch-icon.png": (180, 180, 2),    # color_type 2 = opaque RGB
    }
    for fname, (ew, eh, req_ct) in expected_pngs.items():
        p = pwa_dir / "icons" / fname
        if not p.is_file():
            errors.append(f"Missing PWA icon: {fname}")
        else:
            try:
                w, h, ct = read_png_header(p)
                if (w, h) != (ew, eh):
                    errors.append(f"{fname} dimensions {w}x{h} != expected {ew}x{eh}")
                if req_ct is not None and ct != req_ct:
                    errors.append(f"{fname} PNG color_type {ct} != expected opaque RGB ({req_ct})")
            except ValueError as exc:
                errors.append(str(exc))

    svg_icon = pwa_dir / "icons" / "icon.svg"
    if not svg_icon.is_file():
        errors.append("Missing PWA icon: icon.svg")
    else:
        svg_txt = svg_icon.read_text(encoding="utf-8")
        if 'viewBox="0 0 512 512"' not in svg_txt or "#3F5E53" not in svg_txt:
            errors.append("icon.svg missing expected 512x512 viewBox or Sage #3F5E53 fill")

    # Firebase hosting config checks
    fb_path = ROOT / "firebase.json"
    clean_urls = False
    if not fb_path.is_file():
        errors.append("Missing firebase.json")
    else:
        try:
            fb = json.loads(fb_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            errors.append(f"Invalid firebase.json: {exc}")
            fb = {}
        hosting = fb.get("hosting", {})
        clean_urls = bool(hosting.get("cleanUrls"))
        if hosting.get("public") != "dist/pwa":
            errors.append(f"firebase.json hosting.public expected 'dist/pwa', got {hosting.get('public')!r}")
        hdr_sources = {h.get("source"): h.get("headers", []) for h in hosting.get("headers", [])}
        def get_cc(src_glob: str) -> str:
            return next((x.get("value", "") for x in hdr_sources.get(src_glob, []) if x.get("key") == "Cache-Control"), "")
        if "no-cache" not in get_cc("/sw.js"):
            errors.append("firebase.json missing no-cache Cache-Control header for /sw.js")
        if "no-cache" not in get_cc("/"):
            errors.append("firebase.json missing no-cache Cache-Control header for /")
        if "immutable" in get_cc("/icons/**"):
            errors.append("firebase.json must not mark unfingerprinted /icons/** as immutable")
        all_hdrs = {x.get("key"): x.get("value", "") for x in hdr_sources.get("**", [])}
        csp = all_hdrs.get("Content-Security-Policy", "")
        expected_csp = compute_csp_header(pwa_html)
        if csp != expected_csp:
            errors.append("firebase.json CSP does not match exact SHA-256 hashes of dist/pwa/index.html")
        if "'unsafe-inline'" in csp:
            errors.append("firebase.json CSP must not contain 'unsafe-inline' (use SHA-256 script/style hashes)")
        for directive in (
            "default-src 'none'", "script-src 'self'", "worker-src 'self'",
            "frame-ancestors 'none'", "trusted-types ekagrapatta-sw", "require-trusted-types-for 'script'",
        ):
            if directive not in csp:
                errors.append(f"firebase.json CSP missing expected directive: {directive}")
        if "Permissions-Policy" not in all_hdrs:
            errors.append("firebase.json missing Permissions-Policy header")
        if all_hdrs.get("Cross-Origin-Opener-Policy") != "same-origin":
            errors.append("firebase.json missing Cross-Origin-Opener-Policy: same-origin header")

    # .firebaserc check
    fbrc_path = ROOT / ".firebaserc"
    if not fbrc_path.is_file():
        errors.append("Missing .firebaserc")
    else:
        try:
            fbrc = json.loads(fbrc_path.read_text(encoding="utf-8"))
            if not fbrc.get("projects", {}).get("default"):
                errors.append(".firebaserc missing projects.default")
        except json.JSONDecodeError as exc:
            errors.append(f"Invalid .firebaserc JSON: {exc}")

    # Service Worker checks
    if not sw_path.is_file():
        errors.append("Missing dist/pwa/sw.js")
    else:
        sw_txt = sw_path.read_text(encoding="utf-8")
        if "{{" in sw_txt or "}}" in sw_txt:
            errors.append("Unresolved template placeholder in dist/pwa/sw.js")
        if f"ekagrapatta-v{app_version}-" not in sw_txt:
            errors.append(f"sw.js CACHE_NAME missing ekagrapatta-v{app_version}- prefix")
        errors.extend(f"dist/pwa/sw.js: {e}" for e in check_js_delimiters(sw_txt))
        sw_urls = set(re.findall(r"""https?://[^\s'"<>\)]+""", sw_txt))
        if sw_urls:
            errors.append(f"External URLs found in dist/pwa/sw.js: {sorted(sw_urls)}")
        core_m = re.search(r"const\s+CORE_PRECACHE_URLS\s*=\s*\[([\s\S]*?)\];", sw_txt)
        icon_m = re.search(r"const\s+ICON_PRECACHE_URLS\s*=\s*\[([\s\S]*?)\];", sw_txt)
        core_entries = set(re.findall(r"""'\./([^']*)'""", core_m.group(1))) if core_m else set()
        icon_entries = set(re.findall(r"""'\./([^']*)'""", icon_m.group(1))) if icon_m else set()
        if not {"", "manifest.webmanifest", "icons/icon.svg"}.issubset(core_entries):
            errors.append(f"sw.js CORE_PRECACHE_URLS must include ./, ./manifest.webmanifest, and ./icons/icon.svg (got {sorted(core_entries)})")
        precache_entries = core_entries | icon_entries
        for precache in sorted(precache_entries):
            if precache and not (pwa_dir / precache).is_file():
                errors.append(f"sw.js precache entry missing on disk: ./{precache}")
        expected_precache = {"", "manifest.webmanifest"} | {
            p.relative_to(pwa_dir).as_posix()
            for p in (pwa_dir / "icons").iterdir() if p.is_file()
        }
        missing_precache = sorted(expected_precache - precache_entries)
        if missing_precache:
            errors.append(f"sw.js CORE/ICON_PRECACHE_URLS missing dist/pwa asset(s): {missing_precache}")
        if clean_urls and "'./index.html'" in sw_txt:
            errors.append("sw.js must not precache './index.html' when firebase.json cleanUrls is true (301 redirect breaks navigate)")
        for req_frag, msg in (
            ("cache: 'reload'", "sw.js install must use { cache: 'reload' } to avoid caching stale HTTP responses"),
            ("Promise.allSettled", "sw.js install must cache non-critical PNG icons best-effort via Promise.allSettled"),
            ("endsWith('/sw.js')", "sw.js fetch handler must bypass /sw.js"),
            ("cacheName: CACHE_NAME", "sw.js caches.match calls must scope to { cacheName: CACHE_NAME }"),
            ("!res.redirected", "sw.js dynamic cache.put must guard against redirected responses"),
            ("status: 503", "sw.js offline fetch must catch network failures with a 503 fallback Response"),
            ("cache.put('./', copy)", "sw.js navigate cache-miss fetch must repopulate './' in CACHE_NAME"),
            ("Offline — reload once connected.", "sw.js navigate offline fallback must return explicit 503 Response (never undefined)"),
        ):
            if req_frag not in sw_txt:
                errors.append(msg)

    pwa_files = [p for p in pwa_dir.rglob("*") if p.is_file()]
    return errors, {"pwa_files": len(pwa_files), "pwa_icons": manifest_icons_count}


REGEX_KEYWORDS = frozenset({
    "return", "case", "throw", "typeof", "in", "of", "else",
    "yield", "await", "void", "delete", "do", "new", "instanceof",
})
REGEX_PREV_TOKENS = frozenset({
    "", "(", "[", "{", "}", ",", ";", ":", "=", "!", "?",
    "&", "|", "+", "-", "*", "%", "^", "~", "<", ">",
})


_JS_SPECIAL_RE = re.compile(
    r"//[^\n]*"
    r"|/\*[\s\S]*?(?:\*/|\Z)"
    r"|'(?:\\[\s\S]|[^'\\\n])*'?"
    r"|\"(?:\\[\s\S]|[^\"\\\n])*\"?"
    r"|`"
    r"|/"
    r"|[()\[\]{}]"
)
_JS_REGEX_BODY_RE = re.compile(
    r"(?:\\[^\n]|\[(?:\\[^\n]|[^\]\\\n])*(?:\]|(?=\n|\Z))|[^/\\\n\[])*"
)
_JS_TPL_SPECIAL_RE = re.compile(r"\\[\s\S]|\$\{|`")
_JS_PREV_TOK_RE = re.compile(r"([A-Za-z_$][A-Za-z0-9_$]*|[0-9][A-Za-z0-9_.]*|\+\+|--|\S)\s*$")


def scan_js_full(
    js_code: str,
    want_comments: bool = False,
    want_literals: bool = False,
    check_delims: bool = False,
) -> tuple[str, str, list[str]]:
    """Single regex/template-aware JS scanner for comment stripping, literal stripping, and delimiter checks."""
    out_c: list[str] = []
    out_l: list[str] = []
    errors: list[str] = []
    stack: list[tuple[str, int]] = []
    pairs = {"(": ")", "[": "]", "{": "}"}
    closing = {")": "(", "]": "[", "}": "{"}

    append_c = out_c.append
    append_l = out_l.append
    search_code = _JS_SPECIAL_RE.search
    match_regex = _JS_REGEX_BODY_RE.match
    search_tpl = _JS_TPL_SPECIAL_RE.search

    n = len(js_code)
    pos = 0
    state = "code"
    brace_depth = 0
    tpl_brace_depth: list[int] = []
    last_lit_pos = -1
    last_lit_kind = ""
    comment_ranges: list[tuple[int, int]] = []

    def prev_token_before(slash_pos: int) -> str:
        cur = slash_pos
        c_idx = len(comment_ranges) - 1
        while cur > 0:
            while cur > 0 and js_code[cur - 1].isspace():
                cur -= 1
            if cur == 0:
                return ""
            while c_idx >= 0 and comment_ranges[c_idx][1] > cur:
                c_idx -= 1
            if c_idx >= 0 and comment_ranges[c_idx][1] == cur:
                cur = comment_ranges[c_idx][0]
                c_idx -= 1
                continue
            if cur == last_lit_pos:
                return last_lit_kind
            pm = _JS_PREV_TOK_RE.search(js_code, max(0, cur - 64), cur)
            if not pm:
                return ""
            t = pm.group(1)
            return "num" if t[0].isdigit() else t
        return ""

    while pos < n:
        if state == "tpl":
            m = search_tpl(js_code, pos)
            if m is None:
                chunk = js_code[pos:n]
                if want_comments:
                    append_c(chunk)
                if want_literals:
                    nl_cnt = chunk.count("\n")
                    if nl_cnt:
                        append_l("\n" * nl_cnt)
                pos = n
                break
            ms = m.start()
            me = m.end()
            if ms > pos:
                chunk = js_code[pos:ms]
                if want_comments:
                    append_c(chunk)
                if want_literals:
                    nl_cnt = chunk.count("\n")
                    if nl_cnt:
                        append_l("\n" * nl_cnt)
            tok = m.group()
            pos = me
            if tok[0] == "\\":
                if want_comments:
                    append_c(tok)
                if want_literals and tok == "\\\n":
                    append_l("\n")
            elif tok == "`":
                if want_comments:
                    append_c("`")
                if want_literals:
                    append_l(" ")
                state = "code"
                last_lit_pos = pos
                last_lit_kind = "tpl"
            else:  # "${"
                if want_comments:
                    append_c("${")
                if want_literals:
                    append_l(" ")
                tpl_brace_depth.append(brace_depth)
                brace_depth += 1
                if check_delims:
                    stack.append(("{", ms))
                state = "code"
            continue

        m = search_code(js_code, pos)
        if m is None:
            chunk = js_code[pos:n]
            if want_comments:
                append_c(chunk)
            if want_literals:
                append_l(chunk)
            pos = n
            break

        ms = m.start()
        me = m.end()
        if ms > pos:
            chunk = js_code[pos:ms]
            if want_comments:
                append_c(chunk)
            if want_literals:
                append_l(chunk)

        tok = m.group()
        ch = tok[0]
        pos = me

        if ch in pairs:
            if ch == "{":
                brace_depth += 1
            if check_delims:
                stack.append((ch, ms))
            if want_comments:
                append_c(ch)
            if want_literals:
                append_l(ch)
        elif ch in closing:
            if check_delims:
                if not stack or stack[-1][0] != closing[ch]:
                    line_no = js_code.count("\n", 0, ms) + 1
                    errors.append(f"Unmatched {ch!r} at JS line {line_no}")
                else:
                    stack.pop()
            if ch == "}":
                if brace_depth > 0:
                    brace_depth -= 1
                if tpl_brace_depth and brace_depth == tpl_brace_depth[-1]:
                    tpl_brace_depth.pop()
                    state = "tpl"
                    if want_comments:
                        append_c("}")
                    if want_literals:
                        append_l(" ")
                    continue
            if want_comments:
                append_c(ch)
            if want_literals:
                append_l(ch)
        elif ch == "`":
            state = "tpl"
            if want_comments:
                append_c("`")
            if want_literals:
                append_l(" ")
        elif ch == "'" or ch == '"':
            nl_cnt = tok.count("\n")
            if len(tok) >= 2 and tok[-1] == ch:
                bs = 0
                k = len(tok) - 2
                while k >= 1 and tok[k] == "\\":
                    bs += 1
                    k -= 1
                terminated = (bs % 2 == 0)
            else:
                terminated = False
            if terminated:
                if want_comments:
                    append_c(tok)
                if want_literals:
                    append_l(" " + ("\n" * nl_cnt) + " ")
                last_lit_pos = pos
                last_lit_kind = "str"
            else:
                if want_comments:
                    append_c(tok)
                if want_literals:
                    append_l(" " + ("\n" * nl_cnt))
                if check_delims:
                    s_name = "sq" if ch == "'" else "dq"
                    if pos < n and js_code[pos] == "\n":
                        line_no = js_code.count("\n", 0, pos) + 1
                        errors.append(f"Unterminated JS {s_name} literal before newline at line {line_no}")
                    else:
                        state = s_name
        elif tok.startswith("//"):
            comment_ranges.append((ms, me))
            if want_comments:
                append_c(" ")
            if want_literals:
                append_l(" ")
        elif tok.startswith("/*"):
            comment_ranges.append((ms, me))
            nl_cnt = tok.count("\n")
            closed = len(tok) >= 4 and tok.endswith("*/")
            if not closed:
                state = "block_comment"
            rep = ("\n" * nl_cnt) + (" " if closed else "")
            if rep:
                if want_comments:
                    append_c(rep)
                if want_literals:
                    append_l(rep)
        else:  # single "/"
            pt = prev_token_before(ms)
            if pt in REGEX_PREV_TOKENS or pt in REGEX_KEYWORDS:
                rm = match_regex(js_code, pos)
                body_end = rm.end()
                if body_end < n and js_code[body_end] == "/":
                    if want_comments:
                        append_c(js_code[ms : body_end + 1])
                    if want_literals:
                        append_l("  ")
                    pos = body_end + 1
                    last_lit_pos = pos
                    last_lit_kind = "regex"
                else:
                    if want_comments:
                        append_c(js_code[ms:body_end])
                    if want_literals:
                        append_l(" ")
                    pos = body_end
                    if check_delims:
                        if pos < n and js_code[pos] == "\n":
                            line_no = js_code.count("\n", 0, pos) + 1
                            errors.append(f"Unterminated JS regex literal before newline at line {line_no}")
                        else:
                            state = "regex"
            else:
                if want_comments:
                    append_c("/")
                if want_literals:
                    append_l("/")

    if check_delims:
        if stack:
            err_stack = [(c, js_code.count("\n", 0, p) + 1) for c, p in stack[:5]]
            errors.append(f"Unclosed delimiters in JS: {err_stack}")
        if state not in ("code", "line_comment"):
            errors.append(f"Unterminated JS lexer state at EOF: {state}")

    return (
        "".join(out_c) if want_comments else "",
        "".join(out_l) if want_literals else "",
        errors,
    )


def strip_js_comments(js_code: str) -> str:
    """Replace JS line/block comments with whitespace while preserving strings, templates, and regexes."""
    return scan_js_full(js_code, want_comments=True)[0]


def strip_js_literals(js_code: str) -> str:
    """Replace JS comments, strings, regexes, and template text with spaces while preserving code and ${...}."""
    return scan_js_full(js_code, want_literals=True)[1]


def check_js_delimiters(js_code: str) -> list[str]:
    """Verify balanced (), [], {} outside strings, template literals, comments, and regexes."""
    return scan_js_full(js_code, check_delims=True)[2]

class AuditHTMLParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.stack: list[str] = []
        self.ids: list[str] = []
        self.id_attr_refs: list[tuple[str, str]] = []
        self.inline_handlers: list[tuple[str, str]] = []
        self.inline_styles: list[str] = []
        self.nested_interactive: list[tuple[str, str]] = []
        self.errors: list[str] = []

    def _audit_attrs(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        interactive = {"button", "a", "input", "select", "textarea"}
        if tag in interactive and any(p in interactive for p in self.stack):
            self.nested_interactive.append((self.stack[-1], tag))

        for k, v in attrs:
            kl = k.lower()
            if kl == "id" and v:
                self.ids.append(v)
            elif kl in ("aria-controls", "aria-labelledby", "for") and v:
                for tok in v.split():
                    self.id_attr_refs.append((kl, tok))
            elif kl.startswith("on"):
                self.inline_handlers.append((tag, kl))
            elif kl == "style":
                self.inline_styles.append(tag)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        self._audit_attrs(t, attrs)
        if t not in VOID_TAGS:
            self.stack.append(t)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self._audit_attrs(tag.lower(), attrs)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in VOID_TAGS:
            return
        if not self.stack or self.stack[-1] != t:
            self.errors.append(f"Mismatched closing tag </{t}> (open stack tail: {self.stack[-3:]})")
        else:
            self.stack.pop()


def run_qa(html_text: str) -> tuple[list[str], dict[str, object]]:
    errors: list[str] = []

    style_blocks = re.findall(r"<style>(.*?)</style>", html_text, re.S)
    script_blocks = re.findall(r"<script>(.*?)</script>", html_text, re.S)
    if len(style_blocks) != 1:
        errors.append(f"Expected 1 <style> block, found {len(style_blocks)}")
    if len(script_blocks) != 2:
        errors.append(f"Expected 2 <script> blocks (pre-paint theme + app), found {len(script_blocks)}")

    css_text = style_blocks[0] if style_blocks else ""
    app_js = script_blocks[-1] if script_blocks else ""

    html_skeleton = re.sub(r"<style>.*?</style>", "<style></style>", html_text, flags=re.S)
    html_skeleton = re.sub(r"<script>.*?</script>", "<script></script>", html_skeleton, flags=re.S)

    parser = AuditHTMLParser()
    parser.feed(html_skeleton)
    parser.close()
    errors.extend(parser.errors)
    if parser.stack:
        errors.append(f"Unclosed HTML tags: {parser.stack}")
    if parser.inline_handlers:
        errors.append(f"Inline on* handlers found: {parser.inline_handlers}")
    if parser.inline_styles:
        errors.append(f"Inline style= attributes found: {parser.inline_styles}")
    if parser.nested_interactive:
        errors.append(f"Nested interactive controls found: {parser.nested_interactive}")

    # Duplicate IDs
    seen_ids: set[str] = set()
    dup_ids: list[str] = []
    for dom_id in parser.ids:
        if dom_id in seen_ids:
            dup_ids.append(dom_id)
        seen_ids.add(dom_id)
    if dup_ids:
        errors.append(f"Duplicate DOM IDs: {dup_ids}")

    # HTML aria-controls / aria-labelledby / <label for> target ID verification
    missing_aria_refs = sorted({f"{attr}={ref}" for attr, ref in parser.id_attr_refs if ref not in seen_ids})
    if missing_aria_refs:
        errors.append(f"HTML ARIA/label attributes reference missing DOM IDs: {missing_aria_refs}")

    # DOM ID references in JS/TS
    js_id_refs = set(re.findall(
        r"""(?:byId|byIdOrNull|byIdOrNullAs|byInput|bySelect|byTextArea|byButton|onClick|onInput|onTextAreaInput|onChange|onSelectChange|getElementById|setActiveTab|syncLivePill|syncToggleBtn|openModal|closeModal|bindDurationInput)\(\s*['"]([a-zA-Z0-9_-]+)['"]""",
        app_js
    ))
    modal_m = re.search(r"MODAL_IDS\s*=\s*\[([^\]]+)\]", app_js)
    if modal_m:
        js_id_refs.update(re.findall(r"""['"]([a-zA-Z0-9_-]+)['"]""", modal_m.group(1)))
    voice_m = re.search(r"VOICE_DOM_BINDINGS\s*=\s*\[([\s\S]*?)\n\s*\];?", app_js)
    if voice_m:
        js_id_refs.update(re.findall(r"""\[\s*['"]([a-zA-Z0-9_-]+)['"]""", voice_m.group(1)))
    for cfg_m in re.finditer(r"syncBlockComposerFields\(\{([\s\S]*?)\}", app_js):
        js_id_refs.update(re.findall(r"""\w+Id\s*:\s*['"]([a-zA-Z0-9_-]+)['"]""", cfg_m.group(1)))
    missing_ids = sorted(i for i in js_id_refs if i not in seen_ids)
    if missing_ids:
        errors.append(f"JS references missing DOM IDs: {missing_ids}")

    # CSS custom properties
    css_defined = set(re.findall(r"(--[a-zA-Z0-9-]+)\s*:", css_text))
    css_used = set(re.findall(r"var\((--[a-zA-Z0-9-]+)", css_text + "\n" + app_js))
    undef_vars = sorted(css_used - css_defined)
    unused_vars = sorted(css_defined - css_used)
    if undef_vars:
        errors.append(f"Undefined CSS vars: {undef_vars}")
    if unused_vars:
        errors.append(f"Unused CSS vars: {unused_vars}")

    # External URLs
    urls = set(re.findall(r"""https?://[^\s'"<>\)]+""", html_text))
    bad_urls = sorted(u for u in urls if u not in ALLOWED_URLS)
    if bad_urls:
        errors.append(f"External URLs found: {bad_urls}")

    # Forbidden JS patterns (Trusted Types zero-sink guarantee)
    for pat, label in [
        (r"\.innerHTML\b", "innerHTML"),
        (r"\.outerHTML\b", "outerHTML"),
        (r"insertAdjacentHTML\b", "insertAdjacentHTML"),
        (r"\beval\s*\(", "eval()"),
        (r"\bnew\s+Function\b", "new Function()"),
        (r"document\.write\s*\(", "document.write()"),
        (r"\bimportScripts\s*\(", "importScripts()"),
        (r"\bsetTimeout\s*\(\s*['\"`]", "setTimeout(string)"),
        (r"\bsetInterval\s*\(\s*['\"`]", "setInterval(string)"),
    ]:
        if re.search(pat, app_js):
            errors.append(f"Forbidden JS pattern found: {label}")

    # Zero-shim verification
    for pat, label in [
        (r"\bautoStartRest\b", "autoStartRest"),
        (r"\bsoundEnabled\b", "soundEnabled"),
        (r"\braw\.note\b", "raw.note"),
        (r"\bneedsVersionBump\b", "needsVersionBump"),
    ]:
        if re.search(pat, app_js):
            errors.append(f"Legacy shim remnant found: {label}")

    # Single-pass JS scan for app_js (comments and delimiter balance in one traversal)
    app_js_clean, _app_js_literals, app_delim_errs = scan_js_full(
        app_js, want_comments=True, want_literals=False, check_delims=True
    )
    pre_scripts_clean = [strip_js_comments(s) for s in script_blocks[:-1]]
    all_scripts_clean = "\n".join([*pre_scripts_clean, app_js_clean]) if script_blocks else ""

    # localStorage write boundary check (across ALL <script> blocks, comments stripped)
    ls_writes = [
        m.group(2).strip()
        for m in re.finditer(r"(function\s+)?\blsSet\(\s*([^,\n]+?)\s*,", all_scripts_clean)
        if not m.group(1)
    ]
    bad_ls = [k for k in ls_writes if k not in ALLOWED_LS_KEYS]
    if bad_ls:
        errors.append(f"Unexpected lsSet() key(s): {bad_ls}")
    raw_ls_writes = re.findall(r"localStorage\s*(?:\.\s*setItem\s*\(|\[['\"]setItem['\"]\])", all_scripts_clean)
    if len(raw_ls_writes) != 1:
        errors.append(f"Expected exactly 1 localStorage.setItem (inside lsSet helper), found {len(raw_ls_writes)}")

    # JS/TS delimiter balance (compiled app + behavioral test harness + TypeScript sources)
    errors.extend(app_delim_errs)
    beh_files = [
        ROOT / "tests" / "unit-pure.ts",
        ROOT / "tests" / "e2e-smoke.mjs",
        ROOT / "tests" / "behavioral.ts",
        ROOT / "tests" / "types.ts",
        ROOT / "tests" / "harness-entry.ts",
        *sorted((ROOT / "tests" / "suites").glob("*.ts")),
        *(sorted(TS_DIR.rglob("*.ts")) if TS_DIR.is_dir() else []),
    ]
    for beh_path in beh_files:
        if beh_path.is_file():
            rel_beh = beh_path.relative_to(ROOT)
            errors.extend(f"{rel_beh}: {e}" for e in check_js_delimiters(beh_path.read_text(encoding="utf-8")))

    # Unused CSS class check (strip CSS comments; O(N) token set + exact fallback; exclude dynamic heat-l0..4)
    css_no_comments = re.sub(r"/\*.*?\*/", "", css_text, flags=re.S)
    body_and_js = html_text[html_text.index("</style>"):] if "</style>" in html_text else ""
    css_classes = {c for c in re.findall(r"\.([a-zA-Z_-][a-zA-Z0-9_-]*)", css_no_comments) if not re.match(r"^\d", c)}
    body_tokens = set(re.findall(r"[a-zA-Z0-9_-]+", body_and_js))
    unused_classes = sorted(
        c for c in css_classes
        if not re.match(r"^heat-l[0-4]$", c)
        and c not in body_tokens
        and not re.search(rf"\b{re.escape(c)}\b", body_and_js)
    )
    if unused_classes:
        errors.append(f"Unused CSS classes: {unused_classes}")

    # Active JS modifier check (ensure toggled/assigned is-* state classes exist in CSS)
    js_modifiers = set(re.findall(r"""classList\.(?:toggle|add)\(\s*['"](is-[a-zA-Z0-9-]+)['"]""", app_js_clean))
    for cls_str in re.findall(r"""className\s*:\s*['"]([^'"]+)['"]""", app_js_clean):
        js_modifiers.update(tok for tok in cls_str.split() if tok.startswith("is-"))
    missing_mods = sorted(m for m in js_modifiers if not re.search(rf"\.{re.escape(m)}(?![a-zA-Z0-9_-])", css_no_comments))
    if missing_mods:
        errors.append(f"JS toggles CSS state class(es) missing from CSS: {missing_mods}")

    # App version alignment across constants and HTML title/settings badge
    av_m = re.search(r"\b(?:const|var)\s+APP_VERSION\s*=\s*['\"]?([a-zA-Z0-9]+)['\"]?", app_js_clean)
    if not av_m:
        errors.append("Missing APP_VERSION constant")
    else:
        app_v = av_m.group(1)
        if "<title>Ekagra Patta</title>" not in html_skeleton:
            errors.append("HTML <title> must be exact <title>Ekagra Patta</title> (no version suffix on tab hover)")
        if f"Personalize · Local-First · v{app_v}" not in html_skeleton:
            errors.append(f"Settings modal missing expected version badge Personalize · Local-First · v{app_v}")

    # Schema version & pre-paint theme hint alignment check
    sv_m = re.search(r"\b(?:const|var)\s+SCHEMA_VERSION\s*=\s*(\d+)", app_js_clean)
    if not sv_m:
        errors.append("Missing SCHEMA_VERSION constant")
    else:
        expected_device_key = f"ekagrapatta.v{sv_m.group(1)}.device"
        if expected_device_key not in (script_blocks[0] if script_blocks else ""):
            errors.append(f"Pre-paint device prefs script missing expected key {expected_device_key}")

    # Compiled JS function count telemetry (dead-symbol checking enforced by tsc noUnusedLocals + esbuild IIFE tree-shaking)
    fn_names = re.findall(r"^\s+(?:async\s+)?function\s+([a-zA-Z0-9_]+)\s*\(", app_js_clean, re.M)

    stats = {
        "bytes": len(html_text.encode("utf-8")),
        "gzip_bytes": len(gzip.compress(html_text.encode("utf-8"), 9)),
        "lines": len(html_text.splitlines()),
        "dom_ids_total": len(seen_ids),
        "dom_ids_referenced": len(js_id_refs),
        "css_vars_defined": len(css_defined),
        "css_vars_used": len(css_used),
        "js_functions": len(fn_names),
    }
    return errors, stats


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Build Ekagra Patta va156 PWA from modular sources.")
    ap.add_argument("--pwa-dir", type=Path, default=DEFAULT_PWA_DIR, help="Output PWA directory (default: dist/pwa)")
    ap.add_argument("--minify", action="store_true", help="Minify HTML/CSS/JS in dist/pwa/index.html for production deploy")
    ap.add_argument("--check", action="store_true", help="Run full CLEER static, PWA & behavioral QA verification after build")
    args = ap.parse_args(argv)

    pwa_html, css_files, js_files, app_version = assemble(minify=args.minify)
    cache_name, pwa_files = build_pwa_bundle(pwa_html, args.pwa_dir, app_version)

    mode_tag = " [minified]" if args.minify else ""
    print(
        f"Built PWA{mode_tag} {args.pwa_dir} ({len(pwa_files)} files, cache={cache_name}, "
        f"index.html {len(pwa_html.encode('utf-8')):,} bytes, {len(pwa_html.splitlines()):,} lines)"
    )
    print(f"  CSS modules ({len(css_files)}): " + ", ".join(p.name for p in css_files))
    print(f"  TS modules ({len(js_files)}): " + ", ".join(p.name for p in js_files))

    if args.check:
        # Keep static & structural QA anchored to the unminified assembly even when --minify is passed
        qa_html = assemble(minify=False)[0] if args.minify else pwa_html
        tsc_errs, tsc_status = run_tsc_check()
        errors, stats = run_qa(qa_html)
        errors.extend(tsc_errs)
        if args.minify:
            min_skel = re.sub(r"<(style|script)>.*?</\1>", r"<\1></\1>", pwa_html, flags=re.S)
            min_parser = AuditHTMLParser()
            min_parser.feed(min_skel)
            min_parser.close()
            errors.extend(f"Minified HTML: {e}" for e in min_parser.errors)
            if min_parser.stack:
                errors.append(f"Minified HTML unclosed tags: {min_parser.stack}")
            min_urls = sorted(u for u in set(re.findall(r"""https?://[^\s'"<>\)]+""", pwa_html)) if u not in ALLOWED_URLS)
            if min_urls:
                errors.append(f"Minified HTML external URLs found: {min_urls}")
            min_scripts = re.findall(r"<script>(.*?)</script>", pwa_html, re.S)
            min_app_js = min_scripts[-1] if len(min_scripts) == 2 else ""
            if "__EKAGRA__" in min_app_js:
                errors.append("Minified HTML contains forbidden __EKAGRA__ hook")
            for pat, label in (
                (r"\.innerHTML\b", "innerHTML"),
                (r"\.outerHTML\b", "outerHTML"),
                (r"insertAdjacentHTML\b", "insertAdjacentHTML"),
                (r"\beval\s*\(", "eval()"),
                (r"\bnew\s+Function\b", "new Function()"),
                (r"document\.write\s*\(", "document.write()"),
            ):
                if re.search(pat, min_app_js):
                    errors.append(f"Minified HTML forbidden JS pattern found: {label}")
            min_ls_writes = re.findall(r"localStorage\s*(?:\.\s*setItem\s*\(|\[['\"]setItem['\"]\])", "\n".join(min_scripts))
            if len(min_ls_writes) != 1:
                errors.append(f"Minified HTML expected 1 localStorage.setItem, found {len(min_ls_writes)}")
        print(f"TypeScript QA: {tsc_status}")
        ship_raw = len(pwa_html.encode("utf-8"))
        ship_gz = len(gzip.compress(pwa_html.encode("utf-8"), 9))
        print(
            f"QA Stats: {ship_raw:,} B raw | {ship_gz:,} B gzip | "
            f"IDs {stats['dom_ids_referenced']}/{stats['dom_ids_total']} | "
            f"CSS vars {stats['css_vars_used']}/{stats['css_vars_defined']} | "
            f"JS fns {stats['js_functions']}"
        )
        pwa_errs, pwa_stats = run_pwa_qa(args.pwa_dir, app_version, pwa_html)
        print(f"PWA QA: {pwa_stats['pwa_files']} files | {pwa_stats['pwa_icons']} manifest icons | {len(pwa_errs)} errors")
        errors.extend(pwa_errs)

        qa_mod_path = ROOT / "tests" / "qa_full.py"
        if qa_mod_path.is_file():
            import importlib.util
            spec = importlib.util.spec_from_file_location("ekagrapatta_qa_full", qa_mod_path)
            if spec and spec.loader:
                qa_mod = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(qa_mod)
                full_errs, full_stats = qa_mod.run_full_qa(qa_html)
                print(
                    f"Full QA: WCAG {full_stats['wcag_checks']} checks (min {full_stats['wcag_min_ratio']:.2f}:1 Day/Night/Gray) | "
                    f"Domain QA {full_stats['domain_passed']}/{full_stats['domain_checks']} | "
                    f"Delegates {full_stats['delegates_verified']} | Node: {full_stats['node_behavioral']}"
                )
                errors.extend(full_errs)

        if errors:
            print("QA FAILED:")
            for err in errors:
                print(f"  - {err}")
            return 1
        print("QA PASSED: 0 errors.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
