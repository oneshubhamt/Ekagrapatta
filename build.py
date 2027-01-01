#!/usr/bin/env python3
"""
Ekagra Patta va185 — Modular PWA Builder (v2.5 Strict TypeScript Pipeline)
--------------------------------------------------------------------------
Compiles src/index.template.html + src/css/*.css + esbuild-bundled
src/ts/ ES modules (standalone IIFE via src/ts/bootstrap.ts) into:
  dist/pwa/ — 100% offline, Firebase-ready Progressive Web App bundle
              (index.html, app.<hash>.css, app.<hash>.js, manifest.webmanifest, sw.js, icons/*)

Usage:
  python3 build.py                         # Build unminified dist/pwa/ (hashed app.<hash>.css/js)
  python3 build.py --minify                # Build minified production dist/pwa/
  python3 build.py --check                 # Build + run full CLEER static, PWA & behavioral QA
  python3 build.py --minify --check --e2e  # Full pre-release gate incl. Playwright E2E smoke
  python3 build.py --pwa-dir path          # Custom PWA output directory (default: dist/pwa)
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
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parent
SRC_DIR = ROOT / "src"
TEMPLATE_PATH = SRC_DIR / "index.template.html"
CSS_DIR = SRC_DIR / "css"
JS_DIR = SRC_DIR / "js"
TS_DIR = SRC_DIR / "ts"
TS_BOOT_ENTRY = TS_DIR / "bootstrap.ts"
TS_LAYER_ORDER: dict[str, int] = {
    "core": 1, "storage": 2, "runtime": 3, "timer": 4,
    "views": 5, "actions": 6, "platform": 7, "events": 8, "": 9,
}
DOM_IDS_TYPES_PATH = TS_DIR / "types" / "dom-ids.generated.ts"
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
    "p", "hr", "br", "dialog", "template", "option", "optgroup",
    "svg", "defs", "symbol", "path", "line", "rect", "circle", "polygon", "polyline", "use",
})


class _DomIdCollector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.id_tags: dict[str, str] = {}
        self.lazy_ids: set[str] = set()
        self.modal_lazy_ids: dict[str, set[str]] = {}
        self._dialog_stack: list[str] = []
        self._tag_stack: list[tuple[str, bool]] = []
        self._tpl_modal_stack: list[str | None] = []

    def _active_lazy_modal(self) -> str | None:
        for m in reversed(self._tpl_modal_stack):
            if m:
                return m
        return None

    def _record(self, tag: str, attrs: list[tuple[str, str | None]]) -> tuple[str | None, str]:
        t = tag.lower()
        found_id: str | None = None
        role = ""
        for k, v in attrs:
            kl = k.lower()
            if kl == "id" and v:
                found_id = v
            elif kl == "role" and v:
                role = v
        if found_id and found_id not in self.id_tags:
            self.id_tags[found_id] = t
            owner_modal = self._active_lazy_modal()
            if owner_modal:
                self.lazy_ids.add(found_id)
                self.modal_lazy_ids.setdefault(owner_modal, set()).add(found_id)
        return found_id, role

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        found_id, role = self._record(t, attrs)
        is_dialog = bool(role == "dialog" and found_id)
        if t not in VOID_TAGS:
            self._tag_stack.append((t, is_dialog))
            if is_dialog and found_id:
                self._dialog_stack.append(found_id)
        if t == "template":
            owner = self._dialog_stack[-1] if (found_id and found_id.startswith("tpl-modal-") and self._dialog_stack) else None
            self._tpl_modal_stack.append(owner)
            if owner:
                self.modal_lazy_ids.setdefault(owner, set())

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "template" and self._tpl_modal_stack:
            self._tpl_modal_stack.pop()
        for idx in range(len(self._tag_stack) - 1, -1, -1):
            if self._tag_stack[idx][0] == t:
                _, was_dialog = self._tag_stack.pop(idx)
                if was_dialog and self._dialog_stack:
                    self._dialog_stack.pop()
                break

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self._record(tag, attrs)


DOM_TAG_TS_TYPES: dict[str, str] = {
    "input": "HTMLInputElement",
    "select": "HTMLSelectElement",
    "textarea": "HTMLTextAreaElement",
    "button": "HTMLButtonElement",
    "template": "HTMLTemplateElement",
    "svg": "SVGSVGElement",
    "symbol": "SVGSymbolElement",
    "meta": "HTMLMetaElement",
}


def generate_dom_ids_ts(template_text: str) -> str:
    """Generate compile-time DomElementMap & tag-specific Dom*Id unions from src/index.template.html."""
    skel = re.sub(r"<(style|script)>.*?</\1>", r"<\1></\1>", template_text, flags=re.S)
    collector = _DomIdCollector()
    collector.feed(skel)
    collector.close()
    entries = [
        f"  '{dom_id}': {DOM_TAG_TS_TYPES.get(tag, 'HTMLElement')};"
        for dom_id, tag in sorted(collector.id_tags.items())
    ]
    modal_blocks: list[str] = []
    for modal_id in sorted(collector.modal_lazy_ids):
        m_ids = sorted(collector.modal_lazy_ids[modal_id])
        m_union = "\n".join(f"    | '{dom_id}'" for dom_id in m_ids) if m_ids else "    never"
        modal_blocks.append(f"  '{modal_id}':\n{m_union};")
    return (
        "/* =========================================================================\n"
        " * AUTO-GENERATED DOM ELEMENT ID MAP (DO NOT EDIT MANUALLY — RUN build.py)\n"
        " * ========================================================================= */\n"
        "export interface DomElementMap {\n"
        + "\n".join(entries)
        + "\n}\n\n"
        "export interface ModalDomIdMap {\n"
        + "\n".join(modal_blocks)
        + "\n}\n\n"
        "export type DomId = keyof DomElementMap;\n"
        "export type LazyModalId = keyof ModalDomIdMap;\n"
        "export type LazyDomId = ModalDomIdMap[LazyModalId];\n"
        "export type EagerDomId = Exclude<DomId, LazyDomId>;\n"
        "export type DomHtmlId = {\n"
        "  [K in DomId]: DomElementMap[K] extends HTMLElement ? K : never;\n"
        "}[DomId];\n"
        "export type DomIdsOf<T extends Element> = {\n"
        "  [K in DomId]: [DomElementMap[K], T] extends [T, DomElementMap[K]] ? K : never;\n"
        "}[DomId];\n"
        "export type DomInputId = DomIdsOf<HTMLInputElement>;\n"
        "export type DomSelectId = DomIdsOf<HTMLSelectElement>;\n"
        "export type DomTextAreaId = DomIdsOf<HTMLTextAreaElement>;\n"
        "export type DomButtonId = DomIdsOf<HTMLButtonElement>;\n"
        "export type DomTemplateId = DomIdsOf<HTMLTemplateElement>;\n"
        "export type EagerDomHtmlId = Extract<EagerDomId, DomHtmlId>;\n"
        "export type EagerDomInputId = Extract<EagerDomId, DomInputId>;\n"
        "export type EagerDomSelectId = Extract<EagerDomId, DomSelectId>;\n"
        "export type EagerDomButtonId = Extract<EagerDomId, DomButtonId>;\n"
        "export type ModalDomId<M extends LazyModalId> = ModalDomIdMap[M];\n"
        "export type ModalDomHtmlId<M extends LazyModalId> = Extract<ModalDomIdMap[M], DomHtmlId>;\n"
        "export type ModalDomInputId<M extends LazyModalId> = Extract<ModalDomIdMap[M], DomInputId>;\n"
        "export type ModalDomSelectId<M extends LazyModalId> = Extract<ModalDomIdMap[M], DomSelectId>;\n"
        "export type ModalDomTextAreaId<M extends LazyModalId> = Extract<ModalDomIdMap[M], DomTextAreaId>;\n"
        "export type ModalDomButtonId<M extends LazyModalId> = Extract<ModalDomIdMap[M], DomButtonId>;\n"
    )


def sync_dom_ids_types(template_text: str, *, check_only: bool = False) -> list[str]:
    if not DOM_IDS_TYPES_PATH.parent.is_dir():
        return []
    expected = generate_dom_ids_ts(template_text)
    if not DOM_IDS_TYPES_PATH.is_file() or DOM_IDS_TYPES_PATH.read_text(encoding="utf-8") != expected:
        if check_only:
            return [f"Stale {DOM_IDS_TYPES_PATH.relative_to(ROOT)} — run `python3 build.py` to regenerate"]
        write_utf8_lf(DOM_IDS_TYPES_PATH, expected)
    return []


def minify_css_with_esbuild(css_text: str) -> str:
    """Minify assembled CSS using esbuild's spec-compliant CSS minifier (zero extra deps)."""
    esbuild_cmd = find_local_bin("esbuild")
    if not esbuild_cmd:
        raise RuntimeError(
            "esbuild not found in node_modules. Run `npm ci` (or `npm install`) before minifying CSS."
        )
    cmd = [*esbuild_cmd, "--loader=css", "--minify", "--charset=utf8", "--legal-comments=none"]
    res = subprocess.run(cmd, cwd=ROOT, input=css_text, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"esbuild CSS minification failed:\n{res.stderr or res.stdout}")
    return res.stdout.strip()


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


