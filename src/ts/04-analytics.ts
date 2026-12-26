/* =========================================================================
 * 2C. 7-DAY LEDGER & LONGITUDINAL INSIGHTS ENGINE
 * ========================================================================= */
import {
  DAY_MODES,
  DEFAULT_RHYTHM_WEEK,
  STALE_THRESHOLD_DAYS,
  WEEKDAYS,
  getVoiceCopy
} from './01-constants';
import {
  civilDayNumber,
  dateKeyOffset,
  dayNumToIso,
  daysBetweenIso,
  formatDurationCompact,
  getCivilWeekday,
  getShortMonthName,
  getShortWeekdayName,
  isOneOf,
  isValidIsoDate,
  isValidRating,
  localDateKey,
  parseBlockHour,
  parseIsoParts,
  timestampToLocalDayMin,
  toLogicalDayMin
} from './02a-utils-pure';
import type { IsoParts } from './02a-utils-pure';
import {
  createDefaultRhythmProfile,
  getFrictionRules,
  getHighFrictionMin,
  getRailModules,
  sanitizeDayCutoff,
  sanitizeFloorUnit
} from './03-schema';
import {
  getCacheRevToken,
  resolveBlockLabels
} from './03a-store';
import {
  buildWorkspaceSnapshot,
  computeEnergyTide,
  computeScheduledModeFloor,
  findRhythmSeasonForDate,
  getActiveDomains,
  getActiveFocusGoalIds,
  getActiveGoal,
  getDayFloorProgress,
  getDaySummary,
  isDayFloorMet,
  resolveDayRhythm
} from './03c-selectors';
import type { DayFloorProgress } from './03c-selectors';
import type {
  AccentToken,
  DayMode,
  DayRecord,
  DaySummary,
  DomainId,
  DomainRecord,
  EnergyTide,
  FloorUnit,
  GoalId,
  GoalKind,
  GoalRecord,
  GoalStatus,
  IsoDateKey,
  Posture,
  ResolvedDayRhythm,
  WeekdayKey,
  WorkspaceSnapshot,
  WorkspaceState
} from './types/index';

export interface CivilDayInspection {
  key: IsoDateKey;
  parts: IsoParts | null;
  jsDow: number;
  rec: DayRecord | null;
  sum: DaySummary;
  rhythm: ResolvedDayRhythm;
  prog: DayFloorProgress;
}

export interface LedgerDayItem {
  key: IsoDateKey;
  isToday: boolean;
  dow: string;
  dayNum: number;
  blocks: number;
  floor: number;
  floorUnit: FloorUnit;
  done: number;
  focusMinutes: number;
  isRestDay: boolean;
  floorMet: boolean;
  hasActivity: boolean;
  napFree: boolean;
  recoveryWins: number;
}

export interface HeatmapDayItem {
  key: IsoDateKey;
  dow: number;
  monthShort: string;
  dayNum: number;
  isToday: boolean;
  blocks: number;
  done: number;
  floor: number;
  floorUnit: FloorUnit;
  minutes: number;
  isRestDay: boolean;
  floorMet: boolean;
  level: number;
  napFree: boolean | null;
  recoveryWins: number;
  avgRating: number | null;
  headline: string;
}

export interface BaselineDayItem {
  key: IsoDateKey;
  dowShort: string;
  monthShort: string;
  dayNum: number;
  isToday: boolean;
  blocks: number;
  done: number;
  minutes: number;
  floor: number;
  floorUnit: FloorUnit;
  isRestDay: boolean;
  floorMet: boolean;
}

export interface WeekRecapBucket {
  minutes: number;
  blocks: number;
  floorsMet: number;
  activeDays: number;
  restDays: number;
}

export interface WeeklyRecap {
  thisWeek: WeekRecapBucket;
  prevWeek: WeekRecapBucket;
  deltaMinutes: number;
  deltaFloors: number;
}

export interface UsualBand {
  ready: boolean;
  sampleDays: number;
  p25: number | null;
  p50: number | null;
  p75: number | null;
  weekAvgMin: number;
  status: 'building' | 'idle' | 'above' | 'below' | 'inside';
}

export interface DomainStalenessItem {
  id: DomainId;
  name: string;
  defaultPosture: Posture;
  lastKey: IsoDateKey | null;
  daysAgo: number | null;
  isUnstarted: boolean;
  isStale: boolean;
}

export interface GoalAllocItem {
  id: string;
  name: string;
  kind: GoalKind;
  status: GoalStatus;
  accentToken: AccentToken;
  minutes: number;
  blocks: number;
}

export interface DomainAllocItem {
  id: string;
  domainId: string;
  goalId: string;
  goalName: string;
  name: string;
  minutes: number;
  blocks: number;
  ratingSum: number;
  ratingCount: number;
  avgRating: number | null;
}

export interface HourBucketItem {
  idx: number;
  label: string;
  span: string;
  focus: number;
  recovery: number;
  minutes: number;
  ratingSum: number;
  ratingCount: number;
  avgRating: number | null;
}

export interface CorrelationStatBucket {
  days: number;
  blocks: number;
  minutes: number;
}

export interface RatingBucketSummary {
  count: number;
  avg: number | null;
}

export interface WeekdayProfileItem {
  key: WeekdayKey;
  short: string;
  name: string;
  days: number;
  targetDays: number;
  activeDays: number;
  floorsMet: number;
  minutes: number;
  blocks: number;
  scheduledMode: DayMode;
  configuredFloor: number;
  configuredUnit: FloorUnit;
  isCustomFloor: boolean;
  avgMinutes: number;
  avgBlocks: number;
  floorHitPct: number | null;
}

export interface RecentHeadlineItem {
  key: IsoDateKey;
  headline: string;
  blocks: number;
  done: number;
  floor: number;
  floorUnit: FloorUnit;
  minutes: number;
  isRestDay: boolean;
  floorMet: boolean;
  avgRating: number | null;
}

