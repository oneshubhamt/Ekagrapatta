/* =========================================================================
 * 4A. APP-WIDE RUNTIME STATE, ENCAPSULATED UI STORES & LIFECYCLE HOOKS (DOM-FREE)
 * ========================================================================= */
import {
  getLogicalDateKey,
  isValidIsoDate
} from '../core/utils';
import {
  sanitizeFloorUnit,
  sanitizeRhythmProfile
} from '../core/schema';
import {
  activeDateKey,
  setActiveDateKey,
  state
} from '../core/store';
import { recordDiagnostic } from '../storage/diagnostics';
import type {
  AppRuntimeUi,
  BlockBucket,
  BlockId,
  BlockLifecycleArgs,
  BlockLifecycleListener,
  CalendarTimeMode,
  DataUi,
  EventId,
  FloorUnit,
  FocusUi,
  GmUi,
  GoalId,
  InsightsUi,
  IsoDateKey,
  MlUi,
  NavIntent,
  NotesUi,
  PlanUi,
  ReadonlyDataUi,
  ReadonlyFocusUi,
  ReadonlyGmUi,
  ReadonlyInsightsUi,
  ReadonlyMlUi,
  ReadonlyNotesUi,
  ReadonlyPlanUi,
  ReadonlySettingsUi,
  ReadonlyShellUi,
  RhythmProfile,
  RuntimeHooks,
  SettingsUi,
  ShellUi,
  Unsubscribe,
  WorkspaceViewId
} from '../types/index';

let sessionDeleteArmTimerId: ReturnType<typeof setTimeout> | null = null;
let calendarGuardId: ReturnType<typeof setInterval> | null = null;
let calendarMinuteId: ReturnType<typeof setTimeout> | null = null;
let lastCalendarTickAt = Date.now();

let runtimeHooks: RuntimeHooks | null = null;

export function registerRuntimeHooks(hooks: RuntimeHooks): void {
  runtimeHooks = hooks;
}

function requireRuntimeHooks(): RuntimeHooks {
  if (!runtimeHooks) throw new Error('RuntimeHooks not wired — wireAppHooks() must run before runtime operations.');
  return runtimeHooks;
}

export function syncAppNav(intent: NavIntent = 'push'): void {
  requireRuntimeHooks().syncNav(intent);
}

export function isAppNavVtSuppressed(): boolean {
  return Boolean(requireRuntimeHooks().isNavVtSuppressed());
}

/* --- Encapsulated UI Store Factory (Shared by Bound Live Singleton & Isolated Runtimes) --- */

interface UiStoreInternal {
  readonly gm: GmUi;
  readonly notesUi: NotesUi;
  readonly shellUi: ShellUi;
  readonly focusUi: FocusUi;
  readonly insightsUi: InsightsUi;
  readonly planUi: PlanUi;
  readonly settingsUi: SettingsUi;
  readonly dataUi: DataUi;
  readonly mlUi: MlUi;
  readonly ui: AppRuntimeUi;
  readonly getSeasonDraftProfile: (unitOverride?: FloorUnit | null) => RhythmProfile;
  readonly markViewDirty: (view: WorkspaceViewId) => void;
  readonly clearViewDirty: (view: WorkspaceViewId) => void;
  readonly openFocusDaylineComposerState: (opts: { editId: BlockId | null; kind: 'anchored' | 'bead'; bucket: BlockBucket }) => void;
  readonly toggleFocusDrawer: (key: 'intervalsOpen' | 'restListOpen' | 'frictionExpanded' | 'daylineLegendOpen', force?: boolean) => boolean;
  readonly toggleFocusDaylineSelection: (id: BlockId | null) => BlockId | null;
  readonly toggleFocusRatingSessionKey: (key: string | null) => string | null;
  readonly setPlanSelection: (dateKey: IsoDateKey | null, opts?: { cursorDateKey?: IsoDateKey | null; clearTransient?: boolean }) => void;
  readonly openPlanEventEditorState: (opts: {
    selectedDateKey: IsoDateKey;
    editingEventId: EventId | null;
    evtMoreOpen: boolean;
    evtDraftGoalId: GoalId | null;
    evtDraftTimeMode: CalendarTimeMode;
    evtRecWeekdays: readonly number[];
  }) => void;
  readonly openPlanSketchEditorState: (opts: {
    selectedDateKey: IsoDateKey;
    editingBlockId: BlockId | null;
    kind: 'anchored' | 'bead';
    bucket: BlockBucket;
  }) => void;
  readonly togglePlanBlockSelection: (id: BlockId | null) => BlockId | null;
  readonly setGoalManagerSelection: (goalId: GoalId | null, opts?: { viewMode?: 'manage' | 'archive'; creating?: boolean }) => void;
  readonly resetGmSubpanels: () => void;
  readonly resetSettingsSubpanels: () => void;
  readonly resetPlanEventFormState: () => void;
  readonly resetPlanSketchFormState: (resetDraftStyle?: boolean) => void;
  readonly resetPlanTransientUi: () => void;
  readonly resetFocusDaylineComposer: () => void;
  readonly resetEphemeralForMidnight: (preserveActiveDiary?: boolean) => void;
}

let inlineEditorFlushQueued = false;
function scheduleInlineEditorRemoteFlush(): void {
  if (inlineEditorFlushQueued) return;
  inlineEditorFlushQueued = true;
  Promise.resolve().then(() => {
    if (!inlineEditorFlushQueued) return;
    inlineEditorFlushQueued = false;
    if (runtimeHooks) runtimeHooks.onInlineEditorClosed();
  });
}

