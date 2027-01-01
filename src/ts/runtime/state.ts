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
  ReactiveModalSurfaceId,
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

interface UiStoreBacking {
  readonly gm: GmUi;
  readonly notesUi: NotesUi;
  readonly shellUi: ShellUi;
  readonly focusUi: FocusUi;
  readonly insightsUi: InsightsUi;
  readonly planUi: PlanUi;
  readonly settingsUi: SettingsUi;
  readonly dataUi: DataUi;
  readonly mlUi: MlUi;
}

interface UiStoreSetOptions {
  onInlineEditorClosed?: () => void;
  onClearSessionDeleteArm?: () => void;
  onResetEphemeralBackup?: () => void;
  getPinnedDiaryKey?: () => string;
  onUiSurfaceDirty?: (surfaceId: ReactiveModalSurfaceId, syncInputs?: boolean) => void;
}

function createInitialUiStoreBacking(): UiStoreBacking {
  return {
    gm: {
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
    },
    notesUi: {
      tab: 'scratch',
      pinnedDomainId: null,
      diaryDateKey: null,
      searchOpen: false,
      searchQuery: ''
    },
    shellUi: {
      activeView: 'focus',
      focusMode: false,
      dirtyViews: new Set(['plan', 'insights'])
    },
    focusUi: {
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
    },
    insightsUi: {
      range: '30d',
      domainScope: 'active',
      heatSpan: 90,
      selectedHeatKey: null,
      pinnedBaseKey: null,
      pinnedRhythmKey: null,
      rhythmTab: 'hour'
    },
    planUi: {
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
    },
    settingsUi: {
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
    },
    dataUi: { pasteOpen: false },
    mlUi: {
      dateKey: null,
      goalId: null,
      domainId: null,
      minutes: 25,
      posture: 'seated',
      rating: null
    }
  };
}

function resetGmSubpanelsOn(gm: GmUi): void {
  gm.pauseOpen = false;
  gm.completeOpen = false;
  gm.phaseFormOpen = false;
  gm.editingPhaseId = null;
  gm.cycleFormOpen = false;
  gm.editingCycleId = null;
  gm.closingCycleId = null;
}

function resetSettingsSubpanelsOn(settingsUi: SettingsUi): void {
  settingsUi.editingRuleId = null;
  settingsUi.editingRestId = null;
  settingsUi.ritualsOpen = false;
  settingsUi.cuesOpen = false;
  settingsUi.seasonsOpen = false;
  settingsUi.seasonFormOpen = false;
  settingsUi.editingSeasonId = null;
}

function resetPlanEventFormOn(planUi: PlanUi, onInlineEditorClosed?: () => void): void {
  const wasOpen = planUi.eventFormOpen;
  planUi.eventFormOpen = false;
  planUi.evtMoreOpen = false;
  planUi.editingEventId = null;
  planUi.evtDraftGoalId = null;
  planUi.evtDraftTimeMode = 'interval';
  planUi.evtRecWeekdays = [];
  if (wasOpen) onInlineEditorClosed?.();
}

function resetPlanSketchFormOn(planUi: PlanUi, resetDraftStyle = false, onInlineEditorClosed?: () => void): void {
  const wasOpen = planUi.sketchFormOpen;
  planUi.sketchFormOpen = false;
  planUi.editingBlockId = null;
  if (resetDraftStyle) {
    planUi.sketchDraftKind = 'anchored';
    planUi.sketchDraftBucket = 'anytime';
  }
  if (wasOpen) onInlineEditorClosed?.();
}

function resetPlanTransientUiOn(planUi: PlanUi, onInlineEditorClosed?: () => void): void {
  planUi.selectedBlockId = null;
  planUi.rhythmOpen = false;
  resetPlanEventFormOn(planUi, onInlineEditorClosed);
  resetPlanSketchFormOn(planUi, true, onInlineEditorClosed);
  planUi.studioPadBeforeMin = 0;
  planUi.studioPadAfterMin = 0;
}

