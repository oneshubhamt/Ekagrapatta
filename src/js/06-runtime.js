/* =========================================================================
 * 4A. APP-WIDE RUNTIME STATE, PARTITIONED EPHEMERAL UI & LIFECYCLE HOOKS
 * ========================================================================= */
let toastId = null;
let sessionDeleteArmTimerId = null;
let calendarGuardId = null;
let calendarMinuteId = null;
let lastCalendarTickAt = Date.now();
let lastFocusedModalTrigger = null;

function getLastFocusedModalTrigger() {
  return lastFocusedModalTrigger;
}

function setLastFocusedModalTrigger(elRef) {
  lastFocusedModalTrigger = elRef || null;
}

const runtimeHooks = {
  onMidnightResetTimer: null,
  onMidnightInvalidate: null,
  onCalendarGuardTick: null,
  onResetNotesSearch: null,
  onInlineEditorClosed: null,
  syncNav: null,
  isNavVtSuppressed: null
};

function registerRuntimeHooks(partial) {
  if (!partial || typeof partial !== 'object') return;
  if (typeof partial.onMidnightResetTimer === 'function') runtimeHooks.onMidnightResetTimer = partial.onMidnightResetTimer;
  if (typeof partial.onMidnightInvalidate === 'function') runtimeHooks.onMidnightInvalidate = partial.onMidnightInvalidate;
  if (typeof partial.onCalendarGuardTick === 'function') runtimeHooks.onCalendarGuardTick = partial.onCalendarGuardTick;
  if (typeof partial.onResetNotesSearch === 'function') runtimeHooks.onResetNotesSearch = partial.onResetNotesSearch;
  if (typeof partial.onInlineEditorClosed === 'function') runtimeHooks.onInlineEditorClosed = partial.onInlineEditorClosed;
  if (typeof partial.syncNav === 'function') runtimeHooks.syncNav = partial.syncNav;
  if (typeof partial.isNavVtSuppressed === 'function') runtimeHooks.isNavVtSuppressed = partial.isNavVtSuppressed;
}

function syncAppNav(intent = 'push') {
  if (runtimeHooks.syncNav) runtimeHooks.syncNav(intent);
}

function isAppNavVtSuppressed() {
  return Boolean(runtimeHooks.isNavVtSuppressed && runtimeHooks.isNavVtSuppressed());
}


