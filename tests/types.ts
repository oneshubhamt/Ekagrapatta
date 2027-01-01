/* =========================================================================
 * SHARED STRICT TYPES & ZERO-COST BOUNDARY HELPERS FOR BEHAVIORAL SUITES
 * ========================================================================= */
import type {
  AnchoredFocusBlock,
  BeadFocusBlock,
  Block,
  BlockId,
  BlockLifecycleEvent,
  BlockLifecycleEventType,
  BrandedId,
  CalendarEvent,
  CycleId,
  DomId,
  EagerDomButtonId,
  EagerDomId,
  EagerDomInputId,
  EagerDomSelectId,
  ModalDomTextAreaId,
  DomainId,
  EventId,
  GoalId,
  GoalItem,
  GoalRecord,
  InscribedFocusBlock,
  IntervalCalendarEvent,
  IsoDateKey,
  NavSnapshot,
  NoteKey,
  PhaseId,
  PointCalendarEvent,
  RestActivityId,
  RuleId,
  SeasonId,
  TimerStatePatch,
  TrackItem
} from '../src/ts/types/index.ts';
import type { EkagraTestBridge } from './harness-entry.ts';

export interface MockStyleLike {
  readonly _props: Map<string, string>;
  width?: string;
  setProperty(name: string, value: string | number | null | undefined): void;
  getPropertyValue(name: string): string;
  removeProperty(name: string): string;
}

export interface MockClassListLike {
  readonly _set: Set<string>;
  add(...cs: string[]): void;
  remove(...cs: string[]): void;
  toggle(c: string, force?: boolean): boolean;
  contains(c: string): boolean;
}

export interface MockEventInit {
  type: string;
  bubbles?: boolean;
  key?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  button?: number;
  buttons?: number;
  pointerId?: number;
  pointerType?: string;
  clientX?: number;
  clientY?: number;
  target?: unknown;
  relatedTarget?: unknown;
  persisted?: boolean;
  state?: unknown;
  preventDefault?: () => void;
  prompt?: () => Promise<void>;
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed' }>;
  [key: string]: unknown;
}

export interface MockEventObject extends MockEventInit {
  type: string;
  bubbles: boolean;
  target: unknown;
  currentTarget: unknown;
  defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
  _isStopped(): boolean;
}

export type MockEventListener = (ev?: MockEventObject) => void;
export interface MockAddEventListenerOptions {
  capture?: boolean;
  passive?: boolean;
  once?: boolean;
  signal?: AbortSignal;
}

export interface MockDomRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface MockElementLike {
  id: string;
  tagName: string;
  hidden: boolean;
  value: string;
  title: string;
  placeholder: string;
  checked: boolean;
  disabled: boolean;
  readOnly: boolean;
  focused: boolean;
  maxLength?: number;
  tabIndex?: number;
  href?: string;
  download?: string;
  type?: string;
  isContentEditable?: boolean;
  offsetParent?: MockElementLike | null;
  offsetHeight?: number;
  files?: ArrayLike<unknown>;
  parentElement: MockElementLike | null;
  children: MockElementLike[];
  readonly childElementCount: number;
  textContent: string;
  className: string;
  dataset: Record<string, string | undefined>;
  style: MockStyleLike;
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
  classList: MockClassListLike;
  _attrs: Record<string, string>;
  _nodes: Array<MockElementLike | string>;
  _listeners: Map<string, MockEventListener[]> | null;
  setAttribute(k: string, v: string | number | boolean): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  removeAttribute(k: string): void;
  toggleAttribute(k: string, force?: boolean): boolean;
  append(...items: Array<MockElementLike | string | number | false | null | undefined>): void;
  appendChild<T extends MockElementLike>(item: T): T;
  replaceChildren(...items: Array<MockElementLike | string | number | false | null | undefined>): void;
  remove(): void;
  addEventListener(type: string, fn: MockEventListener, opts?: boolean | MockAddEventListenerOptions): void;
  removeEventListener(type: string, fn: MockEventListener, opts?: boolean | MockAddEventListenerOptions): void;
  dispatchEvent(typeOrEv: string | MockEventInit): boolean;
  click(): void;
  focus(): void;
  blur(): void;
  select(): void;
  setSelectionRange(start?: number, end?: number): void;
  scrollIntoView(opts?: unknown): void;
  setPointerCapture(pointerId?: number): void;
  releasePointerCapture(pointerId?: number): void;
  getBoundingClientRect(): MockDomRect;
  matches(sel: string): boolean;
  closest(sel: string): MockElementLike | null;
  contains(other: MockElementLike | null | undefined): boolean;
  querySelectorAll(sel: string): MockElementLike[];
  querySelector(sel: string): MockElementLike | null;
  readonly content?: MockElementLike;
  cloneNode?(deep?: boolean): MockElementLike;
}