function createUiStoreSet(opts: {
  onInlineEditorClosed?: () => void;
  onClearSessionDeleteArm?: () => void;
  onResetEphemeralBackup?: () => void;
  getPinnedDiaryKey?: () => string;
} = {}): UiStoreInternal {
  const _gm: GmUi = {
    viewMode: 'manage',
    creating: false,
    selectedGoalId: null,
    newKind: 'goal',
    addDomainPosture: 'seated',
    renamingDomainId: null,
    confirmDeleteId: null,
    pauseOpen: false,
    completeOpen: false,
    phaseFormOpen: false,
    editingPhaseId: null,
    cycleFormOpen: false,
    editingCycleId: null,
    closingCycleId: null
  };
  const _notesUi: NotesUi = {
    tab: 'scratch',
    pinnedDomainId: null,
    diaryDateKey: null,
    searchOpen: false,
    searchQuery: ''
  };
  const _shellUi: ShellUi = {
    activeView: 'focus',
    focusMode: false,
    dirtyViews: new Set(['plan', 'insights'])
  };
  const _focusUi: FocusUi = {
    frictionExpanded: false,
    confirmDeleteSessionKey: null,
    ratingSessionKey: null,
    intervalsOpen: false,
    restListOpen: false,
    igniteFloorIdx: null,
    skipMorphOnce: false,
    daylineMode: 'stream',
    daylineSelectedId: null,
    daylineComposerOpen: false,
    daylineEditId: null,
    daylineDraftKind: 'anchored',
    daylineDraftBucket: 'anytime',
    daylineLegendOpen: false
  };
  const _insightsUi: InsightsUi = {
    range: '30d',
    domainScope: 'active',
    heatSpan: 90,
    selectedHeatKey: null,
    pinnedBaseKey: null,
    pinnedRhythmKey: null,
    rhythmTab: 'hour'
  };
  const _planUi: PlanUi = {
    mode: 'month',
    dayTab: 'agenda',
    rhythmOpen: false,
    horizonOpen: true,
    horizonMonths: 6,
    stampMode: null,
    toolsOpen: false,
    cursorDateKey: null,
    selectedDateKey: null,
    selectedBlockId: null,
    eventFormOpen: false,
    evtMoreOpen: false,
    editingEventId: null,
    evtDraftGoalId: null,
    evtDraftTimeMode: 'interval',
    evtRecWeekdays: [],
    sketchFormOpen: false,
    editingBlockId: null,
    sketchDraftKind: 'anchored',
    sketchDraftBucket: 'anytime',
    studioPadBeforeMin: 0,
    studioPadAfterMin: 0
  };
  const _settingsUi: SettingsUi = {
    tab: 'prefs',
    editingRuleId: null,
    editingRestId: null,
    ritualsOpen: false,
    cuesOpen: false,
    seasonsOpen: false,
    seasonFormOpen: false,
    editingSeasonId: null,
    seasonDraftUnit: 'blocks',
    seasonDraftModeCalc: 'explicit',
    seasonDraftModes: null,
    seasonDraftOffsets: null,
    seasonDraftCustomWeek: false,
    seasonDraftWeek: null
  };
  const _dataUi: DataUi = { pasteOpen: false };
  const _mlUi: MlUi = {
    dateKey: null,
    goalId: null,
    domainId: null,
    minutes: 25,
    posture: 'seated',
    rating: null
  };

  const resetGmSubpanelsLocal = (): void => {
    _gm.pauseOpen = false;
    _gm.completeOpen = false;
    _gm.phaseFormOpen = false;
    _gm.editingPhaseId = null;
    _gm.cycleFormOpen = false;
    _gm.editingCycleId = null;
    _gm.closingCycleId = null;
  };

  const resetSettingsSubpanelsLocal = (): void => {
    _settingsUi.editingRuleId = null;
    _settingsUi.editingRestId = null;
    _settingsUi.ritualsOpen = false;
    _settingsUi.cuesOpen = false;
    _settingsUi.seasonsOpen = false;
    _settingsUi.seasonFormOpen = false;
    _settingsUi.editingSeasonId = null;
  };

  const resetPlanEventFormStateLocal = (): void => {
    const wasOpen = _planUi.eventFormOpen;
    _planUi.eventFormOpen = false;
    _planUi.evtMoreOpen = false;
    _planUi.editingEventId = null;
    _planUi.evtDraftGoalId = null;
    _planUi.evtDraftTimeMode = 'interval';
    _planUi.evtRecWeekdays = [];
    if (wasOpen) opts.onInlineEditorClosed?.();
  };

  const resetPlanSketchFormStateLocal = (resetDraftStyle = false): void => {
    const wasOpen = _planUi.sketchFormOpen;
    _planUi.sketchFormOpen = false;
    _planUi.editingBlockId = null;
    if (resetDraftStyle) {
      _planUi.sketchDraftKind = 'anchored';
      _planUi.sketchDraftBucket = 'anytime';
    }
    if (wasOpen) opts.onInlineEditorClosed?.();
  };

  const resetPlanTransientUiLocal = (): void => {
    _planUi.selectedBlockId = null;
    _planUi.rhythmOpen = false;
    resetPlanEventFormStateLocal();
    resetPlanSketchFormStateLocal(true);
    _planUi.studioPadBeforeMin = 0;
    _planUi.studioPadAfterMin = 0;
  };

  const resetFocusDaylineComposerLocal = (): void => {
    const wasOpen = _focusUi.daylineComposerOpen;
    _focusUi.daylineComposerOpen = false;
    _focusUi.daylineEditId = null;
    _focusUi.daylineDraftKind = 'anchored';
    _focusUi.daylineDraftBucket = 'anytime';
    if (wasOpen) opts.onInlineEditorClosed?.();
  };

  const resetEphemeralForMidnightLocal = (preserveActiveDiary = true): void => {
    const activeDiaryKey = (preserveActiveDiary && _notesUi.tab === 'diary')
      ? (opts.getPinnedDiaryKey?.() ?? '')
      : '';
    const pinnedDiaryDate = activeDiaryKey.startsWith('diary:') ? activeDiaryKey.slice(6) : '';
    _notesUi.diaryDateKey = (pinnedDiaryDate && isValidIsoDate(pinnedDiaryDate) && pinnedDiaryDate !== activeDateKey)
      ? pinnedDiaryDate
      : null;
    _mlUi.dateKey = null;
    _insightsUi.selectedHeatKey = null;
    _insightsUi.pinnedBaseKey = null;
    _insightsUi.pinnedRhythmKey = null;
    if (opts.onClearSessionDeleteArm) opts.onClearSessionDeleteArm();
    else _focusUi.confirmDeleteSessionKey = null;
    _focusUi.ratingSessionKey = null;
    _focusUi.daylineSelectedId = null;
    _focusUi.igniteFloorIdx = null;
    resetFocusDaylineComposerLocal();
    _planUi.cursorDateKey = null;
    _planUi.selectedDateKey = null;
    resetPlanTransientUiLocal();
  };

  const resetEphemeralForBackupLocal = (): void => {
    resetEphemeralForMidnightLocal(false);
    resetGmSubpanelsLocal();
    resetSettingsSubpanelsLocal();
    _shellUi.focusMode = false;
    _shellUi.dirtyViews.clear();
    _notesUi.pinnedDomainId = null;
    _notesUi.searchOpen = false;
    _notesUi.searchQuery = '';
    opts.onResetEphemeralBackup?.();
    _insightsUi.rhythmTab = 'hour';
    _focusUi.frictionExpanded = false;
    _focusUi.intervalsOpen = false;
    _focusUi.restListOpen = false;
    _focusUi.igniteFloorIdx = null;
    _focusUi.daylineMode = 'stream';
    _focusUi.daylineLegendOpen = false;
    _dataUi.pasteOpen = false;
    _planUi.mode = 'month';
    _planUi.dayTab = 'agenda';
    _planUi.horizonOpen = true;
    _planUi.horizonMonths = 6;
    _planUi.stampMode = null;
    _planUi.toolsOpen = false;
    _gm.viewMode = 'manage';
    _gm.creating = false;
    _gm.renamingDomainId = null;
    _gm.confirmDeleteId = null;
    _settingsUi.tab = 'prefs';
    _settingsUi.seasonDraftModes = null;
    _settingsUi.seasonDraftOffsets = null;
    _settingsUi.seasonDraftCustomWeek = false;
    _settingsUi.seasonDraftWeek = null;
  };

  const resetAllLocal = (): void => {
    resetEphemeralForBackupLocal();
    _shellUi.activeView = 'focus';
    _shellUi.dirtyViews.add('plan');
    _shellUi.dirtyViews.add('insights');
    _focusUi.skipMorphOnce = false;
    _insightsUi.range = '30d';
    _insightsUi.domainScope = 'active';
    _insightsUi.heatSpan = 90;
    _notesUi.tab = 'scratch';
    _gm.selectedGoalId = null;
    _gm.newKind = 'goal';
    _gm.addDomainPosture = 'seated';
    _settingsUi.seasonDraftUnit = 'blocks';
    _settingsUi.seasonDraftModeCalc = 'explicit';
    _mlUi.goalId = null;
    _mlUi.domainId = null;
    _mlUi.minutes = 25;
    _mlUi.posture = 'seated';
    _mlUi.rating = null;
  };

  const setShellStateLocal = (patch: Partial<Pick<ShellUi, 'activeView' | 'focusMode'>>): void => {
    if (patch.activeView !== undefined) {
      _shellUi.activeView = patch.activeView;
      if (patch.activeView !== 'focus' && patch.focusMode === undefined) _shellUi.focusMode = false;
    }
    if (patch.focusMode !== undefined) {
      _shellUi.focusMode = _shellUi.activeView === 'focus' ? patch.focusMode : false;
    }
  };

  const setFocusUiStateLocal = (patch: Partial<Omit<FocusUi, 'confirmDeleteSessionKey'>>): void => {
    const wasComposerOpen = _focusUi.daylineComposerOpen;
    if (patch.frictionExpanded !== undefined) _focusUi.frictionExpanded = patch.frictionExpanded;
    if (patch.ratingSessionKey !== undefined) _focusUi.ratingSessionKey = patch.ratingSessionKey;
    if (patch.intervalsOpen !== undefined) _focusUi.intervalsOpen = patch.intervalsOpen;
    if (patch.restListOpen !== undefined) _focusUi.restListOpen = patch.restListOpen;
    if (patch.igniteFloorIdx !== undefined) _focusUi.igniteFloorIdx = patch.igniteFloorIdx;
    if (patch.skipMorphOnce !== undefined) _focusUi.skipMorphOnce = patch.skipMorphOnce;
    if (patch.daylineMode !== undefined) _focusUi.daylineMode = patch.daylineMode;
    if (patch.daylineSelectedId !== undefined) _focusUi.daylineSelectedId = patch.daylineSelectedId;
    if (patch.daylineComposerOpen !== undefined) {
      _focusUi.daylineComposerOpen = patch.daylineComposerOpen;
      if (!patch.daylineComposerOpen && patch.daylineEditId === undefined) _focusUi.daylineEditId = null;
    }
    if (patch.daylineEditId !== undefined) _focusUi.daylineEditId = patch.daylineEditId;
    if (patch.daylineDraftKind !== undefined) _focusUi.daylineDraftKind = patch.daylineDraftKind;
    if (patch.daylineDraftBucket !== undefined) _focusUi.daylineDraftBucket = patch.daylineDraftBucket;
    if (patch.daylineLegendOpen !== undefined) _focusUi.daylineLegendOpen = patch.daylineLegendOpen;
    if (wasComposerOpen && !_focusUi.daylineComposerOpen) opts.onInlineEditorClosed?.();
  };

  const setPlanUiStateLocal = (patch: Partial<PlanUi>): void => {
    const prevDate = _planUi.selectedDateKey;
    if (patch.mode !== undefined) _planUi.mode = patch.mode;
    if (patch.dayTab !== undefined) _planUi.dayTab = patch.dayTab;
    if (patch.rhythmOpen !== undefined) _planUi.rhythmOpen = patch.rhythmOpen;
    if (patch.horizonOpen !== undefined) _planUi.horizonOpen = patch.horizonOpen;
    if (patch.horizonMonths !== undefined) _planUi.horizonMonths = patch.horizonMonths;
    if (patch.stampMode !== undefined) _planUi.stampMode = patch.stampMode;
    if (patch.toolsOpen !== undefined) _planUi.toolsOpen = patch.toolsOpen;
    if (patch.cursorDateKey !== undefined) _planUi.cursorDateKey = patch.cursorDateKey;
    if (patch.selectedDateKey !== undefined) {
      _planUi.selectedDateKey = patch.selectedDateKey;
      if (patch.selectedDateKey !== prevDate) {
        if (patch.selectedBlockId === undefined) _planUi.selectedBlockId = null;
        if (patch.eventFormOpen === undefined && patch.editingEventId === undefined && _planUi.editingEventId !== null) {
          resetPlanEventFormStateLocal();
        }
        if (patch.sketchFormOpen === undefined && patch.editingBlockId === undefined && _planUi.editingBlockId !== null) {
          resetPlanSketchFormStateLocal();
        }
      }
    }
    if (patch.selectedBlockId !== undefined) _planUi.selectedBlockId = patch.selectedBlockId;
    if (patch.eventFormOpen !== undefined) _planUi.eventFormOpen = patch.eventFormOpen;
    if (patch.evtMoreOpen !== undefined) _planUi.evtMoreOpen = patch.evtMoreOpen;
    if (patch.editingEventId !== undefined) _planUi.editingEventId = patch.editingEventId;
    if (patch.evtDraftGoalId !== undefined) _planUi.evtDraftGoalId = patch.evtDraftGoalId;
    if (patch.evtDraftTimeMode !== undefined) _planUi.evtDraftTimeMode = patch.evtDraftTimeMode;
    if (patch.evtRecWeekdays !== undefined) _planUi.evtRecWeekdays = [...patch.evtRecWeekdays];
    if (patch.sketchFormOpen !== undefined) _planUi.sketchFormOpen = patch.sketchFormOpen;
    if (patch.editingBlockId !== undefined) _planUi.editingBlockId = patch.editingBlockId;
    if (patch.sketchDraftKind !== undefined) _planUi.sketchDraftKind = patch.sketchDraftKind;
    if (patch.sketchDraftBucket !== undefined) _planUi.sketchDraftBucket = patch.sketchDraftBucket;
    if (patch.studioPadBeforeMin !== undefined) _planUi.studioPadBeforeMin = patch.studioPadBeforeMin;
    if (patch.studioPadAfterMin !== undefined) _planUi.studioPadAfterMin = patch.studioPadAfterMin;
  };

  const setGoalManagerStateLocal = (patch: Partial<GmUi>): void => {
    const goalSwitched = patch.selectedGoalId !== undefined && patch.selectedGoalId !== _gm.selectedGoalId;
    const viewSwitched = patch.viewMode !== undefined && patch.viewMode !== _gm.viewMode;
    const enteredCreate = patch.creating === true && !_gm.creating;
    if (goalSwitched || viewSwitched || enteredCreate) {
      resetGmSubpanelsLocal();
      if (patch.renamingDomainId === undefined) _gm.renamingDomainId = null;
      if (patch.confirmDeleteId === undefined) _gm.confirmDeleteId = null;
    }
    if (patch.viewMode !== undefined) _gm.viewMode = patch.viewMode;
    if (patch.creating !== undefined) _gm.creating = patch.creating;
    if (patch.selectedGoalId !== undefined) _gm.selectedGoalId = patch.selectedGoalId;
    if (patch.newKind !== undefined) _gm.newKind = patch.newKind;
    if (patch.addDomainPosture !== undefined) _gm.addDomainPosture = patch.addDomainPosture;
    if (patch.renamingDomainId !== undefined) _gm.renamingDomainId = patch.renamingDomainId;
    if (patch.confirmDeleteId !== undefined) _gm.confirmDeleteId = patch.confirmDeleteId;
    if (patch.pauseOpen !== undefined) _gm.pauseOpen = patch.pauseOpen;
    if (patch.completeOpen !== undefined) _gm.completeOpen = patch.completeOpen;
    if (patch.phaseFormOpen !== undefined) {
      _gm.phaseFormOpen = patch.phaseFormOpen;
      if (!patch.phaseFormOpen && patch.editingPhaseId === undefined) _gm.editingPhaseId = null;
    }
    if (patch.editingPhaseId !== undefined) _gm.editingPhaseId = patch.editingPhaseId;
    if (patch.cycleFormOpen !== undefined) {
      _gm.cycleFormOpen = patch.cycleFormOpen;
      if (!patch.cycleFormOpen && patch.editingCycleId === undefined) _gm.editingCycleId = null;
    }
    if (patch.editingCycleId !== undefined) _gm.editingCycleId = patch.editingCycleId;
    if (patch.closingCycleId !== undefined) _gm.closingCycleId = patch.closingCycleId;
  };

  const setNotesDrawerStateLocal = (patch: Partial<NotesUi>): void => {
    if (patch.tab !== undefined) _notesUi.tab = patch.tab;
    if (patch.pinnedDomainId !== undefined) _notesUi.pinnedDomainId = patch.pinnedDomainId;
    if (patch.diaryDateKey !== undefined) _notesUi.diaryDateKey = patch.diaryDateKey;
    if (patch.searchOpen !== undefined) {
      _notesUi.searchOpen = patch.searchOpen;
      if (!patch.searchOpen && patch.searchQuery === undefined) _notesUi.searchQuery = '';
    }
    if (patch.searchQuery !== undefined) _notesUi.searchQuery = patch.searchQuery;
  };

  const setSettingsUiStateLocal = (patch: Partial<SettingsUi>): void => {
    const tabSwitched = patch.tab !== undefined && patch.tab !== _settingsUi.tab;
    if (tabSwitched) {
      if (patch.editingRuleId === undefined) _settingsUi.editingRuleId = null;
      if (patch.editingRestId === undefined) _settingsUi.editingRestId = null;
      if (patch.seasonFormOpen === undefined) _settingsUi.seasonFormOpen = false;
      if (patch.editingSeasonId === undefined) _settingsUi.editingSeasonId = null;
    }
    if (patch.tab !== undefined) _settingsUi.tab = patch.tab;
    if (patch.ritualsOpen !== undefined) {
      _settingsUi.ritualsOpen = patch.ritualsOpen;
      if (!patch.ritualsOpen && patch.editingRestId === undefined) _settingsUi.editingRestId = null;
    }
    if (patch.cuesOpen !== undefined) {
      _settingsUi.cuesOpen = patch.cuesOpen;
      if (!patch.cuesOpen && patch.editingRuleId === undefined) _settingsUi.editingRuleId = null;
    }
    if (patch.seasonsOpen !== undefined) {
      _settingsUi.seasonsOpen = patch.seasonsOpen;
      if (!patch.seasonsOpen) {
        if (patch.seasonFormOpen === undefined) _settingsUi.seasonFormOpen = false;
        if (patch.editingSeasonId === undefined) _settingsUi.editingSeasonId = null;
      }
    }
    if (patch.seasonFormOpen !== undefined) {
      _settingsUi.seasonFormOpen = patch.seasonFormOpen;
      if (!patch.seasonFormOpen && patch.editingSeasonId === undefined) _settingsUi.editingSeasonId = null;
    }
    if (patch.editingRuleId !== undefined) _settingsUi.editingRuleId = patch.editingRuleId;
    if (patch.editingRestId !== undefined) _settingsUi.editingRestId = patch.editingRestId;
    if (patch.editingSeasonId !== undefined) _settingsUi.editingSeasonId = patch.editingSeasonId;
    if (patch.seasonDraftUnit !== undefined) _settingsUi.seasonDraftUnit = patch.seasonDraftUnit;
    if (patch.seasonDraftModeCalc !== undefined) _settingsUi.seasonDraftModeCalc = patch.seasonDraftModeCalc;
    if (patch.seasonDraftModes !== undefined) _settingsUi.seasonDraftModes = patch.seasonDraftModes ? { ...patch.seasonDraftModes } : null;
    if (patch.seasonDraftOffsets !== undefined) _settingsUi.seasonDraftOffsets = patch.seasonDraftOffsets ? { ...patch.seasonDraftOffsets } : null;
    if (patch.seasonDraftCustomWeek !== undefined) _settingsUi.seasonDraftCustomWeek = patch.seasonDraftCustomWeek;
    if (patch.seasonDraftWeek !== undefined) _settingsUi.seasonDraftWeek = patch.seasonDraftWeek ? { ...patch.seasonDraftWeek } : null;
  };

  const setInsightsFiltersLocal = (patch: Partial<InsightsUi>): void => {
    if (patch.range !== undefined) {
      _insightsUi.range = patch.range;
      if (patch.pinnedRhythmKey === undefined) _insightsUi.pinnedRhythmKey = null;
      if (patch.pinnedBaseKey === undefined) _insightsUi.pinnedBaseKey = null;
    }
    if (patch.domainScope !== undefined) {
      _insightsUi.domainScope = patch.domainScope;
      if (patch.pinnedRhythmKey === undefined) _insightsUi.pinnedRhythmKey = null;
      if (patch.pinnedBaseKey === undefined) _insightsUi.pinnedBaseKey = null;
      if (patch.selectedHeatKey === undefined) _insightsUi.selectedHeatKey = null;
    }
    if (patch.heatSpan !== undefined) {
      _insightsUi.heatSpan = patch.heatSpan;
      if (patch.selectedHeatKey === undefined) _insightsUi.selectedHeatKey = null;
    }
    if (patch.selectedHeatKey !== undefined) _insightsUi.selectedHeatKey = patch.selectedHeatKey;
    if (patch.pinnedBaseKey !== undefined) _insightsUi.pinnedBaseKey = patch.pinnedBaseKey;
    if (patch.rhythmTab !== undefined) {
      _insightsUi.rhythmTab = patch.rhythmTab;
      if (patch.pinnedRhythmKey === undefined) _insightsUi.pinnedRhythmKey = null;
    }
    if (patch.pinnedRhythmKey !== undefined) _insightsUi.pinnedRhythmKey = patch.pinnedRhythmKey;
  };

  const setManualLogTargetLocal = (patch: Partial<MlUi>): void => {
    if (patch.dateKey !== undefined) _mlUi.dateKey = patch.dateKey;
    if (patch.goalId !== undefined) _mlUi.goalId = patch.goalId;
    if (patch.domainId !== undefined) _mlUi.domainId = patch.domainId;
    if (patch.minutes !== undefined) _mlUi.minutes = patch.minutes;
    if (patch.posture !== undefined) _mlUi.posture = patch.posture;
    if (patch.rating !== undefined) _mlUi.rating = patch.rating;
  };

  const setDataUiStateLocal = (patch: Partial<DataUi>): void => {
    if (patch.pasteOpen !== undefined) _dataUi.pasteOpen = patch.pasteOpen;
  };

  const clearAllDirtyViewsLocal = (): void => { _shellUi.dirtyViews.clear(); };

  const ui: AppRuntimeUi = {
    shellUi: _shellUi,
    focusUi: _focusUi,
    insightsUi: _insightsUi,
    planUi: _planUi,
    gm: _gm,
    notesUi: _notesUi,
    settingsUi: _settingsUi,
    dataUi: _dataUi,
    mlUi: _mlUi,
    setShellState: setShellStateLocal,
    setFocusUiState: setFocusUiStateLocal,
    setPlanUiState: setPlanUiStateLocal,
    setGoalManagerState: setGoalManagerStateLocal,
    setNotesDrawerState: setNotesDrawerStateLocal,
    setSettingsUiState: setSettingsUiStateLocal,
    setInsightsFilters: setInsightsFiltersLocal,
    setManualLogTarget: setManualLogTargetLocal,
    setDataUiState: setDataUiStateLocal,
    clearAllDirtyViews: clearAllDirtyViewsLocal,
    resetEphemeralForBackup: resetEphemeralForBackupLocal,
    resetAll: resetAllLocal
  };

  return {
    gm: _gm,
    notesUi: _notesUi,
    shellUi: _shellUi,
    focusUi: _focusUi,
    insightsUi: _insightsUi,
    planUi: _planUi,
    settingsUi: _settingsUi,
    dataUi: _dataUi,
    mlUi: _mlUi,
    ui,
    getSeasonDraftProfile: (unitOverride: FloorUnit | null = null): RhythmProfile => {
      const unit = sanitizeFloorUnit(unitOverride || _settingsUi.seasonDraftUnit);
      return sanitizeRhythmProfile({
        modeCalc: _settingsUi.seasonDraftModeCalc,
        modes: _settingsUi.seasonDraftModes,
        offsets: _settingsUi.seasonDraftOffsets,
        week: _settingsUi.seasonDraftCustomWeek ? _settingsUi.seasonDraftWeek : null
      }, unit, true);
    },
    markViewDirty: (view) => { _shellUi.dirtyViews.add(view); },
    clearViewDirty: (view) => { _shellUi.dirtyViews.delete(view); },
    openFocusDaylineComposerState: (cfg) => {
      _focusUi.daylineMode = 'stream';
      _focusUi.daylineComposerOpen = true;
      _focusUi.daylineEditId = cfg.editId;
      _focusUi.daylineDraftKind = cfg.kind;
      _focusUi.daylineDraftBucket = cfg.bucket;
    },
    toggleFocusDrawer: (key, force) => {
      const next = typeof force === 'boolean' ? force : !_focusUi[key];
      _focusUi[key] = next;
      return next;
    },
    toggleFocusDaylineSelection: (id) => {
      _focusUi.daylineSelectedId = (id !== null && _focusUi.daylineSelectedId === id) ? null : id;
      return _focusUi.daylineSelectedId;
    },
    toggleFocusRatingSessionKey: (key) => {
      _focusUi.ratingSessionKey = (key !== null && _focusUi.ratingSessionKey === key) ? null : key;
      return _focusUi.ratingSessionKey;
    },
    setPlanSelection: (dateKey, cfg = {}) => {
      _planUi.selectedDateKey = dateKey;
      if (cfg.cursorDateKey !== undefined) _planUi.cursorDateKey = cfg.cursorDateKey;
      if (cfg.clearTransient) resetPlanTransientUiLocal();
      else _planUi.selectedBlockId = null;
    },
    openPlanEventEditorState: (cfg) => {
      _planUi.selectedDateKey = cfg.selectedDateKey;
      _planUi.eventFormOpen = true;
      resetPlanSketchFormStateLocal();
      _planUi.editingEventId = cfg.editingEventId;
      _planUi.evtMoreOpen = cfg.evtMoreOpen;
      _planUi.evtDraftGoalId = cfg.evtDraftGoalId;
      _planUi.evtDraftTimeMode = cfg.evtDraftTimeMode;
      _planUi.evtRecWeekdays = [...cfg.evtRecWeekdays];
    },
    openPlanSketchEditorState: (cfg) => {
      _planUi.selectedDateKey = cfg.selectedDateKey;
      _planUi.sketchFormOpen = true;
      resetPlanEventFormStateLocal();
      _planUi.editingBlockId = cfg.editingBlockId;
      _planUi.sketchDraftKind = cfg.kind;
      _planUi.sketchDraftBucket = cfg.bucket;
    },
    togglePlanBlockSelection: (id) => {
      _planUi.selectedBlockId = (id !== null && _planUi.selectedBlockId === id) ? null : id;
      return _planUi.selectedBlockId;
    },
    setGoalManagerSelection: (goalId, cfg = {}) => {
      resetGmSubpanelsLocal();
      if (cfg.viewMode !== undefined) _gm.viewMode = cfg.viewMode;
      if (cfg.creating !== undefined) _gm.creating = cfg.creating;
      _gm.selectedGoalId = goalId;
      _gm.renamingDomainId = null;
      _gm.confirmDeleteId = null;
    },
    resetGmSubpanels: resetGmSubpanelsLocal,
    resetSettingsSubpanels: resetSettingsSubpanelsLocal,
    resetPlanEventFormState: resetPlanEventFormStateLocal,
    resetPlanSketchFormState: resetPlanSketchFormStateLocal,
    resetPlanTransientUi: resetPlanTransientUiLocal,
    resetFocusDaylineComposer: resetFocusDaylineComposerLocal,
    resetEphemeralForMidnight: resetEphemeralForMidnightLocal
  };
}

