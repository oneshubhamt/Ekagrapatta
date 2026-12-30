/* =========================================================================
 * CANONICAL SCHEMA v6 DOMAIN MODEL & SPARSE PERSISTED DTOs
 * ========================================================================= */
import type {
  BlockId,
  CycleId,
  DomainId,
  EventId,
  GoalId,
  IsoDateKey,
  NoteKey,
  PhaseId,
  RestActivityId,
  RuleId,
  SeasonId
} from './ids';

export type DayMode = 'standard' | 'sprint' | 'light' | 'rest';
export type FloorUnit = 'blocks' | 'minutes';
export type ModeCalcType = 'explicit' | 'relative';
export type WeekdayKey = '0' | '1' | '2' | '3' | '4' | '5' | '6';
export type GoalKind = 'goal' | 'track';
export type GoalStatus = 'planned' | 'active' | 'paused' | 'completed' | 'retired';
export type AccentToken = 'sage' | 'slate' | 'amber' | 'plum' | 'clay';
export type Posture = 'seated' | 'standing';
export type BlockState = 'bead' | 'anchored' | 'inscribed';
export type BlockBucket = 'morning' | 'afternoon' | 'evening' | 'anytime';
export type BlockSource = 'timer' | 'manual' | 'recovery' | 'partial';
export type BlockRating = 1 | 2 | 3 | 4 | 5;
export type CalendarEventKind = 'anchor' | 'milestone' | 'external' | 'blockout';
export type CalendarTimeMode = 'interval' | 'point' | 'allDay';
type CalendarEventSource = 'local' | 'ics';
export type RecurrenceFreq = 'daily' | 'weekly' | 'monthly' | 'yearly';
export type AppVoice = 'calm' | 'direct';
export type TimerEndBehavior = 'overtime' | 'auto';
export type ThemeName = 'light' | 'dark';
export type RailState = 'auto' | 'open' | 'collapsed';
export type TextScale = 90 | 95 | 100 | 110 | 120;

export interface DayWindow {
  dayStartMin: number;
  dayEndMin: number;
}

export type RhythmWeek = Record<WeekdayKey, DayMode>;

export interface FloorModesMap {
  rest: number;
  light: number;
  standard: number;
  sprint: number;
}

export interface FloorOffsetsMap {
  light: number;
  sprint: number;
}

export interface RhythmProfile {
  modeCalc: ModeCalcType;
  modes: FloorModesMap;
  offsets: FloorOffsetsMap;
  week: RhythmWeek | null;
}

export interface DefaultRhythmProfile extends RhythmProfile {
  week: RhythmWeek;
}

export interface RhythmSeason extends RhythmProfile {
  id: SeasonId;
  name: string;
  startDate: IsoDateKey;
  endDate: IsoDateKey;
  unit: FloorUnit;
  note: string;
}

export interface FloorLocked {
  value: number;
  unit: FloorUnit;
}

export interface FrictionRule {
  id: RuleId;
  text: string;
}

export interface RestActivity {
  id: RestActivityId;
  title: string;
  desc: string;
}

export interface RailModules {
  posture: boolean;
  cues: boolean;
  sleep: boolean;
}

export interface DesignCraft {
  atmosphere: boolean;
  veil: boolean;
}

/* --- 8-Slot Root Metadata & Device Prefs --- */

export interface MetaClock {
  version: number;
  seq: number;
  updatedAt: number;
  notesUpdatedAt: number;
}

export interface MetaConfig {
  dayWindow: DayWindow;
  dayCutoffMin: number;
  focusMin: number;
  restMin: number;
  autoRest: boolean;
  timerEndBehavior: TimerEndBehavior;
  floorUnit: FloorUnit;
  defaultRhythm: DefaultRhythmProfile;
  seasons: RhythmSeason[];
  restActivities: RestActivity[] | null;
  restRatingPrompt: boolean;
  voice: AppVoice;
  frictionRules: FrictionRule[] | null;
}

export interface MetaWorkspace {
  activeGoalContextId: GoalId | null;
  activeDomainId: DomainId | null;
}

export interface MetaLocal {
  lastBackupAt: number;
  intentText: string;
  posture: Posture;
  lastRestIdx: number;
}

export interface DevicePrefs {
  theme: ThemeName;
  grayscale: boolean;
  textScale: TextScale;
  chime: boolean;
  railState: RailState;
  railModules: RailModules;
  designCraft: DesignCraft;
}

/* --- Goals & Tracks Discriminated Union --- */

export interface PauseState {
  pausedAt: number;
  resumeDate: IsoDateKey | null;
  note: string;
}