export interface SandboxLocation {
  href: string;
  origin: string;
  search: string;
  pathname: string;
  hash: string;
  protocol: string;
  hostname: string;
  reload: () => void;
}

export interface SandboxHistory {
  state: unknown;
  pushState(state: unknown, unused?: string, url?: string | null): void;
  replaceState(state: unknown, unused?: string, url?: string | null): void;
  back(): void;
}

export interface SandboxLocalStorage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export interface SandboxDocument {
  title: string;
  hidden: boolean;
  activeElement: MockElementLike | null;
  documentElement: MockElementLike;
  body: MockElementLike;
  getElementById(id: string): MockElementLike | null;
  createElement(tag: string): MockElementLike;
  createElementNS(ns: string, tag: string): MockElementLike;
  querySelector(sel: string): MockElementLike | Record<string, unknown> | null;
  querySelectorAll(sel: string): MockElementLike[];
  addEventListener(type: string, fn: MockEventListener, opts?: boolean | MockAddEventListenerOptions): void;
  removeEventListener(type: string, fn: MockEventListener, opts?: boolean | MockAddEventListenerOptions): void;
  dispatchEvent(typeOrEv: string | MockEventInit): boolean;
  startViewTransition?: ((cb: () => void) => { finished: Promise<void> }) | undefined;
}

export interface SandboxNavigator {
  onLine?: boolean;
  locks?: {
    request<T>(name: string, cb: () => Promise<T> | T): Promise<T>;
  };
  storage?: {
    persist?: () => Promise<boolean>;
    persisted?: () => Promise<boolean>;
  };
  serviceWorker?: {
    controller?: unknown;
    addEventListener(type: string, fn: (...args: unknown[]) => void): void;
    register(url: unknown, opts?: unknown): Promise<unknown>;
  };
  wakeLock?: {
    request(type: string): Promise<{ release(): Promise<void>; addEventListener?(t: string, fn: () => void): void }>;
  };
  clipboard?: {
    writeText(text: string): Promise<void>;
  } | undefined;
}

export interface MockBroadcastChannelInstance {
  name: string;
  onmessage: ((ev: { data: unknown }) => void) | null;
  postMessage(msg: unknown): void;
  close?: () => void;
}