export function createIsolatedUiStores(): AppRuntimeUi {
  return createUiStoreSet().ui;
}

const defaultUi = createUiStoreSet({
  onInlineEditorClosed: scheduleInlineEditorRemoteFlush,
  onClearSessionDeleteArm: () => clearSessionDeleteArm(),
  onResetEphemeralBackup: () => {
    clearPendingMidnightInvalidate();
    inlineEditorFlushQueued = false;
    if (runtimeHooks) runtimeHooks.onResetNotesSearch();
  },
  getPinnedDiaryKey: () => requireRuntimeHooks().getActiveFocusedDiaryNoteKey()
});

export const gm: ReadonlyGmUi = defaultUi.gm;
export const notesUi: ReadonlyNotesUi = defaultUi.notesUi;
export const shellUi: ReadonlyShellUi = defaultUi.shellUi;
export const focusUi: ReadonlyFocusUi = defaultUi.focusUi;
export const insightsUi: ReadonlyInsightsUi = defaultUi.insightsUi;
export const planUi: ReadonlyPlanUi = defaultUi.planUi;
export const settingsUi: ReadonlySettingsUi = defaultUi.settingsUi;
export const dataUi: ReadonlyDataUi = defaultUi.dataUi;
export const mlUi: ReadonlyMlUi = defaultUi.mlUi;

