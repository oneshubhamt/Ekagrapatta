/* =========================================================================
 * 4B. ELAPSED-BASED TIMER STATE MACHINE & LIVE PERSISTENCE
 * ========================================================================= */
const timer = {
  phase: 'focus',          // 'focus' | 'rest'
  status: 'idle',          // 'idle' | 'running' | 'paused' | 'overtime'
  mode: 'standard',        // 'standard' | 'recovery'
  targetSec: 25 * 60,
  accumulatedMs: 0,
  segmentStartedAt: 0,
  overtimeChimed: false,
  doneArmedUntil: 0,
  doneArmTimerId: null,
  startedDateKey: null,
  lastLoggedDayKey: null,
  intervalId: null,
  overrideFocusMin: null,
  selectedRestIdx: 0,
  restDone: false,
  statusMsg: getVoiceCopy(state.voice).timerInit
};

const phaseMinutes = (phase) => phase === 'focus' ? (timer.overrideFocusMin ?? state.focusMin) : state.restMin;
const getTargetMinutes = () => Math.max(1, Math.round(timer.targetSec / 60));
const getFocusStep = (mins, dir) => (dir < 0 ? (mins > 10 ? 5 : 1) : (mins >= 10 ? 5 : 1));
const isTimerRunning = () => timer.status === 'running' || timer.status === 'overtime';
const isTimerIdle = () => timer.status === 'idle';
const isTimerOvertime = () => timer.status === 'overtime';
const isRecoveryMode = () => timer.mode === 'recovery';
const stopInterval = () => { if (timer.intervalId !== null) { clearInterval(timer.intervalId); timer.intervalId = null; } };
const hasElapsedSnapshot = (p) => Number.isFinite(p?.segmentStartedAt) && p.segmentStartedAt > 0
  && Number.isFinite(p?.accumulatedMs) && p.accumulatedMs >= 0;
const getRestRatingDayKey = () => (timer.lastLoggedDayKey && state.days[timer.lastLoggedDayKey]?.sessions?.length > 0)
  ? timer.lastLoggedDayKey
  : activeDateKey;

function disarmFocusDone() {
  if (timer.doneArmTimerId !== null) {
    clearTimeout(timer.doneArmTimerId);
    timer.doneArmTimerId = null;
  }
  timer.doneArmedUntil = 0;
}

function getTimerElapsedMs(now = Date.now()) {
  const liveDelta = timer.segmentStartedAt > 0 ? Math.max(0, now - timer.segmentStartedAt) : 0;
  return timer.accumulatedMs + liveDelta;
}
const getTimerElapsedSec = (now = Date.now()) => getTimerElapsedMs(now) / 1000;
const getTimerRemainingSec = (now = Date.now()) => timer.targetSec - getTimerElapsedSec(now);

function writeLiveTimer() {
  if (!isTimerRunning()) return;
  const g = getActiveGoal();
  const d = getActiveDomain();
  const now = Date.now();
  const targetMs = timer.targetSec * 1000;
  const endsAt = now + (targetMs - getTimerElapsedMs(now));
  lsSet(LIVE_KEY, JSON.stringify({
    v: SCHEMA_VERSION, tabId: storage.getTabId(),
    phase: timer.phase, mode: timer.mode, status: timer.status,
    targetSec: timer.targetSec, totalSec: timer.targetSec,
    accumulatedMs: timer.accumulatedMs, segmentStartedAt: timer.segmentStartedAt,
    endsAt, overtimeChimed: timer.overtimeChimed,
    activeBlockMinutes: getTargetMinutes(), isRecoverySprint: timer.mode === 'recovery',
    overrideFocusMin: timer.overrideFocusMin, startedDateKey: timer.startedDateKey || getActiveDateKey(),
    goalId: g.id, domainId: d.id, posture: state.posture,
    intent: state.intentText.trim().slice(0, 100)
  }));
}
const clearLiveTimer = () => lsDel(LIVE_KEY);
function readLiveTimer() {
  try {
    const raw = lsGet(LIVE_KEY);
    const p = raw ? JSON.parse(raw) : null;
    if (!p || p.v !== SCHEMA_VERSION || (p.phase !== 'focus' && p.phase !== 'rest')) return null;
    const targetSec = Number(p.targetSec ?? p.totalSec);
    if (!Number.isFinite(targetSec) || targetSec <= 0) return null;
    const hasLegacyEndsAt = Number.isFinite(p.endsAt) && p.endsAt > 0;
    return (hasElapsedSnapshot(p) || hasLegacyEndsAt) ? p : null;
  } catch (_err) { return null; }
}