export interface SandboxContext {
  console: typeof console;
  Date: typeof Date;
  Math: typeof Math;
  Number: typeof Number;
  String: typeof String;
  Boolean: typeof Boolean;
  Array: typeof Array;
  Object: typeof Object;
  Set: typeof Set;
  Map: typeof Map;
  JSON: typeof JSON;
  RegExp: typeof RegExp;
  Error: typeof Error;
  TypeError: typeof TypeError;
  Promise: typeof Promise;
  URLSearchParams: typeof URLSearchParams;
  crypto: typeof globalThis.crypto;
  location: SandboxLocation;
  history: SandboxHistory;
  isSecureContext: boolean;
  matchMedia: (q: string) => { matches: boolean };
  AbortController: typeof AbortController;
  AbortSignal: typeof AbortSignal;
  addEventListener: (type: string, fn: MockEventListener, opts?: boolean | MockAddEventListenerOptions) => void;
  removeEventListener: (type: string, fn: MockEventListener, opts?: boolean | MockAddEventListenerOptions) => void;
  dispatchEvent(typeOrEv: string | MockEventInit): boolean;
  setTimeout: (fn: (...args: unknown[]) => void, ms?: number) => number;
  clearTimeout: (id?: number) => void;
  setInterval: (fn: (...args: unknown[]) => void, ms?: number) => number;
  clearInterval: (id?: number) => void;
  requestAnimationFrame?: ((cb: (ts: number) => void) => number) | undefined;
  cancelAnimationFrame?: ((id: number) => void) | undefined;
  requestIdleCallback?: ((cb: () => void, opts?: { timeout?: number }) => number) | undefined;
  cancelIdleCallback?: ((id: number) => void) | undefined;
  confirm?: ((msg?: string) => boolean) | undefined;
  localStorage: SandboxLocalStorage;
  document: SandboxDocument;
  navigator: SandboxNavigator;
  navigation?: {
    currentEntry: { index: number; key?: string; url?: string; getState(): unknown };
    entries(): Array<{ index: number; key?: string; url?: string; getState(): unknown }>;
    navigate(url: string, opts?: { state?: unknown; history?: string; info?: unknown }): { committed?: Promise<void>; finished?: Promise<void> };
    back(opts?: { info?: unknown }): { committed?: Promise<void>; finished?: Promise<void> };
    updateCurrentEntry(opts: { state: unknown }): void;
    addEventListener(type: string, fn: (ev: unknown) => void): void;
    removeEventListener(type: string, fn: (ev: unknown) => void): void;
  } | undefined;
  indexedDB?: {
    open(name: string, version?: number): unknown;
    deleteDatabase?(name: string): unknown;
  } | undefined;
  IDBKeyRange?: {
    lowerBound(lower: unknown, lowerOpen?: boolean): unknown;
    upperBound(upper: unknown, upperOpen?: boolean): unknown;
  } | undefined;
  BroadcastChannel?: (new (name: string) => MockBroadcastChannelInstance) | undefined;
  __testBroadcastChannel?: MockBroadcastChannelInstance | undefined;
  trustedTypes?: {
    createPolicy(name: string, rules: { createScriptURL: (input: string) => string }): {
      createScriptURL(input: string): unknown;
    };
  } | undefined;
  launchQueue?: {
    setConsumer(fn: (params: { targetURL?: string }) => void): void;
  } | undefined;
  AudioContext?: (new () => unknown) | undefined;
  webkitAudioContext?: (new () => unknown) | undefined;
  Node: unknown;
  Element: unknown;
  HTMLElement: unknown;
  HTMLButtonElement: abstract new () => HTMLButtonElement;
  HTMLInputElement: abstract new () => HTMLInputElement;
  HTMLTextAreaElement: abstract new () => HTMLTextAreaElement;
  HTMLSelectElement: abstract new () => HTMLSelectElement;
  HTMLOptionElement: abstract new () => HTMLOptionElement;
  HTMLOptGroupElement: abstract new () => HTMLOptGroupElement;
  HTMLAnchorElement: abstract new () => HTMLAnchorElement;
  SVGElement: unknown;
  SVGSVGElement: abstract new () => SVGSVGElement;
  URL: unknown;
  Blob: unknown;
  window: SandboxContext;
  globalThis: SandboxContext;
  __EKAGRA__?: EkagraTestBridge;
  [key: string]: unknown;
}

export interface TestAssert {
  equal<T>(actual: unknown, expected: T, message?: string | Error): void;
  notEqual(actual: unknown, expected: unknown, message?: string | Error): void;
  ok(value: unknown, message?: string | Error): void;
  deepEqual<T>(actual: unknown, expected: T, message?: string | Error): void;
  throws(fn: () => unknown, message?: string | Error): void;
  throws(fn: () => unknown, error: RegExp | ((err: unknown) => boolean) | Error, message?: string | Error): void;
}

export interface SuiteContext {
  test(name: string, fn: () => void | Promise<void>): void;
  assert: TestAssert;
  deepEq(actual: unknown, expected: unknown): void;
  withReadOnly<T>(fn: () => T): T;
  patchTimer(patch: TimerStatePatch): void;
  EP: EkagraTestBridge;
  ctx: SandboxContext;
  lsStore: Map<string, string>;
  getMockEl(id: string): MockElementLike;
  makeEl(id?: string, tag?: string): MockElementLike;
}

export type RegisterSuiteFn = (ctx: SuiteContext) => void;
export type BlockLifecyclePayload<K extends BlockLifecycleEventType> = Extract<BlockLifecycleEvent, { type: K }>['payload'];

/* --- Runtime-Checked Narrowing & Zero-Cost Branded-ID Helpers --- */

export function must<T>(val: T | null | undefined, label = 'Expected non-null value'): T {
  if (val === null || val === undefined) throw new Error(label);
  return val;
}

