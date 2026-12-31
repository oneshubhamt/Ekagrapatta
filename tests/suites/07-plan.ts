import type { AnchoredFocusBlock, CalendarEvent, CalendarMap } from '../../src/ts/types/index.ts';
import { asAnchored, asIntervalEvt, asPointEvt, asRaw, asTrack, at, blkId, cycId, evtId, iso, must, seaId } from '../types.ts';
import type { SuiteContext } from '../types.ts';
/**
 * Ekagra Patta — Behavioral Suite: Native Calendar, Plan View & Daily Diary
 */
export function registerSuite({ test, assert, deepEq, withReadOnly, EP, getMockEl, makeEl }: SuiteContext): void {
  function resetPlanUiState() {
    EP.runtime.ui.setPlanUiState({ mode: 'month' });
    EP.runtime.ui.setPlanUiState({ dayTab: 'agenda' });
    EP.runtime.ui.setPlanUiState({ rhythmOpen: false });
    EP.runtime.ui.setPlanUiState({ horizonOpen: true });
    EP.runtime.ui.setPlanUiState({ horizonMonths: 6 });
    EP.runtime.ui.setPlanUiState({ stampMode: null });
    EP.runtime.ui.setPlanUiState({ toolsOpen: false });
    EP.runtime.ui.setPlanUiState({ cursorDateKey: null });
    EP.runtime.ui.setPlanUiState({ selectedDateKey: null });
    EP.runtime.ui.setPlanUiState({ selectedBlockId: null });
    EP.runtime.ui.setPlanUiState({ eventFormOpen: false });
    EP.runtime.ui.setPlanUiState({ evtMoreOpen: false });
    EP.runtime.ui.setPlanUiState({ editingEventId: null });
    EP.runtime.ui.setPlanUiState({ evtDraftGoalId: null });
    EP.runtime.ui.setPlanUiState({ evtRecWeekdays: [] });
    EP.runtime.ui.setPlanUiState({ sketchFormOpen: false });
    EP.runtime.ui.setPlanUiState({ editingBlockId: null });
    EP.runtime.ui.setPlanUiState({ sketchDraftKind: 'anchored' });
    EP.runtime.ui.setPlanUiState({ sketchDraftBucket: 'anytime' });
    EP.runtime.ui.setPlanUiState({ studioPadBeforeMin: 0 });
    EP.runtime.ui.setPlanUiState({ studioPadAfterMin: 0 });
  }

  function seedPlanFixture() {
    const s = EP.createDefaultState();
    const todayKey = EP.localDateKey();
    const tomorrowKey = EP.dateKeyOffset(todayKey, 1);
    const pastKey = EP.dateKeyOffset(todayKey, -2);
    const pastEnd = must(EP.parseIsoDate(pastKey)).getTime() + 11 * 3600000;
    s.days[pastKey] = EP.sanitizeDay({
      headline: 'Calm focused morning',
      blocks: [{
        id: 'blk_past_1', kind: 'focus', state: 'inscribed',
        goalId: at(s.goals, 0).id, domainId: at(at(s.goals, 0).domains, 0).id,
        intent: 'Deep reading', plannedMin: 45, startAt: pastEnd - 45 * 60000, endAt: pastEnd,
        actualMin: 45, posture: 'seated', source: 'timer', rating: 5
      }]
    });
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(todayKey);
    resetPlanUiState();
    EP.setWorkspaceView('focus');
    return { s, todayKey, tomorrowKey, pastKey, pastEnd };
  }

  function resetPlanToFocus() {
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(EP.localDateKey());
    resetPlanUiState();
    EP.setWorkspaceView('focus');
    EP.renderAll();
  }

  test('47a. Plan 3-tab shell, ?view=plan launch param, Month/Week/Day geometry & Day Modes', () => {
    const { todayKey, tomorrowKey, pastKey } = seedPlanFixture();

    assert.equal(EP.runtime.ui.shellUi.activeView, 'focus');
    assert.ok(EP.WORKSPACE_VIEWS.plan);
    assert.ok(EP.WORKSPACE_VIEWS.focus);
    assert.ok(EP.WORKSPACE_VIEWS.insights);

    assert.equal(EP.applyLaunchParams(EP.readLaunchParams('?view=plan')), true);
    assert.equal(EP.runtime.ui.shellUi.activeView, 'plan');
    assert.equal(getMockEl('main-view-plan').hidden, false);
    assert.equal(getMockEl('main-view-focus').hidden, true);

    const grid = EP.getMonthGridDates(todayKey);
    assert.ok(grid.length === 35 || grid.length === 42);
    assert.equal(EP.getWeekDates(todayKey).length, 7);

    assert.equal(EP.setPlanMode('week'), true);
    assert.equal(getMockEl('plan-week-view').hidden, false);
    assert.equal(getMockEl('plan-month-view').hidden, true);
    assert.equal(getMockEl('plan-day-sheet').hidden, false); // Always-open stationary Day Sheet in Week view
    assert.equal(EP.shiftPlanPeriod(1), true);
    assert.equal(EP.jumpPlanToday(), true);

    assert.equal(EP.selectPlanDate(pastKey, true), true);
    assert.equal(EP.runtime.ui.planUi.mode, 'week');
    assert.equal(EP.runtime.ui.planUi.dayTab, 'hours');
    assert.equal(EP.runtime.ui.planUi.selectedDateKey, pastKey);
    assert.equal(getMockEl('plan-day-sheet').hidden, false);
    assert.equal(getMockEl('plan-hours-pane').hidden, false);
    assert.equal(EP.setPlanDayTab('agenda'), true);
    assert.equal(getMockEl('plan-agenda-pane').hidden, false);
    assert.equal(EP.togglePlanRhythmPicker(true), true);
    const rhythmTabLabels = getMockEl('plan-sheet-bar').querySelectorAll('.plan-rhythm-drawer .seg-tab').map((b) => b.textContent);
    deepEq(rhythmTabLabels, ['Standard', 'Sprint', 'Light', 'Rest']);
    assert.equal(EP.togglePlanRhythmPicker(false), false);
    // Zero coerced "false" text nodes inside #plan-sheet-bar when rhythm drawer is closed
    assert.equal(getMockEl('plan-sheet-bar').children.every((ch) => (ch as unknown) !== false && String(ch) !== 'false'), true);

    assert.equal(EP.setDateDayMode(tomorrowKey, 'rest'), true);
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), tomorrowKey).floor, 0);
    assert.equal(EP.setDateDayMode(tomorrowKey, 'light'), true);
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), tomorrowKey).floor, 2);
    assert.equal(EP.selectPlanDate(tomorrowKey, false), true);
    assert.equal(getMockEl('plan-sheet-bar').textContent.includes('Light / Travel'), false);
    assert.ok(getMockEl('plan-sheet-bar').textContent.includes('Light'));
    assert.equal(EP.setDateDayMode(tomorrowKey, 'sprint'), true);
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), tomorrowKey).floor, 6);
    assert.equal(EP.setDateDayMode(tomorrowKey, 'standard'), true);

    assert.equal(EP.setDateDayMode(todayKey, 'rest'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    EP.setWorkspaceView('focus');
    assert.equal(getMockEl('floor-label').textContent, 'Rest Day · 0 Floor');
    assert.equal(getMockEl('btn-floor-inc').disabled, true);
    assert.equal(EP.adjustFloor(1), false);
    assert.equal(EP.setDateDayMode(todayKey, 'standard'), true);
    resetPlanToFocus();
  });

  test('47b. Calendar Event CRUD, .ics/recurrence preservation, overnight clipping & cross-view invalidation', () => {
    const { s, todayKey, tomorrowKey } = seedPlanFixture();
    EP.setWorkspaceView('plan');

    EP.runtime.ui.setPlanUiState({ editingBlockId: blkId('blk_stale') });
    assert.equal(EP.openCalendarEventEditor(null, tomorrowKey), true);
    assert.equal(EP.runtime.ui.planUi.editingBlockId, null);
    getMockEl('plan-evt-title').value = 'Midterm Exam';
    getMockEl('plan-evt-kind').value = 'milestone';
    getMockEl('plan-evt-goal').value = at(s.goals, 0).id;
    getMockEl('plan-evt-start-date').value = tomorrowKey;
    getMockEl('plan-evt-end-date').value = tomorrowKey;
    EP.setPlanEventTimeMode('interval');
    getMockEl('plan-evt-start-time').value = '10:00';
    getMockEl('plan-evt-end-time').value = '12:00';
    assert.equal(EP.saveCalendarEvent(), true);
    const evts = Object.values(EP.runtime.store.getMutableState().calendar);
    assert.equal(evts.length, 1);
    const evt = asIntervalEvt(at(evts, 0));
    assert.equal(evt.title, 'Midterm Exam');
    assert.equal(evt.kind, 'milestone');
    assert.equal(evt.goalId, at(s.goals, 0).id);
    assert.equal(evt.startMin, 600);
    assert.equal(evt.endMin, 720);

    // Edit existing event preserves linked goalId via #plan-evt-goal even under strict real-DOM <select> option validation,
    // plus recurrence & .ics metadata; endMin === 1440 clamps to 23:59
    evt.recurrence = { freq: 'weekly', interval: 1, byWeekday: [2], until: null, exDates: [] };
    evt.source = 'ics';
    evt.externalUid = 'uid-42@cal';
    evt.sourceTag = 'exams.ics';
    evt.timeMode = 'interval';
    evt.endMin = 1440;
    const goalSelEl = getMockEl('plan-evt-goal');
    goalSelEl.replaceChildren();
    delete goalSelEl.dataset['planEvtGoalSig'];
    const origReplace = goalSelEl.replaceChildren;
    let validOpts = new Set(['']);
    let strictVal = '';
    Object.defineProperty(goalSelEl, 'value', {
      configurable: true,
      get() { return strictVal; },
      set(v: unknown) { const sv = String(v ?? ''); strictVal = validOpts.has(sv) ? sv : ''; }
    });
    goalSelEl.replaceChildren = (...nodes) => {
      validOpts = new Set(nodes.map((n) => String((n && typeof n === 'object' && 'value' in n) ? n.value : '')));
      if (!validOpts.has(strictVal)) strictVal = '';
    };
    try {
      assert.equal(EP.openCalendarEventEditor(evt.id), true);
      assert.equal(goalSelEl.value, at(s.goals, 0).id);
      assert.equal(EP.runtime.ui.planUi.evtDraftGoalId, null);
      assert.equal(getMockEl('plan-evt-end-time').value, '23:59');
    } finally {
      goalSelEl.replaceChildren = origReplace;
      delete (goalSelEl as { value?: string }).value;
      goalSelEl.value = strictVal;
    }
    assert.equal(EP.openCalendarEventEditor(evt.id), true);
    getMockEl('plan-evt-title').value = 'Final Exam';
    assert.equal(EP.setPlanEventTimeMode('allDay'), true);
    assert.equal(EP.saveCalendarEvent(), true);
    const edited = must(EP.runtime.store.getMutableState().calendar[evt.id]);
    assert.equal(edited.title, 'Final Exam');
    assert.equal(edited.timeMode, 'allDay');
    assert.equal('allDay' in edited, false);
    assert.equal(edited.startMin, null);
    assert.equal(edited.goalId, at(s.goals, 0).id);
    assert.equal(must(edited.recurrence).freq, 'weekly');
    assert.equal(edited.source, 'ics');
    assert.equal(edited.externalUid, 'uid-42@cal');
    assert.equal(edited.sourceTag, 'exams.ics');

    // Editing an 'external' kind calendar event preserves kind === 'external' & keeps multi-day selection on day 2
    const dayAfter = EP.dateKeyOffset(tomorrowKey, 1);
    edited.kind = 'external';
    edited.startDate = todayKey;
    edited.endDate = dayAfter;
    EP.runtime.ui.setPlanUiState({ selectedDateKey: tomorrowKey });
    assert.equal(EP.openCalendarEventEditor(evt.id), true);
    assert.equal(getMockEl('plan-evt-kind').value, 'external');
    assert.equal(getMockEl('plan-evt-goal').value, at(s.goals, 0).id);
    getMockEl('plan-evt-goal').value = '';
    assert.equal(EP.saveCalendarEvent(), true);
    assert.equal(must(EP.runtime.store.getMutableState().calendar[evt.id]).kind, 'external');
    assert.equal(must(EP.runtime.store.getMutableState().calendar[evt.id]).goalId, null);
    assert.equal(EP.runtime.ui.planUi.selectedDateKey, tomorrowKey);

    // Multi-day overnight timed event clips cleanly on startDate [22:00..24:00] and endDate [00:00..02:00]
    const nightState = EP.createDefaultState();
    const nightEvt: CalendarEvent = {
      id: evtId('evt_night'), title: 'Overnight Travel', kind: 'blockout', timeMode: 'interval',
      startDate: todayKey, endDate: tomorrowKey, startMin: 1320, endMin: 120,
      recurrence: null, goalId: null, source: 'local', externalUid: null, sourceTag: null, updatedAt: Date.now()
    };
    nightState.calendar[nightEvt.id] = nightEvt;
    const spanDay1 = at(EP.getDaylineEventSpans(nightState, todayKey), 0);
    const spanDay2 = at(EP.getDaylineEventSpans(nightState, tomorrowKey), 0);
    assert.equal(spanDay1.startMin, 1320);
    assert.equal(spanDay1.endMin, 1440);
    assert.equal(spanDay2.startMin, 0);
    assert.equal(spanDay2.endMin, 120);

    // Cross-view invalidation between Plan and Focus
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.saveDayHeadlineText(todayKey, 'Edited from Plan', true), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    EP.setWorkspaceView('focus');
    EP.openDaylineComposer(600);
    getMockEl('dl-start-time').value = '10:00';
    getMockEl('dl-duration-min').value = '25';
    getMockEl('dl-intent-input').value = 'Sync test';
    assert.equal(EP.saveDaylineSketch(), true);
    const syncBlk = asAnchored(must(EP.runtime.store.getMutableState().days[todayKey]).blocks.find((b) => b.state === 'anchored'));
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.movePlannedBlock(syncBlk.id, 660), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.resizePlannedBlock(syncBlk.id, 45), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);

    // Timed Point Event (timeMode === 'point'): single clock timestamp, forces endDate === startDate & endMin === null,
    // projects into cues[] and getDaylinePointMarkers() WITHOUT blocking Open Focus Pockets or hatched eventSpans
    assert.equal(EP.openCalendarEventEditor(null, tomorrowKey), true);
    getMockEl('plan-evt-title').value = 'Application Cutoff';
    getMockEl('plan-evt-kind').value = 'milestone';
    getMockEl('plan-evt-goal').value = at(s.goals, 0).id;
    getMockEl('plan-evt-start-date').value = tomorrowKey;
    getMockEl('plan-evt-end-date').value = EP.dateKeyOffset(tomorrowKey, 3);
    assert.equal(EP.setPlanEventTimeMode('point'), true);
    getMockEl('plan-evt-start-time').value = '17:00';
    assert.equal(EP.saveCalendarEvent(), true);
    const ptEvt = asPointEvt(Object.values(EP.runtime.store.getMutableState().calendar).find((e) => e?.title === 'Application Cutoff'));
    assert.ok(ptEvt);
    assert.equal(ptEvt.timeMode, 'point');
    assert.equal(ptEvt.startDate, tomorrowKey);
    assert.equal(ptEvt.endDate, tomorrowKey);
    assert.equal(ptEvt.startMin, 1020);
    assert.equal(ptEvt.endMin, null);
    assert.equal(EP.getDaylineEventSpans(EP.runtime.store.getMutableState(), tomorrowKey).some((sp) => sp.evt.id === ptEvt.id), false);
    const ptProj = EP.getDayProjection(EP.runtime.store.getMutableState(), tomorrowKey);
    assert.ok(ptProj.cues.some((c) => c.kind === 'point' && c.id === ptEvt.id && c.timeMin === 1020));
    const ptMarkers = EP.getDaylinePointMarkers(EP.runtime.store.getMutableState(), tomorrowKey, ptProj);
    assert.equal(ptMarkers.length, 1);
    assert.equal(at(ptMarkers, 0).timeMin, 1020);
    const ptSpans = EP.getDaylineEventSpans(EP.runtime.store.getMutableState(), tomorrowKey, ptProj);
    assert.equal(ptSpans.some((sp) => sp.evt.id === ptEvt.id), false);
    const pocketsWithPt = EP.computeOpenPockets(tomorrowKey, ptProj.day, ptSpans, { startMin: 960, endMin: 1140 }, { focusMin: 25, restMin: 5 });
    assert.equal(pocketsWithPt.length, 1);
    assert.equal(at(pocketsWithPt, 0).startMin, 960);
    assert.equal(at(pocketsWithPt, 0).endMin, 1140);
    assert.ok(EP.renderDaylineSvg({ stateRef: EP.runtime.store.getMutableState(), dateKey: tomorrowKey, projection: ptProj, density: 'ribbon' }));
    assert.ok(EP.renderDaylineSvg({ stateRef: EP.runtime.store.getMutableState(), dateKey: tomorrowKey, projection: ptProj, density: 'studio' }));
    assert.ok(EP.renderDaylineSvg({ stateRef: EP.runtime.store.getMutableState(), dateKey: tomorrowKey, projection: ptProj, density: 'inspector' }));
    // Tapping a point marker shows toast on Focus (openEditorIfWritable=false) and opens editor in Plan (openEditorIfWritable=true)
    assert.equal(EP.inspectDaylinePointMarker(ptEvt.id, false), true);
    assert.ok(getMockEl('toast').textContent.includes('Application Cutoff'));
    assert.equal(EP.inspectDaylinePointMarker(ptEvt.id, true, tomorrowKey), true);
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, true);
    assert.equal(EP.runtime.ui.planUi.evtDraftTimeMode, 'point');
    assert.equal(getMockEl('plan-evt-start-time').value, '17:00');
    assert.equal(getMockEl('plan-evt-end-date-field').hidden, true);
    assert.equal(getMockEl('plan-evt-end-time-field').hidden, true);
    EP.closeCalendarEventEditor();
    assert.equal(EP.runtime.ui.planUi.evtDraftTimeMode, 'interval');
    // RFC 5545 zero-duration .ics import & export round-trip preserves timeMode === 'point', while sub-minute PT30S stays a 1m interval
    const ptExp = EP.buildIcsExport(EP.runtime.store.getMutableState(), { includePlanned: false, includeMilestones: false });
    const ptDateBasic = tomorrowKey.replace(/-/g, '');
    assert.ok(ptExp.ics.includes(`DTSTART:${ptDateBasic}T170000`));
    assert.ok(ptExp.ics.includes(`DTEND:${ptDateBasic}T170000`));
    const zeroDurIcs = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT', 'UID:pt-same-end@test', 'SUMMARY:Gate Closes', `DTSTART:${ptDateBasic}T180000`, `DTEND:${ptDateBasic}T180000`, 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:pt-no-end@test', 'SUMMARY:Form Opens', `DTSTART:${ptDateBasic}T090000`, 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:pt-zero-dur@test', 'SUMMARY:Check-in Bell', `DTSTART:${ptDateBasic}T120000`, 'DURATION:PT0M', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:pt-zero-sec@test', 'SUMMARY:Exact Noon Ping', `DTSTART:${ptDateBasic}T120500`, 'DURATION:PT0S', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:iv-submin@test', 'SUMMARY:30s Sound Check', `DTSTART:${ptDateBasic}T121000`, 'DURATION:PT30S', 'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');
    const parsedPts = EP.parseIcsText(zeroDurIcs, 'points.ics');
    assert.equal(parsedPts.events.length, 5);
    for (const uid of ['pt-same-end@test', 'pt-no-end@test', 'pt-zero-dur@test', 'pt-zero-sec@test']) {
      const pe = asPointEvt(parsedPts.events.find((e) => e.externalUid === uid));
      assert.ok(pe);
      assert.equal(pe.timeMode, 'point');
      assert.equal(pe.endMin, null);
    }
    const subMinEvt = asIntervalEvt(parsedPts.events.find((e) => e.externalUid === 'iv-submin@test'));
    assert.equal(subMinEvt.timeMode, 'interval');
    assert.equal(subMinEvt.startMin, 730);
    assert.equal(subMinEvt.endMin, 731);
    assert.equal(EP.deleteCalendarEvent(ptEvt.id), true);
    assert.equal(EP.runtime.ui.planUi.evtDraftTimeMode, 'interval');

    // Single-pass RFC 5545 unescape preserves literal backslashes before n/,/; without double-unescaping
    const escIcs = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT', 'UID:esc-single-pass@test', 'SUMMARY:C:\\\\notes\\, part\\; 1\\nLine2', `DTSTART:${ptDateBasic}T140000`, `DTEND:${ptDateBasic}T150000`, 'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');
    const parsedEsc = EP.parseIcsText(escIcs, 'escape.ics');
    assert.equal(parsedEsc.events.length, 1);
    assert.equal(at(parsedEsc.events, 0).title, 'C:\\notes, part; 1\nLine2');
    EP.runtime.store.getMutableState().calendar[at(parsedEsc.events, 0).id] = at(parsedEsc.events, 0);
    const rtIcs = EP.buildIcsExport(EP.runtime.store.getMutableState(), { includePlanned: false, includeMilestones: false }).ics;
    const reparsedEsc = EP.parseIcsText(rtIcs, 'rt.ics');
    assert.equal(reparsedEsc.events.find((e) => e.externalUid === 'esc-single-pass@test')?.title, 'C:\\notes, part; 1\nLine2');
    delete EP.runtime.store.getMutableState().calendar[at(parsedEsc.events, 0).id];

    // Quote-aware parseIcsProperty() keeps semicolons inside quoted parameter values intact
    const quotedParamIcs = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT', 'UID:quoted-param@test',
      ';VALUE=DATE:20261226',
      'SUMMARY;ALTREP="https://example.invalid/a;b":Quoted Param Event',
      `DTSTART;TZID="UTC;Custom";VALUE=DATE:${ptDateBasic}`,
      `DTEND;VALUE=DATE:${EP.dateKeyOffset(tomorrowKey, 1).replace(/-/g, '')}`,
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');
    const parsedQuoted = EP.parseIcsText(quotedParamIcs, 'quoted.ics');
    assert.equal(parsedQuoted.events.length, 1);
    assert.equal(at(parsedQuoted.events, 0).title, 'Quoted Param Event');
    assert.equal(at(parsedQuoted.events, 0).timeMode, 'allDay');
    assert.equal(at(parsedQuoted.events, 0).startDate, tomorrowKey);

    assert.equal(EP.deleteCalendarEvent(evt.id), true);
    assert.equal(Object.keys(EP.runtime.store.getMutableState().calendar).length, 0);
    resetPlanToFocus();
  });

  test('47c. Plan future-day planned sketch CRUD & read-only guard across Calendar and Plan', () => {
    const { tomorrowKey } = seedPlanFixture();
    EP.setWorkspaceView('plan');

    assert.equal(EP.openCalendarEventEditor(null, tomorrowKey), true);
    getMockEl('plan-evt-title').value = 'Exam Lock Test';
    getMockEl('plan-evt-kind').value = 'anchor';
    getMockEl('plan-evt-start-date').value = tomorrowKey;
    getMockEl('plan-evt-end-date').value = tomorrowKey;
    assert.equal(EP.setPlanEventTimeMode('allDay'), true);
    assert.equal(EP.saveCalendarEvent(), true);
    const evt = must(at(Object.values(EP.runtime.store.getMutableState().calendar), 0));

    assert.equal(EP.openPlanSketchEditor(600, tomorrowKey), true);
    getMockEl('plan-sk-start-time').value = '10:00';
    getMockEl('plan-sk-duration').value = '45';
    getMockEl('plan-sk-intent').value = 'Mock paper';
    assert.equal(EP.savePlanSketch(), true);
    const futureBlk = asAnchored(must(EP.runtime.store.getMutableState().days[tomorrowKey]).blocks.find((b) => b.state === 'anchored'));
    assert.ok(futureBlk);
    assert.equal(futureBlk.plannedStartMin, 600);
    assert.equal(futureBlk.plannedMin, 45);

    assert.equal(EP.movePlanDateBlock(tomorrowKey, futureBlk.id, 660), true);
    assert.equal(futureBlk.plannedStartMin, 660);
    assert.equal(EP.resizePlanDateBlock(tomorrowKey, futureBlk.id, 60), true);
    assert.equal(futureBlk.plannedMin, 60);
    assert.equal(EP.openPlanSketchEditor(null, tomorrowKey, futureBlk.id), true);
    getMockEl('plan-sk-start-time').value = '11:30';
    getMockEl('plan-sk-duration').value = '50';
    getMockEl('plan-sk-intent').value = 'Updated mock paper';
    assert.equal(EP.savePlanSketch(), true);
    const updatedFutureBlk = asAnchored(must(EP.runtime.store.getMutableState().days[tomorrowKey]).blocks.find((b) => b.id === futureBlk.id));
    assert.ok(updatedFutureBlk);
    assert.equal(updatedFutureBlk.plannedStartMin, 690);
    assert.equal(updatedFutureBlk.plannedMin, 50);
    assert.equal(updatedFutureBlk.intent, 'Updated mock paper');
    assert.equal(EP.removePlanDateBlock(tomorrowKey, futureBlk.id), true);
    assert.equal(EP.runtime.store.getMutableState().days[tomorrowKey], undefined); // Central pristine-day pruning removes empty future day

    withReadOnly(() => {
      assert.equal(EP.setDateDayMode(tomorrowKey, 'rest'), false);
      assert.equal(EP.openCalendarEventEditor(null, tomorrowKey), false);
      assert.equal(EP.saveCalendarEvent(), false);
      assert.equal(EP.deleteCalendarEvent(evt.id), false);
      assert.equal(EP.openPlanSketchEditor(540, tomorrowKey), false);
      assert.equal(EP.savePlanSketch(), false);
    });

    assert.equal(EP.deleteCalendarEvent(evt.id), true);
    assert.equal(Object.keys(EP.runtime.store.getMutableState().calendar).length, 0);
    resetPlanToFocus();
  });

  test('47d. Insights->Plan handoff, high-output day render, editor close on navigation & Week drilldown', () => {
    const { s, todayKey, tomorrowKey, pastKey, pastEnd } = seedPlanFixture();

    EP.setWorkspaceView('insights');
    assert.equal(EP.runtime.ui.shellUi.activeView, 'insights');
    assert.equal(EP.openPlanForDate(pastKey, 'day'), true);
    assert.equal(EP.runtime.ui.shellUi.activeView, 'plan');
    assert.equal(EP.runtime.ui.planUi.selectedDateKey, pastKey);
    assert.equal(EP.runtime.ui.planUi.mode, 'month');
    assert.equal(EP.runtime.ui.planUi.dayTab, 'hours');
    assert.equal(getMockEl('plan-hours-pane').hidden, false);

    const busyBlocks = Array.from({ length: 10 }, (_, idx) => ({
      id: blkId(`blk_busy_${idx}`), kind: 'focus' as const, state: 'inscribed' as const,
      goalId: at(s.goals, 0).id, domainId: at(at(s.goals, 0).domains, 0).id,
      intent: `Session ${idx + 1}`, bucket: null, plannedStartMin: null, plannedMin: 25,
      startAt: pastEnd + idx * 30 * 60000, endAt: pastEnd + (idx * 30 + 25) * 60000,
      actualMin: 25, posture: 'seated' as const, source: 'timer' as const, rating: 4 as const, ref: null
    }));
    must(EP.runtime.store.getMutableState().days[pastKey]).blocks = busyBlocks;
    EP.runtime.ui.setPlanUiState({ selectedBlockId: blkId('blk_busy_9') });
    EP.renderPlanView();

    assert.equal(EP.openCalendarEventEditor(null, todayKey), true);
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, true);
    assert.equal(EP.selectPlanDate(tomorrowKey, false), true);
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, false);
    assert.equal(EP.openPlanSketchEditor(540, tomorrowKey), true);
    assert.equal(EP.shiftPlanPeriod(1), true);
    assert.equal(EP.runtime.ui.planUi.sketchFormOpen, false);
    assert.equal(EP.openCalendarEventEditor(null, tomorrowKey), true);
    assert.equal(EP.jumpPlanToday(), true);
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, false);
    at(EP.runtime.store.getMutableState().goals, 0).targetDate = tomorrowKey;
    assert.equal(EP.setDateDayMode(tomorrowKey, 'sprint'), true);
    assert.equal(EP.setPlanMode('week'), true);
    assert.equal(EP.setPlanMode('month'), true);
    assert.equal(EP.runtime.ui.planUi.selectedBlockId, null);

    const curMonth = todayKey.slice(0, 7);
    assert.equal(EP.shiftPlanPeriod(1), true);
    assert.notEqual(must(EP.runtime.ui.planUi.selectedDateKey).slice(0, 7), curMonth);
    assert.equal(EP.runtime.ui.planUi.selectedDateKey, EP.runtime.ui.planUi.cursorDateKey);
    const crossYearTitle = EP.formatPlanPeriodTitle('week', iso('2026-12-30'));
    assert.ok(crossYearTitle.includes('2026') && crossYearTitle.includes('2027'));

    assert.equal(EP.selectPlanDate(tomorrowKey, true, { sketchStartMin: 600 }), true);
    assert.equal(EP.runtime.ui.planUi.mode, 'month');
    assert.equal(EP.runtime.ui.planUi.dayTab, 'hours');
    assert.equal(EP.runtime.ui.planUi.sketchFormOpen, true);
    assert.equal(getMockEl('plan-sk-start-time').value, '10:00');
    assert.equal(EP.selectPlanDate(pastKey, true, { selectedBlockId: blkId('blk_busy_0') }), true);
    assert.equal(EP.runtime.ui.planUi.selectedBlockId, 'blk_busy_0');
    resetPlanToFocus();
  });

  test('47e. Daily Diary keyspace & shift-jump, past-date Manual Quick-Log, 2-tap delete & Rest Day parity', () => {
    const { todayKey, pastKey } = seedPlanFixture();
    EP.setWorkspaceView('plan');

    const dKey = EP.diaryNoteKey(pastKey);
    assert.equal(EP.isValidNoteKey(dKey), true);
    assert.equal(EP.isValidNoteKey('diary:not-a-date'), false);
    assert.equal(EP.isValidNoteKey({ toString: () => 'scratch' }), false);
    assert.equal(EP.isValidNoteKey(null), false);
    assert.equal(EP.isValidNoteKey(undefined), false);
    assert.equal(EP.isValidNoteKey(123), false);
    assert.equal(EP.openDiaryForDate(pastKey), true);
    assert.equal(EP.runtime.ui.notesUi.tab, 'diary');
    assert.equal(getMockEl('notes-diary-date').value, pastKey);
    assert.equal(EP.saveActiveNoteDraft('Longer evening reflection for past day.'), true);
    assert.equal(must(EP.runtime.noteRepo.getCached(dKey)).body, 'Longer evening reflection for past day.');
    assert.equal('date' in must(EP.runtime.noteRepo.getCached(dKey)), false);
    getMockEl('notes-textarea').value = must(EP.runtime.noteRepo.getCached(dKey)).body;
    EP.insertScratchStamp();
    assert.ok(must(EP.runtime.noteRepo.getCached(dKey)).body.includes('['));
    assert.equal(EP.shiftDiaryDate(1), true);
    assert.equal(getMockEl('notes-diary-date').value, EP.dateKeyOffset(pastKey, 1));

    assert.equal(EP.setDiaryDate(todayKey), true);
    assert.equal(EP.saveActiveNoteDraft('Today diary entry.'), true);
    assert.equal(EP.shiftDiaryDate(-1, true), true);
    assert.equal(getMockEl('notes-diary-date').value, pastKey);
    assert.equal(EP.shiftDiaryDate(1, true), true);
    assert.equal(getMockEl('notes-diary-date').value, todayKey);
    assert.equal(EP.shiftDiaryDate(1, true), false);
    assert.equal(EP.setDiaryDate(todayKey), true);
    assert.equal(EP.runtime.ui.notesUi.diaryDateKey, null);
    assert.equal(EP.setNotesTab('scratch'), true);
    EP.closeModal('notes-drawer');

    const prevCount = must(EP.runtime.store.getMutableState().days[pastKey]).blocks.length;
    EP.openManualLogModal(pastKey);
    getMockEl('ml-minutes').value = '40';
    getMockEl('ml-time').value = '14:30';
    getMockEl('ml-intent').value = 'Offline past reading';
    EP.saveManualLog();
    assert.equal(must(EP.runtime.store.getMutableState().days[pastKey]).blocks.length, prevCount + 1);
    const addedPastBlk = at(must(EP.runtime.store.getMutableState().days[pastKey]).blocks, 0);
    assert.equal(addedPastBlk.source, 'manual');
    assert.equal(addedPastBlk.actualMin, 40);

    const pastRowKey = `${pastKey}:${addedPastBlk.id}`;
    const delIdx = EP.getInscribedFocusBlocks(EP.runtime.store.getMutableState().days[pastKey]).findIndex((b) => b.id === addedPastBlk.id);
    assert.ok(delIdx >= 0);
    EP.runtime.ui.setPlanUiState({ selectedBlockId: addedPastBlk.id });
    EP.handleSessionDeleteClick(delIdx, pastRowKey, pastKey);
    assert.equal(must(EP.runtime.store.getMutableState().days[pastKey]).blocks.length, prevCount + 1);
    EP.handleSessionDeleteClick(delIdx, pastRowKey, pastKey);
    assert.equal(must(EP.runtime.store.getMutableState().days[pastKey]).blocks.length, prevCount);
    assert.equal(must(EP.runtime.store.getMutableState().days[pastKey]).blocks.some((b) => b.id === addedPastBlk.id), false);
    assert.equal(EP.runtime.ui.planUi.selectedBlockId, null);

    const restKey = EP.dateKeyOffset(todayKey, -3);
    assert.equal(EP.setDateDayMode(restKey, 'rest'), true);
    const ledgerDays = EP.buildLedgerDays(EP.runtime.store.getMutableState(), todayKey);
    const restLedger = must(ledgerDays.find((d) => d.key === restKey));
    assert.equal(restLedger.isRestDay, true);
    assert.ok(EP.formatHeatDaySummary({ key: restKey, isRestDay: true, blocks: 0, floor: 0, minutes: 0, floorMet: false, napFree: null, recoveryWins: 0, avgRating: null }).includes('Rest Day'));
    assert.ok(EP.formatBaselineDaySummary({ key: restKey, isRestDay: true, blocks: 0, floor: 0, minutes: 0, floorMet: false }).includes('Rest Day'));

    resetPlanToFocus();
  });

  test('52a. Pass B3 Pure Calendar Engine: civil math, leap/month-end clamping, RRULE/EXDATE, overlap lanes & open pockets', () => {
    // Leap year & month-end clamping (century leap rules also tested in tests/unit-pure.ts)
    assert.equal(EP.daysInCivilMonth(2024, 2), 29);
    assert.equal(EP.daysInCivilMonth(2026, 2), 28);
    assert.equal(EP.addCivilMonthsClamped('2024-01-31', 1), '2024-02-29');
    assert.equal(EP.addCivilMonthsClamped('2026-01-31', 1), '2026-02-28');
    assert.equal(EP.addCivilMonthsClamped('2026-01-31', 3), '2026-04-30');
    assert.equal(EP.getCivilWeekday('2026-12-23'), 3); // Wednesday

    // MONTHLY recurrence with leap-year Feb 29 clamping & EXDATE exclusion
    const monthlyEvt: CalendarEvent = {
      id: evtId('evt_m31'), title: 'Month-end Review', kind: 'anchor', timeMode: 'allDay',
      startDate: iso('2024-01-31'), endDate: iso('2024-01-31'), startMin: null, endMin: null,
      recurrence: { freq: 'monthly', interval: 1, byWeekday: [], until: iso('2024-04-30'), exDates: [iso('2024-03-31')] },
      goalId: null, source: 'local', externalUid: null, sourceTag: null, updatedAt: 0
    };
    const mOccs = EP.expandCalendarRange({ [monthlyEvt.id]: monthlyEvt }, iso('2024-01-01'), iso('2024-05-01'));
    assert.equal(mOccs.length, 3);
    assert.equal(at(mOccs, 0).startDate, '2024-01-31');
    assert.equal(at(mOccs, 1).startDate, '2024-02-29');
    assert.equal(at(mOccs, 2).startDate, '2024-04-30');

    // WEEKLY recurrence with BYDAY + INTERVAL=2 + UNTIL
    const weeklyEvt: CalendarEvent = {
      id: evtId('evt_wk2'), title: 'Biweekly Lab', kind: 'anchor', timeMode: 'interval',
      startDate: iso('2026-12-07'), endDate: iso('2026-12-07'), startMin: 600, endMin: 660,
      recurrence: { freq: 'weekly', interval: 2, byWeekday: [1, 3], until: iso('2026-12-25'), exDates: [] },
      goalId: null, source: 'local', externalUid: null, sourceTag: null, updatedAt: 0
    };
    const wOccs = EP.expandCalendarRange({ [weeklyEvt.id]: weeklyEvt }, iso('2026-12-01'), iso('2026-12-31'));
    assert.equal(wOccs.length, 4); // Dec 7 (Mo), Dec 9 (We), Dec 21 (Mo), Dec 23 (We)
    assert.equal(at(wOccs, 0).startDate, '2026-12-07');
    assert.equal(at(wOccs, 1).startDate, '2026-12-09');
    assert.equal(at(wOccs, 2).startDate, '2026-12-21');
    assert.equal(at(wOccs, 3).startDate, '2026-12-23');

    // Recurring weekly timed point event preserves timeMode === 'point', endMin === null, and honors EXDATE
    const weeklyPt: CalendarEvent = {
      id: evtId('evt_wk_pt'), title: 'Weekly Check-in', kind: 'anchor', timeMode: 'point',
      startDate: iso('2026-12-07'), endDate: iso('2026-12-07'), startMin: 1050, endMin: null,
      recurrence: { freq: 'weekly', interval: 1, byWeekday: [1], until: iso('2026-12-28'), exDates: [iso('2026-12-21')] },
      goalId: null, source: 'local', externalUid: null, sourceTag: null, updatedAt: 0
    };
    const wPtOccs = EP.expandCalendarRange({ [weeklyPt.id]: weeklyPt }, iso('2026-12-01'), iso('2026-12-31'));
    assert.equal(wPtOccs.length, 3); // Dec 7, Dec 14, Dec 28 (Dec 21 excluded)
    assert.equal(at(wPtOccs, 0).startDate, '2026-12-07');
    assert.equal(at(wPtOccs, 1).startDate, '2026-12-14');
    assert.equal(at(wPtOccs, 2).startDate, '2026-12-28');
    for (const occ of wPtOccs) {
      assert.equal(occ.timeMode, 'point');
      assert.equal(occ.startMin, 1050);
      assert.equal(occ.endMin, null);
    }

    // Overlap lane packing partitions overlapping clusters and resets non-overlapping items to lane 0
    const lanes = EP.packOverlapLanes([
      { id: 'a', startMin: 540, endMin: 660 },
      { id: 'b', startMin: 570, endMin: 630 },
      { id: 'c', startMin: 630, endMin: 690 },
      { id: 'd', startMin: 720, endMin: 780 }
    ]);
    assert.equal(lanes.length, 4);
    assert.equal(must(lanes.find((p) => p.item.id === 'a')).laneCount, 2);
    assert.equal(must(lanes.find((p) => p.item.id === 'b')).lane, 1);
    assert.equal(must(lanes.find((p) => p.item.id === 'c')).lane, 1);
    assert.equal(must(lanes.find((p) => p.item.id === 'd')).laneCount, 1);

    // Open-Pocket detection & 1-tap chain fill
    const { tomorrowKey } = seedPlanFixture();
    const spans = [
      { startMin: 360, endMin: 540 }, // 06:00-09:00 busy
      { startMin: 630, endMin: 1380 } // 10:30-23:00 busy -> leaves 90m pocket 09:00-10:30 (fits 3x 25/5m)
    ];
    const pockets = EP.computeOpenPockets(tomorrowKey, EP.createEmptyDay(), spans, { startMin: 360, endMin: 1380 }, { focusMin: 25, restMin: 5 });
    assert.equal(pockets.length, 1);
    assert.equal(at(pockets, 0).startMin, 540);
    assert.equal(at(pockets, 0).endMin, 630);
    assert.equal(at(pockets, 0).durationMin, 90);
    assert.equal(at(pockets, 0).fitsCount, 3);

    const filled = EP.fillOpenPocketWithBlocks(tomorrowKey, 540, 630);
    assert.equal(filled, 3);
    const anchored = must(EP.runtime.store.getMutableState().days[tomorrowKey]).blocks.filter((b): b is AnchoredFocusBlock => b.kind === 'focus' && b.state === 'anchored');
    assert.equal(anchored.length, 3);
    assert.equal(at(anchored, 0).plannedStartMin, 540);
    assert.equal(at(anchored, 1).plannedStartMin, 570);
    assert.equal(at(anchored, 2).plannedStartMin, 600);
    resetPlanToFocus();
  });

  test('52b. Pass B3 RFC 5545 .ics Parser/Exporter: line unfolding, VALUE=DATE exclusive DTEND, RRULE/EXDATE & UID idempotency', () => {
    const { todayKey } = seedPlanFixture();
    const rawIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'X-WR-CALNAME:University Term',
      'BEGIN:VEVENT',
      'UID:sem-101@uni.edu',
      'SUMMARY:Systems Seminar\\, Part',
      '  One',
      'DTSTART:20261224T093000',
      'DTEND:20261224T110000',
      'RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=TH;UNTIL=20270115T235959',
      'EXDATE;VALUE=DATE:20261231',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:holiday-1@uni.edu',
      'SUMMARY:Winter Break',
      'DTSTART;VALUE=DATE:20261225',
      'DTEND;VALUE=DATE:20261226',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');

    const parsed = EP.parseIcsText(rawIcs, 'term.ics');
    assert.equal(parsed.calendarName, 'University Term');
    assert.equal(parsed.events.length, 2);
    const sem = asIntervalEvt(parsed.events.find((e) => e.externalUid === 'sem-101@uni.edu'));
    assert.equal(sem.title, 'Systems Seminar, Part One');
    assert.equal(sem.startMin, 570);
    assert.equal(sem.endMin, 660);
    assert.equal(must(sem.recurrence).freq, 'weekly');
    assert.equal(must(sem.recurrence).byWeekday[0], 4);
    assert.equal(must(sem.recurrence).exDates[0], '2026-12-31');
    const hol = must(parsed.events.find((e) => e.externalUid === 'holiday-1@uni.edu'));
    assert.equal(hol.timeMode, 'allDay');
    assert.equal(hol.startDate, '2026-12-25');
    assert.equal(hol.endDate, '2026-12-25'); // exclusive DTEND 20261226 -> inclusive 2026-12-25

    // First import adds 2; second import updates 2 in place (idempotent by externalUid, zero duplicates)
    const first = EP.importIcsText(rawIcs, 'term.ics');
    assert.equal(first.added, 2);
    assert.equal(first.updated, 0);
    const second = EP.importIcsText(rawIcs.replace('Winter Break', 'Winter Recess'), 'term.ics');
    assert.equal(second.added, 0);
    assert.equal(second.updated, 2);
    assert.equal(second.removed, 0);
    assert.equal(Object.keys(EP.runtime.store.getMutableState().calendar).length, 2);
    assert.ok(Object.values(EP.runtime.store.getMutableState().calendar).some((e) => e?.title === 'Winter Recess'));
    // Feed reconciliation: re-importing same sourceTag prunes removed UIDs while preserving goalId on surviving UIDs
    const semEvt = must(Object.values(EP.runtime.store.getMutableState().calendar).find((e) => e?.externalUid === 'sem-101@uni.edu'));
    semEvt.goalId = at(EP.runtime.store.getMutableState().goals, 0).id;
    const prunedIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:sem-101@uni.edu',
      'SUMMARY:Ethics Seminar (Updated)',
      'DTSTART:20261224T100000',
      'DTEND:20261224T113000',
      'RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=TH;UNTIL=20270114T235959Z',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');
    const reconciled = EP.importIcsText(prunedIcs, 'term.ics');
    assert.equal(reconciled.added, 0);
    assert.equal(reconciled.updated, 1);
    assert.equal(reconciled.removed, 1);
    assert.equal(Object.keys(EP.runtime.store.getMutableState().calendar).length, 1);
    assert.equal(must(EP.runtime.store.getMutableState().calendar[semEvt.id]).goalId, at(EP.runtime.store.getMutableState().goals, 0).id);
    // Restore both events before subsequent assertions
    EP.importIcsText(rawIcs.replace('Winter Break', 'Winter Recess'), 'term.ics');


    // RRULE COUNT -> exact UNTIL derivation + detached RECURRENCE-ID (rescheduled & STATUS:CANCELLED)
    const complexIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:count-series@uni.edu',
      'SUMMARY:Lab Series',
      'DTSTART:20261207T100000',
      'DTEND:20261207T110000',
      'RRULE:FREQ=WEEKLY;COUNT=3;BYDAY=MO',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:count-series@uni.edu',
      'RECURRENCE-ID:20261214T100000',
      'SUMMARY:Lab Series (Moved)',
      'DTSTART:20261215T140000',
      'DTEND:20261215T150000',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:count-series@uni.edu',
      'RECURRENCE-ID:20261221T100000',
      'STATUS:CANCELLED',
      'DTSTART:20261221T100000',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');
    // Standalone STATUS:CANCELLED VEVENTs (master or UID-less) are skipped cleanly
    const cancelledStandaloneIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:cancelled-mtg@uni.edu',
      'STATUS:CANCELLED',
      'SUMMARY:Cancelled Meeting',
      'DTSTART:20261224T130000',
      'DTEND:20261224T140000',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');
    const cancParsed = EP.parseIcsText(cancelledStandaloneIcs, 'canc.ics');
    assert.equal(cancParsed.events.length, 0);
    assert.equal(cancParsed.skipped, 1);

    const cParsed = EP.parseIcsText(complexIcs, 'labs.ics');
    const masterLab = asIntervalEvt(cParsed.events.find((e) => e.externalUid === 'count-series@uni.edu'));
    const movedLab = asIntervalEvt(cParsed.events.find((e) => e.externalUid === 'count-series@uni.edu::2026-12-14'));
    assert.ok(masterLab && movedLab);
    assert.equal(must(masterLab.recurrence).until, '2026-12-21'); // 3 Mondays: Dec 7, Dec 14, Dec 21
    assert.equal(must(masterLab.recurrence).exDates.includes(iso('2026-12-14')), true);
    assert.equal(must(masterLab.recurrence).exDates.includes(iso('2026-12-21')), true);
    assert.equal(movedLab.startDate, '2026-12-15');
    assert.equal(movedLab.startMin, 840);
    // Expanding the parsed series emits Dec 7 (master) + Dec 15 (moved), skipping Dec 14 & cancelled Dec 21
    const cMap: CalendarMap = {};
    for (const e of cParsed.events) cMap[e.id] = e;
    const cExpanded = EP.expandCalendarRange(cMap, iso('2026-12-01'), iso('2026-12-31'));
    assert.equal(cExpanded.length, 2);
    assert.equal(at(cExpanded, 0).startDate, '2026-12-07');
    assert.equal(at(cExpanded, 1).startDate, '2026-12-15');

    // Yearly recurrence (leap-day clamping + RRULE FREQ=YEARLY;COUNT=3) & smart sanitizeCalendar overflow prioritization
    const yearlyIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:annual-exam@uni.edu',
      'SUMMARY:Annual Exam',
      'DTSTART;VALUE=DATE:20240229',
      'DTEND;VALUE=DATE:20240301',
      'RRULE:FREQ=YEARLY;COUNT=3',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');
    const yParsed = EP.parseIcsText(yearlyIcs, 'annual.ics');
    assert.equal(yParsed.events.length, 1);
    assert.equal(must(at(yParsed.events, 0).recurrence).freq, 'yearly');
    assert.equal(must(at(yParsed.events, 0).recurrence).until, '2026-02-28');
    const yEvt = at(yParsed.events, 0);
    const yOccs = EP.expandCalendarRange({ [yEvt.id]: yEvt }, iso('2024-01-01'), iso('2027-12-31'));
    deepEq(yOccs.map((o) => o.startDate), ['2024-02-29', '2025-02-28', '2026-02-28']);

    // Live importIcsText() uses the exact same priority ranking: evicts stale past .ics entries to accept upcoming imports while protecting local events
    const savedCalBackup = { ...EP.runtime.store.getMutableState().calendar };
    try {
      const fullCal: CalendarMap = {};
      for (let i = 0; i < EP.MAX_CALENDAR_EVENTS - 1; i += 1) {
        const id = evtId(`evt_stale_ics_${String(i).padStart(4, '0')}`);
        fullCal[id] = {
          id, title: `Stale ICS ${i}`, kind: 'external', timeMode: 'allDay',
          startDate: iso('2020-01-01'), endDate: iso('2020-01-01'), startMin: null, endMin: null,
          recurrence: null, goalId: null, source: 'ics', externalUid: `stale-${i}@old`, sourceTag: 'old.ics', updatedAt: 1000 + i
        };
      }
      fullCal[evtId('evt_local_protected')] = {
        id: evtId('evt_local_protected'), title: 'Protected Local Event', kind: 'anchor', timeMode: 'allDay',
        startDate: iso('2028-05-01'), endDate: iso('2028-05-01'), startMin: null, endMin: null,
        recurrence: null, goalId: null, source: 'local', externalUid: null, sourceTag: null, updatedAt: 500
      };
      EP.runtime.store.getMutableState().calendar = fullCal;
      const futureIcs = [
        'BEGIN:VCALENDAR', 'VERSION:2.0',
        'BEGIN:VEVENT', 'UID:new-future-1@test', 'DTSTART;VALUE=DATE:20280701', 'DTEND;VALUE=DATE:20280702', 'SUMMARY:Future Conference 1', 'END:VEVENT',
        'BEGIN:VEVENT', 'UID:new-future-2@test', 'DTSTART;VALUE=DATE:20280703', 'DTEND;VALUE=DATE:20280704', 'SUMMARY:Future Conference 2', 'END:VEVENT',
        'END:VCALENDAR'
      ].join('\r\n');
      const ovRes = EP.importIcsText(futureIcs, 'future.ics');
      assert.equal(ovRes.added, 2);
      assert.equal(ovRes.removed, 2);
      assert.equal(ovRes.skipped, 0);
      assert.equal(Object.keys(EP.runtime.store.getMutableState().calendar).length, EP.MAX_CALENDAR_EVENTS);
      assert.ok(EP.runtime.store.getMutableState().calendar[evtId('evt_local_protected')]);
      assert.equal(EP.runtime.store.getMutableState().calendar[evtId('evt_stale_ics_0000')], undefined);
      assert.equal(EP.runtime.store.getMutableState().calendar[evtId('evt_stale_ics_0001')], undefined);

      // Conversely, when all slots hold higher-priority local future events, stale past .ics imports are skipped without evicting local events
      const localFullCal: CalendarMap = {};
      for (let i = 0; i < EP.MAX_CALENDAR_EVENTS; i += 1) {
        const id = evtId(`evt_local_slot_${i}`);
        localFullCal[id] = {
          id, title: `Local ${i}`, kind: 'anchor', timeMode: 'allDay',
          startDate: iso('2028-06-01'), endDate: iso('2028-06-01'), startMin: null, endMin: null,
          recurrence: null, goalId: null, source: 'local', externalUid: null, sourceTag: null, updatedAt: 2000 + i
        };
      }
      EP.runtime.store.getMutableState().calendar = localFullCal;
      const pastIcs = [
        'BEGIN:VCALENDAR', 'VERSION:2.0',
        'BEGIN:VEVENT', 'UID:stale-drop@test', 'DTSTART;VALUE=DATE:20190101', 'DTEND;VALUE=DATE:20190102', 'SUMMARY:Ancient ICS', 'END:VEVENT',
        'END:VCALENDAR'
      ].join('\r\n');
      const skipRes = EP.importIcsText(pastIcs, 'ancient.ics');
      assert.equal(skipRes.added, 0);
      assert.equal(skipRes.removed, 0);
      assert.equal(skipRes.skipped, 1);
      assert.equal(Object.keys(EP.runtime.store.getMutableState().calendar).length, EP.MAX_CALENDAR_EVENTS);
    } finally {
      EP.runtime.store.getMutableState().calendar = savedCalBackup;
    }

    // Imported feed listing & clean bulk removal by sourceTag (leaves local events untouched)
    const feeds = EP.getImportedIcsFeeds(EP.runtime.store.getMutableState());
    assert.equal(feeds.length, 1);
    assert.equal(at(feeds, 0).sourceTag, 'term.ics');
    assert.equal(at(feeds, 0).count, 2);
    assert.equal(EP.removeIcsFeed('term.ics'), 2);
    assert.equal(EP.getImportedIcsFeeds(EP.runtime.store.getMutableState()).length, 0);
    assert.equal(Object.keys(EP.runtime.store.getMutableState().calendar).length, 0);

    // Re-import + verify Night-Owl planned block (01:00 < cutoff 04:00) exports on civil dateKey + 1 and midnight-crossing block spans to +1
    EP.importIcsText(rawIcs, 'term.ics');
    EP.runtime.store.getMutableState().config.dayCutoffMin = 240;
    const nextIso = EP.dateKeyOffset(todayKey, 1);
    EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({
      blocks: [
        {
          id: 'blk_owl_ics', kind: 'focus', state: 'anchored',
          goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
          intent: 'Late owl block', posture: 'seated', bucket: null, plannedStartMin: 60, plannedMin: 45
        },
        {
          id: 'blk_mid_ics', kind: 'focus', state: 'anchored',
          goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
          intent: 'Midnight span', posture: 'seated', bucket: null, plannedStartMin: 1420, plannedMin: 40
        }
      ]
    });
    must(EP.runtime.store.getMutableState().days[todayKey]).blocks.push(asRaw({
      id: blkId('blk_corrupt_ics'), kind: 'focus', state: 'anchored',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Corrupt anchored', posture: 'seated', bucket: null, plannedStartMin: null, plannedMin: 30,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    }));
    const exp = EP.buildIcsExport(EP.runtime.store.getMutableState(), { includePlanned: true, includeMilestones: true, fromDate: todayKey });
    assert.equal(exp.ics.includes('blk_corrupt_ics'), false);
    must(EP.runtime.store.getMutableState().days[todayKey]).blocks.pop();
    assert.ok(exp.ics.includes('BEGIN:VCALENDAR') && exp.ics.includes('END:VCALENDAR'));
    assert.ok(exp.ics.includes('RRULE:FREQ=WEEKLY;BYDAY=TH;UNTIL=20270115T235959'));
    assert.ok(exp.ics.includes('EXDATE;VALUE=DATE:20261231'));
    assert.ok(exp.ics.includes(`DTSTART:${nextIso.replace(/-/g, '')}T010000`));
    assert.ok(exp.ics.includes(`DTEND:${nextIso.replace(/-/g, '')}T002000`));
    assert.ok(EP.exportPlanIcs() >= 4);
    resetPlanToFocus();
  });

  test('52c. Pass B3 Horizon Zoom (3m/6m/12m), Deadline Overlaps, Seasons, 1-Tap Stamp Mode & Recurring Editor', () => {
    const { s, todayKey, tomorrowKey } = seedPlanFixture();
    at(s.goals, 0).startDate = todayKey;
    at(s.goals, 0).targetDate = EP.dateKeyOffset(todayKey, 20);
    asTrack(at(s.goals, 1)).cycles = [{
      id: cycId('cyc_hz_1'), name: 'Q1 Rhythm', startDate: todayKey, endDate: EP.dateKeyOffset(todayKey, 45),
      weeklyTargetDays: 4, weeklyTargetBlocks: 12, status: 'active', closedAt: null, pattaSnapshot: null
    }];
    at(s.goals, 2).targetDate = EP.dateKeyOffset(todayKey, 25); // 5d overlap with g0
    s.config.seasons = [{
      id: seaId('sea_hz_1'), name: 'Exam Season', startDate: todayKey, endDate: EP.dateKeyOffset(todayKey, 30),
      unit: 'blocks', modeCalc: 'explicit', modes: { rest: 0, light: 3, standard: 5, sprint: 7 },
      offsets: { light: -2, sprint: 2 }, week: null, note: ''
    }];

    const overlaps = EP.detectHorizonDeadlineOverlaps(EP.runtime.store.getMutableState(), todayKey, EP.dateKeyOffset(todayKey, 60), 14);
    assert.equal(overlaps.length, 1);
    assert.equal(at(overlaps, 0).gapDays, 5);

    EP.setWorkspaceView('plan');
    // Horizon Arcs live directly underneath Month/Week on one unified Plan screen
    assert.equal(getMockEl('plan-horizon-view').hidden, false);
    assert.equal(getMockEl('plan-horizon-body').hidden, false);
    assert.equal(getMockEl('plan-horizon-overlaps').hidden, false);
    const hzSpanBar = getMockEl('plan-horizon-span-bar');
    assert.equal(hzSpanBar.hidden, false);
    const hzBtns = [3, 6, 12].map((m) => {
      const b = makeEl('', 'BUTTON');
      b.dataset['hzMonths'] = String(m);
      return b;
    });
    hzSpanBar.replaceChildren(...hzBtns);
    assert.equal(EP.getHorizonSpanRange(todayKey, 3).months.length, 3);
    assert.equal(EP.setPlanHorizonMonths(12), true);
    assert.equal(EP.runtime.ui.planUi.horizonMonths, 12);
    assert.equal(at(hzBtns, 0).classList.contains('is-active'), false);
    assert.equal(at(hzBtns, 1).classList.contains('is-active'), false);
    assert.equal(at(hzBtns, 2).classList.contains('is-active'), true);
    assert.equal(at(hzBtns, 2).getAttribute('aria-pressed'), 'true');
    assert.equal(EP.setPlanHorizonMonths(3), true);
    assert.equal(at(hzBtns, 0).classList.contains('is-active'), true);
    assert.equal(at(hzBtns, 2).classList.contains('is-active'), false);
    assert.equal(EP.togglePlanHorizon(false), false);
    assert.equal(getMockEl('plan-horizon-body').hidden, true);
    assert.equal(EP.togglePlanHorizon(true), true);
    assert.equal(getMockEl('plan-horizon-body').hidden, false);
    // Horizon marker & month-column clicks preserve active Agenda | Hours Day Sheet tab
    const hzHost52 = getMockEl('plan-horizon-host');
    assert.ok(hzHost52.querySelector('.hz-cur-month'));
    assert.ok(hzHost52.querySelector('.hz-active-band'));
    assert.ok(hzHost52.querySelector('.hz-month-hit[data-hz-open-month]'));
    assert.ok(hzHost52.querySelector('[data-hz-open-goal]'));
    assert.ok(hzHost52.querySelector('[data-hz-open-date]'));
    assert.equal(EP.shiftPlanPeriod(1), true);

    // Collapsible Plan Tools drawer + 1-tap Stamp Mode toggles cleanly (and tooltip is always set)
    assert.ok(getMockEl('btn-plan-tools').title.includes('stamp bar'));
    assert.equal(getMockEl('plan-tools-drawer').hidden, true);
    assert.equal(EP.togglePlanTools(), true);
    assert.equal(getMockEl('plan-tools-drawer').hidden, false);
    assert.equal(EP.togglePlanTools(false), false);
    assert.equal(EP.setPlanStampMode('sprint'), true);
    assert.equal(EP.runtime.ui.planUi.stampMode, 'sprint');
    assert.equal(EP.runtime.ui.planUi.toolsOpen, true);
    assert.equal(EP.setPlanStampMode('sprint'), true);
    assert.equal(EP.runtime.ui.planUi.stampMode, null);

    // Local Event Editor hides More options by default, toggles cleanly, and auto-expands on recurring edit
    assert.equal(EP.openCalendarEventEditor(null, tomorrowKey), true);
    assert.equal(EP.runtime.ui.planUi.evtMoreOpen, false);
    assert.equal(getMockEl('plan-evt-more-panel').hidden, true);
    assert.equal(EP.togglePlanEvtMore(), true);
    assert.equal(getMockEl('plan-evt-more-panel').hidden, false);
    getMockEl('plan-evt-title').value = 'Weekly Sync';
    getMockEl('plan-evt-kind').value = 'anchor';
    getMockEl('plan-evt-start-date').value = tomorrowKey;
    getMockEl('plan-evt-end-date').value = tomorrowKey;
    EP.setPlanEventTimeMode('interval');
    getMockEl('plan-evt-start-time').value = '15:00';
    getMockEl('plan-evt-end-time').value = '16:00';
    getMockEl('plan-evt-repeat').value = 'weekly';
    getMockEl('plan-evt-rec-interval').value = '1';
    getMockEl('plan-evt-rec-until').value = EP.dateKeyOffset(tomorrowKey, 28);
    assert.equal(EP.saveCalendarEvent(), true);
    const savedRecEvt = must(Object.values(EP.runtime.store.getMutableState().calendar).find((e) => e?.title === 'Weekly Sync'));
    assert.ok(savedRecEvt && savedRecEvt.recurrence && savedRecEvt.recurrence.freq === 'weekly');
    // Editing a recurring event while viewing a later occurrence keeps Plan anchored on that date
    const laterOccKey = EP.dateKeyOffset(tomorrowKey, 7);
    EP.selectPlanDate(laterOccKey, false);
    assert.equal(EP.openCalendarEventEditor(savedRecEvt.id, laterOccKey), true);
    getMockEl('plan-evt-title').value = 'Weekly Sync Updated';
    assert.equal(EP.saveCalendarEvent(), true);
    assert.equal(EP.runtime.ui.planUi.selectedDateKey, laterOccKey);
    const updatedRecEvt = must(EP.runtime.store.getMutableState().calendar[savedRecEvt.id]);
    assert.ok(updatedRecEvt && updatedRecEvt.title === 'Weekly Sync Updated');

    // Skip single occurrence appends EXDATE without deleting series (re-read immutable clone from state.calendar)
    assert.equal(EP.skipCalendarEventOccurrence(updatedRecEvt.id, tomorrowKey), true);
    const skippedRecEvt = must(EP.runtime.store.getMutableState().calendar[updatedRecEvt.id]);
    assert.equal(must(skippedRecEvt.recurrence).exDates.includes(tomorrowKey), true);
    assert.equal(EP.expandCalendarRange({ [skippedRecEvt.id]: skippedRecEvt }, tomorrowKey, tomorrowKey).length, 0);

    // Closing Event Editor clears evtRecWeekdays; #plan-evt-goal preserves DOM across mode/more toggles; Today + Block defaults to next 15m slot
    assert.equal(EP.openCalendarEventEditor(updatedRecEvt.id, tomorrowKey), true);
    const evtGoalOpt0 = getMockEl('plan-evt-goal').children[0];
    assert.ok(evtGoalOpt0);
    assert.equal(EP.setPlanEventTimeMode('point'), true);
    EP.togglePlanEvtMore(true);
    assert.equal(getMockEl('plan-evt-goal').children[0], evtGoalOpt0);
    assert.ok(EP.runtime.ui.planUi.evtRecWeekdays.length > 0);
    EP.closeCalendarEventEditor();
    assert.equal(EP.runtime.ui.planUi.evtRecWeekdays.length, 0);

    const defTodayMin = EP.getDefaultSketchStartMin();
    const defTodayClock = `${String(Math.floor(defTodayMin / 60)).padStart(2, '0')}:${String(defTodayMin % 60).padStart(2, '0')}`;
    assert.equal(EP.openPlanSketchEditor(null, todayKey), true);
    assert.equal(getMockEl('plan-sk-start-time').value, defTodayClock);
    EP.closePlanSketchEditor();
    assert.equal(EP.openPlanSketchEditor(null, tomorrowKey), true);
    assert.equal(getMockEl('plan-sk-start-time').value, '09:00');
    EP.closePlanSketchEditor();

    EP.runtime.ui.setPlanUiState({ selectedBlockId: blkId('blk_dangling_studio') });
    assert.equal(EP.setPlanDayTab('hours'), true);
    assert.equal(EP.runtime.ui.planUi.selectedBlockId, null);

    EP.setWorkspaceView('focus');
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.setPlanDayTab('agenda'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.togglePlanHorizon(false), false);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.setPlanHorizonMonths(12), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.togglePlanTools(true), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.togglePlanRhythmPicker(true), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.setPlanStampMode('light'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);

    // Off-view Plan editor open/close marks 'plan' dirty without mutating hidden editor DOM, and missing/live editBlockId returns false
    EP.setWorkspaceView('focus');
    EP.runtime.ui.setPlanUiState({ eventFormOpen: false });
    EP.runtime.ui.setPlanUiState({ sketchFormOpen: false });
    getMockEl('plan-event-editor').hidden = true;
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.openCalendarEventEditor(null, tomorrowKey), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    assert.equal(getMockEl('plan-event-editor').hidden, true);
    EP.runtime.ui.clearAllDirtyViews();
    EP.closeCalendarEventEditor();
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    assert.equal(EP.openCalendarEventEditor(evtId('evt_missing_plan_edit'), tomorrowKey), false);
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, false);
    assert.equal(EP.openPlanSketchEditor(null, tomorrowKey, blkId('blk_missing_plan_edit')), false);
    assert.equal(EP.runtime.ui.planUi.sketchFormOpen, false);
    const livePlanDay = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
    livePlanDay.blocks.push({
      id: blkId('blk_live_plan_edit'), kind: 'focus', state: 'anchored',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Live plan guard', posture: 'seated', bucket: null, plannedStartMin: 600, plannedMin: 25,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    EP.stageTimerForBlock(blkId('blk_live_plan_edit'), 25);
    EP.dispatchTimer('START');
    assert.equal(EP.openPlanSketchEditor(null, todayKey, blkId('blk_live_plan_edit')), false);
    assert.equal(EP.runtime.ui.planUi.sketchFormOpen, false);
    EP.runtime.timer.reset({ resetPhase: true });

    // renderPlanView() Month older-day hydration probe checks actual first visible cell (2026-03-31 -> grid starts 2026-02-23, 36 days earlier)
    const origGetMode7 = EP.runtime.storage.getMode;
    const origAllHyd7 = EP.runtime.storage.isAllDaysHydrated;
    const origCutoff7 = EP.runtime.storage.getDaysWindowCutoff;
    const origEnsureAll7 = EP.runtime.storage.ensureAllDaysHydrated;
    let olderHydCalls7 = 0;
    EP.runtime.storage.getMode = () => 'idb';
    EP.runtime.storage.isAllDaysHydrated = () => false;
    EP.runtime.storage.getDaysWindowCutoff = () => iso('2026-02-23');
    EP.runtime.storage.ensureAllDaysHydrated = () => { olderHydCalls7 += 1; return Promise.resolve(true); };
    try {
      EP.setWorkspaceView('plan');
      EP.runtime.ui.setPlanUiState({ mode: 'month' });
      EP.runtime.ui.setPlanUiState({ cursorDateKey: iso('2026-03-31') });
      EP.runtime.ui.setPlanUiState({ selectedDateKey: iso('2026-03-31') });
      EP.renderPlanView();
      assert.equal(olderHydCalls7, 1);
    } finally {
      EP.runtime.storage.getMode = origGetMode7;
      EP.runtime.storage.isAllDaysHydrated = origAllHyd7;
      EP.runtime.storage.getDaysWindowCutoff = origCutoff7;
      EP.runtime.storage.ensureAllDaysHydrated = origEnsureAll7;
    }

    // va109: YEARLY COUNT=200 derives exact 200th year without 100-year truncation, and IANA TZID converts cleanly
    const yearlyIcs = EP.parseIcsText([
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT', 'UID:yr200', 'SUMMARY:Annual Review',
      'DTSTART;VALUE=DATE:20260315', 'DTEND;VALUE=DATE:20260316',
      'RRULE:FREQ=YEARLY;COUNT=200', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:tz1', 'SUMMARY:TZ Meeting',
      'DTSTART;TZID=UTC:20260315T090000', 'DTEND;TZID=UTC:20260315T100000', 'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n'), 'va109.ics');
    const yrEvt = must(yearlyIcs.events.find((e) => e.externalUid === 'yr200'));
    const tzEvt = asIntervalEvt(yearlyIcs.events.find((e) => e.externalUid === 'tz1'));
    assert.equal(must(yrEvt.recurrence).until, '2225-03-15');
    const utcDt = new Date(Date.UTC(2026, 2, 15, 9, 0, 0));
    assert.equal(tzEvt.startDate, EP.localDateKey(utcDt));
    assert.equal(tzEvt.startMin, utcDt.getHours() * 60 + utcDt.getMinutes());

    // Extreme YEARLY COUNT clamps to valid 4-digit ISO year (9999-12-31) instead of dropping until
    const farYrIcs = EP.parseIcsText([
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT', 'UID:yr9999', 'SUMMARY:Far Horizon',
      'DTSTART;VALUE=DATE:90000315', 'DTEND;VALUE=DATE:90000316',
      'RRULE:FREQ=YEARLY;INTERVAL=12;COUNT=500', 'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n'), 'va110.ics');
    assert.equal(must(at(farYrIcs.events, 0).recurrence).until, '9999-12-31');

    resetPlanToFocus();
  });
}