export interface PeriodSynthesisContext {
  totalBlocks: number;
  totalMinutes: number;
  avgBlockMin: number;
  cuesActiveDays: number;
  floorMetDays: number;
  activeGoal: GoalRecord;
  goalAlloc: GoalAllocItem[];
  sessionMinsTotal: number;
  weeklyRecap: WeeklyRecap;
  napFreeStat: CorrelationStatBucket;
  napTakenStat: CorrelationStatBucket;
  bestQualityHour: HourBucketItem | null;
  qualCount: number;
  staleness: DomainStalenessItem[];
}

export interface PeriodSynthesis {
  text: string;
  tone: 'neutral' | 'sage' | 'terra';
}

export interface InsightsResult {
  rangeKey: string;
  startKey: IsoDateKey;
  todayIso: IsoDateKey;
  spanDays: number;
  totalMinutes: number;
  totalBlocks: number;
  totalStanding: number;
  seatedBlocks: number;
  standingMinutes: number;
  seatedMinutes: number;
  totalRecoveryWins: number;
  engagedDays: number;
  floorTargetDays: number;
  floorMetDays: number;
  floorHitPct: number | null;
  currentStreak: number;
  bestStreak: number;
  goalAlloc: GoalAllocItem[];
  domainAlloc: DomainAllocItem[];
  sessionMinsTotal: number;
  heatmapDays: HeatmapDayItem[];
  heatSpan: 30 | 90;
  heatFloorsMet: number;
  hourBuckets: HourBucketItem[];
  correlations: {
    napFree: CorrelationStatBucket;
    napTaken: CorrelationStatBucket;
    highFric: CorrelationStatBucket;
    lowFric: CorrelationStatBucket;
  };
  avgBlockMin: number;
  partialCount: number;
  sourceMix: {
    timer: { count: number; minutes: number };
    manual: { count: number; minutes: number };
    recovery: { count: number; minutes: number };
  };
  weeklyRecap: WeeklyRecap;
  usualBand: UsualBand;
  last14Days: BaselineDayItem[];
  weekdayProfile: WeekdayProfileItem[];
  recentHeadlines: RecentHeadlineItem[];
  focusQuality: {
    ratedCount: number;
    avgRating: number | null;
    dist: number[];
    byPosture: { standing: RatingBucketSummary; seated: RatingBucketSummary };
    byNap: { napFree: RatingBucketSummary; napTaken: RatingBucketSummary };
    bySource: { timer: RatingBucketSummary; manual: RatingBucketSummary; recovery: RatingBucketSummary };
    byDomain: DomainAllocItem[];
    bestHour: HourBucketItem | null;
  };
  plannedActual: {
    inscribedCount: number;
    plannedMinutes: number;
    actualMinutes: number;
    varianceMinutes: number;
    completionRatioPct: number | null;
    overtimeCount: number;
    overtimeMinutes: number;
    sketchedDone: number;
    sketchedPendingPast: number;
    sketchedAdherencePct: number | null;
    avgStartShiftMin: number | null;
    restBlocksCount: number;
    restMinutesTotal: number;
  };
  energyTide: EnergyTide;
  workspaceSnapshot: WorkspaceSnapshot;
  staleness: DomainStalenessItem[];
  synthesis: PeriodSynthesis;
  activeGoal: GoalRecord;
}

const countActiveFriction = (rec: DayRecord | null | undefined, validRuleIds: Set<string> | null = null): number => {
  let count = 0;
  for (const [k, v] of Object.entries(rec?.friction || {})) {
    if (v && (!validRuleIds || validRuleIds.has(k))) count += 1;
  }
  return count;
};

function inspectCivilDay(s: WorkspaceState, dn: number): CivilDayInspection {
  const key = dayNumToIso(dn);
  const parts = parseIsoParts(key);
  const jsDow = (((dn + 4) % 7) + 7) % 7;
  const rec = s.days[key] || null;
  const sum = getDaySummary(rec);
  const rhythm = resolveDayRhythm(s, key, rec);
  const prog = getDayFloorProgress(sum, rhythm);
  return { key, parts, jsDow, rec, sum, rhythm, prog };
}

export function buildLedgerDays(s: WorkspaceState, todayIso: IsoDateKey = localDateKey()): LedgerDayItem[] {
  const out: LedgerDayItem[] = [];
  const baseDn = civilDayNumber(todayIso) ?? civilDayNumber(localDateKey()) ?? 0;
  for (let offset = 6; offset >= 0; offset -= 1) {
    const { key, parts, jsDow, rec, sum, rhythm, prog } = inspectCivilDay(s, baseDn - offset);
    const blocks = sum.blocks;
    out.push({
      key, isToday: offset === 0,
      dow: getShortWeekdayName(jsDow).slice(0, 2),
      dayNum: parts ? parts.day : 0, blocks, floor: rhythm.floor, floorUnit: rhythm.unit,
      done: prog.done,
      focusMinutes: sum.focusMinutes,
      isRestDay: rhythm.isZeroRest,
      floorMet: Boolean(rec) && prog.met,
      hasActivity: blocks > 0 || sum.focusMinutes > 0,
      napFree: rec ? rec.napFree : (offset === 0),
      recoveryWins: sum.recoveryWins
    });
  }
  return out;
}

export function isDayEngaged(rec: DayRecord | null | undefined, validRuleIds: Set<string> | null = null): boolean {
  if (!rec) return false;
  const sum = getDaySummary(rec);
  return sum.blocks > 0 || sum.focusMinutes > 0 || rec.napFree === false || countActiveFriction(rec, validRuleIds) > 0 || Boolean(rec.headline);
}

function computePercentile(sortedNums: readonly number[], p: number): number | null {
  if (!Array.isArray(sortedNums) || sortedNums.length === 0) return null;
  const first = sortedNums[0];
  if (first === undefined) return null;
  if (sortedNums.length === 1) return first;
  const idx = (sortedNums.length - 1) * Math.min(1, Math.max(0, p));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const loVal = sortedNums[lo] ?? first;
  if (lo === hi) return loVal;
  const hiVal = sortedNums[hi] ?? loVal;
  return loVal + (hiVal - loVal) * (idx - lo);
}