export function at<T>(arr: readonly T[] | null | undefined, idx: number, label = `Expected item at index ${idx}`): T {
  if (!arr || idx < 0 || idx >= arr.length) throw new Error(label);
  const item = arr[idx];
  if (item === undefined) throw new Error(label);
  return item;
}

export function asInscribed(b: Block | null | undefined): InscribedFocusBlock {
  if (!b || b.kind !== 'focus' || b.state !== 'inscribed') {
    throw new Error(`Expected inscribed focus block, got ${b ? `${b.kind}:${b.state}` : 'null'}`);
  }
  return b;
}

export function asAnchored(b: Block | null | undefined): AnchoredFocusBlock {
  if (!b || b.kind !== 'focus' || b.state !== 'anchored') {
    throw new Error(`Expected anchored focus block, got ${b ? `${b.kind}:${b.state}` : 'null'}`);
  }
  return b;
}

export function asBead(b: Block | null | undefined): BeadFocusBlock {
  if (!b || b.kind !== 'focus' || b.state !== 'bead') {
    throw new Error(`Expected bead focus block, got ${b ? `${b.kind}:${b.state}` : 'null'}`);
  }
  return b;
}

export function asGoal(g: GoalRecord | null | undefined): GoalItem {
  if (!g || g.kind !== 'goal') throw new Error(`Expected goal item, got ${g?.kind ?? 'null'}`);
  return g;
}

export function asTrack(g: GoalRecord | null | undefined): TrackItem {
  if (!g || g.kind !== 'track') throw new Error(`Expected track item, got ${g?.kind ?? 'null'}`);
  return g;
}

export function asIntervalEvt(e: CalendarEvent | null | undefined): IntervalCalendarEvent {
  if (!e || e.timeMode !== 'interval') throw new Error(`Expected interval event, got ${e?.timeMode ?? 'null'}`);
  return e;
}

export function asPointEvt(e: CalendarEvent | null | undefined): PointCalendarEvent {
  if (!e || e.timeMode !== 'point') throw new Error(`Expected point event, got ${e?.timeMode ?? 'null'}`);
  return e;
}

const brand = <T extends BrandedId>(raw: string): T => raw as T;
export const iso = (raw: string): IsoDateKey => brand<IsoDateKey>(raw);
export const goalId = (raw: string): GoalId => brand<GoalId>(raw);
export const domId = (raw: string): DomainId => brand<DomainId>(raw);
export const blkId = (raw: string): BlockId => brand<BlockId>(raw);
export const evtId = (raw: string): EventId => brand<EventId>(raw);
export const phsId = (raw: string): PhaseId => brand<PhaseId>(raw);
export const cycId = (raw: string): CycleId => brand<CycleId>(raw);
export const seaId = (raw: string): SeasonId => brand<SeasonId>(raw);
export const ruleId = (raw: string): RuleId => brand<RuleId>(raw);
export const restId = (raw: string): RestActivityId => brand<RestActivityId>(raw);
export const noteKey = (raw: string): NoteKey => raw as NoteKey;
export const unsafeDomId = (raw: string): DomId => raw as DomId;
export const unsafeEagerDomId = (raw: string): EagerDomId => raw as EagerDomId;
export const unsafeInputId = (raw: string): EagerDomInputId => raw as EagerDomInputId;
export const unsafeButtonId = (raw: string): EagerDomButtonId => raw as EagerDomButtonId;
export const unsafeSelectId = (raw: string): EagerDomSelectId => raw as EagerDomSelectId;
export const unsafeNotesTextAreaId = (raw: string): ModalDomTextAreaId<'notes-drawer'> => raw as ModalDomTextAreaId<'notes-drawer'>;

/** Runtime-checked Navigation API / History state snapshot narrowers for event suites. */
export function asNavSnapshot(val: unknown, label = 'Expected NavSnapshot'): NavSnapshot {
  if (!val || typeof val !== 'object' || typeof Reflect.get(val, 'view') !== 'string') {
    throw new Error(label);
  }
  return val as NavSnapshot;
}

export const navState = (ctx: SandboxContext): NavSnapshot =>
  asNavSnapshot(must(ctx.navigation, 'Expected ctx.navigation').currentEntry.getState());

export const historyState = (ctx: SandboxContext): NavSnapshot =>
  asNavSnapshot(ctx.history.state);

/** Explicit test-boundary helper for mock DOM/Event objects and intentional negative-input tests. */
export const asRaw = <T>(val: unknown): T => val as T;
