import type { BlockLifecycleEventType, GoalId } from '../../src/ts/types/index.ts';
import { asGoal, asInscribed, asRaw, at, blkId, domId, evtId, goalId, iso, must, phsId, restId, ruleId, seaId, unsafeButtonId, unsafeDomId, unsafeEagerDomId, unsafeInputId, unsafeNotesTextAreaId, unsafeSelectId } from '../types.ts';
import type { BlockLifecyclePayload, MockBroadcastChannelInstance, MockEventListener, SuiteContext } from '../types.ts';
/**
 * Ekagra Patta — Behavioral Suite: PWA, Voice/Cues, Right Panel, Settings, Modals, Veil, Transitions & Pass 1B Architecture
 */
export function registerSuite({ test, assert, deepEq, withReadOnly, patchTimer, EP, ctx, lsStore, getMockEl, makeEl }: SuiteContext): void {
  test('15. PWA shortcut launch params parse, clean URL, and apply post-hydration safely', () => {
    let replacedUrl: string | null | undefined = null;
    ctx.history.replaceState = (_s, _t, u) => { replacedUrl = u; };
    assert.equal(EP.readLaunchParams(''), null);
    assert.equal(EP.readLaunchParams('?foo=bar'), null);
    assert.equal(replacedUrl, null);
    deepEq(EP.readLaunchParams('?view=insights'), { view: 'insights', action: null });
    assert.equal(replacedUrl, '/');
    assert.equal(EP.applyLaunchParams({ view: 'insights', action: null }), true);
    assert.equal(EP.runtime.ui.shellUi.activeView, 'insights');
    assert.equal(EP.applyLaunchParams(EP.readLaunchParams('?view=focus')), true);
    assert.equal(EP.runtime.ui.shellUi.activeView, 'focus');
    getMockEl('notes-drawer').hidden = true;
    assert.equal(EP.applyLaunchParams({ view: null, action: 'notes' }), true);
    assert.equal(getMockEl('notes-drawer').hidden, false);
    EP.closeModal('notes-drawer', { skipFlush: true });
  });

  test('16. initPwa lifecycle & Trusted Types SW policy: no-op without manifest, TrustedScriptURL, install prompt, persist, waiting/activated/redundant updates', async () => {
    const winListeners = new Map<string, MockEventListener>();
    const swListeners = new Map<string, (...args: unknown[]) => void>();
    const btnHandlers = new Map<string, MockEventListener>();
    const createdPolicies: string[] = [];
    let registeredUrl: unknown = null;
    let persistedCalls = 0;
    let persistCalls = 0;
    let reloadCalls = 0;
    let skipWaitingSent = false;
    let swUpdateCalls = 0;

    ctx.addEventListener = (type, fn) => winListeners.set(type, fn);
    ctx.location.reload = () => { reloadCalls += 1; };
    const installBtn = getMockEl('btn-install-pwa');
    const updateBtn = getMockEl('btn-pwa-update');
    installBtn.hidden = true;
    updateBtn.hidden = true;
    installBtn.addEventListener = (t, fn) => btnHandlers.set(`install:${t}`, fn);
    updateBtn.addEventListener = (t, fn) => btnHandlers.set(`update:${t}`, fn);

    // 1) Without <link rel="manifest">, initPwa is a complete no-op
    ctx.document.querySelector = () => null;
    EP.initPwa();
    assert.equal(winListeners.size, 0);

    // 2) Trusted Types policy strictly allowlists './sw.js' and creates a single named policy
    ctx.trustedTypes = {
      createPolicy(name, rules) {
        createdPolicies.push(name);
        return { createScriptURL: (input) => ({ __trustedScriptURL: rules.createScriptURL(input) }) };
      }
    };
    assert.throws(() => EP.getSwScriptUrl('https://evil.example/sw.js'), /Untrusted/);

    // 3) With manifest + waiting SW + storage.persisted()/persist()
    const workerListeners: Array<() => void> = [];
    const waitingWorker = {
      state: 'installed',
      postMessage(msg: { type?: string }) { if (msg?.type === 'SKIP_WAITING') skipWaitingSent = true; },
      addEventListener(t: string, fn: () => void) { if (t === 'statechange') workerListeners.push(fn); }
    };
    ctx.document.querySelector = (sel) => (sel === 'link[rel="manifest"]' ? {} : null);
    ctx.navigator.storage = {
      persisted: () => { persistedCalls += 1; return Promise.resolve(false); },
      persist: () => { persistCalls += 1; return Promise.resolve(true); }
    };
    ctx.navigator.serviceWorker = {
      controller: {},
      addEventListener: (t, fn) => swListeners.set(t, fn),
      register: (url) => {
        registeredUrl = url;
        return Promise.resolve({ waiting: waitingWorker, addEventListener() {}, update: () => { swUpdateCalls += 1; return Promise.resolve(); } });
      }
    };

    ctx.navigator.onLine = false;
    EP.initPwa();
    await Promise.resolve();

    // Returning online after offline boot immediately triggers swReg.update() while visible
    ctx.navigator.onLine = true;
    ctx.document.hidden = false;
    must(winListeners.get('online'))(asRaw({ type: 'online' }));
    assert.equal(swUpdateCalls, 1);
    // Rapid duplicate online event within cooldown is throttled
    must(winListeners.get('online'))(asRaw({ type: 'online' }));
    assert.equal(swUpdateCalls, 1);

    // SW registered using TrustedScriptURL from ekagrapatta-sw policy
    deepEq(createdPolicies, [EP.SW_TRUSTED_POLICY_NAME]);
    deepEq(registeredUrl, { __trustedScriptURL: './sw.js' });

    // Waiting worker surfaces Update Ready
    assert.equal(updateBtn.hidden, false);
    assert.equal(updateBtn.disabled, false);

    // beforeinstallprompt reveals Install App; appinstalled hides it & triggers storage.requestPersistence(true)
    let prevented = false;
    must(winListeners.get('beforeinstallprompt'))(asRaw({ preventDefault() { prevented = true; } }));
    assert.equal(prevented, true);
    assert.equal(installBtn.hidden, false);
    must(winListeners.get('appinstalled'))();
    await new Promise<void>((r) => setImmediate(r));
    assert.equal(installBtn.hidden, true);
    assert.equal(persistedCalls, 1);
    assert.equal(persistCalls, 1);
    assert.equal(EP.runtime.storage.isPersisted(), true);

    // Repeated requestPersistence() fast-paths without re-prompting once granted
    assert.equal(await EP.runtime.storage.requestPersistence(), true);
    assert.equal(persistCalls, 1);

    // Clicking Update Ready sends SKIP_WAITING & controllerchange awaits flushPending() before reload
    must(btnHandlers.get('update:click'))();
    assert.equal(skipWaitingSent, true);
    assert.equal(updateBtn.disabled, true);
    must(swListeners.get('controllerchange'))();
    await new Promise<void>((r) => setImmediate(r));
    assert.equal(reloadCalls, 1);

    // Multi-tab case: worker already activated by another tab awaits flushPending() and reloads directly without SKIP_WAITING
    skipWaitingSent = false;
    waitingWorker.state = 'activated';
    must(btnHandlers.get('update:click'))();
    await new Promise<void>((r) => setImmediate(r));
    assert.equal(skipWaitingSent, false);
    assert.equal(reloadCalls, 2);

    // Redundant worker resets & hides Update Ready cleanly
    waitingWorker.state = 'redundant';
    workerListeners.forEach((fn) => fn());
    assert.equal(updateBtn.hidden, true);
    assert.equal(updateBtn.disabled, false);
    delete ctx.trustedTypes;
  });

  test('18. Tab hover title stays clean ("Ekagra Patta") without version suffix', () => {
    EP.runtime.timer.reset({ resetPhase: true });
    EP.renderClockTick();
    assert.equal(ctx.document.title, 'Ekagra Patta');

    patchTimer({ status: 'running' });
    patchTimer({ targetSec: 1500 });
    patchTimer({ accumulatedMs: 1000 });
    patchTimer({ segmentStartedAt: 0 });
    EP.renderClockTick();
    assert.equal(ctx.document.title, '24:59 · Focus — Ekagra Patta');
    EP.runtime.timer.reset({ resetPhase: true });
  });

  test('19. Calm/Direct voice toggle, customizable daily checklist, presets & Guide modal', async () => {
    const s = EP.createDefaultState();
    assert.equal(s.config.voice, 'calm');
    assert.equal(s.config.frictionRules, null);
    assert.equal(at(s.goals, 0).id, 'goal_primary');
    assert.equal(EP.getFrictionRules(s).length, 7);
    assert.equal(EP.getHighFrictionMin(s), 5);
    assert.equal(EP.getVoiceCopy('calm').railRecoveryFull, 'Re-center');
    assert.equal(EP.getVoiceCopy('direct').railRecoveryFull, 'Urge / Slip');

    // Cold-boot hydration into Direct mode updates initial timer.statusMsg automatically via renderAll()
    patchTimer({ statusMsg: EP.getVoiceCopy('calm').timerInit });
    EP.runtime.store.setState({ ...s, config: { ...s.config, voice: 'direct' } });
    EP.renderAll();
    assert.equal(EP.runtime.timer.getState().statusMsg, EP.getVoiceCopy('direct').timerInit);

    EP.runtime.store.setState(s);
    EP.setAppVoice('direct');
    assert.equal(EP.runtime.store.getMutableState().config.voice, 'direct');
    assert.equal(at(EP.getFrictionRules(EP.runtime.store.getMutableState()), 0).text.includes('Bed out of play'), true);
    assert.equal(EP.extractMetaConfig(EP.runtime.store.getMutableState()).voice, 'direct');

    // Custom editable checklist rules sanitize, scale high-friction threshold, and round-trip in sanitizeState + sanitizeDay
    const custom = must(EP.sanitizeFrictionRules([
      { id: 'cue_desk', text: 'Clear desk surface' },
      { id: 'cue_water', text: 'Fill water bottle' },
      { id: 'cue_phone', text: 'Phone in another room' },
      { id: 'cue_phone', text: 'Duplicate ID gets unique ID' },
      { id: 'empty_ignored', text: '   ' }
    ]));
    assert.equal(custom.length, 4);
    assert.equal(new Set(must(custom).map((r) => r.id)).size, 4);

    const hydrated = EP.sanitizeState({ config: { voice: 'direct', frictionRules: custom }, days: { '2026-12-19': { friction: { cue_desk: true, cue_water: true, cue_phone: true } } } });
    assert.equal(hydrated.config.voice, 'direct');
    assert.equal(must(hydrated.config.frictionRules).length, 4);
    assert.equal(EP.getHighFrictionMin(hydrated), 3); // ceil(4 * 0.7) = 3
    assert.equal(must(hydrated.days[iso('2026-12-19')]).friction[ruleId('cue_desk')], true);

    // Direct & Calm insCorrCuesEmpty include min/total ratio
    assert.ok(EP.getVoiceCopy('direct').insCorrCuesEmpty(5, 7).includes('5/7'));
    assert.ok(EP.getVoiceCopy('calm').insCorrCuesEmpty(5, 7).includes('5/7'));
    assert.equal(EP.getVoiceCopy('direct').drowsyStep3Parts[1], 'Standing');

    // Importing a strict v2 backup carries explicit voice and rejects legacy v1 payloads
    EP.runtime.store.setState({ ...hydrated, config: { ...hydrated.config, voice: 'direct' } });
    ctx.confirm = () => true;
    assert.equal(await EP.applyBackupJsonText(JSON.stringify({ version: 1, seq: 5, goals: EP.createDefaultState().goals, days: {}, notes: {} })), false);
    const v2DirectBackup = JSON.stringify(EP.buildBackupPayload({ ...hydrated, config: { ...hydrated.config, voice: 'direct' } }));
    assert.equal(await EP.applyBackupJsonText(v2DirectBackup), true);
    assert.equal(EP.runtime.store.getMutableState().config.voice, 'direct');

    // Heatmap day summary respects voice-aware nap label (Nap Taken in Direct, Nap Logged in Calm)
    const napDaySnap = { key: iso('2026-12-19'), blocks: 1, floor: 4, minutes: 25, floorMet: false, isRestDay: false, napFree: false, recoveryWins: 0, avgRating: null };
    EP.runtime.store.setState({ ...hydrated, config: { ...hydrated.config, voice: 'direct' } });
    assert.ok(EP.formatHeatDaySummary(napDaySnap).includes('Nap Taken'));
    EP.runtime.store.setState({ ...hydrated, config: { ...hydrated.config, voice: 'calm' } });
    assert.ok(EP.formatHeatDaySummary(napDaySnap).includes('Nap Logged'));

    // Presets link to active voice default when matching, store custom when opposite, and prune today's orphan cue_* keys
    const nowDt = new Date();
    const todayIso = iso(`${nowDt.getFullYear()}-${String(nowDt.getMonth() + 1).padStart(2, '0')}-${String(nowDt.getDate()).padStart(2, '0')}`);
    EP.runtime.store.setActiveDateKey(todayIso);
    const withTodayOrphan = EP.sanitizeState({
      config: { voice: 'direct', frictionRules: custom },
      days: {
        '2026-12-19': { friction: { cue_desk: true } },
        [todayIso]: { friction: { cue_desk: true, bed_out: true } }
      }
    });
    EP.runtime.store.setState(withTodayOrphan);
    EP.applyFrictionPreset('calm'); // opposite voice -> stored as custom 7-item list; today's cue_desk pruned, past day preserved
    assert.equal(must(EP.runtime.store.getMutableState().config.frictionRules).length, 7);
    assert.equal(must(EP.runtime.store.getMutableState().days[todayIso]).friction[ruleId('cue_desk')], undefined);
    assert.equal(must(EP.runtime.store.getMutableState().days[todayIso]).friction[ruleId('bed_out')], true);
    assert.equal(must(EP.runtime.store.getMutableState().days[iso('2026-12-19')]).friction[ruleId('cue_desk')], true);
    EP.applyFrictionPreset('direct'); // same as active voice -> links cleanly to voice default (null)
    assert.equal(EP.runtime.store.getMutableState().config.frictionRules, null);

    // deleteFrictionRule prunes today's deleted cue ID and enforces minimum 1-item floor
    EP.runtime.store.setState(EP.sanitizeState({
      config: { voice: 'calm', frictionRules: [{ id: 'cue_a', text: 'A' }, { id: 'cue_b', text: 'B' }] },
      days: { [todayIso]: { friction: { cue_a: true, cue_b: true } } }
    }));
    assert.equal(EP.deleteFrictionRule(ruleId('cue_a')), true);
    assert.equal(must(EP.runtime.store.getMutableState().config.frictionRules).length, 1);
    assert.equal(must(EP.runtime.store.getMutableState().days[todayIso]).friction[ruleId('cue_a')], undefined);
    assert.equal(must(EP.runtime.store.getMutableState().days[todayIso]).friction[ruleId('cue_b')], true);
    assert.equal(EP.deleteFrictionRule(ruleId('cue_b')), false); // 1-item floor guard
    assert.equal(EP.ensureWritable(), true);

    // Read-only guard rejects writes cleanly without mutating state
    EP.runtime.store.setState(EP.sanitizeState({
      config: { voice: 'calm', frictionRules: [{ id: 'cue_a', text: 'A' }, { id: 'cue_b', text: 'B' }] }
    }));
    withReadOnly(() => {
      assert.equal(EP.ensureWritable(), false);
      EP.setAppVoice('direct');
      assert.equal(EP.runtime.store.getMutableState().config.voice, 'calm');
      assert.equal(EP.deleteFrictionRule(ruleId('cue_a')), false);
      assert.equal(must(EP.runtime.store.getMutableState().config.frictionRules).length, 2);
      assert.equal(EP.applyFrictionPreset('direct'), false);
    });

    EP.openSettingsModal('guide');
    assert.equal(getMockEl('settings-modal').hidden, false);
    assert.equal(getMockEl('settings-panel-guide').hidden, false);
    assert.equal(getMockEl('settings-panel-prefs').hidden, true);
    EP.closeModal('settings-modal');
  });

  test('22. launchQueue consumer, timer-ping non-hijack, goal/domain caps, readonly Notes/rating & deterministic ledger', async () => {
    // 1) launchQueue consumer routes same-origin targetURL params without reload
    const launchHolder: { fn: ((params: { targetURL?: string }) => void) | null } = { fn: null };
    ctx.launchQueue = { setConsumer: (fn) => { launchHolder.fn = fn; } };
    ctx.document.querySelector = (sel) => (sel === 'link[rel="manifest"]' ? {} : null);
    ctx.navigator.serviceWorker = {
      controller: {},
      addEventListener() {},
      register: () => Promise.resolve({ waiting: null, addEventListener() {}, update: () => Promise.resolve() })
    };
    EP.runtime.ui.setShellState({ activeView: 'focus' });
    EP.initPwa();
    assert.equal(typeof launchHolder.fn, 'function');
    must(launchHolder.fn)({ targetURL: 'https://ekagrapatta.web.app/?view=insights' });
    assert.equal(EP.runtime.ui.shellUi.activeView, 'insights');
    must(launchHolder.fn)({ targetURL: 'https://evil.example/?view=focus' });
    assert.equal(EP.runtime.ui.shellUi.activeView, 'insights');
    EP.runtime.ui.setShellState({ activeView: 'focus' });
    delete ctx.launchQueue;

    // 2) timer-ping / timer-alive prevents a second tab from hijacking an active timer
    let activeChannel: MockBroadcastChannelInstance | null = ctx.__testBroadcastChannel || null;
    let respondAlive = true;
    const origPost = activeChannel?.postMessage;
    if (activeChannel) {
      const chRef = activeChannel;
      chRef.postMessage = (m) => {
        const msg = (m && typeof m === 'object') ? (m as { type?: string; probeId?: string }) : null;
        if (msg?.type === 'timer-ping' && respondAlive) {
          chRef.onmessage?.({ data: { type: 'timer-alive', tabId: 'tab_owner', probeId: msg.probeId } });
        }
      };
    } else {
      ctx.BroadcastChannel = class MockProbeChannel implements MockBroadcastChannelInstance {
        name: string;
        onmessage: ((ev: { data: unknown }) => void) | null = null;
        constructor(name: string) {
          this.name = name;
          activeChannel = this;
        }
        postMessage(m: unknown): void {
          const msg = (m && typeof m === 'object') ? (m as { type?: string; probeId?: string }) : null;
          if (msg?.type === 'timer-ping' && respondAlive) {
            this.onmessage?.({ data: { type: 'timer-alive', tabId: 'tab_owner', probeId: msg.probeId } });
          }
        }
      };
    }
    const restoreTimerProvider = EP.runtime.storage.setTimerActiveProvider(() => EP.runtime.timer.isRunning());
    try {
      EP.runtime.timer.reset({ resetPhase: true });
      lsStore.set('ekagrapatta.v6.live', JSON.stringify({
        v: 6, tabId: 'tab_owner', phase: 'focus', mode: 'standard', status: 'running',
        targetSec: 1500, accumulatedMs: 0, segmentStartedAt: Date.now() - 1000, endsAt: Date.now() + 1499000,
        startedDateKey: '2026-12-20'
      }));
      assert.equal(await EP.restoreLiveTimerIfUnowned(), false);
      assert.equal(EP.runtime.timer.isRunning(), false);

      // When owning tab is gone (timeout), restoreLiveTimerIfUnowned resumes cleanly
      respondAlive = false;
      const origSetTimeout = ctx.setTimeout;
      ctx.setTimeout = (fn) => { fn(); return 1; };
      try {
        assert.equal(await EP.restoreLiveTimerIfUnowned(), true);
        assert.equal(EP.runtime.timer.isRunning(), true);
      } finally {
        ctx.setTimeout = origSetTimeout;
        if (activeChannel && origPost) activeChannel.postMessage = origPost;
        EP.runtime.timer.reset({ resetPhase: true });
      }
      assert.ok(activeChannel);
    } finally {
      restoreTimerProvider();
      delete ctx.BroadcastChannel;
    }

    // 3) Goal & Domain schema caps enforced in UI helpers
    const base = EP.createDefaultState();
    const g0 = at(base.goals, 0);
    while (g0.domains.length < EP.MAX_DOMAINS_PER_GOAL) {
      g0.domains.push({ id: domId(`dom_cap_${g0.domains.length}`), name: `Cap ${g0.domains.length}`, defaultPosture: 'seated', archived: false });
    }
    EP.runtime.store.setState(base);
    EP.ensureModalMounted('goal-manager-modal');
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: g0.id });
    getMockEl('gm-add-domain-input').value = 'Overflow Domain';
    EP.addDomainToSelectedGoal();
    assert.equal(at(EP.runtime.store.getMutableState().goals, 0).domains.length, EP.MAX_DOMAINS_PER_GOAL);

    // 4) Read-only mode locks Notes textarea + Stamp + Recovery Sprint + Session Rating
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(iso('2026-12-20'));
    EP.logFocusBlock(iso('2026-12-20'), 25, false, { ts: Date.now() });
    try {
      withReadOnly(() => {
        getMockEl('notes-drawer').hidden = false;
        EP.renderNotesDrawer(true);
        assert.equal(getMockEl('notes-textarea').readOnly, true);
        assert.equal(getMockEl('btn-notes-stamp').disabled, true);
        getMockEl('notes-textarea').value = 'hello';
        EP.insertScratchStamp();
        assert.equal(getMockEl('notes-textarea').value, 'hello');
        EP.setSessionRating(0, 5);
        assert.equal(at(EP.getInscribedFocusBlocks(EP.runtime.store.getMutableState().days[iso('2026-12-20')]), 0).rating, null);
        EP.launchRecoverySprint(10);
        assert.equal(EP.runtime.timer.isRunning(), false);
      });
    } finally {
      getMockEl('notes-drawer').hidden = true;
    }

    // 5) buildLedgerDays accepts explicit todayIso deterministically
    const ledger = EP.buildLedgerDays(EP.runtime.store.getMutableState(), iso('2026-12-20'));
    assert.equal(ledger.length, 7);
    assert.equal(at(ledger, 0).key, '2026-12-14');
    assert.equal(at(ledger, 6).key, '2026-12-20');
    assert.equal(at(ledger, 6).isToday, true);
  });

  test('23. Unified readonly write gate, intent/headline readOnly & declarative voice/toggle bindings', () => {
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(iso('2026-12-20'));

    // 1) typed storage lane mutators and noteRepo.save() return false and invoke setReadOnlyListener in readonly mode
    let roNotified = 0;
    const restoreRo04 = EP.runtime.storage.setReadOnlyListener(() => { roNotified += 1; });
    try {
      withReadOnly(() => {
        const mOk = EP.runtime.storage.mutateDevice((draft) => { draft.device.chime = false; });
        assert.equal(mOk, false);
        assert.equal(EP.runtime.store.getMutableState().device.chime, true);
        assert.equal(roNotified, 1);

        const nOk = EP.runtime.noteRepo.save('scratch', 'blocked note', true);
        assert.equal(nOk, false);
        assert.equal(EP.runtime.noteRepo.getCached('scratch'), null);

        // 2) #input-intent, #input-day-headline & interval drawer controls are locked readOnly/disabled
        EP.renderDomainAndIntent();
        EP.renderDurations();
        EP.renderSessionLog();
        assert.equal(getMockEl('input-intent').readOnly, true);
        assert.equal(getMockEl('input-day-headline').readOnly, true);
        assert.equal(getMockEl('btn-focus-dec').disabled, true);
        assert.equal(getMockEl('btn-focus-inc').disabled, true);
        assert.equal(getMockEl('btn-rest-dec').disabled, true);
        assert.equal(getMockEl('btn-rest-inc').disabled, true);
        assert.equal(getMockEl('btn-end-overtime').disabled, true);
        assert.equal(getMockEl('btn-end-auto').disabled, true);
        assert.equal(getMockEl('preset-strip').querySelectorAll('.preset-btn').every((b) => b.disabled), true);
      });
    } finally {
      restoreRo04();
    }
    EP.renderDomainAndIntent();
    EP.renderDurations();
    EP.renderSessionLog();
    assert.equal(getMockEl('input-intent').readOnly, false);
    assert.equal(getMockEl('input-day-headline').readOnly, false);
    assert.equal(getMockEl('btn-end-overtime').disabled, false);
    assert.equal(getMockEl('btn-end-auto').disabled, false);
    assert.equal(getMockEl('preset-strip').querySelectorAll('.preset-btn').every((b) => !b.disabled), true);

    // 3) Declarative VOICE_DOM_BINDINGS switches Calm <-> Direct across text, title, placeholder & aria-label
    EP.ensureModalMounted('recovery-modal');
    EP.runtime.store.getMutableState().config.voice = 'direct';
    EP.renderVoiceCopy();
    assert.equal(getMockEl('lbl-recovery-full').textContent, 'Urge / Slip');
    assert.equal(getMockEl('cues-card-title').textContent, 'Environment & Bed-Rule Guardrails');
    assert.equal(getMockEl('input-day-headline').placeholder, 'One-line headline for today (what helped or broke focus)');
    assert.equal(getMockEl('btn-launch-10m').textContent, 'Launch 10-Min Recovery');

    EP.runtime.store.getMutableState().config.voice = 'calm';
    EP.renderVoiceCopy();
    assert.equal(getMockEl('lbl-recovery-full').textContent, 'Re-center');
    assert.equal(getMockEl('cues-card-title').textContent, 'Workspace & Environment Cues');
    assert.equal(getMockEl('btn-launch-10m').textContent, 'Start 10-Min Restart');

    // 4) renderHeaderControls() / syncToggleBtn() synchronizes Theme, Grayscale & Chime states
    EP.runtime.store.getMutableState().device.theme = 'dark';
    EP.runtime.store.getMutableState().device.grayscale = true;
    EP.runtime.store.getMutableState().device.chime = false;
    EP.renderHeaderControls();
    assert.equal(getMockEl('btn-theme').classList.contains('is-on'), true);
    // K13: SVG header icons toggle real hidden HTML attribute (SVGElement has no .hidden setter in browsers)
    assert.equal(getMockEl('icon-theme-day').hasAttribute('hidden'), true);
    assert.equal(getMockEl('icon-theme-night').hasAttribute('hidden'), false);
    assert.equal(getMockEl('btn-grayscale').classList.contains('is-on'), true);
    assert.equal(getMockEl('btn-sound').classList.contains('is-on'), false);
    assert.equal(getMockEl('icon-sound-on').hasAttribute('hidden'), true);
    assert.equal(getMockEl('icon-sound-off').hasAttribute('hidden'), false);
    EP.runtime.store.getMutableState().device.theme = 'light';
    EP.runtime.store.getMutableState().device.grayscale = false;
    EP.runtime.store.getMutableState().device.chime = true;
    EP.renderHeaderControls();
  });

  test('26. Unified collapsible right panel (Calm/Direct auto defaults, persisted toggle, module gating & zero posture duplication)', async () => {
    assert.equal(EP.sanitizeRailState('invalid'), 'auto');
    assert.equal(EP.sanitizeRailState('open'), 'open');
    deepEq(EP.sanitizeRailModules({ posture: false, cues: 'bad' }), { posture: false, cues: true, sleep: true });

    const s = EP.createDefaultState();
    assert.equal(s.device.railState, 'auto');
    assert.equal(EP.getRailModules(s), s.device.railModules); // Fast-path avoids needless allocation
    deepEq(EP.getRailModules(s), { posture: true, cues: true, sleep: true });
    assert.equal(EP.isRailExpanded(s), false); // Calm + auto => collapsed

    EP.runtime.store.setState(s);
    EP.renderAll();
    assert.equal(getMockEl('workspace-grid').classList.contains('is-rail-collapsed'), true);
    assert.equal(getMockEl('rail-sec-posture').hidden, true);
    assert.equal(getMockEl('rail-sec-sleep').hidden, true);
    assert.equal(getMockEl('rail-sec-cues').hidden, true);
    assert.equal(getMockEl('wins-card-title').hidden, true);
    assert.equal(getMockEl('wins-meta').hidden, true); // Compact collapsed bar keeps Recovery CTA inline
    assert.equal(getMockEl('recovery-wins-val').classList.contains('is-earned'), false);
    assert.equal(getMockEl('rail-summary').textContent, 'Seated · Upright · 0/7 cues');
    assert.equal(getMockEl('btn-posture-pill').hidden, false); // Visible when collapsed
    assert.equal(getMockEl('lbl-posture-seated').textContent, 'Seated · Desk');

    // Switching to Direct with railState='auto' auto-expands & hides duplicate hero posture pill
    EP.setAppVoice('direct');
    assert.equal(EP.isRailExpanded(EP.runtime.store.getMutableState()), true);
    assert.equal(getMockEl('workspace-grid').classList.contains('is-rail-collapsed'), false);
    assert.equal(getMockEl('rail-sec-posture').hidden, false);
    assert.equal(getMockEl('rail-sec-sleep').hidden, false);
    assert.equal(getMockEl('rail-sec-cues').hidden, false);
    assert.equal(getMockEl('wins-card-title').hidden, false);
    assert.equal(getMockEl('wins-meta').hidden, false); // Expanded shows Posture -> Urge/Wins -> Sleep -> Envt Guardrails
    const recTs = new Date('2026-12-20T10:00:00').getTime();
    const recG = at(EP.runtime.store.getMutableState().goals, 0);
    EP.runtime.store.getMutableState().days[iso('2026-12-20')] = EP.sanitizeDay({
      blocks: [
        { id: 'blk_rec_ui_1', kind: 'focus', state: 'inscribed', goalId: recG.id, domainId: at(recG.domains, 0).id, plannedMin: 10, startAt: recTs - 600000, endAt: recTs, actualMin: 10, source: 'recovery' },
        { id: 'blk_rec_ui_2', kind: 'focus', state: 'inscribed', goalId: recG.id, domainId: at(recG.domains, 0).id, plannedMin: 10, startAt: recTs + 600000, endAt: recTs + 1200000, actualMin: 10, source: 'recovery' }
      ]
    });
    EP.runtime.store.setActiveDateKey(iso('2026-12-20'));
    EP.renderGuardrails();
    assert.equal(getMockEl('recovery-wins-val').textContent, '2');
    assert.equal(getMockEl('recovery-wins-val').classList.contains('is-earned'), true);
    assert.equal(getMockEl('btn-posture-pill').hidden, true); // Zero duplication while expanded
    assert.equal(getMockEl('lbl-posture-seated').textContent, 'Seated · Pen & Paper');

    // setPosture() updates unified panel posture buttons via renderGuardrails() alone
    EP.setPosture('standing');
    assert.equal(getMockEl('btn-posture-standing').classList.contains('is-active'), true);
    assert.equal(getMockEl('btn-posture-seated').classList.contains('is-active'), false);
    EP.setPosture('seated');
    assert.equal(getMockEl('btn-posture-seated').classList.contains('is-active'), true);

    // Entering Focus Mode reveals hero posture pill again even when panel was open
    EP.setFocusMode(true);
    assert.equal(getMockEl('btn-posture-pill').hidden, false);
    EP.setFocusMode(false);
    assert.equal(getMockEl('btn-posture-pill').hidden, true);

    // Clicking panel toggle persists explicit collapsed state in device prefs across reloads
    EP.toggleRailExpanded();
    assert.equal(EP.runtime.store.getMutableState().device.railState, 'collapsed');
    assert.equal(EP.extractDevicePrefs(EP.runtime.store.getMutableState()).railState, 'collapsed');
    const rehydrated = EP.sanitizeState({ device: EP.readDevicePrefs() });
    assert.equal(rehydrated.device.railState, 'collapsed');
    assert.equal(EP.isRailExpanded(rehydrated), false);

    // Module toggles gate UI surfaces cleanly (targeted invalidation without dirtying Plan) & disabling all 3 collapses panel while keeping Quick Restart bar
    EP.runtime.ui.setShellState({ activeView: 'plan' });
    EP.runtime.ui.clearAllDirtyViews();
    EP.setRailModule('posture', false);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), false);
    assert.equal(EP.getRailModules(EP.runtime.store.getMutableState()).posture, false);
    EP.setRailModule('posture', true);
    EP.runtime.ui.setShellState({ activeView: 'focus' });
    EP.setRailState('open');
    EP.setRailModule('posture', false);
    assert.equal(getMockEl('rail-sec-posture').hidden, true);
    assert.equal(getMockEl('btn-posture-pill').hidden, true);
    assert.equal(getMockEl('metric-standing').hidden, true);
    EP.setRailModule('cues', false);
    EP.setRailModule('sleep', false);
    EP.renderGuardrails();
    assert.equal(EP.hasAnyRailModule(EP.runtime.store.getMutableState()), false);
    assert.equal(EP.isRailExpanded(EP.runtime.store.getMutableState()), false);
    assert.equal(getMockEl('btn-rail-toggle').hidden, true);
    assert.equal(getMockEl('ledger-legend-u').hidden, true);

    // Collapsed all-locked chip follows voice (Calm: ready ✓ vs Direct: locked ✓)
    assert.equal(EP.getVoiceCopy('calm').railCuesChip(7, 7, true), '7/7 ready ✓');
    assert.equal(EP.getVoiceCopy('direct').railCuesChip(7, 7, true), '7/7 locked ✓');
    assert.equal(getMockEl('ins-qual-sub').textContent, 'Optional 1–5 session ratings across domains and hours.');

    // Insights view hides correlation card when all 3 modules are disabled
    EP.runtime.ui.setShellState({ activeView: 'insights' });
    EP.renderInsightsView();
    assert.equal(getMockEl('ins-corr-card').hidden, true);
    EP.runtime.ui.setShellState({ activeView: 'focus' });

    // Strict v2 backup round-trips railState and railModules losslessly
    EP.setRailState('collapsed');
    ctx.confirm = () => true;
    const v2RailBackup = JSON.stringify(EP.buildBackupPayload(EP.runtime.store.getMutableState()));
    assert.equal(await EP.applyBackupJsonText(v2RailBackup), true);
    assert.equal(EP.runtime.store.getMutableState().device.railState, 'collapsed');
    deepEq(EP.getRailModules(EP.runtime.store.getMutableState()), { posture: false, cues: false, sleep: false });

    // Read-only mode snaps checkbox back without mutating railModules
    EP.openSettingsModal('prefs');
    try {
      withReadOnly(() => {
        getMockEl('chk-mod-posture').checked = true;
        EP.setRailModule('posture', true);
        assert.equal(EP.getRailModules(EP.runtime.store.getMutableState()).posture, false);
        assert.equal(getMockEl('chk-mod-posture').checked, false);
      });
    } finally {
      EP.closeModal('settings-modal');
    }

    // Restore defaults
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('33. App-wide hardening: live remote readonly upgrade, stepper bounds & no-op guards, readonly durations & pruned analytics', async () => {
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.renderAll();

    // 1) Stepper disabled bounds & no-op mutation guards (setDurations, adjustFloor, stepWeekdayFloor)
    assert.equal(EP.setDurations(1, 1), true);
    assert.equal(getMockEl('btn-focus-dec').disabled, true);
    assert.equal(getMockEl('btn-focus-inc').disabled, false);
    assert.equal(getMockEl('btn-rest-dec').disabled, true);
    assert.equal(getMockEl('btn-rest-inc').disabled, false);
    const seqAtMin = EP.runtime.store.getMutableState().clock.seq;
    assert.equal(EP.setDurations(1, 1), false); // No-op at bound -> no seq increment
    assert.equal(EP.runtime.store.getMutableState().clock.seq, seqAtMin);

    assert.equal(EP.setDurations(180, 60), true);
    assert.equal(getMockEl('btn-focus-inc').disabled, true);
    assert.equal(getMockEl('btn-rest-inc').disabled, true);
    EP.setDurations(25, 5);

    EP.runtime.store.getMutableState().config.defaultRhythm.modes.standard = 1;
    EP.runtime.store.getMutableState().days[todayKey] = EP.sanitizeDay({ floorLocked: { value: 1, unit: 'blocks' }, floorPinned: true });
    EP.renderFloorAndStats();
    assert.equal(getMockEl('btn-floor-dec').disabled, true);
    assert.equal(getMockEl('btn-floor-inc').disabled, false);
    const seqFloor = EP.runtime.store.getMutableState().clock.seq;
    assert.equal(EP.adjustFloor(-1), false); // Clamped at 1 -> no-op
    assert.equal(EP.runtime.store.getMutableState().clock.seq, seqFloor);
    assert.equal(EP.stepDefaultFloorMode('standard', -1), false); // Clamped at 1 -> no-op
    assert.equal(EP.runtime.store.getMutableState().clock.seq, seqFloor);

    // 2) Read-only mode locks #input-focus-min, #input-rest-min & #chk-auto-rest
    withReadOnly(() => {
      EP.renderDurations();
      assert.equal(getMockEl('input-focus-min').readOnly, true);
      assert.equal(getMockEl('input-rest-min').readOnly, true);
      assert.equal(getMockEl('chk-auto-rest').disabled, true);
    });
    EP.renderDurations();
    assert.equal(getMockEl('input-focus-min').readOnly, false);
    assert.equal(getMockEl('input-rest-min').readOnly, false);
    assert.equal(getMockEl('chk-auto-rest').disabled, false);

    // 3) Pruned computeInsights() & gm fields stay absent
    const ins = EP.computeInsights(EP.runtime.store.getMutableState(), '30d', todayKey, 30);
    assert.equal('blocksP50' in ins.usualBand, false);
    assert.equal('deltaPct' in ins.weeklyRecap, false);
    assert.equal('ratedSum' in ins.weeklyRecap.thisWeek, false);
    assert.equal('totalRecoverySessions' in ins, false);
    assert.equal('totalSessions' in ins.focusQuality, false);
    assert.equal('editKind' in EP.runtime.ui.gm, false);

    // 4) Live remote sync transitions open older tab into readonly if IDB schema version upgrades
    const makeReq = (res: unknown) => {
      const r: { result: unknown; onsuccess?: () => void } = { result: res };
      queueMicrotask(() => r.onsuccess?.());
      return r;
    };
    let remoteVer = EP.SCHEMA_VERSION;
    const fakeDb = {
      objectStoreNames: { contains: () => true },
      transaction: () => {
        const tx: { objectStore: (_name: string) => unknown; oncomplete?: () => void } = {
          objectStore: (_name: string) => ({
            get: (k: string) => ({ result: k === 'clock' ? { key: 'clock', version: remoteVer, seq: 99, updatedAt: Date.now() } : null }),
            getAll: () => ({ result: [] }),
            put: () => {},
            clear: () => {},
            delete: () => {}
          })
        };
        queueMicrotask(() => tx.oncomplete?.());
        return tx;
      },
      close() {}
    };
    ctx.indexedDB = { open: () => makeReq(fakeDb) };
    try {
      await EP.runtime.storage.hydrate();
      assert.equal(EP.runtime.storage.getMode(), 'idb');
      remoteVer = EP.SCHEMA_VERSION + 1;
      assert.equal(await EP.runtime.storage.syncFromRemote(), true);
      assert.equal(EP.runtime.storage.getMode(), 'readonly');
    } finally {
      delete ctx.indexedDB;
      await EP.runtime.storage.hydrate();
    }

    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('36. Design & Atmosphere: persisted designCraft toggles, html.fx-* flags, Focus Veil, Rest Decompression, Horizon ticks & Floor Ignition', () => {
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.renderAll();

    // 1) Both configurable toggles (atmosphere & veil) default to true, apply html.fx-* classes, and sanitize cleanly (ignoring legacy depth/motion/decompression)
    deepEq(EP.getDesignCraft(EP.runtime.store.getMutableState()), { atmosphere: true, veil: true });
    deepEq(EP.sanitizeDesignCraft({ depth: false, decompression: false, atmosphere: false, veil: 'invalid' }), { atmosphere: false, veil: true });
    const rootEl = ctx.document.documentElement;
    for (const k of EP.DESIGN_CRAFT_KEYS) assert.equal(rootEl.classList.contains(`fx-${k}`), true);

    // 2) Focus Veil activates .is-veiled + promotes #focus-intent-pin while running; lifts on pause
    EP.runtime.store.getMutableState().local.intentText = 'Draft section 2';
    EP.dispatchTimer('START');
    assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), true);
    assert.equal(getMockEl('focus-intent-pin').hidden, false);
    assert.equal(getMockEl('focus-intent-pin').textContent, 'Draft section 2');
    assert.equal(getMockEl('progress-fill').classList.contains('is-active-fill'), true);
    assert.equal(getMockEl('focus-horizon-ticks').dataset['mins'], '25');

    // Disabling Veil live removes .is-veiled and hides pin immediately while keeping other 4 flags on
    assert.equal(EP.setDesignCraft('veil', false), true);
    assert.equal(rootEl.classList.contains('fx-veil'), false);
    assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), false);
    assert.equal(getMockEl('focus-intent-pin').hidden, true);
    assert.equal(EP.extractDevicePrefs(EP.runtime.store.getMutableState()).designCraft.veil, false);
    assert.equal(EP.setDesignCraft('veil', true), true);
    assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), true);
    EP.pauseTimer();
    assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), false);
    assert.equal(getMockEl('focus-intent-pin').hidden, true);
    EP.runtime.timer.reset({ resetPhase: true });

    // 3) Unified Session Veil covers Rest too: activates .is-veiled + body.is-session-veiled & auto-collapses Switch drawer on Start
    EP.takeStandaloneRest();
    EP.runtime.ui.setFocusUiState({ restListOpen: true });
    EP.renderRestView();
    EP.dispatchTimer('START');
    assert.equal(EP.runtime.ui.focusUi.restListOpen, false);
    assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), true);
    assert.equal(ctx.document.body.classList.contains('is-session-veiled'), true);
    assert.equal(getMockEl('rest-horizon-ticks').dataset['mins'], '5');
    assert.equal(EP.setDesignCraft('veil', false), true);
    assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), false);
    assert.equal(ctx.document.body.classList.contains('is-session-veiled'), false);
    assert.equal(EP.setDesignCraft('veil', true), true);
    EP.runtime.timer.reset({ resetPhase: true });

    // 4) Floor Block Ignition arms on full block only (not partial) and animates once without mutating focusUi during render
    EP.logFocusBlock(todayKey, 10, false, { isPartial: true, plannedMinutes: 25, ts: Date.now() });
    assert.equal(EP.runtime.ui.focusUi.igniteFloorIdx, null);
    EP.logFocusBlock(todayKey, 25, false, { isPartial: false, plannedMinutes: 25, ts: Date.now() });
    assert.equal(EP.runtime.ui.focusUi.igniteFloorIdx, 0);
    EP.renderFloorAndStats();
    assert.equal(EP.runtime.ui.focusUi.igniteFloorIdx, 0); // Pure renderer does not mutate focusUi
    assert.equal(at(getMockEl('floor-blocks').children, 0).classList.contains('is-igniting'), true);
    EP.renderFloorAndStats();
    assert.equal(at(getMockEl('floor-blocks').children, 0).classList.contains('is-igniting'), false);
    // R2: Logging a subsequent partial block in 'blocks' mode must NOT replay ignition on old full block #0
    EP.logFocusBlock(todayKey, 8, false, { isPartial: true, plannedMinutes: 25, ts: Date.now() + 1000 });
    EP.renderFloorAndStats();
    assert.equal(at(getMockEl('floor-blocks').children, 0).classList.contains('is-igniting'), false);

    // 5) Individual toggles switch both flags off independently; read-only blocks mutations
    assert.equal(EP.setDesignCraft('atmosphere', false), true);
    assert.equal(EP.setDesignCraft('veil', false), true);
    for (const k of EP.DESIGN_CRAFT_KEYS) assert.equal(rootEl.classList.contains(`fx-${k}`), false);
    assert.equal(EP.setDesignCraft('atmosphere', false), false); // no-op guard
    withReadOnly(() => {
      assert.equal(EP.setDesignCraft('atmosphere', true), false);
      assert.equal(EP.setDesignCraft('veil', true), false);
    });
    assert.equal(EP.setDesignCraft('atmosphere', true), true);
    assert.equal(EP.setDesignCraft('veil', true), true);
    for (const k of EP.DESIGN_CRAFT_KEYS) assert.equal(rootEl.classList.contains(`fx-${k}`), true);

    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('37. Session Veil polish: no duplicate intent, live toggle status sync, START interval collapse & backup pref preservation', async () => {
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.renderAll();

    // 1) Under Focus Veil, Block Intent promotes to #focus-intent-pin (.is-intent-pinned) and is NOT duplicated in #status-line
    EP.runtime.store.getMutableState().local.intentText = 'Draft section 2';
    EP.runtime.ui.setFocusUiState({ intervalsOpen: true });
    EP.dispatchTimer('START');
    assert.equal(EP.runtime.ui.focusUi.intervalsOpen, false);
    assert.equal(getMockEl('focus-intent-pin').hidden, false);
    assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-intent-pinned'), true);
    assert.equal(getMockEl('status-line').textContent.includes('Draft section 2'), false);

    // Toggling Veil OFF live hides pin and restores intent in #status-line immediately; toggling ON removes duplicate again
    assert.equal(EP.setDesignCraft('veil', false), true);
    assert.equal(getMockEl('focus-intent-pin').hidden, true);
    assert.equal(getMockEl('focus-hero-canvas').classList.contains('is-intent-pinned'), false);
    assert.equal(getMockEl('status-line').textContent.includes('Draft section 2'), true);
    assert.equal(EP.setDesignCraft('veil', true), true);
    assert.equal(getMockEl('focus-intent-pin').hidden, false);
    assert.equal(getMockEl('status-line').textContent.includes('Draft section 2'), false);
    EP.runtime.timer.reset({ resetPhase: true });

    // 2) Strict v2 backup round-trips designCraft & restRatingPrompt explicitly
    assert.equal(EP.setDesignCraft('atmosphere', false), true);
    assert.equal(EP.setDesignCraft('veil', false), true);
    assert.equal(EP.setRestRatingPrompt(false), true);
    const origConfirm = ctx.window.confirm;
    ctx.window.confirm = () => true;
    try {
      const v2CraftBackup = JSON.stringify(EP.buildBackupPayload(EP.runtime.store.getMutableState()));
      assert.equal(await EP.applyBackupJsonText(v2CraftBackup), true);
      deepEq(EP.getDesignCraft(EP.runtime.store.getMutableState()), { atmosphere: false, veil: false });
      assert.equal(EP.runtime.store.getMutableState().config.restRatingPrompt, false);
    } finally {
      ctx.window.confirm = origConfirm;
    }

    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('38. Selective native View Transitions (Zen/rail layout, Focus<->Rest phase, Focus<->Insights view) & reduced-motion / modal guards', async () => {
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.renderAll();

    assert.equal(ctx.document.body.classList.contains('modal-open'), false);
    EP.runtime.ui.setShellState({ activeView: 'focus' });
    EP.runtime.ui.setShellState({ focusMode: false });

    const flushMicrotasks = () => Promise.resolve().then(() => {});
    const vtCalls: string[] = [];
    const origStartVt = ctx.document.startViewTransition;
    const origMatchMedia = ctx.matchMedia;
    const rootEl = ctx.document.documentElement;
    ctx.document.startViewTransition = (cb) => {
      vtCalls.push(rootEl.dataset['vt'] || '');
      cb();
      return { finished: Promise.resolve() };
    };
    try {
      // 1) Zen toggle uses 'layout' VT
      EP.setFocusMode(true);
      await flushMicrotasks();
      assert.deepEqual(vtCalls.slice(-1), ['layout']);
      assert.equal(rootEl.dataset['vt'], undefined);
      EP.setFocusMode(false);
      await flushMicrotasks();

      // 2) Right-panel Hide/Expand uses 'layout' VT
      EP.toggleRailExpanded();
      await flushMicrotasks();
      assert.deepEqual(vtCalls.slice(-1), ['layout']);
      assert.equal(rootEl.dataset['vt'], undefined);

      // 3) Focus <-> Rest phase switch uses 'phase' VT and skips redundant CSS .is-morphing
      EP.takeStandaloneRest();
      await flushMicrotasks();
      assert.deepEqual(vtCalls.slice(-1), ['phase']);
      assert.equal(getMockEl('rest-clock-bar').classList.contains('is-morphing'), false);
      EP.returnToFocusView();
      await flushMicrotasks();
      assert.deepEqual(vtCalls.slice(-1), ['phase']);

      // 4) Focus <-> Insights tab switch uses 'view' VT
      EP.setWorkspaceView('insights');
      await flushMicrotasks();
      assert.deepEqual(vtCalls.slice(-1), ['view']);
      EP.setWorkspaceView('focus');
      await flushMicrotasks();
      assert.deepEqual(vtCalls.slice(-1), ['view']);

      // 5) Reduced-motion & open modal cleanly bypass native VT while executing updates synchronously
      const countBefore = vtCalls.length;
      ctx.matchMedia = () => ({ matches: true });
      EP.setFocusMode(true);
      assert.equal(vtCalls.length, countBefore);
      assert.equal(EP.runtime.ui.shellUi.focusMode, true);
      ctx.matchMedia = origMatchMedia;

      ctx.document.body.classList.add('modal-open');
      EP.setFocusMode(false);
      assert.equal(vtCalls.length, countBefore);
      assert.equal(EP.runtime.ui.shellUi.focusMode, false);
      ctx.document.body.classList.remove('modal-open');
    } finally {
      ctx.document.startViewTransition = origStartVt;
      ctx.matchMedia = origMatchMedia;
    }

    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('39. Unified Session Veil: app-wide body.is-session-veiled scoping across Focus/Rest, Insights lift & Zen return', () => {
    const todayKey = EP.localDateKey();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayKey);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.renderAll();

    deepEq(EP.DESIGN_CRAFT_KEYS, ['atmosphere', 'veil']);
    assert.equal(ctx.document.body.classList.contains('is-session-veiled'), false);

    // Starting Focus engages body.is-session-veiled on the Focus workspace
    EP.dispatchTimer('START');
    assert.equal(ctx.document.body.classList.contains('is-session-veiled'), true);
    assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), true);

    // Switching to Insights lifts body.is-session-veiled so Insights & topbar stay at 100% brightness
    EP.setWorkspaceView('insights');
    assert.equal(ctx.document.body.classList.contains('is-session-veiled'), false);

    // Returning to Focus (or entering Zen from Insights) re-engages body.is-session-veiled immediately
    EP.setFocusMode(true);
    assert.equal(ctx.document.body.classList.contains('is-session-veiled'), true);
    EP.setFocusMode(false);
    assert.equal(ctx.document.body.classList.contains('is-session-veiled'), true);

    // Pausing lifts Session Veil across both stage and body
    EP.pauseTimer();
    assert.equal(ctx.document.body.classList.contains('is-session-veiled'), false);
    assert.equal(getMockEl('session-stage').classList.contains('is-veiled'), false);

    EP.runtime.timer.reset({ resetPhase: true });
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('40. Streamlined Settings UI: collapsed-by-default accordions, Edit Rituals auto-expand, module-off collapse, read-only cue locks & close reset', () => {
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();

    // 1) Normal open starts with both Rest Rituals & Daily Checklist collapsed
    EP.openSettingsModal('prefs');
    assert.equal(EP.runtime.ui.settingsUi.ritualsOpen, false);
    assert.equal(EP.runtime.ui.settingsUi.cuesOpen, false);
    assert.equal(getMockEl('settings-rituals-body').hidden, true);
    assert.equal(getMockEl('settings-cues-body').hidden, true);
    assert.equal(getMockEl('btn-toggle-settings-cues').disabled, false);

    // Expanding cues via toggleSettingsAccordion() renders body and enforces read-only locks on add/preset controls
    assert.equal(EP.toggleSettingsAccordion('cues'), true);
    assert.equal(getMockEl('settings-cues-body').hidden, false);
    withReadOnly(() => {
      EP.renderSettingsModal();
      assert.equal(getMockEl('btn-cues-add').disabled, true);
      assert.equal(getMockEl('settings-cue-add-input').readOnly, true);
      assert.equal(getMockEl('btn-cues-preset-calm').disabled, true);
      assert.equal(getMockEl('btn-cues-preset-direct').disabled, true);
    });

    // Disabling cues module auto-collapses & locks the cues accordion
    EP.setRailModule('cues', false);
    assert.equal(EP.runtime.ui.settingsUi.cuesOpen, false);
    assert.equal(getMockEl('settings-cues-body').hidden, true);
    assert.equal(getMockEl('btn-toggle-settings-cues').disabled, true);
    EP.closeModal('settings-modal');

    // 2) Opening via Edit Rituals (#settings-ritual-add-title) auto-expands Rest Rituals; closing resets both
    EP.openSettingsModal('prefs', '#settings-ritual-add-title');
    assert.equal(EP.runtime.ui.settingsUi.ritualsOpen, true);
    assert.equal(EP.runtime.ui.settingsUi.cuesOpen, false);
    assert.equal(getMockEl('settings-rituals-body').hidden, false);
    EP.closeModal('settings-modal');
    assert.equal(EP.runtime.ui.settingsUi.ritualsOpen, false);
    assert.equal(EP.runtime.ui.settingsUi.cuesOpen, false);

    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('41. App-wide Aa Text Size stepper: sanitizeTextScale, step/reset bounds, pre-paint DEVICE_PREFS_KEY encoding, read-only lock & local preservation across backup', async () => {
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();

    const rootEl = ctx.document.documentElement;
    const attrs = new Map<string, string>();
    const origSetAttr = rootEl.setAttribute;
    const origGetAttr = rootEl.getAttribute;
    const origRemAttr = rootEl.removeAttribute;
    rootEl.setAttribute = (k, v) => { attrs.set(k, String(v)); };
    rootEl.getAttribute = (k) => (attrs.get(k) ?? null);
    rootEl.removeAttribute = (k) => { attrs.delete(k); };
    try {
      // 1) Sanitization snaps to nearest stop in TEXT_SCALES & defaults to 100
      deepEq(EP.TEXT_SCALES, [90, 95, 100, 110, 120]);
      assert.equal(EP.sanitizeTextScale(undefined), 100);
      assert.equal(EP.sanitizeTextScale(112), 110);
      assert.equal(EP.sanitizeTextScale(80), 90);
      assert.equal(EP.sanitizeTextScale(150), 120);

      // 2) Stepper updates state, device prefs, data-text-scale, Settings buttons, and DEVICE_PREFS_KEY
      EP.openSettingsModal('prefs');
      assert.equal(getMockEl('btn-text-scale-reset').textContent, '100%');
      assert.equal(getMockEl('btn-text-scale-reset').disabled, true);
      assert.equal(EP.stepTextScale(1), true);
      assert.equal(EP.runtime.store.getMutableState().device.textScale, 110);
      assert.equal(EP.extractDevicePrefs(EP.runtime.store.getMutableState()).textScale, 110);
      assert.equal(attrs.get('data-text-scale'), '110');
      assert.equal(getMockEl('btn-text-scale-reset').textContent, '110%');
      assert.equal(getMockEl('btn-text-scale-reset').disabled, false);
      assert.equal(getMockEl('btn-text-scale-reset').classList.contains('is-custom'), true);
      assert.equal(EP.toggleTheme(), true);
      assert.equal(EP.toggleGrayscale(), true);
      const dev110 = JSON.parse(must(lsStore.get('ekagrapatta.v6.device')));
      assert.equal(dev110.theme, 'dark');
      assert.equal(dev110.grayscale, true);
      assert.equal(dev110.textScale, 110);

      // Upper bound clamps cleanly
      assert.equal(EP.stepTextScale(1), true);
      assert.equal(EP.runtime.store.getMutableState().device.textScale, 120);
      assert.equal(getMockEl('btn-text-scale-inc').disabled, true);
      assert.equal(EP.stepTextScale(1), false);

      // Lower bound clamps cleanly
      assert.equal(EP.setTextScale(90), true);
      assert.equal(getMockEl('btn-text-scale-dec').disabled, true);
      assert.equal(EP.stepTextScale(-1), false);

      // 3) Read-only blocks textScale changes and locks all 3 stepper buttons
      withReadOnly(() => {
        assert.equal(EP.setTextScale(100), false);
        assert.equal(EP.runtime.store.getMutableState().device.textScale, 90);
        assert.equal(getMockEl('btn-text-scale-inc').disabled, true);
        assert.equal(getMockEl('btn-text-scale-reset').disabled, true);
      });

      // 4) Strict v2 backup preserves explicit textScale
      const origConfirm = ctx.window.confirm;
      ctx.window.confirm = () => true;
      try {
        const v2Scale = JSON.stringify(EP.buildBackupPayload(EP.runtime.store.getMutableState()));
        assert.equal(await EP.applyBackupJsonText(v2Scale), true);
        assert.equal(EP.runtime.store.getMutableState().device.textScale, 90);
      } finally {
        ctx.window.confirm = origConfirm;
      }

      // Reset back to 100 removes data-text-scale & restores clean device prefs
      assert.equal(EP.setTextScale(100), true);
      assert.equal(attrs.has('data-text-scale'), false);
      assert.equal(EP.toggleTheme(), true);
      assert.equal(EP.toggleGrayscale(), true);
      const devReset = JSON.parse(must(lsStore.get('ekagrapatta.v6.device')));
      assert.equal(devReset.theme, 'light');
      assert.equal(devReset.grayscale, false);
      assert.equal(devReset.textScale, 100);
      EP.closeModal('settings-modal');
    } finally {
      rootEl.setAttribute = origSetAttr;
      rootEl.getAttribute = origGetAttr;
      rootEl.removeAttribute = origRemAttr;
    }

    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('42. Goal Manager & Manual Log read-only locks + ensureWritable parity on setSelectedGoalKind & toggleDomainPosture', () => {
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();

    const g0 = at(EP.runtime.store.getMutableState().goals, 0);
    const d0 = at(g0.domains, 0);
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: g0.id });
    EP.runtime.ui.setGoalManagerState({ creating: false });
    getMockEl('goal-manager-modal').hidden = false;

    try {
      withReadOnly(() => {
        EP.renderGoalManager(true);
        assert.equal(getMockEl('btn-gm-new').disabled, true);
        assert.equal(getMockEl('btn-gm-save').disabled, true);
        assert.equal(getMockEl('gm-edit-kind-goal').disabled, true);
        assert.equal(getMockEl('gm-edit-kind-track').disabled, true);
        assert.equal(getMockEl('gm-edit-name').readOnly, true);
        assert.equal(getMockEl('gm-edit-date').disabled, true);
        assert.equal(getMockEl('gm-add-domain-input').readOnly, true);
        assert.equal(getMockEl('btn-gm-add-domain').disabled, true);

        assert.equal(EP.setSelectedGoalKind('track'), false);
        assert.equal(g0.kind, 'goal');
        assert.equal(EP.toggleDomainPosture(g0.id, d0.id), false);
        assert.equal(d0.defaultPosture, 'seated');

        getMockEl('manual-log-modal').hidden = false;
        EP.renderManualLogModal();
        assert.equal(getMockEl('ml-minutes').readOnly, true);
        assert.equal(getMockEl('ml-intent').readOnly, true);
        assert.equal(getMockEl('ml-time').disabled, true);
        assert.equal(getMockEl('btn-ml-save').disabled, true);
        assert.equal(getMockEl('ml-goal-select').disabled, true);
        assert.equal(getMockEl('ml-posture-seated').disabled, true);
        EP.renderFloorAndStats();
        EP.renderGuardrails();
        assert.equal(getMockEl('btn-floor-inc').disabled, true);
        assert.equal(getMockEl('btn-toggle-nap').disabled, true);
        assert.equal(getMockEl('btn-posture-seated').disabled, true);
        assert.equal(getMockEl('btn-posture-pill').disabled, true);
        EP.runtime.ui.setSettingsUiState({ tab: 'prefs' });
        getMockEl('settings-modal').hidden = false;
        EP.renderSettingsModal();
        assert.equal(getMockEl('btn-voice-calm').disabled, true);
        assert.equal(getMockEl('chk-mod-posture').disabled, true);
        EP.setWorkspaceView('insights');
        EP.renderInsightsView();
        const staleBtnsRo = Array.from(getMockEl('ins-stale-list').querySelectorAll('[data-ins-focus-domain]'));
        assert.ok(staleBtnsRo.length >= 1);
        for (const sb of staleBtnsRo) {
          assert.equal(sb.disabled, sb.dataset['insFocusDomain'] !== EP.runtime.store.getMutableState().workspace.activeDomainId);
        }
        EP.setWorkspaceView('focus');
      });
    } finally {
      getMockEl('goal-manager-modal').hidden = true;
      getMockEl('manual-log-modal').hidden = true;
      getMockEl('settings-modal').hidden = true;
    }

    // Writable mode unlocks Goal Manager, posture pill & Manual Log controls cleanly; renderManualLogModal() is a no-op while hidden
    EP.renderGuardrails();
    assert.equal(getMockEl('btn-posture-pill').disabled, false);
    getMockEl('manual-log-modal').hidden = true;
    getMockEl('btn-ml-save').disabled = true;
    EP.renderManualLogModal();
    assert.equal(getMockEl('btn-ml-save').disabled, true);

    getMockEl('goal-manager-modal').hidden = false;
    EP.renderGoalManager(true);
    assert.equal(getMockEl('btn-gm-save').disabled, false);
    assert.equal(getMockEl('gm-edit-name').readOnly, false);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.toggleDomainPosture(g0.id, d0.id), true);
    assert.equal(d0.defaultPosture, 'standing');
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);
    getMockEl('goal-manager-modal').hidden = true;

    getMockEl('manual-log-modal').hidden = false;
    EP.renderManualLogModal();
    assert.equal(getMockEl('btn-ml-save').disabled, false);
    assert.equal(getMockEl('ml-minutes').readOnly, false);
    const mlOpt0 = getMockEl('ml-goal-select').children[0];
    const mlDom0 = getMockEl('ml-domain-chips').children[0];
    const mlRate0 = getMockEl('ml-rating-pills').children[0];
    EP.syncManualLogControls();
    assert.equal(getMockEl('ml-goal-select').children[0], mlOpt0);
    assert.equal(getMockEl('ml-domain-chips').children[0], mlDom0);
    assert.equal(getMockEl('ml-rating-pills').children[0], mlRate0);
    getMockEl('manual-log-modal').hidden = true;

    // Off-view Goal Manager mutation lazily marks 'focus' & 'insights' dirty (and 'plan' during live timer) instead of rendering hidden Focus DOM
    EP.setWorkspaceView('plan');
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.toggleDomainPosture(g0.id, d0.id), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);
    EP.setWorkspaceView('focus');
    EP.dispatchTimer('START');
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.toggleDomainPosture(g0.id, d0.id), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.timer.reset({ resetPhase: true });

    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });

  test('44. Multi-view shell architecture: lazy invalidateViews, WORKSPACE_VIEWS, unidirectional actions, getDayProjection, buildWorkspaceSnapshot & onBlockEvent', async () => {
    const s = EP.createDefaultState();
    const todayKey = EP.localDateKey();
    const nowMs = Date.now();
    const g0b = asGoal(at(s.goals, 0));
    g0b.targetDate = todayKey;
    g0b.phases = [{ id: phsId('phs_a'), name: 'Core Sprint', startDate: todayKey, endDate: EP.dateKeyOffset(todayKey, 7), focusNote: '' }];
    at(s.goals, 2).status = 'paused';
    at(s.goals, 2).pauseState = { pausedAt: nowMs - 86400000, resumeDate: todayKey, note: 'Pick up docs' };
    s.calendar = {
      [evtId('evt_m')]: { id: evtId('evt_m'), title: 'Exam Anchor', kind: 'anchor', timeMode: 'interval', startDate: todayKey, endDate: todayKey, startMin: 600, endMin: 720, recurrence: null, goalId: at(s.goals, 0).id, source: 'local', externalUid: null, sourceTag: null, updatedAt: nowMs }
    };
    const endAt = nowMs - 60000;
    s.days[todayKey] = EP.sanitizeDay({
      headline: 'Private day headline',
      blocks: [
        { id: 'blk_ins_1', kind: 'focus', state: 'inscribed', goalId: at(s.goals, 0).id, domainId: at(g0b.domains, 0).id, intent: 'Private secret intent', plannedMin: 25, startAt: endAt - 1500000, endAt, actualMin: 25, posture: 'seated', source: 'timer', rating: 5 },
        { id: 'blk_plan_1', kind: 'focus', state: 'bead', goalId: at(s.goals, 0).id, domainId: at(g0b.domains, 0).id, bucket: 'afternoon', plannedMin: 30, intent: 'Afternoon sketch' }
      ]
    });
    EP.runtime.store.setState(s);
    EP.runtime.noteRepo.reset({
      scratch: { key: 'scratch', body: 'Private scratch', updatedAt: Date.now() },
      [`goal:${at(s.goals, 0).id}`]: { key: `goal:${at(s.goals, 0).id}`, body: 'North Star strategy notes', updatedAt: Date.now() }
    });
    EP.runtime.store.setActiveDateKey(todayKey);

    // 1) getDayProjection surfaces summary, inscribed/planned blocks, calendar events & horizon cues
    const proj = EP.getDayProjection(EP.runtime.store.getMutableState(), todayKey);
    assert.equal(proj.summary.blocks, 1);
    assert.equal(proj.inscribedBlocks.length, 1);
    assert.equal(proj.plannedBlocks.length, 1);
    assert.equal(proj.events.length, 1);
    assert.equal(proj.cues.some((c) => c.kind === 'target' && c.goalId === at(s.goals, 0).id), true);
    assert.equal(proj.cues.some((c) => c.kind === 'phase' && c.phaseId === 'phs_a'), true);
    assert.equal(proj.cues.some((c) => c.kind === 'resume' && c.goalId === at(s.goals, 2).id), true);

    // 2) buildWorkspaceSnapshot strips private text by default and includes it only when opted in
    const safeSnap = EP.buildWorkspaceSnapshot(EP.runtime.store.getMutableState(), todayKey);
    assert.equal('headline' in safeSnap.today, false);
    assert.equal('intent' in at(safeSnap.blocks, 0), false);
    assert.equal('notesCount' in safeSnap, false);
    const fullSnap = EP.buildWorkspaceSnapshot(EP.runtime.store.getMutableState(), todayKey, { includePrivateText: true });
    assert.equal(fullSnap.today.headline, 'Private day headline');
    assert.equal(at(fullSnap.blocks, 0).intent, 'Private secret intent');
    assert.equal(fullSnap.notesCount, 2);

    // 3) View-scoped lazy invalidation, declarative revDeps & WORKSPACE_VIEWS switching (skips redundant render when clean)
    assert.ok(EP.WORKSPACE_VIEWS.focus && EP.WORKSPACE_VIEWS.insights && EP.WORKSPACE_VIEWS.plan);
    assert.equal(EP.WORKSPACE_VIEWS.plan.revDeps.includes('device'), false);
    assert.equal(EP.WORKSPACE_VIEWS.insights.revDeps.includes('calendar'), false);
    assert.equal(EP.WORKSPACE_VIEWS.focus.revDeps.includes('days'), true);
    EP.runtime.ui.setShellState({ activeView: 'focus' });
    EP.runtime.ui.clearAllDirtyViews();
    EP.markDependentViewsDirty(['calendar']);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), false);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), false);
    EP.renderActiveViewIf(['insights']);
    assert.equal(EP.runtime.ui.shellUi.activeView, 'focus');
    EP.setWorkspaceView('focus');
    EP.runtime.ui.clearAllDirtyViews();
    let insightsRenderCount = 0;
    const origInsRender = EP.WORKSPACE_VIEWS.insights.render;
    EP.WORKSPACE_VIEWS.insights.render = () => { insightsRenderCount += 1; origInsRender(); };
    try {
      EP.setWorkspaceView('insights'); // clean -> 0 renders
      assert.equal(insightsRenderCount, 0);
      EP.setWorkspaceView('focus');
      EP.invalidateViews(['insights']);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);
      EP.setWorkspaceView('insights'); // dirty -> 1 render + cleared
      assert.equal(insightsRenderCount, 1);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), false);
      EP.invalidateViews(['focus']);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
      EP.setWorkspaceView('focus');
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), false);
    } finally {
      EP.WORKSPACE_VIEWS.insights.render = origInsRender;
    }

    // 4) Unidirectional named actions (header, focus, guardrails, day headline) + zero view dirtying on CSS/audio device prefs
    EP.setWorkspaceView('plan');
    EP.runtime.ui.clearAllDirtyViews();
    const prevTheme = EP.runtime.store.getMutableState().device.theme;
    assert.equal(EP.toggleTheme(), true);
    assert.notEqual(EP.runtime.store.getMutableState().device.theme, prevTheme);
    assert.equal(EP.toggleGrayscale(), true);
    assert.equal(EP.runtime.store.getMutableState().device.grayscale, true);
    assert.equal(EP.toggleChime(), true);
    assert.equal(EP.setTextScale(110), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), false);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), false);
    EP.setTextScale(100);
    // Layout/module device prefs still dirty dependent inactive views
    const prevRailState = EP.runtime.store.getMutableState().device.railState;
    EP.setRailState(prevRailState === 'open' ? 'collapsed' : 'open');
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);
    EP.setRailState(prevRailState);
    EP.setWorkspaceView('focus');
    assert.equal(EP.setAutoRest(false), true);
    assert.equal(EP.runtime.store.getMutableState().config.autoRest, false);
    assert.equal(EP.setIntentText('Clean action intent'), true);
    assert.equal(EP.runtime.store.getMutableState().local.intentText, 'Clean action intent');
    assert.equal(EP.toggleFrictionRule(ruleId('bed_out'), true), true);
    assert.equal(must(EP.runtime.store.getMutableState().days[todayKey]).friction[ruleId('bed_out')], true);
    assert.equal(EP.toggleNapFree(), true);
    assert.equal(must(EP.runtime.store.getMutableState().days[todayKey]).napFree, false);
    assert.equal(EP.saveDayHeadlineText(todayKey, 'Saved via named action', true), true);
    assert.equal(must(EP.runtime.store.getMutableState().days[todayKey]).headline, 'Saved via named action');
    assert.equal(EP.saveActiveNoteDraft('Draft via action'), true);

    // 5) Decoupled block lifecycle hook fires on block:inscribed, block:rated & block:deleted + default Insights invalidation works in VM
    EP.setWorkspaceView('focus');
    EP.runtime.ui.clearAllDirtyViews();
    const events: Array<{ type: BlockLifecycleEventType; payload: BlockLifecyclePayload<BlockLifecycleEventType> }> = [];
    const off = EP.onBlockEvent((...args) => { events.push({ type: args[0], payload: args[1] }); });
    try {
      EP.logFocusBlock(todayKey, 25, false, { ts: nowMs, plannedMinutes: 25 });
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);
      EP.runtime.ui.clearAllDirtyViews();
      EP.setSessionRating(0, 4, todayKey);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);
      EP.runtime.ui.clearAllDirtyViews();
      const delTarget = at(EP.getInscribedFocusBlocks(EP.runtime.store.getMutableState().days[todayKey]), 0);
      const delRowKey = `${todayKey}:${delTarget.id}`;
      EP.handleSessionDeleteClick(0, delRowKey, todayKey); // arm
      EP.handleSessionDeleteClick(0, delRowKey, todayKey); // confirm
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);
    } finally {
      off();
    }
    assert.equal(events.length, 3);
    assert.equal(at(events, 0).type, 'block:inscribed');
    assert.equal(at(events, 1).type, 'block:rated');
    assert.equal((at(events, 1).payload as BlockLifecyclePayload<'block:rated'>).rating, 4);
    assert.equal(at(events, 2).type, 'block:deleted');
    assert.equal((at(events, 2).payload as BlockLifecyclePayload<'block:deleted'>).dateKey, todayKey);
    assert.equal(asInscribed((at(events, 2).payload as BlockLifecyclePayload<'block:deleted'>).block).actualMin, 25);

    // 5b) buildAllNotesMarkdown groups goal:<id> Strategy Notes under their parent Goal heading (not Other Notes)
    const mdAll = EP.buildAllNotesMarkdown(EP.runtime.store.getMutableState(), todayKey);
    assert.ok(mdAll.includes(`## ${at(EP.runtime.store.getMutableState().goals, 0).name}`));
    assert.ok(mdAll.includes('### Strategy Note\n\nNorth Star strategy notes'));
    assert.equal(mdAll.includes('## Other Notes'), false);

    // 6) Pass 1A UI Nits + Companion Track retirement folded:
    //    (a) Primary Goal remains activatable while Companion Track is active; Companion Track remains retirable once unfocused
    const track = at(EP.runtime.store.getMutableState().goals, 1);
    const priGoal = at(EP.runtime.store.getMutableState().goals, 0);
    assert.equal(EP.activateGoal(track.id, false), true);
    assert.equal(EP.runtime.store.getMutableState().workspace.activeGoalContextId, track.id);
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: priGoal.id });
    getMockEl('goal-manager-modal').hidden = false;
    EP.renderGoalManager(true);
    assert.equal(getMockEl('btn-gm-activate').hidden, false);
    assert.equal(EP.activateGoal(priGoal.id, false), true);
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: track.id });
    EP.renderGoalManager(true);
    assert.equal(getMockEl('btn-gm-archive').hidden, false);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.archiveSelectedGoal(), true);
    assert.equal(must(EP.runtime.store.getMutableState().goals.find((g) => g.id === track.id)).status, 'retired');
    assert.equal(EP.getActiveCompanionTracks(EP.runtime.store.getMutableState()).some((t) => t.id === track.id), false);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);
    getMockEl('goal-manager-modal').hidden = true;
    //    (b) Backup confirm message includes calendar event count when calendar is non-empty
    let confirmText = '';
    const origConfirm = ctx.window.confirm;
    ctx.window.confirm = (msg) => { confirmText = String(msg); return false; };
    try {
      await EP.applyBackupJsonText(JSON.stringify(EP.buildBackupPayload(EP.runtime.store.getMutableState())));
      assert.ok(confirmText.includes('1 calendar event'));
    } finally {
      ctx.window.confirm = origConfirm;
    }

    // (c) Live Focus context changes (selectDomain, setPosture, setIntentText) invalidate 'plan', and selectDomain/setPosture guard hidden Focus DOM off-view
    EP.runtime.store.setState(EP.createDefaultState());
    const todayP2 = EP.localDateKey();
    EP.runtime.store.setActiveDateKey(todayP2);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.setWorkspaceView('focus');
    EP.dispatchTimer('START');
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.setIntentText('Refining Pass 2', true), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.setPosture('standing'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    const otherDomP2 = at(at(EP.runtime.store.getMutableState().goals, 0).domains, 1);
    EP.setWorkspaceView('insights');
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.selectDomain(otherDomP2.id), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.setPosture('seated'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
    EP.runtime.timer.reset({ resetPhase: true });
    EP.setWorkspaceView('focus');

    // (d) handleSessionDeleteClick() blocks tap-1 arming in read-only mode
    const roDelDay = EP.runtime.store.getMutableState().days[todayP2] || (EP.runtime.store.getMutableState().days[todayP2] = EP.sanitizeDay({}));
    roDelDay.blocks.push({
      id: blkId('blk_ro_arm_p2'), kind: 'focus', state: 'inscribed',
      goalId: at(EP.runtime.store.getMutableState().goals, 0).id, domainId: at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0).id,
      intent: 'RO arm guard', posture: 'seated', bucket: null, plannedStartMin: null, plannedMin: 25,
      startAt: Date.now() - 25 * 60000, endAt: Date.now(), actualMin: 25, source: 'timer', rating: 4, ref: null
    });
    EP.clearSessionDeleteArm();
    withReadOnly(() => {
      EP.handleSessionDeleteClick(0, `${todayP2}:blk_ro_arm_p2`, todayP2);
      assert.equal(EP.runtime.ui.focusUi.confirmDeleteSessionKey, null);
    });

    // (e) moveScratchToActiveDomain() guards against concurrent scratch edits during async noteRepo.load(), and MD exports use getActiveDateKey()
    EP.openNotesDrawer('scratch');
    EP.runtime.noteRepo.save('scratch', 'Initial scratch line', true);
    const destKeyP2 = `domain:${EP.runtime.store.getMutableState().workspace.activeDomainId}`;
    const origLoadP2 = EP.runtime.noteRepo.load;
    EP.runtime.noteRepo.load = async (k) => {
      if (k === destKeyP2) {
        EP.runtime.noteRepo.save('scratch', 'Initial scratch line + typed mid-load', true);
      }
      return origLoadP2(k);
    };
    try {
      await EP.moveScratchToActiveDomain();
      assert.equal(EP.runtime.noteRepo.getCached('scratch')?.body, 'Initial scratch line + typed mid-load');
      assert.equal(getMockEl('notes-textarea').readOnly, false);
      const actKeyP2 = EP.runtime.store.getActiveDateKey();
      await EP.exportCurrentNoteMd();
      assert.ok(getMockEl('toast').textContent.includes(`ekagrapatta-scratchpad-${actKeyP2}.md`));
      assert.equal(await EP.exportAllNotesMd(), true);
      assert.ok(getMockEl('toast').textContent.includes(`ekagrapatta-all-notes-${actKeyP2}.md`));
      assert.ok(EP.buildAllNotesMarkdown(EP.runtime.store.getMutableState()).includes(`(${actKeyP2})`));
    } finally {
      EP.runtime.noteRepo.load = origLoadP2;
      EP.closeModal('notes-drawer');
    }

    // (f) Pass 3: missing-ID rejection in openGoalPhaseEditor() & openRhythmSeasonForm(), off-view syncFocusIfActive() in Settings & Goal Manager, getVisibleFocusables() a[href]/[tabindex="0"], and Settings rhythm focus preservation
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.setActiveDateKey(todayP2);
    EP.runtime.ui.setGoalManagerState({ selectedGoalId: at(EP.runtime.store.getMutableState().goals, 0).id });
    EP.runtime.ui.setGoalManagerState({ phaseFormOpen: false });
    assert.equal(EP.openGoalPhaseEditor(phsId('phase_missing_id')), false);
    assert.equal(EP.runtime.ui.gm.phaseFormOpen, false);
    EP.runtime.ui.setSettingsUiState({ seasonFormOpen: false });
    assert.equal(EP.openRhythmSeasonForm(seaId('season_missing_id')), false);
    assert.equal(EP.runtime.ui.settingsUi.seasonFormOpen, false);

    // Off-view Settings & Goal Manager mutations lazily mark 'focus' dirty
    EP.setWorkspaceView('plan');
    EP.runtime.ui.clearAllDirtyViews();
    EP.setRailState('open');
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.setRestRatingPrompt(false), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.setDesignCraft('atmosphere', false), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.mutateRestActivities((list) => [...list, { id: restId('p3_rit'), title: 'Look Far', desc: '' }]), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    EP.runtime.ui.clearAllDirtyViews();
    assert.equal(EP.applyFrictionPreset('direct'), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    EP.runtime.ui.clearAllDirtyViews();
    EP.ensureModalMounted('goal-manager-modal');
    getMockEl('gm-add-domain-input').value = 'Pass 3 Domain';
    EP.addDomainToSelectedGoal();
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    const renDomP3 = at(at(EP.runtime.store.getMutableState().goals, 0).domains, 0);
    const origGmQueryP3 = getMockEl('gm-domain-list').querySelector;
    const renInpP3 = makeEl('', 'INPUT');
    renInpP3.value = 'Pass 3 Renamed';
    getMockEl('gm-domain-list').querySelector = (sel) => (sel.includes('data-gm-rename-input') ? renInpP3 : null);
    try {
      EP.runtime.ui.clearAllDirtyViews();
      EP.saveDomainRename(renDomP3.id);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    } finally {
      getMockEl('gm-domain-list').querySelector = origGmQueryP3;
    }
    EP.runtime.ui.clearAllDirtyViews();
    getMockEl('gm-new-name').value = 'Pass 3 Goal';
    getMockEl('gm-new-date').value = '';
    getMockEl('gm-new-domain').value = 'Core';
    getMockEl('gm-new-tentative').value = '';
    assert.equal(EP.createGoalFromModal(), true);
    assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('focus'), true);
    EP.setWorkspaceView('focus');

    // getVisibleFocusables() includes a[href] and [tabindex="0"]
    const trapHost = makeEl('p3-trap-host', 'DIV');
    const trapLink = makeEl('', 'A');
    trapLink.setAttribute('href', '#guide');
    trapLink.offsetParent = trapHost;
    const trapDiv = makeEl('', 'DIV');
    trapDiv.setAttribute('tabindex', '0');
    trapDiv.offsetParent = trapHost;
    const trapPlainA = makeEl('', 'A');
    trapPlainA.offsetParent = trapHost;
    trapHost.append(trapLink, trapDiv, trapPlainA);
    const trapList = EP.getVisibleFocusables(asRaw<ParentNode>(trapHost));
    assert.equal(trapList.includes(asRaw<HTMLElement>(trapLink)), true);
    assert.equal(trapList.includes(asRaw<HTMLElement>(trapDiv)), true);
    assert.equal(trapList.includes(asRaw<HTMLElement>(trapPlainA)), false);

    // Settings floor-mode steppers and weekday chips preserve focus across re-renders
    EP.runtime.ui.setSettingsUiState({ tab: 'prefs' });
    getMockEl('settings-modal').hidden = false;
    EP.renderSettingsModal();
    const stdPlusBtn = getMockEl('settings-floor-modes-grid').querySelector('[data-floor-mode-step="standard"][data-floor-step-delta="1"]');
    assert.ok(stdPlusBtn);
    ctx.document.activeElement = stdPlusBtn;
    assert.equal(EP.stepDefaultFloorMode('standard', 1), true);
    const stdPlusAfter = getMockEl('settings-floor-modes-grid').querySelector('[data-floor-mode-step="standard"][data-floor-step-delta="1"]');
    assert.ok(stdPlusAfter);
    assert.equal(must(stdPlusAfter).focused, true);
    const monChip = getMockEl('settings-week-rhythm-grid').querySelector('[data-floor-week-day="1"]');
    assert.ok(monChip);
    ctx.document.activeElement = monChip;
    assert.equal(EP.cycleDefaultWeekdayMode('1'), true);
    const monChipAfter = getMockEl('settings-week-rhythm-grid').querySelector('[data-floor-week-day="1"]');
    assert.ok(monChipAfter);
    assert.equal(must(monChipAfter).focused, true);
    ctx.document.activeElement = null;
    getMockEl('settings-modal').hidden = true;

    // Runtime-checked eager & modal-scoped DOM getters fail loud on unmounted modals, missing IDs, and wrong tags
    const errMsg = (err: unknown): string => (err && typeof err === 'object' && 'message' in err) ? String(err.message) : String(err);
    const errName = (err: unknown): string => (err && typeof err === 'object' && 'name' in err) ? String(err.name) : '';
    const mlDomTest = EP.modalDom('manual-log-modal');
    const notesDomTest = EP.modalDom('notes-drawer');
    EP.resetMountedModals();
    assert.throws(() => notesDomTest.byTextArea('notes-textarea'), (err) => /Missing lazy DOM element: #notes-textarea \(modal #notes-drawer not mounted\)/.test(errMsg(err)));
    assert.throws(() => notesDomTest.setActiveTab('tab-notes-scratch', true), (err) => /Missing lazy DOM element: #tab-notes-scratch \(modal #notes-drawer not mounted\)/.test(errMsg(err)));
    EP.ensureModalMounted('manual-log-modal');
    EP.ensureModalMounted('notes-drawer');
    assert.equal(EP.byId('clock-display'), getMockEl('clock-display'));
    assert.equal(EP.byInput('input-intent'), getMockEl('input-intent'));
    assert.equal(EP.bySelect('dl-bucket-select'), getMockEl('dl-bucket-select'));
    assert.equal(mlDomTest.bySelect('ml-goal-select'), getMockEl('ml-goal-select'));
    assert.equal(notesDomTest.byTextArea('notes-textarea'), getMockEl('notes-textarea'));
    notesDomTest.setActiveTab('tab-notes-scratch', true);
    assert.equal(getMockEl('tab-notes-scratch').getAttribute('aria-selected'), 'true');
    assert.equal(EP.byButton('btn-theme'), getMockEl('btn-theme'));
    assert.throws(() => EP.byId(unsafeEagerDomId('nonexistent-dom-id')), (err) => /Missing required DOM element: #nonexistent-dom-id/.test(errMsg(err)));
    assert.throws(() => EP.byInput(unsafeInputId('btn-theme')), (err) => errName(err) === 'TypeError' && /expected <input>, got <button>/.test(errMsg(err)));
    assert.throws(() => EP.byButton(unsafeButtonId('input-intent')), (err) => errName(err) === 'TypeError' && /expected <button>, got <input>/.test(errMsg(err)));
    assert.throws(() => EP.bySelect(unsafeSelectId('clock-display')), (err) => errName(err) === 'TypeError' && /expected <select>, got <div>/.test(errMsg(err)));
    assert.throws(() => notesDomTest.byTextArea(unsafeNotesTextAreaId('btn-theme')), (err) => errName(err) === 'TypeError' && /expected <textarea>, got <button>/.test(errMsg(err)));

    // Runtime-checked optional lookup (byIdOrNullAs) returns null on missing ID or tag mismatch
    assert.equal(EP.byIdOrNullAs('notes-textarea', ctx.HTMLTextAreaElement), getMockEl('notes-textarea'));
    assert.equal(EP.byIdOrNullAs('btn-theme', ctx.HTMLTextAreaElement), null);
    assert.equal(EP.byIdOrNullAs(unsafeDomId('nonexistent-dom-id'), ctx.HTMLButtonElement), null);

    // el() skips undefined dataset keys (no "undefined" string coercion), supports numeric values, and typed getData/setData/delData round-trip cleanly
    const probeBtn = EP.el('button', { type: 'button', disabled: true, dataset: { goalId: 'yes', sessionIdx: 3, domainId: undefined }, 'aria-pressed': 'true' }, 'Go');
    assert.equal(probeBtn.type, 'button');
    assert.equal(probeBtn.disabled, true);
    assert.equal(EP.getData(probeBtn, 'goalId'), 'yes');
    assert.equal(EP.getData(probeBtn, 'sessionIdx'), '3');
    assert.equal(Object.prototype.hasOwnProperty.call(probeBtn.dataset, 'domainId'), false);
    EP.setData(probeBtn, 'vt', 'layout');
    assert.equal(EP.getData(probeBtn, 'vt'), 'layout');
    EP.delData(probeBtn, 'vt');
    assert.equal(EP.getData(probeBtn, 'vt'), undefined);
    assert.equal(probeBtn.getAttribute('aria-pressed'), 'true');
    const probeLink = EP.el('a', { href: 'blob:test', download: 'ep.json' }, 'DL');
    assert.equal(probeLink.href, 'blob:test');
    assert.equal(probeLink.download, 'ep.json');

    // Centralized composition root wireAppHooks() is idempotent and routes timer/engine UI cues cleanly via TimerHooks
    EP.wireAppHooks();
    assert.equal(EP.takeStandaloneRest(), true);
    EP.setRestActivityDone(true);
    assert.equal(getMockEl('rest-featured-box').classList.contains('is-done'), true);
    EP.setRestActivityDone(false);
    assert.equal(getMockEl('rest-featured-box').classList.contains('is-done'), false);
    assert.equal(EP.returnToFocusView(), true);

    // Runtime-checked event wrappers (onInput/onChange/onSelectChange & createModalBinder) enforce element tags
    const notesBinderTest = EP.createModalBinder('notes-drawer', () => undefined);
    assert.throws(() => EP.onInput(unsafeInputId('btn-theme'), () => {}), (err) => errName(err) === 'TypeError' && /expected <input>, got <button>/.test(errMsg(err)));
    assert.throws(() => notesBinderTest.onTextAreaInput(unsafeNotesTextAreaId('input-intent'), () => {}), (err) => errName(err) === 'TypeError' && /expected <textarea>, got <input>/.test(errMsg(err)));
    assert.throws(() => EP.onChange(unsafeInputId('dl-bucket-select'), () => {}), (err) => errName(err) === 'TypeError' && /expected <input>, got <select>/.test(errMsg(err)));
    assert.throws(() => EP.onSelectChange(unsafeSelectId('input-intent'), () => {}), (err) => errName(err) === 'TypeError' && /expected <select>, got <input>/.test(errMsg(err)));

    // Validated DOM extractors reject malformed dates & malformed/whitespace entity IDs
    const dateProbe = makeEl('', 'DIV');
    dateProbe.setAttribute('data-plan-date', '2026-12-27');
    dateProbe.setAttribute('data-open-plan-date', '2026-02-30');
    dateProbe.setAttribute('data-goal-id', 'goal_probe');
    dateProbe.setAttribute('data-domain-id', '  goal bad  ');
    dateProbe.setAttribute('data-dl-bead-id', 'goal:bad/id');
    dateProbe.setAttribute('data-dl-pin-id', 'g'.repeat(49));
    const dateProbeEl = asRaw<HTMLElement>(dateProbe);
    assert.equal(EP.dataDateKey(dateProbeEl, 'planDate'), '2026-12-27');
    assert.equal(EP.dataDateKey(dateProbeEl, 'openPlanDate'), null);
    assert.equal(EP.attrDateKey(dateProbeEl, 'data-plan-date'), '2026-12-27');
    assert.equal(EP.attrDateKey(dateProbeEl, 'data-open-plan-date'), null);
    assert.equal(EP.dataId<GoalId>(dateProbeEl, 'goalId'), 'goal_probe');
    assert.equal(EP.dataId<GoalId>(dateProbeEl, 'domainId'), null);
    assert.equal(EP.dataId<GoalId>(dateProbeEl, 'dlBeadId'), null);
    assert.equal(EP.dataId<GoalId>(dateProbeEl, 'dlPinId'), null);
    assert.equal(EP.dataId<GoalId>(dateProbeEl, 'dlLoadId'), null);
    assert.equal(EP.attrId<GoalId>(dateProbeEl, 'data-goal-id'), 'goal_probe');
    assert.equal(EP.attrId<GoalId>(dateProbeEl, 'data-domain-id'), null);
    assert.equal(EP.attrId<GoalId>(dateProbeEl, 'data-dl-bead-id'), null);
    assert.equal(EP.attrId<GoalId>(dateProbeEl, 'data-dl-pin-id'), null);
    assert.equal(EP.attrId<GoalId>(dateProbeEl, 'data-missing'), null);
    assert.equal(EP.isValidEntityId('dom_ok-1'), true);
    assert.equal(EP.isValidEntityId(' '), false);
    assert.equal(EP.parseEntityId<GoalId>('goal_1'), 'goal_1');
    assert.equal(EP.parseEntityId<GoalId>('bad id'), null);

    // parseNoteKey() & branded NoteRepo NoteKey round-trips
    assert.equal(EP.parseNoteKey('scratch'), 'scratch');
    assert.equal(EP.parseNoteKey('diary:2026-12-27'), 'diary:2026-12-27');
    assert.equal(EP.parseNoteKey('diary:2026-02-30'), null);
    assert.equal(EP.parseNoteKey('domain:bad id'), null);
    const rtNoteKey = must(EP.parseNoteKey('diary:2026-12-27'));
    assert.equal(EP.runtime.noteRepo.save(rtNoteKey, 'Nominal NoteKey round-trip', true), true);
    assert.equal(EP.runtime.noteRepo.hasKey(rtNoteKey), true);
    assert.equal(EP.runtime.noteRepo.getCached(rtNoteKey)?.body, 'Nominal NoteKey round-trip');
    EP.runtime.noteRepo.deleteMany([rtNoteKey]);
    assert.equal(EP.runtime.noteRepo.hasKey(rtNoteKey), false);

    // Uniform *With<R> mutation lanes pass mutable draft: WorkspaceState & return discriminated MutateResult<R>
    const dayRes = EP.runtime.storage.mutateDayWith(iso('2026-12-20'), (day, read) => { assert.equal(typeof read.config.focusMin, 'number'); day.napFree = true; return 42; });
    assert.equal(dayRes.mutated, true);
    assert.equal(dayRes.value, 42);
    const goalRes = EP.runtime.storage.mutateGoalsWith((draft) => draft.goals.length, { goalId: at(EP.runtime.store.getMutableState().goals, 0).id });
    assert.equal(goalRes.mutated, true);
    assert.equal(goalRes.value, EP.runtime.store.getMutableState().goals.length);
    const cfgRes = EP.runtime.storage.mutateConfigWith((draft) => draft.config.focusMin);
    assert.equal(cfgRes.mutated, true);
    assert.equal(cfgRes.value, EP.runtime.store.getMutableState().config.focusMin);
    const wsRes = EP.runtime.storage.mutateWorkspaceWith((draft) => draft.workspace.activeGoalContextId);
    assert.equal(wsRes.mutated, true);
    const devRes = EP.runtime.storage.mutateDeviceWith((draft) => draft.device.theme);
    assert.equal(devRes.mutated, true);
    const locRes = EP.runtime.storage.mutateLocalWith((draft) => draft.local.posture);
    assert.equal(locRes.mutated, true);
    const calRes = EP.runtime.storage.mutateCalendarWith((draft) => Object.keys(draft.calendar).length, { calendarId: evtId('evt_noop_probe') });
    assert.equal(calRes.mutated, true);
    // Dedicated pre-hydration boot setter updates device prefs without exposing mutable state
    EP.initBootDevicePrefs({ theme: 'dark', grayscale: true, textScale: 110 });
    assert.equal(EP.runtime.store.getMutableState().device.theme, 'dark');
    assert.equal(EP.runtime.store.getMutableState().device.grayscale, true);
    assert.equal(EP.runtime.store.getMutableState().device.textScale, 110);
    withReadOnly(() => {
      const roDay = EP.runtime.storage.mutateDayWith(iso('2026-12-20'), () => 99);
      assert.equal(roDay.mutated, false);
      assert.equal(roDay.value, undefined);
      const roGoal = EP.runtime.storage.mutateGoalsWith(() => 'blocked', { goalId: at(EP.runtime.store.getMutableState().goals, 0).id });
      assert.equal(roGoal.mutated, false);
      assert.equal(roGoal.value, undefined);
      const roDev = EP.runtime.storage.mutateDeviceWith(() => 'blocked');
      assert.equal(roDev.mutated, false);
      assert.equal(roDev.value, undefined);
      const roLoc = EP.runtime.storage.mutateLocalWith(() => 'blocked');
      assert.equal(roLoc.mutated, false);
      assert.equal(roLoc.value, undefined);
    });

    // Exception atomicity: throwing halfway through any lane mutator rolls back liveState cleanly without bumping clock.seq or revs
    const seqBeforeThrow = EP.runtime.store.getMutableState().clock.seq;
    const devRevBefore = EP.runtime.storage.getRev('device');
    const cfgRevBefore = EP.runtime.storage.getRev('config');
    const wsRevBefore = EP.runtime.storage.getRev('workspace');
    const dayRevBefore = EP.runtime.storage.getRev('days');
    const goalsRevBefore = EP.runtime.storage.getRev('goals');
    const calRevBefore = EP.runtime.storage.getRev('calendar');
    const locRevBefore = EP.runtime.storage.getRev('local');
    const prevAtomTheme = EP.runtime.store.getMutableState().device.theme;
    const prevIntent = EP.runtime.store.getMutableState().local.intentText;
    const prevFocusMin = EP.runtime.store.getMutableState().config.focusMin;
    const prevActiveGoalId = EP.runtime.store.getMutableState().workspace.activeGoalContextId;
    const prevGoalName = at(EP.runtime.store.getMutableState().goals, 0).name;
    const atomDayKey = iso('2026-12-21');
    const atomEvtId = evtId('evt_atom_throw');
    assert.equal(EP.runtime.store.getMutableState().days[atomDayKey], undefined);
    assert.equal(EP.runtime.store.getMutableState().calendar[atomEvtId], undefined);

    assert.throws(() => {
      EP.runtime.storage.mutateDevice((draft) => {
        draft.device.theme = prevAtomTheme === 'dark' ? 'light' : 'dark';
        throw new Error('boom-device');
      });
    }, /boom-device/);
    assert.equal(EP.runtime.store.getMutableState().device.theme, prevAtomTheme);
    assert.equal(EP.runtime.storage.getRev('device'), devRevBefore);

    assert.throws(() => {
      EP.runtime.storage.mutateLocal((draft) => {
        draft.local.intentText = 'half-written-intent';
        throw new Error('boom-local');
      });
    }, /boom-local/);
    assert.equal(EP.runtime.store.getMutableState().local.intentText, prevIntent);
    assert.equal(EP.runtime.storage.getRev('local'), locRevBefore);

    assert.throws(() => {
      EP.runtime.storage.mutateConfig((draft) => {
        draft.config.focusMin = 99;
        throw new Error('boom-config');
      });
    }, /boom-config/);
    assert.equal(EP.runtime.store.getMutableState().config.focusMin, prevFocusMin);
    assert.equal(EP.runtime.storage.getRev('config'), cfgRevBefore);

    assert.throws(() => {
      EP.runtime.storage.mutateWorkspace((draft) => {
        draft.workspace.activeGoalContextId = at(EP.runtime.store.getMutableState().goals, 1).id;
        throw new Error('boom-workspace');
      });
    }, /boom-workspace/);
    assert.equal(EP.runtime.store.getMutableState().workspace.activeGoalContextId, prevActiveGoalId);
    assert.equal(EP.runtime.storage.getRev('workspace'), wsRevBefore);

    assert.throws(() => {
      EP.runtime.storage.mutateDay(atomDayKey, (day) => {
        day.headline = 'Partial write';
        throw new Error('boom-day');
      });
    }, /boom-day/);
    assert.equal(EP.runtime.store.getMutableState().days[atomDayKey], undefined);
    assert.equal(EP.runtime.storage.getRev('days'), dayRevBefore);

    assert.throws(() => {
      EP.runtime.storage.mutateGoals((draft) => {
        at(draft.goals, 0).name = 'Half-mutated Goal';
        throw new Error('boom-goals');
      }, { goalId: at(EP.runtime.store.getMutableState().goals, 0).id });
    }, /boom-goals/);
    assert.equal(at(EP.runtime.store.getMutableState().goals, 0).name, prevGoalName);
    assert.equal(EP.runtime.storage.getRev('goals'), goalsRevBefore);

    assert.throws(() => {
      EP.runtime.storage.mutateCalendar((draft) => {
        draft.calendar[atomEvtId] = {
          id: atomEvtId, title: 'Half Event', kind: 'anchor', timeMode: 'allDay',
          startDate: atomDayKey, endDate: atomDayKey, startMin: null, endMin: null,
          recurrence: null, goalId: null, source: 'local', externalUid: null, sourceTag: null, updatedAt: Date.now()
        };
        throw new Error('boom-cal');
      }, { calendarId: atomEvtId });
    }, /boom-cal/);
    assert.equal(EP.runtime.store.getMutableState().calendar[atomEvtId], undefined);
    assert.equal(EP.runtime.storage.getRev('calendar'), calRevBefore);

    // Key-isolated mutateGoal & mutateCalendarEvent: O(1) rollback on throw, missing-ID & undefined no-op safety
    const g0Id = at(EP.runtime.store.getMutableState().goals, 0).id;
    assert.throws(() => {
      EP.runtime.storage.mutateGoal(g0Id, (g) => {
        g.name = 'Half-mutated Single Goal';
        throw new Error('boom-single-goal');
      });
    }, /boom-single-goal/);
    assert.equal(at(EP.runtime.store.getMutableState().goals, 0).name, prevGoalName);
    assert.equal(EP.runtime.storage.getRev('goals'), goalsRevBefore);
    assert.equal(EP.runtime.storage.mutateGoal(goalId('goal_nonexistent_atom'), () => {}), false);
    assert.equal(EP.runtime.storage.getRev('goals'), goalsRevBefore);

    assert.throws(() => {
      EP.runtime.storage.mutateCalendarEvent(atomEvtId, () => { throw new Error('boom-single-evt'); });
    }, /boom-single-evt/);
    assert.equal(EP.runtime.storage.mutateCalendarEvent(atomEvtId, () => undefined), false);
    assert.equal(EP.runtime.storage.mutateCalendarEvent(atomEvtId, () => null), false);
    assert.equal(EP.runtime.store.getMutableState().calendar[atomEvtId], undefined);
    assert.equal(EP.runtime.storage.getRev('calendar'), calRevBefore);

    // No-target calls (mutated: false) also roll back any partial RAM edits cleanly
    const noopGoalRes = EP.runtime.storage.mutateGoalsWith((draft) => { at(draft.goals, 0).name = 'No-Target Leak'; return 'x'; }, {});
    assert.equal(noopGoalRes.mutated, false);
    assert.equal(at(EP.runtime.store.getMutableState().goals, 0).name, prevGoalName);
    const noopCalRes = EP.runtime.storage.mutateCalendarWith((draft) => {
      draft.calendar[atomEvtId] = {
        id: atomEvtId, title: 'No-Target Event', kind: 'anchor', timeMode: 'allDay',
        startDate: atomDayKey, endDate: atomDayKey, startMin: null, endMin: null,
        recurrence: null, goalId: null, source: 'local', externalUid: null, sourceTag: null, updatedAt: Date.now()
      };
      return 'x';
    }, {});
    assert.equal(noopCalRes.mutated, false);
    assert.equal(EP.runtime.store.getMutableState().calendar[atomEvtId], undefined);
    assert.equal(EP.runtime.store.getMutableState().clock.seq, seqBeforeThrow);

    // R-2: Stale mlUi.goalId pointing to a completed/archived goal falls back cleanly in saveManualLog() and chip click
    const mlGoalStale = at(EP.runtime.store.getMutableState().goals, 1);
    EP.openManualLogModal(atomDayKey);
    EP.runtime.ui.setManualLogTarget({ goalId: mlGoalStale.id });
    EP.runtime.ui.setManualLogTarget({ domainId: at(mlGoalStale.domains, 0).id });
    EP.runtime.storage.mutateGoal(mlGoalStale.id, (g) => { g.status = 'completed'; g.closedAt = Date.now(); }, { immediate: true });
    EP.renderManualLogModal();
    const activeFallbackGoalId = must(EP.runtime.store.getMutableState().workspace.activeGoalContextId);
    assert.equal(getMockEl('ml-goal-select').value, activeFallbackGoalId);
    getMockEl('ml-minutes').value = '25';
    getMockEl('ml-time').value = '12:00';
    EP.saveManualLog();
    const mlBlocks = EP.runtime.store.getMutableState().days[atomDayKey]?.blocks || [];
    const lastMlBlk = mlBlocks[mlBlocks.length - 1];
    assert.ok(lastMlBlk && lastMlBlk.kind === 'focus' && lastMlBlk.goalId === activeFallbackGoalId);

    // Pass 2 (va171): Synchronous + batchUiUpdates() reactive render contract, promoted shell surfaces (voice + design-craft), skipActiveViewRender & single-render action parity
    EP.setWorkspaceView('focus');
    EP.runtime.ui.clearAllDirtyViews();
    let focusRenderSpy = 0;
    const origFocusRender = EP.WORKSPACE_VIEWS.focus.render;
    EP.WORKSPACE_VIEWS.focus.render = () => { focusRenderSpy += 1; origFocusRender(); };
    try {
      EP.batchUiUpdates(() => {
        EP.runtime.storage.mutateDay(atomDayKey, (d) => { d.headline = 'Coalesced 1'; });
        EP.runtime.storage.mutateDay(atomDayKey, (d) => { d.headline = 'Coalesced 2'; });
        EP.runtime.storage.mutateConfig((draft) => { draft.config.autoRest = !draft.config.autoRest; });
      });
      assert.equal(focusRenderSpy, 1);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);

      focusRenderSpy = 0;
      EP.runtime.ui.clearAllDirtyViews();
      EP.runtime.storage.mutateDay(atomDayKey, (d) => { d.headline = 'Silent headline edit'; }, { skipActiveViewRender: true });
      assert.equal(focusRenderSpy, 0);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);

      // setAppVoice() promotes voice into REACTIVE_SURFACES and renders Focus workspace exactly once (no renderAll double-render)
      focusRenderSpy = 0;
      EP.runtime.ui.clearAllDirtyViews();
      const origVoice = EP.runtime.store.getState().config.voice;
      const nextVoice = origVoice === 'direct' ? 'calm' : 'direct';
      EP.setAppVoice(nextVoice);
      assert.equal(focusRenderSpy, 1);
      assert.equal(getMockEl('rail-title').textContent, EP.getVoiceCopy(nextVoice).railTitle);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('plan'), true);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), true);
      EP.setAppVoice(origVoice);

      // setDesignCraft() updates html.fx-* classes via REACTIVE_SURFACES and renders Focus workspace exactly once
      focusRenderSpy = 0;
      const origAtm = EP.getDesignCraft(EP.runtime.store.getState()).atmosphere;
      assert.equal(EP.setDesignCraft('atmosphere', !origAtm), true);
      assert.equal(focusRenderSpy, 1);
      assert.equal(ctx.document.documentElement.classList.contains('fx-atmosphere'), !origAtm);
      assert.equal(EP.setDesignCraft('atmosphere', origAtm), true);

      // Goal Manager createGoalFromModal() + deleteSelectedGoal() render Focus & GM cleanly in one coalesced pass with synced inputs
      EP.openGoalManager();
      let gmListReplaces = 0;
      const gmListEl = getMockEl('gm-goal-list');
      const origGmReplace = gmListEl.replaceChildren.bind(gmListEl);
      gmListEl.replaceChildren = (...nodes) => { gmListReplaces += 1; origGmReplace(...nodes); };
      try {
        EP.runtime.ui.setGoalManagerState({ creating: true, newKind: 'goal' });
        getMockEl('gm-new-name').value = 'Reactive Once Goal';
        getMockEl('gm-new-date').value = '';
        getMockEl('gm-new-domain').value = 'Deep Work';
        getMockEl('gm-new-tentative').value = '';
        focusRenderSpy = 0;
        gmListReplaces = 0;
        assert.equal(EP.createGoalFromModal(), true);
        assert.equal(focusRenderSpy, 1, 'createGoalFromModal must render active Focus view exactly once');
        assert.equal(gmListReplaces, 1, 'createGoalFromModal must render open Goal Manager exactly once');
        assert.equal(getMockEl('gm-edit-name').value, 'Reactive Once Goal', 'createGoalFromModal must sync edit inputs on the single reactive pass');

        assert.equal(EP.archiveSelectedGoal(), true);
        assert.equal(EP.deleteSelectedGoal(), false); // arm delete
        focusRenderSpy = 0;
        gmListReplaces = 0;
        assert.equal(EP.deleteSelectedGoal(), true);
        assert.equal(focusRenderSpy, 1, 'deleteSelectedGoal must render active Focus view exactly once');
        assert.equal(gmListReplaces, 1, 'deleteSelectedGoal must render open Goal Manager exactly once');
        const curStateAfterDel = EP.runtime.store.getState();
        const activeAfterDel = curStateAfterDel.goals.find((g) => g.id === curStateAfterDel.workspace.activeGoalContextId) || curStateAfterDel.goals[0];
        assert.equal(getMockEl('gm-edit-name').value, must(activeAfterDel).name, 'deleteSelectedGoal must sync active goal name into inputs on the single reactive pass');
      } finally {
        gmListEl.replaceChildren = origGmReplace;
        EP.closeModal('goal-manager-modal');
      }

      focusRenderSpy = 0;
      EP.runtime.ui.clearAllDirtyViews();
      EP.toggleChime();
      assert.equal(focusRenderSpy, 0);
      assert.equal(EP.runtime.ui.shellUi.dirtyViews.has('insights'), false);
    } finally {
      EP.WORKSPACE_VIEWS.focus.render = origFocusRender;
    }

    EP.runtime.ui.setShellState({ activeView: 'focus', focusMode: true });
    assert.equal(EP.runtime.ui.shellUi.focusMode, true);
    EP.runtime.ui.setShellState({ activeView: 'plan' });
    assert.equal(EP.runtime.ui.shellUi.focusMode, false);

    // K21: Changing Insights range or domainScope clears stale pinnedBaseKey / pinnedRhythmKey / selectedHeatKey
    EP.runtime.ui.setInsightsFilters({ range: '90d', pinnedBaseKey: todayKey, pinnedRhythmKey: '9', selectedHeatKey: todayKey });
    EP.runtime.ui.setInsightsFilters({ range: '7d' });
    assert.equal(EP.runtime.ui.insightsUi.pinnedBaseKey, null);
    assert.equal(EP.runtime.ui.insightsUi.pinnedRhythmKey, null);
    EP.runtime.ui.setInsightsFilters({ pinnedBaseKey: todayKey, selectedHeatKey: todayKey });
    EP.runtime.ui.setInsightsFilters({ domainScope: 'active' });
    assert.equal(EP.runtime.ui.insightsUi.pinnedBaseKey, null);
    assert.equal(EP.runtime.ui.insightsUi.selectedHeatKey, null);
    EP.runtime.ui.setShellState({ focusMode: true });
    assert.equal(EP.runtime.ui.shellUi.focusMode, false);
    EP.runtime.ui.setShellState({ activeView: 'focus' });

    EP.runtime.ui.setInsightsFilters({ range: '30d', pinnedRhythmKey: 'h9', heatSpan: 90, selectedHeatKey: atomDayKey });
    assert.equal(EP.runtime.ui.insightsUi.pinnedRhythmKey, 'h9');
    assert.equal(EP.runtime.ui.insightsUi.selectedHeatKey, atomDayKey);
    EP.runtime.ui.setInsightsFilters({ range: '7d' });
    assert.equal(EP.runtime.ui.insightsUi.pinnedRhythmKey, null);
    EP.runtime.ui.setInsightsFilters({ heatSpan: 30 });
    assert.equal(EP.runtime.ui.insightsUi.selectedHeatKey, null);

    EP.runtime.ui.setSettingsUiState({ tab: 'prefs', cuesOpen: true, editingRuleId: at(EP.getFrictionRules(EP.runtime.store.getMutableState()), 0).id });
    EP.runtime.ui.setSettingsUiState({ cuesOpen: false });
    assert.equal(EP.runtime.ui.settingsUi.editingRuleId, null);

    EP.runtime.ui.setGoalManagerState({ selectedGoalId: at(EP.runtime.store.getMutableState().goals, 0).id, pauseOpen: true, confirmDeleteId: at(EP.runtime.store.getMutableState().goals, 0).id });
    EP.runtime.ui.setGoalManagerState({ viewMode: 'archive' });
    assert.equal(EP.runtime.ui.gm.pauseOpen, false);
    assert.equal(EP.runtime.ui.gm.confirmDeleteId, null);

    EP.runtime.ui.setDataUiState({ pasteOpen: true });
    assert.equal(EP.runtime.ui.dataUi.pasteOpen, true);
    EP.runtime.ui.setDataUiState({ pasteOpen: false });
    assert.equal(EP.runtime.ui.dataUi.pasteOpen, false);
    EP.runtime.ui.setManualLogTarget({ minutes: 45, posture: 'standing' });
    assert.equal(EP.runtime.ui.mlUi.minutes, 45);
    assert.equal(EP.runtime.ui.mlUi.posture, 'standing');

    // Pass 4 (D.2): Lazy <template> modal bodies mount on first open, sync Voice copy & wire events once
    EP.resetMountedModals();
    EP.runtime.store.setState(EP.createDefaultState());
    EP.runtime.store.getMutableState().config.voice = 'direct';
    EP.renderVoiceCopy();
    assert.equal(EP.isModalMounted('recovery-modal'), false);
    assert.equal(EP.isModalMounted('settings-modal'), false);
    assert.equal(EP.ensureModalMounted('recovery-modal'), true);
    assert.equal(EP.isModalMounted('recovery-modal'), true);
    assert.equal(EP.ensureModalMounted('recovery-modal'), false);
    assert.equal(getMockEl('btn-launch-10m').textContent, 'Launch 10-Min Recovery');
    EP.runtime.store.getMutableState().config.voice = 'calm';
    EP.applyVoiceCopy(EP.byId('recovery-modal'));
    assert.equal(getMockEl('btn-launch-10m').textContent, 'Start 10-Min Restart');

    EP.applyThemeSurface('light', false, 100);
    lsStore.delete('ekagrapatta.v6.device');
    EP.runtime.store.setState(EP.createDefaultState());
    EP.renderAll();
  });
}
