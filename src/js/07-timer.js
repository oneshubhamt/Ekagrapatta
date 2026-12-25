/* =========================================================================
 * 4B. ELAPSED-BASED TIMER STATE MACHINE & LIVE PERSISTENCE
 * ========================================================================= */
const timerHooks = {
  renderClockTick: null,
  renderDomainAndIntent: null,
  renderDurations: null,
  renderGuardrails: null,
  renderRestView: null,
  renderStageChrome: null,
  syncFocusDoneButton: null,
  syncIntentPin: null,
  renderDaylinePulse: null,
  renderTodayDayline: null,
  invalidateViews: null,
  syncFocusIfActive: null,
  runViewTransition: null,
  setWorkspaceView: null,
  closeModal: null,
  ensureWritable: null,
  maybeApplyRemoteSync: null,
  isRemoteSyncPending: null
};

function registerTimerHooks(partial) {
  if (!partial || typeof partial !== 'object') return;
  if (typeof partial.renderClockTick === 'function') timerHooks.renderClockTick = partial.renderClockTick;
  if (typeof partial.renderDomainAndIntent === 'function') timerHooks.renderDomainAndIntent = partial.renderDomainAndIntent;
  if (typeof partial.renderDurations === 'function') timerHooks.renderDurations = partial.renderDurations;
  if (typeof partial.renderGuardrails === 'function') timerHooks.renderGuardrails = partial.renderGuardrails;
  if (typeof partial.renderRestView === 'function') timerHooks.renderRestView = partial.renderRestView;
  if (typeof partial.renderStageChrome === 'function') timerHooks.renderStageChrome = partial.renderStageChrome;
  if (typeof partial.syncFocusDoneButton === 'function') timerHooks.syncFocusDoneButton = partial.syncFocusDoneButton;
  if (typeof partial.syncIntentPin === 'function') timerHooks.syncIntentPin = partial.syncIntentPin;
  if (typeof partial.renderDaylinePulse === 'function') timerHooks.renderDaylinePulse = partial.renderDaylinePulse;
  if (typeof partial.renderTodayDayline === 'function') timerHooks.renderTodayDayline = partial.renderTodayDayline;
  if (typeof partial.invalidateViews === 'function') timerHooks.invalidateViews = partial.invalidateViews;
  if (typeof partial.syncFocusIfActive === 'function') timerHooks.syncFocusIfActive = partial.syncFocusIfActive;
  if (typeof partial.runViewTransition === 'function') timerHooks.runViewTransition = partial.runViewTransition;
  if (typeof partial.setWorkspaceView === 'function') timerHooks.setWorkspaceView = partial.setWorkspaceView;
  if (typeof partial.closeModal === 'function') timerHooks.closeModal = partial.closeModal;
  if (typeof partial.ensureWritable === 'function') timerHooks.ensureWritable = partial.ensureWritable;
  if (typeof partial.maybeApplyRemoteSync === 'function') timerHooks.maybeApplyRemoteSync = partial.maybeApplyRemoteSync;
  if (typeof partial.isRemoteSyncPending === 'function') timerHooks.isRemoteSyncPending = partial.isRemoteSyncPending;
}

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
  activeBlockId: null,
  intervalId: null,
  overrideFocusMin: null,
  selectedRestIdx: 0,
  restDone: false,
  statusMsg: getVoiceCopy(state.config.voice).timerInit
};

const phaseMinutes = (phase) => phase === 'focus' ? (timer.overrideFocusMin ?? state.config.focusMin) : state.config.restMin;
const getTargetMinutes = () => Math.max(1, Math.round(timer.targetSec / 60));
const getFocusStep = (mins, dir) => (dir < 0 ? (mins > 10 ? 5 : 1) : (mins >= 10 ? 5 : 1));
const isTimerRunning = () => timer.status === 'running' || timer.status === 'overtime';
const isTimerIdle = () => timer.status === 'idle';
const isTimerOvertime = () => timer.status === 'overtime';
const isRecoveryMode = () => timer.mode === 'recovery';
const stopInterval = () => { if (timer.intervalId !== null) { clearInterval(timer.intervalId); timer.intervalId = null; } };
function ensureTimerInterval(restart = false) {
  if (!isTimerRunning()) return false;
  if (restart && timer.intervalId !== null) stopInterval();
  if (timer.intervalId === null) timer.intervalId = setInterval(tickTimer, 250);
  return true;
}
const hasElapsedSnapshot = (p) => Number.isFinite(p?.segmentStartedAt) && p.segmentStartedAt > 0
  && Number.isFinite(p?.accumulatedMs) && p.accumulatedMs >= 0;
const getRestRatingDayKey = () => (timer.lastLoggedDayKey && getInscribedFocusBlocks(state.days[timer.lastLoggedDayKey]).length > 0)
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

function setTimerActiveBlock(blockId) {
  timer.activeBlockId = (typeof blockId === 'string' && blockId) ? blockId : null;
  if (isTimerRunning()) writeLiveTimer();
}

function stageTimerForBlock(blockId, plannedMin) {
  if (!isTimerIdle() || isRecoveryMode()) return false;
  timer.activeBlockId = (typeof blockId === 'string' && blockId) ? blockId : null;
  timer.overrideFocusMin = clampInt(plannedMin, 1, 180, state.config.focusMin);
  timer.phase = 'focus';
  syncTimerClock();
  return true;
}