export const getSeasonDraftProfile = defaultUi.getSeasonDraftProfile;
export const setShellState = defaultUi.ui.setShellState;
export const markViewDirty = defaultUi.markViewDirty;
export const clearViewDirty = defaultUi.clearViewDirty;
export const clearAllDirtyViews = defaultUi.ui.clearAllDirtyViews;
export const setFocusUiState = defaultUi.ui.setFocusUiState;
export const openFocusDaylineComposerState = defaultUi.openFocusDaylineComposerState;
export const toggleFocusDrawer = defaultUi.toggleFocusDrawer;
export const toggleFocusDaylineSelection = defaultUi.toggleFocusDaylineSelection;
export const toggleFocusRatingSessionKey = defaultUi.toggleFocusRatingSessionKey;
export const setPlanUiState = defaultUi.ui.setPlanUiState;
export const setPlanSelection = defaultUi.setPlanSelection;
export const openPlanEventEditorState = defaultUi.openPlanEventEditorState;
export const openPlanSketchEditorState = defaultUi.openPlanSketchEditorState;
export const togglePlanBlockSelection = defaultUi.togglePlanBlockSelection;
export const setGoalManagerState = defaultUi.ui.setGoalManagerState;
export const setGoalManagerSelection = defaultUi.setGoalManagerSelection;
export const setNotesDrawerState = defaultUi.ui.setNotesDrawerState;
export const setSettingsUiState = defaultUi.ui.setSettingsUiState;
export const setInsightsFilters = defaultUi.ui.setInsightsFilters;
export const setManualLogTarget = defaultUi.ui.setManualLogTarget;
export const setDataUiState = defaultUi.ui.setDataUiState;
export const resetAllUiStores = defaultUi.ui.resetAll;

