/* =========================================================================
 * 2A. PURE UTILITIES, CIVIL DATE MATH, FORMATTERS & STORAGE WRAPPERS (DOM-FREE)
 * ========================================================================= */
import {
  DEFAULT_DAY_WINDOW,
  MAX_DAY_CUTOFF_MIN,
  MAX_DAY_END_MIN
} from './01-constants';
import type {
  BlockId,
  BlockRating,
  BrandedId,
  CycleId,
  DomainId,
  EventId,
  FloorUnit,
  GoalId,
  IsoDateKey,
  IsoParts,
  PhaseId,
  RestActivityId,
  RuleId,
  SeasonId,
  WeekdayKey
} from './types/index';

/** Compile-time exhaustiveness guard for discriminated union switches. */
export function assertNever(value: never, context = 'Unexpected value'): never {
  throw new Error(`${context}: ${String(value)}`);
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

/** Readonly-preserving array guard (avoids lib.es5 Array.isArray widening readonly T[] to any[]). */
export function isReadonlyArray(v: unknown): v is readonly unknown[] {
  return Array.isArray(v);
}

export function isOneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v);
}

export const ENTITY_ID_MAX_LEN = 48;
const ENTITY_ID_RE = /^[a-zA-Z0-9_-]{1,48}$/;

export function isValidEntityId(v: unknown): v is string {
  return typeof v === 'string' && ENTITY_ID_RE.test(v);
}

/** Zero-runtime-cost phantom brand boundary helper (use only after validating format/source). */
export function brandId<T extends BrandedId>(raw: string): T {
  return raw as T;
}

/** Validated phantom brand boundary helper for entity IDs (returns null on empty/malformed strings). */
export function parseEntityId<T extends Exclude<BrandedId, IsoDateKey>>(raw: unknown): T | null {
  return isValidEntityId(raw) ? brandId<T>(raw) : null;
}

/** Branded-key iteration helpers for Partial<Record<BrandedKey, V>> domain maps. */
export function typedKeys<K extends string>(
  obj: Readonly<Partial<Record<K, unknown>>> | null | undefined
): K[] {
  return obj ? (Object.keys(obj) as K[]) : [];
}

export function typedEntries<K extends string, V extends {}>(
  obj: Readonly<Partial<Record<K, V>>> | null | undefined
): Array<[K, V]> {
  if (!obj) return [];
  const out: Array<[K, V]> = [];
  for (const k of typedKeys(obj)) {
    const v: V | undefined = obj[k];
    if (v !== undefined) out.push([k, v]);
  }
  return out;
}

export function typedValues<K extends string, V extends {}>(
  obj: Readonly<Partial<Record<K, V>>> | null | undefined
): V[] {
  if (!obj) return [];
  const out: V[] = [];
  for (const k of typedKeys(obj)) {
    const v: V | undefined = obj[k];
    if (v !== undefined) out.push(v);
  }
  return out;
}

export function lsGet(k: string): string | null {
  try { return localStorage.getItem(k); } catch (_err) { return null; }
}
export function lsSet(k: string, v: string): boolean {
  try { localStorage.setItem(k, v); return true; } catch (_err) { return false; }
}
export function lsDel(k: string): void {
  try { localStorage.removeItem(k); } catch (_err) { /* ignore */ }
}

