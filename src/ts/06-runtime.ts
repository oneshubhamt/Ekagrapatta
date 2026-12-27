/* =========================================================================
 * 4A. APP-WIDE RUNTIME STATE, PARTITIONED EPHEMERAL UI & LIFECYCLE HOOKS
 * ========================================================================= */
import {
  getLogicalDateKey,
  isValidIsoDate
} from './02a-utils-pure';
import { byId, byIdOrNull } from './02b-dom';
import {
  sanitizeFloorUnit,
  sanitizeRhythmProfile
} from './03-schema';
import {
  activeDateKey,
  setActiveDateKey,
  state
} from './03a-store';
import type {
  BlockLifecycleArgs,
  BlockLifecycleListener,
  DataUi,
  FloorUnit,
  FocusUi,
  GmUi,
  InsightsUi,
  IsoDateKey,
  MlUi,
  NavIntent,
  NotesUi,
  NullableSlots,
  PlanUi,
  RhythmProfile,
  RuntimeHookGroup,
  RuntimeHooks,
  SettingsUi,
  ShellUi,
  Unsubscribe
} from './types/index';

let toastId: ReturnType<typeof setTimeout> | null = null;
let sessionDeleteArmTimerId: ReturnType<typeof setTimeout> | null = null;
let calendarGuardId: ReturnType<typeof setInterval> | null = null;
let calendarMinuteId: ReturnType<typeof setTimeout> | null = null;
let lastCalendarTickAt = Date.now();
let lastFocusedModalTrigger: HTMLElement | null = null;

export function getLastFocusedModalTrigger(): HTMLElement | null {
  return lastFocusedModalTrigger;
}

export function setLastFocusedModalTrigger(elRef: HTMLElement | null | undefined): void {
  lastFocusedModalTrigger = elRef || null;
}

const runtimeHooks: NullableSlots<RuntimeHooks> = {
  onMidnightResetTimer: null,
  onMidnightInvalidate: null,
  onCalendarGuardTick: null,
  onResetNotesSearch: null,
  onInlineEditorClosed: null,
  syncNav: null,
  isNavVtSuppressed: null
};

export function registerRuntimeHooks(group: RuntimeHookGroup): void {
  if (!group || typeof group !== 'object') return;
  if ('onMidnightResetTimer' in group) {
    if (typeof group.onMidnightResetTimer === 'function') runtimeHooks.onMidnightResetTimer = group.onMidnightResetTimer;
  } else if ('onCalendarGuardTick' in group) {
    if (typeof group.onCalendarGuardTick === 'function') runtimeHooks.onCalendarGuardTick = group.onCalendarGuardTick;
  } else if ('onResetNotesSearch' in group) {
    if (typeof group.onResetNotesSearch === 'function') runtimeHooks.onResetNotesSearch = group.onResetNotesSearch;
  } else if ('onMidnightInvalidate' in group) {
    if (typeof group.onMidnightInvalidate === 'function') runtimeHooks.onMidnightInvalidate = group.onMidnightInvalidate;
  } else if ('onInlineEditorClosed' in group) {
    if (typeof group.onInlineEditorClosed === 'function') runtimeHooks.onInlineEditorClosed = group.onInlineEditorClosed;
  } else {
    if (typeof group.syncNav === 'function') runtimeHooks.syncNav = group.syncNav;
    if (typeof group.isNavVtSuppressed === 'function') runtimeHooks.isNavVtSuppressed = group.isNavVtSuppressed;
  }
}

export function syncAppNav(intent: NavIntent = 'push'): void {
  if (runtimeHooks.syncNav) runtimeHooks.syncNav(intent);
}

export function isAppNavVtSuppressed(): boolean {
  return Boolean(runtimeHooks.isNavVtSuppressed && runtimeHooks.isNavVtSuppressed());
}

