/* =========================================================================
 * 3B. PURE CALENDAR ENGINE (CIVIL MATH, RRULE/EXDATE, LANES, POCKETS & .ICS)
 * ========================================================================= */
import { CALENDAR_TIME_MODES } from './01-constants';
import {
  assertNever,
  brandId,
  civilDayNumber,
  clampInt,
  dateKeyOffset,
  daysBetweenIso,
  daysInCivilMonth,
  formatDurationCompact,
  formatIsoParts,
  getCivilWeekday,
  isOneOf,
  isRecord,
  isValidIsoDate,
  localDateKey,
  makeId,
  parseIsoParts,
  typedEntries,
  typedValues
} from './02a-utils-pure';
import {
  getBlockDayInterval,
  isGoalTerminal,
  sanitizeCalendarEvent,
  sanitizeDayCutoff
} from './03-schema';
import {
  activeDateKey,
  getCacheRevToken,
  resolveBlockLabels,
  state
} from './03a-store';
import type {
  CalendarEvent,
  CalendarTimeMode,
  EventId,
  DatedReadonlyGoalRecord,
  HorizonDeadlineOverlap,
  IcsExportOptions,
  IcsFeedSummary,
  IsoDateKey,
  OpenPocket,
  OpenPocketOptions,
  PackedLaneItem,
  ParsedIcsResult,
  ReadonlyCalendarEvent,
  ReadonlyCalendarMap,
  ReadonlyCalendarOccurrence,
  ReadonlyDayRecord,
  ReadonlyRecurrenceRule,
  ReadonlyWorkspaceState,
  RecurrenceFreq,
  RecurrenceRule,
  TimeSpanLike
} from './types/index';

const ICS_WEEKDAY_CODES: readonly string[] = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

interface ParsedIcsProperty {
  name: string;
  params: Record<string, string>;
  value: string;
}

interface ParsedIcsDateVal {
  allDay: boolean;
  date: IsoDateKey;
  min: number | null;
}

export function addCivilMonthsClamped(iso: string | null | undefined, deltaMonths: number): IsoDateKey | null {
  const p = parseIsoParts(iso);
  if (!p) return null;
  const total = (p.year * 12 + (p.month - 1)) + Math.trunc(Number(deltaMonths) || 0);
  const nextY = Math.floor(total / 12);
  const nextM = ((total % 12) + 12) % 12 + 1;
  const clampedD = Math.min(p.day, daysInCivilMonth(nextY, nextM));
  return formatIsoParts(nextY, nextM, clampedD);
}