function stopActiveClock(keepLiveTimer = false) {
  disarmFocusDone();
  stopInterval();
  if (!keepLiveTimer) clearLiveTimer();
  releaseWakeLock();
}

function evaluateFocusFinish(elapsedSec = getTimerElapsedSec(), targetSec = timer.targetSec) {
  const safeTarget = Math.max(TIMER_MIN_LOG_SEC, Number(targetSec) || state.focusMin * 60);
  const safeElapsed = Math.max(0, Number(elapsedSec) || 0);
  const minLogSec = Math.max(TIMER_MIN_LOG_SEC, Math.ceil(safeTarget * TIMER_MIN_RATIO));
  const ratio = safeElapsed / safeTarget;
  const canLog = safeElapsed >= minLogSec;
  const isFull = ratio >= TIMER_FULL_RATIO;
  const minutes = canLog ? clampInt(Math.round(safeElapsed / 60), 1, 240, 1) : 0;
  const plannedMinutes = clampInt(Math.round(safeTarget / 60), 1, 180, state.focusMin);
  return { canLog, isFull, isPartial: canLog && !isFull, minutes, plannedMinutes, ratio, minLogSec };
}

function syncTimerClock() {
  timer.targetSec = phaseMinutes(timer.phase) * 60;
  timer.accumulatedMs = 0;
  timer.segmentStartedAt = 0;
  timer.overtimeChimed = false;
}

function syncRestSelectionBounds(preferredId = null) {
  const list = getRestActivities(state);
  let nextIdx = clampInt(timer.selectedRestIdx, 0, list.length - 1, 0);
  if (preferredId) {
    const found = list.findIndex((a) => a.id === preferredId);
    if (found >= 0) nextIdx = found;
  }
  timer.selectedRestIdx = nextIdx;
  state.lastRestIdx = clampInt(nextIdx, 0, list.length - 1, 0);
  return nextIdx;
}

function syncIdleTimerFromState(syncClock = true) {
  if (!isTimerIdle() || isRecoveryMode()) return;
  const maxIdx = Math.max(0, getRestActivities(state).length - 1);
  timer.selectedRestIdx = clampInt(state.lastRestIdx, 0, maxIdx, 0);
  if (syncClock) syncTimerClock();
}

function selectRestActivity(nextIdx) {
  const maxIdx = Math.max(0, getRestActivities(state).length - 1);
  const idx = clampInt(nextIdx, 0, maxIdx, 0);
  timer.selectedRestIdx = idx;
  timer.restDone = false;
  if (storage.getMode() !== 'readonly') {
    storage.mutate(() => { state.lastRestIdx = idx; }, { meta: true });
  }
  renderRestView();
}

const shuffleRestActivity = () => selectRestActivity(pickNextRestIdx(timer.selectedRestIdx, state));

function setRestActivityDone(done) {
  timer.restDone = Boolean(done);
  byId('rest-featured-box').classList.toggle('is-done', timer.restDone);
}

function buildActiveFocusStatus() {
  if (isRecoveryMode()) return getVoiceCopy(state.voice).timerRecRunning(getTargetMinutes());
  const dom = getActiveDomain();
  const intent = state.intentText.trim();
  if (intent && !getDesignCraft(state).veil) return `Active: ${dom.name} — ${intent}`;
  return `Active: ${dom.name} · ${getVoiceCopy(state.voice).timerActiveSub}`;
}

