#!/usr/bin/env node
/**
 * Ekagra Patta va40 — Zero-Dependency Behavioral Test Harness (Node 18+)
 * ----------------------------------------------------------------------
 * Loads the compiled dist/epva40.html app script inside an isolated vm context
 * with minimal DOM/localStorage mocks and verifies core runtime behaviors:
 *   - Clean v1 schema sanitization & weekday floor templates
 *   - Focus & manual block logging (active domain resolution, sorting, ratings)
 *   - Longitudinal Insights (Weekly Recap, 14d p25-p75 Usual Band, Focus Quality)
 *   - Spreadsheet-safe CSV export & formula neutralization
 *   - Backup import state reset & midnight rollover safety
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.resolve(__dirname, '..', 'dist', 'epva40.html');
const html = fs.readFileSync(htmlPath, 'utf8');

const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(scriptMatches.length, 2, 'Expected 2 <script> blocks in dist/epva40.html');
const appScript = scriptMatches[1][1];

const bootMarker = 'wireEvents();';
const bootIdx = appScript.lastIndexOf(bootMarker);
assert.ok(bootIdx > 0, 'Could not locate bootstrap section in app script');
const coreCode = appScript.slice(0, bootIdx) + `
  globalThis.__EKAGRA__ = {
    APP_VERSION, SCHEMA_VERSION, STORAGE_LOCK_NAME, SYNC_CHANNEL_NAME, SW_TRUSTED_POLICY_NAME, MAX_DOMAINS_PER_GOAL, MAX_REST_ACTIVITIES, DESIGN_CRAFT_KEYS, TEXT_SCALES, NOTE_MAX_CHARS, NOTE_WAL_MAX_BYTES,
    parseIsoDate, localDateKey, dateKeyOffset, clampInt, formatBackupFreshness, formatSignedClock,
    createDefaultState, sanitizeState, sanitizeDay, sanitizeGoals, sanitizeNotes, sanitizeWeekdayFloors, sanitizeFrictionRules, getFrictionRules, getHighFrictionMin, sanitizeRestActivities, getRestActivities, getVoiceCopy, sanitizeTimerEndBehavior, sanitizeRailState, sanitizeRailModules, getRailModules, hasAnyRailModule, isRailExpanded, sanitizeDesignCraft, getDesignCraft, sanitizeTextScale,
    getFloorForDate, buildLedgerDays, computeInsights,
    extractMeta, formatCsvCell, buildCsvExport, hasEkagraBackupSignature, applyThemeSurface, applyDesignCraft, setWorkspaceView, runViewTransition, storage,
    logFocusBlock, adjustFloor, stepWeekdayFloor, resetWeekdayFloors, checkMidnightRollover, viewUi, setRovingFocus,
    timer, dispatchTimer, evaluateFocusFinish, handleFocusDoneClick, handleSessionDeleteClick, isTimerRunning, isTimerOvertime, getTargetMinutes, pauseTimer, setDurations, stepFocus, stepRest, getFocusStep, getRestCueText, syncActiveFocusContext, selectRestActivity, shuffleRestActivity, setRestActivityDone, syncRestSelectionBounds, setSelectedGoalKind, getRestRatingDayKey, selectDomain, activateGoal, formatBaselineDaySummary, saveDomainRename, resetTimer, finishCurrentPhase, takeStandaloneRest, tickTimer, setTimerEndBehavior, returnToFocusView, restoreLiveTimer, restoreLiveTimerIfUnowned, readLiveTimer, launchRecoverySprint, setSessionRating, addDomainToSelectedGoal, insertScratchStamp, renderDomainAndIntent, renderSessionLog, renderNotesDrawer, renderVoiceCopy, renderHeaderControls, renderClockTick, renderInsightsView, renderRestView, renderAll, formatHeatDaySummary, readLaunchParams, applyLaunchParams, getSwScriptUrl, initPwa, setAppVoice, applyFrictionPreset, deleteFrictionRule, ensureWritable, closeModal, openSettingsModal, setRestRatingPrompt, setDesignCraft, setTextScale, stepTextScale, mutateRestActivities, deleteRestActivity, resetRestActivitiesToDefault, renderStageChrome, renderDurations, renderFloorAndStats, renderGuardrails, applyBackupJsonText, recordBackupTimestamp, setRailState, toggleRailExpanded, setRailModule, setPosture, setFocusMode, gm, settingsUi, renderSettingsModal, renderGoalManager, renderManualLogModal, toggleDomainPosture, toggleSettingsAccordion,
    getState: () => state,
    setState: (s) => { state = s; },
    setActiveDateKey: (k) => { activeDateKey = k; }
  };
})();`;

const lsStore = new Map();
const makeEl = (id = '') => ({
  id, hidden: false, value: '', textContent: '', checked: false, disabled: false,
  dataset: {}, style: {}, childElementCount: 0, scrollLeft: 0, scrollWidth: 0,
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
  setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
  addEventListener() {}, removeEventListener() {},
  append() {}, replaceChildren() {}, focus() {}, blur() {}, click() {}, remove() {},
  querySelector() { return null; }, querySelectorAll() { return []; }
});

const MODAL_MOCK_IDS = new Set(['notes-drawer', 'goal-manager-modal', 'manual-log-modal', 'paste-backup-modal', 'recovery-modal', 'settings-modal']);
const domMap = new Map();
const getMockEl = (id) => {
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
    getElementById: getMockEl,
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

test("1. Version lock: APP_VERSION='a40', SCHEMA_VERSION=1", () => {
  assert.equal(EP.APP_VERSION, 'a40');
  assert.equal(EP.SCHEMA_VERSION, 1);
});

// Normalize VM-realm plain objects into host realm so assert/strict deepEqual passes.
const deepEq = (actual, expected) => assert.deepEqual(structuredClone(actual), expected);

test('2. sanitizeWeekdayFloors & getFloorForDate resolution', () => {
  const clean = EP.sanitizeWeekdayFloors({ '0': 2, '6': 5.6, '1': 0, '9': 4, '3': 'bad' });
  deepEq(clean, { '0': 2, '6': 6 });
  const s = EP.sanitizeState({ dailyFloor: 4, weekdayFloors: { '0': 2, '6': 6 } });
  // 2026-12-19 is Saturday (6), 2026-12-20 is Sunday (0), 2026-12-21 is Monday (1)
  assert.equal(EP.getFloorForDate(s, '2026-12-19'), 6);
  assert.equal(EP.getFloorForDate(s, '2026-12-20'), 2);
  assert.equal(EP.getFloorForDate(s, '2026-12-21'), 4);
  deepEq(EP.extractMeta(s).weekdayFloors, { '0': 2, '6': 6 });
});

test('3. logFocusBlock logs selected active domain & respects weekday floor', () => {
  const s = EP.createDefaultState();
  s.weekdayFloors = { '6': 6 };
  s.activeDomainId = s.goals[0].domains[2].id;
  s.posture = 'standing';
  EP.setState(s);
  EP.setActiveDateKey('2026-12-19');

  EP.logFocusBlock('2026-12-19', 30, false, { rating: 5, isManual: true, intent: 'Mock passage', ts: Date.parse('2026-12-19T10:00:00Z') });
  const day = EP.getState().days['2026-12-19'];
  assert.equal(day.blocks, 1);
  assert.equal(day.focusMinutes, 30);
  assert.equal(day.standingBlocks, 1);
  assert.equal(day.floor, 6);
  assert.equal(day.sessions[0].domainId, s.goals[0].domains[2].id);
  assert.equal(day.sessions[0].rating, 5);
  assert.equal(day.sessions[0].isManual, true);
});

test('4. computeInsights empty state has zero NaN and calm building defaults', () => {
  const s = EP.createDefaultState();
  const ins = EP.computeInsights(s, '30d', '2026-12-19', 90);
  assert.equal(ins.totalMinutes, 0);
  assert.equal(ins.usualBand.ready, false);
  assert.equal(ins.usualBand.sampleDays, 0);
  assert.equal(ins.focusQuality.ratedCount, 0);
  assert.equal(ins.focusQuality.avgRating, null);
  assert.equal(ins.weeklyRecap.thisWeek.floorsMet, 0);
  assert.equal(ins.last14Days.length, 14);
  assert.ok(ins.synthesis.text.length > 0);
  // Engaged day with 0 blocks (guardrails checked only) still yields non-empty synthesis
  s.days['2026-12-19'] = EP.sanitizeDay({ friction: { bed_out: true }, blocks: 0, focusMinutes: 0 }, 4);
  const insEngaged = EP.computeInsights(s, '30d', '2026-12-19', 90);
  assert.equal(insEngaged.engagedDays, 1);
  assert.ok(insEngaged.synthesis.text.includes('Workspace cues active'));
  s.voice = 'direct';
  const insDirect = EP.computeInsights(s, '30d', '2026-12-19', 90);
  assert.ok(insDirect.synthesis.text.includes('Guardrails active'));
});

test('5. computeInsights Weekly Recap, 14d Usual Band (p25-p75), and Focus Quality', () => {
  const s = EP.createDefaultState();
  const g = s.goals[0];
  const d0 = g.domains[0];
  const sample = [
    ['2026-12-06', 60, 2, 4, true, 3, 'seated', 9],
    ['2026-12-08', 80, 3, 4, false, 2, 'seated', 15],
    ['2026-12-10', 100, 4, 4, true, 4, 'standing', 9],
    ['2026-12-12', 120, 4, 4, true, 5, 'standing', 9],
    ['2026-12-14', 90, 3, 4, true, 4, 'seated', 11],
    ['2026-12-15', 110, 4, 4, true, 5, 'standing', 9],
    ['2026-12-16', 120, 4, 4, true, 4, 'standing', 9],
    ['2026-12-18', 140, 5, 4, true, 5, 'standing', 9],
    ['2026-12-19', 150, 5, 4, true, 5, 'seated', 11]
  ];
  for (const [k, mins, blocks, floor, napFree, rating, posture, hr] of sample) {
    s.days[k] = EP.sanitizeDay({
      blocks, focusMinutes: mins, standingBlocks: posture === 'standing' ? blocks : 0,
      floor, napFree, review: `Review ${k}`,
      sessions: [{
        ts: new Date(`${k}T${String(hr).padStart(2, '0')}:15:00`).getTime(),
        time: `${String(hr).padStart(2, '0')}:15`,
        goalId: g.id, goalName: g.name, domainId: d0.id, domainName: d0.name,
        intent: 'Drill', minutes: mins, posture, isRecovery: false, isManual: false, rating
      }]
    }, 4);
  }
  const ins = EP.computeInsights(s, '30d', '2026-12-19', 90);
  assert.equal(ins.weeklyRecap.thisWeek.minutes, 610);
  assert.equal(ins.weeklyRecap.prevWeek.minutes, 360);
  assert.equal(ins.weeklyRecap.deltaMinutes, 250);
  assert.equal(ins.weeklyRecap.thisWeek.floorsMet, 4);
  assert.equal(ins.weeklyRecap.prevWeek.floorsMet, 2);
  assert.equal(ins.weeklyRecap.deltaFloors, 2);
  assert.equal(ins.usualBand.ready, true);
  assert.equal(ins.usualBand.sampleDays, 9);
  assert.equal(ins.usualBand.p25, 90);
  assert.equal(ins.usualBand.p50, 110);
  assert.equal(ins.usualBand.p75, 120);
  assert.equal(ins.usualBand.status, 'above');
  assert.equal(ins.focusQuality.ratedCount, 9);
  // Raw averages with ratingCount >= 2: 10:00–12:00 (4.5, n=2) > 08:00–10:00 (4.3, n=6).
  assert.equal(ins.focusQuality.bestHour.span, '10:00–12:00');
  assert.equal(ins.focusQuality.byPosture.standing.count, 5);
  assert.equal(ins.focusQuality.byNap.napTaken.count, 1);
});

test('6. formatCsvCell neutralizes spreadsheet formula injection', () => {
  assert.equal(EP.formatCsvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
  assert.equal(EP.formatCsvCell('+cmd'), `"'+cmd"`);
  assert.equal(EP.formatCsvCell('-10'), `"'-10"`);
  assert.equal(EP.formatCsvCell('@alert'), `"'@alert"`);
  assert.equal(EP.formatCsvCell('say "hi"'), '"say ""hi"""');
});

test('7. stepWeekdayFloor & resetWeekdayFloors update overrides and today cleanly', () => {
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const todayDow = String(now.getDay());
  const otherDow = String((now.getDay() + 1) % 7);
  const s = EP.createDefaultState();
  EP.setState(s);
  EP.setActiveDateKey(todayKey);
  EP.stepWeekdayFloor(todayDow, 2);
  assert.equal(EP.getState().weekdayFloors[todayDow], 6);
  assert.equal(EP.getState().days[todayKey].floor, 6);
  EP.stepWeekdayFloor(todayDow, -2);
  assert.equal(EP.getState().weekdayFloors[todayDow], undefined);
  EP.stepWeekdayFloor(otherDow, -2);
  assert.equal(EP.getState().weekdayFloors[otherDow], 2);
  EP.resetWeekdayFloors();
  deepEq(EP.getState().weekdayFloors, {});
  assert.equal(EP.getState().days[todayKey].floor, 4);
});

test('8. Minimal backup payload hydrates losslessly & adjustFloor prunes matching weekday overrides', () => {
  const minimalPayload = {
    version: 16, seq: 12, updatedAt: 1734500000000,
    activeGoalId: 'goal_xat', activeDomainId: 'dom_xat_qa',
    dailyFloor: 4, focusMin: 30, restMin: 5, autoRest: true,
    posture: 'seated', intentText: 'Set 2', theme: 'dark', grayscale: false, chime: true, lastRestIdx: 2,
    days: {
      '2026-12-18': {
        blocks: 2, focusMinutes: 60, standingBlocks: 1, floor: 4, napFree: true, recoveryWins: 1,
        friction: { bed_out: true },
        sessions: [{
          ts: 1734500000000, time: '09:30', goalId: 'goal_xat', goalName: 'XAT 2027',
          domainId: 'dom_xat_qa', domainName: 'Quant & DI', intent: 'PYQ',
          minutes: 30, posture: 'standing', isRecovery: false
        }]
      }
    },
    notes: { scratch: { key: 'scratch', body: 'Formula check', updatedAt: 1734500000000 } }
  };
  const s = EP.sanitizeState(minimalPayload);
  assert.equal(s.version, 1);
  deepEq(s.weekdayFloors, {});
  assert.equal(s.days['2026-12-18'].review, '');
  assert.equal(s.days['2026-12-18'].sessions[0].isManual, false);
  assert.equal(s.days['2026-12-18'].sessions[0].rating, null);
  assert.equal(s.notes.scratch.body, 'Formula check');

  const otherDow = String((new Date().getDay() + 1) % 7);
  s.weekdayFloors = { [otherDow]: 5 }; // non-today weekday = 5
  EP.setState(s);
  EP.adjustFloor(1); // default becomes 5 -> redundant override pruned
  assert.equal(EP.getState().dailyFloor, 5);
  deepEq(EP.getState().weekdayFloors, {});
});

test('9. Insights: single-target drift, New vs Stale, weekdayProfile, domain quality, synthesis', () => {
  const s = EP.createDefaultState();
  const parked = s.goals[2];
  const pDom = parked.domains[0];
  s.days['2026-12-19'] = EP.sanitizeDay({
    blocks: 1, focusMinutes: 15, standingBlocks: 1, floor: 4, napFree: true,
    review: 'Quick IFoS skim',
    sessions: [{
      ts: new Date('2026-12-19T14:30:00').getTime(), time: '14:30',
      goalId: parked.id, goalName: parked.name, domainId: pDom.id, domainName: pDom.name,
      intent: 'GS skim', minutes: 15, posture: 'standing', isRecovery: false, isManual: false, rating: 4
    }]
  }, 4);
  const ins = EP.computeInsights(s, '30d', '2026-12-19', 90);
  assert.equal(ins.avgBlockMin, 15);
  assert.equal(ins.sourceMix.timer.count, 1);
  assert.equal(ins.synthesis.tone, 'terra');
  assert.ok(ins.synthesis.text.includes('parked targets'));
  assert.equal(ins.staleness.every((d) => d.isUnstarted && !d.isStale), true);
  assert.equal(ins.recentReviews.length, 1);
  assert.equal(ins.recentReviews[0].review, 'Quick IFoS skim');
  assert.equal(ins.focusQuality.byDomain.length, 1);
  assert.equal(ins.focusQuality.byDomain[0].avgRating, 4);
  assert.equal(ins.weekdayProfile.length, 7);
  const sat = ins.weekdayProfile.find((w) => w.key === '6');
  assert.equal(sat.avgMinutes, 15);
});

test('10. Validators: parseIsoDate, clampInt, sanitizeWeekdayFloors booleans', () => {
  assert.equal(EP.parseIsoDate('2027-02-31'), null);
  assert.equal(EP.parseIsoDate('2027-13-01'), null);
  assert.equal(EP.parseIsoDate('2026-12-19').getFullYear(), 2026);
  assert.equal(EP.parseIsoDate('0050-01-01').getFullYear(), 50);
  assert.equal(EP.clampInt('', 1, 180, 25), 25);
  assert.equal(EP.clampInt('   ', 1, 180, 25), 25);
  assert.equal(EP.clampInt(null, 1, 180, 25), 25);
  assert.equal(EP.clampInt(undefined, 1, 180, 25), 25);
  assert.equal(EP.clampInt(true, 1, 180, 25), 25);
  assert.equal(EP.clampInt(false, 1, 180, 25), 25);
  assert.equal(EP.clampInt('30', 1, 180, 25), 30);
  deepEq(EP.sanitizeWeekdayFloors({ '0': true, '1': false, '2': '', '3': '5', '4': 6 }), { '3': 5, '4': 6 });
});

test('11. Schema integrity: global domain IDs, safe IDs, day sessions, notes filtering', () => {
  const res = EP.sanitizeGoals([
    { id: 'goal.bad', name: 'G1', status: 'active', domains: [{ id: 'dup_id', name: 'D1' }, { id: 'bad:id', name: 'D2' }] },
    { id: 'goal_2', name: 'G2', status: 'parked', domains: [{ id: 'dup_id', name: 'D3' }] }
  ]);
  const allDomIds = res.goals.flatMap((g) => g.domains.map((d) => d.id));
  assert.equal(new Set(allDomIds).size, allDomIds.length);
  assert.ok(allDomIds.every((id) => /^[a-zA-Z0-9_-]{1,48}$/.test(id)));
  assert.ok(res.goals.every((g) => /^[a-zA-Z0-9_-]{1,48}$/.test(g.id)));

  const manySess = [null, 'bad', ...Array.from({ length: 65 }, (_, i) => ({
    ts: i + 1, time: '09:00', goalId: 'g1', domainId: 'd1', minutes: 10
  }))];
  const day = EP.sanitizeDay({ sessions: manySess, blocks: 65, focusMinutes: 650 }, 4);
  assert.equal(day.sessions.length, 65);
  assert.equal(day.blocks, 65);

  const rawNotes = { bad_key: { key: 'bad_key', body: 'skip' } };
  for (let i = 0; i < 125; i += 1) {
    rawNotes[`domain:d${i}`] = { key: `domain:d${i}`, body: `note ${i}`, updatedAt: i + 1 };
  }
  assert.equal(Object.keys(EP.sanitizeNotes(rawNotes)).length, 125);
});

test('12. Backup signature, timer phase reset, and live timer guards', () => {
  assert.equal(EP.hasEkagraBackupSignature({}), false);
  assert.equal(EP.hasEkagraBackupSignature({ foo: 1 }), false);
  assert.equal(EP.hasEkagraBackupSignature([]), false);
  assert.equal(EP.hasEkagraBackupSignature(null), false);
  assert.equal(EP.hasEkagraBackupSignature({ version: 1 }), true);
  assert.equal(EP.hasEkagraBackupSignature({ version: 16 }), true);
  assert.equal(EP.hasEkagraBackupSignature({ goals: [] }), true);
  assert.equal(EP.hasEkagraBackupSignature({ days: {} }), true);
  assert.equal(EP.hasEkagraBackupSignature({ notes: {} }), true);

  lsStore.set('ekagrapatta.v1.live', JSON.stringify({
    v: 1, phase: 'focus', endsAt: Date.now() + 60000, totalSec: 0,
    activeBlockMinutes: 25, isRecoverySprint: false, startedDateKey: '2026-12-19'
  }));
  assert.equal(EP.readLiveTimer(), null);

  lsStore.set('ekagrapatta.v1.live', JSON.stringify({
    v: 1, phase: 'rest', endsAt: Date.now() + 60000, totalSec: 300,
    activeBlockMinutes: 25, isRecoverySprint: false, startedDateKey: '2026-12-19'
  }));
  EP.timer.status = 'running';
  EP.timer.phase = 'focus';
  assert.equal(EP.restoreLiveTimer(), false);
  assert.equal(EP.timer.phase, 'focus');

  EP.timer.status = 'idle';
  EP.timer.phase = 'rest';
  EP.timer.restDone = true;
  EP.resetTimer({ resetPhase: true });
  assert.equal(EP.timer.phase, 'focus');
  assert.equal(EP.timer.status, 'idle');
  assert.equal(EP.timer.restDone, false);
  assert.equal(EP.timer.startedDateKey, null);
});

test('13. Midnight rollover clears chart pins & roving focus helper', () => {
  EP.viewUi.selectedHeatKey = '2026-12-18';
  EP.viewUi.pinnedBaseKey = '2026-12-18';
  EP.viewUi.pinnedRhythmKey = '4';
  EP.setActiveDateKey('2020-01-01');
  EP.checkMidnightRollover();
  assert.equal(EP.viewUi.selectedHeatKey, null);
  assert.equal(EP.viewUi.pinnedBaseKey, null);
  assert.equal(EP.viewUi.pinnedRhythmKey, null);

  const tabs = [makeEl('a'), makeEl('b'), makeEl('c')];
  const attrs = tabs.map((t) => {
    const map = {};
    t.setAttribute = (k, v) => { map[k] = v; };
    t.focus = () => { map._focused = true; };
    return map;
  });
  EP.setRovingFocus(tabs, 99, true);
  assert.equal(attrs[0].tabindex, '-1');
  assert.equal(attrs[1].tabindex, '-1');
  assert.equal(attrs[2].tabindex, '0');
  assert.equal(attrs[2]._focused, true);
});

test('14. Legacy afv22 JSON backup imports losslessly into Ekagra Patta schema v1', () => {
  const legacyBackup = {
    version: 16,
    seq: 42,
    updatedAt: 1734600000000,
    activeGoalId: 'goal_xat',
    activeDomainId: 'dom_xat_valr',
    dailyFloor: 4,
    weekdayFloors: { '0': 2, '6': 5 },
    focusMin: 25,
    restMin: 5,
    autoRest: true,
    posture: 'standing',
    intentText: 'RC passage set',
    theme: 'dark',
    grayscale: true,
    chime: false,
    lastRestIdx: 3,
    goals: [
      {
        id: 'goal_xat', kind: 'goal', name: 'XAT 2027', targetDate: '2027-01-03', tentative: '85–90% Focus', status: 'active',
        domains: [
          { id: 'dom_xat_dm', name: 'Decision Making', defaultPosture: 'seated', archived: false },
          { id: 'dom_xat_valr', name: 'VALR', defaultPosture: 'standing', archived: false }
        ]
      }
    ],
    days: {
      '2026-12-19': {
        blocks: 2, focusMinutes: 50, standingBlocks: 1, floor: 5, napFree: true, recoveryWins: 1,
        review: 'Steady morning rhythm.',
        friction: { bed_out: true, phone_away: true },
        sessions: [{
          ts: 1734600000000, time: '10:15', goalId: 'goal_xat', goalName: 'XAT 2027',
          domainId: 'dom_xat_valr', domainName: 'VALR', intent: 'RC passage set',
          minutes: 25, posture: 'standing', isRecovery: false, isManual: true, rating: 5
        }]
      }
    },
    notes: {
      scratch: { key: 'scratch', body: 'Check RC inference rules', updatedAt: 1734600000000 },
      'domain:dom_xat_valr': { key: 'domain:dom_xat_valr', domainId: 'dom_xat_valr', goalId: 'goal_xat', body: 'Tone traps', updatedAt: 1734600000000 }
    }
  };
  assert.equal(EP.hasEkagraBackupSignature(legacyBackup), true);
  const imported = EP.sanitizeState(legacyBackup);
  assert.equal(imported.version, 1);
  assert.equal(imported.activeDomainId, 'dom_xat_valr');
  deepEq(imported.weekdayFloors, { '0': 2, '6': 5 });
  assert.equal(imported.days['2026-12-19'].review, 'Steady morning rhythm.');
  assert.equal(imported.days['2026-12-19'].sessions[0].rating, 5);
  assert.equal(imported.days['2026-12-19'].sessions[0].isManual, true);
  assert.equal(imported.notes.scratch.body, 'Check RC inference rules');
  assert.equal(imported.notes['domain:dom_xat_valr'].body, 'Tone traps');
});

test('15. PWA shortcut launch params parse, clean URL, and apply post-hydration safely', () => {
  let replacedUrl = null;
  ctx.history.replaceState = (_s, _t, u) => { replacedUrl = u; };
  assert.equal(EP.readLaunchParams(''), null);
  assert.equal(EP.readLaunchParams('?foo=bar'), null);
  assert.equal(replacedUrl, null);
  deepEq(EP.readLaunchParams('?view=insights'), { view: 'insights', action: null });
  assert.equal(replacedUrl, '/');
  assert.equal(EP.applyLaunchParams({ view: 'insights', action: null }), true);
  assert.equal(EP.viewUi.activeView, 'insights');
  assert.equal(EP.applyLaunchParams('?view=focus'), true);
  assert.equal(EP.viewUi.activeView, 'focus');
  getMockEl('notes-drawer').hidden = true;
  assert.equal(EP.applyLaunchParams({ view: null, action: 'notes' }), true);
  assert.equal(getMockEl('notes-drawer').hidden, false);
  EP.closeModal('notes-drawer', { skipFlush: true });
});

test('16. initPwa lifecycle & Trusted Types SW policy: no-op without manifest, TrustedScriptURL, install prompt, persist, waiting/activated/redundant updates', async () => {
  const winListeners = new Map();
  const swListeners = new Map();
  const btnHandlers = new Map();
  const createdPolicies = [];
  let registeredUrl = null;
  let persistedCalls = 0;
  let persistCalls = 0;
  let reloadCalls = 0;
  let skipWaitingSent = false;
  let swUpdateCalls = 0;

  ctx.addEventListener = (type, fn) => winListeners.set(type, fn);
  ctx.location.reload = () => { reloadCalls += 1; };
  const installBtn = getMockEl('btn-install-pwa');
  const updateBtn = getMockEl('btn-pwa-update');
  installBtn.hidden = true;
  updateBtn.hidden = true;
  installBtn.addEventListener = (t, fn) => btnHandlers.set(`install:${t}`, fn);
  updateBtn.addEventListener = (t, fn) => btnHandlers.set(`update:${t}`, fn);

  // 1) Without <link rel="manifest">, initPwa is a complete no-op
  ctx.document.querySelector = () => null;
  EP.initPwa();
  assert.equal(winListeners.size, 0);

  // 2) Trusted Types policy strictly allowlists './sw.js' and creates a single named policy
  ctx.trustedTypes = {
    createPolicy(name, rules) {
      createdPolicies.push(name);
      return { createScriptURL: (input) => ({ __trustedScriptURL: rules.createScriptURL(input) }) };
    }
  };
  assert.throws(() => EP.getSwScriptUrl('https://evil.example/sw.js'), /Untrusted/);

  // 3) With manifest + waiting SW + storage.persisted()/persist()
  const workerListeners = [];
  const waitingWorker = {
    state: 'installed',
    postMessage(msg) { if (msg?.type === 'SKIP_WAITING') skipWaitingSent = true; },
    addEventListener(t, fn) { if (t === 'statechange') workerListeners.push(fn); }
  };
  ctx.document.querySelector = (sel) => (sel === 'link[rel="manifest"]' ? {} : null);
  ctx.navigator.storage = {
    persisted: () => { persistedCalls += 1; return Promise.resolve(false); },
    persist: () => { persistCalls += 1; return Promise.resolve(true); }
  };
  ctx.navigator.serviceWorker = {
    controller: {},
    addEventListener: (t, fn) => swListeners.set(t, fn),
    register: (url) => {
      registeredUrl = url;
      return Promise.resolve({ waiting: waitingWorker, addEventListener() {}, update: () => { swUpdateCalls += 1; return Promise.resolve(); } });
    }
  };

  ctx.navigator.onLine = false;
  EP.initPwa();
  await Promise.resolve();

  // Returning online after offline boot immediately triggers swReg.update() while visible
  ctx.navigator.onLine = true;
  ctx.document.hidden = false;
  winListeners.get('online')();
  assert.equal(swUpdateCalls, 1);
  // Rapid duplicate online event within cooldown is throttled
  winListeners.get('online')();
  assert.equal(swUpdateCalls, 1);

  // SW registered using TrustedScriptURL from ekagrapatta-sw policy
  deepEq(createdPolicies, [EP.SW_TRUSTED_POLICY_NAME]);
  deepEq(registeredUrl, { __trustedScriptURL: './sw.js' });

  // Waiting worker surfaces Update Ready
  assert.equal(updateBtn.hidden, false);
  assert.equal(updateBtn.disabled, false);

  // beforeinstallprompt reveals Install App; appinstalled hides it & triggers storage.requestPersistence(true)
  let prevented = false;
  winListeners.get('beforeinstallprompt')({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(installBtn.hidden, false);
  winListeners.get('appinstalled')();
  await new Promise((r) => setImmediate(r));
  assert.equal(installBtn.hidden, true);
  assert.equal(persistedCalls, 1);
  assert.equal(persistCalls, 1);
  assert.equal(EP.storage.isPersisted(), true);

  // Repeated requestPersistence() fast-paths without re-prompting once granted
  assert.equal(await EP.storage.requestPersistence(), true);
  assert.equal(persistCalls, 1);

  // Clicking Update Ready sends SKIP_WAITING & controllerchange triggers reload
  btnHandlers.get('update:click')();
  assert.equal(skipWaitingSent, true);
  assert.equal(updateBtn.disabled, true);
  swListeners.get('controllerchange')();
  assert.equal(reloadCalls, 1);

  // Multi-tab case: worker already activated by another tab reloads directly without SKIP_WAITING
  skipWaitingSent = false;
  waitingWorker.state = 'activated';
  btnHandlers.get('update:click')();
  assert.equal(skipWaitingSent, false);
  assert.equal(reloadCalls, 2);

  // Redundant worker resets & hides Update Ready cleanly
  waitingWorker.state = 'redundant';
  workerListeners.forEach((fn) => fn());
  assert.equal(updateBtn.hidden, true);
  assert.equal(updateBtn.disabled, false);
  delete ctx.trustedTypes;
});

test('17. Pre-paint grayscale theme hint & Web Locks cross-tab storage guard', async () => {
  // Grayscale hint encoded in existing THEME_HINT_KEY
  EP.applyThemeSurface('dark', true);
  assert.equal(lsStore.get('ekagrapatta.v1.theme'), 'dark:gray');
  assert.equal(ctx.document.documentElement.classList.contains('grayscale-mode'), true);
  EP.applyThemeSurface('light', false);
  assert.equal(lsStore.get('ekagrapatta.v1.theme'), 'light');
  assert.equal(ctx.document.documentElement.classList.contains('grayscale-mode'), false);

  // Web Locks wraps hydrate() with a single non-reentrant exclusive lock and falls back cleanly on pre-lock rejection
  const lockCalls = [];
  ctx.navigator.locks = {
    request: async (name, cb) => {
      lockCalls.push(name);
      return cb();
    }
  };
  await EP.storage.hydrate();
  assert.equal(lockCalls.length, 1);
  assert.equal(lockCalls[0], EP.STORAGE_LOCK_NAME);
  assert.equal(EP.storage.getMode(), 'fallback');

  // Pre-lock SecurityError falls back without crashing
  let preLockRejected = false;
  ctx.navigator.locks = {
    request: async () => {
      preLockRejected = true;
      throw new Error('SecurityError');
    }
  };
  await EP.storage.hydrate();
  assert.equal(preLockRejected, true);
  assert.equal(EP.storage.getMode(), 'fallback');
  delete ctx.navigator.locks;
});

test('18. Tab hover title stays clean ("Ekagra Patta") without version suffix', () => {
  EP.resetTimer({ resetPhase: true });
  EP.renderClockTick();
  assert.equal(ctx.document.title, 'Ekagra Patta');

  EP.timer.status = 'running';
  EP.timer.targetSec = 1500;
  EP.timer.accumulatedMs = 1000;
  EP.timer.segmentStartedAt = 0;
  EP.renderClockTick();
  assert.equal(ctx.document.title, '24:59 · Focus — Ekagra Patta');
  EP.resetTimer({ resetPhase: true });
});

test('19. Calm/Direct voice toggle, customizable daily checklist, presets & Guide modal', () => {
  const s = EP.createDefaultState();
  assert.equal(s.voice, 'calm');
  assert.equal(s.frictionRules, null);
  assert.equal(s.goals[0].id, 'goal_primary');
  assert.equal(EP.getFrictionRules(s).length, 7);
  assert.equal(EP.getHighFrictionMin(s), 5);
  assert.equal(EP.getVoiceCopy('calm').railRecoveryFull, 'Re-center');
  assert.equal(EP.getVoiceCopy('direct').railRecoveryFull, 'Urge / Slip');

  // Cold-boot hydration into Direct mode updates initial timer.statusMsg automatically via renderAll()
  EP.timer.statusMsg = EP.getVoiceCopy('calm').timerInit;
  EP.setState({ ...s, voice: 'direct' });
  EP.renderAll();
  assert.equal(EP.timer.statusMsg, EP.getVoiceCopy('direct').timerInit);

  EP.setState(s);
  EP.setAppVoice('direct');
  assert.equal(EP.getState().voice, 'direct');
  assert.equal(EP.getFrictionRules(EP.getState())[0].text.includes('Bed out of play'), true);
  assert.equal(EP.extractMeta(EP.getState()).voice, 'direct');

  // Custom editable checklist rules sanitize, scale high-friction threshold, and round-trip in sanitizeState + sanitizeDay
  const custom = EP.sanitizeFrictionRules([
    { id: 'cue_desk', text: 'Clear desk surface' },
    { id: 'cue_water', text: 'Fill water bottle' },
    { id: 'cue_phone', text: 'Phone in another room' },
    { id: 'cue_phone', text: 'Duplicate ID gets unique ID' },
    { id: 'empty_ignored', text: '   ' }
  ]);
  assert.equal(custom.length, 4);
  assert.equal(new Set(custom.map((r) => r.id)).size, 4);

  const hydrated = EP.sanitizeState({ voice: 'direct', frictionRules: custom, days: { '2026-12-19': { friction: { cue_desk: true, cue_water: true, cue_phone: true } } } });
  assert.equal(hydrated.voice, 'direct');
  assert.equal(hydrated.frictionRules.length, 4);
  assert.equal(EP.getHighFrictionMin(hydrated), 3); // ceil(4 * 0.7) = 3
  assert.equal(hydrated.days['2026-12-19'].friction.cue_desk, true);

  // Direct & Calm insCorrCuesEmpty include min/total ratio
  assert.ok(EP.getVoiceCopy('direct').insCorrCuesEmpty(5, 7).includes('5/7'));
  assert.ok(EP.getVoiceCopy('calm').insCorrCuesEmpty(5, 7).includes('5/7'));
  assert.equal(EP.getVoiceCopy('direct').drowsyStep3Parts[1], 'Standing');

  // Importing a legacy backup without `voice` preserves current active state.voice
  EP.setState({ ...hydrated, voice: 'direct' });
  ctx.confirm = () => true;
  const legacyNoVoice = JSON.stringify({ version: 1, seq: 5, goals: EP.createDefaultState().goals, days: {}, notes: {} });
  assert.equal(EP.applyBackupJsonText(legacyNoVoice), true);
  assert.equal(EP.getState().voice, 'direct');

  // Heatmap day summary respects voice-aware nap label (Nap Taken in Direct, Nap Logged in Calm)
  const napDaySnap = { key: '2026-12-19', blocks: 1, floor: 4, minutes: 25, floorMet: false, napFree: false, recoveryWins: 0, avgRating: null };
  EP.setState({ ...hydrated, voice: 'direct' });
  assert.ok(EP.formatHeatDaySummary(napDaySnap).includes('Nap Taken'));
  EP.setState({ ...hydrated, voice: 'calm' });
  assert.ok(EP.formatHeatDaySummary(napDaySnap).includes('Nap Logged'));

  // Presets link to active voice default when matching, store custom when opposite, and prune today's orphan cue_* keys
  const nowDt = new Date();
  const todayIso = `${nowDt.getFullYear()}-${String(nowDt.getMonth() + 1).padStart(2, '0')}-${String(nowDt.getDate()).padStart(2, '0')}`;
  EP.setActiveDateKey(todayIso);
  const withTodayOrphan = EP.sanitizeState({
    voice: 'direct',
    frictionRules: custom,
    days: {
      '2026-12-19': { friction: { cue_desk: true } },
      [todayIso]: { friction: { cue_desk: true, bed_out: true } }
    }
  });
  EP.setState(withTodayOrphan);
  EP.applyFrictionPreset('calm'); // opposite voice -> stored as custom 7-item list; today's cue_desk pruned, past day preserved
  assert.equal(EP.getState().frictionRules.length, 7);
  assert.equal(EP.getState().days[todayIso].friction.cue_desk, undefined);
  assert.equal(EP.getState().days[todayIso].friction.bed_out, true);
  assert.equal(EP.getState().days['2026-12-19'].friction.cue_desk, true);
  EP.applyFrictionPreset('direct'); // same as active voice -> links cleanly to voice default (null)
  assert.equal(EP.getState().frictionRules, null);

  // deleteFrictionRule prunes today's deleted cue ID and enforces minimum 1-item floor
  EP.setState(EP.sanitizeState({
    voice: 'calm',
    frictionRules: [{ id: 'cue_a', text: 'A' }, { id: 'cue_b', text: 'B' }],
    days: { [todayIso]: { friction: { cue_a: true, cue_b: true } } }
  }));
  assert.equal(EP.deleteFrictionRule('cue_a'), true);
  assert.equal(EP.getState().frictionRules.length, 1);
  assert.equal(EP.getState().days[todayIso].friction.cue_a, undefined);
  assert.equal(EP.getState().days[todayIso].friction.cue_b, true);
  assert.equal(EP.deleteFrictionRule('cue_b'), false); // 1-item floor guard
  assert.equal(EP.ensureWritable(), true);

  // Read-only guard rejects writes cleanly without mutating state
  EP.setState(EP.sanitizeState({
    voice: 'calm',
    frictionRules: [{ id: 'cue_a', text: 'A' }, { id: 'cue_b', text: 'B' }]
  }));
  const origGetMode = EP.storage.getMode;
  EP.storage.getMode = () => 'readonly';
  try {
    assert.equal(EP.ensureWritable(), false);
    EP.setAppVoice('direct');
    assert.equal(EP.getState().voice, 'calm');
    assert.equal(EP.deleteFrictionRule('cue_a'), false);
    assert.equal(EP.getState().frictionRules.length, 2);
    assert.equal(EP.applyFrictionPreset('direct'), false);
  } finally {
    EP.storage.getMode = origGetMode;
  }

  EP.openSettingsModal('guide');
  assert.equal(getMockEl('settings-modal').hidden, false);
  assert.equal(getMockEl('settings-panel-guide').hidden, false);
  assert.equal(getMockEl('settings-panel-prefs').hidden, true);
  EP.closeModal('settings-modal');
});

test('20. BroadcastChannel multi-tab commit & concurrent-timer protection preserve LIVE_KEY', () => {
  const channels = [];
  ctx.BroadcastChannel = function MockBroadcastChannel(name) {
    this.name = name;
    this.onmessage = null;
    this.posted = [];
    this.postMessage = (m) => { this.posted.push(m); };
    channels.push(this);
  };
  let remoteEvents = 0;
  let remoteTimerEvents = [];
  EP.storage.setRemoteSyncListener(() => { remoteEvents += 1; });
  EP.storage.setRemoteTimerListener((msg) => {
    remoteTimerEvents.push(msg);
    if (EP.isTimerRunning()) EP.pauseTimer({ keepLiveTimer: true, statusMsg: 'Paused by remote tab.' });
  });
  assert.equal(channels.length, 1);
  ctx.__testBroadcastChannel = channels[0];
  assert.equal(channels[0].name, EP.SYNC_CHANNEL_NAME);

  // Remote tab commit triggers listener; self-echo and unknown messages ignored
  channels[0].onmessage({ data: { type: 'committed', tabId: 'tab_other', kind: 'state', seq: 99 } });
  channels[0].onmessage({ data: { type: 'committed', tabId: EP.storage.getTabId(), kind: 'state', seq: 100 } });
  channels[0].onmessage({ data: { type: 'other', tabId: 'tab_other' } });
  assert.equal(remoteEvents, 1);

  // Starting timer broadcasts timer-started + writes tabId into LIVE_KEY; remote start pauses cleanly without wiping LIVE_KEY
  EP.resetTimer({ resetPhase: true });
  EP.dispatchTimer('START');
  assert.equal(EP.isTimerRunning(), true);
  assert.equal(channels[0].posted.some((m) => m.type === 'timer-started' && m.phase === 'focus'), true);
  assert.equal(EP.readLiveTimer().tabId, EP.storage.getTabId());
  channels[0].onmessage({ data: { type: 'timer-started', tabId: 'tab_other', phase: 'focus' } });
  assert.equal(remoteTimerEvents.length, 1);
  assert.equal(EP.isTimerRunning(), false);
  assert.notEqual(EP.readLiveTimer(), null);
  EP.resetTimer({ resetPhase: true });
  delete ctx.BroadcastChannel;
});

test('21. Quiet lastBackupAt backup-freshness persistence, formatting & readonly guard', () => {
  const def = EP.createDefaultState();
  assert.equal(def.lastBackupAt, 0);
  assert.equal(EP.formatBackupFreshness(0, '2026-12-20'), 'Last JSON backup: Not yet backed up');

  const todayTs = new Date(2026, 11, 20, 9, 30, 0).getTime();
  const yestTs = new Date(2026, 11, 19, 9, 30, 0).getTime();
  const oldTs = new Date(2026, 11, 8, 9, 30, 0).getTime();
  assert.equal(EP.formatBackupFreshness(todayTs, '2026-12-20'), 'Last JSON backup: Today');
  assert.equal(EP.formatBackupFreshness(yestTs, '2026-12-20'), 'Last JSON backup: Yesterday');
  assert.ok(EP.formatBackupFreshness(oldTs, '2026-12-20').startsWith('Last JSON backup: 12 days ago ('));

  const clean = EP.sanitizeState({ lastBackupAt: todayTs });
  assert.equal(clean.lastBackupAt, todayTs);
  assert.equal(EP.extractMeta(clean).lastBackupAt, todayTs);

  EP.setState(EP.createDefaultState());
  assert.equal(EP.recordBackupTimestamp(todayTs), true);
  assert.equal(EP.getState().lastBackupAt, todayTs);
  const origGetMode = EP.storage.getMode;
  EP.storage.getMode = () => 'readonly';
  try {
    assert.equal(EP.recordBackupTimestamp(oldTs), false);
    assert.equal(EP.getState().lastBackupAt, todayTs);
  } finally {
    EP.storage.getMode = origGetMode;
  }
});

test('22. launchQueue consumer, timer-ping non-hijack, goal/domain caps, readonly Notes/rating & deterministic ledger', async () => {
  // 1) launchQueue consumer routes same-origin targetURL params without reload
  let launchConsumer = null;
  ctx.launchQueue = { setConsumer: (fn) => { launchConsumer = fn; } };
  ctx.document.querySelector = (sel) => (sel === 'link[rel="manifest"]' ? {} : null);
  ctx.navigator.serviceWorker = {
    controller: {},
    addEventListener() {},
    register: () => Promise.resolve({ waiting: null, addEventListener() {}, update: () => Promise.resolve() })
  };
  EP.viewUi.activeView = 'focus';
  EP.initPwa();
  assert.equal(typeof launchConsumer, 'function');
  launchConsumer({ targetURL: 'https://ekagrapatta.web.app/?view=insights' });
  assert.equal(EP.viewUi.activeView, 'insights');
  launchConsumer({ targetURL: 'https://evil.example/?view=focus' });
  assert.equal(EP.viewUi.activeView, 'insights');
  EP.viewUi.activeView = 'focus';
  delete ctx.launchQueue;

  // 2) timer-ping / timer-alive prevents a second tab from hijacking an active timer
  let activeChannel = ctx.__testBroadcastChannel || null;
  let respondAlive = true;
  const origPost = activeChannel?.postMessage;
  if (activeChannel) {
    activeChannel.postMessage = (m) => {
      if (m?.type === 'timer-ping' && respondAlive) {
        activeChannel.onmessage?.({ data: { type: 'timer-alive', tabId: 'tab_owner', probeId: m.probeId } });
      }
    };
  } else {
    ctx.BroadcastChannel = function MockProbeChannel(name) {
      this.name = name;
      this.onmessage = null;
      this.postMessage = (m) => {
        if (m?.type === 'timer-ping' && respondAlive) {
          this.onmessage?.({ data: { type: 'timer-alive', tabId: 'tab_owner', probeId: m.probeId } });
        }
      };
      activeChannel = this;
    };
  }
  EP.storage.setTimerActiveProvider(() => EP.isTimerRunning());
  EP.resetTimer({ resetPhase: true });
  lsStore.set('ekagrapatta.v1.live', JSON.stringify({
    v: 1, tabId: 'tab_owner', phase: 'focus', endsAt: Date.now() + 300000, totalSec: 1500,
    activeBlockMinutes: 25, isRecoverySprint: false, startedDateKey: '2026-12-20'
  }));
  assert.equal(await EP.restoreLiveTimerIfUnowned(), false);
  assert.equal(EP.isTimerRunning(), false);

  // When owning tab is gone (timeout), restoreLiveTimerIfUnowned resumes cleanly
  respondAlive = false;
  const origSetTimeout = ctx.setTimeout;
  ctx.setTimeout = (fn) => { fn(); return 1; };
  try {
    assert.equal(await EP.restoreLiveTimerIfUnowned(), true);
    assert.equal(EP.isTimerRunning(), true);
  } finally {
    ctx.setTimeout = origSetTimeout;
    if (activeChannel && origPost) activeChannel.postMessage = origPost;
    EP.resetTimer({ resetPhase: true });
  }
  assert.ok(activeChannel);
  delete ctx.BroadcastChannel;

  // 3) Goal & Domain schema caps enforced in UI helpers
  const base = EP.createDefaultState();
  const g0 = base.goals[0];
  while (g0.domains.length < EP.MAX_DOMAINS_PER_GOAL) {
    g0.domains.push({ id: `dom_cap_${g0.domains.length}`, name: `Cap ${g0.domains.length}`, defaultPosture: 'seated', archived: false });
  }
  EP.setState(base);
  EP.gm.selectedGoalId = g0.id;
  getMockEl('gm-add-domain-input').value = 'Overflow Domain';
  EP.addDomainToSelectedGoal();
  assert.equal(EP.getState().goals[0].domains.length, EP.MAX_DOMAINS_PER_GOAL);

  // 4) Read-only mode locks Notes textarea + Stamp + Recovery Sprint + Session Rating
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey('2026-12-20');
  EP.logFocusBlock('2026-12-20', 25, false, { ts: Date.now() });
  const origGetMode = EP.storage.getMode;
  EP.storage.getMode = () => 'readonly';
  try {
    getMockEl('notes-drawer').hidden = false;
    EP.renderNotesDrawer(true);
    assert.equal(getMockEl('notes-textarea').readOnly, true);
    assert.equal(getMockEl('btn-notes-stamp').disabled, true);
    getMockEl('notes-textarea').value = 'hello';
    EP.insertScratchStamp();
    assert.equal(getMockEl('notes-textarea').value, 'hello');
    EP.setSessionRating(0, 5);
    assert.equal(EP.getState().days['2026-12-20'].sessions[0].rating, null);
    EP.launchRecoverySprint(10);
    assert.equal(EP.isTimerRunning(), false);
  } finally {
    EP.storage.getMode = origGetMode;
    getMockEl('notes-drawer').hidden = true;
  }

  // 5) buildLedgerDays accepts explicit todayIso deterministically
  const ledger = EP.buildLedgerDays(EP.getState(), '2026-12-20');
  assert.equal(ledger.length, 7);
  assert.equal(ledger[0].key, '2026-12-14');
  assert.equal(ledger[6].key, '2026-12-20');
  assert.equal(ledger[6].isToday, true);
});

test('23. Unified readonly write gate, intent/review readOnly & declarative voice/toggle bindings', () => {
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey('2026-12-20');

  // 1) storage.mutate() and storage.saveNote() return false and invoke setReadOnlyListener in readonly mode
  let roNotified = 0;
  EP.storage.setReadOnlyListener(() => { roNotified += 1; });
  const origGetMode = EP.storage.getMode;
  EP.storage.getMode = () => 'readonly';
  try {
    const mOk = EP.storage.mutate(() => { EP.getState().chime = false; }, { meta: true });
    assert.equal(mOk, false);
    assert.equal(EP.getState().chime, true);
    assert.equal(roNotified, 1);

    const nOk = EP.storage.saveNote('scratch', 'blocked note', {}, true);
    assert.equal(nOk, false);
    assert.equal(EP.getState().notes.scratch, undefined);

    // 2) #input-intent and #input-day-review are locked readOnly
    EP.renderDomainAndIntent();
    EP.renderSessionLog();
    assert.equal(getMockEl('input-intent').readOnly, true);
    assert.equal(getMockEl('input-day-review').readOnly, true);
  } finally {
    EP.storage.getMode = origGetMode;
    EP.storage.setReadOnlyListener(null);
  }
  EP.renderDomainAndIntent();
  EP.renderSessionLog();
  assert.equal(getMockEl('input-intent').readOnly, false);
  assert.equal(getMockEl('input-day-review').readOnly, false);

  // 3) Declarative VOICE_DOM_BINDINGS switches Calm <-> Direct across text, title, placeholder & aria-label
  EP.getState().voice = 'direct';
  EP.renderVoiceCopy();
  assert.equal(getMockEl('lbl-recovery-full').textContent, 'Urge / Slip');
  assert.equal(getMockEl('cues-card-title').textContent, 'Environment & Bed-Rule Guardrails');
  assert.equal(getMockEl('input-day-review').placeholder, 'What helped or broke focus today? (optional 1-line note)');
  assert.equal(getMockEl('btn-launch-10m').textContent, 'Launch 10-Min Recovery');

  EP.getState().voice = 'calm';
  EP.renderVoiceCopy();
  assert.equal(getMockEl('lbl-recovery-full').textContent, 'Re-center');
  assert.equal(getMockEl('cues-card-title').textContent, 'Workspace & Environment Cues');
  assert.equal(getMockEl('btn-launch-10m').textContent, 'Start 10-Min Restart');

  // 4) renderHeaderControls() / syncToggleBtn() synchronizes Theme, Grayscale & Chime states
  EP.getState().theme = 'dark';
  EP.getState().grayscale = true;
  EP.getState().chime = false;
  EP.renderHeaderControls();
  assert.equal(getMockEl('btn-theme').classList.contains('is-on'), true);
  assert.equal(getMockEl('icon-theme-day').hidden, true);
  assert.equal(getMockEl('icon-theme-night').hidden, false);
  assert.equal(getMockEl('btn-grayscale').classList.contains('is-on'), true);
  assert.equal(getMockEl('btn-sound').classList.contains('is-on'), false);
  assert.equal(getMockEl('icon-sound-on').hidden, true);
  assert.equal(getMockEl('icon-sound-off').hidden, false);
  EP.getState().theme = 'light';
  EP.getState().grayscale = false;
  EP.getState().chime = true;
  EP.renderHeaderControls();
});

test('24. Minimal top Notes status (checkmark, hidden empty, near-cap badge) & 100k/250KB caps', () => {
  assert.equal(EP.NOTE_MAX_CHARS, 100000);
  assert.equal(EP.NOTE_WAL_MAX_BYTES, 250000);

  // 1) Sanitizer preserves notes up to 100,000 chars and trims beyond cap
  const big60k = 'a'.repeat(60000);
  const over110k = 'b'.repeat(110000);
  const cleanNotes = EP.sanitizeNotes({
    scratch: { key: 'scratch', body: big60k, updatedAt: Date.now() },
    'domain:dom_cap': { key: 'domain:dom_cap', body: over110k, updatedAt: Date.now() }
  });
  assert.equal(cleanNotes.scratch.body.length, 60000);
  assert.equal(cleanNotes['domain:dom_cap'].body.length, 100000);

  // 2) Empty note hides status completely; saved note shows minimal checkmark with no char count
  EP.setState(EP.createDefaultState());
  getMockEl('notes-drawer').hidden = false;
  try {
    EP.renderNotesDrawer(true);
    assert.equal(getMockEl('notes-textarea').maxLength, 100000);
    assert.equal(getMockEl('notes-meta-status').hidden, true);
    assert.equal(getMockEl('notes-meta-status').textContent, '');

    EP.getState().notes.scratch = { key: 'scratch', body: 'Quick focus thought', updatedAt: Date.now() };
    EP.renderNotesDrawer(true);
    assert.equal(getMockEl('notes-meta-status').hidden, false);
    assert.equal(getMockEl('notes-meta-status').textContent, '✓');
    assert.equal(getMockEl('notes-meta-status').classList.contains('is-saved'), true);
    assert.ok(getMockEl('notes-meta-status').title.startsWith('Saved'));

    // 3) Approaching >= 90% cap reveals compact % warning badge
    EP.getState().notes.scratch = { key: 'scratch', body: 'x'.repeat(92000), updatedAt: Date.now() };
    EP.renderNotesDrawer(true);
    assert.equal(getMockEl('notes-meta-status').hidden, false);
    assert.equal(getMockEl('notes-meta-status').textContent, '92%');
    assert.equal(getMockEl('notes-meta-status').classList.contains('is-warn'), true);
  } finally {
    getMockEl('notes-drawer').hidden = true;
  }
});

test('25. Pruned stage preview state & unified Focus <-> Rest top-bar transition', () => {
  EP.setState(EP.createDefaultState());
  EP.resetTimer({ resetPhase: true });

  // 1) In Focus idle, Take Rest is shown, <- Focus is hidden, restPreviewOpen stays retired
  EP.renderStageChrome();
  assert.equal(getMockEl('btn-take-rest').hidden, false);
  assert.equal(getMockEl('btn-back-to-focus').hidden, true);
  assert.equal(getMockEl('view-focus').hidden, false);
  assert.equal(getMockEl('view-rest').hidden, true);
  assert.equal(EP.timer.restPreviewOpen, undefined);

  // 2) Entering Rest flips top-bar switch cleanly to <- Focus and updates stage pill to 'Rest'
  EP.takeStandaloneRest();
  assert.equal(getMockEl('btn-take-rest').hidden, true);
  assert.equal(getMockEl('btn-back-to-focus').hidden, false);
  assert.equal(getMockEl('stage-phase-text').textContent, 'Rest');
  assert.equal(getMockEl('view-rest').hidden, false);

  // Clean up back to focus
  EP.resetTimer({ resetPhase: true });
});

test('26. Unified collapsible right panel (Calm/Direct auto defaults, persisted toggle, module gating & zero posture duplication)', () => {
  assert.equal(EP.sanitizeRailState('invalid'), 'auto');
  assert.equal(EP.sanitizeRailState('open'), 'open');
  deepEq(EP.sanitizeRailModules({ posture: false, cues: 'bad' }), { posture: false, cues: true, sleep: true });

  const s = EP.createDefaultState();
  assert.equal(s.railState, 'auto');
  assert.equal(EP.getRailModules(s), s.railModules); // Fast-path avoids needless allocation
  deepEq(EP.getRailModules(s), { posture: true, cues: true, sleep: true });
  assert.equal(EP.isRailExpanded(s), false); // Calm + auto => collapsed

  EP.setState(s);
  EP.renderAll();
  assert.equal(getMockEl('workspace-grid').classList.contains('is-rail-collapsed'), true);
  assert.equal(getMockEl('rail-sec-posture').hidden, true);
  assert.equal(getMockEl('rail-sec-sleep').hidden, true);
  assert.equal(getMockEl('rail-sec-cues').hidden, true);
  assert.equal(getMockEl('wins-card-title').hidden, true);
  assert.equal(getMockEl('wins-meta').hidden, true); // Compact collapsed bar keeps Recovery CTA inline
  assert.equal(getMockEl('recovery-wins-val').classList.contains('is-earned'), false);
  assert.equal(getMockEl('rail-summary').textContent, 'Seated · Upright · 0/7 cues');
  assert.equal(getMockEl('btn-posture-pill').hidden, false); // Visible when collapsed
  assert.equal(getMockEl('lbl-posture-seated').textContent, 'Seated · Desk');

  // Switching to Direct with railState='auto' auto-expands & hides duplicate hero posture pill
  EP.setAppVoice('direct');
  assert.equal(EP.isRailExpanded(EP.getState()), true);
  assert.equal(getMockEl('workspace-grid').classList.contains('is-rail-collapsed'), false);
  assert.equal(getMockEl('rail-sec-posture').hidden, false);
  assert.equal(getMockEl('rail-sec-sleep').hidden, false);
  assert.equal(getMockEl('rail-sec-cues').hidden, false);
  assert.equal(getMockEl('wins-card-title').hidden, false);
  assert.equal(getMockEl('wins-meta').hidden, false); // Expanded shows Posture -> Urge/Wins -> Sleep -> Envt Guardrails
  EP.getState().days['2026-12-20'] = EP.sanitizeDay({ recoveryWins: 2 }, 4);
  EP.setActiveDateKey('2026-12-20');
  EP.renderGuardrails();
  assert.equal(getMockEl('recovery-wins-val').textContent, '2');
  assert.equal(getMockEl('recovery-wins-val').classList.contains('is-earned'), true);
  assert.equal(getMockEl('btn-posture-pill').hidden, true); // Zero duplication while expanded
  assert.equal(getMockEl('lbl-posture-seated').textContent, 'Seated · Pen & Paper');

  // setPosture() updates unified panel posture buttons via renderGuardrails() alone
  EP.setPosture('standing');
  assert.equal(getMockEl('btn-posture-standing').classList.contains('is-active'), true);
  assert.equal(getMockEl('btn-posture-seated').classList.contains('is-active'), false);
  EP.setPosture('seated');
  assert.equal(getMockEl('btn-posture-seated').classList.contains('is-active'), true);

  // Entering Focus Mode reveals hero posture pill again even when panel was open
  EP.setFocusMode(true);
  assert.equal(getMockEl('btn-posture-pill').hidden, false);
  EP.setFocusMode(false);
  assert.equal(getMockEl('btn-posture-pill').hidden, true);

  // Clicking panel toggle persists explicit collapsed state across reloads (extractMeta + sanitizeState)
  EP.toggleRailExpanded();
  assert.equal(EP.getState().railState, 'collapsed');
  assert.equal(EP.extractMeta(EP.getState()).railState, 'collapsed');
  const rehydrated = EP.sanitizeState(EP.extractMeta(EP.getState()));
  assert.equal(rehydrated.railState, 'collapsed');
  assert.equal(EP.isRailExpanded(rehydrated), false);

  // Module toggles gate UI surfaces cleanly & disabling all 3 collapses panel while keeping Quick Restart bar
  EP.setRailState('open');
  EP.setRailModule('posture', false);
  assert.equal(getMockEl('rail-sec-posture').hidden, true);
  assert.equal(getMockEl('btn-posture-pill').hidden, true);
  assert.equal(getMockEl('metric-standing').hidden, true);
  EP.setRailModule('cues', false);
  EP.setRailModule('sleep', false);
  EP.renderGuardrails();
  assert.equal(EP.hasAnyRailModule(EP.getState()), false);
  assert.equal(EP.isRailExpanded(EP.getState()), false);
  assert.equal(getMockEl('btn-rail-toggle').hidden, true);
  assert.equal(getMockEl('ledger-legend-u').hidden, true);

  // Collapsed all-locked chip follows voice (Calm: ready ✓ vs Direct: locked ✓)
  assert.equal(EP.getVoiceCopy('calm').railCuesChip(7, 7, true), '7/7 ready ✓');
  assert.equal(EP.getVoiceCopy('direct').railCuesChip(7, 7, true), '7/7 locked ✓');
  assert.equal(getMockEl('ins-qual-sub').textContent, 'Optional 1–5 session ratings across domains and hours.');

  // Insights view hides correlation card when all 3 modules are disabled
  EP.viewUi.activeView = 'insights';
  EP.renderInsightsView();
  assert.equal(getMockEl('ins-corr-card').hidden, true);
  EP.viewUi.activeView = 'focus';

  // Legacy pre-va19 backup without railState/railModules preserves current panel preferences
  EP.setRailState('collapsed');
  ctx.confirm = () => true;
  const legacyPreVa19 = JSON.stringify({ version: 1, seq: 9, goals: EP.createDefaultState().goals, days: {}, notes: {} });
  assert.equal(EP.applyBackupJsonText(legacyPreVa19), true);
  assert.equal(EP.getState().railState, 'collapsed');
  deepEq(EP.getRailModules(EP.getState()), { posture: false, cues: false, sleep: false });

  // Read-only mode snaps checkbox back without mutating railModules
  EP.openSettingsModal('prefs');
  const origGetMode = EP.storage.getMode;
  EP.storage.getMode = () => 'readonly';
  try {
    getMockEl('chk-mod-posture').checked = true;
    EP.setRailModule('posture', true);
    assert.equal(EP.getRailModules(EP.getState()).posture, false);
    assert.equal(getMockEl('chk-mod-posture').checked, false);
  } finally {
    EP.storage.getMode = origGetMode;
    EP.closeModal('settings-modal');
  }

  // Restore defaults
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('27. Module-aware Insights synthesis, Settings disabled states & warning-only #storage-pill lifecycle', async () => {
  // 1) Synthesis respects railModules.cues (0 blocks) & railModules.sleep (nap-free clause falls through to sharpest focus hour)
  const s0 = EP.createDefaultState();
  s0.days['2026-12-19'] = EP.sanitizeDay({ friction: { bed_out: true }, blocks: 0, focusMinutes: 0 }, 4);
  s0.railModules = { posture: true, cues: false, sleep: true };
  const insNoCues = EP.computeInsights(s0, '30d', '2026-12-19', 90);
  assert.equal(insNoCues.synthesis.text.includes('Workspace cues active'), false);
  assert.ok(insNoCues.synthesis.text.includes('Quiet rear-view mirror ready'));

  const sReviewOnly = EP.createDefaultState();
  sReviewOnly.days['2026-12-19'] = EP.sanitizeDay({ review: 'Just reflecting', blocks: 0, focusMinutes: 0 }, 4);
  const insReviewOnly = EP.computeInsights(sReviewOnly, '30d', '2026-12-19', 90);
  assert.equal(insReviewOnly.synthesis.text.includes('Workspace cues active'), false);

  const sSleep = EP.createDefaultState();
  const g = sSleep.goals[0];
  const d0 = g.domains[0];
  const ts9 = new Date(2026, 11, 18, 9, 15).getTime();
  const ts9b = new Date(2026, 11, 19, 9, 30).getTime();
  sSleep.days['2026-12-17'] = EP.sanitizeDay({
    blocks: 1, focusMinutes: 25, floor: 4, napFree: false,
    sessions: [{ ts: new Date(2026, 11, 17, 15, 0).getTime(), time: '15:00', goalId: g.id, goalName: g.name, domainId: d0.id, domainName: d0.name, minutes: 25, posture: 'seated', rating: 2 }]
  }, 4);
  sSleep.days['2026-12-18'] = EP.sanitizeDay({
    blocks: 3, focusMinutes: 75, floor: 4, napFree: true,
    sessions: [{ ts: ts9, time: '09:15', goalId: g.id, goalName: g.name, domainId: d0.id, domainName: d0.name, minutes: 25, posture: 'seated', rating: 5 }]
  }, 4);
  sSleep.days['2026-12-19'] = EP.sanitizeDay({
    blocks: 3, focusMinutes: 75, floor: 4, napFree: true,
    sessions: [{ ts: ts9b, time: '09:30', goalId: g.id, goalName: g.name, domainId: d0.id, domainName: d0.name, minutes: 25, posture: 'seated', rating: 5 }]
  }, 4);
  const insSleepOn = EP.computeInsights(sSleep, '30d', '2026-12-19', 90);
  assert.ok(insSleepOn.synthesis.text.includes('nap-free days average'));
  sSleep.railModules = { posture: true, cues: true, sleep: false };
  const insSleepOff = EP.computeInsights(sSleep, '30d', '2026-12-19', 90);
  assert.equal(insSleepOff.synthesis.text.includes('nap-free'), false);
  assert.ok(insSleepOff.synthesis.text.includes('sharpest focus around'));

  // 2) Settings disables Auto/Open/Collapsed & hides #settings-cues-body when cues/all modules are off
  const sMod = EP.createDefaultState();
  sMod.railState = 'open';
  sMod.railModules = { posture: false, cues: false, sleep: false };
  EP.setState(sMod);
  EP.openSettingsModal('prefs');
  assert.equal(getMockEl('btn-rail-auto').disabled, true);
  assert.equal(getMockEl('btn-rail-open').disabled, true);
  assert.equal(getMockEl('btn-rail-collapsed').disabled, true);
  assert.ok(getMockEl('settings-rail-note').textContent.includes('All optional modules are off'));
  assert.equal(getMockEl('settings-cues-body').hidden, true);
  assert.equal(getMockEl('btn-toggle-settings-cues').disabled, true);
  assert.equal(getMockEl('settings-cues-hidden-note').hidden, false);
  EP.setRailModule('cues', true);
  assert.equal(getMockEl('btn-rail-auto').disabled, false);
  assert.equal(getMockEl('btn-toggle-settings-cues').disabled, false);
  assert.equal(getMockEl('settings-cues-hidden-note').hidden, true);
  assert.equal(getMockEl('settings-cues-body').hidden, true); // collapsed by default until expanded
  EP.settingsUi.cuesOpen = true;
  EP.renderSettingsModal();
  assert.equal(getMockEl('settings-cues-body').hidden, false);
  EP.closeModal('settings-modal');

  // 3) Warning-only #storage-pill runtime lifecycle: fallback (warn=true) -> healthy IDB (warn=false) -> readonly newer DB (warn=true)
  lsStore.delete('ekagrapatta.v1.journal');
  lsStore.delete('ekagrapatta.v1.notes.wal');
  delete ctx.indexedDB;
  await EP.storage.hydrate();
  assert.equal(EP.storage.getMode(), 'fallback');
  assert.equal(getMockEl('storage-pill').hidden, false);
  assert.equal(getMockEl('storage-pill').classList.contains('is-warn'), true);
  assert.ok(getMockEl('settings-storage-status').textContent.includes('Emergency Journal Only'));

  const makeMockIdb = (metaRec, goalsRec = []) => {
    let connRef = null;
    const api = {
      open() {
        const req = {};
        const conn = {
          objectStoreNames: { contains: () => true },
          createObjectStore() { return { createIndex() {} }; },
          close() {},
          transaction() {
            const tx = {};
            const mkStore = (name) => ({
              get() { return { result: name === 'meta' ? metaRec : null }; },
              getAll() { return { result: name === 'goals' ? goalsRec : [] }; },
              put() {},
              clear() {}
            });
            tx.objectStore = mkStore;
            setImmediate(() => { if (tx.oncomplete) tx.oncomplete(); });
            return tx;
          }
        };
        connRef = conn;
        setImmediate(() => {
          req.result = conn;
          if (req.onsuccess) req.onsuccess();
        });
        return req;
      }
    };
    return { api, closeConn: () => { if (connRef && connRef.onversionchange) connRef.onversionchange(); } };
  };

  const healthyBase = EP.createDefaultState();
  const healthyMock = makeMockIdb(EP.extractMeta(healthyBase), healthyBase.goals);
  ctx.indexedDB = healthyMock.api;
  await EP.storage.hydrate();
  assert.equal(EP.storage.getMode(), 'idb');
  assert.equal(getMockEl('storage-pill').hidden, true);
  assert.equal(getMockEl('storage-pill').classList.contains('is-warn'), false);
  assert.ok(getMockEl('settings-storage-status').textContent.includes('IndexedDB'));
  healthyMock.closeConn();

  const newerMock = makeMockIdb({ version: EP.SCHEMA_VERSION + 1 }, healthyBase.goals);
  ctx.indexedDB = newerMock.api;
  await EP.storage.hydrate();
  assert.equal(EP.storage.getMode(), 'readonly');
  assert.equal(getMockEl('storage-pill').hidden, false);
  assert.equal(getMockEl('storage-pill').classList.contains('is-warn'), true);
  assert.ok(getMockEl('settings-storage-status').textContent.includes('Read-Only'));
  newerMock.closeConn();

  // Restore clean environment
  delete ctx.indexedDB;
  await EP.storage.hydrate();
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});


test('28. Timer FSM overhaul: 10%/80% partial blocks, 2-tap armed Done, Overtime vs Auto-finish, Take Rest & reload recovery', () => {
  const todayKey = EP.localDateKey();
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.resetTimer({ resetPhase: true });

  // 1) Defaults & signed clock formatting
  assert.equal(EP.getState().timerEndBehavior, 'overtime');
  assert.equal(EP.extractMeta(EP.getState()).timerEndBehavior, 'overtime');
  assert.equal(EP.sanitizeTimerEndBehavior('bogus'), 'overtime');
  assert.equal(EP.sanitizeTimerEndBehavior('auto'), 'auto');
  assert.equal(EP.formatSignedClock(125), '02:05');
  assert.equal(EP.formatSignedClock(0), '+00:00');
  assert.equal(EP.formatSignedClock(-75.9), '+01:15');

  // 2) evaluateFocusFinish thresholds (10% min & >=60s floor, 80% full threshold)
  const under10 = EP.evaluateFocusFinish(140, 1500); // 140s < 150s (10% of 25m)
  assert.equal(under10.canLog, false);
  const partial12 = EP.evaluateFocusFinish(12 * 60, 1500); // 48%
  assert.equal(partial12.canLog, true);
  assert.equal(partial12.isPartial, true);
  assert.equal(partial12.isFull, false);
  assert.equal(partial12.minutes, 12);
  const full80 = EP.evaluateFocusFinish(20 * 60, 1500); // 80%
  assert.equal(full80.canLog, true);
  assert.equal(full80.isPartial, false);
  assert.equal(full80.isFull, true);
  assert.equal(full80.minutes, 20);
  const shortTarget = EP.evaluateFocusFinish(45, 300); // 15% of 5m, but < 60s min floor
  assert.equal(shortTarget.canLog, false);

  // 3) Take Rest only allowed when focus:idle; blocked while running
  assert.equal(getMockEl('btn-take-rest').hidden, false);
  assert.equal(EP.takeStandaloneRest(), true);
  assert.equal(EP.timer.phase, 'rest');
  assert.equal(EP.timer.status, 'idle');
  assert.equal(getMockEl('btn-rest-done').hidden, true);
  assert.equal(getMockEl('btn-back-to-focus').hidden, false);
  EP.returnToFocusView();
  assert.equal(EP.timer.phase, 'focus');

  // 4) Running Focus: Done hidden < 10%, 2-tap armed while running -> logs Partial (+0 blocks, +12m mins)
  EP.getState().autoRest = false;
  EP.dispatchTimer('START');
  assert.equal(EP.takeStandaloneRest(), false); // blocked while active
  assert.equal(getMockEl('btn-take-rest').hidden, true);
  EP.timer.accumulatedMs = 60 * 1000;
  EP.timer.segmentStartedAt = Date.now();
  EP.renderClockTick();
  assert.equal(getMockEl('btn-focus-done').hidden, true); // <10% of 25m

  EP.timer.accumulatedMs = 12 * 60 * 1000;
  EP.timer.segmentStartedAt = Date.now();
  EP.renderClockTick();
  assert.equal(getMockEl('btn-focus-done').hidden, false);
  assert.equal(getMockEl('btn-focus-done').textContent, 'Done');

  // First tap arms; second tap commits Partial and moves to Rest
  assert.equal(EP.handleFocusDoneClick(), false);
  assert.ok(getMockEl('btn-focus-done').textContent.includes('Partial?'));
  assert.equal(EP.handleFocusDoneClick(), true);
  assert.equal(EP.timer.phase, 'rest');
  assert.equal(EP.timer.status, 'idle');

  const day = EP.getState().days[todayKey];
  assert.equal(day.blocks, 0);
  assert.equal(day.standingBlocks, 0);
  assert.equal(day.focusMinutes, 12);
  assert.equal(day.sessions.length, 1);
  assert.equal(day.sessions[0].isPartial, true);
  assert.equal(day.sessions[0].plannedMinutes, 25);

  // CSV tags partial sessions as timer-partial & ledger marks partial-only day active
  const { csv } = EP.buildCsvExport(EP.getState());
  assert.ok(csv.includes('"timer-partial"'));
  const ledger = EP.buildLedgerDays(EP.getState(), todayKey);
  assert.equal(ledger[6].hasActivity, true);
  assert.equal(ledger[6].floorMet, false);

  // 5) Overtime mode: crossing 00:00 stays in focus:overtime, promotes Done, logs actual 28m full block
  EP.returnToFocusView();
  EP.dispatchTimer('START');
  EP.timer.accumulatedMs = 28 * 60 * 1000;
  EP.timer.segmentStartedAt = Date.now();
  EP.tickTimer();
  assert.equal(EP.timer.phase, 'focus');
  assert.equal(EP.timer.status, 'overtime');
  assert.equal(EP.isTimerOvertime(), true);
  assert.equal(getMockEl('btn-focus-done').textContent, 'Done · 28m');
  assert.equal(getMockEl('btn-reset').hidden, true); // Reset hidden in overtime

  // Pausing overtime retains +MM:SS overtime styling & reveals Reset; resuming returns to overtime
  EP.pauseTimer();
  assert.equal(EP.timer.status, 'paused');
  assert.equal(getMockEl('btn-reset').hidden, false);
  assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-overtime'), true);
  assert.ok(getMockEl('stage-phase-text').textContent.includes('Overtime (Paused)'));
  EP.dispatchTimer('START');
  assert.equal(EP.timer.status, 'overtime');
  assert.equal(getMockEl('btn-reset').hidden, true);

  // 1-tap Done in overtime logs full 28m block & enters Rest
  assert.equal(EP.handleFocusDoneClick(), true);
  assert.equal(EP.timer.phase, 'rest');
  assert.equal(EP.getState().days[todayKey].blocks, 1);
  assert.equal(EP.getState().days[todayKey].focusMinutes, 40);

  // 6) Rest Active & Overtime -> Back to Focus hidden while active, Reset hidden in overtime
  EP.dispatchTimer('START');
  assert.equal(getMockEl('btn-rest-done').hidden, false);
  assert.equal(getMockEl('btn-back-to-focus').hidden, true);
  EP.timer.accumulatedMs = 6 * 60 * 1000;
  EP.timer.segmentStartedAt = Date.now();
  EP.tickTimer();
  assert.equal(EP.timer.phase, 'rest');
  assert.equal(EP.timer.status, 'overtime');
  assert.equal(getMockEl('btn-rest-reset').hidden, true);
  assert.equal(getMockEl('btn-rest-done').textContent, 'Done · Back to Focus');
  assert.equal(EP.finishCurrentPhase(), true);
  assert.equal(EP.timer.phase, 'focus');
  assert.equal(EP.timer.status, 'idle');

  // 7) Partial-safe deletion: deleting Partial subtracts minutes ONLY, preserving full block count
  const partialIdx = EP.getState().days[todayKey].sessions.findIndex((s) => s.isPartial);
  const pSess = EP.getState().days[todayKey].sessions[partialIdx];
  const rowKey = `${todayKey}:${pSess.ts}:${partialIdx}`;
  EP.handleSessionDeleteClick(partialIdx, rowKey); // arm
  EP.handleSessionDeleteClick(partialIdx, rowKey); // confirm
  assert.equal(EP.getState().days[todayKey].blocks, 1);
  assert.equal(EP.getState().days[todayKey].focusMinutes, 28);

  // 8) Auto-finish mode: crossing 00:00 immediately logs planned 25m and transitions to Rest
  EP.setTimerEndBehavior('auto');
  assert.equal(EP.getState().timerEndBehavior, 'auto');
  EP.dispatchTimer('START');
  EP.timer.accumulatedMs = 25 * 60 * 1000 + 1000;
  EP.timer.segmentStartedAt = Date.now();
  EP.tickTimer();
  assert.equal(EP.timer.phase, 'rest');
  assert.equal(EP.getState().days[todayKey].blocks, 2);
  assert.equal(EP.getState().days[todayKey].focusMinutes, 53);

  // 9) Reload recovery in Overtime mode restores into live overtime (+3m) without premature log
  EP.setTimerEndBehavior('overtime');
  EP.resetTimer({ resetPhase: true });
  const now = Date.now();
  lsStore.set('ekagrapatta.v1.live', JSON.stringify({
    v: 1, phase: 'focus', mode: 'standard', status: 'overtime',
    targetSec: 1500, totalSec: 1500,
    accumulatedMs: 0, segmentStartedAt: now - 28 * 60 * 1000,
    endsAt: now - 3 * 60 * 1000, overtimeChimed: true,
    activeBlockMinutes: 25, isRecoverySprint: false, startedDateKey: todayKey
  }));
  assert.equal(EP.restoreLiveTimer(), true);
  assert.equal(EP.timer.phase, 'focus');
  assert.equal(EP.timer.status, 'overtime');
  assert.equal(EP.getState().days[todayKey].blocks, 2); // Not prematurely logged

  EP.resetTimer({ resetPhase: true });
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('29. va26 Timer CLEER pass: 6 edge-case fixes, 4 partial-only Insights surfaces & viewUi.intervalsOpen', () => {
  const todayKey = EP.localDateKey();
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.resetTimer({ resetPhase: true });
  EP.renderAll();

  // 1) setDurations() syncs nudge button labels & disabled bounds via renderStageChrome()
  EP.setDurations(15, 5);
  assert.equal(getMockEl('btn-nudge-minus').textContent, '−5m');
  assert.equal(getMockEl('btn-nudge-minus').disabled, false);
  EP.setDurations(10, 5);
  assert.equal(getMockEl('btn-nudge-minus').textContent, '−1m');
  assert.equal(getMockEl('btn-nudge-plus').textContent, '+5m');
  EP.setDurations(1, 5);
  assert.equal(getMockEl('btn-nudge-minus').disabled, true);
  EP.setDurations(180, 5);
  assert.equal(getMockEl('btn-nudge-plus').disabled, true);
  EP.setDurations(25, 5);

  // 2) Toggling Auto-finish mid-overtime does NOT clip earned overtime on subsequent TICK
  EP.setTimerEndBehavior('overtime');
  EP.dispatchTimer('START');
  EP.timer.accumulatedMs = 28 * 60 * 1000;
  EP.timer.segmentStartedAt = Date.now();
  EP.tickTimer();
  assert.equal(EP.timer.status, 'overtime');
  EP.setTimerEndBehavior('auto');
  EP.tickTimer();
  assert.equal(EP.timer.phase, 'focus');
  assert.equal(EP.timer.status, 'overtime'); // Still in overtime, not ejected!

  // 3) syncActiveFocusContext() mid-overtime preserves overtime status message (does not clobber)
  const otMsg = EP.timer.statusMsg;
  EP.syncActiveFocusContext(true);
  assert.equal(EP.timer.statusMsg, otMsg);

  // 4) Paused overtime retains primary Done styling (Focus & Rest) and sets .is-paused to freeze pulse
  EP.pauseTimer();
  assert.equal(EP.timer.status, 'paused');
  assert.equal(getMockEl('stage-phase-pill').classList.contains('is-overtime'), true);
  assert.equal(getMockEl('stage-phase-pill').classList.contains('is-paused'), true);
  assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-paused'), true);
  assert.equal(getMockEl('btn-focus-done').textContent, 'Done · 28m');
  assert.ok(getMockEl('btn-focus-done').className.includes('btn-start'));

  // 5) Read-only mode blocks FINISH cleanly (no false "Block logged", no transition to Rest)
  const origGetMode = EP.storage.getMode;
  EP.storage.getMode = () => 'readonly';
  try {
    assert.equal(EP.finishCurrentPhase(), false);
    assert.equal(EP.timer.phase, 'focus');
    assert.ok(EP.timer.statusMsg.includes('read-only'));
    assert.equal(EP.getState().days[todayKey], undefined);
  } finally {
    EP.storage.getMode = origGetMode;
  }

  // Now commit the 28m overtime block normally and verify paused Rest overtime Done styling
  EP.getState().autoRest = false;
  assert.equal(EP.finishCurrentPhase(), true);
  assert.equal(EP.timer.phase, 'rest');
  EP.setTimerEndBehavior('overtime');
  EP.dispatchTimer('START');
  EP.timer.accumulatedMs = 6 * 60 * 1000;
  EP.timer.segmentStartedAt = Date.now();
  EP.tickTimer();
  assert.equal(EP.timer.status, 'overtime');
  EP.pauseTimer();
  assert.equal(getMockEl('btn-rest-done').textContent, 'Done · Back to Focus');
  assert.equal(getMockEl('stage-phase-pill').classList.contains('is-rest-overtime'), true);
  assert.equal(getMockEl('stage-phase-pill').classList.contains('is-paused'), true);
  EP.resetTimer({ resetPhase: true });

  // 6) Partial-only day Insights fixes (Heatmap level=1, Heatmap/Baseline "Partial focus", KPI dots, Allocation label)
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.logFocusBlock(todayKey, 12, false, { isPartial: true, plannedMinutes: 25, ts: Date.now() });
  const ins = EP.computeInsights(EP.getState(), '30d', todayKey, 30);
  const todayHeat = ins.heatmapDays.find((d) => d.key === todayKey);
  assert.equal(todayHeat.blocks, 0);
  assert.equal(todayHeat.minutes, 12);
  assert.equal(todayHeat.level, 1);
  assert.ok(EP.formatHeatDaySummary(todayHeat).includes('Partial focus'));
  const todayBase = ins.last14Days.find((d) => d.key === todayKey);
  assert.ok(EP.formatBaselineDaySummary(todayBase).includes('Partial focus'));
  assert.equal(EP.viewUi.intervalsOpen, false);
  assert.equal(EP.getTargetMinutes(), 25);

  EP.resetTimer({ resetPhase: true });
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('30. va27 Timer polish & hardening: autoStart statusMsg, partial no-autoRest, readonly reload safety, overtime reload, cross-midnight rest rating, voice sync & partial analytics', () => {
  const todayKey = EP.localDateKey();
  const yesterdayKey = EP.dateKeyOffset(todayKey, -1);
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.resetTimer({ resetPhase: true });
  EP.renderAll();

  // 1) LAUNCH_RECOVERY preserves vc.timerRecLaunch statusMsg (not overwritten by START or renderVoiceCopy)
  EP.launchRecoverySprint(10);
  assert.equal(EP.timer.status, 'running');
  assert.ok(EP.timer.statusMsg.includes('10m'));
  assert.ok(EP.timer.statusMsg.includes('25m'));
  // Switching voice mid-recovery translates timerRecLaunch cleanly
  EP.setAppVoice('direct');
  assert.ok(EP.timer.statusMsg.includes('normal 25m preserved'));
  EP.resetTimer({ resetPhase: true });

  // 2) Standard running Focus status refreshes when switching Calm <-> Direct voice
  EP.setAppVoice('calm');
  EP.dispatchTimer('START');
  assert.ok(EP.timer.statusMsg.includes('Steady focus.'));
  EP.setAppVoice('direct');
  assert.ok(EP.timer.statusMsg.includes('Upright posture.'));
  EP.setAppVoice('calm');
  EP.resetTimer({ resetPhase: true });

  // 3) Read-only restoreLiveTimer() preserves LIVE_KEY when logFocusBlock() fails
  const origGetMode = EP.storage.getMode;
  EP.setTimerEndBehavior('auto');
  const now = Date.now();
  const expiredSnap = JSON.stringify({
    v: 1, phase: 'focus', mode: 'standard', status: 'running',
    targetSec: 1500, totalSec: 1500,
    accumulatedMs: 0, segmentStartedAt: now - 30 * 60 * 1000,
    endsAt: now - 5 * 60 * 1000, overtimeChimed: false,
    activeBlockMinutes: 25, isRecoverySprint: false, startedDateKey: todayKey
  });
  lsStore.set('ekagrapatta.v1.live', expiredSnap);
  EP.storage.getMode = () => 'readonly';
  try {
    assert.equal(EP.restoreLiveTimer(), false);
    assert.ok(lsStore.has('ekagrapatta.v1.live')); // Not wiped on readonly failure!
    // Also verify setDurations() rejects in readonly without mutating focusMin
    EP.setDurations(45, 10);
    assert.equal(EP.getState().focusMin, 25);
  } finally {
    EP.storage.getMode = origGetMode;
    lsStore.delete('ekagrapatta.v1.live');
  }

  // 4) Reloading after flipping Auto-finish mid-overtime still restores live overtime (does not clip)
  EP.setTimerEndBehavior('auto');
  lsStore.set('ekagrapatta.v1.live', JSON.stringify({
    v: 1, phase: 'focus', mode: 'standard', status: 'overtime',
    targetSec: 1500, totalSec: 1500,
    accumulatedMs: 0, segmentStartedAt: now - 28 * 60 * 1000,
    endsAt: now - 3 * 60 * 1000, overtimeChimed: true,
    activeBlockMinutes: 25, isRecoverySprint: false, startedDateKey: todayKey
  }));
  assert.equal(EP.restoreLiveTimer(), true);
  assert.equal(EP.timer.phase, 'focus');
  assert.equal(EP.timer.status, 'overtime');
  EP.resetTimer({ resetPhase: true });

  // 5) Partial Focus finish lands in rest:idle even when autoRest=true; full block honors autoRest=true + preserves statusMsg
  EP.getState().autoRest = true;
  EP.dispatchTimer('START');
  EP.timer.accumulatedMs = 12 * 60 * 1000;
  EP.timer.segmentStartedAt = Date.now();
  assert.equal(EP.finishCurrentPhase(), true);
  assert.equal(EP.timer.phase, 'rest');
  assert.equal(EP.timer.status, 'idle'); // Partial finish does not force-run Rest timer
  EP.returnToFocusView();

  EP.dispatchTimer('START');
  EP.timer.accumulatedMs = 25 * 60 * 1000;
  EP.timer.segmentStartedAt = Date.now();
  assert.equal(EP.finishCurrentPhase(), true);
  assert.equal(EP.timer.phase, 'rest');
  assert.equal(EP.timer.status, 'running'); // Full block auto-starts Rest
  assert.ok(EP.timer.statusMsg.includes('Focus block complete'));
  EP.resetTimer({ resetPhase: true });
  EP.getState().autoRest = false;

  // 6) Cross-midnight Focus -> Rest preserves lastLoggedDayKey for rating widget
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.dispatchTimer('START');
  EP.timer.startedDateKey = yesterdayKey;
  EP.timer.accumulatedMs = 25 * 60 * 1000;
  EP.timer.segmentStartedAt = Date.now();
  assert.equal(EP.finishCurrentPhase(), true);
  assert.equal(EP.getRestRatingDayKey(), yesterdayKey);
  assert.equal(getMockEl('rest-rating-row').hidden, false);
  EP.setSessionRating(0, 5, EP.getRestRatingDayKey());
  assert.equal(EP.getState().days[yesterdayKey].sessions[0].rating, 5);
  EP.resetTimer({ resetPhase: true });

  // 7) Partial-only & mixed analytics math (avgBlockMin excludes partials, partialCount, synthesis copy)
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.logFocusBlock(todayKey, 12, false, { isPartial: true, plannedMinutes: 25, ts: Date.now() - 3600000 });
  const insPart = EP.computeInsights(EP.getState(), '30d', todayKey, 30);
  assert.equal(insPart.totalBlocks, 0);
  assert.equal(insPart.partialCount, 1);
  assert.equal(insPart.sourceMix.timer.count, 0);
  assert.equal(insPart.avgBlockMin, 0);
  assert.ok(insPart.synthesis.text.includes('partial focus logged'));

  EP.logFocusBlock(todayKey, 25, false, { isPartial: false, plannedMinutes: 25, ts: Date.now() });
  const insMix = EP.computeInsights(EP.getState(), '30d', todayKey, 30);
  assert.equal(insMix.totalBlocks, 1);
  assert.equal(insMix.partialCount, 1);
  assert.equal(insMix.avgBlockMin, 25); // Not inflated to 37m!

  // 8) Shared timer helpers & backup import resets viewUi.intervalsOpen + restores timerInit copy
  assert.equal(EP.getFocusStep(10, -1), 1);
  assert.equal(EP.getFocusStep(10, 1), 5);
  EP.selectRestActivity(2);
  assert.equal(EP.timer.selectedRestIdx, 2);
  EP.setRestActivityDone(true);
  assert.equal(EP.timer.restDone, true);
  EP.viewUi.intervalsOpen = true;
  const origConfirm = ctx.confirm;
  ctx.confirm = () => true;
  try {
    const cleanPayload = JSON.stringify({ version: 1, goals: EP.createDefaultState().goals, days: {}, notes: {} });
    assert.equal(EP.applyBackupJsonText(cleanPayload), true);
    assert.equal(EP.viewUi.intervalsOpen, false);
    assert.equal(EP.timer.statusMsg, EP.getVoiceCopy(EP.getState().voice).timerInit);
  } finally {
    ctx.confirm = origConfirm;
  }

  EP.resetTimer({ resetPhase: true });
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});
test('31. va28 CLEER pass: #rest-status-line cue/overtime voice sync, silent readonly rest rotation, readonly actions, stepFocus & saveDomainRename sync', () => {
  const todayKey = EP.localDateKey();
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.resetTimer({ resetPhase: true });
  EP.renderAll();

  // 1) stepFocus uses getFocusStep cleanly across 10m boundary
  EP.setDurations(15, 5);
  EP.stepFocus(-1);
  assert.equal(EP.getState().focusMin, 10);
  EP.stepFocus(-1);
  assert.equal(EP.getState().focusMin, 9);
  EP.stepFocus(1);
  assert.equal(EP.getState().focusMin, 10);
  EP.stepFocus(1);
  assert.equal(EP.getState().focusMin, 15);
  EP.setDurations(25, 5);

  // 2) #rest-status-line displays Rest overtime & voice-synced status without mutating hidden #status-line
  const focusMsgBefore = getMockEl('status-line').textContent;
  assert.equal(EP.takeStandaloneRest(), true);
  assert.equal(getMockEl('rest-status-line').textContent, EP.getRestCueText('calm', 5));
  assert.equal(getMockEl('status-line').textContent, focusMsgBefore); // Hidden focus line untouched
  EP.dispatchTimer('START');
  EP.timer.accumulatedMs = 6 * 60 * 1000;
  EP.timer.segmentStartedAt = Date.now();
  EP.tickTimer();
  assert.equal(EP.timer.status, 'overtime');
  assert.equal(getMockEl('rest-status-line').textContent, EP.getVoiceCopy('calm').timerOvertimeRest);
  EP.setAppVoice('direct');
  assert.equal(getMockEl('rest-status-line').textContent, EP.getVoiceCopy('direct').timerOvertimeRest);
  EP.setAppVoice('calm');
  EP.resetTimer({ resetPhase: true });

  // 3) saveDomainRename refreshes active running Focus status line immediately
  const actGoal = EP.getState().goals[0];
  const actDom = actGoal.domains[0];
  EP.gm.selectedGoalId = actGoal.id;
  EP.dispatchTimer('START');
  assert.ok(EP.timer.statusMsg.includes(actDom.name));
  const origQuery = getMockEl('gm-domain-list').querySelector;
  getMockEl('gm-domain-list').querySelector = (sel) => (sel.includes('data-gm-rename-input') ? { value: 'Deep Writing', focus() {} } : null);
  try {
    EP.saveDomainRename(actDom.id);
    assert.equal(actDom.name, 'Deep Writing');
    assert.ok(EP.timer.statusMsg.includes('Deep Writing'));
  } finally {
    getMockEl('gm-domain-list').querySelector = origQuery;
  }
  EP.resetTimer({ resetPhase: true });

  // 4) Read-only mode: Take Rest & selectRestActivity stay silent (0 readonly toasts), takeaway input locked, actions return false
  let roHits = 0;
  EP.storage.setReadOnlyListener(() => { roHits += 1; });
  const origGetMode = EP.storage.getMode;
  EP.storage.getMode = () => 'readonly';
  try {
    assert.equal(EP.takeStandaloneRest(), true);
    EP.selectRestActivity(3);
    assert.equal(EP.timer.selectedRestIdx, 3);
    assert.equal(roHits, 0); // Silent in-memory rotation, no spurious readonly error toast
    EP.renderRestView();
    EP.renderStageChrome();
    assert.equal(getMockEl('btn-rest-nudge-minus').disabled, true);
    assert.equal(getMockEl('btn-rest-nudge-plus').disabled, true);
    EP.returnToFocusView();

    const otherGoal = EP.getState().goals[1];
    const otherDom = EP.getState().goals[0].domains[1];
    assert.equal(EP.activateGoal(otherGoal.id, false), false);
    assert.equal(EP.selectDomain(otherDom.id), false);
    assert.equal(EP.setPosture('standing'), false);
    assert.equal(EP.adjustFloor(1), false);
    assert.equal(EP.stepWeekdayFloor('1', 1), false);
  } finally {
    EP.storage.getMode = origGetMode;
    EP.storage.setReadOnlyListener(null);
  }
  EP.renderRestView();
  EP.renderStageChrome();

  // 5) Writable activateGoal / selectDomain return true
  const secondGoal = EP.getState().goals[1];
  assert.equal(EP.activateGoal(secondGoal.id, false), true);
  assert.equal(EP.getState().activeGoalId, secondGoal.id);
  const secondDom = secondGoal.domains[1];
  assert.equal(EP.selectDomain(secondDom.id), true);
  assert.equal(EP.getState().activeDomainId, secondDom.id);

  EP.resetTimer({ resetPhase: true });
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('32. va29 polish & deep audit fixes: Recovery overtime hero pulse, shuffleRestActivity, setSelectedGoalKind Insights sync & stepWeekdayFloor return', () => {
  const todayKey = EP.localDateKey();
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.resetTimer({ resetPhase: true });
  EP.renderAll();

  // 1) Recovery Sprint crossing 00:00 sets .is-overtime alongside .is-recovery on #focus-hero-canvas (for dot pulse + terra clock)
  EP.launchRecoverySprint(10);
  EP.timer.accumulatedMs = 11 * 60 * 1000;
  EP.timer.segmentStartedAt = Date.now();
  EP.tickTimer();
  assert.equal(EP.timer.status, 'overtime');
  assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-recovery'), true);
  assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-overtime'), true);
  assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-paused'), false);
  EP.pauseTimer();
  assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-paused'), true);
  EP.resetTimer({ resetPhase: true });

  // 2) shuffleRestActivity rotates index cleanly via 07-timer.js
  EP.selectRestActivity(0);
  EP.shuffleRestActivity();
  assert.notEqual(EP.timer.selectedRestIdx, 0);

  // 3) setSelectedGoalKind updates goal kind & returns false in readonly
  const g0 = EP.getState().goals[0];
  EP.gm.selectedGoalId = g0.id;
  assert.equal(EP.setSelectedGoalKind('track'), true);
  assert.equal(g0.kind, 'track');
  assert.equal(EP.setSelectedGoalKind('goal'), true);
  assert.equal(g0.kind, 'goal');

  // 4) stepWeekdayFloor returns false for invalid weekday key
  assert.equal(EP.stepWeekdayFloor('99', 1), false);

  EP.resetTimer({ resetPhase: true });
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('33. va30 app-wide hardening & pruning: live remote readonly upgrade, stepper bounds & no-op guards, readonly durations & pruned analytics', async () => {
  const todayKey = EP.localDateKey();
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.resetTimer({ resetPhase: true });
  EP.renderAll();

  // 1) Stepper disabled bounds & no-op mutation guards (setDurations, adjustFloor, stepWeekdayFloor)
  assert.equal(EP.setDurations(1, 1), true);
  assert.equal(getMockEl('btn-focus-dec').disabled, true);
  assert.equal(getMockEl('btn-focus-inc').disabled, false);
  assert.equal(getMockEl('btn-rest-dec').disabled, true);
  assert.equal(getMockEl('btn-rest-inc').disabled, false);
  const seqAtMin = EP.getState().seq;
  assert.equal(EP.setDurations(1, 1), false); // No-op at bound -> no seq increment
  assert.equal(EP.getState().seq, seqAtMin);

  assert.equal(EP.setDurations(180, 60), true);
  assert.equal(getMockEl('btn-focus-inc').disabled, true);
  assert.equal(getMockEl('btn-rest-inc').disabled, true);
  EP.setDurations(25, 5);

  EP.getState().dailyFloor = 1;
  EP.getState().days[todayKey] = EP.sanitizeDay({ floor: 1 }, 1);
  EP.renderFloorAndStats();
  assert.equal(getMockEl('btn-floor-dec').disabled, true);
  assert.equal(getMockEl('btn-floor-inc').disabled, false);
  const seqFloor = EP.getState().seq;
  assert.equal(EP.adjustFloor(-1), false); // Clamped at 1 -> no-op
  assert.equal(EP.getState().seq, seqFloor);
  assert.equal(EP.stepWeekdayFloor('1', -1), false); // Clamped at 1 -> no-op
  assert.equal(EP.getState().seq, seqFloor);

  // 2) Read-only mode locks #input-focus-min, #input-rest-min & #chk-auto-rest
  const origGetMode = EP.storage.getMode;
  EP.storage.getMode = () => 'readonly';
  try {
    EP.renderDurations();
    assert.equal(getMockEl('input-focus-min').readOnly, true);
    assert.equal(getMockEl('input-rest-min').readOnly, true);
    assert.equal(getMockEl('chk-auto-rest').disabled, true);
  } finally {
    EP.storage.getMode = origGetMode;
  }
  EP.renderDurations();
  assert.equal(getMockEl('input-focus-min').readOnly, false);
  assert.equal(getMockEl('input-rest-min').readOnly, false);
  assert.equal(getMockEl('chk-auto-rest').disabled, false);

  // 3) Pruned computeInsights() & gm fields stay absent
  const ins = EP.computeInsights(EP.getState(), '30d', todayKey, 30);
  assert.equal('blocksP50' in ins.usualBand, false);
  assert.equal('deltaPct' in ins.weeklyRecap, false);
  assert.equal('ratedSum' in ins.weeklyRecap.thisWeek, false);
  assert.equal('totalRecoverySessions' in ins, false);
  assert.equal('totalSessions' in ins.focusQuality, false);
  assert.equal('editKind' in EP.gm, false);

  // 4) Live remote sync transitions open older tab into readonly if IDB schema version upgrades
  const makeReq = (res) => { const r = { result: res }; queueMicrotask(() => r.onsuccess?.()); return r; };
  let remoteVer = EP.SCHEMA_VERSION;
  const fakeDb = {
    objectStoreNames: { contains: () => true },
    transaction: () => {
      const tx = {
        objectStore: (name) => ({
          get: () => ({ result: { key: 'settings', version: remoteVer, seq: 99, updatedAt: Date.now() } }),
          getAll: () => ({ result: [] }),
          put: () => {},
          clear: () => {},
          delete: () => {}
        })
      };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
    close() {}
  };
  ctx.indexedDB = { open: () => makeReq(fakeDb) };
  try {
    await EP.storage.hydrate();
    assert.equal(EP.storage.getMode(), 'idb');
    remoteVer = EP.SCHEMA_VERSION + 1;
    assert.equal(await EP.storage.syncFromRemote(), true);
    assert.equal(EP.storage.getMode(), 'readonly');
  } finally {
    delete ctx.indexedDB;
    await EP.storage.hydrate();
  }

  EP.resetTimer({ resetPhase: true });
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('34. va31 unified stage UX: Zen naming, rest -1m/+1m nudges, voice cue sync, colon pulse state & configurable restRatingPrompt', () => {
  const todayKey = EP.localDateKey();
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.resetTimer({ resetPhase: true });
  EP.renderAll();

  // 1) Zen mode naming & toggle
  assert.equal(getMockEl('focus-mode-label').textContent, 'Zen');
  EP.setFocusMode(true);
  assert.equal(getMockEl('focus-mode-label').textContent, 'Exit Zen');
  EP.setFocusMode(false);
  assert.equal(getMockEl('focus-mode-label').textContent, 'Zen');

  // 2) Clock colon pulse toggles .is-ticking strictly while running (not idle or paused)
  assert.equal(getMockEl('clock-display').classList.contains('is-ticking'), false);
  EP.dispatchTimer('START');
  assert.equal(getMockEl('clock-display').classList.contains('is-ticking'), true);
  EP.pauseTimer();
  assert.equal(getMockEl('clock-display').classList.contains('is-ticking'), false);
  EP.resetTimer({ resetPhase: true });

  // 3) Rest idle -1m/+1m nudges, bounds, live cool-down cue duration/voice sync & hide while active
  assert.equal(EP.takeStandaloneRest(), true);
  assert.equal(getMockEl('btn-rest-nudge-minus').hidden, false);
  assert.equal(getMockEl('btn-rest-nudge-plus').hidden, false);
  assert.equal(EP.stepRest(1), true);
  assert.equal(EP.getState().restMin, 6);
  assert.ok(getMockEl('rest-status-line').textContent.includes('6 quiet minutes'));
  EP.setAppVoice('direct');
  assert.ok(getMockEl('rest-status-line').textContent.includes('Tolerate 6 quiet minutes'));
  EP.setAppVoice('calm');
  EP.setDurations(25, 1);
  assert.equal(getMockEl('btn-rest-nudge-minus').disabled, true);
  assert.equal(getMockEl('btn-rest-nudge-plus').disabled, false);
  assert.ok(getMockEl('rest-status-line').textContent.includes('1 quiet minute'));
  EP.setDurations(25, 60);
  assert.equal(getMockEl('btn-rest-nudge-plus').disabled, true);
  EP.setDurations(25, 5);
  EP.dispatchTimer('START');
  assert.equal(getMockEl('btn-rest-nudge-minus').hidden, true);
  assert.equal(getMockEl('btn-rest-nudge-plus').hidden, true);
  assert.equal(getMockEl('rest-clock-display').classList.contains('is-ticking'), true);
  EP.resetTimer({ resetPhase: true });

  // 4) Configurable restRatingPrompt preference (default true, persisted in extractMeta & sanitizeState, hides strip when false)
  assert.equal(EP.createDefaultState().restRatingPrompt, true);
  assert.equal(EP.sanitizeState({ restRatingPrompt: false }).restRatingPrompt, false);
  assert.equal(EP.sanitizeState({}).restRatingPrompt, true);
  EP.logFocusBlock(todayKey, 25, false, { ts: Date.now() });
  EP.takeStandaloneRest();
  assert.equal(getMockEl('rest-rating-row').hidden, false);
  assert.equal(EP.setRestRatingPrompt(false), true);
  assert.equal(EP.extractMeta(EP.getState()).restRatingPrompt, false);
  assert.equal(getMockEl('rest-rating-row').hidden, true);
  assert.equal(EP.setRestRatingPrompt(true), true);
  assert.equal(getMockEl('rest-rating-row').hidden, false);

  EP.resetTimer({ resetPhase: true });
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('35. va32 Option B Rest Ritual quiet card + Switch drawer & configurable Rest Rituals CRUD', () => {
  const todayKey = EP.localDateKey();
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.resetTimer({ resetPhase: true });
  EP.renderAll();

  // 1) Default state keeps restActivities null (voice-linked) and Switch drawer collapsed
  assert.equal(EP.getState().restActivities, null);
  assert.equal(EP.getRestActivities().length, 5);
  assert.equal(EP.viewUi.restListOpen, false);
  assert.equal(getMockEl('rest-options-list').hidden, true);
  assert.equal(getMockEl('rest-switch-label').textContent, 'Switch (5)');

  // Voice switch updates voice-linked defaults (e.g. Water & Cool vs Water & Cold)
  EP.selectRestActivity(3);
  assert.equal(getMockEl('rest-featured-title').textContent, 'Water & Cool Face Splash');
  EP.setAppVoice('direct');
  assert.equal(getMockEl('rest-featured-title').textContent, 'Water & Cold Face Splash');
  EP.setAppVoice('calm');

  // 2) Toggling Option B inline Switch drawer opens & renders rows
  EP.viewUi.restListOpen = true;
  EP.renderRestView();
  assert.equal(getMockEl('rest-options-list').hidden, false);
  assert.equal(getMockEl('rest-switch-caret').textContent, '▴');
  EP.viewUi.restListOpen = false;
  EP.renderRestView();
  assert.equal(getMockEl('rest-options-list').hidden, true);

  // 3) Custom CRUD: add, edit (incl. title-only with empty desc), reorder, delete (min-1 guard) & clamping
  assert.equal(EP.mutateRestActivities((list) => [...list, { id: 'balcony', title: 'Balcony Air', desc: '' }], 'Added'), true);
  assert.equal(EP.getRestActivities().length, 6);
  assert.equal(getMockEl('rest-switch-label').textContent, 'Switch (6)');
  assert.equal(EP.extractMeta(EP.getState()).restActivities.length, 6);

  // Selecting custom title-only ritual hides empty desc node cleanly
  EP.selectRestActivity(5);
  assert.equal(getMockEl('rest-featured-title').textContent, 'Balcony Air');
  assert.equal(getMockEl('rest-featured-desc').hidden, true);

  // Deleting active last ritual clamps timer.selectedRestIdx & state.lastRestIdx safely
  assert.equal(EP.deleteRestActivity('balcony'), true);
  assert.equal(EP.getRestActivities().length, 5);
  assert.ok(EP.timer.selectedRestIdx >= 0 && EP.timer.selectedRestIdx < 5);
  assert.equal(EP.getState().lastRestIdx, EP.timer.selectedRestIdx);

  // Reduce to 1 ritual: min-1 delete guard blocks removal, disables Switch & Shuffle, auto-collapses drawer
  assert.equal(EP.mutateRestActivities((list) => [list[0]]), true);
  assert.equal(EP.getRestActivities().length, 1);
  assert.equal(EP.deleteRestActivity(EP.getRestActivities()[0].id), false);
  assert.equal(getMockEl('btn-toggle-rest-list').disabled, true);
  assert.equal(getMockEl('btn-shuffle-rest').disabled, true);
  assert.equal(getMockEl('rest-options-list').hidden, true);

  // Sanitization caps at MAX_REST_ACTIVITIES (12), deduplicates IDs, and clamps lastRestIdx
  const many = Array.from({ length: 15 }, (_, i) => ({ id: 'dup', title: `Ritual ${i + 1}`, desc: '' }));
  const cleanMany = EP.sanitizeRestActivities(many);
  assert.equal(cleanMany.length, EP.MAX_REST_ACTIVITIES);
  assert.equal(new Set(cleanMany.map((r) => r.id)).size, EP.MAX_REST_ACTIVITIES);
  const sClamped = EP.sanitizeState({ restActivities: [{ id: 'only', title: 'Breathe' }], lastRestIdx: 9 });
  assert.equal(sClamped.lastRestIdx, 0);

  // 4) Reset back to voice default restores restActivities: null & 5 items
  assert.equal(EP.resetRestActivitiesToDefault(), true);
  assert.equal(EP.getState().restActivities, null);
  assert.equal(EP.getRestActivities().length, 5);
  assert.equal(getMockEl('btn-toggle-rest-list').disabled, false);

  // 5) Read-only mode blocks mutations cleanly
  const origGetMode = EP.storage.getMode;
  EP.storage.getMode = () => 'readonly';
  try {
    assert.equal(EP.mutateRestActivities((list) => [...list, { id: 'x', title: 'Blocked', desc: '' }]), false);
    assert.equal(EP.deleteRestActivity('pace'), false);
    assert.equal(EP.resetRestActivitiesToDefault(), false);
  } finally {
    EP.storage.getMode = origGetMode;
  }

  EP.resetTimer({ resetPhase: true });
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('36. va33 Design & Atmosphere upgrades (A-E): persisted designCraft toggles, html.fx-* flags, Focus Veil, Rest Decompression, Horizon ticks & Floor Ignition', () => {
  const todayKey = EP.localDateKey();
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.resetTimer({ resetPhase: true });
  EP.renderAll();

  // 1) Both configurable toggles (atmosphere & veil) default to true, apply html.fx-* classes, and sanitize cleanly (ignoring legacy depth/motion/decompression)
  deepEq(EP.getDesignCraft(EP.getState()), { atmosphere: true, veil: true });
  deepEq(EP.sanitizeDesignCraft({ depth: false, decompression: false, atmosphere: false, veil: 'invalid' }), { atmosphere: false, veil: true });
  const rootEl = ctx.document.documentElement;
  for (const k of EP.DESIGN_CRAFT_KEYS) assert.equal(rootEl.classList.contains(`fx-${k}`), true);

  // 2) Focus Veil activates .is-veiled + promotes #focus-intent-pin while running; lifts on pause
  EP.getState().intentText = 'Draft section 2';
  EP.dispatchTimer('START');
  assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), true);
  assert.equal(getMockEl('focus-intent-pin').hidden, false);
  assert.equal(getMockEl('focus-intent-pin').textContent, 'Draft section 2');
  assert.equal(getMockEl('progress-fill').classList.contains('is-active-fill'), true);
  assert.equal(getMockEl('focus-horizon-ticks').dataset.mins, '25');

  // Disabling Veil live removes .is-veiled and hides pin immediately while keeping other 4 flags on
  assert.equal(EP.setDesignCraft('veil', false), true);
  assert.equal(rootEl.classList.contains('fx-veil'), false);
  assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), false);
  assert.equal(getMockEl('focus-intent-pin').hidden, true);
  assert.equal(EP.extractMeta(EP.getState()).designCraft.veil, false);
  assert.equal(EP.setDesignCraft('veil', true), true);
  assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), true);
  EP.pauseTimer();
  assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), false);
  assert.equal(getMockEl('focus-intent-pin').hidden, true);
  EP.resetTimer({ resetPhase: true });

  // 3) Unified Session Veil covers Rest too: activates .is-veiled + body.is-session-veiled & auto-collapses Switch drawer on Start
  EP.takeStandaloneRest();
  EP.viewUi.restListOpen = true;
  EP.renderRestView();
  EP.dispatchTimer('START');
  assert.equal(EP.viewUi.restListOpen, false);
  assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), true);
  assert.equal(ctx.document.body.classList.contains('is-session-veiled'), true);
  assert.equal(getMockEl('rest-horizon-ticks').dataset.mins, '5');
  assert.equal(EP.setDesignCraft('veil', false), true);
  assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), false);
  assert.equal(ctx.document.body.classList.contains('is-session-veiled'), false);
  assert.equal(EP.setDesignCraft('veil', true), true);
  EP.resetTimer({ resetPhase: true });

  // 4) Floor Block Ignition arms on full block only (not partial) and clears after one render
  EP.logFocusBlock(todayKey, 10, false, { isPartial: true, plannedMinutes: 25, ts: Date.now() });
  assert.equal(EP.viewUi.igniteFloorIdx, null);
  EP.logFocusBlock(todayKey, 25, false, { isPartial: false, plannedMinutes: 25, ts: Date.now() });
  assert.equal(EP.viewUi.igniteFloorIdx, 0);
  EP.renderFloorAndStats();
  assert.equal(EP.viewUi.igniteFloorIdx, null);

  // 5) Individual toggles switch both flags off independently; read-only blocks mutations
  assert.equal(EP.setDesignCraft('atmosphere', false), true);
  assert.equal(EP.setDesignCraft('veil', false), true);
  for (const k of EP.DESIGN_CRAFT_KEYS) assert.equal(rootEl.classList.contains(`fx-${k}`), false);
  assert.equal(EP.setDesignCraft('atmosphere', false), false); // no-op guard
  const origGetMode = EP.storage.getMode;
  EP.storage.getMode = () => 'readonly';
  try {
    assert.equal(EP.setDesignCraft('atmosphere', true), false);
    assert.equal(EP.setDesignCraft('veil', true), false);
  } finally {
    EP.storage.getMode = origGetMode;
  }
  assert.equal(EP.setDesignCraft('atmosphere', true), true);
  assert.equal(EP.setDesignCraft('veil', true), true);
  for (const k of EP.DESIGN_CRAFT_KEYS) assert.equal(rootEl.classList.contains(`fx-${k}`), true);

  EP.resetTimer({ resetPhase: true });
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('37. va34 surgical polish: no duplicate Veil intent, live toggle status sync, START interval collapse & pre-va33 backup pref preservation', () => {
  const todayKey = EP.localDateKey();
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.resetTimer({ resetPhase: true });
  EP.renderAll();

  // 1) Under Focus Veil, Block Intent promotes to #focus-intent-pin (.is-intent-pinned) and is NOT duplicated in #status-line
  EP.getState().intentText = 'Draft section 2';
  EP.viewUi.intervalsOpen = true;
  EP.dispatchTimer('START');
  assert.equal(EP.viewUi.intervalsOpen, false);
  assert.equal(getMockEl('focus-intent-pin').hidden, false);
  assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-intent-pinned'), true);
  assert.equal(getMockEl('status-line').textContent.includes('Draft section 2'), false);

  // Toggling Veil OFF live hides pin and restores intent in #status-line immediately; toggling ON removes duplicate again
  assert.equal(EP.setDesignCraft('veil', false), true);
  assert.equal(getMockEl('focus-intent-pin').hidden, true);
  assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-intent-pinned'), false);
  assert.equal(getMockEl('status-line').textContent.includes('Draft section 2'), true);
  assert.equal(EP.setDesignCraft('veil', true), true);
  assert.equal(getMockEl('focus-intent-pin').hidden, false);
  assert.equal(getMockEl('status-line').textContent.includes('Draft section 2'), false);
  EP.resetTimer({ resetPhase: true });

  // 2) Importing an older backup without designCraft or restRatingPrompt preserves current user preferences
  assert.equal(EP.setDesignCraft('atmosphere', false), true);
  assert.equal(EP.setDesignCraft('veil', false), true);
  assert.equal(EP.setRestRatingPrompt(false), true);
  const origConfirm = ctx.window.confirm;
  ctx.window.confirm = () => true;
  try {
    const legacyBackup = JSON.stringify({ version: 1, goals: EP.createDefaultState().goals, days: {}, notes: {} });
    assert.equal(EP.applyBackupJsonText(legacyBackup), true);
    deepEq(EP.getDesignCraft(EP.getState()), { atmosphere: false, veil: false });
    assert.equal(EP.getState().restRatingPrompt, false);
  } finally {
    ctx.window.confirm = origConfirm;
  }

  EP.resetTimer({ resetPhase: true });
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('38. va35 selective native View Transitions (Zen/rail layout, Focus<->Rest phase, Focus<->Insights view) & reduced-motion / modal guards', async () => {
  const todayKey = EP.localDateKey();
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.resetTimer({ resetPhase: true });
  EP.renderAll();

  assert.equal(ctx.document.body.classList.contains('modal-open'), false);
  EP.viewUi.activeView = 'focus';
  EP.viewUi.focusMode = false;

  const flushMicrotasks = () => Promise.resolve().then(() => {});
  const vtCalls = [];
  const origStartVt = ctx.document.startViewTransition;
  const origMatchMedia = ctx.matchMedia;
  const rootEl = ctx.document.documentElement;
  ctx.document.startViewTransition = (cb) => {
    vtCalls.push(rootEl.dataset.vt || '');
    cb();
    return { finished: Promise.resolve() };
  };
  try {
    // 1) Zen toggle uses 'layout' VT
    EP.setFocusMode(true);
    await flushMicrotasks();
    assert.deepEqual(vtCalls.slice(-1), ['layout']);
    assert.equal(rootEl.dataset.vt, undefined);
    EP.setFocusMode(false);
    await flushMicrotasks();

    // 2) Right-panel Hide/Expand uses 'layout' VT
    EP.toggleRailExpanded();
    await flushMicrotasks();
    assert.deepEqual(vtCalls.slice(-1), ['layout']);
    assert.equal(rootEl.dataset.vt, undefined);

    // 3) Focus <-> Rest phase switch uses 'phase' VT and skips redundant CSS .is-morphing
    EP.takeStandaloneRest();
    await flushMicrotasks();
    assert.deepEqual(vtCalls.slice(-1), ['phase']);
    assert.equal(getMockEl('rest-clock-bar').classList.contains('is-morphing'), false);
    EP.returnToFocusView();
    await flushMicrotasks();
    assert.deepEqual(vtCalls.slice(-1), ['phase']);

    // 4) Focus <-> Insights tab switch uses 'view' VT
    EP.setWorkspaceView('insights');
    await flushMicrotasks();
    assert.deepEqual(vtCalls.slice(-1), ['view']);
    EP.setWorkspaceView('focus');
    await flushMicrotasks();
    assert.deepEqual(vtCalls.slice(-1), ['view']);

    // 5) Reduced-motion & open modal cleanly bypass native VT while executing updates synchronously
    const countBefore = vtCalls.length;
    ctx.matchMedia = () => ({ matches: true });
    EP.setFocusMode(true);
    assert.equal(vtCalls.length, countBefore);
    assert.equal(EP.viewUi.focusMode, true);
    ctx.matchMedia = origMatchMedia;

    ctx.document.body.classList.add('modal-open');
    EP.setFocusMode(false);
    assert.equal(vtCalls.length, countBefore);
    assert.equal(EP.viewUi.focusMode, false);
    ctx.document.body.classList.remove('modal-open');
  } finally {
    ctx.document.startViewTransition = origStartVt;
    ctx.matchMedia = origMatchMedia;
  }

  EP.resetTimer({ resetPhase: true });
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('39. va36 unified Session Veil: app-wide body.is-session-veiled scoping across Focus/Rest, Insights lift & Zen return', () => {
  const todayKey = EP.localDateKey();
  EP.setState(EP.createDefaultState());
  EP.setActiveDateKey(todayKey);
  EP.resetTimer({ resetPhase: true });
  EP.renderAll();

  deepEq(EP.DESIGN_CRAFT_KEYS, ['atmosphere', 'veil']);
  assert.equal(ctx.document.body.classList.contains('is-session-veiled'), false);

  // Starting Focus engages body.is-session-veiled on the Focus workspace
  EP.dispatchTimer('START');
  assert.equal(ctx.document.body.classList.contains('is-session-veiled'), true);
  assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), true);

  // Switching to Insights lifts body.is-session-veiled so Insights & topbar stay at 100% brightness
  EP.setWorkspaceView('insights');
  assert.equal(ctx.document.body.classList.contains('is-session-veiled'), false);

  // Returning to Focus (or entering Zen from Insights) re-engages body.is-session-veiled immediately
  EP.setFocusMode(true);
  assert.equal(ctx.document.body.classList.contains('is-session-veiled'), true);
  EP.setFocusMode(false);
  assert.equal(ctx.document.body.classList.contains('is-session-veiled'), true);

  // Pausing lifts Session Veil across both stage and body
  EP.pauseTimer();
  assert.equal(ctx.document.body.classList.contains('is-session-veiled'), false);
  assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), false);

  EP.resetTimer({ resetPhase: true });
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('40. va37 streamlined Settings UI: collapsed-by-default accordions, Edit Rituals auto-expand, module-off collapse, read-only cue locks & close reset', () => {
  EP.setState(EP.createDefaultState());
  EP.renderAll();

  // 1) Normal open starts with both Rest Rituals & Daily Checklist collapsed
  EP.openSettingsModal('prefs');
  assert.equal(EP.settingsUi.ritualsOpen, false);
  assert.equal(EP.settingsUi.cuesOpen, false);
  assert.equal(getMockEl('settings-rituals-body').hidden, true);
  assert.equal(getMockEl('settings-cues-body').hidden, true);
  assert.equal(getMockEl('btn-toggle-settings-cues').disabled, false);

  // Expanding cues via toggleSettingsAccordion() renders body and enforces read-only locks on add/preset controls
  assert.equal(EP.toggleSettingsAccordion('cues'), true);
  assert.equal(getMockEl('settings-cues-body').hidden, false);
  const origGetMode = EP.storage.getMode;
  EP.storage.getMode = () => 'readonly';
  try {
    EP.renderSettingsModal();
    assert.equal(getMockEl('btn-cues-add').disabled, true);
    assert.equal(getMockEl('settings-cue-add-input').readOnly, true);
    assert.equal(getMockEl('btn-cues-preset-calm').disabled, true);
    assert.equal(getMockEl('btn-cues-preset-direct').disabled, true);
  } finally {
    EP.storage.getMode = origGetMode;
  }

  // Disabling cues module auto-collapses & locks the cues accordion
  EP.setRailModule('cues', false);
  assert.equal(EP.settingsUi.cuesOpen, false);
  assert.equal(getMockEl('settings-cues-body').hidden, true);
  assert.equal(getMockEl('btn-toggle-settings-cues').disabled, true);
  EP.closeModal('settings-modal');

  // 2) Opening via Edit Rituals (#settings-ritual-add-title) auto-expands Rest Rituals; closing resets both
  EP.openSettingsModal('prefs', '#settings-ritual-add-title');
  assert.equal(EP.settingsUi.ritualsOpen, true);
  assert.equal(EP.settingsUi.cuesOpen, false);
  assert.equal(getMockEl('settings-rituals-body').hidden, false);
  EP.closeModal('settings-modal');
  assert.equal(EP.settingsUi.ritualsOpen, false);
  assert.equal(EP.settingsUi.cuesOpen, false);

  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('41. va38 app-wide Aa Text Size stepper: sanitizeTextScale, step/reset bounds, pre-paint THEME_HINT_KEY encoding, read-only lock & legacy backup preservation', () => {
  EP.setState(EP.createDefaultState());
  EP.renderAll();

  const rootEl = ctx.document.documentElement;
  const attrs = new Map();
  const origSetAttr = rootEl.setAttribute;
  const origGetAttr = rootEl.getAttribute;
  const origRemAttr = rootEl.removeAttribute;
  rootEl.setAttribute = (k, v) => { attrs.set(k, String(v)); };
  rootEl.getAttribute = (k) => (attrs.has(k) ? attrs.get(k) : null);
  rootEl.removeAttribute = (k) => { attrs.delete(k); };
  try {
    // 1) Sanitization snaps to nearest stop in TEXT_SCALES & defaults to 100
    deepEq(EP.TEXT_SCALES, [90, 95, 100, 110, 120]);
    assert.equal(EP.sanitizeTextScale(undefined), 100);
    assert.equal(EP.sanitizeTextScale(112), 110);
    assert.equal(EP.sanitizeTextScale(80), 90);
    assert.equal(EP.sanitizeTextScale(150), 120);

    // 2) Stepper updates state, meta, data-text-scale, Settings buttons, and THEME_HINT_KEY (preserving :gray suffix)
    EP.openSettingsModal('prefs');
    assert.equal(getMockEl('btn-text-scale-reset').textContent, '100%');
    assert.equal(getMockEl('btn-text-scale-reset').disabled, true);
    assert.equal(EP.stepTextScale(1), true);
    assert.equal(EP.getState().textScale, 110);
    assert.equal(EP.extractMeta(EP.getState()).textScale, 110);
    assert.equal(attrs.get('data-text-scale'), '110');
    assert.equal(getMockEl('btn-text-scale-reset').textContent, '110%');
    assert.equal(getMockEl('btn-text-scale-reset').disabled, false);
    assert.equal(getMockEl('btn-text-scale-reset').classList.contains('is-custom'), true);
    EP.applyThemeSurface('dark', true, 110);
    assert.equal(lsStore.get('ekagrapatta.v1.theme'), 'dark:110:gray');

    // Upper bound clamps cleanly
    assert.equal(EP.stepTextScale(1), true);
    assert.equal(EP.getState().textScale, 120);
    assert.equal(getMockEl('btn-text-scale-inc').disabled, true);
    assert.equal(EP.stepTextScale(1), false);

    // Lower bound clamps cleanly
    assert.equal(EP.setTextScale(90), true);
    assert.equal(getMockEl('btn-text-scale-dec').disabled, true);
    assert.equal(EP.stepTextScale(-1), false);

    // 3) Read-only blocks textScale changes and locks all 3 stepper buttons
    const origGetMode = EP.storage.getMode;
    EP.storage.getMode = () => 'readonly';
    try {
      assert.equal(EP.setTextScale(100), false);
      assert.equal(EP.getState().textScale, 90);
      assert.equal(getMockEl('btn-text-scale-inc').disabled, true);
      assert.equal(getMockEl('btn-text-scale-reset').disabled, true);
    } finally {
      EP.storage.getMode = origGetMode;
    }

    // 4) Legacy backup without textScale preserves user's current textScale
    const origConfirm = ctx.window.confirm;
    ctx.window.confirm = () => true;
    try {
      const legacy = JSON.stringify({ version: 1, goals: EP.createDefaultState().goals, days: {}, notes: {} });
      assert.equal(EP.applyBackupJsonText(legacy), true);
      assert.equal(EP.getState().textScale, 90);
    } finally {
      ctx.window.confirm = origConfirm;
    }

    // Reset back to 100 removes data-text-scale & restores clean theme hint
    assert.equal(EP.setTextScale(100), true);
    assert.equal(attrs.has('data-text-scale'), false);
    EP.applyThemeSurface('light', false, 100);
    assert.equal(lsStore.get('ekagrapatta.v1.theme'), 'light');
    EP.closeModal('settings-modal');
  } finally {
    rootEl.setAttribute = origSetAttr;
    rootEl.getAttribute = origGetAttr;
    rootEl.removeAttribute = origRemAttr;
  }

  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

test('42. va39 Goal Manager & Manual Log read-only locks + ensureWritable parity on setSelectedGoalKind & toggleDomainPosture', () => {
  EP.setState(EP.createDefaultState());
  EP.renderAll();

  const g0 = EP.getState().goals[0];
  const d0 = g0.domains[0];
  EP.gm.selectedGoalId = g0.id;
  EP.gm.creating = false;
  getMockEl('goal-manager-modal').hidden = false;

  const origGetMode = EP.storage.getMode;
  EP.storage.getMode = () => 'readonly';
  try {
    EP.renderGoalManager(true);
    assert.equal(getMockEl('btn-gm-new').disabled, true);
    assert.equal(getMockEl('btn-gm-save').disabled, true);
    assert.equal(getMockEl('gm-edit-kind-goal').disabled, true);
    assert.equal(getMockEl('gm-edit-kind-track').disabled, true);
    assert.equal(getMockEl('gm-edit-name').readOnly, true);
    assert.equal(getMockEl('gm-edit-date').disabled, true);
    assert.equal(getMockEl('gm-add-domain-input').readOnly, true);
    assert.equal(getMockEl('btn-gm-add-domain').disabled, true);

    assert.equal(EP.setSelectedGoalKind('track'), false);
    assert.equal(g0.kind, 'goal');
    assert.equal(EP.toggleDomainPosture(g0.id, d0.id), false);
    assert.equal(d0.defaultPosture, 'seated');

    EP.renderManualLogModal();
    assert.equal(getMockEl('ml-minutes').readOnly, true);
    assert.equal(getMockEl('ml-intent').readOnly, true);
    assert.equal(getMockEl('ml-time').disabled, true);
    assert.equal(getMockEl('btn-ml-save').disabled, true);
  } finally {
    EP.storage.getMode = origGetMode;
    getMockEl('goal-manager-modal').hidden = true;
  }

  // Writable mode unlocks Goal Manager & Manual Log controls cleanly
  getMockEl('goal-manager-modal').hidden = false;
  EP.renderGoalManager(true);
  assert.equal(getMockEl('btn-gm-save').disabled, false);
  assert.equal(getMockEl('gm-edit-name').readOnly, false);
  assert.equal(EP.toggleDomainPosture(g0.id, d0.id), true);
  assert.equal(d0.defaultPosture, 'standing');
  getMockEl('goal-manager-modal').hidden = true;

  EP.renderManualLogModal();
  assert.equal(getMockEl('btn-ml-save').disabled, false);
  assert.equal(getMockEl('ml-minutes').readOnly, false);

  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

for (const { fn } of suite) {
  await fn();
  passed += 1;
}
console.log(`Behavioral JS tests passed: ${passed}/${suite.length}`);
