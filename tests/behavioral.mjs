#!/usr/bin/env node
/**
 * Ekagra Patta va54 — Zero-Dependency Behavioral Test Harness (Node 18+)
 * ----------------------------------------------------------------------
 * Loads the compiled dist/epva54.html app script inside an isolated vm context
 * with minimal DOM/localStorage mocks and executes 7 domain test suites:
 *   - 01-schema-storage : Schema v3 sanitization, IDB delta-patch, 2-stage boot, CSV/JSON backups
 *   - 02-timer          : Elapsed-anchored Timer FSM, partial blocks, Overtime/Auto-finish, Rest Rituals
 *   - 03-insights       : Weekly Recap, 14d p25-p75 Usual Band, Focus Quality, staleness & synthesis
 *   - 04-ui-actions     : PWA lifecycle, Trusted Types SW, voice/cues, right panel, Aa scale, View Transitions
 *   - 05-dayline        : Interactive Dayline clock helpers, spillover, staging, inscribing & non-eviction
 *   - 06-lifecycle      : 5-state Goal/Track lifecycle, Goal Phases, Completion Plate & soft-terminal guard
 *   - 07-plan           : Native Calendar / Plan View (Month/Week/Day Studio), Calendar CRUD & Daily Diary
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { registerSuite as registerSuite1 } from './suites/01-schema-storage.mjs';
import { registerSuite as registerSuite2 } from './suites/02-timer.mjs';
import { registerSuite as registerSuite3 } from './suites/03-insights.mjs';
import { registerSuite as registerSuite4 } from './suites/04-ui-actions.mjs';
import { registerSuite as registerSuite5 } from './suites/05-dayline.mjs';
import { registerSuite as registerSuite6 } from './suites/06-lifecycle.mjs';
import { registerSuite as registerSuite7 } from './suites/07-plan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.resolve(__dirname, '..', 'dist', 'epva54.html');
const html = fs.readFileSync(htmlPath, 'utf8');

const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(scriptMatches.length, 2, 'Expected 2 <script> blocks in dist/epva54.html');
const appScript = scriptMatches[1][1];

const bootMarker = 'wireEvents();';
const bootIdx = appScript.lastIndexOf(bootMarker);
assert.ok(bootIdx > 0, 'Could not locate bootstrap section in app script');
const coreCode = appScript.slice(0, bootIdx) + `
  globalThis.__EKAGRA__ = {
    // 01-constants
    APP_VERSION, SCHEMA_VERSION, STORAGE_LOCK_NAME, SYNC_CHANNEL_NAME, SW_TRUSTED_POLICY_NAME,
    DAY_RHYTHM_PRESETS, FLOOR_UNITS, MODE_CALC_TYPES, MAX_RHYTHM_SEASONS, MAX_DOMAINS_PER_GOAL,
    MAX_REST_ACTIVITIES, MAX_BLOCKS_PER_DAY, DESIGN_CRAFT_KEYS, TEXT_SCALES, NOTE_MAX_CHARS,
    NOTE_WAL_MAX_BYTES, getVoiceCopy,
    // 02-utils
    parseIsoDate, localDateKey, getLogicalDateKey, toLogicalDayMin, fromLogicalDayMin,
    formatLogicalClock, formatDayWindowSpan, formatFloorValue, formatFloorTargetLabel,
    formatFloorRatio, formatFloorOffset, convertFloorValue, dateKeyOffset, clampInt, daysUntil,
    formatBackupFreshness, formatSignedClock, formatMinAsClock, parseClockToMin,
    timestampToLocalDayMin, formatCsvCell,
    // 03-schema
    createDefaultState, createEmptyDay, sanitizeState, sanitizeDay, sanitizeDayCutoff,
    sanitizeDayWindow, sanitizeFloorUnit, sanitizeModeCalc, sanitizeRhythmWeek,
    sanitizeRhythmProfile, sanitizeRhythmSeasons, sanitizeFloorLocked, sanitizeBlock,
    sanitizeGoals, isValidNoteKey, sanitizeNotes, sanitizeFrictionRules, getFrictionRules,
    getHighFrictionMin, sanitizeRestActivities, getRestActivities, sanitizeTimerEndBehavior,
    sanitizeRailState, sanitizeRailModules, getRailModules, hasAnyRailModule, isRailExpanded,
    sanitizeDesignCraft, getDesignCraft, sanitizeTextScale,
    // 03b-selectors
    getDaySummary, findRhythmSeasonForDate, computeScheduledModeFloor, resolveDayRhythm,
    getDayFloorProgress, isDayFloorMet, getInscribedFocusBlocks, getInscribedRestBlocks,
    getUnscheduledBeads, getCurrentDayBucket, computeEnergyTide, diaryNoteKey, getDayProjection,
    buildWorkspaceSnapshot, getBlockDayInterval, getCrossMidnightSpillover,
    getCalendarEventDaySpan, getDaylineEventSpans, computeEffectiveDayWindow, getGoalStatusMeta,
    getActiveCompanionTracks, getActiveFocusGoalIds, getActiveTrackCycle, computeCycleStats,
    findLastTouchedDomainForGoal, getCompletedArchivePlates, getWarmPauseCuesForDate,
    getCurrentGoalPhase, getGoalPhaseHorizonMarkers,
    // 04-analytics & 04b-calendar
    buildLedgerDays, computeInsights, isLeapYear, daysInCivilMonth, addCivilMonthsClamped,
    getCivilWeekday, expandCalendarEventInRange, expandCalendarRange, packOverlapLanes,
    computeOpenPockets, foldIcsLine, parseIcsText, buildIcsExport, getImportedIcsFeeds,
    detectHorizonDeadlineOverlaps,
    // 05-storage & 06-runtime
    storage, extractMeta, extractDay, buildBackupPayload, hasEkagraBackupSignature,
    checkMidnightRollover, notesUi, shellUi, focusUi, insightsUi, planUi, gm, settingsUi,
    onBlockEvent,
    // 07-timer
    timer, dispatchTimer, evaluateFocusFinish, handleFocusDoneClick, isTimerRunning,
    isTimerOvertime, getTargetMinutes, pauseTimer, setDurations, stepFocus, stepRest,
    getFocusStep, getRestCueText, syncActiveFocusContext, selectRestActivity, shuffleRestActivity,
    setRestActivityDone, getRestRatingDayKey, resetTimer, finishCurrentPhase, takeStandaloneRest,
    tickTimer, setTimerEndBehavior, returnToFocusView, restoreLiveTimer,
    restoreLiveTimerIfUnowned, readLiveTimer, setTimerActiveBlock, isBlockLiveActive,
    findAutoStartBead, logFocusBlock, logRestBlock,
    // 08..12 renderers & shell
    renderStageChrome, renderDurations, renderFloorAndStats, renderGuardrails,
    renderDomainAndIntent, renderSessionLog, renderRestView, getDefaultSketchStartMin,
    isPlannedSketchPassed, buildDaylineElapsedPath, isPlanShowingTodayDayline,
    renderDaylinePulse, getEnergyTideClass, renderDaylineSvg, renderSettingsModal,
    renderGoalManager, renderManualLogModal, renderNotesDrawer, formatBaselineDaySummary,
    formatHeatDaySummary, renderInsightsView, getHorizonSpanRange, getMonthGridDates,
    getWeekDates, formatPlanPeriodTitle, renderPlanView, applyThemeSurface, setWorkspaceView,
    WORKSPACE_VIEWS, invalidateViews, renderVoiceCopy, renderHeaderControls, renderClockTick,
    renderAll,
    // 13a..13d actions
    ensureWritable, closeModal, setNotesTab, setDiaryDate, shiftDiaryDate, openDiaryForDate,
    saveActiveNoteDraft, insertScratchStamp, toggleTheme, toggleGrayscale, toggleChime,
    setAutoRest, setIntentText, toggleFrictionRule, toggleNapFree, saveDayReviewText,
    setFocusMode, setSessionRating, openManualLogModal, saveManualLog, selectDomain, setPosture,
    handleSessionDeleteClick, adjustFloor, resetTodayFloorPin, launchRecoverySprint,
    openSettingsModal, setAppVoice, applyFrictionPreset, deleteFrictionRule, setFloorUnit,
    setFloorModeCalc, stepDefaultFloorMode, cycleDefaultWeekdayMode, resetDefaultWeekRhythm,
    openRhythmSeasonForm, cloneCurrentRhythmIntoSeasonForm, closeRhythmSeasonForm,
    setSeasonDraftUnit, setSeasonDraftModeCalc, stepSeasonDraftMode, setSeasonDraftCustomWeek,
    cycleSeasonDraftWeekday, saveRhythmSeason, deleteRhythmSeason, setDayRhythm,
    applyDayRhythmPreset, setRestRatingPrompt, setDesignCraft, setTextScale, stepTextScale,
    mutateRestActivities, deleteRestActivity, resetRestActivitiesToDefault, toggleSettingsAccordion,
    buildCsvExport, applyBackupJsonText, recordBackupTimestamp, setRailState, toggleRailExpanded,
    setRailModule, setGoalManagerView, setSelectedGoalAccent, toggleCompanionTrack,
    openGoalLastDomainNote, resumeGoalFromPlan, setSelectedGoalKind, archiveSelectedGoal,
    restoreSelectedGoal, pauseSelectedGoal, setSelectedGoalPlanned, completeSelectedGoal,
    openGoalPhaseEditor, saveGoalPhase, deleteGoalPhase, openTrackCycleEditor, saveTrackCycle,
    openCloseTrackCyclePanel, closeTrackCycle, deleteTrackCycle, createGoalFromModal,
    deleteSelectedGoal, addDomainToSelectedGoal, saveDomainRename, toggleDomainPosture,
    activateGoal, setDaylineMode, openDaylineComposer, setDaylineComposerKind, setPlanSketchKind,
    saveDaylineSketch, movePlannedBlock, resizePlannedBlock, nudgePlannedBlock,
    shiftPassedSketchForward, removePlannedBlock, pinUnscheduledBlock, removeRestBlock,
    loadPlannedBlockIntoFocus, setPlanMode, setPlanHorizonMonths, togglePlanTools, setPlanStampMode,
    fillOpenPocketWithBlocks, importIcsText, removeIcsFeed, exportPlanIcs, selectPlanDate,
    openPlanForDate, shiftPlanPeriod, jumpPlanToday, setDateDayMode, openCalendarEventEditor,
    saveCalendarEvent, skipCalendarEventOccurrence, deleteCalendarEvent, openPlanSketchEditor,
    savePlanSketch, movePlanDateBlock, resizePlanDateBlock, removePlanDateBlock,
    expandPlanStudioWindow,
    // 14-platform & 15a/15b events
    readLaunchParams, applyLaunchParams, getSwScriptUrl, initPwa, setRovingFocus,
    // Harness state accessors
    getState: () => state,
    setState: (s) => { state = s; },
    setActiveDateKey: (k) => { activeDateKey = k; }
  };
})();`;

const lsStore = new Map();
const makeEl = (id = '') => ({
  id, hidden: false, value: '', textContent: '', checked: false, disabled: false,
  dataset: {}, style: {}, childElementCount: 0, scrollLeft: 0, scrollWidth: 0, clientWidth: 0,
  classList: {
    _set: new Set(),
    add(c) { this._set.add(c); },
    remove(c) { this._set.delete(c); },
    toggle(c, force) {
      if (force === undefined) { if (this._set.has(c)) this._set.delete(c); else this._set.add(c); }
      else if (force) this._set.add(c);
      else this._set.delete(c);
    },
    contains(c) { return this._set.has(c); }
  },
  _attrs: {},
  setAttribute(k, v) { this._attrs[k] = String(v); },
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; },
  removeAttribute(k) { delete this._attrs[k]; },
  addEventListener() {}, removeEventListener() {},
  append() {}, appendChild() {}, replaceChildren() {}, focus() {}, blur() {}, click() {}, remove() {}, setSelectionRange() {}, scrollIntoView() {},
  querySelector() { return null; }, querySelectorAll() { return []; }, contains() { return false; }
});

const htmlSkeleton = html
  .replace(/<style>[\s\S]*?<\/style>/g, '<style></style>')
  .replace(/<script>[\s\S]*?<\/script>/g, '<script></script>');
const VALID_HTML_IDS = new Set([...htmlSkeleton.matchAll(/\bid="([a-zA-Z0-9_-]+)"/g)].map((m) => m[1]));
const MODAL_MOCK_IDS = new Set(['notes-drawer', 'goal-manager-modal', 'manual-log-modal', 'paste-backup-modal', 'recovery-modal', 'settings-modal']);
const domMap = new Map();
const getMockEl = (id) => {
  assert.ok(VALID_HTML_IDS.has(id), `Mock DOM requested unknown HTML id: #${id}`);
  if (!domMap.has(id)) {
    const el = makeEl(id);
    if (MODAL_MOCK_IDS.has(id)) el.hidden = true;
    domMap.set(id, el);
  }
  return domMap.get(id);
};

const ctx = {
  console, Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, URLSearchParams,
  location: { href: 'https://ekagrapatta.web.app/', origin: 'https://ekagrapatta.web.app', search: '', pathname: '/', hash: '', protocol: 'https:', hostname: 'ekagrapatta.web.app', reload() {} },
  history: { replaceState() {} },
  isSecureContext: true,
  matchMedia: () => ({ matches: false }),
  addEventListener() {},
  removeEventListener() {},
  setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
  localStorage: {
    getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
    setItem: (k, v) => { lsStore.set(k, String(v)); },
    removeItem: (k) => { lsStore.delete(k); }
  },
  document: {
    title: '',
    hidden: false,
    activeElement: null,
    documentElement: makeEl('html'),
    body: makeEl('body'),
    getElementById: (id) => (VALID_HTML_IDS.has(id) ? getMockEl(id) : null),
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {}
  },
  navigator: {},
  HTMLElement: function HTMLElement() {},
  URL: Object.assign(function MockURL(input, base) { return new globalThis.URL(input, base); }, { createObjectURL: () => 'blob:mock', revokeObjectURL() {} }),
  Blob: function Blob(parts) { this.parts = parts; },
  window: null
};
ctx.window = ctx;
ctx.globalThis = ctx;

vm.runInNewContext(coreCode, ctx);
const EP = ctx.__EKAGRA__;
assert.ok(EP, 'Test harness export failed to mount');

const suite = [];
let passed = 0;
function test(name, fn) {
  suite.push({ name, fn });
}

// Normalize VM-realm plain objects into host realm so assert/strict deepEqual passes.
const deepEq = (actual, expected) => assert.deepEqual(structuredClone(actual), expected);
function withReadOnly(fn) {
  const origGetMode = EP.storage.getMode;
  EP.storage.getMode = () => 'readonly';
  try {
    return fn();
  } finally {
    EP.storage.getMode = origGetMode;
  }
}

const harness = { test, assert, deepEq, withReadOnly, EP, ctx, lsStore, getMockEl, makeEl };
registerSuite1(harness);
registerSuite2(harness);
registerSuite3(harness);
registerSuite4(harness);
registerSuite5(harness);
registerSuite6(harness);
registerSuite7(harness);

for (const { fn } of suite) {
  await fn();
  passed += 1;
}
console.log(`Behavioral JS tests passed: ${passed}/${suite.length}`);