function syncStagedPlannedBlockDuration(blockId, plannedMin) {
  if (!isTimerIdle() || isRecoveryMode() || !blockId || timer.activeBlockId !== blockId) return false;
  const nextMin = clampInt(plannedMin, 1, 180, state.config.focusMin);
  if (timer.overrideFocusMin === nextMin) return false;
  timer.overrideFocusMin = nextMin;
  syncTimerClock();
  return true;
}

function clearStagedPlannedBlock(goalId = null, domainId = null) {
  if (!isTimerIdle() || isRecoveryMode()) return false;
  if (!timer.activeBlockId && timer.overrideFocusMin === null) return false;
  if (goalId && timer.activeBlockId) {
    const blk = (state.days[activeDateKey]?.blocks || []).find((b) => b.id === timer.activeBlockId && (b.state === 'anchored' || b.state === 'bead'));
    if (blk && blk.goalId === goalId && (!domainId || blk.domainId === domainId)) return false;
  }
  timer.activeBlockId = null;
  timer.overrideFocusMin = null;
  syncTimerClock();
  return true;
}

function detachActiveBlockIfGoalMismatch(nextGoalId) {
  if (isTimerIdle() || !timer.activeBlockId || !nextGoalId) return false;
  const dayKey = isValidIsoDate(timer.startedDateKey) ? timer.startedDateKey : activeDateKey;
  const blk = (state.days[dayKey]?.blocks || []).find((b) => b.id === timer.activeBlockId && b.state !== 'inscribed');
  if (!blk || blk.goalId === nextGoalId) return false;
  const blkGoal = blk.goalId ? findGoalById(blk.goalId) : null;
  if (!blkGoal || isGoalTerminal(blkGoal)) return false;
  setTimerActiveBlock(null);
  return true;
}

function isBlockLiveActive(blockId) {
  return Boolean(blockId && timer.activeBlockId === blockId && !isTimerIdle());
}

function findAutoStartBead(s = state, dateKey = activeDateKey, nowMs = Date.now()) {
  const beads = getUnscheduledBeads(s?.days?.[dateKey]);
  if (beads.length === 0) return null;
  const goal = getActiveGoal(s);
  const dom = getActiveDomain(s);
  const matching = beads.filter((b) => b.goalId === goal.id && b.domainId === dom.id);
  if (matching.length === 0) return null;
  const curBucket = getCurrentDayBucket(nowMs, s?.config?.dayCutoffMin);
  return matching.find((b) => b.bucket === curBucket)
    || matching.find((b) => b.bucket === 'anytime')
    || null;
}

function getLiveFocusTimelineSegment(dateKey, now = Date.now()) {
  if (timer.phase !== 'focus' || isTimerIdle()) return null;
  const attrKey = isValidIsoDate(timer.startedDateKey) ? timer.startedDateKey : activeDateKey;
  if (attrKey !== dateKey) return null;
  if (!isValidIsoDate(dateKey)) return null;
  const elapsedMs = getTimerElapsedMs(now);
  const startTs = Math.max(0, now - elapsedMs);
  const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const maxEnd = 1440 + cut;
  const rawStart = timestampToLocalDayMin(startTs, dateKey, cut);
  const rawEnd = timestampToLocalDayMin(now, dateKey, cut);
  if (rawStart === null || rawEnd === null) return null;
  const startMin = Math.max(0, Math.min(maxEnd - 2, rawStart));
  const endMin = Math.max(startMin + 1, Math.min(maxEnd, rawEnd));
  const goal = getActiveGoal();
  const dom = getActiveDomain();
  return {
    blockId: timer.activeBlockId || null,
    startMin,
    endMin,
    elapsedMin: Math.max(1, Math.round(elapsedMs / 60000)),
    goalId: goal.id,
    domainId: dom.id,
    accentToken: sanitizeAccentToken(goal.accentToken, goal.kind),
    intent: state.local.intentText.trim().slice(0, 100),
    posture: state.local.posture,
    isRecovery: isRecoveryMode(),
    isOvertime: isTimerOvertime(),
    isPaused: timer.status === 'paused'
  };
}

let liveContextDebounceId = null;

function clearLiveContextDebounce() {
  if (liveContextDebounceId !== null) {
    clearTimeout(liveContextDebounceId);
    liveContextDebounceId = null;
  }
}

function flushActiveFocusContext() {
  if (liveContextDebounceId === null) return;
  clearLiveContextDebounce();
  if (isTimerRunning()) {
    writeLiveTimer();
    timerHooks.renderDaylinePulse?.(true);
  }
}

function writeLiveTimer() {
  clearLiveContextDebounce();
  if (!isTimerRunning()) return;
  const g = getActiveGoal();
  const d = getActiveDomain();
  const now = Date.now();
  const targetMs = timer.targetSec * 1000;
  const endsAt = now + (targetMs - getTimerElapsedMs(now));
  lsSet(storageScope.liveKey, JSON.stringify({
    v: SCHEMA_VERSION, tabId: storage.getTabId(),
    phase: timer.phase, mode: timer.mode, status: timer.status,
    targetSec: timer.targetSec,
    accumulatedMs: timer.accumulatedMs, segmentStartedAt: timer.segmentStartedAt,
    endsAt, overtimeChimed: timer.overtimeChimed,
    overrideFocusMin: timer.overrideFocusMin, startedDateKey: timer.startedDateKey || getActiveDateKey(),
    activeBlockId: timer.activeBlockId || null,
    goalId: g.id, domainId: d.id, posture: state.local.posture,
    intent: state.local.intentText.trim().slice(0, 100),
    restTitle: timer.phase === 'rest' ? getActiveRestTitle() : ''
  }));
}
const clearLiveTimer = () => lsDel(storageScope.liveKey);
function readLiveTimer() {
  try {
    const raw = lsGet(storageScope.liveKey);
    const p = raw ? JSON.parse(raw) : null;
    if (!p || p.v !== SCHEMA_VERSION || (p.phase !== 'focus' && p.phase !== 'rest')) return null;
    const targetSec = Number(p.targetSec);
    if (!Number.isFinite(targetSec) || targetSec <= 0) return null;
    return hasElapsedSnapshot(p) ? p : null;
  } catch (_err) { return null; }
}