function summarizeRatingBucket(bucket: { sum: number; count: number }): RatingBucketSummary {
  return {
    count: bucket.count,
    avg: bucket.count > 0 ? Math.round((bucket.sum / bucket.count) * 10) / 10 : null
  };
}

function isGapAllZeroRest(s: WorkspaceState, startIso: IsoDateKey, endIso: IsoDateKey): boolean {
  const gap = daysBetweenIso(startIso, endIso);
  if (gap === null || gap <= 1) return gap === 1;
  let probe = dateKeyOffset(startIso, 1);
  while (probe && probe < endIso) {
    const rec = s.days[probe] || null;
    if (!resolveDayRhythm(s, probe, rec).isZeroRest) return false;
    probe = dateKeyOffset(probe, 1);
  }
  return true;
}

function computeFloorStreaks(
  s: WorkspaceState,
  allDayKeys: readonly IsoDateKey[],
  todayIso: IsoDateKey
): { currentStreak: number; bestStreak: number } {
  let bestStreak = 0;
  let runStreak = 0;
  let prevMetKey: IsoDateKey | null = null;
  let earliestMetKey: IsoDateKey | null = null;
  for (const k of allDayKeys) {
    if (k > todayIso) break;
    const rec = s.days[k];
    if (!rec) continue;
    if (!isDayFloorMet(getDaySummary(rec), resolveDayRhythm(s, k, rec))) continue;
    if (!earliestMetKey) earliestMetKey = k;
    if (prevMetKey && isGapAllZeroRest(s, prevMetKey, k)) runStreak += 1;
    else runStreak = 1;
    if (runStreak > bestStreak) bestStreak = runStreak;
    prevMetKey = k;
  }

  let currentStreak = 0;
  if (earliestMetKey) {
    const todayRec = s.days[todayIso] || null;
    const todayMet = Boolean(todayRec && isDayFloorMet(getDaySummary(todayRec), resolveDayRhythm(s, todayIso, todayRec)));
    if (todayMet) currentStreak = 1;
    let cursor = dateKeyOffset(todayIso, -1);
    while (cursor && cursor >= earliestMetKey) {
      const rec = s.days[cursor] || null;
      const rhythm = resolveDayRhythm(s, cursor, rec);
      if (rec && isDayFloorMet(getDaySummary(rec), rhythm)) {
        currentStreak += 1;
        cursor = dateKeyOffset(cursor, -1);
      } else if (rhythm.isZeroRest) {
        cursor = dateKeyOffset(cursor, -1);
      } else {
        break;
      }
    }
  }
  return { currentStreak, bestStreak };
}

function buildHeatmapDays(
  s: WorkspaceState,
  todayIso: IsoDateKey,
  heatSpan: number
): { hSpan: 30 | 90; heatmapDays: HeatmapDayItem[]; heatFloorsMet: number } {
  const hSpan: 30 | 90 = heatSpan === 30 ? 30 : 90;
  const heatmapDays: HeatmapDayItem[] = [];
  const baseDn = civilDayNumber(todayIso) ?? civilDayNumber(localDateKey()) ?? 0;
  let heatFloorsMet = 0;
  for (let off = hSpan - 1; off >= 0; off -= 1) {
    const { key, parts, jsDow, rec, sum, rhythm, prog } = inspectCivilDay(s, baseDn - off);
    const blocks = sum.blocks;
    const floor = rhythm.floor;
    const minutes = sum.focusMinutes;
    const floorMet = Boolean(rec && prog.met);
    if (floorMet) heatFloorsMet += 1;
    let level = 0;
    if (prog.done > 0) {
      if (floor > 0 && prog.done > floor) level = 4;
      else if (floorMet) level = 3;
      else if (floor > 0 && prog.done * 2 >= floor) level = 2;
      else level = 1;
    } else if (minutes > 0) {
      level = 1;
    }
    heatmapDays.push({
      key,
      dow: (jsDow + 6) % 7, // 0=Mon .. 6=Sun
      monthShort: parts ? getShortMonthName(parts.month) : '',
      dayNum: parts ? parts.day : 0,
      isToday: off === 0,
      blocks,
      done: prog.done,
      floor,
      floorUnit: rhythm.unit,
      minutes,
      isRestDay: rhythm.isZeroRest,
      floorMet,
      level,
      napFree: rec ? rec.napFree !== false : null,
      recoveryWins: sum.recoveryWins,
      avgRating: sum.avgRating,
      headline: rec ? (rec.headline || '') : ''
    });
  }
  return { hSpan, heatmapDays, heatFloorsMet };
}

