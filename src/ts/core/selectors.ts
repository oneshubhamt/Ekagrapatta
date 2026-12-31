/* =========================================================================
 * 2B-2. PURE v6 SELECTORS, RHYTHM RESOLUTION, DAY PROJECTION & SNAPSHOT SEAMS
 * ========================================================================= */
import {
  DAY_MODES,
  DEFAULT_FLOOR_MODES,
  DEFAULT_FLOOR_OFFSETS,
  ENERGY_TIDE_WINDOW_DAYS,
  MAX_ACTIVE_TRACKS
} from './constants';
import {
  assertNever,
  isReadonlyArray,
  civilDayNumber,
  dateKeyOffset,
  dayNumToIso,
  getCivilWeekdayKey,
  getMondayDayNum,
  isOneOf,
  isValidIsoDate,
  isValidRating,
  localDateKey,
  parseBlockHour,
  parseIsoDate,
  typedEntries,
  typedValues
} from './utils';
import {
  createDefaultRhythmProfile,
  createEmptyDay,
  getBlockDayInterval,
  getRestActivities,
  isGoalTerminal,
  sanitizeAccentToken,
  sanitizeDayCutoff,
  sanitizeDayWindow,
  sanitizeFloorLocked,
  sanitizeFloorUnit,
  snapFloorVal,
  snapOffsetVal
} from './schema';
import {
  activeDateKey,
  findGoalById,
  getCacheRevToken,
  getLiveNoteKeyCount,
  hasLiveNoteKey,
  state
} from './store';
import { expandCalendarRange } from './calendar';
import type {
  BlockBucket,
  CompletedArchivePlate,
  CrossMidnightSpillover,
  CurrentGoalPhaseInfo,
  DayCue,
  DayFloorProgress,
  DayMode,
  DayProjection,
  DayProjectionPrecomputed,
  DaySummary,
  DaylineEventSpan,
  DaylinePointMarker,
  DaysMap,
  DeepReadonly,
  DiaryNoteKey,
  DomainId,
  DomainNoteKey,
  EnergyTide,
  EnergyTideHour,
  FinalizedBlockAgg,
  FloorUnit,
  GoalCompletionStats,
  GoalId,
  GoalItem,
  GoalNoteKey,
  GoalStatus,
  GoalStatusMetaEntry,
  IsoDateKey,
  PattaSnapshotDomain,
  PhaseDayCue,
  PointDayCue,
  ReadonlyBeadFocusBlock,
  ReadonlyBlock,
  ReadonlyCalendarEvent,
  ReadonlyCalendarOccurrence,
  ReadonlyDayRecord,
  ReadonlyDomainRecord,
  ReadonlyGoalRecord,
  ReadonlyInscribedFocusBlock,
  ReadonlyPlannedFocusBlock,
  ReadonlyRhythmProfile,
  ReadonlyRhythmSeason,
  ReadonlyWorkspaceState,
  ResolvedDayRhythm,
  RestBlock,
  ResumeDayCue,
  TargetDayCue,
  TrackCycle,
  TrackCycleStats,
  TrackItem,
  WarmPauseCue,
  WeekdayKey,
  WorkspaceSnapshot,
  WorkspaceSnapshotOptions
} from '../types/index';

const BUCKET_ORDER_MAP: Record<BlockBucket, number> = { morning: 0, afternoon: 1, evening: 2, anytime: 3 };
const getBucketOrder = (b: { bucket?: BlockBucket | null } | null | undefined): number =>
  (b?.bucket ? BUCKET_ORDER_MAP[b.bucket] : undefined) ?? 3;
const cmpInscribedDesc = (a: ReadonlyInscribedFocusBlock, b: ReadonlyInscribedFocusBlock): number =>
  ((b.endAt || b.startAt || 0) - (a.endAt || a.startAt || 0));
const cmpRestAsc = (a: DeepReadonly<RestBlock>, b: DeepReadonly<RestBlock>): number =>
  ((a.startAt || a.endAt || 0) - (b.startAt || b.endAt || 0));
const cmpBeadOrder = (a: ReadonlyBeadFocusBlock, b: ReadonlyBeadFocusBlock): number =>
  (getBucketOrder(a) - getBucketOrder(b)) || String(a.id).localeCompare(String(b.id));

interface BlockAggregator {
  domNames: Map<DomainId, string>;
  domMins: Map<DomainId, number>;
  hourMins: number[];
  activeDayKeys: Set<IsoDateKey>;
  totalMinutes: number;
  totalBlocks: number;
}

interface CycleWeekWindow {
  startBound: IsoDateKey | null;
  endBound: IsoDateKey | null;
  wkStartDn: number;
  wkStart: IsoDateKey;
  wkEnd: IsoDateKey;
}

export function getInscribedFocusBlocks(dayRec: ReadonlyDayRecord | null | undefined): ReadonlyInscribedFocusBlock[] {
  if (!dayRec || !isReadonlyArray(dayRec.blocks) || dayRec.blocks.length === 0) return [];
  const out: ReadonlyInscribedFocusBlock[] = [];
  for (const b of dayRec.blocks) {
    if (b && b.kind === 'focus' && b.state === 'inscribed') out.push(b);
  }
  if (out.length > 1) out.sort(cmpInscribedDesc);
  return out;
}

export function getUnscheduledBeads(dayRec: { readonly blocks?: readonly ReadonlyBlock[] } | null | undefined): ReadonlyBeadFocusBlock[] {
  if (!dayRec || !isReadonlyArray(dayRec.blocks) || dayRec.blocks.length === 0) return [];
  const out: ReadonlyBeadFocusBlock[] = [];
  for (const b of dayRec.blocks) {
    if (b && b.kind === 'focus' && b.state === 'bead') out.push(b);
  }
  if (out.length > 1) out.sort(cmpBeadOrder);
  return out;
}

export function getCurrentDayBucket(nowMs = Date.now(), cutoffMin: number | null | undefined = 0): Exclude<BlockBucket, 'anytime'> {
  const dt = new Date(nowMs);
  const civilMin = dt.getHours() * 60 + dt.getMinutes();
  const cut = sanitizeDayCutoff(cutoffMin);
  if (cut > 0 && civilMin < cut) return 'evening';
  if (civilMin < 720) return 'morning';
  if (civilMin < 1020) return 'afternoon';
  return 'evening';
}

interface DayBlockListsResult {
  summary: DaySummary;
  inscribedBlocks: ReadonlyInscribedFocusBlock[];
  restBlocks: DeepReadonly<RestBlock>[];
  unscheduledBlocks: ReadonlyBeadFocusBlock[];
  plannedBlocks: ReadonlyPlannedFocusBlock[];
}