function resetFocusDaylineComposerOn(focusUi: FocusUi, onInlineEditorClosed?: () => void): void {
  const wasOpen = focusUi.daylineComposerOpen;
  focusUi.daylineComposerOpen = false;
  focusUi.daylineEditId = null;
  focusUi.daylineDraftKind = 'anchored';
  focusUi.daylineDraftBucket = 'anytime';
  if (wasOpen) onInlineEditorClosed?.();
}

function resetEphemeralForMidnightOn(b: UiStoreBacking, opts: UiStoreSetOptions, preserveActiveDiary = true): void {
  const activeDiaryKey = (preserveActiveDiary && b.notesUi.tab === 'diary')
    ? (opts.getPinnedDiaryKey?.() ?? '')
    : '';
  const pinnedDiaryDate = activeDiaryKey.startsWith('diary:') ? activeDiaryKey.slice(6) : '';
  b.notesUi.diaryDateKey = (pinnedDiaryDate && isValidIsoDate(pinnedDiaryDate) && pinnedDiaryDate !== activeDateKey)
    ? pinnedDiaryDate
    : null;
  b.mlUi.dateKey = null;
  b.insightsUi.selectedHeatKey = null;
  b.insightsUi.pinnedBaseKey = null;
  b.insightsUi.pinnedRhythmKey = null;
  if (opts.onClearSessionDeleteArm) opts.onClearSessionDeleteArm();
  else b.focusUi.confirmDeleteSessionKey = null;
  b.focusUi.ratingSessionKey = null;
  b.focusUi.daylineSelectedId = null;
  b.focusUi.igniteFloorIdx = null;
  resetFocusDaylineComposerOn(b.focusUi, opts.onInlineEditorClosed);
  b.planUi.cursorDateKey = null;
  b.planUi.selectedDateKey = null;
  resetPlanTransientUiOn(b.planUi, opts.onInlineEditorClosed);
}

function resetEphemeralForBackupOn(b: UiStoreBacking, opts: UiStoreSetOptions): void {
  resetEphemeralForMidnightOn(b, opts, false);
  resetGmSubpanelsOn(b.gm);
  resetSettingsSubpanelsOn(b.settingsUi);
  b.shellUi.focusMode = false;
  b.shellUi.dirtyViews.clear();
  b.notesUi.pinnedDomainId = null;
  b.notesUi.searchOpen = false;
  b.notesUi.searchQuery = '';
  opts.onResetEphemeralBackup?.();
  b.insightsUi.rhythmTab = 'hour';
  b.focusUi.frictionExpanded = false;
  b.focusUi.intervalsOpen = false;
  b.focusUi.restListOpen = false;
  b.focusUi.igniteFloorIdx = null;
  b.focusUi.daylineMode = 'stream';
  b.focusUi.daylineLegendOpen = false;
  b.dataUi.pasteOpen = false;
  b.planUi.mode = 'month';
  b.planUi.dayTab = 'agenda';
  b.planUi.horizonOpen = true;
  b.planUi.horizonMonths = 6;
  b.planUi.stampMode = null;
  b.planUi.toolsOpen = false;
  b.gm.viewMode = 'manage';
  b.gm.creating = false;
  b.gm.renamingDomainId = null;
  b.gm.confirmDeleteId = null;
  b.settingsUi.tab = 'prefs';
  b.settingsUi.seasonDraftModes = null;
  b.settingsUi.seasonDraftOffsets = null;
  b.settingsUi.seasonDraftCustomWeek = false;
  b.settingsUi.seasonDraftWeek = null;
}