function getRestCueText(voice = state.voice, mins = state.restMin) {
  const minWord = mins === 1 ? '1 quiet minute' : `${mins} quiet minutes`;
  return getVoiceCopy(voice).restCue(minWord);
}

const TIMER_VOICE_STATUS_KEYS = ['timerInit', 'timerPaused', 'timerOvertimeFocus', 'timerOvertimeRest'];
function syncTimerVoiceCopy() {
  const vc = getVoiceCopy(state.voice);
  for (const key of TIMER_VOICE_STATUS_KEYS) {
    if (timer.statusMsg === VOICE_COPY.calm[key] || timer.statusMsg === VOICE_COPY.direct[key]) {
      timer.statusMsg = vc[key];
      return;
    }
  }
  if (
    timer.phase === 'rest'
    && isTimerIdle()
    && (timer.statusMsg === getRestCueText('calm', state.restMin) || timer.statusMsg === getRestCueText('direct', state.restMin))
  ) {
    timer.statusMsg = getRestCueText(state.voice, state.restMin);
    return;
  }
  const recMins = getTargetMinutes();
  if (
    timer.statusMsg === VOICE_COPY.calm.timerRecLaunch(recMins, state.focusMin)
    || timer.statusMsg === VOICE_COPY.direct.timerRecLaunch(recMins, state.focusMin)
  ) {
    timer.statusMsg = vc.timerRecLaunch(recMins, state.focusMin);
  } else if (timer.status === 'running' && timer.phase === 'focus') {
    timer.statusMsg = buildActiveFocusStatus();
  }
}

function syncActiveFocusContext(updateStatusEl = false) {
  if (timer.phase === 'focus' && timer.status === 'running' && !isRecoveryMode()) {
    timer.statusMsg = buildActiveFocusStatus();
    if (updateStatusEl) byId('status-line').textContent = timer.statusMsg;
  }
  if (updateStatusEl && timer.phase === 'focus') syncIntentPin();
  if (isTimerRunning()) writeLiveTimer();
}

function enterPhaseIdle(nextPhase, opts = {}) {
  const phaseChanged = timer.phase !== nextPhase;
  stopActiveClock(false);

  timer.phase = nextPhase;
  timer.status = 'idle';
  timer.startedDateKey = null;

  if (nextPhase !== 'focus' || !opts.keepRecovery) {
    timer.mode = 'standard';
    timer.overrideFocusMin = null;
  }
  if (nextPhase === 'rest') {
    timer.restDone = false;
    if (opts.rotateRest !== false) {
      const nextIdx = pickNextRestIdx(timer.selectedRestIdx);
      timer.selectedRestIdx = nextIdx;
      if (storage.getMode() !== 'readonly') {
        storage.mutate(() => { state.lastRestIdx = nextIdx; }, { meta: true });
      }
    }
  }
  syncTimerClock();
  if (opts.statusMsg) timer.statusMsg = opts.statusMsg;
  if (opts.autoStart) {
    dispatchTimer('START', { statusMsg: opts.statusMsg, fullRender: true, vtType: phaseChanged ? 'phase' : '' });
  } else if (phaseChanged) {
    runViewTransition((usedVt) => {
      viewUi.skipMorphOnce = usedVt;
      renderAll();
    }, 'phase');
  } else {
    renderAll();
  }
}