export interface PattaSnapshotDomain {
  id: DomainId;
  name: string;
  minutes: number;
}

export interface PattaSnapshot {
  totalMinutes: number;
  totalBlocks: number;
  activeDays: number;
  peakHour: number | null;
  topDomains: PattaSnapshotDomain[];
  reflection: string;
}

export interface GoalPhase {
  id: PhaseId;
  name: string;
  startDate: IsoDateKey | null;
  endDate: IsoDateKey | null;
  focusNote: string;
}

export interface TrackCycle {
  id: CycleId;
  name: string;
  startDate: IsoDateKey | null;
  endDate: IsoDateKey | null;
  weeklyTargetDays: number;
  weeklyTargetBlocks: number;
  status: 'active' | 'closed';
  closedAt: number | null;
  pattaSnapshot: PattaSnapshot | null;
}

export interface DomainRecord {
  id: DomainId;
  name: string;
  defaultPosture: Posture;
  archived: boolean;
}

interface GoalRecordBase {
  id: GoalId;
  name: string;
  accentToken: AccentToken;
  status: GoalStatus;
  sortOrder: number;
  createdAt: number;
  startDate: IsoDateKey | null;
  targetDate: IsoDateKey | null;
  tentative: string;
  pauseState: PauseState | null;
  closedAt: number | null;
  updatedAt: number;
  domains: DomainRecord[];
  pattaSnapshot: PattaSnapshot | null;
}

export interface GoalItem extends GoalRecordBase {
  kind: 'goal';
  phases: GoalPhase[];
  cycles: [];
}

export interface TrackItem extends GoalRecordBase {
  kind: 'track';
  phases: [];
  cycles: TrackCycle[];
}

export type GoalRecord = GoalItem | TrackItem;

/* --- Dayline Block Discriminated Union --- */

export interface BlockRef {
  kind: string;
  id: string;
}

interface RestBlock {
  id: BlockId;
  kind: 'rest';
  state: 'inscribed';
  intent: string;
  plannedMin: number;
  startAt: number | null;
  endAt: number | null;
  actualMin: number;
  source: BlockSource;
}

interface FocusBlockBase {
  id: BlockId;
  kind: 'focus';
  goalId: GoalId | null;
  domainId: DomainId | null;
  intent: string;
  posture: Posture;
  plannedMin: number;
  ref: BlockRef | null;
}

export interface BeadFocusBlock extends FocusBlockBase {
  state: 'bead';
  bucket: BlockBucket;
  plannedStartMin: null;
  startAt: null;
  endAt: null;
  actualMin: null;
  source: null;
  rating: null;
}

export interface AnchoredFocusBlock extends FocusBlockBase {
  state: 'anchored';
  bucket: null;
  plannedStartMin: number;
  startAt: null;
  endAt: null;
  actualMin: null;
  source: null;
  rating: null;
}

export interface InscribedFocusBlock extends FocusBlockBase {
  state: 'inscribed';
  bucket: BlockBucket | null;
  plannedStartMin: number | null;
  startAt: number | null;
  endAt: number | null;
  actualMin: number;
  source: BlockSource;
  rating: BlockRating | null;
}

export type FocusBlock = BeadFocusBlock | AnchoredFocusBlock | InscribedFocusBlock;
export type PlannedFocusBlock = BeadFocusBlock | AnchoredFocusBlock;
export type Block = RestBlock | FocusBlock;

export interface DayRecord {
  dayMode: DayMode | null;
  floorLocked: FloorLocked | null;
  floorPinned: boolean;
  napFree: boolean;
  headline: string;
  friction: FrictionMap;
  blocks: Block[];
  updatedAt: number;
}

/* --- Calendar Event Discriminated Union --- */

export interface RecurrenceRule {
  freq: RecurrenceFreq;
  interval: number;
  byWeekday: number[];
  until: IsoDateKey | null;
  exDates: IsoDateKey[];
}

interface CalendarEventBase {
  id: EventId;
  title: string;
  kind: CalendarEventKind;
  startDate: IsoDateKey;
  endDate: IsoDateKey;
  recurrence: RecurrenceRule | null;
  goalId: GoalId | null;
  source: CalendarEventSource;
  externalUid: string | null;
  sourceTag: string | null;
  updatedAt: number;
}

interface AllDayCalendarEvent extends CalendarEventBase {
  timeMode: 'allDay';
  startMin: null;
  endMin: null;
}

export interface IntervalCalendarEvent extends CalendarEventBase {
  timeMode: 'interval';
  startMin: number;
  endMin: number;
}

export interface PointCalendarEvent extends CalendarEventBase {
  timeMode: 'point';
  startMin: number;
  endMin: null;
}