function summarizeDayBlocks(dayRec: ReadonlyDayRecord | null | undefined, collectLists: true): DayBlockListsResult;
function summarizeDayBlocks(dayRec: ReadonlyDayRecord | null | undefined, collectLists?: false): { summary: DaySummary };
function summarizeDayBlocks(dayRec: ReadonlyDayRecord | null | undefined, collectLists = false): { summary: DaySummary } | DayBlockListsResult {
  let blocks = 0;
  let focusMinutes = 0;
  let standingBlocks = 0;
  let partialBlocks = 0;
  let recoveryWins = 0;
  let plannedCount = 0;
  let plannedMinutes = 0;
  let ratingSum = 0;
  let ratingCount = 0;
  const inscribedBlocks: ReadonlyInscribedFocusBlock[] = [];
  const restBlocks: DeepReadonly<RestBlock>[] = [];
  const unscheduledBlocks: ReadonlyBeadFocusBlock[] = [];
  const plannedBlocks: ReadonlyPlannedFocusBlock[] = [];
  if (dayRec && isReadonlyArray(dayRec.blocks) && dayRec.blocks.length > 0) {
    for (const b of dayRec.blocks) {
      if (!b) continue;
      if (b.kind === 'focus') {
        switch (b.state) {
          case 'inscribed': {
            if (collectLists) inscribedBlocks.push(b);
            const mins = Math.max(0, Number(b.actualMin) || 0);
            focusMinutes += mins;
            if (isValidRating(b.rating)) {
              ratingSum += b.rating;
              ratingCount += 1;
            }
            if (b.source === 'partial') {
              partialBlocks += 1;
            } else {
              blocks += 1;
              if (b.posture === 'standing') standingBlocks += 1;
              if (b.source === 'recovery') recoveryWins += 1;
            }
            break;
          }
          case 'bead':
          case 'anchored': {
            if (collectLists) {
              plannedBlocks.push(b);
              if (b.state === 'bead') unscheduledBlocks.push(b);
            }
            plannedCount += 1;
            plannedMinutes += Math.max(0, Number(b.plannedMin) || 0);
            break;
          }
          default:
            assertNever(b, 'FocusBlock state');
        }
      } else if (collectLists && b.kind === 'rest' && b.state === 'inscribed') {
        restBlocks.push(b);
      }
    }
    if (collectLists) {
      if (inscribedBlocks.length > 1) inscribedBlocks.sort(cmpInscribedDesc);
      if (restBlocks.length > 1) restBlocks.sort(cmpRestAsc);
      if (unscheduledBlocks.length > 1) unscheduledBlocks.sort(cmpBeadOrder);
    }
  }
  const avgRating = ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 10) / 10 : null;
  const summary: DaySummary = { blocks, focusMinutes, standingBlocks, partialBlocks, recoveryWins, plannedCount, plannedMinutes, avgRating };
  return collectLists
    ? { summary, inscribedBlocks, restBlocks, unscheduledBlocks, plannedBlocks }
    : { summary };
}

export function getDaySummary(dayRec: ReadonlyDayRecord | null | undefined): DaySummary {
  return summarizeDayBlocks(dayRec, false).summary;
}

export function findRhythmSeasonForDate(s: ReadonlyWorkspaceState | null | undefined, dateKey: IsoDateKey): ReadonlyRhythmSeason | null {
  if (!isValidIsoDate(dateKey) || !isReadonlyArray(s?.config?.seasons) || s.config.seasons.length === 0) return null;
  return s.config.seasons.find((sn) => sn && sn.startDate <= dateKey && sn.endDate >= dateKey) || null;
}

export function computeScheduledModeFloor(
  profile: ReadonlyRhythmProfile | null | undefined,
  unit: FloorUnit,
  mode: DayMode
): number {
  const u = sanitizeFloorUnit(unit);
  const prof = profile || createDefaultRhythmProfile(u);
  const maxVal = u === 'minutes' ? 720 : 16;
  const minStd = u === 'minutes' ? 15 : 1;
  const std = snapFloorVal(prof.modes?.standard, u, minStd, DEFAULT_FLOOR_MODES[u].standard);
  if (mode === 'rest') return snapFloorVal(prof.modes?.rest, u, 0, DEFAULT_FLOOR_MODES[u].rest);
  if (prof.modeCalc === 'relative') {
    if (mode === 'light') {
      const off = snapOffsetVal(prof.offsets?.light, u, u === 'minutes' ? -360 : -15, 0, DEFAULT_FLOOR_OFFSETS[u].light);
      return Math.min(maxVal, Math.max(0, std + off));
    }
    if (mode === 'sprint') {
      const off = snapOffsetVal(prof.offsets?.sprint, u, 0, u === 'minutes' ? 360 : 15, DEFAULT_FLOOR_OFFSETS[u].sprint);
      return Math.min(maxVal, Math.max(minStd, std + off));
    }
    return std;
  }
  if (mode === 'light') return snapFloorVal(prof.modes?.light, u, 0, DEFAULT_FLOOR_MODES[u].light);
  if (mode === 'sprint') return snapFloorVal(prof.modes?.sprint, u, minStd, DEFAULT_FLOOR_MODES[u].sprint);
  return std;
}

export function resolveDayRhythm(
  s: ReadonlyWorkspaceState | null | undefined,
  dateKey: IsoDateKey,
  rec: ReadonlyDayRecord | null = null
): ResolvedDayRhythm {
  const day = rec || s?.days?.[dateKey] || null;
  const season = findRhythmSeasonForDate(s, dateKey);
  const defUnit = sanitizeFloorUnit(s?.config?.floorUnit);
  const defRhythm = s?.config?.defaultRhythm || createDefaultRhythmProfile(defUnit);
  const profile: ReadonlyRhythmProfile = season || defRhythm;
  const scheduledUnit = season ? sanitizeFloorUnit(season.unit) : defUnit;

  const dowKey: WeekdayKey = getCivilWeekdayKey(dateKey, '1');
  let mode: DayMode = 'standard';
  let modeSource: 'day' | 'season' | 'week' = 'week';
  const dayModeVal = day?.dayMode;
  const seasonModeVal = season?.week?.[dowKey];
  const defModeVal = defRhythm.week?.[dowKey];
  if (day && isOneOf(DAY_MODES, dayModeVal)) {
    mode = dayModeVal;
    modeSource = 'day';
  } else if (isOneOf(DAY_MODES, seasonModeVal)) {
    mode = seasonModeVal;
    modeSource = 'season';
  } else if (isOneOf(DAY_MODES, defModeVal)) {
    mode = defModeVal;
    modeSource = 'week';
  }

  let floor = computeScheduledModeFloor(profile, scheduledUnit, mode);
  let unit = scheduledUnit;
  let isLocked = false;
  let isPinned = false;
  if (day && day.floorLocked && typeof day.floorLocked === 'object') {
    const cleanLock = sanitizeFloorLocked(day.floorLocked);
    if (cleanLock) {
      floor = cleanLock.value;
      unit = cleanLock.unit;
      isLocked = true;
      isPinned = Boolean(day.floorPinned);
    }
  }
  return {
    unit,
    floor,
    mode,
    modeSource,
    season,
    isLocked,
    isPinned,
    isZeroRest: mode === 'rest' && floor === 0
  };
}

