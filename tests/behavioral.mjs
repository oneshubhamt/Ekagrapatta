#!/usr/bin/env node
/**
 * Anchor v20 — Zero-Dependency Behavioral Test Harness (Node 18+)
 * ----------------------------------------------------------------
 * Loads the compiled dist/afv20.html app script inside an isolated vm context
 * with minimal DOM/localStorage mocks and verifies core runtime behaviors:
 *   - Clean v16 schema sanitization & weekday floor templates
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
const htmlPath = path.resolve(__dirname, '..', 'dist', 'afv20.html');
const html = fs.readFileSync(htmlPath, 'utf8');

const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(scriptMatches.length, 2, 'Expected 2 <script> blocks in dist/afv20.html');
const appScript = scriptMatches[1][1];

const bootMarker = 'wireEvents();';
const bootIdx = appScript.lastIndexOf(bootMarker);
assert.ok(bootIdx > 0, 'Could not locate bootstrap section in app script');
const coreCode = appScript.slice(0, bootIdx) + `
  globalThis.__ANCHOR__ = {
    APP_VERSION, SCHEMA_VERSION, WEEKDAYS,
    createDefaultState, createEmptyDay, sanitizeState, sanitizeDay, sanitizeWeekdayFloors,
    getFloorForDate, getDayReadOnly, ensureDay, getActiveGoal, getActiveDomain,
    computePercentile, buildLedgerDays, computeInsights,
    extractMeta, extractDay, formatCsvCell, buildCsvExport,
    logFocusBlock, adjustFloor, stepWeekdayFloor, resetWeekdayFloors,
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

const domMap = new Map();
const getMockEl = (id) => {
  if (!domMap.has(id)) domMap.set(id, makeEl(id));
  return domMap.get(id);
};

const ctx = {
  console, Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise,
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
    querySelectorAll: () => [],
    addEventListener() {}
  },
  navigator: {},
  HTMLElement: function HTMLElement() {},
  URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
  Blob: function Blob(parts) { this.parts = parts; },
  window: null
};
ctx.window = ctx;
ctx.globalThis = ctx;

vm.runInNewContext(coreCode, ctx);
const A = ctx.__ANCHOR__;
assert.ok(A, 'Test harness export failed to mount');

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
}

test('1. Version lock: APP_VERSION=20, SCHEMA_VERSION=16', () => {
  assert.equal(A.APP_VERSION, 20);
  assert.equal(A.SCHEMA_VERSION, 16);
});

test('2. sanitizeWeekdayFloors & getFloorForDate resolution', () => {
  const clean = A.sanitizeWeekdayFloors({ '0': 2, '6': 5.6, '1': 0, '9': 4, '3': 'bad' });
  assert.deepEqual(clean, { '0': 2, '6': 6 });
  const s = A.sanitizeState({ dailyFloor: 4, weekdayFloors: { '0': 2, '6': 6 } });
  // 2026-12-19 is Saturday (6), 2026-12-20 is Sunday (0), 2026-12-21 is Monday (1)
  assert.equal(A.getFloorForDate(s, '2026-12-19'), 6);
  assert.equal(A.getFloorForDate(s, '2026-12-20'), 2);
  assert.equal(A.getFloorForDate(s, '2026-12-21'), 4);
  assert.deepEqual(A.extractMeta(s).weekdayFloors, { '0': 2, '6': 6 });
});

test('3. logFocusBlock logs selected active domain & respects weekday floor', () => {
  const s = A.createDefaultState();
  s.weekdayFloors = { '6': 6 };
  s.activeDomainId = s.goals[0].domains[2].id;
  s.posture = 'standing';
  A.setState(s);
  A.setActiveDateKey('2026-12-19');

  A.logFocusBlock('2026-12-19', 30, false, { rating: 5, isManual: true, intent: 'Mock passage', ts: Date.parse('2026-12-19T10:00:00Z') });
  const day = A.getState().days['2026-12-19'];
  assert.equal(day.blocks, 1);
  assert.equal(day.focusMinutes, 30);
  assert.equal(day.standingBlocks, 1);
  assert.equal(day.floor, 6);
  assert.equal(day.sessions[0].domainId, s.goals[0].domains[2].id);
  assert.equal(day.sessions[0].rating, 5);
  assert.equal(day.sessions[0].isManual, true);
});

test('4. computeInsights empty state has zero NaN and calm building defaults', () => {
  const s = A.createDefaultState();
  const ins = A.computeInsights(s, '30d', '2026-12-19', 90);
  assert.equal(ins.totalMinutes, 0);
  assert.equal(ins.usualBand.ready, false);
  assert.equal(ins.usualBand.sampleDays, 0);
  assert.equal(ins.focusQuality.ratedCount, 0);
  assert.equal(ins.focusQuality.avgRating, null);
  assert.equal(ins.weeklyRecap.thisWeek.floorsMet, 0);
  assert.equal(ins.last14Days.length, 14);
  assert.ok(ins.synthesis.text.length > 0);
  // Engaged day with 0 blocks (guardrails checked only) still yields non-empty synthesis
  s.days['2026-12-19'] = A.sanitizeDay({ friction: { bed_out: true }, blocks: 0, focusMinutes: 0 }, 4);
  const insEngaged = A.computeInsights(s, '30d', '2026-12-19', 90);
  assert.equal(insEngaged.engagedDays, 1);
  assert.ok(insEngaged.synthesis.text.includes('Guardrails active'));
});

test('5. computeInsights Weekly Recap, 14d Usual Band (p25-p75), and Focus Quality', () => {
  const s = A.createDefaultState();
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
    s.days[k] = A.sanitizeDay({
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
  const ins = A.computeInsights(s, '30d', '2026-12-19', 90);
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
  assert.equal(ins.focusQuality.bestHour.span, '08:00–10:00');
  assert.equal(ins.focusQuality.byPosture.standing.count, 5);
  assert.equal(ins.focusQuality.byNap.napTaken.count, 1);
});

test('6. formatCsvCell neutralizes spreadsheet formula injection', () => {
  assert.equal(A.formatCsvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
  assert.equal(A.formatCsvCell('+cmd'), `"'+cmd"`);
  assert.equal(A.formatCsvCell('-10'), `"'-10"`);
  assert.equal(A.formatCsvCell('@alert'), `"'@alert"`);
  assert.equal(A.formatCsvCell('say "hi"'), '"say ""hi"""');
});

test('7. stepWeekdayFloor & resetWeekdayFloors update overrides and today cleanly', () => {
  const s = A.createDefaultState();
  A.setState(s);
  A.setActiveDateKey('2026-12-19'); // Saturday (6)
  A.stepWeekdayFloor('6', 2);
  assert.equal(A.getState().weekdayFloors['6'], 6);
  assert.equal(A.getState().days['2026-12-19'].floor, 6);
  A.stepWeekdayFloor('6', -2);
  assert.equal(A.getState().weekdayFloors['6'], undefined);
  A.stepWeekdayFloor('0', -2);
  assert.equal(A.getState().weekdayFloors['0'], 2);
  A.resetWeekdayFloors();
  assert.deepEqual(A.getState().weekdayFloors, {});
  assert.equal(A.getState().days['2026-12-19'].floor, 4);
});

test('8. afv17 payload hydrates losslessly & adjustFloor prunes matching weekday overrides', () => {
  const v17Payload = {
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
  const s = A.sanitizeState(v17Payload);
  assert.deepEqual(s.weekdayFloors, {});
  assert.equal(s.days['2026-12-18'].review, '');
  assert.equal(s.days['2026-12-18'].sessions[0].isManual, false);
  assert.equal(s.days['2026-12-18'].sessions[0].rating, null);
  assert.equal(s.notes.scratch.body, 'Formula check');

  s.weekdayFloors = { '6': 5 }; // Saturday = 5
  A.setState(s);
  A.setActiveDateKey('2026-12-21'); // Monday (1), uses default 4
  A.adjustFloor(1); // default becomes 5 -> redundant Saturday override 5 pruned
  assert.equal(A.getState().dailyFloor, 5);
  assert.deepEqual(A.getState().weekdayFloors, {});
});

test('9. afv20 Insights: single-target drift, New vs Stale, weekdayProfile, domain quality, synthesis', () => {
  const s = A.createDefaultState();
  const parked = s.goals[2];
  const pDom = parked.domains[0];
  s.days['2026-12-19'] = A.sanitizeDay({
    blocks: 1, focusMinutes: 15, standingBlocks: 1, floor: 4, napFree: true,
    review: 'Quick IFoS skim',
    sessions: [{
      ts: new Date('2026-12-19T14:30:00').getTime(), time: '14:30',
      goalId: parked.id, goalName: parked.name, domainId: pDom.id, domainName: pDom.name,
      intent: 'GS skim', minutes: 15, posture: 'standing', isRecovery: false, isManual: false, rating: 4
    }]
  }, 4);
  const ins = A.computeInsights(s, '30d', '2026-12-19', 90);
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

console.log(`Behavioral JS tests passed: ${passed}/${passed}`);
