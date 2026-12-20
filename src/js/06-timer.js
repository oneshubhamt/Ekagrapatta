/* =========================================================================
 * 4. RUNTIME STATE & TIMER ENGINE
 * ========================================================================= */
let state = createDefaultState();
let activeDateKey = localDateKey();
let toastId = null;
let calendarGuardId = null;
let lastFocusedModalTrigger = null;

const timer = {
  phase: 'focus',
  running: false,
  totalSec: 25 * 60,
  remainingSec: 25 * 60,
  endsAt: 0,
  startedDateKey: null,
  intervalId: null,
  overrideFocusMin: null,
  activeBlockMinutes: 25,
  isRecoverySprint: false,
  selectedRestIdx: 0,
  restDone: false,
  intervalsOpen: false,
  statusMsg: getVoiceCopy(state.voice).timerInit
};

// Ephemeral UI state for Goal/Track & Domain Manager modal
const gm = {
  creating: false,
  selectedGoalId: '',
  newKind: 'goal',
  editKind: 'goal',
  addDomainPosture: 'seated',
  renamingDomainId: null,
  confirmDeleteId: null
};

// Ephemeral UI state for Slide-Over Dual Notes Drawer
const notesUi = {
  tab: 'scratch',        // 'scratch' | 'domain'
  pinnedDomainId: null,  // null => auto-follow active Focus Domain
  searchOpen: false,
  searchQuery: ''
};

// Ephemeral UI state for Workspace View & Long-Term Insights
const viewUi = {
  activeView: 'focus',   // 'focus' | 'insights'
  focusMode: false,      // Distraction-Free Focus Mode (ephemeral)
  range: '30d',          // '7d' | '30d' | '90d' | 'all'
  domainScope: 'active', // 'active' | 'all'
  heatSpan: 90,          // 30 | 90
  selectedHeatKey: null,
  pinnedBaseKey: null,
  pinnedRhythmKey: null,
  inspTab: 'day',        // 'day' | 'reflections'
  rhythmTab: 'hour',     // 'hour' | 'weekday'
  frictionExpanded: false,
  confirmDeleteSessionKey: null,
  ratingSessionKey: null,
  weekdayFloorsOpen: false
};

// Ephemeral UI state for Settings & Guide modal
const settingsUi = {
  tab: 'prefs',
  editingRuleId: null
};

// Ephemeral UI state for Manual Quick-Log modal
const mlUi = {
  goalId: '',
  domainId: '',
  minutes: 25,
  posture: 'seated',
  rating: null
};

function showToast(msg) {
  const t = byId('toast');
  t.textContent = msg;
  t.hidden = false;
  if (toastId) clearTimeout(toastId);
  toastId = setTimeout(() => { t.hidden = true; }, 3200);
}

const phaseMinutes = (phase) => phase === 'focus' ? (timer.overrideFocusMin ?? state.focusMin) : state.restMin;
const isTimerIdle = () => !timer.running && Math.abs(timer.remainingSec - timer.totalSec) < 0.5;
const stopInterval = () => { if (timer.intervalId !== null) { clearInterval(timer.intervalId); timer.intervalId = null; } };

function syncTimerClock() {
  const mins = phaseMinutes(timer.phase);
  timer.totalSec = timer.remainingSec = mins * 60;
  if (timer.phase === 'focus') timer.activeBlockMinutes = mins;
}

function checkMidnightRollover() {
  const nowKey = localDateKey();
  if (nowKey !== activeDateKey) {
    activeDateKey = nowKey;
    viewUi.selectedHeatKey = null;
    viewUi.pinnedBaseKey = null;
    viewUi.pinnedRhythmKey = null;
    viewUi.confirmDeleteSessionKey = null;
    viewUi.ratingSessionKey = null;
    renderAll();
  }
}

function getActiveDateKey() {
  checkMidnightRollover();
  return activeDateKey;
}

const startCalendarGuard = () => { if (calendarGuardId === null) calendarGuardId = setInterval(checkMidnightRollover, 30000); };
const stopCalendarGuard = () => { if (calendarGuardId !== null) { clearInterval(calendarGuardId); calendarGuardId = null; } };