export function getDayFloorProgress(
  summary: Pick<DaySummary, 'blocks' | 'focusMinutes'> | null | undefined,
  rhythm: Pick<ResolvedDayRhythm, 'unit' | 'floor'> | null | undefined
): DayFloorProgress {
  const sum = summary || { blocks: 0, focusMinutes: 0 };
  const unit: FloorUnit = rhythm?.unit === 'minutes' ? 'minutes' : 'blocks';
  const floor = Math.max(0, Number(rhythm?.floor) || 0);
  const done = unit === 'minutes' ? Math.max(0, Number(sum.focusMinutes) || 0) : Math.max(0, Number(sum.blocks) || 0);
  const met = floor > 0 && done >= floor;
  const pct = floor > 0 ? Math.min(100, Math.round((done / floor) * 100)) : 0;
  return { done, floor, unit, met, pct };
}

export function isDayFloorMet(
  summary: Pick<DaySummary, 'blocks' | 'focusMinutes'> | null | undefined,
  rhythm: Pick<ResolvedDayRhythm, 'unit' | 'floor'> | null | undefined
): boolean {
  return getDayFloorProgress(summary, rhythm).met;
}

export function isDayRecordPristine(day: ReadonlyDayRecord | null | undefined): boolean {
  if (!day || typeof day !== 'object') return true;
  if (day.dayMode !== null || day.floorLocked !== null || day.floorPinned) return false;
  if (day.napFree === false || Boolean(day.headline)) return false;
  if (Array.isArray(day.blocks) && day.blocks.length > 0) return false;
  for (const v of typedValues(day.friction)) {
    if (v) return false;
  }
  return true;
}

const energyTideCache: {
  stateRef: ReadonlyWorkspaceState | null;
  rev: string;
  dayCount: number;
  todayIso: string;
  value: EnergyTide | null;
} = { stateRef: null, rev: '', dayCount: -1, todayIso: '', value: null };

export function computeEnergyTide(s: ReadonlyWorkspaceState | null | undefined, todayIso: IsoDateKey = localDateKey()): EnergyTide {
  const daysObj = s?.days || {};
  const dayCount = Object.keys(daysObj).length;
  const rev = getCacheRevToken(s, 'days');
  if (
    energyTideCache.stateRef === s
    && energyTideCache.rev === rev
    && energyTideCache.dayCount === dayCount
    && energyTideCache.todayIso === todayIso
    && energyTideCache.value
  ) {
    return energyTideCache.value;
  }
  const hours: EnergyTideHour[] = Array.from({ length: 24 }, (_, hour) => ({
    hour, minutes: 0, blocks: 0, ratingSum: 0, ratingCount: 0, avgRating: null, intensity: 0
  }));
  let maxMinutes = 0;
  const startKey = isValidIsoDate(todayIso) ? dateKeyOffset(todayIso, -(ENERGY_TIDE_WINDOW_DAYS - 1)) : '';
  for (const [k, rec] of typedEntries(daysObj)) {
    if (!isValidIsoDate(k) || k > todayIso || (startKey && k < startKey) || !rec || !Array.isArray(rec.blocks)) continue;
    for (const blk of rec.blocks) {
      if (!blk || blk.kind !== 'focus' || blk.state !== 'inscribed') continue;
      const hr = parseBlockHour(blk);
      if (hr === null) continue;
      const slot = hours[hr];
      if (!slot) continue;
      const mins = Math.max(0, Number(blk.actualMin) || 0);
      slot.minutes += mins;
      if (blk.source !== 'partial') slot.blocks += 1;
      if (isValidRating(blk.rating)) {
        slot.ratingSum += blk.rating;
        slot.ratingCount += 1;
      }
      if (slot.minutes > maxMinutes) maxMinutes = slot.minutes;
    }
  }
  let peakHour: number | null = null;
  for (const slot of hours) {
    if (slot.ratingCount > 0) slot.avgRating = Math.round((slot.ratingSum / slot.ratingCount) * 10) / 10;
    slot.intensity = maxMinutes > 0 ? Math.round((slot.minutes / maxMinutes) * 100) / 100 : 0;
    const peakSlot = peakHour !== null ? hours[peakHour] : undefined;
    if (slot.minutes > 0 && (!peakSlot || slot.minutes > peakSlot.minutes)) peakHour = slot.hour;
  }
  const result: EnergyTide = { hours, maxMinutes, peakHour };
  energyTideCache.stateRef = s ?? null;
  energyTideCache.rev = rev;
  energyTideCache.dayCount = dayCount;
  energyTideCache.todayIso = todayIso;
  energyTideCache.value = result;
  return result;
}

// Domain & Goal lookup helpers (goal.status === 'active' is the sole source of truth)
const getPrimaryGoal = (s: ReadonlyWorkspaceState = state): DeepReadonly<GoalItem> | null =>
  (s.goals.find((g): g is DeepReadonly<GoalItem> => g.kind === 'goal' && g.status === 'active') || null);

export const getActiveGoal = (s: ReadonlyWorkspaceState = state): ReadonlyGoalRecord => {
  const picked = s.goals.find((g) => g.id === s.workspace.activeGoalContextId)
    || getPrimaryGoal(s)
    || s.goals.find((g) => g.status === 'active')
    || s.goals[0];
  if (!picked) throw new Error('Workspace state invariant violated: state.goals is empty');
  return picked;
};

export const getActiveCompanionTracks = (s: ReadonlyWorkspaceState = state): DeepReadonly<TrackItem>[] =>
  (Array.isArray(s?.goals) ? s.goals : [])
    .filter((g): g is DeepReadonly<TrackItem> => Boolean(g && g.kind === 'track' && g.status === 'active'))
    .slice(0, MAX_ACTIVE_TRACKS);

