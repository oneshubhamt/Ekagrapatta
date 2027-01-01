#!/usr/bin/env node
/**
 * Ekagra Patta va184 — Direct Pure-Module TypeScript Unit Test Runner (Node 24+)
 * -----------------------------------------------------------------------------
 * Imports DOM-free pure TS modules directly (core/*, storage/*, and runtime/container)
 * using Node 24 native TypeScript stripping + module.registerHooks() for
 * extensionless relative imports. Keeps tests/harness-entry.ts lean for DOM/VM
 * integration suites while exercising pure domain, calendar, selector,
 * analytics, and sparse-storage logic directly without VM bridge overhead.
 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { EventId, GoalId, IdbCoreSnapshot, IsoDateKey, RuleId } from '../src/ts/types/index.ts';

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

const constants = await import('../src/ts/core/constants.ts');
const utils = await import('../src/ts/core/utils.ts');
const schema = await import('../src/ts/core/schema.ts');
const calendar = await import('../src/ts/core/calendar.ts');
const selectors = await import('../src/ts/core/selectors.ts');
const analytics = await import('../src/ts/core/analytics.ts');
const storageDiag = await import('../src/ts/storage/diagnostics.ts');
const storageScopeMod = await import('../src/ts/storage/scope.ts');
const storageIdb = await import('../src/ts/storage/idb.ts');
const storageRollback = await import('../src/ts/storage/rollback.ts');
const storageDirtyFlush = await import('../src/ts/storage/dirty-flush.ts');
const storageHydrator = await import('../src/ts/storage/windowed-hydrator.ts');
const coreStore = await import('../src/ts/core/store.ts');
const storageRemoteSync = await import('../src/ts/storage/remote-sync.ts');
const runtimeContainer = await import('../src/ts/runtime/container.ts');
const timerFsm = await import('../src/ts/timer/fsm.ts');

const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
const unit = (name: string, fn: () => void | Promise<void>): void => { tests.push({ name, fn }); };

unit('1. core/utils: unified 48-char entity IDs, branded maps, narrowed formatters & bounded dateFmtCache', () => {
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

unit('2. core/utils: civil date math, leap-year centuries & month-end clamping', () => {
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

unit('3. core/schema: DOM-free default state, 48-char NoteKey/friction parity, rhythm week & exhaustive cloning', () => {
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

unit('4. core/schema & storage/idb: strict FocusBlock/RestBlock union sanitization, startAt clamping & sparse round-trip', () => {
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

unit('5. core/schema: MAX_CALENDAR_EVENTS overflow cap protects local future milestones over stale .ics imports', () => {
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

unit('6. core/calendar: RRULE monthly/yearly/leap/EXDATE expansion, overlap packing & 75-octet UTF-8 .ics folding', () => {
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

unit('7. core/selectors: overnight interval day-span clipping, point-event exclusion & DeepReadonly projections', () => {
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

unit('8. core/analytics: Insights baselines, streaks, correlations, staleness & focus quality', () => {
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

unit('9. core/constants & storage/idb: satisfies-verified seeds, StorageScope profile sanitization & sparse extractDay', () => {
  assert.equal(constants.APP_VERSION, 'a184');
  assert.equal(constants.REST_ACTIVITIES.length, 5);
  assert.equal(constants.CALM_FRICTION_RULES.length, 7);
  assert.equal(constants.DIRECT_FRICTION_RULES.length, 7);
  assert.equal(constants.STARTER_GOALS.length, 3);

  const workScope = storageScopeMod.createStorageScope('prof_work-01!@#');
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

unit('10. storage/idb: ProfileRegistry sanitization, MAX_PROFILES cap, CRUD & IdbTransport.dispose()', async () => {
  assert.equal(storageScopeMod.normalizeProfileId('  Work_01!@# '), 'Work_01');
  assert.equal(storageScopeMod.normalizeProfileId(123), '');

  const cleanReg = storageScopeMod.sanitizeProfileRegistry({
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
  const capped = storageScopeMod.sanitizeProfileRegistry({ profiles: overflow, activeProfileId: 'p_0' });
  assert.equal(capped.profiles.length, constants.MAX_PROFILES);
  assert.equal(capped.profiles[0]?.id, '');

  const regDefault = storageScopeMod.readProfileRegistry();
  assert.equal(regDefault.activeProfileId, '');
  assert.equal(regDefault.profiles[0]?.id, '');
  storageScopeMod.writeProfileRegistry(cleanReg);
  assert.equal(storageScopeMod.renameProfileEntry('!!!', 'Hacked'), false);
  assert.equal(storageScopeMod.removeProfileEntry('!!!'), false);
  assert.equal(storageScopeMod.resolveExplicitProfileId(''), '');
  assert.equal(storageScopeMod.resolveExplicitProfileId('work'), 'work');
  assert.equal(storageScopeMod.resolveExplicitProfileId('work!!!'), null);
  // K5: setActiveProfileId() must no-op on unknown valid-syntax ID rather than resetting activeProfileId to ''
  const afterUnknownActive = storageScopeMod.setActiveProfileId('nonexistent_prof');
  assert.equal(afterUnknownActive.activeProfileId, '');
  const tr = storageIdb.createIdbTransport(storageScopeMod.createStorageScope('work'));
  assert.equal(tr.scope.dbName, 'ekagrapatta_db_work');
  tr.dispose();
  await assert.rejects(() => tr.ensureDb(), /disposed/);

  // R1: openDb() onupgradeneeded aborts versionchange tx when transport is disposed mid-open (no empty v6 DB brick)
  const origGlobalIdb = Reflect.get(globalThis, 'indexedDB');
  interface FakeOpenReq {
    result?: unknown;
    transaction?: { abort(): void };
    onupgradeneeded?: () => void;
    onsuccess?: () => void;
    onerror?: () => void;
    error?: Error;
  }
  let txAborted = false;
  const openHolder: { req: FakeOpenReq | null } = { req: null };
  Reflect.set(globalThis, 'indexedDB', {
    open() {
      const req: FakeOpenReq = {
        result: { objectStoreNames: { contains: () => false }, close() {} },
        transaction: { abort() { txAborted = true; } }
      };
      openHolder.req = req;
      return req;
    }
  });
  try {
    const trRace = storageIdb.createIdbTransport(storageScopeMod.createStorageScope('r1_race'));
    const openOutcome = trRace.ensureDb().then(() => null, (err: unknown) => err);
    trRace.dispose();
    const req = openHolder.req;
    assert.ok(req !== null);
    req.onupgradeneeded?.();
    assert.equal(txAborted, true, 'disposed onupgradeneeded must abort versionchange transaction');
    const openErr = await openOutcome;
    assert.ok(openErr instanceof Error && /disposed/.test(openErr.message));
  } finally {
    if (origGlobalIdb === undefined) Reflect.deleteProperty(globalThis, 'indexedDB');
    else Reflect.set(globalThis, 'indexedDB', origGlobalIdb);
  }

  storageDiag.clearDiagnostics();
  for (let i = 0; i < constants.DIAGNOSTIC_LOG_MAX + 5; i += 1) {
    storageDiag.recordDiagnostic('storage', `evt-${i}`, new Error(`err-${i}`));
  }
  const diag = storageDiag.getDiagnostics();
  assert.equal(diag.length, constants.DIAGNOSTIC_LOG_MAX);
  assert.equal(diag[0]?.code, 'evt-5');
  assert.ok(diag[diag.length - 1]?.detail.includes('err-34'));
  // K3: formatDiagnosticDetail never throws on null-prototype / throwing toString / malformed Error and redacts email/JSON
  const nullProto: unknown = Object.create(null);
  storageDiag.recordDiagnostic('storage', 'k3-null-proto', nullProto);
  storageDiag.recordDiagnostic('storage', 'k3-throw-str', { toString() { throw new Error('boom'); } });
  storageDiag.recordDiagnostic('storage', 'k3-pii', new Error('Failed for alice@example.com payload {"secret":"value-123456"}'));
  const k3List = storageDiag.getDiagnostics();
  const piiEntry = k3List.find((d) => d.code === 'k3-pii');
  assert.ok(piiEntry !== undefined);
  assert.equal(piiEntry.detail.includes('alice@example.com'), false);
  assert.equal(piiEntry.detail.includes('[email]'), true);
  assert.equal(piiEntry.detail.includes('secret'), false);
  // BroadcastChannel postSyncMessage auto-recovers closed channels & deduplicates sync-channel-post diagnostics
  storageDiag.clearDiagnostics();
  const origBcGlobal = globalThis.BroadcastChannel;
  let bcCreations = 0;
  let bcPosted = 0;
  class FlakyBroadcastChannel {
    onmessage: ((ev: MessageEvent) => void) | null = null;
    constructor(_name: string) { bcCreations += 1; }
    postMessage(_msg: unknown): void {
      if (bcCreations === 1) throw new Error('Channel is closed');
      bcPosted += 1;
    }
    close(): void {}
  }
  Reflect.set(globalThis, 'BroadcastChannel', FlakyBroadcastChannel);
  const diagTr = storageIdb.createIdbTransport(storageScopeMod.createStorageScope('diag_bc'), 'tab_diag');
  try {
    diagTr.broadcastTimerStart('focus');
    assert.equal(bcCreations, 1);
    assert.equal(bcPosted, 0);
    assert.equal(storageDiag.getDiagnostics().filter((d) => d.code === 'sync-channel-post').length, 1);
    // Next broadcast recreates channel automatically and succeeds
    diagTr.broadcastTimerStart('rest');
    assert.equal(bcCreations, 2);
    assert.equal(bcPosted, 1);
  } finally {
    diagTr.dispose();
    if (origBcGlobal === undefined) Reflect.deleteProperty(globalThis, 'BroadcastChannel');
    else Reflect.set(globalThis, 'BroadcastChannel', origBcGlobal);
  }
  storageDiag.clearDiagnostics();
  assert.equal(storageDiag.getDiagnostics().length, 0);
});

unit('11. storage/rollback + dirty-flush: atomic slice rollback, DirtyBag helpers & buildIdbCommitBatch', () => {
  const s = schema.createDefaultState();
  const dk = utils.formatIsoParts(2026, 12, 20);
  const origDay = schema.createEmptyDay();
  origDay.headline = 'Original headline';
  s.days[dk] = origDay;
  const origFocusMin = s.config.focusMin;
  const g0 = s.goals[0];
  assert.ok(g0);
  const g0Id = g0.id;
  const origGoalName = g0.name;
  const evId = utils.makeId('evt');
  const origEvt = schema.sanitizeCalendarEvent({ id: evId, title: 'Original Event', startDate: dk });
  assert.ok(origEvt);
  s.calendar[evId] = origEvt;

  const rollback = storageRollback.createSliceRollback(
    s,
    { config: true, workspace: true, local: true, dayKey: dk, goalId: g0Id, calendarId: evId },
    dk
  );
  s.config.focusMin = 50;
  const mutDay = s.days[dk];
  assert.ok(mutDay);
  mutDay.headline = 'Corrupted';
  g0.name = 'Corrupted Goal';
  const mutEvt = s.calendar[evId];
  assert.ok(mutEvt);
  mutEvt.title = 'Corrupted Event';
  rollback();
  assert.equal(s.config.focusMin, origFocusMin);
  assert.equal(s.days[dk]?.headline, 'Original headline');
  assert.equal(s.goals[0]?.name, origGoalName);
  assert.equal(s.calendar[evId]?.title, 'Original Event');

  const clonedCfg = storageRollback.cloneConfigSnapshot(s.config);
  clonedCfg.focusMin = 99;
  assert.equal(s.config.focusMin, origFocusMin);
  const curDay = s.days[dk];
  assert.ok(curDay);
  const clonedDay = storageRollback.cloneDaySnapshot(curDay);
  clonedDay.headline = 'Mutated clone';
  assert.equal(s.days[dk]?.headline, 'Original headline');
  const restBlk = {
    id: utils.makeId('blk'), kind: 'rest' as const, state: 'inscribed' as const,
    intent: 'Walk', plannedMin: 5, startAt: 1000, endAt: 2000, actualMin: 5, source: 'timer' as const
  };
  assert.deepEqual(storageRollback.cloneBlockSnapshot(restBlk), restBlk);

  const bag = storageDirtyFlush.createEmptyDirtyBag();
  assert.equal(storageDirtyFlush.hasDirtyBag(bag), false);
  bag.config = true;
  bag.days.add(dk);
  bag.goals.add(g0Id);
  assert.equal(storageDirtyFlush.hasDirtyBag(bag), true);
  const { batch, changedSummary } = storageDirtyFlush.buildIdbCommitBatch(s, bag, null);
  assert.equal(changedSummary.config, true);
  assert.deepEqual(changedSummary.days, [dk]);
  assert.deepEqual(changedSummary.goals, [g0Id]);
  assert.ok(batch.config !== null);
  assert.equal(batch.days.length, 1);
  assert.equal(batch.goals.length, 1);
  storageDirtyFlush.clearDirtyBag(bag);
  assert.equal(storageDirtyFlush.hasDirtyBag(bag), false);
});

unit('12. storage/windowed-hydrator + remote-sync: chunked older-day sanitization, targeted patch & full reload', async () => {
  const cutoff = utils.formatIsoParts(2026, 12, 10);
  const olderRaw: Record<string, unknown> = {
    '2026-11-01': { headline: 'Older 1', blocks: [] },
    '2026-12-05': { headline: 'Older 2', blocks: [] },
    '2026-12-10': { headline: 'At cutoff (excluded)', blocks: [] },
    'not-a-date': { headline: 'Invalid', blocks: [] }
  };
  let yields = 0;
  const rows = await storageHydrator.hydrateOlderDaysLoop(
    olderRaw,
    cutoff,
    () => false,
    () => false,
    async () => { yields += 1; }
  );
  assert.ok(rows !== null);
  assert.equal(rows.length, 2);
  assert.equal(rows.some(([k]) => k === '2026-11-01'), true);
  assert.equal(rows.some(([k]) => k === '2026-12-05'), true);
  assert.equal(yields, 0);

  const cancelled = await storageHydrator.hydrateOlderDaysLoop(olderRaw, cutoff, () => true, () => false, async () => {});
  assert.equal(cancelled, null);

  const cur = schema.createDefaultState();
  cur.clock.seq = 1;
  const revs = { days: 0, goals: 0, calendar: 0, config: 0, workspace: 0, device: 0, local: 0 };
  const appliedNotes: Array<[string, unknown]> = [];
  const dk = utils.formatIsoParts(2026, 12, 20);
  const patchRes = storageRemoteSync.applyRemoteTargetedPatch(
    cur,
    {
      clock: { version: 6, seq: 2, updatedAt: 5000, notesUpdatedAt: 100 },
      config: { ...cur.config, focusMin: 35 },
      workspace: null,
      local: { ...cur.local, intentText: 'Synced intent' },
      goals: [],
      days: [[dk, { headline: 'Synced day', blocks: [] }]],
      calendar: [],
      notes: [['scratch', { body: 'remote note', updatedAt: 100 }]]
    },
    { config: true, workspace: false, local: false, goals: [], deletedGoals: [], days: [dk], deletedDays: [], calendar: [], deletedCalendar: [] },
    2,
    revs,
    (notes) => { appliedNotes.push(...notes); }
  );
  assert.deepEqual(patchRes.delDays, []);
  assert.equal(cur.clock.seq, 2);
  assert.equal(cur.config.focusMin, 35);
  assert.equal(cur.days[dk]?.headline, 'Synced day');
  assert.equal(revs.config, 1);
  assert.equal(revs.days, 1);
  assert.equal(revs.local, 1);
  assert.equal(appliedNotes.length, 1);

  const snap: IdbCoreSnapshot = {
    clock: { version: 6, seq: 3, updatedAt: 9000, notesUpdatedAt: 100 },
    config: { ...cur.config, focusMin: 40 },
    workspace: { ...cur.workspace },
    local: { ...cur.local },
    goals: [...cur.goals],
    days: Object.fromEntries(Object.entries(cur.days)),
    calendar: Object.fromEntries(Object.entries(cur.calendar)),
    windowedDays: false,
    daysCutoff: null
  };
  const assembled = storageRemoteSync.assembleSnapshotRaw(snap, cur.device);
  assert.ok(utils.isRecord(assembled['clock']));
  assert.equal(assembled['clock']['seq'], 3);
  const reloaded = storageRemoteSync.applyRemoteFullReload(cur, snap, false, false);
  assert.ok(reloaded !== null);
  assert.equal(reloaded.next.config.focusMin, 40);
});


unit('13. runtime/container: concurrent isolated AppRuntime instances share zero mutable state, revisions, UI, timer, or caches', async () => {
  const prodFocusBefore = coreStore.state.config.focusMin;
  const scopeA = storageScopeMod.createStorageScope('alpha');
  const scopeB = storageScopeMod.createStorageScope('beta');
  assert.throws(() => runtimeContainer.createIsolatedAppRuntime(scopeA), /IsolatedTimerFactory required/);
  const rtA = runtimeContainer.createIsolatedAppRuntime(scopeA, { isolatedTimerFactory: timerFsm.createIsolatedTimerAdapter });
  const rtB = runtimeContainer.createIsolatedAppRuntime(scopeB, { isolatedTimerFactory: timerFsm.createIsolatedTimerAdapter });
  try {
    assert.equal(rtA.isolated, true);
    assert.equal(rtB.isolated, true);
    assert.equal(rtA.scope.profileId, 'alpha');
    assert.equal(rtB.scope.profileId, 'beta');
    assert.notEqual(rtA.storage, rtB.storage);
    assert.notEqual(rtA.noteRepo, rtB.noteRepo);
    assert.notEqual(rtA.store.getState(), rtB.store.getState());
    assert.notEqual(rtA.store.getState(), coreStore.state);

    const dayA = utils.formatIsoParts(2026, 12, 24);
    const dayB = utils.formatIsoParts(2026, 12, 25);

    // Pre-hydrate 'init' mode blocks persistence mutations safely until hydrate() settles
    assert.equal(rtA.storage.getMode(), 'init');
    assert.equal(rtA.storage.mutateConfig((d) => { d.config.focusMin = 45; }), false);
    assert.equal(rtA.storage.mutateDay(dayA, (day) => { day.headline = 'Blocked pre-hydrate'; }), false);
    assert.equal(rtA.noteRepo.save('scratch', 'Blocked note'), false);
    assert.equal(rtA.store.getState().config.focusMin, 25);
    assert.equal(rtA.storage.getRev('config'), 0);

    await rtA.storage.hydrate();
    await rtB.storage.hydrate();
    storageDiag.clearDiagnostics();
    assert.equal(rtA.storage.getMode(), 'unavailable');
    assert.equal(rtA.storage.mutateConfig((d) => { d.config.focusMin = 45; }), true);
    assert.equal(rtA.storage.mutateDay(dayA, (day) => { day.headline = 'Alpha deep work'; }), true);
    assert.equal(rtA.noteRepo.save('scratch', 'Alpha scratch note'), true);
    rtA.store.setActiveDateKey(dayA);
    rtA.ui.setShellState({ activeView: 'plan' });
    rtA.timer.patch({ phase: 'focus', status: 'running', accumulatedMs: 60000, segmentStartedAt: 1000 });

    // Zero cross-bleed into rtB or production core/store singleton
    assert.equal(rtA.store.getState().config.focusMin, 45);
    assert.equal(rtB.store.getState().config.focusMin, 25);
    assert.equal(coreStore.state.config.focusMin, prodFocusBefore);
    assert.equal(rtA.storage.getRev('config'), 1);
    assert.equal(rtA.storage.getRev('days'), 1);
    assert.equal(rtB.storage.getRev('config'), 0);
    assert.equal(rtB.storage.getRev('days'), 0);
    assert.equal(rtA.store.getState().days[dayA]?.headline, 'Alpha deep work');
    assert.equal(rtB.store.getState().days[dayA], undefined);
    assert.equal(rtA.noteRepo.hasKey('scratch'), true);
    assert.equal(rtB.noteRepo.hasKey('scratch'), false);
    assert.equal(rtA.store.getActiveDateKey(), dayA);
    assert.notEqual(rtB.store.getActiveDateKey(), dayA);
    assert.equal(rtA.ui.shellUi.activeView, 'plan');
    assert.equal(rtB.ui.shellUi.activeView, 'focus');
    assert.equal(rtA.timer.isRunning(), true);
    assert.equal(rtB.timer.isIdle(), true);

    // Independent mutation in rtB does not disturb rtA
    assert.equal(rtB.storage.mutateConfig((d) => { d.config.focusMin = 50; }), true);
    assert.equal(rtB.storage.mutateDay(dayB, (day) => { day.headline = 'Beta research'; }), true);
    assert.equal(rtA.store.getState().config.focusMin, 45);
    assert.equal(rtB.store.getState().config.focusMin, 50);
    assert.equal(rtA.store.getState().days[dayB], undefined);
    assert.equal(rtB.store.getState().days[dayB]?.headline, 'Beta research');

    // Independent cache registries & resetForProfileSwitch() isolation
    let resetsA = 0;
    let resetsB = 0;
    rtA.caches.register(() => { resetsA += 1; });
    rtB.caches.register(() => { resetsB += 1; });
    // K12: isolated timer shares buildTimerState() clamping/validation & resetPhase invariants
    rtA.timer.patch({ phase: 'focus', status: 'running', accumulatedMs: -500, startedDateKey: utils.formatIsoParts(2026, 12, 24), lastLoggedDayKey: dayA, selectedRestIdx: 2 });
    assert.equal(rtA.timer.getState().accumulatedMs, 0);
    assert.equal(rtA.timer.getState().startedDateKey, dayA);
    rtA.timer.reset({ resetPhase: true });
    assert.equal(rtA.timer.getState().lastLoggedDayKey, null);
    assert.equal(rtA.timer.getState().selectedRestIdx, 0);
    assert.throws(() => runtimeContainer.createAppRuntime(scopeA), /createIsolatedAppRuntime/);

    rtA.resetForProfileSwitch();
    assert.equal(resetsA, 1);
    assert.equal(resetsB, 0);
    assert.equal(rtA.timer.isIdle(), true);
    assert.equal(rtB.store.getState().config.focusMin, 50);

    // Throwing isolated cache resetter & runtime reset hook are isolated and recorded in diagnostics
    storageDiag.clearDiagnostics();
    const offBadIsoCache = rtA.caches.register(() => { throw new Error('boom-iso-cache'); });
    const offBadResetHook = runtimeContainer.registerRuntimeResetHook('test-bad-hook', () => {
      throw new Error('boom-reset-hook');
    }, 'profile-switch');
    const boundRt = runtimeContainer.createAppRuntime();
    try {
      rtA.caches.resetAll();
      boundRt.resetForProfileSwitch();
      const diags = storageDiag.getDiagnostics();
      assert.ok(diags.some((d) => d.area === 'runtime' && d.code === 'isolated-cache-reset-failed'));
      assert.ok(diags.some((d) => d.area === 'runtime' && d.code === 'reset-hook-failed'));
    } finally {
      offBadIsoCache();
      offBadResetHook();
      storageDiag.clearDiagnostics();
    }
  } finally {
    rtA.dispose();
    rtB.dispose();
  }
});

unit('14. timer/fsm: all 8 TimerState variants, recovery preservation, elapsed math, 10%-80% partial thresholds, tick classification & snapshot parser', () => {
  const dayIso = utils.formatIsoParts(2026, 12, 28);
  const s = schema.createDefaultState();

  // 1) All 8 TimerState variants via buildTimerState()
  const fIdle = timerFsm.createInitialTimerState(25, constants.getVoiceCopy('calm').timerInit);
  assert.equal(fIdle.phase, 'focus');
  assert.equal(fIdle.status, 'idle');
  assert.equal(fIdle.mode, 'standard');
  assert.equal(fIdle.targetSec, 1500);
  assert.equal(fIdle.startedDateKey, null);

  const fRun = timerFsm.buildTimerState(fIdle, {
    status: 'running', mode: 'recovery', accumulatedMs: -100, segmentStartedAt: 1000,
    doneArmedUntil: -50, startedDateKey: dayIso, overrideFocusMin: 10, targetSec: 600
  });
  assert.equal(fRun.phase, 'focus');
  assert.equal(fRun.status, 'running');
  assert.equal(fRun.mode, 'recovery');
  assert.equal(fRun.accumulatedMs, 0);
  assert.equal(fRun.doneArmedUntil, 0);
  assert.equal(fRun.startedDateKey, dayIso);
  assert.equal(timerFsm.isTimerStateRunning(fRun), true);
  assert.equal(timerFsm.isTimerStateRecovery(fRun), true);

  // Recovery mode preserved across running -> paused -> overtime, cleared on idle
  const fPaused = timerFsm.buildTimerState(fRun, { status: 'paused', accumulatedMs: 120000 });
  assert.equal(fPaused.status, 'paused');
  assert.equal(fPaused.mode, 'recovery');
  assert.equal(fPaused.segmentStartedAt, 0);
  assert.equal(timerFsm.computeTimerElapsedMs(fPaused, 999999), 120000);

  const fOver = timerFsm.buildTimerState(fPaused, { status: 'overtime', segmentStartedAt: 5000, overtimeChimed: true });
  assert.equal(fOver.status, 'overtime');
  assert.equal(fOver.mode, 'recovery');
  assert.equal(fOver.overtimeChimed, true);
  assert.equal(timerFsm.isTimerStateOvertime(fOver), true);
  assert.equal(timerFsm.computeTimerElapsedMs(fOver, 15000), 130000);

  const fBackIdle = timerFsm.buildTimerState(fOver, { status: 'idle' });
  assert.equal(fBackIdle.mode, 'standard');
  assert.equal(fBackIdle.accumulatedMs, 0);
  assert.equal(fBackIdle.startedDateKey, null);

  // Rest variants force mode='standard', activeBlockId=null, overrideFocusMin=null, doneArmedUntil=0
  const rIdle = timerFsm.buildTimerState(fOver, { phase: 'rest', status: 'idle', targetSec: 300, restDone: false });
  assert.equal(rIdle.phase, 'rest');
  assert.equal(rIdle.status, 'idle');
  assert.equal(rIdle.mode, 'standard');
  assert.equal(rIdle.activeBlockId, null);
  assert.equal(rIdle.overrideFocusMin, null);
  const rRun = timerFsm.buildTimerState(rIdle, { status: 'running', segmentStartedAt: 2000, startedDateKey: dayIso });
  assert.equal(rRun.status, 'running');
  const rPause = timerFsm.buildTimerState(rRun, { status: 'paused', accumulatedMs: 60000 });
  assert.equal(rPause.status, 'paused');
  const rOver = timerFsm.buildTimerState(rPause, { status: 'overtime', segmentStartedAt: 8000, overtimeChimed: true });
  assert.equal(rOver.status, 'overtime');
  assert.equal(rOver.overtimeChimed, true);

  // 2) 10%-80% partial-block finish thresholds
  const evTooShort = timerFsm.evaluateFocusFinishPure(149, 1500, 25);
  assert.equal(evTooShort.canLog, false);
  assert.equal(evTooShort.isPartial, false);
  assert.equal(evTooShort.minutes, 0);

  const evPartial = timerFsm.evaluateFocusFinishPure(150, 1500, 25);
  assert.equal(evPartial.canLog, true);
  assert.equal(evPartial.isPartial, true);
  assert.equal(evPartial.isFull, false);
  assert.equal(evPartial.minutes, 3);

  const evFull = timerFsm.evaluateFocusFinishPure(1200, 1500, 25);
  assert.equal(evFull.canLog, true);
  assert.equal(evFull.isPartial, false);
  assert.equal(evFull.isFull, true);
  assert.equal(evFull.minutes, 20);
  assert.equal(evFull.plannedMinutes, 25);

  // 3) Tick classification & pure patch builders
  assert.equal(timerFsm.classifyTimerTick(fIdle, 5000, 'overtime'), 'idle');
  assert.equal(timerFsm.classifyTimerTick(fRun, 1000 + 300000, 'overtime'), 'tick');
  assert.equal(timerFsm.classifyTimerTick(fRun, 1000 + 600000, 'overtime'), 'enter-overtime');
  assert.equal(timerFsm.classifyTimerTick(fRun, 1000 + 600000, 'auto'), 'auto-finish');
  assert.equal(timerFsm.classifyTimerTick(fOver, 1000 + 999999, 'auto'), 'tick');

  const recPatch = timerFsm.computeRecoveryLaunchPatch(15, dayIso, 'Recovery 15m');
  assert.equal(recPatch.mode, 'recovery');
  assert.equal(recPatch.targetSec, 900);
  assert.equal(recPatch.startedDateKey, dayIso);
  assert.equal(timerFsm.getRestCueTextPure('calm', 1).includes('1 quiet minute'), true);
  assert.equal(timerFsm.getRestCueTextPure('direct', 5).includes('5 quiet minutes'), true);

  // 4) Live snapshot parser rejects idle/wrong-schema and accepts running/overtime/paused (K1)
  assert.equal(timerFsm.parseLiveTimerSnapshot({ v: 6, phase: 'focus', status: 'idle', targetSec: 1500, accumulatedMs: 0, segmentStartedAt: 1000 }, 6), null);
  const pausedSnap = timerFsm.parseLiveTimerSnapshot({ v: 6, phase: 'focus', status: 'paused', targetSec: 1500, accumulatedMs: 500, segmentStartedAt: 0, pausedAt: 1700000000000 }, 6);
  assert.ok(pausedSnap !== null);
  assert.equal(pausedSnap.status, 'paused');
  assert.equal(pausedSnap.accumulatedMs, 500);
  assert.equal(pausedSnap.segmentStartedAt, 0);
  assert.equal(pausedSnap.pausedAt, 1700000000000);
  assert.equal(timerFsm.parseLiveTimerSnapshot({ v: 5, phase: 'focus', status: 'running', targetSec: 1500, accumulatedMs: 0, segmentStartedAt: 1000 }, 6), null);
  const validSnap = timerFsm.parseLiveTimerSnapshot({
    v: 6, tabId: 'tab_1', phase: 'focus', mode: 'recovery', status: 'overtime',
    targetSec: 600, accumulatedMs: 610000, segmentStartedAt: 1000, overtimeChimed: true, startedDateKey: dayIso
  }, 6);
  assert.ok(validSnap !== null);
  assert.equal(validSnap.mode, 'recovery');
  assert.equal(validSnap.status, 'overtime');
  // MINOR #12: parseLiveTimerSnapshot clamps extreme targetSec to <= 240*60
  const hugeSnap = timerFsm.parseLiveTimerSnapshot({
    v: 6, tabId: 'tab_1', phase: 'focus', status: 'running',
    targetSec: 999999, accumulatedMs: 0, segmentStartedAt: 1000
  }, 6);
  assert.equal(hugeSnap?.targetSec, 240 * 60);
  // K14: createIsolatedTimerAdapter aligns reset() & detachForProfileSwitch() with bound timer semantics
  const isoS = schema.createDefaultState();
  isoS.config.voice = 'direct';
  isoS.local.lastRestIdx = 2;
  const isoTimer = timerFsm.createIsolatedTimerAdapter(() => isoS, () => dayIso);
  assert.equal(isoTimer.getState().statusMsg, constants.getVoiceCopy('direct').timerInit);
  isoTimer.patch({ phase: 'rest', status: 'running', segmentStartedAt: 1000, startedDateKey: dayIso, selectedRestIdx: 1 });
  isoTimer.reset({ resetPhase: true });
  assert.equal(isoTimer.getState().selectedRestIdx, 2);
  assert.equal(isoTimer.getState().statusMsg, 'Timer reset.');
  isoTimer.detachForProfileSwitch();
  assert.equal(isoTimer.getState().statusMsg, constants.getVoiceCopy('direct').timerInit);
  // MINOR #1: createSliceRollback with snapCalendar: true + calendarIds rolls back unlisted calendar mutations too
  const rbState = schema.createDefaultState();
  const c1 = utils.makeId('evt');
  const c2 = utils.makeId('evt');
  const e1 = schema.sanitizeCalendarEvent({ id: c1, title: 'One', startDate: dayIso, endDate: dayIso, timeMode: 'allDay' });
  const e2 = schema.sanitizeCalendarEvent({ id: c2, title: 'Two', startDate: dayIso, endDate: dayIso, timeMode: 'allDay' });
  assert.ok(e1 && e2);
  rbState.calendar[c1] = e1;
  rbState.calendar[c2] = e2;
  const undoCal = storageRollback.createSliceRollback(rbState, { calendarIds: [c1], snapCalendar: true }, null);
  delete rbState.calendar[c2];
  undoCal();
  assert.ok(rbState.calendar[c2] !== undefined);
  assert.equal(timerFsm.resolveTimerVoiceSyncPatch(fIdle, { ...s, config: { ...s.config, voice: 'direct' } })?.statusMsg, constants.getVoiceCopy('direct').timerInit);
});

const t0 = Date.now();
for (const tc of tests) await tc.fn();
console.log(`Pure TS unit tests passed: ${tests.length}/${tests.length} (${Date.now() - t0}ms)`);
