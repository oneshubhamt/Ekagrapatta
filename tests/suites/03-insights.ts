import type { GoalRecord } from '../../src/ts/types/index.ts';
import { asRaw, at, iso, must, ruleId } from '../types.ts';
import type { SuiteContext } from '../types.ts';
/**
 * Ekagra Patta — Behavioral Suite: Longitudinal Insights, Weekly Recap, Usual Band, Focus Quality & Rollover
 */
export function registerSuite({ test, assert, EP, ctx, getMockEl, makeEl }: SuiteContext): void {
  test('4. computeInsights empty state has zero NaN and calm building defaults', () => {
    const s = EP.createDefaultState();
    const ins = EP.computeInsights(s, '30d', iso('2026-12-19'), 90);
    assert.equal(ins.totalMinutes, 0);
    assert.equal(ins.usualBand.ready, false);
    assert.equal(ins.usualBand.sampleDays, 0);
    assert.equal(ins.focusQuality.ratedCount, 0);
    assert.equal(ins.focusQuality.avgRating, null);
    assert.equal(ins.weeklyRecap.thisWeek.floorsMet, 0);
    assert.equal(ins.last14Days.length, 14);
    assert.ok(ins.synthesis.text.length > 0);
    // Engaged day with 0 blocks (guardrails checked only) still yields non-empty synthesis
    s.days[iso('2026-12-19')] = EP.sanitizeDay({ friction: { bed_out: true }, blocks: [] });
    const insEngaged = EP.computeInsights(s, '30d', iso('2026-12-19'), 90);
    assert.equal(insEngaged.engagedDays, 1);
    assert.ok(insEngaged.synthesis.text.includes('Workspace cues active'));
    s.config.voice = 'direct';
    const insDirect = EP.computeInsights(s, '30d', iso('2026-12-19'), 90);
    assert.ok(insDirect.synthesis.text.includes('Guardrails active'));
    // Orphaned historical friction keys (removed rules) do NOT inflate active cue counts, engagedDays, or Habit Correlations
    const sOrph = EP.createDefaultState();
    sOrph.config.frictionRules = [{ id: ruleId('cue_keep'), text: 'Keep' }, { id: ruleId('cue_keep2'), text: 'Keep 2' }];
    sOrph.days[iso('2026-12-19')] = EP.sanitizeDay({ friction: { deleted_rule_1: true, deleted_rule_2: true, deleted_rule_3: true }, blocks: [] });
    const insOrph = EP.computeInsights(sOrph, '30d', iso('2026-12-19'), 90);
    assert.equal(insOrph.engagedDays, 0);
    assert.equal(insOrph.synthesis.text.includes('Workspace cues active'), false);
    assert.ok(insOrph.synthesis.text.includes('Quiet rear-view mirror ready'));
    assert.equal(insOrph.correlations.highFric.days, 0);
    assert.equal(insOrph.correlations.lowFric.days, 0);
    // Even on an active focus day, removed friction rules do not push the day into highFric correlations
    const gOrph = at(sOrph.goals, 0);
    const endOrph = new Date('2026-12-19T10:00:00').getTime();
    sOrph.days[iso('2026-12-19')] = EP.sanitizeDay({
      friction: { deleted_rule_1: true, deleted_rule_2: true, deleted_rule_3: true },
      blocks: [{
        id: 'blk_orph_1', kind: 'focus', state: 'inscribed',
        goalId: gOrph.id, domainId: at(gOrph.domains, 0).id,
        plannedMin: 25, startAt: endOrph - 1500000, endAt: endOrph, actualMin: 25, posture: 'seated', source: 'timer'
      }]
    });
    sOrph.clock.seq += 1;
    const insOrphBlk = EP.computeInsights(sOrph, '30d', iso('2026-12-19'), 90);
    assert.equal(insOrphBlk.engagedDays, 1);
    assert.equal(insOrphBlk.correlations.highFric.days, 0);
    assert.equal(insOrphBlk.correlations.lowFric.days, 1);
  });

  test('5. computeInsights Weekly Recap, 14d Usual Band (p25-p75), and Focus Quality', () => {
    const s = EP.createDefaultState();
    const g = at(s.goals, 0);
    const d0 = at(g.domains, 0);
    const sample: Array<[string, number, number, number, boolean, number, 'seated' | 'standing', number]> = [
      ['2026-12-06', 60, 2, 4, true, 3, 'seated', 9],
      ['2026-12-08', 80, 3, 4, false, 2, 'seated', 15],
      ['2026-12-10', 100, 4, 4, true, 4, 'standing', 9],
      ['2026-12-12', 120, 4, 4, true, 5, 'standing', 9],
      ['2026-12-14', 90, 3, 4, true, 4, 'seated', 11],
      ['2026-12-15', 110, 4, 4, true, 5, 'standing', 9],
      ['2026-12-16', 120, 4, 4, true, 4, 'standing', 9],
      ['2026-12-18', 140, 5, 4, true, 5, 'standing', 9],
      ['2026-12-19', 150, 5, 4, true, 5, 'seated', 11]
    ];
    for (const [k, mins, blocks, floor, napFree, rating, posture, hr] of sample) {
      const endAt = new Date(`${k}T${String(hr).padStart(2, '0')}:15:00`).getTime();
      const baseMin = Math.floor(mins / blocks);
      const rem = mins - baseMin * blocks;
      const dayBlocks = Array.from({ length: blocks }, (_, idx) => {
        const m = baseMin + (idx === 0 ? rem : 0);
        return {
          id: `blk_${k}_${idx}`, kind: 'focus', state: 'inscribed',
          goalId: g.id, domainId: d0.id, intent: 'Drill', posture,
          plannedMin: m, startAt: endAt - m * 60000, endAt: endAt + idx * 1000,
          actualMin: m, source: 'timer', rating: idx === 0 ? rating : null
        };
      });
      s.days[iso(k)] = EP.sanitizeDay({
        floorLocked: { value: floor, unit: 'blocks' }, napFree, headline: `Headline ${k}`, blocks: dayBlocks
      });
    }
    const ins = EP.computeInsights(s, '30d', iso('2026-12-19'), 90);
    assert.equal(ins.weeklyRecap.thisWeek.minutes, 610);
    assert.equal(ins.weeklyRecap.prevWeek.minutes, 360);
    assert.equal(ins.weeklyRecap.deltaMinutes, 250);
    assert.equal(ins.weeklyRecap.thisWeek.floorsMet, 4);
    assert.equal(ins.weeklyRecap.prevWeek.floorsMet, 2);
    assert.equal(ins.weeklyRecap.deltaFloors, 2);
    assert.equal(ins.usualBand.ready, true);
    assert.equal(ins.usualBand.sampleDays, 9);
    assert.equal(ins.usualBand.p25, 90);
    assert.equal(ins.usualBand.p50, 110);
    assert.equal(ins.usualBand.p75, 120);
    assert.equal(ins.usualBand.status, 'above');
    assert.equal(ins.focusQuality.ratedCount, 9);
    // Raw averages with ratingCount >= 2: 10:00–12:00 (4.5, n=2) > 08:00–10:00 (4.3, n=6).
    assert.equal(must(ins.focusQuality.bestHour).span, '10:00–12:00');
    assert.equal(ins.focusQuality.byPosture.standing.count, 5);
    assert.equal(ins.focusQuality.byNap.napTaken.count, 1);
  });

  test('9. Insights: single-target drift, New vs Stale, weekdayProfile, domain quality, synthesis', () => {
    const s = EP.createDefaultState();
    const parked = at(s.goals, 2);
    const pDom = at(parked.domains, 0);
    const endAt = new Date('2026-12-19T14:30:00').getTime();
    s.days[iso('2026-12-19')] = EP.sanitizeDay({
      dayMode: 'standard', napFree: true,
      headline: 'Quick chapter skim',
      blocks: [{
        id: 'blk_drift_1', kind: 'focus', state: 'inscribed',
        goalId: parked.id, domainId: pDom.id,
        intent: 'Reading skim', plannedMin: 15, startAt: endAt - 15 * 60000, endAt,
        actualMin: 15, posture: 'standing', source: 'timer', rating: 4
      }]
    });
    const ins = EP.computeInsights(s, '30d', iso('2026-12-19'), 90);
    assert.equal(ins.avgBlockMin, 15);
    assert.equal(ins.sourceMix.timer.count, 1);
    assert.equal(ins.synthesis.tone, 'terra');
    assert.ok(ins.synthesis.text.includes('parked targets'));
    assert.equal(ins.staleness.every((d) => d.isUnstarted && !d.isStale), true);
    assert.equal(ins.recentHeadlines.length, 1);
    assert.equal(at(ins.recentHeadlines, 0).headline, 'Quick chapter skim');
    assert.equal(ins.focusQuality.byDomain.length, 1);
    assert.equal(at(ins.focusQuality.byDomain, 0).avgRating, 4);
    assert.equal(ins.weekdayProfile.length, 7);
    const sat = must(ins.weekdayProfile.find((w) => w.key === '6'));
    assert.equal(sat.avgMinutes, 15);
  });

  test('13. Midnight rollover clears chart pins & roving focus helper', () => {
    EP.runtime.ui.setInsightsFilters({ selectedHeatKey: iso('2026-12-18') });
    EP.runtime.ui.setInsightsFilters({ pinnedBaseKey: iso('2026-12-18') });
    EP.runtime.ui.setInsightsFilters({ pinnedRhythmKey: '4' });
    EP.runtime.store.setActiveDateKey(iso('2020-01-01'));
    EP.checkMidnightRollover();
    assert.equal(EP.runtime.ui.insightsUi.selectedHeatKey, null);
    assert.equal(EP.runtime.ui.insightsUi.pinnedBaseKey, null);
    assert.equal(EP.runtime.ui.insightsUi.pinnedRhythmKey, null);

    const tabs = [makeEl('a'), makeEl('b'), makeEl('c')];
    const attrs = tabs.map((t) => {
      const map: Record<string, string | number | boolean> = {};
      t.setAttribute = (k, v) => { map[k] = v; };
      t.focus = () => { map['_focused'] = true; };
      return map;
    });
    EP.setRovingFocus(asRaw<HTMLElement[]>(tabs), 99, true);
    assert.equal(at(attrs, 0)['tabindex'], '-1');
    assert.equal(at(attrs, 1)['tabindex'], '-1');
    assert.equal(at(attrs, 2)['tabindex'], '0');
    assert.equal(at(attrs, 2)['_focused'], true);
  });

  test('27. Module-aware Insights synthesis, Settings disabled states & warning-only #storage-pill lifecycle', async () => {
    // 1) Synthesis respects railModules.cues (0 blocks) & railModules.sleep (nap-free clause falls through to sharpest focus hour)
    const s0 = EP.createDefaultState();
    s0.days[iso('2026-12-19')] = EP.sanitizeDay({ friction: { bed_out: true }, blocks: [] });
    s0.device.railModules = { posture: true, cues: false, sleep: true };
    const insNoCues = EP.computeInsights(s0, '30d', iso('2026-12-19'), 90);
    assert.equal(insNoCues.synthesis.text.includes('Workspace cues active'), false);
    assert.ok(insNoCues.synthesis.text.includes('Quiet rear-view mirror ready'));

    const sHeadlineOnly = EP.createDefaultState();
    sHeadlineOnly.days[iso('2026-12-19')] = EP.sanitizeDay({ headline: 'Just reflecting', blocks: [] });
    const insHeadlineOnly = EP.computeInsights(sHeadlineOnly, '30d', iso('2026-12-19'), 90);
    assert.equal(insHeadlineOnly.synthesis.text.includes('Workspace cues active'), false);

    const sSleep = EP.createDefaultState();
    const g = at(sSleep.goals, 0);
    const d0 = at(g.domains, 0);
    const mkBlk = (id: string, endAt: number, rating: number | null) => ({ id, kind: 'focus', state: 'inscribed', goalId: g.id, domainId: d0.id, plannedMin: 25, startAt: endAt - 1500000, endAt, actualMin: 25, posture: 'seated', source: 'timer', rating });
    const ts17 = new Date(2026, 11, 17, 15, 0).getTime();
    const ts9 = new Date(2026, 11, 18, 9, 15).getTime();
    const ts9b = new Date(2026, 11, 19, 9, 30).getTime();
    sSleep.days[iso('2026-12-17')] = EP.sanitizeDay({ napFree: false, blocks: [mkBlk('b17a', ts17, 2)] });
    sSleep.days[iso('2026-12-18')] = EP.sanitizeDay({ napFree: true, blocks: [mkBlk('b18a', ts9, 5), mkBlk('b18b', ts9 + 1800000, null), mkBlk('b18c', ts9 + 3600000, null)] });
    sSleep.days[iso('2026-12-19')] = EP.sanitizeDay({ napFree: true, blocks: [mkBlk('b19a', ts9b, 5), mkBlk('b19b', ts9b + 1800000, null), mkBlk('b19c', ts9b + 3600000, null)] });
    const insSleepOn = EP.computeInsights(sSleep, '30d', iso('2026-12-19'), 90);
    assert.ok(insSleepOn.synthesis.text.includes('nap-free days average'));
    sSleep.device.railModules = { posture: true, cues: true, sleep: false };
    const insSleepOff = EP.computeInsights(sSleep, '30d', iso('2026-12-19'), 90);
    assert.equal(insSleepOff.synthesis.text.includes('nap-free'), false);
    assert.ok(insSleepOff.synthesis.text.includes('sharpest focus around'));

    // 2) Settings disables Auto/Open/Collapsed & hides #settings-cues-body when cues/all modules are off
    const sMod = EP.createDefaultState();
    sMod.device.railState = 'open';
    sMod.device.railModules = { posture: false, cues: false, sleep: false };
    EP.runtime.store.setState(sMod);
    EP.openSettingsModal('prefs');
    assert.equal(getMockEl('btn-rail-auto').disabled, true);
    assert.equal(getMockEl('btn-rail-open').disabled, true);
    assert.equal(getMockEl('btn-rail-collapsed').disabled, true);
    assert.ok(getMockEl('settings-rail-note').textContent.includes('All optional modules are off'));
    assert.equal(getMockEl('settings-cues-body').hidden, true);
    assert.equal(getMockEl('btn-toggle-settings-cues').disabled, true);
    assert.equal(getMockEl('settings-cues-hidden-note').hidden, false);
    EP.setRailModule('cues', true);
    assert.equal(getMockEl('btn-rail-auto').disabled, false);
    assert.equal(getMockEl('btn-toggle-settings-cues').disabled, false);
    assert.equal(getMockEl('settings-cues-hidden-note').hidden, true);
    assert.equal(getMockEl('settings-cues-body').hidden, true); // collapsed by default until expanded
    EP.runtime.ui.setSettingsUiState({ cuesOpen: true });
    EP.renderSettingsModal();
    assert.equal(getMockEl('settings-cues-body').hidden, false);
    EP.closeModal('settings-modal');

    // 3) Warning-only #storage-pill runtime lifecycle: unavailable (warn=true) -> healthy IDB (warn=false) -> readonly newer DB (warn=true)
    delete ctx.indexedDB;
    await EP.runtime.storage.hydrate();
    assert.equal(EP.runtime.storage.getMode(), 'unavailable');
    assert.equal(getMockEl('storage-pill').hidden, false);
    assert.equal(getMockEl('storage-pill').classList.contains('is-warn'), true);
    EP.openDataModal(false);
    assert.ok(getMockEl('data-storage-status').textContent.includes('In-Memory Only'));
    EP.closeModal('data-modal');

    const makeMockIdb = (metaMap: Record<string, unknown>, goalsRec: GoalRecord[] = []) => {
      let connRef: { onversionchange?: () => void } | null = null;
      const api = {
        open() {
          const req: { result?: unknown; onsuccess?: () => void } = {};
          const conn: {
            onversionchange?: () => void;
            objectStoreNames: { contains: () => boolean };
            createObjectStore: () => Record<string, unknown>;
            close: () => void;
            transaction: () => unknown;
          } = {
            objectStoreNames: { contains: () => true },
            createObjectStore() { return {}; },
            close() {},
            transaction() {
              const tx: { objectStore?: (name: string) => unknown; oncomplete?: () => void } = {};
              const mkStore = (name: string) => ({
                get(k: string) { return { result: name === 'meta' ? (metaMap[k] || null) : null }; },
                getAll() { return { result: name === 'goals' ? goalsRec : [] }; },
                put() {},
                clear() {}
              });
              tx.objectStore = mkStore;
              setImmediate(() => { if (tx.oncomplete) tx.oncomplete(); });
              return tx;
            }
          };
          connRef = conn;
          setImmediate(() => {
            req.result = conn;
            if (req.onsuccess) req.onsuccess();
          });
          return req;
        }
      };
      return { api, closeConn: () => { if (connRef?.onversionchange) connRef.onversionchange(); } };
    };

    const healthyBase = EP.createDefaultState();
    const healthyMock = makeMockIdb({ clock: EP.extractMetaClock(healthyBase), config: EP.extractMetaConfig(healthyBase), workspace: EP.extractMetaWorkspace(healthyBase), local: EP.extractMetaLocal(healthyBase) }, healthyBase.goals);
    ctx.indexedDB = healthyMock.api;
    await EP.runtime.storage.hydrate();
    assert.equal(EP.runtime.storage.getMode(), 'idb');
    assert.equal(getMockEl('storage-pill').hidden, true);
    assert.equal(getMockEl('storage-pill').classList.contains('is-warn'), false);
    assert.ok(getMockEl('data-storage-status').textContent.includes('IndexedDB'));
    healthyMock.closeConn();

    const newerMock = makeMockIdb({ clock: { key: 'clock', version: EP.SCHEMA_VERSION + 1 } }, healthyBase.goals);
    ctx.indexedDB = newerMock.api;
    await EP.runtime.storage.hydrate();
    assert.equal(EP.runtime.storage.getMode(), 'readonly');
    assert.equal(getMockEl('storage-pill').hidden, false);
    assert.equal(getMockEl('storage-pill').classList.contains('is-warn'), true);
    assert.ok(getMockEl('data-storage-status').textContent.includes('Read-Only'));
    newerMock.closeConn();

    // Restore clean environment
    delete ctx.indexedDB;
    await EP.runtime.storage.hydrate();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('53a. Pass B4 Insights Synergy: Planned-vs-Actual calibration, Energy Tide integration & multi-track accent attribution', () => {
    const s = EP.createDefaultState();
    const todayKey = EP.localDateKey();
    const yestKey = EP.dateKeyOffset(todayKey, -1);
    const g0 = at(s.goals, 0);
    const t1 = at(s.goals, 1);
    t1.status = 'active';

    const yestBase = must(EP.parseIsoDate(yestKey)).getTime();
    s.days[yestKey] = EP.sanitizeDay({
      blocks: [
        {
          id: 'blk_pa_1', kind: 'focus', state: 'inscribed',
          goalId: g0.id, domainId: at(g0.domains, 0).id, intent: 'Draft proof',
          posture: 'seated', bucket: null, plannedStartMin: 540, plannedMin: 25,
          startAt: yestBase + 545 * 60000, endAt: yestBase + 575 * 60000,
          actualMin: 30, source: 'timer', rating: 5
        },
        {
          id: 'blk_pa_left', kind: 'focus', state: 'anchored',
          goalId: g0.id, domainId: at(g0.domains, 0).id, intent: 'Unstarted slot',
          posture: 'seated', bucket: null, plannedStartMin: 900, plannedMin: 25
        },
        {
          id: 'blk_pa_bead_past', kind: 'focus', state: 'bead',
          goalId: g0.id, domainId: at(g0.domains, 0).id, intent: 'Guilt-free floating bead',
          posture: 'seated', bucket: 'afternoon', plannedStartMin: null, plannedMin: 25
        },
        {
          id: 'blk_pa_rest', kind: 'rest', state: 'inscribed',
          intent: 'Walk', plannedMin: 5,
          startAt: yestBase + 575 * 60000, endAt: yestBase + 580 * 60000,
          actualMin: 5, source: 'timer'
        }
      ]
    });

    const todayBase = must(EP.parseIsoDate(todayKey)).getTime();
    s.days[todayKey] = EP.sanitizeDay({
      blocks: [
        {
          id: 'blk_pa_2', kind: 'focus', state: 'inscribed',
          goalId: t1.id, domainId: at(t1.domains, 0).id, intent: 'Book chapter',
          posture: 'standing', bucket: null, plannedStartMin: null, plannedMin: 25,
          startAt: todayBase + 600 * 60000, endAt: todayBase + 625 * 60000,
          actualMin: 25, source: 'timer', rating: 4
        }
      ]
    });

    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(todayKey);
    const ins = EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 30);
    assert.equal(ins.plannedActual.inscribedCount, 2);
    assert.equal(ins.plannedActual.plannedMinutes, 50);
    assert.equal(ins.plannedActual.actualMinutes, 55);
    assert.equal(ins.plannedActual.varianceMinutes, 5);
    assert.equal(ins.plannedActual.completionRatioPct, 110);
    assert.equal(ins.plannedActual.overtimeCount, 1);
    assert.equal(ins.plannedActual.overtimeMinutes, 5);
    assert.equal(ins.plannedActual.sketchedDone, 1);
    assert.equal(ins.plannedActual.sketchedPendingPast, 1);
    assert.equal(ins.plannedActual.sketchedAdherencePct, 50);
    assert.equal(ins.plannedActual.avgStartShiftMin, 5);
    assert.equal(ins.plannedActual.restBlocksCount, 1);
    assert.equal(ins.plannedActual.restMinutesTotal, 5);
    assert.equal(ins.energyTide.peakHour, 9);
    assert.equal(ins.goalAlloc.find((g) => g.id === t1.id)?.accentToken, 'slate');

    EP.setWorkspaceView('insights');
    EP.renderInsightsView();
    assert.equal(getMockEl('ins-pa-pill').textContent, '110% of planned');
    assert.equal(getMockEl('ins-pa-callout').hidden, false);
    assert.ok(getMockEl('ins-tod-callout').textContent.includes('Energy Tide peaks around 09:00'));
    assert.equal(getMockEl('ins-goal-callout').className, 'ins-callout is-sage');

    // Pure renderers fall back cleanly to default readouts for stale pinned keys without mutating insightsUi mid-render
    const emptyDayKey = EP.dateKeyOffset(todayKey, -5);
    EP.runtime.ui.setInsightsFilters({ rhythmTab: 'hour', pinnedBaseKey: emptyDayKey, pinnedRhythmKey: '0' }); // 00:00–02:00 bucket has 0 focus & 0 recovery
    EP.renderInsightsView();
    assert.equal(EP.runtime.ui.insightsUi.pinnedBaseKey, emptyDayKey);
    assert.equal(EP.runtime.ui.insightsUi.pinnedRhythmKey, '0');
    assert.ok(getMockEl('ins-tod-readout').textContent.includes('08:00–10:00') || getMockEl('ins-tod-readout').textContent.includes('10:00–12:00'));
    EP.setInsightsRhythmTab('weekday');
    assert.equal(EP.runtime.ui.insightsUi.pinnedRhythmKey, null);
    const zeroWd = ins.weekdayProfile.find((w) => w.avgMinutes === 0);
    if (zeroWd) {
      EP.runtime.ui.setInsightsFilters({ pinnedRhythmKey: zeroWd.key });
      EP.renderInsightsView();
      assert.equal(EP.runtime.ui.insightsUi.pinnedRhythmKey, zeroWd.key);
      assert.notEqual(getMockEl('ins-tod-readout').textContent, '');
    }
    EP.setInsightsRhythmTab('hour');
    EP.runtime.ui.setInsightsFilters({ pinnedBaseKey: null });

    EP.setWorkspaceView('focus');
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });
}