export function getActiveFocusGoalIds(s: ReadonlyWorkspaceState = state): Set<GoalId> {
  const ids = new Set<GoalId>();
  const active = getActiveGoal(s);
  if (active.id) ids.add(active.id);
  const pri = getPrimaryGoal(s);
  if (pri?.id) ids.add(pri.id);
  for (const tr of getActiveCompanionTracks(s)) ids.add(tr.id);
  return ids;
}

export const orderedGoalsList = (s: ReadonlyWorkspaceState = state): ReadonlyGoalRecord[] => [
  ...s.goals.filter((g) => g.status === 'active'),
  ...s.goals.filter((g) => g.status === 'planned' || g.status === 'paused'),
  ...s.goals.filter((g) => g.status === 'completed' || g.status === 'retired')
];

export const getActiveDomains = (goal: ReadonlyGoalRecord): ReadonlyDomainRecord[] => goal.domains.filter((d) => !d.archived);

export const getActiveDomain = (s: ReadonlyWorkspaceState = state): ReadonlyDomainRecord => {
  const g = getActiveGoal(s);
  const open = getActiveDomains(g);
  const picked = open.find((d) => d.id === s.workspace.activeDomainId) || open[0] || g.domains[0];
  if (!picked) throw new Error(`Goal invariant violated: goal ${g.id} has no domains`);
  return picked;
};

export function findDomainContext(
  domainId: DomainId,
  s: ReadonlyWorkspaceState = state
): { goal: ReadonlyGoalRecord; domain: ReadonlyDomainRecord } | null {
  for (const g of s.goals) {
    const d = g.domains.find((item) => item.id === domainId);
    if (d) return { goal: g, domain: d };
  }
  return null;
}

export const domainNoteKey = (domainId: DomainId): DomainNoteKey => `domain:${domainId}`;
export const goalNoteKey = (goalId: GoalId): GoalNoteKey => `goal:${goalId}`;
export const diaryNoteKey = (dateKey: IsoDateKey): DiaryNoteKey => `diary:${dateKey}`;

export const pickNextRestIdx = (cur: number, s: ReadonlyWorkspaceState = state): number => {
  const len = getRestActivities(s).length;
  return len <= 1 ? 0 : (cur + 1 + Math.floor(Math.random() * (len - 1))) % len;
};

export const getDayReadOnly = (s: ReadonlyWorkspaceState, k: IsoDateKey): ReadonlyDayRecord => s.days[k] || createEmptyDay();

export function indexCalendarEventsByDate(
  s: ReadonlyWorkspaceState | null | undefined,
  startIso: IsoDateKey,
  endIso: IsoDateKey
): Map<IsoDateKey, ReadonlyCalendarOccurrence[]> {
  const map = new Map<IsoDateKey, ReadonlyCalendarOccurrence[]>();
  if (!isValidIsoDate(startIso) || !isValidIsoDate(endIso) || endIso < startIso) return map;
  for (const evt of expandCalendarRange(s?.calendar, startIso, endIso)) {
    const evtEnd = evt.endDate || evt.startDate;
    let cur = evt.startDate < startIso ? startIso : evt.startDate;
    const lim = evtEnd > endIso ? endIso : evtEnd;
    for (let guard = 0; cur <= lim && guard < 400; guard += 1) {
      let list = map.get(cur);
      if (!list) {
        list = [];
        map.set(cur, list);
      }
      list.push(evt);
      if (cur === lim) break;
      cur = dateKeyOffset(cur, 1);
    }
  }
  return map;
}

export function getDayProjection(
  s: ReadonlyWorkspaceState,
  dateKey: IsoDateKey,
  precomputed: DayProjectionPrecomputed | null = null
): DayProjection {
  const day = getDayReadOnly(s, dateKey);
  const { summary, inscribedBlocks, restBlocks, unscheduledBlocks, plannedBlocks } = summarizeDayBlocks(day, true);
  const rhythm = resolveDayRhythm(s, dateKey, day);
  const prog = getDayFloorProgress(summary, rhythm);
  const events = Array.isArray(precomputed?.events)
    ? precomputed.events
    : expandCalendarRange(s?.calendar, dateKey, dateKey);
  const baseCues: DayCue[] = Array.isArray(precomputed?.cues)
    ? precomputed.cues
    : getGoalPhaseHorizonMarkers(s, dateKey, dateKey);
  const pointCues: PointDayCue[] = [];
  for (const evt of events) {
    if (!evt || evt.timeMode !== 'point' || !Number.isInteger(evt.startMin)) continue;
    const g = evt.goalId ? findGoalById(evt.goalId, s) : null;
    pointCues.push({
      id: evt.id,
      dateKey,
      kind: 'point',
      timeMin: evt.startMin,
      goalId: g ? g.id : null,
      goalName: g ? g.name : '',
      accentToken: g ? sanitizeAccentToken(g.accentToken, g.kind) : 'slate',
      label: evt.title,
      evtKind: evt.kind
    });
  }
  const cues: DayCue[] = pointCues.length > 0 ? [...baseCues, ...pointCues] : baseCues;
  return {
    dateKey,
    day,
    rhythm,
    dayMode: rhythm.mode,
    floor: rhythm.floor,
    floorUnit: rhythm.unit,
    floorDone: prog.done,
    floorMet: prog.met,
    isZeroRest: rhythm.isZeroRest,
    summary,
    inscribedBlocks,
    restBlocks,
    unscheduledBlocks,
    plannedBlocks,
    events,
    cues
  };
}

