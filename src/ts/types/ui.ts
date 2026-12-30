/* =========================================================================
 * PARTITIONED EPHEMERAL UI STORES, NAVIGATION SNAPSHOT & DOM HELPER TYPES
 * ========================================================================= */
import type {
  BlockId,
  CycleId,
  DomainId,
  EventId,
  GoalId,
  InsightsRangeKey,
  IsoDateKey,
  ModalId,
  PhaseId,
  RestActivityId,
  RuleId,
  SeasonId,
  WorkspaceViewId
} from './ids';
import type {
  BlockBucket,
  BlockRating,
  CalendarTimeMode,
  DayMode,
  FloorModesMap,
  FloorOffsetsMap,
  FloorUnit,
  GoalKind,
  ModeCalcType,
  Posture,
  RhythmWeek
} from './schema';
import type { CrossMidnightSpillover } from './selectors';
import type { LiveFocusTimelineSegment } from './storage';

export interface ShellUi {
  activeView: WorkspaceViewId;
  focusMode: boolean;
  dirtyViews: Set<WorkspaceViewId>;
}

export interface FocusUi {
  frictionExpanded: boolean;
  confirmDeleteSessionKey: string | null;
  ratingSessionKey: string | null;
  intervalsOpen: boolean;
  restListOpen: boolean;
  igniteFloorIdx: number | null;
  skipMorphOnce: boolean;
  daylineMode: 'stream' | 'list';
  daylineSelectedId: BlockId | null;
  daylineComposerOpen: boolean;
  daylineEditId: BlockId | null;
  daylineDraftKind: 'anchored' | 'bead';
  daylineDraftBucket: BlockBucket;
  daylineLegendOpen: boolean;
}

export interface PlanUi {
  mode: 'month' | 'week';
  dayTab: 'agenda' | 'hours';
  rhythmOpen: boolean;
  horizonOpen: boolean;
  horizonMonths: 3 | 6 | 12;
  stampMode: DayMode | 'reset' | null;
  toolsOpen: boolean;
  cursorDateKey: IsoDateKey | null;
  selectedDateKey: IsoDateKey | null;
  selectedBlockId: BlockId | null;
  eventFormOpen: boolean;
  evtMoreOpen: boolean;
  editingEventId: EventId | null;
  evtDraftGoalId: GoalId | null;
  evtDraftTimeMode: CalendarTimeMode;
  evtRecWeekdays: number[];
  sketchFormOpen: boolean;
  editingBlockId: BlockId | null;
  sketchDraftKind: 'anchored' | 'bead';
  sketchDraftBucket: BlockBucket;
  studioPadBeforeMin: number;
  studioPadAfterMin: number;
}

export interface InsightsUi {
  range: InsightsRangeKey;
  domainScope: 'active' | 'all';
  heatSpan: 30 | 90;
  selectedHeatKey: IsoDateKey | null;
  pinnedBaseKey: IsoDateKey | null;
  pinnedRhythmKey: string | null;
  rhythmTab: 'hour' | 'weekday';
}

export interface GmUi {
  viewMode: 'manage' | 'archive';
  creating: boolean;
  selectedGoalId: GoalId | null;
  newKind: GoalKind;
  addDomainPosture: Posture;
  renamingDomainId: DomainId | null;
  confirmDeleteId: GoalId | null;
  pauseOpen: boolean;
  completeOpen: boolean;
  phaseFormOpen: boolean;
  editingPhaseId: PhaseId | null;
  cycleFormOpen: boolean;
  editingCycleId: CycleId | null;
  closingCycleId: CycleId | null;
}

export interface NotesUi {
  tab: 'scratch' | 'domain' | 'diary';
  pinnedDomainId: DomainId | null;
  diaryDateKey: IsoDateKey | null;
  searchOpen: boolean;
  searchQuery: string;
}

export interface SettingsUi {
  tab: 'prefs' | 'guide';
  editingRuleId: RuleId | null;
  editingRestId: RestActivityId | null;
  ritualsOpen: boolean;
  cuesOpen: boolean;
  seasonsOpen: boolean;
  seasonFormOpen: boolean;
  editingSeasonId: SeasonId | null;
  seasonDraftUnit: FloorUnit;
  seasonDraftModeCalc: ModeCalcType;
  seasonDraftModes: FloorModesMap | null;
  seasonDraftOffsets: FloorOffsetsMap | null;
  seasonDraftCustomWeek: boolean;
  seasonDraftWeek: RhythmWeek | null;
}

export interface DataUi {
  pasteOpen: boolean;
}

export interface MlUi {
  dateKey: IsoDateKey | null;
  goalId: GoalId | null;
  domainId: DomainId | null;
  minutes: number;
  posture: Posture;
  rating: BlockRating | null;
}

/* --- Workspace Views Registry --- */

interface WorkspaceViewConfig {
  panelId: string;
  tabId: string;
  allowFocusMode: boolean;
  render: () => void;
}

export type WorkspaceViewsRegistry = Record<WorkspaceViewId, WorkspaceViewConfig>;

/* --- Navigation API / History Fallback Contracts --- */

export type NavIntent = 'push' | 'replace' | 'pop-if-match';
type NavTransitionAction = 'noop' | 'pop' | 'replace' | 'push';

export interface NavTransitionDecision {
  action: NavTransitionAction;
  dateSyncedPop: boolean;
}

export interface NavSnapshot {
  __epNav: 1;
  view: WorkspaceViewId;
  focusMode: boolean;
  planMode: 'month' | 'week';
  planDayTab: 'agenda' | 'hours';
  planDate: IsoDateKey;
  planCursor: IsoDateKey;
  planEditor: 'event' | 'sketch' | null;
  modal: ModalId | null;
  notesTab: NotesUi['tab'] | null;
  notesDiaryDate: IsoDateKey | null;
  notesDomainId: DomainId | null;
  notesSearch: boolean;
  settingsTab: SettingsUi['tab'] | null;
  gmView: GmUi['viewMode'] | null;
}

/* --- Typed DOM / SVG Builder Props --- */

export type DomElement = HTMLElement | SVGElement;
export type DomChild = Node | string | false | null | undefined;

export interface ElProps {
  className?: string | null;
  dataset?: Record<string, string | undefined> | null;
  id?: string | null;
  title?: string | null;
  hidden?: boolean;
  tabIndex?: number;
  role?: string | null;
  label?: string | null;
  type?: string;
  value?: string | null;
  disabled?: boolean;
  checked?: boolean;
  readOnly?: boolean;
  maxLength?: number;
  placeholder?: string | null;
  href?: string | null;
  download?: string | null;
  [ariaAttr: `aria-${string}`]: string | number | boolean | null | undefined;
}

/* --- Shared Dayline & Plan Geometry Contracts --- */

export interface DaylineWindow {
  startMin: number;
  endMin: number;
}

export interface DaylineRenderContext {
  todayKey: IsoDateKey;
  nowMs: number;
  nowMin: number;
  isToday: boolean;
  liveSeg: LiveFocusTimelineSegment | null;
  spillover: CrossMidnightSpillover | null;
  win: DaylineWindow;
}
