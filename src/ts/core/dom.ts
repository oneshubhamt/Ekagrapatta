/* =========================================================================
 * 2B. SAFE DOM & SVG BUILDERS, FOCUS HELPERS & CLIPBOARD/DOWNLOAD UTILITIES
 * ========================================================================= */
import { isValidIsoDate, parseEntityId } from './utils';
import type {
  BrandedId,
  BtnProps,
  DomChild,
  DomDatasetKey,
  DomElement,
  DomElementMap,
  DomId,
  EagerDomButtonId,
  EagerDomHtmlId,
  EagerDomId,
  EagerDomInputId,
  EagerDomSelectId,
  ElProps,
  IsoDateKey,
  LazyModalId,
  ModalDomAccessor,
  ModalDomButtonId,
  ModalDomHtmlId,
  ModalDomId,
  ModalDomInputId,
  ModalDomSelectId,
  ModalDomTextAreaId,
  ModalEventBinder,
  ScopedListenFn
} from '../types/index';

type EntityBrandedId = Exclude<BrandedId, IsoDateKey>;
type BivariantEventHandler = { handle(ev: Event): void }['handle'];

export function byIdOrNull<K extends DomId>(id: K): DomElementMap[K] | null {
  return document.getElementById(id) as DomElementMap[K] | null;
}
export function byIdOrNullAs<T extends Element>(
  id: DomId,
  ctor: abstract new () => T
): T | null {
  const node = document.getElementById(id);
  return node instanceof ctor ? node : null;
}
function requireDom<K extends DomId>(id: K, modalId?: LazyModalId): DomElementMap[K] {
  const node = byIdOrNull(id);
  if (!node) {
    throw new Error(modalId
      ? `Missing lazy DOM element: #${id} (modal #${modalId} not mounted)`
      : `Missing required DOM element: #${id}`);
  }
  return node;
}
function requireDomAs<T extends HTMLElement>(
  id: DomId,
  ctor: abstract new () => T,
  expectedTag: string,
  modalId?: LazyModalId
): T {
  const node = requireDom(id, modalId);
  if (!(node instanceof ctor)) {
    throw new TypeError(`DOM element #${id} expected <${expectedTag}>, got <${node.tagName.toLowerCase()}>`);
  }
  return node;
}
export function byId<K extends EagerDomId>(id: K): DomElementMap[K] {
  return requireDom(id);
}
export const byInput = (id: EagerDomInputId): HTMLInputElement => requireDomAs(id, HTMLInputElement, 'input');
export const bySelect = (id: EagerDomSelectId): HTMLSelectElement => requireDomAs(id, HTMLSelectElement, 'select');
export const byButton = (id: EagerDomButtonId): HTMLButtonElement => requireDomAs(id, HTMLButtonElement, 'button');

export function modalDom<M extends LazyModalId>(modalId: M): ModalDomAccessor<M> {
  return {
    byId: <K extends ModalDomId<M>>(id: K): DomElementMap[K] => requireDom(id, modalId),
    byInput: (id: ModalDomInputId<M>): HTMLInputElement => requireDomAs(id, HTMLInputElement, 'input', modalId),
    bySelect: (id: ModalDomSelectId<M>): HTMLSelectElement => requireDomAs(id, HTMLSelectElement, 'select', modalId),
    byTextArea: (id: ModalDomTextAreaId<M>): HTMLTextAreaElement => requireDomAs(id, HTMLTextAreaElement, 'textarea', modalId),
    byButton: (id: ModalDomButtonId<M>): HTMLButtonElement => requireDomAs(id, HTMLButtonElement, 'button', modalId),
    setActiveTab: (id: ModalDomHtmlId<M>, active: boolean, ariaAttr = 'aria-selected'): void => {
      setActiveTab(requireDomAs(id, HTMLElement, 'element', modalId), active, ariaAttr);
    }
  };
}

export const onClick = (id: EagerDomHtmlId, fn: (ev: MouseEvent) => void, signal?: AbortSignal): void => {
  const node: HTMLElement = byId(id);
  node.addEventListener('click', fn, signal ? { signal } : undefined);
};
export const onInput = (id: EagerDomInputId, fn: (node: HTMLInputElement, ev: Event) => void, signal?: AbortSignal): void => {
  const node = byInput(id);
  node.addEventListener('input', (ev) => fn(node, ev), signal ? { signal } : undefined);
};
export const onChange = (id: EagerDomInputId, fn: (node: HTMLInputElement, ev: Event) => void, signal?: AbortSignal): void => {
  const node = byInput(id);
  node.addEventListener('change', (ev) => fn(node, ev), signal ? { signal } : undefined);
};
export const onSelectChange = (id: EagerDomSelectId, fn: (node: HTMLSelectElement, ev: Event) => void, signal?: AbortSignal): void => {
  const node = bySelect(id);
  node.addEventListener('change', (ev) => fn(node, ev), signal ? { signal } : undefined);
};

