import type { GoalStatus, TrackItem } from '../../src/ts/types/index.ts';
import { asGoal, asTrack, at, blkId, domId, evtId, goalId, must } from '../types.ts';
import type { SuiteContext } from '../types.ts';
/**
 * Ekagra Patta — Behavioral Suite: Goal & Track Lifecycle, Phases, Completion Plate & Soft-Terminal Guard
 */
export function registerSuite({ test, assert, withReadOnly, EP, ctx, getMockEl }: SuiteContext): void {
  function seedLifecycleFixture() {
    const s = EP.createDefaultState();
    const todayKey = EP.localDateKey();
    const g0 = asGoal(at(s.goals, 0));
    const g1 = asTrack(at(s.goals, 1)); // track
    const g2 = asGoal(at(s.goals, 2)); // planned goal
    const endAt = must(EP.parseIsoDate(todayKey)).getTime() + 10 * 3600000;
    s.days[todayKey] = EP.sanitizeDay({
      blocks: [
        { id: 'blk_lc_1', kind: 'focus', state: 'inscribed', goalId: g0.id, domainId: at(g0.domains, 0).id, intent: 'Chapter 1', plannedMin: 45, startAt: endAt - 45 * 60000, endAt, actualMin: 45, posture: 'seated', source: 'timer', rating: 5 },
        { id: 'blk_lc_2', kind: 'focus', state: 'inscribed', goalId: g0.id, domainId: at(g0.domains, 0).id, intent: 'Partial warmup', plannedMin: 25, startAt: endAt + 10 * 60000, endAt: endAt + 20 * 60000, actualMin: 10, posture: 'standing', source: 'partial', rating: 4 }
      ]
    });
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(todayKey);
    return { s, todayKey, g0, g1, g2 };
  }

  test('46a. Goal 5-state non-color glyphs & Goal Phases CRUD, chronological sort and horizon markers', () => {
    const { todayKey, g0 } = seedLifecycleFixture();

    const statuses: readonly GoalStatus[] = ['active', 'planned', 'paused', 'completed', 'retired'];
    const glyphs = new Set(statuses.map((st) => EP.getGoalStatusMeta(st).glyph));
    assert.equal(glyphs.size, 5);

    EP.ensureModalMounted('goal-manager-modal');
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: g0.id });
    getMockEl('goal-manager-modal').hidden = false;
    try {
      assert.equal(EP.openGoalPhaseEditor(null), true);
      getMockEl('gm-phase-name').value = 'Foundation';
      getMockEl('gm-phase-start').value = EP.dateKeyOffset(todayKey, -3);
      getMockEl('gm-phase-end').value = EP.dateKeyOffset(todayKey, 5);
      getMockEl('gm-phase-note').value = 'Build core fluency';
      assert.equal(EP.saveGoalPhase(), true);
      assert.equal(g0.phases.length, 1);
      const ph1 = at(g0.phases, 0);
      const curPh = must(EP.getCurrentGoalPhase(g0, todayKey));
      assert.ok(curPh);
      assert.equal(curPh.phase.id, ph1.id);
      assert.equal(curPh.index, 0);

      // Edit phase + endDate < startDate clamps cleanly
      assert.equal(EP.openGoalPhaseEditor(ph1.id), true);
      getMockEl('gm-phase-name').value = 'Core Foundation';
      getMockEl('gm-phase-start').value = todayKey;
      getMockEl('gm-phase-end').value = EP.dateKeyOffset(todayKey, -2);
      assert.equal(EP.saveGoalPhase(), true);
      assert.equal(ph1.name, 'Core Foundation');
      assert.equal(ph1.endDate, todayKey);

      const markers = EP.getGoalPhaseHorizonMarkers(EP.runtime.store.getMutableState(), EP.dateKeyOffset(todayKey, -5), EP.dateKeyOffset(todayKey, 10));
      assert.equal(markers.some((m) => m.kind === 'phase' && m.phaseId === ph1.id), true);

      // Earlier dated phase auto-sorts chronologically ahead of later dated phases
      assert.equal(EP.openGoalPhaseEditor(null), true);
      getMockEl('gm-phase-name').value = 'Pre-Work';
      getMockEl('gm-phase-start').value = EP.dateKeyOffset(todayKey, -10);
      getMockEl('gm-phase-end').value = EP.dateKeyOffset(todayKey, -4);
      getMockEl('gm-phase-note').value = '';
      assert.equal(EP.saveGoalPhase(), true);
      assert.equal(g0.phases.length, 2);
      assert.equal(at(g0.phases, 0).name, 'Pre-Work');
      assert.equal(at(g0.phases, 1).name, 'Core Foundation');
      assert.equal(EP.deleteGoalPhase(at(g0.phases, 0).id), true);

      assert.equal(EP.deleteGoalPhase(ph1.id), true);
      assert.equal(g0.phases.length, 0);
    } finally {
      getMockEl('goal-manager-modal').hidden = true;
    }
  });

  test('46b. Goal 5-state transitions, Completion Plate pattaSnapshot, soft-terminal delete guard & restore confirm', () => {
    const { todayKey, g0, g2 } = seedLifecycleFixture();
    const resumeIso = EP.dateKeyOffset(todayKey, 14);
    getMockEl('goal-manager-modal').hidden = false;
    try {
      EP.runtime.ui.setGoalManagerState({ selectedGoalId: g2.id });
      assert.equal(EP.pauseSelectedGoal(resumeIso, 'Resume after sprint'), true);
      assert.equal(g2.status, 'paused');
      assert.equal(must(g2.pauseState).resumeDate, resumeIso);
      assert.equal(must(g2.pauseState).note, 'Resume after sprint');

      assert.equal(EP.setSelectedGoalPlanned(), true);
      assert.equal(g2.status, 'planned');
      assert.equal(g2.pauseState, null);

      // Pause active goal g0 switches active context safely to another open goal/track and refreshes an open Dayline composer
      assert.equal(EP.openDaylineComposer(600), true);
      assert.ok(getMockEl('dl-composer-context').textContent.includes(g0.name));
      EP.runtime.ui.setGoalManagerState({ selectedGoalId: g0.id });
      assert.equal(EP.pauseSelectedGoal(resumeIso, 'Short breather'), true);
      assert.equal(g0.status, 'paused');
      assert.notEqual(EP.runtime.store.getMutableState().workspace.activeGoalContextId, g0.id);
      const nextCtxGoal = must(EP.runtime.store.getMutableState().goals.find((item) => item.id === EP.runtime.store.getMutableState().workspace.activeGoalContextId));
      assert.ok(getMockEl('dl-composer-context').textContent.includes(nextCtxGoal.name));
      EP.closeDaylineComposer();

      // Complete g0 freezes pattaSnapshot computed directly from days (45+10=55m, 1 full block, 1 active day)
      assert.equal(EP.completeSelectedGoal('Solid cycle complete.'), true);
      assert.equal(g0.status, 'completed');
      const snap0 = must(g0.pattaSnapshot);
      assert.ok(snap0);
      assert.equal('closedAt' in snap0, false);
      assert.ok((g0.closedAt ?? 0) > 0);
      assert.equal(snap0.totalMinutes, 55);
      assert.equal(snap0.totalBlocks, 1);
      assert.equal(snap0.activeDays, 1);
      assert.equal(snap0.reflection, 'Solid cycle complete.');
      assert.equal(getMockEl('gm-completion-plate').hidden, false);

      // Completed Goal locks kind-switch and Phase editing until restored
      assert.equal(getMockEl('gm-edit-kind-track').disabled, true);
      assert.equal(EP.setSelectedGoalKind('track'), false);
      assert.equal(g0.kind, 'goal');
      assert.ok(g0.pattaSnapshot);
      assert.equal(EP.openGoalPhaseEditor(null), false);

      // Soft-terminal deletion protection: referenced completed goal g0 CANNOT be hard-deleted
      assert.equal(getMockEl('btn-gm-delete').disabled, true);
      assert.equal(getMockEl('gm-delete-guard-note').hidden, false);
      assert.equal(EP.deleteSelectedGoal(), false);
      assert.ok(EP.runtime.store.getMutableState().goals.some((item) => item.id === g0.id));

      // Unreferenced retired goal g2 CAN be 2-tap hard-deleted & clears dangling calendar[].goalId links
      EP.runtime.store.getMutableState().calendar[evtId('evt_g2_link')] = {
        id: evtId('evt_g2_link'), title: 'Linked Exam', kind: 'milestone', timeMode: 'allDay',
        startDate: todayKey, endDate: todayKey, startMin: null, endMin: null,
        recurrence: null, goalId: g2.id, source: 'local', externalUid: null, sourceTag: null, updatedAt: Date.now()
      };
      EP.runtime.ui.setGoalManagerState({ selectedGoalId: g2.id });
      assert.equal(EP.archiveSelectedGoal(), true);
      assert.equal(g2.status, 'retired');
      assert.equal(EP.deleteSelectedGoal(), false);
      assert.equal(EP.deleteSelectedGoal(), true);
      assert.equal(EP.runtime.store.getMutableState().goals.some((item) => item.id === g2.id), false);
      assert.equal(must(EP.runtime.store.getMutableState().calendar[evtId('evt_g2_link')]).goalId, null);
      delete EP.runtime.store.getMutableState().calendar[evtId('evt_g2_link')];

      // Completed goal hides Set Active and requires confirmation before clearing frozen pattaSnapshot
      EP.runtime.ui.setGoalManagerState({ selectedGoalId: g0.id });
      EP.renderGoalManager(false);
      assert.equal(getMockEl('btn-gm-activate').hidden, true);
      const origConfirm = ctx.window.confirm;
      ctx.window.confirm = () => false;
      try {
        assert.equal(EP.restoreSelectedGoal(), false);
        assert.equal(g0.status, 'completed');
        assert.ok(g0.pattaSnapshot);
        assert.equal(EP.activateGoal(g0.id, false), false);
        assert.equal(g0.status, 'completed');
      } finally {
        ctx.window.confirm = origConfirm;
      }

      ctx.window.confirm = () => true;
      try {
        assert.equal(EP.restoreSelectedGoal(), true);
      } finally {
        ctx.window.confirm = origConfirm;
      }
      assert.equal(g0.status, 'paused');
      assert.equal(g0.pattaSnapshot, null);
    } finally {
      getMockEl('goal-manager-modal').hidden = true;
    }
  });

  test('46c. Goal Manager read-only parity, createGoal dirty-plan invalidation & Track phase suppression', () => {
    const { todayKey, g0, g1 } = seedLifecycleFixture();
    const resumeIso = EP.dateKeyOffset(todayKey, 14);
    EP.ensureModalMounted('goal-manager-modal');
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: g0.id });
    getMockEl('goal-manager-modal').hidden = false;

    try {
      withReadOnly(() => {
        EP.runtime.ui.setGoalManagerState({ pauseOpen: true });
        EP.runtime.ui.setGoalManagerState({ completeOpen: true });
        EP.runtime.ui.setGoalManagerState({ phaseFormOpen: true });
        EP.renderGoalManager(false);
        assert.equal(getMockEl('gm-edit-start-date').disabled, true);
        assert.equal(getMockEl('btn-gm-pause').disabled, true);
        assert.equal(getMockEl('btn-gm-plan').disabled, true);
        assert.equal(getMockEl('btn-gm-complete').disabled, true);
        assert.equal(getMockEl('btn-gm-phase-add').disabled, true);
        assert.equal(getMockEl('btn-gm-phase-save').disabled, true);
        assert.equal(getMockEl('gm-complete-reflection').readOnly, true);
        assert.equal(EP.pauseSelectedGoal(resumeIso, 'nope'), false);
        assert.equal(EP.completeSelectedGoal('nope'), false);
        assert.equal(EP.saveGoalPhase(), false);
      });
    } finally {
      getMockEl('goal-manager-modal').hidden = true;
    }

    EP.runtime.ui.clearAllDirtyViews();
    EP.runtime.ui.setGoalManagerState({ creating: true });
    EP.runtime.ui.setGoalManagerState({ newKind: 'goal' });
    getMockEl('gm-new-name').value = 'New Horizon Goal';
    getMockEl('gm-new-date').value = EP.dateKeyOffset(todayKey, 30);
    getMockEl('gm-new-domain').value = 'Core';
    getMockEl('gm-new-tentative').value = '';
    assert.equal(EP.createGoalFromModal(), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.ui.setGoalManagerState({ completeOpen: true });
    EP.runtime.ui.setGoalManagerState({ phaseFormOpen: true });
    assert.equal(EP.setSelectedGoalKind('track'), true);
    assert.equal(EP.runtime.ui.gm.completeOpen, false);
    assert.equal(EP.runtime.ui.gm.phaseFormOpen, false);

    assert.equal(g1.kind, 'track');
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: g1.id });
    getMockEl('goal-manager-modal').hidden = false;
    EP.renderGoalManager(true);
    assert.equal(getMockEl('gm-phases-section').hidden, true);
    getMockEl('goal-manager-modal').hidden = true;

    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('51a. Pass B2 Companion Tracks (max 2, context-safe eviction), Hairline Accent picker & Drift exemption', () => {
    const s = EP.createDefaultState();
    const todayKey = EP.localDateKey();
    const g0 = at(s.goals, 0); // North Star Goal
    const t1 = at(s.goals, 1); // Daily Reading (track)
    const t2: TrackItem = {
      id: goalId('track_fitness'), kind: 'track', name: 'Mobility Practice', accentToken: 'plum', sortOrder: 3, createdAt: 0,
      startDate: null, targetDate: null, tentative: 'Ongoing', status: 'planned',
      pauseState: null, closedAt: null, updatedAt: 0, phases: [], cycles: [], pattaSnapshot: null,
      domains: [{ id: domId('dom_mob_1'), name: 'Stretch', defaultPosture: 'standing', archived: false }]
    };
    const t3: TrackItem = {
      id: goalId('track_music'), kind: 'track', name: 'Instrument', accentToken: 'clay', sortOrder: 4, createdAt: 0,
      startDate: null, targetDate: null, tentative: 'Ongoing', status: 'planned',
      pauseState: null, closedAt: null, updatedAt: 0, phases: [], cycles: [], pattaSnapshot: null,
      domains: [{ id: domId('dom_mus_1'), name: 'Scales', defaultPosture: 'seated', archived: false }]
    };
    s.goals.push(t2, t3);
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(todayKey);

    // Promote t1 & t2 as Companion Tracks alongside North Star g0
    assert.equal(EP.toggleCompanionTrack(t1.id), true);
    assert.equal(EP.toggleCompanionTrack(t2.id), true);
    assert.equal(EP.getActiveCompanionTracks(EP.runtime.store.getMutableState()).length, 2);
    assert.equal(g0.status, 'active');

    // Adding a 3rd Companion Track pauses oldest non-context companion (keeps max 2)
    assert.equal(EP.toggleCompanionTrack(t3.id), true);
    const activeComps = EP.getActiveCompanionTracks(EP.runtime.store.getMutableState());
    assert.equal(activeComps.length, 2);
    assert.equal(activeComps.some((t) => t.id === t3.id), true);
    assert.equal(t1.status, 'paused');

    // Context-safe eviction: when focused on t2, promoting t1 evicts t3 rather than t2
    assert.equal(EP.activateGoal(t2.id, false), true);
    assert.equal(EP.runtime.store.getMutableState().workspace.activeGoalContextId, t2.id);
    assert.equal(EP.toggleCompanionTrack(t1.id), true);
    assert.equal(t2.status, 'active');
    assert.equal(EP.runtime.store.getMutableState().workspace.activeGoalContextId, t2.id);
    assert.equal(t3.status, 'paused');

    // Hairline accent change persists on selected Goal/Track & propagates to Focus Stage dots
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: t1.id });
    assert.equal(EP.setSelectedGoalAccent('amber'), true);
    assert.equal(t1.accentToken, 'amber');
    assert.equal(EP.setSelectedGoalAccent('amber'), false); // no-op when unchanged
    assert.equal(EP.activateGoal(t1.id, false), true);
    assert.equal(getMockEl('stage-phase-dot').getAttribute('data-accent'), 'amber');
    assert.equal(getMockEl('phase-dot').getAttribute('data-accent'), 'amber');

    // Logging time against an active Companion Track does NOT trigger Strategy Drift warning
    const endAt = must(EP.parseIsoDate(todayKey)).getTime() + 11 * 3600000;
    EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({
      blocks: [{
        id: 'blk_comp_1', kind: 'focus', state: 'inscribed',
        goalId: t1.id, domainId: at(t1.domains, 0).id, intent: 'Book chapter',
        plannedMin: 30, startAt: endAt - 30 * 60000, endAt, actualMin: 30, posture: 'standing', source: 'timer', rating: 5
      }]
    });
    EP.activateGoal(g0.id, false);
    const activeIds = EP.getActiveFocusGoalIds(EP.runtime.store.getMutableState());
    assert.equal(activeIds.has(g0.id), true);
    assert.equal(activeIds.has(t1.id), true);
    const ins = EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 30);
    assert.notEqual(ins.synthesis.tone, 'terra');
    assert.ok(!ins.synthesis.text.includes('parked targets'));
    // Goal Allocation card also exempts active Companion Tracks from terracotta Strategy Drift callout
    EP.setWorkspaceView('insights');
    EP.renderInsightsView();
    assert.equal(getMockEl('ins-goal-callout').className, 'ins-callout is-sage');
    assert.ok(getMockEl('ins-goal-callout').textContent.includes('100%'));
    EP.setWorkspaceView('focus');

    // Removing a Companion Track pauses it without affecting Primary Goal
    assert.equal(EP.toggleCompanionTrack(t1.id), true);
    assert.equal(t1.status, 'paused');
    assert.equal(g0.status, 'active');

    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('51b. Pass B2 Track Cycles CRUD/Closure, Warm Pause Handoffs & Completed Archive Gallery', () => {
    const { todayKey, g0, g1 } = seedLifecycleFixture();
    // Add focus block on Track g1 so cycle stats & last touched domain are non-empty
    const endAt = must(EP.parseIsoDate(todayKey)).getTime() + 14 * 3600000;
    must(EP.runtime.store.getMutableState().days[todayKey]).blocks.push({
      id: blkId('blk_cy_1'), kind: 'focus', state: 'inscribed',
      goalId: g1.id, domainId: at(g1.domains, 1).id, intent: 'Take notes', bucket: null, plannedStartMin: null,
      plannedMin: 30, startAt: endAt - 30 * 60000, endAt, actualMin: 30, posture: 'seated', source: 'timer', rating: 4, ref: null
    });

    EP.ensureModalMounted('goal-manager-modal');
    getMockEl('goal-manager-modal').hidden = false;
    try {
      EP.runtime.ui.setGoalManagerState({ selectedGoalId: g1.id });
      assert.equal(EP.openTrackCycleEditor(null), true);
      getMockEl('gm-cycle-name').value = 'Q1 2027 Cadence';
      getMockEl('gm-cycle-start').value = EP.dateKeyOffset(todayKey, -3);
      getMockEl('gm-cycle-end').value = EP.dateKeyOffset(todayKey, 30);
      getMockEl('gm-cycle-target-days').value = '4';
      getMockEl('gm-cycle-target-blocks').value = '12';
      EP.runtime.ui.clearAllDirtyViews();
      assert.equal(EP.saveTrackCycle(), true);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
      assert.equal(g1.cycles.length, 1);
      const cy = at(g1.cycles, 0);
      assert.equal(EP.getActiveTrackCycle(g1)?.id, cy.id);
      const cyStats = EP.computeCycleStats(EP.runtime.store.getMutableState(), g1, cy, todayKey);
      assert.equal(cyStats.totalMinutes, 30);
      assert.equal(cyStats.totalBlocks, 1);
      assert.equal(cyStats.weekDays, 1);

      // Edit active cycle
      assert.equal(EP.openTrackCycleEditor(cy.id), true);
      getMockEl('gm-cycle-target-days').value = '5';
      assert.equal(EP.saveTrackCycle(), true);
      assert.equal(cy.weeklyTargetDays, 5);

      // Close cycle freezes snapshot while keeping Track intact & populates Completed Archive gallery
      assert.equal(EP.openCloseTrackCyclePanel(cy.id), true);
      assert.equal(EP.closeTrackCycle(cy.id, 'Steady reading rhythm.'), true);
      assert.equal(cy.status, 'closed');
      const cySnap = must(cy.pattaSnapshot);
      assert.ok(cySnap);
      assert.equal('closedAt' in cySnap, false);
      assert.ok((cy.closedAt ?? 0) > 0);
      assert.equal(cySnap.totalMinutes, 30);
      assert.equal(cySnap.reflection, 'Steady reading rhythm.');
      assert.equal(EP.openTrackCycleEditor(cy.id), false); // closed snapshot locked

      // Complete Goal g0 so gallery has both a Completed Goal plate & a Closed Track Cycle plate
      EP.runtime.ui.setGoalManagerState({ selectedGoalId: g0.id });
      assert.equal(EP.completeSelectedGoal('Goal wrapped cleanly.'), true);
      const plates = EP.getCompletedArchivePlates(EP.runtime.store.getMutableState());
      assert.equal(plates.length, 2);
      assert.equal(EP.setGoalManagerView('archive'), true);
      assert.equal(getMockEl('gm-rail-bar').hidden, true);
      assert.equal(getMockEl('gm-archive-body').hidden, false);
      assert.equal(getMockEl('gm-manage-body').hidden, true);
      assert.equal(getMockEl('gm-archive-count').textContent, '2 plates');
      assert.equal(EP.setGoalManagerView('manage'), true);
      assert.equal(getMockEl('gm-rail-bar').hidden, false);

      // Switching Track -> Goal confirms before wiping Track cycles (decline preserves cycles)
      EP.runtime.ui.setGoalManagerState({ selectedGoalId: g1.id });
      const origKindConfirm = ctx.window.confirm;
      ctx.window.confirm = () => false;
      try {
        assert.equal(EP.setSelectedGoalKind('goal'), false);
        assert.equal(g1.kind, 'track');
        assert.equal(g1.cycles.length, 1);
      } finally {
        ctx.window.confirm = origKindConfirm;
      }

      // Delete closed cycle cleanly
      EP.runtime.ui.setGoalManagerState({ selectedGoalId: g1.id });
      assert.equal(EP.deleteTrackCycle(cy.id), true);
      assert.equal(g1.cycles.length, 0);

      // Warm Pause breadcrumb -> Calendar cue -> Open Last Domain Note -> Resume Focus
      const resumeDay = EP.dateKeyOffset(todayKey, 1);
      assert.equal(EP.pauseSelectedGoal(resumeDay, 'Paused at page 120'), true);
      const cues = EP.getWarmPauseCuesForDate(EP.runtime.store.getMutableState(), resumeDay, todayKey);
      assert.equal(cues.length, 1);
      assert.equal(at(cues, 0).note, 'Paused at page 120');
      assert.equal(EP.findLastTouchedDomainForGoal(EP.runtime.store.getMutableState(), g1)?.id, at(g1.domains, 1).id);
      EP.openPlanForDate(resumeDay, 'day');
      assert.equal(EP.openGoalLastDomainNote(g1.id), true);
      assert.equal(EP.runtime.ui.notesUi.tab, 'domain');
      assert.equal(EP.runtime.ui.notesUi.pinnedDomainId, at(g1.domains, 1).id);
      EP.closeModal('notes-drawer');
      assert.equal(EP.resumeGoalFromPlan(g1.id), true);
      assert.equal(g1.status, 'active');
      assert.equal(EP.runtime.ui.shellUi.activeView, 'focus');
    } finally {
      getMockEl('goal-manager-modal').hidden = true;
      getMockEl('notes-drawer').hidden = true;
    }

    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('46f. Pass 3 (va172): Goal Manager lazy <template> dispose -> re-wire -> re-mount fires tab/create handlers exactly once', () => {
    EP.wireEvents();
    EP.openGoalManager();
    assert.equal(EP.isModalMounted('goal-manager-modal'), true);
    assert.ok(ctx.document.getElementById('tpl-modal-goal-manager') !== null);
    assert.equal(getMockEl('btn-gm-new')._listeners?.get('click')?.length, 1);

    EP.runtime.dispose();
    assert.equal(EP.isModalMounted('goal-manager-modal'), false);
    assert.equal(ctx.document.getElementById('btn-gm-new'), null);
    assert.ok(ctx.document.getElementById('tpl-modal-goal-manager') !== null);
    assert.equal(getMockEl('btn-gm-new')._listeners?.get('click')?.length ?? 0, 0);

    EP.wireAppHooks();
    EP.wireEvents();
    EP.openGoalManager();
    assert.equal(EP.isModalMounted('goal-manager-modal'), true);
    assert.equal(getMockEl('btn-gm-new')._listeners?.get('click')?.length, 1);
    assert.equal(EP.runtime.ui.gm.creating, false);
    getMockEl('btn-gm-new').click();
    assert.equal(EP.runtime.ui.gm.creating, true, 'Re-wired #btn-gm-new must enter create mode cleanly');
    getMockEl('btn-gm-create-cancel').click();
    assert.equal(EP.runtime.ui.gm.creating, false, 'Re-wired #btn-gm-create-cancel must exit create mode cleanly');
    EP.closeModal('goal-manager-modal');
  });
}