function logFocusBlock(dateKey, mins, isRecovery, snapOverride) {
  const key = parseIsoDate(dateKey) ? dateKey : getActiveDateKey();
  const cleanMins = clampInt(mins, 1, 240, state.focusMin);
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
  const isPartial = Boolean(snapOverride?.isPartial);
  const plannedMinutes = (snapOverride?.plannedMinutes !== null && snapOverride?.plannedMinutes !== undefined)
    ? clampInt(snapOverride.plannedMinutes, 1, 180, null)
    : null;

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
    isPartial,
    plannedMinutes,
    rating
  };
  const ok = storage.mutate(() => {
    const day = ensureDay(state, key);
    if (!isPartial) {
      day.blocks = Math.min(100, day.blocks + 1);
      if (session.posture === 'standing') day.standingBlocks = Math.min(100, day.standingBlocks + 1);
    }
    day.focusMinutes = Math.min(1440, day.focusMinutes + cleanMins);
    day.sessions.unshift(session);
    if (session.isManual || snapOverride?.ts != null) day.sessions.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    if (day.sessions.length > 100) day.sessions.length = 100;
  }, { meta: true, dayKey: key, immediate: true });
  if (ok && !isPartial && key === activeDateKey) {
    viewUi.igniteFloorIdx = Math.max(0, (state.days[key]?.blocks || 1) - 1);
  }
  return ok ? cleanMins : 0;
}