export type CalendarEvent = AllDayCalendarEvent | IntervalCalendarEvent | PointCalendarEvent;

interface CalendarOccurrenceMeta {
  occurrenceDate: IsoDateKey;
  isOccurrence: boolean;
}

type CalendarOccurrence =
  | (AllDayCalendarEvent & CalendarOccurrenceMeta)
  | (IntervalCalendarEvent & CalendarOccurrenceMeta)
  | (PointCalendarEvent & CalendarOccurrenceMeta);

/* --- Root 8-Slot Workspace State --- */

export type FrictionMap = Partial<Record<RuleId, true>>;
export type DaysMap = Partial<Record<IsoDateKey, DayRecord>>;
export type PersistedDaysMap = Partial<Record<IsoDateKey, PersistedDayRecord>>;
export type CalendarMap = Partial<Record<EventId, CalendarEvent>>;
export type NotesMap = Partial<Record<NoteKey, NoteRecord>>;

export interface WorkspaceState {
  clock: MetaClock;
  config: MetaConfig;
  workspace: MetaWorkspace;
  local: MetaLocal;
  device: DevicePrefs;
  goals: GoalRecord[];
  days: DaysMap;
  calendar: CalendarMap;
}

type DeepReadonlyPrimitive = string | number | boolean | bigint | symbol | null | undefined;
export type DeepReadonly<T> =
  T extends DeepReadonlyPrimitive | ((...args: never[]) => unknown)
    ? T
    : { readonly [K in keyof T]: DeepReadonly<T[K]> };

export type ReadonlyWorkspaceState = DeepReadonly<WorkspaceState>;
export type ScopedDraft<K extends keyof WorkspaceState> =
  Omit<ReadonlyWorkspaceState, K> & Pick<WorkspaceState, K>;
export type ReadonlyGoalRecord = DeepReadonly<GoalRecord>;
export type ReadonlyGoalItem = DeepReadonly<GoalItem>;
export type ReadonlyTrackItem = DeepReadonly<TrackItem>;
export type ReadonlyTrackCycle = DeepReadonly<TrackCycle>;
export type ReadonlyGoalPhase = DeepReadonly<GoalPhase>;
export type ReadonlyDomainRecord = DeepReadonly<DomainRecord>;
export type ReadonlyDayRecord = DeepReadonly<DayRecord>;
export type ReadonlyBlock = DeepReadonly<Block>;
export type ReadonlyRestBlock = DeepReadonly<RestBlock>;
export type ReadonlyBeadFocusBlock = DeepReadonly<BeadFocusBlock>;
export type ReadonlyAnchoredFocusBlock = DeepReadonly<AnchoredFocusBlock>;
export type ReadonlyInscribedFocusBlock = DeepReadonly<InscribedFocusBlock>;
export type ReadonlyPlannedFocusBlock = DeepReadonly<PlannedFocusBlock>;
export type ReadonlyCalendarEvent = DeepReadonly<CalendarEvent>;
export type ReadonlyCalendarOccurrence = DeepReadonly<CalendarOccurrence>;
export type ReadonlyCalendarMap = DeepReadonly<CalendarMap>;
export type ReadonlyDaysMap = DeepReadonly<DaysMap>;
export type ReadonlyRecurrenceRule = DeepReadonly<RecurrenceRule>;
export type ReadonlyPattaSnapshot = DeepReadonly<PattaSnapshot>;
export type ReadonlyRhythmProfile = DeepReadonly<RhythmProfile>;
export type ReadonlyRhythmSeason = DeepReadonly<RhythmSeason>;

/* --- Notes & Projections --- */

export interface NoteRecord {
  key: NoteKey;
  body: string;
  updatedAt: number;
}

export interface DaySummary {
  blocks: number;
  focusMinutes: number;
  standingBlocks: number;
  partialBlocks: number;
  recoveryWins: number;
  plannedCount: number;
  plannedMinutes: number;
  avgRating: number | null;
}

export interface ResolvedDayRhythm {
  unit: FloorUnit;
  floor: number;
  mode: DayMode;
  modeSource: 'day' | 'season' | 'week';
  season: ReadonlyRhythmSeason | null;
  isLocked: boolean;
  isPinned: boolean;
  isZeroRest: boolean;
}

export interface TargetDayCue {
  dateKey: IsoDateKey;
  kind: 'target';
  goalId: GoalId;
  goalName: string;
  accentToken: AccentToken;
  label: string;
}

export interface ResumeDayCue {
  dateKey: IsoDateKey;
  kind: 'resume';
  goalId: GoalId;
  goalName: string;
  accentToken: AccentToken;
  label: string;
  pauseNote: string;
}