function resetAllUiStoresOn(b: UiStoreBacking, opts: UiStoreSetOptions): void {
  resetEphemeralForBackupOn(b, opts);
  b.shellUi.activeView = 'focus';
  b.shellUi.dirtyViews.add('plan');
  b.shellUi.dirtyViews.add('insights');
  b.focusUi.skipMorphOnce = false;
  b.insightsUi.range = '30d';
  b.insightsUi.domainScope = 'active';
  b.insightsUi.heatSpan = 90;
  b.notesUi.tab = 'scratch';
  b.gm.selectedGoalId = null;
  b.gm.newKind = 'goal';
  b.gm.addDomainPosture = 'seated';
  b.settingsUi.seasonDraftUnit = 'blocks';
  b.settingsUi.seasonDraftModeCalc = 'explicit';
  b.mlUi.goalId = null;
  b.mlUi.domainId = null;
  b.mlUi.minutes = 25;
  b.mlUi.posture = 'seated';
  b.mlUi.rating = null;
}

function applyShellPatch(shellUi: ShellUi, patch: Partial<Pick<ShellUi, 'activeView' | 'focusMode'>>): void {
  if (patch.activeView !== undefined) {
    shellUi.activeView = patch.activeView;
    if (patch.activeView !== 'focus' && patch.focusMode === undefined) shellUi.focusMode = false;
  }
  if (patch.focusMode !== undefined) {
    shellUi.focusMode = shellUi.activeView === 'focus' ? patch.focusMode : false;
  }
}

function applyFocusUiPatch(
  focusUi: FocusUi,
  patch: Partial<Omit<FocusUi, 'confirmDeleteSessionKey'>>,
  onInlineEditorClosed?: () => void
): void {
  const wasComposerOpen = focusUi.daylineComposerOpen;
  if (patch.frictionExpanded !== undefined) focusUi.frictionExpanded = patch.frictionExpanded;
  if (patch.ratingSessionKey !== undefined) focusUi.ratingSessionKey = patch.ratingSessionKey;
  if (patch.intervalsOpen !== undefined) focusUi.intervalsOpen = patch.intervalsOpen;
  if (patch.restListOpen !== undefined) focusUi.restListOpen = patch.restListOpen;
  if (patch.igniteFloorIdx !== undefined) focusUi.igniteFloorIdx = patch.igniteFloorIdx;
  if (patch.skipMorphOnce !== undefined) focusUi.skipMorphOnce = patch.skipMorphOnce;
  if (patch.daylineMode !== undefined) focusUi.daylineMode = patch.daylineMode;
  if (patch.daylineSelectedId !== undefined) focusUi.daylineSelectedId = patch.daylineSelectedId;
  if (patch.daylineComposerOpen !== undefined) {
    focusUi.daylineComposerOpen = patch.daylineComposerOpen;
    if (!patch.daylineComposerOpen && patch.daylineEditId === undefined) focusUi.daylineEditId = null;
  }
  if (patch.daylineEditId !== undefined) focusUi.daylineEditId = patch.daylineEditId;
  if (patch.daylineDraftKind !== undefined) focusUi.daylineDraftKind = patch.daylineDraftKind;
  if (patch.daylineDraftBucket !== undefined) focusUi.daylineDraftBucket = patch.daylineDraftBucket;
  if (patch.daylineLegendOpen !== undefined) focusUi.daylineLegendOpen = patch.daylineLegendOpen;
  if (wasComposerOpen && !focusUi.daylineComposerOpen) onInlineEditorClosed?.();
}

