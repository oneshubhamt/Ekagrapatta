/**
 * Ekagra Patta — Behavioral Suite: Schema v2, Storage Engine, Backups, CSV & Notes Caps
 */
export function registerSuite({ test, assert, deepEq, EP, ctx, lsStore, getMockEl }) {
  test("1. Version lock: APP_VERSION='a47', SCHEMA_VERSION=3", () => {
    assert.equal(EP.APP_VERSION, 'a47');
    assert.equal(EP.SCHEMA_VERSION, 3);
  });

  test('2. sanitizeRhythmProfile & resolveDayRhythm weekday mode resolution', () => {
    const wk = EP.sanitizeRhythmWeek({ '0': 'rest', '6': 'sprint', '1': 'invalid', '9': 'light' });
    assert.equal(wk['0'], 'rest');
    assert.equal(wk['6'], 'sprint');
    assert.equal(wk['1'], 'standard');
    const profMin = EP.sanitizeRhythmProfile({ modeCalc: 'relative', modes: { rest: 0, light: 65, standard: 122, sprint: 185 }, offsets: { light: -58, sprint: 62 } }, 'minutes');
    assert.equal(profMin.modes.standard, 120);
    assert.equal(profMin.offsets.light, -60);
    assert.equal(profMin.offsets.sprint, 60);
    const s = EP.sanitizeState({
      floorUnit: 'blocks',
      defaultRhythm: { modeCalc: 'explicit', modes: { rest: 0, light: 2, standard: 4, sprint: 6 }, week: { '0': 'rest', '6': 'sprint' } }
    });
    // 2026-12-19 is Saturday (6 -> sprint=6), 2026-12-20 is Sunday (0 -> rest=0), 2026-12-21 is Monday (1 -> standard=4)
    assert.equal(EP.resolveDayRhythm(s, '2026-12-19').floor, 6);
    assert.equal(EP.resolveDayRhythm(s, '2026-12-20').floor, 0);
    assert.equal(EP.resolveDayRhythm(s, '2026-12-20').isZeroRest, true);
    assert.equal(EP.resolveDayRhythm(s, '2026-12-21').floor, 4);
    assert.equal(EP.extractMeta(s).defaultRhythm.week['6'], 'sprint');
  });

  test('6. formatCsvCell neutralizes spreadsheet formula injection', () => {
    assert.equal(EP.formatCsvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
    assert.equal(EP.formatCsvCell('+cmd'), `"'+cmd"`);
    assert.equal(EP.formatCsvCell('-10'), `"'-10"`);
    assert.equal(EP.formatCsvCell('@alert'), `"'@alert"`);
    assert.equal(EP.formatCsvCell('say "hi"'), '"say ""hi"""');
  });

  test('7. cycleDefaultWeekdayMode & resetDefaultWeekRhythm update weekly rhythm cleanly', () => {
    const todayKey = EP.localDateKey();
    const todayDow = String(new Date().getDay());
    const s = EP.createDefaultState();
    EP.setState(s);
    EP.setActiveDateKey(todayKey);
    assert.equal(EP.cycleDefaultWeekdayMode(todayDow), true); // standard -> light
    assert.equal(EP.getState().defaultRhythm.week[todayDow], 'light');
    assert.equal(EP.resolveDayRhythm(EP.getState(), todayKey).floor, 2);
    assert.equal(EP.cycleDefaultWeekdayMode(todayDow), true); // light -> rest
    assert.equal(EP.resolveDayRhythm(EP.getState(), todayKey).isZeroRest, true);
    assert.equal(EP.resetDefaultWeekRhythm(), true);
    assert.equal(EP.getState().defaultRhythm.week[todayDow], 'standard');
    assert.equal(EP.resolveDayRhythm(EP.getState(), todayKey).floor, 4);
  });

  test('8. Minimal v3 state hydrates losslessly & adjustFloor pins Today only without mutating global defaults', () => {
    const minimalPayload = {
      version: 3, seq: 12, updatedAt: 1734500000000,
      primaryGoalId: 'goal_primary', activeGoalContextId: 'goal_primary', activeDomainId: 'dom_pri_core',
      floorUnit: 'blocks', focusMin: 30, restMin: 5, autoRest: true,
      posture: 'seated', intentText: 'Set 2', theme: 'dark', grayscale: false, chime: true, lastRestIdx: 2,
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
    assert.equal(s.version, 3);
    assert.equal(s.floorUnit, 'blocks');
    assert.equal(s.defaultRhythm.modes.standard, 4);
    assert.equal(s.days['2026-12-18'].review, '');
    assert.equal(s.days['2026-12-18'].blocks[0].source, 'timer');
    assert.equal(s.days['2026-12-18'].blocks[0].rating, null);
    assert.equal(s.notes.scratch.body, 'Formula check');

    const todayKey = EP.localDateKey();
    EP.setState(s);
    EP.setActiveDateKey(todayKey);
    assert.equal(EP.adjustFloor(1), true);
    assert.equal(EP.getState().defaultRhythm.modes.standard, 4);
    assert.equal(EP.getState().days[todayKey].floorPinned, true);
    assert.equal(EP.resolveDayRhythm(EP.getState(), todayKey).floor, 5);
    assert.equal(EP.resetTodayFloorPin(), true);
    assert.equal(EP.getState().days[todayKey], undefined);
    assert.equal(EP.resolveDayRhythm(EP.getState(), todayKey).isPinned, false);
    assert.equal(EP.resolveDayRhythm(EP.getState(), todayKey).floor, 4);
  });

  test('10. Validators: parseIsoDate, clampInt, sanitizeFloorUnit/ModeCalc/FloorLocked booleans', () => {
    assert.equal(EP.parseIsoDate('2027-02-31'), null);
    assert.equal(EP.parseIsoDate('2027-13-01'), null);
    assert.equal(EP.parseIsoDate('2026-12-19').getFullYear(), 2026);
    assert.equal(EP.parseIsoDate('0050-01-01').getFullYear(), 50);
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

    const rawNotes = { bad_key: { key: 'bad_key', body: 'skip' } };
    for (let i = 0; i < 125; i += 1) {
      rawNotes[`domain:d${i}`] = { key: `domain:d${i}`, body: `note ${i}`, updatedAt: i + 1 };
    }
    assert.equal(Object.keys(EP.sanitizeNotes(rawNotes)).length, 125);
  });

  test('14. Strict Schema v3 JSON backup envelope round-trips losslessly (goals, seasons, days, calendar, notes)', () => {
    const v3Backup = {
      app: 'ekagrapatta',
      schemaVersion: 3,
      exportedAt: 1734600000000,
      meta: {
        version: 3, seq: 42, updatedAt: 1734600000000,
        primaryGoalId: 'goal_deep', activeTrackIds: ['track_read'], activeGoalContextId: 'goal_deep',
        activeDomainId: 'dom_deep_sys', floorUnit: 'blocks',
        defaultRhythm: { modeCalc: 'explicit', modes: { rest: 0, light: 2, standard: 5, sprint: 7 }, offsets: { light: -2, sprint: 2 }, week: { '0': 'rest', '6': 'sprint' } },
        seasons: [{ id: 'sea_q1', name: 'Q1 Sprint', startDate: '2027-01-01', endDate: '2027-03-31', unit: 'blocks', modeCalc: 'explicit', modes: { rest: 1, light: 3, standard: 6, sprint: 8 }, offsets: { light: -2, sprint: 2 }, week: null, note: 'Peak prep' }],
        focusMin: 25, restMin: 5, autoRest: true, posture: 'standing',
        intentText: 'Architecture draft', theme: 'dark', grayscale: true, textScale: 110, chime: false, lastRestIdx: 3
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
          review: 'Steady morning rhythm.',
          friction: { bed_out: true, phone_away: true },
          blocks: [{
            id: 'blk_v3_1', kind: 'focus', state: 'inscribed',
            goalId: 'goal_deep', domainId: 'dom_deep_sys', intent: 'Architecture draft',
            plannedMin: 25, startAt: 1734598500000, endAt: 1734600000000,
            actualMin: 25, overtimeMin: 0, posture: 'standing', source: 'manual', rating: 5,
            ref: { kind: 'plan', id: 'unit_01' }
          }]
        }
      },
      calendar: {
        evt_1: {
          id: 'evt_1', title: 'Review Milestone', kind: 'milestone', allDay: true,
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
    assert.equal(EP.hasEkagraBackupSignature(v3Backup), true);
    const imported = EP.sanitizeState({ ...v3Backup.meta, goals: v3Backup.goals, days: v3Backup.days, calendar: v3Backup.calendar, notes: v3Backup.notes });
    assert.equal(imported.version, 3);
    assert.equal(imported.primaryGoalId, 'goal_deep');
    deepEq(imported.activeTrackIds, ['track_read']);
    assert.equal(imported.activeDomainId, 'dom_deep_sys');
    assert.equal(imported.seasons.length, 1);
    assert.equal(imported.goals[1].cycles.length, 1);
    assert.equal(imported.days['2026-12-19'].dayMode, 'sprint');
    assert.equal(EP.resolveDayRhythm(imported, '2026-12-19').floor, 7);
    assert.equal(imported.days['2026-12-19'].blocks[0].rating, 5);
    assert.equal(imported.days['2026-12-19'].blocks[0].source, 'manual');
    deepEq(imported.days['2026-12-19'].blocks[0].ref, { kind: 'plan', id: 'unit_01' });
    assert.equal(imported.calendar.evt_1.title, 'Review Milestone');
    assert.equal(imported.notes['goal:goal_deep'].body, 'Goal strategy sheet');
  });

  test('17. Pre-paint grayscale theme hint & Web Locks cross-tab storage guard', async () => {
    // Grayscale hint encoded in existing THEME_HINT_KEY
    EP.applyThemeSurface('dark', true);
    assert.equal(lsStore.get('ekagrapatta.v3.theme'), 'dark:gray');
    assert.equal(ctx.document.documentElement.classList.contains('grayscale-mode'), true);
    EP.applyThemeSurface('light', false);
    assert.equal(lsStore.get('ekagrapatta.v3.theme'), 'light');
    assert.equal(ctx.document.documentElement.classList.contains('grayscale-mode'), false);

    // Web Locks wraps hydrate() with a single non-reentrant exclusive lock and falls back cleanly on pre-lock rejection
    const lockCalls = [];
    ctx.navigator.locks = {
      request: async (name, cb) => {
        lockCalls.push(name);
        return cb();
      }
    };
    await EP.storage.hydrate();
    assert.equal(lockCalls.length, 1);
    assert.equal(lockCalls[0], EP.STORAGE_LOCK_NAME);
    assert.equal(EP.storage.getMode(), 'fallback');

    // Pre-lock SecurityError falls back without crashing
    let preLockRejected = false;
    ctx.navigator.locks = {
      request: async () => {
        preLockRejected = true;
        throw new Error('SecurityError');
      }
    };
    await EP.storage.hydrate();
    assert.equal(preLockRejected, true);
    assert.equal(EP.storage.getMode(), 'fallback');
    delete ctx.navigator.locks;
  });

  test('20. BroadcastChannel multi-tab commit & concurrent-timer protection preserve LIVE_KEY', () => {
    const channels = [];
    ctx.BroadcastChannel = function MockBroadcastChannel(name) {
      this.name = name;
      this.onmessage = null;
      this.posted = [];
      this.postMessage = (m) => { this.posted.push(m); };
      channels.push(this);
    };
    let remoteEvents = 0;
    let remoteTimerEvents = [];
    EP.storage.setRemoteSyncListener(() => { remoteEvents += 1; });
    EP.storage.setRemoteTimerListener((msg) => {
      remoteTimerEvents.push(msg);
      if (EP.isTimerRunning()) EP.pauseTimer({ keepLiveTimer: true, statusMsg: 'Paused by remote tab.' });
    });
    assert.equal(channels.length, 1);
    ctx.__testBroadcastChannel = channels[0];
    assert.equal(channels[0].name, EP.SYNC_CHANNEL_NAME);

    // Remote tab commit triggers listener; self-echo and unknown messages ignored
    channels[0].onmessage({ data: { type: 'committed', tabId: 'tab_other', kind: 'state', seq: 99 } });
    channels[0].onmessage({ data: { type: 'committed', tabId: EP.storage.getTabId(), kind: 'state', seq: 100 } });
    channels[0].onmessage({ data: { type: 'other', tabId: 'tab_other' } });
    assert.equal(remoteEvents, 1);

    // Starting timer broadcasts timer-started + writes tabId into LIVE_KEY; remote start pauses cleanly without wiping LIVE_KEY
    EP.resetTimer({ resetPhase: true });
    EP.dispatchTimer('START');
    assert.equal(EP.isTimerRunning(), true);
    assert.equal(channels[0].posted.some((m) => m.type === 'timer-started' && m.phase === 'focus'), true);
    assert.equal(EP.readLiveTimer().tabId, EP.storage.getTabId());
    channels[0].onmessage({ data: { type: 'timer-started', tabId: 'tab_other', phase: 'focus' } });
    assert.equal(remoteTimerEvents.length, 1);
    assert.equal(EP.isTimerRunning(), false);
    assert.notEqual(EP.readLiveTimer(), null);
    EP.resetTimer({ resetPhase: true });
    delete ctx.BroadcastChannel;
  });

  test('21. Quiet lastBackupAt backup-freshness persistence, formatting & readonly guard', () => {
    const def = EP.createDefaultState();
    assert.equal(def.lastBackupAt, 0);
    assert.equal(EP.formatBackupFreshness(0, '2026-12-20'), 'Last JSON backup: Not yet backed up');

    const todayTs = new Date(2026, 11, 20, 9, 30, 0).getTime();
    const yestTs = new Date(2026, 11, 19, 9, 30, 0).getTime();
    const oldTs = new Date(2026, 11, 8, 9, 30, 0).getTime();
    assert.equal(EP.formatBackupFreshness(todayTs, '2026-12-20'), 'Last JSON backup: Today');
    assert.equal(EP.formatBackupFreshness(yestTs, '2026-12-20'), 'Last JSON backup: Yesterday');
    assert.ok(EP.formatBackupFreshness(oldTs, '2026-12-20').startsWith('Last JSON backup: 12 days ago ('));

    const clean = EP.sanitizeState({ lastBackupAt: todayTs });
    assert.equal(clean.lastBackupAt, todayTs);
    assert.equal(EP.extractMeta(clean).lastBackupAt, todayTs);

    EP.setState(EP.createDefaultState());
    assert.equal(EP.recordBackupTimestamp(todayTs), true);
    assert.equal(EP.getState().lastBackupAt, todayTs);
    const origGetMode = EP.storage.getMode;
    EP.storage.getMode = () => 'readonly';
    try {
      assert.equal(EP.recordBackupTimestamp(oldTs), false);
      assert.equal(EP.getState().lastBackupAt, todayTs);
    } finally {
      EP.storage.getMode = origGetMode;
    }
  });

  test('24. Minimal top Notes status (checkmark, hidden empty, near-cap badge) & 100k/250KB caps', () => {
    assert.equal(EP.NOTE_MAX_CHARS, 100000);
    assert.equal(EP.NOTE_WAL_MAX_BYTES, 250000);

    // 1) Sanitizer preserves notes up to 100,000 chars and trims beyond cap
    const big60k = 'a'.repeat(60000);
    const over110k = 'b'.repeat(110000);
    const cleanNotes = EP.sanitizeNotes({
      scratch: { key: 'scratch', body: big60k, updatedAt: Date.now() },
      'domain:dom_cap': { key: 'domain:dom_cap', body: over110k, updatedAt: Date.now() }
    });
    assert.equal(cleanNotes.scratch.body.length, 60000);
    assert.equal(cleanNotes['domain:dom_cap'].body.length, 100000);

    // 2) Empty note hides status completely; saved note shows minimal checkmark with no char count
    EP.setState(EP.createDefaultState());
    getMockEl('notes-drawer').hidden = false;
    try {
      EP.renderNotesDrawer(true);
      assert.equal(getMockEl('notes-textarea').maxLength, 100000);
      assert.equal(getMockEl('notes-meta-status').hidden, true);
      assert.equal(getMockEl('notes-meta-status').textContent, '');

      EP.getState().notes.scratch = { key: 'scratch', body: 'Quick focus thought', updatedAt: Date.now() };
      EP.renderNotesDrawer(true);
      assert.equal(getMockEl('notes-meta-status').hidden, false);
      assert.equal(getMockEl('notes-meta-status').textContent, '✓');
      assert.equal(getMockEl('notes-meta-status').classList.contains('is-saved'), true);
      assert.ok(getMockEl('notes-meta-status').title.startsWith('Saved'));

      // 3) Approaching >= 90% cap reveals compact % warning badge
      EP.getState().notes.scratch = { key: 'scratch', body: 'x'.repeat(92000), updatedAt: Date.now() };
      EP.renderNotesDrawer(true);
      assert.equal(getMockEl('notes-meta-status').hidden, false);
      assert.equal(getMockEl('notes-meta-status').textContent, '92%');
      assert.equal(getMockEl('notes-meta-status').classList.contains('is-warn'), true);
    } finally {
      getMockEl('notes-drawer').hidden = true;
    }
  });

  test('43a. Schema v2 Day Modes, unified blocks[] + ref, Energy Tide, North Star + <=2 Tracks & activeBlockId', () => {
    // 1) Pure Day Mode floor math & Energy Tide memoization
    const s = EP.createDefaultState();
    s.days['2026-12-19'] = EP.sanitizeDay({ dayMode: 'sprint', blocks: [] });
    assert.equal(EP.resolveDayRhythm(s, '2026-12-19').floor, 6);
    s.days['2026-12-19'].dayMode = 'light';
    assert.equal(EP.resolveDayRhythm(s, '2026-12-19').floor, 2);
    s.days['2026-12-19'].dayMode = 'rest';
    assert.equal(EP.resolveDayRhythm(s, '2026-12-19').floor, 0);
    s.days['2026-12-19'].floorLocked = { value: 5, unit: 'blocks' };
    assert.equal(EP.resolveDayRhythm(s, '2026-12-19').floor, 5);

    // 2) Unified blocks[] lifecycle (bead -> inscribed) + nullable ref seam + computeEnergyTide
    const g0 = s.goals[0];
    const d0 = g0.domains[0];
    const morningTs = new Date('2026-12-21T09:30:00').getTime();
    s.days['2026-12-21'] = EP.sanitizeDay({
      blocks: [
        { id: 'blk_bead_1', kind: 'focus', state: 'bead', goalId: g0.id, domainId: d0.id, bucket: 'morning', plannedMin: 30, intent: 'Plan chapter', ref: { kind: 'revision', id: 'rev_42' } },
        { id: 'blk_done_1', kind: 'focus', state: 'inscribed', goalId: g0.id, domainId: d0.id, plannedMin: 25, startAt: morningTs - 1500000, endAt: morningTs, actualMin: 25, source: 'timer', rating: 5 }
      ]
    });
    const sum = EP.getDaySummary(s.days['2026-12-21']);
    assert.equal(sum.blocks, 1);
    assert.equal(sum.plannedCount, 1);
    assert.equal(sum.plannedMinutes, 30);
    deepEq(s.days['2026-12-21'].blocks[0].ref, { kind: 'revision', id: 'rev_42' });
    const tide1 = EP.computeEnergyTide(s, '2026-12-21');
    const tide2 = EP.computeEnergyTide(s, '2026-12-21');
    assert.equal(tide1, tide2);
    assert.equal(tide1.peakHour, 9);

    // 3) 1 North Star + <= 2 Companion Tracks invariant
    const gNorm = EP.sanitizeGoals([
      { id: 'g_a', kind: 'goal', name: 'Goal A', status: 'active', domains: [{ id: 'da', name: 'Core' }] },
      { id: 'g_b', kind: 'goal', name: 'Goal B', status: 'active', domains: [{ id: 'db', name: 'Core' }] },
      { id: 't_1', kind: 'track', name: 'Track 1', status: 'active', domains: [{ id: 'dt1', name: 'Core' }] },
      { id: 't_2', kind: 'track', name: 'Track 2', status: 'active', domains: [{ id: 'dt2', name: 'Core' }] },
      { id: 't_3', kind: 'track', name: 'Track 3', status: 'active', domains: [{ id: 'dt3', name: 'Core' }] }
    ], 'g_a', ['t_1', 't_2']);
    assert.equal(gNorm.primaryGoalId, 'g_a');
    deepEq(gNorm.activeTrackIds, ['t_1', 't_2']);
    assert.equal(gNorm.goals.find((x) => x.id === 'g_b').status, 'paused');
    assert.equal(gNorm.goals.find((x) => x.id === 't_3').status, 'paused');

    // 4) Inscribing an activeBlockId bead in place + LIVE_KEY activeBlockId reload survival
    EP.setState(s);
    EP.setActiveDateKey('2026-12-21');
    EP.timer.activeBlockId = 'blk_bead_1';
    EP.logFocusBlock('2026-12-21', 30, false, { blockId: 'blk_bead_1', ts: morningTs + 3600000, plannedMinutes: 30, rating: 4 });
    const updatedBlk = EP.getState().days['2026-12-21'].blocks.find((b) => b.id === 'blk_bead_1');
    assert.equal(updatedBlk.state, 'inscribed');
    assert.equal(updatedBlk.actualMin, 30);
    deepEq(updatedBlk.ref, { kind: 'revision', id: 'rev_42' });

    const now = Date.now();
    EP.resetTimer({ resetPhase: true });
    lsStore.set('ekagrapatta.v3.live', JSON.stringify({
      v: 3, phase: 'focus', mode: 'standard', status: 'running',
      targetSec: 1500, accumulatedMs: 60000, segmentStartedAt: now - 60000,
      endsAt: now + 1380000, activeBlockId: 'blk_live_9', startedDateKey: '2026-12-21'
    }));
    assert.equal(EP.restoreLiveTimer(), true);
    assert.equal(EP.timer.activeBlockId, 'blk_live_9');
    EP.resetTimer({ resetPhase: true });

    // 5) setSelectedGoalKind active-goal invariant, startAt clamping, day.updatedAt auto-stamp & rest-day floor readout
    const stKind = EP.createDefaultState();
    stKind.goals[1].status = 'active';
    stKind.activeTrackIds = [stKind.goals[1].id];
    EP.setState(stKind);
    EP.gm.selectedGoalId = stKind.goals[1].id;
    assert.equal(EP.setSelectedGoalKind('goal'), true);
    assert.equal(EP.getState().goals.filter((g) => g.kind === 'goal' && g.status === 'active').length, 1);

    const clampedBlk = EP.sanitizeBlock({ id: 'blk_inv', kind: 'focus', state: 'inscribed', startAt: 2000000, endAt: 1000000, actualMin: 15, plannedMin: 15 });
    assert.equal(clampedBlk.startAt, 1000000);

    const stStamp = EP.createDefaultState();
    stStamp.days['2026-12-21'] = EP.sanitizeDay({ dayMode: 'rest', blocks: [] });
    EP.setState(stStamp);
    EP.setActiveDateKey('2026-12-21');
    EP.storage.mutate(() => { EP.getState().days['2026-12-21'].review = 'Rest day'; }, { meta: false, dayKey: '2026-12-21', immediate: true });
    assert.ok(EP.getState().days['2026-12-21'].updatedAt > 0);
    EP.renderFloorAndStats();
    assert.equal(getMockEl('floor-status').classList.contains('txt-sage'), false);

    EP.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('43b. IDB v2 5-store delta-patch, 2-stage deferred notes hydration, WAL bypass, remote sync & crash recovery', async () => {
    const s = EP.createDefaultState();
    const now = Date.now();
    const g0 = s.goals[0];
    const d0 = g0.domains[0];
    const morningTs = new Date('2026-12-21T09:30:00').getTime();
    s.days['2026-12-21'] = EP.sanitizeDay({
      blocks: [
        { id: 'blk_done_1', kind: 'focus', state: 'inscribed', goalId: g0.id, domainId: d0.id, plannedMin: 25, startAt: morningTs - 1500000, endAt: morningTs, actualMin: 25, source: 'timer', rating: 5 }
      ]
    });
    EP.setState(s);
    EP.setActiveDateKey('2026-12-21');

    const idbStores = {
      meta: new Map([['settings', EP.extractMeta(s)]]),
      goals: new Map(s.goals.map((g) => [g.id, g])),
      days: new Map([['2026-12-21', EP.extractDay('2026-12-21', s.days['2026-12-21'])]]),
      calendar: new Map(),
      notes: new Map([['scratch', { key: 'scratch', body: 'Deferred note payload', updatedAt: now }]])
    };
    let goalClears = 0;
    let notesReads = 0;
    const fakeV2Db = {
      objectStoreNames: { contains: () => true },
      transaction() {
        const tx = {
          objectStore(storeName) {
            const map = idbStores[storeName];
            const keyField = storeName === 'days' ? 'date' : (storeName === 'meta' || storeName === 'notes' ? 'key' : 'id');
            return {
              get: (k) => ({ result: map.get(k) }),
              getAll: () => { if (storeName === 'notes') notesReads += 1; return { result: Array.from(map.values()) }; },
              put: (rec) => { map.set(rec[keyField], rec); },
              delete: (k) => { map.delete(k); },
              clear: () => { if (storeName === 'goals') goalClears += 1; map.clear(); }
            };
          }
        };
        queueMicrotask(() => tx.oncomplete?.());
        return tx;
      },
      close() {}
    };
    const makeOpenReq = () => { const r = { result: fakeV2Db }; queueMicrotask(() => r.onsuccess?.()); return r; };
    lsStore.delete('ekagrapatta.v3.journal');
    lsStore.delete('ekagrapatta.v3.notes.wal');
    ctx.indexedDB = { open: makeOpenReq };
    try {
      await EP.storage.hydrate();
      assert.equal(EP.storage.getMode(), 'idb');
      assert.equal(notesReads, 0);
      assert.equal(EP.storage.isNotesHydrated(), false);
      await EP.storage.ensureNotesHydrated();
      assert.equal(notesReads, 1);
      assert.equal(EP.getState().notes.scratch.body, 'Deferred note payload');

      EP.storage.mutate(() => { EP.getState().goals[0].name = 'Delta Renamed'; }, { meta: false, goalId: EP.getState().goals[0].id, immediate: true });
      await new Promise((r) => setImmediate(r));
      assert.equal(goalClears, 0);
      assert.equal(idbStores.goals.get(EP.getState().goals[0].id).name, 'Delta Renamed');

      lsStore.delete('ekagrapatta.v3.journal');
      EP.storage.mutate(null, { replaceAll: true, immediate: true });
      assert.equal(lsStore.has('ekagrapatta.v3.journal'), false);
      await new Promise((r) => setImmediate(r));

      // Non-contiguous BroadcastChannel hint falls back to full readIdbCore instead of dropping intermediate commits
      const remoteDay = EP.extractDay('2026-12-22', EP.sanitizeDay({ review: 'Missed commit day', blocks: [] }));
      idbStores.days.set('2026-12-22', remoteDay);
      const metaNow = idbStores.meta.get('settings');
      idbStores.meta.set('settings', { ...metaNow, seq: EP.getState().seq + 2, updatedAt: Date.now() + 100 });
      assert.equal(await EP.storage.syncFromRemote({
        kind: 'state', prevSeq: EP.getState().seq + 1, seq: EP.getState().seq + 2,
        changed: { replaceAll: false, meta: true, goals: [], deletedGoals: [], days: [], deletedDays: [], calendar: [], deletedCalendar: [] }
      }), true);
      assert.equal(EP.getState().days['2026-12-22'].review, 'Missed commit day');

      // Fresh IDB boot (!hasStore) preserves NOTE_WAL_KEY until Stage 2, and pre-Stage-2 deleteNotes removes orphaned notes
      idbStores.meta.clear();
      idbStores.goals.clear();
      idbStores.days.clear();
      idbStores.calendar.clear();
      idbStores.notes.clear();
      idbStores.notes.set('domain:orphan_d', { key: 'domain:orphan_d', domainId: 'orphan_d', body: 'Stale note', updatedAt: now - 1000 });
      lsStore.set('ekagrapatta.v3.notes.wal', JSON.stringify({
        v: 3, ts: now + 5000, fallback: true, replaceAll: false,
        entries: { scratch: { key: 'scratch', body: 'Survived fresh IDB boot', updatedAt: now + 5000 } }
      }));
      await EP.storage.hydrate();
      assert.equal(EP.storage.isNotesHydrated(), false);
      assert.ok(lsStore.has('ekagrapatta.v3.notes.wal')); // NOT wiped by Stage 1 fresh-DB commit
      EP.storage.deleteNotes(['domain:orphan_d']); // Before Stage 2 hydration!
      EP.storage.saveNote('goal:goal_primary', 'Pre-Stage-2 goal note', {}, true);
      await EP.storage.ensureNotesHydrated();
      assert.equal(EP.getState().notes.scratch.body, 'Survived fresh IDB boot');
      assert.equal(EP.getState().notes['goal:goal_primary'].body, 'Pre-Stage-2 goal note');
      assert.equal(EP.getState().notes['domain:orphan_d'], undefined);
      assert.equal(idbStores.notes.has('domain:orphan_d'), false);

      // Crash-recovery journal with deleted goal queues deletedGoals so goal does not resurrect
      const keepGoals = EP.getState().goals.slice(0, 1);
      const removedGoalId = EP.getState().goals[1].id;
      lsStore.set('ekagrapatta.v3.journal', JSON.stringify({
        v: 3, seq: EP.getState().seq + 10, ts: Date.now() + 10000, fallback: false,
        meta: EP.extractMeta({ ...EP.getState(), seq: EP.getState().seq + 10 }),
        goals: keepGoals, deletedGoals: [removedGoalId]
      }));
      await EP.storage.hydrate();
      assert.equal(idbStores.goals.has(removedGoalId), false);
    } finally {
      fakeV2Db.onversionchange?.();
      delete ctx.indexedDB;
      await EP.storage.hydrate();
    }

    EP.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('49a. Milestone v1.5 Floor Units (Blocks/Minutes), Explicit vs Relative Day Modes, Weekly Rhythm & Settings UI', () => {
    const todayKey = EP.localDateKey();
    EP.setState(EP.createDefaultState());
    EP.setActiveDateKey(todayKey);
    assert.equal(EP.FLOOR_UNITS.length, 2);
    assert.equal(EP.MODE_CALC_TYPES.length, 2);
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
      assert.equal(EP.getState().defaultRhythm.modeCalc, 'relative');
      assert.equal(EP.getState().defaultRhythm.offsets.light, -2);
      assert.equal(EP.getState().defaultRhythm.offsets.sprint, 2);
      assert.equal(EP.stepDefaultFloorMode('standard', 2), true); // 4 -> 6
      assert.equal(EP.computeScheduledModeFloor(EP.getState().defaultRhythm, 'blocks', 'light'), 4);
      assert.equal(EP.computeScheduledModeFloor(EP.getState().defaultRhythm, 'blocks', 'sprint'), 8);
      assert.equal(EP.stepDefaultFloorMode('rest', 1), true); // Maintenance Rest = 1 block
      assert.equal(EP.computeScheduledModeFloor(EP.getState().defaultRhythm, 'blocks', 'rest'), 1);

      // Relative Light offset clamps at -standard (no dead-zone clicks below resolved 0)
      assert.equal(EP.stepDefaultFloorMode('light', -4), true); // -2 -> -6 (resolved 0)
      assert.equal(EP.getState().defaultRhythm.offsets.light, -6);
      assert.equal(EP.stepDefaultFloorMode('light', -1), false); // clamped at -standard
      assert.equal(EP.stepDefaultFloorMode('light', 4), true); // restore to -2

      // Switching back to Explicit materializes computed Light=4, Sprint=8
      assert.equal(EP.setFloorModeCalc('explicit'), true);
      assert.equal(EP.getState().defaultRhythm.modes.light, 4);
      assert.equal(EP.getState().defaultRhythm.modes.sprint, 8);

      // Switching floorUnit to Minutes converts profile cleanly & renders continuous SVG progress bar on Focus
      assert.equal(EP.setFloorUnit('minutes'), true);
      assert.equal(EP.getState().floorUnit, 'minutes');
      assert.ok(EP.getState().defaultRhythm.modes.standard >= 15);
      assert.equal(getMockEl('settings-floor-unit-pill').textContent, 'Minutes · Explicit');
      EP.renderFloorAndStats();
      assert.ok(getMockEl('floor-label').textContent.includes('Floor'));
      // Stepping Today in minutes mode steps by +-15m and pins Today only
      const curMinFloor = EP.resolveDayRhythm(EP.getState(), todayKey).floor;
      assert.equal(EP.adjustFloor(1), true);
      assert.equal(EP.resolveDayRhythm(EP.getState(), todayKey).floor, curMinFloor + 15);
      assert.equal(EP.getState().days[todayKey].floorPinned, true);
      assert.equal(EP.resetTodayFloorPin(), true);
      assert.equal(EP.getState().days[todayKey], undefined);

      // Zero-floor Light day renders calm label cleanly & adjustFloor(-1) stays a strict no-op (never steps 0 -> 1)
      assert.equal(EP.setFloorUnit('blocks'), true);
      EP.getState().defaultRhythm.modes.light = 0;
      assert.equal(EP.setDateDayMode(todayKey, 'light'), true);
      EP.renderFloorAndStats();
      assert.ok(getMockEl('floor-label').textContent.includes('0 Floor'));
      assert.equal(getMockEl('btn-floor-inc').disabled, false);
      assert.equal(EP.adjustFloor(-1), false);
      assert.equal(EP.resolveDayRhythm(EP.getState(), todayKey).floor, 0);
      assert.equal(EP.setDateDayMode(todayKey, 'reset'), true);
      assert.equal(EP.getState().days[todayKey], undefined);

      // Clicking scheduled mode ('standard') on an un-overridden day is a clean no-op (no phantom day row)
      assert.equal(EP.setDateDayMode(todayKey, 'standard'), false);
      assert.equal(EP.getState().days[todayKey], undefined);

      // Blocks > 10 enables compact .is-dense density class on #floor-blocks
      EP.getState().defaultRhythm.modes.standard = 14;
      EP.renderFloorAndStats();
      assert.equal(getMockEl('floor-blocks').classList.contains('is-dense'), true);
      EP.getState().defaultRhythm.modes.standard = 4;
      EP.renderFloorAndStats();
      assert.equal(getMockEl('floor-blocks').classList.contains('is-dense'), false);

      // Read-only guard blocks all 5 Season draft mutators
      assert.equal(EP.openRhythmSeasonForm(null), true);
      const origMode = EP.storage.getMode;
      EP.storage.getMode = () => 'readonly';
      try {
        assert.equal(EP.setSeasonDraftUnit('minutes'), false);
        assert.equal(EP.setSeasonDraftModeCalc('relative'), false);
        assert.equal(EP.stepSeasonDraftMode('standard', 1), false);
        assert.equal(EP.setSeasonDraftCustomWeek(true), false);
        assert.equal(EP.cycleSeasonDraftWeekday('0'), false);
      } finally {
        EP.storage.getMode = origMode;
        EP.closeRhythmSeasonForm();
      }
    } finally {
      EP.closeModal('settings-modal');
    }

    EP.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('49b. Milestone v1.5 Workspace Rhythm Seasons, non-overlap guard, floorLocked history safety & mixed-unit Insights', () => {
    const s = EP.createDefaultState();
    const todayKey = '2027-04-10';
    EP.setState(s);
    EP.setActiveDateKey(todayKey);

    // 1) Log a block on past date under default (4 blocks) -> auto-locks floorLocked = { value: 4, unit: 'blocks' }
    const pastKey = '2027-03-15';
    const pastTs = EP.parseIsoDate(pastKey).getTime() + 10 * 3600000;
    EP.logFocusBlock(pastKey, 25, false, { ts: pastTs, isManual: true });
    deepEq(EP.getState().days[pastKey].floorLocked, { value: 4, unit: 'blocks' });

    // 2) Create a Rhythm Season covering April 2027 via Settings form (6 blocks Standard, relative, custom Sunday rest)
    EP.openSettingsModal('prefs');
    try {
      assert.equal(EP.openRhythmSeasonForm(null), true);
      getMockEl('season-name-input').value = 'Prelims Sprint';
      getMockEl('season-start-input').value = '2027-04-01';
      getMockEl('season-end-input').value = '2027-04-30';
      getMockEl('season-note-input').value = 'High-output stretch';
      assert.equal(EP.setSeasonDraftModeCalc('relative'), true);
      assert.equal(EP.stepSeasonDraftMode('standard', 2), true); // 4 -> 6
      EP.setSeasonDraftCustomWeek(true);
      assert.equal(EP.cycleSeasonDraftWeekday('0'), true); // Sun: standard -> light
      assert.equal(EP.cycleSeasonDraftWeekday('0'), true); // Sun: light -> rest
      assert.equal(EP.saveRhythmSeason(), true);
      assert.equal(EP.getState().seasons.length, 1);

      // Overlapping season is rejected cleanly
      assert.equal(EP.openRhythmSeasonForm(null), true);
      getMockEl('season-name-input').value = 'Overlap Test';
      getMockEl('season-start-input').value = '2027-04-20';
      getMockEl('season-end-input').value = '2027-05-10';
      assert.equal(EP.saveRhythmSeason(), false);
      assert.equal(EP.getState().seasons.length, 1);
      EP.closeRhythmSeasonForm();

      // Add a second non-overlapping Minutes season in May
      assert.equal(EP.openRhythmSeasonForm(null), true);
      assert.equal(EP.cloneCurrentRhythmIntoSeasonForm(), true);
      assert.equal(EP.setSeasonDraftUnit('minutes'), true);
      getMockEl('season-name-input').value = 'May Recovery';
      getMockEl('season-start-input').value = '2027-05-01';
      getMockEl('season-end-input').value = '2027-05-31';
      assert.equal(EP.saveRhythmSeason(), true);
      assert.equal(EP.getState().seasons.length, 2);
    } finally {
      EP.closeModal('settings-modal');
    }

    // 3) Verify Season date resolution: April 10 (Sat) = 6 blocks; April 11 (Sun) = Rest Day (0); May 5 = Minutes unit
    const apr10 = EP.resolveDayRhythm(EP.getState(), '2027-04-10');
    assert.equal(apr10.season.name, 'Prelims Sprint');
    assert.equal(apr10.floor, 6);
    assert.equal(apr10.unit, 'blocks');
    assert.equal(EP.findRhythmSeasonForDate(EP.getState(), '2027-04-10').id, EP.getState().seasons[0].id);
    const apr11 = EP.resolveDayRhythm(EP.getState(), '2027-04-11');
    assert.equal(apr11.mode, 'rest');
    assert.equal(apr11.isZeroRest, true);
    const may5 = EP.resolveDayRhythm(EP.getState(), '2027-05-05');
    assert.equal(may5.season.name, 'May Recovery');
    assert.equal(may5.unit, 'minutes');

    // 4) Switching global default floorUnit to Minutes and bumping standard NEVER mutates past locked day
    assert.equal(EP.setFloorUnit('minutes'), true);
    assert.equal(EP.stepDefaultFloorMode('standard', 60), true);
    const pastResolved = EP.resolveDayRhythm(EP.getState(), pastKey);
    assert.equal(pastResolved.floor, 4);
    assert.equal(pastResolved.unit, 'blocks');
    assert.equal(pastResolved.isLocked, true);

    // 5) Plan mode toggle-off + pristine empty-day cleanup + redundant-override guard
    assert.equal(EP.setDateDayMode('2027-04-10', 'standard'), false); // already inherits standard -> no-op
    assert.equal(EP.getState().days['2027-04-10'], undefined);
    assert.equal(EP.setDateDayMode('2027-04-10', 'light'), true);
    assert.equal(EP.resolveDayRhythm(EP.getState(), '2027-04-10').floor, 4);
    assert.equal(EP.setDateDayMode('2027-04-10', 'light'), true); // toggles off & prunes pristine day
    assert.equal(EP.getState().days['2027-04-10'], undefined);
    assert.equal(EP.resolveDayRhythm(EP.getState(), '2027-04-10').floor, 6);
    assert.equal(EP.setDateDayMode('2027-04-10', 'sprint'), true);
    assert.equal(EP.resolveDayRhythm(EP.getState(), '2027-04-10').floor, 8);
    assert.equal(EP.setDateDayMode('2027-04-10', 'reset'), true);
    assert.equal(EP.getState().days['2027-04-10'], undefined);
    assert.equal(EP.resolveDayRhythm(EP.getState(), '2027-04-10').floor, 6);

    // 6) Minutes-unit floor progress counts partial minutes honestly & CSV exports day_floor_unit
    const minProg = EP.getDayFloorProgress({ blocks: 1, focusMinutes: 120 }, { floor: 120, unit: 'minutes' });
    assert.equal(minProg.met, true);
    assert.equal(minProg.pct, 100);
    assert.equal(EP.isDayFloorMet({ blocks: 1, focusMinutes: 120 }, { floor: 120, unit: 'minutes' }), true);
    const { csv } = EP.buildCsvExport(EP.getState());
    assert.ok(csv.includes('day_floor_unit'));

    // Bug 1 regression: deleting the last inscribed block on an unpinned day clears stale floorLocked
    const tempKey = '2027-03-16';
    const tempTs = EP.parseIsoDate(tempKey).getTime() + 10 * 3600000;
    EP.logFocusBlock(tempKey, 25, false, { ts: tempTs, isManual: true });
    assert.ok(EP.getState().days[tempKey].floorLocked);
    const tempBlk = EP.getInscribedFocusBlocks(EP.getState().days[tempKey])[0];
    const tempRowKey = `${tempKey}:${tempBlk.id}`;
    EP.handleSessionDeleteClick(0, tempRowKey, tempKey); // arm
    EP.handleSessionDeleteClick(0, tempRowKey, tempKey); // confirm delete
    assert.equal(EP.getState().days[tempKey].floorLocked, null);

    // Bug 4 + Streak Bridging + Weekday targetDays regressions
    const restSun = '2027-04-11';
    EP.getState().days[restSun] = EP.sanitizeDay({ review: 'Restful Sunday' });
    const insRest = EP.computeInsights(EP.getState(), '30d', restSun, 30);
    assert.equal(insRest.weeklyRecap.thisWeek.restDays, 1);
    assert.equal(insRest.floorTargetDays, 1); // only pastKey (2027-03-15), NOT restSun
    const sunProfile = insRest.weekdayProfile.find((w) => w.key === '0');
    assert.equal(sunProfile.targetDays, 0);
    assert.equal(sunProfile.floorHitPct, null); // Rest Sunday never drags floorHitPct to 0%

    // Rest-Day streak bridging across unlogged & logged recurring Sunday Rest Days
    const stBr = EP.createDefaultState();
    stBr.defaultRhythm.week['0'] = 'rest'; // Sunday = Rest (0 floor)
    stBr.defaultRhythm.modes.standard = 1;
    const gBr = stBr.goals[0];
    const mkMetDay = (dk) => {
      const ts = EP.parseIsoDate(dk).getTime() + 10 * 3600000;
      return EP.sanitizeDay({
        floorLocked: { value: 1, unit: 'blocks' },
        blocks: [{ id: `blk_${dk}`, kind: 'focus', state: 'inscribed', goalId: gBr.id, domainId: gBr.domains[0].id, plannedMin: 25, startAt: ts - 1500000, endAt: ts, actualMin: 25, posture: 'seated', source: 'timer', rating: 4 }]
      });
    };
    stBr.days['2027-04-09'] = mkMetDay('2027-04-09'); // Fri (Met)
    stBr.days['2027-04-10'] = mkMetDay('2027-04-10'); // Sat (Met)
    // 2027-04-11 is Sun (unlogged recurring Rest Day -> must bridge!)
    stBr.days['2027-04-12'] = mkMetDay('2027-04-12'); // Mon (Met)
    const insBridge = EP.computeInsights(stBr, '30d', '2027-04-12', 30);
    assert.equal(insBridge.currentStreak, 3);
    assert.equal(insBridge.bestStreak, 3);
    // On Sunday Rest Day itself, active Fri+Sat streak stays alive at 2
    const insOnRest = EP.computeInsights(stBr, '30d', '2027-04-11', 30);
    assert.equal(insOnRest.currentStreak, 2);

    // Minutes-mode synthesis with 0 full blocks (partial sessions meeting minutes floor) + All-Rest week (no 0/0)
    const stMin = EP.createDefaultState();
    stMin.floorUnit = 'minutes';
    stMin.defaultRhythm.modes.standard = 30;
    const gMin = stMin.goals[0];
    const mTs = EP.parseIsoDate('2027-04-12').getTime() + 10 * 3600000;
    stMin.days['2027-04-12'] = EP.sanitizeDay({
      floorLocked: { value: 30, unit: 'minutes' },
      blocks: [
        { id: 'blk_p1', kind: 'focus', state: 'inscribed', goalId: gMin.id, domainId: gMin.domains[0].id, plannedMin: 25, startAt: mTs - 900000, endAt: mTs, actualMin: 15, posture: 'seated', source: 'partial' },
        { id: 'blk_p2', kind: 'focus', state: 'inscribed', goalId: gMin.id, domainId: gMin.domains[0].id, plannedMin: 25, startAt: mTs + 60000, endAt: mTs + 960000, actualMin: 15, posture: 'seated', source: 'partial' }
      ]
    });
    const insMin = EP.computeInsights(stMin, '30d', '2027-04-12', 30);
    assert.equal(insMin.floorMetDays, 1);
    assert.ok(!insMin.synthesis.text.includes('reach 80%'));
    assert.ok(insMin.synthesis.text.includes('1/7 daily floors met'));

    const stAllRest = EP.createDefaultState();
    for (const wd of ['0', '1', '2', '3', '4', '5', '6']) stAllRest.defaultRhythm.week[wd] = 'rest';
    stAllRest.days['2027-04-12'] = mkMetDay('2027-04-12');
    stAllRest.days['2027-04-12'].floorLocked = { value: 0, unit: 'blocks' };
    const insAllRest = EP.computeInsights(stAllRest, '30d', '2027-04-12', 30);
    assert.equal(insAllRest.weeklyRecap.thisWeek.restDays, 7);
    assert.ok(!insAllRest.synthesis.text.includes('/0'));
    assert.ok(insAllRest.synthesis.text.includes('rest week'));

    // Delete season cleanly
    const delId = EP.getState().seasons[1].id;
    assert.equal(EP.deleteRhythmSeason(delId), true);
    assert.equal(EP.getState().seasons.length, 1);

    // Sanitizer drops overlapping seasons if imported from malformed JSON
    const dedup = EP.sanitizeRhythmSeasons([
      { id: 's1', name: 'A', startDate: '2027-06-01', endDate: '2027-06-30', unit: 'blocks' },
      { id: 's2', name: 'B', startDate: '2027-06-15', endDate: '2027-07-15', unit: 'blocks' }
    ]);
    assert.equal(dedup.length, 1);

    EP.setState(EP.createDefaultState());
    EP.setActiveDateKey(EP.localDateKey());
    EP.renderAll();
  });
}
