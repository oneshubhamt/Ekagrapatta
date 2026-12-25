/* =========================================================================
 * 4A. APP-WIDE RUNTIME STATE, PARTITIONED EPHEMERAL UI & LIFECYCLE HOOKS
 * ========================================================================= */
let state = createDefaultState();
let activeDateKey = localDateKey();
let toastId = null;
let calendarGuardId = null;
let lastFocusedModalTrigger = null;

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

function resetEphemeralUiForMidnight() {
  notesUi.diaryDateKey = null;
  mlUi.dateKey = null;
  insightsUi.selectedHeatKey = null;
  insightsUi.pinnedBaseKey = null;
  insightsUi.pinnedRhythmKey = null;
  focusUi.confirmDeleteSessionKey = null;
  focusUi.ratingSessionKey = null;
  focusUi.daylineSelectedId = null;
  focusUi.daylineComposerOpen = false;
  focusUi.daylineEditId = null;
  focusUi.daylineDraftStartMin = null;
  focusUi.daylineDraftMin = null;
  focusUi.daylineDraftKind = 'anchored';
  focusUi.daylineDraftBucket = 'anytime';
  planUi.cursorDateKey = null;
  planUi.selectedDateKey = null;
  planUi.selectedBlockId = null;
  planUi.rhythmOpen = false;
  planUi.eventFormOpen = false;
  planUi.evtMoreOpen = false;
  planUi.editingEventId = null;
  planUi.evtDraftGoalId = null;
  planUi.evtDraftTimeMode = 'interval';
  planUi.sketchFormOpen = false;
  planUi.editingBlockId = null;
  planUi.sketchDraftStartMin = null;
  planUi.sketchDraftKind = 'anchored';
  planUi.sketchDraftBucket = 'anytime';
  planUi.studioPadBeforeMin = 0;
  planUi.studioPadAfterMin = 0;
}

function resetEphemeralUiForBackup() {
  resetEphemeralUiForMidnight();
  shellUi.focusMode = false;
  shellUi.dirtyViews.clear();
  notesUi.pinnedDomainId = null;
  resetNotesSearch();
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
  planUi.rhythmOpen = false;
  planUi.horizonOpen = true;
  planUi.horizonMonths = 6;
  planUi.stampMode = null;
  planUi.toolsOpen = false;
  planUi.evtRecWeekdays = [];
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

function checkMidnightRollover() {
  const nowKey = getLogicalDateKey(new Date(), state?.config?.dayCutoffMin);
  if (nowKey !== activeDateKey) {
    activeDateKey = nowKey;
    resetEphemeralUiForMidnight();
    invalidateViews(['all']);
  }
}

function getActiveDateKey() {
  checkMidnightRollover();
  return activeDateKey;
}

const startCalendarGuard = () => { if (calendarGuardId === null) calendarGuardId = setInterval(() => { checkMidnightRollover(); renderDaylinePulse(false); }, 30000); };
const stopCalendarGuard = () => { if (calendarGuardId !== null) { clearInterval(calendarGuardId); calendarGuardId = null; } };