function applyPlanUiPatch(planUi: PlanUi, patch: Partial<PlanUi>, onInlineEditorClosed?: () => void): void {
  const prevDate = planUi.selectedDateKey;
  if (patch.mode !== undefined) planUi.mode = patch.mode;
  if (patch.dayTab !== undefined) planUi.dayTab = patch.dayTab;
  if (patch.rhythmOpen !== undefined) planUi.rhythmOpen = patch.rhythmOpen;
  if (patch.horizonOpen !== undefined) planUi.horizonOpen = patch.horizonOpen;
  if (patch.horizonMonths !== undefined) planUi.horizonMonths = patch.horizonMonths;
  if (patch.stampMode !== undefined) planUi.stampMode = patch.stampMode;
  if (patch.toolsOpen !== undefined) planUi.toolsOpen = patch.toolsOpen;
  if (patch.cursorDateKey !== undefined) planUi.cursorDateKey = patch.cursorDateKey;
  if (patch.selectedDateKey !== undefined) {
    planUi.selectedDateKey = patch.selectedDateKey;
    if (patch.selectedDateKey !== prevDate) {
      if (patch.selectedBlockId === undefined) planUi.selectedBlockId = null;
      if (patch.eventFormOpen === undefined && patch.editingEventId === undefined && planUi.editingEventId !== null) {
        resetPlanEventFormOn(planUi, onInlineEditorClosed);
      }
      if (patch.sketchFormOpen === undefined && patch.editingBlockId === undefined && planUi.editingBlockId !== null) {
        resetPlanSketchFormOn(planUi, false, onInlineEditorClosed);
      }
    }
  }
  if (patch.selectedBlockId !== undefined) planUi.selectedBlockId = patch.selectedBlockId;
  if (patch.eventFormOpen !== undefined) planUi.eventFormOpen = patch.eventFormOpen;
  if (patch.evtMoreOpen !== undefined) planUi.evtMoreOpen = patch.evtMoreOpen;
  if (patch.editingEventId !== undefined) planUi.editingEventId = patch.editingEventId;
  if (patch.evtDraftGoalId !== undefined) planUi.evtDraftGoalId = patch.evtDraftGoalId;
  if (patch.evtDraftTimeMode !== undefined) planUi.evtDraftTimeMode = patch.evtDraftTimeMode;
  if (patch.evtRecWeekdays !== undefined) planUi.evtRecWeekdays = [...patch.evtRecWeekdays];
  if (patch.sketchFormOpen !== undefined) planUi.sketchFormOpen = patch.sketchFormOpen;
  if (patch.editingBlockId !== undefined) planUi.editingBlockId = patch.editingBlockId;
  if (patch.sketchDraftKind !== undefined) planUi.sketchDraftKind = patch.sketchDraftKind;
  if (patch.sketchDraftBucket !== undefined) planUi.sketchDraftBucket = patch.sketchDraftBucket;
  if (patch.studioPadBeforeMin !== undefined) planUi.studioPadBeforeMin = patch.studioPadBeforeMin;
  if (patch.studioPadAfterMin !== undefined) planUi.studioPadAfterMin = patch.studioPadAfterMin;
}

function applyGoalManagerPatch(gm: GmUi, patch: Partial<GmUi>): boolean {
  const goalSwitched = patch.selectedGoalId !== undefined && patch.selectedGoalId !== gm.selectedGoalId;
  const viewSwitched = patch.viewMode !== undefined && patch.viewMode !== gm.viewMode;
  const creatingChanged = patch.creating !== undefined && patch.creating !== gm.creating;
  const enteredCreate = patch.creating === true && !gm.creating;
  if (goalSwitched || viewSwitched || enteredCreate) {
    resetGmSubpanelsOn(gm);
    if (patch.renamingDomainId === undefined) gm.renamingDomainId = null;
    if (patch.confirmDeleteId === undefined) gm.confirmDeleteId = null;
  }
  if (patch.viewMode !== undefined) gm.viewMode = patch.viewMode;
  if (patch.creating !== undefined) gm.creating = patch.creating;
  if (patch.selectedGoalId !== undefined) gm.selectedGoalId = patch.selectedGoalId;
  if (patch.newKind !== undefined) gm.newKind = patch.newKind;
  if (patch.addDomainPosture !== undefined) gm.addDomainPosture = patch.addDomainPosture;
  if (patch.renamingDomainId !== undefined) gm.renamingDomainId = patch.renamingDomainId;
  if (patch.confirmDeleteId !== undefined) gm.confirmDeleteId = patch.confirmDeleteId;
  if (patch.pauseOpen !== undefined) gm.pauseOpen = patch.pauseOpen;
  if (patch.completeOpen !== undefined) gm.completeOpen = patch.completeOpen;
  if (patch.phaseFormOpen !== undefined) {
    gm.phaseFormOpen = patch.phaseFormOpen;
    if (!patch.phaseFormOpen && patch.editingPhaseId === undefined) gm.editingPhaseId = null;
  }
  if (patch.editingPhaseId !== undefined) gm.editingPhaseId = patch.editingPhaseId;
  if (patch.cycleFormOpen !== undefined) {
    gm.cycleFormOpen = patch.cycleFormOpen;
    if (!patch.cycleFormOpen && patch.editingCycleId === undefined) gm.editingCycleId = null;
  }
  if (patch.editingCycleId !== undefined) gm.editingCycleId = patch.editingCycleId;
  if (patch.closingCycleId !== undefined) gm.closingCycleId = patch.closingCycleId;
  return goalSwitched || viewSwitched || creatingChanged;
}

