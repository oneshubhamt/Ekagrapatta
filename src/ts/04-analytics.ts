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
  getCivilWeekdayKey,
  getShortMonthName,
  getShortWeekdayName,
  isOneOf,
  isValidIsoDate,
  isValidRating,
  localDateKey,
  parseBlockHour,
  parseIsoParts,
  timestampToLocalDayMin,
  toLogicalDayMin,
  typedEntries,
  typedKeys
} from './02a-utils-pure';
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
import type {
  BaselineDayItem,
  CorrelationStatBucket,
  DayFloorProgress,
  DayMode,
  DaySummary,
  DomainAllocItem,
  DomainAllocKey,
  DomainId,
  DomainStalenessItem,
  FloorUnit,
  GoalAllocItem,
  GoalAllocKey,
  GoalId,
  HeatmapDayItem,
  HourBucketItem,
  InsightsRangeKey,
  InsightsResult,
  IsoDateKey,
  IsoParts,
  LedgerDayItem,
  PeriodSynthesis,
  RatingBucketSummary,
  ReadonlyDayRecord,
  ReadonlyDomainRecord,
  ReadonlyGoalRecord,
  ReadonlyWorkspaceState,
  RecentHeadlineItem,
  ResolvedDayRhythm,
  RuleId,
  UsualBand,
  WeekRecapBucket,
  WeekdayKey,
  WeekdayProfileItem,
  WeeklyRecap
} from './types/index';

interface CivilDayInspection {
  key: IsoDateKey;
  parts: IsoParts | null;
  jsDow: number;
  rec: ReadonlyDayRecord | null;
  sum: DaySummary;
  rhythm: ResolvedDayRhythm;
  prog: DayFloorProgress;
}

interface PeriodSynthesisContext {
  totalBlocks: number;
  totalMinutes: number;
  avgBlockMin: number;
  cuesActiveDays: number;
  floorMetDays: number;
  activeGoal: ReadonlyGoalRecord;
  goalAlloc: GoalAllocItem[];
  sessionMinsTotal: number;
  weeklyRecap: WeeklyRecap;
  napFreeStat: CorrelationStatBucket;
  napTakenStat: CorrelationStatBucket;
  bestQualityHour: HourBucketItem | null;
  qualCount: number;
  staleness: DomainStalenessItem[];
}

const countActiveFriction = (rec: ReadonlyDayRecord | null | undefined, validRuleIds: ReadonlySet<RuleId> | null = null): number => {
  let count = 0;
  for (const [k, v] of typedEntries(rec?.friction)) {
    if (v && (!validRuleIds || validRuleIds.has(k))) count += 1;
  }
  return count;
};

function inspectCivilDay(s: ReadonlyWorkspaceState, dn: number): CivilDayInspection {
  const key = dayNumToIso(dn);
  const parts = parseIsoParts(key);
  const jsDow = (((dn + 4) % 7) + 7) % 7;
  const rec = s.days[key] || null;
  const sum = getDaySummary(rec);
  const rhythm = resolveDayRhythm(s, key, rec);
  const prog = getDayFloorProgress(sum, rhythm);
  return { key, parts, jsDow, rec, sum, rhythm, prog };
}

