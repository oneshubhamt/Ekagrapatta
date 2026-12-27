/* =========================================================================
 * 2B. SAFE DOM & SVG BUILDERS, FOCUS HELPERS & CLIPBOARD/DOWNLOAD UTILITIES
 * ========================================================================= */
import { brandId, isValidIsoDate } from './02a-utils-pure';
import type { BrandedId, DomChild, ElProps, IsoDateKey } from './types/index';

type EntityBrandedId = Exclude<BrandedId, IsoDateKey>;

export const byIdOrNull = <T extends HTMLElement = HTMLElement>(id: string): T | null =>
  document.getElementById(id) as T | null;
export const byId = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const node = byIdOrNull<T>(id);
  if (!node) throw new Error(`Missing required DOM element: #${id}`);
  return node;
};
function byIdAs<T extends HTMLElement>(
  id: string,
  ctor: abstract new () => T,
  expectedTag: string
): T {
  const node = byId(id);
  if (!(node instanceof ctor)) {
    throw new TypeError(`DOM element #${id} expected <${expectedTag}>, got <${node.tagName.toLowerCase()}>`);
  }
  return node;
}
export const byInput = (id: string): HTMLInputElement => byIdAs(id, HTMLInputElement, 'input');
export const bySelect = (id: string): HTMLSelectElement => byIdAs(id, HTMLSelectElement, 'select');
export const byTextArea = (id: string): HTMLTextAreaElement => byIdAs(id, HTMLTextAreaElement, 'textarea');
export const byButton = (id: string): HTMLButtonElement => byIdAs(id, HTMLButtonElement, 'button');

export const onClick = (id: string, fn: (ev: MouseEvent) => void): void => {
  byId(id).addEventListener('click', fn);
};
export const onInput = (id: string, fn: (node: HTMLInputElement, ev: Event) => void): void => {
  const node = byInput(id);
  node.addEventListener('input', (ev) => fn(node, ev));
};
export const onTextAreaInput = (id: string, fn: (node: HTMLTextAreaElement, ev: Event) => void): void => {
  const node = byTextArea(id);
  node.addEventListener('input', (ev) => fn(node, ev));
};
export const onChange = (id: string, fn: (node: HTMLInputElement, ev: Event) => void): void => {
  const node = byInput(id);
  node.addEventListener('change', (ev) => fn(node, ev));
};
export const onSelectChange = (id: string, fn: (node: HTMLSelectElement, ev: Event) => void): void => {
  const node = bySelect(id);
  node.addEventListener('change', (ev) => fn(node, ev));
};

export const eventEl = (ev: Event | null | undefined): Element | null =>
  ev?.target instanceof Element ? ev.target : null;
export const closestEl = <T extends Element = HTMLElement>(
  target: Element | null | undefined,
  selector: string
): T | null => (target?.closest(selector) as T | null) || null;
export const closestFromEvent = <T extends Element = HTMLElement>(
  ev: Event | null | undefined,
  selector: string
): T | null => closestEl<T>(eventEl(ev), selector);

export function dataId<T extends EntityBrandedId>(
  elRef: HTMLElement | null | undefined,
  key: string
): T | null {
  const val = elRef?.dataset?.[key];
  return val ? brandId<T>(val) : null;
}

export function attrId<T extends EntityBrandedId>(
  elRef: Element | null | undefined,
  attr: string
): T | null {
  const val = elRef?.getAttribute(attr);
  return val ? brandId<T>(val) : null;
}

export function dataDateKey(
  elRef: HTMLElement | null | undefined,
  key: string
): IsoDateKey | null {
  const val = elRef?.dataset?.[key];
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
  elOrId: HTMLElement | string | null | undefined,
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
  items: ArrayLike<HTMLElement> | null | undefined,
  targetIdx: number,
  focusTarget = true
): HTMLElement | null {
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

interface MutableElProps {
  type?: string;
  value?: string;
  disabled?: boolean;
  checked?: boolean;
  readOnly?: boolean;
  maxLength?: number;
  placeholder?: string;
  href?: string;
  download?: string;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: ElProps | null,
  ...children: DomChild[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props) {
    const mutable = node as unknown as MutableElProps;
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'className') node.className = String(v);
      else if (k === 'dataset' && typeof v === 'object') Object.assign(node.dataset, v);
      else if (k === 'id') node.id = String(v);
      else if (k === 'title') node.title = String(v);
      else if (k === 'hidden') node.hidden = Boolean(v);
      else if (k === 'tabIndex') node.tabIndex = Number(v);
      else if (k === 'type' && 'type' in node) mutable.type = String(v);
      else if (k === 'value' && 'value' in node) mutable.value = String(v);
      else if (k === 'disabled' && 'disabled' in node) mutable.disabled = Boolean(v);
      else if (k === 'checked' && 'checked' in node) mutable.checked = Boolean(v);
      else if (k === 'readOnly' && 'readOnly' in node) mutable.readOnly = Boolean(v);
      else if (k === 'maxLength' && 'maxLength' in node) mutable.maxLength = Number(v);
      else if (k === 'placeholder' && 'placeholder' in node) mutable.placeholder = String(v);
      else if (k === 'href' && 'href' in node) mutable.href = String(v);
      else if (k === 'download' && 'download' in node) mutable.download = String(v);
      else node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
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
  datasetKey: string,
  extraDataset: Record<string, string> = {},
  disabled = false
): HTMLButtonElement[] {
  return [1, 2, 3, 4, 5].map((n) => {
    const isSel = selected === n;
    return el('button', {
      type: 'button',
      className: 'rating-pill' + (isSel ? ' is-active' : ''),
      disabled: Boolean(disabled),
      dataset: { [datasetKey]: String(n), ...extraDataset },
      'aria-pressed': String(isSel),
      title: isSel ? `Rated ${n}/5 (tap to clear)` : `Rate focus quality ${n} of 5`
    }, String(n));
  });
}
