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

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
}

function daysInCivilMonth(year, month1To12) {
  const m = clampInt(month1To12, 1, 12, 1);
  if (m === 2) return isLeapYear(year) ? 29 : 28;
  return (m === 4 || m === 6 || m === 9 || m === 11) ? 30 : 31;
}

function formatIsoParts(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseIsoParts(iso) {
  if (typeof iso !== 'string' || iso.length !== 10 || iso.charCodeAt(4) !== 45 || iso.charCodeAt(7) !== 45) return null;
  let y = 0;
  let m = 0;
  let d = 0;
  for (let i = 0; i < 10; i += 1) {
    if (i === 4 || i === 7) continue;
    const c = iso.charCodeAt(i) - 48;
    if (c < 0 || c > 9) return null;
    if (i < 4) y = y * 10 + c;
    else if (i < 7) m = m * 10 + c;
    else d = d * 10 + c;
  }
  if (m < 1 || m > 12 || d < 1 || d > daysInCivilMonth(y, m)) return null;
  return { year: y, month: m, day: d };
}

function isValidIsoDate(iso) {
  return parseIsoParts(iso) !== null;
}

function civilToDayNum(y, m, d) {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor((yy >= 0 ? yy : yy - 399) / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function dayNumToIso(z) {
  const zz = z + 719468;
  const era = Math.floor((zz >= 0 ? zz : zz - 146096) / 146097);
  const doe = zz - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  return formatIsoParts(y, m, d);
}

function civilDayNumber(iso) {
  const p = parseIsoParts(iso);
  return p ? civilToDayNum(p.year, p.month, p.day) : null;
}

function getCivilWeekday(iso) {
  const dn = civilDayNumber(iso);
  return dn === null ? 0 : (((dn + 4) % 7) + 7) % 7;
}

function getMondayDayNum(dn) {
  const jsDow = (((dn + 4) % 7) + 7) % 7;
  return dn - ((jsDow + 6) % 7);
}

function dateKeyOffset(baseIso, deltaDays) {
  const delta = Math.trunc(Number(deltaDays) || 0);
  const dn = civilDayNumber(baseIso);
  if (dn !== null) return dayNumToIso(dn + delta);
  const now = new Date();
  return localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + delta));
}

function daysBetweenIso(fromIso, toIso) {
  const a = civilDayNumber(fromIso);
  const b = civilDayNumber(toIso);
  return (a !== null && b !== null) ? (b - a) : null;
}

function makeId(prefix) {
  let rand = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i += 1) rand += bytes[i].toString(16).padStart(2, '0');
  } else {
    rand = (Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)).slice(0, 12).padEnd(12, '0');
  }
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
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
  const p = parseIsoParts(iso);
  if (!p) return null;
  const dt = new Date(0);
  dt.setFullYear(p.year, p.month - 1, p.day);
  dt.setHours(0, 0, 0, 0);
  return dt;
}

const daysUntil = (iso, fromIso = localDateKey()) => daysBetweenIso(fromIso, iso);

const dateFmtCache = new Map();
function formatDateLocale(dt, cacheKey, options) {
  if (!dt) return '';
  if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
    let fmt = dateFmtCache.get(cacheKey);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat(undefined, options);
      dateFmtCache.set(cacheKey, fmt);
    }
    return fmt.format(dt);
  }
  return dt.toLocaleDateString(undefined, options);
}

let shortMonthNames = null;
function getShortMonthName(month1To12) {
  if (!shortMonthNames) {
    shortMonthNames = Array.from({ length: 12 }, (_, i) =>
      formatDateLocale(new Date(2026, i, 15), 'mo-short', { month: 'short' })
    );
  }
  return shortMonthNames[clampInt(month1To12, 1, 12, 1) - 1] || '';
}

let shortWeekdayNames = null;
function getShortWeekdayName(dow0To6) {
  if (!shortWeekdayNames) {
    shortWeekdayNames = Array.from({ length: 7 }, (_, i) =>
      formatDateLocale(new Date(2026, 0, 4 + i), 'wd-short', { weekday: 'short' })
    );
  }
  return shortWeekdayNames[clampInt(dow0To6, 0, 6, 0)] || '';
}

function formatDateNice(iso, withWeekday) {
  const dt = parseIsoDate(iso);
  if (!dt) return iso;
  return withWeekday
    ? formatDateLocale(dt, 'nice-wd', { weekday: 'short', month: 'short', day: 'numeric' })
    : formatDateLocale(dt, 'nice-ymd', { month: 'short', day: 'numeric', year: 'numeric' });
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
  if (!Number.isFinite(ts) || ts <= 0 || !isValidIsoDate(dateKey)) return null;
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