export function buildWorkspaceSnapshot(
  s: ReadonlyWorkspaceState,
  dateKey: IsoDateKey = localDateKey(),
  opts: WorkspaceSnapshotOptions = {}
): WorkspaceSnapshot {
  const includePrivateText = Boolean(opts?.includePrivateText);
  const activeGoal = getActiveGoal(s);
  const companionTracks = getActiveCompanionTracks(s)
    .filter((g) => g.id !== activeGoal.id)
    .map((g) => ({ id: g.id, name: g.name, accentToken: g.accentToken }));
  const proj = getDayProjection(s, dateKey);
  const todaySnap: WorkspaceSnapshot['today'] = {
    dateKey,
    dayMode: proj.dayMode,
    floor: proj.floor,
    floorUnit: proj.floorUnit,
    seasonName: proj.rhythm.season ? proj.rhythm.season.name : null,
    summary: proj.summary,
    eventsCount: proj.events.length,
    cuesCount: proj.cues.length
  };
  if (includePrivateText && proj.day.headline) todaySnap.headline = proj.day.headline;

  const blocks: WorkspaceSnapshot['blocks'] = proj.inscribedBlocks.map((b) => {
    const row: WorkspaceSnapshot['blocks'][number] = {
      id: b.id,
      goalId: b.goalId,
      domainId: b.domainId,
      startAt: b.startAt,
      endAt: b.endAt,
      actualMin: b.actualMin,
      plannedMin: b.plannedMin,
      posture: b.posture,
      source: b.source,
      rating: b.rating,
      ref: b.ref ? { ...b.ref } : null
    };
    if (includePrivateText && b.intent) row.intent = b.intent;
    return row;
  });

  const snap: WorkspaceSnapshot = {
    version: s.clock.version,
    dateKey,
    activeGoal: {
      id: activeGoal.id,
      kind: activeGoal.kind,
      name: activeGoal.name,
      status: activeGoal.status,
      targetDate: activeGoal.targetDate ?? null,
      accentToken: activeGoal.accentToken
    },
    companionTracks,
    today: todaySnap,
    blocks,
    energyTide: computeEnergyTide(s, dateKey)
  };
  if (includePrivateText) {
    snap.notesCount = s === state
      ? getLiveNoteKeyCount(s)
      : (opts?.notes ? typedValues(opts.notes).filter((n) => n && n.body && n.body.trim()).length : 0);
  }
  return snap;
}

export function getCrossMidnightSpillover(
  s: ReadonlyWorkspaceState | null | undefined,
  dateKey: IsoDateKey
): CrossMidnightSpillover | null {
  const dayDt = parseIsoDate(dateKey);
  if (!dayDt) return null;
  const prevKey = dateKeyOffset(dateKey, -1);
  const prevDay = s?.days?.[prevKey];
  const prevInscribed = getInscribedFocusBlocks(prevDay);
  const latest = prevInscribed[0];
  if (!latest) return null;
  const cut = sanitizeDayCutoff(s?.config?.dayCutoffMin);
  if (cut > 0) dayDt.setHours(Math.floor(cut / 60), cut % 60, 0, 0);
  const dayStartMs = dayDt.getTime();
  if (typeof latest.endAt !== 'number' || !Number.isFinite(latest.endAt) || latest.endAt <= dayStartMs) return null;
  const overMin = Math.min(360, Math.max(1, Math.round((latest.endAt - dayStartMs) / 60000)));
  return { prevDateKey: prevKey, block: latest, startMin: cut, endMin: Math.min(1440 + cut, cut + overMin) };
}

function getCalendarEventDaySpan(
  evt: ReadonlyCalendarEvent | null | undefined,
  dateKey: IsoDateKey
): { startMin: number; endMin: number } | null {
  if (!evt || evt.timeMode !== 'interval' || !Number.isInteger(evt.startMin) || !Number.isInteger(evt.endMin)) return null;
  if (!isValidIsoDate(dateKey) || !evt.startDate) return null;
  const endDate = evt.endDate || evt.startDate;
  if (evt.startDate > dateKey || endDate < dateKey) return null;
  const startMin = evt.startDate < dateKey ? 0 : Math.max(0, Math.min(1439, evt.startMin));
  const endMin = endDate > dateKey ? 1440 : Math.max(0, Math.min(1440, evt.endMin));
  if (endMin <= startMin) return null;
  return { startMin, endMin };
}

export function getDaylineEventSpans(
  s: ReadonlyWorkspaceState | null | undefined,
  dateKey: IsoDateKey,
  proj: Pick<DayProjection, 'events'> | null = null
): DaylineEventSpan[] {
  const cut = sanitizeDayCutoff(s?.config?.dayCutoffMin);
  const spans: DaylineEventSpan[] = [];
  const todayEvts = Array.isArray(proj?.events)
    ? proj.events
    : expandCalendarRange(s?.calendar, dateKey, dateKey);
  for (const evt of todayEvts) {
    const span = getCalendarEventDaySpan(evt, dateKey);
    if (!span) continue;
    const startMin = cut > 0 ? Math.max(cut, span.startMin) : span.startMin;
    if (span.endMin > startMin) spans.push({ evt, startMin, endMin: span.endMin });
  }
  if (cut > 0 && isValidIsoDate(dateKey)) {
    const nextKey = dateKeyOffset(dateKey, 1);
    for (const evt of expandCalendarRange(s?.calendar, nextKey, nextKey)) {
      const nextSpan = getCalendarEventDaySpan(evt, nextKey);
      if (!nextSpan || nextSpan.startMin >= cut) continue;
      const clippedEnd = Math.min(cut, nextSpan.endMin);
      if (clippedEnd > nextSpan.startMin) {
        spans.push({ evt, startMin: 1440 + nextSpan.startMin, endMin: 1440 + clippedEnd });
      }
    }
  }
  return spans;
}

export function getDaylinePointMarkers(
  s: ReadonlyWorkspaceState | null | undefined,
  dateKey: IsoDateKey,
  proj: Pick<DayProjection, 'events'> | null = null
): DaylinePointMarker[] {
  const cut = sanitizeDayCutoff(s?.config?.dayCutoffMin);
  const points: DaylinePointMarker[] = [];
  const pushPoint = (evt: ReadonlyCalendarOccurrence, timeMin: number): void => {
    const g = (evt.goalId && s) ? findGoalById(evt.goalId, s) : null;
    points.push({
      evt,
      timeMin,
      accentToken: g ? sanitizeAccentToken(g.accentToken, g.kind) : 'slate',
      goalName: g ? g.name : ''
    });
  };
  const todayEvts = Array.isArray(proj?.events)
    ? proj.events
    : expandCalendarRange(s?.calendar, dateKey, dateKey);
  for (const evt of todayEvts) {
    if (!evt || evt.timeMode !== 'point' || !Number.isInteger(evt.startMin)) continue;
    if (cut > 0 && evt.startMin < cut) continue;
    pushPoint(evt, evt.startMin);
  }
  if (cut > 0 && isValidIsoDate(dateKey)) {
    const nextKey = dateKeyOffset(dateKey, 1);
    for (const evt of expandCalendarRange(s?.calendar, nextKey, nextKey)) {
      if (!evt || evt.timeMode !== 'point' || !Number.isInteger(evt.startMin)) continue;
      if (evt.startMin >= cut) continue;
      pushPoint(evt, 1440 + evt.startMin);
    }
  }
  points.sort((a, b) => (a.timeMin - b.timeMin) || String(a.evt.id).localeCompare(String(b.evt.id)));
  return points;
}