// Decoupled block & workspace lifecycle hook seam ('block:inscribed' | 'block:rated' | 'block:deleted' | 'workspace:replaced')
const runtimeCacheResetters = new Set<() => void>();

export function registerCacheReset(fn: () => void): Unsubscribe {
  runtimeCacheResetters.add(fn);
  return () => { runtimeCacheResetters.delete(fn); };
}

export function resetRegisteredCaches(): void {
  for (const fn of runtimeCacheResetters) {
    try { fn(); } catch (err) { recordDiagnostic('runtime', 'cache-reset-failed', err); }
  }
}

const blockLifecycleListeners = new Set<BlockLifecycleListener>();
export function onBlockEvent(fn: BlockLifecycleListener): Unsubscribe {
  if (typeof fn !== 'function') return () => {};
  blockLifecycleListeners.add(fn);
  return () => { blockLifecycleListeners.delete(fn); };
}

export function emitBlockLifecycle(...args: BlockLifecycleArgs): void {
  for (const fn of blockLifecycleListeners) {
    try { fn(...args); } catch (err) { recordDiagnostic('runtime', 'block-lifecycle-listener-failed', err); }
  }
}

export const resetGmSubpanels = defaultUi.resetGmSubpanels;
export const resetPlanEventFormState = defaultUi.resetPlanEventFormState;
export const resetPlanSketchFormState = defaultUi.resetPlanSketchFormState;
export const resetPlanTransientUi = defaultUi.resetPlanTransientUi;
export const resetFocusDaylineComposer = defaultUi.resetFocusDaylineComposer;