function buildWeeklyBaseline(
  s: WorkspaceState,
  todayIso: IsoDateKey
): { last14Days: BaselineDayItem[]; weeklyRecap: WeeklyRecap; usualBand: UsualBand } {
  const last14Days: BaselineDayItem[] = [];
  const baseDn = civilDayNumber(todayIso) ?? civilDayNumber(localDateKey()) ?? 0;
  const thisWeek: WeekRecapBucket = { minutes: 0, blocks: 0, floorsMet: 0, activeDays: 0, restDays: 0 };
  const prevWeek: WeekRecapBucket = { minutes: 0, blocks: 0, floorsMet: 0, activeDays: 0, restDays: 0 };

  for (let off = 13; off >= 0; off -= 1) {
    const { key, parts, jsDow, rec, sum, rhythm, prog } = inspectCivilDay(s, baseDn - off);
    const blocks = sum.blocks;
    const minutes = sum.focusMinutes;
    const floorMet = Boolean(rec && prog.met);
    const hasFocus = minutes > 0 || blocks > 0;

    last14Days.push({
      key,
      dowShort: getShortWeekdayName(jsDow).slice(0, 2),
      monthShort: parts ? getShortMonthName(parts.month) : '',
      dayNum: parts ? parts.day : 0,
      isToday: off === 0,
      blocks,
      done: prog.done,
      minutes,
      floor: rhythm.floor,
      floorUnit: rhythm.unit,
      isRestDay: rhythm.isZeroRest,
      floorMet
    });

    const targetWk = off <= 6 ? thisWeek : prevWeek;
    targetWk.minutes += minutes;
    targetWk.blocks += blocks;
    if (floorMet) targetWk.floorsMet += 1;
    if (hasFocus) targetWk.activeDays += 1;
    if (rhythm.isZeroRest) targetWk.restDays += 1;
  }

  const deltaMinutes = thisWeek.minutes - prevWeek.minutes;
  const deltaFloors = thisWeek.floorsMet - prevWeek.floorsMet;
  const weeklyRecap: WeeklyRecap = { thisWeek, prevWeek, deltaMinutes, deltaFloors };

  const active14Mins = last14Days.filter((d) => d.minutes > 0).map((d) => d.minutes).sort((a, b) => a - b);
  let usualBand: UsualBand = { ready: false, sampleDays: active14Mins.length, p25: null, p50: null, p75: null, weekAvgMin: 0, status: 'building' };
  if (active14Mins.length >= 3) {
    const p25 = Math.round(computePercentile(active14Mins, 0.25) ?? 0);
    const p50 = Math.round(computePercentile(active14Mins, 0.50) ?? 0);
    const p75 = Math.round(computePercentile(active14Mins, 0.75) ?? 0);
    const weekAvgMin = thisWeek.activeDays > 0 ? Math.round(thisWeek.minutes / thisWeek.activeDays) : 0;
    const status: UsualBand['status'] = thisWeek.activeDays === 0
      ? 'idle'
      : (weekAvgMin > p75 ? 'above' : (weekAvgMin < p25 ? 'below' : 'inside'));
    usualBand = { ready: true, sampleDays: active14Mins.length, p25, p50, p75, weekAvgMin, status };
  }
  return { last14Days, weeklyRecap, usualBand };
}

function buildDomainStaleness(
  s: WorkspaceState,
  allDayKeys: readonly IsoDateKey[],
  todayIso: IsoDateKey,
  activeGoal: GoalRecord
): DomainStalenessItem[] {
  const lastTouchedByDomain = new Map<DomainId, IsoDateKey>();
  for (const k of allDayKeys) {
    if (k > todayIso) continue;
    const blocks = s.days[k]?.blocks;
    if (!Array.isArray(blocks)) continue;
    for (const blk of blocks) {
      if (blk && blk.kind === 'focus' && blk.state === 'inscribed' && blk.domainId) {
        lastTouchedByDomain.set(blk.domainId, k);
      }
    }
  }
  return getActiveDomains(activeGoal).map((d) => {
    const lastKey = lastTouchedByDomain.get(d.id) || null;
    const daysAgo = lastKey ? Math.max(0, daysBetweenIso(lastKey, todayIso) ?? 0) : null;
    const isUnstarted = daysAgo === null;
    const isStale = daysAgo !== null && daysAgo >= STALE_THRESHOLD_DAYS;
    return { id: d.id, name: d.name, defaultPosture: d.defaultPosture, lastKey, daysAgo, isUnstarted, isStale };
  }).sort((a, b) => {
    if (a.isStale !== b.isStale) return a.isStale ? -1 : 1;
    if (a.isUnstarted !== b.isUnstarted) return a.isUnstarted ? -1 : 1;
    return (b.daysAgo ?? -1) - (a.daysAgo ?? -1);
  });
}