function expandCalendarEventInRange(
  evt: ReadonlyCalendarEvent | null | undefined,
  startIso: IsoDateKey,
  endIso: IsoDateKey
): ReadonlyCalendarOccurrence[] {
  if (!evt || typeof evt.startDate !== 'string' || !parseIsoParts(evt.startDate)) return [];
  if (!parseIsoParts(startIso) || !parseIsoParts(endIso) || endIso < startIso) return [];
  const baseEnd = (evt.endDate && parseIsoParts(evt.endDate) && evt.endDate >= evt.startDate) ? evt.endDate : evt.startDate;
  const spanDays = Math.max(0, (civilDayNumber(baseEnd) ?? 0) - (civilDayNumber(evt.startDate) ?? 0));

  const makeOcc = (occStart: IsoDateKey, occEnd: IsoDateKey, isOccurrence: boolean): ReadonlyCalendarOccurrence => {
    switch (evt.timeMode) {
      case 'interval':
        return { ...evt, startDate: occStart, endDate: occEnd, occurrenceDate: occStart, isOccurrence };
      case 'point':
        return { ...evt, startDate: occStart, endDate: occEnd, occurrenceDate: occStart, isOccurrence };
      case 'allDay':
        return { ...evt, startDate: occStart, endDate: occEnd, occurrenceDate: occStart, isOccurrence };
      default:
        return assertNever(evt, 'CalendarEvent timeMode');
    }
  };

  if (!evt.recurrence) {
    if (baseEnd < startIso || evt.startDate > endIso) return [];
    return [makeOcc(evt.startDate, baseEnd, false)];
  }

  const rule = evt.recurrence;
  const freq = rule.freq;
  const interval = clampInt(rule.interval, 1, 12, 1);
  const until = (rule.until && parseIsoParts(rule.until)) ? rule.until : null;
  if (until && until < evt.startDate) return [];
  const exSet = new Set<string>(Array.isArray(rule.exDates) ? rule.exDates : []);
  const hardEnd = until && until < endIso ? until : endIso;
  if (evt.startDate > hardEnd) return [];

  const earliestOccStart = spanDays > 0 ? dateKeyOffset(startIso, -spanDays) : startIso;
  const emitStart = earliestOccStart > evt.startDate ? earliestOccStart : evt.startDate;
  const out: ReadonlyCalendarOccurrence[] = [];
  const pushIfValid = (occStart: IsoDateKey): void => {
    if (!occStart || occStart < evt.startDate || occStart > hardEnd) return;
    if (exSet.has(occStart)) return;
    const occEnd = spanDays > 0 ? dateKeyOffset(occStart, spanDays) : occStart;
    if (occEnd < startIso || occStart > endIso) return;
    out.push(makeOcc(occStart, occEnd, true));
  };

  const baseDayNum = civilDayNumber(evt.startDate);
  const emitDayNum = civilDayNumber(emitStart);
  const hardDayNum = civilDayNumber(hardEnd);
  if (baseDayNum === null || emitDayNum === null || hardDayNum === null) return [];

  if (freq === 'daily') {
    const offset = emitDayNum > baseDayNum ? Math.ceil((emitDayNum - baseDayNum) / interval) * interval : 0;
    for (let d = baseDayNum + offset, guard = 0; d <= hardDayNum && guard < 1200; d += interval, guard += 1) {
      pushIfValid(dateKeyOffset(evt.startDate, d - baseDayNum));
    }
    return out;
  }

  if (freq === 'weekly') {
    const weekStartsOn = 1; // Monday-first alignment (matches Plan grid & RFC 5545 WKST=MO)
    const baseDow = getCivilWeekday(evt.startDate);
    const weekdays = (Array.isArray(rule.byWeekday) && rule.byWeekday.length > 0 ? [...rule.byWeekday] : [baseDow])
      .sort((a, b) => ((a - weekStartsOn + 7) % 7) - ((b - weekStartsOn + 7) % 7));
    const baseWeekStartNum = baseDayNum - ((baseDow - weekStartsOn + 7) % 7);
    const startWeeks = emitDayNum > baseWeekStartNum ? Math.floor((emitDayNum - baseWeekStartNum) / (7 * interval)) * interval : 0;
    for (let w = startWeeks, guard = 0; guard < 600; w += interval, guard += 1) {
      const weekStartNum = baseWeekStartNum + w * 7;
      if (weekStartNum > hardDayNum) break;
      for (const wd of weekdays) {
        const candNum = weekStartNum + ((wd - weekStartsOn + 7) % 7);
        if (candNum < baseDayNum || candNum > hardDayNum) continue;
        pushIfValid(dateKeyOffset(evt.startDate, candNum - baseDayNum));
      }
    }
    return out;
  }

  if (freq === 'monthly') {
    const bp = parseIsoParts(evt.startDate);
    const ep = parseIsoParts(emitStart);
    if (!bp || !ep) return out;
    const monthsDiff = Math.max(0, (ep.year - bp.year) * 12 + (ep.month - bp.month));
    let mStep = Math.floor(monthsDiff / interval) * interval;
    if (mStep > 0) mStep = Math.max(0, mStep - interval);
    for (let m = mStep, guard = 0; guard < 400; m += interval, guard += 1) {
      const cand = addCivilMonthsClamped(evt.startDate, m);
      if (!cand || cand > hardEnd) break;
      pushIfValid(cand);
    }
    return out;
  }

  if (freq === 'yearly') {
    const bp = parseIsoParts(evt.startDate);
    const ep = parseIsoParts(emitStart);
    if (!bp || !ep) return out;
    const yearsDiff = Math.max(0, ep.year - bp.year);
    let yStep = Math.floor(yearsDiff / interval) * interval;
    if (yStep > 0) yStep = Math.max(0, yStep - interval);
    for (let y = yStep, guard = 0; guard < 200; y += interval, guard += 1) {
      const cand = addCivilMonthsClamped(evt.startDate, y * 12);
      if (!cand || cand > hardEnd) break;
      pushIfValid(cand);
    }
    return out;
  }

  return out;
}

export function expandCalendarRange(
  calendarMap: ReadonlyCalendarMap | null | undefined,
  startIso: IsoDateKey,
  endIso: IsoDateKey
): ReadonlyCalendarOccurrence[] {
  const occurrences: ReadonlyCalendarOccurrence[] = [];
  if (!calendarMap || !parseIsoParts(startIso) || !parseIsoParts(endIso) || endIso < startIso) return occurrences;
  for (const evt of typedValues(calendarMap)) {
    const expanded = expandCalendarEventInRange(evt, startIso, endIso);
    for (const occ of expanded) occurrences.push(occ);
  }
  occurrences.sort((a, b) => (
    a.startDate.localeCompare(b.startDate)
    || ((a.timeMode === 'allDay' ? -1 : (a.startMin ?? 0)) - (b.timeMode === 'allDay' ? -1 : (b.startMin ?? 0)))
    || String(a.id).localeCompare(String(b.id))
  ));
  return occurrences;
}