function buildActiveFocusStatus() {
  if (timer.isRecoverySprint) return getVoiceCopy(state.voice).timerRecRunning(timer.activeBlockMinutes);
  const dom = getActiveDomain();
  const intent = state.intentText.trim();
  return intent ? `Active: ${dom.name} — ${intent}` : `Active: ${dom.name} · ${getVoiceCopy(state.voice).timerActiveSub}`;
}

function startTimer() {
  if (timer.running) return;
  if (state.chime) ensureAudioCtx();
  if (timer.remainingSec <= 0.5) syncTimerClock();
  if (!timer.startedDateKey || Math.abs(timer.remainingSec - timer.totalSec) < 0.5) {
    timer.startedDateKey = getActiveDateKey();
  }
  timer.running = true;
  timer.endsAt = Date.now() + timer.remainingSec * 1000;
  timer.statusMsg = timer.phase === 'focus'
    ? buildActiveFocusStatus()
    : 'Screen-free rest running. Step away from all screens.';
  stopInterval();
  timer.intervalId = setInterval(tickTimer, 250);
  writeLiveTimer();
  storage.broadcastTimerStart(timer.phase);
  void acquireWakeLock();
  renderStageChrome();
  renderClockTick();
}

function pauseTimer(opts = {}) {
  if (!timer.running) return;
  timer.remainingSec = Math.max(0, (timer.endsAt - Date.now()) / 1000);
  timer.running = false;
  timer.statusMsg = opts.statusMsg || getVoiceCopy(state.voice).timerPaused;
  stopInterval();
  if (!opts.keepLiveTimer) clearLiveTimer();
  releaseWakeLock();
  renderStageChrome();
  renderClockTick();
  if (remoteSyncPending) void maybeApplyRemoteSync();
}

const toggleTimer = () => (timer.running ? pauseTimer() : startTimer());

function resetTimer(opts = {}) {
  timer.running = false;
  timer.startedDateKey = null;
  stopInterval();
  clearLiveTimer();
  releaseWakeLock();
  timer.isRecoverySprint = false;
  timer.overrideFocusMin = null;
  if (opts.resetPhase) {
    timer.phase = 'focus';
    timer.restDone = false;
    timer.selectedRestIdx = state.lastRestIdx;
  }
  syncTimerClock();
  timer.statusMsg = 'Timer reset.';
  renderStageChrome();
  renderClockTick();
  if (remoteSyncPending) void maybeApplyRemoteSync();
}

function switchPhase(nextPhase, opts = {}) {
  timer.running = false;
  timer.startedDateKey = null;
  stopInterval();
  clearLiveTimer();
  releaseWakeLock();
  if (nextPhase === 'rest') closeModal('rest-menu-modal');
  timer.phase = nextPhase;

  if (nextPhase !== 'focus' || !opts.keepRecovery) {
    timer.isRecoverySprint = false;
    timer.overrideFocusMin = null;
  }
  if (nextPhase === 'rest') {
    timer.restDone = false;
    if (opts.rotateRest !== false) {
      const nextIdx = pickNextRestIdx(timer.selectedRestIdx);
      timer.selectedRestIdx = nextIdx;
      storage.mutate(() => { state.lastRestIdx = nextIdx; }, { meta: true });
    }
  }
  syncTimerClock();

  if (opts.statusMsg) timer.statusMsg = opts.statusMsg;
  renderAll();
  if (opts.autoStart) startTimer();
}