export interface PhaseDayCue {
  dateKey: IsoDateKey;
  kind: 'phase';
  edge: 'start' | 'end';
  goalId: GoalId;
  goalName: string;
  accentToken: AccentToken;
  phaseId: PhaseId;
  label: string;
}

export interface PointDayCue {
  id: EventId;
  dateKey: IsoDateKey;
  kind: 'point';
  timeMin: number;
  goalId: GoalId | null;
  goalName: string;
  accentToken: AccentToken;
  label: string;
  evtKind: CalendarEventKind;
}

export type DayCue = TargetDayCue | ResumeDayCue | PhaseDayCue | PointDayCue;

export interface DayProjection {
  dateKey: IsoDateKey;
  day: ReadonlyDayRecord;
  rhythm: ResolvedDayRhythm;
  dayMode: DayMode;
  floor: number;
  floorUnit: FloorUnit;
  floorDone: number;
  floorMet: boolean;
  isZeroRest: boolean;
  summary: DaySummary;
  inscribedBlocks: readonly ReadonlyInscribedFocusBlock[];
  restBlocks: readonly ReadonlyRestBlock[];
  unscheduledBlocks: readonly ReadonlyBeadFocusBlock[];
  plannedBlocks: readonly ReadonlyPlannedFocusBlock[];
  events: readonly ReadonlyCalendarOccurrence[];
  cues: readonly DayCue[];
}

export interface EnergyTideHour {
  hour: number;
  minutes: number;
  blocks: number;
  ratingSum: number;
  ratingCount: number;
  avgRating: number | null;
  intensity: number;
}

export interface EnergyTide {
  hours: EnergyTideHour[];
  maxMinutes: number;
  peakHour: number | null;
}

export interface WorkspaceSnapshot {
  version: number;
  dateKey: IsoDateKey;
  activeGoal: {
    id: GoalId;
    kind: GoalKind;
    name: string;
    status: GoalStatus;
    targetDate: IsoDateKey | null;
    accentToken: AccentToken;
  };
  companionTracks: Array<{
    id: GoalId;
    name: string;
    accentToken: AccentToken;
  }>;
  today: {
    dateKey: IsoDateKey;
    dayMode: DayMode;
    floor: number;
    floorUnit: FloorUnit;
    seasonName: string | null;
    summary: DaySummary;
    eventsCount: number;
    cuesCount: number;
    headline?: string;
  };
  blocks: Array<{
    id: BlockId;
    goalId: GoalId | null;
    domainId: DomainId | null;
    startAt: number | null;
    endAt: number | null;
    actualMin: number;
    plannedMin: number;
    posture: Posture;
    source: BlockSource;
    rating: BlockRating | null;
    ref: BlockRef | null;
    intent?: string;
  }>;
  energyTide: EnergyTide;
  notesCount?: number;
}

/* --- Sparse Persisted DTOs (IDB & Backup v6) --- */

export interface PersistedMetaClock extends MetaClock {
  key: 'clock';
}

export interface PersistedMetaConfig extends MetaConfig {
  key: 'config';
}

export interface PersistedMetaWorkspace extends MetaWorkspace {
  key: 'workspace';
}

export interface PersistedMetaLocal extends MetaLocal {
  key: 'local';
}

export interface PersistedBlock {
  id: BlockId;
  kind: 'focus' | 'rest';
  state: BlockState;
  plannedMin: number;
  goalId?: GoalId;
  domainId?: DomainId;
  posture?: Posture;
  intent?: string;
  bucket?: BlockBucket;
  plannedStartMin?: number;
  startAt?: number;
  endAt?: number;
  actualMin?: number;
  source?: BlockSource;
  rating?: BlockRating;
  ref?: BlockRef;
}

export interface PersistedDayRecord {
  date: IsoDateKey;
  updatedAt: number;
  dayMode?: DayMode;
  floorLocked?: FloorLocked;
  floorPinned?: true;
  napFree?: false;
  headline?: string;
  friction?: FrictionMap;
  blocks?: PersistedBlock[];
}

export interface BackupPayloadV6 {
  app: 'ekagrapatta';
  schemaVersion: number;
  exportedAt: number;
  meta: {
    config: MetaConfig;
    workspace: MetaWorkspace;
  };
  goals: GoalRecord[];
  days: PersistedDaysMap;
  calendar: CalendarMap;
  notes: NotesMap;
}

/* --- Static Configuration & Voice Copy Contracts --- */

export interface DurationPreset {
  id: string;
  label: string;
  directLabel?: string;
  focus: number;
  rest: number;
}

