import type { AnchoredFocusBlock, DomainRecord } from '../../src/ts/types/index.ts';
import { asAnchored, asInscribed, asRaw, at, blkId, domId, evtId, iso, must } from '../types.ts';
import type { SuiteContext } from '../types.ts';
/**
 * Ekagra Patta — Behavioral Suite: Interactive Dayline (Focus View)
 */
export function registerSuite({ test, assert, withReadOnly, patchTimer, EP, lsStore, getMockEl }: SuiteContext): void {
  function resetDaylineFixture() {
    const s = EP.createDefaultState();
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.ui.setFocusUiState({ daylineMode: 'stream' });
    EP.runtime.ui.setFocusUiState({ daylineSelectedId: null });
    EP.runtime.ui.setFocusUiState({ daylineComposerOpen: false });
    return { s, todayKey };
  }

  test('45a. Dayline clock helpers, cross-midnight spillover, window auto-expansion & SVG densities', () => {
    assert.equal(EP.formatMinAsClock(0), '00:00');
    assert.equal(EP.formatMinAsClock(545), '09:05');
    assert.equal(EP.formatMinAsClock(1440), '24:00');
    assert.equal(EP.parseClockToMin('09:05'), 545);
    assert.equal(EP.parseClockToMin('23:59'), 1439);
    assert.equal(EP.parseClockToMin('24:00'), null);
    assert.equal(EP.parseClockToMin('bad'), null);

    // DST-safe wall-clock conversion clamps prior/next days cleanly
    const midNoon = must(EP.parseIsoDate('2026-12-22')).getTime() + 12 * 3600000 + 30 * 60000;
    assert.equal(Math.round(must(EP.timestampToLocalDayMin(midNoon, iso('2026-12-22')))), 750);
    assert.equal(EP.timestampToLocalDayMin(midNoon, iso('2026-12-23')), 0);
    assert.equal(EP.timestampToLocalDayMin(midNoon, iso('2026-12-21')), 1440);

    const { s, todayKey } = resetDaylineFixture();
    const prevKey = EP.dateKeyOffset(todayKey, -1);
    const todayStartMs = must(EP.parseIsoDate(todayKey)).getTime();
    s.config.dayWindow = { dayStartMin: 360, dayEndMin: 1380 };
    s.days[prevKey] = EP.sanitizeDay({
      blocks: [{
        id: 'blk_prev_night', kind: 'focus', state: 'inscribed',
        goalId: at(s.goals, 0).id, domainId: at(at(s.goals, 0).domains, 0).id,
        intent: 'Late wrap-up', plannedMin: 30,
        startAt: todayStartMs - 15 * 60000, endAt: todayStartMs + 15 * 60000,
        actualMin: 30, source: 'timer'
      }]
    });

    const spill = must(EP.getCrossMidnightSpillover(EP.runtime.store.getMutableState(), todayKey));
    assert.ok(spill);
    assert.equal(spill.prevDateKey, prevKey);
    assert.equal(spill.startMin, 0);
    assert.equal(spill.endMin, 15);
    const win = EP.computeEffectiveDayWindow(EP.runtime.store.getMutableState(), todayKey, EP.getDayProjection(EP.runtime.store.getMutableState(), todayKey), null, spill);
    assert.equal(win.startMin, 0);
    assert.equal(win.endMin, 1380);

    // Idle "Now" outside default 06:00-23:00 expands today's window outward
    const earlyWin = EP.computeEffectiveDayWindow(EP.runtime.store.getMutableState(), todayKey, EP.getDayProjection(EP.runtime.store.getMutableState(), todayKey), null, null, 150);
    assert.equal(earlyWin.startMin, 120);
    const lateWin = EP.computeEffectiveDayWindow(EP.runtime.store.getMutableState(), todayKey, EP.getDayProjection(EP.runtime.store.getMutableState(), todayKey), null, null, 1410);
    assert.equal(lateWin.endMin, 1440);

    for (const density of ['ribbon', 'studio', 'inspector'] as const) {
      assert.ok(EP.renderDaylineSvg({ stateRef: EP.runtime.store.getMutableState(), dateKey: todayKey, density }));
    }
    // renderDaylineSvg() uses opts.stateRef.config (not global state.config) for Open Focus Pockets
    const altState = EP.createDefaultState();
    altState.config.focusMin = 45;
    altState.config.restMin = 10;
    const altTomorrow = EP.dateKeyOffset(todayKey, 2);
    const altSvg = EP.renderDaylineSvg({ stateRef: altState, dateKey: altTomorrow, density: 'ribbon' });
    const altPocketLbl = altSvg.querySelector('.dl-pocket-lbl');
    assert.ok(altPocketLbl && String(altPocketLbl.textContent || '').includes('45m'));
    resetDaylineFixture();
  });

  test('45b. Dayline sketch CRUD: create, move, nudge, resize & deterministic shift-forward', () => {
    const { todayKey } = resetDaylineFixture();
    EP.openDaylineComposer(540);
    getMockEl('dl-start-time').value = '09:03';
    getMockEl('dl-duration-min').value = '30';
    getMockEl('dl-intent-input').value = 'Core algebra';
    assert.equal(EP.saveDaylineSketch(), true);
    const created = asAnchored(must(EP.runtime.store.getMutableState().days[todayKey]).blocks.find((b) => b.state === 'anchored'));
    assert.ok(created);
    assert.equal(created.plannedStartMin, 545);
    assert.equal(created.plannedMin, 30);
    assert.equal(created.intent, 'Core algebra');

    assert.equal(EP.movePlannedBlock(created.id, 602), true);
    assert.equal(created.plannedStartMin, 600);
    assert.equal(EP.nudgePlannedBlock(created.id, -15), true);
    assert.equal(created.plannedStartMin, 585);
    assert.equal(EP.resizePlannedBlock(created.id, 92), true);
    assert.equal(created.plannedMin, 90);

    // Explicitly move to 00:00 so shiftPassedSketchForward always advances cleanly
    assert.equal(EP.movePlannedBlock(created.id, 0), true);
    assert.equal(EP.shiftPassedSketchForward(created.id), true);
    assert.ok(created.plannedStartMin > 0);
    resetDaylineFixture();
  });

  test('45c. Dayline Focus staging, >60m reload recovery, cross-Goal promotion & Goal-isolation guard', () => {
    const { todayKey } = resetDaylineFixture();
    EP.openDaylineComposer(540);
    getMockEl('dl-start-time').value = '09:00';
    getMockEl('dl-duration-min').value = '90';
    getMockEl('dl-intent-input').value = 'Core algebra';
    assert.equal(EP.saveDaylineSketch(), true);
    const created = asAnchored(must(EP.runtime.store.getMutableState().days[todayKey]).blocks.find((b) => b.state === 'anchored'));

    // Load into Focus -> setDurations clears overrideFocusMin -> switching Domain detaches activeBlockId
    assert.equal(EP.loadPlannedBlockIntoFocus(created.id), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, created.id);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 90);
    assert.equal(EP.runtime.store.getMutableState().local.intentText, 'Core algebra');
    assert.equal(EP.setDurations(25, 5), true);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, null);

    // Re-load and switch Domain while idle -> clears stale staged activeBlockId
    assert.equal(EP.loadPlannedBlockIntoFocus(created.id), true);
    const secondDom = at(at(EP.runtime.store.getMutableState().goals, 0).domains, 1);
    if (secondDom) {
      assert.equal(EP.selectDomain(secondDom.id), true);
      assert.equal(EP.runtime.timer.getState().activeBlockId, null);
      assert.equal(EP.runtime.timer.getState().overrideFocusMin, null);
    }

    // Resizing, editing intent, nudging, or deleting a staged planned block keeps Focus synced without mutating default focusMin
    assert.equal(EP.loadPlannedBlockIntoFocus(created.id), true);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 90);
    assert.equal(EP.stepFocus(-1), true);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 85);
    assert.equal(EP.runtime.store.getMutableState().config.focusMin, 25); // default focusMin untouched!
    assert.equal(EP.resizePlannedBlock(created.id, 60), true);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 60);
    assert.equal(EP.runtime.timer.getState().targetSec, 3600);
    assert.equal(EP.openDaylineComposer(null, created.id), true);
    getMockEl('dl-start-time').value = '09:00';
    getMockEl('dl-duration-min').value = '90';
    getMockEl('dl-intent-input').value = 'Core algebra revised';
    assert.equal(EP.saveDaylineSketch(), true);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 90);
    assert.equal(EP.runtime.store.getMutableState().local.intentText, 'Core algebra revised');
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.setDurations(30, 5), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    assert.equal(EP.setDurations(25, 5), true);
    const tempStage: AnchoredFocusBlock = {
      id: blkId('blk_temp_stage_del'), kind: 'focus', state: 'anchored',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Temp 75m', posture: 'seated', bucket: null, plannedStartMin: 780, plannedMin: 75,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    };
    must(EP.runtime.store.getMutableState().days[todayKey]).blocks.push(tempStage);
    assert.equal(EP.loadPlannedBlockIntoFocus(tempStage.id), true);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 75);
    assert.equal(EP.removePlannedBlock(tempStage.id), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, null);
    assert.equal(EP.runtime.timer.getState().targetSec, EP.runtime.store.getMutableState().config.focusMin * 60);

    // Reload recovery preserves >60m staged overrideFocusMin (90m) without clamping to 60m
    assert.equal(EP.loadPlannedBlockIntoFocus(created.id), true);
    assert.equal(EP.dispatchTimer('START'), true);
    assert.equal(EP.isBlockLiveActive(created.id), true);
    assert.equal(EP.loadPlannedBlockIntoFocus(created.id), false);
    assert.ok(getMockEl('toast').textContent.includes('Finish or reset'));
    assert.equal(getMockEl('toast').textContent.includes('Pause or finish'), false);
    assert.equal(EP.movePlannedBlock(created.id, 720), false);
    assert.equal(EP.resizePlannedBlock(created.id, 60), false);
    assert.equal(EP.removePlannedBlock(created.id), false);
    const liveRaw = must(lsStore.get('ekagrapatta.v6.live'));
    assert.ok(liveRaw);
    assert.equal(EP.runtime.timer.reset({ resetPhase: true }), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    lsStore.set('ekagrapatta.v6.live', liveRaw);
    assert.equal(EP.restoreLiveTimer(), true);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 90);
    assert.equal(EP.runtime.timer.getState().activeBlockId, created.id);
    assert.equal(EP.runtime.timer.reset({ resetPhase: true }), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);

    // Loading a sketch belonging to a paused Goal & archived Domain promotes the Goal and falls back to an active Domain
    const pausedGoal = at(EP.runtime.store.getMutableState().goals, 2);
    const archivedDom: DomainRecord = { id: domId('dom_arc_test'), name: 'Old Dom', defaultPosture: 'seated', archived: true };
    pausedGoal.status = 'paused';
    pausedGoal.domains.push(archivedDom);
    const crossBlk: AnchoredFocusBlock = {
      id: blkId('blk_cross_paused'), kind: 'focus', state: 'anchored',
      goalId: pausedGoal.id, domainId: archivedDom.id, intent: 'Paused sketch',
      posture: 'seated', bucket: null, plannedStartMin: 660, plannedMin: 30,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    };
    must(EP.runtime.store.getMutableState().days[todayKey]).blocks.push(crossBlk);
    assert.equal(EP.loadPlannedBlockIntoFocus(crossBlk.id), true);
    assert.equal(pausedGoal.status, 'active');
    assert.equal(EP.runtime.store.getMutableState().workspace.activeGoalContextId, pausedGoal.id);
    assert.notEqual(EP.runtime.store.getMutableState().workspace.activeDomainId, archivedDom.id);
    assert.equal(EP.runtime.timer.reset({ resetPhase: true }), true);
    assert.equal(EP.removePlannedBlock(crossBlk.id), true);
    assert.equal(EP.activateGoal(at(EP.runtime.store.getMutableState().goals, 0).id, false), true);

    // Loading a sketch whose parent Goal is terminal (retired) falls back cleanly to active Goal and inscribes in place without duplicating
    pausedGoal.status = 'retired';
    const termBlk: AnchoredFocusBlock = {
      id: blkId('blk_term_goal'), kind: 'focus', state: 'anchored',
      goalId: pausedGoal.id, domainId: at(pausedGoal.domains, 0).id, intent: 'Old retired sketch',
      posture: 'seated', bucket: null, plannedStartMin: 690, plannedMin: 25,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    };
    must(EP.runtime.store.getMutableState().days[todayKey]).blocks.push(termBlk);
    const countBeforeTermLog = must(EP.runtime.store.getMutableState().days[todayKey]).blocks.length;
    assert.equal(EP.loadPlannedBlockIntoFocus(termBlk.id), true);
    assert.equal(EP.runtime.store.getMutableState().workspace.activeGoalContextId, at(EP.runtime.store.getMutableState().goals, 0).id);
    assert.equal(pausedGoal.status, 'retired');
    assert.equal(EP.logFocusBlock(todayKey, 25, false, { ts: Date.now(), blockId: termBlk.id }), 25);
    assert.equal(must(EP.runtime.store.getMutableState().days[todayKey]).blocks.length, countBeforeTermLog);
    const inscribedTermBlk = asInscribed(must(EP.runtime.store.getMutableState().days[todayKey]).blocks.find((b) => b.id === termBlk.id));
    assert.ok(inscribedTermBlk);
    assert.equal(inscribedTermBlk.state, 'inscribed');
    assert.equal(inscribedTermBlk.goalId, at(EP.runtime.store.getMutableState().goals, 0).id);
    assert.equal(EP.runtime.timer.reset({ resetPhase: true }), true);

    // Mid-session Goal switch detaches activeBlockId from another open Goal and never overwrites that Goal's planned sketch
    const otherGoal = at(EP.runtime.store.getMutableState().goals, 1);
    otherGoal.status = 'active';
    const g0Sketch: AnchoredFocusBlock = {
      id: blkId('blk_g0_guard'), kind: 'focus', state: 'anchored',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Goal 0 planned', posture: 'seated', bucket: null, plannedStartMin: 720, plannedMin: 30,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    };
    must(EP.runtime.store.getMutableState().days[todayKey]).blocks.push(g0Sketch);
    assert.equal(EP.loadPlannedBlockIntoFocus(g0Sketch.id), true);
    assert.equal(EP.dispatchTimer('START'), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, g0Sketch.id);
    assert.equal(EP.activateGoal(otherGoal.id, false), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    assert.equal(EP.isBlockLiveActive(g0Sketch.id), false);
    assert.equal(EP.runtime.timer.reset({ resetPhase: true }), true);
    assert.equal(EP.activateGoal(at(EP.runtime.store.getMutableState().goals, 0).id, false), true);
    EP.logFocusBlock(todayKey, 25, false, { goalId: otherGoal.id, domainId: at(otherGoal.domains, 0).id, blockId: g0Sketch.id });
    assert.equal(g0Sketch.state, 'anchored');
    assert.equal(g0Sketch.goalId, at(EP.runtime.store.getMutableState().goals, 0).id);
    assert.equal(EP.removePlannedBlock(g0Sketch.id), true);
    resetDaylineFixture();
  });

  test('45d. Dayline in-place inscribing, Stream | List toggle, read-only parity & MAX_BLOCKS_PER_DAY non-eviction', () => {
    const { s, todayKey } = resetDaylineFixture();
    EP.openDaylineComposer(540);
    getMockEl('dl-start-time').value = '09:00';
    getMockEl('dl-duration-min').value = '90';
    getMockEl('dl-intent-input').value = 'Deep derivation';
    assert.equal(EP.saveDaylineSketch(), true);
    const created = asAnchored(must(EP.runtime.store.getMutableState().days[todayKey]).blocks.find((b) => b.state === 'anchored'));
    const plannedStartSaved = created.plannedStartMin;

    // In-place inscribing preserves plannedStartMin/plannedMin
    assert.equal(EP.loadPlannedBlockIntoFocus(created.id), true);
    const endAt = Date.now() - 1000;
    const mins = EP.logFocusBlock(todayKey, 80, false, {
      ts: endAt, startAt: endAt - 80 * 60000, plannedMinutes: 90, blockId: EP.runtime.timer.getState().activeBlockId
    });
    assert.equal(mins, 80);
    const inscribedCreated = asInscribed(must(EP.runtime.store.getMutableState().days[todayKey]).blocks.find((b) => b.id === created.id));
    assert.ok(inscribedCreated);
    assert.equal(inscribedCreated.state, 'inscribed');
    assert.equal(inscribedCreated.plannedStartMin, plannedStartSaved);
    assert.equal(inscribedCreated.plannedMin, 90);
    assert.equal(inscribedCreated.actualMin, 80);
    assert.equal(EP.getDaySummary(EP.runtime.store.getMutableState().days[todayKey]).blocks, 1);

    // Stream | List toggle
    assert.equal(EP.setDaylineMode('list'), true);
    assert.equal(getMockEl('dayline-stream-panel').hidden, true);
    assert.equal(getMockEl('session-log-list').hidden, false);
    assert.equal(EP.setDaylineMode('stream'), true);

    // Read-only parity rejects all sketch mutations cleanly
    EP.openDaylineComposer(720);
    getMockEl('dl-start-time').value = '12:00';
    getMockEl('dl-duration-min').value = '25';
    getMockEl('dl-intent-input').value = 'To dissolve';
    assert.equal(EP.saveDaylineSketch(), true);
    const toRemove = asAnchored(must(EP.runtime.store.getMutableState().days[todayKey]).blocks.find((b) => b.state === 'anchored'));
    withReadOnly(() => {
      EP.renderSessionLog();
      assert.equal(getMockEl('btn-dayline-plan').disabled, true);
      assert.equal(getMockEl('btn-open-manual-log').disabled, true);
      assert.equal(EP.openDaylineComposer(780), false);
      assert.equal(EP.saveDaylineSketch(), false);
      assert.equal(EP.movePlannedBlock(toRemove.id, 780), false);
      assert.equal(EP.resizePlannedBlock(toRemove.id, 45), false);
      assert.equal(EP.removePlannedBlock(toRemove.id), false);
      assert.equal(EP.loadPlannedBlockIntoFocus(toRemove.id), false);
    });

    // Remove planned sketch clears activeBlockId if bound
    EP.setTimerActiveBlock(toRemove.id);
    assert.equal(EP.removePlannedBlock(toRemove.id), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);

    // MAX_BLOCKS_PER_DAY guard rejects new sketch without evicting completed blocks[0]
    const dayBlocks = must(EP.runtime.store.getMutableState().days[todayKey]).blocks;
    const newestCompletedId = at(dayBlocks, 0).id;
    while (dayBlocks.length < EP.MAX_BLOCKS_PER_DAY) {
      dayBlocks.push({
        id: blkId(`blk_fill_${dayBlocks.length}`), kind: 'focus', state: 'anchored',
        goalId: at(s.goals, 0).id, domainId: at(at(s.goals, 0).domains, 0).id, intent: '',
        posture: 'seated', bucket: null, plannedStartMin: 600, plannedMin: 15,
        startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
      });
    }
    EP.openDaylineComposer(800);
    getMockEl('dl-start-time').value = '13:20';
    getMockEl('dl-duration-min').value = '25';
    getMockEl('dl-intent-input').value = 'Overflow';
    assert.equal(EP.saveDaylineSketch(), false);
    assert.equal(at(dayBlocks, 0).id, newestCompletedId);
    assert.equal(dayBlocks.length, EP.MAX_BLOCKS_PER_DAY);

    resetDaylineFixture();
    EP.renderAll();
  });

  test('48a. Custom Dayline hours, Night-Owl dayCutoffMin sanitization, presets, smart coupling & read-only guard', () => {
    const { s } = resetDaylineFixture();

    // Logical date rollover respects dayCutoffMin
    const lateTue = new Date(2026, 11, 22, 23, 30, 0);
    const earlyWed = new Date(2026, 11, 23, 1, 30, 0);
    const afterCutWed = new Date(2026, 11, 23, 4, 0, 0);
    assert.equal(EP.getLogicalDateKey(lateTue, 240), '2026-12-22');
    assert.equal(EP.getLogicalDateKey(earlyWed, 240), '2026-12-22');
    assert.equal(EP.getLogicalDateKey(afterCutWed, 240), '2026-12-23');
    assert.equal(EP.getLogicalDateKey(earlyWed, 0), '2026-12-23');

    // Logical minute projection & formatting
    assert.equal(EP.toLogicalDayMin(90, 240), 1530);
    assert.equal(EP.toLogicalDayMin(240, 240), 240);
    assert.equal(EP.fromLogicalDayMin(1530), 90);
    assert.equal(EP.formatLogicalClock(1440, false), '24:00');
    assert.equal(EP.formatLogicalClock(1560, true), '02:00 (+1)');
    assert.equal(EP.formatDayWindowSpan(360, 1380), '06:00–23:00');
    assert.equal(EP.formatDayWindowSpan(600, 1560), '10:00–02:00 (+1)');

    // Sanitization & backward-compatible v2 backup defaults
    assert.equal(EP.sanitizeDayCutoff(999), 360);
    assert.equal(EP.sanitizeDayCutoff(-5), 0);
    const legacyV2 = EP.sanitizeState({ config: { ...EP.extractMetaConfig(s), dayCutoffMin: undefined }, workspace: EP.extractMetaWorkspace(s), goals: s.goals, days: {} });
    assert.equal(legacyV2.config.dayCutoffMin, 0);
    assert.equal(legacyV2.config.dayWindow.dayStartMin, 360);
    assert.equal(legacyV2.config.dayWindow.dayEndMin, 1380);
    const clampedWin = EP.sanitizeDayWindow({ dayStartMin: 120, dayEndMin: 1800 }, 240);
    assert.equal(clampedWin.dayStartMin, 240);
    assert.equal(clampedWin.dayEndMin, 1680);

    // Presets, smart coupling & read-only guard (with Settings modal open so renderSettingsModal() runs)
    EP.openSettingsModal('prefs');
    try {
      assert.equal(EP.DAY_RHYTHM_PRESETS.length, 4);
      assert.equal(EP.applyDayRhythmPreset('night'), true);
      assert.equal(EP.runtime.store.getMutableState().config.dayCutoffMin, 240);
      assert.equal(EP.runtime.store.getMutableState().config.dayWindow.dayStartMin, 600);
      assert.equal(EP.runtime.store.getMutableState().config.dayWindow.dayEndMin, 1560);
      assert.equal(getMockEl('settings-day-span-pill').textContent, '10:00–02:00 (+1)');
      assert.ok(getMockEl('settings-day-summary').textContent.includes('04:00'));

      // Smart wrap & 2h rollover buffer: picking End=02:00 (120) while Start=06:00 wraps to 02:00 (+1) with 04:00 cutoff
      assert.equal(EP.applyDayRhythmPreset('standard'), true);
      assert.equal(EP.runtime.store.getMutableState().config.dayCutoffMin, 0);
      assert.equal(EP.setDayRhythm({ dayEndMin: 120 }), true);
      assert.equal(EP.runtime.store.getMutableState().config.dayWindow.dayEndMin, 1560);
      assert.equal(EP.runtime.store.getMutableState().config.dayCutoffMin, 240);
      // Picking End=05:00 (+1) caps buffered rollover cleanly at 06:00 (360)
      assert.equal(EP.setDayRhythm({ dayEndMin: 1740 }), true);
      assert.equal(EP.runtime.store.getMutableState().config.dayCutoffMin, 360);
      // Picking Start earlier than cutoff auto-lowers cutoff cleanly
      assert.equal(EP.setDayRhythm({ dayStartMin: 60 }), true);
      assert.equal(EP.runtime.store.getMutableState().config.dayCutoffMin, 60);
      assert.equal(EP.runtime.store.getMutableState().config.dayWindow.dayStartMin, 60);

      // Read-only guard rejects mutations & disables selects
      withReadOnly(() => {
        EP.renderSettingsModal();
        assert.equal(getMockEl('settings-day-start').disabled, true);
        assert.equal(getMockEl('settings-day-end').disabled, true);
        assert.equal(getMockEl('settings-day-cutoff').disabled, true);
        assert.equal(EP.setDayRhythm({ dayStartMin: 300 }), false);
        assert.equal(EP.applyDayRhythmPreset('full'), false);
      });
    } finally {
      EP.closeModal('settings-modal');
    }

    resetDaylineFixture();
  });

  test('48b. Night-Owl Dayline past-midnight sketches, cross-midnight nudge, event spans, manual log & Insights rotation', () => {
    const { todayKey } = resetDaylineFixture();
    const nextKey = EP.dateKeyOffset(todayKey, 1);
    assert.equal(EP.applyDayRhythmPreset('night'), true);
    const activeKey = EP.runtime.store.getMutableState().config.dayCutoffMin > 0 ? EP.getLogicalDateKey(new Date(), EP.runtime.store.getMutableState().config.dayCutoffMin) : todayKey;
    EP.runtime.store.setActiveDateKey(activeKey);

    // Planned sketch at 00:30 (+1) is NOT marked passed when now is 23:30 (1410)
    const lateSketch = {
      id: 'blk_night_owl', kind: 'focus', state: 'anchored',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Night sprint', posture: 'seated', bucket: null,
      plannedStartMin: 30, plannedMin: 45,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    };
    EP.runtime.store.getMutableState().days[activeKey] = EP.sanitizeDay({ blocks: [lateSketch] });
    const storedSketch = asAnchored(at(must(EP.runtime.store.getMutableState().days[activeKey]).blocks, 0));
    assert.equal(EP.isPlannedSketchPassed(storedSketch, activeKey, activeKey, 1410, 240), false);
    assert.equal(EP.isPlannedSketchPassed(storedSketch, activeKey, activeKey, 1500, 240), true);
    const iv = EP.getBlockDayInterval(storedSketch, activeKey, 240);
    assert.equal(must(iv).startMin, 1470);
    assert.equal(must(iv).endMin, 1515);
    assert.equal(EP.getBlockDayInterval(asRaw({ ...storedSketch, plannedStartMin: null }), activeKey, 240), null);

    // Nudging 23:45 by +30m wraps cleanly across midnight to 00:15 (15)
    assert.equal(EP.movePlannedBlock(storedSketch.id, 1425), true);
    assert.equal(storedSketch.plannedStartMin, 1425);
    assert.equal(EP.nudgePlannedBlock(storedSketch.id, 30), true);
    assert.equal(storedSketch.plannedStartMin, 15);
    assert.equal(EP.nudgePlannedBlock(storedSketch.id, -30), true);
    assert.equal(storedSketch.plannedStartMin, 1425);

    // Next civil day early-AM event projects onto logical night window [1440..1440+cut]
    const nextCivil = EP.dateKeyOffset(activeKey, 1);
    EP.runtime.store.getMutableState().calendar[evtId('evt_night_anchor')] = {
      id: evtId('evt_night_anchor'), title: 'Late Call', kind: 'anchor', timeMode: 'interval',
      startDate: nextCivil, endDate: nextCivil, startMin: 60, endMin: 120,
      recurrence: null, goalId: null, source: 'local', externalUid: null, sourceTag: null, updatedAt: Date.now()
    };
    const spans = EP.getDaylineEventSpans(EP.runtime.store.getMutableState(), activeKey);
    assert.equal(spans.length, 1);
    assert.equal(at(spans, 0).startMin, 1500);
    assert.equal(at(spans, 0).endMin, 1560);
    delete EP.runtime.store.getMutableState().calendar[evtId('evt_night_anchor')];
    // Post-midnight timed point event projects onto logical night window [1440..1440+cut] via getDaylinePointMarkers()
    EP.runtime.store.getMutableState().calendar[evtId('evt_night_pt')] = {
      id: evtId('evt_night_pt'), title: 'Midnight Cutoff', kind: 'milestone', timeMode: 'point',
      startDate: nextCivil, endDate: nextCivil, startMin: 90, endMin: null,
      recurrence: null, goalId: null, source: 'local', externalUid: null, sourceTag: null, updatedAt: Date.now()
    };
    const nightPts = EP.getDaylinePointMarkers(EP.runtime.store.getMutableState(), activeKey);
    assert.equal(nightPts.length, 1);
    assert.equal(at(nightPts, 0).timeMin, 1530);
    assert.equal(EP.getDaylineEventSpans(EP.runtime.store.getMutableState(), activeKey).length, 0);
    delete EP.runtime.store.getMutableState().calendar[evtId('evt_night_pt')];

    // Manual Quick-Log on a past logical day at 01:30 stores timestamp on civil day + 1
    const pastLogical = EP.dateKeyOffset(activeKey, -2);
    EP.openManualLogModal(pastLogical);
    getMockEl('ml-minutes').value = '30';
    getMockEl('ml-time').value = '01:30';
    getMockEl('ml-intent').value = 'Late night study';
    EP.saveManualLog();
    const logged = asInscribed(at(must(EP.runtime.store.getMutableState().days[pastLogical]).blocks, 0));
    assert.ok(logged);
    assert.equal(EP.localDateKey(new Date(must(logged.endAt))), EP.dateKeyOffset(pastLogical, 1));
    assert.equal(EP.timestampToLocalDayMin(must(logged.endAt), pastLogical, 240), 1530);

    // Pre-rollover default sketch start never wraps to 00:00 in last 14 min before rollover
    const lateStdMs = new Date(2026, 11, 22, 23, 50, 0).getTime();
    assert.equal(EP.getDefaultSketchStartMin(0, lateStdMs), 1435);
    const lateOwlMs = new Date(2026, 11, 23, 3, 50, 0).getTime();
    assert.equal(EP.getDefaultSketchStartMin(240, lateOwlMs), 235);
    const midOwlMs = new Date(2026, 11, 22, 23, 50, 0).getTime();
    assert.equal(EP.getDefaultSketchStartMin(240, midOwlMs), 0);

    // Ribbon & Studio SVG render cleanly across midnight seam, and >17h ribbons use scale-locked tiers
    assert.ok(EP.renderDaylineSvg({ stateRef: EP.runtime.store.getMutableState(), dateKey: activeKey, density: 'ribbon' }));
    assert.ok(EP.renderDaylineSvg({ stateRef: EP.runtime.store.getMutableState(), dateKey: activeKey, density: 'studio' }));
    EP.runtime.ui.setFocusUiState({ daylineLegendOpen: false });
    EP.renderTodayDayline();
    assert.equal(getMockEl('dayline-legend-drawer').hidden, true);
    assert.equal(getMockEl('btn-dayline-legend').getAttribute('aria-expanded'), 'false');
    EP.runtime.ui.setFocusUiState({ daylineLegendOpen: true });
    EP.renderTodayDayline();
    assert.equal(getMockEl('dayline-legend-drawer').hidden, false);
    assert.equal(getMockEl('btn-dayline-legend').getAttribute('aria-expanded'), 'true');
    EP.runtime.ui.setFocusUiState({ daylineLegendOpen: false });
    assert.equal(EP.applyDayRhythmPreset('full'), true);
    const fullSvg = EP.renderDaylineSvg({ stateRef: EP.runtime.store.getMutableState(), dateKey: activeKey, density: 'ribbon' });
    assert.ok(fullSvg);
    assert.equal(EP.applyDayRhythmPreset('night'), true);
    EP.setWorkspaceView('insights');
    EP.renderInsightsView();
    EP.setWorkspaceView('focus');

    // Ephemeral + Earlier / + Later escape hatch in Plan Day Studio on a clean future date (100% time-of-day deterministic)
    const studioKey = EP.dateKeyOffset(todayKey, 5);
    assert.equal(EP.applyDayRhythmPreset('standard'), true);
    EP.openPlanForDate(studioKey, 'day');
    assert.equal(getMockEl('btn-plan-studio-earlier').hidden, false);
    assert.equal(getMockEl('btn-plan-studio-later').hidden, false);
    assert.equal(EP.expandPlanStudioWindow('earlier'), true);
    assert.equal(EP.runtime.ui.planUi.studioPadBeforeMin, 120);
    assert.equal(EP.runtime.store.getMutableState().config.dayWindow.dayStartMin, 360);
    assert.equal(EP.expandPlanStudioWindow('later'), true);
    assert.equal(EP.runtime.ui.planUi.studioPadAfterMin, 60);
    assert.equal(getMockEl('btn-plan-studio-later').hidden, true);
    assert.equal(EP.expandPlanStudioWindow('later'), false);
    // Switching date resets ephemeral Studio pads cleanly
    assert.equal(EP.selectPlanDate(nextKey, true), true);
    assert.equal(EP.runtime.ui.planUi.studioPadBeforeMin, 0);
    assert.equal(EP.runtime.ui.planUi.studioPadAfterMin, 0);

    // Pre-cutoff historical block (02:00 AM logged under Standard, viewed under Night Owl 04:00 cutoff) is not clipped in Day Studio
    assert.equal(EP.applyDayRhythmPreset('night'), true);
    const histKey = EP.dateKeyOffset(todayKey, -4);
    const hist2am = must(EP.parseIsoDate(histKey)).getTime() + 2 * 3600000;
    EP.runtime.store.getMutableState().days[histKey] = EP.sanitizeDay({
      blocks: [{
        id: 'blk_pre_cut_hist', kind: 'focus', state: 'inscribed',
        goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
        intent: 'Early history', plannedMin: 30, startAt: hist2am, endAt: hist2am + 30 * 60000,
        actualMin: 30, posture: 'seated', source: 'timer', rating: null
      }]
    });
    EP.openPlanForDate(histKey, 'day');
    assert.ok(getMockEl('plan-studio-window').textContent.startsWith('02:00'));
    assert.equal(getMockEl('btn-plan-studio-earlier').hidden, true);
    assert.equal(EP.expandPlanStudioWindow('earlier'), false);

    // Logical-day countdowns & backup freshness honor dayCutoffMin between 00:00 and cutoff
    assert.equal(EP.daysUntil(iso('2026-12-25'), iso('2026-12-22')), 3);
    const nightBackupTs = new Date(2026, 11, 23, 1, 15, 0).getTime();
    assert.equal(EP.formatBackupFreshness(nightBackupTs, iso('2026-12-22'), 240), 'Last JSON backup: Today');

    // Settings End select rebuilds cleanly for WebKit/iOS Safari when Start changes (state is already 'night' from above)
    EP.openSettingsModal('prefs');
    try {
      assert.equal(getMockEl('settings-day-end').dataset['rangeKey'], '600:1800');
      assert.equal(EP.applyDayRhythmPreset('full'), true);
      assert.equal(getMockEl('settings-day-end').dataset['rangeKey'], '0:1440');
    } finally {
      EP.closeModal('settings-modal');
    }

    EP.setWorkspaceView('focus');
    resetDaylineFixture();
    EP.renderAll();
  });

  test('50a. Pass B1 Two-Tier Unscheduled Beads: Focus/Plan CRUD, bucket sorting, Pin to time & Start-to-Now auto-pickup', () => {
    const { todayKey } = resetDaylineFixture();
    // Create unscheduled bead via Focus Dayline composer
    assert.equal(EP.openDaylineComposer(null, null, 'bead'), true);
    assert.equal(EP.runtime.ui.focusUi.daylineDraftKind, 'bead');
    assert.equal(EP.setDaylineComposerKind('anchored'), true);
    assert.equal(EP.setDaylineComposerKind('bead'), true);
    getMockEl('dl-bucket-select').value = 'anytime';
    getMockEl('dl-duration-min').value = '35';
    getMockEl('dl-intent-input').value = 'Read chapter 4';
    assert.equal(EP.saveDaylineSketch(), true);

    const beads = EP.getUnscheduledBeads(EP.runtime.store.getMutableState().days[todayKey]);
    assert.equal(beads.length, 1);
    const bead = at(beads, 0);
    assert.equal(bead.state, 'bead');
    assert.equal(bead.bucket, 'anytime');
    assert.equal(bead.plannedStartMin, null);
    assert.equal(bead.plannedMin, 35);
    assert.equal(bead.intent, 'Read chapter 4');
    assert.equal(EP.getDayProjection(EP.runtime.store.getMutableState(), todayKey).unscheduledBlocks.length, 1);

    // Current bucket resolution respects dayCutoffMin
    assert.equal(EP.getCurrentDayBucket(new Date(2026, 11, 22, 9, 0, 0).getTime(), 0), 'morning');
    assert.equal(EP.getCurrentDayBucket(new Date(2026, 11, 22, 14, 0, 0).getTime(), 0), 'afternoon');
    assert.equal(EP.getCurrentDayBucket(new Date(2026, 11, 22, 20, 0, 0).getTime(), 0), 'evening');
    assert.equal(EP.getCurrentDayBucket(new Date(2026, 11, 23, 1, 30, 0).getTime(), 240), 'evening');

    // Start Focus from idle with blank intent auto-claims matching bead -> live Now -> reload survives -> inscribes in place
    assert.equal(EP.findAutoStartBead(EP.runtime.store.getMutableState(), todayKey)?.id, bead.id);
    assert.equal(EP.dispatchTimer('START'), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, bead.id);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 35);
    assert.equal(EP.runtime.store.getMutableState().local.intentText, 'Read chapter 4');
    assert.equal(EP.isBlockLiveActive(bead.id), true);

    const liveRaw = must(lsStore.get('ekagrapatta.v6.live'));
    assert.ok(liveRaw && JSON.parse(liveRaw).activeBlockId === bead.id);
    EP.runtime.timer.reset({ resetPhase: true });
    lsStore.set('ekagrapatta.v6.live', liveRaw);
    assert.equal(EP.restoreLiveTimer(), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, bead.id);

    // Inscribe the claimed bead in place (state bead -> inscribed, stale bucket cleared)
    EP.logFocusBlock(todayKey, 35, false, { blockId: bead.id });
    const inscribedBead = asInscribed(must(EP.runtime.store.getMutableState().days[todayKey]).blocks.find((b) => b.id === bead.id));
    assert.ok(inscribedBead);
    assert.equal(inscribedBead.state, 'inscribed');
    assert.equal(inscribedBead.bucket, null);
    assert.equal(inscribedBead.actualMin, 35);
    assert.equal(EP.getUnscheduledBeads(EP.runtime.store.getMutableState().days[todayKey]).length, 0);
    EP.runtime.timer.reset({ resetPhase: true });

    // Create unscheduled bead in Plan editor & Pin to time (bead -> anchored)
    const futureKey = EP.dateKeyOffset(todayKey, 2);
    EP.openPlanForDate(futureKey, 'day');
    assert.equal(EP.openPlanSketchEditor(null, futureKey), true);
    assert.equal(EP.setPlanSketchKind('bead'), true);
    getMockEl('plan-sk-bucket-select').value = 'morning';
    getMockEl('plan-sk-duration').value = '45';
    getMockEl('plan-sk-intent').value = 'Draft outline';
    assert.equal(EP.savePlanSketch(), true);
    const planBead = at(EP.getUnscheduledBeads(EP.runtime.store.getMutableState().days[futureKey]), 0);
    assert.ok(planBead && planBead.bucket === 'morning');
    assert.equal(EP.pinUnscheduledBlock(futureKey, planBead.id), true);
    const pinnedPlanBead = asAnchored(must(EP.runtime.store.getMutableState().days[futureKey]).blocks.find((b) => b.id === planBead.id));
    assert.ok(pinnedPlanBead);
    assert.equal(pinnedPlanBead.state, 'anchored');
    assert.equal(pinnedPlanBead.bucket, null);
    assert.equal(pinnedPlanBead.plannedStartMin, 540);
    assert.equal(EP.removePlanDateBlock(futureKey, planBead.id), true);

    EP.setWorkspaceView('focus');
    resetDaylineFixture();
    EP.renderAll();
  });

  test('50b. Pass B1 Energy Tide 4px gutter tiers, rating/duration micro-texture & Rest breathing spacers', () => {
    const { todayKey } = resetDaylineFixture();
    assert.equal(EP.getEnergyTideClass(0), '');
    assert.equal(EP.getEnergyTideClass(0.15), 'dl-tide-1');
    assert.equal(EP.getEnergyTideClass(0.35), 'dl-tide-2');
    assert.equal(EP.getEnergyTideClass(0.6), 'dl-tide-3');
    assert.equal(EP.getEnergyTideClass(0.95), 'dl-tide-4');

    // Elapsed-day shading path tracks Now flush on horizontal Ribbon & vertical Studio (empty before track start)
    assert.equal(EP.buildDaylineElapsedPath(false, 18, 27, 644, 42, 18), '');
    const hElapsed = EP.buildDaylineElapsedPath(false, 18, 27, 644, 42, 340);
    assert.ok(hElapsed.startsWith('M 24.0 27.5 H 340.0 V 68.5'));
    const hFull = EP.buildDaylineElapsedPath(false, 18, 27, 644, 42, 662);
    assert.ok(hFull.includes('Q 661.5 27.5'));
    assert.equal(EP.buildDaylineElapsedPath(true, 52, 14, 356, 600, 14), '');
    const vElapsed = EP.buildDaylineElapsedPath(true, 52, 14, 356, 600, 314);
    assert.ok(vElapsed.includes('V 314.0 H 52.5'));

    // Plan live pulse tracks Today in Day/Week/Month and safely skips when an inline editor is open
    EP.openPlanForDate(todayKey, 'day');
    assert.equal(EP.isPlanShowingTodayDayline(), true);
    EP.renderDaylinePulse(true);
    EP.openPlanForDate(EP.dateKeyOffset(todayKey, -10), 'day');
    assert.equal(EP.isPlanShowingTodayDayline(), false);
    EP.setWorkspaceView('focus');

    const baseMs = must(EP.parseIsoDate(todayKey)).getTime();
    // Log a 50m rated-5 focus block + a 10m screen-free rest block
    EP.logFocusBlock(todayKey, 50, false, { ts: baseMs + 10 * 3600000, rating: 5, intent: 'Deep synthesis' });
    const restLogged = EP.logRestBlock(todayKey, 10, {
      startAt: baseMs + 10 * 3600000,
      ts: baseMs + 10 * 3600000 + 10 * 60000,
      plannedMinutes: 5,
      intent: 'Walk & stretch'
    });
    assert.equal(restLogged, 10);

    // Rest blocks never bleed into Focus counts/minutes or floor progress
    const proj = EP.getDayProjection(EP.runtime.store.getMutableState(), todayKey);
    assert.equal(proj.summary.blocks, 1);
    assert.equal(proj.summary.focusMinutes, 50);
    assert.equal(proj.restBlocks.length, 1);
    assert.equal(at(proj.restBlocks, 0).kind, 'rest');
    assert.equal(at(proj.restBlocks, 0).actualMin, 10);

    // Finishing an active Rest timer (>= 1m) automatically records a screen-free Rest spacer
    EP.takeStandaloneRest();
    EP.dispatchTimer('START');
    patchTimer({ accumulatedMs: 4 * 60 * 1000 });
    patchTimer({ segmentStartedAt: Date.now() });
    assert.equal(EP.finishCurrentPhase(), true);
    assert.equal(EP.getDayProjection(EP.runtime.store.getMutableState(), todayKey).restBlocks.length, 2);
    assert.equal(EP.getDaySummary(EP.runtime.store.getMutableState().days[todayKey]).blocks, 1);

    // Ribbon & Studio render cleanly with Energy Tide + Rest spacers + rating/duration classes
    for (const density of ['ribbon', 'studio', 'inspector'] as const) {
      assert.ok(EP.renderDaylineSvg({ stateRef: EP.runtime.store.getMutableState(), dateKey: todayKey, density }));
    }

    // Reload recovery of a finished Rest timer records a screen-free Rest spacer cleanly
    const restDoneNow = Date.now();
    lsStore.set('ekagrapatta.v6.live', JSON.stringify({
      v: 6, phase: 'rest', mode: 'standard', status: 'running',
      targetSec: 300, accumulatedMs: 0, segmentStartedAt: restDoneNow - 90 * 60000,
      endsAt: restDoneNow - 85 * 60000, overtimeChimed: false, startedDateKey: todayKey
    }));
    assert.equal(EP.restoreLiveTimer(), true);
    assert.equal(EP.getDayProjection(EP.runtime.store.getMutableState(), todayKey).restBlocks.length, 3);

    // Plan Day Panel renders rest spacers and supports clean removal
    EP.openPlanForDate(todayKey, 'day');
    const firstRestId = at(proj.restBlocks, 0).id;
    assert.equal(EP.removeRestBlock(todayKey, firstRestId), true);
    assert.equal(EP.getDayProjection(EP.runtime.store.getMutableState(), todayKey).restBlocks.length, 2);
    EP.setWorkspaceView('focus');

    // No-op dayline deletes/resizes/moves on missing dates or unchanged values never create phantom DayRecords or bump clock.seq
    const phantomDate = EP.dateKeyOffset(todayKey, 21);
    delete EP.runtime.store.getMutableState().days[phantomDate];
    const seqBeforeNoop = EP.runtime.store.getMutableState().clock.seq;
    const daysRevBeforeNoop = EP.runtime.storage.getRev('days');
    assert.equal(EP.removePlanDateBlock(phantomDate, blkId('blk_missing_noop')), false);
    assert.equal(EP.removeRestBlock(phantomDate, blkId('blk_missing_rest')), false);
    assert.equal(EP.movePlanDateBlock(phantomDate, blkId('blk_missing_move'), 600), false);
    assert.equal(EP.resizePlanDateBlock(phantomDate, blkId('blk_missing_resize'), 30), false);
    assert.equal(EP.runtime.store.getMutableState().days[phantomDate], undefined);
    assert.equal(EP.runtime.store.getMutableState().clock.seq, seqBeforeNoop);
    assert.equal(EP.runtime.storage.getRev('days'), daysRevBeforeNoop);

    // openDaylineComposer() returns false on missing or live-active editBlockId (never opens blank new-block form)
    EP.closeDaylineComposer();
    assert.equal(EP.openDaylineComposer(null, blkId('blk_vanished_id')), false);
    assert.equal(EP.runtime.ui.focusUi.daylineComposerOpen, false);
    const liveEditDay = EP.runtime.store.getMutableState().days[todayKey] || (EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({}));
    liveEditDay.blocks.push({
      id: blkId('blk_live_edit_guard'), kind: 'focus', state: 'anchored',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'Live guarded block', posture: 'seated', bucket: null, plannedStartMin: 600, plannedMin: 25,
      startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
    });
    EP.stageTimerForBlock(blkId('blk_live_edit_guard'), 25);
    EP.dispatchTimer('START');
    assert.equal(EP.openDaylineComposer(null, blkId('blk_live_edit_guard')), false);
    assert.equal(EP.runtime.ui.focusUi.daylineComposerOpen, false);
    assert.ok(getMockEl('toast').textContent.includes('Finish or reset the active timer'));
    EP.runtime.timer.reset({ resetPhase: true });

    resetDaylineFixture();
    EP.renderAll();
  });
}