export function clearSessionDeleteArm(): void {
  if (sessionDeleteArmTimerId !== null) {
    clearTimeout(sessionDeleteArmTimerId);
    sessionDeleteArmTimerId = null;
  }
  defaultUi.focusUi.confirmDeleteSessionKey = null;
}

export function armSessionDelete(rowKey: string, onExpire?: (() => void) | null, delayMs = 4000): void {
  clearSessionDeleteArm();
  defaultUi.focusUi.confirmDeleteSessionKey = rowKey;
  sessionDeleteArmTimerId = setTimeout(() => {
    sessionDeleteArmTimerId = null;
    if (defaultUi.focusUi.confirmDeleteSessionKey === rowKey) {
      defaultUi.focusUi.confirmDeleteSessionKey = null;
      if (typeof onExpire === 'function') onExpire();
    }
  }, delayMs);
}

function resetEphemeralUiForMidnight(preserveActiveDiary = true): void {
  defaultUi.resetEphemeralForMidnight(preserveActiveDiary);
}

export const resetEphemeralUiForBackup = defaultUi.ui.resetEphemeralForBackup;
export const resetSettingsSubpanels = defaultUi.resetSettingsSubpanels;

export function showToast(msg: string): void {
  requireRuntimeHooks().showToast(msg);
}