def collect_runtime_ts_files(ts_dir: Path = TS_DIR) -> list[Path]:
    if not ts_dir.is_dir():
        raise FileNotFoundError(f"Missing module directory: {ts_dir}")
    files = [
        p for p in ts_dir.rglob("*.ts")
        if p.is_file() and "types" not in p.relative_to(ts_dir).parts
    ]
    if not files:
        raise FileNotFoundError(f"No runtime *.ts modules found in {ts_dir}")
    def sort_key(p: Path) -> tuple[int, str]:
        rel = p.relative_to(ts_dir)
        layer = rel.parts[0] if len(rel.parts) > 1 else ""
        return (TS_LAYER_ORDER.get(layer, 99), rel.as_posix())
    return sorted(files, key=sort_key)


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
    if len(configs) > 1:
        def _run_cfg(cfg: Path) -> tuple[Path, subprocess.CompletedProcess[str]]:
            return cfg, subprocess.run([*tsc_cmd, "--noEmit", "-p", str(cfg)], cwd=ROOT, capture_output=True, text=True)

        with ThreadPoolExecutor(max_workers=len(configs)) as ex:
            results = list(ex.map(_run_cfg, configs))
    else:
        results = [
            (cfg, subprocess.run([*tsc_cmd, "--noEmit", "-p", str(cfg)], cwd=ROOT, capture_output=True, text=True))
            for cfg in configs
        ]
    for cfg, res in results:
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


