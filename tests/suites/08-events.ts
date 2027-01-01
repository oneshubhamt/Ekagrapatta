import type { AnchoredFocusBlock, NavSnapshot, TrackCycle } from '../../src/ts/types/index.ts';
import {
  asAnchored,
  asNavSnapshot,
  asRaw,
  at,
  blkId,
  cycId,
  domId,
  evtId,
  historyState,
  iso,
  must,
  navState,
  noteKey
} from '../types.ts';
import type { SuiteContext } from '../types.ts';
/**
 * Ekagra Patta — Behavioral Suite: Live wireEvents() Flows (15a/15b) & Rendered DOM Tree Verification
 */
export function registerSuite({ test, assert, deepEq, withReadOnly, patchTimer, EP, ctx, getMockEl, makeEl }: SuiteContext): void {
  test('55a. Core wireEvents() (events/core.ts): header prefs, Data modal, backdrop/Esc close, keyboard shortcuts & input guard', () => {
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(EP.localDateKey());
    EP.wireEvents();
    EP.wireEvents(); // Idempotent guard prevents duplicate DOM listener binding
    EP.renderAll();

    // 1) Header preference buttons toggle device prefs via real click events
    assert.equal(EP.runtime.store.getMutableState().device.theme, 'light');
    getMockEl('btn-theme').click();
    assert.equal(EP.runtime.store.getMutableState().device.theme, 'dark');
    getMockEl('btn-grayscale').click();
    assert.equal(EP.runtime.store.getMutableState().device.grayscale, true);
    assert.equal(EP.runtime.store.getMutableState().device.chime, true);
    getMockEl('btn-sound').click();
    assert.equal(EP.runtime.store.getMutableState().device.chime, false);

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
    assert.equal(EP.runtime.ui.shellUi.focusMode, false);
    ctx.document.dispatchEvent({ type: 'keydown', key: 'f', target: ctx.document.body });
    assert.equal(EP.runtime.ui.shellUi.focusMode, true);
    ctx.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: ctx.document.body });
    assert.equal(EP.runtime.ui.shellUi.focusMode, false);

    // Shortcuts MUST be ignored when typing inside an <input> or <textarea>
    const headInp = getMockEl('input-day-headline');
    assert.equal(headInp.tagName, 'INPUT');
    ctx.document.dispatchEvent({ type: 'keydown', key: 'f', target: headInp });
    assert.equal(EP.runtime.ui.shellUi.focusMode, false);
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

  test('55b. Temporal wireEvents() (events/temporal.ts) & rendered SVG DOM inspection: Dayline Key/tabs, Point marker click/Enter & Plan 3-way editor', () => {
    const todayKey = EP.localDateKey();
    const s = EP.createDefaultState();
    const g0 = at(s.goals, 0);
    const d0 = at(g0.domains, 0);
    s.calendar[evtId('evt_live_pt')] = {
      id: evtId('evt_live_pt'),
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
    const nowTs = must(EP.parseIsoDate(todayKey)).getTime() + 10 * 3600000;
    s.days[todayKey] = EP.sanitizeDay({
      blocks: [
        { id: 'blk_dom_done', kind: 'focus', state: 'inscribed', goalId: g0.id, domainId: d0.id, intent: 'Morning pass', posture: 'seated', plannedMin: 25, startAt: nowTs - 1500000, endAt: nowTs, actualMin: 25, source: 'timer', rating: 4 },
        { id: 'blk_dom_plan', kind: 'focus', state: 'anchored', goalId: g0.id, domainId: d0.id, intent: 'Afternoon sketch', posture: 'seated', plannedStartMin: 840, plannedMin: 45 }
      ]
    });
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.wireEvents();
    EP.renderAll();

    // 1) Inspect ACTUAL rendered SVG DOM tree inside #dayline-ribbon-host
    const ribbonHost = getMockEl('dayline-ribbon-host');
    assert.equal(ribbonHost.childElementCount, 1);
    const pointMarker = must(ribbonHost.querySelector('[data-dl-point-id="evt_live_pt"]'));
    assert.ok(pointMarker);
    assert.equal(pointMarker.getAttribute('role'), 'button');
    assert.equal(pointMarker.getAttribute('tabindex'), '0');
    assert.ok(pointMarker.querySelector('.dl-point-diamond'));
    assert.ok(pointMarker.querySelector('.dl-point-hit'));
    assert.equal(ribbonHost.querySelectorAll('[data-dl-block-id]').length, 2);

    // 2) Bubbling click & Enter keydown on rendered point diamond invokes inspectDaylinePointMarker() toast on Focus
    const diamond = must(pointMarker.querySelector('.dl-point-diamond'));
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
    assert.equal(EP.runtime.ui.focusUi.daylineMode, 'list');
    assert.equal(getMockEl('dayline-stream-panel').hidden, true);
    getMockEl('btn-dayline-stream').click();
    assert.equal(EP.runtime.ui.focusUi.daylineMode, 'stream');
    assert.equal(getMockEl('dayline-stream-panel').hidden, false);

    // 4) Plan Day ↗ handoff button opens Plan with Hours studio active and renders vertical point marker
    getMockEl('btn-dayline-open-plan').click();
    assert.equal(EP.runtime.ui.shellUi.activeView, 'plan');
    assert.equal(EP.runtime.ui.planUi.mode, 'month');
    assert.equal(EP.runtime.ui.planUi.dayTab, 'hours');
    const studioHost = getMockEl('plan-studio-host');
    const studioPt = must(studioHost.querySelector('[data-dl-point-id="evt_live_pt"]'));
    assert.ok(studioPt);
    assert.ok(studioPt.querySelector('.dl-point-lbl'));

    // Clicking the vertical Studio point marker opens #plan-event-editor directly in Point mode
    studioPt.click();
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, true);
    assert.equal(EP.runtime.ui.planUi.editingEventId, 'evt_live_pt');
    assert.equal(EP.runtime.ui.planUi.evtDraftTimeMode, 'point');
    assert.equal(getMockEl('plan-evt-end-date-field').hidden, true);
    assert.equal(getMockEl('plan-evt-end-time-field').hidden, true);

    // Clicking 3-way timing buttons switches between All-day, Timed, and Point live
    getMockEl('btn-plan-evt-mode-allday').click();
    assert.equal(EP.runtime.ui.planUi.evtDraftTimeMode, 'allDay');
    assert.equal(getMockEl('plan-evt-time-row').hidden, true);
    assert.equal(getMockEl('plan-evt-end-date-field').hidden, false);
    getMockEl('btn-plan-evt-mode-interval').click();
    assert.equal(EP.runtime.ui.planUi.evtDraftTimeMode, 'interval');
    assert.equal(getMockEl('plan-evt-time-row').hidden, false);
    assert.equal(getMockEl('plan-evt-end-time-field').hidden, false);
    getMockEl('btn-plan-evt-cancel').click();
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, false);
  });

  test('55c. Navigation API (window.navigation) & History API fallback: swipe-back across panes, Plan zoom/sheet/editors, modals, subviews & Zen', async () => {
    const todayKey = EP.localDateKey();
    const s = EP.createDefaultState();
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.wireEvents();
    EP.setWorkspaceView('focus');
    EP.renderAll();

    // Part A: Native Navigation API (window.navigation)
    const origNav = ctx.navigation;
    const origVt = ctx.document.startViewTransition;
    let vtCount = 0;
    ctx.document.startViewTransition = (cb) => { vtCount += 1; cb(); return { finished: Promise.resolve() }; };

    interface MockNavEntry {
      index: number;
      key: string;
      url: string;
      getState: () => unknown;
      _setState: (next: unknown) => void;
    }
    const navListeners: Array<(ev: unknown) => void> = [];
    const navEntries: MockNavEntry[] = [];
    let curIdx = 0;
    const makeEntry = (idx: number, st: unknown): MockNavEntry => ({
      index: idx,
      key: `nav_k_${idx}`,
      url: ctx.location.href,
      getState: () => (st ? structuredClone(st) : undefined),
      _setState(next: unknown) { st = next ? structuredClone(next) : undefined; }
    });
    navEntries.push(makeEntry(0, null));

    const fireNavEvent = (
      type: string,
      targetIdx: number,
      info: unknown = undefined,
      opts: { canIntercept?: boolean; downloadRequest?: unknown; formData?: unknown; hasUAVisualTransition?: boolean } = {}
    ): boolean => {
      const targetEntry = at(navEntries, targetIdx);
      let interceptedHandler: (() => void) | null = null;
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
        intercept({ handler }: { handler: () => void }) { interceptedHandler = handler; }
      };
      for (const fn of navListeners.slice()) fn(ev);
      const runIntercept = interceptedHandler as (() => void) | null;
      if (runIntercept) {
        curIdx = targetIdx;
        runIntercept();
        return true;
      }
      return false;
    };

    ctx.navigation = {
      get currentEntry() { return at(navEntries, curIdx); },
      entries: () => navEntries.slice(),
      addEventListener(t, fn) { if (t === 'navigate') navListeners.push(fn); },
      removeEventListener(t, fn) {
        const i = navListeners.indexOf(fn);
        if (t === 'navigate' && i >= 0) navListeners.splice(i, 1);
      },
      updateCurrentEntry({ state: nextState }) { at(navEntries, curIdx)._setState(nextState); },
      navigate(_url, { state: nextState, history: mode, info } = {}) {
        if (mode === 'replace') {
          at(navEntries, curIdx)._setState(nextState);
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
      assert.equal(navState(ctx).view, 'focus');

      // 1) Reload & download events are never intercepted
      assert.equal(fireNavEvent('reload', 0), false);
      assert.equal(fireNavEvent('push', 0, undefined, { downloadRequest: 'backup.json' }), false);

      // 2) Focus -> Plan (Month) -> Week (Day Sheet always open) -> Hours -> Event Editor
      EP.setWorkspaceView('plan');
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(navState(ctx).view, 'plan');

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
      assert.equal(EP.runtime.ui.planUi.eventFormOpen, true);

      // Swipe back unwinds step-by-step: Event Editor -> Agenda -> Month -> Focus
      assert.equal(fireNavEvent('traverse', 3), true);
      assert.equal(EP.runtime.ui.planUi.eventFormOpen, false);

      assert.equal(fireNavEvent('traverse', 2), true);
      assert.equal(EP.runtime.ui.planUi.dayTab, 'agenda');

      assert.equal(fireNavEvent('traverse', 1), true);
      assert.equal(EP.runtime.ui.planUi.mode, 'month');

      // Toggling Month -> Week -> shift week -> Month unwinds cleanly and preserves shifted date on Entry 1
      EP.setPlanMode('week');
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      EP.shiftPlanPeriod(1);
      EP.flushAppNav();
      const shiftedWeekDate = EP.runtime.ui.planUi.selectedDateKey;
      EP.setPlanMode('month');
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(navState(ctx).planMode, 'month');
      assert.equal(navState(ctx).planDate, shiftedWeekDate);
      EP.jumpPlanToday();
      EP.flushAppNav();
      assert.equal(curIdx, 1);

      // Toggling Agenda -> Hours -> select another date D2 -> Agenda pops back cleanly without orphan entry
      const hoursD2 = EP.dateKeyOffset(todayKey, 3);
      EP.setPlanDayTab('hours');
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      EP.selectPlanDate(hoursD2, false);
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      assert.equal(navState(ctx).planDate, hoursD2);
      EP.setPlanDayTab('agenda');
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(navState(ctx).planDayTab, 'agenda');
      assert.equal(navState(ctx).planDate, hoursD2);

      // Closing Hours via selectPlanDate(..., { dayTab: 'agenda' }) also pops cleanly without pushing a duplicate entry
      EP.setPlanDayTab('hours');
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      EP.selectPlanDate(todayKey, false, { dayTab: 'agenda' });
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(navState(ctx).planDayTab, 'agenda');
      assert.equal(navState(ctx).planDate, todayKey);
      EP.jumpPlanToday();
      EP.flushAppNav();
      assert.equal(curIdx, 1);

      // Period navigation (shiftPlanPeriod / jumpPlanToday) updates current history entry & pops open editors
      EP.shiftPlanPeriod(1);
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(navState(ctx).planDate, EP.runtime.ui.planUi.selectedDateKey);
      EP.openCalendarEventEditor(null, EP.runtime.ui.planUi.selectedDateKey);
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      EP.jumpPlanToday();
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(navState(ctx).planDate, todayKey);
      assert.equal(navState(ctx).planEditor, null);

      // Selecting another date while an editor is open pops the editor entry & updates base date cleanly
      const otherNavDate = EP.dateKeyOffset(todayKey, 2);
      EP.openCalendarEventEditor(null, todayKey);
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      EP.selectPlanDate(otherNavDate, false);
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(navState(ctx).planDate, otherNavDate);
      assert.equal(navState(ctx).planEditor, null);
      EP.jumpPlanToday();
      EP.flushAppNav();

      // Swapping directly between open Plan editors replaces rather than stacking orphan history entries
      EP.openCalendarEventEditor(null, todayKey);
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      EP.openPlanSketchEditor(600, todayKey);
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      assert.equal(navState(ctx).planEditor, 'sketch');
      EP.openCalendarEventEditor(null, todayKey);
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      assert.equal(navState(ctx).planEditor, 'event');
      // Clicking a Week slot while an editor is already open also replaces rather than stacking a 3rd entry
      EP.selectPlanDate(EP.dateKeyOffset(todayKey, 1), false, { sketchStartMin: 660 });
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      assert.equal(navState(ctx).planEditor, 'sketch');
      EP.closePlanSketchEditor();
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      EP.jumpPlanToday();
      EP.flushAppNav();

      // Deleting an actively edited event pops the editor's history entry cleanly
      const delEvtId = evtId('evt_nav_del');
      EP.runtime.store.getMutableState().calendar[delEvtId] = must(EP.sanitizeCalendarEvent({
        id: delEvtId, title: 'Temp Anchor', startDate: todayKey, endDate: todayKey,
        timeMode: 'allDay', startMin: null, endMin: null, kind: 'anchor', source: 'local'
      }));
      EP.openCalendarEventEditor(delEvtId, todayKey);
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      assert.equal(EP.deleteCalendarEvent(delEvtId), true);
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(navState(ctx).planEditor, null);

      // Flush pending VT microtasks so activeViewTransition is false, then prove hasUAVisualTransition suppresses duplicate startViewTransition on Plan -> Focus
      await Promise.resolve();
      await Promise.resolve();
      const vtBeforeUa = vtCount;
      assert.equal(fireNavEvent('traverse', 0, undefined, { hasUAVisualTransition: true }), true);
      assert.equal(EP.runtime.ui.shellUi.activeView, 'focus');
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
      assert.equal(EP.runtime.ui.notesUi.searchOpen, false);
      assert.equal(getMockEl('notes-drawer').hidden, false);

      // Selecting a Notes Search hit in another tab pops the Search entry cleanly and updates the base Notes entry
      const searchDiaryKey = EP.dateKeyOffset(todayKey, -2);
      EP.runtime.noteRepo.save(noteKey(`diary:${searchDiaryKey}`), 'Unique nav jump needle', true);
      EP.toggleNotesSearch(true);
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      const fakeHit = makeEl('', 'BUTTON');
      fakeHit.dataset['noteHitKey'] = `diary:${searchDiaryKey}`;
      fakeHit.dataset['noteHitDate'] = searchDiaryKey;
      getMockEl('notes-search-results').replaceChildren(fakeHit);
      fakeHit.click();
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(EP.runtime.ui.notesUi.searchOpen, false);
      assert.equal(EP.runtime.ui.notesUi.tab, 'diary');
      assert.equal(navState(ctx).notesTab, 'diary');
      assert.equal(navState(ctx).notesDiaryDate, searchDiaryKey);
      assert.equal(navState(ctx).notesSearch, false);
      EP.setNotesTab('scratch');
      EP.flushAppNav();

      // Diary date context is captured and restored across Back/Forward traversal
      const pastDiaryKey = EP.dateKeyOffset(todayKey, -3);
      EP.setDiaryDate(pastDiaryKey);
      EP.flushAppNav();
      assert.equal(navState(ctx).notesDiaryDate, pastDiaryKey);
      assert.equal(fireNavEvent('traverse', 0), true);
      assert.equal(getMockEl('notes-drawer').hidden, true);
      assert.equal(fireNavEvent('traverse', 1), true);
      assert.equal(getMockEl('notes-drawer').hidden, false);
      assert.equal(EP.runtime.ui.notesUi.tab, 'diary');
      assert.equal(EP.runtime.ui.notesUi.diaryDateKey, pastDiaryKey);

      // Domain peek pin is also preserved across Back/Forward traversal (including when Notes drawer is already open)
      const secondGoalDomId = EP.runtime.store.getMutableState().goals[1]?.domains?.[0]?.id;
      assert.ok(secondGoalDomId);
      EP.openNotesDrawer('domain', null, secondGoalDomId);
      EP.flushAppNav();
      assert.equal(navState(ctx).notesDomainId, secondGoalDomId);
      assert.equal(fireNavEvent('traverse', 0), true);
      assert.equal(getMockEl('notes-drawer').hidden, true);
      assert.equal(fireNavEvent('traverse', 1), true);
      assert.equal(getMockEl('notes-drawer').hidden, false);
      assert.equal(EP.runtime.ui.notesUi.tab, 'domain');
      assert.equal(EP.runtime.ui.notesUi.pinnedDomainId, secondGoalDomId);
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

      // Goal Manager Archive drill-in, Archive plate jump pop & Zen Mode swipe-back
      EP.openGoalManager(false);
      EP.flushAppNav();
      EP.setGoalManagerView('archive');
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      const plateJumpBtn = makeEl('', 'BUTTON');
      plateJumpBtn.dataset['gmOpenPlateGoal'] = at(EP.runtime.store.getMutableState().goals, 0).id;
      getMockEl('gm-archive-gallery').replaceChildren(plateJumpBtn);
      plateJumpBtn.click();
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(EP.runtime.ui.gm.viewMode, 'manage');
      EP.setGoalManagerView('archive');
      EP.flushAppNav();
      assert.equal(curIdx, 2);
      assert.equal(fireNavEvent('traverse', 1), true);
      assert.equal(EP.runtime.ui.gm.viewMode, 'manage');
      assert.equal(fireNavEvent('traverse', 0), true);
      assert.equal(getMockEl('goal-manager-modal').hidden, true);

      EP.setFocusMode(true);
      EP.flushAppNav();
      assert.equal(curIdx, 1);
      assert.equal(fireNavEvent('traverse', 0), true);
      assert.equal(EP.runtime.ui.shellUi.focusMode, false);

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
      const histStack: unknown[] = [];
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
        assert.equal(EP.runtime.ui.shellUi.activeView, 'insights');
        ctx.history.back();
        assert.equal(EP.runtime.ui.shellUi.activeView, 'focus');
        // History fallback also pops & syncs date cleanly when jumpPlanToday closes an open Plan editor
        EP.setWorkspaceView('plan');
        EP.flushAppNav();
        assert.equal(histIdx, 1);
        EP.shiftPlanPeriod(1);
        EP.flushAppNav();
        EP.openCalendarEventEditor(null, EP.runtime.ui.planUi.selectedDateKey);
        EP.flushAppNav();
        assert.equal(histIdx, 2);
        EP.jumpPlanToday();
        EP.flushAppNav();
        assert.equal(histIdx, 1);
        assert.equal(historyState(ctx).planDate, todayKey);
        assert.equal(historyState(ctx).planEditor, null);

        // Async History API back() during dateSyncedPop: stack updates synchronously and rapid follow-up flushAppNav() defers until popstate settles
        const pendingPopCallbacks: Array<() => void> = [];
        const syncBackFn = ctx.history.back;
        ctx.history.back = () => {
          if (histIdx <= 0) return;
          histIdx -= 1;
          const st = histStack[histIdx];
          pendingPopCallbacks.push(() => ctx.dispatchEvent({ type: 'popstate', state: st }));
        };
        try {
          EP.shiftPlanPeriod(1);
          EP.flushAppNav();
          EP.openCalendarEventEditor(null, EP.runtime.ui.planUi.selectedDateKey);
          EP.flushAppNav();
          assert.equal(histIdx, 2);
          EP.jumpPlanToday();
          EP.flushAppNav();
          assert.equal(histIdx, 1);
          assert.equal(pendingPopCallbacks.length, 1);
          // Rapid follow-up navigation before popstate fires must defer instead of colliding with in-flight back()
          EP.setWorkspaceView('insights');
          assert.equal(EP.flushAppNav(), false);
          assert.equal(histIdx, 1);
          // Once popstate settles, queued flushAppNav() runs cleanly and pushes Insights onto the synced stack
          must(pendingPopCallbacks.shift())();
          await Promise.resolve();
          assert.equal(histIdx, 2);
          assert.equal(historyState(ctx).view, 'insights');
          assert.equal(asNavSnapshot(at(histStack, 1)).planDate, todayKey);
          assert.equal(asNavSnapshot(at(histStack, 1)).planEditor, null);
        } finally {
          ctx.history.back = syncBackFn;
        }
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
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.wireEvents();
    EP.renderAll();

    // 1) Pure-integer isValidIsoDate, dateKeyOffset & daysUntil across leap boundaries
    assert.equal(EP.isValidIsoDate('2024-02-29'), true);
    assert.equal(EP.isValidIsoDate('2026-02-29'), false);
    assert.equal(EP.isValidIsoDate('1900-02-29'), false);
    assert.equal(EP.isValidIsoDate('2000-02-29'), true);
    assert.equal(EP.isValidIsoDate('2026-13-01'), false);
    assert.equal(EP.isValidIsoDate('bad-date'), false);
    assert.equal(EP.dateKeyOffset(iso('2024-02-28'), 1), '2024-02-29');
    assert.equal(EP.dateKeyOffset(iso('2024-03-01'), -1), '2024-02-29');
    assert.equal(EP.daysUntil(iso('2024-03-01'), iso('2024-02-28')), 2);
    assert.equal(EP.daysUntil(iso('2026-03-01'), iso('2026-02-28')), 1);

    // 2) Same-month date selection reuses existing Month grid DOM nodes in-place (zero cell rebuild)
    EP.setWorkspaceView('plan');
    const grid = getMockEl('plan-month-grid');
    const firstCellRef = grid.children[0];
    const otherKey = must(EP.getMonthGridDates(todayKey).find((c) => c.inMonth && c.dateKey !== todayKey)?.dateKey);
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
    assert.equal(EP.runtime.ui.insightsUi.rhythmTab, 'weekday');
    assert.equal(staleList.children[0] || null, staleChildBefore);
    getMockEl('ins-dom-scope-all').click();
    assert.equal(EP.runtime.ui.insightsUi.domainScope, 'all');
    assert.equal(staleList.children[0] || null, staleChildBefore);
    getMockEl('ins-heat-30').click();
    assert.equal(EP.runtime.ui.insightsUi.heatSpan, 30);
    assert.equal(getMockEl('ins-heat-title').textContent, '30-Day Consistency Heatmap');
    assert.equal(staleList.children[0] || null, staleChildBefore);

    // 4) Week ledger reuses all 8 DOM rows in-place, Horizon SVG is cached across date clicks, & Month<->Week preserves stationary Day Sheet editor + sets row-anchored CSS vars
    EP.setWorkspaceView('plan');
    EP.setPlanMode('month');
    const hzHost = getMockEl('plan-horizon-host');
    const hzSvgRef = at(hzHost.children, 0);
    assert.ok(hzSvgRef);
    assert.equal(EP.openCalendarEventEditor(null, todayKey), true);
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, true);
    EP.setPlanMode('week');
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, true); // Stationary Day Sheet editor stays open across Month -> Week
    assert.ok(ctx.document.documentElement.style.getPropertyValue('--plan-week-origin-y').endsWith('%'));
    assert.ok(ctx.document.documentElement.style.getPropertyValue('--plan-clip-top').endsWith('%'));
    assert.ok(ctx.document.documentElement.style.getPropertyValue('--plan-clip-bot').endsWith('%'));
    assert.equal(hzHost.children[0], hzSvgRef); // Horizon SVG reused via planHorizonCache
    assert.equal(EP.togglePlanHorizon(false), false);
    assert.equal(EP.togglePlanHorizon(true), true);
    assert.equal(hzHost.children[0], hzSvgRef); // Horizon SVG reused across collapse/re-expand
    // Horizon Minimap: distinct current-month (.hz-cur-month) & active-period (.hz-active-band) shades, in-place glide across month shifts, full-column month jump, tab-preserving marker click & Goal row shortcut
    const curMonthShade = must(hzSvgRef.querySelector('.hz-cur-month'));
    const activeBand = must(hzSvgRef.querySelector('.hz-active-band'));
    const activeCap = hzSvgRef.querySelector('.hz-active-cap');
    assert.ok(curMonthShade && activeBand && activeCap);
    const weekBandW = Number(activeBand.getAttribute('width'));
    const monthHits = hzHost.querySelectorAll('.hz-month-hit[data-hz-open-month]');
    assert.equal(monthHits.length, 6);
    // Clicking the 2nd month column while in Week mode jumps to that month in Month mode, resets open editor & glides the band in-place without rebuilding the SVG
    at(monthHits, 1).click();
    assert.equal(EP.runtime.ui.planUi.mode, 'month');
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, false);
    assert.equal(hzHost.children[0], hzSvgRef);
    assert.ok(Number(activeBand.getAttribute('width')) > weekBandW);
    assert.notEqual(activeBand.getAttribute('x'), curMonthShade.getAttribute('x'));
    // Clicking current month column returns to todayKey while preserving SVG identity
    at(monthHits, 0).click();
    assert.equal(EP.runtime.ui.planUi.selectedDateKey, todayKey);
    assert.equal(hzHost.children[0], hzSvgRef);
    // Clicking a Horizon left-gutter Goal row opens Goal Manager directly to that Goal
    const hzGoalRow = must(hzHost.querySelector('[data-hz-open-goal]'));
    assert.ok(hzGoalRow);
    hzGoalRow.click();
    assert.equal(getMockEl('goal-manager-modal').hidden, false);
    assert.equal(EP.runtime.ui.gm.selectedGoalId, hzGoalRow.getAttribute('data-hz-open-goal'));
    EP.closeModal('goal-manager-modal');
    // Clicking a Horizon date marker preserves current Day Sheet tab (Agenda stays Agenda)
    EP.setPlanDayTab('agenda');
    const hzMarker = hzHost.querySelector('[data-hz-open-date]');
    if (hzMarker) {
      hzMarker.click();
      assert.equal(EP.runtime.ui.planUi.dayTab, 'agenda');
    }
    EP.jumpPlanToday();
    EP.setPlanMode('week');
    const wkLedger = getMockEl('plan-week-ledger');
    assert.equal(wkLedger.children.length, 8);
    const wkAxisRef = wkLedger.children[0];
    const wkDates = EP.getWeekDates(todayKey);
    const wkAlt = wkDates.find((d) => d !== todayKey) || at(wkDates, 0);
    EP.selectPlanDate(todayKey, false);
    assert.equal(wkLedger.children[0], wkAxisRef);
    assert.equal(hzHost.children[0], hzSvgRef);
    assert.equal(wkLedger.querySelector(`[data-plan-week-date="${todayKey}"]`)?.classList.contains('is-selected'), true);
    EP.selectPlanDate(wkAlt, false);
    assert.equal(wkLedger.children[0], wkAxisRef);
    assert.equal(wkLedger.querySelector(`[data-plan-week-date="${wkAlt}"]`)?.classList.contains('is-selected'), true);
    assert.equal(wkLedger.querySelector(`[data-plan-week-date="${todayKey}"]`)?.classList.contains('is-selected'), false);

    // 5) getImportedIcsFeeds memoizes cleanly & invalidates on ICS mutations; getDaySummary computes avgRating in 1 pass
    const feeds1 = EP.getImportedIcsFeeds(EP.runtime.store.getMutableState());
    const feeds2 = EP.getImportedIcsFeeds(EP.runtime.store.getMutableState());
    assert.equal(feeds1, feeds2);
    const ratedDay = EP.sanitizeDay({
      blocks: [
        { id: 'blk_r1', kind: 'focus', state: 'inscribed', goalId: at(s.goals, 0).id, domainId: at(at(s.goals, 0).domains, 0).id, plannedMin: 25, startAt: 1700000000000, endAt: 1700001500000, actualMin: 25, posture: 'seated', source: 'timer', rating: 5 },
        { id: 'blk_r2', kind: 'focus', state: 'inscribed', goalId: at(s.goals, 0).id, domainId: at(at(s.goals, 0).domains, 0).id, plannedMin: 25, startAt: 1700002000000, endAt: 1700003500000, actualMin: 25, posture: 'seated', source: 'timer', rating: 4 }
      ]
    });
    assert.equal(EP.getDaySummary(ratedDay).avgRating, 4.5);

    // 6) In-place Plan editor mount preserves real sheet-slot DOM attachment on timing-mode toggles & pure-integer Month/Week grids cover leap Feb
    const febLeap = EP.getMonthGridDates(iso('2024-02-15'));
    assert.ok(febLeap.some((c) => c.dateKey === '2024-02-29' && c.inMonth));
    assert.equal(EP.getWeekDates(iso('2024-02-29'))[0], '2024-02-26');
    getMockEl('plan-day-sheet').append(getMockEl('plan-agenda-pane'));
    EP.setPlanMode('month');
    EP.setPlanDayTab('agenda');
    assert.equal(EP.openCalendarEventEditor(null, todayKey), true);
    const evtForm = getMockEl('plan-event-editor');
    const origParent = must(evtForm.parentElement);
    assert.ok(origParent);
    assert.equal(origParent.dataset['planSlot'], 'editor');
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
    const trk = must(EP.runtime.store.getMutableState().goals.find((g) => g.kind === 'track'));
    const cy: TrackCycle = { id: cycId('cyc_perf'), name: 'Sprint', startDate: at(EP.getWeekDates(todayKey), 0), endDate: null, weeklyTargetDays: 4, weeklyTargetBlocks: 8, status: 'active', closedAt: null, pattaSnapshot: null };
    const stNow = EP.runtime.store.getMutableState();
    stNow.days[todayKey] = EP.sanitizeDay({
      blocks: [
        { id: 'blk_trk_1', kind: 'focus', state: 'inscribed', goalId: trk.id, domainId: at(trk.domains, 0).id, plannedMin: 25, startAt: 1700000000000, endAt: 1700001500000, actualMin: 25, posture: 'seated', source: 'timer', rating: 5 }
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
    assert.equal(EP.runtime.ui.settingsUi.seasonsOpen, true);
    EP.closeModal('settings-modal');
    assert.equal(EP.runtime.ui.settingsUi.seasonsOpen, false);

    const foot = getMockEl('plan-sheet-foot');
    const hlInp = must(foot.querySelector('[data-plan-headline-date]'));
    assert.ok(hlInp);
    const revBeforeNoop = EP.runtime.storage.getRev('days');
    foot.dispatchEvent({ type: 'focusout', target: hlInp, bubbles: true });
    assert.equal(EP.runtime.storage.getRev('days'), revBeforeNoop);
    hlInp.value = 'Quiet focused day';
    const hlDateKey = iso(must(hlInp.dataset['planHeadlineDate']));
    const revBeforeInput = EP.runtime.storage.getRev('days');
    foot.dispatchEvent({ type: 'input', target: hlInp, bubbles: true });
    // Debounced input defers mutateDay() off the hot keystroke path while surfacing 'Saving…'
    assert.equal(EP.runtime.storage.getRev('days'), revBeforeInput);
    assert.equal(foot.querySelector('[data-plan-headline-status]')?.textContent, 'Saving…');
    // Focusout flushes the debounced headline immediately
    foot.dispatchEvent({ type: 'focusout', target: hlInp, bubbles: true });
    assert.equal(EP.runtime.store.getMutableState().days[hlDateKey]?.headline, 'Quiet focused day');

    // Backgrounding the tab (visibilitychange hidden) flushes a debounced Focus headline before storage.flushPending()
    const focusHeadInp = getMockEl('input-day-headline');
    const revBeforeBg = EP.runtime.storage.getRev('days');
    focusHeadInp.dispatchEvent({ type: 'focus' });
    focusHeadInp.value = 'Saved on backgrounding';
    focusHeadInp.dispatchEvent({ type: 'input' });
    assert.equal(EP.runtime.storage.getRev('days'), revBeforeBg);
    assert.equal(getMockEl('day-headline-status').textContent, 'Saving…');
    ctx.document.hidden = true;
    ctx.document.dispatchEvent({ type: 'visibilitychange' });
    assert.equal(EP.runtime.store.getMutableState().days[todayKey]?.headline, 'Saved on backgrounding');
    assert.equal(EP.runtime.storage.getRev('days') > revBeforeBg, true);
    ctx.document.hidden = false;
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
    EP.runtime.ui.clearAllDirtyViews();
    const past2Key = EP.dateKeyOffset(todayKey, -2);
    assert.equal(EP.setDateDayMode(past2Key, 'rest'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);

    const restDay = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
    restDay.blocks.push({
      id: blkId('blk_rest_inv'), kind: 'rest', state: 'inscribed',
      intent: 'Walk', plannedMin: 5,
      startAt: 1700004000000, endAt: 1700004300000, actualMin: 5,
      source: 'timer'
    });
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.removeRestBlock(todayKey, blkId('blk_rest_inv')), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);

    must(EP.runtime.store.getMutableState().days[past2Key]).blocks.push({
      id: blkId('blk_past_sk'), kind: 'focus', state: 'anchored',
      goalId: at(s.goals, 0).id, domainId: at(at(s.goals, 0).domains, 0).id, intent: 'Old plan', posture: 'seated',
      bucket: null, plannedStartMin: 600, plannedMin: 25,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.removePlanDateBlock(past2Key, blkId('blk_past_sk')), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);

    EP.runtime.ui.clearAllDirtyViews();
    EP.openManualLogModal(todayKey);
    getMockEl('ml-minutes').value = '20';
    getMockEl('ml-time').value = '';
    EP.saveManualLog();
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);

    // Loading a planned block from Plan with switchToFocus switches directly to Focus and marks Plan dirty if goal activated
    const todayRec = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
    const stagedBlk: AnchoredFocusBlock = {
      id: blkId('blk_load_plan_1'), kind: 'focus', state: 'anchored',
      goalId: at(s.goals, 0).id, domainId: at(at(s.goals, 0).domains, 0).id, intent: 'Direct switch', posture: 'seated',
      bucket: null, plannedStartMin: 660, plannedMin: 30,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    };
    todayRec.blocks.push(stagedBlk);
    assert.equal(EP.loadPlannedBlockIntoFocus(stagedBlk.id, { switchToFocus: true }), true);
    assert.equal(EP.runtime.ui.shellUi.activeView, 'focus');
    assert.equal(EP.runtime.timer.getState().activeBlockId, stagedBlk.id);

    // 9b) Non-clickable inspector Dayline SVG point marker inserts zero coerced "false" text nodes
    const ptState = EP.createDefaultState();
    ptState.calendar[evtId('evt_insp_pt')] = must(EP.sanitizeCalendarEvent({
      id: 'evt_insp_pt', title: 'Exam Cutoff', startDate: todayKey, endDate: todayKey,
      timeMode: 'point', startMin: 600, endMin: null, kind: 'milestone', source: 'local'
    }));
    const inspProj = EP.getDayProjection(ptState, todayKey);
    const inspSvg = EP.renderDaylineSvg({ stateRef: ptState, dateKey: todayKey, projection: inspProj, density: 'inspector', interactive: false });
    const ptGroup = must(inspSvg.querySelector('.dl-point-marker'));
    assert.ok(ptGroup);
    assert.equal(Array.from(ptGroup.children).every((ch) => (ch as unknown) !== false && String(ch) !== 'false'), true);

    // 10) Abortable noteRepo.search bails immediately when shouldContinue returns false
    EP.runtime.noteRepo.save('scratch', 'Unique performance test needle alpha', true);
    const liveHits = await EP.runtime.noteRepo.search('needle alpha', 12, () => true);
    assert.equal(liveHits.length, 1);
    const abortedHits = await EP.runtime.noteRepo.search('needle alpha', 12, () => false);
    assert.equal(abortedHits.length, 0);

    // 11) Strict-TS EventTarget narrowing helpers (eventEl & closestFromEvent)
    const parentEl = makeEl('evt-parent', 'DIV');
    parentEl.dataset['testDelegate'] = 'ok';
    const childEl = makeEl('evt-child', 'SPAN');
    parentEl.append(childEl);
    assert.equal(EP.eventEl(asRaw<Event>({ target: childEl })), childEl);
    assert.equal(EP.eventEl(asRaw<Event>({ target: ctx.document })), null);
    assert.equal(EP.eventEl(asRaw<Event>({ target: { tagName: 'DIV' } })), null);
    assert.equal(EP.eventEl(null), null);
    const childEv = asRaw<Event>({ target: childEl });
    assert.equal(EP.closestFromEvent(childEv, '[data-test-delegate]'), parentEl);
    assert.equal(EP.closestFromEvent(asRaw<Event>({ target: ctx.document }), '[data-test-delegate]'), null);
    assert.equal(EP.closestFromEvent(undefined, '[data-test-delegate]'), null);
    // Runtime-checked closestElAs / closestFromEventAs enforce element constructor match
    const typedBtn = EP.el('button', { type: 'button', dataset: { planSlot: '1' } });
    const typedSpan = EP.el('span', null, 'inner');
    typedBtn.append(typedSpan);
    assert.equal(EP.closestElAs(typedSpan, '[data-plan-slot]', ctx.HTMLButtonElement), typedBtn);
    assert.equal(EP.closestElAs(typedSpan, '[data-plan-slot]', ctx.HTMLInputElement), null);
    assert.equal(EP.closestFromEventAs(childEv, '[data-test-delegate]', ctx.HTMLButtonElement), null);
  });

  test('55e. Overnight iPadOS/WebKit wake resilience, active timer interval restart, coalescing, gesture-safe watchdog, List pulse & scroll preservation', () => {
    const todayKey = EP.localDateKey();
    const yestKey = EP.dateKeyOffset(todayKey, -1);
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.wireEvents();
    EP.setWorkspaceView('focus');
    EP.renderAll();

    // 1) shouldDeferDomRefresh allows normal button focus (pointer/touch tap) but defers when typing in an input
    const streamPanel = getMockEl('dayline-stream-panel');
    const dlBtn = makeEl('dl-tap-btn', 'BUTTON');
    streamPanel.append(dlBtn);
    ctx.document.activeElement = dlBtn;
    assert.equal(EP.shouldDeferDomRefresh(asRaw<HTMLElement>(streamPanel)), false);
    const dlInp = getMockEl('dl-intent-input');
    streamPanel.append(dlInp);
    ctx.document.activeElement = dlInp;
    assert.equal(EP.shouldDeferDomRefresh(asRaw<HTMLElement>(streamPanel)), true);
    ctx.document.activeElement = null;

    // 2) Overnight rollover on pageshow wakes calendar guard, rolls activeDateKey to today, clears idle staged block & re-renders
    const todayRec = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
    todayRec.blocks.push({
      id: blkId('blk_staged_overnight'), kind: 'focus', state: 'anchored',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Yesterday plan', posture: 'seated', bucket: null,
      plannedStartMin: 600, plannedMin: 45,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    assert.equal(EP.loadPlannedBlockIntoFocus(blkId('blk_staged_overnight')), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, 'blk_staged_overnight');
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 45);
    EP.runtime.store.setActiveDateKey(yestKey);
    EP.stopCalendarGuard();
    assert.equal(EP.isCalendarGuardStale(), true);
    ctx.document.hidden = false;
    ctx.window.dispatchEvent({ type: 'pageshow' });
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
    assert.equal(EP.isCalendarGuardStale(), false);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, null);

    // 3) Active running timer restarts its 250ms interval on wake, and rapid pageshow + focus coalesce (no double/triple restart)
    const origSetInterval = ctx.setInterval;
    const origClearInterval = ctx.clearInterval;
    let nextTimerId = 100;
    let ms250Starts = 0;
    let ms30000Starts = 0;
    ctx.setInterval = (_fn, ms) => {
      if (ms === 250) ms250Starts += 1;
      if (ms === 30000) ms30000Starts += 1;
      return ++nextTimerId;
    };
    ctx.clearInterval = () => {};
    try {
      assert.equal(EP.dispatchTimer('START'), true);
      ms250Starts = 0;
      ms30000Starts = 0;
      EP.stopCalendarGuard();
      ctx.window.dispatchEvent({ type: 'pageshow' });
      assert.equal(ms250Starts, 1);
      assert.equal(ms30000Starts, 1);
      // Immediate focus within 500ms while guard is fresh must coalesce
      ctx.window.dispatchEvent({ type: 'focus' });
      assert.equal(ms250Starts, 1);
      assert.equal(ms30000Starts, 1);
    } finally {
      EP.runtime.timer.reset({ resetPhase: true });
      ctx.setInterval = origSetInterval;
      ctx.clearInterval = origClearInterval;
    }

    // 4) Gesture-safe stale-guard watchdog: pointerdown does NOT mutate DOM mid-tap/drag; bubble click & window.focus wake cleanly
    EP.stopCalendarGuard();
    EP.runtime.store.setActiveDateKey(yestKey);
    ctx.document.dispatchEvent({ type: 'pointerdown', target: ctx.document.body });
    assert.equal(EP.isCalendarGuardStale(), true);
    ctx.document.dispatchEvent({ type: 'click', target: ctx.document.body });
    assert.equal(EP.isCalendarGuardStale(), false);
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
    EP.stopCalendarGuard();
    EP.runtime.store.setActiveDateKey(yestKey);
    ctx.window.dispatchEvent({ type: 'focus' });
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);

    // 5) Midnight rollover on view switch + List-mode Dayline pulse updates passed sketches without clobbering focused headline status
    EP.runtime.store.setActiveDateKey(yestKey);
    EP.setWorkspaceView('insights');
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
    EP.setWorkspaceView('focus');
    const curRec = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
    curRec.blocks.push({
      id: blkId('blk_list_pulse'), kind: 'focus', state: 'anchored',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Early passed sketch', posture: 'seated', bucket: null,
      plannedStartMin: 0, plannedMin: 25,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    EP.runtime.ui.setFocusUiState({ daylineMode: 'list' });
    const headInp = getMockEl('input-day-headline');
    const headSt = getMockEl('day-headline-status');
    ctx.document.activeElement = headInp;
    headSt.textContent = 'Saving…';
    EP.renderSessionLog();
    assert.equal(headSt.textContent, 'Saving…');
    ctx.document.activeElement = null;
    EP.startCalendarGuard(true);
    EP.runCalendarGuardNow();
    const listHtml = getMockEl('session-log-list').querySelector('.dl-list-planned-row');
    assert.ok(listHtml);
    EP.runtime.ui.setFocusUiState({ daylineMode: 'stream' });

    // 6) Plan Week & Plan Month Day Sheet preserve horizontal scrollLeft across genuine DOM rebuilds
    EP.setWorkspaceView('plan');
    EP.setPlanMode('week');
    const wkLedger2 = getMockEl('plan-week-ledger');
    const firstWkScroll = must(wkLedger2.querySelector('.dl-svg-scroll'));
    assert.ok(firstWkScroll);
    firstWkScroll.scrollLeft = 120;
    EP.runtime.ui.setPlanUiState({ selectedBlockId: blkId('blk_force_week_rebuild') });
    EP.renderDaylinePulse(true);
    const nextWkScroll = must(wkLedger2.querySelector('.dl-svg-scroll'));
    assert.notEqual(nextWkScroll, firstWkScroll);
    assert.equal(nextWkScroll.scrollLeft, 120);
    EP.runtime.ui.setPlanUiState({ selectedBlockId: null });

    EP.setPlanMode('month');
    const agendaEl = getMockEl('plan-agenda-pane');
    const firstAgendaScroll = must(agendaEl.querySelector('.dl-svg-scroll'));
    assert.ok(firstAgendaScroll);
    firstAgendaScroll.scrollLeft = 95;
    EP.renderDaylinePulse(true);
    const nextAgendaScroll = must(agendaEl.querySelector('.dl-svg-scroll'));
    assert.notEqual(nextAgendaScroll, firstAgendaScroll);
    assert.equal(nextAgendaScroll.scrollLeft, 95);

    // 7) Plan Week mid-scroll outlier preservation (day row scrolled before rAF syncs axis) & isPlanShowingTodayDayline() selected-day fallback
    EP.setPlanMode('week');
    const wkScrollNodes = Array.from(wkLedger2.querySelectorAll('.dl-svg-scroll'));
    assert.ok(wkScrollNodes.length >= 3);
    wkScrollNodes.forEach((n) => { n.scrollLeft = 140; });
    at(wkScrollNodes, 2).scrollLeft = 65;
    EP.runtime.ui.setPlanUiState({ selectedBlockId: blkId('blk_force_midscroll_left') });
    EP.renderDaylinePulse(true);
    assert.equal(must(wkLedger2.querySelector('.dl-svg-scroll')).scrollLeft, 65);
    EP.runtime.ui.setPlanUiState({ selectedBlockId: null });

    EP.runtime.ui.setPlanUiState({ cursorDateKey: EP.dateKeyOffset(todayKey, -14) });
    EP.runtime.ui.setPlanUiState({ selectedDateKey: todayKey });
    assert.equal(EP.isPlanShowingTodayDayline(), true);
    EP.runtime.ui.setPlanUiState({ selectedDateKey: EP.dateKeyOffset(todayKey, -14) });
    assert.equal(EP.isPlanShowingTodayDayline(), false);

    // 8) Focus #input-day-headline blurred after overnight midnight rollover commits to yesterday and resets input to today's headline
    EP.setWorkspaceView('focus');
    EP.runtime.store.setActiveDateKey(todayKey);
    const overnightHeadInp = getMockEl('input-day-headline');
    const overnightHeadSt = getMockEl('day-headline-status');
    const revBeforeHeadInput = EP.runtime.storage.getRev('days');
    overnightHeadInp.dispatchEvent({ type: 'focus' });
    overnightHeadInp.value = 'Typed before midnight';
    overnightHeadInp.dispatchEvent({ type: 'input' });
    assert.equal(EP.runtime.storage.getRev('days'), revBeforeHeadInput);
    assert.equal(overnightHeadSt.textContent, 'Saving…');
    EP.runtime.store.setActiveDateKey(EP.dateKeyOffset(todayKey, 1));
    overnightHeadInp.dispatchEvent({ type: 'blur' });
    assert.equal(EP.runtime.store.getMutableState().days[todayKey]?.headline, 'Typed before midnight');
    assert.equal(overnightHeadInp.value, '');
    assert.equal(overnightHeadSt.textContent, '');
    EP.runtime.store.setActiveDateKey(todayKey);

    // 9) setFocusMode() checks midnight rollover, setPosture() pulses live Dayline standing tick, and logRestBlock() returns 0 at MAX_BLOCKS_PER_DAY
    EP.setWorkspaceView('plan');
    EP.runtime.store.setActiveDateKey(yestKey);
    EP.setFocusMode(true);
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
    EP.setFocusMode(false);

    EP.setPosture('seated');
    assert.equal(EP.dispatchTimer('START'), true);
    assert.equal(EP.setPosture('standing'), true);
    assert.ok(getMockEl('dayline-ribbon-host').querySelector('.dl-blk-live .dl-stand-tick'));
    EP.runtime.timer.reset({ resetPhase: true });

    const capKey = EP.dateKeyOffset(todayKey, -30);
    EP.runtime.store.getMutableState().days[capKey] = EP.sanitizeDay({
      blocks: Array.from({ length: EP.MAX_BLOCKS_PER_DAY }, (_, i) => ({
        id: `blk_cap_${i}`, kind: 'rest', state: 'inscribed', intent: 'Rest',
        plannedMin: 5, startAt: 1000 + i * 60000, endAt: 61000 + i * 60000, actualMin: 1, source: 'timer'
      }))
    });
    assert.equal(EP.logRestBlock(capKey, 5), 0);

    // 10) bindDaylineDrag() clears drag lock cleanly on lostpointercapture without committing move
    EP.setWorkspaceView('focus');
    const dragHost = getMockEl('dayline-ribbon-host');
    const dragRec = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
    dragRec.blocks.push({
      id: blkId('blk_drag_lpc'), kind: 'focus', state: 'anchored',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Drag cancel test', posture: 'seated', bucket: null,
      plannedStartMin: 600, plannedMin: 30,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    EP.renderTodayDayline();
    const dragSvg = must(dragHost.querySelector('svg'));
    const dragBlkEl = must(dragSvg.querySelector('[data-dl-block-id="blk_drag_lpc"]'));
    assert.ok(dragBlkEl);
    dragHost.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 7, clientX: 100, clientY: 20, target: dragBlkEl });
    dragHost.dispatchEvent({ type: 'pointermove', pointerId: 7, clientX: 160, clientY: 20, target: dragBlkEl });
    assert.equal(dragBlkEl.classList.contains('is-dragging'), true);
    dragHost.dispatchEvent({ type: 'lostpointercapture', pointerId: 7, target: dragHost });
    assert.equal(dragBlkEl.classList.contains('is-dragging'), false);
    assert.equal(asAnchored(dragRec.blocks.find((b) => b.id === 'blk_drag_lpc')).plannedStartMin, 600);
    // Phantom mouse drag released outside hostEl (< 5px before capture) cancels cleanly when buttons === 0
    dragHost.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 8, pointerType: 'mouse', buttons: 1, clientX: 100, clientY: 20, target: dragBlkEl });
    dragHost.dispatchEvent({ type: 'pointermove', pointerId: 8, pointerType: 'mouse', buttons: 0, clientX: 160, clientY: 20, target: dragBlkEl });
    assert.equal(dragBlkEl.classList.contains('is-dragging'), false);
    assert.equal(asAnchored(dragRec.blocks.find((b) => b.id === 'blk_drag_lpc')).plannedStartMin, 600);

    // 11) Notes domain <select> preserves existing DOM nodes when unchanged or focused, and Plan setDateDayMode(today) marks Focus dirty lazily
    EP.openNotesDrawer('domain');
    const domSel = getMockEl('notes-domain-select');
    const firstOptGroup = domSel.children[0];
    assert.ok(firstOptGroup);
    EP.renderNotesDrawer(false);
    assert.equal(domSel.children[0], firstOptGroup);
    ctx.document.activeElement = domSel;
    domSel.dataset['domSig'] = 'stale-sig';
    EP.renderNotesDrawer(false);
    assert.equal(domSel.children[0], firstOptGroup);
    ctx.document.activeElement = null;
    EP.closeModal('notes-drawer');

    EP.setWorkspaceView('plan');
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.setDateDayMode(todayKey, 'light'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    assert.equal(EP.setDateDayMode(todayKey, 'reset'), true);

    // 12) Loading an active Companion Track's planned block invalidates Insights & Plan; Data modal Escape collapses Paste drawer first and closeModal resets pasteOpen
    EP.setWorkspaceView('focus');
    const compNorm = EP.sanitizeGoals([...EP.runtime.store.getMutableState().goals, {
      id: 'trk_comp_live', name: 'Daily Reading', kind: 'track', status: 'active',
      accentToken: 'slate', domains: [{ id: 'dom_trk_read', name: 'Essays', defaultPosture: 'seated' }]
    }], EP.runtime.store.getMutableState().workspace.activeGoalContextId);
    EP.runtime.store.getMutableState().goals = compNorm.goals;
    const compTrack = must(compNorm.goals.find((g) => g.id === 'trk_comp_live'));
    assert.ok(compTrack && compTrack.status === 'active');
    const compDayRec = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
    compDayRec.blocks.push({
      id: blkId('blk_comp_load'), kind: 'focus', state: 'anchored',
      goalId: compTrack.id, domainId: domId('dom_trk_read'),
      intent: 'Evening chapter', posture: 'seated', bucket: null,
      plannedStartMin: 1140, plannedMin: 30,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.loadPlannedBlockIntoFocus(blkId('blk_comp_load')), true);
    assert.equal(EP.runtime.store.getMutableState().workspace.activeGoalContextId, compTrack.id);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);

    EP.openDataModal(true);
    assert.equal(getMockEl('data-modal').hidden, false);
    assert.equal(EP.runtime.ui.dataUi.pasteOpen, true);
    ctx.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: ctx.document.body });
    assert.equal(EP.runtime.ui.dataUi.pasteOpen, false);
    assert.equal(getMockEl('data-modal').hidden, false);
    ctx.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: ctx.document.body });
    assert.equal(getMockEl('data-modal').hidden, true);
    EP.openDataModal(true);
    assert.equal(EP.runtime.ui.dataUi.pasteOpen, true);
    EP.closeModal('data-modal');
    assert.equal(EP.runtime.ui.dataUi.pasteOpen, false);

    // 13) openPlanForDate() survives midnight rollover, Heatmap anchors to Today across span switch, focused #notes-textarea resists background clobber, modals never stack, Track Cycle dates roll over & toggleDomainPosture() pulses live Dayline
    const targetHistDate = EP.dateKeyOffset(todayKey, -4);
    EP.setWorkspaceView('focus');
    EP.runtime.store.setActiveDateKey(yestKey);
    assert.equal(EP.openPlanForDate(targetHistDate, 'day'), true);
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
    assert.equal(EP.runtime.ui.planUi.selectedDateKey, targetHistDate);
    assert.equal(EP.runtime.ui.planUi.cursorDateKey, targetHistDate);

    // Heatmap 90d -> 30d -> 90d anchors scrollLeft to scrollWidth (Today), while same-span preserves scrollLeft
    EP.setWorkspaceView('insights');
    const heatWrap = getMockEl('ins-heatmap-wrap');
    heatWrap.scrollWidth = 420;
    EP.runtime.ui.setInsightsFilters({ heatSpan: 90 });
    EP.renderInsightsView();
    assert.equal(heatWrap.dataset['heatSpan'], '90');
    assert.equal(heatWrap.scrollLeft, 420);
    heatWrap.scrollLeft = 180;
    EP.renderInsightsView();
    assert.equal(heatWrap.scrollLeft, 180);
    EP.runtime.ui.setInsightsFilters({ heatSpan: 30 });
    EP.renderInsightsView();
    assert.equal(heatWrap.dataset['heatSpan'], '30');
    heatWrap.scrollLeft = 0;
    EP.runtime.ui.setInsightsFilters({ heatSpan: 90 });
    EP.renderInsightsView();
    assert.equal(heatWrap.dataset['heatSpan'], '90');
    assert.equal(heatWrap.scrollLeft, 420);

    // Focused same-key #notes-textarea is protected from background re-sync while tab switch updates cleanly
    EP.setWorkspaceView('focus');
    EP.openNotesDrawer('scratch');
    const noteTa = getMockEl('notes-textarea');
    assert.equal(noteTa.dataset['noteKey'], 'scratch');
    ctx.document.activeElement = noteTa;
    noteTa.value = 'In-flight IME draft';
    EP.renderNotesDrawer(true);
    assert.equal(noteTa.value, 'In-flight IME draft');
    EP.setNotesTab('diary');
    assert.equal(noteTa.dataset['noteKey'], `diary:${todayKey}`);
    assert.equal(noteTa.value, '');
    ctx.document.activeElement = null;

    // Modal-to-modal swap never stacks (openModal closes prior modal cleanly)
    EP.openSettingsModal('prefs');
    assert.equal(getMockEl('notes-drawer').hidden, true);
    assert.equal(getMockEl('settings-modal').hidden, false);
    assert.equal(noteTa.dataset['noteKey'], undefined);
    EP.openGoalManager(false, compTrack.id);
    assert.equal(getMockEl('settings-modal').hidden, true);
    assert.equal(getMockEl('goal-manager-modal').hidden, false);
    assert.equal(EP.openGoalLastDomainNote(compTrack.id), true);
    assert.equal(getMockEl('goal-manager-modal').hidden, true);
    assert.equal(getMockEl('notes-drawer').hidden, false);
    EP.closeModal('notes-drawer');

    // Track Cycle editor & closure resolve fresh getActiveDateKey() across midnight; toggleDomainPosture() pulses live Dayline
    EP.openGoalManager(false, compTrack.id);
    EP.runtime.store.setActiveDateKey(yestKey);
    assert.equal(EP.openTrackCycleEditor(null), true);
    assert.equal(getMockEl('gm-cycle-start').value, todayKey);
    EP.closeModal('goal-manager-modal');

    EP.activateGoal(compTrack.id);
    EP.setPosture('seated');
    assert.equal(EP.dispatchTimer('START'), true);
    assert.equal(EP.toggleDomainPosture(compTrack.id, domId('dom_trk_read')), true);
    assert.ok(getMockEl('dayline-ribbon-host').querySelector('.dl-blk-live .dl-stand-tick'));
    EP.runtime.timer.reset({ resetPhase: true });

    // 14) Cross-midnight Rest rating updates Rest view immediately when lastLoggedDayKey !== activeDateKey; archiving active domain clears staged block & syncs posture/composer
    EP.setWorkspaceView('focus');
    const yestRecRate = EP.runtime.store.getMutableState().days[yestKey] || (EP.runtime.store.getMutableState().days[yestKey] = EP.sanitizeDay({}));
    yestRecRate.blocks.unshift({
      id: blkId('blk_cross_mid_rate'), kind: 'focus', state: 'inscribed',
      goalId: compTrack.id, domainId: domId('dom_trk_read'), intent: 'Late night block', posture: 'seated',
      bucket: null, plannedStartMin: null, plannedMin: 25,
      startAt: Date.now() - 1800000, endAt: Date.now() - 300000, actualMin: 25,
      source: 'timer', rating: null, ref: null
    });
    patchTimer({ phase: 'rest' });
    patchTimer({ lastLoggedDayKey: yestKey });
    EP.renderRestView();
    assert.equal(EP.getRestRatingDayKey(), yestKey);
    EP.setSessionRating(0, 4, EP.getRestRatingDayKey());
    assert.equal(getMockEl('rest-rating-label').textContent, 'Last Block Focus · 4/5');
    EP.runtime.timer.reset({ resetPhase: true });

    // Archiving active Focus Domain clears staged planned block, updates Right Panel posture & refreshes open Dayline composer
    const archGoal = at(EP.runtime.store.getMutableState().goals, 0);
    EP.activateGoal(archGoal.id);
    const domA = at(archGoal.domains, 0);
    const domB = must(archGoal.domains.find((d) => !d.archived && d.id !== domA.id));
    assert.ok(domA && domB);
    domA.defaultPosture = 'seated';
    domB.defaultPosture = 'standing';
    assert.equal(EP.selectDomain(domA.id), true);
    const stageDay = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
    stageDay.blocks.push({
      id: blkId('blk_arch_stage'), kind: 'focus', state: 'anchored',
      goalId: archGoal.id, domainId: domA.id, intent: 'Staged for domA', posture: 'seated',
      bucket: null, plannedStartMin: 720, plannedMin: 50,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    assert.equal(EP.loadPlannedBlockIntoFocus(blkId('blk_arch_stage')), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, 'blk_arch_stage');
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 50);
    assert.equal(EP.openDaylineComposer(780), true);
    assert.ok(getMockEl('dl-composer-context').textContent.includes(domA.name));
    assert.equal(EP.archiveDomain(archGoal.id, domA.id), true);
    assert.equal(EP.runtime.store.getMutableState().workspace.activeDomainId, domB.id);
    assert.equal(EP.runtime.store.getMutableState().local.posture, 'standing');
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, null);
    assert.equal(getMockEl('btn-posture-standing').classList.contains('is-active'), true);
    assert.equal(getMockEl('btn-posture-seated').classList.contains('is-active'), false);
    assert.ok(getMockEl('dl-composer-context').textContent.includes(domB.name));
    EP.closeDaylineComposer();

    // 15) getActiveDateKey() defers midnight invalidation off the synchronous action stack, and Focus Dayline pointerdown reads data-dl-date without triggering rollover
    EP.setWorkspaceView('focus');
    const dragHostMid = getMockEl('dayline-ribbon-host');
    must(EP.runtime.store.getMutableState().days[todayKey]).blocks.push({
      id: blkId('blk_mid_drag'), kind: 'focus', state: 'anchored',
      goalId: archGoal.id, domainId: domB.id, intent: 'Midnight drag check', posture: 'seated',
      bucket: null, plannedStartMin: 840, plannedMin: 30,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    EP.renderTodayDayline();
    const midSvg = must(dragHostMid.querySelector('svg'));
    const midBlkEl = must(midSvg.querySelector('[data-dl-block-id="blk_mid_drag"]'));
    assert.ok(midBlkEl);
    EP.runtime.store.setActiveDateKey(yestKey);
    dragHostMid.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 12, clientX: 100, clientY: 20, target: midBlkEl });
    assert.equal(dragHostMid.querySelector('svg'), midSvg);
    dragHostMid.dispatchEvent({ type: 'pointercancel', pointerId: 12, target: dragHostMid });
    // Calling getActiveDateKey() advances activeDateKey without synchronously wiping Focus dirty/DOM until explicit rollover or microtask
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), false);
    assert.equal(EP.checkMidnightRollover(), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    // Synchronous invalidateViews(['all']) cancels any pending deferred midnight invalidation cleanly
    EP.runtime.store.setActiveDateKey(yestKey);
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
    EP.invalidateViews(['all']);
    assert.equal(EP.checkMidnightRollover(), false);
    EP.clearPendingMidnightInvalidate();

    // 16) #plan-evt-meta updates live on goal/start-date/end-date changes, and Week scroll rAF ignores stale scrollLeft after weekScrollReset
    EP.setWorkspaceView('plan');
    EP.setPlanMode('month');
    assert.equal(EP.openCalendarEventEditor(null, todayKey), true);
    const goalSelEvt = getMockEl('plan-evt-goal');
    const stDateEvt = getMockEl('plan-evt-start-date');
    const enDateEvt = getMockEl('plan-evt-end-date');
    const metaEvt = getMockEl('plan-evt-meta');
    assert.equal(metaEvt.textContent, '');
    const firstGoalOpt = goalSelEvt.children[0];
    goalSelEvt.value = at(EP.runtime.store.getMutableState().goals, 0).id;
    goalSelEvt.dispatchEvent({ type: 'change', bubbles: true });
    assert.equal(goalSelEvt.children[0], firstGoalOpt);
    assert.ok(metaEvt.textContent.includes(at(EP.runtime.store.getMutableState().goals, 0).name));
    enDateEvt.value = EP.dateKeyOffset(todayKey, 2);
    enDateEvt.dispatchEvent({ type: 'change', bubbles: true });
    assert.ok(metaEvt.textContent.includes('Multi-day'));
    stDateEvt.value = EP.dateKeyOffset(todayKey, 2);
    stDateEvt.dispatchEvent({ type: 'change', bubbles: true });
    assert.equal(metaEvt.textContent.includes('Multi-day'), false);
    EP.closeCalendarEventEditor();

    const origRaf = ctx.requestAnimationFrame;
    const queuedRafs: Array<(ts: number) => void> = [];
    ctx.requestAnimationFrame = (cb) => { queuedRafs.push(cb); return queuedRafs.length; };
    try {
      EP.setPlanMode('week');
      const wkEl = getMockEl('plan-week-ledger');
      const oldScroller = must(wkEl.querySelector('.dl-svg-scroll'));
      assert.ok(oldScroller);
      oldScroller.scrollLeft = 180;
      oldScroller.dispatchEvent({ type: 'scroll', bubbles: true });
      assert.equal(queuedRafs.length, 1);
      // Shift to next week before the queued rAF executes -> sets dataset.weekScrollReset = '1'
      EP.shiftPlanPeriod(1);
      assert.equal(wkEl.dataset['weekScrollReset'], '1');
      while (queuedRafs.length > 0) must(queuedRafs.shift())(0);
      assert.equal(must(wkEl.querySelector('.dl-svg-scroll')).scrollLeft, 0);
      assert.equal(wkEl.dataset['weekScrollReset'], undefined);
    } finally {
      ctx.requestAnimationFrame = origRaf;
    }

    // 17) Pre-threshold Dayline drag aborts cleanly if a minute pulse replaces the SVG before crossing 5px
    EP.setWorkspaceView('focus');
    const detachHost = getMockEl('dayline-ribbon-host');
    delete detachHost.dataset['suppressClick'];
    const detachRec = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
    detachRec.blocks.push({
      id: blkId('blk_drag_detach'), kind: 'focus', state: 'anchored',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Detach drag test', posture: 'seated', bucket: null,
      plannedStartMin: 720, plannedMin: 30,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    EP.renderTodayDayline();
    const oldDragSvg = must(detachHost.querySelector('svg'));
    const oldDragBlk = must(oldDragSvg.querySelector('[data-dl-block-id="blk_drag_detach"]'));
    assert.ok(oldDragBlk);
    detachHost.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 19, clientX: 100, clientY: 20, target: oldDragBlk });
    // Simulate a minute pulse replacing the SVG before the pointer moves >= 5px
    EP.renderTodayDayline();
    assert.notEqual(detachHost.querySelector('svg'), oldDragSvg);
    detachHost.dispatchEvent({ type: 'pointermove', pointerId: 19, clientX: 170, clientY: 20, target: detachHost });
    assert.equal(oldDragBlk.classList.contains('is-dragging'), false);
    assert.equal(detachHost.dataset['suppressClick'], undefined);
    assert.equal(asAnchored(detachRec.blocks.find((b) => b.id === 'blk_drag_detach')).plannedStartMin, 720);

    // Secondary pointerdown during an active moved drag must not overwrite dragState or strand .is-dragging
    const curDragSvg = must(detachHost.querySelector('svg'));
    const curDragBlk = must(curDragSvg.querySelector('[data-dl-block-id="blk_drag_detach"]'));
    assert.ok(curDragBlk);
    detachHost.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 21, clientX: 100, clientY: 20, target: curDragBlk });
    detachHost.dispatchEvent({ type: 'pointermove', pointerId: 21, clientX: 140, clientY: 20, target: curDragBlk });
    assert.equal(curDragBlk.classList.contains('is-dragging'), true);
    detachHost.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 22, clientX: 140, clientY: 20, target: curDragBlk });
    detachHost.dispatchEvent({ type: 'pointercancel', pointerId: 21, target: detachHost });
    assert.equal(curDragBlk.classList.contains('is-dragging'), false);

    // Off-view loadPlannedBlockIntoFocus() without switchToFocus marks 'focus' dirty lazily
    EP.setWorkspaceView('plan');
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.loadPlannedBlockIntoFocus(blkId('blk_drag_detach')), true);
    assert.equal(EP.runtime.ui.shellUi.activeView, 'plan');
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.setWorkspaceView('focus');

    // 18) iPadOS scroll/pointercancel/resume/online wake, wake non-input bypass, minute-aligned guard, surgical Focus/Plan pulses, wide ribbon centering & single-row Week Today patch
    const origSetTimeout18 = ctx.setTimeout;
    const origClearTimeout18 = ctx.clearTimeout;
    const scheduledTimeouts: Array<{ id: number; fn: (...args: unknown[]) => void; ms: number | undefined }> = [];
    const clearedTimeoutIds = new Set<number>();
    let nextTimeoutId18 = 500;
    ctx.setTimeout = (fn, ms) => {
      const id = ++nextTimeoutId18;
      scheduledTimeouts.push({ id, fn, ms });
      return id;
    };
    ctx.clearTimeout = (id) => { if (id !== undefined) clearedTimeoutIds.add(id); };
    try {
      // Minute-aligned guard schedules <= 60050ms timeout and clears it cleanly on stop
      EP.startCalendarGuard(true);
      const minTimer = must(scheduledTimeouts.find((t) => typeof t.ms === 'number' && t.ms >= 50 && t.ms <= 60050));
      assert.ok(minTimer);
      EP.stopCalendarGuard();
      assert.equal(clearedTimeoutIds.has(minTimer.id), true);

      // Touch-scroll & pointercancel wake stale guard via deferred 0ms timeout; resume & online wake immediately
      for (const wakeType of ['scroll', 'pointercancel']) {
        scheduledTimeouts.length = 0;
        EP.stopCalendarGuard();
        EP.runtime.store.setActiveDateKey(yestKey);
        ctx.document.dispatchEvent({ type: wakeType, target: ctx.document.body });
        const wakeTask = must(scheduledTimeouts.find((t) => t.ms === 0));
        assert.ok(wakeTask);
        wakeTask.fn();
        assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
        assert.equal(EP.isCalendarGuardStale(), false);
      }
      EP.stopCalendarGuard();
      EP.runtime.store.setActiveDateKey(yestKey);
      ctx.document.dispatchEvent({ type: 'resume' });
      assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
      EP.stopCalendarGuard();
      EP.runtime.store.setActiveDateKey(yestKey);
      ctx.window.dispatchEvent({ type: 'online' });
      assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
    } finally {
      EP.stopCalendarGuard();
      ctx.setTimeout = origSetTimeout18;
      ctx.clearTimeout = origClearTimeout18;
    }

    // shouldDeferDomRefresh(container, true) refreshes non-input :focus-visible on wake while still deferring active inputs
    const fvBtn = makeEl('fv-wake-btn', 'BUTTON');
    fvBtn.matches = (sel) => sel === ':focus-visible';
    streamPanel.append(fvBtn);
    ctx.document.activeElement = fvBtn;
    assert.equal(EP.shouldDeferDomRefresh(asRaw<HTMLElement>(streamPanel), false), true);
    assert.equal(EP.shouldDeferDomRefresh(asRaw<HTMLElement>(streamPanel), true), false);
    ctx.document.activeElement = getMockEl('dl-intent-input');
    assert.equal(EP.shouldDeferDomRefresh(asRaw<HTMLElement>(streamPanel), true), true);
    fvBtn.remove();
    ctx.document.activeElement = null;

    // Surgical Focus pulse: typing in #dayline-composer does NOT freeze #dayline-ribbon-host Now marker, and pre-layout wide ribbon centers once laid out
    EP.setWorkspaceView('focus');
    EP.runtime.ui.setFocusUiState({ daylineMode: 'stream' });
    const focusRibbon = getMockEl('dayline-ribbon-host');
    focusRibbon.scrollWidth = 0;
    focusRibbon.clientWidth = 0;
    focusRibbon.scrollLeft = 0;
    delete focusRibbon.dataset['dlCenteredKey'];
    delete focusRibbon.dataset['dlCenteredAligned'];
    EP.renderTodayDayline();
    assert.equal(focusRibbon.dataset['dlCenteredAligned'], '0');
    assert.equal(EP.openDaylineComposer(600), true);
    const compInp = getMockEl('dl-intent-input');
    ctx.document.activeElement = compInp;
    compInp.value = 'Mid-draft composer text';
    const svgBeforePulse = focusRibbon.querySelector('svg');
    focusRibbon.scrollWidth = 860;
    focusRibbon.clientWidth = 360;
    EP.renderTodayDayline(null, { pulseOnly: true });
    assert.notEqual(focusRibbon.querySelector('svg'), svgBeforePulse);
    assert.equal(compInp.value, 'Mid-draft composer text');
    assert.equal(focusRibbon.dataset['dlCenteredAligned'], '1');
    ctx.document.activeElement = null;
    EP.closeDaylineComposer();
    focusRibbon.scrollWidth = 0;
    focusRibbon.clientWidth = 0;

    // Plan Agenda pulse preserves #plan-sheet-head/#plan-sheet-bar, shows "earlier" + "Shift" (marking Focus dirty lazily), and Plan Week single-row Today pulse skips sibling rows
    const pastPlanRec = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
    pastPlanRec.blocks.push({
      id: blkId('blk_plan_past_due'), kind: 'focus', state: 'anchored',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Past due Plan block', posture: 'seated', bucket: null,
      plannedStartMin: 0, plannedMin: 25,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    EP.setWorkspaceView('plan');
    EP.setPlanMode('month');
    EP.setPlanDayTab('agenda');
    EP.selectPlanDate(todayKey, false);
    const planHeadFirst = getMockEl('plan-sheet-head').children[0];
    const planBarFirst = getMockEl('plan-sheet-bar').children[0];
    EP.renderPlanDaySheet(todayKey, 'month', { pulseOnly: true });
    assert.equal(getMockEl('plan-sheet-head').children[0], planHeadFirst);
    assert.equal(getMockEl('plan-sheet-bar').children[0], planBarFirst);
    const planNowMin = new Date().getHours() * 60 + new Date().getMinutes();
    if (planNowMin >= 1 && EP.runtime.store.getMutableState().config.dayCutoffMin === 0) {
      EP.runtime.ui.clearAllDirtyViews();
      const shiftBtn = must(getMockEl('plan-agenda-pane').querySelector('[data-plan-shift-block-id="blk_plan_past_due"]'));
      assert.ok(shiftBtn);
      shiftBtn.click();
      assert.ok(asAnchored(pastPlanRec.blocks.find((b) => b.id === 'blk_plan_past_due')).plannedStartMin > 0);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    }

    EP.setPlanMode('week');
    const wkLed18 = getMockEl('plan-week-ledger');
    const wkRows18 = Array.from(wkLed18.querySelectorAll('[data-plan-week-date]'));
    const todayWkRow = must(wkRows18.find((r) => r.dataset['planWeekDate'] === todayKey));
    const otherWkRow = must(wkRows18.find((r) => r.dataset['planWeekDate'] !== todayKey));
    assert.ok(todayWkRow && otherWkRow);
    const todayWkSvgBefore = todayWkRow.querySelector('svg');
    const otherWkSvgBefore = otherWkRow.querySelector('svg');
    const planHeadInp18 = getMockEl('plan-sheet-foot').querySelector('[data-plan-headline-date]');
    ctx.document.activeElement = planHeadInp18;
    assert.equal(EP.pulsePlanWeekTodayRow(EP.getPlanCursorKey(), EP.getPlanSelectedKey(), todayKey), 'patched');
    assert.notEqual(todayWkRow.querySelector('svg'), todayWkSvgBefore);
    assert.equal(otherWkRow.querySelector('svg'), otherWkSvgBefore);
    ctx.document.activeElement = null;
    EP.setWorkspaceView('focus');

    // 19) Coalesced focusout pulse, Plan headline overnight rollover protection, force-pulse with open editor, scoped suppressClick, cutoff-aware completion plate & Escape unwind
    const origSetTimeout19 = ctx.setTimeout;
    const focusoutJobs19: Array<(...args: unknown[]) => void> = [];
    ctx.setTimeout = (fn, ms) => { if (ms === 0) focusoutJobs19.push(fn); return focusoutJobs19.length + 900; };
    try {
      getMockEl('today-dayline-card').dispatchEvent({ type: 'focusout', target: getMockEl('today-dayline-card') });
      getMockEl('main-view-plan').dispatchEvent({ type: 'focusout', target: getMockEl('main-view-plan') });
      assert.equal(focusoutJobs19.length, 1);
      must(focusoutJobs19.shift())();
    } finally {
      ctx.setTimeout = origSetTimeout19;
    }

    EP.setWorkspaceView('plan');
    EP.setPlanMode('month');
    EP.selectPlanDate(todayKey, false);
    const planFoot19 = getMockEl('plan-sheet-foot');
    const planHl19 = must(planFoot19.querySelector('[data-plan-headline-date]'));
    assert.ok(planHl19);
    ctx.document.activeElement = planHl19;
    planHl19.value = 'Unsaved overnight Plan headline';
    const nextDay19 = EP.dateKeyOffset(todayKey, 1);
    EP.runtime.store.setActiveDateKey(nextDay19);
    EP.runtime.ui.setPlanUiState({ selectedDateKey: null });
    EP.renderPlanView();
    // Focused headline input must NOT be clobbered while typing across midnight
    assert.equal(planHl19.dataset['planHeadlineDate'], todayKey);
    assert.equal(planHl19.value, 'Unsaved overnight Plan headline');
    planFoot19.dispatchEvent({ type: 'focusout', target: planHl19, bubbles: true });
    assert.equal(EP.runtime.store.getMutableState().days[todayKey]?.headline, 'Unsaved overnight Plan headline');
    assert.equal(planHl19.dataset['planHeadlineDate'], nextDay19);
    assert.equal(planHl19.value, '');
    ctx.document.activeElement = null;
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.selectPlanDate(todayKey, false);

    // Force Plan pulse while an inline Event Editor is open still refreshes Today's Agenda ribbon without closing the editor
    assert.equal(EP.openCalendarEventEditor(null, todayKey), true);
    const agRibbonSvgBefore = getMockEl('plan-agenda-pane').querySelector('.dl-ribbon-shell svg');
    assert.ok(agRibbonSvgBefore);
    EP.renderDaylinePulse(true);
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, true);
    assert.notEqual(getMockEl('plan-agenda-pane').querySelector('.dl-ribbon-shell svg'), agRibbonSvgBefore);
    EP.closeCalendarEventEditor();

    // agendaPane.dataset['suppressClick'] does NOT swallow clicks on #plan-sheet-head / #plan-sheet-bar
    const agPane19 = getMockEl('plan-agenda-pane');
    agPane19.dataset['suppressClick'] = '1';
    const hoursTabBtn19 = must(getMockEl('plan-sheet-head').querySelector('[data-plan-day-tab="hours"]'));
    assert.ok(hoursTabBtn19);
    hoursTabBtn19.click();
    assert.equal(EP.runtime.ui.planUi.dayTab, 'hours');
    delete agPane19.dataset['suppressClick'];
    EP.setPlanDayTab('agenda');

    // Escape disarms Goal Manager confirmDeleteId and Focus session delete/rating before closing modal or exiting Zen
    EP.setWorkspaceView('focus');
    EP.openGoalManager(false);
    EP.runtime.ui.setGoalManagerState({ confirmDeleteId: at(EP.runtime.store.getMutableState().goals, 0).id });
    ctx.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: ctx.document.body });
    assert.equal(EP.runtime.ui.gm.confirmDeleteId, null);
    assert.equal(getMockEl('goal-manager-modal').hidden, false);
    EP.closeModal('goal-manager-modal');

    EP.setFocusMode(true);
    EP.armSessionDelete(`${todayKey}:blk_esc_test`);
    ctx.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: ctx.document.body });
    assert.equal(EP.runtime.ui.focusUi.confirmDeleteSessionKey, null);
    assert.equal(EP.runtime.ui.shellUi.focusMode, true);
    EP.setFocusMode(false);

    // Cutoff-aware completion plate closedAt uses getLogicalDateKey
    const prevCut19 = EP.runtime.store.getMutableState().config.dayCutoffMin;
    EP.runtime.store.getMutableState().config.dayCutoffMin = 180; // 03:00 cutoff
    const earlyAmTs = new Date(2026, 11, 25, 1, 30, 0).getTime();
    const plateEl19 = EP.buildCompletionPlate(at(EP.runtime.store.getMutableState().goals, 0), null, { closedAt: earlyAmTs });
    assert.ok(String(plateEl19.textContent || '').includes(EP.formatDateNice(iso('2026-12-24'), false)));
    EP.runtime.store.getMutableState().config.dayCutoffMin = prevCut19;

    // 20) iPadOS 'interrupted' AudioContext resume & chime scheduling, clearSessionDeleteArm() timeout cleanup, applyNavSnapshot() midnight rollover & 90-day tide tooltip
    const origAudioCtx20 = ctx.window.AudioContext;
    let resumeCalls20 = 0;
    let oscStarts20 = 0;
    const createdMockCtx20: { current: { state: string } | null } = { current: null };
    ctx.window.AudioContext = class MockAudioContext {
      state = 'interrupted';
      currentTime = 1.0;
      destination = {};
      constructor() { createdMockCtx20.current = this; }
      resume(): { then: (cb: () => void) => { catch: () => void }; catch: () => void } {
        resumeCalls20 += 1;
        this.state = 'running';
        return { then: (cb) => { cb(); return { catch: () => {} }; }, catch: () => {} };
      }
      createOscillator(): Record<string, unknown> {
        return { type: '', frequency: { setValueAtTime: () => {} }, connect: () => {}, disconnect: () => {}, start: () => { oscStarts20 += 1; }, stop: () => {} };
      }
      createGain(): Record<string, unknown> {
        return { gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: () => {}, disconnect: () => {} };
      }
    };
    try {
      EP.runtime.store.getMutableState().device.chime = true;
      EP.playChime('focus-done');
      assert.equal(resumeCalls20, 1);
      assert.equal(oscStarts20, 2);
    } finally {
      if (createdMockCtx20.current) createdMockCtx20.current.state = 'closed';
      ctx.window.AudioContext = origAudioCtx20;
    }

    // clearSessionDeleteArm() clears active 4s timer on Escape, and off-view Insights expiry marks dirtyViews lazily
    const origSetTimeout20 = ctx.setTimeout;
    const origClearTimeout20 = ctx.clearTimeout;
    const delTimers20: Array<{ id: number; fn: (...args: unknown[]) => void; ms: number | undefined }> = [];
    const clearedDelTimers20 = new Set<number>();
    let nextDelId20 = 1200;
    ctx.setTimeout = (fn, ms) => {
      const id = ++nextDelId20;
      delTimers20.push({ id, fn, ms });
      return id;
    };
    ctx.clearTimeout = (id) => { if (id !== undefined) clearedDelTimers20.add(id); };
    try {
      const delDay20 = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
      const delEndAt20 = Date.now();
      delDay20.blocks.push({
        id: blkId('blk_del_arm_20'), kind: 'focus', state: 'inscribed',
        goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
        intent: 'Arm test', posture: 'seated', bucket: null, plannedStartMin: null, plannedMin: 25,
        startAt: delEndAt20 - 25 * 60000, endAt: delEndAt20, actualMin: 25, source: 'timer', rating: 4, ref: null
      });
      EP.setWorkspaceView('focus');
      const delIdx20 = EP.getInscribedFocusBlocks(delDay20).findIndex((b) => b.id === 'blk_del_arm_20');
      assert.ok(delIdx20 >= 0);
      EP.handleSessionDeleteClick(delIdx20, `${todayKey}:blk_del_arm_20`);
      const armT1 = must(delTimers20.find((t) => t.ms === 4000));
      assert.ok(armT1);
      ctx.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: ctx.document.body });
      assert.equal(clearedDelTimers20.has(armT1.id), true);
      assert.equal(EP.runtime.ui.focusUi.confirmDeleteSessionKey, null);

      delTimers20.length = 0;
      EP.handleSessionDeleteClick(delIdx20, `${todayKey}:blk_del_arm_20`);
      const armT2 = must(delTimers20.find((t) => t.ms === 4000));
      assert.ok(armT2);
      EP.setWorkspaceView('insights');
      EP.runtime.ui.clearAllDirtyViews();
      armT2.fn();
      assert.equal(EP.runtime.ui.focusUi.confirmDeleteSessionKey, null);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    } finally {
      EP.clearSessionDeleteArm();
      ctx.setTimeout = origSetTimeout20;
      ctx.clearTimeout = origClearTimeout20;
    }

    // Insights Time-of-Day chart tooltip reflects 90-day rolling Energy Tide (zero "All-time tide")
    EP.setWorkspaceView('insights');
    EP.renderInsightsView();
    const todTitles20 = Array.from(getMockEl('ins-tod-wrap').querySelectorAll('title')).map((n) => n.textContent);
    assert.ok(todTitles20.some((t) => t.includes(`${EP.ENERGY_TIDE_WINDOW_DAYS}-day tide`)));
    assert.equal(todTitles20.some((t) => t.includes('All-time tide')), false);

    // applyNavSnapshot() checks midnight rollover even when staying on the same view
    EP.runtime.store.setActiveDateKey(yestKey);
    assert.equal(EP.applyNavSnapshot({
      __epNav: 1, view: 'insights', focusMode: false,
      planMode: 'month', planDayTab: 'agenda', planDate: yestKey, planCursor: yestKey,
      planEditor: null, modal: null, notesTab: null, notesDiaryDate: null,
      notesDomainId: null, notesSearch: false, settingsTab: null, gmView: null
    }), true);
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);

    // 21) classifyNavTransition() parity, single-render applyNavSnapshot() into open Plan editor & single-shot minute guard
    const mkNavSnap = (over: Partial<NavSnapshot> = {}): NavSnapshot => ({
      __epNav: 1, view: 'plan', focusMode: false,
      planMode: 'month', planDayTab: 'agenda', planDate: todayKey, planCursor: todayKey,
      planEditor: null, modal: null, notesTab: null, notesDiaryDate: null,
      notesDomainId: null, notesSearch: false, settingsTab: null, gmView: null,
      ...over
    });
    const basePlanSnap = mkNavSnap();
    const editPlanSnap = mkNavSnap({ planEditor: 'event', planDate: yestKey, planCursor: yestKey });
    deepEq(EP.classifyNavTransition('push', basePlanSnap, null, basePlanSnap), { action: 'noop', dateSyncedPop: false });
    deepEq(EP.classifyNavTransition('pop-if-match', editPlanSnap, basePlanSnap, mkNavSnap({ planDate: yestKey, planCursor: yestKey })), { action: 'pop', dateSyncedPop: true });
    deepEq(EP.classifyNavTransition('replace', basePlanSnap, null, editPlanSnap), { action: 'replace', dateSyncedPop: false });
    deepEq(EP.classifyNavTransition('push', basePlanSnap, null, editPlanSnap), { action: 'push', dateSyncedPop: false });
    assert.equal(EP.parseNavSnapshot({ __epNav: 1 }), null);
    assert.equal(EP.parseNavSnapshot({ __epNav: 1, view: 42 }), null);
    assert.equal(EP.applyNavSnapshot(EP.parseNavSnapshot({ __epNav: 1 })), false);
    assert.equal(EP.applyNavSnapshot(EP.parseNavSnapshot({ __epNav: 1, view: 42 })), false);
    deepEq(EP.classifyNavTransition('push', EP.parseNavSnapshot({ __epNav: 1 }), null, basePlanSnap), { action: 'push', dateSyncedPop: false });

    // applyNavSnapshot() into an open Plan editor renders Plan exactly once (both same-view and cross-view)
    EP.setWorkspaceView('plan');
    EP.closeCalendarEventEditor();
    const sheetHead21 = getMockEl('plan-sheet-head');
    const origSheetHeadReplace21 = sheetHead21.replaceChildren.bind(sheetHead21);
    let planRenderCount21 = 0;
    sheetHead21.replaceChildren = (...args) => { planRenderCount21 += 1; return origSheetHeadReplace21(...args); };
    try {
      assert.equal(EP.applyNavSnapshot(mkNavSnap({ planEditor: 'event' })), true);
      assert.equal(EP.runtime.ui.planUi.eventFormOpen, true);
      assert.equal(planRenderCount21, 1);

      EP.setWorkspaceView('focus');
      planRenderCount21 = 0;
      assert.equal(EP.applyNavSnapshot(mkNavSnap({ planEditor: 'sketch' })), true);
      assert.equal(EP.runtime.ui.shellUi.activeView, 'plan');
      assert.equal(EP.runtime.ui.planUi.sketchFormOpen, true);
      assert.equal(planRenderCount21, 1);
    } finally {
      sheetHead21.replaceChildren = origSheetHeadReplace21;
      EP.closePlanSketchEditor();
      EP.closeCalendarEventEditor();
    }

    // Minute-boundary guard callback schedules exactly one follow-up setTimeout (no double clear/recreate)
    const origSetTimeout21 = ctx.setTimeout;
    const origClearTimeout21 = ctx.clearTimeout;
    const origSetInterval21 = ctx.setInterval;
    const origClearInterval21 = ctx.clearInterval;
    const minTimeouts21: Array<{ id: number; fn: (...args: unknown[]) => void; ms: number | undefined }> = [];
    let minClears21 = 0;
    let minSeq21 = 1500;
    ctx.setTimeout = (fn, ms) => { const id = ++minSeq21; minTimeouts21.push({ id, fn, ms }); return id; };
    ctx.clearTimeout = () => { minClears21 += 1; };
    ctx.setInterval = () => 1600;
    ctx.clearInterval = () => {};
    try {
      EP.startCalendarGuard(true);
      assert.equal(minTimeouts21.length, 1);
      const firstCb21 = must(minTimeouts21.shift()).fn;
      minClears21 = 0;
      firstCb21();
      assert.equal(minTimeouts21.length, 1);
      assert.equal(minClears21, 0);
    } finally {
      EP.stopCalendarGuard();
      ctx.setTimeout = origSetTimeout21;
      ctx.clearTimeout = origClearTimeout21;
      ctx.setInterval = origSetInterval21;
      ctx.clearInterval = origClearInterval21;
    }

    // 22) Deferred sub-panel minute pulses hold pulse key until blur in both Focus Dayline and Plan Hours Studio, and Plan block selection clears armed delete
    EP.setWorkspaceView('focus');
    EP.runtime.ui.setFocusUiState({ daylineMode: 'stream' });
    const pulseDay22 = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
    pulseDay22.blocks.push({
      id: blkId('blk_pulse_sel_22'), kind: 'focus', state: 'anchored',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Sub-panel defer check', posture: 'seated', bucket: null, plannedStartMin: 600, plannedMin: 25,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    EP.runtime.ui.setFocusUiState({ daylineSelectedId: blkId('blk_pulse_sel_22') });
    EP.renderTodayDayline();
    const selBar22 = getMockEl('dayline-selection-bar');
    const selBtn22 = must(selBar22.querySelector('button'));
    assert.ok(selBtn22);
    selBtn22.matches = (s) => s === ':focus-visible';
    ctx.document.activeElement = selBtn22;
    const origDateNow22 = Date.now;
    const baseNow22 = origDateNow22();
    try {
      Date.now = () => baseNow22 + 120000;
      EP.renderDaylinePulse(false);
      // Focused selection bar was deferred (old button still attached)
      assert.equal(selBar22.querySelector('button'), selBtn22);
      // Blur out and re-pulse within the SAME minute: must NOT short-circuit on stale lastDaylinePulseKey
      ctx.document.activeElement = null;
      EP.renderDaylinePulse(false);
      assert.notEqual(selBar22.querySelector('button'), selBtn22);

      // Plan Hours Studio: focused #plan-studio-selection defers and returns true so blur refreshes within the same minute
      EP.setWorkspaceView('plan');
      EP.setPlanMode('month');
      EP.selectPlanDate(todayKey, false);
      EP.setPlanDayTab('hours');
      EP.runtime.ui.setPlanUiState({ selectedBlockId: blkId('blk_pulse_sel_22') });
      EP.renderPlanView();
      const studioSel22 = getMockEl('plan-studio-selection');
      const studioSelBtn22 = must(studioSel22.querySelector('button'));
      assert.ok(studioSelBtn22);
      studioSelBtn22.matches = (s) => s === ':focus-visible';
      ctx.document.activeElement = studioSelBtn22;
      Date.now = () => baseNow22 + 240000;
      assert.equal(EP.renderPlanHoursStudio(todayKey, EP.getDayProjection(EP.runtime.store.getMutableState(), todayKey), true, false, { pulseOnly: true }), true);
      EP.renderDaylinePulse(false);
      assert.equal(studioSel22.querySelector('button'), studioSelBtn22);
      ctx.document.activeElement = null;
      EP.renderDaylinePulse(false);
      assert.notEqual(studioSel22.querySelector('button'), studioSelBtn22);
    } finally {
      Date.now = origDateNow22;
      ctx.document.activeElement = null;
    }

    // Plan block selection clears armed 2-tap session delete
    pulseDay22.blocks.push({
      id: blkId('blk_plan_arm_22'), kind: 'focus', state: 'inscribed',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Plan arm clear check', posture: 'seated', bucket: null, plannedStartMin: null, plannedMin: 25,
      startAt: Date.now() - 25 * 60000, endAt: Date.now(), actualMin: 25, source: 'timer', rating: 4, ref: null
    });
    EP.setPlanDayTab('agenda');
    EP.renderPlanView();
    const insIdx22 = EP.getInscribedFocusBlocks(pulseDay22).findIndex((b) => b.id === 'blk_plan_arm_22');
    EP.handleSessionDeleteClick(insIdx22, `${todayKey}:blk_plan_arm_22`, todayKey);
    assert.equal(EP.runtime.ui.focusUi.confirmDeleteSessionKey, `${todayKey}:blk_plan_arm_22`);
    const planSelRow22 = must(getMockEl('plan-agenda-pane').querySelector('[data-plan-select-block]'));
    assert.ok(planSelRow22);
    planSelRow22.click();
    assert.equal(EP.runtime.ui.focusUi.confirmDeleteSessionKey, null);

    // 23) Interval Drawer #btn-focus-inc steps default state.config.focusMin & detaches staged block, while stage #btn-nudge-plus nudges staged override
    EP.setWorkspaceView('focus');
    EP.setDurations(25, 5);
    assert.equal(EP.stageTimerForBlock(blkId('blk_p3_drawer_vs_hero'), 45), true);
    getMockEl('btn-nudge-plus').click();
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 50);
    assert.equal(EP.runtime.timer.getState().activeBlockId, 'blk_p3_drawer_vs_hero');
    assert.equal(EP.runtime.store.getMutableState().config.focusMin, 25);
    getMockEl('btn-focus-inc').click();
    assert.equal(EP.runtime.store.getMutableState().config.focusMin, 30);
    assert.equal(getMockEl('input-focus-min').value, '30');
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, null);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    EP.setDurations(25, 5);

    // 24) va109: Typing multi-digit focus duration does not detach staged block mid-keystroke; Recovery modal locks controls in read-only mode
    assert.equal(EP.stageTimerForBlock(blkId('blk_p3_drawer_vs_hero'), 45), true);
    const fInp = getMockEl('input-focus-min');
    fInp.value = '3';
    fInp.dispatchEvent({ type: 'input', bubbles: true });
    assert.equal(EP.runtime.timer.getState().activeBlockId, 'blk_p3_drawer_vs_hero');
    assert.equal(EP.runtime.store.getMutableState().config.focusMin, 25);
    fInp.value = '30';
    fInp.dispatchEvent({ type: 'change', bubbles: true });
    assert.equal(EP.runtime.store.getMutableState().config.focusMin, 30);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    EP.setDurations(25, 5);

    withReadOnly(() => {
      getMockEl('btn-open-recovery').click();
      assert.equal(getMockEl('input-recovery-intent').readOnly, true);
      assert.equal(getMockEl('btn-launch-10m').disabled, true);
      assert.equal(getMockEl('btn-launch-15m').disabled, true);
      EP.closeModal('recovery-modal');
    });

    // Clicking #btn-launch-10m forwards #input-recovery-intent.value to DOM-free launchRecoverySprint()
    getMockEl('btn-open-recovery').click();
    getMockEl('input-recovery-intent').value = '  DOM recovery intent  ';
    getMockEl('btn-launch-10m').click();
    assert.equal(EP.runtime.timer.getState().mode, 'recovery');
    assert.equal(EP.runtime.store.getMutableState().local.intentText, 'DOM recovery intent');
    EP.runtime.timer.reset({ resetPhase: true });

    // Rapid applyThemeSurface() cancels prior theme-switching rAF and cleans up cleanly
    const origRaf24 = ctx.requestAnimationFrame;
    const origCancelRaf24 = ctx.cancelAnimationFrame;
    const themeRafs24: Array<{ id: number; fn: (ts: number) => void }> = [];
    const cancelledRafs24: number[] = [];
    let rafSeq24 = 700;
    ctx.requestAnimationFrame = (fn) => { const id = ++rafSeq24; themeRafs24.push({ id, fn }); return id; };
    ctx.cancelAnimationFrame = (id) => { cancelledRafs24.push(id); };
    try {
      EP.applyThemeSurface('dark', false, 100);
      assert.equal(ctx.document.documentElement.classList.contains('theme-switching'), true);
      EP.applyThemeSurface('dark', true, 100);
      assert.equal(cancelledRafs24.includes(at(themeRafs24, 0).id), true);
      at(themeRafs24, themeRafs24.length - 1).fn(0);
      assert.equal(ctx.document.documentElement.classList.contains('theme-switching'), false);
    } finally {
      ctx.requestAnimationFrame = origRaf24;
      ctx.cancelAnimationFrame = origCancelRaf24;
      EP.applyThemeSurface('light', false, 100);
    }

    // 25) va111: Dynamic behavior polish across Plan rollover, focused Diary, Plan editor timer safety, iPadOS wake audio/order, inline-editor remote sync, modal rollover & off-view Focus guards
    // 25a) openPlanSketchEditor() survives midnight rollover without wiping sketchFormOpen & applies Today's default slot to Today bead edits
    EP.setWorkspaceView('plan');
    EP.setPlanMode('month');
    EP.runtime.store.setActiveDateKey(yestKey);
    assert.equal(EP.openPlanSketchEditor(), true);
    assert.equal(EP.runtime.ui.planUi.sketchFormOpen, true);
    assert.equal(EP.runtime.ui.planUi.selectedDateKey, todayKey);
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
    EP.closePlanSketchEditor();

    const beadDay25 = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
    beadDay25.blocks.push({
      id: blkId('blk_bead_edit_25'), kind: 'focus', state: 'bead',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Bead edit slot check', posture: 'seated', bucket: 'evening',
      plannedStartMin: null, plannedMin: 30,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    assert.equal(EP.openPlanSketchEditor(null, todayKey, blkId('blk_bead_edit_25')), true);
    assert.equal(getMockEl('plan-sk-start-time').value, EP.formatMinAsClock(EP.getDefaultSketchStartMin()));
    EP.closePlanSketchEditor();

    // 25b) Midnight rollover pins focused Daily Diary textarea to yesterday instead of wiping in-flight typing
    EP.setWorkspaceView('focus');
    EP.openNotesDrawer('diary');
    const noteTa25 = getMockEl('notes-textarea');
    EP.runtime.store.setActiveDateKey(yestKey);
    EP.runtime.ui.setNotesDrawerState({ diaryDateKey: null });
    EP.renderNotesDrawer(true);
    assert.equal(noteTa25.dataset['noteKey'], `diary:${yestKey}`);
    ctx.document.activeElement = noteTa25;
    noteTa25.value = 'Writing across midnight';
    assert.equal(EP.checkMidnightRollover(), true);
    assert.equal(EP.runtime.ui.notesUi.diaryDateKey, yestKey);
    assert.equal(noteTa25.dataset['noteKey'], `diary:${yestKey}`);
    assert.equal(noteTa25.value, 'Writing across midnight');
    assert.equal(getMockEl('btn-notes-diary-today').hidden, false);
    ctx.document.activeElement = null;
    EP.closeModal('notes-drawer');
    // Unfocused rollover clears diaryDateKey back to null cleanly
    EP.runtime.ui.setNotesDrawerState({ diaryDateKey: yestKey });
    EP.runtime.store.setActiveDateKey(yestKey);
    assert.equal(EP.checkMidnightRollover(), true);
    assert.equal(EP.runtime.ui.notesUi.diaryDateKey, null);

    // 25c) Off-view Focus timer START/overtime TICK/PAUSE/RESET preserve open Plan inline editor & lazily mark 'focus' dirty
    EP.setWorkspaceView('plan');
    EP.setPlanMode('month');
    EP.selectPlanDate(todayKey, false);
    assert.equal(EP.openCalendarEventEditor(null, todayKey), true);
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.dispatchTimer('START'), true);
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    // Enter overtime off-view via TICK without mutating hidden Focus DOM synchronously
    EP.runtime.ui.clearAllDirtyViews();
    patchTimer({ accumulatedMs: EP.runtime.timer.getState().targetSec * 1000 + 2000 });
    EP.tickTimer();
    assert.equal(EP.runtime.timer.getState().status, 'overtime');
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, true);
    EP.pauseTimer();
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, true);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.closeCalendarEventEditor();

    // 25d) iPadOS wake & synchronous pointerup warm 'interrupted' AudioContext and settle timer before Dayline pulse
    const origAudioCtx25 = ctx.window.AudioContext;
    let wakeResume25 = 0;
    const wakeMockCtx25: { current: { state: string } | null } = { current: null };
    ctx.window.AudioContext = class MockWakeAudioCtx {
      state = 'interrupted';
      currentTime = 0;
      destination = {};
      constructor() { wakeMockCtx25.current = this; }
      resume(): { then: (cb: () => void) => { catch: () => void }; catch: () => void } {
        wakeResume25 += 1;
        this.state = 'running';
        return { then: (cb) => { cb(); return { catch: () => {} }; }, catch: () => {} };
      }
      createOscillator(): Record<string, unknown> {
        return { type: '', frequency: { setValueAtTime: () => {} }, connect: () => {}, disconnect: () => {}, start: () => {}, stop: () => {} };
      }
      createGain(): Record<string, unknown> {
        return { gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: () => {}, disconnect: () => {} };
      }
    };
    try {
      EP.setWorkspaceView('focus');
      EP.runtime.store.getMutableState().device.chime = true;
      EP.setTimerEndBehavior('overtime');
      assert.equal(EP.dispatchTimer('START'), true);
      if (wakeMockCtx25.current) wakeMockCtx25.current.state = 'interrupted';
      wakeResume25 = 0;
      EP.stopCalendarGuard();
      ctx.document.hidden = false;
      ctx.window.dispatchEvent({ type: 'pageshow' });
      assert.ok(wakeResume25 >= 1);
      assert.equal(must(wakeMockCtx25.current).state, 'running');
      // Synchronous pointerup gesture also warms 'interrupted' AudioContext without waiting for setTimeout
      must(wakeMockCtx25.current).state = 'interrupted';
      wakeResume25 = 0;
      ctx.document.dispatchEvent({ type: 'pointerup', target: ctx.document.body });
      assert.equal(wakeResume25, 1);
      assert.equal(must(wakeMockCtx25.current).state, 'running');
      EP.runtime.timer.reset({ resetPhase: true });
    } finally {
      if (wakeMockCtx25.current) wakeMockCtx25.current.state = 'closed';
      ctx.window.AudioContext = origAudioCtx25;
    }

    // 25e) maybeApplyRemoteSync() defers for open inline Focus/Plan editors & flushes on close (explicit + centralized reset)
    EP.setWorkspaceView('focus');
    assert.equal(EP.openDaylineComposer(), true);
    void EP.maybeApplyRemoteSync({ kind: 'state' });
    assert.equal(EP.hasPendingRemoteSync(), true);
    EP.closeDaylineComposer();
    assert.equal(EP.hasPendingRemoteSync(), false);

    EP.setWorkspaceView('plan');
    assert.equal(EP.openCalendarEventEditor(null, todayKey), true);
    void EP.maybeApplyRemoteSync({ kind: 'state' });
    assert.equal(EP.hasPendingRemoteSync(), true);
    EP.closeCalendarEventEditor();
    assert.equal(EP.hasPendingRemoteSync(), false);

    // 25f) openModal() & openNotesDrawer() roll over stale activeDateKey before rendering; off-view Focus guards mark 'focus' dirty lazily
    EP.runtime.store.setActiveDateKey(yestKey);
    EP.openSettingsModal('prefs');
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
    EP.closeModal('settings-modal');

    EP.runtime.store.setActiveDateKey(yestKey);
    EP.openNotesDrawer('diary');
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
    assert.equal(getMockEl('notes-textarea').dataset['noteKey'], `diary:${todayKey}`);
    EP.closeModal('notes-drawer');

    EP.setWorkspaceView('plan');
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.adjustFloor(1), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.resetTodayFloorPin(), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.toggleNapFree(), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    EP.toggleNapFree();

    // 25g) Overnight rollover guards on Insights filter tabs (range, scope, rhythm, heatSpan) and selectPlanDate()
    EP.setWorkspaceView('insights');
    EP.runtime.ui.setInsightsFilters({ range: '30d' });
    EP.runtime.store.setActiveDateKey(yestKey);
    const rangeBtn90 = makeEl('', 'BUTTON');
    rangeBtn90.dataset['insRange'] = '90d';
    getMockEl('ins-range-tabs').append(rangeBtn90);
    getMockEl('ins-range-tabs').dispatchEvent({ type: 'click', target: rangeBtn90, bubbles: true });
    assert.equal(EP.runtime.ui.insightsUi.range, '90d');
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);

    EP.runtime.ui.setInsightsFilters({ domainScope: 'active' });
    EP.runtime.store.setActiveDateKey(yestKey);
    getMockEl('ins-dom-scope-all').dispatchEvent({ type: 'click', target: getMockEl('ins-dom-scope-all') });
    assert.equal(EP.runtime.ui.insightsUi.domainScope, 'all');
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);

    EP.setWorkspaceView('plan');
    const targetPlanDay = EP.dateKeyOffset(todayKey, 2);
    EP.runtime.store.setActiveDateKey(yestKey);
    assert.equal(EP.selectPlanDate(targetPlanDay, false), true);
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey);
    assert.equal(EP.runtime.ui.planUi.selectedDateKey, targetPlanDay);
    assert.equal(EP.runtime.ui.planUi.cursorDateKey, targetPlanDay);

    // 25h) Pressing Escape out of Plan flushes a pending debounced day headline before switching to Focus
    EP.setWorkspaceView('plan');
    EP.selectPlanDate(todayKey, false);
    const escFoot = getMockEl('plan-sheet-foot');
    const escHlInp = must(escFoot.querySelector('[data-plan-headline-date]'));
    const revBeforeEscHl = EP.runtime.storage.getRev('days');
    escHlInp.value = 'Flushed on Plan Escape';
    escFoot.dispatchEvent({ type: 'input', target: escHlInp, bubbles: true });
    assert.equal(EP.runtime.storage.getRev('days'), revBeforeEscHl);
    ctx.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: escHlInp });
    assert.equal(EP.runtime.store.getMutableState().days[todayKey]?.headline, 'Flushed on Plan Escape');
    assert.equal(EP.runtime.ui.shellUi.activeView, 'focus');

    // 25i) Modal-to-modal replacement preserves original trigger focus restoration when final modal closes
    const triggerBtn = getMockEl('btn-open-settings');
    let triggerFocusCount = 0;
    const origTriggerFocus = triggerBtn.focus;
    triggerBtn.focus = () => { triggerFocusCount += 1; origTriggerFocus.call(triggerBtn); };
    try {
      ctx.document.activeElement = triggerBtn;
      EP.openSettingsModal('prefs');
      EP.openDataModal();
      assert.equal(getMockEl('settings-modal').hidden, true);
      assert.equal(getMockEl('data-modal').hidden, false);
      EP.closeModal('data-modal');
      assert.equal(triggerFocusCount, 1);
    } finally {
      triggerBtn.focus = origTriggerFocus;
      ctx.document.activeElement = null;
    }
  });
}
