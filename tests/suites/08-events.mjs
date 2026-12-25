/**
 * Ekagra Patta — Behavioral Suite: Live wireEvents() Flows (15a/15b) & Rendered DOM Tree Verification
 */
export function registerSuite({ test, assert, EP, ctx, getMockEl }) {
  test('55a. Core wireEvents() (15a-events-core.js): header prefs, Data modal, backdrop/Esc close, keyboard shortcuts & input guard', () => {
    EP.setState(EP.createDefaultState());
    EP.setActiveDateKey(EP.localDateKey());
    EP.wireEvents();
    EP.renderAll();

    // 1) Header preference buttons toggle device prefs via real click events
    assert.equal(EP.getState().device.theme, 'light');
    getMockEl('btn-theme').click();
    assert.equal(EP.getState().device.theme, 'dark');
    getMockEl('btn-grayscale').click();
    assert.equal(EP.getState().device.grayscale, true);
    assert.equal(EP.getState().device.chime, true);
    getMockEl('btn-sound').click();
    assert.equal(EP.getState().device.chime, false);

    // 2) Footer Data button -> #data-modal -> Paste JSON drawer toggle -> Close & Backdrop click
    assert.equal(getMockEl('data-modal').hidden, true);
    getMockEl('btn-open-data').click();
    assert.equal(getMockEl('data-modal').hidden, false);
    assert.equal(getMockEl('data-paste-drawer').hidden, true);
    getMockEl('btn-paste-json').click();
    assert.equal(getMockEl('data-paste-drawer').hidden, false);
    assert.equal(getMockEl('btn-paste-json').getAttribute('aria-expanded'), 'true');
    getMockEl('btn-paste-backup-cancel').click();
    assert.equal(getMockEl('data-paste-drawer').hidden, true);
    getMockEl('data-modal').dispatchEvent({ type: 'click', target: getMockEl('data-modal'), bubbles: true });
    assert.equal(getMockEl('data-modal').hidden, true);

    // 3) Global keyboard shortcuts: F toggles Zen mode, N opens Notes drawer, Esc closes modal
    assert.equal(EP.shellUi.focusMode, false);
    ctx.document.dispatchEvent({ type: 'keydown', key: 'f', target: ctx.document.body });
    assert.equal(EP.shellUi.focusMode, true);
    ctx.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: ctx.document.body });
    assert.equal(EP.shellUi.focusMode, false);

    // Shortcuts MUST be ignored when typing inside an <input> or <textarea>
    const headInp = getMockEl('input-day-headline');
    assert.equal(headInp.tagName, 'INPUT');
    ctx.document.dispatchEvent({ type: 'keydown', key: 'f', target: headInp });
    assert.equal(EP.shellUi.focusMode, false);
    ctx.document.dispatchEvent({ type: 'keydown', key: 'n', target: getMockEl('notes-textarea') });
    assert.equal(getMockEl('notes-drawer').hidden, true);

    // Pressing N on body opens #notes-drawer, and Esc closes it cleanly
    ctx.document.dispatchEvent({ type: 'keydown', key: 'n', target: ctx.document.body });
    assert.equal(getMockEl('notes-drawer').hidden, false);
    ctx.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: ctx.document.body });
    assert.equal(getMockEl('notes-drawer').hidden, true);

    // 4) visibilitychange (hidden -> visible) runs lifecycle handler cleanly
    ctx.document.hidden = true;
    ctx.document.dispatchEvent({ type: 'visibilitychange' });
    ctx.document.hidden = false;
    ctx.document.dispatchEvent({ type: 'visibilitychange' });
  });

  test('55b. Temporal wireEvents() (15b-events-temporal.js) & rendered SVG DOM inspection: Dayline Key/tabs, Point marker click/Enter & Plan 3-way editor', () => {
    const todayKey = EP.localDateKey();
    const s = EP.createDefaultState();
    const g0 = s.goals[0];
    const d0 = g0.domains[0];
    s.calendar.evt_live_pt = {
      id: 'evt_live_pt',
      title: 'Submission Deadline',
      kind: 'milestone',
      timeMode: 'point',
      startDate: todayKey,
      endDate: todayKey,
      startMin: 1020,
      endMin: null,
      recurrence: null,
      goalId: g0.id,
      source: 'local',
      externalUid: null,
      sourceTag: null,
      updatedAt: Date.now()
    };
    const nowTs = EP.parseIsoDate(todayKey).getTime() + 10 * 3600000;
    s.days[todayKey] = EP.sanitizeDay({
      blocks: [
        { id: 'blk_dom_done', kind: 'focus', state: 'inscribed', goalId: g0.id, domainId: d0.id, intent: 'Morning pass', posture: 'seated', plannedMin: 25, startAt: nowTs - 1500000, endAt: nowTs, actualMin: 25, source: 'timer', rating: 4 },
        { id: 'blk_dom_plan', kind: 'focus', state: 'anchored', goalId: g0.id, domainId: d0.id, intent: 'Afternoon sketch', posture: 'seated', plannedStartMin: 840, plannedMin: 45 }
      ]
    });
    EP.setState(s);
    EP.setActiveDateKey(todayKey);
    EP.wireEvents();
    EP.renderAll();

    // 1) Inspect ACTUAL rendered SVG DOM tree inside #dayline-ribbon-host
    const ribbonHost = getMockEl('dayline-ribbon-host');
    assert.equal(ribbonHost.childElementCount, 1);
    const pointMarker = ribbonHost.querySelector('[data-dl-point-id="evt_live_pt"]');
    assert.ok(pointMarker);
    assert.equal(pointMarker.getAttribute('role'), 'button');
    assert.equal(pointMarker.getAttribute('tabindex'), '0');
    assert.ok(pointMarker.querySelector('.dl-point-diamond'));
    assert.ok(pointMarker.querySelector('.dl-point-hit'));
    assert.equal(ribbonHost.querySelectorAll('[data-dl-block-id]').length, 2);

    // 2) Bubbling click & Enter keydown on rendered point diamond invokes inspectDaylinePointMarker() toast on Focus
    const diamond = pointMarker.querySelector('.dl-point-diamond');
    diamond.click();
    assert.ok(getMockEl('toast').textContent.includes('17:00'));
    assert.ok(getMockEl('toast').textContent.includes('Submission Deadline'));
    getMockEl('toast').textContent = '';
    pointMarker.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });
    assert.ok(getMockEl('toast').textContent.includes('Submission Deadline'));

    // 3) Dayline Key legend toggle & Stream | List tab clicks
    assert.equal(getMockEl('dayline-legend-drawer').hidden, true);
    getMockEl('btn-dayline-legend').click();
    assert.equal(getMockEl('dayline-legend-drawer').hidden, false);
    assert.equal(getMockEl('btn-dayline-legend').getAttribute('aria-expanded'), 'true');
    getMockEl('btn-dayline-legend').click();
    assert.equal(getMockEl('dayline-legend-drawer').hidden, true);
    getMockEl('btn-dayline-list').click();
    assert.equal(EP.focusUi.daylineMode, 'list');
    assert.equal(getMockEl('dayline-stream-panel').hidden, true);
    getMockEl('btn-dayline-stream').click();
    assert.equal(EP.focusUi.daylineMode, 'stream');
    assert.equal(getMockEl('dayline-stream-panel').hidden, false);

    // 4) Plan Day ↗ handoff button opens Plan with Hours studio active and renders vertical point marker
    getMockEl('btn-dayline-open-plan').click();
    assert.equal(EP.shellUi.activeView, 'plan');
    assert.equal(EP.planUi.mode, 'month');
    assert.equal(EP.planUi.dayTab, 'hours');
    const studioHost = getMockEl('plan-studio-host');
    const studioPt = studioHost.querySelector('[data-dl-point-id="evt_live_pt"]');
    assert.ok(studioPt);
    assert.ok(studioPt.querySelector('.dl-point-lbl'));

    // Clicking the vertical Studio point marker opens #plan-event-editor directly in Point mode
    studioPt.click();
    assert.equal(EP.planUi.eventFormOpen, true);
    assert.equal(EP.planUi.editingEventId, 'evt_live_pt');
    assert.equal(EP.planUi.evtDraftTimeMode, 'point');
    assert.equal(getMockEl('plan-evt-end-date-field').hidden, true);
    assert.equal(getMockEl('plan-evt-end-time-field').hidden, true);

    // Clicking 3-way timing buttons switches between All-day, Timed, and Point live
    getMockEl('btn-plan-evt-mode-allday').click();
    assert.equal(EP.planUi.evtDraftTimeMode, 'allDay');
    assert.equal(getMockEl('plan-evt-time-row').hidden, true);
    assert.equal(getMockEl('plan-evt-end-date-field').hidden, false);
    getMockEl('btn-plan-evt-mode-interval').click();
    assert.equal(EP.planUi.evtDraftTimeMode, 'interval');
    assert.equal(getMockEl('plan-evt-time-row').hidden, false);
    assert.equal(getMockEl('plan-evt-end-time-field').hidden, false);
    getMockEl('btn-plan-evt-cancel').click();
    assert.equal(EP.planUi.eventFormOpen, false);
  });

  test('55c. Navigation API (window.navigation) & History API fallback: swipe-back across panes, Plan zoom/sheet/editors, modals, subviews & Zen', async () => {
    const todayKey = EP.localDateKey();
    const s = EP.createDefaultState();
    EP.setState(s);
    EP.setActiveDateKey(todayKey);
    EP.setWorkspaceView('focus');
    EP.renderAll();

    // Part A: Native Navigation API (window.navigation)
    const origNav = ctx.navigation;
    const origVt = ctx.document.startViewTransition;
    let vtCount = 0;
    ctx.document.startViewTransition = (cb) => { vtCount += 1; cb(); return { finished: Promise.resolve() }; };

    const navListeners = [];
    const navEntries = [];
    let curIdx = 0;
    const makeEntry = (idx, st) => ({
      index: idx,
      key: `nav_k_${idx}`,
      url: ctx.location.href,
      getState: () => (st ? structuredClone(st) : undefined),
      _setState(next) { st = next ? structuredClone(next) : undefined; }
    });
    navEntries.push(makeEntry(0, null));

    const fireNavEvent = (type, targetIdx, info = undefined, opts = {}) => {
      const targetEntry = navEntries[targetIdx];
      let interceptedHandler = null;
      const ev = {
        navigationType: type,
        canIntercept: opts.canIntercept !== false,
        downloadRequest: opts.downloadRequest || null,
        formData: opts.formData || null,
        hasUAVisualTransition: Boolean(opts.hasUAVisualTransition),
        info,
        destination: {
          url: targetEntry.url,
          sameDocument: true,
          getState: () => targetEntry.getState()
        },
        intercept({ handler }) { interceptedHandler = handler; }
      };
      for (const fn of navListeners.slice()) fn(ev);
      if (interceptedHandler) {
        curIdx = targetIdx;
        interceptedHandler();
        return true;
      }
      return false;
    };

    ctx.navigation = {
      get currentEntry() { return navEntries[curIdx]; },
      entries: () => navEntries.slice(),
      addEventListener(t, fn) { if (t === 'navigate') navListeners.push(fn); },
      removeEventListener(t, fn) {
        const i = navListeners.indexOf(fn);
        if (t === 'navigate' && i >= 0) navListeners.splice(i, 1);
      },
      updateCurrentEntry({ state: nextState }) { navEntries[curIdx]._setState(nextState); },
      navigate(_url, { state: nextState, history: mode, info } = {}) {
        if (mode === 'replace') {
          navEntries[curIdx]._setState(nextState);
          return { committed: Promise.resolve(), finished: Promise.resolve() };
        }
        const nextIdx = curIdx + 1;
        navEntries.splice(nextIdx, navEntries.length - nextIdx, makeEntry(nextIdx, nextState));
        fireNavEvent('push', nextIdx, info);
        return { committed: Promise.resolve(), finished: Promise.resolve() };
      },
      back({ info } = {}) {
        if (curIdx <= 0) return { committed: Promise.resolve(), finished: Promise.resolve() };
        fireNavEvent('traverse', curIdx - 1, info);
        return { committed: Promise.resolve(), finished: Promise.resolve() };
      }
    };

    try {
      assert.equal(EP.initAppNavigation(), 'navigation');
      assert.equal(ctx.navigation.currentEntry.getState().view, 'focus');

      // 1) Reload & download events are never intercepted
      assert.equal(fireNavEvent('reload', 0), false);
      assert.equal(fireNavEvent('push', 0, undefined, { downloadRequest: 'backup.json' }), false);

      // 2) Focus -> Plan (Month) -> Week (Day Sheet always open) -> Hours -> Event Editor
      EP.setWorkspaceView('plan');
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(ctx.navigation.currentEntry.getState().view, 'plan');

      EP.setPlanMode('week');
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      assert.equal(getMockEl('plan-day-sheet').hidden, false);

      EP.setPlanDayTab('hours');
      EP.flushAppNav();
      assert.equal(curIdx, 3);

      EP.openCalendarEventEditor(null, todayKey);
      EP.flushAppNav();
      assert.equal(curIdx, 4);
      assert.equal(EP.planUi.eventFormOpen, true);

      // Swipe back unwinds step-by-step: Event Editor -> Agenda -> Month -> Focus
      assert.equal(fireNavEvent('traverse', 3), true);
      assert.equal(EP.planUi.eventFormOpen, false);

      assert.equal(fireNavEvent('traverse', 2), true);
      assert.equal(EP.planUi.dayTab, 'agenda');

      assert.equal(fireNavEvent('traverse', 1), true);
      assert.equal(EP.planUi.mode, 'month');

      // Toggling Month -> Week -> shift week -> Month unwinds cleanly and preserves shifted date on Entry 1
      EP.setPlanMode('week');
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      EP.shiftPlanPeriod(1);
      EP.flushAppNav();
      const shiftedWeekDate = EP.planUi.selectedDateKey;
      EP.setPlanMode('month');
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(ctx.navigation.currentEntry.getState().planMode, 'month');
      assert.equal(ctx.navigation.currentEntry.getState().planDate, shiftedWeekDate);
      EP.jumpPlanToday();
      EP.flushAppNav();
      assert.equal(curIdx, 1);

      // Period navigation (shiftPlanPeriod / jumpPlanToday) updates current history entry & pops open editors
      EP.shiftPlanPeriod(1);
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(ctx.navigation.currentEntry.getState().planDate, EP.planUi.selectedDateKey);
      EP.openCalendarEventEditor(null, EP.planUi.selectedDateKey);
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      EP.jumpPlanToday();
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(ctx.navigation.currentEntry.getState().planDate, todayKey);
      assert.equal(ctx.navigation.currentEntry.getState().planEditor, null);

      // Selecting another date while an editor is open pops the editor entry & updates base date cleanly
      const otherNavDate = EP.dateKeyOffset(todayKey, 2);
      EP.openCalendarEventEditor(null, todayKey);
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      EP.selectPlanDate(otherNavDate, false);
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(ctx.navigation.currentEntry.getState().planDate, otherNavDate);
      assert.equal(ctx.navigation.currentEntry.getState().planEditor, null);
      EP.jumpPlanToday();
      EP.flushAppNav();

      // Deleting an actively edited event pops the editor's history entry cleanly
      const delEvtId = 'evt_nav_del';
      EP.getState().calendar[delEvtId] = EP.sanitizeCalendarEvent({
        id: delEvtId, title: 'Temp Anchor', startDate: todayKey, endDate: todayKey,
        timeMode: 'allDay', startMin: null, endMin: null, kind: 'anchor', source: 'local'
      });
      EP.openCalendarEventEditor(delEvtId, todayKey);
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      assert.equal(EP.deleteCalendarEvent(delEvtId), true);
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(ctx.navigation.currentEntry.getState().planEditor, null);

      // Flush pending VT microtasks so activeViewTransition is false, then prove hasUAVisualTransition suppresses duplicate startViewTransition on Plan -> Focus
      await Promise.resolve();
      await Promise.resolve();
      const vtBeforeUa = vtCount;
      assert.equal(fireNavEvent('traverse', 0, undefined, { hasUAVisualTransition: true }), true);
      assert.equal(EP.shellUi.activeView, 'focus');
      assert.equal(vtCount, vtBeforeUa);

      // 3) Modals + subviews: Notes + Search, Goal Manager + Archive, Settings + Guide, Zen Mode
      EP.openNotesDrawer('scratch');
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      EP.toggleNotesSearch(true);
      EP.flushAppNav();
      assert.equal(curIdx, 2);

      // Swipe back closes Search first, then closes Notes drawer cleanly
      assert.equal(fireNavEvent('traverse', 1), true);
      assert.equal(EP.notesUi.searchOpen, false);
      assert.equal(getMockEl('notes-drawer').hidden, false);

      // Diary date context is captured and restored across Back/Forward traversal
      const pastDiaryKey = EP.dateKeyOffset(todayKey, -3);
      EP.setDiaryDate(pastDiaryKey);
      EP.flushAppNav();
      assert.equal(ctx.navigation.currentEntry.getState().notesDiaryDate, pastDiaryKey);
      assert.equal(fireNavEvent('traverse', 0), true);
      assert.equal(getMockEl('notes-drawer').hidden, true);
      assert.equal(fireNavEvent('traverse', 1), true);
      assert.equal(getMockEl('notes-drawer').hidden, false);
      assert.equal(EP.notesUi.tab, 'diary');
      assert.equal(EP.notesUi.diaryDateKey, pastDiaryKey);

      // Domain peek pin is also preserved across Back/Forward traversal (including when Notes drawer is already open)
      const secondGoalDomId = EP.getState().goals[1]?.domains?.[0]?.id;
      assert.ok(secondGoalDomId);
      EP.openNotesDrawer('domain', null, secondGoalDomId);
      EP.flushAppNav();
      assert.equal(ctx.navigation.currentEntry.getState().notesDomainId, secondGoalDomId);
      assert.equal(fireNavEvent('traverse', 0), true);
      assert.equal(getMockEl('notes-drawer').hidden, true);
      assert.equal(fireNavEvent('traverse', 1), true);
      assert.equal(getMockEl('notes-drawer').hidden, false);
      assert.equal(EP.notesUi.tab, 'domain');
      assert.equal(EP.notesUi.pinnedDomainId, secondGoalDomId);
      assert.equal(fireNavEvent('traverse', 0), true);
      assert.equal(getMockEl('notes-drawer').hidden, true);

      // Backup import pops the Data modal entry off the nav stack cleanly without leaving a duplicate step
      EP.openDataModal(false);
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      const origConfirmNav = ctx.window.confirm;
      ctx.window.confirm = () => true;
      try {
        const bakJson = JSON.stringify(EP.buildBackupPayload(EP.createDefaultState()));
        await EP.applyBackupJsonText(bakJson);
        EP.flushAppNav();
        assert.equal(getMockEl('data-modal').hidden, true);
        assert.equal(curIdx, 0);
      } finally {
        ctx.window.confirm = origConfirmNav;
      }

      // Closing Settings via × button silently pops the modal entry off the stack
      EP.openSettingsModal('prefs');
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      EP.setSettingsTab('guide');
      EP.flushAppNav();
      assert.equal(curIdx, 1); // Tab switch inside Settings replaces rather than pushes
      EP.closeModal('settings-modal');
      EP.flushAppNav();
      assert.equal(curIdx, 0);

      // Goal Manager Archive drill-in + Zen Mode swipe-back
      EP.openGoalManager(false);
      EP.flushAppNav();
      EP.setGoalManagerView('archive');
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      assert.equal(fireNavEvent('traverse', 1), true);
      assert.equal(EP.gm.viewMode, 'manage');
      assert.equal(fireNavEvent('traverse', 0), true);
      assert.equal(getMockEl('goal-manager-modal').hidden, true);

      EP.setFocusMode(true);
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(fireNavEvent('traverse', 0), true);
      assert.equal(EP.shellUi.focusMode, false);

      // Part A2: On file:// (opaque origin), initAppNavigation must bypass window.navigation and use History fallback
      EP.teardownAppNavigation();
      const origProto = ctx.location.protocol;
      const origOrigin = ctx.location.origin;
      ctx.location.protocol = 'file:';
      ctx.location.origin = 'null';
      try {
        assert.equal(EP.initAppNavigation(), 'history');
      } finally {
        EP.teardownAppNavigation();
        ctx.location.protocol = origProto;
        ctx.location.origin = origOrigin;
      }

      // Part B: History API fallback (when window.navigation is unavailable)
      ctx.navigation = undefined;
      const histStack = [];
      let histIdx = -1;
      const origHist = ctx.history;
      ctx.history = {
        get state() { return histIdx >= 0 ? histStack[histIdx] : null; },
        replaceState(st) {
          if (histIdx < 0) { histStack.push(st); histIdx = 0; }
          else histStack[histIdx] = st;
        },
        pushState(st) {
          histStack.splice(histIdx + 1, histStack.length - histIdx - 1, st);
          histIdx = histStack.length - 1;
        },
        back() {
          if (histIdx <= 0) return;
          histIdx -= 1;
          ctx.dispatchEvent({ type: 'popstate', state: histStack[histIdx] });
        }
      };
      try {
        assert.equal(EP.initAppNavigation(), 'history');
        assert.equal(histIdx, 0);
        EP.setWorkspaceView('insights');
        EP.flushAppNav();
        assert.equal(histIdx, 1);
        EP.openDataModal(false);
        EP.flushAppNav();
        assert.equal(histIdx, 2);
        // Browser Back closes Data modal, second Back returns from Insights to Focus
        ctx.history.back();
        assert.equal(getMockEl('data-modal').hidden, true);
        assert.equal(EP.shellUi.activeView, 'insights');
        ctx.history.back();
        assert.equal(EP.shellUi.activeView, 'focus');
        // History fallback also pops & syncs date cleanly when jumpPlanToday closes an open Plan editor
        EP.setWorkspaceView('plan');
        EP.flushAppNav();
        assert.equal(histIdx, 1);
        EP.shiftPlanPeriod(1);
        EP.flushAppNav();
        EP.openCalendarEventEditor(null, EP.planUi.selectedDateKey);
        EP.flushAppNav();
        assert.equal(histIdx, 2);
        EP.jumpPlanToday();
        EP.flushAppNav();
        assert.equal(histIdx, 1);
        assert.equal(ctx.history.state.planDate, todayKey);
        assert.equal(ctx.history.state.planEditor, null);
      } finally {
        EP.teardownAppNavigation();
        ctx.history = origHist;
      }
    } finally {
      EP.teardownAppNavigation();
      ctx.navigation = origNav;
      ctx.document.startViewTransition = origVt;
      EP.setWorkspaceView('focus');
      EP.renderAll();
    }
  });

  test('55d. Performance invariants: integer ISO math, Month grid DOM reuse, targeted Insights card toggles & abortable note search', async () => {
    const todayKey = EP.localDateKey();
    const s = EP.createDefaultState();
    EP.setState(s);
    EP.setActiveDateKey(todayKey);
    EP.wireEvents();
    EP.renderAll();

    // 1) Pure-integer isValidIsoDate, dateKeyOffset & daysUntil across leap boundaries
    assert.equal(EP.isValidIsoDate('2024-02-29'), true);
    assert.equal(EP.isValidIsoDate('2026-02-29'), false);
    assert.equal(EP.isValidIsoDate('1900-02-29'), false);
    assert.equal(EP.isValidIsoDate('2000-02-29'), true);
    assert.equal(EP.isValidIsoDate('2026-13-01'), false);
    assert.equal(EP.isValidIsoDate('bad-date'), false);
    assert.equal(EP.dateKeyOffset('2024-02-28', 1), '2024-02-29');
    assert.equal(EP.dateKeyOffset('2024-03-01', -1), '2024-02-29');
    assert.equal(EP.daysUntil('2024-03-01', '2024-02-28'), 2);
    assert.equal(EP.daysUntil('2026-03-01', '2026-02-28'), 1);

    // 2) Same-month date selection reuses existing Month grid DOM nodes in-place (zero cell rebuild)
    EP.setWorkspaceView('plan');
    const grid = getMockEl('plan-month-grid');
    const firstCellRef = grid.children[0];
    const otherKey = EP.getMonthGridDates(todayKey).find((c) => c.inMonth && c.dateKey !== todayKey)?.dateKey;
    assert.ok(firstCellRef && otherKey);
    EP.selectPlanDate(otherKey, false);
    assert.equal(grid.children[0], firstCellRef);
    assert.equal(grid.querySelector(`[data-plan-select-date="${otherKey}"]`)?.classList.contains('is-selected'), true);
    assert.equal(grid.querySelector(`[data-plan-select-date="${todayKey}"]`)?.classList.contains('is-selected'), false);

    // 3) Targeted Insights toggles update their own card without rebuilding unrelated cards
    EP.setWorkspaceView('insights');
    const staleList = getMockEl('ins-stale-list');
    const staleChildBefore = staleList.children[0] || null;
    getMockEl('ins-rhy-week').click();
    assert.equal(EP.insightsUi.rhythmTab, 'weekday');
    assert.equal(staleList.children[0] || null, staleChildBefore);
    getMockEl('ins-dom-scope-all').click();
    assert.equal(EP.insightsUi.domainScope, 'all');
    assert.equal(staleList.children[0] || null, staleChildBefore);
    getMockEl('ins-heat-30').click();
    assert.equal(EP.insightsUi.heatSpan, 30);
    assert.equal(getMockEl('ins-heat-title').textContent, '30-Day Consistency Heatmap');
    assert.equal(staleList.children[0] || null, staleChildBefore);

    // 4) Week ledger reuses all 8 DOM rows in-place, Horizon SVG is cached across date clicks, & Month<->Week preserves stationary Day Sheet editor + sets row-anchored CSS vars
    EP.setWorkspaceView('plan');
    EP.setPlanMode('month');
    const hzHost = getMockEl('plan-horizon-host');
    const hzSvgRef = hzHost.children[0];
    assert.ok(hzSvgRef);
    assert.equal(EP.openCalendarEventEditor(null, todayKey), true);
    assert.equal(EP.planUi.eventFormOpen, true);
    EP.setPlanMode('week');
    assert.equal(EP.planUi.eventFormOpen, true); // Stationary Day Sheet editor stays open across Month -> Week
    assert.ok(ctx.document.documentElement.style.getPropertyValue('--plan-week-origin-y').endsWith('%'));
    assert.ok(ctx.document.documentElement.style.getPropertyValue('--plan-clip-top').endsWith('%'));
    assert.ok(ctx.document.documentElement.style.getPropertyValue('--plan-clip-bot').endsWith('%'));
    assert.equal(hzHost.children[0], hzSvgRef); // Horizon SVG reused via planHorizonCache
    assert.equal(EP.togglePlanHorizon(false), false);
    assert.equal(EP.togglePlanHorizon(true), true);
    assert.equal(hzHost.children[0], hzSvgRef); // Horizon SVG reused across collapse/re-expand
    // Horizon Minimap: distinct current-month (.hz-cur-month) & active-period (.hz-active-band) shades, in-place glide across month shifts, full-column month jump, tab-preserving marker click & Goal row shortcut
    const curMonthShade = hzSvgRef.querySelector('.hz-cur-month');
    const activeBand = hzSvgRef.querySelector('.hz-active-band');
    const activeCap = hzSvgRef.querySelector('.hz-active-cap');
    assert.ok(curMonthShade && activeBand && activeCap);
    const weekBandW = Number(activeBand.getAttribute('width'));
    const monthHits = hzHost.querySelectorAll('.hz-month-hit[data-hz-open-month]');
    assert.equal(monthHits.length, 6);
    // Clicking the 2nd month column while in Week mode jumps to that month in Month mode, resets open editor & glides the band in-place without rebuilding the SVG
    monthHits[1].click();
    assert.equal(EP.planUi.mode, 'month');
    assert.equal(EP.planUi.eventFormOpen, false);
    assert.equal(hzHost.children[0], hzSvgRef);
    assert.ok(Number(activeBand.getAttribute('width')) > weekBandW);
    assert.notEqual(activeBand.getAttribute('x'), curMonthShade.getAttribute('x'));
    // Clicking current month column returns to todayKey while preserving SVG identity
    monthHits[0].click();
    assert.equal(EP.planUi.selectedDateKey, todayKey);
    assert.equal(hzHost.children[0], hzSvgRef);
    // Clicking a Horizon left-gutter Goal row opens Goal Manager directly to that Goal
    const hzGoalRow = hzHost.querySelector('[data-hz-open-goal]');
    assert.ok(hzGoalRow);
    hzGoalRow.click();
    assert.equal(getMockEl('goal-manager-modal').hidden, false);
    assert.equal(EP.gm.selectedGoalId, hzGoalRow.getAttribute('data-hz-open-goal'));
    EP.closeModal('goal-manager-modal');
    // Clicking a Horizon date marker preserves current Day Sheet tab (Agenda stays Agenda)
    EP.setPlanDayTab('agenda');
    const hzMarker = hzHost.querySelector('[data-hz-open-date]');
    if (hzMarker) {
      hzMarker.click();
      assert.equal(EP.planUi.dayTab, 'agenda');
    }
    EP.jumpPlanToday();
    EP.setPlanMode('week');
    const wkLedger = getMockEl('plan-week-ledger');
    assert.equal(wkLedger.children.length, 8);
    const wkAxisRef = wkLedger.children[0];
    const wkDates = EP.getWeekDates(todayKey);
    const wkAlt = wkDates.find((d) => d !== todayKey) || wkDates[0];
    EP.selectPlanDate(todayKey, false);
    assert.equal(wkLedger.children[0], wkAxisRef);
    assert.equal(hzHost.children[0], hzSvgRef);
    assert.equal(wkLedger.querySelector(`[data-plan-week-date="${todayKey}"]`)?.classList.contains('is-selected'), true);
    EP.selectPlanDate(wkAlt, false);
    assert.equal(wkLedger.children[0], wkAxisRef);
    assert.equal(wkLedger.querySelector(`[data-plan-week-date="${wkAlt}"]`)?.classList.contains('is-selected'), true);
    assert.equal(wkLedger.querySelector(`[data-plan-week-date="${todayKey}"]`)?.classList.contains('is-selected'), false);

    // 5) getImportedIcsFeeds memoizes cleanly & invalidates on ICS mutations; getDaySummary computes avgRating in 1 pass
    const feeds1 = EP.getImportedIcsFeeds(EP.getState());
    const feeds2 = EP.getImportedIcsFeeds(EP.getState());
    assert.equal(feeds1, feeds2);
    const ratedDay = EP.sanitizeDay({
      blocks: [
        { id: 'blk_r1', kind: 'focus', state: 'inscribed', goalId: s.goals[0].id, domainId: s.goals[0].domains[0].id, plannedMin: 25, startAt: 1700000000000, endAt: 1700001500000, actualMin: 25, posture: 'seated', source: 'timer', rating: 5 },
        { id: 'blk_r2', kind: 'focus', state: 'inscribed', goalId: s.goals[0].id, domainId: s.goals[0].domains[0].id, plannedMin: 25, startAt: 1700002000000, endAt: 1700003500000, actualMin: 25, posture: 'seated', source: 'timer', rating: 4 }
      ]
    });
    assert.equal(EP.getDaySummary(ratedDay).avgRating, 4.5);

    // 6) In-place Plan editor mount preserves real sheet-slot DOM attachment on timing-mode toggles & pure-integer Month/Week grids cover leap Feb
    const febLeap = EP.getMonthGridDates('2024-02-15');
    assert.ok(febLeap.some((c) => c.dateKey === '2024-02-29' && c.inMonth));
    assert.equal(EP.getWeekDates('2024-02-29')[0], '2024-02-26');
    getMockEl('plan-day-sheet').append(getMockEl('plan-agenda-pane'));
    EP.setPlanMode('month');
    EP.setPlanDayTab('agenda');
    assert.equal(EP.openCalendarEventEditor(null, todayKey), true);
    const evtForm = getMockEl('plan-event-editor');
    const origParent = evtForm.parentElement;
    assert.ok(origParent);
    assert.equal(origParent.dataset.planSlot, 'editor');
    assert.notEqual(origParent.id, 'plan-editors-dock');
    let appendCount = 0;
    const origAppend = origParent.append.bind(origParent);
    origParent.append = (...items) => { appendCount += 1; return origAppend(...items); };
    try {
      EP.setPlanEventTimeMode('point');
      EP.togglePlanEvtMore(true);
      assert.equal(appendCount, 0); // Editor stayed mounted in sheet slot without detach/re-append
    } finally {
      origParent.append = origAppend;
      EP.closeCalendarEventEditor();
    }

    // 7) O(7) countTrackWeekDays matches computeCycleStats.weekDays & computeGoalCompletionStats memoizes cleanly
    const trk = EP.getState().goals.find((g) => g.kind === 'track');
    const cy = { id: 'cyc_perf', name: 'Sprint', startDate: EP.getWeekDates(todayKey)[0], endDate: '', weeklyTargetDays: 4, weeklyTargetBlocks: 8, status: 'active', pattaSnapshot: null };
    const stNow = EP.getState();
    stNow.days[todayKey] = EP.sanitizeDay({
      blocks: [
        { id: 'blk_trk_1', kind: 'focus', state: 'inscribed', goalId: trk.id, domainId: trk.domains[0].id, plannedMin: 25, startAt: 1700000000000, endAt: 1700001500000, actualMin: 25, posture: 'seated', source: 'timer', rating: 5 }
      ]
    });
    assert.equal(EP.countTrackWeekDays(stNow, trk.id, cy, todayKey), 1);
    assert.equal(EP.computeCycleStats(stNow, trk, cy, todayKey).weekDays, 1);
    const cs1 = EP.computeGoalCompletionStats(stNow, trk);
    const cs2 = EP.computeGoalCompletionStats(stNow, trk);
    assert.equal(cs1, cs2);
    assert.equal(cs1.totalBlocks, 1);

    // 8) Plan Rhythm Seasons jump opens Settings with seasons accordion expanded & Plan headline blur skips no-op writes
    EP.setWorkspaceView('plan');
    getMockEl('btn-plan-tools-season').click();
    assert.equal(getMockEl('settings-modal').hidden, false);
    assert.equal(EP.settingsUi.seasonsOpen, true);
    EP.closeModal('settings-modal');
    assert.equal(EP.settingsUi.seasonsOpen, false);

    const foot = getMockEl('plan-sheet-foot');
    const hlInp = foot.querySelector('[data-plan-headline-date]');
    assert.ok(hlInp);
    const revBeforeNoop = EP.storage.getRev('days');
    foot.dispatchEvent({ type: 'focusout', target: hlInp, bubbles: true });
    assert.equal(EP.storage.getRev('days'), revBeforeNoop);
    hlInp.value = 'Quiet focused day';
    foot.dispatchEvent({ type: 'input', target: hlInp, bubbles: true });
    assert.equal(EP.getState().days[hlInp.dataset.planHeadlineDate]?.headline, 'Quiet focused day');
    assert.equal(foot.querySelector('[data-plan-headline-status]')?.textContent, 'Saved');
    // Same-date Plan re-render reuses the live headline <input> in-place and preserves focus/status
    ctx.document.activeElement = hlInp;
    hlInp.value = 'Quiet focused day (editing)';
    EP.togglePlanTools(true);
    EP.togglePlanTools(false);
    assert.equal(foot.querySelector('[data-plan-headline-date]'), hlInp);
    assert.equal(hlInp.value, 'Quiet focused day (editing)');
    assert.equal(foot.querySelector('[data-plan-headline-status]')?.textContent, 'Saved');
    ctx.document.activeElement = null;

    // 9) Cross-view invalidation parity: past-6d day mode -> Focus ledger, rest/past-sketch mutations -> Insights, Plan manual log marks Focus dirty lazily
    EP.setWorkspaceView('plan');
    EP.shellUi.dirtyViews.clear();
    const past2Key = EP.dateKeyOffset(todayKey, -2);
    assert.equal(EP.setDateDayMode(past2Key, 'rest'), true);
    assert.equal(EP.shellUi.dirtyViews.has('focus'), true);
    assert.equal(EP.shellUi.dirtyViews.has('insights'), true);

    const restDay = EP.getState().days[todayKey] || (EP.getState().days[todayKey] = EP.sanitizeDay({}));
    restDay.blocks.push({
      id: 'blk_rest_inv', kind: 'rest', state: 'inscribed',
      goalId: null, domainId: null, intent: 'Walk', posture: 'seated',
      bucket: null, plannedStartMin: null, plannedMin: 5,
      startAt: 1700004000000, endAt: 1700004300000, actualMin: 5,
      source: 'timer', rating: null, ref: null
    });
    EP.shellUi.dirtyViews.clear();
    assert.equal(EP.removeRestBlock(todayKey, 'blk_rest_inv'), true);
    assert.equal(EP.shellUi.dirtyViews.has('insights'), true);

    EP.getState().days[past2Key].blocks.push({
      id: 'blk_past_sk', kind: 'focus', state: 'anchored',
      goalId: s.goals[0].id, domainId: s.goals[0].domains[0].id, intent: 'Old plan', posture: 'seated',
      bucket: null, plannedStartMin: 600, plannedMin: 25,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    EP.shellUi.dirtyViews.clear();
    assert.equal(EP.removePlanDateBlock(past2Key, 'blk_past_sk'), true);
    assert.equal(EP.shellUi.dirtyViews.has('insights'), true);

    EP.shellUi.dirtyViews.clear();
    EP.openManualLogModal(todayKey);
    getMockEl('ml-minutes').value = '20';
    getMockEl('ml-time').value = '';
    EP.saveManualLog();
    assert.equal(EP.shellUi.dirtyViews.has('focus'), true);

    // Loading a planned block from Plan with switchToFocus switches directly to Focus and marks Plan dirty if goal activated
    const todayRec = EP.getState().days[todayKey] || (EP.getState().days[todayKey] = EP.sanitizeDay({}));
    const stagedBlk = {
      id: 'blk_load_plan_1', kind: 'focus', state: 'anchored',
      goalId: s.goals[0].id, domainId: s.goals[0].domains[0].id, intent: 'Direct switch', posture: 'seated',
      bucket: null, plannedStartMin: 660, plannedMin: 30,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    };
    todayRec.blocks.push(stagedBlk);
    assert.equal(EP.loadPlannedBlockIntoFocus(stagedBlk.id, { switchToFocus: true }), true);
    assert.equal(EP.shellUi.activeView, 'focus');
    assert.equal(EP.timer.activeBlockId, stagedBlk.id);

    // 9b) Non-clickable inspector Dayline SVG point marker inserts zero coerced "false" text nodes
    const ptState = EP.createDefaultState();
    ptState.calendar.evt_insp_pt = EP.sanitizeCalendarEvent({
      id: 'evt_insp_pt', title: 'Exam Cutoff', startDate: todayKey, endDate: todayKey,
      timeMode: 'point', startMin: 600, endMin: null, kind: 'milestone', source: 'local'
    });
    const inspProj = EP.getDayProjection(ptState, todayKey);
    const inspSvg = EP.renderDaylineSvg({ stateRef: ptState, dateKey: todayKey, projection: inspProj, density: 'inspector', interactive: false });
    const ptGroup = inspSvg.querySelector('.dl-point-marker');
    assert.ok(ptGroup);
    assert.equal(ptGroup.children.every((ch) => ch !== false && String(ch) !== 'false'), true);

    // 10) Abortable noteRepo.search bails immediately when shouldContinue returns false
    EP.noteRepo.save('scratch', 'Unique performance test needle alpha', true);
    const liveHits = await EP.noteRepo.search('needle alpha', 12, () => true);
    assert.equal(liveHits.length, 1);
    const abortedHits = await EP.noteRepo.search('needle alpha', 12, () => false);
    assert.equal(abortedHits.length, 0);
  });
}