export function formatDurationCompact(totalMin: number | null | undefined): string {
  const mins = Math.max(0, Math.round(Number(totalMin) || 0));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function formatFloorValue(val: number, unit: FloorUnit = 'blocks'): string {
  const n = Math.max(0, Math.round(Number(val) || 0));
  return unit === 'minutes' ? formatDurationCompact(n) : String(n);
}

export function formatFloorTargetLabel(val: number, unit: FloorUnit = 'blocks'): string {
  const n = Math.max(0, Math.round(Number(val) || 0));
  if (unit === 'minutes') return formatDurationCompact(n);
  return `${n} ${n === 1 ? 'block' : 'blocks'}`;
}

export function formatFloorRatio(
  done: number,
  floor: number,
  unit: FloorUnit = 'blocks'
): string {
  return `${formatFloorValue(done, unit)}/${formatFloorValue(floor, unit)}`;
}

export function formatFloorOffset(offset: number, unit: FloorUnit = 'blocks'): string {
  const n = Math.round(Number(offset) || 0);
  const sign = n > 0 ? '+' : (n < 0 ? '−' : '');
  const mag = Math.abs(n);
  return unit === 'minutes' ? `${sign}${formatDurationCompact(mag)}` : `${sign}${mag}`;
}

export function convertFloorValue(
  val: number,
  fromUnit: FloorUnit,
  toUnit: FloorUnit,
  focusMin = 25,
  minPos = 0
): number {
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

export function parseBlockHour(block: {
  startAt?: number | null;
  endAt?: number | null;
  plannedStartMin?: number | null;
} | null | undefined): number | null {
  if (!block || typeof block !== 'object') return null;
  const ts = (typeof block.startAt === 'number' && Number.isFinite(block.startAt) && block.startAt > 0)
    ? block.startAt
    : ((typeof block.endAt === 'number' && Number.isFinite(block.endAt) && block.endAt > 0) ? block.endAt : 0);
  if (ts > 0) {
    const h = new Date(ts).getHours();
    if (h >= 0 && h <= 23) return h;
  }
  if (typeof block.plannedStartMin === 'number' && Number.isInteger(block.plannedStartMin) && block.plannedStartMin >= 0 && block.plannedStartMin <= 1439) {
    return Math.floor(block.plannedStartMin / 60);
  }
  return null;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
}

export function daysInCivilMonth(year: number, month1To12: number): number {
  const m = clampInt(month1To12, 1, 12, 1);
  if (m === 2) return isLeapYear(year) ? 29 : 28;
  return (m === 4 || m === 6 || m === 9 || m === 11) ? 30 : 31;
}

export function formatIsoParts(year: number, month: number, day: number): IsoDateKey {
  return brandId<IsoDateKey>(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
}

export function parseIsoParts(iso: unknown): IsoParts | null {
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

export function isValidIsoDate(iso: unknown): iso is IsoDateKey {
  return parseIsoParts(iso) !== null;
}

export function civilToDayNum(y: number, m: number, d: number): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor((yy >= 0 ? yy : yy - 399) / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function dayNumToIso(z: number): IsoDateKey {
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

export function civilDayNumber(iso: string | null | undefined): number | null {
  const p = parseIsoParts(iso);
  return p ? civilToDayNum(p.year, p.month, p.day) : null;
}

export function getCivilWeekday(iso: string | null | undefined): number {
  const dn = civilDayNumber(iso);
  return dn === null ? 0 : (((dn + 4) % 7) + 7) % 7;
}

const JS_DOW_KEYS: readonly WeekdayKey[] = ['0', '1', '2', '3', '4', '5', '6'];

export function getCivilWeekdayKey(iso: string | null | undefined, fallback: WeekdayKey = '1'): WeekdayKey {
  if (!isValidIsoDate(iso)) return fallback;
  return JS_DOW_KEYS[getCivilWeekday(iso)] ?? fallback;
}

export function getMondayDayNum(dn: number): number {
  const jsDow = (((dn + 4) % 7) + 7) % 7;
  return dn - ((jsDow + 6) % 7);
}

export function dateKeyOffset(baseIso: string | null | undefined, deltaDays: number): IsoDateKey {
  const delta = Math.trunc(Number(deltaDays) || 0);
  const dn = civilDayNumber(baseIso);
  if (dn !== null) return dayNumToIso(dn + delta);
  const now = new Date();
  return localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + delta));
}

export function daysBetweenIso(fromIso: string | null | undefined, toIso: string | null | undefined): number | null {
  const a = civilDayNumber(fromIso);
  const b = civilDayNumber(toIso);
  return (a !== null && b !== null) ? (b - a) : null;
}

export function makeId(prefix: 'goal' | 'track'): GoalId;
export function makeId(prefix: 'dom'): DomainId;
export function makeId(prefix: 'blk'): BlockId;
export function makeId(prefix: 'evt'): EventId;
export function makeId(prefix: 'phs'): PhaseId;
export function makeId(prefix: 'cyc'): CycleId;
export function makeId(prefix: 'sea'): SeasonId;
export function makeId(prefix: 'cue' | 'rule'): RuleId;
export function makeId(prefix: 'rest'): RestActivityId;
export function makeId(prefix: string): string;
export function makeId(prefix: string): string {
  let rand = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    for (const b of bytes) rand += b.toString(16).padStart(2, '0');
  } else {
    rand = (Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)).slice(0, 12).padEnd(12, '0');
  }
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function clampInt(val: unknown, min: number, max: number, fallback: number): number;
export function clampInt(val: unknown, min: number, max: number, fallback: null): number | null;
export function clampInt(val: unknown, min: number, max: number, fallback: number | null): number | null;
export function clampInt(val: unknown, min: number, max: number, fallback: number | null): number | null {
  if (val === null || val === undefined || typeof val === 'boolean') return fallback;
  if (typeof val === 'string' && val.trim() === '') return fallback;
  const n = Math.round(Number(val));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export const isValidRating = (r: unknown): r is BlockRating => typeof r === 'number' && Number.isInteger(r) && r >= 1 && r <= 5;

export function localDateKey(d: Date = new Date()): IsoDateKey {
  return formatIsoParts(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export function getLogicalDateKey(d: Date | number | string = new Date(), cutoffMin: number | null | undefined = 0): IsoDateKey {
  const dt = d instanceof Date ? d : new Date(d);
  const cut = clampInt(cutoffMin, 0, MAX_DAY_CUTOFF_MIN, 0);
  if (cut <= 0) return localDateKey(dt);
  const mins = dt.getHours() * 60 + dt.getMinutes();
  if (mins < cut) {
    return localDateKey(new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - 1));
  }
  return localDateKey(dt);
}

export function toLogicalDayMin(civilMin: number, cutoffMin: number | null | undefined = 0): number {
  const clean = clampInt(civilMin, 0, 1439, 0);
  const cut = clampInt(cutoffMin, 0, MAX_DAY_CUTOFF_MIN, 0);
  return (cut > 0 && clean < cut) ? (clean + 1440) : clean;
}

export function fromLogicalDayMin(logicalMin: number): number {
  const n = Math.round(Number(logicalMin));
  if (!Number.isFinite(n)) return 0;
  return ((n % 1440) + 1440) % 1440;
}

export function parseIsoDate(iso: unknown): Date | null {
  const p = parseIsoParts(iso);
  if (!p) return null;
  const dt = new Date(0);
  dt.setFullYear(p.year, p.month - 1, p.day);
  dt.setHours(0, 0, 0, 0);
  return dt;
}

export const daysUntil = (iso: string | null | undefined, fromIso: IsoDateKey = localDateKey()): number | null => daysBetweenIso(fromIso, iso);

const dateFmtCache = new Map<string, Intl.DateTimeFormat>();
export function formatDateLocale(dt: Date | null, cacheKey: string, options: Intl.DateTimeFormatOptions): string {
  if (!dt) return '';
  if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
    let fmt = dateFmtCache.get(cacheKey);
    if (!fmt) {
      if (dateFmtCache.size >= 32) dateFmtCache.clear();
      fmt = new Intl.DateTimeFormat(undefined, options);
      dateFmtCache.set(cacheKey, fmt);
    }
    return fmt.format(dt);
  }
  return dt.toLocaleDateString(undefined, options);
}

let shortMonthNames: string[] | null = null;
export function getShortMonthName(month1To12: number): string {
  if (!shortMonthNames) {
    shortMonthNames = Array.from({ length: 12 }, (_, i) =>
      formatDateLocale(new Date(2026, i, 15), 'mo-short', { month: 'short' })
    );
  }
  return shortMonthNames[clampInt(month1To12, 1, 12, 1) - 1] || '';
}

let shortWeekdayNames: string[] | null = null;
export function getShortWeekdayName(dow0To6: number): string {
  if (!shortWeekdayNames) {
    shortWeekdayNames = Array.from({ length: 7 }, (_, i) =>
      formatDateLocale(new Date(2026, 0, 4 + i), 'wd-short', { weekday: 'short' })
    );
  }
  return shortWeekdayNames[clampInt(dow0To6, 0, 6, 0)] || '';
}

export function formatDateNice(iso: string, withWeekday?: boolean): string {
  const dt = parseIsoDate(iso);
  if (!dt) return iso;
  return withWeekday
    ? formatDateLocale(dt, 'nice-wd', { weekday: 'short', month: 'short', day: 'numeric' })
    : formatDateLocale(dt, 'nice-ymd', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatClock(totalSec: number): string {
  const safe = Math.max(0, Math.ceil(totalSec));
  const h = Math.floor(safe / 3600);
  const m = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
}

export function formatSignedClock(remainingSec: number): string {
  if (remainingSec > 0) return formatClock(remainingSec);
  return `+${formatClock(Math.floor(Math.abs(remainingSec)))}`;
}

export function formatTimeFromTs(ts: number | null): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const formatTimeNow = (): string => formatTimeFromTs(Date.now());

export function formatMinAsClock(totalMin: number): string {
  const safe = clampInt(totalMin, 0, 1440, 0);
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatLogicalClock(totalMin: number, withNextDay = false): string {
  const safe = clampInt(totalMin, 0, MAX_DAY_END_MIN, 0);
  if (safe < 1440) return formatMinAsClock(safe);
  if (safe === 1440 && !withNextDay) return '24:00';
  return `${formatMinAsClock(safe % 1440)}${withNextDay ? ' (+1)' : ''}`;
}

export function formatDayWindowSpan(startMin: number, endMin: number): string {
  const s = clampInt(startMin, 0, 1439, DEFAULT_DAY_WINDOW.dayStartMin);
  const e = clampInt(endMin, s + 60, MAX_DAY_END_MIN, DEFAULT_DAY_WINDOW.dayEndMin);
  return `${formatMinAsClock(s)}–${formatLogicalClock(e, e > 1440)}`;
}

export function parseClockToMin(hhmm: unknown): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function timestampToLocalDayMin(ts: number, dateKey: IsoDateKey, cutoffMin: number | null | undefined = 0): number | null {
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

export function formatBackupFreshness(ts: number, nowDateKey: IsoDateKey = localDateKey(), cutoffMin: number | null | undefined = 0): string {
  if (!Number.isFinite(ts) || ts <= 0) return 'Last JSON backup: Not yet backed up';
  const iso = getLogicalDateKey(new Date(ts), cutoffMin);
  const diff = daysBetweenIso(iso, nowDateKey);
  if (diff === 0) return 'Last JSON backup: Today';
  if (diff === 1) return 'Last JSON backup: Yesterday';
  if (diff !== null && diff > 1) return `Last JSON backup: ${diff} days ago (${formatDateNice(iso, false)})`;
  return `Last JSON backup: ${formatDateNice(iso, false)}`;
}

export function slugifyName(str: string): string {
  return String(str || 'note').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'note';
}

export function formatCsvCell(value: unknown): string {
  let str = String(value === null || value === undefined ? '' : value);
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  return `"${str.replace(/"/g, '""')}"`;
}