const TIMER_TRANSITIONS = {
  TOGGLE(payload) {
    return dispatchTimer(isTimerRunning() ? 'PAUSE' : 'START', payload);
  },

  START(payload, vc) {
    if (isTimerRunning()) return false;
    disarmFocusDone();
    if (state.chime) ensureAudioCtx();
    if (timer.status === 'idle') {
      syncTimerClock();
      timer.startedDateKey = getActiveDateKey();
    } else if (!timer.startedDateKey) {
      timer.startedDateKey = getActiveDateKey();
    }
    const alreadyOvertime = timer.accumulatedMs >= timer.targetSec * 1000;
    timer.status = alreadyOvertime ? 'overtime' : 'running';
    timer.segmentStartedAt = Date.now();
    timer.statusMsg = payload.statusMsg || (timer.phase === 'focus'
      ? (alreadyOvertime ? vc.timerOvertimeFocus : buildActiveFocusStatus())
      : (alreadyOvertime ? vc.timerOvertimeRest : 'Screen-free rest running. Step away from all screens.'));
    stopInterval();
    timer.intervalId = setInterval(tickTimer, 250);
    writeLiveTimer();
    storage.broadcastTimerStart(timer.phase);
    void acquireWakeLock();
    if (getDesignCraft(state).veil) {
      if (viewUi.intervalsOpen) {
        viewUi.intervalsOpen = false;
        if (!payload.fullRender) renderDurations();
      }
      if (timer.phase === 'rest' && viewUi.restListOpen) {
        viewUi.restListOpen = false;
        if (!payload.fullRender) renderRestView();
      }
    }
    if (payload.fullRender) {
      if (payload.vtType) {
        runViewTransition((usedVt) => {
          viewUi.skipMorphOnce = usedVt;
          renderAll();
        }, payload.vtType);
      } else {
        renderAll();
      }
    } else {
      renderStageChrome();
      renderClockTick();
    }
    return true;
  },

  PAUSE(payload, vc) {
    if (!isTimerRunning()) return false;
    timer.accumulatedMs = getTimerElapsedMs();
    timer.segmentStartedAt = 0;
    timer.status = 'paused';
    timer.statusMsg = payload.statusMsg || vc.timerPaused;
    stopActiveClock(Boolean(payload.keepLiveTimer));
    renderStageChrome();
    renderClockTick();
    if (remoteSyncPending) void maybeApplyRemoteSync();
    return true;
  },

  RESET(payload) {
    stopActiveClock(false);
    timer.status = 'idle';
    timer.startedDateKey = null;
    timer.mode = 'standard';
    timer.overrideFocusMin = null;
    if (payload.resetPhase) {
      timer.phase = 'focus';
      timer.lastLoggedDayKey = null;
      timer.restDone = false;
      timer.selectedRestIdx = clampInt(state.lastRestIdx, 0, Math.max(0, getRestActivities(state).length - 1), 0);
    }
    syncTimerClock();
    timer.statusMsg = payload.statusMsg || 'Timer reset.';
    renderStageChrome();
    renderClockTick();
    if (remoteSyncPending) void maybeApplyRemoteSync();
    return true;
  },

  TAKE_REST() {
    if (timer.phase !== 'focus' || !isTimerIdle() || isRecoveryMode()) return false;
    enterPhaseIdle('rest', {
      rotateRest: true,
      autoStart: false,
      statusMsg: getRestCueText()
    });
    return true;
  },

  RETURN_TO_FOCUS(payload) {
    if (timer.phase !== 'rest') return false;
    const wasActive = !isTimerIdle();
    enterPhaseIdle('focus', {
      autoStart: false,
      statusMsg: payload.statusMsg || (wasActive ? 'Rest complete. Ready for your next focus block.' : 'Back in Focus. Ready when you are.')
    });
    if (remoteSyncPending) void maybeApplyRemoteSync();
    return true;
  },

  LAUNCH_RECOVERY(payload, vc) {
    const mins = clampInt(payload.minutes, 1, 60, 10);
    timer.mode = 'recovery';
    timer.overrideFocusMin = mins;
    enterPhaseIdle('focus', {
      keepRecovery: true,
      autoStart: true,
      statusMsg: vc.timerRecLaunch(mins, state.focusMin)
    });
    return true;
  },

  FINISH(payload) {
    if (isTimerIdle()) return false;
    disarmFocusDone();
    const now = Date.now();
    const elapsedSec = getTimerElapsedSec(now);
    const autoEnd = Boolean(payload.autoEnd);
    const attributionKey = parseIsoDate(timer.startedDateKey) ? timer.startedDateKey : getActiveDateKey();

    if (timer.phase === 'focus') {
      const evalRes = evaluateFocusFinish(elapsedSec, timer.targetSec);
      if (!evalRes.canLog) return false;
      const logMins = autoEnd ? evalRes.plannedMinutes : evalRes.minutes;
      const finishTs = autoEnd
        ? Math.min(now, Math.round(now - Math.max(0, elapsedSec - timer.targetSec) * 1000))
        : now;
      const logged = logFocusBlock(attributionKey, logMins, isRecoveryMode(), {
        ts: finishTs,
        isPartial: autoEnd ? false : evalRes.isPartial,
        plannedMinutes: evalRes.plannedMinutes
      });
      if (!logged) {
        if (isTimerRunning()) {
          dispatchTimer('PAUSE', { statusMsg: 'Storage is read-only — block could not be saved.' });
        } else {
          timer.statusMsg = 'Storage is read-only — block could not be saved.';
          renderStageChrome();
        }
        return false;
      }
      timer.lastLoggedDayKey = attributionKey;
      const isPartialFinish = evalRes.isPartial && !autoEnd;
      const shouldAutoStartRest = state.autoRest && !isPartialFinish;
      if (!timer.overtimeChimed) playChime('focus-done');
      const restNote = shouldAutoStartRest ? 'Screen-free rest is active.' : 'Rest ready when you are.';
      showToast(isPartialFinish
        ? `Partial focus logged (+${logged}m of ${evalRes.plannedMinutes}m). ${restNote}`
        : `Block logged (+${logged}m). ${restNote}`);
      enterPhaseIdle('rest', {
        rotateRest: true,
        autoStart: shouldAutoStartRest,
        statusMsg: isPartialFinish
          ? `Partial focus saved (${logged}m). Take a short screen-free breather.`
          : 'Focus block complete. Step away for your screen-free rest.'
      });
      return true;
    }

    // Rest phase finish
    if (autoEnd && !timer.overtimeChimed) playChime('rest-done');
    showToast(autoEnd ? 'Rest complete. Ready for your next focus block.' : 'Rest done. Ready for your next focus block.');
    enterPhaseIdle('focus', {
      autoStart: false,
      statusMsg: autoEnd
        ? 'Rest finished. Welcome back — pick your next Domain or Intent.'
        : 'Rest done. Welcome back — ready when you are.'
    });
    if (remoteSyncPending) void maybeApplyRemoteSync();
    return true;
  },

  TICK(_payload, vc) {
    checkMidnightRollover();
    if (!isTimerRunning()) return false;
    const now = Date.now();
    if (timer.doneArmedUntil > 0 && now >= timer.doneArmedUntil) {
      disarmFocusDone();
      syncFocusDoneButton(true);
    }
    const rem = getTimerRemainingSec(now);
    if (rem <= 0) {
      if (timer.status === 'running' && state.timerEndBehavior === 'auto') {
        renderClockTick();
        return dispatchTimer('FINISH', { autoEnd: true });
      }
      if (timer.status !== 'overtime') {
        disarmFocusDone();
        timer.status = 'overtime';
        if (!timer.overtimeChimed) {
          timer.overtimeChimed = true;
          playChime(timer.phase === 'focus' ? 'focus-done' : 'rest-done');
        }
        timer.statusMsg = timer.phase === 'focus' ? vc.timerOvertimeFocus : vc.timerOvertimeRest;
        writeLiveTimer();
        renderStageChrome();
      }
    }
    renderClockTick();
    return true;
  }
};