function stopActiveClock(keepLiveTimer = false) {
  clearLiveContextDebounce();
  disarmFocusDone();
  stopInterval();
  if (!keepLiveTimer) clearLiveTimer();
  releaseWakeLock();
}

function evaluateFocusFinish(elapsedSec = getTimerElapsedSec(), targetSec = timer.targetSec) {
  const safeTarget = Math.max(TIMER_MIN_LOG_SEC, Number(targetSec) || state.config.focusMin * 60);
  const safeElapsed = Math.max(0, Number(elapsedSec) || 0);
  const minLogSec = Math.max(TIMER_MIN_LOG_SEC, Math.ceil(safeTarget * TIMER_MIN_RATIO));
  const ratio = safeElapsed / safeTarget;
  const canLog = safeElapsed >= minLogSec;
  const isFull = ratio >= TIMER_FULL_RATIO;
  const minutes = canLog ? clampInt(Math.round(safeElapsed / 60), 1, 240, 1) : 0;
  const plannedMinutes = clampInt(Math.round(safeTarget / 60), 1, 180, state.config.focusMin);
  return { canLog, isFull, isPartial: canLog && !isFull, minutes, plannedMinutes, ratio, minLogSec };
}

function syncTimerClock() {
  timer.targetSec = phaseMinutes(timer.phase) * 60;
  timer.accumulatedMs = 0;
  timer.segmentStartedAt = 0;
  timer.overtimeChimed = false;
}

function resolveRestSelectionIdx(preferredId = null, s = state) {
  const list = getRestActivities(s);
  let nextIdx = clampInt(timer.selectedRestIdx, 0, list.length - 1, 0);
  if (preferredId) {
    const found = list.findIndex((a) => a.id === preferredId);
    if (found >= 0) nextIdx = found;
  }
  return clampInt(nextIdx, 0, list.length - 1, 0);
}

function setTimerSelectedRestIdx(nextIdx) {
  const maxIdx = Math.max(0, getRestActivities(state).length - 1);
  timer.selectedRestIdx = clampInt(nextIdx, 0, maxIdx, 0);
  return timer.selectedRestIdx;
}

function syncIdleTimerFromState(syncClock = true) {
  if (!isTimerIdle() || isRecoveryMode()) return;
  const maxIdx = Math.max(0, getRestActivities(state).length - 1);
  timer.selectedRestIdx = clampInt(state.local.lastRestIdx, 0, maxIdx, 0);
  if (syncClock) syncTimerClock();
}

function selectRestActivity(nextIdx) {
  const maxIdx = Math.max(0, getRestActivities(state).length - 1);
  const idx = clampInt(nextIdx, 0, maxIdx, 0);
  timer.selectedRestIdx = idx;
  timer.restDone = false;
  if (storage.getMode() !== 'readonly') {
    storage.mutateLocal(() => { state.local.lastRestIdx = idx; });
  }
  if (timer.phase === 'rest' && isTimerRunning()) writeLiveTimer();
  timerHooks.renderRestView?.();
}

const shuffleRestActivity = () => selectRestActivity(pickNextRestIdx(timer.selectedRestIdx, state));

function setRestActivityDone(done) {
  timer.restDone = Boolean(done);
  byId('rest-featured-box').classList.toggle('is-done', timer.restDone);
}

function buildActiveFocusStatus() {
  if (isRecoveryMode()) return getVoiceCopy(state.config.voice).timerRecRunning(getTargetMinutes());
  const dom = getActiveDomain();
  const intent = state.local.intentText.trim();
  if (intent && !getDesignCraft(state).veil) return `Active: ${dom.name} — ${intent}`;
  return `Active: ${dom.name} · ${getVoiceCopy(state.config.voice).timerActiveSub}`;
}

function getRestCueText(voice = state.config.voice, mins = state.config.restMin) {
  const minWord = mins === 1 ? '1 quiet minute' : `${mins} quiet minutes`;
  return getVoiceCopy(voice).restCue(minWord);
}

const TIMER_VOICE_STATUS_KEYS = ['timerInit', 'timerPaused', 'timerOvertimeFocus', 'timerOvertimeRest'];
function syncTimerVoiceCopy() {
  const vc = getVoiceCopy(state.config.voice);
  for (const key of TIMER_VOICE_STATUS_KEYS) {
    if (timer.statusMsg === VOICE_COPY.calm[key] || timer.statusMsg === VOICE_COPY.direct[key]) {
      timer.statusMsg = vc[key];
      return;
    }
  }
  if (
    timer.phase === 'rest'
    && isTimerIdle()
    && (timer.statusMsg === getRestCueText('calm', state.config.restMin) || timer.statusMsg === getRestCueText('direct', state.config.restMin))
  ) {
    timer.statusMsg = getRestCueText(state.config.voice, state.config.restMin);
    return;
  }
  const recMins = getTargetMinutes();
  if (
    timer.statusMsg === VOICE_COPY.calm.timerRecLaunch(recMins, state.config.focusMin)
    || timer.statusMsg === VOICE_COPY.direct.timerRecLaunch(recMins, state.config.focusMin)
  ) {
    timer.statusMsg = vc.timerRecLaunch(recMins, state.config.focusMin);
  } else if (timer.status === 'running' && timer.phase === 'focus') {
    timer.statusMsg = buildActiveFocusStatus();
  }
}

