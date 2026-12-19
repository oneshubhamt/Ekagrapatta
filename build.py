#!/usr/bin/env python3
"""
Ekagra Patta va2 — Zero-Dependency Modular Single-File Builder
--------------------------------------------------------------
Stitches src/index.template.html + src/css/*.css + src/js/*.js in deterministic
lexicographical order into a single, 100% offline portable dist/epva2.html.

Usage:
  python3 build.py                   # Build dist/epva2.html
  python3 build.py --check           # Build + run full CLEER static QA suite
  python3 build.py --out path.html   # Custom output path
"""

from __future__ import annotations

import argparse
import gzip
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parent
SRC_DIR = ROOT / "src"
TEMPLATE_PATH = SRC_DIR / "index.template.html"
CSS_DIR = SRC_DIR / "css"
JS_DIR = SRC_DIR / "js"
DEFAULT_OUT = ROOT / "dist" / "epva2.html"

VOID_TAGS = frozenset({
    "area", "base", "br", "col", "embed", "hr", "img", "input",
    "link", "meta", "param", "source", "track", "wbr",
})
ALLOWED_URLS = frozenset({"http://www.w3.org/2000/svg"})
ALLOWED_LS_KEYS = frozenset({"JOURNAL_KEY", "NOTE_WAL_KEY", "LIVE_KEY", "THEME_HINT_KEY"})


def indent_block(text: str, prefix: str = "  ") -> str:
    return "\n".join((prefix + line) if line else "" for line in text.rstrip("\n").splitlines())


def collect_ordered_files(directory: Path, ext: str) -> list[Path]:
    files = sorted(p for p in directory.iterdir() if p.is_file() and p.suffix == ext)
    if not files:
        raise FileNotFoundError(f"No *{ext} modules found in {directory}")
    return files


def assemble() -> tuple[str, list[Path], list[Path]]:
    if not TEMPLATE_PATH.is_file():
        raise FileNotFoundError(f"Missing template: {TEMPLATE_PATH}")

    template = TEMPLATE_PATH.read_text(encoding="utf-8")
    for marker in ("{{CSS}}", "{{JS}}"):
        if template.count(marker) != 1:
            raise ValueError(f"Template must contain exactly one {marker} marker")

    css_files = collect_ordered_files(CSS_DIR, ".css")
    js_files = collect_ordered_files(JS_DIR, ".js")

    css_bundle = "\n\n".join(
        indent_block(p.read_text(encoding="utf-8")) for p in css_files
    )
    js_bundle = "\n\n".join(
        indent_block(p.read_text(encoding="utf-8")) for p in js_files
    )

    output = template.replace("{{CSS}}", css_bundle, 1).replace("{{JS}}", js_bundle, 1)
    return output, css_files, js_files


REGEX_KEYWORDS = frozenset({
    "return", "case", "throw", "typeof", "in", "of", "else",
    "yield", "await", "void", "delete", "do", "new", "instanceof",
})