export function createModalBinder<M extends LazyModalId>(
  modalId: M,
  getSignal: () => AbortSignal | undefined
): ModalEventBinder<M> {
  const dom = modalDom(modalId);
  const sigOpts = (): AddEventListenerOptions | undefined => {
    const signal = getSignal();
    return signal ? { signal } : undefined;
  };
  return {
    ...dom,
    onClick: (id, fn) => {
      requireDomAs(id, HTMLElement, 'element', modalId).addEventListener('click', fn, sigOpts());
    },
    onInput: (id, fn) => {
      const node = dom.byInput(id);
      node.addEventListener('input', (ev) => fn(node, ev), sigOpts());
    },
    onTextAreaInput: (id, fn) => {
      const node = dom.byTextArea(id);
      node.addEventListener('input', (ev) => fn(node, ev), sigOpts());
    },
    onChange: (id, fn) => {
      const node = dom.byInput(id);
      node.addEventListener('change', (ev) => fn(node, ev), sigOpts());
    },
    onSelectChange: (id, fn) => {
      const node = dom.bySelect(id);
      node.addEventListener('change', (ev) => fn(node, ev), sigOpts());
    }
  };
}

export function createScopedListener(getSignal: () => AbortSignal | undefined): ScopedListenFn {
  function listen<K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    fn: (ev: WindowEventMap[K]) => void,
    extra?: AddEventListenerOptions
  ): void;
  function listen<K extends keyof DocumentEventMap>(
    target: Document,
    type: K,
    fn: (ev: DocumentEventMap[K]) => void,
    extra?: AddEventListenerOptions
  ): void;
  function listen<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    fn: (ev: HTMLElementEventMap[K]) => void,
    extra?: AddEventListenerOptions
  ): void;
  function listen(
    target: EventTarget,
    type: string,
    fn: (ev: Event) => void,
    extra?: AddEventListenerOptions
  ): void;
  function listen(
    target: EventTarget,
    type: string,
    fn: BivariantEventHandler,
    extra?: AddEventListenerOptions
  ): void {
    const signal = getSignal();
    const opts = signal ? (extra ? { ...extra, signal } : { signal }) : extra;
    target.addEventListener(type, fn, opts);
  }
  return listen;
}

function asDomElement(node: Element | null | undefined): DomElement | null {
  return (node instanceof HTMLElement || node instanceof SVGElement) ? node : null;
}

export const eventEl = (ev: Event | null | undefined): Element | null =>
  ev?.target instanceof Element ? ev.target : null;
export const closestEl = (
  target: Element | null | undefined,
  selector: string
): DomElement | null => asDomElement(target?.closest(selector));
export function closestElAs<T extends Element>(
  target: Element | null | undefined,
  selector: string,
  ctor: abstract new () => T
): T | null {
  const node = target?.closest(selector);
  return node instanceof ctor ? node : null;
}
export const closestFromEvent = (
  ev: Event | null | undefined,
  selector: string
): DomElement | null => closestEl(eventEl(ev), selector);
export function closestFromEventAs<T extends Element>(
  ev: Event | null | undefined,
  selector: string,
  ctor: abstract new () => T
): T | null {
  return closestElAs(eventEl(ev), selector, ctor);
}

export function getData(
  elRef: DomElement | null | undefined,
  key: DomDatasetKey
): string | undefined {
  return elRef?.dataset?.[key];
}

export function setData(
  elRef: DomElement | null | undefined,
  key: DomDatasetKey,
  value: string | number
): void {
  if (elRef?.dataset) elRef.dataset[key] = String(value);
}

export function delData(
  elRef: DomElement | null | undefined,
  key: DomDatasetKey
): void {
  if (elRef?.dataset) delete elRef.dataset[key];
}

export function dataId<T extends EntityBrandedId>(
  elRef: DomElement | null | undefined,
  key: DomDatasetKey
): T | null {
  return parseEntityId<T>(getData(elRef, key));
}

export function attrId<T extends EntityBrandedId>(
  elRef: Element | null | undefined,
  attr: string
): T | null {
  return parseEntityId<T>(elRef?.getAttribute(attr));
}

export function dataDateKey(
  elRef: DomElement | null | undefined,
  key: DomDatasetKey
): IsoDateKey | null {
  const val = getData(elRef, key);
  return isValidIsoDate(val) ? val : null;
}

export function attrDateKey(
  elRef: Element | null | undefined,
  attr: string
): IsoDateKey | null {
  const val = elRef?.getAttribute(attr);
  return isValidIsoDate(val) ? val : null;
}

export function shouldDeferDomRefresh(containerEl: Node | null | undefined, inputsOnly = false): boolean {
  const active = document.activeElement;
  if (!containerEl || !active || !containerEl.contains?.(active)) return false;
  const tag = active.tagName || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (active instanceof HTMLElement && active.isContentEditable)) {
    return true;
  }
  if (inputsOnly) return false;
  try {
    return typeof active.matches === 'function' && active.matches(':focus-visible');
  } catch (_err) {
    return false;
  }
}