function applyNotesDrawerPatch(notesUi: NotesUi, patch: Partial<NotesUi>): boolean {
  const targetChanged = (patch.tab !== undefined && patch.tab !== notesUi.tab)
    || (patch.pinnedDomainId !== undefined && patch.pinnedDomainId !== notesUi.pinnedDomainId)
    || (patch.diaryDateKey !== undefined && patch.diaryDateKey !== notesUi.diaryDateKey);
  if (patch.tab !== undefined) notesUi.tab = patch.tab;
  if (patch.pinnedDomainId !== undefined) notesUi.pinnedDomainId = patch.pinnedDomainId;
  if (patch.diaryDateKey !== undefined) notesUi.diaryDateKey = patch.diaryDateKey;
  if (patch.searchOpen !== undefined) {
    notesUi.searchOpen = patch.searchOpen;
    if (!patch.searchOpen && patch.searchQuery === undefined) notesUi.searchQuery = '';
  }
  if (patch.searchQuery !== undefined) notesUi.searchQuery = patch.searchQuery;
  return targetChanged;
}

function applySettingsUiPatch(settingsUi: SettingsUi, patch: Partial<SettingsUi>): void {
  const tabSwitched = patch.tab !== undefined && patch.tab !== settingsUi.tab;
  if (tabSwitched) {
    if (patch.editingRuleId === undefined) settingsUi.editingRuleId = null;
    if (patch.editingRestId === undefined) settingsUi.editingRestId = null;
    if (patch.seasonFormOpen === undefined) settingsUi.seasonFormOpen = false;
    if (patch.editingSeasonId === undefined) settingsUi.editingSeasonId = null;
  }
  if (patch.tab !== undefined) settingsUi.tab = patch.tab;
  if (patch.ritualsOpen !== undefined) {
    settingsUi.ritualsOpen = patch.ritualsOpen;
    if (!patch.ritualsOpen && patch.editingRestId === undefined) settingsUi.editingRestId = null;
  }
  if (patch.cuesOpen !== undefined) {
    settingsUi.cuesOpen = patch.cuesOpen;
    if (!patch.cuesOpen && patch.editingRuleId === undefined) settingsUi.editingRuleId = null;
  }
  if (patch.seasonsOpen !== undefined) {
    settingsUi.seasonsOpen = patch.seasonsOpen;
    if (!patch.seasonsOpen) {
      if (patch.seasonFormOpen === undefined) settingsUi.seasonFormOpen = false;
      if (patch.editingSeasonId === undefined) settingsUi.editingSeasonId = null;
    }
  }
  if (patch.seasonFormOpen !== undefined) {
    settingsUi.seasonFormOpen = patch.seasonFormOpen;
    if (!patch.seasonFormOpen && patch.editingSeasonId === undefined) settingsUi.editingSeasonId = null;
  }
  if (patch.editingRuleId !== undefined) settingsUi.editingRuleId = patch.editingRuleId;
  if (patch.editingRestId !== undefined) settingsUi.editingRestId = patch.editingRestId;
  if (patch.editingSeasonId !== undefined) settingsUi.editingSeasonId = patch.editingSeasonId;
  if (patch.seasonDraftUnit !== undefined) settingsUi.seasonDraftUnit = patch.seasonDraftUnit;
  if (patch.seasonDraftModeCalc !== undefined) settingsUi.seasonDraftModeCalc = patch.seasonDraftModeCalc;
  if (patch.seasonDraftModes !== undefined) settingsUi.seasonDraftModes = patch.seasonDraftModes ? { ...patch.seasonDraftModes } : null;
  if (patch.seasonDraftOffsets !== undefined) settingsUi.seasonDraftOffsets = patch.seasonDraftOffsets ? { ...patch.seasonDraftOffsets } : null;
  if (patch.seasonDraftCustomWeek !== undefined) settingsUi.seasonDraftCustomWeek = patch.seasonDraftCustomWeek;
  if (patch.seasonDraftWeek !== undefined) settingsUi.seasonDraftWeek = patch.seasonDraftWeek ? { ...patch.seasonDraftWeek } : null;
}