def assemble(
    *, minify: bool = False, include_qa: bool = False, write_repo_files: bool = True
) -> tuple[str, list[Path], list[Path], str, dict[str, str], str]:
    """Assemble canonical PWA index.html + content-hashed app.<hash>.css/js (+ optional unminified QA HTML)."""
    if not TEMPLATE_PATH.is_file():
        raise FileNotFoundError(f"Missing template: {TEMPLATE_PATH}")

    template = TEMPLATE_PATH.read_text(encoding="utf-8")
    if write_repo_files:
        sync_dom_ids_types(template)
    for marker in ("{{CSS}}", "{{JS}}"):
        if template.count(marker) != 1:
            raise ValueError(f"Template must contain exactly one {marker} marker")

    css_files = collect_ordered_files(CSS_DIR, ".css")
    if JS_DIR.is_dir() and any(JS_DIR.glob("*.js")):
        raise RuntimeError(f"Legacy JS files still present in {JS_DIR}; all runtime modules must live in {TS_DIR}")
    if not TS_BOOT_ENTRY.is_file():
        raise FileNotFoundError(f"Missing TypeScript bootstrap entry: {TS_BOOT_ENTRY}")

    ts_runtime_files = collect_runtime_ts_files(TS_DIR)
    raw_css = "\n\n".join(
        indent_block(p.read_text(encoding="utf-8")) for p in css_files
    )
    if minify:
        with ThreadPoolExecutor(max_workers=3 if include_qa else 2) as ex:
            unmin_fut = ex.submit(bundle_ts_entry, TS_BOOT_ENTRY, minify=False) if include_qa else None
            css_fut = ex.submit(minify_css_with_esbuild, raw_css)
            js_fut = ex.submit(bundle_ts_entry, TS_BOOT_ENTRY, minify=True)
            unmin_js = unmin_fut.result().rstrip("\n") if unmin_fut else ""
            css_bundle = css_fut.result()
            js_bundle = js_fut.result().rstrip("\n")
    else:
        unmin_js = bundle_ts_entry(TS_BOOT_ENTRY, minify=False).rstrip("\n")
        css_bundle = raw_css
        js_bundle = unmin_js

    app_version = extract_app_version((TS_DIR / "core" / "constants.ts").read_text(encoding="utf-8"))
    css_hash = hashlib.sha256(css_bundle.encode("utf-8")).hexdigest()[:10]
    js_hash = hashlib.sha256(js_bundle.encode("utf-8")).hexdigest()[:10]
    css_name = f"app.{css_hash}.css"
    js_name = f"app.{js_hash}.js"
    extra_assets = {css_name: css_bundle, js_name: js_bundle}

    shell_tpl = minify_html(template) if minify else template
    pwa_html = re.sub(
        r"<style>\s*\{\{CSS\}\}\s*</style>",
        f'<link rel="stylesheet" href="./{css_name}">',
        shell_tpl,
        count=1,
    )
    pwa_html = re.sub(
        r"<script>\s*\{\{JS\}\}\s*</script>",
        f'<script src="./{js_name}" defer></script>',
        pwa_html,
        count=1,
    )
    qa_html = template.replace("{{CSS}}", raw_css, 1).replace("{{JS}}", unmin_js, 1) if include_qa else ""
    return pwa_html, css_files, ts_runtime_files, app_version, extra_assets, qa_html


EXT_CSS_LINK_RE = re.compile(r'<link\s+rel="stylesheet"\s+href="\./(app\.[a-f0-9]{10}\.css)">')
EXT_JS_SCRIPT_RE = re.compile(r'<script\s+src="\./(app\.[a-f0-9]{10}\.js)"(?:\s+defer)?></script>')