function buildPeriodSynthesis(s: WorkspaceState, ctx: PeriodSynthesisContext): PeriodSynthesis {
  const {
    totalBlocks, totalMinutes, avgBlockMin, cuesActiveDays, floorMetDays,
    activeGoal, goalAlloc, sessionMinsTotal,
    weeklyRecap, napFreeStat, napTakenStat,
    bestQualityHour, qualCount, staleness
  } = ctx;
  const { thisWeek, prevWeek, deltaFloors } = weeklyRecap;
  const isMinutesUnit = sanitizeFloorUnit(s.config.floorUnit) === 'minutes';
  const vc = getVoiceCopy(s.config.voice);
  const mods = getRailModules(s);
  const synthParts: string[] = [];
  let synthTone: PeriodSynthesis['tone'] = 'neutral';
  const activeFocusIds = getActiveFocusGoalIds(s);
  const activeFocusMins = goalAlloc.reduce((acc, g) => acc + (activeFocusIds.has(g.id) ? g.minutes : 0), 0);
  const activeGoalPct = sessionMinsTotal > 0 ? Math.round((activeFocusMins / sessionMinsTotal) * 100) : null;

  if (totalMinutes === 0 && totalBlocks === 0) {
    synthParts.push(mods.cues && cuesActiveDays > 0
      ? vc.synthCuesActive(cuesActiveDays)
      : 'Quiet rear-view mirror ready — complete your first block in Focus to start building personal baselines.');
  } else if (totalBlocks === 0 && floorMetDays === 0 && !isMinutesUnit) {
    synthParts.push(`${formatDurationCompact(totalMinutes)} of partial focus logged — reach 80% of a target block to build your daily floor.`);
  } else {
    const wkTarget = Math.max(0, 7 - (thisWeek.restDays || 0));
    if (activeGoalPct !== null && activeGoalPct < 55) {
      synthTone = 'terra';
      synthParts.push(activeGoalPct === 0
        ? `All ${formatDurationCompact(sessionMinsTotal)} logged went to parked targets while ${activeGoal.name} is active`
        : `${activeFocusIds.size > 1 ? 'Active goal + companions hold' : `${activeGoal.name} holds`} ${activeGoalPct}% of logged time`);
    } else if (wkTarget === 0) {
      synthTone = 'sage';
      synthParts.push(`Intentional rest week (${formatDurationCompact(totalMinutes)} bonus focus logged)`);
    } else if (prevWeek.activeDays > 0 && deltaFloors !== 0) {
      synthTone = deltaFloors > 0 ? 'sage' : 'neutral';
      synthParts.push(`Weekly floors ${deltaFloors > 0 ? `up +${deltaFloors}d` : `down ${deltaFloors}d`} (${thisWeek.floorsMet}/${wkTarget})`);
    } else if (thisWeek.floorsMet > 0) {
      synthTone = 'sage';
      synthParts.push(`${thisWeek.floorsMet}/${wkTarget} daily floors met this week`);
    } else if (totalBlocks === 0) {
      synthParts.push(`${formatDurationCompact(totalMinutes)} focused across the window`);
    } else {
      synthParts.push(`${formatDurationCompact(totalMinutes)} across ${totalBlocks} ${totalBlocks === 1 ? 'block' : 'blocks'} (avg ${avgBlockMin}m/block)`);
    }

    if (mods.sleep && napFreeStat.days > 0 && napTakenStat.days > 0) {
      if (isMinutesUnit) {
        const diffMin = Math.round((napFreeStat.minutes / napFreeStat.days) - (napTakenStat.minutes / napTakenStat.days));
        if (diffMin >= 10) {
          if (synthTone === 'neutral') synthTone = 'sage';
          synthParts.push(`nap-free days average +${formatDurationCompact(diffMin)}/d`);
        }
      } else {
        const diff = (napFreeStat.blocks / napFreeStat.days) - (napTakenStat.blocks / napTakenStat.days);
        if (diff >= 0.3) {
          if (synthTone === 'neutral') synthTone = 'sage';
          synthParts.push(`nap-free days average +${diff.toFixed(1)} blk/d`);
        }
      }
    } else if (bestQualityHour && bestQualityHour.avgRating !== null && qualCount >= 2) {
      if (synthTone === 'neutral') synthTone = 'sage';
      synthParts.push(`sharpest focus around ${bestQualityHour.span} (${bestQualityHour.avgRating.toFixed(1)}/5)`);
    }

    const topStale = staleness.find((d) => d.isStale);
    if (topStale && topStale.daysAgo !== null) {
      synthParts.push(vc.synthRadarTop(topStale.name, topStale.daysAgo));
    }
  }
  const lastPart = synthParts[synthParts.length - 1];
  return {
    text: synthParts.join(' · ') + (lastPart && !lastPart.endsWith('.') ? '.' : ''),
    tone: synthTone
  };
}

const sortedDayKeysCache: {
  stateRef: WorkspaceState | null;
  rev: string;
  dayCount: number;
  keys: IsoDateKey[];
} = { stateRef: null, rev: '', dayCount: -1, keys: [] };

function getSortedDayKeys(s: WorkspaceState, daysRev: string, dayCount: number): IsoDateKey[] {
  if (sortedDayKeysCache.stateRef === s && sortedDayKeysCache.rev === daysRev && sortedDayKeysCache.dayCount === dayCount) {
    return sortedDayKeysCache.keys;
  }
  const keys = Object.keys(s?.days || {}).filter((k): k is IsoDateKey => isValidIsoDate(k)).sort();
  sortedDayKeysCache.stateRef = s;
  sortedDayKeysCache.rev = daysRev;
  sortedDayKeysCache.dayCount = dayCount;
  sortedDayKeysCache.keys = keys;
  return keys;
}

const insightsCache: {
  stateRef: WorkspaceState | null;
  sig: string;
  value: InsightsResult | null;
} = { stateRef: null, sig: '', value: null };

