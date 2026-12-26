/* =========================================================================
 * CANONICAL SCHEMA v5 DOMAIN MODEL & SPARSE PERSISTED DTOs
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
export type CalendarEventSource = 'local' | 'ics';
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
  activeGoalContextId: GoalId;
  activeDomainId: DomainId;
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
  resumeDate: IsoDateKey | '';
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
  startDate: IsoDateKey | '';
  endDate: IsoDateKey | '';
  focusNote: string;
}

export interface TrackCycle {
  id: CycleId;
  name: string;
  startDate: IsoDateKey | '';
  endDate: IsoDateKey | '';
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
  startDate: IsoDateKey | '';
  targetDate: IsoDateKey | '';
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

export interface RestBlock {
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
  goalId: GoalId;
  domainId: DomainId;
  intent: string;
  posture: Posture;
  plannedMin: number;
  ref: BlockRef | null;
}

export interface BeadFocusBlock extends FocusBlockBase {
  state: 'bead';
  bucket: BlockBucket;
  plannedStartMin: number | null;
  startAt: null;
  endAt: null;
  actualMin: null;
  source: null;
  rating: null;
}

export interface AnchoredFocusBlock extends FocusBlockBase {
  state: 'anchored';
  bucket: BlockBucket | null;
  plannedStartMin: number | null;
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
  friction: Record<string, true>;
  blocks: Block[];
  updatedAt: number;
}

/* --- Calendar Event Discriminated Union --- */

export interface RecurrenceRule {
  freq: RecurrenceFreq;
  interval: number;
  byWeekday: number[];
  until: IsoDateKey | '';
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

export interface AllDayCalendarEvent extends CalendarEventBase {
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

export interface CalendarOccurrenceMeta {
  occurrenceDate: IsoDateKey;
  isOccurrence: boolean;
}

export type CalendarOccurrence =
  | (AllDayCalendarEvent & CalendarOccurrenceMeta)
  | (IntervalCalendarEvent & CalendarOccurrenceMeta)
  | (PointCalendarEvent & CalendarOccurrenceMeta);

/* --- Root 8-Slot Workspace State --- */

export interface WorkspaceState {
  clock: MetaClock;
  config: MetaConfig;
  workspace: MetaWorkspace;
  local: MetaLocal;
  device: DevicePrefs;
  goals: GoalRecord[];
  days: Record<IsoDateKey, DayRecord>;
  calendar: Record<EventId, CalendarEvent>;
}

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
  season: RhythmSeason | null;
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
  day: DayRecord;
  rhythm: ResolvedDayRhythm;
  dayMode: DayMode;
  floor: number;
  floorUnit: FloorUnit;
  floorDone: number;
  floorMet: boolean;
  isZeroRest: boolean;
  summary: DaySummary;
  inscribedBlocks: InscribedFocusBlock[];
  restBlocks: RestBlock[];
  unscheduledBlocks: BeadFocusBlock[];
  plannedBlocks: PlannedFocusBlock[];
  events: CalendarOccurrence[];
  cues: DayCue[];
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
    targetDate: IsoDateKey | '';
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
    goalId: GoalId;
    domainId: DomainId;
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

/* --- Sparse Persisted DTOs (IDB & Backup v5) --- */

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
  friction?: Record<string, true>;
  blocks?: PersistedBlock[];
}

export interface BackupPayloadV5 {
  app: 'ekagrapatta';
  schemaVersion: number;
  exportedAt: number;
  meta: {
    config: MetaConfig;
    workspace: MetaWorkspace;
  };
  goals: GoalRecord[];
  days: Record<IsoDateKey, PersistedDayRecord>;
  calendar: Record<EventId, CalendarEvent>;
  notes: Record<string, NoteRecord>;
}
