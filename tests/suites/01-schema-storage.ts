import type {
  CalendarEvent,
  GoalRecord,
  IsoDateKey,
  NoteKey,
  NoteRecord,
  PersistedDayRecord,
  TimerStartedMessage
} from '../../src/ts/types/index.ts';
import { asBead, asInscribed, asRaw, asTrack, at, blkId, evtId, goalId, iso, must, noteKey, ruleId } from '../types.ts';
import type { BlockLifecyclePayload, MockBroadcastChannelInstance, SuiteContext } from '../types.ts';

interface MockIdbEnv {
  now: number;
  recentKey: IsoDateKey;
  oldHistoryKey: IsoDateKey;
  morningTs: number;
  idbStores: {
    meta: Map<string, Record<string, unknown>>;
    goals: Map<string, GoalRecord>;
    days: Map<string, PersistedDayRecord>;
    calendar: Map<string, CalendarEvent>;
    notes: Map<string, NoteRecord>;
  };
  counters: {
    dbOpens: number;
    goalClears: number;
    notesReads: number;
    noteKeyReads: number;
    noteSingleReads: number;
    noteCursorReads: number;
  };
  flags: {
    failNextNoteTx: boolean;
    failNextCoreTx: boolean;
    failNextOlderDaysTx: boolean;
    failNextClosedTx: boolean;
    failNextClosedReadTx: boolean;
    failNextLostConnAbortTx: boolean;
    failNextLostConnUnknownTx: boolean;
    failNextGenericAbortTx: boolean;
    failNoteReads: boolean;
    failNoteKeyReads: boolean;
  };
  metaPuts: string[];
  scheduledTimers: Array<{ id: number; fn: (...args: unknown[]) => void; ms: number | undefined; cleared: boolean }>;
}
/**
 * Ekagra Patta — Behavioral Suite: Schema v6, Pure IDB, noteRepo (LRU + Cursor), Backups, CSV & Notes Caps
 */
