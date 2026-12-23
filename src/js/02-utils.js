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

function formatFloorValue(val, unit = 'blocks') {
  const n = Math.max(0, Math.round(Number(val) || 0));
  return unit === 'minutes' ? formatDurationCompact(n) : String(n);
}

function formatFloorTargetLabel(val, unit = 'blocks') {
  const n = Math.max(0, Math.round(Number(val) || 0));
  if (unit === 'minutes') return formatDurationCompact(n);
  return `${n} ${n === 1 ? 'block' : 'blocks'}`;
}

function formatFloorRatio(done, floor, unit = 'blocks') {
  return `${formatFloorValue(done, unit)}/${formatFloorValue(floor, unit)}`;
}

function formatFloorOffset(offset, unit = 'blocks') {
  const n = Math.round(Number(offset) || 0);
  const sign = n > 0 ? '+' : (n < 0 ? '−' : '');
  const mag = Math.abs(n);
  return unit === 'minutes' ? `${sign}${formatDurationCompact(mag)}` : `${sign}${mag}`;
}

function convertFloorValue(val, fromUnit, toUnit, focusMin = 25, minPos = 0) {
  const n = Math.max(0, Number(val) || 0);
  if (fromUnit === toUnit) return Math.round(n);
  const fMin = Math.max(5, Math.round(Number(focusMin) || 25));
  const mustBePositive = n > 0 || minPos > 0;
  if (toUnit === 'minutes') {
    if (!mustBePositive) return 0;
    const raw = Math.round((n * fMin) / 15) * 15;
    return Math.min(720, Math.max(15, raw));
  }
  if (!mustBePositive) return 0;
  return Math.min(16, Math.max(1, Math.round(n / fMin)));
}

function parseBlockHour(block) {
  if (!block || typeof block !== 'object') return null;
  const ts = (Number.isFinite(block.startAt) && block.startAt > 0)
    ? block.startAt
    : ((Number.isFinite(block.endAt) && block.endAt > 0) ? block.endAt : 0);
  if (ts > 0) {
    const h = new Date(ts).getHours();
    if (h >= 0 && h <= 23) return h;
  }
  if (Number.isInteger(block.plannedStartMin) && block.plannedStartMin >= 0 && block.plannedStartMin <= 1439) {
    return Math.floor(block.plannedStartMin / 60);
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

function getLogicalDateKey(d = new Date(), cutoffMin = 0) {
  const dt = d instanceof Date ? d : new Date(d);
  const cut = clampInt(cutoffMin, 0, MAX_DAY_CUTOFF_MIN, 0);
  if (cut <= 0) return localDateKey(dt);
  const mins = dt.getHours() * 60 + dt.getMinutes();
  if (mins < cut) {
    return localDateKey(new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - 1));
  }
  return localDateKey(dt);
}

function toLogicalDayMin(civilMin, cutoffMin = 0) {
  const clean = clampInt(civilMin, 0, 1439, 0);
  const cut = clampInt(cutoffMin, 0, MAX_DAY_CUTOFF_MIN, 0);
  return (cut > 0 && clean < cut) ? (clean + 1440) : clean;
}

function fromLogicalDayMin(logicalMin) {
  const n = Math.round(Number(logicalMin));
  if (!Number.isFinite(n)) return 0;
  return ((n % 1440) + 1440) % 1440;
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

const daysUntil = (iso, fromIso = localDateKey()) => daysBetweenIso(fromIso, iso);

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

function formatMinAsClock(totalMin) {
  const safe = clampInt(totalMin, 0, 1440, 0);
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatLogicalClock(totalMin, withNextDay = false) {
  const safe = clampInt(totalMin, 0, MAX_DAY_END_MIN, 0);
  if (safe < 1440) return formatMinAsClock(safe);
  if (safe === 1440 && !withNextDay) return '24:00';
  return `${formatMinAsClock(safe % 1440)}${withNextDay ? ' (+1)' : ''}`;
}

function formatDayWindowSpan(startMin, endMin) {
  const s = clampInt(startMin, 0, 1439, DEFAULT_DAY_WINDOW.dayStartMin);
  const e = clampInt(endMin, s + 60, MAX_DAY_END_MIN, DEFAULT_DAY_WINDOW.dayEndMin);
  return `${formatMinAsClock(s)}–${formatLogicalClock(e, e > 1440)}`;
}

function parseClockToMin(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function timestampToLocalDayMin(ts, dateKey, cutoffMin = 0) {
  if (!Number.isFinite(ts) || ts <= 0 || !parseIsoDate(dateKey)) return null;
  const dt = new Date(ts);
  const tsKey = localDateKey(dt);
  const cut = clampInt(cutoffMin, 0, MAX_DAY_CUTOFF_MIN, 0);
  const civilMin = dt.getHours() * 60 + dt.getMinutes() + dt.getSeconds() / 60;
  if (tsKey < dateKey) return 0;
  if (tsKey === dateKey) return civilMin;
  if (cut > 0 && tsKey === dateKeyOffset(dateKey, 1)) {
    return 1440 + Math.min(cut, civilMin);
  }
  return 1440 + cut;
}

function formatBackupFreshness(ts, nowDateKey = localDateKey(), cutoffMin = 0) {
  if (!Number.isFinite(ts) || ts <= 0) return 'Last JSON backup: Not yet backed up';
  const iso = getLogicalDateKey(new Date(ts), cutoffMin);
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
