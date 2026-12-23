/**
 * Ekagra Patta — Behavioral Suite: Goal & Track Lifecycle, Phases, Completion Plate & Soft-Terminal Guard
 */
export function registerSuite({ test, assert, EP, ctx, getMockEl }) {
  function seedLifecycleFixture() {
    const s = EP.createDefaultState();
    const todayKey = EP.localDateKey();
    const g0 = s.goals[0];
    const g1 = s.goals[1]; // track
    const g2 = s.goals[2]; // planned goal
    const endAt = EP.parseIsoDate(todayKey).getTime() + 10 * 3600000;
    s.days[todayKey] = EP.sanitizeDay({
      blocks: [
        { id: 'blk_lc_1', kind: 'focus', state: 'inscribed', goalId: g0.id, domainId: g0.domains[0].id, intent: 'Chapter 1', plannedMin: 45, startAt: endAt - 45 * 60000, endAt, actualMin: 45, posture: 'seated', source: 'timer', rating: 5 },
        { id: 'blk_lc_2', kind: 'focus', state: 'inscribed', goalId: g0.id, domainId: g0.domains[0].id, intent: 'Partial warmup', plannedMin: 25, startAt: endAt + 10 * 60000, endAt: endAt + 20 * 60000, actualMin: 10, posture: 'standing', source: 'partial', rating: 4 }
      ]
    });
    EP.setState(s);
    EP.setActiveDateKey(todayKey);
    return { s, todayKey, g0, g1, g2 };
  }

  test('46a. Goal 5-state non-color glyphs & Goal Phases CRUD, chronological sort and horizon markers', () => {
    const { todayKey, g0 } = seedLifecycleFixture();

    const glyphs = new Set(['active', 'planned', 'paused', 'completed', 'retired'].map((st) => EP.getGoalStatusMeta(st).glyph));
    assert.equal(glyphs.size, 5);

    EP.gm.selectedGoalId = g0.id;
    getMockEl('goal-manager-modal').hidden = false;
    try {
      assert.equal(EP.openGoalPhaseEditor(null), true);
      getMockEl('gm-phase-name').value = 'Foundation';
      getMockEl('gm-phase-start').value = EP.dateKeyOffset(todayKey, -3);
      getMockEl('gm-phase-end').value = EP.dateKeyOffset(todayKey, 5);
      getMockEl('gm-phase-note').value = 'Build core fluency';
      assert.equal(EP.saveGoalPhase(), true);
      assert.equal(g0.phases.length, 1);
      const ph1 = g0.phases[0];
      const curPh = EP.getCurrentGoalPhase(g0, todayKey);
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

      const markers = EP.getGoalPhaseHorizonMarkers(EP.getState(), EP.dateKeyOffset(todayKey, -5), EP.dateKeyOffset(todayKey, 10));
      assert.equal(markers.some((m) => m.kind === 'phase' && m.phaseId === ph1.id), true);

      // Earlier dated phase auto-sorts chronologically ahead of later dated phases
      assert.equal(EP.openGoalPhaseEditor(null), true);
      getMockEl('gm-phase-name').value = 'Pre-Work';
      getMockEl('gm-phase-start').value = EP.dateKeyOffset(todayKey, -10);
      getMockEl('gm-phase-end').value = EP.dateKeyOffset(todayKey, -4);
      getMockEl('gm-phase-note').value = '';
      assert.equal(EP.saveGoalPhase(), true);
      assert.equal(g0.phases.length, 2);
      assert.equal(g0.phases[0].name, 'Pre-Work');
      assert.equal(g0.phases[1].name, 'Core Foundation');
      assert.equal(EP.deleteGoalPhase(g0.phases[0].id), true);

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
      EP.gm.selectedGoalId = g2.id;
      assert.equal(EP.pauseSelectedGoal(resumeIso, 'Resume after sprint'), true);
      assert.equal(g2.status, 'paused');
      assert.equal(g2.pauseState.resumeDate, resumeIso);
      assert.equal(g2.pauseState.note, 'Resume after sprint');

      assert.equal(EP.setSelectedGoalPlanned(), true);
      assert.equal(g2.status, 'planned');
      assert.equal(g2.pauseState, null);

      // Pause active goal g0 switches active context safely to another open goal/track
      EP.gm.selectedGoalId = g0.id;
      assert.equal(EP.pauseSelectedGoal(resumeIso, 'Short breather'), true);
      assert.equal(g0.status, 'paused');
      assert.notEqual(EP.getState().activeGoalContextId, g0.id);

      // Complete g0 freezes pattaSnapshot computed directly from days (45+10=55m, 1 full block, 1 active day)
      assert.equal(EP.completeSelectedGoal('Solid cycle complete.'), true);
      assert.equal(g0.status, 'completed');
      assert.ok(g0.pattaSnapshot);
      assert.equal(g0.pattaSnapshot.totalMinutes, 55);
      assert.equal(g0.pattaSnapshot.totalBlocks, 1);
      assert.equal(g0.pattaSnapshot.activeDays, 1);
      assert.equal(g0.pattaSnapshot.reflection, 'Solid cycle complete.');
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
      assert.ok(EP.getState().goals.some((item) => item.id === g0.id));

      // Unreferenced retired goal g2 CAN be 2-tap hard-deleted & clears dangling calendar[].goalId links
      EP.getState().calendar.evt_g2_link = {
        id: 'evt_g2_link', title: 'Linked Exam', kind: 'milestone', allDay: true,
        startDate: todayKey, endDate: todayKey, startMin: null, endMin: null,
        recurrence: null, goalId: g2.id, source: 'local', externalUid: null, sourceTag: null, updatedAt: Date.now()
      };
      EP.gm.selectedGoalId = g2.id;
      assert.equal(EP.archiveSelectedGoal(), true);
      assert.equal(g2.status, 'retired');
      assert.equal(EP.deleteSelectedGoal(), false);
      assert.equal(EP.deleteSelectedGoal(), true);
      assert.equal(EP.getState().goals.some((item) => item.id === g2.id), false);
      assert.equal(EP.getState().calendar.evt_g2_link.goalId, null);
      delete EP.getState().calendar.evt_g2_link;

      // Completed goal hides Set Active and requires confirmation before clearing frozen pattaSnapshot
      EP.gm.selectedGoalId = g0.id;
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
    EP.gm.selectedGoalId = g0.id;
    getMockEl('goal-manager-modal').hidden = false;

    const origGetMode = EP.storage.getMode;
    EP.storage.getMode = () => 'readonly';
    try {
      EP.gm.pauseOpen = true;
      EP.gm.completeOpen = true;
      EP.gm.phaseFormOpen = true;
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
    } finally {
      EP.storage.getMode = origGetMode;
      getMockEl('goal-manager-modal').hidden = true;
    }

    EP.shellUi.dirtyViews.clear();
    EP.gm.creating = true;
    EP.gm.newKind = 'goal';
    getMockEl('gm-new-name').value = 'New Horizon Goal';
    getMockEl('gm-new-date').value = EP.dateKeyOffset(todayKey, 30);
    getMockEl('gm-new-domain').value = 'Core';
    getMockEl('gm-new-tentative').value = '';
    assert.equal(EP.createGoalFromModal(), true);
    assert.equal(EP.shellUi.dirtyViews.has('plan'), true);
    EP.gm.completeOpen = true;
    EP.gm.phaseFormOpen = true;
    assert.equal(EP.setSelectedGoalKind('track'), true);
    assert.equal(EP.gm.completeOpen, false);
    assert.equal(EP.gm.phaseFormOpen, false);

    assert.equal(g1.kind, 'track');
    EP.gm.selectedGoalId = g1.id;
    getMockEl('goal-manager-modal').hidden = false;
    EP.renderGoalManager(true);
    assert.equal(getMockEl('gm-phases-section').hidden, true);
    getMockEl('goal-manager-modal').hidden = true;

    EP.setState(EP.createDefaultState());
    EP.renderAll();
  });
}