function logFocusBlock(dateKey, mins, isRecovery, snapOverride) {
  const key = parseIsoDate(dateKey) ? dateKey : getActiveDateKey();
  const cleanMins = clampInt(mins, 1, 180, state.focusMin);
  const goal = (snapOverride?.goalId && findGoalById(snapOverride.goalId)) || getActiveGoal();
  const domain = (snapOverride?.domainId && findDomainById(goal.id, snapOverride.domainId))
    || (goal.id === state.activeGoalId ? getActiveDomain() : null)
    || getActiveDomains(goal)[0]
    || goal.domains[0]
    || getActiveDomain();
  const intent = typeof snapOverride?.intent === 'string' ? snapOverride.intent.trim().slice(0, 100) : state.intentText.trim().slice(0, 100);
  const posture = snapOverride?.posture === 'standing'
    ? 'standing'
    : (snapOverride?.posture === 'seated' ? 'seated' : state.posture);
  const ts = (typeof snapOverride?.ts === 'number' && Number.isFinite(snapOverride.ts) && snapOverride.ts > 0)
    ? Math.min(Date.now(), Math.round(snapOverride.ts))
    : Date.now();

  const rawRating = snapOverride?.rating;
  const rating = isValidRating(rawRating) ? rawRating : null;
  const session = {
    ts,
    time: formatTimeFromTs(ts),
    goalId: goal.id,
    goalName: goal.name,
    domainId: domain.id,
    domainName: domain.name,
    intent,
    minutes: cleanMins,
    posture,
    isRecovery: Boolean(isRecovery),
    isManual: Boolean(snapOverride?.isManual),
    rating
  };
  storage.mutate(() => {
    const day = ensureDay(state, key);
    day.blocks = Math.min(100, day.blocks + 1);
    day.focusMinutes = Math.min(1440, day.focusMinutes + cleanMins);
    if (session.posture === 'standing') day.standingBlocks = Math.min(100, day.standingBlocks + 1);
    day.sessions.unshift(session);
    if (session.isManual || snapOverride?.ts != null) day.sessions.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    if (day.sessions.length > 100) day.sessions.length = 100;
  }, { meta: true, dayKey: key, immediate: true });
  return cleanMins;
}

function restoreLiveTimer() {
  if (timer.running || !isTimerIdle()) return false;
  const live = readLiveTimer();
  if (!live) return false;
  const now = Date.now();
  if (now - live.endsAt > LIVE_MAX_STALE_MS) { clearLiveTimer(); return false; }

  const remSec = (live.endsAt - now) / 1000;
  if (remSec > 0.5) {
    timer.phase = live.phase;
    timer.startedDateKey = parseIsoDate(live.startedDateKey) ? live.startedDateKey : getActiveDateKey();
    timer.totalSec = Math.max(60, Number(live.totalSec) || phaseMinutes(live.phase) * 60);
    timer.remainingSec = Math.min(timer.totalSec, remSec);
    timer.activeBlockMinutes = clampInt(live.activeBlockMinutes, 1, 180, state.focusMin);
    timer.isRecoverySprint = Boolean(live.isRecoverySprint);
    timer.overrideFocusMin = (typeof live.overrideFocusMin === 'number' && Number.isFinite(live.overrideFocusMin))
      ? clampInt(live.overrideFocusMin, 1, 60, 10)
      : null;
    startTimer();
    showToast(`Resumed active ${timer.phase} timer after reload.`);
    return true;
  }

  clearLiveTimer();
  if (live.phase === 'focus') {
    const mins = logFocusBlock(live.startedDateKey, live.activeBlockMinutes, live.isRecoverySprint, { ...live, ts: live.endsAt });
    switchPhase('rest', { rotateRest: true, autoStart: false, statusMsg: `Recovered completed ${mins}m focus block after reload. Rest when ready.` });
    showToast(`Logged completed ${mins}m focus block after reload.`);
  } else {
    switchPhase('focus', { autoStart: false, statusMsg: 'Rest finished while away. Ready for your next focus block.' });
  }
  return true;
}

async function restoreLiveTimerIfUnowned() {
  if (timer.running || !isTimerIdle() || timer.isRecoverySprint) return false;
  const live = readLiveTimer();
  if (!live) return false;
  if (live.tabId && live.tabId !== storage.getTabId()) {
    const ownedElsewhere = await storage.probeRemoteActiveTimer(live.tabId);
    if (ownedElsewhere) return false;
  }
  return restoreLiveTimer();
}

function completeCurrentPhase(skipped) {
  const attributionKey = parseIsoDate(timer.startedDateKey) ? timer.startedDateKey : getActiveDateKey();
  const completionTs = timer.endsAt > 0 ? Math.min(Date.now(), timer.endsAt) : Date.now();
  clearLiveTimer();
  releaseWakeLock();
  if (timer.phase === 'focus') {
    if (!skipped) {
      const mins = logFocusBlock(attributionKey, timer.activeBlockMinutes, timer.isRecoverySprint, { ts: completionTs });
      playChime('focus-done');
      showToast(`Block logged (+${mins}m). Screen-free rest is active.`);
    }
    switchPhase('rest', {
      rotateRest: true,
      autoStart: !skipped && state.autoRest,
      statusMsg: skipped ? 'Switched to screen-free rest. Step away from the desk.' : 'Focus block complete. Step away for your screen-free rest.'
    });
  } else {
    if (!skipped) {
      playChime('rest-done');
      showToast('Rest complete. Ready for your next focus block.');
    }
    switchPhase('focus', {
      autoStart: false,
      statusMsg: skipped ? 'Rest ended. Ready for your next focus block.' : 'Rest finished. Welcome back — pick your next Domain or Intent.'
    });
  }
}

