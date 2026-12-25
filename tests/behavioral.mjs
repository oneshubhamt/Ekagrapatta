#!/usr/bin/env node
/**
 * Ekagra Patta va112 — Zero-Dependency Behavioral Test Harness (Node 18+)
 * -----------------------------------------------------------------------
 * Loads the compiled dist/pwa/index.html app script inside an isolated vm context
 * with a lightweight DOM tree / selector / event-bubbling mock and executes
 * 8 domain test suites:
 *   - 01-schema-storage : Schema v5 cadence-split meta, device prefs, IDB delta-patch, windowed boot, noteRepo, backups
 *   - 02-timer          : Elapsed-anchored Timer FSM, partial blocks, Overtime/Auto-finish, Rest Rituals
 *   - 03-insights       : Weekly Recap, 14d p25-p75 Usual Band, Focus Quality, staleness & synthesis
 *   - 04-ui-actions     : PWA lifecycle, Trusted Types SW, voice/cues, right panel, Aa scale, View Transitions
 *   - 05-dayline        : Interactive Dayline clock helpers, spillover, staging, inscribing & non-eviction
 *   - 06-lifecycle      : 5-state Goal/Track lifecycle, Goal Phases, Completion Plate & soft-terminal guard
 *   - 07-plan           : Native Calendar / Plan View (Month/Week/Day Studio), Calendar CRUD, Point Events & .ics
 *   - 08-events         : Live wireEvents() DOM click/keydown/delegation flows & rendered SVG/DOM tree verification
 *
 * Usage:
 *   node tests/behavioral.mjs                      # Run all suites
 *   node tests/behavioral.mjs --filter <pattern>   # Run matching tests only (case-insensitive substring)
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
import { registerSuite as registerSuite8 } from './suites/08-events.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.resolve(__dirname, '..', 'dist', 'pwa', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');

const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(scriptMatches.length, 2, 'Expected 2 <script> blocks in dist/pwa/index.html');
const appScript = scriptMatches[1][1];

const bootMarker = 'const bootDevicePrefs = readDevicePrefs();';
const bootIdx = appScript.lastIndexOf(bootMarker);
assert.ok(bootIdx > 0, 'Could not locate bootstrap section in app script');
const coreCode = appScript.slice(0, bootIdx) + `
  globalThis.__EKAGRA__ = {
    // 01-constants
    APP_VERSION, SCHEMA_VERSION, STORAGE_LOCK_NAME, SYNC_CHANNEL_NAME, SW_TRUSTED_POLICY_NAME,
    DAY_RHYTHM_PRESETS, FLOOR_UNITS, MODE_CALC_TYPES, MAX_RHYTHM_SEASONS, MAX_DOMAINS_PER_GOAL,
    MAX_REST_ACTIVITIES, MAX_BLOCKS_PER_DAY, MAX_CALENDAR_EVENTS, DAYS_BOOT_WINDOW_DAYS, ENERGY_TIDE_WINDOW_DAYS, OLDER_DAYS_CHUNK_SIZE, DESIGN_CRAFT_KEYS, TEXT_SCALES, NOTE_MAX_CHARS, MAX_NOTES, NOTE_CACHE_MAX,
    getVoiceCopy,
    // 02-utils
    isValidIsoDate, parseIsoDate, localDateKey, getLogicalDateKey, toLogicalDayMin, fromLogicalDayMin, formatDateNice,
    formatLogicalClock, formatDayWindowSpan, formatFloorValue, formatFloorTargetLabel,
    formatFloorRatio, formatFloorOffset, convertFloorValue, dateKeyOffset, clampInt, daysUntil,
    formatBackupFreshness, formatSignedClock, formatMinAsClock, parseClockToMin,
    makeId, timestampToLocalDayMin, formatCsvCell, eventEl, closestFromEvent, shouldDeferDomRefresh, getVisibleFocusables,
    // 03-schema
    createDefaultState, createEmptyDay, sanitizeState, sanitizeCalendarEvent, sanitizeDay, sanitizeDayCutoff,
    sanitizeDayWindow, sanitizeFloorUnit, sanitizeModeCalc, sanitizeRhythmWeek,
    sanitizeRhythmProfile, sanitizeRhythmSeasons, sanitizeFloorLocked, sanitizeBlock,
    sanitizeGoals, sanitizeCalendar, isValidNoteKey, sanitizeNotes, sanitizeFrictionRules, getFrictionRules,
    getHighFrictionMin, sanitizeRestActivities, getRestActivities, sanitizeTimerEndBehavior,
    sanitizeRailState, sanitizeRailModules, getRailModules, hasAnyRailModule, isRailExpanded,
    sanitizeDesignCraft, getDesignCraft, sanitizeTextScale,
    // 03c-selectors
    getCacheRevToken, getDaySummary, findRhythmSeasonForDate, computeScheduledModeFloor, resolveDayRhythm,
    getDayFloorProgress, isDayFloorMet, getInscribedFocusBlocks,
    getUnscheduledBeads, getCurrentDayBucket, computeEnergyTide, diaryNoteKey, getDayProjection,
    buildWorkspaceSnapshot, getBlockDayInterval, getCrossMidnightSpillover,
    getCalendarEventDaySpan, getDaylineEventSpans, getDaylinePointMarkers, computeEffectiveDayWindow, getGoalStatusMeta,
    getPrimaryGoal, getActiveCompanionTracks, getActiveFocusGoalIds, getActiveTrackCycle, countTrackWeekDays, computeCycleStats, computeGoalCompletionStats,
    findLastTouchedDomainForGoal, getCompletedArchivePlates, getWarmPauseCuesForDate,
    getCurrentGoalPhase, getGoalPhaseHorizonMarkers,
    // 03b-calendar & 04-analytics
    buildLedgerDays, computeInsights, isLeapYear, daysInCivilMonth, addCivilMonthsClamped,
    getCivilWeekday, expandCalendarEventInRange, expandCalendarRange, packOverlapLanes,
    computeOpenPockets, foldIcsLine, parseIcsText, buildIcsExport, getImportedIcsFeeds,
    detectHorizonDeadlineOverlaps,
    // 05a..05c storage & 06-runtime
    createStorageScope, storageScope, storage, noteRepo, extractMetaClock, extractMetaConfig, extractMetaWorkspace, extractMetaLocal, extractDevicePrefs,
    readDevicePrefs, extractBlock, extractDay, buildBackupPayload, hasEkagraBackupSignature,
    checkMidnightRollover, clearPendingMidnightInvalidate, clearSessionDeleteArm, playChime, getActiveDateKey, runCalendarGuardNow, startCalendarGuard, stopCalendarGuard, isCalendarGuardStale, notesUi, shellUi, focusUi, insightsUi, planUi, gm, settingsUi, dataUi,
    onBlockEvent,
    // 07-timer
    timer, dispatchTimer, evaluateFocusFinish, handleFocusDoneClick, isTimerRunning,
    isTimerOvertime, getTargetMinutes, pauseTimer, setDurations, stepDefaultFocus, stepFocus, stepRest,
    getFocusStep, getRestCueText, resolveRestSelectionIdx, syncActiveFocusContext, selectRestActivity, shuffleRestActivity,
    setRestActivityDone, getRestRatingDayKey, resetTimer, finishCurrentPhase, takeStandaloneRest,
    tickTimer, setTimerEndBehavior, returnToFocusView, restoreLiveTimer,
    restoreLiveTimerIfUnowned, readLiveTimer, setTimerActiveBlock, stageTimerForBlock, isBlockLiveActive,
    findAutoStartBead, logFocusBlock, logRestBlock,
    // 08..12 renderers & shell
    renderStageChrome, renderDurations, renderFloorAndStats, renderGuardrails,
    renderDomainAndIntent, renderSessionLog, renderRestView, getDefaultSketchStartMin,
    isPlannedSketchPassed, buildDaylineElapsedPath, isPlanShowingTodayDayline,
    renderTodayDayline, renderDaylinePulse, getEnergyTideClass, renderDaylineSvg, renderSettingsModal, renderDataModal,
    buildCompletionPlate, renderGoalManager, syncManualLogControls, renderManualLogModal, renderNotesDrawer, formatBaselineDaySummary,
    formatHeatDaySummary, renderInsightsView, getPlanSelectedKey, getPlanCursorKey, getHorizonSpanRange, getMonthGridDates,
    getWeekDates, formatPlanPeriodTitle, pulsePlanWeekTodayRow, renderPlanHoursStudio, renderPlanDaySheet, renderPlanView, applyThemeSurface, setWorkspaceView,
    WORKSPACE_VIEWS, invalidateViews, renderVoiceCopy, renderHeaderControls, renderStorageStatus, renderClockTick,
    renderAll,
    // 13a..13d actions
    ensureWritable, hasPendingRemoteSync, clearPendingRemoteSync, maybeApplyRemoteSync, closeModal, openNotesDrawer, setNotesTab, toggleNotesSearch, setDiaryDate, shiftDiaryDate, openDiaryForDate,
    saveActiveNoteDraft, insertScratchStamp, moveScratchToActiveDomain, exportCurrentNoteMd, exportAllNotesMd, buildAllNotesMarkdown, toggleTheme, toggleGrayscale, toggleChime,
    setAutoRest, setIntentText, toggleFrictionRule, toggleNapFree, saveDayHeadlineText,
    setFocusMode, setSessionRating, openManualLogModal, saveManualLog, selectDomain, setPosture,
    handleSessionDeleteClick, adjustFloor, resetTodayFloorPin, launchRecoverySprint,
    openSettingsModal, setSettingsTab, openDataModal, toggleDataPasteDrawer, setAppVoice, applyFrictionPreset, deleteFrictionRule, setFloorUnit,
    setFloorModeCalc, stepDefaultFloorMode, cycleDefaultWeekdayMode, resetDefaultWeekRhythm,
    openRhythmSeasonForm, cloneCurrentRhythmIntoSeasonForm, closeRhythmSeasonForm,
    setSeasonDraftUnit, setSeasonDraftModeCalc, stepSeasonDraftMode, setSeasonDraftCustomWeek,
    cycleSeasonDraftWeekday, saveRhythmSeason, deleteRhythmSeason, setDayRhythm,
    applyDayRhythmPreset, setRestRatingPrompt, setDesignCraft, setTextScale, stepTextScale,
    mutateRestActivities, deleteRestActivity, resetRestActivitiesToDefault, toggleSettingsAccordion,
    buildCsvExport, exportCsv, exportBackup, applyBackupJsonText, recordBackupTimestamp, setRailState, toggleRailExpanded,
    setRailModule, openGoalManager, setGoalManagerView, setSelectedGoalAccent, toggleCompanionTrack,
    openGoalLastDomainNote, resumeGoalFromPlan, setSelectedGoalKind, archiveSelectedGoal,
    restoreSelectedGoal, pauseSelectedGoal, setSelectedGoalPlanned, completeSelectedGoal,
    openGoalPhaseEditor, saveGoalPhase, deleteGoalPhase, openTrackCycleEditor, saveTrackCycle,
    openCloseTrackCyclePanel, closeTrackCycle, deleteTrackCycle, createGoalFromModal,
    deleteSelectedGoal, addDomainToSelectedGoal, saveDomainRename, toggleDomainPosture, archiveDomain,
    activateGoal, setDaylineMode, openDaylineComposer, closeDaylineComposer, setDaylineComposerKind, setPlanSketchKind,
    saveDaylineSketch, movePlannedBlock, resizePlannedBlock, nudgePlannedBlock,
    shiftPassedSketchForward, removePlannedBlock, pinUnscheduledBlock, removeRestBlock,
    loadPlannedBlockIntoFocus, setPlanMode, setPlanDayTab, togglePlanHorizon, togglePlanRhythmPicker, togglePlanEvtMore, setPlanHorizonMonths, togglePlanTools, setPlanStampMode,
    fillOpenPocketWithBlocks, importIcsText, removeIcsFeed, exportPlanIcs, selectPlanDate,
    openPlanForDate, shiftPlanPeriod, jumpPlanToday, setDateDayMode, openCalendarEventEditor, setPlanEventTimeMode, closeCalendarEventEditor, inspectDaylinePointMarker,
    saveCalendarEvent, skipCalendarEventOccurrence, deleteCalendarEvent, openPlanSketchEditor, closePlanSketchEditor,
    savePlanSketch, movePlanDateBlock, resizePlanDateBlock, removePlanDateBlock,
    expandPlanStudioWindow,
    // 14-platform & 15a/15b events
    readLaunchParams, applyLaunchParams, applyNavSnapshot, classifyNavTransition, getSwScriptUrl, initPwa, initAppNavigation, teardownAppNavigation, flushAppNav, setRovingFocus, wireEvents,
    // Harness state accessors
    getState: () => state,
    setState,
    setActiveDateKey
  };
})();`;

const lsStore = new Map();
const docListeners = new Map();
const winListeners = new Map();

const kebabToCamel = (s) => s.replace(/-([a-z0-9])/g, (_m, c) => c.toUpperCase());

function readNodeAttr(node, attr) {
  if (attr === 'id') return node.id || null;
  if (attr === 'class') return node.className || null;
  if (Object.prototype.hasOwnProperty.call(node._attrs, attr)) return node._attrs[attr];
  if (attr.startsWith('data-')) {
    const dk = kebabToCamel(attr.slice(5));
    if (Object.prototype.hasOwnProperty.call(node.dataset, dk) && node.dataset[dk] !== undefined) {
      return String(node.dataset[dk]);
    }
  }
  return null;
}

function matchesSimpleSelector(node, rawSel) {
  const sel = rawSel.trim();
  if (!sel || !node || typeof node !== 'object') return false;
  if (sel === '*') return true;
  const parts = sel.match(/^[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+|\[[^\]]+\]/g);
  if (!parts || parts.join('') !== sel) return false;
  for (const part of parts) {
    if (part[0] === '#') {
      if (node.id !== part.slice(1)) return false;
    } else if (part[0] === '.') {
      if (!node.classList.contains(part.slice(1))) return false;
    } else if (part[0] === '[') {
      const m = /^\[([a-zA-Z0-9_:-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]$/.exec(part);
      if (!m) return false;
      const val = readNodeAttr(node, m[1]);
      if (val === null) return false;
      const expected = m[2] ?? m[3] ?? m[4];
      if (expected !== undefined && val !== expected) return false;
    } else {
      if (String(node.tagName || '').toLowerCase() !== part.toLowerCase()) return false;
    }
  }
  return true;
}

function matchesSelector(node, selector) {
  if (!selector || typeof selector !== 'string') return false;
  for (const branch of selector.split(',')) {
    const trimmed = branch.trim();
    if (!trimmed) continue;
    const tokens = trimmed.split(/\s+/);
    if (tokens.length === 1) {
      if (matchesSimpleSelector(node, tokens[0])) return true;
    } else if (matchesSimpleSelector(node, tokens[tokens.length - 1])) {
      let cur = node.parentElement;
      let idx = tokens.length - 2;
      while (cur && idx >= 0) {
        if (matchesSimpleSelector(cur, tokens[idx])) idx -= 1;
        cur = cur.parentElement;
      }
      if (idx < 0) return true;
    }
  }
  return false;
}

function createEventObject(typeOrEv, target) {
  const base = typeof typeOrEv === 'string' ? { type: typeOrEv, bubbles: true } : { ...typeOrEv };
  let stopped = false;
  return {
    bubbles: true,
    ...base,
    target: base.target || target,
    currentTarget: target,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { stopped = true; },
    _isStopped: () => stopped
  };
}

function dispatchToListenerMap(map, ev, currentTarget) {
  const list = map.get(ev.type);
  if (!list || list.length === 0) return;
  ev.currentTarget = currentTarget;
  for (const fn of list.slice()) fn.call(currentTarget, ev);
}

function resolveMockParent(el) {
  if (el.parentElement) return el.parentElement;
  if (el.id && HTML_ID_PARENT.has(el.id)) {
    let pid = HTML_ID_PARENT.get(el.id);
    while (pid && !domMap.has(pid)) pid = HTML_ID_PARENT.get(pid);
    return pid ? domMap.get(pid) : null;
  }
  return null;
}

class MockStyle {
  constructor() { this._props = new Map(); }
  setProperty(name, value) { this._props.set(String(name), String(value ?? '')); }
  getPropertyValue(name) { return this._props.get(String(name)) || ''; }
  removeProperty(name) {
    const key = String(name);
    const prev = this._props.get(key) || '';
    this._props.delete(key);
    return prev;
  }
}

class MockClassList {
  constructor() { this._set = new Set(); }
  add(...cs) { for (const c of cs) if (c) this._set.add(c); }
  remove(...cs) { for (const c of cs) this._set.delete(c); }
  toggle(c, force) {
    if (!c) return false;
    if (force === undefined) {
      if (this._set.has(c)) { this._set.delete(c); return false; }
      this._set.add(c);
      return true;
    }
    if (force) this._set.add(c);
    else this._set.delete(c);
    return Boolean(force);
  }
  contains(c) { return this._set.has(c); }
}

class MockElement {
  constructor(id = '', tag = 'DIV') {
    this.id = id;
    this.tagName = String(tag || 'DIV').toUpperCase();
    this.hidden = false;
    this.value = '';
    this.title = '';
    this.placeholder = '';
    this.checked = false;
    this.disabled = false;
    this.readOnly = false;
    this.focused = false;
    this.parentElement = null;
    this.children = [];
    this._nodes = [];
    this._textVal = '';
    this.dataset = {};
    this.style = new MockStyle();
    this.scrollLeft = 0;
    this.scrollWidth = 0;
    this.clientWidth = 0;
    this._attrs = {};
    this._listeners = null;
    this.classList = new MockClassList();
  }
  get className() { return Array.from(this.classList._set).join(' '); }
  set className(v) {
    const s = this.classList._set;
    s.clear();
    for (const tok of String(v || '').trim().split(/\s+/)) {
      if (tok) s.add(tok);
    }
  }
  get childElementCount() { return this.children.length; }
  get textContent() {
    if (this._nodes.length === 0) return this._textVal;
    return this._nodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join('');
  }
  set textContent(v) {
    this._textVal = String(v ?? '');
    for (const c of this.children) if (c.parentElement === this) c.parentElement = null;
    this.children.length = 0;
    this._nodes.length = 0;
  }
  setAttribute(k, v) {
    const sv = String(v);
    this._attrs[k] = sv;
    if (k === 'class') this.className = sv;
    else if (k === 'id') this.id = sv;
    else if (k.startsWith('data-')) this.dataset[kebabToCamel(k.slice(5))] = sv;
  }
  getAttribute(k) { return readNodeAttr(this, k); }
  hasAttribute(k) { return readNodeAttr(this, k) !== null; }
  removeAttribute(k) {
    delete this._attrs[k];
    if (k === 'class') this.classList._set.clear();
    else if (k.startsWith('data-')) delete this.dataset[kebabToCamel(k.slice(5))];
  }
  append(...items) {
    for (const item of items) {
      if (item === null || item === undefined || item === false) continue;
      if (typeof item === 'object') {
        if (item.parentElement && typeof item.remove === 'function') item.remove();
        item.parentElement = this;
        this.children.push(item);
        this._nodes.push(item);
      } else {
        this._nodes.push(String(item));
      }
    }
  }
  appendChild(item) { this.append(item); return item; }
  replaceChildren(...items) {
    for (const c of this.children) if (c.parentElement === this) c.parentElement = null;
    this.children.length = 0;
    this._nodes.length = 0;
    this._textVal = '';
    this.append(...items);
  }
  remove() {
    const p = this.parentElement;
    if (!p) return;
    const ci = p.children.indexOf(this);
    if (ci >= 0) p.children.splice(ci, 1);
    const ni = p._nodes.indexOf(this);
    if (ni >= 0) p._nodes.splice(ni, 1);
    this.parentElement = null;
  }
  addEventListener(type, fn) {
    if (typeof fn !== 'function') return;
    if (!this._listeners) this._listeners = new Map();
    let list = this._listeners.get(type);
    if (!list) { list = []; this._listeners.set(type, list); }
    if (!list.includes(fn)) list.push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._listeners?.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }
  dispatchEvent(typeOrEv) {
    const ev = createEventObject(typeOrEv, this);
    let cur = this;
    while (cur) {
      if (cur._listeners) dispatchToListenerMap(cur._listeners, ev, cur);
      if (!ev.bubbles || ev._isStopped()) break;
      cur = resolveMockParent(cur);
    }
    if (ev.bubbles && !ev._isStopped()) {
      dispatchToListenerMap(docListeners, ev, ctx.document);
      if (!ev._isStopped()) dispatchToListenerMap(winListeners, ev, ctx);
    }
    return !ev.defaultPrevented;
  }
  click() { this.dispatchEvent({ type: 'click', bubbles: true }); }
  focus() { this.focused = true; }
  blur() { this.focused = false; }
  select() {}
  setSelectionRange() {}
  scrollIntoView() {}
  setPointerCapture() {}
  releasePointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  matches(sel) { return matchesSelector(this, sel); }
  closest(sel) {
    let cur = this;
    while (cur) {
      if (matchesSelector(cur, sel)) return cur;
      cur = resolveMockParent(cur);
    }
    return null;
  }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = resolveMockParent(cur);
    }
    return false;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (parent) => {
      for (const ch of parent.children) {
        if (matchesSelector(ch, sel)) out.push(ch);
        if (ch.children && ch.children.length > 0) walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    const stack = this.children.slice().reverse();
    while (stack.length > 0) {
      const ch = stack.pop();
      if (matchesSelector(ch, sel)) return ch;
      if (ch.children && ch.children.length > 0) {
        for (let i = ch.children.length - 1; i >= 0; i -= 1) stack.push(ch.children[i]);
      }
    }
    return null;
  }
}

const makeEl = (id = '', tag = 'DIV') => new MockElement(id, tag);

const htmlSkeleton = html
  .replace(/<style>[\s\S]*?<\/style>/g, '<style></style>')
  .replace(/<script>[\s\S]*?<\/script>/g, '<script></script>');
const VALID_HTML_TAGS = new Map();
const HTML_ID_PARENT = new Map();
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
{
  const tagStack = [];
  const idStack = [];
  for (const m of htmlSkeleton.matchAll(/<(\/)?([a-zA-Z0-9-]+)([^>]*)>/g)) {
    const isClose = Boolean(m[1]);
    const tag = m[2].toLowerCase();
    const attrs = m[3] || '';
    if (isClose) {
      while (tagStack.length > 0) {
        const popped = tagStack.pop();
        if (popped.id) idStack.pop();
        if (popped.tag === tag) break;
      }
      continue;
    }
    const idM = /\bid="([a-zA-Z0-9_-]+)"/.exec(attrs);
    const id = idM ? idM[1] : null;
    if (id) {
      VALID_HTML_TAGS.set(id, tag.toUpperCase());
      if (idStack.length > 0) HTML_ID_PARENT.set(id, idStack[idStack.length - 1]);
    }
    const selfClosing = attrs.endsWith('/') || VOID_TAGS.has(tag);
    if (!selfClosing) {
      tagStack.push({ tag, id });
      if (id) idStack.push(id);
    }
  }
}
const VALID_HTML_IDS = new Set(VALID_HTML_TAGS.keys());
const MODAL_MOCK_IDS = new Set(['notes-drawer', 'goal-manager-modal', 'manual-log-modal', 'data-modal', 'recovery-modal', 'settings-modal']);
const domMap = new Map();
const getMockEl = (id) => {
  assert.ok(VALID_HTML_IDS.has(id), `Mock DOM requested unknown HTML id: #${id}`);
  if (!domMap.has(id)) {
    const el = makeEl(id, VALID_HTML_TAGS.get(id) || 'DIV');
    if (MODAL_MOCK_IDS.has(id)) el.hidden = true;
    domMap.set(id, el);
  }
  return domMap.get(id);
};

const defaultDocQuerySelectorAll = (sel) => {
  const out = [];
  const seen = new Set();
  const collect = (node) => {
    if (!node || seen.has(node)) return;
    seen.add(node);
    if (matchesSelector(node, sel)) out.push(node);
    for (const ch of (node.children || [])) collect(ch);
  };
  for (const node of domMap.values()) collect(node);
  return out;
};
const defaultDocQuerySelector = (sel) => defaultDocQuerySelectorAll(sel)[0] || null;
const defaultAddListener = (map) => (type, fn) => {
  if (typeof fn !== 'function') return;
  if (!map.has(type)) map.set(type, []);
  const list = map.get(type);
  if (!list.includes(fn)) list.push(fn);
};
const defaultRemoveListener = (map) => (type, fn) => {
  const list = map.get(type);
  if (!list) return;
  const idx = list.indexOf(fn);
  if (idx >= 0) list.splice(idx, 1);
};
const defaultWinAdd = defaultAddListener(winListeners);
const defaultWinRemove = defaultRemoveListener(winListeners);
const defaultDocAdd = defaultAddListener(docListeners);
const defaultDocRemove = defaultRemoveListener(docListeners);
const defaultLocationReload = () => {};

const ctx = {
  console, Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, URLSearchParams, crypto: globalThis.crypto,
  location: { href: 'https://ekagrapatta.web.app/', origin: 'https://ekagrapatta.web.app', search: '', pathname: '/', hash: '', protocol: 'https:', hostname: 'ekagrapatta.web.app', reload: defaultLocationReload },
  history: { state: null, pushState(s) { this.state = s; }, replaceState(s) { this.state = s; }, back() {} },
  isSecureContext: true,
  matchMedia: () => ({ matches: false }),
  addEventListener: defaultWinAdd,
  removeEventListener: defaultWinRemove,
  dispatchEvent(typeOrEv) {
    const ev = createEventObject(typeOrEv, ctx);
    dispatchToListenerMap(winListeners, ev, ctx);
    return !ev.defaultPrevented;
  },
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
    documentElement: makeEl('html', 'HTML'),
    body: makeEl('body', 'BODY'),
    getElementById: (id) => (VALID_HTML_IDS.has(id) ? getMockEl(id) : null),
    createElement: (tag) => makeEl('', tag),
    createElementNS: (_ns, tag) => makeEl('', tag),
    querySelector: defaultDocQuerySelector,
    querySelectorAll: defaultDocQuerySelectorAll,
    addEventListener: defaultDocAdd,
    removeEventListener: defaultDocRemove,
    dispatchEvent(typeOrEv) {
      const ev = createEventObject(typeOrEv, ctx.document);
      dispatchToListenerMap(docListeners, ev, ctx.document);
      if (ev.bubbles && !ev._isStopped()) dispatchToListenerMap(winListeners, ev, ctx);
      return !ev.defaultPrevented;
    }
  },
  navigator: {},
  Node: MockElement,
  Element: MockElement,
  HTMLElement: MockElement,
  HTMLButtonElement: MockElement,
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
registerSuite8(harness);

function resetTestEnv() {
  EP.teardownAppNavigation();
  EP.noteRepo.reset();
  domMap.clear();
  docListeners.clear();
  winListeners.clear();
  lsStore.clear();
  ctx.navigation = undefined;
  ctx.history = { state: null, pushState(s) { this.state = s; }, replaceState(s) { this.state = s; }, back() {} };
  ctx.addEventListener = defaultWinAdd;
  ctx.removeEventListener = defaultWinRemove;
  ctx.location.reload = defaultLocationReload;
  ctx.document.hidden = false;
  ctx.document.activeElement = null;
  ctx.document.querySelector = defaultDocQuerySelector;
  ctx.document.querySelectorAll = defaultDocQuerySelectorAll;
  ctx.document.addEventListener = defaultDocAdd;
  ctx.document.removeEventListener = defaultDocRemove;
  ctx.document.documentElement.removeAttribute('data-theme');
  ctx.document.documentElement.removeAttribute('data-text-scale');
  ctx.document.documentElement.classList.remove('grayscale-mode');
  ctx.document.body.className = '';
  EP.shellUi.activeView = 'focus';
  EP.shellUi.focusMode = false;
  EP.shellUi.dirtyViews.clear();
  Object.assign(EP.planUi, {
    mode: 'month', dayTab: 'agenda', rhythmOpen: false, horizonOpen: true, horizonMonths: 6,
    stampMode: null, toolsOpen: false, cursorDateKey: null, selectedDateKey: null, selectedBlockId: null,
    eventFormOpen: false, evtMoreOpen: false, editingEventId: null, evtDraftGoalId: null, evtDraftTimeMode: 'interval',
    evtRecWeekdays: [], sketchFormOpen: false, editingBlockId: null, sketchDraftStartMin: null,
    sketchDraftKind: 'anchored', sketchDraftBucket: 'anytime', studioPadBeforeMin: 0, studioPadAfterMin: 0
  });
  Object.assign(EP.focusUi, {
    frictionExpanded: false, confirmDeleteSessionKey: null, ratingSessionKey: null, intervalsOpen: false,
    restListOpen: false, igniteFloorIdx: null, lastStagePhase: 'focus', skipMorphOnce: false,
    daylineMode: 'stream', daylineSelectedId: null, daylineComposerOpen: false, daylineEditId: null,
    daylineDraftStartMin: null, daylineDraftMin: null, daylineDraftKind: 'anchored', daylineDraftBucket: 'anytime',
    daylineLegendOpen: false
  });
  Object.assign(EP.insightsUi, {
    range: '30d', domainScope: 'active', heatSpan: 90, selectedHeatKey: null,
    pinnedBaseKey: null, pinnedRhythmKey: null, rhythmTab: 'hour'
  });
  Object.assign(EP.notesUi, {
    tab: 'scratch', pinnedDomainId: null, diaryDateKey: null, searchOpen: false, searchQuery: ''
  });
  Object.assign(EP.gm, {
    viewMode: 'manage', creating: false, selectedGoalId: '', newKind: 'goal', addDomainPosture: 'seated',
    renamingDomainId: null, confirmDeleteId: null, pauseOpen: false, completeOpen: false,
    phaseFormOpen: false, editingPhaseId: null, cycleFormOpen: false, editingCycleId: null, closingCycleId: null
  });
  Object.assign(EP.settingsUi, {
    tab: 'prefs', editingRuleId: null, editingRestId: null, ritualsOpen: false, cuesOpen: false,
    seasonsOpen: false, seasonFormOpen: false, editingSeasonId: null, seasonDraftUnit: 'blocks',
    seasonDraftModeCalc: 'explicit', seasonDraftModes: null, seasonDraftOffsets: null,
    seasonDraftCustomWeek: false, seasonDraftWeek: null
  });
  EP.dataUi.pasteOpen = false;
  EP.clearPendingRemoteSync();
  EP.clearPendingMidnightInvalidate();
  EP.clearSessionDeleteArm();
  EP.stopCalendarGuard();
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(EP.localDateKey());
  EP.resetTimer({ resetPhase: true });
}

// Parse optional CLI filter (--filter <pattern>, --filter=<pattern>, or bare arg)
let filterStr = '';
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === '--filter' && i + 1 < argv.length) { filterStr = argv[++i]; }
  else if (arg.startsWith('--filter=')) { filterStr = arg.slice(9); }
  else if (!arg.startsWith('-')) { filterStr = arg; }
}
const filterNeedle = filterStr.trim().toLowerCase();
const selected = filterNeedle
  ? suite.filter((item) => item.name.toLowerCase().includes(filterNeedle))
  : suite;
if (selected.length === 0) {
  console.error(`No behavioral tests matched filter: ${filterStr}`);
  process.exit(1);
}

let passed = 0;
const failures = [];
const tStartAll = performance.now();
for (const { name, fn } of selected) {
  const t0 = performance.now();
  try {
    await fn();
    passed += 1;
  } catch (err) {
    failures.push({ name, err, ms: performance.now() - t0 });
  } finally {
    resetTestEnv();
  }
}
const totalMs = Math.round(performance.now() - tStartAll);

if (failures.length > 0) {
  for (const { name, err, ms } of failures) {
    console.error(`\nFAIL [${Math.round(ms)}ms]: ${name}\n${err?.stack || err}`);
  }
  console.error(`\nBehavioral JS tests failed: ${passed}/${selected.length} passed (${failures.length} failed, ${totalMs}ms)`);
  process.exit(1);
}
console.log(`Behavioral JS tests passed: ${passed}/${selected.length}${filterNeedle ? ` (filter: "${filterStr}")` : ''} (${totalMs}ms)`);