let midnightInvalidateQueued = false;
export function clearPendingMidnightInvalidate(): void {
  midnightInvalidateQueued = false;
}

function flushMidnightInvalidate(): void {
  if (!midnightInvalidateQueued) return;
  midnightInvalidateQueued = false;
  requireRuntimeHooks().onMidnightInvalidate();
}

export function checkMidnightRollover(deferInvalidate = false): boolean {
  const nowKey = getLogicalDateKey(new Date(), state?.config?.dayCutoffMin);
  if (nowKey !== activeDateKey) {
    setActiveDateKey(nowKey);
    resetEphemeralUiForMidnight();
    requireRuntimeHooks().onMidnightResetTimer();
    if (deferInvalidate) {
      if (!midnightInvalidateQueued) {
        midnightInvalidateQueued = true;
        Promise.resolve().then(flushMidnightInvalidate);
      }
    } else {
      midnightInvalidateQueued = false;
      requireRuntimeHooks().onMidnightInvalidate();
    }
    return true;
  }
  if (!deferInvalidate && midnightInvalidateQueued) {
    flushMidnightInvalidate();
    return true;
  }
  return false;
}

export function getActiveDateKey(): IsoDateKey {
  checkMidnightRollover(true);
  return activeDateKey;
}

export function isCalendarGuardStale(thresholdMs = 45000, nowMs = Date.now()): boolean {
  return calendarGuardId === null || (nowMs - lastCalendarTickAt) >= thresholdMs;
}

