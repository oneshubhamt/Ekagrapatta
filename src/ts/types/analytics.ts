/* =========================================================================
 * 7-DAY LEDGER & LONGITUDINAL INSIGHTS DTO CONTRACTS
 * ========================================================================= */
import type { DomainAllocKey, DomainId, GoalAllocKey, GoalId, InsightsRangeKey, IsoDateKey } from './ids';
import type {
  AccentToken,
  DayMode,
  EnergyTide,
  FloorUnit,
  GoalKind,
  GoalStatus,
  Posture,
  ReadonlyGoalRecord,
  WeekdayKey,
  WorkspaceSnapshot
} from './schema';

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
  id: GoalAllocKey;
  name: string;
  kind: GoalKind;
  status: GoalStatus;
  accentToken: AccentToken;
  minutes: number;
  blocks: number;
}

export interface DomainAllocItem {
  id: DomainAllocKey;
  domainId: DomainId | null;
  goalId: GoalId | null;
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

export interface PeriodSynthesis {
  text: string;
  tone: 'neutral' | 'sage' | 'terra';
}

export interface InsightsResult {
  rangeKey: InsightsRangeKey;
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
  activeGoal: ReadonlyGoalRecord;
}