export function buildLedgerDays(s: ReadonlyWorkspaceState, todayIso: IsoDateKey = localDateKey()): LedgerDayItem[] {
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

export function isDayEngaged(rec: ReadonlyDayRecord | null | undefined, validRuleIds: ReadonlySet<RuleId> | null = null): boolean {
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

function isGapAllZeroRest(s: ReadonlyWorkspaceState, startIso: IsoDateKey, endIso: IsoDateKey): boolean {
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
  s: ReadonlyWorkspaceState,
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
  s: ReadonlyWorkspaceState,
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
  s: ReadonlyWorkspaceState,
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
  s: ReadonlyWorkspaceState,
  allDayKeys: readonly IsoDateKey[],
  todayIso: IsoDateKey,
  activeGoal: ReadonlyGoalRecord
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

function buildPeriodSynthesis(s: ReadonlyWorkspaceState, ctx: PeriodSynthesisContext): PeriodSynthesis {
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
  const activeFocusKeys = new Set<GoalAllocKey>(activeFocusIds);
  const activeFocusMins = goalAlloc.reduce((acc, g) => acc + (activeFocusKeys.has(g.id) ? g.minutes : 0), 0);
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
  stateRef: ReadonlyWorkspaceState | null;
  rev: string;
  dayCount: number;
  keys: IsoDateKey[];
} = { stateRef: null, rev: '', dayCount: -1, keys: [] };

function getSortedDayKeys(s: ReadonlyWorkspaceState, daysRev: string, dayCount: number): IsoDateKey[] {
  if (sortedDayKeysCache.stateRef === s && sortedDayKeysCache.rev === daysRev && sortedDayKeysCache.dayCount === dayCount) {
    return sortedDayKeysCache.keys;
  }
  const keys = typedKeys(s?.days).filter(isValidIsoDate).sort();
  sortedDayKeysCache.stateRef = s;
  sortedDayKeysCache.rev = daysRev;
  sortedDayKeysCache.dayCount = dayCount;
  sortedDayKeysCache.keys = keys;
  return keys;
}

const insightsCache: {
  stateRef: ReadonlyWorkspaceState | null;
  sig: string;
  value: InsightsResult | null;
} = { stateRef: null, sig: '', value: null };

export function resetAnalyticsCaches(): void {
  sortedDayKeysCache.stateRef = null;
  sortedDayKeysCache.rev = '';
  sortedDayKeysCache.dayCount = -1;
  sortedDayKeysCache.keys = [];
  insightsCache.stateRef = null;
  insightsCache.sig = '';
  insightsCache.value = null;
}

interface WeekdayAggregateRow {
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
}

interface RatingSumBucket {
  sum: number;
  count: number;
}

interface WindowDayAggregates {
  totalMinutes: number;
  totalBlocks: number;
  totalStanding: number;
  partialCount: number;
  partialMinutes: number;
  totalRecoveryWins: number;
  floorMetDays: number;
  floorTargetDays: number;
  engagedDays: number;
  cuesActiveDays: number;
  seatedMinutes: number;
  standingMinutes: number;
  goalMap: Map<GoalAllocKey, GoalAllocItem>;
  domainMap: Map<DomainAllocKey, DomainAllocItem>;
  hourBuckets: HourBucketItem[];
  weekdayEntries: WeekdayAggregateRow[];
  napFreeStat: CorrelationStatBucket;
  napTakenStat: CorrelationStatBucket;
  highFricStat: CorrelationStatBucket;
  lowFricStat: CorrelationStatBucket;
  ratingDist: number[];
  qualSum: number;
  qualCount: number;
  qualPosture: { standing: RatingSumBucket; seated: RatingSumBucket };
  qualNap: { napFree: RatingSumBucket; napTaken: RatingSumBucket };
  qualSource: { timer: RatingSumBucket; manual: RatingSumBucket; recovery: RatingSumBucket };
  sourceMix: InsightsResult['sourceMix'];
  paInscribedCount: number;
  paPlannedMinutes: number;
  paActualMinutes: number;
  paOvertimeCount: number;
  paOvertimeMinutes: number;
  paSketchedDone: number;
  paSketchedPendingPast: number;
  paStartShiftSum: number;
  paStartShiftCount: number;
  restBlocksCount: number;
  restMinutesTotal: number;
}

function collectWindowDayAggregates(
  s: ReadonlyWorkspaceState,
  windowKeys: readonly IsoDateKey[],
  todayIso: IsoDateKey
): WindowDayAggregates {
  const agg: WindowDayAggregates = {
    totalMinutes: 0, totalBlocks: 0, totalStanding: 0, partialCount: 0, partialMinutes: 0,
    totalRecoveryWins: 0, floorMetDays: 0, floorTargetDays: 0, engagedDays: 0, cuesActiveDays: 0,
    seatedMinutes: 0, standingMinutes: 0,
    goalMap: new Map<GoalAllocKey, GoalAllocItem>(),
    domainMap: new Map<DomainAllocKey, DomainAllocItem>(),
    hourBuckets: Array.from({ length: 12 }, (_, idx) => ({
      idx,
      label: `${String(idx * 2).padStart(2, '0')}h`,
      span: `${String(idx * 2).padStart(2, '0')}:00–${String((idx * 2 + 2) % 24).padStart(2, '0')}:00`,
      focus: 0, recovery: 0, minutes: 0, ratingSum: 0, ratingCount: 0, avgRating: null
    })),
    weekdayEntries: [],
    napFreeStat: { days: 0, blocks: 0, minutes: 0 },
    napTakenStat: { days: 0, blocks: 0, minutes: 0 },
    highFricStat: { days: 0, blocks: 0, minutes: 0 },
    lowFricStat: { days: 0, blocks: 0, minutes: 0 },
    ratingDist: [0, 0, 0, 0, 0],
    qualSum: 0, qualCount: 0,
    qualPosture: { standing: { sum: 0, count: 0 }, seated: { sum: 0, count: 0 } },
    qualNap: { napFree: { sum: 0, count: 0 }, napTaken: { sum: 0, count: 0 } },
    qualSource: { timer: { sum: 0, count: 0 }, manual: { sum: 0, count: 0 }, recovery: { sum: 0, count: 0 } },
    sourceMix: { timer: { count: 0, minutes: 0 }, manual: { count: 0, minutes: 0 }, recovery: { count: 0, minutes: 0 } },
    paInscribedCount: 0, paPlannedMinutes: 0, paActualMinutes: 0, paOvertimeCount: 0, paOvertimeMinutes: 0,
    paSketchedDone: 0, paSketchedPendingPast: 0, paStartShiftSum: 0, paStartShiftCount: 0,
    restBlocksCount: 0, restMinutesTotal: 0
  };

  const activeFrictionRuleIds = new Set<RuleId>(getFrictionRules(s).map((r) => r.id));
  const highFricMin = getHighFrictionMin(s);
  const goalById = new Map<GoalId, ReadonlyGoalRecord>();
  const domainByKey = new Map<string, ReadonlyDomainRecord>();
  for (const g of s.goals) {
    goalById.set(g.id, g);
    for (const d of g.domains) domainByKey.set(`${g.id}::${d.id}`, d);
  }
  const activeSeasonNow = findRhythmSeasonForDate(s, todayIso);
  const curUnit = activeSeasonNow ? sanitizeFloorUnit(activeSeasonNow.unit) : sanitizeFloorUnit(s.config.floorUnit);
  const curProfile = activeSeasonNow || s.config.defaultRhythm || createDefaultRhythmProfile(curUnit);
  const curWeek = activeSeasonNow?.week || s.config.defaultRhythm?.week || DEFAULT_RHYTHM_WEEK;
  agg.weekdayEntries = WEEKDAYS.map((wd) => {
    const rawSched = curWeek[wd.key];
    const schedMode: DayMode = isOneOf(DAY_MODES, rawSched) ? rawSched : 'standard';
    return {
      key: wd.key, short: wd.short, name: wd.name,
      days: 0, targetDays: 0, activeDays: 0, floorsMet: 0, minutes: 0, blocks: 0,
      scheduledMode: schedMode,
      configuredFloor: computeScheduledModeFloor(curProfile, curUnit, schedMode),
      configuredUnit: curUnit,
      isCustomFloor: schedMode !== 'standard'
    };
  });
  const weekdayMap = new Map(agg.weekdayEntries.map((entry) => [entry.key, entry]));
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

    agg.totalMinutes += dayMins;
    agg.totalBlocks += dayBlocks;
    agg.totalStanding += sum.standingBlocks;
    agg.totalRecoveryWins += sum.recoveryWins;
    if (fricCount > 0) agg.cuesActiveDays += 1;

    if (engaged) {
      agg.engagedDays += 1;
      if (!dayRhythm.isZeroRest) agg.floorTargetDays += 1;
      if (dayProg.met) agg.floorMetDays += 1;
      const napBucket = rec.napFree !== false ? agg.napFreeStat : agg.napTakenStat;
      napBucket.days += 1; napBucket.blocks += dayBlocks; napBucket.minutes += dayMins;
      const fricBucket = fricCount >= highFricMin ? agg.highFricStat : agg.lowFricStat;
      fricBucket.days += 1; fricBucket.blocks += dayBlocks; fricBucket.minutes += dayMins;
      const wdEntry = isValidIsoDate(k) ? weekdayMap.get(getCivilWeekdayKey(k)) : null;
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
    accumulateDayBlocks(s, k, rec, k < todayIso, cut, goalById, domainByKey, agg);
  }
  return agg;
}

function accumulateDayBlocks(
  s: ReadonlyWorkspaceState,
  dayKey: IsoDateKey,
  rec: ReadonlyDayRecord,
  isPastDay: boolean,
  cut: number,
  goalById: ReadonlyMap<GoalId, ReadonlyGoalRecord>,
  domainByKey: ReadonlyMap<string, ReadonlyDomainRecord>,
  agg: WindowDayAggregates
): void {
  for (const blk of rec.blocks) {
    if (!blk) continue;
    if (blk.kind === 'rest' && blk.state === 'inscribed') {
      agg.restBlocksCount += 1;
      agg.restMinutesTotal += Math.max(0, Number(blk.actualMin) || 0);
      continue;
    }
    if (blk.kind !== 'focus') continue;
    if (blk.state === 'anchored') {
      if (isPastDay) agg.paSketchedPendingPast += 1;
      continue;
    }
    if (blk.state !== 'inscribed') continue;

    const mins = Math.max(0, Number(blk.actualMin) || 0);
    const pMin = Math.max(0, Number(blk.plannedMin) || 0);
    if (pMin > 0) {
      agg.paInscribedCount += 1;
      agg.paPlannedMinutes += pMin;
      agg.paActualMinutes += mins;
    }
    const otMin = (pMin > 0 && mins > pMin) ? (mins - pMin) : 0;
    if (otMin > 0) { agg.paOvertimeCount += 1; agg.paOvertimeMinutes += otMin; }
    if (blk.plannedStartMin !== null && Number.isInteger(blk.plannedStartMin)) {
      agg.paSketchedDone += 1;
      const startTs = (typeof blk.startAt === 'number' && Number.isFinite(blk.startAt) && blk.startAt > 0)
        ? blk.startAt
        : ((typeof blk.endAt === 'number' && Number.isFinite(blk.endAt) && blk.endAt > 0) ? blk.endAt - mins * 60000 : null);
      if (startTs !== null) {
        const actStart = timestampToLocalDayMin(startTs, dayKey, cut);
        const planStart = toLogicalDayMin(blk.plannedStartMin, cut);
        if (actStart !== null) { agg.paStartShiftSum += (actStart - planStart); agg.paStartShiftCount += 1; }
      }
    }

    const labels = resolveBlockLabels(blk, s, goalById, domainByKey);
    const gKey: GoalAllocKey = blk.goalId || '__unassigned__';
    const dKey: DomainAllocKey = blk.domainId || `${gKey}::${labels.domainName}`;
    const isPartial = blk.source === 'partial';
    const isRecovery = blk.source === 'recovery';
    const isManual = blk.source === 'manual';

    let gAgg = agg.goalMap.get(gKey);
    if (!gAgg) {
      gAgg = { id: gKey, name: labels.goalName, kind: labels.goalKind, status: labels.goalStatus, accentToken: labels.accentToken, minutes: 0, blocks: 0 };
      agg.goalMap.set(gKey, gAgg);
    }
    gAgg.minutes += mins;
    if (!isPartial) gAgg.blocks += 1;

    let dAgg = agg.domainMap.get(dKey);
    if (!dAgg) {
      dAgg = {
        id: dKey, domainId: blk.domainId ?? null, goalId: blk.goalId ?? null,
        goalName: labels.goalName, name: labels.domainName,
        minutes: 0, blocks: 0, ratingSum: 0, ratingCount: 0, avgRating: null
      };
      agg.domainMap.set(dKey, dAgg);
    }
    dAgg.minutes += mins;
    if (!isPartial) dAgg.blocks += 1;

    if (blk.posture === 'standing') agg.standingMinutes += mins;
    else agg.seatedMinutes += mins;

    const srcKey: 'timer' | 'manual' | 'recovery' = isRecovery ? 'recovery' : (isManual ? 'manual' : 'timer');
    if (isPartial) {
      agg.partialCount += 1;
      agg.partialMinutes += mins;
    } else {
      agg.sourceMix[srcKey].count += 1;
      agg.sourceMix[srcKey].minutes += mins;
    }

    const rating = isValidRating(blk.rating) ? blk.rating : null;
    if (rating !== null) {
      agg.ratingDist[rating - 1] = (agg.ratingDist[rating - 1] ?? 0) + 1;
      agg.qualSum += rating;
      agg.qualCount += 1;
      dAgg.ratingSum += rating;
      dAgg.ratingCount += 1;
      const pBucket = blk.posture === 'standing' ? agg.qualPosture.standing : agg.qualPosture.seated;
      pBucket.sum += rating; pBucket.count += 1;
      const nBucket = rec.napFree !== false ? agg.qualNap.napFree : agg.qualNap.napTaken;
      nBucket.sum += rating; nBucket.count += 1;
      agg.qualSource[srcKey].sum += rating; agg.qualSource[srcKey].count += 1;
    }
    const hr = parseBlockHour(blk);
    if (hr !== null) {
      const b = agg.hourBuckets[Math.floor(hr / 2)];
      if (b) {
        if (isRecovery) b.recovery += 1;
        else b.focus += 1;
        b.minutes += mins;
        if (rating !== null) { b.ratingSum += rating; b.ratingCount += 1; }
      }
    }
  }
}

function buildRhythmProfiles(agg: WindowDayAggregates): {
  bestQualityHour: HourBucketItem | null;
  weekdayProfile: WeekdayProfileItem[];
} {
  let bestQualityHour: HourBucketItem | null = null;
  for (const b of agg.hourBuckets) {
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
  const weekdayProfile: WeekdayProfileItem[] = agg.weekdayEntries.map((w) => ({
    ...w,
    avgMinutes: w.days > 0 ? Math.round(w.minutes / w.days) : 0,
    avgBlocks: w.days > 0 ? Math.round((w.blocks / w.days) * 10) / 10 : 0,
    floorHitPct: w.targetDays > 0 ? Math.round((w.floorsMet / w.targetDays) * 100) : null
  }));
  return { bestQualityHour, weekdayProfile };
}

function buildFocusQualityAndPlanActual(
  agg: WindowDayAggregates,
  domainAlloc: readonly DomainAllocItem[],
  bestQualityHour: HourBucketItem | null
): {
  focusQuality: InsightsResult['focusQuality'];
  plannedActual: InsightsResult['plannedActual'];
} {
  const domainQuality = domainAlloc
    .filter((d) => d.ratingCount > 0)
    .sort((a, b) => ((b.avgRating ?? 0) - (a.avgRating ?? 0)) || (b.ratingCount - a.ratingCount));
  const focusQuality: InsightsResult['focusQuality'] = {
    ratedCount: agg.qualCount,
    avgRating: agg.qualCount > 0 ? Math.round((agg.qualSum / agg.qualCount) * 10) / 10 : null,
    dist: agg.ratingDist,
    byPosture: {
      standing: summarizeRatingBucket(agg.qualPosture.standing),
      seated: summarizeRatingBucket(agg.qualPosture.seated)
    },
    byNap: {
      napFree: summarizeRatingBucket(agg.qualNap.napFree),
      napTaken: summarizeRatingBucket(agg.qualNap.napTaken)
    },
    bySource: {
      timer: summarizeRatingBucket(agg.qualSource.timer),
      manual: summarizeRatingBucket(agg.qualSource.manual),
      recovery: summarizeRatingBucket(agg.qualSource.recovery)
    },
    byDomain: domainQuality,
    bestHour: bestQualityHour
  };
  const plannedActual: InsightsResult['plannedActual'] = {
    inscribedCount: agg.paInscribedCount,
    plannedMinutes: agg.paPlannedMinutes,
    actualMinutes: agg.paActualMinutes,
    varianceMinutes: agg.paActualMinutes - agg.paPlannedMinutes,
    completionRatioPct: agg.paPlannedMinutes > 0 ? Math.round((agg.paActualMinutes / agg.paPlannedMinutes) * 100) : null,
    overtimeCount: agg.paOvertimeCount,
    overtimeMinutes: agg.paOvertimeMinutes,
    sketchedDone: agg.paSketchedDone,
    sketchedPendingPast: agg.paSketchedPendingPast,
    sketchedAdherencePct: (agg.paSketchedDone + agg.paSketchedPendingPast) > 0
      ? Math.round((agg.paSketchedDone / (agg.paSketchedDone + agg.paSketchedPendingPast)) * 100)
      : null,
    avgStartShiftMin: agg.paStartShiftCount > 0 ? Math.round(agg.paStartShiftSum / agg.paStartShiftCount) : null,
    restBlocksCount: agg.restBlocksCount,
    restMinutesTotal: agg.restMinutesTotal
  };
  return { focusQuality, plannedActual };
}

function collectRecentHeadlines(
  s: ReadonlyWorkspaceState,
  allDayKeys: readonly IsoDateKey[],
  todayIso: IsoDateKey
): RecentHeadlineItem[] {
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
      key: k, headline: rec.headline, blocks: sum.blocks, done: prog.done,
      floor: rhythm.floor, floorUnit: rhythm.unit, minutes: sum.focusMinutes,
      isRestDay: rhythm.isZeroRest, floorMet: prog.met, avgRating: sum.avgRating
    });
  }
  return recentHeadlines;
}

function buildInsightsSynthesis(
  s: ReadonlyWorkspaceState,
  allDayKeys: readonly IsoDateKey[],
  todayIso: IsoDateKey,
  agg: WindowDayAggregates,
  avgBlockMin: number,
  goalAlloc: GoalAllocItem[],
  sessionMinsTotal: number,
  weeklyRecap: WeeklyRecap,
  bestQualityHour: HourBucketItem | null
): { activeGoal: ReadonlyGoalRecord; staleness: DomainStalenessItem[]; synthesis: PeriodSynthesis } {
  const activeGoal = getActiveGoal(s);
  const staleness = buildDomainStaleness(s, allDayKeys, todayIso, activeGoal);
  const synthesis = buildPeriodSynthesis(s, {
    totalBlocks: agg.totalBlocks, totalMinutes: agg.totalMinutes, avgBlockMin,
    cuesActiveDays: agg.cuesActiveDays, floorMetDays: agg.floorMetDays,
    activeGoal, goalAlloc, sessionMinsTotal, weeklyRecap,
    napFreeStat: agg.napFreeStat, napTakenStat: agg.napTakenStat,
    bestQualityHour, qualCount: agg.qualCount, staleness
  });
  return { activeGoal, staleness, synthesis };
}

export function computeInsights(
  s: ReadonlyWorkspaceState,
  rangeKey: InsightsRangeKey,
  todayIso: IsoDateKey,
  heatSpan = 90
): InsightsResult {
  const mods = getRailModules(s);
  const dayCount = Object.keys(s?.days || {}).length;
  const daysRev = getCacheRevToken(s, 'days');
  const revToken = getCacheRevToken(s, ['days', 'goals', 'config', 'workspace', 'device']);
  const sig = [
    revToken, rangeKey, todayIso, heatSpan === 30 ? 30 : 90,
    s?.config?.voice || 'calm', s?.config?.dayCutoffMin ?? 0,
    s?.workspace?.activeGoalContextId || '', s?.config?.floorUnit || 'blocks',
    `${mods.posture ? 1 : 0}${mods.cues ? 1 : 0}${mods.sleep ? 1 : 0}`,
    dayCount, s?.goals?.length || 0, s?.config?.seasons?.length || 0
  ].join('|');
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
  const windowKeys: IsoDateKey[] = rangeKey === 'all'
    ? allDayKeys.filter((k) => k >= startKey && k <= todayIso)
    : Array.from({ length: spanDays }, (_, i) => dateKeyOffset(todayIso, -(spanDays - 1 - i))).filter((k) => Boolean(k && s.days[k]));

  const agg = collectWindowDayAggregates(s, windowKeys, todayIso);
  const { bestQualityHour, weekdayProfile } = buildRhythmProfiles(agg);
  const { currentStreak, bestStreak } = computeFloorStreaks(s, allDayKeys, todayIso);
  const { hSpan, heatmapDays, heatFloorsMet } = buildHeatmapDays(s, todayIso, heatSpan);
  const { last14Days, weeklyRecap, usualBand } = buildWeeklyBaseline(s, todayIso);

  const goalAlloc = Array.from(agg.goalMap.values()).sort((a, b) => b.minutes - a.minutes || b.blocks - a.blocks);
  const domainAlloc = Array.from(agg.domainMap.values()).map((d) => ({
    ...d,
    avgRating: d.ratingCount > 0 ? Math.round((d.ratingSum / d.ratingCount) * 10) / 10 : null
  })).sort((a, b) => b.minutes - a.minutes || b.blocks - a.blocks);
  const sessionMinsTotal = goalAlloc.reduce((acc, g) => acc + g.minutes, 0);
  const seatedBlocks = Math.max(0, agg.totalBlocks - agg.totalStanding);
  const avgBlockMin = agg.totalBlocks > 0 ? Math.round(Math.max(0, agg.totalMinutes - agg.partialMinutes) / agg.totalBlocks) : 0;

  const { focusQuality, plannedActual } = buildFocusQualityAndPlanActual(agg, domainAlloc, bestQualityHour);
  const recentHeadlines = collectRecentHeadlines(s, allDayKeys, todayIso);
  const { activeGoal, staleness, synthesis } = buildInsightsSynthesis(
    s, allDayKeys, todayIso, agg, avgBlockMin, goalAlloc, sessionMinsTotal, weeklyRecap, bestQualityHour
  );

  const result: InsightsResult = {
    rangeKey, startKey, todayIso, spanDays,
    totalMinutes: agg.totalMinutes, totalBlocks: agg.totalBlocks, totalStanding: agg.totalStanding,
    seatedBlocks, standingMinutes: agg.standingMinutes, seatedMinutes: agg.seatedMinutes,
    totalRecoveryWins: agg.totalRecoveryWins, engagedDays: agg.engagedDays,
    floorTargetDays: agg.floorTargetDays, floorMetDays: agg.floorMetDays,
    floorHitPct: agg.floorTargetDays > 0 ? Math.round((agg.floorMetDays / agg.floorTargetDays) * 100) : null,
    currentStreak, bestStreak, goalAlloc, domainAlloc, sessionMinsTotal,
    heatmapDays, heatSpan: hSpan, heatFloorsMet, hourBuckets: agg.hourBuckets,
    correlations: { napFree: agg.napFreeStat, napTaken: agg.napTakenStat, highFric: agg.highFricStat, lowFric: agg.lowFricStat },
    avgBlockMin, partialCount: agg.partialCount, sourceMix: agg.sourceMix,
    weeklyRecap, usualBand, last14Days, weekdayProfile, recentHeadlines,
    focusQuality, plannedActual,
    energyTide: computeEnergyTide(s, todayIso),
    workspaceSnapshot: buildWorkspaceSnapshot(s, todayIso, { includePrivateText: false }),
    staleness, synthesis, activeGoal
  };
  insightsCache.stateRef = s;
  insightsCache.sig = sig;
  insightsCache.value = result;
  return result;
}