def compute_csp_header(pwa_html: str) -> str:
    def sha256_src(text: str) -> str:
        digest = base64.b64encode(hashlib.sha256(text.encode("utf-8")).digest()).decode("ascii")
        return f"'sha256-{digest}'"

    script_hashes = [sha256_src(s) for s in re.findall(r"<script>(.*?)</script>", pwa_html, re.S)]
    style_hashes = [sha256_src(s) for s in re.findall(r"<style>(.*?)</style>", pwa_html, re.S)]
    ext_css = EXT_CSS_LINK_RE.findall(pwa_html)
    ext_js = EXT_JS_SCRIPT_RE.findall(pwa_html)
    if len(ext_css) != 1 or len(ext_js) != 1 or len(script_hashes) != 1 or len(style_hashes) != 0:
        raise ValueError(
            f"Expected 1 inline pre-paint <script>, 0 inline <style>, and external app.<hash>.css/js (got inline {len(script_hashes)}/{len(style_hashes)}, external {len(ext_js)}/{len(ext_css)})"
        )
    return (
        "default-src 'none'; "
        f"script-src 'self' {script_hashes[0]}; "
        "style-src 'self'; "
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


def sync_firebase_csp(pwa_html: str, *, check_only: bool = False) -> list[str]:
    fb_path = ROOT / "firebase.json"
    if not fb_path.is_file():
        return []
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
        if check_only:
            return ["Stale firebase.json Content-Security-Policy hash — run `python3 build.py` to sync"]
        write_utf8_lf(fb_path, json.dumps(fb, indent=2) + "\n")
    return []


def build_pwa_bundle(
    pwa_html: str,
    pwa_dir: Path,
    app_version: str,
    extra_assets: dict[str, str] | None = None,
    *,
    write_repo_files: bool = True,
) -> tuple[str, list[Path]]:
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

    extra_out_files: list[Path] = []
    for fname, content in sorted((extra_assets or {}).items()):
        out_p = pwa_dir / fname
        write_utf8_lf(out_p, content)
        extra_out_files.append(out_p)

    manifest_out = pwa_dir / "manifest.webmanifest"
    shutil.copyfile(manifest_src, manifest_out)

    icon_files: list[Path] = []
    for src_icon in sorted(p for p in icons_src.iterdir() if p.is_file()):
        dst_icon = icons_out / src_icon.name
        shutil.copyfile(src_icon, dst_icon)
        icon_files.append(dst_icon)

    # Deterministic content hash across precached assets for automatic SW cache busting
    hasher = hashlib.sha256()
    for asset in [index_out, *extra_out_files, manifest_out, *icon_files]:
        hasher.update(asset.relative_to(pwa_dir).as_posix().encode("utf-8"))
        hasher.update(b"\0")
        hasher.update(asset.read_bytes())
        hasher.update(b"\0")
    cache_name = f"ekagrapatta-v{app_version}-{hasher.hexdigest()[:10]}"

    css_out_name = next((p.name for p in extra_out_files if p.name.endswith(".css")), "")
    js_out_name = next((p.name for p in extra_out_files if p.name.endswith(".js")), "")
    if not css_out_name or not js_out_name:
        raise ValueError("Expected fingerprinted app.<hash>.css and app.<hash>.js assets for PWA bundle")
    sw_text = (
        sw_tpl_src.read_text(encoding="utf-8")
        .replace("{{APP_VERSION}}", app_version)
        .replace("{{CACHE_NAME}}", cache_name)
        .replace("{{APP_CSS}}", css_out_name)
        .replace("{{APP_JS}}", js_out_name)
    )
    sw_out = pwa_dir / "sw.js"
    write_utf8_lf(sw_out, sw_text)
    if write_repo_files:
        sync_firebase_csp(pwa_html)
    return cache_name, [index_out, *extra_out_files, manifest_out, sw_out, *icon_files]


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
        for fp_glob in ("/app.*.js", "/app.*.css"):
            if "immutable" not in get_cc(fp_glob):
                errors.append(f"firebase.json missing immutable Cache-Control header for fingerprinted {fp_glob}")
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
        ext_css_refs = EXT_CSS_LINK_RE.findall(pwa_html)
        ext_js_refs = EXT_JS_SCRIPT_RE.findall(pwa_html)
        disk_ext_assets = sorted(
            p.name for p in pwa_dir.iterdir()
            if p.is_file() and re.match(r"^app\.[a-f0-9]{10}\.(?:css|js)$", p.name)
        )
        if len(ext_css_refs) != 1 or len(ext_js_refs) != 1:
            errors.append(f"PWA index.html must link exactly 1 app.<hash>.css and 1 app.<hash>.js (got {ext_css_refs}/{ext_js_refs})")
        if sorted([*ext_css_refs, *ext_js_refs]) != disk_ext_assets:
            errors.append(f"External hashed asset mismatch: HTML refs={sorted([*ext_css_refs, *ext_js_refs])} vs disk={disk_ext_assets}")
        for ext_name in disk_ext_assets:
            if ext_name not in core_entries:
                errors.append(f"sw.js CORE_PRECACHE_URLS missing external asset ./{ext_name}")
        expected_precache = {"", "manifest.webmanifest", *disk_ext_assets} | {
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
            ("url.pathname === `${SCOPE_PATH}sw.js`", "sw.js fetch handler must bypass scoped sw.js"),
            ("cacheName: CACHE_NAME", "sw.js caches.match calls must scope to { cacheName: CACHE_NAME }"),
            ("!res.redirected", "sw.js dynamic cache.put must guard against redirected responses"),
            ("status: 503", "sw.js offline fetch must catch network failures with a 503 fallback Response"),
            ("cache.put('./', copy)", "sw.js navigate cache-miss fetch must repopulate './' in CACHE_NAME"),
            ("Offline — reload once connected.", "sw.js navigate offline fallback must return explicit 503 Response (never undefined)"),
            ("isCacheableStaticAsset(url.pathname)", "sw.js non-navigation dynamic cache.put must restrict caching to known static app paths"),
            ("if (isOAuthCallback(url)) return;", "sw.js navigate handler must bypass OAuth callback URLs"),
            ("isCanonicalAppShell(url)", "sw.js navigate cache.put must restrict shell caching to canonical app entry URLs"),
        ):
            if req_frag not in sw_txt:
                errors.append(msg)

    pwa_files = [p for p in pwa_dir.rglob("*") if p.is_file()]
    return errors, {"pwa_files": len(pwa_files), "pwa_icons": manifest_icons_count}


_JS_COMMENT_OR_STRING_RE = re.compile(
    r"//[^\n]*"
    r"|/\*[\s\S]*?\*/"
    r"|'(?:\\[\s\S]|[^'\\\n])*'"
    r'|"(?:\\[\s\S]|[^"\\\n])*"'
    r"|`(?:\\[\s\S]|[^`\\])*`"
)


def check_js_delimiters(js_code: str) -> list[str]:
    """Verify balanced (), [], {} and terminated comments/strings/templates/regexes in JS/TS assets."""
    out: list[str] = []
    lex_errors: list[str] = []
    n = len(js_code)
    regex_prev_kw = re.compile(r"(?:^|[^A-Za-z0-9_$])(return|case|throw|in|of|typeof|void|delete|new|await|yield|else|do)$")

    def line_at(pos: int) -> int:
        return js_code.count("\n", 0, pos) + 1

    def scan_segment(i: int, stop_on_rbrace: bool) -> int:
        brace_depth = 0
        while i < n:
            ch = js_code[i]
            nxt = js_code[i + 1] if i + 1 < n else ""
            if ch == "/" and nxt == "/":
                while i < n and js_code[i] != "\n":
                    i += 1
                continue
            if ch == "/" and nxt == "*":
                start = i
                i += 2
                while i + 1 < n and not (js_code[i] == "*" and js_code[i + 1] == "/"):
                    if js_code[i] == "\n":
                        out.append("\n")
                    i += 1
                if i + 1 >= n:
                    lex_errors.append(f"Unterminated block comment at line {line_at(start)}")
                    return n
                i += 2
                continue
            if ch in ("'", '"'):
                q = ch
                start = i
                i += 1
                while i < n and js_code[i] != q and js_code[i] != "\n":
                    if js_code[i] == "\\":
                        if i + 1 < n and js_code[i + 1] == "\n":
                            out.append("\n")
                        i += 2
                    else:
                        i += 1
                if i >= n or js_code[i] != q:
                    lex_errors.append(f"Unterminated string literal at line {line_at(start)}")
                    return n
                i += 1
                out.append("''")
                continue
            if ch == "`":
                start = i
                i += 1
                while i < n and js_code[i] != "`":
                    if js_code[i] == "\\":
                        if i + 1 < n and js_code[i + 1] == "\n":
                            out.append("\n")
                        i += 2
                    elif js_code[i] == "$" and i + 1 < n and js_code[i + 1] == "{":
                        out.append(" ")
                        i = scan_segment(i + 2, stop_on_rbrace=True)
                    else:
                        if js_code[i] == "\n":
                            out.append("\n")
                        i += 1
                if i >= n or js_code[i] != "`":
                    lex_errors.append(f"Unterminated template literal at line {line_at(start)}")
                    return n
                i += 1
                out.append("''")
                continue
            if ch == "/" and nxt not in ("/", "*"):
                prev = "".join(out).rstrip()
                if not prev or prev[-1] in "(=[,;:!&|?{}+-*%^~<>" or regex_prev_kw.search(prev):
                    start = i
                    j = i + 1
                    in_cls = False
                    while j < n and (js_code[j] != "/" or in_cls):
                        if js_code[j] == "\\":
                            if j + 1 >= n or js_code[j + 1] == "\n":
                                break
                            j += 2
                            continue
                        if js_code[j] == "[":
                            in_cls = True
                        elif js_code[j] == "]":
                            in_cls = False
                        elif js_code[j] == "\n":
                            break
                        j += 1
                    if j < n and js_code[j] == "/" and not in_cls:
                        j += 1
                        while j < n and js_code[j].isalpha():
                            j += 1
                        out.append("/re/")
                        i = j
                        continue
                    lex_errors.append(f"Unterminated regex literal at line {line_at(start)}")
                    return n
            if stop_on_rbrace:
                if ch == "{":
                    brace_depth += 1
                elif ch == "}":
                    if brace_depth == 0:
                        return i + 1
                    brace_depth -= 1
            out.append(ch)
            i += 1
        if stop_on_rbrace:
            lex_errors.append("Unterminated template expression '${...}'")
        return i

    scan_segment(0, stop_on_rbrace=False)
    if lex_errors:
        return lex_errors
    cleaned = "".join(out)
    pairs = {"(": ")", "[": "]", "{": "}"}
    closing = {v: k for k, v in pairs.items()}
    stack: list[tuple[str, int]] = []
    line = 1
    for ch in cleaned:
        if ch == "\n":
            line += 1
        elif ch in pairs:
            stack.append((ch, line))
        elif ch in closing:
            if not stack or stack[-1][0] != closing[ch]:
                return [f"Unmatched '{ch}' at line {line}"]
            stack.pop()
    if stack:
        op, ln = stack[-1]
        return [f"Unclosed '{op}' opened at line {ln}"]
    return []


def strip_js_comments(js_code: str) -> str:
    """Strip line/block comments while preserving string and template literals (AST checks live in tests/ast-audit.ts)."""
    def _repl(m: re.Match[str]) -> str:
        tok = m.group(0)
        return re.sub(r"[^\n]", " ", tok) if tok.startswith("/") else tok
    return _JS_COMMENT_OR_STRING_RE.sub(_repl, js_code)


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

    # Generated compile-time DomElementMap sync check
    if TEMPLATE_PATH.is_file():
        expected_dom_ts = generate_dom_ids_ts(TEMPLATE_PATH.read_text(encoding="utf-8"))
        if not DOM_IDS_TYPES_PATH.is_file() or DOM_IDS_TYPES_PATH.read_text(encoding="utf-8") != expected_dom_ts:
            errors.append("src/ts/types/dom-ids.generated.ts is out of sync with src/index.template.html; run python3 build.py")

    # HTML aria-controls / aria-labelledby / <label for> target ID verification
    missing_aria_refs = sorted({f"{attr}={ref}" for attr, ref in parser.id_attr_refs if ref not in seen_ids})
    if missing_aria_refs:
        errors.append(f"HTML ARIA/label attributes reference missing DOM IDs: {missing_aria_refs}")

    # DOM ID references in JS/TS
    js_id_refs = set(re.findall(
        r"""(?:byId|byIdOrNull|byIdOrNullAs|byInput|bySelect|byTextArea|byButton|(?:onClick|onInput|onTextAreaInput|onChange|onSelectChange)\d*|getElementById|setActiveTab|syncLivePill|syncToggleBtn|openModal|closeModal|bindDurationInput)\(\s*['"]([a-zA-Z0-9_-]+)['"]""",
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

    # External URLs (including protocol-relative URLs in HTML attributes)
    urls = set(re.findall(r"""https?://[^\s'"<>\)]+""", html_text))
    bad_urls = sorted(u for u in urls if u not in ALLOWED_URLS)
    if bad_urls:
        errors.append(f"External URLs found: {bad_urls}")
    proto_rel = sorted(set(re.findall(r"""(?:href|src|action)\s*=\s*['"](//[^'"\s>]+)['"]""", html_skeleton, re.I)))
    if proto_rel:
        errors.append(f"Protocol-relative external URLs found in HTML: {proto_rel}")

    # Forbidden JS patterns (Trusted Types zero-sink guarantee)
    for pat, label in [
        (r"\.innerHTML\b|\[['\"]innerHTML['\"]\]", "innerHTML"),
        (r"\.outerHTML\b|\[['\"]outerHTML['\"]\]", "outerHTML"),
        (r"insertAdjacentHTML\b", "insertAdjacentHTML"),
        (r"\beval\s*\(|\(\s*0\s*,\s*eval\s*\)\s*\(", "eval()"),
        (r"\bnew\s+Function\b", "new Function()"),
        (r"document\.write(?:ln)?\s*\(", "document.write(ln)()"),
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

    # Comment-stripped script view for shipped-artifact checks (full TS AST checks live in tests/ast-audit.ts)
    app_js_clean = strip_js_comments(app_js)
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


def verify_shipped_artifacts(pwa_html: str, extra_assets: dict[str, str]) -> list[str]:
    """Verify HTML balance, zero external URLs, zero unsafe sinks, and 1-localStorage.setItem on shipped output."""
    errs: list[str] = []
    skel = re.sub(r"<(style|script)>.*?</\1>", r"<\1></\1>", pwa_html, flags=re.S)
    parser = AuditHTMLParser()
    parser.feed(skel)
    parser.close()
    errs.extend(f"Shipped HTML: {e}" for e in parser.errors)
    if parser.stack:
        errs.append(f"Shipped HTML unclosed tags: {parser.stack}")
    combined = pwa_html + "\n" + "\n".join(extra_assets.values())
    urls = sorted(u for u in set(re.findall(r"""https?://[^\s'"<>\)]+""", combined)) if u not in ALLOWED_URLS)
    if urls:
        errs.append(f"Shipped bundle external URLs found: {urls}")
    inline_scripts = re.findall(r"<script>(.*?)</script>", pwa_html, re.S)
    ext_js_blobs = [v for k, v in extra_assets.items() if k.endswith(".js")]
    all_scripts = [*inline_scripts, *ext_js_blobs]
    app_js = ext_js_blobs[0] if ext_js_blobs else (inline_scripts[-1] if len(inline_scripts) == 2 else "")
    if not app_js:
        errs.append("Shipped bundle missing compiled app JS payload")
    combined_scripts = "\n".join(all_scripts)
    if "__EKAGRA__" in combined_scripts:
        errs.append("Shipped bundle contains forbidden __EKAGRA__ hook")
    for pat, label in (
        (r"\.innerHTML\b", "innerHTML"),
        (r"\.outerHTML\b", "outerHTML"),
        (r"insertAdjacentHTML\b", "insertAdjacentHTML"),
        (r"\beval\s*\(", "eval()"),
        (r"\bnew\s+Function\b", "new Function()"),
        (r"document\.write\s*\(", "document.write()"),
        (r"\bimportScripts\s*\(", "importScripts()"),
        (r"\b(?:setTimeout|setInterval)\s*\(\s*['\"`]", "string-argument setTimeout/setInterval()"),
    ):
        if re.search(pat, combined_scripts):
            errs.append(f"Shipped bundle forbidden JS pattern found: {label}")
    ls_writes = re.findall(r"localStorage\s*(?:\.\s*setItem\s*\(|\[['\"]setItem['\"]\])", "\n".join(all_scripts))
    if len(ls_writes) != 1:
        errs.append(f"Shipped bundle expected 1 localStorage.setItem, found {len(ls_writes)}")
    return errs


def run_e2e_smoke() -> tuple[list[str], str]:
    e2e_path = ROOT / "tests" / "e2e-smoke.mjs"
    if not e2e_path.is_file():
        return ["Missing tests/e2e-smoke.mjs"], "MISSING"
    if not shutil.which("node"):
        return ["Node.js not found on PATH; cannot run Playwright E2E smoke."], "MISSING node"
    res = subprocess.run(["node", str(e2e_path)], cwd=ROOT, capture_output=True, text=True)
    if res.returncode == 0:
        return [], (res.stdout.strip().splitlines()[-1] if res.stdout.strip() else "PASSED")
    out = (res.stdout + "\n" + res.stderr).strip()
    return [f"Playwright E2E smoke failed (exit {res.returncode}):\n{out}"], "FAILED"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Build Ekagra Patta va185 PWA from modular sources.")
    ap.add_argument("--pwa-dir", type=Path, default=DEFAULT_PWA_DIR, help="Output PWA directory (default: dist/pwa)")
    ap.add_argument("--minify", action="store_true", help="Minify HTML/CSS/JS in dist/pwa/ for production deploy")
    ap.add_argument("--check", action="store_true", help="Run full CLEER static, PWA & behavioral QA verification after build")
    ap.add_argument("--e2e", action="store_true", help="Run real-browser Playwright E2E smoke & computed-style checks against dist/pwa/")
    args = ap.parse_args(argv)

    pwa_html, css_files, js_files, app_version, extra_assets, qa_html = assemble(
        minify=args.minify, include_qa=args.check, write_repo_files=not args.check
    )
    cache_name, pwa_files = build_pwa_bundle(
        pwa_html, args.pwa_dir, app_version, extra_assets, write_repo_files=not args.check
    )

    mode_tag = " [minified]" if args.minify else ""
    extra_info = ", ".join(f"{k} {len(v.encode('utf-8')):,} B" for k, v in sorted(extra_assets.items()))
    print(
        f"Built PWA{mode_tag} {args.pwa_dir} ({len(pwa_files)} files, cache={cache_name}, "
        f"index.html {len(pwa_html.encode('utf-8')):,} B, {extra_info})"
    )
    print(f"  CSS modules ({len(css_files)}): " + ", ".join(p.name for p in css_files))
    print(f"  TS modules ({len(js_files)}): " + ", ".join(p.relative_to(TS_DIR).as_posix() for p in js_files))

    errors: list[str] = []
    e2e_already_ran = False
    if args.check:
        qa_mod = None
        qa_mod_path = ROOT / "tests" / "qa_full.py"
        if qa_mod_path.is_file():
            import importlib.util
            spec = importlib.util.spec_from_file_location("ekagrapatta_qa_full", qa_mod_path)
            if spec and spec.loader:
                qa_mod = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(qa_mod)

        # Wave 1 (balanced across cores): 2x tsc + ast-audit + unit-pure + Python static/PWA/WCAG/domain QA
        with ThreadPoolExecutor(max_workers=2) as qa_ex:
            tsc_fut = qa_ex.submit(run_tsc_check)
            full_qa_fut = qa_ex.submit(qa_mod.run_full_qa, qa_html, include_behavioral=False) if qa_mod is not None else None

            dom_ids_errs = sync_dom_ids_types(TEMPLATE_PATH.read_text(encoding="utf-8"), check_only=True)
            csp_errs = sync_firebase_csp(pwa_html, check_only=True)
            qa_errs, stats = run_qa(qa_html)
            ship_errs = verify_shipped_artifacts(pwa_html, extra_assets)
            ship_blobs = [pwa_html.encode("utf-8"), *(v.encode("utf-8") for v in extra_assets.values())]
            ship_raw = sum(len(b) for b in ship_blobs)
            ship_gz = sum(len(gzip.compress(b, 9)) for b in ship_blobs)
            pwa_errs, pwa_stats = run_pwa_qa(args.pwa_dir, app_version, pwa_html)

            tsc_errs, tsc_status = tsc_fut.result()
            full_res = full_qa_fut.result() if full_qa_fut is not None else None

        # Wave 2 (uncontended): behavioral.ts runs single-process without Wave 1 CPU contention (plus optional Playwright E2E)
        e2e_res: tuple[list[str], str] | None = None
        if full_res is not None and qa_mod is not None and shutil.which("node"):
            if args.e2e:
                e2e_already_ran = True
                with ThreadPoolExecutor(max_workers=2) as wave2_ex:
                    beh_fut = wave2_ex.submit(qa_mod.run_behavioral_suite)
                    e2e_fut = wave2_ex.submit(run_e2e_smoke)
                    beh_errs, beh_status = beh_fut.result()
                    e2e_res = e2e_fut.result()
            else:
                beh_errs, beh_status = qa_mod.run_behavioral_suite()
            full_errs_w1, full_stats = full_res
            full_errs_combined = [*full_errs_w1, *beh_errs]
            w1_node = str(full_stats.get("node_behavioral", ""))
            if beh_errs or w1_node == "FAILED":
                full_stats["node_behavioral"] = "FAILED"
            elif w1_node and not w1_node.startswith("skipped"):
                full_stats["node_behavioral"] = f"{w1_node} | {beh_status}"
            else:
                full_stats["node_behavioral"] = beh_status
            full_res = (full_errs_combined, full_stats)

        errors.extend(dom_ids_errs)
        errors.extend(csp_errs)
        errors.extend(qa_errs)
        errors.extend(tsc_errs)
        errors.extend(ship_errs)
        print(f"TypeScript QA: {tsc_status}")
        print(
            f"QA Stats: {ship_raw:,} B raw | {ship_gz:,} B gzip | "
            f"IDs {stats['dom_ids_referenced']}/{stats['dom_ids_total']} | "
            f"CSS vars {stats['css_vars_used']}/{stats['css_vars_defined']} | "
            f"JS fns {stats['js_functions']}"
        )
        print(f"PWA QA: {pwa_stats['pwa_files']} files | {pwa_stats['pwa_icons']} manifest icons | {len(pwa_errs)} errors")
        errors.extend(pwa_errs)

        if full_res is not None:
            full_errs, full_stats = full_res
            print(
                f"Full QA: WCAG {full_stats['wcag_checks']} checks (min {full_stats['wcag_min_ratio']:.2f}:1 Day/Night/Gray) | "
                f"Domain QA {full_stats['domain_passed']}/{full_stats['domain_checks']} | "
                f"Delegates {full_stats['delegates_verified']} | Node: {full_stats['node_behavioral']}"
            )
            errors.extend(full_errs)

        if e2e_res is not None:
            e2e_errs, e2e_status = e2e_res
            print(f"E2E QA: {e2e_status}")
            errors.extend(e2e_errs)

    if args.e2e and not e2e_already_ran:
        e2e_errs, e2e_status = run_e2e_smoke()
        print(f"E2E QA: {e2e_status}")
        errors.extend(e2e_errs)

    if args.check or args.e2e:
        if errors:
            print("QA FAILED:")
            for err in errors:
                print(f"  - {err}")
            return 1
        print("QA PASSED: 0 errors.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