function applyInsightsFilterPatch(insightsUi: InsightsUi, patch: Partial<InsightsUi>): void {
  if (patch.range !== undefined) {
    insightsUi.range = patch.range;
    if (patch.pinnedRhythmKey === undefined) insightsUi.pinnedRhythmKey = null;
    if (patch.pinnedBaseKey === undefined) insightsUi.pinnedBaseKey = null;
  }
  if (patch.domainScope !== undefined) {
    insightsUi.domainScope = patch.domainScope;
    if (patch.pinnedRhythmKey === undefined) insightsUi.pinnedRhythmKey = null;
    if (patch.pinnedBaseKey === undefined) insightsUi.pinnedBaseKey = null;
    if (patch.selectedHeatKey === undefined) insightsUi.selectedHeatKey = null;
  }
  if (patch.heatSpan !== undefined) {
    insightsUi.heatSpan = patch.heatSpan;
    if (patch.selectedHeatKey === undefined) insightsUi.selectedHeatKey = null;
  }
  if (patch.selectedHeatKey !== undefined) insightsUi.selectedHeatKey = patch.selectedHeatKey;
  if (patch.pinnedBaseKey !== undefined) insightsUi.pinnedBaseKey = patch.pinnedBaseKey;
  if (patch.rhythmTab !== undefined) {
    insightsUi.rhythmTab = patch.rhythmTab;
    if (patch.pinnedRhythmKey === undefined) insightsUi.pinnedRhythmKey = null;
  }
  if (patch.pinnedRhythmKey !== undefined) insightsUi.pinnedRhythmKey = patch.pinnedRhythmKey;
}

function applyManualLogPatch(mlUi: MlUi, patch: Partial<MlUi>): void {
  if (patch.dateKey !== undefined) mlUi.dateKey = patch.dateKey;
  if (patch.goalId !== undefined) mlUi.goalId = patch.goalId;
  if (patch.domainId !== undefined) mlUi.domainId = patch.domainId;
  if (patch.minutes !== undefined) mlUi.minutes = patch.minutes;
  if (patch.posture !== undefined) mlUi.posture = patch.posture;
  if (patch.rating !== undefined) mlUi.rating = patch.rating;
}