function syncActiveFocusContext(updateStatusEl = false, debounceLive = false) {
  if (timer.phase === 'focus' && timer.status === 'running' && !isRecoveryMode()) {
    timer.statusMsg = buildActiveFocusStatus();
    if (updateStatusEl) byId('status-line').textContent = timer.statusMsg;
  }
  if (updateStatusEl && timer.phase === 'focus') timerHooks.syncIntentPin?.();
  if (isTimerRunning()) {
    if (debounceLive) {
      clearLiveContextDebounce();
      liveContextDebounceId = setTimeout(flushActiveFocusContext, 200);
    } else {
      writeLiveTimer();
      timerHooks.renderDaylinePulse?.(true);
    }
  }
}

function invalidateWithTransition(vtType = '') {
  if (vtType) {
    (timerHooks.runViewTransition || ((fn) => { fn(false); return false; }))((usedVt) => {
      focusUi.skipMorphOnce = usedVt;
      timerHooks.invalidateViews?.(['focus', 'plan', 'insights']);
    }, vtType);
  } else {
    timerHooks.invalidateViews?.(['focus', 'plan', 'insights']);
  }
}

function enterPhaseIdle(nextPhase, opts = {}) {
  const phaseChanged = timer.phase !== nextPhase;
  stopActiveClock(false);

  timer.phase = nextPhase;
  timer.status = 'idle';
  timer.startedDateKey = null;
  timer.activeBlockId = null;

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
        storage.mutateLocal(() => { state.local.lastRestIdx = nextIdx; });
      }
    }
  }
  syncTimerClock();
  if (opts.statusMsg) timer.statusMsg = opts.statusMsg;
  if (opts.autoStart) {
    dispatchTimer('START', { statusMsg: opts.statusMsg, fullRender: true, vtType: phaseChanged ? 'phase' : '' });
  } else {
    invalidateWithTransition(phaseChanged ? 'phase' : '');
  }
}

function logFocusBlock(dateKey, mins, isRecovery, snapOverride) {
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  const cleanMins = clampInt(mins, 1, 240, state.config.focusMin);
  const goal = (snapOverride?.goalId && findGoalById(snapOverride.goalId)) || getActiveGoal();
  const domain = (snapOverride?.domainId && findDomainById(goal.id, snapOverride.domainId))
    || (goal.id === state.workspace.activeGoalContextId ? getActiveDomain() : null)
    || getActiveDomains(goal)[0]
    || goal.domains[0]
    || getActiveDomain();
  const intent = typeof snapOverride?.intent === 'string' ? snapOverride.intent.trim().slice(0, 100) : state.local.intentText.trim().slice(0, 100);
  const posture = snapOverride?.posture === 'standing'
    ? 'standing'
    : (snapOverride?.posture === 'seated' ? 'seated' : state.local.posture);
  const endAt = (typeof snapOverride?.ts === 'number' && Number.isFinite(snapOverride.ts) && snapOverride.ts > 0)
    ? Math.min(Date.now(), Math.round(snapOverride.ts))
    : Date.now();
  const startAt = (typeof snapOverride?.startAt === 'number' && Number.isFinite(snapOverride.startAt) && snapOverride.startAt > 0 && snapOverride.startAt <= endAt)
    ? Math.round(snapOverride.startAt)
    : Math.max(0, endAt - cleanMins * 60000);

  const rawRating = snapOverride?.rating;
  const rating = isValidRating(rawRating) ? rawRating : null;
  const isPartial = Boolean(snapOverride?.isPartial);
  const plannedMin = (snapOverride?.plannedMinutes !== null && snapOverride?.plannedMinutes !== undefined)
    ? clampInt(snapOverride.plannedMinutes, 1, 240, cleanMins)
    : cleanMins;
  const source = isPartial
    ? 'partial'
    : (isRecovery ? 'recovery' : (snapOverride?.isManual ? 'manual' : 'timer'));
  const targetBlockId = (typeof snapOverride?.blockId === 'string' && snapOverride.blockId) ? snapOverride.blockId : null;
  const findInscribeTarget = (blocks) => {
    if (!targetBlockId || !Array.isArray(blocks)) return null;
    return blocks.find((b) => {
      if (!b || b.kind !== 'focus' || b.id !== targetBlockId || b.state === 'inscribed') return false;
      if (b.goalId === goal.id) return true;
      const blkGoal = b.goalId ? findGoalById(b.goalId) : null;
      return !blkGoal || isGoalTerminal(blkGoal);
    }) || null;
  };
  const preBlocks = state.days[key]?.blocks;
  if (Array.isArray(preBlocks) && preBlocks.length >= MAX_BLOCKS_PER_DAY && !findInscribeTarget(preBlocks)) {
    return 0;
  }

  let inscribedBlock = null;
  const ok = storage.mutateDay(key, () => {
    const day = ensureDay(state, key);
    const existing = findInscribeTarget(day.blocks);
    if (!existing && day.blocks.length >= MAX_BLOCKS_PER_DAY) return;
    if (!day.floorLocked) {
      const r = resolveDayRhythm(state, key, day);
      day.floorLocked = { value: r.floor, unit: r.unit };
    }
    if (existing) {
      existing.state = 'inscribed';
      existing.bucket = null;
      existing.goalId = goal.id;
      existing.domainId = domain.id;
      existing.intent = intent;
      existing.posture = posture;
      existing.plannedMin = existing.plannedMin || plannedMin;
      existing.startAt = startAt;
      existing.endAt = endAt;
      existing.actualMin = cleanMins;
      existing.source = source;
      existing.rating = rating;
      inscribedBlock = existing;
    } else {
      inscribedBlock = {
        id: makeId('blk'), kind: 'focus', state: 'inscribed',
        goalId: goal.id, domainId: domain.id, intent, posture,
        bucket: null, plannedStartMin: null, plannedMin,
        startAt, endAt, actualMin: cleanMins, source, rating,
        ref: sanitizeBlockRef(snapOverride?.ref)
      };
      day.blocks.unshift(inscribedBlock);
    }
  }, { immediate: true });
  if (ok && inscribedBlock) {
    if (key === activeDateKey) {
      const r = resolveDayRhythm(state, key, state.days[key]);
      if (r.unit === 'minutes' || !isPartial) {
        focusUi.igniteFloorIdx = Math.max(0, getDaySummary(state.days[key]).blocks - 1);
      }
    }
    emitBlockLifecycle('block:inscribed', { dateKey: key, block: inscribedBlock, isPartial });
  }
  return ok && inscribedBlock ? cleanMins : 0;
}

