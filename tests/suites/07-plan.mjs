/**
 * Ekagra Patta — Behavioral Suite: Native Calendar, Plan View & Daily Diary
 */
export function registerSuite({ test, assert, EP, getMockEl }) {
  function seedPlanFixture() {
    const s = EP.createDefaultState();
    const todayKey = EP.localDateKey();
    const tomorrowKey = EP.dateKeyOffset(todayKey, 1);
    const pastKey = EP.dateKeyOffset(todayKey, -2);
    const pastEnd = EP.parseIsoDate(pastKey).getTime() + 11 * 3600000;
    s.days[pastKey] = EP.sanitizeDay({
      review: 'Calm focused morning',
      blocks: [{
        id: 'blk_past_1', kind: 'focus', state: 'inscribed',
        goalId: s.goals[0].id, domainId: s.goals[0].domains[0].id,
        intent: 'Deep reading', plannedMin: 45, startAt: pastEnd - 45 * 60000, endAt: pastEnd,
        actualMin: 45, posture: 'seated', source: 'timer', rating: 5
      }]
    });
    EP.setState(s);
    EP.setActiveDateKey(todayKey);
    EP.planUi.mode = 'month';
    EP.planUi.selectedDateKey = null;
    EP.planUi.cursorDateKey = null;
    EP.planUi.selectedBlockId = null;
    EP.planUi.eventFormOpen = false;
    EP.planUi.sketchFormOpen = false;
    EP.setWorkspaceView('focus');
    return { s, todayKey, tomorrowKey, pastKey, pastEnd };
  }

  function resetPlanToFocus() {
    EP.setState(EP.createDefaultState());
    EP.setActiveDateKey(EP.localDateKey());
    EP.planUi.mode = 'month';
    EP.planUi.selectedDateKey = null;
    EP.planUi.cursorDateKey = null;
    EP.planUi.selectedBlockId = null;
    EP.planUi.eventFormOpen = false;
    EP.planUi.sketchFormOpen = false;
    EP.setWorkspaceView('focus');
    EP.renderAll();
  }

  test('47a. Plan 3-tab shell, ?view=plan launch param, Month/Week/Day geometry & Day Modes', () => {
    const { todayKey, tomorrowKey, pastKey } = seedPlanFixture();

    assert.equal(EP.shellUi.activeView, 'focus');
    assert.ok(EP.WORKSPACE_VIEWS.plan);
    assert.ok(EP.WORKSPACE_VIEWS.focus);
    assert.ok(EP.WORKSPACE_VIEWS.insights);

    assert.equal(EP.applyLaunchParams('?view=plan'), true);
    assert.equal(EP.shellUi.activeView, 'plan');
    assert.equal(getMockEl('main-view-plan').hidden, false);
    assert.equal(getMockEl('main-view-focus').hidden, true);

    const grid = EP.getMonthGridDates(todayKey);
    assert.ok(grid.length === 35 || grid.length === 42);
    assert.equal(EP.getWeekDates(todayKey).length, 7);

    assert.equal(EP.setPlanMode('week'), true);
    assert.equal(getMockEl('plan-week-view').hidden, false);
    assert.equal(getMockEl('plan-month-view').hidden, true);
    assert.equal(EP.shiftPlanPeriod(1), true);
    assert.equal(EP.jumpPlanToday(), true);

    assert.equal(EP.selectPlanDate(pastKey, true), true);
    assert.equal(EP.planUi.mode, 'day');
    assert.equal(EP.planUi.selectedDateKey, pastKey);
    assert.equal(getMockEl('plan-day-view').hidden, false);

    assert.equal(EP.setDateDayMode(tomorrowKey, 'rest'), true);
    assert.equal(EP.resolveDayRhythm(EP.getState(), tomorrowKey).floor, 0);
    assert.equal(EP.setDateDayMode(tomorrowKey, 'light'), true);
    assert.equal(EP.resolveDayRhythm(EP.getState(), tomorrowKey).floor, 2);
    assert.equal(EP.setDateDayMode(tomorrowKey, 'sprint'), true);
    assert.equal(EP.resolveDayRhythm(EP.getState(), tomorrowKey).floor, 6);
    assert.equal(EP.setDateDayMode(tomorrowKey, 'standard'), true);

    assert.equal(EP.setDateDayMode(todayKey, 'rest'), true);
    assert.equal(getMockEl('floor-label').textContent, 'Rest Day · 0 Floor');
    assert.equal(getMockEl('btn-floor-inc').disabled, true);
    assert.equal(EP.adjustFloor(1), false);
    assert.equal(EP.setDateDayMode(todayKey, 'standard'), true);
    resetPlanToFocus();
  });

  test('47b. Calendar Event CRUD, .ics/recurrence preservation, overnight clipping & cross-view invalidation', () => {
    const { s, todayKey, tomorrowKey } = seedPlanFixture();
    EP.setWorkspaceView('plan');

    EP.planUi.editingBlockId = 'blk_stale';
    assert.equal(EP.openCalendarEventEditor(null, tomorrowKey), true);
    assert.equal(EP.planUi.editingBlockId, null);
    getMockEl('plan-evt-title').value = 'Midterm Exam';
    getMockEl('plan-evt-kind').value = 'milestone';
    getMockEl('plan-evt-start-date').value = tomorrowKey;
    getMockEl('plan-evt-end-date').value = tomorrowKey;
    getMockEl('plan-evt-allday').checked = false;
    getMockEl('plan-evt-start-time').value = '10:00';
    getMockEl('plan-evt-end-time').value = '12:00';
    assert.equal(EP.saveCalendarEvent(), true);
    const evts = Object.values(EP.getState().calendar);
    assert.equal(evts.length, 1);
    const evt = evts[0];
    assert.equal(evt.title, 'Midterm Exam');
    assert.equal(evt.kind, 'milestone');
    assert.equal(evt.startMin, 600);
    assert.equal(evt.endMin, 720);

    // Edit existing event preserves linked goalId, recurrence & .ics metadata; endMin === 1440 clamps to 23:59
    evt.goalId = s.goals[0].id;
    evt.recurrence = { freq: 'weekly', interval: 1, byWeekday: [2], until: '', exDates: [] };
    evt.source = 'ics';
    evt.externalUid = 'uid-42@cal';
    evt.sourceTag = 'exams.ics';
    evt.allDay = false;
    evt.endMin = 1440;
    assert.equal(EP.openCalendarEventEditor(evt.id), true);
    assert.equal(getMockEl('plan-evt-end-time').value, '23:59');
    assert.equal(EP.openCalendarEventEditor(evt.id), true);
    getMockEl('plan-evt-title').value = 'Final Exam';
    getMockEl('plan-evt-allday').checked = true;
    assert.equal(EP.saveCalendarEvent(), true);
    const edited = EP.getState().calendar[evt.id];
    assert.equal(edited.title, 'Final Exam');
    assert.equal(edited.allDay, true);
    assert.equal(edited.startMin, null);
    assert.equal(edited.goalId, s.goals[0].id);
    assert.equal(edited.recurrence.freq, 'weekly');
    assert.equal(edited.source, 'ics');
    assert.equal(edited.externalUid, 'uid-42@cal');
    assert.equal(edited.sourceTag, 'exams.ics');

    // Editing an 'external' kind calendar event preserves kind === 'external' & keeps multi-day selection on day 2
    const dayAfter = EP.dateKeyOffset(tomorrowKey, 1);
    edited.kind = 'external';
    edited.startDate = todayKey;
    edited.endDate = dayAfter;
    EP.planUi.selectedDateKey = tomorrowKey;
    assert.equal(EP.openCalendarEventEditor(evt.id), true);
    assert.equal(getMockEl('plan-evt-kind').value, 'external');
    assert.equal(EP.saveCalendarEvent(), true);
    assert.equal(EP.getState().calendar[evt.id].kind, 'external');
    assert.equal(EP.planUi.selectedDateKey, tomorrowKey);

    // Multi-day overnight timed event clips cleanly on startDate [22:00..24:00] and endDate [00:00..02:00]
    const nightEvt = {
      id: 'evt_night', title: 'Overnight Travel', kind: 'blockout', allDay: false,
      startDate: todayKey, endDate: tomorrowKey, startMin: 1320, endMin: 120,
      recurrence: null, goalId: null, source: 'local', externalUid: null, sourceTag: null, updatedAt: Date.now()
    };
    const spanDay1 = EP.getCalendarEventDaySpan(nightEvt, todayKey);
    const spanDay2 = EP.getCalendarEventDaySpan(nightEvt, tomorrowKey);
    assert.equal(spanDay1.startMin, 1320);
    assert.equal(spanDay1.endMin, 1440);
    assert.equal(spanDay2.startMin, 0);
    assert.equal(spanDay2.endMin, 120);

    // Cross-view invalidation between Plan and Focus
    EP.shellUi.dirtyViews.clear();
    assert.equal(EP.saveDayReviewText(todayKey, 'Edited from Plan', true), true);
    assert.equal(EP.shellUi.dirtyViews.has('focus'), true);
    EP.setWorkspaceView('focus');
    EP.openDaylineComposer(600);
    getMockEl('dl-start-time').value = '10:00';
    getMockEl('dl-duration-min').value = '25';
    getMockEl('dl-intent-input').value = 'Sync test';
    assert.equal(EP.saveDaylineSketch(), true);
    const syncBlk = EP.getState().days[todayKey].blocks.find((b) => b.state === 'anchored');
    EP.shellUi.dirtyViews.clear();
    assert.equal(EP.movePlannedBlock(syncBlk.id, 660), true);
    assert.equal(EP.shellUi.dirtyViews.has('plan'), true);
    EP.shellUi.dirtyViews.clear();
    assert.equal(EP.resizePlannedBlock(syncBlk.id, 45), true);
    assert.equal(EP.shellUi.dirtyViews.has('plan'), true);

    assert.equal(EP.deleteCalendarEvent(evt.id), true);
    assert.equal(Object.keys(EP.getState().calendar).length, 0);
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
    getMockEl('plan-evt-allday').checked = true;
    assert.equal(EP.saveCalendarEvent(), true);
    const evt = Object.values(EP.getState().calendar)[0];

    assert.equal(EP.openPlanSketchEditor(600, tomorrowKey), true);
    getMockEl('plan-sk-start-time').value = '10:00';
    getMockEl('plan-sk-duration').value = '45';
    getMockEl('plan-sk-intent').value = 'Mock paper';
    assert.equal(EP.savePlanSketch(), true);
    const futureBlk = EP.getState().days[tomorrowKey].blocks.find((b) => b.state === 'anchored');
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
    assert.equal(futureBlk.plannedStartMin, 690);
    assert.equal(futureBlk.plannedMin, 50);
    assert.equal(futureBlk.intent, 'Updated mock paper');
    assert.equal(EP.removePlanDateBlock(tomorrowKey, futureBlk.id), true);
    assert.equal(EP.getState().days[tomorrowKey].blocks.some((b) => b.id === futureBlk.id), false);

    const origGetMode = EP.storage.getMode;
    EP.storage.getMode = () => 'readonly';
    try {
      assert.equal(EP.setDateDayMode(tomorrowKey, 'rest'), false);
      assert.equal(EP.openCalendarEventEditor(null, tomorrowKey), false);
      assert.equal(EP.saveCalendarEvent(), false);
      assert.equal(EP.deleteCalendarEvent(evt.id), false);
      assert.equal(EP.openPlanSketchEditor(540, tomorrowKey), false);
      assert.equal(EP.savePlanSketch(), false);
    } finally {
      EP.storage.getMode = origGetMode;
    }

    assert.equal(EP.deleteCalendarEvent(evt.id), true);
    assert.equal(Object.keys(EP.getState().calendar).length, 0);
    resetPlanToFocus();
  });

  test('47d. Insights->Plan handoff, high-output day render, editor close on navigation & Week drilldown', () => {
    const { s, todayKey, tomorrowKey, pastKey, pastEnd } = seedPlanFixture();

    EP.setWorkspaceView('insights');
    assert.equal(EP.shellUi.activeView, 'insights');
    assert.equal(EP.openPlanForDate(pastKey, 'day'), true);
    assert.equal(EP.shellUi.activeView, 'plan');
    assert.equal(EP.planUi.selectedDateKey, pastKey);
    assert.equal(EP.planUi.mode, 'day');

    const busyBlocks = Array.from({ length: 10 }, (_, idx) => ({
      id: `blk_busy_${idx}`, kind: 'focus', state: 'inscribed',
      goalId: s.goals[0].id, domainId: s.goals[0].domains[0].id,
      intent: `Session ${idx + 1}`, plannedMin: 25,
      startAt: pastEnd + idx * 30 * 60000, endAt: pastEnd + (idx * 30 + 25) * 60000,
      actualMin: 25, posture: 'seated', source: 'timer', rating: 4
    }));
    EP.getState().days[pastKey].blocks = busyBlocks;
    EP.planUi.selectedBlockId = 'blk_busy_9';
    EP.renderPlanView();

    assert.equal(EP.openCalendarEventEditor(null, todayKey), true);
    assert.equal(EP.planUi.eventFormOpen, true);
    assert.equal(EP.selectPlanDate(tomorrowKey, false), true);
    assert.equal(EP.planUi.eventFormOpen, false);
    assert.equal(EP.openPlanSketchEditor(540, tomorrowKey), true);
    assert.equal(EP.shiftPlanPeriod(1), true);
    assert.equal(EP.planUi.sketchFormOpen, false);
    assert.equal(EP.openCalendarEventEditor(null, tomorrowKey), true);
    assert.equal(EP.jumpPlanToday(), true);
    assert.equal(EP.planUi.eventFormOpen, false);
    EP.getState().goals[0].targetDate = tomorrowKey;
    assert.equal(EP.setDateDayMode(tomorrowKey, 'sprint'), true);
    assert.equal(EP.setPlanMode('week'), true);
    assert.equal(EP.setPlanMode('month'), true);
    assert.equal(EP.planUi.selectedBlockId, null);

    const curMonth = todayKey.slice(0, 7);
    assert.equal(EP.shiftPlanPeriod(1), true);
    assert.notEqual(EP.planUi.selectedDateKey.slice(0, 7), curMonth);
    assert.equal(EP.planUi.selectedDateKey, EP.planUi.cursorDateKey);
    const crossYearTitle = EP.formatPlanPeriodTitle('week', '2026-12-30');
    assert.ok(crossYearTitle.includes('2026') && crossYearTitle.includes('2027'));

    assert.equal(EP.selectPlanDate(tomorrowKey, true, { sketchStartMin: 600 }), true);
    assert.equal(EP.planUi.mode, 'day');
    assert.equal(EP.planUi.sketchFormOpen, true);
    assert.equal(getMockEl('plan-sk-start-time').value, '10:00');
    assert.equal(EP.selectPlanDate(pastKey, true, { selectedBlockId: 'blk_busy_0' }), true);
    assert.equal(EP.planUi.selectedBlockId, 'blk_busy_0');
    resetPlanToFocus();
  });

  test('47e. Daily Diary keyspace & shift-jump, past-date Manual Quick-Log, 2-tap delete & Rest Day parity', () => {
    const { todayKey, pastKey } = seedPlanFixture();
    EP.setWorkspaceView('plan');

    const dKey = EP.diaryNoteKey(pastKey);
    assert.equal(EP.isValidNoteKey(dKey), true);
    assert.equal(EP.isValidNoteKey('diary:not-a-date'), false);
    assert.equal(EP.openDiaryForDate(pastKey), true);
    assert.equal(EP.notesUi.tab, 'diary');
    assert.equal(getMockEl('notes-diary-date').value, pastKey);
    assert.equal(EP.saveActiveNoteDraft('Longer evening reflection for past day.'), true);
    assert.equal(EP.getState().notes[dKey].body, 'Longer evening reflection for past day.');
    assert.equal(EP.getState().notes[dKey].date, pastKey);
    getMockEl('notes-textarea').value = EP.getState().notes[dKey].body;
    EP.insertScratchStamp();
    assert.ok(EP.getState().notes[dKey].body.includes('['));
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
    assert.equal(EP.notesUi.diaryDateKey, null);
    assert.equal(EP.setNotesTab('scratch'), true);
    EP.closeModal('notes-drawer');

    const prevCount = EP.getState().days[pastKey].blocks.length;
    EP.openManualLogModal(pastKey);
    getMockEl('ml-minutes').value = '40';
    getMockEl('ml-time').value = '14:30';
    getMockEl('ml-intent').value = 'Offline past reading';
    EP.saveManualLog();
    assert.equal(EP.getState().days[pastKey].blocks.length, prevCount + 1);
    const addedPastBlk = EP.getState().days[pastKey].blocks[0];
    assert.equal(addedPastBlk.source, 'manual');
    assert.equal(addedPastBlk.actualMin, 40);

    const pastRowKey = `${pastKey}:${addedPastBlk.id}`;
    const delIdx = EP.getInscribedFocusBlocks(EP.getState().days[pastKey]).findIndex((b) => b.id === addedPastBlk.id);
    assert.ok(delIdx >= 0);
    EP.planUi.selectedBlockId = addedPastBlk.id;
    EP.handleSessionDeleteClick(delIdx, pastRowKey, pastKey);
    assert.equal(EP.getState().days[pastKey].blocks.length, prevCount + 1);
    EP.handleSessionDeleteClick(delIdx, pastRowKey, pastKey);
    assert.equal(EP.getState().days[pastKey].blocks.length, prevCount);
    assert.equal(EP.getState().days[pastKey].blocks.some((b) => b.id === addedPastBlk.id), false);
    assert.equal(EP.planUi.selectedBlockId, null);

    const restKey = EP.dateKeyOffset(todayKey, -3);
    assert.equal(EP.setDateDayMode(restKey, 'rest'), true);
    const ledgerDays = EP.buildLedgerDays(EP.getState(), todayKey);
    const restLedger = ledgerDays.find((d) => d.key === restKey);
    assert.equal(restLedger.isRestDay, true);
    assert.ok(EP.formatHeatDaySummary({ key: restKey, isRestDay: true, blocks: 0, floor: 0, minutes: 0, floorMet: false, napFree: null, recoveryWins: 0, avgRating: null }).includes('Rest Day'));
    assert.ok(EP.formatBaselineDaySummary({ key: restKey, isRestDay: true, blocks: 0, floor: 0, minutes: 0, floorMet: false }).includes('Rest Day'));

    resetPlanToFocus();
  });
}
