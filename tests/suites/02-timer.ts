import { asRaw, at, blkId, iso, must, restId } from '../types.ts';
import type { SuiteContext } from '../types.ts';
/**
 * Ekagra Patta — Behavioral Suite: Timer FSM, Partial Blocks, Overtime/Auto-Finish, Rest Rituals & Live Reload
 */
export function registerSuite({ test, assert, deepEq, withReadOnly, patchTimer, EP, ctx, lsStore, getMockEl, makeEl }: SuiteContext): void {
  test('3. logFocusBlock logs selected active domain, respects weekday schedule & auto-locks floor', () => {
    const s = EP.createDefaultState();
    s.config.defaultRhythm.week['6'] = 'sprint'; // Saturday = sprint (6 blocks)
    s.workspace.activeDomainId = at(at(s.goals, 0).domains, 2).id;
    s.local.posture = 'standing';
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(iso('2026-12-19'));

    EP.logFocusBlock(iso('2026-12-19'), 30, false, { rating: 5, isManual: true, intent: 'Mock passage', ts: Date.parse('2026-12-19T10:00:00Z') });
    const day = must(EP.runtime.store.getMutableState().days[iso('2026-12-19')]);
    const sum = EP.getDaySummary(day);
    assert.equal(sum.blocks, 1);
    assert.equal(sum.focusMinutes, 30);
    assert.equal(sum.standingBlocks, 1);
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), iso('2026-12-19'), day).floor, 6);
    deepEq(day.floorLocked, { value: 6, unit: 'blocks' });
    const blk = at(EP.getInscribedFocusBlocks(day), 0);
    assert.equal(blk.domainId, at(at(s.goals, 0).domains, 2).id);
    assert.equal(blk.rating, 5);
    assert.equal(blk.source, 'manual');
    assert.equal(blk.actualMin, 30);
    assert.ok((blk.startAt ?? 0) > 0 && (blk.endAt ?? 0) > (blk.startAt ?? 0));
  });

  test('12. Backup signature, timer phase reset, and live timer guards', () => {
    assert.equal(EP.hasEkagraBackupSignature({}), false);
    assert.equal(EP.hasEkagraBackupSignature({ foo: 1 }), false);
    assert.equal(EP.hasEkagraBackupSignature([]), false);
    assert.equal(EP.hasEkagraBackupSignature(null), false);
    assert.equal(EP.hasEkagraBackupSignature({ version: 1, goals: [], days: {} }), false);
    assert.equal(EP.hasEkagraBackupSignature({ app: 'ekagrapatta', schemaVersion: 1, meta: {}, goals: [], days: {} }), false);
    assert.equal(EP.hasEkagraBackupSignature({ app: 'ekagrapatta', schemaVersion: 2, meta: {}, goals: [], days: {} }), false);
    assert.equal(EP.hasEkagraBackupSignature({ app: 'ekagrapatta', schemaVersion: 4, meta: { config: {}, workspace: {} }, goals: [], days: {} }), false);
    assert.equal(EP.hasEkagraBackupSignature({ app: 'ekagrapatta', schemaVersion: 5, meta: { config: {}, workspace: {} }, goals: [], days: {} }), false);
    assert.equal(EP.hasEkagraBackupSignature({ app: 'ekagrapatta', schemaVersion: 6, meta: {}, goals: [], days: {} }), false);
    assert.equal(EP.hasEkagraBackupSignature({ app: 'ekagrapatta', schemaVersion: 6, meta: { config: {}, workspace: {} }, goals: [], days: {} }), true);

    // Discriminated TimerState enforces phase x status invariants across idle -> running -> paused -> rest -> idle
    EP.runtime.timer.reset({ resetPhase: true });
    const tIdle = EP.runtime.timer.getState();
    assert.equal(tIdle.phase, 'focus');
    assert.equal(tIdle.status, 'idle');
    assert.equal(tIdle.startedDateKey, null);
    assert.equal(tIdle.accumulatedMs, 0);
    EP.dispatchTimer('START');
    const tRun = EP.runtime.timer.getState();
    assert.equal(tRun.phase, 'focus');
    assert.equal(tRun.status, 'running');
    assert.ok(tRun.startedDateKey !== null);
    EP.dispatchTimer('PAUSE');
    const tPause = EP.runtime.timer.getState();
    assert.equal(tPause.status, 'paused');
    assert.equal(tPause.segmentStartedAt, 0);
    EP.runtime.timer.reset({ resetPhase: true });
    assert.equal(EP.takeStandaloneRest(), true);
    const tRest = EP.runtime.timer.getState();
    assert.equal(tRest.phase, 'rest');
    assert.equal(tRest.mode, 'standard');
    assert.equal(tRest.activeBlockId, null);
    assert.equal(tRest.overrideFocusMin, null);
    assert.equal(tRest.doneArmedUntil, 0);
    EP.runtime.timer.reset({ resetPhase: true });
    assert.equal(EP.runtime.timer.getState().status, 'idle');

    lsStore.set('ekagrapatta.v6.live', JSON.stringify({
      v: 6, phase: 'focus', mode: 'standard', status: 'running',
      targetSec: 0, accumulatedMs: 0, segmentStartedAt: Date.now(), endsAt: Date.now() + 60000,
      startedDateKey: '2026-12-19'
    }));
    assert.equal(EP.readLiveTimer(), null);

    // Pre-elapsed legacy snapshot without segmentStartedAt/accumulatedMs is rejected cleanly
    lsStore.set('ekagrapatta.v6.live', JSON.stringify({
      v: 6, phase: 'focus', targetSec: 1500, endsAt: Date.now() + 60000, startedDateKey: '2026-12-19'
    }));
    assert.equal(EP.readLiveTimer(), null);

    lsStore.set('ekagrapatta.v6.live', JSON.stringify({
      v: 6, phase: 'rest', mode: 'standard', status: 'running',
      targetSec: 300, accumulatedMs: 0, segmentStartedAt: Date.now() - 1000, endsAt: Date.now() + 299000,
      startedDateKey: '2026-12-19'
    }));
    patchTimer({ status: 'running' });
    patchTimer({ phase: 'focus' });
    assert.equal(EP.restoreLiveTimer(), false);
    assert.equal(EP.runtime.timer.getState().phase, 'focus');

    patchTimer({ status: 'idle' });
    patchTimer({ phase: 'rest' });
    patchTimer({ restDone: true });
    EP.runtime.timer.reset({ resetPhase: true });
    assert.equal(EP.runtime.timer.getState().phase, 'focus');
    assert.equal(EP.runtime.timer.getState().status, 'idle');
    assert.equal(EP.runtime.timer.getState().restDone, false);
    assert.equal(EP.runtime.timer.getState().startedDateKey, null);
  });

  test('25. Pruned stage preview state & unified Focus <-> Rest top-bar transition', () => {
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.timer.reset({ resetPhase: true });

    // 1) In Focus idle, Take Rest is shown, <- Focus is hidden, restPreviewOpen stays retired
    EP.renderStageChrome();
    assert.equal(getMockEl('btn-take-rest').hidden, false);
    assert.equal(getMockEl('btn-back-to-focus').hidden, true);
    assert.equal(getMockEl('view-focus').hidden, false);
    assert.equal(getMockEl('view-rest').hidden, true);
    assert.equal('restPreviewOpen' in EP.runtime.timer.getState(), false);

    // 2) Entering Rest flips top-bar switch cleanly to <- Focus and updates stage pill to 'Rest'
    EP.takeStandaloneRest();
    assert.equal(getMockEl('btn-take-rest').hidden, true);
    assert.equal(getMockEl('btn-back-to-focus').hidden, false);
    assert.equal(getMockEl('stage-phase-text').textContent, 'Rest');
    assert.equal(getMockEl('view-rest').hidden, false);

    // Clean up back to focus
    EP.runtime.timer.reset({ resetPhase: true });
  });

  test('28. Timer FSM overhaul: 10%/80% partial blocks, 2-tap armed Done, Overtime vs Auto-finish, Take Rest & reload recovery', () => {
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });

    // 1) Defaults & signed clock formatting
    assert.equal(EP.runtime.store.getMutableState().config.timerEndBehavior, 'overtime');
    assert.equal(EP.extractMetaConfig(EP.runtime.store.getMutableState()).timerEndBehavior, 'overtime');
    assert.equal(EP.sanitizeTimerEndBehavior('bogus'), 'overtime');
    assert.equal(EP.sanitizeTimerEndBehavior('auto'), 'auto');
    assert.equal(EP.formatSignedClock(125), '02:05');
    assert.equal(EP.formatSignedClock(0), '+00:00');
    assert.equal(EP.formatSignedClock(-75.9), '+01:15');

    // 2) evaluateFocusFinish thresholds (10% min & >=60s floor, 80% full threshold)
    const under10 = EP.evaluateFocusFinish(140, 1500); // 140s < 150s (10% of 25m)
    assert.equal(under10.canLog, false);
    const partial12 = EP.evaluateFocusFinish(12 * 60, 1500); // 48%
    assert.equal(partial12.canLog, true);
    assert.equal(partial12.isPartial, true);
    assert.equal(partial12.isFull, false);
    assert.equal(partial12.minutes, 12);
    const full80 = EP.evaluateFocusFinish(20 * 60, 1500); // 80%
    assert.equal(full80.canLog, true);
    assert.equal(full80.isPartial, false);
    assert.equal(full80.isFull, true);
    assert.equal(full80.minutes, 20);
    const shortTarget = EP.evaluateFocusFinish(45, 300); // 15% of 5m, but < 60s min floor
    assert.equal(shortTarget.canLog, false);

    // 3) Take Rest only allowed when focus:idle; blocked while running
    assert.equal(getMockEl('btn-take-rest').hidden, false);
    assert.equal(EP.takeStandaloneRest(), true);
    assert.equal(EP.runtime.timer.getState().phase, 'rest');
    assert.equal(EP.runtime.timer.getState().status, 'idle');
    assert.equal(getMockEl('btn-rest-done').hidden, true);
    assert.equal(getMockEl('btn-back-to-focus').hidden, false);
    EP.returnToFocusView();
    assert.equal(EP.runtime.timer.getState().phase, 'focus');

    // 4) Running Focus: Done hidden < 10%, 2-tap armed while running -> logs Partial (+0 blocks, +12m mins)
    EP.runtime.store.getMutableState().config.autoRest = false;
    EP.dispatchTimer('START');
    assert.equal(EP.takeStandaloneRest(), false); // blocked while active
    assert.equal(getMockEl('btn-take-rest').hidden, true);
    patchTimer({ accumulatedMs: 60 * 1000 });
    patchTimer({ segmentStartedAt: Date.now() });
    EP.renderClockTick();
    assert.equal(getMockEl('btn-focus-done').hidden, true); // <10% of 25m

    patchTimer({ accumulatedMs: 12 * 60 * 1000 });
    patchTimer({ segmentStartedAt: Date.now() });
    EP.renderClockTick();
    assert.equal(getMockEl('btn-focus-done').hidden, false);
    assert.equal(getMockEl('btn-focus-done').textContent, 'Done');

    // First tap arms; second tap commits Partial and moves to Rest
    assert.equal(EP.handleFocusDoneClick(), false);
    assert.ok(getMockEl('btn-focus-done').textContent.includes('Partial?'));
    assert.equal(EP.handleFocusDoneClick(), true);
    assert.equal(EP.runtime.timer.getState().phase, 'rest');
    assert.equal(EP.runtime.timer.getState().status, 'idle');

    const day = must(EP.runtime.store.getMutableState().days[todayKey]);
    const sumPart = EP.getDaySummary(day);
    assert.equal(sumPart.blocks, 0);
    assert.equal(sumPart.standingBlocks, 0);
    assert.equal(sumPart.focusMinutes, 12);
    const inscribedPart = EP.getInscribedFocusBlocks(day);
    assert.equal(inscribedPart.length, 1);
    assert.equal(at(inscribedPart, 0).source, 'partial');
    assert.equal(at(inscribedPart, 0).plannedMin, 25);

    // CSV tags partial sessions as partial & ledger marks partial-only day active
    const { csv } = EP.buildCsvExport(EP.runtime.store.getMutableState());
    assert.ok(csv.includes('"partial"'));
    const ledger = EP.buildLedgerDays(EP.runtime.store.getMutableState(), todayKey);
    assert.equal(at(ledger, 6).hasActivity, true);
    assert.equal(at(ledger, 6).floorMet, false);

    // 5) Overtime mode: crossing 00:00 stays in focus:overtime, promotes Done, logs actual 28m full block
    EP.returnToFocusView();
    EP.dispatchTimer('START');
    patchTimer({ accumulatedMs: 28 * 60 * 1000 });
    patchTimer({ segmentStartedAt: Date.now() });
    EP.tickTimer();
    assert.equal(EP.runtime.timer.getState().phase, 'focus');
    assert.equal(EP.runtime.timer.getState().status, 'overtime');
    assert.equal(EP.runtime.timer.isOvertime(), true);
    assert.equal(getMockEl('btn-focus-done').textContent, 'Done · 28m');
    assert.equal(getMockEl('btn-reset').hidden, true); // Reset hidden in overtime

    // Pausing overtime retains +MM:SS overtime styling & reveals Reset; resuming returns to overtime
    EP.pauseTimer();
    assert.equal(EP.runtime.timer.getState().status, 'paused');
    assert.equal(getMockEl('btn-reset').hidden, false);
    assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-overtime'), true);
    assert.ok(getMockEl('stage-phase-text').textContent.includes('Overtime (Paused)'));
    EP.dispatchTimer('START');
    assert.equal(EP.runtime.timer.getState().status, 'overtime');
    assert.equal(getMockEl('btn-reset').hidden, true);

    // 1-tap Done in overtime logs full 28m block & enters Rest
    assert.equal(EP.handleFocusDoneClick(), true);
    assert.equal(EP.runtime.timer.getState().phase, 'rest');
    assert.equal(EP.getDaySummary(EP.runtime.store.getMutableState().days[todayKey]).blocks, 1);
    assert.equal(EP.getDaySummary(EP.runtime.store.getMutableState().days[todayKey]).focusMinutes, 40);

    // 6) Rest Active & Overtime -> Back to Focus hidden while active, Reset hidden in overtime
    EP.dispatchTimer('START');
    assert.equal(getMockEl('btn-rest-done').hidden, false);
    assert.equal(getMockEl('btn-back-to-focus').hidden, true);
    patchTimer({ accumulatedMs: 6 * 60 * 1000 });
    patchTimer({ segmentStartedAt: Date.now() });
    EP.tickTimer();
    assert.equal(EP.runtime.timer.getState().phase, 'rest');
    assert.equal(EP.runtime.timer.getState().status, 'overtime');
    assert.equal(getMockEl('btn-rest-reset').hidden, true);
    assert.equal(getMockEl('btn-rest-done').textContent, 'Done · Back to Focus');
    assert.equal(EP.finishCurrentPhase(), true);
    assert.equal(EP.runtime.timer.getState().phase, 'focus');
    assert.equal(EP.runtime.timer.getState().status, 'idle');

    // 7) Partial-safe deletion: deleting Partial subtracts minutes ONLY, preserving full block count
    const inscribedToday = EP.getInscribedFocusBlocks(EP.runtime.store.getMutableState().days[todayKey]);
    const partialIdx = inscribedToday.findIndex((b) => b.source === 'partial');
    const pBlk = at(inscribedToday, partialIdx);
    const rowKey = `${todayKey}:${pBlk.id}`;
    EP.handleSessionDeleteClick(partialIdx, rowKey); // arm
    EP.handleSessionDeleteClick(partialIdx, rowKey); // confirm
    assert.equal(EP.getDaySummary(EP.runtime.store.getMutableState().days[todayKey]).blocks, 1);
    assert.equal(EP.getDaySummary(EP.runtime.store.getMutableState().days[todayKey]).focusMinutes, 28);

    // 8) Auto-finish mode: crossing 00:00 immediately logs planned 25m and transitions to Rest
    EP.setTimerEndBehavior('auto');
    assert.equal(EP.runtime.store.getMutableState().config.timerEndBehavior, 'auto');
    EP.dispatchTimer('START');
    patchTimer({ accumulatedMs: 25 * 60 * 1000 + 1000 });
    patchTimer({ segmentStartedAt: Date.now() });
    EP.tickTimer();
    assert.equal(EP.runtime.timer.getState().phase, 'rest');
    assert.equal(EP.getDaySummary(EP.runtime.store.getMutableState().days[todayKey]).blocks, 2);
    assert.equal(EP.getDaySummary(EP.runtime.store.getMutableState().days[todayKey]).focusMinutes, 53);

    // 9) Reload recovery in Overtime mode restores into live overtime (+3m) without premature log
    EP.setTimerEndBehavior('overtime');
    EP.runtime.timer.reset({ resetPhase: true });
    const now = Date.now();
    lsStore.set('ekagrapatta.v6.live', JSON.stringify({
      v: 6, phase: 'focus', mode: 'standard', status: 'overtime',
      targetSec: 1500, accumulatedMs: 0, segmentStartedAt: now - 28 * 60 * 1000,
      endsAt: now - 3 * 60 * 1000, overtimeChimed: true, startedDateKey: todayKey
    }));
    assert.equal(EP.restoreLiveTimer(), true);
    assert.equal(EP.runtime.timer.getState().phase, 'focus');
    assert.equal(EP.runtime.timer.getState().status, 'overtime');
    assert.equal(EP.getDaySummary(EP.runtime.store.getMutableState().days[todayKey]).blocks, 2); // Not prematurely logged

    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('29. Timer edge-case guards, partial-only Insights surfaces & focusUi.intervalsOpen', () => {
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.renderAll();

    // 1) setDurations() syncs nudge button labels & disabled bounds via renderStageChrome()
    EP.setDurations(15, 5);
    assert.equal(getMockEl('btn-nudge-minus').textContent, '−5m');
    assert.equal(getMockEl('btn-nudge-minus').disabled, false);
    EP.setDurations(10, 5);
    assert.equal(getMockEl('btn-nudge-minus').textContent, '−1m');
    assert.equal(getMockEl('btn-nudge-plus').textContent, '+5m');
    EP.setDurations(1, 5);
    assert.equal(getMockEl('btn-nudge-minus').disabled, true);
    EP.setDurations(180, 5);
    assert.equal(getMockEl('btn-nudge-plus').disabled, true);
    EP.setDurations(25, 5);

    // 2) Toggling Auto-finish mid-overtime does NOT clip earned overtime on subsequent TICK
    EP.setTimerEndBehavior('overtime');
    EP.dispatchTimer('START');
    patchTimer({ accumulatedMs: 28 * 60 * 1000 });
    patchTimer({ segmentStartedAt: Date.now() });
    EP.tickTimer();
    assert.equal(EP.runtime.timer.getState().status, 'overtime');
    EP.setTimerEndBehavior('auto');
    EP.tickTimer();
    assert.equal(EP.runtime.timer.getState().phase, 'focus');
    assert.equal(EP.runtime.timer.getState().status, 'overtime'); // Still in overtime, not ejected!

    // 3) syncActiveFocusContext() mid-overtime preserves overtime status message (does not clobber)
    const otMsg = EP.runtime.timer.getState().statusMsg;
    EP.syncActiveFocusContext(true);
    assert.equal(EP.runtime.timer.getState().statusMsg, otMsg);

    // 4) Paused overtime retains primary Done styling (Focus & Rest) and sets .is-paused to freeze pulse
    EP.pauseTimer();
    assert.equal(EP.runtime.timer.getState().status, 'paused');
    assert.equal(getMockEl('stage-phase-pill').classList.contains('is-overtime'), true);
    assert.equal(getMockEl('stage-phase-pill').classList.contains('is-paused'), true);
    assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-paused'), true);
    assert.equal(getMockEl('btn-focus-done').textContent, 'Done · 28m');
    assert.ok(getMockEl('btn-focus-done').className.includes('btn-start'));

    // 5) Read-only mode blocks FINISH cleanly (no false "Block logged", no transition to Rest)
    withReadOnly(() => {
      assert.equal(EP.finishCurrentPhase(), false);
      assert.equal(EP.runtime.timer.getState().phase, 'focus');
      assert.ok(EP.runtime.timer.getState().statusMsg.includes('read-only'));
      assert.equal(EP.runtime.store.getMutableState().days[todayKey], undefined);
    });

    // Now commit the 28m overtime block normally and verify paused Rest overtime Done styling
    EP.runtime.store.getMutableState().config.autoRest = false;
    assert.equal(EP.finishCurrentPhase(), true);
    assert.equal(EP.runtime.timer.getState().phase, 'rest');
    EP.setTimerEndBehavior('overtime');
    EP.dispatchTimer('START');
    patchTimer({ accumulatedMs: 6 * 60 * 1000 });
    patchTimer({ segmentStartedAt: Date.now() });
    EP.tickTimer();
    assert.equal(EP.runtime.timer.getState().status, 'overtime');
    EP.pauseTimer();
    assert.equal(getMockEl('btn-rest-done').textContent, 'Done · Back to Focus');
    assert.equal(getMockEl('stage-phase-pill').classList.contains('is-rest-overtime'), true);
    assert.equal(getMockEl('stage-phase-pill').classList.contains('is-paused'), true);
    EP.runtime.timer.reset({ resetPhase: true });

    // 6) Partial-only day Insights fixes (Heatmap level=1, Heatmap/Baseline "Partial focus", KPI dots, Allocation label)
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.logFocusBlock(todayKey, 12, false, { isPartial: true, plannedMinutes: 25, ts: Date.now() });
    const ins = EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 30);
    const todayHeat = must(ins.heatmapDays.find((d) => d.key === todayKey));
    assert.equal(todayHeat.blocks, 0);
    assert.equal(todayHeat.minutes, 12);
    assert.equal(todayHeat.level, 1);
    assert.ok(EP.formatHeatDaySummary(todayHeat).includes('Partial focus'));
    const todayBase = must(ins.last14Days.find((d) => d.key === todayKey));
    assert.ok(EP.formatBaselineDaySummary(todayBase).includes('Partial focus'));
    assert.equal(EP.runtime.ui.focusUi.intervalsOpen, false);
    assert.equal(EP.getTargetMinutes(), 25);

    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('30. Timer hardening: autoStart statusMsg, partial no-autoRest, readonly reload safety, overtime reload, cross-midnight rest rating & partial analytics', async () => {
    const todayKey = EP.localDateKey();
    const yesterdayKey = EP.dateKeyOffset(todayKey, -1);
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.renderAll();

    // 1) LAUNCH_RECOVERY preserves vc.timerRecLaunch statusMsg (not overwritten by START or renderVoiceCopy)
    EP.launchRecoverySprint(10);
    assert.equal(EP.runtime.timer.getState().status, 'running');
    assert.ok(EP.runtime.timer.getState().statusMsg.includes('10m'));
    assert.ok(EP.runtime.timer.getState().statusMsg.includes('25m'));
    // Switching voice mid-recovery translates timerRecLaunch cleanly
    EP.setAppVoice('direct');
    assert.ok(EP.runtime.timer.getState().statusMsg.includes('normal 25m preserved'));
    EP.runtime.timer.reset({ resetPhase: true });
    // Pure DOM-free launchRecoverySprint accepts optional restartIntent argument directly
    EP.launchRecoverySprint(10, '  Ship clean sprint  ');
    assert.equal(EP.runtime.store.getMutableState().local.intentText, 'Ship clean sprint');
    EP.runtime.timer.reset({ resetPhase: true });

    // 2) Standard running Focus status refreshes when switching Calm <-> Direct voice
    EP.setAppVoice('calm');
    EP.dispatchTimer('START');
    assert.ok(EP.runtime.timer.getState().statusMsg.includes('Steady focus.'));
    EP.setAppVoice('direct');
    assert.ok(EP.runtime.timer.getState().statusMsg.includes('Upright posture.'));
    EP.setAppVoice('calm');
    EP.runtime.timer.reset({ resetPhase: true });

    // 3) Read-only restoreLiveTimer() preserves LIVE_KEY when logFocusBlock() fails
    EP.setTimerEndBehavior('auto');
    const now = Date.now();
    const expiredSnap = JSON.stringify({
      v: 6, phase: 'focus', mode: 'standard', status: 'running',
      targetSec: 1500, accumulatedMs: 0, segmentStartedAt: now - 30 * 60 * 1000,
      endsAt: now - 5 * 60 * 1000, overtimeChimed: false, startedDateKey: todayKey
    });
    lsStore.set('ekagrapatta.v6.live', expiredSnap);
    try {
      withReadOnly(() => {
        assert.equal(EP.restoreLiveTimer(), false);
        assert.ok(lsStore.has('ekagrapatta.v6.live')); // Not wiped on readonly failure!
        // Also verify setDurations() rejects in readonly without mutating focusMin
        EP.setDurations(45, 10);
        assert.equal(EP.runtime.store.getMutableState().config.focusMin, 25);
      });
    } finally {
      lsStore.delete('ekagrapatta.v6.live');
    }

    // 4) Reloading after flipping Auto-finish mid-overtime still restores live overtime (does not clip)
    EP.setTimerEndBehavior('auto');
    lsStore.set('ekagrapatta.v6.live', JSON.stringify({
      v: 6, phase: 'focus', mode: 'standard', status: 'overtime',
      targetSec: 1500, accumulatedMs: 0, segmentStartedAt: now - 28 * 60 * 1000,
      endsAt: now - 3 * 60 * 1000, overtimeChimed: true, startedDateKey: todayKey
    }));
    assert.equal(EP.restoreLiveTimer(), true);
    assert.equal(EP.runtime.timer.getState().phase, 'focus');
    assert.equal(EP.runtime.timer.getState().status, 'overtime');
    EP.runtime.timer.reset({ resetPhase: true });

    // 5) Partial Focus finish lands in rest:idle even when autoRest=true; full block honors autoRest=true + preserves statusMsg
    EP.runtime.store.getMutableState().config.autoRest = true;
    EP.dispatchTimer('START');
    patchTimer({ accumulatedMs: 12 * 60 * 1000 });
    patchTimer({ segmentStartedAt: Date.now() });
    assert.equal(EP.finishCurrentPhase(), true);
    assert.equal(EP.runtime.timer.getState().phase, 'rest');
    assert.equal(EP.runtime.timer.getState().status, 'idle'); // Partial finish does not force-run Rest timer
    EP.returnToFocusView();

    EP.dispatchTimer('START');
    patchTimer({ accumulatedMs: 25 * 60 * 1000 });
    patchTimer({ segmentStartedAt: Date.now() });
    assert.equal(EP.finishCurrentPhase(), true);
    assert.equal(EP.runtime.timer.getState().phase, 'rest');
    assert.equal(EP.runtime.timer.getState().status, 'running'); // Full block auto-starts Rest
    assert.ok(EP.runtime.timer.getState().statusMsg.includes('Focus block complete'));
    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.getMutableState().config.autoRest = false;

    // 6) Cross-midnight Focus -> Rest preserves lastLoggedDayKey for rating widget
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.dispatchTimer('START');
    patchTimer({ startedDateKey: yesterdayKey });
    patchTimer({ accumulatedMs: 25 * 60 * 1000 });
    patchTimer({ segmentStartedAt: Date.now() });
    assert.equal(EP.finishCurrentPhase(), true);
    assert.equal(EP.getRestRatingDayKey(), yesterdayKey);
    assert.equal(getMockEl('rest-rating-row').hidden, false);
    EP.setSessionRating(0, 5, EP.getRestRatingDayKey());
    assert.equal(at(EP.getInscribedFocusBlocks(EP.runtime.store.getMutableState().days[yesterdayKey]), 0).rating, 5);
    EP.runtime.timer.reset({ resetPhase: true });

    // 7) Partial-only & mixed analytics math (avgBlockMin excludes partials, partialCount, synthesis copy)
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.logFocusBlock(todayKey, 12, false, { isPartial: true, plannedMinutes: 25, ts: Date.now() - 3600000 });
    const insPart = EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 30);
    assert.equal(insPart.totalBlocks, 0);
    assert.equal(insPart.partialCount, 1);
    assert.equal(insPart.sourceMix.timer.count, 0);
    assert.equal(insPart.avgBlockMin, 0);
    assert.ok(insPart.synthesis.text.includes('partial focus logged'));

    EP.logFocusBlock(todayKey, 25, false, { isPartial: false, plannedMinutes: 25, ts: Date.now() });
    const insMix = EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 30);
    assert.equal(insMix.totalBlocks, 1);
    assert.equal(insMix.partialCount, 1);
    assert.equal(insMix.avgBlockMin, 25); // Not inflated to 37m!

    // 8) Shared timer helpers & backup import resets focusUi.intervalsOpen + restores timerInit copy
    assert.equal(EP.getFocusStep(10, -1), 1);
    assert.equal(EP.getFocusStep(10, 1), 5);
    // Discriminated FocusTimerState locks restDone === false; setRestActivityDone mutates only in Rest phase
    EP.setRestActivityDone(true);
    assert.equal(EP.runtime.timer.getState().restDone, false);
    assert.equal(EP.takeStandaloneRest(), true);
    EP.selectRestActivity(2);
    assert.equal(EP.runtime.timer.getState().selectedRestIdx, 2);
    EP.setRestActivityDone(true);
    assert.equal(EP.runtime.timer.getState().restDone, true);
    EP.runtime.ui.setFocusUiState({ intervalsOpen: true });
    const origConfirm = ctx.confirm;
    ctx.confirm = () => true;
    try {
      const cleanPayload = JSON.stringify(EP.buildBackupPayload(EP.createDefaultState()));
      assert.equal(await EP.applyBackupJsonText(cleanPayload), true);
      assert.equal(EP.runtime.ui.focusUi.intervalsOpen, false);
      assert.equal(EP.runtime.timer.getState().statusMsg, EP.getVoiceCopy(EP.runtime.store.getMutableState().config.voice).timerInit);
    } finally {
      ctx.confirm = origConfirm;
    }

    // 9) START/PAUSE/RESET invalidate Plan when activeBlockId or autoClaimedBead is active
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.setWorkspaceView('focus');
    EP.runtime.timer.reset({ resetPhase: true });
    const planSyncDay = EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({
      blocks: [{
        id: 'blk_plan_sync_bead', kind: 'focus', state: 'bead',
        goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
        intent: 'Auto claim sync', posture: 'seated', bucket: 'anytime', plannedMin: 20
      }]
    });
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.dispatchTimer('START'), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, 'blk_plan_sync_bead');
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.pauseTimer(), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.runtime.timer.reset({ resetPhase: true }), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    assert.ok(planSyncDay.blocks.some((b) => b.id === 'blk_plan_sync_bead'));
    // Regular non-staged Focus timer transitions also lazily invalidate 'plan'
    delete EP.runtime.store.getMutableState().days[todayKey];
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.dispatchTimer('START'), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.pauseTimer(), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.runtime.timer.reset({ resetPhase: true }), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);

    // 10) logFocusBlock() at MAX_BLOCKS_PER_DAY returns 0 without silently truncating tail, while still inscribing an existing planned block in place
    const capDayKey = EP.dateKeyOffset(todayKey, -12);
    const capG = at(EP.runtime.store.getMutableState().goals, 0);
    const capBlocks: Record<string, unknown>[] = Array.from({ length: EP.MAX_BLOCKS_PER_DAY - 1 }, (_, i) => ({
      id: `blk_cap_ins_${i}`, kind: 'focus', state: 'inscribed',
      goalId: capG.id, domainId: at(capG.domains, 0).id, intent: `Done ${i}`, posture: 'seated',
      plannedMin: 15, startAt: 1000 + i * 60000, endAt: 61000 + i * 60000, actualMin: 15, source: 'timer'
    }));
    capBlocks.push({
      id: 'blk_cap_tail_plan', kind: 'focus', state: 'anchored',
      goalId: capG.id, domainId: at(capG.domains, 0).id, intent: 'Tail planned block', posture: 'seated',
      plannedStartMin: 900, plannedMin: 25
    });
    EP.runtime.store.getMutableState().days[capDayKey] = EP.sanitizeDay({ blocks: capBlocks });
    assert.equal(EP.logFocusBlock(capDayKey, 25, false, { ts: Date.now() }), 0);
    assert.equal(must(EP.runtime.store.getMutableState().days[capDayKey]).blocks.length, EP.MAX_BLOCKS_PER_DAY);
    assert.equal(must(EP.runtime.store.getMutableState().days[capDayKey]).blocks.some((b) => b.id === 'blk_cap_tail_plan' && b.state === 'anchored'), true);
    assert.equal(EP.logFocusBlock(capDayKey, 25, false, { ts: Date.now(), blockId: blkId('blk_cap_tail_plan') }), 25);
    assert.equal(must(EP.runtime.store.getMutableState().days[capDayKey]).blocks.length, EP.MAX_BLOCKS_PER_DAY);
    assert.equal(must(EP.runtime.store.getMutableState().days[capDayKey]).blocks.find((b) => b.id === 'blk_cap_tail_plan')?.state, 'inscribed');

    // 11) restoreLiveTimer() on a MAX_BLOCKS_PER_DAY-capped day keeps LIVE_KEY in readonly, but clears LIVE_KEY & toasts when writable
    const capLiveNow = Date.now();
    const capLivePayload = JSON.stringify({
      v: 6, phase: 'focus', mode: 'standard', status: 'running',
      targetSec: 1500, accumulatedMs: 0, segmentStartedAt: capLiveNow - 40 * 60 * 1000,
      endsAt: capLiveNow - 15 * 60 * 1000, overtimeChimed: false, startedDateKey: capDayKey
    });
    EP.runtime.store.getMutableState().config.timerEndBehavior = 'auto';
    EP.runtime.timer.reset({ resetPhase: true });
    lsStore.set('ekagrapatta.v6.live', capLivePayload);
    withReadOnly(() => {
      assert.equal(EP.restoreLiveTimer(), false);
      assert.equal(lsStore.has('ekagrapatta.v6.live'), true);
    });
    assert.equal(EP.restoreLiveTimer(), false);
    assert.equal(lsStore.has('ekagrapatta.v6.live'), false);
    assert.equal(EP.runtime.timer.getState().status, 'idle');
    assert.ok(getMockEl('toast').textContent.includes(`Daily limit of ${EP.MAX_BLOCKS_PER_DAY}`));

    // 12) setDurations() clears timer.activeBlockId alongside overrideFocusMin (both unchanged & changed branches) and guards off-view Focus DOM, while stepFocus() keeps activeBlockId intact
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.setWorkspaceView('focus');
    assert.equal(EP.stageTimerForBlock(blkId('blk_staged_detach_1'), 45), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, 'blk_staged_detach_1');
    assert.equal(EP.stepFocus(1), true);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 50);
    assert.equal(EP.runtime.timer.getState().activeBlockId, 'blk_staged_detach_1');
    // stepDefaultFocus() (Interval Drawer -/+) steps default focusMin & detaches staged override cleanly
    assert.equal(EP.stepDefaultFocus(1), true);
    assert.equal(EP.runtime.store.getMutableState().config.focusMin, 30);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, null);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    assert.equal(EP.setDurations(25, 5), true);
    assert.equal(EP.stageTimerForBlock(blkId('blk_staged_detach_1'), 45), true);
    // Unchanged-default branch (25/5): clears both overrideFocusMin and activeBlockId
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.setDurations(25, 5), true);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, null);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    // Changed branch (30/5): clears activeBlockId and lazily marks focus/plan dirty when off-view
    assert.equal(EP.stageTimerForBlock(blkId('blk_staged_detach_2'), 45), true);
    EP.setWorkspaceView('insights');
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.setDurations(30, 5), true);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, null);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.setWorkspaceView('focus');

    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('31. Rest cue/overtime voice sync, silent readonly rest rotation, readonly actions, stepFocus & saveDomainRename sync', () => {
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.renderAll();

    // 1) stepFocus uses getFocusStep cleanly across 10m boundary
    EP.setDurations(15, 5);
    EP.stepFocus(-1);
    assert.equal(EP.runtime.store.getMutableState().config.focusMin, 10);
    EP.stepFocus(-1);
    assert.equal(EP.runtime.store.getMutableState().config.focusMin, 9);
    EP.stepFocus(1);
    assert.equal(EP.runtime.store.getMutableState().config.focusMin, 10);
    EP.stepFocus(1);
    assert.equal(EP.runtime.store.getMutableState().config.focusMin, 15);
    EP.setDurations(25, 5);

    // 2) #rest-status-line displays Rest overtime & voice-synced status without mutating hidden #status-line
    const focusMsgBefore = getMockEl('status-line').textContent;
    assert.equal(EP.takeStandaloneRest(), true);
    assert.equal(getMockEl('rest-status-line').textContent, EP.getRestCueText('calm', 5));
    assert.equal(getMockEl('status-line').textContent, focusMsgBefore); // Hidden focus line untouched
    EP.dispatchTimer('START');
    patchTimer({ accumulatedMs: 6 * 60 * 1000 });
    patchTimer({ segmentStartedAt: Date.now() });
    EP.tickTimer();
    assert.equal(EP.runtime.timer.getState().status, 'overtime');
    assert.equal(getMockEl('rest-status-line').textContent, EP.getVoiceCopy('calm').timerOvertimeRest);
    EP.setAppVoice('direct');
    assert.equal(getMockEl('rest-status-line').textContent, EP.getVoiceCopy('direct').timerOvertimeRest);
    EP.setAppVoice('calm');
    EP.runtime.timer.reset({ resetPhase: true });

    // 3) saveDomainRename refreshes active running Focus status line immediately
    const actGoal = at(EP.runtime.store.getMutableState().goals, 0);
    const actDom = at(actGoal.domains, 0);
    EP.ensureModalMounted('goal-manager-modal');
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: actGoal.id });
    EP.dispatchTimer('START');
    assert.ok(EP.runtime.timer.getState().statusMsg.includes(actDom.name));
    const origQuery = getMockEl('gm-domain-list').querySelector;
    const renInp02 = makeEl('', 'INPUT');
    renInp02.value = 'Deep Writing';
    getMockEl('gm-domain-list').querySelector = (sel) => (sel.includes('data-gm-rename-input') ? renInp02 : null);
    try {
      EP.saveDomainRename(actDom.id);
      assert.equal(actDom.name, 'Deep Writing');
      assert.ok(EP.runtime.timer.getState().statusMsg.includes('Deep Writing'));
    } finally {
      getMockEl('gm-domain-list').querySelector = origQuery;
    }
    EP.runtime.timer.reset({ resetPhase: true });

    // 4) Read-only mode: Take Rest & selectRestActivity stay silent (0 readonly toasts), takeaway input locked, actions return false
    let roHits = 0;
    const restoreRo02 = EP.runtime.storage.setReadOnlyListener(() => { roHits += 1; });
    try {
      withReadOnly(() => {
        assert.equal(EP.takeStandaloneRest(), true);
        EP.selectRestActivity(3);
        assert.equal(EP.runtime.timer.getState().selectedRestIdx, 3);
        assert.equal(roHits, 0); // Silent in-memory rotation, no spurious readonly error toast
        EP.renderRestView();
        EP.renderStageChrome();
        assert.equal(getMockEl('btn-rest-nudge-minus').disabled, true);
        assert.equal(getMockEl('btn-rest-nudge-plus').disabled, true);
        EP.returnToFocusView();

        const otherGoal = at(EP.runtime.store.getMutableState().goals, 1);
        const otherDom = at(at(EP.runtime.store.getMutableState().goals, 0).domains, 1);
        assert.equal(EP.activateGoal(otherGoal.id, false), false);
        assert.equal(EP.selectDomain(otherDom.id), false);
        assert.equal(EP.setPosture('standing'), false);
        assert.equal(EP.adjustFloor(1), false);
        assert.equal(EP.cycleDefaultWeekdayMode('1'), false);
      });
    } finally {
      restoreRo02();
    }
    EP.renderRestView();
    EP.renderStageChrome();

    // 5) Writable activateGoal / selectDomain return true
    const secondGoal = at(EP.runtime.store.getMutableState().goals, 1);
    assert.equal(EP.activateGoal(secondGoal.id, false), true);
    assert.equal(EP.runtime.store.getMutableState().workspace.activeGoalContextId, secondGoal.id);
    const secondDom = at(secondGoal.domains, 1);
    assert.equal(EP.selectDomain(secondDom.id), true);
    assert.equal(EP.runtime.store.getMutableState().workspace.activeDomainId, secondDom.id);

    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('32. Recovery overtime hero pulse, shuffleRestActivity, setSelectedGoalKind Insights sync & weekday mode cycle return', () => {
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.renderAll();

    // 1) Recovery Sprint crossing 00:00 sets .is-overtime alongside .is-recovery on #focus-hero-canvas (for dot pulse + terra clock)
    EP.launchRecoverySprint(10);
    patchTimer({ accumulatedMs: 11 * 60 * 1000 });
    patchTimer({ segmentStartedAt: Date.now() });
    EP.tickTimer();
    assert.equal(EP.runtime.timer.getState().status, 'overtime');
    assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-recovery'), true);
    assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-overtime'), true);
    assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-paused'), false);
    EP.pauseTimer();
    assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-paused'), true);
    EP.runtime.timer.reset({ resetPhase: true });

    // 2) shuffleRestActivity rotates index cleanly via timer/engine.ts
    EP.selectRestActivity(0);
    EP.shuffleRestActivity();
    assert.notEqual(EP.runtime.timer.getState().selectedRestIdx, 0);

    // 3) setSelectedGoalKind updates goal kind & returns false in readonly
    const g0Id = at(EP.runtime.store.getMutableState().goals, 0).id;
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: g0Id });
    assert.equal(EP.setSelectedGoalKind('track'), true);
    assert.equal(must(EP.runtime.store.getMutableState().goals.find((g) => g.id === g0Id)).kind, 'track');
    assert.equal(EP.setSelectedGoalKind('goal'), true);
    assert.equal(must(EP.runtime.store.getMutableState().goals.find((g) => g.id === g0Id)).kind, 'goal');

    // 4) cycleDefaultWeekdayMode returns false for invalid weekday key
    assert.equal(EP.cycleDefaultWeekdayMode(asRaw('99')), false);

    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('34. Unified stage UX: Zen naming, rest -1m/+1m nudges, voice cue sync, colon pulse state & configurable restRatingPrompt', () => {
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.renderAll();

    // 1) Zen mode naming & toggle
    assert.equal(getMockEl('focus-mode-label').textContent, 'Zen');
    EP.setFocusMode(true);
    assert.equal(getMockEl('focus-mode-label').textContent, 'Exit Zen');
    EP.setFocusMode(false);
    assert.equal(getMockEl('focus-mode-label').textContent, 'Zen');

    // 2) Clock colon pulse toggles .is-ticking strictly while running (not idle or paused)
    assert.equal(getMockEl('clock-display').classList.contains('is-ticking'), false);
    EP.dispatchTimer('START');
    assert.equal(getMockEl('clock-display').classList.contains('is-ticking'), true);
    EP.pauseTimer();
    assert.equal(getMockEl('clock-display').classList.contains('is-ticking'), false);
    EP.runtime.timer.reset({ resetPhase: true });

    // 3) Rest idle -1m/+1m nudges, bounds, live cool-down cue duration/voice sync & hide while active
    assert.equal(EP.takeStandaloneRest(), true);
    assert.equal(getMockEl('btn-rest-nudge-minus').hidden, false);
    assert.equal(getMockEl('btn-rest-nudge-plus').hidden, false);
    assert.equal(EP.stepRest(1), true);
    assert.equal(EP.runtime.store.getMutableState().config.restMin, 6);
    assert.ok(getMockEl('rest-status-line').textContent.includes('6 quiet minutes'));
    EP.setAppVoice('direct');
    assert.ok(getMockEl('rest-status-line').textContent.includes('Tolerate 6 quiet minutes'));
    EP.setAppVoice('calm');
    EP.setDurations(25, 1);
    assert.equal(getMockEl('btn-rest-nudge-minus').disabled, true);
    assert.equal(getMockEl('btn-rest-nudge-plus').disabled, false);
    assert.ok(getMockEl('rest-status-line').textContent.includes('1 quiet minute'));
    EP.setDurations(25, 60);
    assert.equal(getMockEl('btn-rest-nudge-plus').disabled, true);
    EP.setDurations(25, 5);
    EP.dispatchTimer('START');
    assert.equal(getMockEl('btn-rest-nudge-minus').hidden, true);
    assert.equal(getMockEl('btn-rest-nudge-plus').hidden, true);
    assert.equal(getMockEl('rest-clock-display').classList.contains('is-ticking'), true);
    EP.runtime.timer.reset({ resetPhase: true });

    // 4) Configurable restRatingPrompt preference (default true, persisted in extractMetaConfig & sanitizeState, hides strip when false)
    assert.equal(EP.createDefaultState().config.restRatingPrompt, true);
    assert.equal(EP.sanitizeState({ config: { restRatingPrompt: false } }).config.restRatingPrompt, false);
    assert.equal(EP.sanitizeState({}).config.restRatingPrompt, true);
    EP.logFocusBlock(todayKey, 25, false, { ts: Date.now() });
    EP.takeStandaloneRest();
    assert.equal(getMockEl('rest-rating-row').hidden, false);
    assert.equal(EP.setRestRatingPrompt(false), true);
    assert.equal(EP.extractMetaConfig(EP.runtime.store.getMutableState()).restRatingPrompt, false);
    assert.equal(getMockEl('rest-rating-row').hidden, true);
    assert.equal(EP.setRestRatingPrompt(true), true);
    assert.equal(getMockEl('rest-rating-row').hidden, false);

    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('35. Rest Ritual quiet card + Switch drawer & configurable Rest Rituals CRUD', () => {
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.renderAll();

    // 1) Default state keeps restActivities null (voice-linked) and Switch drawer collapsed
    assert.equal(EP.runtime.store.getMutableState().config.restActivities, null);
    assert.equal(EP.getRestActivities(EP.runtime.store.getMutableState()).length, 5);
    assert.equal(EP.runtime.ui.focusUi.restListOpen, false);
    assert.equal(getMockEl('rest-options-list').hidden, true);
    assert.equal(getMockEl('rest-switch-label').textContent, 'Switch (5)');

    // Voice switch updates voice-linked defaults (e.g. Water & Cool vs Water & Cold)
    EP.selectRestActivity(3);
    assert.equal(getMockEl('rest-featured-title').textContent, 'Water & Cool Face Splash');
    EP.setAppVoice('direct');
    assert.equal(getMockEl('rest-featured-title').textContent, 'Water & Cold Face Splash');
    EP.setAppVoice('calm');

    // 2) Toggling Option B inline Switch drawer opens & renders rows
    EP.runtime.ui.setFocusUiState({ restListOpen: true });
    EP.renderRestView();
    assert.equal(getMockEl('rest-options-list').hidden, false);
    assert.equal(getMockEl('rest-switch-caret').textContent, '▴');
    EP.runtime.ui.setFocusUiState({ restListOpen: false });
    EP.renderRestView();
    assert.equal(getMockEl('rest-options-list').hidden, true);

    // 3) Custom CRUD: add, edit (incl. title-only with empty desc), reorder, delete (min-1 guard) & clamping
    assert.equal(EP.mutateRestActivities((list) => [...list, { id: restId('balcony'), title: 'Balcony Air', desc: '' }], 'Added'), true);
    assert.equal(EP.getRestActivities(EP.runtime.store.getMutableState()).length, 6);
    assert.equal(getMockEl('rest-switch-label').textContent, 'Switch (6)');
    assert.equal(must(EP.extractMetaConfig(EP.runtime.store.getMutableState()).restActivities).length, 6);

    // Selecting custom title-only ritual hides empty desc node cleanly
    EP.selectRestActivity(5);
    assert.equal(getMockEl('rest-featured-title').textContent, 'Balcony Air');
    assert.equal(getMockEl('rest-featured-desc').hidden, true);

    // Deleting active last ritual clamps timer.selectedRestIdx & state.lastRestIdx safely
    assert.equal(EP.deleteRestActivity(restId('balcony')), true);
    assert.equal(EP.getRestActivities(EP.runtime.store.getMutableState()).length, 5);
    assert.ok(EP.runtime.timer.getState().selectedRestIdx >= 0 && EP.runtime.timer.getState().selectedRestIdx < 5);
    assert.equal(EP.runtime.store.getMutableState().local.lastRestIdx, EP.runtime.timer.getState().selectedRestIdx);

    // Reduce to 1 ritual: min-1 delete guard blocks removal, disables Switch & Shuffle, auto-collapses drawer
    assert.equal(EP.mutateRestActivities((list) => [at(list, 0)]), true);
    assert.equal(EP.getRestActivities(EP.runtime.store.getMutableState()).length, 1);
    assert.equal(EP.deleteRestActivity(at(EP.getRestActivities(EP.runtime.store.getMutableState()), 0).id), false);
    assert.equal(getMockEl('btn-toggle-rest-list').disabled, true);
    assert.equal(getMockEl('btn-shuffle-rest').disabled, true);
    assert.equal(getMockEl('rest-options-list').hidden, true);

    // Sanitization caps at MAX_REST_ACTIVITIES (12), deduplicates IDs, and clamps lastRestIdx
    const many = Array.from({ length: 15 }, (_, i) => ({ id: 'dup', title: `Ritual ${i + 1}`, desc: '' }));
    const cleanMany = must(EP.sanitizeRestActivities(many));
    assert.equal(cleanMany.length, EP.MAX_REST_ACTIVITIES);
    assert.equal(new Set(cleanMany.map((r) => r.id)).size, EP.MAX_REST_ACTIVITIES);
    const sClamped = EP.sanitizeState({ config: { restActivities: [{ id: 'only', title: 'Breathe' }] }, local: { lastRestIdx: 9 } });
    assert.equal(sClamped.local.lastRestIdx, 0);

    // 4) Reset back to voice default restores restActivities: null & 5 items
    assert.equal(EP.resetRestActivitiesToDefault(), true);
    assert.equal(EP.runtime.store.getMutableState().config.restActivities, null);
    assert.equal(EP.getRestActivities(EP.runtime.store.getMutableState()).length, 5);
    assert.equal(getMockEl('btn-toggle-rest-list').disabled, false);

    // 5) Read-only mode blocks mutations cleanly
    withReadOnly(() => {
      assert.equal(EP.mutateRestActivities((list) => [...list, { id: restId('x'), title: 'Blocked', desc: '' }]), false);
      assert.equal(EP.deleteRestActivity(restId('pace')), false);
      assert.equal(EP.resetRestActivitiesToDefault(), false);
    });

    // 6) va109: stepRest() preserves staged Focus block, and restoreLiveTimer() preserves restTitle & handles rest cap rejection
    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setState(EP.createDefaultState());
    const today109 = EP.localDateKey();
    EP.runtime.store.setActiveDateKey(today109);
    EP.runtime.store.getMutableState().days[today109] = EP.sanitizeDay({
      blocks: [{
        id: 'blk_keep_on_rest_step', kind: 'focus', state: 'anchored',
        goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
        intent: 'Stay staged', plannedStartMin: 600, plannedMin: 45
      }]
    });
    assert.equal(EP.stageTimerForBlock(blkId('blk_keep_on_rest_step'), 45), true);
    assert.equal(EP.stepRest(1), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, 'blk_keep_on_rest_step');
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 45);
    // Clamped stepRest at min bound (1) must also preserve staged Focus block
    EP.setDurations(25, 1, { preserveStaged: true });
    assert.equal(EP.stepRest(-1), false);
    assert.equal(EP.runtime.timer.getState().activeBlockId, 'blk_keep_on_rest_step');
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 45);
    // Explicit Focus+Rest preset (25/5 when config is 25/1) must detach staged Focus block
    assert.equal(EP.setDurations(25, 5), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, null);
    EP.runtime.timer.reset({ resetPhase: true });

    const cappedRestBlocks = Array.from({ length: EP.MAX_BLOCKS_PER_DAY }, (_, i) => ({
      id: `rc_${i}`, kind: 'focus', state: 'inscribed',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      plannedMin: 25, startAt: Date.now() - (i + 2) * 60000, endAt: Date.now() - (i + 1) * 60000, actualMin: 1, source: 'timer'
    }));
    EP.runtime.store.getMutableState().days[today109] = EP.sanitizeDay({ blocks: cappedRestBlocks });
    EP.setTimerEndBehavior('auto');
    lsStore.set(EP.storageScope.liveKey, JSON.stringify({
      v: EP.SCHEMA_VERSION, phase: 'rest', mode: 'standard', status: 'running',
      targetSec: 300, accumulatedMs: 0, segmentStartedAt: Date.now() - 400000,
      endsAt: Date.now() - 100000, startedDateKey: today109, restTitle: 'Balcony Air'
    }));
    assert.equal(EP.restoreLiveTimer(), false);
    assert.equal(lsStore.has(EP.storageScope.liveKey), false);
    assert.equal(EP.runtime.timer.getState().phase, 'focus');

    // Non-capped rest recovery preserves original restTitle even when current selectedRestIdx changed
    EP.runtime.store.getMutableState().days[today109] = EP.sanitizeDay({ blocks: [] });
    patchTimer({ selectedRestIdx: 0 });
    lsStore.set(EP.storageScope.liveKey, JSON.stringify({
      v: EP.SCHEMA_VERSION, phase: 'rest', mode: 'standard', status: 'running',
      targetSec: 300, accumulatedMs: 0, segmentStartedAt: Date.now() - 400000,
      endsAt: Date.now() - 100000, startedDateKey: today109, restTitle: 'Balcony Air'
    }));
    assert.equal(EP.restoreLiveTimer(), true);
    const recRest = must(must(EP.runtime.store.getMutableState().days[today109]).blocks.find((b) => b.kind === 'rest'));
    assert.equal(recRest?.intent, 'Balcony Air');

    // Running Rest ritual switch updates live.restTitle immediately
    EP.runtime.timer.reset({ resetPhase: true });
    patchTimer({ phase: 'rest' });
    EP.dispatchTimer('START');
    EP.selectRestActivity(2);
    const chosenRestTitle = at(EP.getRestActivities(EP.runtime.store.getMutableState()), 2).title;
    assert.equal(JSON.parse(must(lsStore.get(EP.storageScope.liveKey))).restTitle, chosenRestTitle);

    // Reloading while Rest is still active re-aligns timer.selectedRestIdx to live.restTitle (and keeps LIVE_KEY restTitle intact) even if lastRestIdx differs
    const savedLiveRest = must(lsStore.get(EP.storageScope.liveKey));
    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.getMutableState().local.lastRestIdx = 0;
    patchTimer({ selectedRestIdx: 0 });
    lsStore.set(EP.storageScope.liveKey, savedLiveRest);
    assert.equal(EP.restoreLiveTimer(), true);
    assert.equal(EP.runtime.timer.getState().phase, 'rest');
    assert.equal(EP.runtime.timer.getState().selectedRestIdx, 2);
    assert.equal(JSON.parse(must(lsStore.get(EP.storageScope.liveKey))).restTitle, chosenRestTitle);

    // R-3 & R-4: Midnight rollover during idle START or idle selectRestActivity clears yesterday's staged block cleanly
    const yestTimerKey = EP.dateKeyOffset(today109, -1);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setActiveDateKey(yestTimerKey);
    assert.equal(EP.stageTimerForBlock(blkId('blk_yest_r3'), 45), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, blkId('blk_yest_r3'));
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, 45);
    assert.equal(EP.dispatchTimer('START'), true);
    assert.equal(EP.runtime.store.getActiveDateKey(), today109);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, null);
    assert.equal(EP.runtime.timer.getState().targetSec, EP.runtime.store.getMutableState().config.focusMin * 60);

    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setActiveDateKey(yestTimerKey);
    assert.equal(EP.stageTimerForBlock(blkId('blk_yest_r4'), 50), true);
    EP.selectRestActivity(2);
    // Idle buildTimerState() must NOT eagerly trigger midnight rollover side-effects
    assert.equal(EP.runtime.timer.getState().selectedRestIdx, 2);
    assert.equal(EP.runtime.timer.getState().activeBlockId, blkId('blk_yest_r4'));
    EP.checkMidnightRollover(false);
    assert.equal(EP.runtime.timer.getState().activeBlockId, null);
    assert.equal(EP.runtime.timer.getState().overrideFocusMin, null);

    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });
}