function getActiveRestTitle() {
  const restActivities = getRestActivities(state);
  const item = restActivities[clampInt(timer.selectedRestIdx, 0, Math.max(0, restActivities.length - 1), 0)];
  return item?.title || 'Screen-free rest';
}

function logRestBlock(dateKey, mins, opts = {}) {
  if (storage.getMode() === 'readonly') return 0;
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  if ((state.days[key]?.blocks?.length || 0) >= MAX_BLOCKS_PER_DAY) return 0;
  const cleanMins = clampInt(mins, 1, 240, state.config.restMin);
  const endAt = (typeof opts?.ts === 'number' && Number.isFinite(opts.ts) && opts.ts > 0)
    ? Math.min(Date.now(), Math.round(opts.ts))
    : Date.now();
  const startAt = (typeof opts?.startAt === 'number' && Number.isFinite(opts.startAt) && opts.startAt > 0 && opts.startAt <= endAt)
    ? Math.round(opts.startAt)
    : Math.max(0, endAt - cleanMins * 60000);
  const plannedMin = clampInt(opts?.plannedMinutes, 1, 240, state.config.restMin);
  const intent = String(opts?.intent || 'Screen-free rest').trim().slice(0, 100);
  let added = false;
  const ok = storage.mutateDay(key, () => {
    const day = ensureDay(state, key);
    if (day.blocks.length >= MAX_BLOCKS_PER_DAY) return;
    day.blocks.push({
      id: makeId('blk'), kind: 'rest', state: 'inscribed',
      intent, plannedMin, startAt, endAt, actualMin: cleanMins, source: 'timer'
    });
    added = true;
  }, { immediate: true });
  return ok && added ? cleanMins : 0;
}

function syncTimerUiAndRemote(invalidatePlan = false) {
  timerHooks.syncFocusIfActive?.(() => { timerHooks.renderStageChrome?.(); });
  timerHooks.renderClockTick?.();
  timerHooks.renderDaylinePulse?.(true);
  if (invalidatePlan && shellUi.activeView !== 'plan') timerHooks.invalidateViews?.(['plan']);
  if (timerHooks.isRemoteSyncPending?.()) void timerHooks.maybeApplyRemoteSync?.();
}