function dispatchTimer(event, payload = {}) {
  const handler = TIMER_TRANSITIONS[event];
  return handler ? handler(payload, getVoiceCopy(state.voice)) : false;
}

const pauseTimer = (opts = {}) => dispatchTimer('PAUSE', opts);
const toggleTimer = () => dispatchTimer('TOGGLE');
const resetTimer = (opts = {}) => dispatchTimer('RESET', opts);
const finishCurrentPhase = () => dispatchTimer('FINISH');
const takeStandaloneRest = () => dispatchTimer('TAKE_REST');
const returnToFocusView = () => dispatchTimer('RETURN_TO_FOCUS');
const tickTimer = () => dispatchTimer('TICK');

function handleFocusDoneClick() {
  if (timer.phase !== 'focus' || isTimerIdle()) return false;
  const evalRes = evaluateFocusFinish();
  if (!evalRes.canLog) return false;
  if (timer.status === 'running') {
    const now = Date.now();
    if (timer.doneArmedUntil > now) {
      return dispatchTimer('FINISH');
    }
    disarmFocusDone();
    timer.doneArmedUntil = now + TIMER_DONE_ARM_MS;
    timer.doneArmTimerId = setTimeout(() => {
      timer.doneArmTimerId = null;
      timer.doneArmedUntil = 0;
      syncFocusDoneButton(true);
    }, TIMER_DONE_ARM_MS);
    syncFocusDoneButton(true);
    return false;
  }
  return dispatchTimer('FINISH');
}