export function packOverlapLanes<T extends TimeSpanLike>(items: readonly T[]): PackedLaneItem<T>[];
export function packOverlapLanes<T>(
  items: readonly T[],
  getStart: (x: T) => number,
  getEnd: (x: T) => number
): PackedLaneItem<T>[];
export function packOverlapLanes<T>(
  items: readonly T[],
  getStart?: (x: T) => number,
  getEnd?: (x: T) => number
): PackedLaneItem<T>[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const readStart = getStart || ((x: T): number => (isRecord(x) ? Number(x['startMin']) : NaN));
  const readEnd = getEnd || ((x: T): number => (isRecord(x) ? Number(x['endMin']) : NaN));
  const indexed = items.map((item, origIdx) => {
    const s = Number(readStart(item));
    const e = Math.max(s + 1, Number(readEnd(item)));
    return { item, origIdx, s, e };
  }).sort((a, b) => (a.s - b.s) || ((b.e - b.s) - (a.e - a.s)) || (a.origIdx - b.origIdx));

  const placed: PackedLaneItem<T>[] = [];
  let cluster: Array<{ item: T; origIdx: number; s: number; e: number }> = [];
  let clusterMaxEnd = -Infinity;

  const flushCluster = (): void => {
    if (cluster.length === 0) return;
    const laneEnds: number[] = [];
    const clusterPlaced: Array<{ item: T; lane: number }> = [];
    for (const entry of cluster) {
      let lane = laneEnds.findIndex((endVal) => endVal <= entry.s);
      if (lane < 0) {
        lane = laneEnds.length;
        laneEnds.push(entry.e);
      } else {
        laneEnds[lane] = entry.e;
      }
      clusterPlaced.push({ item: entry.item, lane });
    }
    const laneCount = Math.max(1, laneEnds.length);
    for (const p of clusterPlaced) placed.push({ item: p.item, lane: p.lane, laneCount });
    cluster = [];
    clusterMaxEnd = -Infinity;
  };

  for (const entry of indexed) {
    if (cluster.length > 0 && entry.s >= clusterMaxEnd) flushCluster();
    cluster.push(entry);
    if (entry.e > clusterMaxEnd) clusterMaxEnd = entry.e;
  }
  flushCluster();
  return placed;
}

export function computeOpenPockets(
  dateKey: IsoDateKey,
  dayRec: ReadonlyDayRecord | null | undefined,
  eventSpans: readonly TimeSpanLike[] | null | undefined,
  win: TimeSpanLike | null | undefined,
  opts: OpenPocketOptions = {}
): OpenPocket[] {
  if (!win || !Number.isFinite(win.startMin) || !Number.isFinite(win.endMin) || win.endMin <= win.startMin) return [];
  const cut = sanitizeDayCutoff(opts.cutoffMin ?? 0);
  const focusMin = clampInt(opts.focusMin, 5, 180, 25);
  const restMin = clampInt(opts.restMin, 0, 60, 5);
  const minGap = Math.max(15, focusMin);
  const busy: Array<[number, number]> = [];

  const pushBusy = (a: number, b: number): void => {
    const s = Math.max(win.startMin, Math.floor(a));
    const e = Math.min(win.endMin, Math.ceil(b));
    if (e > s) busy.push([s, e]);
  };

  for (const sp of (eventSpans || [])) pushBusy(sp.startMin, sp.endMin);
  for (const blk of (dayRec?.blocks || [])) {
    if (!blk || blk.state === 'bead') continue;
    const iv = getBlockDayInterval(blk, dateKey, cut);
    if (iv) pushBusy(iv.startMin, iv.endMin);
  }
  if (opts.liveSeg) pushBusy(opts.liveSeg.startMin, opts.liveSeg.endMin);
  if (opts.spillover) pushBusy(opts.spillover.startMin, opts.spillover.endMin);
  if (typeof opts.minStartMin === 'number' && Number.isFinite(opts.minStartMin) && opts.minStartMin > win.startMin) {
    pushBusy(win.startMin, opts.minStartMin);
  }

  busy.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  const merged: Array<[number, number]> = [];
  for (const seg of busy) {
    const prev = merged[merged.length - 1];
    if (!prev || seg[0] > prev[1]) {
      merged.push([seg[0], seg[1]]);
    } else if (seg[1] > prev[1]) {
      prev[1] = seg[1];
    }
  }

  const pockets: OpenPocket[] = [];
  let cursor = win.startMin;
  const checkGap = (rawStart: number, rawEnd: number): void => {
    const s = Math.ceil(rawStart / 5) * 5;
    const e = Math.floor(rawEnd / 5) * 5;
    const dur = e - s;
    if (dur < minGap) return;
    const stride = focusMin + restMin;
    const fitsCount = stride > 0 ? Math.max(1, Math.floor((dur + restMin) / stride)) : 1;
    pockets.push({
      startMin: s,
      endMin: e,
      durationMin: dur,
      fitsCount,
      focusMin,
      restMin,
      label: `${formatDurationCompact(dur)} open · fits ${fitsCount}× ${focusMin}/${restMin}m`
    });
  };

  for (const [bStart, bEnd] of merged) {
    if (bStart > cursor) checkGap(cursor, bStart);
    if (bEnd > cursor) cursor = bEnd;
  }
  if (win.endMin > cursor) checkGap(cursor, win.endMin);
  return pockets;
}

function unfoldIcsLines(text: unknown): string[] {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n[ \t]/g, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);
}

function utf8OctetLen(str: unknown): number {
  let bytes = 0;
  for (const ch of String(str || '')) {
    const cp = ch.codePointAt(0) ?? 0;
    bytes += cp <= 0x7f ? 1 : (cp <= 0x7ff ? 2 : (cp <= 0xffff ? 3 : 4));
  }
  return bytes;
}

function foldIcsLine(line: string): string[] {
  if (utf8OctetLen(line) <= 75) return [line];
  const out: string[] = [];
  let current = '';
  let curBytes = 0;
  for (const ch of line) {
    const chBytes = utf8OctetLen(ch);
    const limit = out.length > 0 ? 74 : 75;
    if (curBytes + chBytes > limit && current) {
      out.push((out.length > 0 ? ' ' : '') + current);
      current = ch;
      curBytes = chBytes;
    } else {
      current += ch;
      curBytes += chBytes;
    }
  }
  if (current) out.push((out.length > 0 ? ' ' : '') + current);
  return out;
}

