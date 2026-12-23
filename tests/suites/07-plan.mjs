/**
 * Ekagra Patta — Behavioral Suite: Native Calendar, Plan View & Daily Diary
 */
export function registerSuite({ test, assert, withReadOnly, EP, getMockEl }) {
  function resetPlanUiState() {
    EP.planUi.mode = 'month';
    EP.planUi.horizonMonths = 6;
    EP.planUi.stampMode = null;
    EP.planUi.toolsOpen = false;
    EP.planUi.cursorDateKey = null;
    EP.planUi.selectedDateKey = null;
    EP.planUi.selectedBlockId = null;
    EP.planUi.eventFormOpen = false;
    EP.planUi.editingEventId = null;
    EP.planUi.evtRecWeekdays = [];
    EP.planUi.sketchFormOpen = false;
    EP.planUi.editingBlockId = null;
    EP.planUi.sketchDraftStartMin = null;
    EP.planUi.sketchDraftKind = 'anchored';
    EP.planUi.sketchDraftBucket = 'anytime';
    EP.planUi.studioPadBeforeMin = 0;
    EP.planUi.studioPadAfterMin = 0;
  }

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
    resetPlanUiState();
    EP.setWorkspaceView('focus');
    return { s, todayKey, tomorrowKey, pastKey, pastEnd };
  }

  function resetPlanToFocus() {
    EP.setState(EP.createDefaultState());
    EP.setActiveDateKey(EP.localDateKey());
    resetPlanUiState();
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

    withReadOnly(() => {
      assert.equal(EP.setDateDayMode(tomorrowKey, 'rest'), false);
      assert.equal(EP.openCalendarEventEditor(null, tomorrowKey), false);
      assert.equal(EP.saveCalendarEvent(), false);
      assert.equal(EP.deleteCalendarEvent(evt.id), false);
      assert.equal(EP.openPlanSketchEditor(540, tomorrowKey), false);
      assert.equal(EP.savePlanSketch(), false);
    });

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

  test('52a. Pass B3 Pure Calendar Engine: civil math, leap/month-end clamping, RRULE/EXDATE, overlap lanes & open pockets', () => {
    // Leap year & month-end clamping
    assert.equal(EP.isLeapYear(2024), true);
    assert.equal(EP.isLeapYear(2026), false);
    assert.equal(EP.isLeapYear(2000), true);
    assert.equal(EP.isLeapYear(1900), false);
    assert.equal(EP.daysInCivilMonth(2024, 2), 29);
    assert.equal(EP.daysInCivilMonth(2026, 2), 28);
    assert.equal(EP.addCivilMonthsClamped('2024-01-31', 1), '2024-02-29');
    assert.equal(EP.addCivilMonthsClamped('2026-01-31', 1), '2026-02-28');
    assert.equal(EP.addCivilMonthsClamped('2026-01-31', 3), '2026-04-30');
    assert.equal(EP.getCivilWeekday('2026-12-23'), 3); // Wednesday

    // MONTHLY recurrence with leap-year Feb 29 clamping & EXDATE exclusion
    const monthlyEvt = {
      id: 'evt_m31', title: 'Month-end Review', kind: 'anchor', allDay: true,
      startDate: '2024-01-31', endDate: '2024-01-31', startMin: null, endMin: null,
      recurrence: { freq: 'monthly', interval: 1, byWeekday: [], until: '2024-04-30', exDates: ['2024-03-31'] }
    };
    const mOccs = EP.expandCalendarEventInRange(monthlyEvt, '2024-01-01', '2024-05-01');
    assert.equal(mOccs.length, 3);
    assert.equal(mOccs[0].startDate, '2024-01-31');
    assert.equal(mOccs[1].startDate, '2024-02-29');
    assert.equal(mOccs[2].startDate, '2024-04-30');

    // WEEKLY recurrence with BYDAY + INTERVAL=2 + UNTIL
    const weeklyEvt = {
      id: 'evt_wk2', title: 'Biweekly Lab', kind: 'anchor', allDay: false,
      startDate: '2026-12-07', endDate: '2026-12-07', startMin: 600, endMin: 660,
      recurrence: { freq: 'weekly', interval: 2, byWeekday: [1, 3], until: '2026-12-25', exDates: [] }
    };
    const wOccs = EP.expandCalendarRange({ [weeklyEvt.id]: weeklyEvt }, '2026-12-01', '2026-12-31');
    assert.equal(wOccs.length, 4); // Dec 7 (Mo), Dec 9 (We), Dec 21 (Mo), Dec 23 (We)
    assert.equal(wOccs[0].startDate, '2026-12-07');
    assert.equal(wOccs[1].startDate, '2026-12-09');
    assert.equal(wOccs[2].startDate, '2026-12-21');
    assert.equal(wOccs[3].startDate, '2026-12-23');

    // Overlap lane packing partitions overlapping clusters and resets non-overlapping items to lane 0
    const lanes = EP.packOverlapLanes([
      { id: 'a', startMin: 540, endMin: 660 },
      { id: 'b', startMin: 570, endMin: 630 },
      { id: 'c', startMin: 630, endMin: 690 },
      { id: 'd', startMin: 720, endMin: 780 }
    ]);
    assert.equal(lanes.length, 4);
    assert.equal(lanes.find((p) => p.item.id === 'a').laneCount, 2);
    assert.equal(lanes.find((p) => p.item.id === 'b').lane, 1);
    assert.equal(lanes.find((p) => p.item.id === 'c').lane, 1);
    assert.equal(lanes.find((p) => p.item.id === 'd').laneCount, 1);

    // Open-Pocket detection & 1-tap chain fill
    const { todayKey, tomorrowKey } = seedPlanFixture();
    const spans = [
      { startMin: 360, endMin: 540 }, // 06:00-09:00 busy
      { startMin: 630, endMin: 1380 } // 10:30-23:00 busy -> leaves 90m pocket 09:00-10:30 (fits 3x 25/5m)
    ];
    const pockets = EP.computeOpenPockets(tomorrowKey, EP.createEmptyDay(), spans, { startMin: 360, endMin: 1380 }, { focusMin: 25, restMin: 5 });
    assert.equal(pockets.length, 1);
    assert.equal(pockets[0].startMin, 540);
    assert.equal(pockets[0].endMin, 630);
    assert.equal(pockets[0].durationMin, 90);
    assert.equal(pockets[0].fitsCount, 3);

    const filled = EP.fillOpenPocketWithBlocks(tomorrowKey, 540, 630);
    assert.equal(filled, 3);
    const anchored = EP.getState().days[tomorrowKey].blocks.filter((b) => b.state === 'anchored');
    assert.equal(anchored.length, 3);
    assert.equal(anchored[0].plannedStartMin, 540);
    assert.equal(anchored[1].plannedStartMin, 570);
    assert.equal(anchored[2].plannedStartMin, 600);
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
    const sem = parsed.events.find((e) => e.externalUid === 'sem-101@uni.edu');
    assert.equal(sem.title, 'Systems Seminar, Part One');
    assert.equal(sem.startMin, 570);
    assert.equal(sem.endMin, 660);
    assert.equal(sem.recurrence.freq, 'weekly');
    assert.equal(sem.recurrence.byWeekday[0], 4);
    assert.equal(sem.recurrence.exDates[0], '2026-12-31');
    const hol = parsed.events.find((e) => e.externalUid === 'holiday-1@uni.edu');
    assert.equal(hol.allDay, true);
    assert.equal(hol.startDate, '2026-12-25');
    assert.equal(hol.endDate, '2026-12-25'); // exclusive DTEND 20261226 -> inclusive 2026-12-25

    // First import adds 2; second import updates 2 in place (idempotent by externalUid, zero duplicates)
    const first = EP.importIcsText(rawIcs, 'term.ics');
    assert.equal(first.added, 2);
    assert.equal(first.updated, 0);
    const second = EP.importIcsText(rawIcs.replace('Winter Break', 'Winter Recess'), 'term.ics');
    assert.equal(second.added, 0);
    assert.equal(second.updated, 2);
    assert.equal(Object.keys(EP.getState().calendar).length, 2);
    assert.ok(Object.values(EP.getState().calendar).some((e) => e.title === 'Winter Recess'));

    // UTF-8 byte-accurate 75-octet folding never exceeds 75 UTF-8 bytes per line
    const multiByteLine = `SUMMARY:${'एकाग्र '.repeat(12)}`;
    const foldedLines = EP.foldIcsLine(multiByteLine);
    assert.ok(foldedLines.length >= 2);
    assert.ok(foldedLines.slice(1).every((l) => l.startsWith(' ')));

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
    const masterLab = cParsed.events.find((e) => e.externalUid === 'count-series@uni.edu');
    const movedLab = cParsed.events.find((e) => e.externalUid === 'count-series@uni.edu::2026-12-14');
    assert.ok(masterLab && movedLab);
    assert.equal(masterLab.recurrence.until, '2026-12-21'); // 3 Mondays: Dec 7, Dec 14, Dec 21
    assert.equal(masterLab.recurrence.exDates.includes('2026-12-14'), true);
    assert.equal(masterLab.recurrence.exDates.includes('2026-12-21'), true);
    assert.equal(movedLab.startDate, '2026-12-15');
    assert.equal(movedLab.startMin, 840);
    // Expanding the parsed series emits Dec 7 (master) + Dec 15 (moved), skipping Dec 14 & cancelled Dec 21
    const cMap = Object.fromEntries(cParsed.events.map((e) => [e.id, e]));
    const cExpanded = EP.expandCalendarRange(cMap, '2026-12-01', '2026-12-31');
    assert.equal(cExpanded.length, 2);
    assert.equal(cExpanded[0].startDate, '2026-12-07');
    assert.equal(cExpanded[1].startDate, '2026-12-15');

    // Imported feed listing & clean bulk removal by sourceTag (leaves local events untouched)
    const feeds = EP.getImportedIcsFeeds(EP.getState());
    assert.equal(feeds.length, 1);
    assert.equal(feeds[0].sourceTag, 'term.ics');
    assert.equal(feeds[0].count, 2);
    assert.equal(EP.removeIcsFeed('term.ics'), 2);
    assert.equal(EP.getImportedIcsFeeds(EP.getState()).length, 0);
    assert.equal(Object.keys(EP.getState().calendar).length, 0);

    // Re-import + verify Night-Owl planned block (01:00 < cutoff 04:00) exports on civil dateKey + 1 and midnight-crossing block spans to +1
    EP.importIcsText(rawIcs, 'term.ics');
    EP.getState().dayCutoffMin = 240;
    const nextIso = EP.dateKeyOffset(todayKey, 1);
    EP.getState().days[todayKey] = EP.sanitizeDay({
      blocks: [
        {
          id: 'blk_owl_ics', kind: 'focus', state: 'anchored',
          goalId: EP.getState().goals[0].id, domainId: EP.getState().goals[0].domains[0].id,
          intent: 'Late owl block', posture: 'seated', bucket: null, plannedStartMin: 60, plannedMin: 45
        },
        {
          id: 'blk_mid_ics', kind: 'focus', state: 'anchored',
          goalId: EP.getState().goals[0].id, domainId: EP.getState().goals[0].domains[0].id,
          intent: 'Midnight span', posture: 'seated', bucket: null, plannedStartMin: 1420, plannedMin: 40
        }
      ]
    });
    const exp = EP.buildIcsExport(EP.getState(), { includePlanned: true, includeMilestones: true, fromDate: todayKey });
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
    s.goals[0].startDate = todayKey;
    s.goals[0].targetDate = EP.dateKeyOffset(todayKey, 20);
    s.goals[1].cycles = [{
      id: 'cyc_hz_1', name: 'Q1 Rhythm', startDate: todayKey, endDate: EP.dateKeyOffset(todayKey, 45),
      weeklyTargetDays: 4, weeklyTargetBlocks: 12, status: 'active', pattaSnapshot: null
    }];
    s.goals[2].targetDate = EP.dateKeyOffset(todayKey, 25); // 5d overlap with g0
    s.seasons = [{
      id: 'sea_hz_1', name: 'Exam Season', startDate: todayKey, endDate: EP.dateKeyOffset(todayKey, 30),
      unit: 'blocks', modeCalc: 'explicit', modes: { rest: 0, light: 3, standard: 5, sprint: 7 },
      offsets: { light: -2, sprint: 2 }, week: null, note: ''
    }];

    const overlaps = EP.detectHorizonDeadlineOverlaps(EP.getState(), todayKey, EP.dateKeyOffset(todayKey, 60), 14);
    assert.equal(overlaps.length, 1);
    assert.equal(overlaps[0].gapDays, 5);

    EP.setWorkspaceView('plan');
    assert.equal(EP.setPlanMode('horizon'), true);
    assert.equal(getMockEl('plan-horizon-view').hidden, false);
    assert.equal(getMockEl('plan-horizon-overlaps').hidden, false);
    assert.equal(getMockEl('plan-horizon-span-bar').hidden, false);
    assert.equal(EP.getHorizonSpanRange(todayKey, 3).months.length, 3);
    assert.equal(EP.setPlanHorizonMonths(12), true);
    assert.equal(EP.planUi.horizonMonths, 12);
    assert.equal(EP.shiftPlanPeriod(1), true);

    // Collapsible Plan Tools drawer + 1-tap Stamp Mode toggles cleanly
    assert.equal(EP.setPlanMode('month'), true);
    assert.equal(getMockEl('plan-tools-drawer').hidden, true);
    assert.equal(EP.togglePlanTools(), true);
    assert.equal(getMockEl('plan-tools-drawer').hidden, false);
    assert.equal(EP.togglePlanTools(false), false);
    assert.equal(EP.setPlanStampMode('sprint'), true);
    assert.equal(EP.planUi.stampMode, 'sprint');
    assert.equal(EP.planUi.toolsOpen, true);
    assert.equal(EP.setPlanStampMode('sprint'), true);
    assert.equal(EP.planUi.stampMode, null);

    // Local Event Editor saves Weekly recurrence cleanly
    assert.equal(EP.openCalendarEventEditor(null, tomorrowKey), true);
    getMockEl('plan-evt-title').value = 'Weekly Sync';
    getMockEl('plan-evt-kind').value = 'anchor';
    getMockEl('plan-evt-start-date').value = tomorrowKey;
    getMockEl('plan-evt-end-date').value = tomorrowKey;
    getMockEl('plan-evt-allday').checked = false;
    getMockEl('plan-evt-start-time').value = '15:00';
    getMockEl('plan-evt-end-time').value = '16:00';
    getMockEl('plan-evt-repeat').value = 'weekly';
    getMockEl('plan-evt-rec-interval').value = '1';
    getMockEl('plan-evt-rec-until').value = EP.dateKeyOffset(tomorrowKey, 28);
    assert.equal(EP.saveCalendarEvent(), true);
    const savedRecEvt = Object.values(EP.getState().calendar).find((e) => e.title === 'Weekly Sync');
    assert.ok(savedRecEvt && savedRecEvt.recurrence && savedRecEvt.recurrence.freq === 'weekly');
    // Editing a recurring event while viewing a later occurrence keeps Plan anchored on that date
    const laterOccKey = EP.dateKeyOffset(tomorrowKey, 7);
    EP.selectPlanDate(laterOccKey, false);
    assert.equal(EP.openCalendarEventEditor(savedRecEvt.id, laterOccKey), true);
    getMockEl('plan-evt-title').value = 'Weekly Sync Updated';
    assert.equal(EP.saveCalendarEvent(), true);
    assert.equal(EP.planUi.selectedDateKey, laterOccKey);
    const updatedRecEvt = EP.getState().calendar[savedRecEvt.id];
    assert.ok(updatedRecEvt && updatedRecEvt.title === 'Weekly Sync Updated');

    // Skip single occurrence appends EXDATE without deleting series
    assert.equal(EP.skipCalendarEventOccurrence(updatedRecEvt.id, tomorrowKey), true);
    assert.equal(updatedRecEvt.recurrence.exDates.includes(tomorrowKey), true);
    assert.equal(EP.expandCalendarEventInRange(updatedRecEvt, tomorrowKey, tomorrowKey).length, 0);
    resetPlanToFocus();
  });
}