function createUiStoreSet(opts: UiStoreSetOptions = {}): UiStoreInternal {
  const b = createInitialUiStoreBacking();
  const resetGmSubpanelsLocal = (): void => { resetGmSubpanelsOn(b.gm); };
  const resetSettingsSubpanelsLocal = (): void => { resetSettingsSubpanelsOn(b.settingsUi); };
  const resetPlanEventFormStateLocal = (): void => { resetPlanEventFormOn(b.planUi, opts.onInlineEditorClosed); };
  const resetPlanSketchFormStateLocal = (resetDraftStyle = false): void => {
    resetPlanSketchFormOn(b.planUi, resetDraftStyle, opts.onInlineEditorClosed);
  };
  const resetPlanTransientUiLocal = (): void => { resetPlanTransientUiOn(b.planUi, opts.onInlineEditorClosed); };
  const resetFocusDaylineComposerLocal = (): void => { resetFocusDaylineComposerOn(b.focusUi, opts.onInlineEditorClosed); };
  const resetEphemeralForMidnightLocal = (preserveActiveDiary = true): void => {
    resetEphemeralForMidnightOn(b, opts, preserveActiveDiary);
  };
  const resetEphemeralForBackupLocal = (): void => { resetEphemeralForBackupOn(b, opts); };
  const resetAllLocal = (): void => { resetAllUiStoresOn(b, opts); };

  const setShellStateLocal = (patch: Partial<Pick<ShellUi, 'activeView' | 'focusMode'>>): void => {
    applyShellPatch(b.shellUi, patch);
  };
  const setFocusUiStateLocal = (patch: Partial<Omit<FocusUi, 'confirmDeleteSessionKey'>>): void => {
    applyFocusUiPatch(b.focusUi, patch, opts.onInlineEditorClosed);
  };
  const setPlanUiStateLocal = (patch: Partial<PlanUi>): void => {
    applyPlanUiPatch(b.planUi, patch, opts.onInlineEditorClosed);
  };
  const setGoalManagerStateLocal = (patch: Partial<GmUi>): void => {
    const syncInputs = applyGoalManagerPatch(b.gm, patch);
    opts.onUiSurfaceDirty?.('goal-manager', syncInputs);
  };
  const setNotesDrawerStateLocal = (patch: Partial<NotesUi>): void => {
    if (applyNotesDrawerPatch(b.notesUi, patch)) opts.onUiSurfaceDirty?.('notes-drawer');
  };
  const setSettingsUiStateLocal = (patch: Partial<SettingsUi>): void => {
    applySettingsUiPatch(b.settingsUi, patch);
    opts.onUiSurfaceDirty?.('settings-modal');
  };
  const setInsightsFiltersLocal = (patch: Partial<InsightsUi>): void => {
    applyInsightsFilterPatch(b.insightsUi, patch);
  };
  const setManualLogTargetLocal = (patch: Partial<MlUi>): void => {
    applyManualLogPatch(b.mlUi, patch);
  };
  const setDataUiStateLocal = (patch: Partial<DataUi>): void => {
    if (patch.pasteOpen !== undefined) b.dataUi.pasteOpen = patch.pasteOpen;
    opts.onUiSurfaceDirty?.('data-modal');
  };
  const clearAllDirtyViewsLocal = (): void => { b.shellUi.dirtyViews.clear(); };

  const ui: AppRuntimeUi = {
    shellUi: b.shellUi,
    focusUi: b.focusUi,
    insightsUi: b.insightsUi,
    planUi: b.planUi,
    gm: b.gm,
    notesUi: b.notesUi,
    settingsUi: b.settingsUi,
    dataUi: b.dataUi,
    mlUi: b.mlUi,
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
    gm: b.gm,
    notesUi: b.notesUi,
    shellUi: b.shellUi,
    focusUi: b.focusUi,
    insightsUi: b.insightsUi,
    planUi: b.planUi,
    settingsUi: b.settingsUi,
    dataUi: b.dataUi,
    mlUi: b.mlUi,
    ui,
    getSeasonDraftProfile: (unitOverride: FloorUnit | null = null): RhythmProfile => {
      const unit = sanitizeFloorUnit(unitOverride || b.settingsUi.seasonDraftUnit);
      return sanitizeRhythmProfile({
        modeCalc: b.settingsUi.seasonDraftModeCalc,
        modes: b.settingsUi.seasonDraftModes,
        offsets: b.settingsUi.seasonDraftOffsets,
        week: b.settingsUi.seasonDraftCustomWeek ? b.settingsUi.seasonDraftWeek : null
      }, unit, true);
    },
    markViewDirty: (view) => { b.shellUi.dirtyViews.add(view); },
    clearViewDirty: (view) => { b.shellUi.dirtyViews.delete(view); },
    openFocusDaylineComposerState: (cfg) => {
      b.focusUi.daylineMode = 'stream';
      b.focusUi.daylineComposerOpen = true;
      b.focusUi.daylineEditId = cfg.editId;
      b.focusUi.daylineDraftKind = cfg.kind;
      b.focusUi.daylineDraftBucket = cfg.bucket;
    },
    toggleFocusDrawer: (key, force) => {
      const next = typeof force === 'boolean' ? force : !b.focusUi[key];
      b.focusUi[key] = next;
      return next;
    },
    toggleFocusDaylineSelection: (id) => {
      b.focusUi.daylineSelectedId = (id !== null && b.focusUi.daylineSelectedId === id) ? null : id;
      return b.focusUi.daylineSelectedId;
    },
    toggleFocusRatingSessionKey: (key) => {
      b.focusUi.ratingSessionKey = (key !== null && b.focusUi.ratingSessionKey === key) ? null : key;
      return b.focusUi.ratingSessionKey;
    },
    setPlanSelection: (dateKey, cfg = {}) => {
      b.planUi.selectedDateKey = dateKey;
      if (cfg.cursorDateKey !== undefined) b.planUi.cursorDateKey = cfg.cursorDateKey;
      if (cfg.clearTransient) resetPlanTransientUiLocal();
      else b.planUi.selectedBlockId = null;
    },
    openPlanEventEditorState: (cfg) => {
      b.planUi.selectedDateKey = cfg.selectedDateKey;
      b.planUi.eventFormOpen = true;
      resetPlanSketchFormStateLocal();
      b.planUi.editingEventId = cfg.editingEventId;
      b.planUi.evtMoreOpen = cfg.evtMoreOpen;
      b.planUi.evtDraftGoalId = cfg.evtDraftGoalId;
      b.planUi.evtDraftTimeMode = cfg.evtDraftTimeMode;
      b.planUi.evtRecWeekdays = [...cfg.evtRecWeekdays];
    },
    openPlanSketchEditorState: (cfg) => {
      b.planUi.selectedDateKey = cfg.selectedDateKey;
      b.planUi.sketchFormOpen = true;
      resetPlanEventFormStateLocal();
      b.planUi.editingBlockId = cfg.editingBlockId;
      b.planUi.sketchDraftKind = cfg.kind;
      b.planUi.sketchDraftBucket = cfg.bucket;
    },
    togglePlanBlockSelection: (id) => {
      b.planUi.selectedBlockId = (id !== null && b.planUi.selectedBlockId === id) ? null : id;
      return b.planUi.selectedBlockId;
    },
    setGoalManagerSelection: (goalId, cfg = {}) => {
      resetGmSubpanelsLocal();
      if (cfg.viewMode !== undefined) b.gm.viewMode = cfg.viewMode;
      if (cfg.creating !== undefined) b.gm.creating = cfg.creating;
      b.gm.selectedGoalId = goalId;
      b.gm.renamingDomainId = null;
      b.gm.confirmDeleteId = null;
      opts.onUiSurfaceDirty?.('goal-manager', true);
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
  getPinnedDiaryKey: () => requireRuntimeHooks().getActiveFocusedDiaryNoteKey(),
  onUiSurfaceDirty: (surfaceId, syncInputs) => {
    if (runtimeHooks) runtimeHooks.onUiSurfaceDirty(surfaceId, syncInputs);
  }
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