function escapeIcsText(val: unknown): string {
  return String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function unescapeIcsText(val: unknown): string {
  return String(val || '').replace(/\\([\\,;nN])/g, (_m, ch: string) => ((ch === 'n' || ch === 'N') ? '\n' : ch));
}

function parseIcsProperty(line: string): ParsedIcsProperty | null {
  let quoted = false;
  let colonIdx = -1;
  const headParts: string[] = [];
  let partStart = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === ';') {
      headParts.push(line.slice(partStart, i));
      partStart = i + 1;
    } else if (!quoted && ch === ':') {
      colonIdx = i;
      headParts.push(line.slice(partStart, i));
      break;
    }
  }
  const head0 = headParts[0];
  if (colonIdx <= 0 || !head0) return null;
  const value = line.slice(colonIdx + 1);
  const name = head0.trim().toUpperCase();
  if (!name) return null;
  const params: Record<string, string> = {};
  for (let i = 1; i < headParts.length; i += 1) {
    const part = headParts[i];
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq > 0) {
      const k = part.slice(0, eq).trim().toUpperCase();
      const v = part.slice(eq + 1).trim().replace(/^"|"$/g, '');
      params[k] = v;
    }
  }
  return { name, params, value };
}

const icsTzFmtCache = new Map<string, Intl.DateTimeFormat>();
function convertIcsTzidToLocal(
  y: number,
  mo: number,
  d: number,
  hh: number,
  mm: number,
  ss: number,
  tzid: string
): ParsedIcsDateVal | null {
  const cleanTz = String(tzid || '').replace(/^"|"$/g, '').trim();
  if (!cleanTz) return null;
  try {
    let cachedFmt = icsTzFmtCache.get(cleanTz);
    if (!cachedFmt) {
      cachedFmt = new Intl.DateTimeFormat('en-US', {
        timeZone: cleanTz, hour12: false,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      });
      if (icsTzFmtCache.size >= 32) icsTzFmtCache.clear();
      icsTzFmtCache.set(cleanTz, cachedFmt);
    }
    const fmt: Intl.DateTimeFormat = cachedFmt;
    const wallUtc = Date.UTC(y, mo - 1, d, hh, mm, ss);
    const offsetAt = (ms: number): number => {
      const parts = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((p) => [p.type, p.value] as const));
      const ph = Number(parts['hour']) === 24 ? 0 : Number(parts['hour']);
      return Date.UTC(Number(parts['year']), Number(parts['month']) - 1, Number(parts['day']), ph, Number(parts['minute']), Number(parts['second'])) - ms;
    };
    const off1 = offsetAt(wallUtc);
    const off2 = offsetAt(wallUtc - off1);
    const dt = new Date(wallUtc - off2);
    return { allDay: false, date: localDateKey(dt), min: dt.getHours() * 60 + dt.getMinutes() };
  } catch (_err) {
    return null;
  }
}

