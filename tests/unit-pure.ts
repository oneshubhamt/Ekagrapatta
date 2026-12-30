#!/usr/bin/env node
/**
 * Ekagra Patta va156 — Direct Pure-Module TypeScript Unit Test Runner (Node 24+)
 * -----------------------------------------------------------------------------
 * Imports DOM-free pure TS modules directly (01, 02a, 03, 03b, 03c, 04, 05a)
 * using Node 24 native TypeScript stripping + module.registerHooks() for
 * extensionless relative imports. Keeps tests/harness-entry.ts lean for DOM/VM
 * integration suites while exercising pure domain, calendar, selector,
 * analytics, and sparse-storage logic directly without VM bridge overhead.
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { EventId, GoalId, IsoDateKey, RuleId } from '../src/ts/types/index.ts';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.startsWith('.')
      && !specifier.endsWith('.ts')
      && !specifier.endsWith('.js')
      && !specifier.endsWith('.json')
      && context.parentURL?.includes('/src/ts/')
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  }
});

const constants = await import('../src/ts/01-constants.ts');
const utils = await import('../src/ts/02a-utils-pure.ts');
const schema = await import('../src/ts/03-schema.ts');
const calendar = await import('../src/ts/03b-calendar.ts');
const selectors = await import('../src/ts/03c-selectors.ts');
const analytics = await import('../src/ts/04-analytics.ts');
const storageIdb = await import('../src/ts/05a-storage-idb.ts');

const tests: Array<{ name: string; fn: () => void }> = [];
const unit = (name: string, fn: () => void): void => { tests.push({ name, fn }); };

unit('1. 02a-utils-pure: unified 48-char entity IDs, branded maps, narrowed formatters & bounded dateFmtCache', () => {
  assert.equal(utils.ENTITY_ID_MAX_LEN, 48);
  assert.equal(utils.isValidEntityId('goal_primary'), true);
  assert.equal(utils.isValidEntityId('a'.repeat(48)), true);
  assert.equal(utils.isValidEntityId('a'.repeat(49)), false);
  assert.equal(utils.isValidEntityId('bad id'), false);
  assert.equal(utils.isValidEntityId(''), false);
  assert.equal(utils.parseEntityId<GoalId>('goal_1'), 'goal_1');
  assert.equal(utils.parseEntityId<GoalId>('goal:bad'), null);
  assert.equal(utils.parseEntityId<GoalId>('g'.repeat(49)), null);
  const start = utils.formatIsoParts(2026, 12, 28);
  assert.equal(utils.dateKeyOffset(start, 4), '2027-01-01');
  const sample: Partial<Record<IsoDateKey, number>> = { [start]: 42 };
  assert.deepEqual(utils.typedKeys(sample), ['2026-12-28']);
  assert.deepEqual(utils.typedEntries(sample), [['2026-12-28', 42]]);
  assert.deepEqual(utils.typedValues(sample), [42]);
  assert.equal(utils.formatDurationCompact(95), '1h 35m');
  assert.equal(utils.formatFloorRatio(90, 120, 'minutes'), '1h 30m/2h');
  assert.equal(utils.formatFloorOffset(-30, 'minutes'), '−30m');
  assert.equal(utils.convertFloorValue(4, 'blocks', 'minutes', 25, 1), 105);
  assert.equal(utils.slugifyName('Deep Practice & Notes!'), 'deep-practice-notes');
  for (let i = 0; i < 40; i += 1) {
    assert.ok(utils.formatDateLocale(new Date(2026, 11, 28), `probe-${i}`, { month: 'short' }).length > 0);
  }
});

unit('2. 02a-utils-pure: civil date math, leap-year centuries & month-end clamping', () => {
  assert.equal(utils.daysInCivilMonth(2024, 2), 29);
  assert.equal(utils.daysInCivilMonth(2026, 2), 28);
  assert.equal(utils.daysInCivilMonth(2000, 2), 29);
  assert.equal(utils.daysInCivilMonth(1900, 2), 28);
  assert.equal(utils.isValidIsoDate('2024-02-29'), true);
  assert.equal(utils.isValidIsoDate('2026-02-29'), false);
  assert.equal(utils.isValidIsoDate('2000-02-29'), true);
  assert.equal(utils.isValidIsoDate('1900-02-29'), false);
  assert.equal(calendar.addCivilMonthsClamped('2024-01-31', 1), '2024-02-29');
  assert.equal(calendar.addCivilMonthsClamped('2026-01-31', 1), '2026-02-28');
  assert.equal(calendar.addCivilMonthsClamped('2026-01-31', 3), '2026-04-30');
  assert.equal(utils.getCivilWeekday('2026-12-23'), 3);
});

unit('3. 03-schema: DOM-free default state, 48-char NoteKey/friction parity, rhythm week & exhaustive cloning', () => {
  const s = schema.createDefaultState();
  assert.equal(s.clock.version, 6);
  assert.equal(s.device.theme, 'light');
  assert.equal(s.device.grayscale, false);
  assert.equal(s.device.textScale, 100);
  const sDark = schema.createDefaultState({ theme: 'dark', grayscale: true, textScale: 110 });
  assert.equal(sDark.device.theme, 'dark');
  assert.equal(sDark.device.grayscale, true);
  assert.equal(sDark.device.textScale, 110);

  const prof = schema.sanitizeRhythmProfile({
    modeCalc: 'explicit',
    week: { '0': 'rest', '6': 'sprint', '1': 'invalid', '9': 'light' }
  }, 'blocks', false);
  assert.equal(prof.week['0'], 'rest');
  assert.equal(prof.week['6'], 'sprint');
  assert.equal(prof.week['1'], 'standard');

  assert.equal(schema.parseNoteKey('scratch'), 'scratch');
  assert.equal(schema.parseNoteKey('diary:2026-12-28'), 'diary:2026-12-28');
  assert.equal(schema.parseNoteKey('diary:2026-02-30'), null);
  assert.equal(schema.parseNoteKey(`domain:${'d'.repeat(48)}`), `domain:${'d'.repeat(48)}`);
  assert.equal(schema.parseNoteKey(`domain:${'d'.repeat(49)}`), null);
  assert.equal(schema.parseNoteKey(`goal:${'g'.repeat(49)}`), null);
  assert.equal(schema.parseNoteKey('domain:bad space'), null);

  const okRule = 'r'.repeat(48);
  const badRule = 'r'.repeat(49);
  const okRuleId = utils.parseEntityId<RuleId>(okRule);
  assert.ok(okRuleId);
  assert.equal(utils.parseEntityId<RuleId>(badRule), null);
  const day = schema.sanitizeDay({ friction: { [okRule]: true, [badRule]: true } });
  assert.equal(day.friction[okRuleId], true);
  assert.equal(Object.keys(day.friction).length, 1);

  const g0 = s.goals[0];
  assert.ok(g0);
  const clonedGoal = schema.cloneGoal(g0);
  assert.notEqual(clonedGoal, g0);
  assert.equal(clonedGoal.id, g0.id);
  assert.equal(clonedGoal.kind, g0.kind);
  assert.equal(clonedGoal.startDate, null);
  assert.equal(clonedGoal.targetDate, null);

  const evt = schema.sanitizeCalendarEvent({
    id: 'evt_pure_1', title: 'Exam', kind: 'milestone', timeMode: 'point',
    startDate: '2026-12-28', endDate: '2026-12-28', startMin: 540, endMin: null, source: 'local'
  });
  assert.ok(evt);
  const clonedEvt = schema.cloneCalendarEvent(evt);
  assert.notEqual(clonedEvt, evt);
  assert.equal(clonedEvt.timeMode, 'point');
});

unit('4. 03-schema & 05a-storage-idb: strict FocusBlock/RestBlock union sanitization, startAt clamping & sparse round-trip', () => {
  const dk = utils.formatIsoParts(2026, 12, 28);
  const clampedDay = schema.sanitizeDay({
    blocks: [{ id: 'blk_inv', kind: 'focus', state: 'inscribed', startAt: 2000000, endAt: 1000000, actualMin: 15, plannedMin: 15 }]
  });
  const clampedBlk = clampedDay.blocks[0];
  assert.ok(clampedBlk && clampedBlk.kind === 'focus' && clampedBlk.state === 'inscribed');
  assert.equal(clampedBlk.startAt, 1000000);

  const mixDay = schema.sanitizeDay({
    blocks: [
      { id: 'blk_sp_1', kind: 'focus', state: 'bead', goalId: 'goal_primary', domainId: 'dom_pri_core', bucket: 'morning', plannedMin: 25 },
      { id: 'blk_sp_bead_psm', kind: 'focus', state: 'bead', goalId: 'goal_primary', domainId: 'dom_pri_core', bucket: 'evening', plannedStartMin: 600, plannedMin: 25 },
      { id: 'blk_sp_corrupt_anc', kind: 'focus', state: 'anchored', goalId: 'goal_primary', domainId: 'dom_pri_core', plannedMin: 25 },
      { id: 'blk_sp_valid_anc', kind: 'focus', state: 'anchored', goalId: 'goal_primary', domainId: 'dom_pri_core', bucket: 'morning', plannedStartMin: 540, plannedMin: 25 },
      { id: 'blk_sp_rest', kind: 'rest', state: 'inscribed', plannedMin: 5, actualMin: 5, startAt: 1000, endAt: 301000, source: 'timer', intent: 'Walk', goalId: 'ignored', posture: 'standing' }
    ]
  });
  assert.equal(mixDay.blocks.length, 5);
  const [b0, b1, b2, b3, b4] = mixDay.blocks;
  assert.ok(b0 && b0.kind === 'focus' && b0.state === 'bead' && b0.plannedStartMin === null);
  assert.ok(b1 && b1.kind === 'focus' && b1.state === 'bead' && b1.plannedStartMin === null);
  assert.ok(b2 && b2.kind === 'focus' && b2.state === 'bead' && b2.bucket === 'anytime' && b2.plannedStartMin === null);
  assert.ok(b3 && b3.kind === 'focus' && b3.state === 'anchored' && b3.bucket === null && b3.plannedStartMin === 540);
  assert.ok(b4 && b4.kind === 'rest');
  for (const focusKey of ['goalId', 'domainId', 'posture', 'rating', 'bucket', 'plannedStartMin', 'ref']) {
    assert.equal(focusKey in b4, false);
  }

  const sparseDay = storageIdb.extractDay(dk, mixDay);
  const sparseBlocks = sparseDay.blocks || [];
  assert.equal(sparseBlocks.length, 5);
  const sb0 = sparseBlocks[0];
  assert.ok(sb0);
  for (const k of ['startAt', 'endAt', 'actualMin', 'overtimeMin', 'source', 'rating', 'ref', 'intent', 'plannedStartMin']) {
    assert.equal(k in sb0, false);
  }
  const sbRest = sparseBlocks[4];
  assert.ok(sbRest && sbRest.kind === 'rest');
  for (const k of ['goalId', 'domainId', 'posture', 'rating', 'bucket', 'plannedStartMin', 'ref']) {
    assert.equal(k in sbRest, false);
  }
  const rehydratedDay = schema.sanitizeDay(sparseDay);
  assert.equal(rehydratedDay.blocks.length, 5);
  const rb0 = rehydratedDay.blocks[0];
  assert.ok(rb0 && rb0.kind === 'focus' && rb0.state === 'bead' && rb0.bucket === 'morning' && rb0.actualMin === null);
  const rbRest = rehydratedDay.blocks[4];
  assert.ok(rbRest && rbRest.kind === 'rest' && rbRest.actualMin === 5 && !('goalId' in rbRest));
});

unit('5. 03-schema: MAX_CALENDAR_EVENTS overflow cap protects local future milestones over stale .ics imports', () => {
  const overflowList: Record<string, unknown>[] = [];
  for (let i = 0; i < constants.MAX_CALENDAR_EVENTS + 5; i += 1) {
    overflowList.push({
      id: `evt_past_ics_${i}`, title: `Old ICS ${i}`, kind: 'external', timeMode: 'allDay',
      startDate: '2020-01-01', endDate: '2020-01-01', source: 'ics'
    });
  }
  overflowList.push({
    id: 'evt_local_vip', title: 'Local Future Milestone', kind: 'milestone', timeMode: 'allDay',
    startDate: '2028-06-01', endDate: '2028-06-01', source: 'local'
  });
  const cappedCal = schema.sanitizeState({ calendar: overflowList }).calendar;
  assert.equal(Object.keys(cappedCal).length, constants.MAX_CALENDAR_EVENTS);
  const vipId = utils.parseEntityId<EventId>('evt_local_vip');
  assert.ok(vipId && cappedCal[vipId]);
});

unit('6. 03b-calendar: RRULE monthly/yearly/leap/EXDATE expansion, overlap packing & 75-octet UTF-8 .ics folding', () => {
  const monthlyEvt = schema.sanitizeCalendarEvent({
    id: 'evt_m31', title: 'Month-end Review', kind: 'anchor', timeMode: 'allDay',
    startDate: '2024-01-31', endDate: '2024-01-31', startMin: null, endMin: null,
    recurrence: { freq: 'monthly', interval: 1, byWeekday: [], until: '2024-04-30', exDates: ['2024-03-31'] },
    source: 'local'
  });
  assert.ok(monthlyEvt);
  const mOccs = calendar.expandCalendarRange({ [monthlyEvt.id]: monthlyEvt }, utils.formatIsoParts(2024, 1, 1), utils.formatIsoParts(2024, 5, 1));
  assert.deepEqual(mOccs.map((o) => o.occurrenceDate), ['2024-01-31', '2024-02-29', '2024-04-30']);

  const yearlyIcs = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:leap-anniv@ekagra',
    'SUMMARY:Leap Day Check', 'DTSTART;VALUE=DATE:20240229', 'DTEND;VALUE=DATE:20240301',
    'RRULE:FREQ=YEARLY;COUNT=3', 'END:VEVENT', 'END:VCALENDAR'
  ].join('\r\n');
  const yParsed = calendar.parseIcsText(yearlyIcs, 'annual.ics');
  assert.equal(yParsed.events.length, 1);
  const yEvt = yParsed.events[0];
  assert.ok(yEvt && yEvt.recurrence?.freq === 'yearly' && yEvt.recurrence.until === '2026-02-28');
  const yOccs = calendar.expandCalendarRange({ [yEvt.id]: yEvt }, utils.formatIsoParts(2024, 1, 1), utils.formatIsoParts(2027, 12, 31));
  assert.deepEqual(yOccs.map((o) => o.startDate), ['2024-02-29', '2025-02-28', '2026-02-28']);

  const lanes = calendar.packOverlapLanes([
    { startMin: 600, endMin: 660 },
    { startMin: 630, endMin: 700 },
    { startMin: 720, endMin: 750 }
  ]);
  assert.equal(lanes.length, 3);
  assert.equal(lanes[0]?.laneCount, 2);
  assert.equal(lanes[2]?.laneCount, 1);

  const s = schema.createDefaultState();
  const utf8Evt = schema.sanitizeCalendarEvent({
    id: 'evt_utf8_fold', title: 'एकाग्र '.repeat(10).trim(), kind: 'anchor', timeMode: 'interval',
    startDate: '2026-12-07', endDate: '2026-12-07', startMin: 600, endMin: 660, source: 'local'
  });
  assert.ok(utf8Evt);
  s.calendar[utf8Evt.id] = utf8Evt;
  const { ics, count } = calendar.buildIcsExport(s, { includePlanned: false, includeMilestones: false });
  assert.equal(count, 1);
  const rawLines = ics.split('\r\n');
  assert.ok(rawLines.every((l) => Buffer.byteLength(l, 'utf8') <= 75));
  assert.ok(rawLines.some((l) => l.startsWith(' ')));
  const reparsed = calendar.parseIcsText(ics, 'roundtrip.ics');
  assert.equal(reparsed.events.length, 1);
  assert.equal(reparsed.events[0]?.title, utf8Evt.title);
});

unit('7. 03c-selectors: overnight interval day-span clipping, point-event exclusion & DeepReadonly projections', () => {
  const s = schema.createDefaultState();
  const d1 = utils.formatIsoParts(2026, 12, 28);
  const d2 = utils.formatIsoParts(2026, 12, 29);
  const nightEvt = schema.sanitizeCalendarEvent({
    id: 'evt_night_pure', title: 'Overnight Travel', kind: 'blockout', timeMode: 'interval',
    startDate: d1, endDate: d2, startMin: 1320, endMin: 120, source: 'local'
  });
  const ptEvt = schema.sanitizeCalendarEvent({
    id: 'evt_pt_pure', title: 'Cutoff', kind: 'milestone', timeMode: 'point',
    startDate: d2, endDate: d2, startMin: 1020, endMin: null, source: 'local'
  });
  assert.ok(nightEvt && ptEvt);
  s.calendar[nightEvt.id] = nightEvt;
  s.calendar[ptEvt.id] = ptEvt;

  const p1 = selectors.getDayProjection(s, d1);
  const spans1 = selectors.getDaylineEventSpans(s, d1, p1);
  assert.equal(spans1.length, 1);
  assert.equal(spans1[0]?.startMin, 1320);
  assert.equal(spans1[0]?.endMin, 1440);

  const p2 = selectors.getDayProjection(s, d2);
  const spans2 = selectors.getDaylineEventSpans(s, d2, p2);
  assert.equal(spans2.length, 1);
  assert.equal(spans2[0]?.startMin, 0);
  assert.equal(spans2[0]?.endMin, 120);
  assert.equal(selectors.getDaylinePointMarkers(s, d2, p2).length, 1);
});

unit('8. 04-analytics: Insights baselines, streaks, correlations, staleness & focus quality', () => {
  const s = schema.createDefaultState();
  const dk = utils.formatIsoParts(2026, 12, 28);
  const g0 = selectors.getActiveGoal(s);
  const d0 = selectors.getActiveDomain(s);
  const ts = new Date('2026-12-28T10:00:00').getTime();
  s.days[dk] = schema.sanitizeDay({
    napFree: true,
    headline: 'High clarity morning',
    blocks: [
      { id: 'blk_pure_1', kind: 'focus', state: 'inscribed', goalId: g0.id, domainId: d0.id, plannedMin: 25, startAt: ts - 1500000, endAt: ts, actualMin: 25, posture: 'standing', source: 'timer', rating: 5 },
      { id: 'blk_pure_2', kind: 'focus', state: 'bead', goalId: g0.id, domainId: d0.id, bucket: 'afternoon', plannedMin: 30, posture: 'seated' }
    ]
  });
  const ins = analytics.computeInsights(s, '30d', dk, 30);
  assert.equal(ins.rangeKey, '30d');
  assert.equal(ins.totalBlocks, 1);
  assert.equal(ins.totalMinutes, 25);
  assert.equal(ins.focusQuality.avgRating, 5);
  assert.equal(ins.correlations.napFree.days, 1);
  assert.equal(ins.recentHeadlines[0]?.headline, 'High clarity morning');
  assert.equal(ins.staleness.length, g0.domains.length);
  assert.equal(analytics.buildLedgerDays(s, dk).length, 7);
});

unit('9. 01-constants & 05a-storage-idb: satisfies-verified seeds, StorageScope profile sanitization & sparse extractDay', () => {
  assert.equal(constants.APP_VERSION, 'a156');
  assert.equal(constants.REST_ACTIVITIES.length, 5);
  assert.equal(constants.CALM_FRICTION_RULES.length, 7);
  assert.equal(constants.DIRECT_FRICTION_RULES.length, 7);
  assert.equal(constants.STARTER_GOALS.length, 3);

  const workScope = storageIdb.createStorageScope('prof_work-01!@#');
  assert.equal(workScope.profileId, 'prof_work-01');
  assert.equal(workScope.dbName, 'ekagrapatta_db_prof_work-01');
  assert.equal(workScope.liveKey, 'ekagrapatta.v6.prof_work-01.live');
  assert.equal(workScope.devicePrefsKey, 'ekagrapatta.v6.device');
  assert.equal(workScope.profilesKey, 'ekagrapatta.v6.profiles');
  assert.equal(workScope.lockName, 'ekagrapatta.v6.prof_work-01.storage');
  assert.equal(workScope.syncChannelName, 'ekagrapatta.v6.prof_work-01.sync');

  const dk = utils.formatIsoParts(2026, 12, 28);
  const persisted = storageIdb.extractDay(dk, schema.sanitizeDay({ headline: 'Calm focus', updatedAt: 12345 }));
  for (const omitKey of ['dayMode', 'floorLocked', 'floorPinned', 'napFree', 'friction', 'blocks']) {
    assert.equal(omitKey in persisted, false);
  }
  assert.equal(persisted.date, dk);
  assert.equal(persisted.headline, 'Calm focus');
});

unit('10. 05a-storage-idb: ProfileRegistry sanitization, MAX_PROFILES cap, CRUD & IdbTransport.dispose()', () => {
  assert.equal(storageIdb.normalizeProfileId('  Work_01!@# '), 'Work_01');
  assert.equal(storageIdb.normalizeProfileId(123), '');

  const cleanReg = storageIdb.sanitizeProfileRegistry({
    activeProfileId: 'missing_id',
    profiles: [
      { id: 'work', label: 'Work Profile', email: 'USER@Example.COM', createdAt: 100, lastActiveAt: 200 },
      { id: 'work', label: 'Duplicate ignored', email: 'bad-email' }
    ]
  });
  assert.equal(cleanReg.activeProfileId, '');
  assert.equal(cleanReg.profiles.length, 2);
  assert.equal(cleanReg.profiles[0]?.id, '');
  assert.equal(cleanReg.profiles[0]?.label, 'Default');
  assert.equal(cleanReg.profiles[1]?.id, 'work');
  assert.equal(cleanReg.profiles[1]?.email, 'user@example.com');

  const overflow = Array.from({ length: constants.MAX_PROFILES + 4 }, (_, i) => ({ id: `p_${i}`, label: `P${i}` }));
  const capped = storageIdb.sanitizeProfileRegistry({ profiles: overflow, activeProfileId: 'p_0' });
  assert.equal(capped.profiles.length, constants.MAX_PROFILES);
  assert.equal(capped.profiles[0]?.id, '');

  const regDefault = storageIdb.readProfileRegistry();
  assert.equal(regDefault.activeProfileId, '');
  assert.equal(regDefault.profiles[0]?.id, '');
  storageIdb.writeProfileRegistry(cleanReg);
  assert.equal(storageIdb.renameProfileEntry('!!!', 'Hacked'), false);
  assert.equal(storageIdb.removeProfileEntry('!!!'), false);
  const tr = storageIdb.createIdbTransport(storageIdb.createStorageScope('work'));
  assert.equal(tr.scope.dbName, 'ekagrapatta_db_work');
  tr.dispose();
  tr.ensureDb().then(
    () => { throw new Error('disposed transport must not reopen DB'); },
    (err: unknown) => { assert.ok(String(err).includes('disposed')); }
  );
});

const t0 = Date.now();
for (const tc of tests) tc.fn();
console.log(`Pure TS unit tests passed: ${tests.length}/${tests.length} (${Date.now() - t0}ms)`);