export interface VoiceCopy {
  voiceNote: string;
  railTitle: string;
  railNapFreeChip: string;
  railNapTakenChip: string;
  railCuesChip: (done: number, total: number, allLocked: boolean) => string;
  railQuickChip: string;
  railRecoveryFull: string;
  railRecoveryTitle: string;
  postureTitle: string;
  postureHint: string;
  postureGroupAria: string;
  postureSeatedLbl: string;
  postureStandingLbl: string;
  postureSeatedLive: string;
  postureStandingLive: string;
  postureSeatTitle: string;
  postureStandTitle: string;
  floorTitle: string;
  floorIdle: string;
  floorMet: string;
  cuesTitle: string;
  cuesSub: string;
  cuesAllLocked: (n: number) => string;
  sleepTitle: string;
  napFreeTitle: string;
  napFreeSub: string;
  napTakenSub: string;
  napBtnTake: string;
  napBtnClear: string;
  drowsyBtn: string;
  drowsyShow: string;
  drowsyHead: string;
  drowsySteps: readonly [string, string];
  drowsyStep3Parts: readonly [string, string, string];
  winsTitle: string;
  winsSub: string;
  headlinePlaceholder: string;
  ledgerTitle: string;
  ledgerFlagR: string;
  ledgerFlagTitle: (n: number) => string;
  scratchPlaceholder: string;
  domainNotePlaceholder: (name: string) => string;
  diaryPlaceholder: (dateLbl: string) => string;
  recBadge: string;
  recTitle: string;
  recDesc: string;
  recBoxKicker: string;
  recChecks: readonly [string, string, string];
  recIntentLabel: string;
  recIntentPlaceholder: string;
  recLaunch10: string;
  recLaunch15: string;
  timerInit: string;
  timerActiveSub: string;
  timerPaused: string;
  timerOvertimeFocus: string;
  timerOvertimeRest: string;
  timerRecRunning: (m: number) => string;
  timerRecLaunch: (m: number, norm: number) => string;
  timerRecToast: (m: number) => string;
  phaseRec: (name: string) => string;
  restCue: (minWord: string) => string;
  recPill: string;
  insBaselinePartial: string;
  insBaselineBelow: string;
  insQualSub: (mods: Partial<RailModules> | null | undefined) => string;
  insGoalSub: string;
  insDomSub: string;
  insRhyHourSub: string;
  insRhyRecLegend: string;
  insRhyAria: string;
  insRhyBarTip: (span: string, n: number) => string;
  insRhyReadoutRec: string;
  insRhyPeakRecOnly: string;
  insRhyCalloutRec: (span: string, n: number) => string;
  insBaselineLighter: (avg: string, p25: string, p75: string) => string;
  insRadarTitle: string;
  insRadarSub: (name: string, days: number) => string;
  insRadarWaiting: (n: number) => string;
  insRadarAllOk: string;
  insCorrTitle: string;
  insCorrSub: string;
  insCorrNapCard: string;
  insCorrNapEmpty: string;
  insCorrNapTaken: string;
  insCorrNapHigher: (d: string) => string;
  insCorrCuesCard: (min: number, total: number) => string;
  insCorrCuesHigh: (min: number) => string;
  insCorrCuesLow: (min: number) => string;
  insCorrCuesEmpty: (min: number, total: number) => string;
  insCorrCuesPos: (min: number, total: number, d: string) => string;
  insCorrCuesNeg: (d: string) => string;
  insCorrCuesEven: string;
  insCorrCuesAll: (days: number, min: number, total: number) => string;
  insCorrPosCard: string;
  insCorrPosEmpty: string;
  insCorrPosSeated: string;
  insKpiRecShort: string;
  insKpiWinEmpty: (n: number) => string;
  insKpiWinSuffix: (n: number) => string;
  insDriftZero: (name: string, tot: string) => string;
  insDriftPart: (name: string, pct: number) => string;
  insHeatRec: (n: number) => string;
  synthCuesActive: (d: number) => string;
  synthRadarTop: (name: string, d: number) => string;
}

export interface StarterGoalSeed {
  id: GoalId;
  kind: GoalKind;
  name: string;
  accentToken: AccentToken;
  sortOrder: number;
  startDate: null;
  targetDate: null;
  tentative: string;
  status: GoalStatus;
  pauseState: null;
  closedAt: null;
  phases: readonly GoalPhase[];
  cycles: readonly TrackCycle[];
  pattaSnapshot: null;
  domains: readonly { readonly id: DomainId; readonly name: string; readonly defaultPosture: Posture; readonly archived: boolean }[];
}