function scheduleNextMinuteGuard(): void {
  if (calendarMinuteId !== null) {
    clearTimeout(calendarMinuteId);
    calendarMinuteId = null;
  }
  if (calendarGuardId === null) return;
  const delayMs = Math.max(50, (60000 - (Date.now() % 60000)) + 50);
  calendarMinuteId = setTimeout(() => {
    calendarMinuteId = null;
    if (calendarGuardId === null) return;
    runCalendarGuardNow();
  }, delayMs);
}

export function runCalendarGuardNow(opts: { isResume?: boolean } = {}): void {
  lastCalendarTickAt = Date.now();
  if (calendarGuardId !== null && calendarMinuteId === null) scheduleNextMinuteGuard();
  checkMidnightRollover();
  requireRuntimeHooks().onCalendarGuardTick(Boolean(opts?.isResume));
}

export function startCalendarGuard(restart = false): void {
  if (restart && (calendarGuardId !== null || calendarMinuteId !== null)) stopCalendarGuard();
  if (calendarGuardId === null) {
    lastCalendarTickAt = Date.now();
    calendarGuardId = setInterval(runCalendarGuardNow, 30000);
    scheduleNextMinuteGuard();
  }
}

export function stopCalendarGuard(): void {
  if (calendarGuardId !== null) {
    clearInterval(calendarGuardId);
    calendarGuardId = null;
  }
  if (calendarMinuteId !== null) {
    clearTimeout(calendarMinuteId);
    calendarMinuteId = null;
  }
}
