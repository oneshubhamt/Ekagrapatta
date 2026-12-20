#!/usr/bin/env node
/**
 * Ekagra Patta va20 — Zero-Dependency Behavioral Test Harness (Node 18+)
 * ----------------------------------------------------------------------
 * Loads the compiled dist/epva20.html app script inside an isolated vm context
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
const htmlPath = path.resolve(__dirname, '..', 'dist', 'epva20.html');
const html = fs.readFileSync(htmlPath, 'utf8');

const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(scriptMatches.length, 2, 'Expected 2 <script> blocks in dist/epva20.html');
const appScript = scriptMatches[1][1];

const bootMarker = 'wireEvents();';
const bootIdx = appScript.lastIndexOf(bootMarker);
assert.ok(bootIdx > 0, 'Could not locate bootstrap section in app script');
const coreCode = appScript.slice(0, bootIdx) + `
  globalThis.__EKAGRA__ = {
    APP_VERSION, SCHEMA_VERSION, STORAGE_LOCK_NAME, SYNC_CHANNEL_NAME, SW_TRUSTED_POLICY_NAME, MAX_DOMAINS_PER_GOAL, NOTE_MAX_CHARS, NOTE_WAL_MAX_BYTES,
    parseIsoDate, clampInt, formatBackupFreshness,
    createDefaultState, sanitizeState, sanitizeDay, sanitizeGoals, sanitizeNotes, sanitizeWeekdayFloors, sanitizeFrictionRules, getFrictionRules, getHighFrictionMin, getVoiceCopy, sanitizeRailState, sanitizeRailModules, getRailModules, hasAnyRailModule, isRailExpanded,
    getFloorForDate, buildLedgerDays, computeInsights,
    extractMeta, formatCsvCell, hasEkagraBackupSignature, applyThemeSurface, storage,
    logFocusBlock, adjustFloor, stepWeekdayFloor, resetWeekdayFloors, checkMidnightRollover, viewUi, setRovingFocus,
    timer, startTimer, pauseTimer, resetTimer, restoreLiveTimer, restoreLiveTimerIfUnowned, readLiveTimer, launchRecoverySprint, setSessionRating, addDomainToSelectedGoal, insertScratchStamp, renderDomainAndIntent, renderSessionLog, renderNotesDrawer, renderVoiceCopy, renderHeaderControls, renderClockTick, renderInsightsView, renderAll, formatHeatDaySummary, readLaunchParams, applyLaunchParams, getSwScriptUrl, initPwa, setAppVoice, applyFrictionPreset, deleteFrictionRule, ensureWritable, openSettingsModal, openRestMenuModal, renderStageChrome, renderGuardrails, switchPhase, applyBackupJsonText, recordBackupTimestamp, setRailState, toggleRailExpanded, setRailModule, setPosture, setFocusMode, gm,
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

const MODAL_MOCK_IDS = new Set(['notes-drawer', 'goal-manager-modal', 'manual-log-modal', 'paste-backup-modal', 'recovery-modal', 'settings-modal', 'rest-menu-modal']);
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

test("1. Version lock: APP_VERSION='a20', SCHEMA_VERSION=1", () => {
  assert.equal(EP.APP_VERSION, 'a20');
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
  EP.timer.running = true;
  EP.timer.phase = 'focus';
  assert.equal(EP.restoreLiveTimer(), false);
  assert.equal(EP.timer.phase, 'focus');

  EP.timer.running = false;
  EP.timer.phase = 'rest';
  EP.timer.restDone = true;
  EP.resetTimer({ resetPhase: true });
  assert.equal(EP.timer.phase, 'focus');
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
  getMockEl('notes-drawer').hidden = true;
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
  EP.timer.running = false;
  EP.timer.phase = 'focus';
  EP.timer.remainingSec = 1500;
  EP.timer.totalSec = 1500;
  EP.renderClockTick();
  assert.equal(ctx.document.title, 'Ekagra Patta');

  EP.timer.running = true;
  EP.timer.remainingSec = 1499;
  EP.renderClockTick();
  assert.equal(ctx.document.title, '24:59 · Focus — Ekagra Patta');
  EP.timer.running = false;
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
  getMockEl('settings-modal').hidden = true;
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
    if (EP.timer.running) EP.pauseTimer({ keepLiveTimer: true, statusMsg: 'Paused by remote tab.' });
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
  EP.startTimer();
  assert.equal(EP.timer.running, true);
  assert.equal(channels[0].posted.some((m) => m.type === 'timer-started' && m.phase === 'focus'), true);
  assert.equal(EP.readLiveTimer().tabId, EP.storage.getTabId());
  channels[0].onmessage({ data: { type: 'timer-started', tabId: 'tab_other', phase: 'focus' } });
  assert.equal(remoteTimerEvents.length, 1);
  assert.equal(EP.timer.running, false);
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
  EP.storage.setTimerActiveProvider(() => EP.timer.running);
  EP.resetTimer({ resetPhase: true });
  lsStore.set('ekagrapatta.v1.live', JSON.stringify({
    v: 1, tabId: 'tab_owner', phase: 'focus', endsAt: Date.now() + 300000, totalSec: 1500,
    activeBlockMinutes: 25, isRecoverySprint: false, startedDateKey: '2026-12-20'
  }));
  assert.equal(await EP.restoreLiveTimerIfUnowned(), false);
  assert.equal(EP.timer.running, false);

  // When owning tab is gone (timeout), restoreLiveTimerIfUnowned resumes cleanly
  respondAlive = false;
  const origSetTimeout = ctx.setTimeout;
  ctx.setTimeout = (fn) => { fn(); return 1; };
  try {
    assert.equal(await EP.restoreLiveTimerIfUnowned(), true);
    assert.equal(EP.timer.running, true);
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
    assert.equal(EP.timer.running, false);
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

test('25. Floating Focus-only Rest Menu modal & pruned stage preview state', () => {
  EP.setState(EP.createDefaultState());
  EP.resetTimer({ resetPhase: true });
  getMockEl('rest-menu-modal').hidden = true;

  // 1) In Focus phase, Rest Menu button is visible and openRestMenuModal() opens the floating modal
  EP.renderStageChrome();
  assert.equal(getMockEl('btn-rest-menu').hidden, false);
  assert.equal(getMockEl('view-focus').hidden, false);
  assert.equal(getMockEl('view-rest').hidden, true);

  EP.openRestMenuModal();
  assert.equal(getMockEl('rest-menu-modal').hidden, false);
  assert.equal(getMockEl('view-focus').hidden, false);
  assert.equal(getMockEl('view-rest').hidden, true);
  assert.equal(EP.timer.restPreviewOpen, undefined);

  // 2) Entering Active Rest hides #btn-rest-menu, auto-closes #rest-menu-modal, and refuses to reopen in Rest
  EP.switchPhase('rest', { rotateRest: false, autoStart: false });
  assert.equal(getMockEl('rest-menu-modal').hidden, true);
  assert.equal(getMockEl('btn-rest-menu').hidden, true);
  assert.equal(getMockEl('view-rest').hidden, false);

  EP.openRestMenuModal();
  assert.equal(getMockEl('rest-menu-modal').hidden, true);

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
  assert.equal(getMockEl('rail-body').hidden, true);
  assert.equal(getMockEl('btn-posture-pill').hidden, false); // Visible when collapsed
  assert.equal(getMockEl('lbl-posture-seated').textContent, 'Seated · Desk');

  // Switching to Direct with railState='auto' auto-expands & hides duplicate hero posture pill
  EP.setAppVoice('direct');
  assert.equal(EP.isRailExpanded(EP.getState()), true);
  assert.equal(getMockEl('workspace-grid').classList.contains('is-rail-collapsed'), false);
  assert.equal(getMockEl('rail-body').hidden, false);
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
    getMockEl('settings-modal').hidden = true;
  }

  // Restore defaults
  EP.setState(EP.createDefaultState());
  EP.renderAll();
});

for (const { fn } of suite) {
  await fn();
  passed += 1;
}
console.log(`Behavioral JS tests passed: ${passed}/${suite.length}`);