function parseIcsDateVal(rawValue: unknown, params: Record<string, string> = {}): ParsedIcsDateVal | null {
  const val = String(rawValue || '').trim();
  const dateOnly = params['VALUE'] === 'DATE' || /^\d{8}$/.test(val);
  if (dateOnly && /^\d{8}$/.test(val)) {
    const iso = `${val.slice(0, 4)}-${val.slice(4, 6)}-${val.slice(6, 8)}`;
    return isValidIsoDate(iso) ? { allDay: true, date: iso, min: null } : null;
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(val);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const hh = Number(m[4]);
  const mm = Number(m[5]);
  const ss = Number(m[6] || 0);
  const isUtc = Boolean(m[7]);
  if (mo < 1 || mo > 12 || d < 1 || d > daysInCivilMonth(y, mo) || hh > 23 || mm > 59) return null;
  if (isUtc) {
    const dt = new Date(Date.UTC(y, mo - 1, d, hh, mm, ss));
    return { allDay: false, date: localDateKey(dt), min: dt.getHours() * 60 + dt.getMinutes() };
  }
  if (params['TZID']) {
    const converted = convertIcsTzidToLocal(y, mo, d, hh, mm, ss, params['TZID']);
    if (converted) return converted;
  }
  return { allDay: false, date: formatIsoParts(y, mo, d), min: hh * 60 + mm };
}

function parseIcsDurationMin(raw: unknown): number | null {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(String(raw || '').trim());
  if (!m) return null;
  if (!(m[1] || m[2] || m[3] || m[4] || m[5])) return null;
  const mins = (Number(m[1] || 0) * 7 * 1440) + (Number(m[2] || 0) * 1440) + (Number(m[3] || 0) * 60) + Number(m[4] || 0);
  const secs = Number(m[5] || 0);
  return mins + (secs > 0 ? Math.ceil(secs / 60) : 0);
}

function deriveUntilFromCount(
  startDate: IsoDateKey,
  rule: Pick<ReadonlyRecurrenceRule, 'freq' | 'interval' | 'byWeekday'>,
  count: number
): IsoDateKey | null {
  const n = clampInt(count, 1, 500, 0);
  if (!n || !parseIsoParts(startDate) || !rule) return null;
  if (rule.freq === 'yearly') {
    const until = addCivilMonthsClamped(startDate, (n - 1) * rule.interval * 12);
    return isValidIsoDate(until) ? until : formatIsoParts(9999, 12, 31);
  }
  const probeDays = rule.freq === 'monthly'
    ? n * rule.interval * 32 + 32
    : (rule.freq === 'weekly' ? n * rule.interval * 7 + 14 : n * rule.interval + 7);
  const probeEnd = dateKeyOffset(startDate, Math.min(36500, probeDays));
  const probeEvt: CalendarEvent = {
    id: brandId<EventId>('probe'), title: 'probe', kind: 'external', timeMode: 'allDay',
    startDate, endDate: startDate, startMin: null, endMin: null,
    recurrence: { ...rule, byWeekday: [...rule.byWeekday], until: null, exDates: [] },
    goalId: null, source: 'ics', externalUid: null, sourceTag: null, updatedAt: 0
  };
  const occs = expandCalendarEventInRange(probeEvt, startDate, probeEnd);
  const picked = occs[Math.min(occs.length, n) - 1];
  return picked ? picked.startDate : startDate;
}

function parseIcsRRule(rawValue: unknown, startDate: IsoDateKey | null = null): RecurrenceRule | null {
  const parts: Record<string, string> = {};
  for (const seg of String(rawValue || '').split(';')) {
    const eq = seg.indexOf('=');
    if (eq > 0) parts[seg.slice(0, eq).trim().toUpperCase()] = seg.slice(eq + 1).trim().toUpperCase();
  }
  const freqMap: Record<string, RecurrenceFreq> = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' };
  const rawFreq = parts['FREQ'];
  const freq = rawFreq ? freqMap[rawFreq] : undefined;
  if (!freq) return null;
  const interval = clampInt(parts['INTERVAL'], 1, 12, 1);
  const byWeekday: number[] = [];
  if (parts['BYDAY']) {
    for (const token of parts['BYDAY'].split(',')) {
      const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(token.trim());
      if (m && m[2]) {
        const idx = ICS_WEEKDAY_CODES.indexOf(m[2]);
        if (idx >= 0 && !byWeekday.includes(idx)) byWeekday.push(idx);
      }
    }
    byWeekday.sort((a, b) => a - b);
  }
  let until: IsoDateKey | null = null;
  if (parts['UNTIL']) {
    const parsedU = parseIcsDateVal(parts['UNTIL'], {});
    if (parsedU) until = parsedU.date;
  } else if (parts['COUNT'] && startDate) {
    until = deriveUntilFromCount(startDate, { freq, interval, byWeekday }, Number(parts['COUNT']));
  }
  return { freq, interval, byWeekday, until, exDates: [] };
}

function parseIcsVEventProps(
  props: readonly ParsedIcsProperty[],
  sourceTag: string,
  uidOverride: string | null = null,
  detached = false
): CalendarEvent | null {
  const getOne = (n: string): ParsedIcsProperty | null => props.find((p) => p.name === n) || null;
  const dtStartProp = getOne('DTSTART');
  if (!dtStartProp) return null;
  const start = parseIcsDateVal(dtStartProp.value, dtStartProp.params);
  if (!start) return null;

  const summaryProp = getOne('SUMMARY');
  const title = unescapeIcsText(summaryProp?.value || 'Imported Event').trim().slice(0, 80) || 'Imported Event';
  const uidProp = getOne('UID');
  const rawUid = uidOverride !== null ? uidOverride : (uidProp?.value ? unescapeIcsText(uidProp.value).trim() : '');
  const externalUid = rawUid ? rawUid.slice(0, 128) : null;
  const dtEndProp = getOne('DTEND');
  const durProp = getOne('DURATION');
  let endDate = start.date;
  let timeMode: CalendarTimeMode = start.allDay ? 'allDay' : 'interval';
  const startMin: number | null = start.allDay ? null : start.min;
  let endMin: number | null = null;

  if (start.allDay) {
    if (dtEndProp) {
      const parsedEnd = parseIcsDateVal(dtEndProp.value, dtEndProp.params);
      if (parsedEnd) {
        const inclusiveEnd = parsedEnd.date > start.date ? dateKeyOffset(parsedEnd.date, -1) : start.date;
        endDate = inclusiveEnd >= start.date ? inclusiveEnd : start.date;
      }
    } else if (durProp) {
      const durMin = parseIcsDurationMin(durProp.value);
      if (durMin && durMin >= 1440) endDate = dateKeyOffset(start.date, Math.max(0, Math.floor(durMin / 1440) - 1));
    }
  } else if (dtEndProp) {
    const parsedEnd = parseIcsDateVal(dtEndProp.value, dtEndProp.params);
    if (parsedEnd && !parsedEnd.allDay) {
      if (parsedEnd.date === start.date && parsedEnd.min === startMin) {
        timeMode = 'point';
        endDate = start.date;
        endMin = null;
      } else if (parsedEnd.date > start.date && parsedEnd.min === 0) {
        endDate = dateKeyOffset(parsedEnd.date, -1);
        endMin = 1440;
      } else {
        endDate = parsedEnd.date >= start.date ? parsedEnd.date : start.date;
        endMin = parsedEnd.min;
      }
    }
  } else if (durProp) {
    const durMin = parseIcsDurationMin(durProp.value);
    if (durMin === 0) {
      timeMode = 'point';
      endDate = start.date;
      endMin = null;
    } else if (durMin && durMin > 0 && startMin !== null) {
      const totalMin = startMin + durMin;
      const extraDays = Math.floor(totalMin / 1440);
      const rem = totalMin % 1440;
      if (extraDays > 0 && rem === 0) {
        endDate = dateKeyOffset(start.date, extraDays - 1);
        endMin = 1440;
      } else {
        endDate = dateKeyOffset(start.date, extraDays);
        endMin = rem || 1440;
      }
    }
  } else {
    // RFC 5545 §3.6.1: DATE-TIME DTSTART with neither DTEND nor DURATION is a zero-duration point event
    timeMode = 'point';
    endDate = start.date;
    endMin = null;
  }
  if (timeMode === 'interval' && startMin !== null && (endMin === null || (endDate === start.date && endMin <= startMin))) {
    endMin = startMin >= 1439 ? 1440 : Math.min(1440, startMin + 60);
  }

  const rruleProp = !detached ? getOne('RRULE') : null;
  const recurrence = rruleProp ? parseIcsRRule(rruleProp.value, start.date) : null;
  if (recurrence) {
    const exDates: IsoDateKey[] = [];
    for (const prop of props.filter((p) => p.name === 'EXDATE')) {
      for (const piece of prop.value.split(',')) {
        const parsedEx = parseIcsDateVal(piece, prop.params);
        if (parsedEx && !exDates.includes(parsedEx.date)) exDates.push(parsedEx.date);
      }
    }
    recurrence.exDates = exDates.slice(0, 200);
  }

  return sanitizeCalendarEvent({
    id: makeId('evt'),
    title,
    kind: 'external',
    timeMode,
    startDate: start.date,
    endDate,
    startMin,
    endMin,
    recurrence,
    goalId: null,
    source: 'ics',
    externalUid,
    sourceTag: String(sourceTag || 'import.ics').trim().slice(0, 64) || 'import.ics',
    updatedAt: Date.now()
  });
}

export function parseIcsText(text: unknown, sourceTag = 'import.ics'): ParsedIcsResult {
  const lines = unfoldIcsLines(text);
  const rawEvents: ParsedIcsProperty[][] = [];
  let skipped = 0;
  let calendarName = '';
  let inEvent = false;
  let inAlarm = false;
  let curProps: ParsedIcsProperty[] = [];

  for (const line of lines) {
    const upper = line.toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      inEvent = true;
      inAlarm = false;
      curProps = [];
      continue;
    }
    if (upper === 'END:VEVENT') {
      if (inEvent) rawEvents.push(curProps);
      inEvent = false;
      inAlarm = false;
      curProps = [];
      continue;
    }
    if (upper === 'BEGIN:VALARM') { inAlarm = true; continue; }
    if (upper === 'END:VALARM') { inAlarm = false; continue; }
    if (inAlarm) continue;
    const prop = parseIcsProperty(line);
    if (!prop) continue;
    if (!inEvent && prop.name === 'X-WR-CALNAME') { calendarName = unescapeIcsText(prop.value).trim(); continue; }
    if (inEvent) curProps.push(prop);
  }

  // Group masters vs. detached RECURRENCE-ID overrides (RFC 5545)
  const mastersByUid = new Map<string, ParsedIcsProperty[]>();
  const detachedByUid = new Map<string, ParsedIcsProperty[][]>();
  const uidless: ParsedIcsProperty[][] = [];
  for (const props of rawEvents) {
    const uidProp = props.find((p) => p.name === 'UID');
    const recIdProp = props.find((p) => p.name === 'RECURRENCE-ID');
    const uid = uidProp?.value ? unescapeIcsText(uidProp.value).trim() : '';
    if (!uid) {
      uidless.push(props);
    } else if (recIdProp) {
      let bucket = detachedByUid.get(uid);
      if (!bucket) {
        bucket = [];
        detachedByUid.set(uid, bucket);
      }
      bucket.push(props);
    } else {
      mastersByUid.set(uid, props);
    }
  }

  const isCancelledProps = (props: readonly ParsedIcsProperty[]): boolean =>
    (props.find((p) => p.name === 'STATUS')?.value || '').trim().toUpperCase() === 'CANCELLED';
  const events: CalendarEvent[] = [];
  for (const [uid, props] of mastersByUid.entries()) {
    if (isCancelledProps(props)) { skipped += 1; continue; }
    const master = parseIcsVEventProps(props, sourceTag, uid, false);
    if (!master) { skipped += 1; continue; }
    const overrides = detachedByUid.get(uid) || [];
    for (const ovProps of overrides) {
      const recIdProp = ovProps.find((p) => p.name === 'RECURRENCE-ID');
      const origDate = recIdProp ? (parseIcsDateVal(recIdProp.value, recIdProp.params)?.date || '') : '';
      if (origDate && master.recurrence && !master.recurrence.exDates.includes(origDate) && master.recurrence.exDates.length < 200) {
        master.recurrence.exDates.push(origDate);
      }
      if (!isCancelledProps(ovProps)) {
        const replacement = parseIcsVEventProps(ovProps, sourceTag, `${uid}::${origDate || 'override'}`, true);
        if (replacement) events.push(replacement);
        else skipped += 1;
      }
    }
    events.push(master);
  }
  for (const [uid, ovList] of detachedByUid.entries()) {
    if (mastersByUid.has(uid)) continue;
    for (const ovProps of ovList) {
      if (isCancelledProps(ovProps)) { skipped += 1; continue; }
      const recIdProp = ovProps.find((p) => p.name === 'RECURRENCE-ID');
      const origDate = recIdProp ? (parseIcsDateVal(recIdProp.value, recIdProp.params)?.date || '') : '';
      const standalone = parseIcsVEventProps(ovProps, sourceTag, `${uid}::${origDate || 'detached'}`, true);
      if (standalone) events.push(standalone);
      else skipped += 1;
    }
  }
  for (const props of uidless) {
    if (isCancelledProps(props)) { skipped += 1; continue; }
    const evt = parseIcsVEventProps(props, sourceTag, null, false);
    if (evt) events.push(evt);
    else skipped += 1;
  }

  return { events, skipped, calendarName };
}