function restoreLiveTimer() {
  if (isTimerRunning() || !isTimerIdle()) return false;
  const live = readLiveTimer();
  if (!live) return false;
  const now = Date.now();
  const targetSec = Math.max(TIMER_MIN_LOG_SEC, Number(live.targetSec ?? live.totalSec) || phaseMinutes(live.phase) * 60);
  const targetMs = targetSec * 1000;
  const elapsedMs = hasElapsedSnapshot(live)
    ? live.accumulatedMs + Math.max(0, now - live.segmentStartedAt)
    : Math.max(0, targetMs - (live.endsAt - now));
  const overtimeMs = elapsedMs - targetMs;

  if (overtimeMs > LIVE_MAX_STALE_MS) { clearLiveTimer(); return false; }

  const plannedMins = clampInt(live.activeBlockMinutes, 1, 180, Math.round(targetSec / 60));
  const isRec = Boolean(live.mode === 'recovery' || live.isRecoverySprint);
  const recoverCapMs = Math.max(targetSec * 2, OVERTIME_RECOVER_MIN_SEC) * 1000;

  if (overtimeMs < 0 || ((state.timerEndBehavior === 'overtime' || live.status === 'overtime') && overtimeMs <= recoverCapMs)) {
    timer.phase = live.phase;
    timer.mode = isRec ? 'recovery' : 'standard';
    timer.startedDateKey = parseIsoDate(live.startedDateKey) ? live.startedDateKey : getActiveDateKey();
    timer.targetSec = targetSec;
    timer.accumulatedMs = Math.max(0, elapsedMs);
    timer.segmentStartedAt = 0;
    timer.overtimeChimed = overtimeMs >= 0 || Boolean(live.overtimeChimed);
    timer.overrideFocusMin = (typeof live.overrideFocusMin === 'number' && Number.isFinite(live.overrideFocusMin))
      ? clampInt(live.overrideFocusMin, 1, 60, 10)
      : null;
    timer.status = 'paused';
    dispatchTimer('START');
    showToast(overtimeMs >= 0
      ? `Resumed ${timer.phase} overtime after reload.`
      : `Resumed active ${timer.phase} timer after reload.`);
    return true;
  }

  const fallbackTs = Number.isFinite(live.endsAt) && live.endsAt > 0 ? Math.min(now, live.endsAt) : now;
  if (live.phase === 'focus') {
    const attrKey = parseIsoDate(live.startedDateKey) ? live.startedDateKey : getActiveDateKey();
    const mins = logFocusBlock(attrKey, plannedMins, isRec, { ...live, ts: fallbackTs, plannedMinutes: plannedMins });
    if (!mins) return false;
    clearLiveTimer();
    timer.lastLoggedDayKey = attrKey;
    enterPhaseIdle('rest', {
      rotateRest: true,
      autoStart: false,
      statusMsg: `Recovered completed ${mins}m focus block after reload. Rest when ready.`
    });
    showToast(`Logged completed ${mins}m focus block after reload.`);
  } else {
    clearLiveTimer();
    enterPhaseIdle('focus', {
      autoStart: false,
      statusMsg: 'Rest finished while away. Ready for your next focus block.'
    });
  }
  return true;
}

async function restoreLiveTimerIfUnowned() {
  if (isTimerRunning() || !isTimerIdle() || isRecoveryMode()) return false;
  const live = readLiveTimer();
  if (!live) return false;
  if (live.tabId && live.tabId !== storage.getTabId()) {
    const ownedElsewhere = await storage.probeRemoteActiveTimer(live.tabId);
    if (ownedElsewhere) return false;
  }
  return restoreLiveTimer();
}

function setDurations(focusMin, restMin) {
  const idle = isTimerIdle() && !isRecoveryMode();
  const prevR = state.restMin;
  const nextF = clampInt(focusMin, 1, 180, state.focusMin);
  const nextR = clampInt(restMin, 1, 60, state.restMin);
  if (nextF === state.focusMin && nextR === state.restMin) {
    renderDurations();
    return false;
  }
  if (!storage.mutate(() => { state.focusMin = nextF; state.restMin = nextR; }, { meta: true })) {
    renderDurations();
    return false;
  }

  if (idle) {
    syncTimerClock();
    if (
      timer.phase === 'rest'
      && (timer.statusMsg === getRestCueText('calm', prevR) || timer.statusMsg === getRestCueText('direct', prevR))
    ) {
      timer.statusMsg = getRestCueText(state.voice, nextR);
    }
  }
  renderDurations();
  renderStageChrome();
  renderRestView();
  renderClockTick();
  return true;
}

function setTimerEndBehavior(nextBehavior) {
  const clean = sanitizeTimerEndBehavior(nextBehavior);
  if (state.timerEndBehavior === clean) return;
  if (!ensureWritable()) return;
  storage.mutate(() => { state.timerEndBehavior = clean; }, { meta: true });
  renderDurations();
}

const stepFocus = (dir) => setDurations(state.focusMin + dir * getFocusStep(state.focusMin, dir), state.restMin);
const stepRest = (dir) => setDurations(state.focusMin, state.restMin + dir);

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
  dispatchTimer('LAUNCH_RECOVERY', { minutes });
  showToast(getVoiceCopy(state.voice).timerRecToast(timer.overrideFocusMin));
}