export function computeEffectiveDayWindow(
  s: ReadonlyWorkspaceState | null | undefined,
  dateKey: IsoDateKey,
  proj: Pick<DayProjection, 'inscribedBlocks' | 'restBlocks' | 'plannedBlocks' | 'events'> | null | undefined,
  liveSeg: { startMin: number; endMin: number } | null = null,
  spillover: { startMin: number; endMin: number } | null = null,
  nowMin: number | null = null
): { startMin: number; endMin: number } {
  const cut = sanitizeDayCutoff(s?.config?.dayCutoffMin);
  const maxEnd = 1440 + cut;
  const baseWin = sanitizeDayWindow(s?.config?.dayWindow, cut);
  let startMin = baseWin.dayStartMin;
  let endMin = baseWin.dayEndMin;
  const includeRange = (a: number, b: number): void => {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return;
    if (a < startMin) startMin = Math.max(0, Math.floor(a / 60) * 60);
    if (b > endMin) endMin = Math.min(maxEnd, Math.ceil(b / 60) * 60);
  };
  for (const blk of (proj?.inscribedBlocks || [])) {
    const iv = getBlockDayInterval(blk, dateKey, cut);
    if (iv) includeRange(iv.startMin, iv.endMin);
  }
  for (const blk of (proj?.restBlocks || [])) {
    const iv = getBlockDayInterval(blk, dateKey, cut);
    if (iv) includeRange(iv.startMin, iv.endMin);
  }
  for (const blk of (proj?.plannedBlocks || [])) {
    const iv = getBlockDayInterval(blk, dateKey, cut);
    if (iv) includeRange(iv.startMin, iv.endMin);
  }
  for (const span of getDaylineEventSpans(s, dateKey, proj || null)) {
    includeRange(span.startMin, span.endMin);
  }
  for (const pt of getDaylinePointMarkers(s, dateKey, proj || null)) {
    includeRange(pt.timeMin, Math.min(maxEnd, pt.timeMin + 1));
  }
  if (liveSeg) includeRange(liveSeg.startMin, liveSeg.endMin);
  if (spillover) includeRange(spillover.startMin, spillover.endMin);
  if (typeof nowMin === 'number' && Number.isFinite(nowMin)) {
    includeRange(Math.max(0, Math.min(maxEnd - 1, nowMin)), Math.min(maxEnd, Math.max(1, nowMin + 1)));
  }
  if (endMin - startMin < 60) endMin = Math.min(maxEnd, startMin + 60);
  return { startMin, endMin };
}

const GOAL_STATUS_META: Record<GoalStatus, GoalStatusMetaEntry> = {
  active: { key: 'active', badgeClass: 'is-active', glyph: '●', label: 'Active' },
  planned: { key: 'planned', badgeClass: 'is-planned', glyph: '○', label: 'Planned' },
  paused: { key: 'paused', badgeClass: 'is-paused', glyph: '❚❚', label: 'Paused' },
  completed: { key: 'completed', badgeClass: 'is-completed', glyph: '✓', label: 'Completed' },
  retired: { key: 'retired', badgeClass: 'is-retired', glyph: '—', label: 'Retired' }
};

export function getGoalStatusMeta(status: GoalStatus): GoalStatusMetaEntry {
  return GOAL_STATUS_META[status] || GOAL_STATUS_META.planned;
}

function createBlockAgg(domains: readonly ReadonlyDomainRecord[] | null | undefined): BlockAggregator {
  return {
    domNames: new Map<DomainId, string>((domains || []).map((d) => [d.id, d.name])),
    domMins: new Map<DomainId, number>(),
    hourMins: new Array<number>(24).fill(0),
    activeDayKeys: new Set<IsoDateKey>(),
    totalMinutes: 0,
    totalBlocks: 0
  };
}

function recordAggBlock(agg: BlockAggregator, dateKey: IsoDateKey, blk: ReadonlyInscribedFocusBlock): void {
  const mins = Math.max(0, Number(blk.actualMin) || 0);
  agg.totalMinutes += mins;
  if (blk.source !== 'partial') agg.totalBlocks += 1;
  agg.activeDayKeys.add(dateKey);
  const hr = parseBlockHour(blk);
  if (hr !== null && hr >= 0 && hr < 24) agg.hourMins[hr] = (agg.hourMins[hr] ?? 0) + mins;
  if (blk.domainId) agg.domMins.set(blk.domainId, (agg.domMins.get(blk.domainId) || 0) + mins);
}

function finalizeBlockAgg(agg: BlockAggregator): FinalizedBlockAgg {
  let peakHour: number | null = null;
  for (let h = 0; h < 24; h += 1) {
    const cur = agg.hourMins[h] ?? 0;
    const best = peakHour !== null ? (agg.hourMins[peakHour] ?? 0) : 0;
    if (cur > 0 && (peakHour === null || cur > best)) peakHour = h;
  }
  const topDomains: PattaSnapshotDomain[] = Array.from(agg.domMins.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([id, minutes]) => ({ id, name: agg.domNames.get(id) || 'Core Focus', minutes }));
  return {
    totalMinutes: agg.totalMinutes,
    totalBlocks: agg.totalBlocks,
    activeDays: agg.activeDayKeys.size,
    peakHour,
    topDomains
  };
}

function resolveCycleWeekWindow(cycle: Pick<DeepReadonly<TrackCycle>, 'startDate' | 'endDate'>, todayIso: IsoDateKey): CycleWeekWindow {
  const startBound: IsoDateKey | null = isValidIsoDate(cycle.startDate) ? cycle.startDate : null;
  const endBound: IsoDateKey | null = isValidIsoDate(cycle.endDate) ? cycle.endDate : null;
  const todayDn = civilDayNumber(todayIso) ?? civilDayNumber(localDateKey()) ?? 0;
  const wkStartDn = getMondayDayNum(todayDn);
  return { startBound, endBound, wkStartDn, wkStart: dayNumToIso(wkStartDn), wkEnd: dayNumToIso(wkStartDn + 6) };
}

const goalCompletionCache: {
  stateRef: ReadonlyWorkspaceState | null;
  daysRef: DeepReadonly<DaysMap> | null;
  rev: string;
  dayCount: number;
  byGoal: Map<GoalId, { domSig: string; stats: GoalCompletionStats }>;
} = { stateRef: null, daysRef: null, rev: '', dayCount: -1, byGoal: new Map() };

export function resetSelectorCaches(): void {
  energyTideCache.stateRef = null;
  energyTideCache.rev = '';
  energyTideCache.dayCount = -1;
  energyTideCache.todayIso = '';
  energyTideCache.value = null;
  goalCompletionCache.stateRef = null;
  goalCompletionCache.daysRef = null;
  goalCompletionCache.rev = '';
  goalCompletionCache.dayCount = -1;
  goalCompletionCache.byGoal.clear();
}