function tickTimer() {
  checkMidnightRollover();
  if (!timer.running) return;
  const rem = (timer.endsAt - Date.now()) / 1000;
  if (rem <= 0) {
    timer.remainingSec = 0;
    renderClockTick();
    completeCurrentPhase(false);
    return;
  }
  timer.remainingSec = rem;
  renderClockTick();
}

function setDurations(focusMin, restMin) {
  const idle = isTimerIdle() && !timer.isRecoverySprint;
  const nextF = clampInt(focusMin, 1, 180, state.focusMin);
  const nextR = clampInt(restMin, 1, 60, state.restMin);
  storage.mutate(() => { state.focusMin = nextF; state.restMin = nextR; }, { meta: true });

  if (idle) syncTimerClock();
  renderDurations();
  renderRestView();
  renderClockTick();
}

const stepFocus = (dir) => {
  const step = dir < 0 ? (state.focusMin > 10 ? 5 : 1) : (state.focusMin >= 10 ? 5 : 1);
  setDurations(state.focusMin + dir * step, state.restMin);
};

function activateGoal(goalId, scrollIntoView = false) {
  const target = findGoalById(goalId);
  if (!target) return;
  const openDomains = getActiveDomains(target);
  const nextDom = openDomains[0];

  storage.mutate(() => {
    for (const g of state.goals) {
      if (g.id === target.id) g.status = 'active';
      else if (g.status === 'active') g.status = 'parked';
    }
    state.activeGoalId = target.id;
    if (nextDom) {
      state.activeDomainId = nextDom.id;
      state.posture = nextDom.defaultPosture;
    }
  }, { meta: true, goals: true, immediate: true });

  if (timer.phase === 'focus' && timer.running && !timer.isRecoverySprint) {
    timer.statusMsg = buildActiveFocusStatus();
  }
  if (timer.running) writeLiveTimer();
  renderGoalStrip(scrollIntoView);
  renderStageChrome();
  renderDomainAndIntent();
  renderGuardrails();
  renderRestView();
  renderNotesDrawer();
}

function selectDomain(domainId) {
  const goal = getActiveGoal();
  const dom = getActiveDomains(goal).find((d) => d.id === domainId);
  if (!dom) return;
  storage.mutate(() => {
    state.activeDomainId = dom.id;
    state.posture = dom.defaultPosture;
  }, { meta: true });
  if (timer.phase === 'focus' && timer.running && !timer.isRecoverySprint) {
    timer.statusMsg = buildActiveFocusStatus();
  }
  if (timer.running) writeLiveTimer();
  renderDomainAndIntent();
  renderStageChrome();
  renderGuardrails();
  renderRestView();
  renderNotesDrawer();
}

function launchRecoverySprint(minutes) {
  if (!ensureWritable()) return;
  const restartIntent = byId('input-recovery-intent').value.trim().slice(0, 100);
  const todayKey = getActiveDateKey();
  storage.mutate(() => {
    if (restartIntent) state.intentText = restartIntent;
    ensureDay(state, todayKey).recoveryWins += 1;
  }, { meta: true, dayKey: todayKey, immediate: true });
  closeModal('recovery-modal');

  setWorkspaceView('focus');
  timer.isRecoverySprint = true;
  timer.overrideFocusMin = clampInt(minutes, 1, 60, 10);
  switchPhase('focus', {
    keepRecovery: true,
    autoStart: true,
    statusMsg: getVoiceCopy(state.voice).timerRecLaunch(timer.overrideFocusMin, state.focusMin)
  });
  showToast(getVoiceCopy(state.voice).timerRecToast(timer.overrideFocusMin));
}
