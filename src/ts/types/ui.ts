/* =========================================================================
 * PARTITIONED EPHEMERAL UI STORES, NAVIGATION SNAPSHOT & DOM HELPER TYPES
 * ========================================================================= */
import type {
  DomElementMap,
  EagerDomButtonId,
  EagerDomHtmlId,
  LazyModalId,
  ModalDomButtonId,
  ModalDomHtmlId,
  ModalDomId,
  ModalDomInputId,
  ModalDomSelectId,
  ModalDomTextAreaId
} from './dom-ids.generated';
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
  StoreRevName,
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
import type { LiveFocusTimelineSegment } from './timer';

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

export type ReadonlyShellUi = Readonly<Omit<ShellUi, 'dirtyViews'>> & {
  readonly dirtyViews: ReadonlySet<WorkspaceViewId>;
};
export type ReadonlyFocusUi = Readonly<FocusUi>;
export type ReadonlyPlanUi = Readonly<Omit<PlanUi, 'evtRecWeekdays'>> & {
  readonly evtRecWeekdays: readonly number[];
};
export type ReadonlyInsightsUi = Readonly<InsightsUi>;
export type ReadonlyGmUi = Readonly<GmUi>;
export type ReadonlyNotesUi = Readonly<NotesUi>;
export type ReadonlySettingsUi = Readonly<Omit<SettingsUi, 'seasonDraftModes' | 'seasonDraftOffsets' | 'seasonDraftWeek'>> & {
  readonly seasonDraftModes: Readonly<FloorModesMap> | null;
  readonly seasonDraftOffsets: Readonly<FloorOffsetsMap> | null;
  readonly seasonDraftWeek: Readonly<RhythmWeek> | null;
};
export type ReadonlyDataUi = Readonly<DataUi>;
export type ReadonlyMlUi = Readonly<MlUi>;

export type ReactiveSurfaceId =
  | 'voice'
  | 'design-craft'
  | 'header'
  | 'goal-manager'
  | 'settings-modal'
  | 'manual-log-modal'
  | 'data-modal'
  | 'recovery-modal'
  | 'notes-drawer';

export interface ModalMountHooks {
  readonly wireModalEventsOnce: (id: ModalId) => void;
  readonly teardownModalEvents: (id?: ModalId) => void;
  readonly applyVoiceCopy: (scope?: HTMLElement | null) => void;
}

/* --- Workspace Views Registry --- */

interface WorkspaceViewConfig {
  panelId: EagerDomHtmlId;
  tabId: EagerDomButtonId;
  allowFocusMode: boolean;
  readonly revDeps: readonly StoreRevName[];
  render: () => void;
}

export type WorkspaceViewsRegistry = Record<WorkspaceViewId, WorkspaceViewConfig>;

export type ReactiveModalSurfaceId = 'goal-manager' | 'settings-modal' | 'data-modal' | 'notes-drawer';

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

export interface DomDatasetMap {
  /* Shell, header, timer & focus chrome */
  vt: string;
  accent: string;
  clock: string;
  mins: string;
  suppressClick: string;
  presetFocus: string;
  presetRest: string;
  restIdx: string;
  restRating: string;
  domainId: string;
  goalId: string;
  frictionId: string;
  sessionIdx: string;
  pickSessionRating: string;
  rateSessionKey: string;
  delSessionIdx: string;
  delSessionKey: string;

  /* Dayline */
  dlCenteredKey: string;
  dlCenteredAligned: string;
  dlDurPreset: string;
  dlNudgeDelta: string;
  dlNudgeId: string;
  dlBeadId: string;
  dlLoadId: string;
  dlPinId: string;
  dlShiftId: string;
  dlEditPlanId: string;
  dlDelPlanId: string;
  dlDelRestId: string;
  dlSelClose: string;

  /* Goal Manager */
  gmAccent: string;
  gmGoalId: string;
  gmOpenPlateGoal: string;
  gmEditPhase: string;
  gmDeletePhase: string;
  gmCloseCycle: string;
  gmEditCycle: string;
  gmDeleteCycle: string;
  gmTogglePosture: string;
  gmStartRename: string;
  gmSaveRename: string;
  gmCancelRename: string;
  gmRenameInput: string;
  gmArchiveDomain: string;
  gmRestoreDomain: string;

  /* Notes Drawer */
  domSig: string;
  noteKey: string;
  noteHitKey: string;
  noteHitDomain: string;
  noteHitDate: string;