// Ephemeral UI state for Goal/Track & Domain Manager modal
const gm = {
  viewMode: 'manage', // 'manage' | 'archive'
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
const notesUi = {
  tab: 'scratch',        // 'scratch' | 'domain' | 'diary'
  pinnedDomainId: null,  // null => auto-follow active Focus Domain
  diaryDateKey: null,    // null => auto-follow activeDateKey
  searchOpen: false,
  searchQuery: ''
};

// Ephemeral UI state for Top-Level Shell & Multi-View Navigation
const shellUi = {
  activeView: 'focus',   // registered key in WORKSPACE_VIEWS ('plan' | 'focus' | 'insights')
  focusMode: false,      // Distraction-Free Zen Mode (ephemeral)
  dirtyViews: new Set(['plan', 'insights'])  // inactive views awaiting lazy re-render on tab switch
};

// Ephemeral UI state for Focus Workspace
const focusUi = {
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
const insightsUi = {
  range: '30d',          // '7d' | '30d' | '90d' | 'all'
  domainScope: 'active', // 'active' | 'all'
  heatSpan: 90,          // 30 | 90
  selectedHeatKey: null,
  pinnedBaseKey: null,
  pinnedRhythmKey: null,
  rhythmTab: 'hour'      // 'hour' | 'weekday'
};

// Ephemeral UI state for Plan (Native Calendar) Workspace
const planUi = {
  mode: 'month',         // 'month' | 'week'
  dayTab: 'agenda',      // 'agenda' | 'hours'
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
const settingsUi = {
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

function getSeasonDraftProfile(unitOverride = null) {
  const unit = sanitizeFloorUnit(unitOverride || settingsUi.seasonDraftUnit);
  return sanitizeRhythmProfile({
    modeCalc: settingsUi.seasonDraftModeCalc,
    modes: settingsUi.seasonDraftModes,
    offsets: settingsUi.seasonDraftOffsets,
    week: settingsUi.seasonDraftCustomWeek ? settingsUi.seasonDraftWeek : null
  }, unit, true);
}

// Ephemeral UI state for Data & Backups modal
const dataUi = {
  pasteOpen: false
};

// Ephemeral UI state for Manual Quick-Log modal
const mlUi = {
  dateKey: null,
  goalId: '',
  domainId: '',
  minutes: 25,
  posture: 'seated',
  rating: null
};

// Decoupled block & workspace lifecycle hook seam ('block:inscribed' | 'block:rated' | 'block:deleted' | 'workspace:replaced')
const blockLifecycleListeners = new Set();
function onBlockEvent(fn) {
  if (typeof fn !== 'function') return () => {};
  blockLifecycleListeners.add(fn);
  return () => { blockLifecycleListeners.delete(fn); };
}

function emitBlockLifecycle(type, payload) {
  for (const fn of blockLifecycleListeners) {
    try { fn(type, payload); } catch (_err) { /* isolate listener failure */ }
  }
}

function resetGmSubpanels() {
  gm.pauseOpen = false;
  gm.completeOpen = false;
  gm.phaseFormOpen = false;
  gm.editingPhaseId = null;
  gm.cycleFormOpen = false;
  gm.editingCycleId = null;
  gm.closingCycleId = null;
}

let inlineEditorFlushQueued = false;
function scheduleInlineEditorRemoteFlush() {
  if (inlineEditorFlushQueued || !runtimeHooks.onInlineEditorClosed) return;
  inlineEditorFlushQueued = true;
  Promise.resolve().then(() => {
    inlineEditorFlushQueued = false;
    if (runtimeHooks.onInlineEditorClosed) runtimeHooks.onInlineEditorClosed();
  });
}

function resetPlanEventFormState() {
  const wasOpen = planUi.eventFormOpen;
  planUi.eventFormOpen = false;
  planUi.evtMoreOpen = false;
  planUi.editingEventId = null;
  planUi.evtDraftGoalId = null;
  planUi.evtDraftTimeMode = 'interval';
  planUi.evtRecWeekdays = [];
  if (wasOpen) scheduleInlineEditorRemoteFlush();
}

function resetPlanSketchFormState(resetDraftStyle = false) {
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

function resetPlanTransientUi() {
  planUi.selectedBlockId = null;
  planUi.rhythmOpen = false;
  resetPlanEventFormState();
  resetPlanSketchFormState(true);
  planUi.studioPadBeforeMin = 0;
  planUi.studioPadAfterMin = 0;
}

function resetFocusDaylineComposer() {
  const wasOpen = focusUi.daylineComposerOpen;
  focusUi.daylineComposerOpen = false;
  focusUi.daylineEditId = null;
  focusUi.daylineDraftStartMin = null;
  focusUi.daylineDraftMin = null;
  focusUi.daylineDraftKind = 'anchored';
  focusUi.daylineDraftBucket = 'anytime';
  if (wasOpen) scheduleInlineEditorRemoteFlush();
}

function clearSessionDeleteArm() {
  if (sessionDeleteArmTimerId !== null) {
    clearTimeout(sessionDeleteArmTimerId);
    sessionDeleteArmTimerId = null;
  }
  focusUi.confirmDeleteSessionKey = null;
}

function armSessionDelete(rowKey, onExpire, delayMs = 4000) {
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

function resetEphemeralUiForMidnight(preserveActiveDiary = true) {
  const drawer = byId('notes-drawer');
  const noteTa = byId('notes-textarea');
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

function resetEphemeralUiForBackup() {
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

function showToast(msg) {
  const t = byId('toast');
  t.textContent = msg;
  t.hidden = false;
  if (toastId) clearTimeout(toastId);
  toastId = setTimeout(() => { t.hidden = true; }, 3200);
}

let midnightInvalidateQueued = false;
function clearPendingMidnightInvalidate() {
  midnightInvalidateQueued = false;
}

function flushMidnightInvalidate() {
  if (!midnightInvalidateQueued) return;
  midnightInvalidateQueued = false;
  if (runtimeHooks.onMidnightInvalidate) runtimeHooks.onMidnightInvalidate();
}

function checkMidnightRollover(deferInvalidate = false) {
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

function getActiveDateKey() {
  checkMidnightRollover(true);
  return activeDateKey;
}

function isCalendarGuardStale(thresholdMs = 45000, nowMs = Date.now()) {
  return calendarGuardId === null || (nowMs - lastCalendarTickAt) >= thresholdMs;
}

function scheduleNextMinuteGuard() {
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

function runCalendarGuardNow(opts = {}) {
  lastCalendarTickAt = Date.now();
  if (calendarGuardId !== null && calendarMinuteId === null) scheduleNextMinuteGuard();
  checkMidnightRollover();
  if (runtimeHooks.onCalendarGuardTick) runtimeHooks.onCalendarGuardTick(Boolean(opts?.isResume));
}

function startCalendarGuard(restart = false) {
  if (restart && (calendarGuardId !== null || calendarMinuteId !== null)) stopCalendarGuard();
  if (calendarGuardId === null) {
    lastCalendarTickAt = Date.now();
    calendarGuardId = setInterval(runCalendarGuardNow, 30000);
    scheduleNextMinuteGuard();
  }
}

function stopCalendarGuard() {
  if (calendarGuardId !== null) {
    clearInterval(calendarGuardId);
    calendarGuardId = null;
  }
  if (calendarMinuteId !== null) {
    clearTimeout(calendarMinuteId);
    calendarMinuteId = null;
  }
}
