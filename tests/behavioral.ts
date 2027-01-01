#!/usr/bin/env node
/**
 * Ekagra Patta va185 — Typed Behavioral Test Harness (Node 24+)
 * -----------------------------------------------------------------------
 * Bundles tests/harness-entry.ts in memory via esbuild and runs it inside an
 * isolated vm context with a lightweight DOM tree / selector / event-bubbling
 * mock, while smoke-verifying the compiled dist/pwa/index.html bundle (syntax
 * parse, zero __EKAGRA__ leakage, and HTML ID/tag tree extraction) across 8
 * strictly typed domain test suites:
 *   - 01-schema-storage : Schema v6 cadence-split meta, device prefs, IDB delta-patch, windowed boot, noteRepo, backups
 *   - 02-timer          : Elapsed-anchored Timer FSM, partial blocks, Overtime/Auto-finish, Rest Rituals
 *   - 03-insights       : Weekly Recap, 14d p25-p75 Usual Band, Focus Quality, staleness & synthesis
 *   - 04-ui-actions     : PWA lifecycle, Trusted Types SW, voice/cues, right panel, Aa scale, View Transitions
 *   - 05-dayline        : Interactive Dayline clock helpers, spillover, staging, inscribing & non-eviction
 *   - 06-lifecycle      : 5-state Goal/Track lifecycle, Goal Phases, Completion Plate & soft-terminal guard
 *   - 07-plan           : Native Calendar / Plan View (Month/Week/Day Studio), Calendar CRUD, Point Events & .ics
 *   - 08-events         : Live wireEvents() DOM click/keydown/delegation flows & rendered SVG/DOM tree verification
 *
 * Usage:
 *   node tests/behavioral.ts                      # Run all suites
 *   node tests/behavioral.ts --filter <pattern>   # Run matching tests only (case-insensitive substring)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import type { TimerStatePatch } from '../src/ts/types/index.ts';
import type {
  MockAddEventListenerOptions,
  MockClassListLike,
  MockDomRect,
  MockElementLike,
  MockEventInit,
  MockEventListener,
  MockEventObject,
  MockStyleLike,
  RegisterSuiteFn,
  SandboxContext,
  SuiteContext
} from './types.ts';
import { registerSuite as registerSuite1 } from './suites/01-schema-storage.ts';
import { registerSuite as registerSuite2 } from './suites/02-timer.ts';
import { registerSuite as registerSuite3 } from './suites/03-insights.ts';
import { registerSuite as registerSuite4 } from './suites/04-ui-actions.ts';
import { registerSuite as registerSuite5 } from './suites/05-dayline.ts';
import { registerSuite as registerSuite6 } from './suites/06-lifecycle.ts';
import { registerSuite as registerSuite7 } from './suites/07-plan.ts';
import { registerSuite as registerSuite8 } from './suites/08-events.ts';

interface VmSandbox {
  lsStore: Map<string, string>;
  docListeners: Map<string, MockEventListener[]>;
  winListeners: Map<string, MockEventListener[]>;
  domMap: Map<string, MockElement>;
  mountedTemplates: Set<string>;
  ctx: SandboxContext;
  getMockEl: (id: string) => MockElement;
  defaultDocQuerySelector: (sel: string) => MockElement | null;
  defaultDocQuerySelectorAll: (sel: string) => MockElement[];
  defaultWinAdd: (type: string, fn: MockEventListener, opts?: boolean | MockAddEventListenerOptions) => void;
  defaultWinRemove: (type: string, fn: MockEventListener, opts?: boolean | MockAddEventListenerOptions) => void;
  defaultDocAdd: (type: string, fn: MockEventListener, opts?: boolean | MockAddEventListenerOptions) => void;
  defaultDocRemove: (type: string, fn: MockEventListener, opts?: boolean | MockAddEventListenerOptions) => void;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.resolve(__dirname, '..', 'dist', 'pwa', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');

const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(scriptMatches.length, 1, 'Expected 1 inline pre-paint <script> in dist/pwa/index.html');
const prePaintScript = scriptMatches[0]?.[1] || '';
const extScriptMatch = /<script\s+src="\.\/(app\.[a-f0-9]{10}\.js)"(?:\s+defer)?><\/script>/.exec(html);
assert.ok(extScriptMatch?.[1], 'Expected fingerprinted <script src="./app.<hash>.js" defer> in dist/pwa/index.html');
const appScriptFile = extScriptMatch[1];
const appScript = fs.readFileSync(path.resolve(path.dirname(htmlPath), appScriptFile), 'utf8');
assert.equal(appScript.includes('__EKAGRA__'), false, `Production dist/pwa/${appScriptFile} must not contain __EKAGRA__ test hooks`);
new vm.Script(appScript, { filename: `dist/pwa/${appScriptFile}` });

const harnessEntryPath = path.resolve(__dirname, 'harness-entry.ts');
const bundledHarness = buildSync({
  entryPoints: [harnessEntryPath],
  bundle: true,
  write: false,
  format: 'iife',
  target: 'es2023',
  platform: 'browser',
  charset: 'utf8',
  legalComments: 'none'
});
const coreCode = bundledHarness.outputFiles?.[0]?.text || '';
assert.ok(coreCode.length > 0, 'esbuild failed to bundle tests/harness-entry.ts');
const coreScript = new vm.Script(coreCode, { filename: 'tests/harness-entry.ts' });

let activeSandbox: VmSandbox | null = null;

const kebabToCamel = (s: string): string => s.replace(/-([a-z0-9])/g, (_m, c: string) => c.toUpperCase());

function readNodeAttr(node: MockElement, attr: string): string | null {
  if (attr === 'id') return node.id || null;
  if (attr === 'class') return node.className || null;
  if (Object.prototype.hasOwnProperty.call(node._attrs, attr)) return node._attrs[attr] ?? null;
  if (attr.startsWith('data-')) {
    const dk = kebabToCamel(attr.slice(5));
    if (Object.prototype.hasOwnProperty.call(node.dataset, dk) && node.dataset[dk] !== undefined) {
      return String(node.dataset[dk]);
    }
  }
  return null;
}

function matchesSimpleSelector(node: MockElement | null | undefined, rawSel: string): boolean {
  const sel = rawSel.trim();
  if (!sel || !node || typeof node !== 'object') return false;
  if (sel === '*') return true;
  const parts = sel.match(/^[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+|\[[^\]]+\]/g);
  if (!parts || parts.join('') !== sel) return false;
  for (const part of parts) {
    if (part[0] === '#') {
      if (node.id !== part.slice(1)) return false;
    } else if (part[0] === '.') {
      if (!node.classList.contains(part.slice(1))) return false;
    } else if (part[0] === '[') {
      const m = /^\[([a-zA-Z0-9_:-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]$/.exec(part);
      if (!m || !m[1]) return false;
      const val = readNodeAttr(node, m[1]);
      if (val === null) return false;
      const expected = m[2] ?? m[3] ?? m[4];
      if (expected !== undefined && val !== expected) return false;
    } else {
      if (String(node.tagName || '').toLowerCase() !== part.toLowerCase()) return false;
    }
  }
  return true;
}

function matchesSelector(node: MockElement | null | undefined, selector: string): boolean {
  if (!selector || typeof selector !== 'string') return false;
  for (const branch of selector.split(',')) {
    const trimmed = branch.trim();
    if (!trimmed) continue;
    const tokens = trimmed.split(/\s+/);
    const firstTok = tokens[0];
    const lastTok = tokens[tokens.length - 1];
    if (tokens.length === 1 && firstTok) {
      if (matchesSimpleSelector(node, firstTok)) return true;
    } else if (lastTok && matchesSimpleSelector(node, lastTok)) {
      let cur = node?.parentElement || null;
      let idx = tokens.length - 2;
      while (cur && idx >= 0) {
        const tok = tokens[idx];
        if (tok && matchesSimpleSelector(cur, tok)) idx -= 1;
        cur = cur.parentElement;
      }
      if (idx < 0) return true;
    }
  }
  return false;
}

function createEventObject(typeOrEv: string | MockEventInit, target: unknown): MockEventObject {
  const base: MockEventInit = typeof typeOrEv === 'string' ? { type: typeOrEv, bubbles: true } : { ...typeOrEv };
  let stopped = false;
  return {
    ...base,
    bubbles: base.bubbles ?? true,
    target: base.target || target,
    currentTarget: target,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { stopped = true; },
    _isStopped: () => stopped
  };
}

function dispatchToListenerMap(map: Map<string, MockEventListener[]>, ev: MockEventObject, currentTarget: unknown): void {
  const list = map.get(ev.type);
  if (!list || list.length === 0) return;
  ev.currentTarget = currentTarget;
  for (const fn of list.slice()) fn.call(currentTarget, ev);
}

function resolveMockParent(el: MockElement): MockElement | null {
  if (el.parentElement) return el.parentElement;
  const map = el._sandbox?.domMap || activeSandbox?.domMap;
  if (map && el.id && HTML_ID_PARENT.has(el.id)) {
    let pid = HTML_ID_PARENT.get(el.id);
    while (pid && !map.has(pid)) pid = HTML_ID_PARENT.get(pid);
    return pid ? (map.get(pid) ?? null) : null;
  }
  return null;
}

class MockStyle implements MockStyleLike {
  readonly _props = new Map<string, string>();
  width?: string;
  setProperty(name: string, value: string | number | null | undefined): void { this._props.set(String(name), String(value ?? '')); }
  getPropertyValue(name: string): string { return this._props.get(String(name)) || ''; }
  removeProperty(name: string): string {
    const key = String(name);
    const prev = this._props.get(key) || '';
    this._props.delete(key);
    return prev;
  }
}

class MockClassList implements MockClassListLike {
  readonly _set = new Set<string>();
  add(...cs: string[]): void { for (const c of cs) if (c) this._set.add(c); }
  remove(...cs: string[]): void { for (const c of cs) this._set.delete(c); }
  toggle(c: string, force?: boolean): boolean {
    if (!c) return false;
    if (force === undefined) {
      if (this._set.has(c)) { this._set.delete(c); return false; }
      this._set.add(c);
      return true;
    }
    if (force) this._set.add(c);
    else this._set.delete(c);
    return Boolean(force);
  }
  contains(c: string): boolean { return this._set.has(c); }
}

class MockElement implements MockElementLike {
  _sandbox: VmSandbox | null;
  id: string;
  tagName: string;
  hidden = false;
  value = '';
  title = '';
  placeholder = '';
  checked = false;
  disabled = false;
  readOnly = false;
  focused = false;
  maxLength?: number;
  tabIndex?: number;
  href?: string;
  download?: string;
  type?: string;
  isContentEditable?: boolean;
  offsetParent?: MockElement | null;
  offsetHeight?: number;
  files?: ArrayLike<unknown>;
  parentElement: MockElement | null = null;
  children: MockElement[] = [];
  _nodes: Array<MockElement | string> = [];
  _textVal = '';
  dataset: Record<string, string | undefined> = {};
  style: MockStyle = new MockStyle();
  scrollLeft = 0;
  scrollWidth = 0;
  clientWidth = 0;
  _attrs: Record<string, string> = {};
  _listeners: Map<string, MockEventListener[]> | null = null;
  _templateId: string | null = null;
  _content: MockElement | null = null;
  classList: MockClassList = new MockClassList();

  constructor(id = '', tag = 'DIV', sandbox: VmSandbox | null = activeSandbox) {
    this._sandbox = sandbox;
    this.id = id;
    this.tagName = String(tag || 'DIV').toUpperCase();
  }
  get className(): string { return Array.from(this.classList._set).join(' '); }
  set className(v: string) {
    const s = this.classList._set;
    s.clear();
    for (const tok of String(v || '').trim().split(/\s+/)) {
      if (tok) s.add(tok);
    }
  }
  get childElementCount(): number { return this.children.length; }
  get content(): MockElement {
    if (!this._content) {
      const frag = new MockElement('', '#DOCUMENT-FRAGMENT', this._sandbox);
      frag._templateId = this.id || null;
      if (this.tagName === 'TEMPLATE' && this.id) {
        const specs = HTML_TEMPLATE_SPECS.get(this.id) || [];
        for (const sp of specs) {
          const ch = new MockElement(sp.id, sp.tag, this._sandbox);
          if (sp.className) ch.className = sp.className;
          frag.append(ch);
        }
      }
      this._content = frag;
    }
    return this._content;
  }
  cloneNode(deep = false): MockElement {
    const copy = new MockElement(this.id, this.tagName, this._sandbox);
    copy._templateId = this._templateId;
    copy.hidden = this.hidden;
    copy.value = this.value;
    copy.title = this.title;
    copy.placeholder = this.placeholder;
    copy.checked = this.checked;
    copy.disabled = this.disabled;
    copy.readOnly = this.readOnly;
    copy._textVal = this._textVal;
    copy.className = this.className;
    for (const [k, v] of Object.entries(this._attrs)) copy._attrs[k] = v;
    for (const [k, v] of Object.entries(this.dataset)) copy.dataset[k] = v;
    if (deep) {
      for (const ch of this.children) copy.append(ch.cloneNode(true));
    }
    return copy;
  }
  get textContent(): string {
    if (this._nodes.length === 0) return this._textVal;
    return this._nodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join('');
  }
  set textContent(v: string) {
    this._textVal = String(v ?? '');
    for (const c of this.children) if (c.parentElement === this) c.parentElement = null;
    this.children.length = 0;
    this._nodes.length = 0;
  }
  setAttribute(k: string, v: string | number | boolean): void {
    const sv = String(v);
    this._attrs[k] = sv;
    if (k === 'class') this.className = sv;
    else if (k === 'id') this.id = sv;
    else if (k.startsWith('data-')) this.dataset[kebabToCamel(k.slice(5))] = sv;
  }
  getAttribute(k: string): string | null { return readNodeAttr(this, k); }
  hasAttribute(k: string): boolean { return readNodeAttr(this, k) !== null; }
  removeAttribute(k: string): void {
    delete this._attrs[k];
    if (k === 'class') this.classList._set.clear();
    else if (k === 'hidden') this.hidden = false;
    else if (k.startsWith('data-')) delete this.dataset[kebabToCamel(k.slice(5))];
  }
  toggleAttribute(k: string, force?: boolean): boolean {
    const cur = k === 'hidden' ? (this.hidden || Object.prototype.hasOwnProperty.call(this._attrs, k)) : Object.prototype.hasOwnProperty.call(this._attrs, k);
    const next = force === undefined ? !cur : Boolean(force);
    if (next) {
      this._attrs[k] = '';
      if (k === 'hidden') this.hidden = true;
    } else {
      delete this._attrs[k];
      if (k === 'hidden') this.hidden = false;
    }
    return next;
  }
  append(...items: Array<MockElementLike | string | number | false | null | undefined>): void {
    for (const item of items) {
      if (item === null || item === undefined || item === false) continue;
      if (item instanceof MockElement) {
        if (item.tagName === '#DOCUMENT-FRAGMENT') {
          const sb = this._sandbox || activeSandbox;
          if (sb && item._templateId) sb.mountedTemplates.add(item._templateId);
          const moved = item.children.slice();
          item.children.length = 0;
          item._nodes.length = 0;
          for (const ch of moved) {
            ch.parentElement = null;
            const existing = (sb && ch.id) ? sb.domMap.get(ch.id) : undefined;
            const live = existing || ch;
            if (sb && live.id && !sb.domMap.has(live.id)) sb.domMap.set(live.id, live);
            if (live.parentElement) live.remove();
            live.parentElement = this;
            this.children.push(live);
            this._nodes.push(live);
          }
          continue;
        }
        if (item.parentElement) item.remove();
        item.parentElement = this;
        this.children.push(item);
        this._nodes.push(item);
      } else {
        this._nodes.push(String(item));
      }
    }
  }
  appendChild<T extends MockElementLike>(item: T): T { this.append(item); return item; }
  replaceChildren(...items: Array<MockElementLike | string | number | false | null | undefined>): void {
    for (const c of this.children) if (c.parentElement === this) c.parentElement = null;
    this.children.length = 0;
    this._nodes.length = 0;
    this._textVal = '';
    this.append(...items);
  }
  remove(): void {
    const p = this.parentElement;
    if (!p) return;
    const ci = p.children.indexOf(this);
    if (ci >= 0) p.children.splice(ci, 1);
    const ni = p._nodes.indexOf(this);
    if (ni >= 0) p._nodes.splice(ni, 1);
    this.parentElement = null;
    const sb = this._sandbox || activeSandbox;
    if (sb && this.id) {
      const ownerTpl = HTML_ID_TEMPLATE.get(this.id);
      if (ownerTpl && !p.children.some((c) => c.id && HTML_ID_TEMPLATE.get(c.id) === ownerTpl)) {
        sb.mountedTemplates.delete(ownerTpl);
      }
    }
  }
  addEventListener(type: string, fn: MockEventListener, opts?: boolean | MockAddEventListenerOptions): void {
    if (typeof fn !== 'function') return;
    const sig = (opts && typeof opts === 'object') ? opts.signal : undefined;
    if (sig?.aborted) return;
    if (!this._listeners) this._listeners = new Map();
    let list = this._listeners.get(type);
    if (!list) { list = []; this._listeners.set(type, list); }
    if (!list.includes(fn)) list.push(fn);
    if (sig) {
      sig.addEventListener('abort', () => { this.removeEventListener(type, fn); }, { once: true });
    }
  }
  removeEventListener(type: string, fn: MockEventListener, _opts?: boolean | MockAddEventListenerOptions): void {
    const list = this._listeners?.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }
  dispatchEvent(typeOrEv: string | MockEventInit): boolean {
    const ev = createEventObject(typeOrEv, this);
    let cur: MockElement | null = this;
    while (cur) {
      if (cur._listeners) dispatchToListenerMap(cur._listeners, ev, cur);
      if (!ev.bubbles || ev._isStopped()) break;
      cur = resolveMockParent(cur);
    }
    const sb = this._sandbox || activeSandbox;
    if (sb && ev.bubbles && !ev._isStopped()) {
      dispatchToListenerMap(sb.docListeners, ev, sb.ctx.document);
      if (!ev._isStopped()) dispatchToListenerMap(sb.winListeners, ev, sb.ctx);
    }
    return !ev.defaultPrevented;
  }
  click(): void { this.dispatchEvent({ type: 'click', bubbles: true }); }
  focus(): void { this.focused = true; }
  blur(): void { this.focused = false; }
  select(): void {}
  setSelectionRange(): void {}
  scrollIntoView(): void {}
  setPointerCapture(): void {}
  releasePointerCapture(): void {}
  getBoundingClientRect(): MockDomRect { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  matches(sel: string): boolean { return matchesSelector(this, sel); }
  closest(sel: string): MockElement | null {
    let cur: MockElement | null = this;
    while (cur) {
      if (matchesSelector(cur, sel)) return cur;
      cur = resolveMockParent(cur);
    }
    return null;
  }
  contains(other: MockElementLike | null | undefined): boolean {
    let cur: MockElement | null = other instanceof MockElement ? other : null;
    while (cur) {
      if (cur === this) return true;
      cur = resolveMockParent(cur);
    }
    return false;
  }
  querySelectorAll(sel: string): MockElement[] {
    const out: MockElement[] = [];
    const walk = (parent: MockElement): void => {
      for (const ch of parent.children) {
        if (matchesSelector(ch, sel)) out.push(ch);
        if (ch.children.length > 0) walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel: string): MockElement | null {
    const stack = this.children.slice().reverse();
    while (stack.length > 0) {
      const ch = stack.pop();
      if (!ch) continue;
      if (matchesSelector(ch, sel)) return ch;
      if (ch.children.length > 0) {
        for (let i = ch.children.length - 1; i >= 0; i -= 1) {
          const nested = ch.children[i];
          if (nested) stack.push(nested);
        }
      }
    }
    return null;
  }
}

const makeEl = (id = '', tag = 'DIV', sandbox: VmSandbox | null = activeSandbox): MockElement =>
  new MockElement(id, tag, sandbox);

function makeTagCtor<T>(tag: string): abstract new () => T {
  const fn = function MockTagElement() {};
  Object.defineProperty(fn, Symbol.hasInstance, {
    value: (x: unknown) => x instanceof MockElement && x.tagName === tag
  });
  return fn as unknown as abstract new () => T;
}

const htmlSkeleton = html
  .replace(/<style>[\s\S]*?<\/style>/g, '<style></style>')
  .replace(/<script>[\s\S]*?<\/script>/g, '<script></script>');
const VALID_HTML_TAGS = new Map<string, string>();
const HTML_ID_PARENT = new Map<string, string>();
const HTML_ID_TEMPLATE = new Map<string, string>();
const HTML_TEMPLATE_SPECS = new Map<string, Array<{ id: string; tag: string; className: string }>>();
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
{
  const tagStack: Array<{ tag: string; id: string | null; isTpl: boolean }> = [];
  const idStack: string[] = [];
  const tplStack: string[] = [];
  for (const m of htmlSkeleton.matchAll(/<(\/)?([a-zA-Z0-9-]+)([^>]*)>/g)) {
    const isClose = Boolean(m[1]);
    const tag = (m[2] || '').toLowerCase();
    const attrs = m[3] || '';
    if (isClose) {
      while (tagStack.length > 0) {
        const popped = tagStack.pop();
        if (popped?.id) idStack.pop();
        if (popped?.isTpl) tplStack.pop();
        if (popped?.tag === tag) break;
      }
      continue;
    }
    const idM = /\bid="([a-zA-Z0-9_-]+)"/.exec(attrs);
    const clsM = /\bclass="([^"]*)"/.exec(attrs);
    const id = idM?.[1] ?? null;
    const cls = clsM?.[1] ?? '';
    const activeTpl = tplStack[tplStack.length - 1] ?? null;
    if (id) {
      VALID_HTML_TAGS.set(id, tag.toUpperCase());
      const parentId = idStack[idStack.length - 1];
      if (parentId) HTML_ID_PARENT.set(id, parentId);
      if (activeTpl) {
        HTML_ID_TEMPLATE.set(id, activeTpl);
        const list = HTML_TEMPLATE_SPECS.get(activeTpl) || [];
        list.push({ id, tag: tag.toUpperCase(), className: cls });
        HTML_TEMPLATE_SPECS.set(activeTpl, list);
      }
    } else if (activeTpl && cls.includes('recovery-check')) {
      const list = HTML_TEMPLATE_SPECS.get(activeTpl) || [];
      list.push({ id: '', tag: tag.toUpperCase(), className: cls });
      HTML_TEMPLATE_SPECS.set(activeTpl, list);
    }
    const isTpl = tag === 'template' && Boolean(id);
    const selfClosing = attrs.endsWith('/') || VOID_TAGS.has(tag);
    if (!selfClosing) {
      tagStack.push({ tag, id, isTpl });
      if (id) idStack.push(id);
      if (isTpl && id) tplStack.push(id);
    }
  }
}
const VALID_HTML_IDS = new Set(VALID_HTML_TAGS.keys());
const MODAL_MOCK_IDS = new Set(['notes-drawer', 'goal-manager-modal', 'manual-log-modal', 'data-modal', 'recovery-modal', 'settings-modal']);

const defaultRemoveListener = (map: Map<string, MockEventListener[]>) => (type: string, fn: MockEventListener, _opts?: boolean | MockAddEventListenerOptions): void => {
  const list = map.get(type);
  if (!list) return;
  const idx = list.indexOf(fn);
  if (idx >= 0) list.splice(idx, 1);
};
const defaultAddListener = (map: Map<string, MockEventListener[]>) => (type: string, fn: MockEventListener, opts?: boolean | MockAddEventListenerOptions): void => {
  if (typeof fn !== 'function') return;
  const sig = (opts && typeof opts === 'object') ? opts.signal : undefined;
  if (sig?.aborted) return;
  let list = map.get(type);
  if (!list) { list = []; map.set(type, list); }
  if (!list.includes(fn)) list.push(fn);
  if (sig) {
    const rem = defaultRemoveListener(map);
    sig.addEventListener('abort', () => { rem(type, fn); }, { once: true });
  }
};
const defaultLocationReload = (): void => {};

function createVmSandbox(): VmSandbox {
  const lsStore = new Map<string, string>();
  const docListeners = new Map<string, MockEventListener[]>();
  const winListeners = new Map<string, MockEventListener[]>();
  const domMap = new Map<string, MockElement>();
  const mountedTemplates = new Set<string>();
  let sandboxRef: VmSandbox | null = null;

  const getMockEl = (id: string): MockElement => {
    assert.ok(VALID_HTML_IDS.has(id), `Mock DOM requested unknown HTML id: #${id}`);
    let el = domMap.get(id);
    if (!el) {
      el = makeEl(id, VALID_HTML_TAGS.get(id) || 'DIV', sandboxRef);
      if (MODAL_MOCK_IDS.has(id)) el.hidden = true;
      domMap.set(id, el);
    }
    return el;
  };

  const defaultDocQuerySelectorAll = (sel: string): MockElement[] => {
    const out: MockElement[] = [];
    const seen = new Set<MockElement>();
    const collect = (node: MockElement | null | undefined): void => {
      if (!node || seen.has(node)) return;
      seen.add(node);
      if (matchesSelector(node, sel)) out.push(node);
      for (const ch of node.children) collect(ch);
    };
    for (const node of domMap.values()) collect(node);
    return out;
  };
  const defaultDocQuerySelector = (sel: string): MockElement | null => defaultDocQuerySelectorAll(sel)[0] || null;
  const defaultWinAdd = defaultAddListener(winListeners);
  const defaultWinRemove = defaultRemoveListener(winListeners);
  const defaultDocAdd = defaultAddListener(docListeners);
  const defaultDocRemove = defaultRemoveListener(docListeners);

  const htmlEl = makeEl('html', 'HTML', null);
  const bodyEl = makeEl('body', 'BODY', null);
  const ctx = {
    console, Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, Promise, URLSearchParams, AbortController: globalThis.AbortController, AbortSignal: globalThis.AbortSignal, crypto: globalThis.crypto,
    location: { href: 'https://ekagrapatta.web.app/', origin: 'https://ekagrapatta.web.app', search: '', pathname: '/', hash: '', protocol: 'https:', hostname: 'ekagrapatta.web.app', reload: defaultLocationReload },
    history: { state: null as unknown, pushState(s: unknown) { this.state = s; }, replaceState(s: unknown) { this.state = s; }, back() {} },
    isSecureContext: true,
    matchMedia: () => ({ matches: false }),
    addEventListener: defaultWinAdd,
    removeEventListener: defaultWinRemove,
    dispatchEvent(typeOrEv: string | MockEventInit): boolean {
      const ev = createEventObject(typeOrEv, ctx);
      dispatchToListenerMap(winListeners, ev, ctx);
      return !ev.defaultPrevented;
    },
    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    localStorage: {
      getItem: (k: string) => (lsStore.has(k) ? (lsStore.get(k) ?? null) : null),
      setItem: (k: string, v: string) => { lsStore.set(k, String(v)); },
      removeItem: (k: string) => { lsStore.delete(k); }
    },
    document: {
      title: '',
      hidden: false,
      activeElement: null,
      documentElement: htmlEl,
      body: bodyEl,
      getElementById: (id: string) => {
        if (!VALID_HTML_IDS.has(id)) return null;
        const ownerTpl = HTML_ID_TEMPLATE.get(id);
        if (ownerTpl && !mountedTemplates.has(ownerTpl)) return null;
        return getMockEl(id);
      },
      createElement: (tag: string) => makeEl('', tag, sandboxRef),
      createElementNS: (_ns: string, tag: string) => makeEl('', tag, sandboxRef),
      querySelector: defaultDocQuerySelector,
      querySelectorAll: defaultDocQuerySelectorAll,
      addEventListener: defaultDocAdd,
      removeEventListener: defaultDocRemove,
      dispatchEvent(typeOrEv: string | MockEventInit): boolean {
        const ev = createEventObject(typeOrEv, ctx.document);
        dispatchToListenerMap(docListeners, ev, ctx.document);
        if (ev.bubbles && !ev._isStopped()) dispatchToListenerMap(winListeners, ev, ctx);
        return !ev.defaultPrevented;
      }
    },
    navigator: {},
    Node: MockElement,
    Element: MockElement,
    HTMLElement: MockElement,
    HTMLButtonElement: makeTagCtor<HTMLButtonElement>('BUTTON'),
    HTMLInputElement: makeTagCtor<HTMLInputElement>('INPUT'),
    HTMLTextAreaElement: makeTagCtor<HTMLTextAreaElement>('TEXTAREA'),
    HTMLSelectElement: makeTagCtor<HTMLSelectElement>('SELECT'),
    HTMLOptionElement: makeTagCtor<HTMLOptionElement>('OPTION'),
    HTMLOptGroupElement: makeTagCtor<HTMLOptGroupElement>('OPTGROUP'),
    HTMLAnchorElement: makeTagCtor<HTMLAnchorElement>('A'),
    HTMLTemplateElement: makeTagCtor<HTMLTemplateElement>('TEMPLATE'),
    SVGElement: MockElement,
    SVGSVGElement: makeTagCtor<SVGSVGElement>('SVG'),
    URL: Object.assign(function MockURL(input: string | URL, base?: string | URL) { return new globalThis.URL(input, base); }, { createObjectURL: () => 'blob:mock', revokeObjectURL() {} }),
    Blob: class MockBlob { parts: unknown; constructor(parts: unknown) { this.parts = parts; } },
    window: null as unknown as SandboxContext,
    globalThis: null as unknown as SandboxContext
  } as SandboxContext;
  ctx.window = ctx;
  ctx.globalThis = ctx;

  const sandbox: VmSandbox = {
    lsStore, docListeners, winListeners, domMap, mountedTemplates, ctx, getMockEl,
    defaultDocQuerySelector, defaultDocQuerySelectorAll,
    defaultWinAdd, defaultWinRemove, defaultDocAdd, defaultDocRemove
  };
  sandboxRef = sandbox;
  htmlEl._sandbox = sandbox;
  bodyEl._sandbox = sandbox;
  return sandbox;
}

// Production dist/pwa/index.html direct DOM boot smoke check (pre-paint script + compiled bootstrap.ts IIFE)
async function runProdBootSmokeTest(): Promise<void> {
  const boot = createVmSandbox();
  const prevSandbox = activeSandbox;
  activeSandbox = boot;
  try {
    boot.lsStore.set('ekagrapatta.v6.device', JSON.stringify({ theme: 'dark', grayscale: true, textScale: 110 }));
    vm.runInNewContext(prePaintScript, boot.ctx, { filename: 'dist/pwa/index.html#pre-paint' });
    assert.equal(boot.ctx.document.documentElement.getAttribute('data-theme'), 'dark', 'Pre-paint script must apply dark theme');
    assert.equal(boot.ctx.document.documentElement.classList.contains('grayscale-mode'), true, 'Pre-paint script must apply grayscale');
    assert.equal(boot.ctx.document.documentElement.getAttribute('data-text-scale'), '110', 'Pre-paint script must apply text scale');

    vm.runInNewContext(appScript, boot.ctx, { filename: 'dist/pwa/index.html#app' });
    assert.equal(boot.ctx.__EKAGRA__, undefined, 'Production dist/pwa/index.html must not mount __EKAGRA__');
    // Cold-boot interactivity: events wire synchronously before storage.hydrate() settles, while writes are guarded in 'init' mode
    assert.ok(boot.docListeners.has('keydown'), 'Production boot must wire global document keydown listeners before hydrate settles');
    boot.getMockEl('nav-tab-plan').click();
    assert.equal(boot.domMap.get('main-view-plan')?.hidden, false, 'Pre-hydrate Plan tab click must work immediately');
    boot.getMockEl('nav-tab-focus').click();
    assert.equal(boot.domMap.get('main-view-focus')?.hidden, false, 'Pre-hydrate Focus tab click must return immediately');
    boot.getMockEl('btn-theme').click();
    assert.equal(boot.ctx.document.documentElement.getAttribute('data-theme'), 'dark', 'Pre-hydrate write click must not mutate theme while mode === init');

    for (let i = 0; i < 6; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));

    assert.equal(boot.ctx.document.documentElement.getAttribute('data-theme'), 'dark', 'Production boot must preserve persisted dark theme');
    assert.equal(boot.ctx.document.documentElement.classList.contains('grayscale-mode'), true, 'Production boot must preserve persisted grayscale');
    assert.equal(boot.ctx.document.documentElement.getAttribute('data-text-scale'), '110', 'Production boot must preserve persisted text scale');
    assert.equal(boot.domMap.get('clock-display')?.textContent, '25:00', 'Production boot must render initial 25:00 Focus clock');
    assert.equal(boot.mountedTemplates.size, 0, 'Production cold boot must keep all 6 modal <template> bodies unmounted');
    assert.equal(boot.ctx.document.getElementById('settings-voice-note'), null, 'Unmounted modal body must not be live at cold boot');
    boot.getMockEl('btn-theme').click();
    assert.equal(boot.ctx.document.documentElement.getAttribute('data-theme'), null, 'Post-hydrate theme toggle must clear data-theme for light mode immediately');
    boot.getMockEl('btn-theme').click();
    assert.equal(boot.ctx.document.documentElement.getAttribute('data-theme'), 'dark', 'Post-hydrate theme toggle must restore dark');
    assert.ok(
      String(boot.domMap.get('storage-status-text')?.textContent || '').includes('In-Memory Only'),
      'Production boot without IndexedDB must surface unavailable storage status'
    );
    boot.getMockEl('nav-tab-plan').click();
    assert.equal(boot.domMap.get('main-view-plan')?.hidden, false, 'Production Plan tab click must reveal #main-view-plan');
    assert.equal(boot.domMap.get('main-view-focus')?.hidden, true, 'Production Plan tab click must hide #main-view-focus');
    assert.equal(boot.domMap.get('nav-tab-plan')?.classList.contains('is-active'), true, 'Production Plan tab click must activate #nav-tab-plan');
    assert.equal(boot.domMap.get('nav-tab-focus')?.classList.contains('is-active'), false, 'Production Plan tab click must deactivate #nav-tab-focus');
    boot.getMockEl('nav-tab-focus').click();
    assert.equal(boot.domMap.get('main-view-focus')?.hidden, false, 'Production Focus tab click must reveal #main-view-focus');
    assert.equal(boot.domMap.get('main-view-plan')?.hidden, true, 'Production Focus tab click must hide #main-view-plan');
    assert.equal(boot.domMap.get('nav-tab-focus')?.classList.contains('is-active'), true, 'Production Focus tab click must reactivate #nav-tab-focus');
    assert.equal(boot.domMap.get('nav-tab-plan')?.classList.contains('is-active'), false, 'Production Focus tab click must deactivate #nav-tab-plan');
  } finally {
    activeSandbox = prevSandbox;
  }
}
await runProdBootSmokeTest();

// Normalize VM-realm plain objects into host realm so assert/strict deepEqual passes.
const deepEq = (actual: unknown, expected: unknown): void => assert.deepEqual(structuredClone(actual), expected);

const suiteRegistrars: readonly RegisterSuiteFn[] = [
  registerSuite1,
  registerSuite2,
  registerSuite3,
  registerSuite4,
  registerSuite5,
  registerSuite6,
  registerSuite7,
  registerSuite8
];

interface DiscoveredTest {
  readonly registrar: RegisterSuiteFn;
  readonly indexInSuite: number;
  readonly name: string;
}

// Discover test metadata without sharing a long-lived sandbox across runs
const discovered: DiscoveredTest[] = [];
const discoverySandbox = createVmSandbox();
const discoveryPrev = activeSandbox;
activeSandbox = discoverySandbox;
try {
  coreScript.runInNewContext(discoverySandbox.ctx);
  const discoveryEp = discoverySandbox.ctx.__EKAGRA__;
  assert.ok(discoveryEp, 'Test harness export failed to mount');
  try {
    for (const registrar of suiteRegistrars) {
      let idx = 0;
      const noopWithReadOnly = <T>(fn: () => T): T => fn();
      const noopPatchTimer = (_patch: TimerStatePatch): void => {};
      registrar({
        test: (name) => { discovered.push({ registrar, indexInSuite: idx++, name }); },
        assert,
        deepEq,
        withReadOnly: noopWithReadOnly,
        patchTimer: noopPatchTimer,
        EP: discoveryEp,
        ctx: discoverySandbox.ctx,
        lsStore: discoverySandbox.lsStore,
        getMockEl: discoverySandbox.getMockEl,
        makeEl
      });
    }
  } finally {
    discoveryEp.runtime.dispose();
  }
} finally {
  activeSandbox = discoveryPrev;
}

async function runIsolatedBehavioralTest(item: DiscoveredTest): Promise<void> {
  const sandbox = createVmSandbox();
  const prevSandbox = activeSandbox;
  activeSandbox = sandbox;
  const { ctx, lsStore, getMockEl } = sandbox;
  coreScript.runInNewContext(ctx);
  const epMounted = ctx.__EKAGRA__;
  assert.ok(epMounted, 'Test harness export failed to mount');
  const EP = epMounted;
  try {
    // Settle default sandbox storage out of 'init' quietly so suites start in writable hydrated mode
    const restoreBootStatus = EP.runtime.storage.setStatusListener(() => {});
    const restoreBootNotice = EP.runtime.storage.setNoticeListener(() => {});
    try {
      await EP.runtime.storage.hydrate();
    } finally {
      restoreBootStatus();
      restoreBootNotice();
    }
    EP.runtime.storage.clearDiagnostics();

    const localTests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
    const test = (name: string, fn: () => void | Promise<void>): void => { localTests.push({ name, fn }); };
    const withReadOnly = <T>(fn: () => T): T => {
      const origGetMode = EP.runtime.storage.getMode;
      EP.runtime.storage.getMode = () => 'readonly';
      try {
        return fn();
      } finally {
        EP.runtime.storage.getMode = origGetMode;
      }
    };
    const patchTimer = (patch: TimerStatePatch): void => {
      EP.runtime.timer.patch(patch);
    };
    const harness: SuiteContext = { test, assert, deepEq, withReadOnly, patchTimer, EP, ctx, lsStore, getMockEl, makeEl };
    item.registrar(harness);
    const entry = localTests[item.indexInSuite];
    assert.ok(entry && entry.name === item.name, `Suite index mismatch for test "${item.name}"`);
    await entry.fn();
  } finally {
    EP.runtime.dispose();
    activeSandbox = prevSandbox;
  }
}

// Parse optional CLI filter (--filter <pattern>, --filter=<pattern>, or bare arg)
let filterStr = '';
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (!arg) continue;
  if (arg === '--filter' && i + 1 < argv.length) { filterStr = argv[++i] || ''; }
  else if (arg.startsWith('--filter=')) { filterStr = arg.slice(9); }
  else if (!arg.startsWith('-')) { filterStr = arg; }
}
const filterNeedle = filterStr.trim().toLowerCase();
const selected = filterNeedle
  ? discovered.filter((item) => item.name.toLowerCase().includes(filterNeedle))
  : discovered;
if (selected.length === 0) {
  console.error(`No behavioral tests matched filter: ${filterStr}`);
  process.exit(1);
}

let passed = 0;
const failures: Array<{ name: string; err: unknown; ms: number }> = [];
const tStartAll = performance.now();
for (const item of selected) {
  const t0 = performance.now();
  try {
    await runIsolatedBehavioralTest(item);
    passed += 1;
  } catch (err) {
    failures.push({ name: item.name, err, ms: performance.now() - t0 });
  }
}
const totalMs = Math.round(performance.now() - tStartAll);

if (failures.length > 0) {
  for (const { name, err, ms } of failures) {
    const stack = (err && typeof err === 'object' && 'stack' in err) ? String(err.stack) : String(err);
    console.error(`\nFAIL [${Math.round(ms)}ms]: ${name}\n${stack}`);
  }
  console.error(`\nBehavioral TS tests failed: ${passed}/${selected.length} passed (${failures.length} failed, ${totalMs}ms)`);
  process.exit(1);
}
console.log(`Behavioral TS tests passed: ${passed}/${selected.length}${filterNeedle ? ` (filter: "${filterStr}")` : ''} (${totalMs}ms)`);