export function getVisibleFocusables(root: ParentNode | null | undefined): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex="0"]'))
    .filter((n) => !('disabled' in n && Boolean(n.disabled)) && !n.hidden && n.offsetParent !== null);
}

export function setActiveTab(
  elOrId: HTMLElement | EagerDomId | null | undefined,
  active: boolean,
  ariaAttr = 'aria-selected'
): void {
  const node = typeof elOrId === 'string' ? byIdOrNull(elOrId) : elOrId;
  if (!node) return;
  node.classList.toggle('is-active', active);
  node.setAttribute(ariaAttr, String(active));
  if (ariaAttr === 'aria-selected') node.setAttribute('tabindex', active ? '0' : '-1');
}

export function setRovingFocus(
  items: ArrayLike<DomElement> | null | undefined,
  targetIdx: number,
  focusTarget = true
): DomElement | null {
  if (!items || items.length === 0) return null;
  const clamped = Math.max(0, Math.min(items.length - 1, targetIdx));
  for (let i = 0; i < items.length; i += 1) {
    const node = items[i];
    if (node) node.setAttribute('tabindex', i === clamped ? '0' : '-1');
  }
  const target = items[clamped];
  if (!target) return null;
  if (focusTarget) target.focus();
  return target;
}

export function downloadFile(filename: string, content: BlobPart, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = el('a', { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: ElProps | null,
  ...children: DomChild[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'className') node.className = String(v);
      else if (k === 'dataset' && typeof v === 'object') {
        for (const [dk, dv] of Object.entries(v)) {
          if (typeof dv === 'string' || typeof dv === 'number') node.dataset[dk] = String(dv);
        }
      }
      else if (k === 'id') node.id = String(v);
      else if (k === 'title') node.title = String(v);
      else if (k === 'hidden') node.hidden = Boolean(v);
      else if (k === 'tabIndex') node.tabIndex = Number(v);
      else if (k === 'type') {
        const tv = String(v);
        if (node instanceof HTMLInputElement) node.type = tv;
        else if (node instanceof HTMLButtonElement && (tv === 'button' || tv === 'submit' || tv === 'reset')) node.type = tv;
        else node.setAttribute(k, tv);
      }
      else if (k === 'value') {
        const sv = String(v);
        if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement || node instanceof HTMLOptionElement) {
          node.value = sv;
        } else {
          node.setAttribute(k, sv);
        }
      }
      else if (k === 'disabled') {
        const bv = Boolean(v);
        if (node instanceof HTMLButtonElement || node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement || node instanceof HTMLOptionElement || node instanceof HTMLOptGroupElement) {
          node.disabled = bv;
        } else if (bv) {
          node.setAttribute(k, '');
        }
      }
      else if (k === 'checked') {
        const bv = Boolean(v);
        if (node instanceof HTMLInputElement) node.checked = bv;
        else if (bv) node.setAttribute(k, '');
      }
      else if (k === 'readOnly') {
        const bv = Boolean(v);
        if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) node.readOnly = bv;
        else if (bv) node.setAttribute(k, '');
      }
      else if (k === 'maxLength') {
        const nv = Number(v);
        if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) node.maxLength = nv;
        else node.setAttribute(k, String(nv));
      }
      else if (k === 'placeholder') {
        const sv = String(v);
        if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) node.placeholder = sv;
        else node.setAttribute(k, sv);
      }
      else if (k === 'href') {
        const sv = String(v);
        if (node instanceof HTMLAnchorElement) node.href = sv;
        else node.setAttribute(k, sv);
      }
      else if (k === 'download') {
        const sv = String(v);
        if (node instanceof HTMLAnchorElement) node.download = sv;
        else node.setAttribute(k, sv);
      }
      else node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

export function btnEl(
  className: string,
  label: DomChild,
  props?: BtnProps
): HTMLButtonElement {
  return el('button', props ? { ...props, type: 'button', className } : { type: 'button', className }, label);
}

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number | boolean | null | undefined> | null,
  ...children: DomChild[]
): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined && v !== false) node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_err) { /* fall back to textarea copy */ }
  }
  const ta = el('textarea', { value: text, readOnly: true, 'aria-hidden': 'true', className: 'sr-copy-buf' });
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (_err) { ok = false; }
  ta.remove();
  return ok;
}

export function buildRatingPills(
  selected: number | null | undefined,
  datasetKey: DomDatasetKey,
  extraDataset: Partial<Record<DomDatasetKey, string>> = {},
  disabled = false
): HTMLButtonElement[] {
  return [1, 2, 3, 4, 5].map((n) => {
    const isSel = selected === n;
    const ds: Partial<Record<DomDatasetKey, string>> = { ...extraDataset };
    ds[datasetKey] = String(n);
    return el('button', {
      type: 'button',
      className: 'rating-pill' + (isSel ? ' is-active' : ''),
      disabled: Boolean(disabled),
      dataset: ds,
      'aria-pressed': String(isSel),
      title: isSel ? `Rated ${n}/5 (tap to clear)` : `Rate focus quality ${n} of 5`
    }, String(n));
  });
}