// Ephemeral UI state for Goal/Track & Domain Manager modal
export const gm: GmUi = {
  viewMode: 'manage',
  creating: false,
  selectedGoalId: '',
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

// Ephemeral UI state for Slide-Over Notes Drawer (Scratchpad | Domain | Daily Diary)
export const notesUi: NotesUi = {
  tab: 'scratch',
  pinnedDomainId: null,
  diaryDateKey: null,
  searchOpen: false,
  searchQuery: ''
};

// Ephemeral UI state for Top-Level Shell & Multi-View Navigation
export const shellUi: ShellUi = {
  activeView: 'focus',
  focusMode: false,
  dirtyViews: new Set(['plan', 'insights'])
};

// Ephemeral UI state for Focus Workspace
export const focusUi: FocusUi = {
  frictionExpanded: false,
  confirmDeleteSessionKey: null,
  ratingSessionKey: null,
  intervalsOpen: false,
  restListOpen: false,
  igniteFloorIdx: null,
  lastStagePhase: 'focus',
  skipMorphOnce: false,
  daylineMode: 'stream',
  daylineSelectedId: null,
  daylineComposerOpen: false,
  daylineEditId: null,
  daylineDraftStartMin: null,
  daylineDraftMin: null,
  daylineDraftKind: 'anchored',
  daylineDraftBucket: 'anytime',
  daylineLegendOpen: false
};

// Ephemeral UI state for Long-Term Insights Workspace
export const insightsUi: InsightsUi = {
  range: '30d',
  domainScope: 'active',
  heatSpan: 90,
  selectedHeatKey: null,
  pinnedBaseKey: null,
  pinnedRhythmKey: null,
  rhythmTab: 'hour'
};

// Ephemeral UI state for Plan (Native Calendar) Workspace
export const planUi: PlanUi = {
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
  sketchDraftStartMin: null,
  sketchDraftKind: 'anchored',
  sketchDraftBucket: 'anytime',
  studioPadBeforeMin: 0,
  studioPadAfterMin: 0
};

// Ephemeral UI state for Settings & Guide modal
export const settingsUi: SettingsUi = {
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

export function getSeasonDraftProfile(unitOverride: FloorUnit | null = null): RhythmProfile {
  const unit = sanitizeFloorUnit(unitOverride || settingsUi.seasonDraftUnit);
  return sanitizeRhythmProfile({
    modeCalc: settingsUi.seasonDraftModeCalc,
    modes: settingsUi.seasonDraftModes,
    offsets: settingsUi.seasonDraftOffsets,
    week: settingsUi.seasonDraftCustomWeek ? settingsUi.seasonDraftWeek : null
  }, unit, true);
}

// Ephemeral UI state for Data & Backups modal
export const dataUi: DataUi = {
  pasteOpen: false
};

// Ephemeral UI state for Manual Quick-Log modal
export const mlUi: MlUi = {
  dateKey: null,
  goalId: '',
  domainId: '',
  minutes: 25,
  posture: 'seated',
  rating: null
};

// Decoupled block & workspace lifecycle hook seam ('block:inscribed' | 'block:rated' | 'block:deleted' | 'workspace:replaced')
const blockLifecycleListeners = new Set<BlockLifecycleListener>();
export function onBlockEvent(fn: BlockLifecycleListener): Unsubscribe {
  if (typeof fn !== 'function') return () => {};
  blockLifecycleListeners.add(fn);
  return () => { blockLifecycleListeners.delete(fn); };
}

export function emitBlockLifecycle(...args: BlockLifecycleArgs): void {
  for (const fn of blockLifecycleListeners) {
    try { fn(...args); } catch (_err) { /* isolate listener failure */ }
  }
}

export function resetGmSubpanels(): void {
  gm.pauseOpen = false;
  gm.completeOpen = false;
  gm.phaseFormOpen = false;
  gm.editingPhaseId = null;
  gm.cycleFormOpen = false;
  gm.editingCycleId = null;
  gm.closingCycleId = null;
}

let inlineEditorFlushQueued = false;
function scheduleInlineEditorRemoteFlush(): void {
  if (inlineEditorFlushQueued || !runtimeHooks.onInlineEditorClosed) return;
  inlineEditorFlushQueued = true;
  Promise.resolve().then(() => {
    inlineEditorFlushQueued = false;
    if (runtimeHooks.onInlineEditorClosed) runtimeHooks.onInlineEditorClosed();
  });
}

export function resetPlanEventFormState(): void {
  const wasOpen = planUi.eventFormOpen;
  planUi.eventFormOpen = false;
  planUi.evtMoreOpen = false;
  planUi.editingEventId = null;
  planUi.evtDraftGoalId = null;
  planUi.evtDraftTimeMode = 'interval';
  planUi.evtRecWeekdays = [];
  if (wasOpen) scheduleInlineEditorRemoteFlush();
}

export function resetPlanSketchFormState(resetDraftStyle = false): void {
  const wasOpen = planUi.sketchFormOpen;
  planUi.sketchFormOpen = false;
  planUi.editingBlockId = null;
  planUi.sketchDraftStartMin = null;
  if (resetDraftStyle) {
    planUi.sketchDraftKind = 'anchored';
    planUi.sketchDraftBucket = 'anytime';
  }
  if (wasOpen) scheduleInlineEditorRemoteFlush();
}

export function resetPlanTransientUi(): void {
  planUi.selectedBlockId = null;
  planUi.rhythmOpen = false;
  resetPlanEventFormState();
  resetPlanSketchFormState(true);
  planUi.studioPadBeforeMin = 0;
  planUi.studioPadAfterMin = 0;
}

export function resetFocusDaylineComposer(): void {
  const wasOpen = focusUi.daylineComposerOpen;
  focusUi.daylineComposerOpen = false;
  focusUi.daylineEditId = null;
  focusUi.daylineDraftStartMin = null;
  focusUi.daylineDraftMin = null;
  focusUi.daylineDraftKind = 'anchored';
  focusUi.daylineDraftBucket = 'anytime';
  if (wasOpen) scheduleInlineEditorRemoteFlush();
}

export function clearSessionDeleteArm(): void {
  if (sessionDeleteArmTimerId !== null) {
    clearTimeout(sessionDeleteArmTimerId);
    sessionDeleteArmTimerId = null;
  }
  focusUi.confirmDeleteSessionKey = null;
}

export function armSessionDelete(rowKey: string, onExpire?: (() => void) | null, delayMs = 4000): void {
  clearSessionDeleteArm();
  focusUi.confirmDeleteSessionKey = rowKey;
  sessionDeleteArmTimerId = setTimeout(() => {
    sessionDeleteArmTimerId = null;
    if (focusUi.confirmDeleteSessionKey === rowKey) {
      focusUi.confirmDeleteSessionKey = null;
      if (typeof onExpire === 'function') onExpire();
    }
  }, delayMs);
}

function resetEphemeralUiForMidnight(preserveActiveDiary = true): void {
  const drawer = byIdOrNull('notes-drawer');
  const noteTa = byIdOrNull<HTMLTextAreaElement>('notes-textarea');
  const activeDiaryKey = (preserveActiveDiary && drawer && !drawer.hidden && notesUi.tab === 'diary' && document.activeElement === noteTa)
    ? (noteTa?.dataset?.noteKey || '')
    : '';
  const pinnedDiaryDate = activeDiaryKey.startsWith('diary:') ? activeDiaryKey.slice(6) : '';
  notesUi.diaryDateKey = (pinnedDiaryDate && isValidIsoDate(pinnedDiaryDate) && pinnedDiaryDate !== activeDateKey)
    ? pinnedDiaryDate
    : null;
  mlUi.dateKey = null;
  insightsUi.selectedHeatKey = null;
  insightsUi.pinnedBaseKey = null;
  insightsUi.pinnedRhythmKey = null;
  clearSessionDeleteArm();
  focusUi.ratingSessionKey = null;
  focusUi.daylineSelectedId = null;
  resetFocusDaylineComposer();
  planUi.cursorDateKey = null;
  planUi.selectedDateKey = null;
  resetPlanTransientUi();
}

export function resetEphemeralUiForBackup(): void {
  clearPendingMidnightInvalidate();
  inlineEditorFlushQueued = false;
  resetEphemeralUiForMidnight(false);
  shellUi.focusMode = false;
  shellUi.dirtyViews.clear();
  notesUi.pinnedDomainId = null;
  if (runtimeHooks.onResetNotesSearch) runtimeHooks.onResetNotesSearch();
  insightsUi.rhythmTab = 'hour';
  focusUi.frictionExpanded = false;
  focusUi.intervalsOpen = false;
  focusUi.restListOpen = false;
  focusUi.igniteFloorIdx = null;
  focusUi.daylineMode = 'stream';
  focusUi.daylineLegendOpen = false;
  dataUi.pasteOpen = false;
  planUi.mode = 'month';
  planUi.dayTab = 'agenda';
  planUi.horizonOpen = true;
  planUi.horizonMonths = 6;
  planUi.stampMode = null;
  planUi.toolsOpen = false;
  gm.viewMode = 'manage';
  gm.creating = false;
  gm.renamingDomainId = null;
  gm.confirmDeleteId = null;
  resetGmSubpanels();
  settingsUi.tab = 'prefs';
  settingsUi.editingRuleId = null;
  settingsUi.editingRestId = null;
  settingsUi.ritualsOpen = false;
  settingsUi.cuesOpen = false;
  settingsUi.seasonsOpen = false;
  settingsUi.seasonFormOpen = false;
  settingsUi.editingSeasonId = null;
  settingsUi.seasonDraftModes = null;
  settingsUi.seasonDraftOffsets = null;
  settingsUi.seasonDraftCustomWeek = false;
  settingsUi.seasonDraftWeek = null;
}

export function showToast(msg: string): void {
  const t = byId('toast');
  t.textContent = msg;
  t.hidden = false;
  if (toastId) clearTimeout(toastId);
  toastId = setTimeout(() => { t.hidden = true; }, 3200);
}

let midnightInvalidateQueued = false;
export function clearPendingMidnightInvalidate(): void {
  midnightInvalidateQueued = false;
}

function flushMidnightInvalidate(): void {
  if (!midnightInvalidateQueued) return;
  midnightInvalidateQueued = false;
  if (runtimeHooks.onMidnightInvalidate) runtimeHooks.onMidnightInvalidate();
}

export function checkMidnightRollover(deferInvalidate = false): boolean {
  const nowKey = getLogicalDateKey(new Date(), state?.config?.dayCutoffMin);
  if (nowKey !== activeDateKey) {
    setActiveDateKey(nowKey);
    resetEphemeralUiForMidnight();
    if (runtimeHooks.onMidnightResetTimer) runtimeHooks.onMidnightResetTimer();
    if (deferInvalidate) {
      if (!midnightInvalidateQueued) {
        midnightInvalidateQueued = true;
        Promise.resolve().then(flushMidnightInvalidate);
      }
    } else {
      midnightInvalidateQueued = false;
      if (runtimeHooks.onMidnightInvalidate) runtimeHooks.onMidnightInvalidate();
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
  if (runtimeHooks.onCalendarGuardTick) runtimeHooks.onCalendarGuardTick(Boolean(opts?.isResume));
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