const TIMER_TRANSITIONS = {
  TOGGLE(payload) {
    return dispatchTimer(isTimerRunning() ? 'PAUSE' : 'START', payload);
  },

  START(payload, vc) {
    if (isTimerRunning()) return false;
    disarmFocusDone();
    if (state.device.chime) ensureAudioCtx();
    let autoClaimedBead = false;
    if (timer.status === 'idle') {
      timer.startedDateKey = getActiveDateKey();
      if (timer.phase === 'focus' && !isRecoveryMode() && !timer.activeBlockId && !state.local.intentText.trim()) {
        const autoBead = findAutoStartBead(state, timer.startedDateKey, Date.now());
        if (autoBead) {
          timer.activeBlockId = autoBead.id;
          timer.overrideFocusMin = clampInt(autoBead.plannedMin, 1, 180, state.config.focusMin);
          autoClaimedBead = true;
          if (storage.getMode() !== 'readonly' && (autoBead.intent || autoBead.posture !== state.local.posture)) {
            const hasIntent = Boolean(autoBead.intent);
            const postureDiff = (autoBead.posture === 'standing' || autoBead.posture === 'seated') && autoBead.posture !== state.local.posture;
            if (hasIntent || postureDiff) {
              storage.mutateLocal(() => {
                if (hasIntent) state.local.intentText = autoBead.intent.slice(0, 100);
                if (postureDiff) state.local.posture = autoBead.posture;
              });
            }
          }
        }
      }
      syncTimerClock();
    } else if (!timer.startedDateKey) {
      timer.startedDateKey = getActiveDateKey();
    }
    const alreadyOvertime = timer.accumulatedMs >= timer.targetSec * 1000;
    timer.status = alreadyOvertime ? 'overtime' : 'running';
    timer.segmentStartedAt = Date.now();
    timer.statusMsg = payload.statusMsg || (timer.phase === 'focus'
      ? (alreadyOvertime ? vc.timerOvertimeFocus : buildActiveFocusStatus())
      : (alreadyOvertime ? vc.timerOvertimeRest : 'Screen-free rest running. Step away from all screens.'));
    ensureTimerInterval(true);
    writeLiveTimer();
    storage.broadcastTimerStart(timer.phase);
    void acquireWakeLock(isTimerRunning);
    if (getDesignCraft(state).veil) {
      if (focusUi.intervalsOpen) {
        focusUi.intervalsOpen = false;
        if (!payload.fullRender) timerHooks.renderDurations?.();
      }
      if (timer.phase === 'rest' && focusUi.restListOpen) {
        focusUi.restListOpen = false;
        if (!payload.fullRender) timerHooks.renderRestView?.();
      }
    }
    if (payload.fullRender) {
      invalidateWithTransition(payload.vtType || '');
    } else {
      timerHooks.syncFocusIfActive?.(() => {
        if (autoClaimedBead) { timerHooks.renderDomainAndIntent?.(); timerHooks.renderGuardrails?.(); }
        timerHooks.renderStageChrome?.();
      });
      timerHooks.renderClockTick?.();
      timerHooks.renderDaylinePulse?.(true);
      if ((timer.phase === 'focus' || autoClaimedBead || timer.activeBlockId) && shellUi.activeView !== 'plan') {
        timerHooks.invalidateViews?.(['plan']);
      }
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
    syncTimerUiAndRemote(timer.phase === 'focus' || Boolean(timer.activeBlockId));
    return true;
  },

  RESET(payload) {
    const hadPlanLive = timer.phase === 'focus' || Boolean(timer.activeBlockId);
    stopActiveClock(false);
    timer.status = 'idle';
    timer.startedDateKey = null;
    timer.activeBlockId = null;
    timer.mode = 'standard';
    timer.overrideFocusMin = null;
    if (payload.resetPhase) {
      timer.phase = 'focus';
      timer.lastLoggedDayKey = null;
      timer.restDone = false;
      timer.selectedRestIdx = clampInt(state.local.lastRestIdx, 0, Math.max(0, getRestActivities(state).length - 1), 0);
    }
    syncTimerClock();
    timer.statusMsg = payload.statusMsg || 'Timer reset.';
    syncTimerUiAndRemote(hadPlanLive);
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
    if (timerHooks.isRemoteSyncPending?.()) void timerHooks.maybeApplyRemoteSync?.();
    return true;
  },

  LAUNCH_RECOVERY(payload, vc) {
    const mins = clampInt(payload.minutes, 1, 60, 10);
    timer.mode = 'recovery';
    timer.overrideFocusMin = mins;
    enterPhaseIdle('focus', {
      keepRecovery: true,
      autoStart: true,
      statusMsg: vc.timerRecLaunch(mins, state.config.focusMin)
    });
    return true;
  },

  FINISH(payload) {
    if (isTimerIdle()) return false;
    disarmFocusDone();
    const now = Date.now();
    const elapsedSec = getTimerElapsedSec(now);
    const autoEnd = Boolean(payload.autoEnd);
    const attributionKey = isValidIsoDate(timer.startedDateKey) ? timer.startedDateKey : getActiveDateKey();

    if (timer.phase === 'focus') {
      const evalRes = evaluateFocusFinish(elapsedSec, timer.targetSec);
      if (!evalRes.canLog) return false;
      const logMins = autoEnd ? evalRes.plannedMinutes : evalRes.minutes;
      const finishTs = autoEnd
        ? Math.min(now, Math.round(now - Math.max(0, elapsedSec - timer.targetSec) * 1000))
        : now;
      const logged = logFocusBlock(attributionKey, logMins, isRecoveryMode(), {
        ts: finishTs,
        startAt: Math.max(0, finishTs - Math.round((autoEnd ? timer.targetSec : elapsedSec) * 1000)),
        isPartial: autoEnd ? false : evalRes.isPartial,
        plannedMinutes: evalRes.plannedMinutes,
        blockId: timer.activeBlockId
      });
      if (!logged) {
        const failMsg = storage.getMode() === 'readonly'
          ? 'Storage is read-only — block could not be saved.'
          : `Daily limit of ${MAX_BLOCKS_PER_DAY} blocks reached — block could not be saved.`;
        if (isTimerRunning()) {
          dispatchTimer('PAUSE', { statusMsg: failMsg });
        } else {
          timer.statusMsg = failMsg;
          timerHooks.syncFocusIfActive?.(() => { timerHooks.renderStageChrome?.(); });
        }
        return false;
      }
      timer.lastLoggedDayKey = attributionKey;
      const isPartialFinish = evalRes.isPartial && !autoEnd;
      const shouldAutoStartRest = state.config.autoRest && !isPartialFinish;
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

    // Rest phase finish (record honest screen-free breathing spacer when >= 1m elapsed)
    const activeRestTitle = getActiveRestTitle();
    if (autoEnd || elapsedSec >= 60) {
      const restMins = autoEnd ? clampInt(Math.round(timer.targetSec / 60), 1, 240, state.config.restMin) : clampInt(Math.round(elapsedSec / 60), 1, 240, 1);
      const finishTs = autoEnd
        ? Math.min(now, Math.round(now - Math.max(0, elapsedSec - timer.targetSec) * 1000))
        : now;
      logRestBlock(attributionKey, restMins, {
        ts: finishTs,
        startAt: Math.max(0, finishTs - Math.round((autoEnd ? timer.targetSec : elapsedSec) * 1000)),
        plannedMinutes: clampInt(Math.round(timer.targetSec / 60), 1, 240, state.config.restMin),
        intent: activeRestTitle
      });
    }
    if (autoEnd && !timer.overtimeChimed) playChime('rest-done');
    showToast(autoEnd ? 'Rest complete. Ready for your next focus block.' : 'Rest done. Ready for your next focus block.');
    enterPhaseIdle('focus', {
      autoStart: false,
      statusMsg: autoEnd
        ? 'Rest finished. Welcome back — pick your next Domain or Intent.'
        : 'Rest done. Welcome back — ready when you are.'
    });
    if (timerHooks.isRemoteSyncPending?.()) void timerHooks.maybeApplyRemoteSync?.();
    return true;
  },

  TICK(_payload, vc) {
    checkMidnightRollover();
    if (!isTimerRunning()) return false;
    const now = Date.now();
    if (timer.doneArmedUntil > 0 && now >= timer.doneArmedUntil) {
      disarmFocusDone();
      timerHooks.syncFocusDoneButton?.(true);
    }
    const rem = getTimerRemainingSec(now);
    if (rem <= 0) {
      if (timer.status === 'running' && state.config.timerEndBehavior === 'auto') {
        timerHooks.renderClockTick?.();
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
        timerHooks.syncFocusIfActive?.(() => { timerHooks.renderStageChrome?.(); });
      }
    }
    timerHooks.renderClockTick?.();
    return true;
  }
};

function dispatchTimer(event, payload = {}) {
  const handler = TIMER_TRANSITIONS[event];
  return handler ? handler(payload, getVoiceCopy(state.config.voice)) : false;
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
      timerHooks.syncFocusDoneButton?.(true);
    }, TIMER_DONE_ARM_MS);
    timerHooks.syncFocusDoneButton?.(true);
    return false;
  }
  return dispatchTimer('FINISH');
}