function formatIcsDateBasic(iso: unknown): string {
  return String(iso || '').replace(/-/g, '');
}

function formatIcsLocalDateTime(iso: IsoDateKey, minOfDay: number): string {
  const safeMin = clampInt(minOfDay, 0, 1439, 0);
  const hh = String(Math.floor(safeMin / 60)).padStart(2, '0');
  const mm = String(safeMin % 60).padStart(2, '0');
  return `${formatIcsDateBasic(iso)}T${hh}${mm}00`;
}

interface VEventInput {
  uid: string;
  title: string;
  timeMode: CalendarTimeMode;
  startDate: IsoDateKey;
  endDate?: IsoDateKey;
  startMin?: number | null;
  endMin?: number | null;
  recurrence?: ReadonlyRecurrenceRule | null;
  category?: string;
}

export function buildIcsExport(
  s: ReadonlyWorkspaceState = state,
  opts: IcsExportOptions = {}
): { ics: string; count: number } {
  const includePlanned = opts.includePlanned !== false;
  const includeMilestones = opts.includeMilestones !== false;
  const now = new Date();
  const pad2 = (n: number): string => String(n).padStart(2, '0');
  const dtstamp = [
    now.getUTCFullYear(), pad2(now.getUTCMonth() + 1), pad2(now.getUTCDate()),
    'T', pad2(now.getUTCHours()), pad2(now.getUTCMinutes()), pad2(now.getUTCSeconds()), 'Z'
  ].join('');
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Ekagra Patta//Plan//EN',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Ekagra Patta Plan'
  ];

  let exportedCount = 0;
  const pushVEvent = ({ uid, title, timeMode, startDate, endDate, startMin, endMin, recurrence, category }: VEventInput): void => {
    const mode: CalendarTimeMode = isOneOf(CALENDAR_TIME_MODES, timeMode) ? timeMode : 'interval';
    exportedCount += 1;
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${escapeIcsText(uid)}`);
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`SUMMARY:${escapeIcsText(title)}`);
    if (category) lines.push(`CATEGORIES:${escapeIcsText(category)}`);
    if (mode === 'allDay') {
      const exclEnd = dateKeyOffset(endDate || startDate, 1);
      lines.push(`DTSTART;VALUE=DATE:${formatIcsDateBasic(startDate)}`);
      lines.push(`DTEND;VALUE=DATE:${formatIcsDateBasic(exclEnd)}`);
    } else if (mode === 'point') {
      const stamp = formatIcsLocalDateTime(startDate, startMin ?? 540);
      lines.push(`DTSTART:${stamp}`);
      lines.push(`DTEND:${stamp}`);
    } else {
      lines.push(`DTSTART:${formatIcsLocalDateTime(startDate, startMin ?? 540)}`);
      if ((endMin ?? 600) >= 1440) {
        lines.push(`DTEND:${formatIcsLocalDateTime(dateKeyOffset(endDate || startDate, 1), 0)}`);
      } else {
        lines.push(`DTEND:${formatIcsLocalDateTime(endDate || startDate, endMin ?? 600)}`);
      }
    }
    if (recurrence && recurrence.freq) {
      const rParts = [`FREQ=${recurrence.freq.toUpperCase()}`];
      if ((recurrence.interval || 1) > 1) rParts.push(`INTERVAL=${recurrence.interval}`);
      if (recurrence.freq === 'weekly' && Array.isArray(recurrence.byWeekday) && recurrence.byWeekday.length > 0) {
        rParts.push(`BYDAY=${recurrence.byWeekday.map((d) => ICS_WEEKDAY_CODES[d]).filter(Boolean).join(',')}`);
      }
      if (recurrence.until && parseIsoParts(recurrence.until)) {
        rParts.push(`UNTIL=${formatIcsDateBasic(recurrence.until)}${mode === 'allDay' ? '' : 'T235959'}`);
      }
      lines.push(`RRULE:${rParts.join(';')}`);
      if (Array.isArray(recurrence.exDates) && recurrence.exDates.length > 0) {
        lines.push(`EXDATE;VALUE=DATE:${recurrence.exDates.map(formatIcsDateBasic).join(',')}`);
      }
    }
    lines.push('END:VEVENT');
  };

  for (const evt of typedValues(s?.calendar)) {
    if (!evt || !parseIsoParts(evt.startDate)) continue;
    pushVEvent({
      uid: evt.externalUid || `${evt.id}@ekagrapatta.local`,
      title: evt.title,
      timeMode: evt.timeMode,
      startDate: evt.startDate,
      endDate: evt.endDate || evt.startDate,
      startMin: evt.startMin,
      endMin: evt.endMin,
      recurrence: evt.recurrence,
      category: evt.kind
    });
  }

  if (includeMilestones) {
    for (const g of (s?.goals || [])) {
      if (isGoalTerminal(g)) continue;
      if (g.targetDate && parseIsoParts(g.targetDate)) {
        pushVEvent({
          uid: `target-${g.id}@ekagrapatta.local`,
          title: `Target: ${g.name}`,
          timeMode: 'allDay',
          startDate: g.targetDate,
          endDate: g.targetDate,
          category: 'milestone'
        });
      }
    }
  }

  if (includePlanned) {
    const todayKey = opts.fromDate || activeDateKey;
    const cut = sanitizeDayCutoff(s?.config?.dayCutoffMin);
    for (const [dk, day] of typedEntries(s?.days)) {
      if (!isValidIsoDate(dk) || dk < todayKey || !Array.isArray(day?.blocks)) continue;
      for (const blk of day.blocks) {
        if (
          !blk || blk.kind !== 'focus' || blk.state !== 'anchored'
          || typeof blk.plannedStartMin !== 'number' || !Number.isInteger(blk.plannedStartMin)
        ) continue;
        const labels = resolveBlockLabels(blk, s);
        const dur = Math.max(5, Number(blk.plannedMin) || 25);
        const civilStartDate = (cut > 0 && blk.plannedStartMin < cut) ? dateKeyOffset(dk, 1) : dk;
        const rawEnd = blk.plannedStartMin + dur;
        const civilEndDate = rawEnd > 1440 ? dateKeyOffset(civilStartDate, 1) : civilStartDate;
        const civilEndMin = rawEnd > 1440 ? (rawEnd % 1440) : rawEnd;
        pushVEvent({
          uid: `plan-${dk}-${blk.id}@ekagrapatta.local`,
          title: `Focus: ${blk.intent || labels.domainName} (${labels.goalName})`,
          timeMode: 'interval',
          startDate: civilStartDate,
          endDate: civilEndDate,
          startMin: blk.plannedStartMin,
          endMin: civilEndMin,
          category: 'focus'
        });
      }
    }
  }

  lines.push('END:VCALENDAR');
  const folded: string[] = [];
  for (const l of lines) {
    for (const seg of foldIcsLine(l)) folded.push(seg);
  }
  return { ics: `${folded.join('\r\n')}\r\n`, count: exportedCount };
}

const icsFeedsCache: {
  stateRef: ReadonlyWorkspaceState | null;
  calRef: ReadonlyCalendarMap | null;
  rev: string;
  count: number;
  value: IcsFeedSummary[];
} = { stateRef: null, calRef: null, rev: '', count: -1, value: [] };

export function resetCalendarCaches(): void {
  icsFeedsCache.stateRef = null;
  icsFeedsCache.calRef = null;
  icsFeedsCache.rev = '';
  icsFeedsCache.count = -1;
  icsFeedsCache.value = [];
}

export function getImportedIcsFeeds(s: ReadonlyWorkspaceState = state): IcsFeedSummary[] {
  const cal = s?.calendar || null;
  const calCount = cal ? Object.keys(cal).length : 0;
  const rev = getCacheRevToken(s, 'calendar');
  if (
    icsFeedsCache.stateRef === s
    && icsFeedsCache.calRef === cal
    && icsFeedsCache.rev === rev
    && icsFeedsCache.count === calCount
  ) {
    return icsFeedsCache.value;
  }
  const counts = new Map<string, number>();
  if (cal) {
    for (const evt of typedValues(cal)) {
      if (!evt || evt.source !== 'ics') continue;
      const tag = evt.sourceTag || 'import.ics';
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  const out = Array.from(counts.entries())
    .map(([sourceTag, count]) => ({ sourceTag, count }))
    .sort((a, b) => a.sourceTag.localeCompare(b.sourceTag));
  icsFeedsCache.stateRef = s;
  icsFeedsCache.calRef = cal;
  icsFeedsCache.rev = rev;
  icsFeedsCache.count = calCount;
  icsFeedsCache.value = out;
  return out;
}

export function detectHorizonDeadlineOverlaps(
  s: ReadonlyWorkspaceState = state,
  startIso = '',
  endIso = '',
  windowDays = 14
): HorizonDeadlineOverlap[] {
  const targets = (s?.goals || [])
    .filter((g): g is DatedReadonlyGoalRecord => !isGoalTerminal(g) && Boolean(g.targetDate && parseIsoParts(g.targetDate)))
    .filter((g) => (!startIso || g.targetDate >= startIso) && (!endIso || g.targetDate <= endIso))
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  const overlaps: HorizonDeadlineOverlap[] = [];
  for (let i = 0; i < targets.length - 1; i += 1) {
    const a = targets[i];
    const b = targets[i + 1];
    if (!a || !b) continue;
    const diff = daysBetweenIso(a.targetDate, b.targetDate);
    if (diff !== null && diff <= windowDays) {
      overlaps.push({ first: a, second: b, gapDays: diff });
    }
  }
  return overlaps;
}