  /* Modals & Settings */
  mlGoalSig: string;
  mlDomSig: string;
  mlDomainId: string;
  mlPresetMin: string;
  mlRating: string;
  rangeKey: string;
  dayRhythmPreset: string;
  craftKey: string;
  floorModeStep: string;
  floorStepDelta: string;
  floorWeekDay: string;
  seasonEdit: string;
  seasonDel: string;
  ritualEdit: string;
  ritualSave: string;
  ritualCancel: string;
  ritualMove: string;
  ritualDir: string;
  ritualDel: string;
  ritualTitleInput: string;
  ritualDescInput: string;
  cueEdit: string;
  cueSave: string;
  cueCancel: string;
  cueMove: string;
  cueDir: string;
  cueDel: string;
  cueInput: string;

  /* Insights */
  insRange: string;
  insFocusDomain: string;
  insSwitchAll: string;
  heatSpan: string;
  heatAligned: string;
  heatKey: string;
  baseKey: string;
  todIdx: string;
  wdKey: string;
  openPlanDate: string;

  /* Plan & Day Studio */
  hzMonths: string;
  weekScrollReset: string;
  planDate: string;
  planSelectDate: string;
  planOpenStudio: string;
  planWeekDate: string;
  planWeekSub: string;
  planDayTab: string;
  planDayMode: string;
  planStampPick: string;
  planToggleRhythm: string;
  planSlot: string;
  planRibbonDate: string;
  planRibbonNote: string;
  planHeadlineDate: string;
  planHeadlineStatus: string;
  planOpenDiary: string;
  planLogDate: string;
  planAddEvent: string;
  planEditEvent: string;
  planDeleteEvent: string;
  planSkipOccEvt: string;
  planSkipOccDate: string;
  planEvtGoalSig: string;
  planRecDow: string;
  planRemoveFeed: string;
  planAddSketch: string;
  planDurPreset: string;
  planSelectBlock: string;
  planEditBlockId: string;
  planDelBlockId: string;
  planDelRestId: string;
  planLoadFocus: string;
  planPinBlockId: string;
  planShiftBlockId: string;
  planFillPocketStart: string;
  planFillPocketEnd: string;
  planRateDate: string;
  planRateIdx: string;
  planRateVal: string;
  planDelSessDate: string;
  planDelSessIdx: string;
  planDelSessKey: string;
  planResumeGoal: string;
  planResumeNote: string;
  planManageGoal: string;
}

export type DomDatasetKey = keyof DomDatasetMap;

export interface ElProps {
  className?: string | null;
  dataset?: Partial<Record<DomDatasetKey, string | number | undefined>> | null;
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

export interface BtnProps {
  dataset?: Partial<Record<DomDatasetKey, string | number | undefined>> | null;
  id?: string | null;
  title?: string | null;
  hidden?: boolean;
  tabIndex?: number;
  role?: string | null;
  disabled?: boolean;
  [ariaAttr: `aria-${string}`]: string | number | boolean | null | undefined;
}

export interface ScopedListenFn {
  <K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    fn: (ev: WindowEventMap[K]) => void,
    extra?: AddEventListenerOptions
  ): void;
  <K extends keyof DocumentEventMap>(
    target: Document,
    type: K,
    fn: (ev: DocumentEventMap[K]) => void,
    extra?: AddEventListenerOptions
  ): void;
  <K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    fn: (ev: HTMLElementEventMap[K]) => void,
    extra?: AddEventListenerOptions
  ): void;
  (
    target: EventTarget,
    type: string,
    fn: (ev: Event) => void,
    extra?: AddEventListenerOptions
  ): void;
}

export interface ModalDomAccessor<M extends LazyModalId> {
  readonly byId: <K extends ModalDomId<M>>(id: K) => DomElementMap[K];
  readonly byInput: (id: ModalDomInputId<M>) => HTMLInputElement;
  readonly bySelect: (id: ModalDomSelectId<M>) => HTMLSelectElement;
  readonly byTextArea: (id: ModalDomTextAreaId<M>) => HTMLTextAreaElement;
  readonly byButton: (id: ModalDomButtonId<M>) => HTMLButtonElement;
  readonly setActiveTab: (id: ModalDomHtmlId<M>, active: boolean, ariaAttr?: string) => void;
}

export interface ModalEventBinder<M extends LazyModalId> extends ModalDomAccessor<M> {
  readonly onClick: (id: ModalDomHtmlId<M>, fn: (ev: MouseEvent) => void) => void;
  readonly onInput: (id: ModalDomInputId<M>, fn: (node: HTMLInputElement, ev: Event) => void) => void;
  readonly onTextAreaInput: (id: ModalDomTextAreaId<M>, fn: (node: HTMLTextAreaElement, ev: Event) => void) => void;
  readonly onChange: (id: ModalDomInputId<M>, fn: (node: HTMLInputElement, ev: Event) => void) => void;
  readonly onSelectChange: (id: ModalDomSelectId<M>, fn: (node: HTMLSelectElement, ev: Event) => void) => void;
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