export function computeGoalCompletionStats(
  s: ReadonlyWorkspaceState | null | undefined,
  goal: ReadonlyGoalRecord | null | undefined
): GoalCompletionStats {
  if (!goal || !goal.id) {
    return { totalMinutes: 0, totalBlocks: 0, activeDays: 0, peakHour: null, topDomains: [], referencedBlocks: 0, referencedDomainIds: new Set() };
  }
  const daysObj = s?.days || {};
  const dayCount = Object.keys(daysObj).length;
  const rev = getCacheRevToken(s, ['days', 'goals']);
  if (
    goalCompletionCache.stateRef !== s
    || goalCompletionCache.daysRef !== daysObj
    || goalCompletionCache.rev !== rev
    || goalCompletionCache.dayCount !== dayCount
  ) {
    goalCompletionCache.stateRef = s ?? null;
    goalCompletionCache.daysRef = daysObj;
    goalCompletionCache.rev = rev;
    goalCompletionCache.dayCount = dayCount;
    goalCompletionCache.byGoal.clear();
  }
  const goalId = goal.id;
  const domSig = (goal.domains || []).map((d) => `${d.id}:${d.name}`).join('|');
  const cached = goalCompletionCache.byGoal.get(goalId);
  if (cached && cached.domSig === domSig) return cached.stats;

  const agg = createBlockAgg(goal.domains);
  const referencedDomainIds = new Set<DomainId>();
  let referencedBlocks = 0;

  for (const [dateKey, day] of typedEntries(daysObj)) {
    if (!isValidIsoDate(dateKey) || !day || !Array.isArray(day.blocks)) continue;
    for (const blk of day.blocks) {
      if (!blk || blk.kind !== 'focus' || blk.goalId !== goalId) continue;
      referencedBlocks += 1;
      if (blk.domainId) referencedDomainIds.add(blk.domainId);
      if (blk.state !== 'inscribed') continue;
      recordAggBlock(agg, dateKey, blk);
    }
  }

  const stats: GoalCompletionStats = {
    ...finalizeBlockAgg(agg),
    referencedBlocks,
    referencedDomainIds
  };
  goalCompletionCache.byGoal.set(goalId, { domSig, stats });
  return stats;
}

export function getActiveTrackCycle(track: ReadonlyGoalRecord | null | undefined): DeepReadonly<TrackCycle> | null {
  if (!track || track.kind !== 'track' || !Array.isArray(track.cycles) || track.cycles.length === 0) return null;
  return track.cycles.find((cy) => cy && cy.status === 'active') || null;
}

export function countTrackWeekDays(
  s: ReadonlyWorkspaceState | null | undefined,
  trackId: GoalId,
  cycle: DeepReadonly<TrackCycle> | null | undefined,
  todayIso: IsoDateKey = activeDateKey
): number {
  if (!trackId || !cycle) return 0;
  const daysObj = s?.days;
  if (!daysObj) return 0;
  const { startBound, endBound, wkStartDn } = resolveCycleWeekWindow(cycle, todayIso);
  let weekDays = 0;
  for (let i = 0; i < 7; i += 1) {
    const dk = dayNumToIso(wkStartDn + i);
    if ((startBound && dk < startBound) || (endBound && dk > endBound)) continue;
    const blocks = daysObj[dk]?.blocks;
    if (!Array.isArray(blocks) || blocks.length === 0) continue;
    for (let j = 0; j < blocks.length; j += 1) {
      const blk = blocks[j];
      if (blk && blk.kind === 'focus' && blk.goalId === trackId && blk.state === 'inscribed') {
        weekDays += 1;
        break;
      }
    }
  }
  return weekDays;
}

export function computeCycleStats(
  s: ReadonlyWorkspaceState | null | undefined,
  track: ReadonlyGoalRecord | null | undefined,
  cycle: DeepReadonly<TrackCycle> | null | undefined,
  todayIso: IsoDateKey = activeDateKey
): TrackCycleStats {
  if (!track || !track.id || !cycle) {
    return { totalMinutes: 0, totalBlocks: 0, activeDays: 0, peakHour: null, topDomains: [], weekDays: 0, weekBlocks: 0 };
  }
  const { startBound, endBound, wkStart, wkEnd } = resolveCycleWeekWindow(cycle, todayIso);
  const agg = createBlockAgg(track.domains);
  const weekDayKeys = new Set<IsoDateKey>();
  let weekBlocks = 0;

  for (const [dateKey, day] of typedEntries(s?.days)) {
    if (!isValidIsoDate(dateKey) || !day || !Array.isArray(day.blocks)) continue;
    const inCycle = (!startBound || dateKey >= startBound) && (!endBound || dateKey <= endBound);
    const inWeek = dateKey >= wkStart && dateKey <= wkEnd && (!startBound || dateKey >= startBound) && (!endBound || dateKey <= endBound);
    if (!inCycle && !inWeek) continue;
    for (const blk of day.blocks) {
      if (!blk || blk.kind !== 'focus' || blk.goalId !== track.id || blk.state !== 'inscribed') continue;
      if (inCycle) recordAggBlock(agg, dateKey, blk);
      if (inWeek) {
        weekDayKeys.add(dateKey);
        if (blk.source !== 'partial') weekBlocks += 1;
      }
    }
  }

  return {
    ...finalizeBlockAgg(agg),
    weekDays: weekDayKeys.size,
    weekBlocks
  };
}

export function findLastTouchedDomainForGoal(
  s: ReadonlyWorkspaceState | null | undefined,
  goal: ReadonlyGoalRecord | null | undefined
): ReadonlyDomainRecord | null {
  if (!goal || !isReadonlyArray(goal.domains) || goal.domains.length === 0) return null;
  const domById = new Map<DomainId, ReadonlyDomainRecord>(goal.domains.map((d) => [d.id, d]));
  let bestDate = '';
  let bestTs = -1;
  let bestDomId: DomainId | null = null;
  for (const [dk, rec] of typedEntries(s?.days)) {
    if (!rec || !Array.isArray(rec.blocks) || rec.blocks.length === 0) continue;
    if (bestDate && dk < bestDate) continue;
    if (!isValidIsoDate(dk)) continue;
    for (const blk of rec.blocks) {
      if (!blk || blk.kind !== 'focus' || blk.state !== 'inscribed') continue;
      if (blk.goalId !== goal.id || !blk.domainId || !domById.has(blk.domainId)) continue;
      const ts = blk.endAt || blk.startAt || 0;
      if (dk > bestDate || ts > bestTs) {
        bestDate = dk;
        bestTs = ts;
        bestDomId = blk.domainId;
      }
    }
  }
  if (bestDomId) return domById.get(bestDomId) || null;
  const hasDomNote = (d: ReadonlyDomainRecord): boolean => hasLiveNoteKey(s, domainNoteKey(d.id));
  const withNote = goal.domains.find((d) => !d.archived && hasDomNote(d))
    || goal.domains.find((d) => hasDomNote(d));
  if (withNote) return withNote;
  return getActiveDomains(goal)[0] || goal.domains[0] || null;
}

