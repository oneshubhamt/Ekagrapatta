/* =========================================================================
 * 2A. PURE UTILITIES, SAFE DOM/SVG BUILDERS & STORAGE WRAPPERS
 * ========================================================================= */
const byId = (id) => document.getElementById(id);
const onClick = (id, fn) => byId(id).addEventListener('click', fn);
function getVisibleFocusables(root) {
  if (!root) return [];
  return Array.from(root.querySelectorAll('button, input, textarea, select'))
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
const lsGet = (k) => { try { return localStorage.getItem(k); } catch (_err) { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); return true; } catch (_err) { return false; } };
const lsDel = (k) => { try { localStorage.removeItem(k); } catch (_err) { /* ignore */ } };

function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'className') node.className = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k in node && !k.includes('-')) node[k] = v;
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

function formatDurationCompact(totalMin) {
  const mins = Math.max(0, Math.round(Number(totalMin) || 0));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function parseSessionHour(session) {
  if (session && Number.isFinite(session.ts) && session.ts > 0) {
    const h = new Date(session.ts).getHours();
    if (h >= 0 && h <= 23) return h;
  }
  const m = /^(\d{1,2}):(\d{2})/.exec(String(session?.time || ''));
  if (m) {
    const h = Number(m[1]);
    if (h >= 0 && h <= 23) return h;
  }
  return null;
}

function dateKeyOffset(baseIso, deltaDays) {
  const base = parseIsoDate(baseIso) || new Date();
  return localDateKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays));
}

function daysBetweenIso(fromIso, toIso) {
  const a = parseIsoDate(fromIso);
  const b = parseIsoDate(toIso);
  if (!a || !b) return null;
  return Math.round((b - a) / 86400000);
}

function makeId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function clampInt(val, min, max, fallback) {
  if (val === null || val === undefined || typeof val === 'boolean') return fallback;
  if (typeof val === 'string' && val.trim() === '') return fallback;
  const n = Math.round(Number(val));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

const isValidRating = (r) => typeof r === 'number' && Number.isInteger(r) && r >= 1 && r <= 5;

function localDateKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function parseIsoDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(0);
  dt.setFullYear(y, mo - 1, d);
  dt.setHours(0, 0, 0, 0);
  return (dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d) ? dt : null;
}

const daysUntil = (iso) => daysBetweenIso(localDateKey(), iso);

function formatDateNice(iso, withWeekday) {
  const dt = parseIsoDate(iso);
  return dt
    ? dt.toLocaleDateString(undefined, withWeekday
        ? { weekday: 'short', month: 'short', day: 'numeric' }
        : { month: 'short', day: 'numeric', year: 'numeric' })
    : iso;
}

function formatClock(totalSec) {
  const safe = Math.max(0, Math.ceil(totalSec));
  const h = Math.floor(safe / 3600);
  const m = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
}

function formatSignedClock(remainingSec) {
  if (remainingSec > 0) return formatClock(remainingSec);
  return `+${formatClock(Math.floor(Math.abs(remainingSec)))}`;
}

function formatTimeFromTs(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const formatTimeNow = () => formatTimeFromTs(Date.now());

function formatBackupFreshness(ts, nowDateKey = localDateKey()) {
  if (!Number.isFinite(ts) || ts <= 0) return 'Last JSON backup: Not yet backed up';
  const iso = localDateKey(new Date(ts));
  const diff = daysBetweenIso(iso, nowDateKey);
  if (diff === 0) return 'Last JSON backup: Today';
  if (diff === 1) return 'Last JSON backup: Yesterday';
  if (diff !== null && diff > 1) return `Last JSON backup: ${diff} days ago (${formatDateNice(iso, false)})`;
  return `Last JSON backup: ${formatDateNice(iso, false)}`;
}

function slugifyName(str) {
  return String(str || 'note').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'note';
}

function formatCsvCell(value) {
  let str = String(value == null ? '' : value);
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  return `"${str.replace(/"/g, '""')}"`;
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