def strip_js_comments(js_code: str) -> str:
    """Replace JS line/block comments with whitespace while preserving strings, templates, and regexes."""
    out: list[str] = []
    i = 0
    n = len(js_code)
    state = "code"
    tpl_depth = 0
    prev_token = ""
    while i < n:
        ch = js_code[i]
        nxt = js_code[i + 1] if i + 1 < n else ""
        if state == "line_comment":
            if ch == "\n":
                state = "code"
                out.append("\n")
            i += 1
            continue
        if state == "block_comment":
            if ch == "*" and nxt == "/":
                state = "code"
                out.append(" ")
                i += 2
            else:
                if ch == "\n":
                    out.append("\n")
                i += 1
            continue
        if state in ("sq", "dq"):
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(nxt)
                i += 2
                continue
            if (state == "sq" and ch == "'") or (state == "dq" and ch == '"'):
                state = "code"
                prev_token = "str"
            i += 1
            continue
        if state == "regex":
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(nxt)
                i += 2
                continue
            if ch == "[":
                state = "regex_class"
            elif ch == "/":
                state = "code"
                prev_token = "regex"
            i += 1
            continue
        if state == "regex_class":
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(nxt)
                i += 2
                continue
            if ch == "]":
                state = "regex"
            i += 1
            continue
        if state == "tpl":
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(nxt)
                i += 2
                continue
            if ch == "`":
                state = "code"
                prev_token = "tpl"
            elif ch == "$" and nxt == "{":
                out.append("{")
                tpl_depth += 1
                state = "code"
                prev_token = "{"
                i += 2
                continue
            i += 1
            continue
        if ch == "/" and nxt == "/":
            state = "line_comment"
            i += 2
            continue
        if ch == "/" and nxt == "*":
            state = "block_comment"
            i += 2
            continue
        if ch == "'":
            state = "sq"
            out.append(ch)
            i += 1
            continue
        if ch == '"':
            state = "dq"
            out.append(ch)
            i += 1
            continue
        if ch == "`":
            state = "tpl"
            out.append(ch)
            i += 1
            continue
        if ch == "/" and (prev_token in ("", "(", "[", "{", "}", ",", ";", ":", "=", "!", "?", "&", "|", "+", "-", "*", "%", "^", "~", "<", ">") or prev_token in REGEX_KEYWORDS):
            state = "regex"
            out.append(ch)
            i += 1
            continue
        if ch.isalpha() or ch in ("_", "$"):
            j = i + 1
            while j < n and (js_code[j].isalnum() or js_code[j] in ("_", "$")):
                j += 1
            word = js_code[i:j]
            out.append(word)
            prev_token = word
            i = j
            continue
        if ch.isdigit():
            j = i + 1
            while j < n and (js_code[j].isalnum() or js_code[j] == "."):
                j += 1
            num = js_code[i:j]
            out.append(num)
            prev_token = "num"
            i = j
            continue
        if (ch == "+" and nxt == "+") or (ch == "-" and nxt == "-"):
            out.append(ch + nxt)
            prev_token = ch + nxt
            i += 2
            continue
        if ch == "}" and tpl_depth > 0:
            tpl_depth -= 1
            state = "tpl"
            out.append(ch)
            i += 1
            continue
        out.append(ch)
        if not ch.isspace():
            prev_token = ch
        i += 1
    return "".join(out)


def check_js_delimiters(js_code: str) -> list[str]:
    """Verify balanced (), [], {} outside strings, template literals, comments, and regexes."""
    errors: list[str] = []
    stack: list[tuple[str, int]] = []
    pairs = {"(": ")", "[": "]", "{": "}"}
    closing = {")": "(", "]": "[", "}": "{"}

    i = 0
    n = len(js_code)
    line = 1
    state = "code"
    tpl_brace_depth: list[int] = []
    prev_token = ""

    while i < n:
        ch = js_code[i]
        nxt = js_code[i + 1] if i + 1 < n else ""

        if ch == "\n":
            line += 1
            if state == "line_comment":
                state = "code"
            i += 1
            continue

        if state == "line_comment":
            i += 1
            continue

        if state == "block_comment":
            if ch == "*" and nxt == "/":
                state = "code"
                i += 2
            else:
                i += 1
            continue

        if state in ("sq", "dq"):
            if ch == "\\":
                if nxt == "\n":
                    line += 1
                i += 2
                continue
            if (state == "sq" and ch == "'") or (state == "dq" and ch == '"'):
                state = "code"
                prev_token = "str"
            i += 1
            continue

        if state == "regex":
            if ch == "\\":
                if nxt == "\n":
                    line += 1
                i += 2
                continue
            if ch == "[":
                state = "regex_class"
                i += 1
                continue
            if ch == "/":
                state = "code"
                prev_token = "regex"
                i += 1
                continue
            i += 1
            continue

        if state == "regex_class":
            if ch == "\\":
                if nxt == "\n":
                    line += 1
                i += 2
                continue
            if ch == "]":
                state = "regex"
            i += 1
            continue

        if state == "tpl":
            if ch == "\\":
                if nxt == "\n":
                    line += 1
                i += 2
                continue
            if ch == "`":
                state = "code"
                prev_token = "tpl"
                i += 1
                continue
            if ch == "$" and nxt == "{":
                tpl_brace_depth.append(len(stack))
                stack.append(("{", line))
                state = "code"
                prev_token = "{"
                i += 2
                continue
            i += 1
            continue

        # state == "code"
        if ch == "/" and nxt == "/":
            state = "line_comment"
            i += 2
            continue
        if ch == "/" and nxt == "*":
            state = "block_comment"
            i += 2
            continue
        if ch == "'":
            state = "sq"
            i += 1
            continue
        if ch == '"':
            state = "dq"
            i += 1
            continue
        if ch == "`":
            state = "tpl"
            i += 1
            continue
        if ch == "/" and (prev_token in ("", "(", "[", "{", "}", ",", ";", ":", "=", "!", "?", "&", "|", "+", "-", "*", "%", "^", "~", "<", ">") or prev_token in REGEX_KEYWORDS):
            state = "regex"
            i += 1
            continue

        if ch.isalpha() or ch in ("_", "$"):
            j = i + 1
            while j < n and (js_code[j].isalnum() or js_code[j] in ("_", "$")):
                j += 1
            prev_token = js_code[i:j]
            i = j
            continue

        if ch.isdigit():
            j = i + 1
            while j < n and (js_code[j].isalnum() or js_code[j] == "."):
                j += 1
            prev_token = "num"
            i = j
            continue

        if (ch == "+" and nxt == "+") or (ch == "-" and nxt == "-"):
            prev_token = ch + nxt
            i += 2
            continue

        if ch in pairs:
            stack.append((ch, line))
        elif ch in closing:
            if not stack or stack[-1][0] != closing[ch]:
                errors.append(f"Unmatched {ch!r} at JS line {line}")
            else:
                stack.pop()
                if ch == "}" and tpl_brace_depth and len(stack) == tpl_brace_depth[-1]:
                    tpl_brace_depth.pop()
                    state = "tpl"
                    i += 1
                    continue

        if not ch.isspace():
            prev_token = ch
        i += 1

    if stack:
        errors.append(f"Unclosed delimiters in JS: {stack[:5]}")
    if state not in ("code", "line_comment"):
        errors.append(f"Unterminated JS lexer state at EOF: {state}")
    return errors


class AuditHTMLParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.stack: list[str] = []
        self.ids: list[str] = []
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

    # DOM ID references in JS
    js_id_refs = set(re.findall(
        r"""(?:byId|onClick|getElementById|setActiveTab|syncLivePill|openModal|closeModal|bindDurationInput)\(\s*['"]([a-zA-Z0-9_-]+)['"]""",
        app_js,
    ))
    modal_m = re.search(r"MODAL_IDS\s*=\s*\[([^\]]+)\]", app_js)
    if modal_m:
        js_id_refs.update(re.findall(r"""['"]([a-zA-Z0-9_-]+)['"]""", modal_m.group(1)))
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

    # Forbidden JS patterns
    for pat, label in [
        (r"\.innerHTML\b", "innerHTML"),
        (r"\beval\s*\(", "eval()"),
        (r"document\.write\s*\(", "document.write()"),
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

    # localStorage write boundary check (across ALL <script> blocks, comments stripped)
    all_scripts_clean = "\n".join(strip_js_comments(s) for s in script_blocks)
    app_js_clean = strip_js_comments(app_js)
    ls_writes = re.findall(r"lsSet\(\s*([^,\s)]+)", all_scripts_clean)
    bad_ls = [k for k in ls_writes if k not in ALLOWED_LS_KEYS]
    if bad_ls:
        errors.append(f"Unexpected lsSet() key(s): {bad_ls}")
    raw_ls_writes = re.findall(r"localStorage\s*(?:\.\s*setItem\s*\(|\[['\"]setItem['\"]\])", all_scripts_clean)
    if len(raw_ls_writes) != 1:
        errors.append(f"Expected exactly 1 localStorage.setItem (inside lsSet helper), found {len(raw_ls_writes)}")

    # JS delimiter balance (compiled app + behavioral test harness)
    errors.extend(check_js_delimiters(app_js))
    beh_path = ROOT / "tests" / "behavioral.mjs"
    if beh_path.is_file():
        errors.extend(f"tests/behavioral.mjs: {e}" for e in check_js_delimiters(beh_path.read_text(encoding="utf-8")))

    # Unused CSS class check (strip CSS comments; exclude dynamic heat-l0..4)
    css_no_comments = re.sub(r"/\*.*?\*/", "", css_text, flags=re.S)
    body_and_js = html_text[html_text.index("</style>"):] if "</style>" in html_text else ""
    css_classes = {c for c in re.findall(r"\.([a-zA-Z_-][a-zA-Z0-9_-]*)", css_no_comments) if not re.match(r"^\d", c)}
    unused_classes = sorted(
        c for c in css_classes
        if not re.match(r"^heat-l[0-4]$", c) and not re.search(rf"\b{re.escape(c)}\b", body_and_js)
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

    # App version alignment across constants, HTML title/footer, and DEFAULT_OUT
    av_m = re.search(r"const\s+APP_VERSION\s*=\s*['\"]?([a-zA-Z0-9]+)['\"]?", app_js_clean)
    if not av_m:
        errors.append("Missing APP_VERSION constant")
    else:
        app_v = av_m.group(1)
        expected_out = f"epv{app_v}.html"
        if DEFAULT_OUT.name != expected_out:
            errors.append(f"DEFAULT_OUT ({DEFAULT_OUT.name}) does not match APP_VERSION ({expected_out})")
        if f"<title>Ekagra Patta v{app_v} " not in html_skeleton:
            errors.append(f"HTML <title> missing expected Ekagra Patta v{app_v}")
        if f"Ekagra Patta v{app_v} · Offline" not in html_skeleton:
            errors.append(f"Footer missing expected Ekagra Patta v{app_v} · Offline")

    # Schema version & pre-paint theme hint alignment check
    sv_m = re.search(r"const\s+SCHEMA_VERSION\s*=\s*(\d+)", app_js_clean)
    if not sv_m:
        errors.append("Missing SCHEMA_VERSION constant")
    else:
        expected_theme_key = f"ekagrapatta.v{sv_m.group(1)}.theme"
        if expected_theme_key not in (script_blocks[0] if script_blocks else ""):
            errors.append(f"Pre-paint theme script missing expected key {expected_theme_key}")

    # Active JS functions check (comments stripped)
    fn_names = re.findall(r"^\s+(?:async\s+)?function\s+([a-zA-Z0-9_]+)\s*\(", app_js_clean, re.M)
    dead_fns = [fn for fn in fn_names if len(re.findall(rf"\b{re.escape(fn)}\b", app_js_clean)) < 2]
    if dead_fns:
        errors.append(f"Potentially dead JS functions: {dead_fns}")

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
    ap = argparse.ArgumentParser(description="Build single-file Ekagra Patta va2 from modular sources.")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT, help="Output HTML path (default: dist/epva2.html)")
    ap.add_argument("--check", action="store_true", help="Run full CLEER static QA verification after build")
    args = ap.parse_args(argv)

    html_text, css_files, js_files = assemble()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", encoding="utf-8", newline="\n") as out_file:
        out_file.write(html_text)

    print(f"Built {args.out} ({len(html_text.encode('utf-8')):,} bytes, {len(html_text.splitlines()):,} lines)")
    print(f"  CSS modules ({len(css_files)}): " + ", ".join(p.name for p in css_files))
    print(f"  JS  modules ({len(js_files)}): " + ", ".join(p.name for p in js_files))

    if args.check:
        errors, stats = run_qa(html_text)
        print(
            f"QA Stats: {stats['bytes']:,} B raw | {stats['gzip_bytes']:,} B gzip | "
            f"IDs {stats['dom_ids_referenced']}/{stats['dom_ids_total']} | "
            f"CSS vars {stats['css_vars_used']}/{stats['css_vars_defined']} | "
            f"JS fns {stats['js_functions']}"
        )
        qa_mod_path = ROOT / "tests" / "qa_full.py"
        if qa_mod_path.is_file():
            import importlib.util
            spec = importlib.util.spec_from_file_location("ekagrapatta_qa_full", qa_mod_path)
            if spec and spec.loader:
                qa_mod = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(qa_mod)
                full_errs, full_stats = qa_mod.run_full_qa(html_text)
                print(
                    f"Full QA: WCAG {full_stats['wcag_checks']} checks (min {full_stats['wcag_min_ratio']:.2f}:1 Day/Night/Gray) | "
                    f"Mobile 360px {full_stats['mobile_checks']}/{full_stats['mobile_checks']} | "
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