export function registerSuite({ test, assert, deepEq, withReadOnly, patchTimer, EP, ctx, lsStore, getMockEl }: SuiteContext): void {
  test("1. Version lock: APP_VERSION='a185', SCHEMA_VERSION=6, NOTE_CACHE_MAX=32, MAX_NOTES=5000, DAYS_BOOT_WINDOW_DAYS=90, ENERGY_TIDE_WINDOW_DAYS=90, OLDER_DAYS_CHUNK_SIZE=60, MAX_CALENDAR_EVENTS=2000", () => {
    assert.equal(EP.APP_VERSION, 'a185');
    assert.equal(EP.MAX_NOTES, 5000);
    assert.equal(EP.SCHEMA_VERSION, 6);
    assert.equal(EP.NOTE_CACHE_MAX, 32);
    assert.equal(EP.DAYS_BOOT_WINDOW_DAYS, 90);
    assert.equal(EP.ENERGY_TIDE_WINDOW_DAYS, 90);
    assert.equal(EP.OLDER_DAYS_CHUNK_SIZE, 60);
    assert.equal(EP.MAX_CALENDAR_EVENTS, 2000);
    // Parameterized StorageScope: default guest scope matches legacy keys; named profiles isolate IDB, live timer, Web Lock & BroadcastChannel while sharing devicePrefsKey
    assert.equal(EP.runtime.storage.getScope(), EP.storageScope);
    assert.equal(EP.storageScope.profileId, '');
    assert.equal(EP.storageScope.dbName, 'ekagrapatta_db');
    assert.equal(EP.storageScope.liveKey, 'ekagrapatta.v6.live');
    assert.equal(EP.storageScope.devicePrefsKey, 'ekagrapatta.v6.device');
    assert.equal(EP.storageScope.lockName, EP.STORAGE_LOCK_NAME);
    assert.equal(EP.storageScope.syncChannelName, EP.SYNC_CHANNEL_NAME);
    // Injectable status & notice callbacks keep storage engine DOM-free and restore cleanly
    const seenStatuses: Array<{ label: string; warn: boolean }> = [];
    const seenNotices: string[] = [];
    const restoreStatus = EP.runtime.storage.setStatusListener((label, warn) => seenStatuses.push({ label, warn }));
    const restoreNotice = EP.runtime.storage.setNoticeListener((msg) => seenNotices.push(msg));
    try {
      EP.renderStorageStatus('Storage: IndexedDB', false);
      assert.equal(getMockEl('storage-pill').hidden, true);
      assert.equal(getMockEl('storage-pill').classList.contains('is-warn'), false);
      EP.ensureModalMounted('data-modal');
      EP.renderStorageStatus('Storage: Retry Queued', true);
      assert.equal(getMockEl('storage-pill').hidden, false);
      assert.equal(getMockEl('storage-pill').classList.contains('is-warn'), true);
      assert.equal(getMockEl('data-storage-status').textContent, 'Storage: Retry Queued');
      assert.equal(getMockEl('data-status-row').classList.contains('is-warn'), true);
      assert.equal(typeof EP.runtime.storage.getStatus().label, 'string');
    } finally {
      restoreStatus();
      restoreNotice();
    }
    assert.equal(seenStatuses.length, 0);
    assert.equal(seenNotices.length, 0);
  });

  test('2. sanitizeRhythmProfile & resolveDayRhythm weekday mode resolution', () => {
    const profMin = EP.sanitizeRhythmProfile({ modeCalc: 'relative', modes: { rest: 0, light: 65, standard: 122, sprint: 185 }, offsets: { light: -58, sprint: 62 } }, 'minutes');
    assert.equal(profMin.modes.standard, 120);
    assert.equal(profMin.offsets.light, -60);
    assert.equal(profMin.offsets.sprint, 60);
    const s = EP.sanitizeState({
      config: {
        floorUnit: 'blocks',
        defaultRhythm: { modeCalc: 'explicit', modes: { rest: 0, light: 2, standard: 4, sprint: 6 }, week: { '0': 'rest', '6': 'sprint' } }
      }
    });
    // 2026-12-19 is Saturday (6 -> sprint=6), 2026-12-20 is Sunday (0 -> rest=0), 2026-12-21 is Monday (1 -> standard=4)
    assert.equal(EP.resolveDayRhythm(s, iso('2026-12-19')).floor, 6);
    assert.equal(EP.resolveDayRhythm(s, iso('2026-12-20')).floor, 0);
    assert.equal(EP.resolveDayRhythm(s, iso('2026-12-20')).isZeroRest, true);
    assert.equal(EP.resolveDayRhythm(s, iso('2026-12-21')).floor, 4);
    assert.equal(EP.extractMetaConfig(s).defaultRhythm.week['6'], 'sprint');
  });

  test('6. formatCsvCell neutralizes spreadsheet formula injection', () => {
    assert.equal(EP.formatCsvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
    assert.equal(EP.formatCsvCell('+cmd'), `"'+cmd"`);
    assert.equal(EP.formatCsvCell('-10'), `"'-10"`);
    assert.equal(EP.formatCsvCell('@alert'), `"'@alert"`);
    assert.equal(EP.formatCsvCell('say "hi"'), '"say ""hi"""');
  });

  test('7. cycleDefaultWeekdayMode, resetDefaultWeekRhythm & season form cloning preserve custom floor targets', () => {
    const todayKey = EP.localDateKey();
    const todayDow = at(['0', '1', '2', '3', '4', '5', '6'] as const, new Date().getDay());
    const s = EP.createDefaultState();
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(todayKey);
    // Customize standard (4 -> 6) and light (2 -> 3) floors before cycling/resetting weekdays
    assert.equal(EP.stepDefaultFloorMode('standard', 2), true);
    assert.equal(EP.stepDefaultFloorMode('light', 1), true);
    assert.equal(EP.runtime.store.getMutableState().config.defaultRhythm.modes.standard, 6);
    assert.equal(EP.runtime.store.getMutableState().config.defaultRhythm.modes.light, 3);
    assert.equal(EP.cycleDefaultWeekdayMode(todayDow), true); // standard -> light
    assert.equal(EP.runtime.store.getMutableState().config.defaultRhythm.week[todayDow], 'light');
    assert.equal(EP.runtime.store.getMutableState().config.defaultRhythm.modes.standard, 6);
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), todayKey).floor, 3);
    assert.equal(EP.cycleDefaultWeekdayMode(todayDow), true); // light -> rest
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), todayKey).isZeroRest, true);
    assert.equal(EP.resetDefaultWeekRhythm(), true);
    assert.equal(EP.runtime.store.getMutableState().config.defaultRhythm.week[todayDow], 'standard');
    assert.equal(EP.runtime.store.getMutableState().config.defaultRhythm.modes.standard, 6);
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), todayKey).floor, 6);

    // Opening a new Rhythm Season & Clone Current preserve custom defaultRhythm targets
    EP.openSettingsModal('prefs');
    assert.equal(EP.openRhythmSeasonForm(null), true);
    assert.equal(must(EP.runtime.ui.settingsUi.seasonDraftModes).standard, 6);
    assert.equal(must(EP.runtime.ui.settingsUi.seasonDraftModes).light, 3);
    assert.equal(EP.stepSeasonDraftMode('standard', 2), true);
    assert.equal(must(EP.runtime.ui.settingsUi.seasonDraftModes).standard, 8);
    assert.equal(EP.cloneCurrentRhythmIntoSeasonForm(), true);
    assert.equal(must(EP.runtime.ui.settingsUi.seasonDraftModes).standard, 6);
    assert.equal(must(EP.runtime.ui.settingsUi.seasonDraftModes).light, 3);
    EP.closeModal('settings-modal');
  });

  test('8. Minimal v6 state hydrates losslessly & adjustFloor pins Today only without mutating global defaults', () => {
    const minimalPayload = {
      clock: { version: 6, seq: 12, updatedAt: 1734500000000 },
      workspace: { activeGoalContextId: 'goal_primary', activeDomainId: 'dom_pri_core' },
      config: { floorUnit: 'blocks', focusMin: 30, restMin: 5, autoRest: true },
      local: { posture: 'seated', intentText: 'Set 2', lastRestIdx: 2 },
      device: { theme: 'dark', grayscale: false, chime: true },
      days: {
        '2026-12-18': {
          dayMode: 'standard', napFree: true, recoveryWins: 1,
          friction: { bed_out: true },
          blocks: [{
            id: 'blk_test_1', kind: 'focus', state: 'inscribed',
            goalId: 'goal_primary', domainId: 'dom_pri_core', intent: 'PYQ',
            plannedMin: 30, startAt: 1734498200000, endAt: 1734500000000,
            actualMin: 30, posture: 'standing', source: 'timer'
          }]
        }
      },
      notes: { scratch: { key: 'scratch', body: 'Formula check', updatedAt: 1734500000000 } }
    };
    const s = EP.sanitizeState(minimalPayload);
    assert.equal(s.clock.version, 6);
    assert.equal(s.config.floorUnit, 'blocks');
    assert.equal(s.config.defaultRhythm.modes.standard, 4);
    assert.equal(must(s.days[iso('2026-12-18')]).headline, '');
    assert.equal(asInscribed(at(must(s.days[iso('2026-12-18')]).blocks, 0)).source, 'timer');
    assert.equal(asInscribed(at(must(s.days[iso('2026-12-18')]).blocks, 0)).rating, null);
    assert.equal('notes' in s, false); // Notes live strictly behind noteRepo, never on state

    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(todayKey);
    assert.equal(EP.adjustFloor(1), true);
    assert.equal(EP.runtime.store.getMutableState().config.defaultRhythm.modes.standard, 4);
    assert.equal(must(EP.runtime.store.getMutableState().days[todayKey]).floorPinned, true);
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), todayKey).floor, 5);
    assert.equal(EP.resetTodayFloorPin(), true);
    assert.equal(EP.runtime.store.getMutableState().days[todayKey], undefined);
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), todayKey).isPinned, false);
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), todayKey).floor, 4);
  });

  test('10. Validators: parseIsoDate, clampInt, sanitizeFloorUnit/ModeCalc/FloorLocked booleans', () => {
    assert.equal(EP.parseIsoDate('2027-02-31'), null);
    assert.equal(EP.parseIsoDate('2027-13-01'), null);
    assert.equal(must(EP.parseIsoDate('2026-12-19')).getFullYear(), 2026);
    assert.equal(must(EP.parseIsoDate('0050-01-01')).getFullYear(), 50);
    assert.equal(EP.clampInt('', 1, 180, 25), 25);
    assert.equal(EP.clampInt('   ', 1, 180, 25), 25);
    assert.equal(EP.clampInt(null, 1, 180, 25), 25);
    assert.equal(EP.clampInt(undefined, 1, 180, 25), 25);
    assert.equal(EP.clampInt(true, 1, 180, 25), 25);
    assert.equal(EP.clampInt(false, 1, 180, 25), 25);
    assert.equal(EP.clampInt('30', 1, 180, 25), 30);
    assert.equal(EP.sanitizeFloorUnit('minutes'), 'minutes');
    assert.equal(EP.sanitizeFloorUnit('other'), 'blocks');
    assert.equal(EP.sanitizeModeCalc('relative'), 'relative');
    assert.equal(EP.sanitizeModeCalc('other'), 'explicit');
    assert.equal(EP.sanitizeFloorLocked({ value: false, unit: 'blocks' }), null);
    deepEq(EP.sanitizeFloorLocked({ value: ' 125 ', unit: 'minutes' }), { value: 120, unit: 'minutes' });
  });

  test('11. Schema integrity: global domain IDs, safe IDs, day sessions, notes filtering', () => {
    const res = EP.sanitizeGoals([
      { id: 'goal.bad', name: 'G1', status: 'active', domains: [{ id: 'dup_id', name: 'D1' }, { id: 'bad:id', name: 'D2' }] },
      { id: 'goal_2', name: 'G2', status: 'planned', domains: [{ id: 'dup_id', name: 'D3' }] }
    ]);
    const allDomIds = res.goals.flatMap((g) => g.domains.map((d) => d.id));
    assert.equal(new Set(allDomIds).size, allDomIds.length);
    assert.ok(allDomIds.every((id) => /^[a-zA-Z0-9_-]{1,48}$/.test(id)));
    assert.ok(res.goals.every((g) => /^[a-zA-Z0-9_-]{1,48}$/.test(g.id)));

    const manyBlks = [null, 'bad', ...Array.from({ length: 65 }, (_, i) => ({
      id: `blk_${i}`, kind: 'focus', state: 'inscribed',
      goalId: 'g1', domainId: 'd1', plannedMin: 10, startAt: 100000 + i * 600000, endAt: 100000 + (i + 1) * 600000, actualMin: 10, source: 'timer'
    }))];
    const day = EP.sanitizeDay({ blocks: manyBlks });
    assert.equal(day.blocks.length, 65);
    assert.equal(EP.getDaySummary(day).blocks, 65);

    const rawNotes: Record<string, { key: string; body: string; updatedAt?: number }> = { bad_key: { key: 'bad_key', body: 'skip' } };
    for (let i = 0; i < 125; i += 1) {
      rawNotes[`domain:d${i}`] = { key: `domain:d${i}`, body: `note ${i}`, updatedAt: i + 1 };
    }
    assert.equal(Object.keys(EP.sanitizeNotes(rawNotes)).length, 125);

    // CSPRNG makeId produces fixed-width collision-free safe IDs even in tight same-ms bursts
    const burstIds = Array.from({ length: 200 }, () => EP.makeId('blk'));
    assert.equal(new Set(burstIds).size, 200);
    assert.ok(burstIds.every((id) => /^blk_[a-z0-9]+_[a-f0-9a-z]{12}$/.test(id) && id.length <= 48));
  });

  test('14. Strict Schema v6 JSON backup envelope round-trips losslessly (goals, seasons, days, calendar, notes)', () => {
    const v5Backup = {
      app: 'ekagrapatta',
      schemaVersion: 6,
      exportedAt: 1734600000000,
      meta: {
        config: {
          key: 'config',
          floorUnit: 'blocks',
          defaultRhythm: { modeCalc: 'explicit', modes: { rest: 0, light: 2, standard: 5, sprint: 7 }, offsets: { light: -2, sprint: 2 }, week: { '0': 'rest', '6': 'sprint' } },
          seasons: [{ id: 'sea_q1', name: 'Q1 Sprint', startDate: '2027-01-01', endDate: '2027-03-31', unit: 'blocks', modeCalc: 'explicit', modes: { rest: 1, light: 3, standard: 6, sprint: 8 }, offsets: { light: -2, sprint: 2 }, week: null, note: 'Peak prep' }],
          focusMin: 25, restMin: 5, autoRest: true
        },
        workspace: {
          key: 'workspace',
          activeGoalContextId: 'goal_deep',
          activeDomainId: 'dom_deep_sys'
        }
      },
      goals: [
        {
          id: 'goal_deep', kind: 'goal', name: 'Deep Systems', accentToken: 'sage', targetDate: '2027-06-01', tentative: 'Q2 2027', status: 'active',
          phases: [{ id: 'phs_1', name: 'Foundation', startDate: '2026-12-01', endDate: '2027-02-01', focusNote: 'Core specs' }],
          domains: [
            { id: 'dom_deep_core', name: 'Core', defaultPosture: 'seated', archived: false },
            { id: 'dom_deep_sys', name: 'Systems', defaultPosture: 'standing', archived: false }
          ]
        },
        {
          id: 'track_read', kind: 'track', name: 'Reading', accentToken: 'slate', status: 'active',
          cycles: [{ id: 'cyc_1', name: 'Q1 2027', startDate: '2027-01-01', endDate: '2027-03-31', weeklyTargetDays: 5, weeklyTargetBlocks: 10, status: 'active' }],
          domains: [{ id: 'dom_read_1', name: 'Books', defaultPosture: 'standing', archived: false }]
        }
      ],
      days: {
        '2026-12-19': {
          dayMode: 'sprint', floorLocked: { value: 7, unit: 'blocks' }, floorPinned: false, napFree: true, recoveryWins: 1,
          headline: 'Steady morning rhythm.',
          friction: { bed_out: true, phone_away: true },
          blocks: [{
            id: 'blk_v3_1', kind: 'focus', state: 'inscribed',
            goalId: 'goal_deep', domainId: 'dom_deep_sys', intent: 'Architecture draft',
            plannedMin: 25, startAt: 1734598500000, endAt: 1734600000000,
            actualMin: 25, posture: 'standing', source: 'manual', rating: 5,
            ref: { kind: 'plan', id: 'unit_01' }
          }]
        }
      },
      calendar: {
        evt_1: {
          id: 'evt_1', title: 'Review Milestone', kind: 'milestone', timeMode: 'allDay',
          startDate: '2027-02-01', endDate: '2027-02-01', startMin: null, endMin: null,
          recurrence: null, goalId: 'goal_deep', source: 'local', externalUid: null, sourceTag: null
        }
      },
      notes: {
        scratch: { key: 'scratch', body: 'Scratch note', updatedAt: 1734600000000 },
        'domain:dom_deep_sys': { key: 'domain:dom_deep_sys', domainId: 'dom_deep_sys', goalId: 'goal_deep', body: 'Domain note', updatedAt: 1734600000000 },
        'goal:goal_deep': { key: 'goal:goal_deep', goalId: 'goal_deep', body: 'Goal strategy sheet', updatedAt: 1734600000000 }
      }
    };
    assert.equal(EP.hasEkagraBackupSignature(v5Backup), true);
    const imported = EP.sanitizeState({ config: v5Backup.meta.config, workspace: v5Backup.meta.workspace, goals: v5Backup.goals, days: v5Backup.days, calendar: v5Backup.calendar, notes: v5Backup.notes });
    assert.equal(imported.clock.version, 6);
    const builtPayload = EP.buildBackupPayload(imported);
    assert.equal('lastBackupAt' in builtPayload.meta.config, false);
    assert.equal('intentText' in builtPayload.meta.workspace, false);
    assert.equal('posture' in builtPayload.meta.workspace, false);
    assert.equal('lastRestIdx' in builtPayload.meta.workspace, false);
    assert.equal('local' in builtPayload.meta, false);
    assert.equal('key' in builtPayload.meta.config, false);
    assert.equal('key' in builtPayload.meta.workspace, false);
    assert.equal(imported.local.posture, 'standing'); // Derived from chosen domain defaultPosture when absent from backup
    assert.equal(must(imported.goals.find((g) => g.kind === 'goal' && g.status === 'active')).id, 'goal_deep');
    deepEq(EP.getActiveCompanionTracks(imported).map((t) => t.id), ['track_read']);
    assert.equal('primaryGoalId' in imported, false);
    assert.equal('activeTrackIds' in imported, false);
    assert.equal(imported.workspace.activeDomainId, 'dom_deep_sys');
    assert.equal(imported.config.seasons.length, 1);
    assert.equal(asTrack(at(imported.goals, 1)).cycles.length, 1);
    assert.equal(must(imported.days[iso('2026-12-19')]).dayMode, 'sprint');
    assert.equal(EP.resolveDayRhythm(imported, iso('2026-12-19')).floor, 7);
    assert.equal(asInscribed(at(must(imported.days[iso('2026-12-19')]).blocks, 0)).rating, 5);
    assert.equal(asInscribed(at(must(imported.days[iso('2026-12-19')]).blocks, 0)).source, 'manual');
    deepEq(asInscribed(at(must(imported.days[iso('2026-12-19')]).blocks, 0)).ref, { kind: 'plan', id: 'unit_01' });
    assert.equal(must(imported.calendar[evtId('evt_1')]).title, 'Review Milestone');
    assert.equal('notes' in imported, false);
    const cleanBackupNotes = EP.sanitizeNotes(v5Backup.notes);
    assert.equal(must(cleanBackupNotes[noteKey('goal:goal_deep')]).body, 'Goal strategy sheet');
    assert.equal('goalId' in must(cleanBackupNotes[noteKey('goal:goal_deep')]), false);
    assert.equal('domainId' in must(cleanBackupNotes[noteKey('domain:dom_deep_sys')]), false);
  });

  test('17. Pre-paint device prefs JSON & Web Locks cross-tab storage guard', async () => {
    // Grayscale & theme encoded in unified DEVICE_PREFS_KEY via device actions (applyThemeSurface stays pure DOM)
    assert.equal(EP.toggleTheme(), true);
    assert.equal(EP.toggleGrayscale(), true);
    const darkDev = JSON.parse(must(lsStore.get('ekagrapatta.v6.device')));
    assert.equal(darkDev.theme, 'dark');
    assert.equal(darkDev.grayscale, true);
    assert.equal(ctx.document.documentElement.classList.contains('grayscale-mode'), true);
    const beforePureRender = lsStore.get('ekagrapatta.v6.device');
    EP.applyThemeSurface('light', false, 110);
    assert.equal(lsStore.get('ekagrapatta.v6.device'), beforePureRender);
    assert.equal(ctx.document.documentElement.classList.contains('grayscale-mode'), false);
    assert.equal(EP.toggleTheme(), true);
    assert.equal(EP.toggleGrayscale(), true);
    const lightDev = JSON.parse(must(lsStore.get('ekagrapatta.v6.device')));
    assert.equal(lightDev.theme, 'light');
    assert.equal(lightDev.grayscale, false);
    assert.equal(ctx.document.documentElement.classList.contains('grayscale-mode'), false);

    // Web Locks wraps hydrate() with a single non-reentrant exclusive lock and falls back cleanly on pre-lock rejection
    const lockCalls: string[] = [];
    ctx.navigator.locks = {
      request: async (name, cb) => {
        lockCalls.push(name);
        return cb();
      }
    };
    await EP.runtime.storage.hydrate();
    assert.equal(lockCalls.length, 1);
    assert.equal(lockCalls[0], EP.STORAGE_LOCK_NAME);
    assert.equal(EP.runtime.storage.getMode(), 'unavailable');

    // Pre-lock SecurityError degrades cleanly to in-memory unavailable mode without crashing
    let preLockRejected = false;
    ctx.navigator.locks = {
      request: async () => {
        preLockRejected = true;
        throw new Error('SecurityError');
      }
    };
    await EP.runtime.storage.hydrate();
    assert.equal(preLockRejected, true);
    assert.equal(EP.runtime.storage.getMode(), 'unavailable');
    delete ctx.navigator.locks;
  });

  test('20. BroadcastChannel multi-tab commit & concurrent-timer protection preserve LIVE_KEY', () => {
    const channels: Array<MockBroadcastChannelInstance & { posted: Array<{ type?: string; phase?: string }> }> = [];
    ctx.BroadcastChannel = class MockBroadcastChannel implements MockBroadcastChannelInstance {
      name: string;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      posted: Array<{ type?: string; phase?: string }> = [];
      constructor(name: string) {
        this.name = name;
        channels.push(this);
      }
      postMessage(m: unknown): void { this.posted.push((m && typeof m === 'object') ? (m as { type?: string; phase?: string }) : {}); }
    };
    let remoteEvents = 0;
    const remoteTimerEvents: TimerStartedMessage[] = [];
    const restoreRemoteSync = EP.runtime.storage.setRemoteSyncListener(() => { remoteEvents += 1; });
    const restoreRemoteTimer = EP.runtime.storage.setRemoteTimerListener((msg) => {
      remoteTimerEvents.push(msg);
      if (EP.runtime.timer.isRunning()) EP.pauseTimer({ keepLiveTimer: true, statusMsg: 'Paused by remote tab.' });
    });
    try {
      assert.equal(channels.length, 1);
      const ch0 = at(channels, 0);
      ctx.__testBroadcastChannel = ch0;
      assert.equal(ch0.name, EP.SYNC_CHANNEL_NAME);

      // Remote tab commit triggers listener; self-echo and unknown messages ignored
      must(ch0.onmessage)({ data: { type: 'committed', tabId: 'tab_other', kind: 'state', seq: 99 } });
      must(ch0.onmessage)({ data: { type: 'committed', tabId: EP.runtime.storage.getTabId(), kind: 'state', seq: 100 } });
      must(ch0.onmessage)({ data: { type: 'other', tabId: 'tab_other' } });
      assert.equal(remoteEvents, 1);

      // Starting timer broadcasts timer-started + writes tabId into LIVE_KEY; remote start pauses cleanly without wiping LIVE_KEY
      EP.runtime.timer.reset({ resetPhase: true });
      EP.dispatchTimer('START');
      assert.equal(EP.runtime.timer.isRunning(), true);
      assert.equal(ch0.posted.some((m) => m.type === 'timer-started' && m.phase === 'focus'), true);
      assert.equal(must(EP.readLiveTimer()).tabId, EP.runtime.storage.getTabId());
      must(ch0.onmessage)({ data: { type: 'timer-started', tabId: 'tab_other', phase: 'focus' } });
      assert.equal(remoteTimerEvents.length, 1);
      assert.equal(EP.runtime.timer.isRunning(), false);
      assert.notEqual(EP.readLiveTimer(), null);
      EP.runtime.timer.reset({ resetPhase: true });
    } finally {
      restoreRemoteSync();
      restoreRemoteTimer();
      delete ctx.BroadcastChannel;
    }
  });

  test('21. Quiet lastBackupAt backup-freshness persistence, formatting & readonly guard', () => {
    const def = EP.createDefaultState();
    assert.equal(def.local.lastBackupAt, 0);
    assert.equal(EP.formatBackupFreshness(0, iso('2026-12-20')), 'Last JSON backup: Not yet backed up');

    const todayTs = new Date(2026, 11, 20, 9, 30, 0).getTime();
    const yestTs = new Date(2026, 11, 19, 9, 30, 0).getTime();
    const oldTs = new Date(2026, 11, 8, 9, 30, 0).getTime();
    assert.equal(EP.formatBackupFreshness(todayTs, iso('2026-12-20')), 'Last JSON backup: Today');
    assert.equal(EP.formatBackupFreshness(yestTs, iso('2026-12-20')), 'Last JSON backup: Yesterday');
    assert.ok(EP.formatBackupFreshness(oldTs, iso('2026-12-20')).startsWith('Last JSON backup: 12 days ago ('));

    const clean = EP.sanitizeState({ local: { lastBackupAt: todayTs } });
    assert.equal(clean.local.lastBackupAt, todayTs);
    assert.equal(EP.extractMetaLocal(clean).lastBackupAt, todayTs);
    assert.equal('lastBackupAt' in EP.extractMetaConfig(clean), false);

    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(EP.localDateKey());
    EP.openDataModal(false);
    assert.equal(getMockEl('data-modal').hidden, false);
    assert.equal(EP.runtime.ui.dataUi.pasteOpen, false);
    assert.equal(getMockEl('data-paste-drawer').hidden, true);
    assert.equal(EP.toggleDataPasteDrawer(true), true);
    assert.equal(EP.runtime.ui.dataUi.pasteOpen, true);
    assert.equal(getMockEl('data-paste-drawer').hidden, false);
    assert.equal(EP.recordBackupTimestamp(todayTs), true);
    assert.equal(EP.runtime.store.getMutableState().local.lastBackupAt, todayTs);
    assert.equal(getMockEl('data-backup-freshness').textContent, EP.formatBackupFreshness(todayTs, EP.runtime.store.getActiveDateKey(), EP.runtime.store.getMutableState().config.dayCutoffMin));
    EP.renderDataModal();
    assert.ok(getMockEl('data-vault-summary').textContent.includes('goal'));
    assert.equal(EP.toggleDataPasteDrawer(false), false);
    assert.equal(getMockEl('data-paste-drawer').hidden, true);
    EP.closeModal('data-modal');
    withReadOnly(() => {
      assert.equal(EP.recordBackupTimestamp(oldTs), false);
      assert.equal(EP.runtime.store.getMutableState().local.lastBackupAt, todayTs);
    });
  });

  test('24. Minimal top Notes status (checkmark, hidden empty, near-cap badge) & 100k cap', () => {
    assert.equal(EP.NOTE_MAX_CHARS, 100000);

    // 1) Sanitizer preserves notes up to 100,000 chars and trims beyond cap
    const big60k = 'a'.repeat(60000);
    const over110k = 'b'.repeat(110000);
    const cleanNotes = EP.sanitizeNotes({
      scratch: { key: 'scratch', body: big60k, updatedAt: Date.now() },
      'domain:dom_cap': { key: 'domain:dom_cap', body: over110k, updatedAt: Date.now() }
    });
    assert.equal(must(cleanNotes.scratch).body.length, 60000);
    assert.equal(must(cleanNotes[noteKey('domain:dom_cap')]).body.length, 100000);

    // 2) Empty note hides status completely; saved note shows minimal checkmark with no char count
    EP.runtime.store.setState(EP.createDefaultState());
    getMockEl('notes-drawer').hidden = false;
    try {
      EP.renderNotesDrawer(true);
      assert.equal(getMockEl('notes-textarea').maxLength, 100000);
      assert.equal(getMockEl('notes-meta-status').hidden, true);
      assert.equal(getMockEl('notes-meta-status').textContent, '');

      EP.runtime.noteRepo.save('scratch', 'Quick focus thought', true);
      EP.renderNotesDrawer(true);
      assert.equal(getMockEl('notes-meta-status').hidden, false);
      assert.equal(getMockEl('notes-meta-status').textContent, '✓');
      assert.equal(getMockEl('notes-meta-status').classList.contains('is-saved'), true);
      assert.ok(getMockEl('notes-meta-status').title.startsWith('Saved'));

      // 3) Approaching >= 90% cap reveals compact % warning badge
      EP.runtime.noteRepo.save('scratch', 'x'.repeat(92000), true);
      EP.renderNotesDrawer(true);
      assert.equal(getMockEl('notes-meta-status').hidden, false);
      assert.equal(getMockEl('notes-meta-status').textContent, '92%');
      assert.equal(getMockEl('notes-meta-status').classList.contains('is-warn'), true);
    } finally {
      getMockEl('notes-drawer').hidden = true;
    }
  });

  test('43a. Schema v4 Day Modes, unified blocks[] + ref, Energy Tide, North Star + <=2 Tracks & activeBlockId', () => {
    // 1) Pure Day Mode floor math & Energy Tide memoization
    const s = EP.createDefaultState();
    s.days[iso('2026-12-19')] = EP.sanitizeDay({ dayMode: 'sprint', blocks: [] });
    assert.equal(EP.resolveDayRhythm(s, iso('2026-12-19')).floor, 6);
    must(s.days[iso('2026-12-19')]).dayMode = 'light';
    assert.equal(EP.resolveDayRhythm(s, iso('2026-12-19')).floor, 2);
    must(s.days[iso('2026-12-19')]).dayMode = 'rest';
    assert.equal(EP.resolveDayRhythm(s, iso('2026-12-19')).floor, 0);
    must(s.days[iso('2026-12-19')]).floorLocked = { value: 5, unit: 'blocks' };
    assert.equal(EP.resolveDayRhythm(s, iso('2026-12-19')).floor, 5);

    // 2) Unified blocks[] lifecycle (bead -> inscribed) + nullable ref seam + computeEnergyTide
    const g0 = at(s.goals, 0);
    const d0 = at(g0.domains, 0);
    const morningTs = new Date('2026-12-21T09:30:00').getTime();
    s.days[iso('2026-12-21')] = EP.sanitizeDay({
      blocks: [
        { id: 'blk_bead_1', kind: 'focus', state: 'bead', goalId: g0.id, domainId: d0.id, bucket: 'morning', plannedMin: 30, intent: 'Plan chapter', ref: { kind: 'revision', id: 'rev_42' } },
        { id: 'blk_done_1', kind: 'focus', state: 'inscribed', goalId: g0.id, domainId: d0.id, plannedMin: 25, startAt: morningTs - 1500000, endAt: morningTs, actualMin: 25, source: 'timer', rating: 5 }
      ]
    });
    const sum = EP.getDaySummary(s.days[iso('2026-12-21')]);
    assert.equal(sum.blocks, 1);
    assert.equal(sum.plannedCount, 1);
    assert.equal(sum.plannedMinutes, 30);
    deepEq(asBead(at(must(s.days[iso('2026-12-21')]).blocks, 0)).ref, { kind: 'revision', id: 'rev_42' });
    const tide1 = EP.computeEnergyTide(s, iso('2026-12-21'));
    const tide2 = EP.computeEnergyTide(s, iso('2026-12-21'));
    assert.equal(tide1, tide2);
    assert.equal(tide1.peakHour, 9);
    // Updating clock.updatedAt on a non-live state clone busts selector/analytics caches cleanly via getCacheRevToken()
    const revBefore = EP.getCacheRevToken(s, 'days');
    s.clock.updatedAt += 1000;
    assert.notEqual(EP.getCacheRevToken(s, 'days'), revBefore);
    const tide3 = EP.computeEnergyTide(s, iso('2026-12-21'));
    assert.notEqual(tide3, tide1);

    // 3) 1 North Star + <= 2 Companion Tracks invariant (derived strictly from goal.status + sortOrder)
    const gNorm = EP.sanitizeGoals([
      { id: 'g_a', kind: 'goal', name: 'Goal A', status: 'active', sortOrder: 0, domains: [{ id: 'da', name: 'Core' }] },
      { id: 'g_b', kind: 'goal', name: 'Goal B', status: 'active', sortOrder: 1, domains: [{ id: 'db', name: 'Core' }] },
      { id: 't_1', kind: 'track', name: 'Track 1', status: 'active', sortOrder: 2, domains: [{ id: 'dt1', name: 'Core' }] },
      { id: 't_2', kind: 'track', name: 'Track 2', status: 'active', sortOrder: 3, domains: [{ id: 'dt2', name: 'Core' }] },
      { id: 't_3', kind: 'track', name: 'Track 3', status: 'active', sortOrder: 4, domains: [{ id: 'dt3', name: 'Core' }] }
    ], goalId('g_a'));
    assert.equal(must(gNorm.goals.find((x) => x.id === 'g_a')).status, 'active');
    assert.equal(must(gNorm.goals.find((x) => x.id === 'g_b')).status, 'paused');
    deepEq(gNorm.goals.filter((x) => x.kind === 'track' && x.status === 'active').map((x) => x.id), ['t_1', 't_2']);
    assert.equal(must(gNorm.goals.find((x) => x.id === 't_3')).status, 'paused');

    // 4) Inscribing an activeBlockId bead in place + LIVE_KEY activeBlockId reload survival
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(iso('2026-12-21'));
    patchTimer({ activeBlockId: blkId('blk_bead_1') });
    EP.logFocusBlock(iso('2026-12-21'), 30, false, { blockId: blkId('blk_bead_1'), ts: morningTs + 3600000, plannedMinutes: 30, rating: 4 });
    const updatedBlk = asInscribed(must(EP.runtime.store.getMutableState().days[iso('2026-12-21')]).blocks.find((b) => b.id === 'blk_bead_1'));
    assert.equal(updatedBlk.state, 'inscribed');
    assert.equal(updatedBlk.actualMin, 30);
    deepEq(updatedBlk.ref, { kind: 'revision', id: 'rev_42' });

    const now = Date.now();
    EP.runtime.timer.reset({ resetPhase: true });
    lsStore.set('ekagrapatta.v6.live', JSON.stringify({
      v: 6, phase: 'focus', mode: 'standard', status: 'running',
      targetSec: 1500, accumulatedMs: 60000, segmentStartedAt: now - 60000,
      endsAt: now + 1380000, activeBlockId: 'blk_live_9', startedDateKey: '2026-12-21'
    }));
    assert.equal(EP.restoreLiveTimer(), true);
    assert.equal(EP.runtime.timer.getState().activeBlockId, 'blk_live_9');
    EP.runtime.timer.reset({ resetPhase: true });

    // 5) setSelectedGoalKind active-goal invariant, startAt clamping, day.updatedAt auto-stamp & rest-day floor readout
    const stKind = EP.createDefaultState();
    at(stKind.goals, 1).status = 'active';
    EP.runtime.store.setState(stKind);
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: at(stKind.goals, 1).id });
    assert.equal(EP.setSelectedGoalKind('goal'), true);
    assert.equal(EP.runtime.store.getMutableState().goals.filter((g) => g.kind === 'goal' && g.status === 'active').length, 1);


    const stStamp = EP.createDefaultState();
    stStamp.days[iso('2026-12-21')] = EP.sanitizeDay({ dayMode: 'rest', blocks: [] });
    EP.runtime.store.setState(stStamp);
    EP.runtime.store.setActiveDateKey(iso('2026-12-21'));
    EP.runtime.storage.mutateDay(iso('2026-12-21'), (day) => { day.headline = 'Rest day'; }, { immediate: true });
    assert.ok(must(EP.runtime.store.getMutableState().days[iso('2026-12-21')]).updatedAt > 0);
    EP.renderFloorAndStats();
    assert.equal(getMockEl('floor-status').classList.contains('txt-sage'), false);

    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  async function withMockIdbEnv(runFn: (env: MockIdbEnv) => Promise<void> | void): Promise<void> {
    const s = EP.createDefaultState();
    const now = Date.now();
    const g0 = at(s.goals, 0);
    const d0 = at(g0.domains, 0);
    const recentKey = EP.dateKeyOffset(EP.localDateKey(), -2);
    const oldHistoryKey = EP.dateKeyOffset(EP.localDateKey(), -150);
    const morningTs = must(EP.parseIsoDate(recentKey)).getTime() + 9 * 3600000 + 30 * 60000;
    const oldHistoryTs = must(EP.parseIsoDate(oldHistoryKey)).getTime() + 15 * 3600000;
    s.days[recentKey] = EP.sanitizeDay({
      blocks: [
        { id: 'blk_done_1', kind: 'focus', state: 'inscribed', goalId: g0.id, domainId: d0.id, plannedMin: 25, startAt: morningTs - 1500000, endAt: morningTs, actualMin: 25, source: 'timer', rating: 5 }
      ]
    });
    const oldHistoryDay = EP.extractDay(oldHistoryKey, EP.sanitizeDay({
      headline: 'Ancient session >90d ago',
      blocks: [
        { id: 'blk_idb_old_1', kind: 'focus', state: 'inscribed', goalId: at(s.goals, 2).id, domainId: at(at(s.goals, 2).domains, 0).id, intent: 'Deep archive work', plannedMin: 50, startAt: oldHistoryTs, endAt: oldHistoryTs + 3000000, actualMin: 50, posture: 'standing', source: 'timer', rating: 5 }
      ]
    }));
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(recentKey);

    const toMetaRecord = (obj: object): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) out[k] = v;
      return out;
    };
    const readKeyField = (rec: unknown, field: string): string | null => {
      if (!rec || typeof rec !== 'object') return null;
      const val = Reflect.get(rec, field);
      return typeof val === 'string' ? val : null;
    };
    const scrambledGoals = [...s.goals].reverse();
    const idbStores: MockIdbEnv['idbStores'] = {
      meta: new Map<string, Record<string, unknown>>([
        ['clock', toMetaRecord(EP.extractMetaClock(s))],
        ['config', toMetaRecord(EP.extractMetaConfig(s))],
        ['workspace', toMetaRecord(EP.extractMetaWorkspace(s))],
        ['local', toMetaRecord(EP.extractMetaLocal(s))]
      ]),
      goals: new Map<string, GoalRecord>(scrambledGoals.map((g) => [g.id, g])),
      days: new Map<string, PersistedDayRecord>([[oldHistoryKey, oldHistoryDay], [recentKey, EP.extractDay(recentKey, must(s.days[recentKey]))]]),
      calendar: new Map<string, CalendarEvent>(),
      notes: new Map<string, NoteRecord>([
        ['scratch', { key: noteKey('scratch'), body: 'Deferred note payload', updatedAt: now }],
        ['diary:2026-12-20', { key: noteKey('diary:2026-12-20'), body: 'Multi-year lazy diary entry', updatedAt: now - 100 }]
      ])
    };
    const counters = {
      dbOpens: 0,
      goalClears: 0,
      notesReads: 0,
      noteKeyReads: 0,
      noteSingleReads: 0,
      noteCursorReads: 0
    };
    const flags = {
      failNextNoteTx: false,
      failNextCoreTx: false,
      failNextOlderDaysTx: false,
      failNextClosedTx: false,
      failNextClosedReadTx: false,
      failNextLostConnAbortTx: false,
      failNextLostConnUnknownTx: false,
      failNextGenericAbortTx: false,
      failNoteReads: false,
      failNoteKeyReads: false
    };
    const metaPuts: string[] = [];
    type StoreName = keyof MockIdbEnv['idbStores'];
    const fakeV4Db: {
      onversionchange?: () => void;
      objectStoreNames: { contains: () => boolean };
      transaction: (stores: StoreName[], txMode: string) => unknown;
      close: () => void;
    } = {
      objectStoreNames: { contains: () => true },
      transaction(stores: StoreName[], txMode: string) {
        if (flags.failNextClosedTx && txMode === 'readwrite') {
          flags.failNextClosedTx = false;
          throw Object.assign(new Error('The database connection is closing.'), { name: 'InvalidStateError' });
        }
        if (flags.failNextLostConnAbortTx && txMode === 'readwrite') {
          flags.failNextLostConnAbortTx = false;
          throw Object.assign(new Error('Connection to Indexed Database server lost.'), { name: 'AbortError' });
        }
        if (flags.failNextLostConnUnknownTx && txMode === 'readwrite') {
          flags.failNextLostConnUnknownTx = false;
          throw Object.assign(new Error('Connection to Indexed Database server lost. Refresh the page to try again.'), { name: 'UnknownError' });
        }
        if (flags.failNextGenericAbortTx && txMode === 'readwrite') {
          flags.failNextGenericAbortTx = false;
          throw Object.assign(new Error('Transaction aborted by quota constraint.'), { name: 'AbortError' });
        }
        if (flags.failNextClosedReadTx && txMode === 'readonly') {
          flags.failNextClosedReadTx = false;
          throw Object.assign(new Error('The database connection is closing.'), { name: 'InvalidStateError' });
        }
        const pendingReqs: Array<{ result: unknown; onsuccess?: (ev: { target: unknown }) => void }> = [];
        const pendingCursors: Array<{ req: { result: unknown; onsuccess?: (ev: { target: unknown }) => void }; rows: unknown[] }> = [];
        const mkReq = (res: unknown) => { const r: { result: unknown; onsuccess?: (ev: { target: unknown }) => void } = { result: res }; pendingReqs.push(r); return r; };
        const shouldFailNote = flags.failNextNoteTx && txMode === 'readwrite' && Array.isArray(stores) && stores.includes('notes') && !stores.includes('days');
        const shouldFailCore = flags.failNextCoreTx && txMode === 'readwrite' && Array.isArray(stores) && stores.includes('meta') && stores.includes('days');
        const shouldFailOlderDays = flags.failNextOlderDaysTx && txMode === 'readonly' && Array.isArray(stores) && stores.length === 1 && stores[0] === 'days';
        const shouldFailNoteRead = flags.failNoteReads && txMode === 'readonly' && Array.isArray(stores) && stores.length === 1 && stores[0] === 'notes';
        const willFail = shouldFailNote || shouldFailCore || shouldFailOlderDays || shouldFailNoteRead;
        let isNoteKeyRead = false;
        const wrapStore = <V>(storeName: StoreName, map: Map<string, V>, keyField: string) => ({
          get: (k: string) => { if (storeName === 'notes') counters.noteSingleReads += 1; return mkReq(map.get(k)); },
          getAllKeys: () => {
            if (storeName === 'notes') { counters.noteKeyReads += 1; isNoteKeyRead = true; }
            return mkReq(Array.from(map.keys()));
          },
          getAll: (range?: { lower?: string; lowerOpen?: boolean; upper?: string; upperOpen?: boolean }) => {
            if (storeName === 'notes') counters.notesReads += 1;
            let vals = Array.from(map.values());
            if (range && typeof range === 'object') {
              vals = vals.filter((rec) => {
                const k = readKeyField(rec, keyField);
                if (k === null) return false;
                if (range.lower !== undefined && (range.lowerOpen ? !(k > range.lower) : !(k >= range.lower))) return false;
                if (range.upper !== undefined && (range.upperOpen ? !(k < range.upper) : !(k <= range.upper))) return false;
                return true;
              });
            }
            return mkReq(vals);
          },
          openCursor: () => {
            if (storeName === 'notes') counters.noteCursorReads += 1;
            const req: { result: unknown; onsuccess?: (ev: { target: unknown }) => void } = { result: null };
            pendingCursors.push({ req, rows: Array.from(map.values()) });
            return req;
          },
          put: (rec: Record<string, unknown>) => {
            if (willFail) return;
            if (storeName === 'meta' && typeof rec['key'] === 'string') metaPuts.push(rec['key']);
            const kVal = readKeyField(rec, keyField);
            if (kVal !== null) map.set(kVal, asRaw<V>(rec));
          },
          delete: (k: string) => { if (willFail) return; map.delete(k); },
          clear: () => { if (willFail) return; if (storeName === 'goals') counters.goalClears += 1; map.clear(); }
        });
        const tx: { objectStore: (storeName: StoreName) => unknown; error?: Error; onerror?: () => void; oncomplete?: () => void } = {
          objectStore(storeName: StoreName) {
            switch (storeName) {
              case 'meta': return wrapStore('meta', idbStores.meta, 'key');
              case 'goals': return wrapStore('goals', idbStores.goals, 'id');
              case 'days': return wrapStore('days', idbStores.days, 'date');
              case 'calendar': return wrapStore('calendar', idbStores.calendar, 'id');
              case 'notes': return wrapStore('notes', idbStores.notes, 'key');
            }
          }
        };
        if (shouldFailNote) {
          flags.failNextNoteTx = false;
          queueMicrotask(() => { tx.error = new Error('Simulated IDB note write failure'); tx.onerror?.(); });
        } else if (shouldFailCore) {
          flags.failNextCoreTx = false;
          queueMicrotask(() => { tx.error = new Error('Simulated IDB core write failure'); tx.onerror?.(); });
        } else if (shouldFailOlderDays) {
          flags.failNextOlderDaysTx = false;
          queueMicrotask(() => { tx.error = new Error('Simulated IDB older days read failure'); tx.onerror?.(); });
        } else if (shouldFailNoteRead) {
          queueMicrotask(() => { tx.error = new Error('Simulated transient IDB note read failure'); tx.onerror?.(); });
        } else {
          queueMicrotask(() => {
            if (flags.failNoteKeyReads && isNoteKeyRead) {
              tx.error = new Error('Simulated transient IDB note key read failure');
              tx.onerror?.();
              return;
            }
            for (const r of pendingReqs) r.onsuccess?.({ target: r });
            for (const { req, rows } of pendingCursors) {
              let idx = 0;
              const step = () => {
                if (idx < rows.length) {
                  const value = rows[idx++];
                  req.result = { value, continue: step };
                } else {
                  req.result = null;
                }
                req.onsuccess?.({ target: req });
              };
              step();
            }
            tx.oncomplete?.();
          });
        }
        return tx;
      },
      close() {}
    };
    const makeOpenReq = () => { counters.dbOpens += 1; const r: { result: unknown; onsuccess?: () => void } = { result: fakeV4Db }; queueMicrotask(() => r.onsuccess?.()); return r; };
    lsStore.delete('ekagrapatta.v6.device');
    ctx.IDBKeyRange = {
      lowerBound: (lower, lowerOpen = false) => ({ lower, lowerOpen }),
      upperBound: (upper, upperOpen = false) => ({ upper, upperOpen })
    };
    for (let i = 1; i <= 74; i += 1) {
      const dk = EP.dateKeyOffset(oldHistoryKey, -i);
      idbStores.days.set(dk, EP.extractDay(dk, EP.sanitizeDay({ headline: `Archive day -${i}` })));
    }
    const scheduledTimers: MockIdbEnv['scheduledTimers'] = [];
    const origSetTimeout = ctx.setTimeout;
    const origClearTimeout = ctx.clearTimeout;
    let nextTimerId = 10;
    ctx.setTimeout = (fn, ms) => {
      const id = nextTimerId++;
      scheduledTimers.push({ id, fn, ms, cleared: false });
      return id;
    };
    ctx.clearTimeout = (id) => {
      const t = scheduledTimers.find((item) => item.id === id);
      if (t) t.cleared = true;
    };
    ctx.indexedDB = { open: makeOpenReq };
    try {
      await runFn({ now, recentKey, oldHistoryKey, morningTs, idbStores, counters, flags, metaPuts, scheduledTimers });
    } finally {
      fakeV4Db.onversionchange?.();
      ctx.setTimeout = origSetTimeout;
      ctx.clearTimeout = origClearTimeout;
      delete ctx.indexedDB;
      delete ctx.IDBKeyRange;
      EP.applyThemeSurface('light', false, 100);
      lsStore.delete('ekagrapatta.v6.device');
      await EP.runtime.storage.hydrate();
      EP.runtime.store.setState(EP.createDefaultState());
      EP.renderAll();
    }
  }

  test('43b1. Pure IDB v6 Stage 1 90-day windowed boot, deterministic sortOrder, unhydrated guards, fail-closed exports & cooperative chunking', async () => {
    await withMockIdbEnv(async ({ recentKey, oldHistoryKey, idbStores, counters, flags, scheduledTimers }) => {
      await EP.runtime.storage.hydrate();
      assert.equal(scheduledTimers.some((t) => (t.ms ?? 0) >= 1000 && !t.cleared), false);
      assert.equal(EP.runtime.storage.getMode(), 'idb');
      assert.equal(counters.notesReads, 0);
      assert.equal(counters.noteKeyReads, 0);
      assert.equal(EP.runtime.noteRepo.isIndexHydrated(), false);
      assert.equal(EP.runtime.noteRepo.getCacheSize(), 0);
      assert.equal(EP.runtime.storage.isAllDaysHydrated(), false);
      assert.ok(EP.runtime.store.getMutableState().days[recentKey]);
      assert.equal(EP.runtime.store.getMutableState().days[oldHistoryKey], undefined);
      deepEq(EP.runtime.store.getMutableState().goals.map((g) => g.id), ['goal_primary', 'track_reading', 'goal_project']);

      const tide90 = EP.computeEnergyTide(EP.runtime.store.getMutableState(), EP.localDateKey());
      assert.equal(at(tide90.hours, 15).minutes, 0);

      assert.equal(EP.saveDayHeadlineText(oldHistoryKey, 'Premature overwrite', true), false);
      assert.equal(must(idbStores.days.get(oldHistoryKey)).headline, 'Ancient session >90d ago');
      const oldGoal = at(EP.runtime.store.getMutableState().goals, 2);
      oldGoal.status = 'retired';
      EP.runtime.ui.setGoalManagerState({ selectedGoalId: oldGoal.id });
      assert.equal(EP.deleteSelectedGoal(), false);
      assert.equal(EP.runtime.store.getMutableState().goals.some((g) => g.id === oldGoal.id), true);
      oldGoal.status = 'planned';
      assert.equal(EP.completeSelectedGoal('Too early'), false);
      assert.equal(oldGoal.status, 'planned');

      flags.failNextOlderDaysTx = true;
      assert.equal(await EP.exportCsv(), false);
      assert.equal(EP.runtime.storage.isAllDaysHydrated(), false);
      flags.failNextOlderDaysTx = true;
      assert.equal(await EP.exportBackup(), false);
      assert.equal(EP.runtime.storage.isAllDaysHydrated(), false);

      const bgPromise = EP.runtime.storage.ensureAllDaysHydrated({ urgent: false });
      await new Promise<void>((r) => setImmediate(r));
      assert.equal(EP.runtime.storage.isAllDaysHydrated(), false);
      assert.equal(EP.runtime.store.getMutableState().days[oldHistoryKey], undefined);
      assert.equal(await EP.runtime.storage.ensureAllDaysHydrated({ urgent: true }), true);
      assert.equal(await bgPromise, true);
      assert.equal(EP.runtime.storage.isAllDaysHydrated(), true);
      assert.equal(must(EP.runtime.store.getMutableState().days[oldHistoryKey]).headline, 'Ancient session >90d ago');
      assert.equal(must(EP.runtime.store.getMutableState().days[EP.dateKeyOffset(oldHistoryKey, -74)]).headline, 'Archive day -74');
      const tideAfterOlder = EP.computeEnergyTide(EP.runtime.store.getMutableState(), EP.localDateKey());
      assert.equal(at(tideAfterOlder.hours, 15).minutes, 0);
      oldGoal.status = 'retired';
      assert.equal(EP.deleteSelectedGoal(), false);
      assert.equal(EP.runtime.store.getMutableState().goals.some((g) => g.id === oldGoal.id), true);
      oldGoal.status = 'planned';
    });
  });

  test('43b2. noteRepo Stage 2A/2B lazy loading, bounded 32-entry LRU, openCursor() search/export, pre-Stage-2 deletes & failure retry', async () => {
    await withMockIdbEnv(async ({ now, recentKey, idbStores, counters, flags }) => {
      await EP.runtime.storage.hydrate();
      await EP.runtime.noteRepo.ensureIndex();
      assert.equal(counters.noteKeyReads, 1);
      assert.equal(counters.notesReads, 0);
      assert.equal(EP.runtime.noteRepo.isIndexHydrated(), true);
      assert.equal(EP.runtime.noteRepo.hasKey('scratch'), true);
      assert.equal(EP.runtime.noteRepo.hasKey(noteKey('diary:2026-12-20')), true);
      assert.equal(EP.runtime.noteRepo.getCached(noteKey('diary:2026-12-20')), null);
      assert.equal(EP.buildWorkspaceSnapshot(EP.runtime.store.getMutableState(), recentKey, { includePrivateText: true }).notesCount, 2);

      getMockEl('notes-drawer').hidden = false;
      EP.runtime.ui.setNotesDrawerState({ tab: 'diary' });
      EP.runtime.ui.setNotesDrawerState({ diaryDateKey: iso('2026-12-20') });
      EP.renderNotesDrawer(true);
      assert.equal(getMockEl('notes-textarea').readOnly, true);
      assert.equal(EP.saveActiveNoteDraft('Premature wipe attempt'), false);
      assert.equal(must(idbStores.notes.get('diary:2026-12-20')).body, 'Multi-year lazy diary entry');
      await EP.runtime.noteRepo.load(noteKey('diary:2026-12-20'));
      EP.renderNotesDrawer(true);
      assert.equal(getMockEl('notes-textarea').readOnly, false);
      assert.equal(getMockEl('notes-textarea').value, 'Multi-year lazy diary entry');
      getMockEl('notes-drawer').hidden = true;
      EP.runtime.ui.setNotesDrawerState({ tab: 'scratch' });
      EP.runtime.ui.setNotesDrawerState({ diaryDateKey: null });

      const singleBeforeScratch = counters.noteSingleReads;
      await EP.runtime.noteRepo.load('scratch');
      assert.equal(counters.noteSingleReads, singleBeforeScratch + 1);
      assert.equal(counters.notesReads, 0);
      assert.equal(must(EP.runtime.noteRepo.getCached('scratch')).body, 'Deferred note payload');
      assert.equal(EP.runtime.noteRepo.isLoaded('scratch'), true);

      const seqBeforeNote = EP.runtime.store.getMutableState().clock.seq;
      const notesTsBefore = EP.runtime.store.getMutableState().clock.notesUpdatedAt;
      assert.equal(EP.runtime.noteRepo.save('scratch', 'Local v1 after Stage 2A', true), true);
      await EP.runtime.noteRepo.flush();
      assert.equal(EP.runtime.store.getMutableState().clock.seq, seqBeforeNote);
      assert.ok(EP.runtime.store.getMutableState().clock.notesUpdatedAt > notesTsBefore);
      assert.equal(must(idbStores.meta.get('clock'))['notesUpdatedAt'], EP.runtime.store.getMutableState().clock.notesUpdatedAt);
      assert.equal(must(idbStores.notes.get('scratch')).body, 'Local v1 after Stage 2A');
      idbStores.notes.set('scratch', { key: noteKey('scratch'), body: 'Remote v2 from Tab B', updatedAt: Date.now() + 5000 });
      assert.equal(await EP.runtime.storage.syncFromRemote({
        kind: 'notes', prevSeq: EP.runtime.store.getMutableState().clock.seq, seq: EP.runtime.store.getMutableState().clock.seq,
        changed: { replaceAll: false, config: false, workspace: false, notes: [noteKey('scratch')] }
      }), true);
      assert.equal(must(EP.runtime.noteRepo.getCached('scratch')).body, 'Remote v2 from Tab B');

      for (let i = 1; i <= 38; i += 1) {
        const k = i <= 28 ? `diary:2025-01-${String(i).padStart(2, '0')}` : `domain:lru_dom_${i}`;
        idbStores.notes.set(k, { key: noteKey(k), body: `Archive entry #${i} ${i === 3 ? 'needle_oldest' : 'common_token'}`, updatedAt: now + i });
      }
      assert.equal(await EP.runtime.storage.syncFromRemote(null), true);
      EP.runtime.noteRepo.save('scratch', 'Pinned dirty unsaved_needle', false);
      for (let i = 1; i <= 38; i += 1) {
        const k = i <= 28 ? `diary:2025-01-${String(i).padStart(2, '0')}` : `domain:lru_dom_${i}`;
        await EP.runtime.noteRepo.load(noteKey(k));
      }
      assert.equal(EP.runtime.noteRepo.getCacheSize(), EP.NOTE_CACHE_MAX);
      assert.equal(EP.runtime.noteRepo.isLoaded(noteKey('diary:2025-01-01')), false);
      assert.equal(EP.runtime.noteRepo.hasKey(noteKey('diary:2025-01-01')), true);
      assert.equal(must(EP.runtime.noteRepo.getCached('scratch')).body, 'Pinned dirty unsaved_needle');

      const cursorsBefore = counters.noteCursorReads;
      const diskHits = await EP.runtime.noteRepo.search('needle_oldest', 12);
      assert.equal(diskHits.length, 1);
      assert.equal(at(diskHits, 0).key, 'diary:2025-01-03');
      const dirtyHits = await EP.runtime.noteRepo.search('unsaved_needle', 12);
      assert.equal(dirtyHits.length, 1);
      assert.equal(at(dirtyHits, 0).key, 'scratch');
      EP.runtime.noteRepo.save(noteKey('diary:2025-01-03'), '', false);
      assert.equal((await EP.runtime.noteRepo.search('needle_oldest', 12)).length, 0);
      EP.runtime.noteRepo.save(noteKey('diary:2025-01-03'), 'Archive entry #3 needle_oldest', false);
      assert.ok(counters.noteCursorReads >= cursorsBefore + 3);
      assert.equal(counters.notesReads, 0);
      assert.equal(EP.runtime.noteRepo.getCacheSize(), EP.NOTE_CACHE_MAX);

      await EP.runtime.noteRepo.flush();
      const exportedNotes = await EP.runtime.noteRepo.exportAll();
      assert.equal(must(exportedNotes.scratch).body, 'Pinned dirty unsaved_needle');
      assert.equal(must(exportedNotes[noteKey('diary:2026-12-20')]).body, 'Multi-year lazy diary entry');
      assert.equal(must(exportedNotes[noteKey('diary:2025-01-03')]).body.includes('needle_oldest'), true);
      assert.equal(Object.keys(exportedNotes).length, 40);
      assert.equal(counters.notesReads, 0);
      assert.equal(EP.runtime.noteRepo.getCacheSize(), EP.NOTE_CACHE_MAX);

      const replaceNotes: Record<string, NoteRecord> = {};
      for (let i = 1; i <= 36; i += 1) {
        const k = `domain:rep_dom_${i}`;
        replaceNotes[k] = { key: noteKey(k), body: `Replaced body #${i}`, updatedAt: now + 500 + i };
      }
      assert.equal(await EP.runtime.storage.replaceAll(EP.runtime.store.getMutableState(), replaceNotes), true);
      assert.equal(idbStores.notes.size, 36);
      assert.equal(EP.runtime.noteRepo.getCacheSize(), EP.NOTE_CACHE_MAX);
      assert.equal(EP.runtime.noteRepo.listKeys().length, 36);
      assert.equal(EP.runtime.noteRepo.isLoaded(noteKey('domain:rep_dom_1')), false);
      const loadedOldestRep = must(await EP.runtime.noteRepo.load(noteKey('domain:rep_dom_1')));
      assert.equal(loadedOldestRep.body, 'Replaced body #1');

      idbStores.meta.clear();
      idbStores.goals.clear();
      idbStores.days.clear();
      idbStores.calendar.clear();
      idbStores.notes.clear();
      idbStores.notes.set('domain:orphan_d', { key: noteKey('domain:orphan_d'), body: 'Stale note', updatedAt: now - 1000 });
      idbStores.notes.set('scratch', { key: noteKey('scratch'), body: 'Preserved IDB note', updatedAt: now });
      await EP.runtime.storage.hydrate();
      assert.equal(EP.runtime.noteRepo.isIndexHydrated(), false);
      const notesTsPreGhostDel = must(idbStores.meta.get('clock'))['notesUpdatedAt'];
      EP.runtime.noteRepo.deleteMany([noteKey('domain:never_existed_xyz')]);
      await EP.runtime.noteRepo.ensureIndex();
      assert.equal(must(idbStores.meta.get('clock'))['notesUpdatedAt'], notesTsPreGhostDel);
      idbStores.notes.set('domain:orphan_d', { key: noteKey('domain:orphan_d'), body: 'Stale note', updatedAt: now - 1000 });
      await EP.runtime.storage.hydrate();
      assert.equal(EP.runtime.noteRepo.isIndexHydrated(), false);
      EP.runtime.noteRepo.deleteMany([noteKey('domain:orphan_d'), noteKey('domain:ghost_skip')]);
      EP.runtime.noteRepo.save(noteKey('goal:goal_primary'), 'Pre-Stage-2 goal note', true);
      EP.runtime.noteRepo.save(noteKey('diary:2026-12-22'), '   \n\t  ', true);
      await EP.runtime.noteRepo.ensureIndex();
      const postFreshNotes = await EP.runtime.noteRepo.exportAll();
      assert.equal(must(postFreshNotes.scratch).body, 'Preserved IDB note');
      assert.equal(must(postFreshNotes[noteKey('goal:goal_primary')]).body, 'Pre-Stage-2 goal note');
      assert.equal(postFreshNotes[noteKey('domain:orphan_d')], undefined);
      assert.equal(idbStores.notes.has('domain:orphan_d'), false);
      assert.equal(idbStores.notes.has('diary:2026-12-22'), false);
      assert.equal(EP.runtime.noteRepo.hasKey(noteKey('diary:2026-12-22')), false);

      // Pre-index clear of an absent key fires onNoteCommitted([k], true) on index hydration, and transient index failure still hides pendingPreIndexDeletes from search() & exportAll()
      idbStores.notes.set('domain:pre_del_leak', { key: noteKey('domain:pre_del_leak'), body: 'secret_deleted_needle', updatedAt: now });
      await EP.runtime.storage.hydrate();
      assert.equal(EP.runtime.noteRepo.isIndexHydrated(), false);
      flags.failNoteKeyReads = true;
      try {
        EP.runtime.noteRepo.deleteMany([noteKey('domain:pre_del_leak')]);
        const leakSearchHits = await EP.runtime.noteRepo.search('secret_deleted_needle', 12);
        assert.equal(leakSearchHits.length, 0);
        assert.equal(EP.runtime.noteRepo.isIndexHydrated(), false);
        const leakExport = await EP.runtime.noteRepo.exportAll();
        assert.equal(leakExport[noteKey('domain:pre_del_leak')], undefined);
        assert.equal(EP.runtime.noteRepo.isIndexHydrated(), false);
      } finally {
        flags.failNoteKeyReads = false;
      }
      await EP.runtime.noteRepo.ensureIndex();
      assert.equal(idbStores.notes.has('domain:pre_del_leak'), false);

      await EP.runtime.storage.hydrate();
      assert.equal(EP.runtime.noteRepo.isIndexHydrated(), false);
      const committedAbsent: NoteKey[] = [];
      const restoreCommit1 = EP.runtime.noteRepo.setCommitListener((keys, ok) => { if (ok) committedAbsent.push(...keys); });
      try {
        EP.runtime.noteRepo.save(noteKey('diary:2026-12-23'), '   ', true);
        assert.equal(EP.runtime.noteRepo.isPending(noteKey('diary:2026-12-23')), true);
        await EP.runtime.noteRepo.ensureIndex();
        assert.equal(EP.runtime.noteRepo.isPending(noteKey('diary:2026-12-23')), false);
        assert.equal(committedAbsent.includes(noteKey('diary:2026-12-23')), true);
      } finally {
        restoreCommit1();
      }

      // Pre-index MAX_NOTES enforcement reserves slots for edits to existing disk keys and drops brand-new over-cap drafts
      idbStores.notes.clear();
      idbStores.notes.set('scratch', { key: noteKey('scratch'), body: 'Existing scratch on disk', updatedAt: now });
      for (let i = 1; i < EP.MAX_NOTES; i += 1) {
        const dk = `domain:cap_d_${i}`;
        idbStores.notes.set(dk, { key: noteKey(dk), body: `Body ${i}`, updatedAt: now - i });
      }
      await EP.runtime.storage.hydrate();
      assert.equal(EP.runtime.noteRepo.isIndexHydrated(), false);
      const droppedNotes: NoteKey[] = [];
      const restoreCommit2 = EP.runtime.noteRepo.setCommitListener((keys, ok) => { if (!ok) droppedNotes.push(...keys); });
      try {
        EP.runtime.noteRepo.save('scratch', 'Updated pre-index scratch', false);
        EP.runtime.noteRepo.save(noteKey('diary:2026-12-29'), 'Over-cap brand new note', false);
        await EP.runtime.noteRepo.ensureIndex();
        assert.equal(idbStores.notes.get('scratch')?.body, 'Updated pre-index scratch');
        assert.equal(idbStores.notes.has('diary:2026-12-29'), false);
        assert.equal(droppedNotes.includes(noteKey('diary:2026-12-29')), true);
        assert.equal(EP.runtime.noteRepo.listKeys().length, EP.MAX_NOTES);
      } finally {
        restoreCommit2();
      }
      idbStores.notes.clear();
      idbStores.notes.set('scratch', { key: noteKey('scratch'), body: 'Preserved IDB note', updatedAt: now });
      await EP.runtime.storage.hydrate();
      await EP.runtime.noteRepo.ensureIndex();

      flags.failNextNoteTx = true;
      EP.runtime.noteRepo.save('scratch', 'Retry me cleanly', false);
      assert.equal(await EP.runtime.noteRepo.flush(), false);
      assert.equal(EP.runtime.noteRepo.isWriteFailed(), true);
      assert.equal(EP.runtime.noteRepo.isPending('scratch'), true);
      assert.equal(await EP.runtime.noteRepo.flush(), true);
      assert.equal(EP.runtime.noteRepo.isWriteFailed(), false);
      assert.equal(must(idbStores.notes.get('scratch')).body, 'Retry me cleanly');
    });
  });

  test('43b3. Cadence-split meta, DEVICE_PREFS_KEY boot survival, delta/full remote sync, commitNotesIdb seq safety & awaited backup restore', async () => {
    await withMockIdbEnv(async ({ recentKey, morningTs, idbStores, counters, flags, metaPuts }) => {
      await EP.runtime.storage.hydrate();
      await EP.runtime.noteRepo.ensureIndex();

      metaPuts.length = 0;
      const goalClearsBeforeDelta = counters.goalClears;
      EP.runtime.storage.mutateGoals((draft) => { at(draft.goals, 0).name = 'Delta Renamed'; }, { goalId: at(EP.runtime.store.getMutableState().goals, 0).id, immediate: true });
      await new Promise<void>((r) => setImmediate(r));
      assert.equal(counters.goalClears, goalClearsBeforeDelta);
      deepEq(metaPuts, ['clock']);
      assert.equal(must(idbStores.goals.get(at(EP.runtime.store.getMutableState().goals, 0).id)).name, 'Delta Renamed');

      metaPuts.length = 0;
      assert.equal(EP.logFocusBlock(recentKey, 25, false, { ts: morningTs + 3600000, plannedMinutes: 25 }), 25);
      await new Promise<void>((r) => setImmediate(r));
      deepEq(metaPuts, ['clock']);

      metaPuts.length = 0;
      const seqBeforeDev = EP.runtime.store.getMutableState().clock.seq;
      assert.equal(EP.toggleChime(), true);
      assert.equal(EP.runtime.store.getMutableState().clock.seq, seqBeforeDev);
      deepEq(metaPuts, []);
      assert.equal(JSON.parse(must(lsStore.get('ekagrapatta.v6.device'))).chime, false);

      const curDev = JSON.parse(must(lsStore.get('ekagrapatta.v6.device')));
      lsStore.set('ekagrapatta.v6.device', JSON.stringify({ ...curDev, theme: 'dark' }));
      assert.equal(await EP.runtime.storage.syncFromRemote(null), true);
      assert.equal(EP.runtime.store.getMutableState().device.theme, 'dark');

      const savedDev = {
        theme: 'dark',
        grayscale: true,
        textScale: 120,
        chime: false,
        railState: 'collapsed',
        railModules: { posture: false, cues: true, sleep: false },
        designCraft: { atmosphere: false, veil: false }
      };
      EP.applyThemeSurface('dark', true, 120);
      lsStore.set('ekagrapatta.v6.device', JSON.stringify(savedDev));
      EP.runtime.store.setState(EP.createDefaultState());
      EP.renderAll();
      deepEq(JSON.parse(must(lsStore.get('ekagrapatta.v6.device'))), savedDev);
      await EP.runtime.storage.hydrate();
      await EP.runtime.noteRepo.ensureIndex();
      deepEq(EP.extractDevicePrefs(EP.runtime.store.getMutableState()), savedDev);
      const beforeRoDev = lsStore.get('ekagrapatta.v6.device');
      withReadOnly(() => {
        assert.equal(EP.toggleTheme(), false);
        EP.applyThemeSurface('light', false, 100);
      });
      assert.equal(lsStore.get('ekagrapatta.v6.device'), beforeRoDev);

      const untouchedDayRef = EP.runtime.store.getMutableState().days[recentKey];
      const deltaKey = EP.dateKeyOffset(EP.localDateKey(), -1);
      const deltaDay = EP.extractDay(deltaKey, EP.sanitizeDay({ headline: 'Delta synced day', blocks: [] }));
      idbStores.days.set(deltaKey, deltaDay);
      const nextSeq = EP.runtime.store.getMutableState().clock.seq + 1;
      idbStores.meta.set('clock', { key: 'clock', version: 6, seq: nextSeq, updatedAt: Date.now() + 50, notesUpdatedAt: EP.runtime.store.getMutableState().clock.notesUpdatedAt });
      assert.equal(await EP.runtime.storage.syncFromRemote({
        kind: 'state', prevSeq: EP.runtime.store.getMutableState().clock.seq, seq: nextSeq,
        changed: { replaceAll: false, config: false, workspace: false, goals: [], deletedGoals: [], days: [deltaKey], deletedDays: [], calendar: [], deletedCalendar: [] }
      }), true);
      assert.equal(must(EP.runtime.store.getMutableState().days[deltaKey]).headline, 'Delta synced day');
      assert.equal(EP.runtime.store.getMutableState().days[recentKey], untouchedDayRef);

      assert.equal(await EP.runtime.storage.replaceAll(EP.runtime.store.getMutableState()), true);
      assert.equal(lsStore.has('ekagrapatta.v6.journal'), false);
      assert.equal(lsStore.has('ekagrapatta.v6.notes.wal'), false);

      const remoteKey = EP.dateKeyOffset(EP.localDateKey(), -3);
      const remoteDay = EP.extractDay(remoteKey, EP.sanitizeDay({ headline: 'Missed commit day', blocks: [] }));
      idbStores.days.set(remoteKey, remoteDay);
      const clockNow = idbStores.meta.get('clock');
      idbStores.meta.set('clock', { ...clockNow, seq: EP.runtime.store.getMutableState().clock.seq + 2, updatedAt: Date.now() + 100 });
      assert.equal(await EP.runtime.storage.syncFromRemote({
        kind: 'state', prevSeq: EP.runtime.store.getMutableState().clock.seq + 1, seq: EP.runtime.store.getMutableState().clock.seq + 2,
        changed: { replaceAll: false, config: false, workspace: false, goals: [], deletedGoals: [], days: [], deletedDays: [], calendar: [], deletedCalendar: [] }
      }), true);
      assert.equal(must(EP.runtime.store.getMutableState().days[remoteKey]).headline, 'Missed commit day');

      metaPuts.length = 0;
      const seqBeforeLocal = EP.runtime.store.getMutableState().clock.seq;
      const updBeforeLocal = EP.runtime.store.getMutableState().clock.updatedAt;
      assert.equal(EP.recordBackupTimestamp(Date.now()), true);
      assert.equal(EP.setPosture('standing'), true);
      EP.runtime.storage.mutateLocal((draft) => { draft.local.intentText = 'Flushed before reload'; });
      assert.equal(EP.runtime.store.getMutableState().clock.seq, seqBeforeLocal);
      assert.equal(EP.runtime.store.getMutableState().clock.updatedAt, updBeforeLocal);
      assert.equal(await EP.runtime.storage.flushPending(), true);
      deepEq(metaPuts, ['local']);
      assert.equal(must(idbStores.meta.get('local'))['intentText'], 'Flushed before reload');
      assert.equal(must(idbStores.meta.get('local'))['posture'], 'standing');
      assert.equal('intentText' in must(idbStores.meta.get('workspace')), false);
      assert.equal('posture' in must(idbStores.meta.get('workspace')), false);

      idbStores.meta.set('local', { ...idbStores.meta.get('local'), intentText: 'Remote local intent' });
      assert.equal(await EP.runtime.storage.syncFromRemote({ kind: 'local', seq: EP.runtime.store.getMutableState().clock.seq, changed: { local: true } }), true);
      assert.equal(EP.runtime.store.getMutableState().local.intentText, 'Remote local intent');
      idbStores.meta.set('local', { ...idbStores.meta.get('local'), lastRestIdx: 2 });
      assert.equal(await EP.runtime.storage.syncFromRemote(null), true);
      assert.equal(EP.runtime.store.getMutableState().local.lastRestIdx, 2);

      const committedSeq = Number(must(idbStores.meta.get('clock'))['seq']);
      EP.runtime.storage.mutateConfig((draft) => { draft.config.focusMin = 30; });
      assert.equal(EP.runtime.store.getMutableState().clock.seq, committedSeq + 1);
      EP.runtime.noteRepo.save('scratch', 'Note flushed while core pending', false);
      assert.equal(await EP.runtime.noteRepo.flush(), true);
      assert.equal(must(idbStores.meta.get('clock'))['seq'], committedSeq);
      assert.equal(must(idbStores.meta.get('clock'))['notesUpdatedAt'], EP.runtime.store.getMutableState().clock.notesUpdatedAt);
      assert.equal(must(idbStores.notes.get('scratch')).body, 'Note flushed while core pending');
      assert.equal(await EP.runtime.storage.flushPending(), true);
      assert.equal(must(idbStores.meta.get('clock'))['seq'], committedSeq + 1);
      assert.equal(must(idbStores.meta.get('config'))['focusMin'], 30);

      const bkpSrc = EP.createDefaultState();
      bkpSrc.config.focusMin = 42;
      const bkpJson = JSON.stringify(EP.buildBackupPayload(bkpSrc));
      const origBkpConfirm = ctx.window.confirm;
      ctx.window.confirm = () => true;
      try {
        flags.failNextCoreTx = true;
        assert.equal(await EP.applyBackupJsonText(bkpJson), false);
        assert.ok(getMockEl('toast').textContent.includes('IndexedDB commit failed'));
        assert.equal(await EP.runtime.storage.flushPending(), true);
        assert.equal(must(idbStores.meta.get('config'))['focusMin'], 42);
        bkpSrc.config.focusMin = 45;
        assert.equal(await EP.applyBackupJsonText(JSON.stringify(EP.buildBackupPayload(bkpSrc))), true);
        assert.equal(must(idbStores.meta.get('config'))['focusMin'], 45);
        assert.equal(getMockEl('toast').textContent, 'Backup imported into IndexedDB.');
        assert.equal(EP.runtime.store.getMutableState().local.intentText, 'Remote local intent');
        assert.equal(EP.runtime.store.getMutableState().local.lastRestIdx, 2);
      } finally {
        ctx.window.confirm = origBkpConfirm;
      }

      // Background-closed IDB handle (InvalidStateError after iPadOS sleep) auto-reopens and retries once across core, local, and note writes
      const opensBeforeRetry = counters.dbOpens;
      flags.failNextClosedTx = true;
      EP.runtime.storage.mutateConfig((draft) => { draft.config.focusMin = 35; });
      assert.equal(await EP.runtime.storage.flushPending(), true);
      assert.equal(counters.dbOpens, opensBeforeRetry + 1);
      assert.equal(must(idbStores.meta.get('config'))['focusMin'], 35);

      flags.failNextClosedTx = true;
      EP.runtime.storage.mutateLocal((draft) => { draft.local.intentText = 'Auto-reopened local write'; });
      assert.equal(await EP.runtime.storage.flushPending(), true);
      assert.equal(counters.dbOpens, opensBeforeRetry + 2);
      assert.equal(must(idbStores.meta.get('local'))['intentText'], 'Auto-reopened local write');

      flags.failNextClosedTx = true;
      EP.runtime.noteRepo.save('scratch', 'Auto-reopened note write', false);
      assert.equal(await EP.runtime.noteRepo.flush(), true);
      assert.equal(counters.dbOpens, opensBeforeRetry + 3);
      assert.equal(must(idbStores.notes.get('scratch')).body, 'Auto-reopened note write');

      // Background-closed IDB handle also auto-reopens cleanly on read paths (index, note load, search, export, remote sync)
      idbStores.notes.set('diary:2026-11-11', { key: noteKey('diary:2026-11-11'), body: 'Reopened read needle alpha', updatedAt: Date.now() });
      EP.runtime.noteRepo.reset(null, false);
      flags.failNextClosedReadTx = true;
      assert.equal(await EP.runtime.noteRepo.ensureIndex(), true);
      assert.equal(counters.dbOpens, opensBeforeRetry + 4);
      assert.equal(EP.runtime.noteRepo.hasKey(noteKey('diary:2026-11-11')), true);
      assert.equal(EP.runtime.noteRepo.isLoaded(noteKey('diary:2026-11-11')), false);

      flags.failNextClosedReadTx = true;
      const loadedReopen = await EP.runtime.noteRepo.load(noteKey('diary:2026-11-11'));
      assert.equal(loadedReopen?.body, 'Reopened read needle alpha');
      assert.equal(counters.dbOpens, opensBeforeRetry + 5);

      flags.failNextClosedReadTx = true;
      const searchReopen = await EP.runtime.noteRepo.search('read needle alpha', 12);
      assert.equal(searchReopen.length, 1);
      assert.equal(at(searchReopen, 0).key, 'diary:2026-11-11');
      assert.equal(counters.dbOpens, opensBeforeRetry + 6);

      flags.failNextClosedReadTx = true;
      const exportReopen = await EP.runtime.noteRepo.exportAll();
      assert.equal(exportReopen[noteKey('diary:2026-11-11')]?.body, 'Reopened read needle alpha');
      assert.equal(counters.dbOpens, opensBeforeRetry + 7);

      idbStores.meta.set('local', { ...idbStores.meta.get('local'), intentText: 'Reopened remote local sync' });
      flags.failNextClosedReadTx = true;
      assert.equal(await EP.runtime.storage.syncFromRemote({ kind: 'local', seq: EP.runtime.store.getMutableState().clock.seq, changed: { local: true } }), true);
      assert.equal(EP.runtime.store.getMutableState().local.intentText, 'Reopened remote local sync');
      assert.equal(counters.dbOpens, opensBeforeRetry + 8);

      // Transient note read error during full remote sync MUST NOT delete cached notes
      const ckReconcile = idbStores.meta.get('clock');
      idbStores.meta.set('clock', { ...ckReconcile, seq: EP.runtime.store.getMutableState().clock.seq + 1, updatedAt: Date.now() + 200 });
      flags.failNoteReads = true;
      try {
        assert.equal(await EP.runtime.storage.syncFromRemote(null), true);
      } finally {
        flags.failNoteReads = false;
      }
      assert.equal(EP.runtime.noteRepo.getCached(noteKey('diary:2026-11-11'))?.body, 'Reopened read needle alpha');
      assert.equal(EP.runtime.noteRepo.hasKey(noteKey('diary:2026-11-11')), true);

      // WebKit process-reclaim AbortError / UnknownError ("Connection to Indexed Database server lost") auto-reopens & retries once, while unrelated AbortError does NOT trigger futile reopen
      const opensBeforeAbort = counters.dbOpens;
      flags.failNextLostConnAbortTx = true;
      EP.runtime.storage.mutateLocal((draft) => { draft.local.intentText = 'Reopened after WebKit AbortError'; });
      assert.equal(await EP.runtime.storage.flushPending(), true);
      assert.equal(counters.dbOpens, opensBeforeAbort + 1);
      assert.equal(must(idbStores.meta.get('local'))['intentText'], 'Reopened after WebKit AbortError');

      flags.failNextLostConnUnknownTx = true;
      EP.runtime.storage.mutateLocal((draft) => { draft.local.intentText = 'Reopened after WebKit UnknownError'; });
      assert.equal(await EP.runtime.storage.flushPending(), true);
      assert.equal(counters.dbOpens, opensBeforeAbort + 2);
      assert.equal(must(idbStores.meta.get('local'))['intentText'], 'Reopened after WebKit UnknownError');

      flags.failNextGenericAbortTx = true;
      EP.runtime.storage.mutateLocal((draft) => { draft.local.intentText = 'Generic abort stays queued'; });
      assert.equal(await EP.runtime.storage.flushPending(), false);
      assert.equal(counters.dbOpens, opensBeforeAbort + 2);
      assert.equal(await EP.runtime.storage.flushPending(), true);

      // Multi-tab remote sync arriving while local/core/note writes are pending stays armed (not silently dropped) and auto-applies via onWriteIdle() once local writes drain
      const origHidden112 = ctx.document.hidden;
      ctx.document.hidden = false;
      try {
        EP.runtime.storage.mutateLocal((draft) => { draft.local.intentText = 'Pending local lane write'; });
        assert.equal(EP.runtime.storage.isSyncBusyOrDirty({ kind: 'local' }), true);
        assert.equal(EP.runtime.storage.isSyncBusyOrDirty({ kind: 'state' }), true);
        assert.equal(EP.runtime.storage.isSyncBusyOrDirty({ kind: 'device' }), false);

        const remoteSeq112 = EP.runtime.store.getMutableState().clock.seq + 1;
        idbStores.meta.set('clock', { ...idbStores.meta.get('clock'), seq: remoteSeq112, updatedAt: Date.now() + 500 });
        idbStores.meta.set('config', { ...idbStores.meta.get('config'), focusMin: 40 });
        const deferredOk = await EP.maybeApplyRemoteSync({
          kind: 'state',
          prevSeq: EP.runtime.store.getMutableState().clock.seq,
          seq: remoteSeq112,
          changed: { replaceAll: false, config: true, workspace: false, local: false, goals: [], deletedGoals: [], days: [], deletedDays: [], calendar: [], deletedCalendar: [] }
        });
        assert.equal(deferredOk, false);
        assert.equal(EP.hasPendingRemoteSync(), true);
        assert.equal(EP.runtime.store.getMutableState().config.focusMin, 35);

        // Flushing local lane drains localPending -> onWriteIdle() schedules flushPendingRemoteSync() -> remote focusMin=40 applies automatically
        assert.equal(await EP.runtime.storage.flushPending(), true);
        await new Promise<void>((r) => setTimeout(r, 15));
        assert.equal(EP.hasPendingRemoteSync(), false);
        assert.equal(EP.runtime.store.getMutableState().config.focusMin, 40);

        // Same resilience for note lane: pending debounced note save defers sibling state commit and auto-retries on note flush
        EP.runtime.noteRepo.save('scratch', 'Pending note before remote sync', false);
        assert.equal(EP.runtime.storage.isSyncBusyOrDirty({ kind: 'state' }), true);
        const remoteSeq112b = EP.runtime.store.getMutableState().clock.seq + 1;
        idbStores.meta.set('clock', { ...idbStores.meta.get('clock'), seq: remoteSeq112b, updatedAt: Date.now() + 1000 });
        idbStores.meta.set('config', { ...idbStores.meta.get('config'), focusMin: 45 });
        const deferredNoteOk = await EP.maybeApplyRemoteSync({
          kind: 'state',
          prevSeq: EP.runtime.store.getMutableState().clock.seq,
          seq: remoteSeq112b,
          changed: { replaceAll: false, config: true, workspace: false, local: false, goals: [], deletedGoals: [], days: [], deletedDays: [], calendar: [], deletedCalendar: [] }
        });
        assert.equal(deferredNoteOk, false);
        assert.equal(EP.hasPendingRemoteSync(), true);
        assert.equal(await EP.runtime.noteRepo.flush(), true);
        await new Promise<void>((r) => setTimeout(r, 15));
        assert.equal(EP.hasPendingRemoteSync(), false);
        assert.equal(EP.runtime.store.getMutableState().config.focusMin, 45);

        // clearPendingRemoteSync() disarms stale queued remote sync hints cleanly (used before confirmed backup restores)
        EP.runtime.storage.mutateLocal((draft) => { draft.local.intentText = 'Arm before clear test'; });
        await EP.maybeApplyRemoteSync({ kind: 'state', changed: { replaceAll: true } });
        assert.equal(EP.hasPendingRemoteSync(), true);
        EP.clearPendingRemoteSync();
        assert.equal(EP.hasPendingRemoteSync(), false);
        assert.equal(await EP.runtime.storage.flushPending(), true);

        // Notes Drawer search skips redundant openCursor() scans on tab switches / cold noteRepo.load(), and refreshes when noteRepo.getRev() changes
        idbStores.notes.set('diary:2026-11-12', { key: noteKey('diary:2026-11-12'), body: 'Cold unloaded diary entry', updatedAt: Date.now() });
        EP.runtime.noteRepo.reset(null, false);
        assert.equal(await EP.runtime.noteRepo.ensureIndex(), true);
        EP.openNotesDrawer('scratch');
        await EP.runtime.noteRepo.load('scratch');
        EP.toggleNotesSearch(true);
        EP.runtime.ui.setNotesDrawerState({ searchQuery: 'needle alpha' });
        const revBeforeSearch = EP.runtime.noteRepo.getRev();
        const cursorReadsBefore = counters.noteCursorReads;
        EP.renderNotesDrawer(true);
        await new Promise<void>((r) => setTimeout(r, 15));
        const cursorReadsAfterFirst = counters.noteCursorReads;
        assert.equal(cursorReadsAfterFirst, cursorReadsBefore + 1);
        assert.equal(getMockEl('notes-search-results').textContent.includes('Searching notes'), false);
        assert.equal(getMockEl('notes-search-results').querySelectorAll('[data-note-hit-key]').length, 1);

        // Switching tabs & cold noteRepo.load() must NOT bump noteRepo.getRev() or re-run openCursor()
        EP.setNotesTab('diary');
        assert.equal(EP.runtime.noteRepo.isLoaded(noteKey('diary:2026-11-12')), false);
        const coldLoaded = await EP.runtime.noteRepo.load(noteKey('diary:2026-11-12'));
        assert.equal(coldLoaded?.body, 'Cold unloaded diary entry');
        EP.renderNotesDrawer(true);
        await new Promise<void>((r) => setTimeout(r, 15));
        assert.equal(EP.runtime.noteRepo.getRev(), revBeforeSearch);
        assert.equal(counters.noteCursorReads, cursorReadsAfterFirst);
        assert.equal(getMockEl('notes-search-results').textContent.includes('Searching notes'), false);

        // Mutating a note bumps noteRepo.getRev(), so next renderNotesDrawer() refreshes search hits
        assert.equal(EP.runtime.noteRepo.save('scratch', 'Another needle alpha hit', false), true);
        assert.ok(EP.runtime.noteRepo.getRev() > revBeforeSearch);
        EP.renderNotesDrawer(true);
        await new Promise<void>((r) => setTimeout(r, 15));
        assert.equal(counters.noteCursorReads, cursorReadsAfterFirst + 1);
        assert.equal(getMockEl('notes-search-results').querySelectorAll('[data-note-hit-key]').length, 2);
        EP.closeModal('notes-drawer');
        await EP.runtime.noteRepo.flush();
      } finally {
        ctx.document.hidden = origHidden112;
      }
    });
  });

  test('43b4. Committed-only monotonic notesUpdatedAt, stale-history race guard, withStorageLock serialization, workspace:replaced & MAX_NOTES cap', async () => {
    await withMockIdbEnv(async ({ recentKey, oldHistoryKey, idbStores, flags }) => {
      await EP.runtime.storage.hydrate();
      await EP.runtime.noteRepo.ensureIndex();

      const committedNotesBeforeDraft = Number(must(idbStores.meta.get('clock'))['notesUpdatedAt']);
      assert.equal(EP.runtime.store.getMutableState().clock.notesUpdatedAt, committedNotesBeforeDraft);
      EP.runtime.noteRepo.save('scratch', 'Uncommitted draft text', false);
      assert.equal(EP.runtime.store.getMutableState().clock.notesUpdatedAt, committedNotesBeforeDraft);
      EP.runtime.storage.mutateConfig((draft) => { draft.config.focusMin = 47; }, { immediate: true });
      await new Promise<void>((r) => setImmediate(r));
      assert.equal(must(idbStores.meta.get('config'))['focusMin'], 47);
      assert.equal(must(idbStores.meta.get('clock'))['notesUpdatedAt'], committedNotesBeforeDraft);
      flags.failNextNoteTx = true;
      assert.equal(await EP.runtime.noteRepo.flush(), false);
      assert.equal(EP.runtime.store.getMutableState().clock.notesUpdatedAt, committedNotesBeforeDraft);
      assert.equal(must(idbStores.meta.get('clock'))['notesUpdatedAt'], committedNotesBeforeDraft);
      assert.equal(await EP.runtime.noteRepo.flush(), true);
      const notesAfterRetry = EP.runtime.store.getMutableState().clock.notesUpdatedAt;
      assert.ok(notesAfterRetry > committedNotesBeforeDraft);
      assert.equal(must(idbStores.meta.get('clock'))['notesUpdatedAt'], notesAfterRetry);
      const remoteNewerNotesTs = notesAfterRetry + 5000;
      idbStores.meta.set('clock', { ...idbStores.meta.get('clock'), notesUpdatedAt: remoteNewerNotesTs });
      EP.runtime.storage.mutateConfig((draft) => { draft.config.focusMin = 48; }, { immediate: true });
      await new Promise<void>((r) => setImmediate(r));
      assert.equal(must(idbStores.meta.get('clock'))['notesUpdatedAt'], remoteNewerNotesTs);
      assert.equal(EP.runtime.store.getMutableState().clock.notesUpdatedAt, remoteNewerNotesTs);
      assert.equal(await EP.runtime.storage.replaceAll(EP.runtime.store.getMutableState(), {}), true);
      assert.equal(idbStores.notes.size, 0);
      assert.ok(EP.runtime.store.getMutableState().clock.notesUpdatedAt > remoteNewerNotesTs);
      assert.equal(must(idbStores.meta.get('clock'))['notesUpdatedAt'], EP.runtime.store.getMutableState().clock.notesUpdatedAt);

      idbStores.days.clear();
      idbStores.days.set(recentKey, EP.extractDay(recentKey, EP.sanitizeDay({ headline: 'Pre-import recent' })));
      idbStores.days.set(oldHistoryKey, EP.extractDay(oldHistoryKey, EP.sanitizeDay({ headline: 'Pre-import ancient day' })));
      for (let i = 1; i <= 74; i += 1) {
        const dk = EP.dateKeyOffset(oldHistoryKey, -i);
        idbStores.days.set(dk, EP.extractDay(dk, EP.sanitizeDay({ headline: `Pre-import archive -${i}` })));
      }
      await EP.runtime.storage.hydrate();
      assert.equal(EP.runtime.storage.isAllDaysHydrated(), false);
      const raceBgPromise = EP.runtime.storage.ensureAllDaysHydrated({ urgent: false });
      await new Promise<void>((r) => setImmediate(r));
      assert.equal(EP.runtime.storage.isAllDaysHydrated(), false);
      assert.equal(EP.runtime.store.getMutableState().days[oldHistoryKey], undefined);
      const freshImportedOldKey = EP.dateKeyOffset(oldHistoryKey, -200);
      idbStores.days.clear();
      idbStores.days.set(recentKey, EP.extractDay(recentKey, EP.sanitizeDay({ headline: 'Post-import recent' })));
      idbStores.days.set(freshImportedOldKey, EP.extractDay(freshImportedOldKey, EP.sanitizeDay({ headline: 'Fresh backup archive day' })));
      const raceClock = idbStores.meta.get('clock');
      idbStores.meta.set('clock', { ...raceClock, seq: EP.runtime.store.getMutableState().clock.seq + 1, updatedAt: Date.now() + 200 });
      assert.equal(await EP.runtime.storage.syncFromRemote({
        kind: 'state', prevSeq: EP.runtime.store.getMutableState().clock.seq, seq: EP.runtime.store.getMutableState().clock.seq + 1,
        changed: { replaceAll: true, config: true, workspace: true, local: true, goals: [], deletedGoals: [], days: [recentKey, freshImportedOldKey], deletedDays: [], calendar: [], deletedCalendar: [] }
      }), true);
      assert.equal(await raceBgPromise, true);
      assert.equal(EP.runtime.storage.isAllDaysHydrated(), true);
      assert.equal(must(EP.runtime.store.getMutableState().days[recentKey]).headline, 'Post-import recent');
      assert.equal(must(EP.runtime.store.getMutableState().days[freshImportedOldKey]).headline, 'Fresh backup archive day');
      assert.equal(EP.runtime.store.getMutableState().days[oldHistoryKey], undefined);
      assert.equal(EP.runtime.store.getMutableState().days[EP.dateKeyOffset(oldHistoryKey, -74)], undefined);

      const wsReplacedEvents: Array<BlockLifecyclePayload<'workspace:replaced'>> = [];
      const offWs = EP.onBlockEvent((...args) => {
        if (args[0] === 'workspace:replaced') wsReplacedEvents.push(args[1]);
      });
      let inLock = 0;
      let maxConcurrentLocks = 0;
      ctx.navigator.locks = {
        request: async (_name, cb) => {
          inLock += 1;
          if (inLock > maxConcurrentLocks) maxConcurrentLocks = inLock;
          try {
            await new Promise<void>((r) => setImmediate(r));
            return await cb();
          } finally {
            inLock -= 1;
          }
        }
      };
      try {
        EP.runtime.ui.clearAllDirtyViews();
        EP.runtime.storage.mutateDay(recentKey, (day) => {
          day.headline = 'Queued before replaceAll';
        }, { immediate: true });
        const freshReplacement = EP.createDefaultState();
        freshReplacement.days[recentKey] = EP.sanitizeDay({ headline: 'Atomic replaceAll winner' });
        const [repOk, flushOk] = await Promise.all([
          EP.runtime.storage.replaceAll(freshReplacement, { scratch: { key: 'scratch', body: 'Post-replace note', updatedAt: Date.now() } }),
          EP.runtime.storage.flushPending()
        ]);
        assert.equal(repOk, true);
        assert.equal(flushOk, true);
        assert.equal(maxConcurrentLocks, 1);
        assert.equal(must(idbStores.days.get(recentKey)).headline, 'Atomic replaceAll winner');
        assert.equal(must(idbStores.notes.get('scratch')).body, 'Post-replace note');
        assert.equal(wsReplacedEvents.length, 1);
        assert.equal(at(wsReplacedEvents, 0).source, 'replaceAll');
        assert.equal(at(wsReplacedEvents, 0).committed, true);
        assert.equal(at(wsReplacedEvents, 0).hasNotes, true);
        // Rev-driven storage.onSliceChange marks inactive 'insights' dirty on days mutation
        assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);

        const remClock = idbStores.meta.get('clock');
        idbStores.meta.set('clock', { ...remClock, seq: EP.runtime.store.getMutableState().clock.seq + 1, updatedAt: Date.now() + 500 });
        assert.equal(await EP.runtime.storage.syncFromRemote({
          kind: 'state', prevSeq: EP.runtime.store.getMutableState().clock.seq, seq: EP.runtime.store.getMutableState().clock.seq + 1,
          changed: { replaceAll: true, config: true, workspace: true, local: true, goals: [], deletedGoals: [], days: [], deletedDays: [], calendar: [], deletedCalendar: [] }
        }), true);
        assert.equal(wsReplacedEvents.length, 2);
        assert.equal(at(wsReplacedEvents, 1).source, 'remote-replaceAll');
      } finally {
        offWs();
        delete ctx.navigator.locks;
      }

      const bulkNotes: Record<string, { key: string; body: string; updatedAt: number }> = {};
      for (let i = 0; i < EP.MAX_NOTES + 5; i += 1) {
        const k = `domain:dom_cap_${i}`;
        bulkNotes[k] = { key: k, body: `Body ${i}`, updatedAt: 1000 + i };
      }
      const cappedNotes = EP.sanitizeNotes(bulkNotes);
      assert.equal(Object.keys(cappedNotes).length, EP.MAX_NOTES);
      assert.equal(cappedNotes[noteKey('domain:dom_cap_0')], undefined);
      assert.ok(cappedNotes[noteKey(`domain:dom_cap_${EP.MAX_NOTES + 4}`)]);

      EP.runtime.noteRepo.reset(cappedNotes, true);
      const capNotices: string[] = [];
      const restoreCapNotice = EP.runtime.storage.setNoticeListener((m) => capNotices.push(m));
      try {
        assert.equal(EP.runtime.noteRepo.save(noteKey('domain:dom_overflow_new'), 'Blocked new note', false), false);
        assert.equal(capNotices.length, 1);
        assert.ok(at(capNotices, 0).includes(String(EP.MAX_NOTES)));
        assert.equal(EP.runtime.noteRepo.save(noteKey(`domain:dom_cap_${EP.MAX_NOTES + 4}`), 'Updated existing note', false), true);
        assert.equal(EP.runtime.noteRepo.save(noteKey('domain:dom_cap_5'), '', false), true);
        assert.equal(EP.runtime.noteRepo.save(noteKey('domain:dom_overflow_new'), 'Allowed after delete', false), true);
      } finally {
        restoreCapNotice();
        EP.runtime.noteRepo.reset({}, true);
      }

      // Failed replaceAll followed by post-restore note edit must flush replaceAll first so the newer edit is never wiped
      const repOrderState = EP.createDefaultState();
      flags.failNextCoreTx = true;
      assert.equal(await EP.runtime.storage.replaceAll(repOrderState, { scratch: { key: 'scratch', body: 'Backup snapshot v1', updatedAt: Date.now() } }), false);
      assert.equal(EP.runtime.noteRepo.save('scratch', 'Post-restore user edit v2', false), true);
      flags.failNextCoreTx = true;
      assert.equal(await EP.runtime.noteRepo.flush(), false);
      assert.equal(EP.runtime.noteRepo.isPending('scratch'), true);
      assert.equal(await EP.runtime.noteRepo.flush(), true);
      assert.equal(idbStores.notes.get('scratch')?.body, 'Post-restore user edit v2');
      assert.equal(await EP.runtime.storage.flushPending(), true);
      assert.equal(idbStores.notes.get('scratch')?.body, 'Post-restore user edit v2');

      const prevRestIdx = EP.runtime.store.getMutableState().local.lastRestIdx;
      patchTimer({ selectedRestIdx: 99 });
      assert.equal(EP.resolveRestSelectionIdx(null, EP.runtime.store.getMutableState()), EP.getRestActivities(EP.runtime.store.getMutableState()).length - 1);
      assert.equal(EP.runtime.store.getMutableState().local.lastRestIdx, prevRestIdx);
      patchTimer({ selectedRestIdx: 0 });

      assert.equal(lsStore.has('ekagrapatta.v6.journal'), false);
      assert.equal(lsStore.has('ekagrapatta.v6.notes.wal'), false);
    });
  });

  test('49a. Milestone v1.5 Floor Units (Blocks/Minutes), Explicit vs Relative Day Modes, Weekly Rhythm & Settings UI', () => {
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    assert.equal(EP.MAX_RHYTHM_SEASONS, 48);

    // Formatting & conversion helpers
    assert.equal(EP.formatFloorValue(4, 'blocks'), '4');
    assert.equal(EP.formatFloorValue(120, 'minutes'), '2h');
    assert.equal(EP.formatFloorRatio(75, 120, 'minutes'), '1h 15m/2h');
    assert.equal(EP.formatFloorTargetLabel(1, 'blocks'), '1 block');
    assert.equal(EP.formatFloorOffset(-60, 'minutes'), '−1h');
    assert.equal(EP.convertFloorValue(4, 'blocks', 'minutes', 25, 1), 105);
    assert.equal(EP.convertFloorValue(120, 'minutes', 'blocks', 25, 1), 5);
    assert.equal(EP.convertFloorValue(0, 'blocks', 'minutes', 25, 0), 0);
    // Strict positivity on >0 unit conversion (never rounds a non-zero floor to 0)
    assert.equal(EP.convertFloorValue(1, 'blocks', 'minutes', 5, 0), 15);
    assert.equal(EP.convertFloorValue(15, 'minutes', 'blocks', 50, 0), 1);

    // Explicit -> Relative -> step Standard -> Light & Sprint float automatically
    EP.openSettingsModal('prefs');
    try {
      assert.equal(EP.setFloorModeCalc('relative'), true);
      assert.equal(EP.runtime.store.getMutableState().config.defaultRhythm.modeCalc, 'relative');
      assert.equal(EP.runtime.store.getMutableState().config.defaultRhythm.offsets.light, -2);
      assert.equal(EP.runtime.store.getMutableState().config.defaultRhythm.offsets.sprint, 2);
      assert.equal(EP.stepDefaultFloorMode('standard', 2), true); // 4 -> 6
      assert.equal(EP.computeScheduledModeFloor(EP.runtime.store.getMutableState().config.defaultRhythm, 'blocks', 'light'), 4);
      assert.equal(EP.computeScheduledModeFloor(EP.runtime.store.getMutableState().config.defaultRhythm, 'blocks', 'sprint'), 8);
      assert.equal(EP.stepDefaultFloorMode('rest', 1), true); // Maintenance Rest = 1 block
      assert.equal(EP.computeScheduledModeFloor(EP.runtime.store.getMutableState().config.defaultRhythm, 'blocks', 'rest'), 1);

      // Relative Light offset clamps at -standard (no dead-zone clicks below resolved 0)
      assert.equal(EP.stepDefaultFloorMode('light', -4), true); // -2 -> -6 (resolved 0)
      assert.equal(EP.runtime.store.getMutableState().config.defaultRhythm.offsets.light, -6);
      assert.equal(EP.stepDefaultFloorMode('light', -1), false); // clamped at -standard
      assert.equal(EP.stepDefaultFloorMode('light', 4), true); // restore to -2

      // Switching back to Explicit materializes computed Light=4, Sprint=8
      assert.equal(EP.setFloorModeCalc('explicit'), true);
      assert.equal(EP.runtime.store.getMutableState().config.defaultRhythm.modes.light, 4);
      assert.equal(EP.runtime.store.getMutableState().config.defaultRhythm.modes.sprint, 8);

      // Switching floorUnit to Minutes converts profile cleanly & renders continuous SVG progress bar on Focus
      assert.equal(EP.setFloorUnit('minutes'), true);
      assert.equal(EP.runtime.store.getMutableState().config.floorUnit, 'minutes');
      assert.ok(EP.runtime.store.getMutableState().config.defaultRhythm.modes.standard >= 15);
      assert.equal(getMockEl('settings-floor-unit-pill').textContent, 'Minutes · Explicit');
      EP.renderFloorAndStats();
      assert.ok(getMockEl('floor-label').textContent.includes('Floor'));
      // Stepping Today in minutes mode steps by +-15m and pins Today only
      const curMinFloor = EP.resolveDayRhythm(EP.runtime.store.getMutableState(), todayKey).floor;
      assert.equal(EP.adjustFloor(1), true);
      assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), todayKey).floor, curMinFloor + 15);
      assert.equal(must(EP.runtime.store.getMutableState().days[todayKey]).floorPinned, true);
      assert.equal(EP.resetTodayFloorPin(), true);
      assert.equal(EP.runtime.store.getMutableState().days[todayKey], undefined);

      // Zero-floor Light day renders calm label cleanly & adjustFloor(-1) stays a strict no-op (never steps 0 -> 1)
      assert.equal(EP.setFloorUnit('blocks'), true);
      EP.runtime.store.getMutableState().config.defaultRhythm.modes.light = 0;
      assert.equal(EP.setDateDayMode(todayKey, 'light'), true);
      EP.renderFloorAndStats();
      assert.ok(getMockEl('floor-label').textContent.includes('0 Floor'));
      assert.equal(getMockEl('btn-floor-inc').disabled, false);
      assert.equal(EP.adjustFloor(-1), false);
      assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), todayKey).floor, 0);
      assert.equal(EP.setDateDayMode(todayKey, 'reset'), true);
      assert.equal(EP.runtime.store.getMutableState().days[todayKey], undefined);

      // Clicking scheduled mode ('standard') on an un-overridden day is a clean no-op (no phantom day row)
      assert.equal(EP.setDateDayMode(todayKey, 'standard'), false);
      assert.equal(EP.runtime.store.getMutableState().days[todayKey], undefined);

      // Blocks > 10 enables compact .is-dense density class on #floor-blocks
      EP.runtime.store.getMutableState().config.defaultRhythm.modes.standard = 14;
      EP.renderFloorAndStats();
      assert.equal(getMockEl('floor-blocks').classList.contains('is-dense'), true);
      EP.runtime.store.getMutableState().config.defaultRhythm.modes.standard = 4;
      EP.renderFloorAndStats();
      assert.equal(getMockEl('floor-blocks').classList.contains('is-dense'), false);

      // Read-only guard blocks all 5 Season draft mutators
      assert.equal(EP.openRhythmSeasonForm(null), true);
      try {
        withReadOnly(() => {
          assert.equal(EP.setSeasonDraftUnit('minutes'), false);
          assert.equal(EP.setSeasonDraftModeCalc('relative'), false);
          assert.equal(EP.stepSeasonDraftMode('standard', 1), false);
          assert.equal(EP.setSeasonDraftCustomWeek(true), false);
          assert.equal(EP.cycleSeasonDraftWeekday('0'), false);
        });
      } finally {
        EP.closeRhythmSeasonForm();
      }
    } finally {
      EP.closeModal('settings-modal');
    }

    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('49b. Milestone v1.5 Workspace Rhythm Seasons, non-overlap guard, floorLocked history safety & mixed-unit Insights', () => {
    const s = EP.createDefaultState();
    const todayKey = iso('2027-04-10');
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(todayKey);

    // 1) Log a block on past date under default (4 blocks) -> auto-locks floorLocked = { value: 4, unit: 'blocks' }
    const pastKey = iso('2027-03-15');
    const pastTs = must(EP.parseIsoDate(pastKey)).getTime() + 10 * 3600000;
    EP.logFocusBlock(pastKey, 25, false, { ts: pastTs, isManual: true });
    deepEq(must(EP.runtime.store.getMutableState().days[pastKey]).floorLocked, { value: 4, unit: 'blocks' });

    // 2) Create a Rhythm Season covering April 2027 via Settings form (6 blocks Standard, relative, custom Sunday rest)
    EP.openSettingsModal('prefs');
    try {
      assert.equal(EP.openRhythmSeasonForm(null), true);
      getMockEl('season-name-input').value = 'Exam Sprint';
      getMockEl('season-start-input').value = '2027-04-01';
      getMockEl('season-end-input').value = '2027-04-30';
      getMockEl('season-note-input').value = 'High-output stretch';
      assert.equal(EP.setSeasonDraftModeCalc('relative'), true);
      assert.equal(EP.stepSeasonDraftMode('standard', 2), true); // 4 -> 6
      EP.setSeasonDraftCustomWeek(true);
      assert.equal(EP.cycleSeasonDraftWeekday('0'), true); // Sun: standard -> light
      assert.equal(EP.cycleSeasonDraftWeekday('0'), true); // Sun: light -> rest
      assert.equal(EP.saveRhythmSeason(), true);
      assert.equal(EP.runtime.store.getMutableState().config.seasons.length, 1);

      // Overlapping season is rejected cleanly
      assert.equal(EP.openRhythmSeasonForm(null), true);
      getMockEl('season-name-input').value = 'Overlap Test';
      getMockEl('season-start-input').value = '2027-04-20';
      getMockEl('season-end-input').value = '2027-05-10';
      assert.equal(EP.saveRhythmSeason(), false);
      assert.equal(EP.runtime.store.getMutableState().config.seasons.length, 1);
      EP.closeRhythmSeasonForm();

      // Add a second non-overlapping Minutes season in May
      assert.equal(EP.openRhythmSeasonForm(null), true);
      assert.equal(EP.cloneCurrentRhythmIntoSeasonForm(), true);
      assert.equal(EP.setSeasonDraftUnit('minutes'), true);
      getMockEl('season-name-input').value = 'May Recovery';
      getMockEl('season-start-input').value = '2027-05-01';
      getMockEl('season-end-input').value = '2027-05-31';
      assert.equal(EP.saveRhythmSeason(), true);
      assert.equal(EP.runtime.store.getMutableState().config.seasons.length, 2);
    } finally {
      EP.closeModal('settings-modal');
    }

    // 3) Verify Season date resolution: April 10 (Sat) = 6 blocks; April 11 (Sun) = Rest Day (0); May 5 = Minutes unit
    const apr10 = EP.resolveDayRhythm(EP.runtime.store.getMutableState(), iso('2027-04-10'));
    assert.equal(must(apr10.season).name, 'Exam Sprint');
    assert.equal(apr10.floor, 6);
    assert.equal(apr10.unit, 'blocks');
    assert.equal(must(EP.findRhythmSeasonForDate(EP.runtime.store.getMutableState(), iso('2027-04-10'))).id, at(EP.runtime.store.getMutableState().config.seasons, 0).id);
    const apr11 = EP.resolveDayRhythm(EP.runtime.store.getMutableState(), iso('2027-04-11'));
    assert.equal(apr11.mode, 'rest');
    assert.equal(apr11.isZeroRest, true);
    const may5 = EP.resolveDayRhythm(EP.runtime.store.getMutableState(), iso('2027-05-05'));
    assert.equal(must(may5.season).name, 'May Recovery');
    assert.equal(may5.unit, 'minutes');

    // 4) Switching global default floorUnit to Minutes and bumping standard NEVER mutates past locked day
    assert.equal(EP.setFloorUnit('minutes'), true);
    assert.equal(EP.stepDefaultFloorMode('standard', 60), true);
    const pastResolved = EP.resolveDayRhythm(EP.runtime.store.getMutableState(), pastKey);
    assert.equal(pastResolved.floor, 4);
    assert.equal(pastResolved.unit, 'blocks');
    assert.equal(pastResolved.isLocked, true);

    // 5) Plan mode toggle-off + pristine empty-day cleanup + redundant-override guard
    assert.equal(EP.setDateDayMode(iso('2027-04-10'), 'standard'), false); // already inherits standard -> no-op
    assert.equal(EP.runtime.store.getMutableState().days[iso('2027-04-10')], undefined);
    assert.equal(EP.setDateDayMode(iso('2027-04-10'), 'light'), true);
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), iso('2027-04-10')).floor, 4);
    assert.equal(EP.setDateDayMode(iso('2027-04-10'), 'light'), true); // toggles off & prunes pristine day
    assert.equal(EP.runtime.store.getMutableState().days[iso('2027-04-10')], undefined);
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), iso('2027-04-10')).floor, 6);
    assert.equal(EP.setDateDayMode(iso('2027-04-10'), 'sprint'), true);
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), iso('2027-04-10')).floor, 8);
    assert.equal(EP.setDateDayMode(iso('2027-04-10'), 'reset'), true);
    assert.equal(EP.runtime.store.getMutableState().days[iso('2027-04-10')], undefined);
    assert.equal(EP.resolveDayRhythm(EP.runtime.store.getMutableState(), iso('2027-04-10')).floor, 6);

    // 6) Minutes-unit floor progress counts partial minutes honestly & CSV exports day_floor_unit
    const minProg = EP.getDayFloorProgress({ blocks: 1, focusMinutes: 120 }, { floor: 120, unit: 'minutes' });
    assert.equal(minProg.met, true);
    assert.equal(minProg.pct, 100);
    assert.equal(EP.isDayFloorMet({ blocks: 1, focusMinutes: 120 }, { floor: 120, unit: 'minutes' }), true);
    const { csv } = EP.buildCsvExport(EP.runtime.store.getMutableState());
    assert.ok(csv.includes('day_floor_unit'));

    // Bug 1 regression: deleting the last inscribed block on an unpinned day clears stale floorLocked
    const tempKey = iso('2027-03-16');
    const tempTs = must(EP.parseIsoDate(tempKey)).getTime() + 10 * 3600000;
    EP.logFocusBlock(tempKey, 25, false, { ts: tempTs, isManual: true });
    assert.ok(must(EP.runtime.store.getMutableState().days[tempKey]).floorLocked);
    const tempBlk = at(EP.getInscribedFocusBlocks(EP.runtime.store.getMutableState().days[tempKey]), 0);
    const tempRowKey = `${tempKey}:${tempBlk.id}`;
    EP.handleSessionDeleteClick(0, tempRowKey, tempKey); // arm
    EP.handleSessionDeleteClick(0, tempRowKey, tempKey); // confirm delete
    assert.equal(EP.runtime.store.getMutableState().days[tempKey], undefined); // Central pristine-day pruning drops empty day

    // Bug 4 + Streak Bridging + Weekday targetDays regressions
    const restSun = iso('2027-04-11');
    EP.runtime.store.getMutableState().days[restSun] = EP.sanitizeDay({ headline: 'Restful Sunday' });
    const insRest = EP.computeInsights(EP.runtime.store.getMutableState(), '30d', restSun, 30);
    assert.equal(insRest.weeklyRecap.thisWeek.restDays, 1);
    assert.equal(insRest.floorTargetDays, 1); // only pastKey (2027-03-15), NOT restSun
    const sunProfile = must(insRest.weekdayProfile.find((w) => w.key === '0'));
    assert.equal(sunProfile.targetDays, 0);
    assert.equal(sunProfile.floorHitPct, null); // Rest Sunday never drags floorHitPct to 0%

    // Rest-Day streak bridging across unlogged & logged recurring Sunday Rest Days
    const stBr = EP.createDefaultState();
    stBr.config.defaultRhythm.week['0'] = 'rest'; // Sunday = Rest (0 floor)
    stBr.config.defaultRhythm.modes.standard = 1;
    const gBr = at(stBr.goals, 0);
    const mkMetDay = (dk: string) => {
      const ts = must(EP.parseIsoDate(dk)).getTime() + 10 * 3600000;
      return EP.sanitizeDay({
        floorLocked: { value: 1, unit: 'blocks' },
        blocks: [{ id: `blk_${dk}`, kind: 'focus', state: 'inscribed', goalId: gBr.id, domainId: at(gBr.domains, 0).id, plannedMin: 25, startAt: ts - 1500000, endAt: ts, actualMin: 25, posture: 'seated', source: 'timer', rating: 4 }]
      });
    };
    stBr.days[iso('2027-04-09')] = mkMetDay('2027-04-09'); // Fri (Met)
    stBr.days[iso('2027-04-10')] = mkMetDay('2027-04-10'); // Sat (Met)
    // 2027-04-11 is Sun (unlogged recurring Rest Day -> must bridge!)
    stBr.days[iso('2027-04-12')] = mkMetDay('2027-04-12'); // Mon (Met)
    const insBridge = EP.computeInsights(stBr, '30d', iso('2027-04-12'), 30);
    assert.equal(insBridge.currentStreak, 3);
    assert.equal(insBridge.bestStreak, 3);
    // On Sunday Rest Day itself, active Fri+Sat streak stays alive at 2
    const insOnRest = EP.computeInsights(stBr, '30d', iso('2027-04-11'), 30);
    assert.equal(insOnRest.currentStreak, 2);

    // Minutes-mode synthesis with 0 full blocks (partial sessions meeting minutes floor) + All-Rest week (no 0/0)
    const stMin = EP.createDefaultState();
    stMin.config.floorUnit = 'minutes';
    stMin.config.defaultRhythm.modes.standard = 30;
    const gMin = at(stMin.goals, 0);
    const mTs = must(EP.parseIsoDate('2027-04-12')).getTime() + 10 * 3600000;
    stMin.days[iso('2027-04-12')] = EP.sanitizeDay({
      floorLocked: { value: 30, unit: 'minutes' },
      blocks: [
        { id: 'blk_p1', kind: 'focus', state: 'inscribed', goalId: gMin.id, domainId: at(gMin.domains, 0).id, plannedMin: 25, startAt: mTs - 900000, endAt: mTs, actualMin: 15, posture: 'seated', source: 'partial' },
        { id: 'blk_p2', kind: 'focus', state: 'inscribed', goalId: gMin.id, domainId: at(gMin.domains, 0).id, plannedMin: 25, startAt: mTs + 60000, endAt: mTs + 960000, actualMin: 15, posture: 'seated', source: 'partial' }
      ]
    });
    const insMin = EP.computeInsights(stMin, '30d', iso('2027-04-12'), 30);
    assert.equal(insMin.floorMetDays, 1);
    assert.ok(!insMin.synthesis.text.includes('reach 80%'));
    assert.ok(insMin.synthesis.text.includes('1/7 daily floors met'));

    const stAllRest = EP.createDefaultState();
    for (const wd of ['0', '1', '2', '3', '4', '5', '6'] as const) stAllRest.config.defaultRhythm.week[wd] = 'rest';
    stAllRest.days[iso('2027-04-12')] = mkMetDay('2027-04-12');
    must(stAllRest.days[iso('2027-04-12')]).floorLocked = { value: 0, unit: 'blocks' };
    const insAllRest = EP.computeInsights(stAllRest, '30d', iso('2027-04-12'), 30);
    assert.equal(insAllRest.weeklyRecap.thisWeek.restDays, 7);
    assert.ok(!insAllRest.synthesis.text.includes('/0'));
    assert.ok(insAllRest.synthesis.text.includes('rest week'));

    // Delete season cleanly
    const delId = at(EP.runtime.store.getMutableState().config.seasons, 1).id;
    assert.equal(EP.deleteRhythmSeason(delId), true);
    assert.equal(EP.runtime.store.getMutableState().config.seasons.length, 1);

    // Sanitizer drops overlapping seasons if imported from malformed JSON
    const dedup = EP.sanitizeRhythmSeasons([
      { id: 's1', name: 'A', startDate: '2027-06-01', endDate: '2027-06-30', unit: 'blocks' },
      { id: 's2', name: 'B', startDate: '2027-06-15', endDate: '2027-07-15', unit: 'blocks' }
    ]);
    assert.equal(dedup.length, 1);

    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(EP.localDateKey());
    EP.renderAll();
  });

  test('54a. Schema v6 Topology: grouped 8-slot state, typed lanes, sparse extractBlock/extractDay, pristine-day pruning, async backup preservation & computeInsights memoization', async () => {
    const todayKey = EP.localDateKey();
    const s = EP.createDefaultState();
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(todayKey);

    // 1) Sparse extractDay omits default day fields (block-level sparse round-trip covered directly in tests/unit-pure.ts)
    const sparseDay = EP.extractDay(todayKey, EP.sanitizeDay({ headline: 'Calm focus', updatedAt: 12345 }));
    assert.equal('dayMode' in sparseDay, false);
    assert.equal('floorLocked' in sparseDay, false);
    assert.equal('floorPinned' in sparseDay, false);
    assert.equal('napFree' in sparseDay, false);
    assert.equal('friction' in sparseDay, false);
    assert.equal('blocks' in sparseDay, false);
    assert.equal(sparseDay.headline, 'Calm focus');
    const reDay = EP.sanitizeDay(sparseDay);
    assert.equal(reDay.napFree, true);
    assert.equal(reDay.headline, 'Calm focus');
    deepEq(reDay.blocks, []);

    // 2) Central pristine-day pruning removes zombie days when headline cleared or last cue unchecked
    assert.equal(EP.toggleFrictionRule(ruleId('bed_out'), true), true);
    assert.equal(must(EP.runtime.store.getMutableState().days[todayKey]).friction[ruleId('bed_out')], true);
    assert.equal(EP.toggleFrictionRule(ruleId('bed_out'), false), true);
    assert.equal(EP.runtime.store.getMutableState().days[todayKey], undefined);
    assert.equal(EP.saveDayHeadlineText(todayKey, 'Brief headline', true), true);
    assert.equal(must(EP.runtime.store.getMutableState().days[todayKey]).headline, 'Brief headline');
    assert.equal('review' in must(EP.runtime.store.getMutableState().days[todayKey]), false);
    assert.equal(EP.saveDayHeadlineText(todayKey, '', true), true);
    assert.equal(EP.runtime.store.getMutableState().days[todayKey], undefined);

    // 3) Per-store revision counters keep computeEnergyTide() & computeInsights() memoized across unrelated calendar edits
    const ins1 = EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 90);
    const ins2 = EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 90);
    assert.equal(ins1, ins2);
    const tideBeforeCal = EP.computeEnergyTide(EP.runtime.store.getMutableState(), todayKey);
    const calRevBefore = EP.runtime.storage.getRev('calendar');
    const daysRevBefore = EP.runtime.storage.getRev('days');
    EP.runtime.storage.mutateCalendar((draft) => {
      draft.calendar[evtId('evt_rev_check')] = {
        id: evtId('evt_rev_check'), title: 'Unrelated Anchor', kind: 'anchor', timeMode: 'allDay',
        startDate: todayKey, endDate: todayKey, startMin: null, endMin: null,
        recurrence: null, goalId: null, source: 'local', externalUid: null, sourceTag: null, updatedAt: Date.now()
      };
    }, { calendarId: evtId('evt_rev_check'), immediate: true });
    assert.equal(EP.runtime.storage.getRev('calendar'), calRevBefore + 1);
    assert.equal(EP.runtime.storage.getRev('days'), daysRevBefore);
    assert.equal(EP.computeEnergyTide(EP.runtime.store.getMutableState(), todayKey), tideBeforeCal); // Calendar edit does NOT bust Energy Tide!
    assert.equal(EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 90), ins1); // Calendar edit does NOT bust Insights!
    EP.runtime.storage.mutateCalendar((draft) => { delete draft.calendar[evtId('evt_rev_check')]; }, { deletedCalendarId: evtId('evt_rev_check'), immediate: true });
    EP.setAppVoice('direct');
    const ins3 = EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 90);
    assert.notEqual(ins3, ins1);
    EP.setAppVoice('calm');
    // Whitespace-only notes rejected consistently by sanitizeNotes()
    deepEq(EP.sanitizeNotes({ scratch: { key: 'scratch', body: '   \n\t  ', updatedAt: Date.now() } }), {});

    // 4) Grouped 8-slot state shape, typed storage lanes, & uniform local+device preservation on async backup restore
    deepEq(Object.keys(EP.createDefaultState()).sort(), ['calendar', 'clock', 'config', 'days', 'device', 'goals', 'local', 'workspace']);
    assert.equal(typeof Reflect.get(EP.runtime.storage, 'mutate'), 'undefined');
    assert.equal(typeof EP.runtime.storage.mutateConfig, 'function');
    assert.equal(typeof EP.runtime.storage.mutateWorkspace, 'function');
    assert.equal(typeof EP.runtime.storage.mutateLocal, 'function');
    assert.equal(typeof EP.runtime.storage.mutateDevice, 'function');
    assert.equal(typeof EP.runtime.storage.mutateDay, 'function');
    assert.equal(typeof EP.runtime.storage.mutateGoals, 'function');
    assert.equal(typeof EP.runtime.storage.mutateCalendar, 'function');
    assert.equal(typeof EP.runtime.storage.replaceAll, 'function');

    EP.setTextScale(120);
    EP.setDesignCraft('veil', false);
    EP.recordBackupTimestamp(1734700000000);
    EP.setIntentText('Local working draft');
    EP.setPosture('standing');
    EP.selectRestActivity(2);
    const otherDevice = EP.createDefaultState();
    otherDevice.config.focusMin = 40;
    otherDevice.device.textScale = 90;
    otherDevice.device.designCraft = { atmosphere: true, veil: true };
    const origConfirm = ctx.window.confirm;
    ctx.window.confirm = () => true;
    try {
      const payload = JSON.stringify(EP.buildBackupPayload(otherDevice));
      assert.equal(await EP.applyBackupJsonText(payload), true);
      assert.equal(EP.runtime.store.getMutableState().config.focusMin, 40);
      assert.equal(EP.runtime.store.getMutableState().device.textScale, 120);
      assert.equal(EP.getDesignCraft(EP.runtime.store.getMutableState()).veil, false);
      assert.equal(EP.runtime.store.getMutableState().local.lastBackupAt, 1734700000000);
      assert.equal(EP.runtime.store.getMutableState().local.intentText, 'Local working draft');
      assert.equal(EP.runtime.store.getMutableState().local.posture, 'standing');
      assert.equal(EP.runtime.store.getMutableState().local.lastRestIdx, 2);
    } finally {
      ctx.window.confirm = origConfirm;
      EP.applyThemeSurface('light', false, 100);
      lsStore.delete('ekagrapatta.v6.device');
    }

    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('54b. Derived recoveryWins: launch/reset awards 0 wins, completed recovery block awards 1 win, delete prunes to 0', () => {
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });

    // 0) Recovery launch toasts reflect running state rather than premature win logging
    assert.equal(EP.getVoiceCopy('calm').timerRecToast(10).includes('logged'), false);
    assert.equal(EP.getVoiceCopy('direct').timerRecToast(10).includes('logged'), false);

    // 1) Launching and aborting a recovery sprint awards 0 wins and creates no phantom day row
    getMockEl('input-recovery-intent').value = '';
    EP.launchRecoverySprint(10);
    assert.equal(EP.runtime.store.getMutableState().days[todayKey], undefined);
    assert.equal(EP.getDaySummary(EP.runtime.store.getMutableState().days[todayKey]).recoveryWins, 0);
    EP.runtime.timer.reset({ resetPhase: true });

    // 2) Completing a recovery sprint inscribes source === 'recovery' and derives recoveryWins === 1 everywhere
    EP.logFocusBlock(todayKey, 10, true, { plannedMinutes: 10, ts: Date.now() });
    assert.equal(EP.getDaySummary(EP.runtime.store.getMutableState().days[todayKey]).recoveryWins, 1);
    assert.equal(at(EP.buildLedgerDays(EP.runtime.store.getMutableState(), todayKey), 6).recoveryWins, 1);
    assert.equal(EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 30).totalRecoveryWins, 1);
    assert.equal('recoveryWins' in EP.extractDay(todayKey, must(EP.runtime.store.getMutableState().days[todayKey])), false);
    const { csv, count } = EP.buildCsvExport(EP.runtime.store.getMutableState());
    assert.equal(count, 1);
    assert.ok(csv.includes('"day_headline"'));
    assert.ok(csv.includes(',"recovery","","1","4","blocks","10","yes","1",""'));

    // 3) Deleting the recovery block drops derived recoveryWins to 0 and prunes the pristine day
    const recBlk = at(EP.getInscribedFocusBlocks(EP.runtime.store.getMutableState().days[todayKey]), 0);
    const rowKey = `${todayKey}:${recBlk.id}`;
    EP.handleSessionDeleteClick(0, rowKey, todayKey);
    EP.handleSessionDeleteClick(0, rowKey, todayKey);
    assert.equal(EP.runtime.store.getMutableState().days[todayKey], undefined);
    assert.equal(EP.getDaySummary(EP.runtime.store.getMutableState().days[todayKey]).recoveryWins, 0);

    // 4) CSV export matches computeInsights() by ignoring orphaned friction rule IDs
    const orphKey = EP.dateKeyOffset(todayKey, -3);
    EP.runtime.store.getMutableState().days[orphKey] = EP.sanitizeDay({ friction: { deleted_rule_id: true }, napFree: true, blocks: [] });
    const csvOrph = EP.buildCsvExport(EP.runtime.store.getMutableState());
    assert.equal(csvOrph.csv.includes(orphKey), false);

    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('55. Multi-Profile Containerization: isolated IDB databases, scoped LIVE_KEY, cache reset & live switchProfile() without reload', async () => {
    const todayKey = EP.localDateKey();
    const origIdb = ctx.indexedDB;
    const origWinIdb = ctx.window.indexedDB;
    const origBc = ctx.BroadcastChannel;
    const openedDbs: string[] = [];
    const deletedDbs: string[] = [];
    const closedChannels: string[] = [];

    class TrackingBc {
      name: string;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      constructor(name: string) { this.name = name; }
      postMessage(_msg: unknown): void {}
      close(): void { closedChannels.push(this.name); }
    }

    type StoreBuckets = {
      meta: Map<string, Record<string, unknown>>;
      goals: Map<string, unknown>;
      days: Map<string, unknown>;
      calendar: Map<string, unknown>;
      notes: Map<string, unknown>;
    };
    const dbsByName = new Map<string, StoreBuckets>();
    const getOrCreateDbStores = (dbName: string): StoreBuckets => {
      let b = dbsByName.get(dbName);
      if (!b) {
        b = { meta: new Map(), goals: new Map(), days: new Map(), calendar: new Map(), notes: new Map() };
        dbsByName.set(dbName, b);
      }
      return b;
    };
    const readKey = (rec: unknown, field: string): string | null => {
      if (!rec || typeof rec !== 'object') return null;
      const v = Reflect.get(rec, field);
      return typeof v === 'string' ? v : null;
    };
    const fakeIdb = {
      deleteDatabase(dbName: string) { deletedDbs.push(dbName); return {}; },
      open(dbName: string) {
        openedDbs.push(dbName);
        const stores = getOrCreateDbStores(dbName);
        const req: { result: unknown; onupgradeneeded?: () => void; onsuccess?: () => void } = { result: null };
        const fakeDb = {
          objectStoreNames: { contains: () => true },
          close() {},
          transaction(storeNames: Array<keyof StoreBuckets>) {
            const pendingReqs: Array<{ result: unknown; onsuccess?: (ev: { target: unknown }) => void }> = [];
            const mkReq = (res: unknown) => {
              const r: { result: unknown; onsuccess?: (ev: { target: unknown }) => void } = { result: res };
              pendingReqs.push(r);
              return r;
            };
            const keyFields: Record<keyof StoreBuckets, string> = {
              meta: 'key', goals: 'id', days: 'date', calendar: 'id', notes: 'key'
            };
            const tx: { oncomplete?: () => void; objectStore: (name: keyof StoreBuckets) => unknown } = {
              objectStore(name: keyof StoreBuckets) {
                const map = stores[name];
                const kf = keyFields[name];
                return {
                  get: (k: string) => mkReq(map.get(k)),
                  getAll: () => mkReq(Array.from(map.values())),
                  getAllKeys: () => mkReq(Array.from(map.keys())),
                  put: (rec: Record<string, unknown>) => {
                    const k = readKey(rec, kf);
                    if (k) map.set(k, structuredClone(rec));
                    return mkReq(k);
                  },
                  delete: (k: string) => { map.delete(k); return mkReq(undefined); },
                  clear: () => { map.clear(); return mkReq(undefined); }
                };
              }
            };
            if (Array.isArray(storeNames)) {
              setImmediate(() => {
                for (const r of pendingReqs) { if (r.onsuccess) r.onsuccess({ target: r }); }
                if (tx.oncomplete) tx.oncomplete();
              });
            }
            return tx;
          }
        };
        req.result = fakeDb;
        setImmediate(() => { if (req.onsuccess) req.onsuccess(); });
        return req;
      }
    };

    ctx.indexedDB = fakeIdb;
    ctx.window.indexedDB = fakeIdb;
    ctx.BroadcastChannel = TrackingBc;
    try {
      // 1) Hydrate Default profile ('') and log distinct day headline + note
      assert.equal(await EP.runtime.storage.rebindScope(EP.profileContainer.getScope()), true);
      assert.equal(EP.profileContainer.getActiveProfileId(), '');
      assert.equal(EP.profileContainer.getScope().dbName, 'ekagrapatta_db');
      EP.runtime.storage.mutateDay(todayKey, (day) => { day.headline = 'Default profile headline'; }, { immediate: true });
      EP.runtime.noteRepo.save('scratch', 'Default profile scratch');
      await EP.runtime.storage.flushPending();
      await EP.runtime.noteRepo.flush();
      assert.equal(EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 30).recentHeadlines[0]?.headline, 'Default profile headline');

      // 2) Create & rename a second profile ('work'), then switch live without reload
      const workProf = must(EP.profileContainer.createProfile('Work', 'dev@ekagra.app', 'work'));
      assert.equal(workProf.id, 'work');
      assert.equal(workProf.email, 'dev@ekagra.app');
      assert.equal(EP.profileContainer.renameProfile('work', 'Work Focus'), true);
      assert.equal(EP.profileContainer.listProfiles().find((p) => p.id === 'work')?.label, 'Work Focus');

      assert.equal(await EP.profileContainer.switchProfile('work'), true);
      assert.equal(EP.profileContainer.getActiveProfileId(), 'work');
      assert.equal(EP.profileContainer.getScope().dbName, 'ekagrapatta_db_work');
      assert.equal(EP.profileContainer.getScope().liveKey, 'ekagrapatta.v6.work.live');
      assert.ok(closedChannels.includes('ekagrapatta.v6.sync'));
      assert.equal(EP.runtime.store.getMutableState().days[todayKey], undefined);
      assert.equal(EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 30).recentHeadlines.length, 0);
      assert.equal(await EP.runtime.noteRepo.load('scratch'), null);

      // Active profile cannot be deleted while mounted (even if another tab changed localStorage activeProfileId)
      assert.equal(EP.profileContainer.deleteProfile('work'), false);
      const regBackup = lsStore.get('ekagrapatta.v6.profiles');
      if (regBackup) {
        const spoofed = regBackup.replace('"activeProfileId":"work"', '"activeProfileId":""');
        assert.notEqual(spoofed, regBackup);
        lsStore.set('ekagrapatta.v6.profiles', spoofed);
        assert.equal(EP.profileContainer.deleteProfile('work'), false);
        lsStore.set('ekagrapatta.v6.profiles', regBackup);
      }

      // 3) Mutate Work profile (day + note + live timer key), then switch back to Default and confirm zero cross-profile bleed
      EP.runtime.storage.mutateDay(todayKey, (day) => { day.headline = 'Work profile headline'; }, { immediate: true });
      EP.runtime.noteRepo.save('scratch', 'Work profile scratch');
      await EP.runtime.storage.flushPending();
      await EP.runtime.noteRepo.flush();
      EP.dispatchTimer('START');
      assert.ok(lsStore.has('ekagrapatta.v6.work.live'));
      assert.equal(lsStore.has('ekagrapatta.v6.live'), false);

      // Invalid punctuation-only profile IDs must never alias Default ('')
      assert.equal(EP.profileContainer.renameProfile('!!!', 'Hacked'), false);
      assert.equal(await EP.profileContainer.switchProfile('!!!'), false);
      assert.equal(EP.profileContainer.getActiveProfileId(), 'work');

      // Focused headline input is blurred before switchProfile() so outgoing text never leaks on later blur (R-6)
      const headInp55 = getMockEl('input-day-headline');
      headInp55.focused = true;
      ctx.document.activeElement = headInp55;
      const oldBlur55 = headInp55.blur;
      headInp55.blur = () => { oldBlur55.call(headInp55); ctx.document.activeElement = null; };
      try {
        assert.equal(await EP.profileContainer.switchProfile(''), true);
      } finally {
        headInp55.blur = oldBlur55;
        ctx.document.activeElement = null;
      }
      assert.equal(headInp55.focused, false);
      assert.equal(EP.profileContainer.getActiveProfileId(), '');
      assert.equal(EP.runtime.timer.getState().status, 'idle');
      // Outgoing Work live timer key is preserved across profile switches (R-5)
      assert.equal(lsStore.has('ekagrapatta.v6.work.live'), true);
      assert.equal(must(EP.runtime.store.getMutableState().days[todayKey]).headline, 'Default profile headline');
      assert.equal((await EP.runtime.noteRepo.load('scratch'))?.body, 'Default profile scratch');
      assert.equal(EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 30).recentHeadlines[0]?.headline, 'Default profile headline');

      // 4) Switch back to Work to verify durable persistence + running timer restoration, then return to Default and delete Work entry
      assert.equal(await EP.profileContainer.switchProfile('work'), true);
      assert.equal(EP.runtime.timer.getState().status, 'running');
      assert.equal(must(EP.runtime.store.getMutableState().days[todayKey]).headline, 'Work profile headline');
      assert.equal((await EP.runtime.noteRepo.load('scratch'))?.body, 'Work profile scratch');
      // Concurrent in-flight syncFromRemote() aborted by rebindScope() must not bleed across profiles (B-1)
      const staleSync = EP.runtime.storage.syncFromRemote({ kind: 'state', changed: { replaceAll: true } });
      assert.equal(await EP.profileContainer.switchProfile(''), true);
      assert.equal(await staleSync, false);
      assert.equal(must(EP.runtime.store.getMutableState().days[todayKey]).headline, 'Default profile headline');
      assert.equal(EP.profileContainer.deleteProfile('work'), true);
      assert.equal(lsStore.has('ekagrapatta.v6.work.live'), false);
      assert.ok(deletedDbs.includes('ekagrapatta_db_work'));
      assert.equal(EP.profileContainer.deleteProfile(''), false);
      assert.ok(openedDbs.includes('ekagrapatta_db') && openedDbs.includes('ekagrapatta_db_work'));

      // 5) Local diagnostics ring buffer & privacy-safe Data Vault payload (zero personal text)
      EP.runtime.storage.clearDiagnostics();
      EP.runtime.storage.recordDiagnostic('idb', 'probe-err', new Error('Simulated IDB fault'));
      const diagSnap = EP.buildDiagnosticsPayload();
      assert.equal(diagSnap.appVersion, EP.APP_VERSION);
      assert.equal(diagSnap.schemaVersion, EP.SCHEMA_VERSION);
      assert.equal(diagSnap.diagnostics.length, 1);
      assert.equal(diagSnap.diagnostics[0]?.code, 'probe-err');
      assert.equal(JSON.stringify(diagSnap).includes('Default profile headline'), false);
      assert.equal(JSON.stringify(diagSnap).includes('Default profile scratch'), false);
      let copiedDiagText = '';
      const origClipboard = ctx.navigator.clipboard;
      ctx.navigator.clipboard = { writeText: async (text: string) => { copiedDiagText = text; } };
      try {
        assert.equal(await EP.copyDiagnostics(), true);
      } finally {
        ctx.navigator.clipboard = origClipboard;
      }
      assert.ok(copiedDiagText.includes('"probe-err"'));
      assert.equal(copiedDiagText.includes('Default profile headline'), false);
      EP.runtime.storage.clearDiagnostics();

      // 6) Unified cache-reset registry & rev-driven storage.onSliceChange subscription
      let customCacheCleared = 0;
      const offCache = EP.runtime.caches.register(() => { customCacheCleared += 1; });
      EP.runtime.caches.resetAll();
      assert.equal(customCacheCleared, 1);
      offCache();
      EP.runtime.caches.resetAll();
      assert.equal(customCacheCleared, 1);
      const sliceLog: string[] = [];
      const offSlice = EP.runtime.storage.onSliceChange('test-p3-slice', (slices, src) => {
        sliceLog.push(`${src}:${slices.join(',')}`);
      });
      try {
        EP.runtime.storage.mutateConfig((draft) => { draft.config.autoRest = !draft.config.autoRest; });
        assert.equal(sliceLog.includes('mutate:config'), true);
      } finally {
        offSlice();
      }
    } finally {
      EP.runtime.storage.dispose();
      delete ctx.__testBroadcastChannel;
      ctx.indexedDB = origIdb;
      ctx.window.indexedDB = origWinIdb;
      ctx.BroadcastChannel = origBc;
      lsStore.delete('ekagrapatta.v6.profiles');
      lsStore.delete('ekagrapatta.v6.work.live');
      lsStore.delete('ekagrapatta.v6.live');
      await EP.runtime.storage.rebindScope(EP.profileContainer.getScope());
      EP.runtime.store.setState(EP.createDefaultState());
      EP.runtime.timer.reset({ resetPhase: true });
      EP.renderAll();
    }
  });

  test('56. AppRuntime Containerization: bound facade, profileContainer.switchProfile() delegation & isolated runtime parity', async () => {
    // 1) Default bound runtime exposes live scope, store, storage, noteRepo, timer, UI & cache handles
    assert.equal(EP.runtime.isolated, false);
    assert.equal(EP.runtime.scope.dbName, EP.profileContainer.getScope().dbName);
    assert.equal(EP.runtime.store.getState(), EP.runtime.store.getMutableState());

    const origFocusMin = EP.runtime.store.getState().config.focusMin;
    assert.equal(EP.runtime.storage.mutateConfig((draft) => { draft.config.focusMin = 35; }), true);
    assert.equal(EP.runtime.store.getState().config.focusMin, 35);
    assert.equal(EP.runtime.storage.mutateConfig((draft) => { draft.config.focusMin = origFocusMin; }), true);

    // 2) resetForProfileSwitch() clears caches, resets ephemeral UI, and detaches active timer
    let customCacheResets = 0;
    const offCache = EP.runtime.caches.register(() => { customCacheResets += 1; });
    try {
      EP.runtime.ui.setFocusUiState({ intervalsOpen: true, daylineMode: 'list' });
      EP.runtime.ui.setPlanUiState({ toolsOpen: true, mode: 'week' });
      EP.runtime.ui.setDataUiState({ pasteOpen: true });
      patchTimer({ phase: 'focus', status: 'running', accumulatedMs: 12000, segmentStartedAt: Date.now() });
      assert.equal(EP.runtime.timer.isRunning(), true);

      EP.runtime.resetForProfileSwitch();
      assert.equal(customCacheResets, 1);
      assert.equal(EP.runtime.ui.focusUi.intervalsOpen, false);
      assert.equal(EP.runtime.ui.focusUi.daylineMode, 'stream');
      assert.equal(EP.runtime.ui.planUi.toolsOpen, false);
      assert.equal(EP.runtime.ui.planUi.mode, 'month');
      assert.equal(EP.runtime.ui.dataUi.pasteOpen, false);
      assert.equal(EP.runtime.timer.isIdle(), true);
    } finally {
      offCache();
    }

    // 3) profileContainer.switchProfile() delegates teardown/reset through getAppRuntime().resetForProfileSwitch()
    const origIdb = ctx.indexedDB;
    const origWinIdb = ctx.window.indexedDB;
    const origBc = ctx.BroadcastChannel;
    type T56StoreBuckets = {
      meta: Map<string, unknown>;
      goals: Map<string, unknown>;
      days: Map<string, unknown>;
      calendar: Map<string, unknown>;
      notes: Map<string, unknown>;
    };
    const dbMap = new Map<string, T56StoreBuckets>();
    const getStores = (name: string): T56StoreBuckets => {
      let stores = dbMap.get(name);
      if (!stores) {
        stores = { meta: new Map(), goals: new Map(), days: new Map(), calendar: new Map(), notes: new Map() };
        dbMap.set(name, stores);
      }
      return stores;
    };
    const readKey = (rec: unknown, field: string): string | null => {
      if (!rec || typeof rec !== 'object') return null;
      const v = Reflect.get(rec, field);
      return typeof v === 'string' ? v : null;
    };
    const fakeIdb = {
      deleteDatabase(name: string) { dbMap.delete(name); return {}; },
      open(name: string) {
        const stores = getStores(name);
        const req: { result: unknown; onupgradeneeded?: () => void; onsuccess?: () => void } = { result: null };
        const fakeDb = {
          objectStoreNames: { contains: () => true },
          close() {},
          transaction(_storeNames: keyof T56StoreBuckets | Array<keyof T56StoreBuckets>) {
            const pendingReqs: Array<{ result: unknown; onsuccess?: (ev: { target: unknown }) => void }> = [];
            const mkReq = (res: unknown) => {
              const r: { result: unknown; onsuccess?: (ev: { target: unknown }) => void } = { result: res };
              pendingReqs.push(r);
              return r;
            };
            const keyFields: Record<keyof T56StoreBuckets, string> = {
              meta: 'key', goals: 'id', days: 'date', calendar: 'id', notes: 'key'
            };
            const tx: { oncomplete?: () => void; objectStore: (s: keyof T56StoreBuckets) => unknown } = {
              objectStore(storeName: keyof T56StoreBuckets) {
                const map = stores[storeName];
                const kf = keyFields[storeName];
                return {
                  get: (k: string) => mkReq(map.has(k) ? structuredClone(map.get(k)) : undefined),
                  getAll: () => mkReq([...map.values()].map((v) => structuredClone(v))),
                  getAllKeys: () => mkReq([...map.keys()]),
                  put: (rec: unknown) => {
                    const k = readKey(rec, kf);
                    if (k !== null) map.set(k, structuredClone(rec));
                    return mkReq(k);
                  },
                  delete: (k: string) => { map.delete(k); return mkReq(undefined); },
                  clear: () => { map.clear(); return mkReq(undefined); }
                };
              }
            };
            setImmediate(() => {
              for (const r of pendingReqs) r.onsuccess?.({ target: r });
              tx.oncomplete?.();
            });
            return tx;
          }
        };
        req.result = fakeDb;
        setImmediate(() => { req.onsuccess?.(); });
        return req;
      }
    };
    ctx.indexedDB = fakeIdb;
    ctx.window.indexedDB = fakeIdb;
    ctx.BroadcastChannel = undefined;

    let switchCacheHits = 0;
    const offSwitchCache = EP.runtime.caches.register(() => { switchCacheHits += 1; });
    try {
      assert.equal(await EP.runtime.storage.rebindScope(EP.profileContainer.getScope()), true);
      const prof = must(EP.profileContainer.createProfile('Sandbox', null, 'sandbox'));
      assert.equal(prof.id, 'sandbox');
      EP.runtime.ui.setFocusUiState({ frictionExpanded: true });
      EP.runtime.ui.setPlanUiState({ stampMode: 'light' });
      assert.equal(await EP.profileContainer.switchProfile('sandbox'), true);
      assert.equal(switchCacheHits >= 1, true);
      assert.equal(EP.runtime.scope.profileId, 'sandbox');
      assert.equal(EP.runtime.ui.focusUi.frictionExpanded, false);
      assert.equal(EP.runtime.ui.planUi.stampMode, null);
      assert.equal(await EP.profileContainer.switchProfile(''), true);
      assert.equal(EP.runtime.scope.profileId, '');
      assert.equal(EP.profileContainer.deleteProfile('sandbox'), true);
    } finally {
      offSwitchCache();
      ctx.indexedDB = origIdb;
      ctx.window.indexedDB = origWinIdb;
      ctx.BroadcastChannel = origBc;
    }

    // 4) Isolated runtime created via EP.createIsolatedAppRuntime(scope, { isolatedTimerFactory }) never leaks into EP.runtime
    const isoScope = { ...EP.storageScope, profileId: 'iso_test', dbName: 'ekagrapatta_db_iso_test', liveKey: 'ekagrapatta.v6.iso_test.live' };
    const isoRt = EP.createIsolatedAppRuntime(isoScope, { isolatedTimerFactory: EP.createIsolatedTimerAdapter });
    try {
      assert.equal(isoRt.isolated, true);
      assert.notEqual(isoRt.storage, EP.runtime.storage);
      assert.notEqual(isoRt.noteRepo, EP.runtime.noteRepo);
      const liveBefore = EP.runtime.store.getState().config.focusMin;
      const revBefore = EP.runtime.storage.getRev('config');
      assert.equal(isoRt.storage.getMode(), 'init');
      assert.equal(isoRt.storage.mutateConfig((draft) => { draft.config.focusMin = 50; }), false);
      await isoRt.storage.hydrate();
      assert.equal(isoRt.storage.mutateConfig((draft) => { draft.config.focusMin = 50; }), true);
      assert.equal(isoRt.store.getState().config.focusMin, 50);
      assert.equal(EP.runtime.store.getState().config.focusMin, liveBefore);
      assert.equal(EP.runtime.storage.getRev('config'), revBefore);
      assert.equal(isoRt.storage.getRev('config'), 1);
      // Isolated UI shares runtime/state.ts reducer invariants (switching Insights range clears pinnedRhythmKey)
      isoRt.ui.setInsightsFilters({ range: '7d', pinnedRhythmKey: 'h09' });
      assert.equal(isoRt.ui.insightsUi.pinnedRhythmKey, 'h09');
      isoRt.ui.setInsightsFilters({ range: '30d' });
      assert.equal(isoRt.ui.insightsUi.pinnedRhythmKey, null);
    } finally {
      isoRt.dispose();
    }
  });

  test('57. Ancestor va112->va156 Regressions & Hardening: noteRepo in-flight reset (R-1), surgical sync reconcile (R-2/Risk#4/M-2), liveKey catch preservation (Risk#2) & switchProfile pre-flush abort (Risk#1)', async () => {
    const todayKey = EP.localDateKey();

    // 1) R-1: noteRepo.reset() during an in-flight IDB commit must never wedge subsequent note saves or isSyncBusyOrDirty()
    const origIdb = ctx.indexedDB;
    const origWinIdb = ctx.window.indexedDB;
    const origBc = ctx.BroadcastChannel;
    type T57Buckets = {
      meta: Map<string, unknown>;
      goals: Map<string, unknown>;
      days: Map<string, unknown>;
      calendar: Map<string, unknown>;
      notes: Map<string, unknown>;
    };
    const dbMap = new Map<string, T57Buckets>();
    const getStores = (name: string): T57Buckets => {
      let s = dbMap.get(name);
      if (!s) {
        s = { meta: new Map(), goals: new Map(), days: new Map(), calendar: new Map(), notes: new Map() };
        dbMap.set(name, s);
      }
      return s;
    };
    let holdNextNoteCommit = false;
    let failNextCommit = false;
    const heldCommit: { release: (() => void) | null } = { release: null };
    const readKey = (rec: unknown, field: string): string | null => {
      if (!rec || typeof rec !== 'object') return null;
      const v = Reflect.get(rec, field);
      return typeof v === 'string' ? v : null;
    };
    const fakeIdb = {
      deleteDatabase(name: string) { dbMap.delete(name); return {}; },
      open(name: string) {
        const stores = getStores(name);
        const req: { result: unknown; onupgradeneeded?: () => void; onsuccess?: () => void } = { result: null };
        const fakeDb = {
          objectStoreNames: { contains: () => true },
          close() {},
          transaction(storeNames: keyof T57Buckets | Array<keyof T57Buckets>, mode?: string) {
            const namesArr = Array.isArray(storeNames) ? storeNames : [storeNames];
            const isNoteWrite = mode === 'readwrite' && namesArr.includes('notes');
            const shouldFail = mode === 'readwrite' && failNextCommit;
            const pendingReqs: Array<{ result: unknown; onsuccess?: (ev: { target: unknown }) => void }> = [];
            const mkReq = (res: unknown) => {
              const r: { result: unknown; onsuccess?: (ev: { target: unknown }) => void } = { result: res };
              pendingReqs.push(r);
              return r;
            };
            const keyFields: Record<keyof T57Buckets, string> = {
              meta: 'key', goals: 'id', days: 'date', calendar: 'id', notes: 'key'
            };
            const tx: { oncomplete?: () => void; onerror?: () => void; error?: Error; objectStore: (s: keyof T57Buckets) => unknown } = {
              objectStore(storeName: keyof T57Buckets) {
                const map = stores[storeName];
                const kf = keyFields[storeName];
                return {
                  get: (k: string) => mkReq(map.has(k) ? structuredClone(map.get(k)) : undefined),
                  getAll: () => mkReq([...map.values()].map((v) => structuredClone(v))),
                  getAllKeys: () => mkReq([...map.keys()]),
                  put: (rec: unknown) => {
                    if (!shouldFail) {
                      const k = readKey(rec, kf);
                      if (k !== null) map.set(k, structuredClone(rec));
                    }
                    return mkReq(null);
                  },
                  delete: (k: string) => { if (!shouldFail) map.delete(k); return mkReq(undefined); },
                  clear: () => { if (!shouldFail) map.clear(); return mkReq(undefined); }
                };
              }
            };
            const finishTx = (): void => {
              if (shouldFail) {
                tx.error = new Error('Simulated IDB commit failure');
                tx.onerror?.();
                return;
              }
              for (const r of pendingReqs) r.onsuccess?.({ target: r });
              tx.oncomplete?.();
            };
            if (isNoteWrite && holdNextNoteCommit) {
              holdNextNoteCommit = false;
              heldCommit.release = finishTx;
            } else {
              setImmediate(finishTx);
            }
            return tx;
          }
        };
        req.result = fakeDb;
        setImmediate(() => { req.onsuccess?.(); });
        return req;
      }
    };
    ctx.indexedDB = fakeIdb;
    ctx.window.indexedDB = fakeIdb;
    ctx.BroadcastChannel = undefined;

    try {
      assert.equal(await EP.runtime.storage.rebindScope(EP.profileContainer.getScope()), true);
      assert.equal(await EP.runtime.noteRepo.ensureIndex(), true);
      holdNextNoteCommit = true;
      assert.equal(EP.runtime.noteRepo.save('scratch', 'first write', true), true);
      for (let i = 0; i < 6 && !heldCommit.release; i += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      assert.ok(heldCommit.release !== null, 'Expected in-flight note commit to be paused');
      EP.runtime.noteRepo.reset({}, true);
      assert.equal(EP.runtime.storage.isSyncBusyOrDirty(), false);
      const release = must(heldCommit.release);
      heldCommit.release = null;
      release();
      await new Promise<void>((resolve) => setImmediate(resolve));

      assert.equal(EP.runtime.storage.isSyncBusyOrDirty(), false);
      assert.equal(EP.runtime.noteRepo.save('scratch', 'after reset write', false), true);
      assert.equal(await EP.runtime.noteRepo.flush(), true);
      assert.equal(EP.runtime.storage.isSyncBusyOrDirty(), false);
      assert.equal(EP.runtime.noteRepo.isPending('scratch'), false);
      const persistedScratch = getStores(EP.profileContainer.getScope().dbName).notes.get('scratch');
      assert.equal(persistedScratch && typeof persistedScratch === 'object' ? Reflect.get(persistedScratch, 'body') : null, 'after reset write');

      // 2) Risk #1: switchProfile() aborts cleanly BEFORE tearing down timer/UI when pending IDB flush fails
      const p2 = must(EP.profileContainer.createProfile('Second', null, 'second'));
      assert.equal(p2.id, 'second');
      EP.dispatchTimer('START');
      assert.equal(EP.runtime.timer.isRunning(), true);
      // Set UI flags AFTER START (onTimerStartVeil intentionally closes intervalsOpen on START)
      EP.runtime.ui.setFocusUiState({ intervalsOpen: true, frictionExpanded: true });
      assert.equal(EP.runtime.ui.focusUi.intervalsOpen, true);
      assert.equal(EP.runtime.ui.focusUi.frictionExpanded, true);
      failNextCommit = true;
      EP.runtime.storage.mutateDay(todayKey, (day) => { day.headline = 'Unsaved pending edit'; }, { immediate: false });
      const switched = await EP.profileContainer.switchProfile('second');
      failNextCommit = false;
      assert.equal(switched, false);
      assert.equal(EP.profileContainer.getActiveProfileId(), '');
      assert.equal(EP.runtime.ui.focusUi.intervalsOpen, true);
      assert.equal(EP.runtime.ui.focusUi.frictionExpanded, true);
      assert.equal(EP.runtime.timer.isRunning(), true);
      assert.equal(await EP.runtime.storage.flushPending(), true);
      EP.runtime.timer.reset({ resetPhase: true });
      assert.equal(EP.profileContainer.deleteProfile('second!!!'), false);
      assert.equal(EP.profileContainer.deleteProfile('second'), true);
    } finally {
      ctx.indexedDB = origIdb;
      ctx.window.indexedDB = origWinIdb;
      ctx.BroadcastChannel = origBc;
    }

    // 3) R-2 + M-2 + Risk #4: surgical reconcileUiSelectionsAfterSync()
    const s = EP.createDefaultState();
    const g0 = at(s.goals, 0);
    const gTrack = at(s.goals, 1);
    const d0 = at(g0.domains, 0);
    s.days[todayKey] = EP.sanitizeDay({
      blocks: [{
        id: 'blk_r2_live', kind: 'focus', state: 'inscribed',
        goalId: g0.id, domainId: d0.id, intent: 'Keep me armed',
        plannedMin: 25, startAt: 1000, endAt: 2000, actualMin: 25, posture: 'seated', source: 'timer', rating: 4
      }]
    });
    EP.runtime.store.setState(s);
    EP.runtime.store.setActiveDateKey(todayKey);

    const liveRowKey = `${todayKey}:blk_r2_live`;
    EP.armSessionDelete(liveRowKey, null, 4000);
    EP.runtime.ui.setFocusUiState({ ratingSessionKey: liveRowKey, igniteFloorIdx: 0 });
    EP.reconcileUiSelectionsAfterSync();
    assert.equal(EP.runtime.ui.focusUi.confirmDeleteSessionKey, liveRowKey);
    assert.equal(EP.runtime.ui.focusUi.ratingSessionKey, liveRowKey);
    assert.equal(EP.runtime.ui.focusUi.igniteFloorIdx, null);

    must(EP.runtime.store.getMutableState().days[todayKey]).blocks = [];
    EP.reconcileUiSelectionsAfterSync();
    assert.equal(EP.runtime.ui.focusUi.confirmDeleteSessionKey, null);
    assert.equal(EP.runtime.ui.focusUi.ratingSessionKey, null);

    const archivedDom = { id: EP.makeId('dom'), name: 'Old Dom', defaultPosture: 'seated' as const, archived: true };
    at(EP.runtime.store.getMutableState().goals, 0).domains.push(archivedDom);
    EP.runtime.ui.setGoalManagerState({
      selectedGoalId: g0.id,
      renamingDomainId: archivedDom.id,
      confirmDeleteId: g0.id,
      phaseFormOpen: true,
      editingPhaseId: EP.makeId('phs')
    });
    EP.reconcileUiSelectionsAfterSync();
    assert.equal(EP.runtime.ui.gm.renamingDomainId, null);
    assert.equal(EP.runtime.ui.gm.confirmDeleteId, null);
    assert.equal(EP.runtime.ui.gm.phaseFormOpen, false);
    assert.equal(EP.runtime.ui.gm.editingPhaseId, null);
    // Completed goals are also terminal and deletable when unreferenced, so confirmDeleteId must survive sync
    const g2 = at(EP.runtime.store.getMutableState().goals, 2);
    g2.status = 'completed';
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: g2.id, confirmDeleteId: g2.id });
    EP.reconcileUiSelectionsAfterSync();
    assert.equal(EP.runtime.ui.gm.confirmDeleteId, g2.id);

    EP.runtime.ui.setGoalManagerState({
      selectedGoalId: gTrack.id,
      completeOpen: true,
      cycleFormOpen: true,
      editingCycleId: EP.makeId('cyc'),
      closingCycleId: EP.makeId('cyc')
    });
    EP.reconcileUiSelectionsAfterSync();
    assert.equal(EP.runtime.ui.gm.completeOpen, false);
    assert.equal(EP.runtime.ui.gm.cycleFormOpen, false);
    assert.equal(EP.runtime.ui.gm.editingCycleId, null);
    assert.equal(EP.runtime.ui.gm.closingCycleId, null);

    // 4) Risk #2: syncOrRestoreTimerAfterHydrate() catch preserves liveKey instead of wiping it
    EP.runtime.timer.reset({ resetPhase: true });
    patchTimer({ phase: 'focus', status: 'running', accumulatedMs: 5000, segmentStartedAt: Date.now() });
    EP.writeLiveTimer();
    const liveKey = EP.profileContainer.getScope().liveKey;
    assert.equal(lsStore.has(liveKey), true);
    patchTimer({ phase: 'focus', status: 'idle' });
    const origProbe = EP.runtime.storage.probeRemoteActiveTimer;
    const rawLive: unknown = JSON.parse(must(lsStore.get(liveKey)));
    if (!rawLive || typeof rawLive !== 'object') throw new Error('Expected live timer JSON object');
    Reflect.set(rawLive, 'tabId', 'tab_other_throw');
    lsStore.set(liveKey, JSON.stringify(rawLive));
    EP.runtime.storage.probeRemoteActiveTimer = () => Promise.reject(new Error('Simulated probe throw'));
    try {
      await EP.syncOrRestoreTimerAfterHydrate();
      assert.equal(lsStore.has(liveKey), true, 'syncOrRestoreTimerAfterHydrate catch must preserve liveKey');
    } finally {
      EP.runtime.storage.probeRemoteActiveTimer = origProbe;
    }
  });

  test('58. Regression Hardening (R2-R6, K3, K11, M5, M12): rebindScope microtask/abort atomicity, Plan/Focus reactive DOM parity, midnight reset cancellation, lazy paste guard & live-timer validation', async () => {
    const todayKey = EP.localDateKey();
    const yestKey = EP.dateKeyOffset(todayKey, -1);

    // 1) R2: rebindScope() aborts on microtask write during flush & switchProfile() preserves modals + paused timer on abort + never sticks activeProfileId on unavailable target
    const origIdb = ctx.indexedDB;
    const origWinIdb = ctx.window.indexedDB;
    const origBc = ctx.BroadcastChannel;
    type T58Buckets = {
      meta: Map<string, unknown>;
      goals: Map<string, unknown>;
      days: Map<string, unknown>;
      calendar: Map<string, unknown>;
      notes: Map<string, unknown>;
    };
    const dbMap = new Map<string, T58Buckets>();
    const getStores = (name: string): T58Buckets => {
      let s = dbMap.get(name);
      if (!s) {
        s = { meta: new Map(), goals: new Map(), days: new Map(), calendar: new Map(), notes: new Map() };
        dbMap.set(name, s);
      }
      return s;
    };
    let failWrites = false;
    let failOpenDbName = '';
    const readKey = (rec: unknown, field: string): string | null => {
      if (!rec || typeof rec !== 'object') return null;
      const v = Reflect.get(rec, field);
      return typeof v === 'string' ? v : null;
    };
    const fakeIdb = {
      deleteDatabase(name: string) { dbMap.delete(name); return {}; },
      open(name: string) {
        const req: { result: unknown; error?: Error; onupgradeneeded?: () => void; onsuccess?: () => void; onerror?: () => void } = { result: null };
        if (failOpenDbName && name === failOpenDbName) {
          req.error = new Error('Simulated unavailable profile DB');
          setImmediate(() => { req.onerror?.(); });
          return req;
        }
        const stores = getStores(name);
        const fakeDb = {
          objectStoreNames: { contains: () => true },
          close() {},
          transaction(_storeNames: keyof T58Buckets | Array<keyof T58Buckets>, mode?: string) {
            const shouldFail = mode === 'readwrite' && failWrites;
            const pendingReqs: Array<{ result: unknown; onsuccess?: (ev: { target: unknown }) => void }> = [];
            const mkReq = (res: unknown) => {
              const r: { result: unknown; onsuccess?: (ev: { target: unknown }) => void } = { result: res };
              pendingReqs.push(r);
              return r;
            };
            const keyFields: Record<keyof T58Buckets, string> = {
              meta: 'key', goals: 'id', days: 'date', calendar: 'id', notes: 'key'
            };
            const tx: { oncomplete?: () => void; onerror?: () => void; error?: Error; objectStore: (s: keyof T58Buckets) => unknown } = {
              objectStore(storeName: keyof T58Buckets) {
                const map = stores[storeName];
                const kf = keyFields[storeName];
                return {
                  get: (k: string) => mkReq(map.has(k) ? structuredClone(map.get(k)) : undefined),
                  getAll: () => mkReq([...map.values()].map((v) => structuredClone(v))),
                  getAllKeys: () => mkReq([...map.keys()]),
                  put: (rec: unknown) => {
                    if (!shouldFail) {
                      const k = readKey(rec, kf);
                      if (k !== null) map.set(k, structuredClone(rec));
                    }
                    return mkReq(null);
                  },
                  delete: (k: string) => { if (!shouldFail) map.delete(k); return mkReq(undefined); },
                  clear: () => { if (!shouldFail) map.clear(); return mkReq(undefined); }
                };
              }
            };
            setImmediate(() => {
              if (shouldFail) {
                tx.error = new Error('Simulated IDB write failure');
                tx.onerror?.();
                return;
              }
              for (const r of pendingReqs) r.onsuccess?.({ target: r });
              tx.oncomplete?.();
            });
            return tx;
          }
        };
        req.result = fakeDb;
        setImmediate(() => { req.onsuccess?.(); });
        return req;
      }
    };
    ctx.indexedDB = fakeIdb;
    ctx.window.indexedDB = fakeIdb;
    ctx.BroadcastChannel = undefined;

    try {
      assert.equal(await EP.runtime.storage.rebindScope(EP.profileContainer.getScope()), true);
      const p2 = must(EP.profileContainer.createProfile('Broken', null, 'broken_p2'));
      assert.equal(p2.id, 'broken_p2');

      // 1a) Microtask write injected while clean rebindScope() awaits flushPending() must abort (never drop write)
      const pRebind = EP.runtime.storage.rebindScope({ ...EP.storageScope, profileId: 'broken_p2', dbName: 'ekagrapatta_db_broken_p2' });
      EP.runtime.storage.mutateDay(todayKey, (d) => { d.headline = 'Microtask race edit'; }, { immediate: false });
      assert.equal(await pRebind, false);
      assert.equal(EP.profileContainer.getActiveProfileId(), '');
      assert.equal(EP.runtime.store.getState().days[todayKey]?.headline, 'Microtask race edit');

      // 1b) switchProfile() abort on failed flush preserves open modal AND paused timer
      EP.openSettingsModal('prefs');
      assert.equal(getMockEl('settings-modal').hidden, false);
      EP.dispatchTimer('START');
      EP.pauseTimer();
      assert.equal(EP.runtime.timer.getState().status, 'paused');
      failWrites = true;
      const abortedSwitch = await EP.profileContainer.switchProfile('broken_p2');
      failWrites = false;
      assert.equal(abortedSwitch, false);
      assert.equal(getMockEl('settings-modal').hidden, false, 'Aborted switchProfile must not close modals');
      assert.equal(EP.runtime.timer.getState().status, 'paused', 'Aborted switchProfile must not discard paused timer');

      // 1c) K3 + K9: Pre-index note commit failure returns false; failed flushPending preserves exponential backoff (not 180ms) & new user edits reset exhausted retry budget
      assert.equal(await EP.runtime.storage.flushPending(), true);
      const origSetTimeout = ctx.setTimeout;
      const origClearTimeout = ctx.clearTimeout;
      const scheduledDelays: number[] = [];
      let nextTimerId = 100;
      ctx.setTimeout = (_fn: (...args: unknown[]) => void, ms?: number) => {
        scheduledDelays.push(typeof ms === 'number' ? ms : 0);
        return ++nextTimerId;
      };
      ctx.clearTimeout = () => {};
      try {
        failWrites = true;
        // Core backoff: 3 failed flushPending() calls schedule 1500 -> 3000 -> 6000ms (never overwritten by 180ms), 4th caps out cleanly
        EP.runtime.storage.mutateDay(todayKey, (d) => { d.headline = 'Retry budget check 1'; }, { immediate: false });
        scheduledDelays.length = 0;
        assert.equal(await EP.runtime.storage.flushPending(), false);
        assert.equal(await EP.runtime.storage.flushPending(), false);
        assert.equal(await EP.runtime.storage.flushPending(), false);
        assert.equal(await EP.runtime.storage.flushPending(), false);
        deepEq(scheduledDelays, [1500, 3000, 6000]);

        // Subsequent user edit resets exhausted retry budget so next failure arms a fresh 1500ms backoff
        EP.runtime.storage.mutateDay(todayKey, (d) => { d.headline = 'Retry budget check 2'; }, { immediate: false });
        scheduledDelays.length = 0;
        assert.equal(await EP.runtime.storage.flushPending(), false);
        deepEq(scheduledDelays, [1500]);

        // K3 + note backoff parity
        assert.equal(EP.runtime.noteRepo.save('scratch', 'Pre-index fail note', false), true);
        scheduledDelays.length = 0;
        assert.equal(await EP.runtime.storage.flushPending(), false, 'K3: failed pre-index note commit must return false');
        assert.equal(EP.runtime.noteRepo.isPending('scratch'), true);
        assert.equal(scheduledDelays.includes(1500), true, 'K9: failed note flush must schedule 1500ms backoff');
        assert.equal(scheduledDelays.includes(180), false, 'K9: flushPending must not clobber exponential backoff with 180ms');
      } finally {
        ctx.setTimeout = origSetTimeout;
        ctx.clearTimeout = origClearTimeout;
        failWrites = false;
      }
      assert.equal(await EP.runtime.storage.flushPending(), true);

      // 1d) Target profile DB unavailable -> switchProfile returns false and does NOT stick activeProfileId to broken_p2
      failOpenDbName = 'ekagrapatta_db_broken_p2';
      const failedHydrateSwitch = await EP.profileContainer.switchProfile('broken_p2');
      failOpenDbName = '';
      assert.equal(failedHydrateSwitch, false);
      const savedRegRaw = lsStore.get('ekagrapatta.v6.profiles');
      assert.ok(savedRegRaw && !savedRegRaw.includes('"activeProfileId":"broken_p2"'), 'Failed unavailable profile switch must not persist activeProfileId');
      assert.equal(await EP.profileContainer.switchProfile(''), true);
      assert.equal(EP.runtime.timer.getState().status, 'paused', 'K1: switching back restores section 1b paused timer');
      EP.runtime.timer.reset({ resetPhase: true });
      assert.equal(EP.profileContainer.deleteProfile('broken_p2'), true);
    } finally {
      ctx.indexedDB = origIdb;
      ctx.window.indexedDB = origWinIdb;
      ctx.BroadcastChannel = origBc;
    }

    // 2) R3: importIcsText & removeIcsFeed keep Plan Tools drawer & Event Editor DOM in sync with planUi
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.setWorkspaceView('plan');
    EP.runtime.ui.setPlanUiState({ toolsOpen: false });
    const icsCompact = todayKey.replace(/-/g, '');
    const sampleIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:uid-r3-1',
      `DTSTART:${icsCompact}T090000`,
      `DTEND:${icsCompact}T100000`,
      'SUMMARY:R3 Feed Event',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');
    const imp = EP.importIcsText(sampleIcs, 'r3.ics');
    assert.equal(imp.added, 1);
    assert.equal(EP.runtime.ui.planUi.toolsOpen, true);
    assert.equal(getMockEl('plan-tools-drawer').hidden, false, 'R3: importIcsText must reveal #plan-tools-drawer');
    const importedEvtId = must(Object.keys(EP.runtime.store.getState().calendar)[0]);
    assert.equal(EP.openCalendarEventEditor(evtId(importedEvtId), todayKey), true);
    assert.equal(getMockEl('plan-event-editor').hidden, false);
    assert.equal(EP.removeIcsFeed('r3.ics'), 1);
    assert.equal(EP.runtime.ui.planUi.eventFormOpen, false);
    assert.equal(getMockEl('plan-event-editor').hidden, true, 'R3: removeIcsFeed must hide #plan-event-editor');

    // 3) R4: removePlanDateBlock hides #plan-sketch-editor synchronously when deleting the edited block
    EP.runtime.storage.mutateDay(todayKey, (day) => {
      day.blocks.push({
        id: blkId('blk_r4_del'), kind: 'focus', state: 'anchored',
        goalId: at(EP.runtime.store.getState().goals, 0).id,
        domainId: at(at(EP.runtime.store.getState().goals, 0).domains, 0).id,
        intent: 'Delete me in Plan', posture: 'seated', bucket: null,
        plannedStartMin: 600, plannedMin: 25, startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
      });
    }, { immediate: true });
    assert.equal(EP.openPlanSketchEditor(null, todayKey, blkId('blk_r4_del')), true);
    assert.equal(getMockEl('plan-sketch-editor').hidden, false);
    assert.equal(EP.removePlanDateBlock(todayKey, blkId('blk_r4_del')), true);
    assert.equal(EP.runtime.ui.planUi.sketchFormOpen, false);
    assert.equal(getMockEl('plan-sketch-editor').hidden, true, 'R4: removePlanDateBlock must hide #plan-sketch-editor');

    // 4) R5: resizePlannedBlock, archiveDomain & activateGoal update Focus stage chrome (nudge labels & horizon ticks)
    EP.setWorkspaceView('focus');
    const g0 = at(EP.runtime.store.getState().goals, 0);
    const g1 = at(EP.runtime.store.getState().goals, 1);
    const extraDomId = EP.makeId('dom');
    EP.runtime.storage.mutateGoal(g0.id, (tgt) => {
      tgt.domains.push({ id: extraDomId, name: 'Temp Domain', defaultPosture: 'seated', archived: false });
    }, { immediate: true });
    EP.runtime.storage.mutateDay(todayKey, (day) => {
      day.blocks.push({
        id: blkId('blk_r5_stage'), kind: 'focus', state: 'anchored',
        goalId: g0.id, domainId: extraDomId,
        intent: 'Stage chrome parity', posture: 'seated', bucket: null,
        plannedStartMin: 660, plannedMin: 25, startAt: null, endAt: null, actualMin: null, source: null, rating: null, ref: null
      });
    }, { immediate: true });
    assert.equal(EP.loadPlannedBlockIntoFocus(blkId('blk_r5_stage')), true);
    assert.equal(EP.resizePlannedBlock(blkId('blk_r5_stage'), 5), true);
    assert.equal(getMockEl('btn-nudge-minus').textContent, '−1m', 'R5: resizePlannedBlock must update #btn-nudge-minus');
    assert.equal(EP.getData(EP.byId('focus-horizon-ticks'), 'mins'), '5', 'R5: resizePlannedBlock must update #focus-horizon-ticks');

    assert.equal(EP.archiveDomain(g0.id, extraDomId), true);
    assert.equal(getMockEl('btn-nudge-minus').textContent, '−5m', 'R5: archiveDomain must restore default stage chrome');
    assert.equal(EP.getData(EP.byId('focus-horizon-ticks'), 'mins'), '25', 'R5: archiveDomain must restore #focus-horizon-ticks');

    assert.equal(EP.loadPlannedBlockIntoFocus(blkId('blk_r5_stage')), true);
    assert.equal(EP.getData(EP.byId('focus-horizon-ticks'), 'mins'), '5');
    assert.equal(EP.activateGoal(g1.id, false), true);
    assert.equal(getMockEl('btn-nudge-minus').textContent, '−5m', 'R5: activateGoal must restore default stage chrome');
    assert.equal(EP.getData(EP.byId('focus-horizon-ticks'), 'mins'), '25', 'R5: activateGoal must restore #focus-horizon-ticks');

    // 5) R6: resetForProfileSwitch() cancels pending deferred midnight invalidation microtask
    EP.runtime.store.setActiveDateKey(yestKey);
    assert.equal(EP.runtime.store.getActiveDateKey(), todayKey); // queues deferred midnightInvalidateQueued
    EP.runtime.resetForProfileSwitch();
    EP.runtime.ui.clearAllDirtyViews();
    await Promise.resolve();
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), false, 'R6: resetForProfileSwitch must cancel queued midnight invalidate');

    // 6) K11 + M5: resetAll() re-seeds dirtyViews ('plan', 'insights') & toggleDataPasteDrawer(true) mounts lazy data-modal safely
    EP.runtime.ui.resetAll();
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true, 'K11: resetAll must re-seed plan dirtyView');
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true, 'K11: resetAll must re-seed insights dirtyView');
    EP.resetMountedModals();
    assert.equal(EP.toggleDataPasteDrawer(true), true, 'M5: toggleDataPasteDrawer(true) must mount lazy data-modal before accessing textarea');

    // 7) K1 + M12: readLiveTimer() rejects crafted idle snapshots while accepting valid paused snapshots for reload/profile-switch
    const liveKey = EP.profileContainer.getScope().liveKey;
    lsStore.set(liveKey, JSON.stringify({
      v: EP.SCHEMA_VERSION, phase: 'focus', mode: 'standard', status: 'idle',
      targetSec: 1500, accumulatedMs: 0, segmentStartedAt: Date.now(), endsAt: Date.now() + 1500000, startedDateKey: todayKey
    }));
    assert.equal(EP.readLiveTimer(), null, 'M12: readLiveTimer must reject crafted idle snapshot');
    lsStore.set(liveKey, JSON.stringify({
      v: EP.SCHEMA_VERSION, phase: 'focus', mode: 'standard', status: 'paused',
      targetSec: 1500, accumulatedMs: 1000, segmentStartedAt: 0, endsAt: 0, startedDateKey: todayKey
    }));
    const pausedRead = EP.readLiveTimer();
    assert.ok(pausedRead !== null && pausedRead.status === 'paused' && pausedRead.accumulatedMs === 1000, 'K1: readLiveTimer must accept valid paused snapshot');
    lsStore.delete(liveKey);
  });

  test("59. Pass 1 (va170): Cold-boot 'init' write guard, responsive pre-hydrate navigation & isolated listener diagnostics", async () => {
    const todayKey = EP.localDateKey();
    const origGetMode = EP.runtime.storage.getMode;
    const cfgRevBefore = EP.runtime.storage.getRev('config');
    const dayRevBefore = EP.runtime.storage.getRev('days');
    const devRevBefore = EP.runtime.storage.getRev('device');
    const origFocusMin = EP.runtime.store.getState().config.focusMin;
    const origTheme = EP.runtime.store.getState().device.theme;

    // 1) Under 'init' mode: navigation & modal opening work immediately, while mutations & timer start fail safely
    EP.runtime.storage.getMode = () => 'init';
    try {
      EP.setWorkspaceView('plan');
      assert.equal(EP.runtime.ui.shellUi.activeView, 'plan');
      EP.setWorkspaceView('focus');
      assert.equal(EP.runtime.ui.shellUi.activeView, 'focus');

      EP.openNotesDrawer('scratch');
      assert.equal(getMockEl('notes-drawer').hidden, false);
      assert.equal(getMockEl('notes-textarea').readOnly, true);
      EP.closeModal('notes-drawer');

      assert.equal(EP.ensureWritable(), false);
      assert.equal(getMockEl('toast').textContent, 'Loading workspace…');
      assert.equal(EP.runtime.storage.mutateConfig((d) => { d.config.focusMin = 55; }), false);
      assert.equal(EP.runtime.storage.mutateDay(todayKey, (d) => { d.headline = 'Blocked init'; }), false);
      assert.equal(EP.runtime.storage.mutateLocal((d) => { d.local.intentText = 'Blocked local'; }), false);
      assert.equal(EP.runtime.storage.mutateDevice((d) => { d.device.theme = origTheme === 'dark' ? 'light' : 'dark'; }), false);
      assert.equal(await EP.runtime.storage.replaceAll(EP.createDefaultState()), false);
      assert.equal(EP.runtime.noteRepo.save('scratch', 'Blocked init note'), false);
      assert.equal(EP.saveDayHeadlineText(todayKey, 'Blocked headline', true), false);
      // R1 & K15: All mutating/clock-clearing timer actions + restoreLiveTimer must not wipe LIVE_KEY during 'init'
      const liveKeyInit = EP.profileContainer.getScope().liveKey;
      const initSnap = JSON.stringify({
        v: EP.SCHEMA_VERSION, tabId: 'tab_prev', phase: 'focus', mode: 'standard', status: 'running',
        targetSec: 1500, accumulatedMs: 60000, segmentStartedAt: Date.now() - 5000,
        endsAt: Date.now() + 1435000, startedDateKey: todayKey
      });
      lsStore.set(liveKeyInit, initSnap);
      assert.equal(EP.dispatchTimer('START'), false);
      assert.equal(EP.dispatchTimer('TAKE_REST'), false);
      assert.equal(EP.dispatchTimer('RESET'), false);
      assert.equal(EP.dispatchTimer('LAUNCH_RECOVERY', { minutes: 10 }), false);
      assert.equal(EP.restoreLiveTimer(), false);
      assert.equal(lsStore.get(liveKeyInit), initSnap, 'R1: Cold-boot timer actions during init must preserve ekagrapatta.v6.live');
      assert.equal(EP.runtime.timer.isIdle(), true);
      lsStore.delete(liveKeyInit);

      assert.equal(EP.runtime.store.getState().config.focusMin, origFocusMin);
      assert.equal(EP.runtime.store.getState().device.theme, origTheme);
      assert.equal(EP.runtime.storage.getRev('config'), cfgRevBefore);
      assert.equal(EP.runtime.storage.getRev('days'), dayRevBefore);
      assert.equal(EP.runtime.storage.getRev('device'), devRevBefore);
    } finally {
      EP.runtime.storage.getMode = origGetMode;
    }

    // 2) Post-hydrate writes and timer start succeed immediately
    assert.equal(EP.ensureWritable(), true);
    assert.equal(EP.runtime.storage.mutateConfig((d) => { d.config.focusMin = 40; }), true);
    assert.equal(EP.runtime.store.getState().config.focusMin, 40);
    assert.equal(EP.runtime.noteRepo.save('scratch', 'Hydrated note', true), true);
    assert.equal(EP.runtime.noteRepo.hasKey('scratch'), true);
    assert.equal(EP.dispatchTimer('START'), true);
    assert.equal(EP.runtime.timer.isRunning(), true);
    EP.runtime.timer.reset({ resetPhase: true });

    // 3) Throwing slice, commit, cache-reset & block-lifecycle listeners are isolated and recorded in getDiagnostics()
    EP.runtime.storage.clearDiagnostics();
    let siblingSliceRan = 0;
    let siblingCommitRan = 0;
    let siblingCacheRan = 0;
    let siblingBlockRan = 0;
    const offBadSlice = EP.runtime.storage.onSliceChange('t59-bad-slice', () => { throw new Error('slice boom'); });
    const offGoodSlice = EP.runtime.storage.onSliceChange('t59-good-slice', () => { siblingSliceRan += 1; });
    const offBadCommit = EP.runtime.storage.onStateCommit('t59-bad-commit', () => { throw new Error('commit boom'); });
    const offGoodCommit = EP.runtime.storage.onStateCommit('t59-good-commit', () => { siblingCommitRan += 1; });
    const offBadCache = EP.runtime.caches.register(() => { throw new Error('cache boom'); });
    const offGoodCache = EP.runtime.caches.register(() => { siblingCacheRan += 1; });
    const offBadBlock = EP.onBlockEvent(() => { throw new Error('block boom'); });
    const offGoodBlock = EP.onBlockEvent(() => { siblingBlockRan += 1; });
    try {
      assert.equal(EP.runtime.storage.mutateConfig((d) => { d.config.focusMin = origFocusMin; }), true);
      EP.runtime.caches.resetAll();
      assert.equal(await EP.runtime.storage.replaceAll(EP.createDefaultState()), true);

      assert.ok(siblingSliceRan >= 1, 'Sibling slice listener must still run after throw');
      assert.ok(siblingCommitRan >= 1, 'Sibling commit listener must still run after throw');
      assert.equal(siblingCacheRan, 1, 'Sibling cache resetter must still run after throw');
      assert.ok(siblingBlockRan >= 1, 'Sibling block lifecycle listener must still run after throw');

      const diags = EP.runtime.storage.getDiagnostics();
      assert.ok(diags.some((d) => d.area === 'storage' && d.code === 'slice-listener-failed'));
      assert.ok(diags.some((d) => d.area === 'storage' && d.code === 'commit-listener-failed'));
      assert.ok(diags.some((d) => d.area === 'runtime' && d.code === 'cache-reset-failed'));
      assert.ok(diags.some((d) => d.area === 'runtime' && d.code === 'block-lifecycle-listener-failed'));
    } finally {
      offBadSlice();
      offGoodSlice();
      offBadCommit();
      offGoodCommit();
      offBadCache();
      offGoodCache();
      offBadBlock();
      offGoodBlock();
      EP.runtime.storage.clearDiagnostics();
    }
  });

  test("60. Pass 3 (va172): AbortController DOM/PWA teardown, symmetric lazy modal <template> re-mount & single-handler re-wire", () => {
    EP.wireEvents();
    ctx.document.querySelector = (sel) => (sel === 'link[rel="manifest"]' ? {} : null);
    let swUpdateCalls = 0;
    ctx.navigator.serviceWorker = {
      controller: {},
      addEventListener() {},
      register: () => Promise.resolve({ waiting: null, addEventListener() {}, update: () => { swUpdateCalls += 1; return Promise.resolve(); } })
    };
    EP.initPwa();
    getMockEl('btn-install-pwa').hidden = true;
    ctx.dispatchEvent({ type: 'beforeinstallprompt' });
    assert.equal(getMockEl('btn-install-pwa').hidden, false, 'Active PWA beforeinstallprompt listener must reveal #btn-install-pwa');
    getMockEl('btn-install-pwa').hidden = true;

    assert.equal(EP.ensureModalMounted('recovery-modal'), true);
    assert.equal(EP.isModalMounted('recovery-modal'), true);
    getMockEl('recovery-modal').hidden = false;
    ctx.document.body.classList.add('modal-open');
    assert.ok(ctx.document.getElementById('tpl-modal-recovery') !== null, 'ensureModalMounted must preserve inert <template> element');
    assert.ok(ctx.document.getElementById('btn-launch-10m') !== null, 'Mounted modal child must be queryable');
    assert.equal(getMockEl('btn-close-recovery')._listeners?.get('click')?.length, 1);

    assert.equal(EP.runtime.store.getState().device.theme, 'light');
    getMockEl('btn-theme').click();
    assert.equal(EP.runtime.store.getState().device.theme, 'dark');

    EP.runtime.dispose();
    assert.equal(EP.isModalMounted('recovery-modal'), false, 'dispose() must reset mountedModals');
    assert.equal(getMockEl('recovery-modal').hidden, true, 'dispose() must hide open modal backdrops');
    assert.equal(ctx.document.body.classList.contains('modal-open'), false, 'dispose() must clear body.modal-open');
    assert.ok(ctx.document.getElementById('tpl-modal-recovery') !== null, 'dispose() must preserve <template> for symmetric re-mount');
    assert.equal(ctx.document.getElementById('btn-launch-10m'), null, 'dispose() must remove cloned modal children');
    assert.equal(getMockEl('btn-close-recovery')._listeners?.get('click')?.length ?? 0, 0, 'dispose() must abort modal click listeners');

    ctx.dispatchEvent({ type: 'beforeinstallprompt' });
    assert.equal(getMockEl('btn-install-pwa').hidden, true, 'Disposed PWA beforeinstallprompt listener must not fire');
    getMockEl('btn-theme').click();
    assert.equal(EP.runtime.store.getState().device.theme, 'dark', 'Disposed DOM click listener must not fire');
    ctx.document.dispatchEvent({ type: 'keydown', key: 'f', target: ctx.document.body });
    assert.equal(EP.runtime.ui.shellUi.focusMode, false, 'Disposed document keydown listener must not fire');

    EP.wireAppHooks();
    EP.wireEvents();
    getMockEl('btn-theme').click();
    assert.equal(EP.runtime.store.getState().device.theme, 'light', 'Re-wired #btn-theme must toggle once (dark -> light)');
    ctx.document.dispatchEvent({ type: 'keydown', key: 'f', target: ctx.document.body });
    assert.equal(EP.runtime.ui.shellUi.focusMode, true, 'Re-wired F shortcut must toggle Zen once');
    ctx.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: ctx.document.body });
    assert.equal(EP.runtime.ui.shellUi.focusMode, false);

    assert.equal(EP.ensureModalMounted('recovery-modal'), true, 'Re-mounting recovery-modal from intact <template> must succeed');
    assert.ok(ctx.document.getElementById('btn-launch-10m') !== null);
    assert.equal(getMockEl('btn-close-recovery')._listeners?.get('click')?.length, 1, 'Re-mounted modal must bind exactly 1 listener per control');
    getMockEl('recovery-modal').hidden = false;
    getMockEl('btn-close-recovery').click();
    assert.equal(getMockEl('recovery-modal').hidden, true, 'Re-wired lazy modal close button must work cleanly');
    assert.equal(swUpdateCalls, 0);
  });

  test("61. Pass A (va174): Direct replaceAll reactive refresh (K18), staleWakeTimer dispose cleanup (K11), K12 terminal sync & K19 activateGoal guard", async () => {
    // K18: direct storage.replaceAll() refreshes active views & voice copy via onSliceChange('shell-views')
    const replacement = EP.createDefaultState();
    replacement.config.voice = 'direct';
    assert.equal(await EP.runtime.storage.replaceAll(replacement), true);
    assert.equal(getMockEl('rail-title').textContent, EP.getVoiceCopy('direct').railTitle);

    // K19: activateGoal() must check ensureWritable() BEFORE invoking window.confirm() on completed goals
    const st1 = EP.runtime.store.getMutableState();
    const gDone = at(st1.goals, 0);
    gDone.status = 'completed';
    gDone.pattaSnapshot = { totalMinutes: 25, totalBlocks: 1, activeDays: 1, peakHour: 9, topDomains: [], reflection: 'Done' };
    let confirmCalls = 0;
    const origConfirm = ctx.confirm;
    ctx.confirm = () => { confirmCalls += 1; return true; };
    try {
      withReadOnly(() => {
        assert.equal(EP.activateGoal(gDone.id), false);
      });
      assert.equal(confirmCalls, 0, 'K19: activateGoal must not prompt confirm() when read-only or init');
    } finally {
      ctx.confirm = origConfirm;
    }

    // K12: reconcileUiSelectionsAfterSync() closes phaseFormOpen / cycleFormOpen when selected goal becomes terminal
    EP.openGoalManager();
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: gDone.id, phaseFormOpen: true, cycleFormOpen: true });
    EP.reconcileUiSelectionsAfterSync();
    assert.equal(EP.runtime.ui.gm.phaseFormOpen, false, 'K12: terminal goal must clear phaseFormOpen');
    assert.equal(EP.runtime.ui.gm.cycleFormOpen, false, 'K12: terminal goal must clear cycleFormOpen');
    EP.closeModal('goal-manager-modal');

    // K11: queued staleWakeTimerId is cleared by runtime.dispose() so calendarGuard cannot restart post-dispose
    let scheduledWakeCb: (() => void) | null = null;
    let clearedWakeId: number | null = null;
    const origSetTimeout = ctx.setTimeout;
    const origClearTimeout = ctx.clearTimeout;
    ctx.setTimeout = (fn) => { scheduledWakeCb = () => fn(); return 777; };
    ctx.clearTimeout = (id) => { if (id === 777) { clearedWakeId = id; scheduledWakeCb = null; } };
    try {
      EP.wireEvents();
      ctx.document.dispatchEvent({ type: 'scroll', target: ctx.document.body });
      assert.ok(scheduledWakeCb !== null, 'K11: scroll while calendarGuard is stale must arm staleWakeTimerId');
      EP.runtime.dispose();
      assert.equal(clearedWakeId, 777, 'K11: dispose() must clear pending staleWakeTimerId');
      assert.equal(scheduledWakeCb, null);
    } finally {
      ctx.setTimeout = origSetTimeout;
      ctx.clearTimeout = origClearTimeout;
      EP.wireAppHooks();
      EP.wireEvents();
    }
  });

  test("62. Pass B (va175): K1 paused timer reload & profile-switch persistence, K2 warning toast priority, K5 deleteProfileSafe & K6 cross-profile device sync", async () => {
    const pWork = EP.profileContainer.createProfile('Work', null, 'k1_work');
    assert.ok(pWork !== null && pWork.id === 'k1_work');
    // MINOR #4: invalid preferredId with punctuation falls back to generated prof_* ID
    const pBad = must(EP.profileContainer.createProfile('BadId', null, 'bad!!!id'));
    assert.equal(pBad.id.startsWith('prof_'), true);
    assert.equal(await EP.profileContainer.deleteProfileSafe(pBad.id), true);

    // K1: Pause focus timer -> persists paused snapshot in LIVE_KEY -> survives reload & profile switch
    assert.equal(EP.dispatchTimer('START'), true);
    EP.runtime.timer.patch({ accumulatedMs: 42000 });
    assert.equal(EP.pauseTimer(), true);
    assert.equal(EP.runtime.timer.getState().status, 'paused');
    const savedPaused = must(EP.readLiveTimer());
    assert.equal(savedPaused.status, 'paused');
    assert.ok(savedPaused.accumulatedMs >= 42000);

    // Simulate reload: reset in-memory timer to idle without clearing LIVE_KEY, then restore
    EP.runtime.timer.detachForProfileSwitch();
    assert.equal(EP.runtime.timer.isIdle(), true);
    assert.equal(EP.restoreLiveTimer(), true);
    assert.equal(EP.runtime.timer.getState().status, 'paused', 'K1: reload must restore paused timer in paused state');
    assert.ok(EP.runtime.timer.getState().accumulatedMs >= 42000);

    // Switch to k1_work -> K2 warning toast (unavailable mode) must NOT be overwritten by timer restore toast
    await EP.profileContainer.switchProfile('k1_work');
    assert.equal(EP.runtime.timer.isIdle(), true, 'Target profile with no live timer starts idle');
    // Switch back to default -> paused timer restores cleanly and K2 warning toast stays intact
    await EP.profileContainer.switchProfile('');
    assert.equal(EP.runtime.timer.getState().status, 'paused', 'K1: switching back restores paused timer');
    assert.ok(EP.runtime.timer.getState().accumulatedMs >= 42000);
    assert.ok(getMockEl('toast').textContent.includes('unavailable'), 'K2: switchProfile warning toast must not be overwritten by timer restore toast');

    // P3: Context edits (posture/intent) while paused refresh persisted LIVE_KEY
    EP.setPosture('standing');
    assert.equal(must(EP.readLiveTimer()).posture, 'standing', 'P3: posture edit while paused must refresh persisted LIVE_KEY');
    EP.setIntentText('Paused intent update', true);
    assert.equal(must(EP.readLiveTimer()).intent, 'Paused intent update', 'P3: intent edit while paused must refresh persisted LIVE_KEY');

    // P3b: Context edit while paused must NOT clobber LIVE_KEY if another tab owns a running timer
    const liveKeyDef = EP.profileContainer.getScope().liveKey;
    const remoteRunningSnap = JSON.stringify({
      v: EP.SCHEMA_VERSION, tabId: 'tab_remote_running', phase: 'focus', mode: 'standard', status: 'running',
      targetSec: 1500, accumulatedMs: 10000, segmentStartedAt: Date.now() - 2000, endsAt: Date.now() + 1488000,
      startedDateKey: EP.localDateKey()
    });
    lsStore.set(liveKeyDef, remoteRunningSnap);
    EP.setPosture('seated');
    assert.equal(lsStore.get(liveKeyDef), remoteRunningSnap, 'P3: paused tab context edit must never overwrite another tab running LIVE_KEY');

    // P1: Stale paused snapshot older than LIVE_MAX_STALE_MS (12h) expires and clears LIVE_KEY on restore
    EP.runtime.timer.reset({ resetPhase: true });
    lsStore.set(liveKeyDef, JSON.stringify({
      v: EP.SCHEMA_VERSION, tabId: EP.runtime.storage.getTabId(), phase: 'focus', mode: 'standard', status: 'paused',
      targetSec: 1500, accumulatedMs: 60000, segmentStartedAt: 0, endsAt: 0,
      pausedAt: Date.now() - (12 * 3600 * 1000) - 5000, startedDateKey: EP.localDateKey()
    }));
    assert.equal(EP.restoreLiveTimer(), false, 'P1: abandoned paused timer older than 12h must expire');
    assert.equal(lsStore.has(liveKeyDef), false, 'P1: expired paused timer must clear LIVE_KEY');

    // P2: Paused snapshot owned by another live tab is NOT hydrated by a second tab
    const origProbeP2 = EP.runtime.storage.probeRemoteActiveTimer;
    let probedTabId = '';
    EP.runtime.storage.probeRemoteActiveTimer = async (tid) => { probedTabId = String(tid || ''); return true; };
    try {
      lsStore.set(liveKeyDef, JSON.stringify({
        v: EP.SCHEMA_VERSION, tabId: 'tab_remote_paused', phase: 'focus', mode: 'standard', status: 'paused',
        targetSec: 1500, accumulatedMs: 60000, segmentStartedAt: 0, endsAt: 0,
        pausedAt: Date.now() - 1000, startedDateKey: EP.localDateKey()
      }));
      assert.equal(await EP.restoreLiveTimerIfUnowned(), false, 'P2: remote-owned paused timer must not duplicate into second tab');
      assert.equal(probedTabId, 'tab_remote_paused');
    } finally {
      EP.runtime.storage.probeRemoteActiveTimer = origProbeP2;
      lsStore.delete(liveKeyDef);
    }

    // P2b: Remote timer-started event clears a local paused timer WITHOUT wiping remote LIVE_KEY
    assert.equal(EP.dispatchTimer('START'), true);
    assert.equal(EP.pauseTimer(), true);
    lsStore.set(liveKeyDef, remoteRunningSnap);
    assert.equal(EP.dispatchTimer('RESET', { keepLiveTimer: true }), true);
    assert.equal(EP.runtime.timer.isIdle(), true);
    assert.equal(lsStore.get(liveKeyDef), remoteRunningSnap, 'P2: RESET({ keepLiveTimer: true }) must preserve remote LIVE_KEY');
    lsStore.delete(liveKeyDef);

    // K6 + P4: Cross-profile 'storage' sync on shell-only prefs skips view render; view-affecting prefs re-render
    EP.wireEvents();
    EP.setWorkspaceView('focus');
    let focusRendersP4 = 0;
    const origFocusRenderP4 = EP.WORKSPACE_VIEWS.focus.render;
    EP.WORKSPACE_VIEWS.focus.render = () => { focusRendersP4 += 1; origFocusRenderP4(); };
    try {
      assert.equal(EP.runtime.store.getState().device.theme, 'light');
      const curDev = EP.extractDevicePrefs(EP.runtime.store.getState());
      lsStore.set(EP.storageScope.devicePrefsKey, JSON.stringify({ ...curDev, theme: 'dark', grayscale: true, textScale: 110, chime: false }));
      ctx.dispatchEvent({ type: 'storage', key: EP.storageScope.devicePrefsKey });
      assert.equal(EP.runtime.store.getState().device.theme, 'dark', 'K6: storage event on devicePrefsKey must sync theme across profiles');
      assert.equal(EP.runtime.store.getState().device.grayscale, true);
      assert.equal(focusRendersP4, 0, 'P4: shell-only device pref sync must not re-render active workspace view');

      lsStore.set(EP.storageScope.devicePrefsKey, JSON.stringify({ ...curDev, theme: 'dark', grayscale: true, railState: 'open' }));
      ctx.dispatchEvent({ type: 'storage', key: EP.storageScope.devicePrefsKey });
      assert.equal(focusRendersP4, 1, 'P4: railState device pref sync must refresh active workspace view');

      // P5: applyBackupJsonText() renders active workspace view once (no replaceAll + renderAll double-render)
      const origConfirmP5 = ctx.confirm;
      ctx.confirm = () => true;
      focusRendersP4 = 0;
      try {
        const bkpPayload = JSON.stringify(EP.buildBackupPayload(EP.createDefaultState()));
        assert.equal(await EP.applyBackupJsonText(bkpPayload), true);
        assert.equal(focusRendersP4, 1, 'P5: applyBackupJsonText must render active Focus view exactly once');
      } finally {
        ctx.confirm = origConfirmP5;
      }
    } finally {
      EP.WORKSPACE_VIEWS.focus.render = origFocusRenderP4;
    }

    // Clean up
    EP.runtime.timer.reset({ resetPhase: true });
    assert.equal(await EP.profileContainer.deleteProfileSafe('k1_work'), true);
  });
}