function restoreLiveTimer() {
  if (isTimerRunning() || !isTimerIdle()) return false;
  const live = readLiveTimer();
  if (!live) return false;
  const now = Date.now();
  const targetSec = Math.max(TIMER_MIN_LOG_SEC, Number(live.targetSec) || phaseMinutes(live.phase) * 60);
  const targetMs = targetSec * 1000;
  const elapsedMs = live.accumulatedMs + Math.max(0, now - live.segmentStartedAt);
  const overtimeMs = elapsedMs - targetMs;

  if (overtimeMs > LIVE_MAX_STALE_MS) { clearLiveTimer(); return false; }

  const plannedMins = clampInt(Math.round(targetSec / 60), 1, 180, state.config.focusMin);
  const isRec = live.mode === 'recovery';
  const recoverCapMs = Math.max(targetSec * 2, OVERTIME_RECOVER_MIN_SEC) * 1000;

  if (overtimeMs < 0 || ((state.config.timerEndBehavior === 'overtime' || live.status === 'overtime') && overtimeMs <= recoverCapMs)) {
    timer.phase = live.phase;
    timer.mode = isRec ? 'recovery' : 'standard';
    timer.startedDateKey = isValidIsoDate(live.startedDateKey) ? live.startedDateKey : getActiveDateKey();
    timer.activeBlockId = (typeof live.activeBlockId === 'string' && live.activeBlockId) ? live.activeBlockId : null;
    timer.targetSec = targetSec;
    timer.accumulatedMs = Math.max(0, elapsedMs);
    timer.segmentStartedAt = 0;
    timer.overtimeChimed = overtimeMs >= 0 || Boolean(live.overtimeChimed);
    timer.overrideFocusMin = (typeof live.overrideFocusMin === 'number' && Number.isFinite(live.overrideFocusMin))
      ? clampInt(live.overrideFocusMin, 1, 180, isRec ? 10 : state.config.focusMin)
      : null;
    let alignedRestIdx = false;
    if (live.phase === 'rest' && typeof live.restTitle === 'string' && live.restTitle.trim()) {
      const targetTitle = live.restTitle.trim().toLowerCase();
      const matchedIdx = getRestActivities(state).findIndex((a) => String(a.title || '').trim().toLowerCase() === targetTitle);
      if (matchedIdx >= 0) {
        timer.selectedRestIdx = matchedIdx;
        alignedRestIdx = true;
      }
    }
    timer.status = 'paused';
    dispatchTimer('START');
    if (alignedRestIdx) timerHooks.syncFocusIfActive?.(() => { timerHooks.renderRestView?.(); });
    showToast(overtimeMs >= 0
      ? `Resumed ${timer.phase} overtime after reload.`
      : `Resumed active ${timer.phase} timer after reload.`);
    return true;
  }

  const finishTs = Number.isFinite(live.endsAt) && live.endsAt > 0
    ? Math.min(now, live.endsAt)
    : Math.min(now, live.segmentStartedAt + Math.max(0, targetMs - live.accumulatedMs));
  if (live.phase === 'focus') {
    const attrKey = isValidIsoDate(live.startedDateKey) ? live.startedDateKey : getActiveDateKey();
    const mins = logFocusBlock(attrKey, plannedMins, isRec, { ...live, ts: finishTs, plannedMinutes: plannedMins, blockId: live.activeBlockId || null });
    if (!mins) {
      if (storage.getMode() === 'readonly') return false;
      clearLiveTimer();
      const capMsg = `Daily limit of ${MAX_BLOCKS_PER_DAY} blocks reached — completed session could not be saved.`;
      enterPhaseIdle('focus', { autoStart: false, statusMsg: capMsg });
      showToast(capMsg);
      return false;
    }
    clearLiveTimer();
    timer.lastLoggedDayKey = attrKey;
    enterPhaseIdle('rest', {
      rotateRest: true, autoStart: false,
      statusMsg: `Recovered completed ${mins}m focus block after reload. Rest when ready.`
    });
    showToast(`Logged completed ${mins}m focus block after reload.`);
  } else {
    const attrKey = isValidIsoDate(live.startedDateKey) ? live.startedDateKey : getActiveDateKey();
    const restMins = clampInt(Math.round(targetSec / 60), 1, 240, state.config.restMin);
    if (restMins >= 1) {
      const restOk = logRestBlock(attrKey, restMins, {
        ts: finishTs,
        startAt: Math.max(0, finishTs - Math.round(targetSec * 1000)),
        plannedMinutes: restMins,
        intent: (typeof live.restTitle === 'string' && live.restTitle.trim()) ? live.restTitle.trim().slice(0, 100) : getActiveRestTitle()
      });
      if (!restOk) {
        if (storage.getMode() === 'readonly') return false;
        clearLiveTimer();
        const capMsg = `Daily limit of ${MAX_BLOCKS_PER_DAY} blocks reached — completed rest session could not be saved.`;
        enterPhaseIdle('focus', { autoStart: false, statusMsg: capMsg });
        showToast(capMsg);
        return false;
      }
    }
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

function setDurations(focusMin, restMin, opts = {}) {
  const idle = isTimerIdle() && !isRecoveryMode();
  const detachStaged = idle && !opts?.preserveStaged;
  const prevR = state.config.restMin;
  const nextF = clampInt(focusMin, 1, 180, state.config.focusMin);
  const nextR = clampInt(restMin, 1, 60, state.config.restMin);
  const focusChanged = nextF !== state.config.focusMin;
  if (!focusChanged && nextR === state.config.restMin) {
    if (detachStaged && (timer.overrideFocusMin !== null || timer.activeBlockId !== null)) {
      const hadBlock = Boolean(timer.activeBlockId);
      clearStagedPlannedBlock();
      if (hadBlock) timerHooks.invalidateViews?.(['focus', 'plan']);
      else timerHooks.syncFocusIfActive?.(() => { timerHooks.renderDurations?.(); timerHooks.renderStageChrome?.(); timerHooks.renderClockTick?.(); });
      return true;
    }
    if (shellUi.activeView === 'focus') timerHooks.renderDurations?.();
    return false;
  }
  if (!storage.mutateConfig(() => { state.config.focusMin = nextF; state.config.restMin = nextR; })) {
    if (shellUi.activeView === 'focus') timerHooks.renderDurations?.();
    return false;
  }

  const hadBlock = detachStaged && Boolean(timer.activeBlockId);
  if (idle) {
    if (detachStaged) {
      if (!clearStagedPlannedBlock()) syncTimerClock();
    } else if (timer.phase === 'rest') {
      syncTimerClock();
    }
    if (timer.phase === 'rest' && (timer.statusMsg === getRestCueText('calm', prevR) || timer.statusMsg === getRestCueText('direct', prevR))) {
      timer.statusMsg = getRestCueText(state.config.voice, nextR);
    }
  }
  if (hadBlock) {
    timerHooks.invalidateViews?.(['focus', 'plan']);
  } else {
    timerHooks.syncFocusIfActive?.(() => {
      timerHooks.renderDurations?.();
      timerHooks.renderStageChrome?.();
      timerHooks.renderRestView?.();
      timerHooks.renderClockTick?.();
      if (focusUi.daylineMode === 'stream') timerHooks.renderTodayDayline?.();
    });
    timerHooks.invalidateViews?.(['plan']);
  }
  return true;
}

function setTimerEndBehavior(nextBehavior) {
  const clean = sanitizeTimerEndBehavior(nextBehavior);
  if (state.config.timerEndBehavior === clean) return;
  if (timerHooks.ensureWritable && !timerHooks.ensureWritable()) return;
  storage.mutateConfig(() => { state.config.timerEndBehavior = clean; });
  timerHooks.syncFocusIfActive?.(() => timerHooks.renderDurations?.());
}

const stepDefaultFocus = (dir) => {
  const base = state.config.focusMin;
  return setDurations(base + dir * getFocusStep(base, dir), state.config.restMin);
};
const stepFocus = (dir) => {
  if (isTimerIdle() && !isRecoveryMode() && timer.overrideFocusMin !== null) {
    const base = timer.overrideFocusMin;
    const nextMin = clampInt(base + dir * getFocusStep(base, dir), 1, 180, base);
    if (nextMin === base) return false;
    timer.overrideFocusMin = nextMin;
    syncTimerClock();
    timerHooks.syncFocusIfActive?.(() => { timerHooks.renderStageChrome?.(); timerHooks.renderClockTick?.(); });
    return true;
  }
  return stepDefaultFocus(dir);
};
const stepRest = (dir) => setDurations(state.config.focusMin, state.config.restMin + dir, { preserveStaged: true });

function launchRecoverySprint(minutes) {
  if (timerHooks.ensureWritable && !timerHooks.ensureWritable()) return;
  const restartIntent = byId('input-recovery-intent').value.trim().slice(0, 100);
  if (restartIntent) {
    storage.mutateLocal(() => {
      state.local.intentText = restartIntent;
    }, { immediate: true });
  }
  timerHooks.closeModal?.('recovery-modal');

  timerHooks.setWorkspaceView?.('focus');
  dispatchTimer('LAUNCH_RECOVERY', { minutes });
  showToast(getVoiceCopy(state.config.voice).timerRecToast(timer.overrideFocusMin));
}

registerRuntimeHooks({ onMidnightResetTimer: () => { clearStagedPlannedBlock(); } });
