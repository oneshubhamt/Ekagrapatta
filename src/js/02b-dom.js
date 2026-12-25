/* =========================================================================
 * 2B. SAFE DOM & SVG BUILDERS, FOCUS HELPERS & CLIPBOARD/DOWNLOAD UTILITIES
 * ========================================================================= */
const byId = (id) => document.getElementById(id);
const onClick = (id, fn) => byId(id).addEventListener('click', fn);
const onInput = (id, fn) => { const node = byId(id); node.addEventListener('input', (ev) => fn(node, ev)); };
const onChange = (id, fn) => { const node = byId(id); node.addEventListener('change', (ev) => fn(node, ev)); };
const eventEl = (ev) => (ev?.target instanceof Element ? ev.target : null);
const closestFromEvent = (ev, selector) => eventEl(ev)?.closest(selector) || null;
function shouldDeferDomRefresh(containerEl, inputsOnly = false) {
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
function getVisibleFocusables(root) {
  if (!root) return [];
  return Array.from(root.querySelectorAll('button, input, textarea, select, a[href], [tabindex="0"]'))
    .filter((n) => !n.disabled && !n.hidden && n.offsetParent !== null);
}
function setActiveTab(elOrId, active, ariaAttr = 'aria-selected') {
  const node = typeof elOrId === 'string' ? byId(elOrId) : elOrId;
  if (!node) return;
  node.classList.toggle('is-active', active);
  node.setAttribute(ariaAttr, String(active));
  if (ariaAttr === 'aria-selected') node.setAttribute('tabindex', active ? '0' : '-1');
}
function setRovingFocus(items, targetIdx, focusTarget = true) {
  if (!items || items.length === 0) return null;
  const clamped = Math.max(0, Math.min(items.length - 1, targetIdx));
  items.forEach((n, i) => n.setAttribute('tabindex', i === clamped ? '0' : '-1'));
  if (focusTarget) items[clamped].focus();
  return items[clamped];
}
function downloadFile(filename, content, mime) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = el('a', { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'className') node.className = String(v);
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k === 'id') node.id = String(v);
      else if (k === 'title') node.title = String(v);
      else if (k === 'hidden') node.hidden = Boolean(v);
      else if (k === 'tabIndex') node.tabIndex = Number(v);
      else if (k === 'type' && 'type' in node) node.type = String(v);
      else if (k === 'value' && 'value' in node) node.value = String(v);
      else if (k === 'disabled' && 'disabled' in node) node.disabled = Boolean(v);
      else if (k === 'checked' && 'checked' in node) node.checked = Boolean(v);
      else if (k === 'readOnly' && 'readOnly' in node) node.readOnly = Boolean(v);
      else if (k === 'maxLength' && 'maxLength' in node) node.maxLength = Number(v);
      else if (k === 'placeholder' && 'placeholder' in node) node.placeholder = String(v);
      else if (k === 'href' && 'href' in node) node.href = String(v);
      else if (k === 'download' && 'download' in node) node.download = String(v);
      else node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

function svgEl(tag, attrs, ...children) {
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

async function copyTextToClipboard(text) {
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

function buildRatingPills(selected, datasetKey, extraDataset = {}, disabled = false) {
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