export function getCompletedArchivePlates(s: ReadonlyWorkspaceState = state): CompletedArchivePlate[] {
  const plates: CompletedArchivePlate[] = [];
  for (const g of (s?.goals || [])) {
    const accentToken = sanitizeAccentToken(g.accentToken, g.kind);
    if (g.kind === 'goal' && g.status === 'completed') {
      const snap = g.pattaSnapshot || computeGoalCompletionStats(s, g);
      plates.push({
        id: `plate_goal_${g.id}`,
        kind: 'goal',
        goalId: g.id,
        title: g.name,
        subtitle: 'Completed Goal',
        accentToken,
        closedAt: g.closedAt || g.updatedAt || 0,
        snapshot: {
          totalMinutes: snap.totalMinutes || 0,
          totalBlocks: snap.totalBlocks || 0,
          activeDays: snap.activeDays || 0,
          peakHour: snap.peakHour ?? null,
          topDomains: Array.isArray(snap.topDomains) ? [...snap.topDomains] : [],
          reflection: 'reflection' in snap ? (snap.reflection || '') : ''
        }
      });
    }
    if (g.kind === 'track' && Array.isArray(g.cycles)) {
      for (const cy of g.cycles) {
        if (!cy || cy.status !== 'closed' || !cy.pattaSnapshot) continue;
        plates.push({
          id: `plate_cycle_${g.id}_${cy.id}`,
          kind: 'cycle',
          goalId: g.id,
          cycleId: cy.id,
          title: `${g.name} · ${cy.name}`,
          subtitle: `Closed Track Cycle (${cy.weeklyTargetDays}d/wk · ${cy.weeklyTargetBlocks} blk/wk)`,
          accentToken,
          closedAt: cy.closedAt || g.updatedAt || 0,
          snapshot: { ...cy.pattaSnapshot, topDomains: [...cy.pattaSnapshot.topDomains] }
        });
      }
    }
  }
  plates.sort((a, b) => (b.closedAt - a.closedAt) || a.title.localeCompare(b.title));
  return plates;
}

export function getWarmPauseCuesForDate(
  s: ReadonlyWorkspaceState | null | undefined,
  dateKey: IsoDateKey,
  todayIso: IsoDateKey = activeDateKey
): WarmPauseCue[] {
  if (!isValidIsoDate(dateKey)) return [];
  const cues: WarmPauseCue[] = [];
  for (const g of (s?.goals || [])) {
    if (!g || g.status !== 'paused' || !g.pauseState?.resumeDate) continue;
    const rd = g.pauseState.resumeDate;
    const matchesExact = rd === dateKey;
    const matchesDueToday = dateKey === todayIso && rd < todayIso;
    if (!matchesExact && !matchesDueToday) continue;
    const lastDom = findLastTouchedDomainForGoal(s, g);
    cues.push({
      goalId: g.id,
      goalName: g.name,
      kind: g.kind,
      accentToken: sanitizeAccentToken(g.accentToken, g.kind),
      resumeDate: rd,
      isOverdueDue: matchesDueToday,
      note: g.pauseState.note || '',
      lastDomainId: lastDom?.id ?? null,
      lastDomainName: lastDom?.name || ''
    });
  }
  return cues;
}

export function getCurrentGoalPhase(
  goal: ReadonlyGoalRecord | null | undefined,
  dateKey: IsoDateKey = localDateKey()
): CurrentGoalPhaseInfo | null {
  if (!goal || goal.kind !== 'goal' || !Array.isArray(goal.phases) || goal.phases.length === 0) return null;
  for (let i = 0; i < goal.phases.length; i += 1) {
    const p = goal.phases[i];
    if (!p) continue;
    const afterStart = !p.startDate || p.startDate <= dateKey;
    const beforeEnd = !p.endDate || p.endDate >= dateKey;
    if ((p.startDate || p.endDate) && afterStart && beforeEnd) {
      return { phase: p, index: i, total: goal.phases.length };
    }
  }
  return null;
}

export function getGoalPhaseHorizonMarkers(
  s: ReadonlyWorkspaceState | null | undefined,
  startIso: IsoDateKey,
  endIso: IsoDateKey
): Array<TargetDayCue | ResumeDayCue | PhaseDayCue> {
  const markers: Array<TargetDayCue | ResumeDayCue | PhaseDayCue> = [];
  if (!isValidIsoDate(startIso) || !isValidIsoDate(endIso) || endIso < startIso) return markers;
  for (const g of (s?.goals || [])) {
    if (isGoalTerminal(g)) continue;
    const accentToken = sanitizeAccentToken(g.accentToken, g.kind);
    if (g.targetDate && g.targetDate >= startIso && g.targetDate <= endIso) {
      markers.push({ dateKey: g.targetDate, kind: 'target', goalId: g.id, goalName: g.name, accentToken, label: g.name });
    }
    if (g.status === 'paused' && g.pauseState?.resumeDate && g.pauseState.resumeDate >= startIso && g.pauseState.resumeDate <= endIso) {
      markers.push({ dateKey: g.pauseState.resumeDate, kind: 'resume', goalId: g.id, goalName: g.name, accentToken, label: g.name, pauseNote: g.pauseState.note || '' });
    }
    if (g.kind === 'goal' && Array.isArray(g.phases)) {
      for (const p of g.phases) {
        if (p.startDate && p.startDate >= startIso && p.startDate <= endIso) {
          markers.push({ dateKey: p.startDate, kind: 'phase', edge: 'start', goalId: g.id, goalName: g.name, accentToken, phaseId: p.id, label: p.name });
        }
        if (p.endDate && p.endDate !== p.startDate && p.endDate >= startIso && p.endDate <= endIso) {
          markers.push({ dateKey: p.endDate, kind: 'phase', edge: 'end', goalId: g.id, goalName: g.name, accentToken, phaseId: p.id, label: p.name });
        }
      }
    }
  }
  markers.sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.kind.localeCompare(b.kind));
  return markers;
}