export function computeInsights(
  s: WorkspaceState,
  rangeKey: string,
  todayIso: IsoDateKey,
  heatSpan = 90
): InsightsResult {
  const mods = getRailModules(s);
  const dayCount = Object.keys(s?.days || {}).length;
  const daysRev = getCacheRevToken(s, 'days');
  const revToken = getCacheRevToken(s, ['days', 'goals', 'config', 'workspace', 'device']);
  const sig = `${revToken}|${rangeKey}|${todayIso}|${heatSpan === 30 ? 30 : 90}|${s?.config?.voice || 'calm'}|${s?.config?.dayCutoffMin ?? 0}|${s?.workspace?.activeGoalContextId || ''}|${s?.config?.floorUnit || 'blocks'}|${mods.posture ? 1 : 0}${mods.cues ? 1 : 0}${mods.sleep ? 1 : 0}|${dayCount}|${s?.goals?.length || 0}|${s?.config?.seasons?.length || 0}`;
  if (insightsCache.stateRef === s && insightsCache.sig === sig && insightsCache.value) {
    return insightsCache.value;
  }
  const allDayKeys = getSortedDayKeys(s, daysRev, dayCount);
  const earliestKey = allDayKeys[0] ?? todayIso;
  const spanDays = rangeKey === '7d' ? 7
    : rangeKey === '30d' ? 30
    : rangeKey === '90d' ? 90
    : Math.max(1, (daysBetweenIso(earliestKey, todayIso) ?? 0) + 1);
  const startKey = rangeKey === 'all' ? (earliestKey <= todayIso ? earliestKey : todayIso) : dateKeyOffset(todayIso, -(spanDays - 1));
  let windowKeys: IsoDateKey[];
  if (rangeKey === 'all') {
    windowKeys = allDayKeys.filter((k) => k >= startKey && k <= todayIso);
  } else {
    windowKeys = [];
    for (let off = spanDays - 1; off >= 0; off -= 1) {
      const k = dateKeyOffset(todayIso, -off);
      if (k && s.days[k]) windowKeys.push(k);
    }
  }

  let totalMinutes = 0;
  let totalBlocks = 0;
  let totalStanding = 0;
  let partialCount = 0;
  let partialMinutes = 0;
  let totalRecoveryWins = 0;
  let floorMetDays = 0;
  let floorTargetDays = 0;
  let engagedDays = 0;
  let cuesActiveDays = 0;
  let paInscribedCount = 0;
  let paPlannedMinutes = 0;
  let paActualMinutes = 0;
  let paOvertimeCount = 0;
  let paOvertimeMinutes = 0;
  let paSketchedDone = 0;
  let paSketchedPendingPast = 0;
  let paStartShiftSum = 0;
  let paStartShiftCount = 0;
  let restBlocksCount = 0;
  let restMinutesTotal = 0;

  const goalMap = new Map<string, GoalAllocItem>();
  const domainMap = new Map<string, DomainAllocItem>();
  const hourBuckets: HourBucketItem[] = Array.from({ length: 12 }, (_, idx) => ({
    idx,
    label: `${String(idx * 2).padStart(2, '0')}h`,
    span: `${String(idx * 2).padStart(2, '0')}:00–${String((idx * 2 + 2) % 24).padStart(2, '0')}:00`,
    focus: 0,
    recovery: 0,
    minutes: 0,
    ratingSum: 0,
    ratingCount: 0,
    avgRating: null
  }));

  const napFreeStat: CorrelationStatBucket = { days: 0, blocks: 0, minutes: 0 };
  const napTakenStat: CorrelationStatBucket = { days: 0, blocks: 0, minutes: 0 };
  const activeFrictionRuleIds = new Set<string>(getFrictionRules(s).map((r) => r.id));
  const highFricMin = getHighFrictionMin(s);
  const highFricStat: CorrelationStatBucket = { days: 0, blocks: 0, minutes: 0 };
  const lowFricStat: CorrelationStatBucket = { days: 0, blocks: 0, minutes: 0 };
  let seatedMinutes = 0;
  let standingMinutes = 0;

  const ratingDist: number[] = [0, 0, 0, 0, 0];
  let qualSum = 0;
  let qualCount = 0;
  const qualPosture = { standing: { sum: 0, count: 0 }, seated: { sum: 0, count: 0 } };
  const qualNap = { napFree: { sum: 0, count: 0 }, napTaken: { sum: 0, count: 0 } };
  const qualSource = { timer: { sum: 0, count: 0 }, manual: { sum: 0, count: 0 }, recovery: { sum: 0, count: 0 } };
  const sourceMix = {
    timer: { count: 0, minutes: 0 },
    manual: { count: 0, minutes: 0 },
    recovery: { count: 0, minutes: 0 }
  };
  const goalById = new Map<GoalId, GoalRecord>();
  const domainByKey = new Map<string, DomainRecord>();
  for (const g of s.goals) {
    goalById.set(g.id, g);
    for (const d of g.domains) domainByKey.set(`${g.id}::${d.id}`, d);
  }
  const activeSeasonNow = findRhythmSeasonForDate(s, todayIso);
  const curUnit = activeSeasonNow ? sanitizeFloorUnit(activeSeasonNow.unit) : sanitizeFloorUnit(s.config.floorUnit);
  const curProfile = activeSeasonNow || s.config.defaultRhythm || createDefaultRhythmProfile(curUnit);
  const curWeek = activeSeasonNow?.week || s.config.defaultRhythm?.week || DEFAULT_RHYTHM_WEEK;
  const weekdayEntries = WEEKDAYS.map((wd) => {
    const rawSched = curWeek[wd.key];
    const schedMode: DayMode = isOneOf(DAY_MODES, rawSched) ? rawSched : 'standard';
    const schedFloor = computeScheduledModeFloor(curProfile, curUnit, schedMode);
    return {
      key: wd.key, short: wd.short, name: wd.name,
      days: 0, targetDays: 0, activeDays: 0, floorsMet: 0, minutes: 0, blocks: 0,
      scheduledMode: schedMode,
      configuredFloor: schedFloor,
      configuredUnit: curUnit,
      isCustomFloor: schedMode !== 'standard'
    };
  });
  const weekdayMap = new Map(weekdayEntries.map((entry) => [entry.key, entry]));

  const cut = sanitizeDayCutoff(s?.config?.dayCutoffMin);
  for (const k of windowKeys) {
    const rec = s.days[k];
    if (!rec) continue;
    const sum = getDaySummary(rec);
    const fricCount = countActiveFriction(rec, activeFrictionRuleIds);
    const dayBlocks = sum.blocks;
    const dayMins = sum.focusMinutes;
    const engaged = dayBlocks > 0 || dayMins > 0 || rec.napFree === false || fricCount > 0 || Boolean(rec.headline);
    const dayRhythm = resolveDayRhythm(s, k, rec);
    const dayProg = getDayFloorProgress(sum, dayRhythm);

    totalMinutes += dayMins;
    totalBlocks += dayBlocks;
    totalStanding += sum.standingBlocks;
    totalRecoveryWins += sum.recoveryWins;

    if (fricCount > 0) cuesActiveDays += 1;

    if (engaged) {
      engagedDays += 1;
      if (!dayRhythm.isZeroRest) floorTargetDays += 1;
      if (dayProg.met) floorMetDays += 1;
      const napBucket = rec.napFree !== false ? napFreeStat : napTakenStat;
      napBucket.days += 1;
      napBucket.blocks += dayBlocks;
      napBucket.minutes += dayMins;

      const fricBucket = fricCount >= highFricMin ? highFricStat : lowFricStat;
      fricBucket.days += 1;
      fricBucket.blocks += dayBlocks;
      fricBucket.minutes += dayMins;

      const wdEntry = isValidIsoDate(k) ? weekdayMap.get(String(getCivilWeekday(k)) as WeekdayKey) : null;
      if (wdEntry) {
        wdEntry.days += 1;
        if (!dayRhythm.isZeroRest) wdEntry.targetDays += 1;
        if (dayBlocks > 0 || dayMins > 0) wdEntry.activeDays += 1;
        if (dayProg.met) wdEntry.floorsMet += 1;
        wdEntry.minutes += dayMins;
        wdEntry.blocks += dayBlocks;
      }
    }

    if (!Array.isArray(rec.blocks) || rec.blocks.length === 0) continue;
    const isPastDay = k < todayIso;
    for (const blk of rec.blocks) {
      if (!blk) continue;
      if (blk.kind === 'rest' && blk.state === 'inscribed') {
        restBlocksCount += 1;
        restMinutesTotal += Math.max(0, Number(blk.actualMin) || 0);
        continue;
      }
      if (blk.kind !== 'focus') continue;
      if (blk.state === 'anchored') {
        if (isPastDay) paSketchedPendingPast += 1;
        continue;
      }
      if (blk.state !== 'inscribed') continue;
      const mins = Math.max(0, Number(blk.actualMin) || 0);
      const pMin = Math.max(0, Number(blk.plannedMin) || 0);
      if (pMin > 0) {
        paInscribedCount += 1;
        paPlannedMinutes += pMin;
        paActualMinutes += mins;
      }
      const otMin = (pMin > 0 && mins > pMin) ? (mins - pMin) : 0;
      if (otMin > 0) {
        paOvertimeCount += 1;
        paOvertimeMinutes += otMin;
      }
      if (blk.plannedStartMin !== null && Number.isInteger(blk.plannedStartMin)) {
        paSketchedDone += 1;
        const startTs = (typeof blk.startAt === 'number' && Number.isFinite(blk.startAt) && blk.startAt > 0)
          ? blk.startAt
          : ((typeof blk.endAt === 'number' && Number.isFinite(blk.endAt) && blk.endAt > 0) ? blk.endAt - mins * 60000 : null);
        if (startTs !== null) {
          const actStart = timestampToLocalDayMin(startTs, k, cut);
          const planStart = toLogicalDayMin(blk.plannedStartMin, cut);
          if (actStart !== null) {
            paStartShiftSum += (actStart - planStart);
            paStartShiftCount += 1;
          }
        }
      }
      const labels = resolveBlockLabels(blk, s, goalById, domainByKey);
      const gKey = blk.goalId || `name:${labels.goalName}`;
      const dKey = blk.domainId || `${gKey}::${labels.domainName}`;
      const isPartial = blk.source === 'partial';
      const isRecovery = blk.source === 'recovery';
      const isManual = blk.source === 'manual';

      let gAgg = goalMap.get(gKey);
      if (!gAgg) {
        gAgg = { id: gKey, name: labels.goalName, kind: labels.goalKind, status: labels.goalStatus, accentToken: labels.accentToken, minutes: 0, blocks: 0 };
        goalMap.set(gKey, gAgg);
      }
      gAgg.minutes += mins;
      if (!isPartial) gAgg.blocks += 1;

      let dAgg = domainMap.get(dKey);
      if (!dAgg) {
        dAgg = {
          id: dKey, domainId: blk.domainId || '', goalId: blk.goalId || '',
          goalName: labels.goalName, name: labels.domainName,
          minutes: 0, blocks: 0, ratingSum: 0, ratingCount: 0, avgRating: null
        };
        domainMap.set(dKey, dAgg);
      }
      dAgg.minutes += mins;
      if (!isPartial) dAgg.blocks += 1;

      if (blk.posture === 'standing') standingMinutes += mins;
      else seatedMinutes += mins;

      const srcKey: 'timer' | 'manual' | 'recovery' = isRecovery ? 'recovery' : (isManual ? 'manual' : 'timer');
      if (isPartial) {
        partialCount += 1;
        partialMinutes += mins;
      } else {
        sourceMix[srcKey].count += 1;
        sourceMix[srcKey].minutes += mins;
      }
      const rating = isValidRating(blk.rating) ? blk.rating : null;
      if (rating !== null) {
        ratingDist[rating - 1] = (ratingDist[rating - 1] ?? 0) + 1;
        qualSum += rating;
        qualCount += 1;
        dAgg.ratingSum += rating;
        dAgg.ratingCount += 1;
        const pBucket = blk.posture === 'standing' ? qualPosture.standing : qualPosture.seated;
        pBucket.sum += rating;
        pBucket.count += 1;
        const nBucket = rec.napFree !== false ? qualNap.napFree : qualNap.napTaken;
        nBucket.sum += rating;
        nBucket.count += 1;
        qualSource[srcKey].sum += rating;
        qualSource[srcKey].count += 1;
      }
      const hr = parseBlockHour(blk);
      if (hr !== null) {
        const b = hourBuckets[Math.floor(hr / 2)];
        if (b) {
          if (isRecovery) b.recovery += 1;
          else b.focus += 1;
          b.minutes += mins;
          if (rating !== null) {
            b.ratingSum += rating;
            b.ratingCount += 1;
          }
        }
      }
    }
  }

  let bestQualityHour: HourBucketItem | null = null;
  for (const b of hourBuckets) {
    if (b.ratingCount > 0) {
      const avg = Math.round((b.ratingSum / b.ratingCount) * 10) / 10;
      b.avgRating = avg;
      const bestAvg = bestQualityHour?.avgRating ?? -1;
      const beatsExisting = !bestQualityHour
        || (b.ratingCount >= 2 && bestQualityHour.ratingCount < 2)
        || ((b.ratingCount >= 2) === (bestQualityHour.ratingCount >= 2)
          && (avg > bestAvg || (avg === bestAvg && b.ratingCount > bestQualityHour.ratingCount)));
      if (beatsExisting) bestQualityHour = b;
    }
  }

  const { currentStreak, bestStreak } = computeFloorStreaks(s, allDayKeys, todayIso);
  const { hSpan, heatmapDays, heatFloorsMet } = buildHeatmapDays(s, todayIso, heatSpan);
  const { last14Days, weeklyRecap, usualBand } = buildWeeklyBaseline(s, todayIso);

  const goalAlloc = Array.from(goalMap.values()).sort((a, b) => b.minutes - a.minutes || b.blocks - a.blocks);
  const domainAlloc = Array.from(domainMap.values()).map((d) => ({
    ...d,
    avgRating: d.ratingCount > 0 ? Math.round((d.ratingSum / d.ratingCount) * 10) / 10 : null
  })).sort((a, b) => b.minutes - a.minutes || b.blocks - a.blocks);
  const sessionMinsTotal = goalAlloc.reduce((acc, g) => acc + g.minutes, 0);
  const seatedBlocks = Math.max(0, totalBlocks - totalStanding);
  const fullBlockMinutes = Math.max(0, totalMinutes - partialMinutes);
  const avgBlockMin = totalBlocks > 0 ? Math.round(fullBlockMinutes / totalBlocks) : 0;

  const domainQuality = domainAlloc
    .filter((d) => d.ratingCount > 0)
    .sort((a, b) => ((b.avgRating ?? 0) - (a.avgRating ?? 0)) || (b.ratingCount - a.ratingCount));

  const focusQuality = {
    ratedCount: qualCount,
    avgRating: qualCount > 0 ? Math.round((qualSum / qualCount) * 10) / 10 : null,
    dist: ratingDist,
    byPosture: {
      standing: summarizeRatingBucket(qualPosture.standing),
      seated: summarizeRatingBucket(qualPosture.seated)
    },
    byNap: {
      napFree: summarizeRatingBucket(qualNap.napFree),
      napTaken: summarizeRatingBucket(qualNap.napTaken)
    },
    bySource: {
      timer: summarizeRatingBucket(qualSource.timer),
      manual: summarizeRatingBucket(qualSource.manual),
      recovery: summarizeRatingBucket(qualSource.recovery)
    },
    byDomain: domainQuality,
    bestHour: bestQualityHour
  };

  const weekdayProfile: WeekdayProfileItem[] = weekdayEntries.map((w) => ({
    ...w,
    avgMinutes: w.days > 0 ? Math.round(w.minutes / w.days) : 0,
    avgBlocks: w.days > 0 ? Math.round((w.blocks / w.days) * 10) / 10 : 0,
    floorHitPct: w.targetDays > 0 ? Math.round((w.floorsMet / w.targetDays) * 100) : null
  }));

  const recentHeadlines: RecentHeadlineItem[] = [];
  for (let i = allDayKeys.length - 1; i >= 0 && recentHeadlines.length < 8; i -= 1) {
    const k = allDayKeys[i];
    if (!k || k > todayIso) continue;
    const rec = s.days[k];
    if (!rec || !rec.headline) continue;
    const sum = getDaySummary(rec);
    const rhythm = resolveDayRhythm(s, k, rec);
    const prog = getDayFloorProgress(sum, rhythm);
    recentHeadlines.push({
      key: k,
      headline: rec.headline,
      blocks: sum.blocks,
      done: prog.done,
      floor: rhythm.floor,
      floorUnit: rhythm.unit,
      minutes: sum.focusMinutes,
      isRestDay: rhythm.isZeroRest,
      floorMet: prog.met,
      avgRating: sum.avgRating
    });
  }

  const activeGoal = getActiveGoal(s);
  const staleness = buildDomainStaleness(s, allDayKeys, todayIso, activeGoal);
  const synthesis = buildPeriodSynthesis(s, {
    totalBlocks, totalMinutes, avgBlockMin, cuesActiveDays, floorMetDays,
    activeGoal, goalAlloc, sessionMinsTotal,
    weeklyRecap, napFreeStat, napTakenStat,
    bestQualityHour, qualCount, staleness
  });

  const result: InsightsResult = {
    rangeKey,
    startKey,
    todayIso,
    spanDays,
    totalMinutes,
    totalBlocks,
    totalStanding,
    seatedBlocks,
    standingMinutes,
    seatedMinutes,
    totalRecoveryWins,
    engagedDays,
    floorTargetDays,
    floorMetDays,
    floorHitPct: floorTargetDays > 0 ? Math.round((floorMetDays / floorTargetDays) * 100) : null,
    currentStreak,
    bestStreak,
    goalAlloc,
    domainAlloc,
    sessionMinsTotal,
    heatmapDays,
    heatSpan: hSpan,
    heatFloorsMet,
    hourBuckets,
    correlations: {
      napFree: napFreeStat,
      napTaken: napTakenStat,
      highFric: highFricStat,
      lowFric: lowFricStat
    },
    avgBlockMin,
    partialCount,
    sourceMix,
    weeklyRecap,
    usualBand,
    last14Days,
    weekdayProfile,
    recentHeadlines,
    focusQuality,
    plannedActual: {
      inscribedCount: paInscribedCount,
      plannedMinutes: paPlannedMinutes,
      actualMinutes: paActualMinutes,
      varianceMinutes: paActualMinutes - paPlannedMinutes,
      completionRatioPct: paPlannedMinutes > 0 ? Math.round((paActualMinutes / paPlannedMinutes) * 100) : null,
      overtimeCount: paOvertimeCount,
      overtimeMinutes: paOvertimeMinutes,
      sketchedDone: paSketchedDone,
      sketchedPendingPast: paSketchedPendingPast,
      sketchedAdherencePct: (paSketchedDone + paSketchedPendingPast) > 0
        ? Math.round((paSketchedDone / (paSketchedDone + paSketchedPendingPast)) * 100)
        : null,
      avgStartShiftMin: paStartShiftCount > 0 ? Math.round(paStartShiftSum / paStartShiftCount) : null,
      restBlocksCount,
      restMinutesTotal
    },
    energyTide: computeEnergyTide(s, todayIso),
    workspaceSnapshot: buildWorkspaceSnapshot(s, todayIso, { includePrivateText: false }),
    staleness,
    synthesis,
    activeGoal
  };
  insightsCache.stateRef = s;
  insightsCache.sig = sig;
  insightsCache.value = result;
  return result;
}
