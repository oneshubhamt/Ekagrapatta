/* =========================================================================
 * 4A. APP-WIDE RUNTIME STATE, EPHEMERAL UI STORES & MIDNIGHT ROLLOVER GUARD
 * ========================================================================= */
let state = createDefaultState();
let activeDateKey = localDateKey();
let toastId = null;
let calendarGuardId = null;
let lastFocusedModalTrigger = null;

// Ephemeral UI state for Goal/Track & Domain Manager modal
const gm = {
  creating: false,
  selectedGoalId: '',
  newKind: 'goal',
  addDomainPosture: 'seated',
  renamingDomainId: null,
  confirmDeleteId: null
};

// Ephemeral UI state for Slide-Over Dual Notes Drawer
const notesUi = {
  tab: 'scratch',        // 'scratch' | 'domain'
  pinnedDomainId: null,  // null => auto-follow active Focus Domain
  searchOpen: false,
  searchQuery: ''
};

// Ephemeral UI state for Workspace View & Long-Term Insights
const viewUi = {
  activeView: 'focus',   // 'focus' | 'insights'
  focusMode: false,      // Distraction-Free Zen Mode (ephemeral)
  range: '30d',          // '7d' | '30d' | '90d' | 'all'
  domainScope: 'active', // 'active' | 'all'
  heatSpan: 90,          // 30 | 90
  selectedHeatKey: null,
  pinnedBaseKey: null,
  pinnedRhythmKey: null,
  inspTab: 'day',        // 'day' | 'reflections'
  rhythmTab: 'hour',     // 'hour' | 'weekday'
  frictionExpanded: false,
  confirmDeleteSessionKey: null,
  ratingSessionKey: null,
  intervalsOpen: false,
  weekdayFloorsOpen: false,
  restListOpen: false,
  igniteFloorIdx: null,
  lastStagePhase: 'focus',
  skipMorphOnce: false
};

// Ephemeral UI state for Settings & Guide modal
const settingsUi = {
  tab: 'prefs',
  editingRuleId: null,
  editingRestId: null,
  ritualsOpen: false,
  cuesOpen: false
};

// Ephemeral UI state for Manual Quick-Log modal
const mlUi = {
  goalId: '',
  domainId: '',
  minutes: 25,
  posture: 'seated',
  rating: null
};

function showToast(msg) {
  const t = byId('toast');
  t.textContent = msg;
  t.hidden = false;
  if (toastId) clearTimeout(toastId);
  toastId = setTimeout(() => { t.hidden = true; }, 3200);
}

function checkMidnightRollover() {
  const nowKey = localDateKey();
  if (nowKey !== activeDateKey) {
    activeDateKey = nowKey;
    viewUi.selectedHeatKey = null;
    viewUi.pinnedBaseKey = null;
    viewUi.pinnedRhythmKey = null;
    viewUi.confirmDeleteSessionKey = null;
    viewUi.ratingSessionKey = null;
    renderAll();
  }
}

function getActiveDateKey() {
  checkMidnightRollover();
  return activeDateKey;
}

const startCalendarGuard = () => { if (calendarGuardId === null) calendarGuardId = setInterval(checkMidnightRollover, 30000); };
const stopCalendarGuard = () => { if (calendarGuardId !== null) { clearInterval(calendarGuardId); calendarGuardId = null; } };
