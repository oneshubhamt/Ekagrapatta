/* =========================================================================
 * 4B. ELAPSED-BASED TIMER STATE MACHINE & LIVE PERSISTENCE
 * ========================================================================= */
import {
  LIVE_MAX_STALE_MS,
  MAX_BLOCKS_PER_DAY,
  OVERTIME_RECOVER_MIN_SEC,
  SCHEMA_VERSION,
  TIMER_DONE_ARM_MS,
  TIMER_FULL_RATIO,
  TIMER_MIN_LOG_SEC,
  TIMER_MIN_RATIO,
  VOICE_COPY,
  getVoiceCopy
} from '../core/constants';
import {
  assertNever,
  clampInt,
  isRecord,
  isValidIsoDate,
  isValidRating,
  lsDel,
  lsGet,
  lsSet,
  makeId,
  parseEntityId,
  timestampToLocalDayMin
} from '../core/utils';
import {
  getDesignCraft,
  getRestActivities,
  isGoalTerminal,
  sanitizeAccentToken,
  sanitizeBlockRef,
  sanitizeDayCutoff,
  sanitizeTimerEndBehavior
} from '../core/schema';
import {
  activeDateKey,
  findDomainById,
  findGoalById,
  state
} from '../core/store';
import {
  getActiveDomain,
  getActiveDomains,
  getActiveGoal,
  getCurrentDayBucket,
  getDaySummary,
  getInscribedFocusBlocks,
  getUnscheduledBeads,
  pickNextRestIdx,
  resolveDayRhythm
} from '../core/selectors';
import { storage } from '../storage/engine';
import {
  checkMidnightRollover,
  emitBlockLifecycle,
  getActiveDateKey,
  shellUi,
  showToast
} from '../runtime/state';
import {
  acquireWakeLock,
  ensureAudioCtx,
  playChime,
  releaseWakeLock
} from '../runtime/cues';
import type {
  AppVoice,
  Block,
  BlockId,
  BlockRef,
  DomainId,
  GoalId,
  InscribedFocusBlock,
  IsoDateKey,
  LiveFocusTimelineSegment,
  LiveTimerSnapshot,
  PlannedFocusBlock,
  Posture,
  ReadonlyBeadFocusBlock,
  ReadonlyWorkspaceState,
  RestActivityId,
  SetDurationsOptions,
  TimerAction,
  TimerMode,
  TimerEndBehavior,
  TimerHooks,
  TimerPhase,
  TimerState,
  TimerStatePatch,
  TimerStatus,
  VoiceCopy
} from '../types/index';

export interface FocusFinishEvaluation {
  canLog: boolean;
  isFull: boolean;
  isPartial: boolean;
  minutes: number;
  plannedMinutes: number;
  ratio: number;
  minLogSec: number;
}

export interface LogFocusBlockOverride {
  goalId?: GoalId | null;
  domainId?: DomainId | null;
  intent?: string;
  posture?: Posture;
  ts?: number;
  startAt?: number;
  rating?: number | null;
  isPartial?: boolean;
  isManual?: boolean;
  plannedMinutes?: number | null;
  blockId?: BlockId | null;
  ref?: BlockRef | null;
  skipActiveViewRender?: boolean;
}

export interface LogRestBlockOptions {
  ts?: number;
  startAt?: number;
  plannedMinutes?: number;
  intent?: string;
  skipActiveViewRender?: boolean;
}

export interface TimerDispatchPayload {
  statusMsg?: string;
  fullRender?: boolean;
  vtType?: string;
  keepLiveTimer?: boolean;
  resetPhase?: boolean;
  minutes?: number;
  autoEnd?: boolean;
}

interface EnterPhaseIdleOptions {
  rotateRest?: boolean;
  autoStart?: boolean;
  statusMsg?: string;
}

let timerHooks: TimerHooks | null = null;

export function registerTimerHooks(hooks: TimerHooks): void {
  timerHooks = hooks;
}

function requireTimerHooks(): TimerHooks {
  if (!timerHooks) throw new Error('TimerHooks accessed before wireAppHooks()');
  return timerHooks;
}

let tickIntervalId: ReturnType<typeof setInterval> | null = null;
let doneArmTimerId: ReturnType<typeof setTimeout> | null = null;

function buildTimerState(base: TimerState, patch: TimerStatePatch): TimerState {
  const phase: TimerPhase = patch.phase ?? base.phase;
  const status: TimerStatus = patch.status ?? base.status;
  const common = {
    targetSec: patch.targetSec ?? base.targetSec,
    selectedRestIdx: patch.selectedRestIdx ?? base.selectedRestIdx,
    lastLoggedDayKey: patch.lastLoggedDayKey !== undefined ? patch.lastLoggedDayKey : base.lastLoggedDayKey,
    statusMsg: patch.statusMsg ?? base.statusMsg
  };
  const accMs = patch.accumulatedMs !== undefined ? Math.max(0, patch.accumulatedMs) : base.accumulatedMs;
  const otChimed = patch.overtimeChimed !== undefined ? Boolean(patch.overtimeChimed) : base.overtimeChimed;
  const resolveSegStart = (): number => patch.segmentStartedAt !== undefined
    ? Math.max(0, patch.segmentStartedAt)
    : (base.status === 'running' || base.status === 'overtime' ? base.segmentStartedAt : Date.now());
  const resolveStartedKey = (): IsoDateKey => (patch.startedDateKey !== undefined && isValidIsoDate(patch.startedDateKey))
    ? patch.startedDateKey
    : (base.startedDateKey ?? getActiveDateKey());

  if (phase === 'focus') {
    const mode: TimerMode = status === 'idle' ? 'standard' : (patch.mode ?? base.mode);
    const focusFields = {
      ...common,
      phase: 'focus' as const,
      activeBlockId: patch.activeBlockId !== undefined ? patch.activeBlockId : base.activeBlockId,
      overrideFocusMin: patch.overrideFocusMin !== undefined ? patch.overrideFocusMin : base.overrideFocusMin,
      restDone: false as const
    };
    switch (status) {
      case 'idle':
        return { ...focusFields, status: 'idle', mode: 'standard', accumulatedMs: 0, segmentStartedAt: 0, overtimeChimed: false, doneArmedUntil: 0, startedDateKey: null };
      case 'running':
        return { ...focusFields, status: 'running', mode, accumulatedMs: accMs, segmentStartedAt: resolveSegStart(), overtimeChimed: false, doneArmedUntil: patch.doneArmedUntil !== undefined ? Math.max(0, patch.doneArmedUntil) : base.doneArmedUntil, startedDateKey: resolveStartedKey() };
      case 'paused':
        return { ...focusFields, status: 'paused', mode, accumulatedMs: accMs, segmentStartedAt: 0, overtimeChimed: otChimed, doneArmedUntil: 0, startedDateKey: resolveStartedKey() };
      case 'overtime':
        return { ...focusFields, status: 'overtime', mode, accumulatedMs: accMs, segmentStartedAt: resolveSegStart(), overtimeChimed: otChimed, doneArmedUntil: 0, startedDateKey: resolveStartedKey() };
      default:
        return assertNever(status, 'TimerStatus');
    }
  }

  const restFields = {
    ...common,
    phase: 'rest' as const,
    mode: 'standard' as const,
    doneArmedUntil: 0 as const,
    activeBlockId: null,
    overrideFocusMin: null,
    restDone: patch.restDone !== undefined ? Boolean(patch.restDone) : base.restDone
  };
  switch (status) {
    case 'idle':
      return { ...restFields, status: 'idle', accumulatedMs: 0, segmentStartedAt: 0, overtimeChimed: false, startedDateKey: null };
    case 'running':
      return { ...restFields, status: 'running', accumulatedMs: accMs, segmentStartedAt: resolveSegStart(), overtimeChimed: false, startedDateKey: resolveStartedKey() };
    case 'paused':
      return { ...restFields, status: 'paused', accumulatedMs: accMs, segmentStartedAt: 0, overtimeChimed: otChimed, startedDateKey: resolveStartedKey() };
    case 'overtime':
      return { ...restFields, status: 'overtime', accumulatedMs: accMs, segmentStartedAt: resolveSegStart(), overtimeChimed: otChimed, startedDateKey: resolveStartedKey() };
    default:
      return assertNever(status, 'TimerStatus');
  }
}

let timerState: TimerState = {
  phase: 'focus', status: 'idle', mode: 'standard', targetSec: 25 * 60,
  accumulatedMs: 0, segmentStartedAt: 0, overtimeChimed: false, doneArmedUntil: 0,
  startedDateKey: null, lastLoggedDayKey: null, activeBlockId: null, overrideFocusMin: null,
  selectedRestIdx: 0, restDone: false, statusMsg: getVoiceCopy(state.config.voice).timerInit
};

function setTimerState(next: TimerState): void {
  timerState = next;
}

export const getTimer = (): TimerState => timerState;

export function patchTimerState(patch: TimerStatePatch): TimerState {
  timerState = buildTimerState(timerState, patch);
  return timerState;
}

const phaseMinutes = (phase: TimerPhase, overrideFocusMin: number | null = timerState.overrideFocusMin): number =>
  phase === 'focus' ? (overrideFocusMin ?? state.config.focusMin) : state.config.restMin;
export const getTargetMinutes = (): number => Math.max(1, Math.round(timerState.targetSec / 60));
export const getFocusStep = (mins: number, dir: number): number => (dir < 0 ? (mins > 10 ? 5 : 1) : (mins >= 10 ? 5 : 1));
export const isTimerRunning = (): boolean => timerState.status === 'running' || timerState.status === 'overtime';
export const isTimerIdle = (): boolean => timerState.status === 'idle';
export const isTimerOvertime = (): boolean => timerState.status === 'overtime';
export const isRecoveryMode = (): boolean => timerState.mode === 'recovery';

function stopInterval(): void {
  if (tickIntervalId !== null) {
    clearInterval(tickIntervalId);
    tickIntervalId = null;
  }
}

export function ensureTimerInterval(restart = false): boolean {
  if (!isTimerRunning()) return false;
  if (restart && tickIntervalId !== null) stopInterval();
  if (tickIntervalId === null) tickIntervalId = setInterval(tickTimer, 250);
  return true;
}

const hasElapsedSnapshot = (
  p: Record<string, unknown>
): p is Record<string, unknown> & { segmentStartedAt: number; accumulatedMs: number } =>
  typeof p['segmentStartedAt'] === 'number' && Number.isFinite(p['segmentStartedAt']) && p['segmentStartedAt'] > 0
  && typeof p['accumulatedMs'] === 'number' && Number.isFinite(p['accumulatedMs']) && p['accumulatedMs'] >= 0;

export const getRestRatingDayKey = (): IsoDateKey =>
  (timerState.lastLoggedDayKey && getInscribedFocusBlocks(state.days[timerState.lastLoggedDayKey]).length > 0)
    ? timerState.lastLoggedDayKey
    : activeDateKey;

function disarmFocusDone(): void {
  if (doneArmTimerId !== null) {
    clearTimeout(doneArmTimerId);
    doneArmTimerId = null;
  }
  if (timerState.phase === 'focus' && timerState.status === 'running' && timerState.doneArmedUntil > 0) {
    setTimerState({ ...timerState, doneArmedUntil: 0 });
  }
}

function getTimerElapsedMs(now = Date.now()): number {
  const cur = timerState;
  switch (cur.status) {
    case 'idle':
      return 0;
    case 'paused':
      return cur.accumulatedMs;
    case 'running':
    case 'overtime': {
      const liveDelta = cur.segmentStartedAt > 0 ? Math.max(0, now - cur.segmentStartedAt) : 0;
      return cur.accumulatedMs + liveDelta;
    }
    default:
      return assertNever(cur, 'TimerState');
  }
}
export const getTimerElapsedSec = (now = Date.now()): number => getTimerElapsedMs(now) / 1000;
export const getTimerRemainingSec = (now = Date.now()): number => timerState.targetSec - getTimerElapsedSec(now);

export function setTimerActiveBlock(blockId: BlockId | null | undefined): void {
  if (timerState.phase !== 'focus') return;
  const nextId: BlockId | null = (typeof blockId === 'string' && blockId) ? blockId : null;
  setTimerState(buildTimerState(timerState, { activeBlockId: nextId }));
  if (isTimerRunning()) writeLiveTimer();
}

export function stageTimerForBlock(blockId: BlockId | null | undefined, plannedMin: number): boolean {
  if (!isTimerIdle() || isRecoveryMode()) return false;
  const nextBlockId: BlockId | null = (typeof blockId === 'string' && blockId) ? blockId : null;
  const nextOverride = clampInt(plannedMin, 1, 180, state.config.focusMin);
  patchTimerState({
    phase: 'focus', status: 'idle', targetSec: nextOverride * 60,
    activeBlockId: nextBlockId, overrideFocusMin: nextOverride
  });
  return true;
}

export function syncStagedPlannedBlockDuration(blockId: BlockId | null | undefined, plannedMin: number): boolean {
  if (timerState.phase !== 'focus' || timerState.status !== 'idle' || !blockId || timerState.activeBlockId !== blockId) return false;
  const nextMin = clampInt(plannedMin, 1, 180, state.config.focusMin);
  if (timerState.overrideFocusMin === nextMin) return false;
  setTimerState({ ...timerState, overrideFocusMin: nextMin, targetSec: nextMin * 60 });
  return true;
}

export function clearStagedPlannedBlock(goalId: GoalId | null = null, domainId: DomainId | null = null): boolean {
  if (timerState.phase !== 'focus' || timerState.status !== 'idle') return false;
  if (!timerState.activeBlockId && timerState.overrideFocusMin === null) return false;
  if (goalId && timerState.activeBlockId) {
    const blk = (state.days[activeDateKey]?.blocks || []).find(
      (b): b is PlannedFocusBlock => b.kind === 'focus' && b.id === timerState.activeBlockId && (b.state === 'anchored' || b.state === 'bead')
    );
    if (blk && blk.goalId === goalId && (!domainId || blk.domainId === domainId)) return false;
  }
  setTimerState({
    ...timerState,
    activeBlockId: null,
    overrideFocusMin: null,
    targetSec: state.config.focusMin * 60
  });
  return true;
}

export function detachActiveBlockIfGoalMismatch(nextGoalId: GoalId | null | undefined): boolean {
  if (timerState.phase !== 'focus' || timerState.status === 'idle' || !timerState.activeBlockId || !nextGoalId) return false;
  const dayKey = isValidIsoDate(timerState.startedDateKey) ? timerState.startedDateKey : activeDateKey;
  const blk = (state.days[dayKey]?.blocks || []).find(
    (b): b is PlannedFocusBlock => b.kind === 'focus' && b.id === timerState.activeBlockId && b.state !== 'inscribed'
  );
  if (!blk || blk.goalId === nextGoalId) return false;
  const blkGoal = blk.goalId ? findGoalById(blk.goalId) : null;
  if (!blkGoal || isGoalTerminal(blkGoal)) return false;
  setTimerActiveBlock(null);
  return true;
}

export function isBlockLiveActive(blockId: BlockId | null | undefined): boolean {
  return Boolean(blockId && timerState.phase === 'focus' && timerState.status !== 'idle' && timerState.activeBlockId === blockId);
}

export function findAutoStartBead(
  s: ReadonlyWorkspaceState = state,
  dateKey: IsoDateKey = activeDateKey,
  nowMs = Date.now()
): ReadonlyBeadFocusBlock | null {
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

export function getLiveFocusTimelineSegment(dateKey: IsoDateKey, now = Date.now()): LiveFocusTimelineSegment | null {
  const cur = timerState;
  if (cur.phase !== 'focus' || cur.status === 'idle') return null;
  const attrKey = cur.startedDateKey;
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
    blockId: cur.activeBlockId,
    startMin,
    endMin,
    elapsedMin: Math.max(1, Math.round(elapsedMs / 60000)),
    goalId: goal.id,
    domainId: dom.id,
    accentToken: sanitizeAccentToken(goal.accentToken, goal.kind),
    intent: state.local.intentText.trim().slice(0, 100),
    posture: state.local.posture,
    isRecovery: cur.mode === 'recovery',
    isOvertime: cur.status === 'overtime',
    isPaused: cur.status === 'paused'
  };
}

let liveContextDebounceId: ReturnType<typeof setTimeout> | null = null;

function clearLiveContextDebounce(): void {
  if (liveContextDebounceId !== null) {
    clearTimeout(liveContextDebounceId);
    liveContextDebounceId = null;
  }
}

export function flushActiveFocusContext(): void {
  if (liveContextDebounceId === null) return;
  clearLiveContextDebounce();
  if (isTimerRunning()) {
    writeLiveTimer();
    requireTimerHooks().renderDaylinePulse(true);
  }
}

export function writeLiveTimer(): void {
  clearLiveContextDebounce();
  const cur = timerState;
  if (cur.status !== 'running' && cur.status !== 'overtime') return;
  const g = getActiveGoal();
  const d = getActiveDomain();
  const now = Date.now();
  const targetMs = cur.targetSec * 1000;
  const endsAt = now + (targetMs - getTimerElapsedMs(now));
  const snap: LiveTimerSnapshot = {
    v: SCHEMA_VERSION, tabId: storage.getTabId(),
    phase: cur.phase, mode: cur.mode, status: cur.status,
    targetSec: cur.targetSec,
    accumulatedMs: cur.accumulatedMs, segmentStartedAt: cur.segmentStartedAt,
    endsAt, overtimeChimed: cur.overtimeChimed,
    overrideFocusMin: cur.overrideFocusMin, startedDateKey: cur.startedDateKey,
    activeBlockId: cur.activeBlockId,
    goalId: g.id, domainId: d.id, posture: state.local.posture,
    intent: state.local.intentText.trim().slice(0, 100),
    restTitle: cur.phase === 'rest' ? getActiveRestTitle() : ''
  };
  lsSet(storage.getScope().liveKey, JSON.stringify(snap));
}

export const clearLiveTimer = (): void => lsDel(storage.getScope().liveKey);

export function readLiveTimer(): LiveTimerSnapshot | null {
  try {
    const raw = lsGet(storage.getScope().liveKey);
    const p: unknown = raw ? JSON.parse(raw) : null;
    if (!isRecord(p) || p['v'] !== SCHEMA_VERSION || (p['phase'] !== 'focus' && p['phase'] !== 'rest')) return null;
    const targetSec = Number(p['targetSec']);
    if (!Number.isFinite(targetSec) || targetSec <= 0) return null;
    if (!hasElapsedSnapshot(p)) return null;
    const status: TimerStatus = (p['status'] === 'idle' || p['status'] === 'running' || p['status'] === 'paused' || p['status'] === 'overtime')
      ? p['status']
      : 'running';
    const snap: LiveTimerSnapshot = {
      v: SCHEMA_VERSION,
      tabId: typeof p['tabId'] === 'string' ? p['tabId'] : '',
      phase: p['phase'],
      mode: p['phase'] === 'focus' && p['mode'] === 'recovery' ? 'recovery' : 'standard',
      status,
      targetSec,
      accumulatedMs: p['accumulatedMs'],
      segmentStartedAt: p['segmentStartedAt'],
      endsAt: (typeof p['endsAt'] === 'number' && Number.isFinite(p['endsAt'])) ? p['endsAt'] : 0,
      overtimeChimed: Boolean(p['overtimeChimed']),
      overrideFocusMin: (p['phase'] === 'focus' && typeof p['overrideFocusMin'] === 'number' && Number.isFinite(p['overrideFocusMin'])) ? p['overrideFocusMin'] : null,
      startedDateKey: isValidIsoDate(p['startedDateKey']) ? p['startedDateKey'] : null,
      activeBlockId: p['phase'] === 'focus' ? parseEntityId<BlockId>(p['activeBlockId']) : null,
      goalId: parseEntityId<GoalId>(p['goalId']),
      domainId: parseEntityId<DomainId>(p['domainId'])
    };
    if (p['posture'] === 'standing' || p['posture'] === 'seated') snap.posture = p['posture'];
    if (typeof p['intent'] === 'string') snap.intent = p['intent'];
    if (typeof p['restTitle'] === 'string') snap.restTitle = p['restTitle'];
    return snap;
  } catch (_err) { return null; }
}

function stopActiveClock(keepLiveTimer = false): void {
  clearLiveContextDebounce();
  disarmFocusDone();
  stopInterval();
  if (!keepLiveTimer) clearLiveTimer();
  releaseWakeLock();
}

export function evaluateFocusFinish(
  elapsedSec = getTimerElapsedSec(),
  targetSec = timerState.targetSec
): FocusFinishEvaluation {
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

function syncTimerClock(): void {
  patchTimerState({ status: 'idle', targetSec: phaseMinutes(timerState.phase) * 60 });
}

export function resolveRestSelectionIdx(preferredId: RestActivityId | null = null, s: ReadonlyWorkspaceState = state): number {
  const list = getRestActivities(s);
  let nextIdx = clampInt(timerState.selectedRestIdx, 0, list.length - 1, 0);
  if (preferredId) {
    const found = list.findIndex((a) => a.id === preferredId);
    if (found >= 0) nextIdx = found;
  }
  return clampInt(nextIdx, 0, list.length - 1, 0);
}

export function setTimerSelectedRestIdx(nextIdx: number): number {
  const maxIdx = Math.max(0, getRestActivities(state).length - 1);
  const clamped = clampInt(nextIdx, 0, maxIdx, 0);
  setTimerState(buildTimerState(timerState, { selectedRestIdx: clamped }));
  return clamped;
}

export function syncIdleTimerFromState(syncClock = true): void {
  if (!isTimerIdle() || isRecoveryMode()) return;
  const maxIdx = Math.max(0, getRestActivities(state).length - 1);
  setTimerState(buildTimerState(timerState, { selectedRestIdx: clampInt(state.local.lastRestIdx, 0, maxIdx, 0) }));
  if (syncClock) syncTimerClock();
}

export function selectRestActivity(nextIdx: number): void {
  const maxIdx = Math.max(0, getRestActivities(state).length - 1);
  const idx = clampInt(nextIdx, 0, maxIdx, 0);
  setTimerState(buildTimerState(
    timerState,
    timerState.phase === 'rest' ? { selectedRestIdx: idx, restDone: false } : { selectedRestIdx: idx }
  ));
  if (storage.getMode() !== 'readonly') {
    storage.mutateLocal((draft) => { draft.local.lastRestIdx = idx; });
  }
  if (timerState.phase === 'rest' && isTimerRunning()) writeLiveTimer();
  requireTimerHooks().renderRestView();
}

export const shuffleRestActivity = (): void => selectRestActivity(pickNextRestIdx(timerState.selectedRestIdx, state));

export function setRestActivityDone(done: boolean): void {
  if (timerState.phase === 'rest') {
    setTimerState(buildTimerState(timerState, { restDone: Boolean(done) }));
  }
  requireTimerHooks().renderRestDoneState();
}

function buildActiveFocusStatus(mode: TimerMode = timerState.mode, targetMins = getTargetMinutes()): string {
  if (mode === 'recovery') return getVoiceCopy(state.config.voice).timerRecRunning(targetMins);
  const dom = getActiveDomain();
  const intent = state.local.intentText.trim();
  if (intent && !getDesignCraft(state).veil) return `Active: ${dom.name} — ${intent}`;
  return `Active: ${dom.name} · ${getVoiceCopy(state.config.voice).timerActiveSub}`;
}

export function getRestCueText(voice: AppVoice = state.config.voice, mins = state.config.restMin): string {
  const minWord = mins === 1 ? '1 quiet minute' : `${mins} quiet minutes`;
  return getVoiceCopy(voice).restCue(minWord);
}

const TIMER_VOICE_STATUS_KEYS = ['timerInit', 'timerPaused', 'timerOvertimeFocus', 'timerOvertimeRest'] as const;
export function syncTimerVoiceCopy(): void {
  const vc = getVoiceCopy(state.config.voice);
  for (const key of TIMER_VOICE_STATUS_KEYS) {
    if (timerState.statusMsg === VOICE_COPY.calm[key] || timerState.statusMsg === VOICE_COPY.direct[key]) {
      setTimerState(buildTimerState(timerState, { statusMsg: vc[key] }));
      return;
    }
  }
  if (
    timerState.phase === 'rest'
    && timerState.status === 'idle'
    && (timerState.statusMsg === getRestCueText('calm', state.config.restMin) || timerState.statusMsg === getRestCueText('direct', state.config.restMin))
  ) {
    setTimerState({ ...timerState, statusMsg: getRestCueText(state.config.voice, state.config.restMin) });
    return;
  }
  const recMins = getTargetMinutes();
  if (
    timerState.statusMsg === VOICE_COPY.calm.timerRecLaunch(recMins, state.config.focusMin)
    || timerState.statusMsg === VOICE_COPY.direct.timerRecLaunch(recMins, state.config.focusMin)
  ) {
    setTimerState(buildTimerState(timerState, { statusMsg: vc.timerRecLaunch(recMins, state.config.focusMin) }));
  } else if (timerState.phase === 'focus' && timerState.status === 'running') {
    setTimerState({ ...timerState, statusMsg: buildActiveFocusStatus() });
  }
}

export function syncActiveFocusContext(updateStatusEl = false, debounceLive = false): void {
  const hooks = requireTimerHooks();
  if (timerState.phase === 'focus' && timerState.status === 'running' && timerState.mode !== 'recovery') {
    setTimerState({ ...timerState, statusMsg: buildActiveFocusStatus() });
    if (updateStatusEl) hooks.renderStatusLine();
  }
  if (updateStatusEl && timerState.phase === 'focus') hooks.syncIntentPin();
  if (isTimerRunning()) {
    if (debounceLive) {
      clearLiveContextDebounce();
      liveContextDebounceId = setTimeout(flushActiveFocusContext, 200);
    } else {
      writeLiveTimer();
      hooks.renderDaylinePulse(true);
    }
  }
}

function invalidateWithTransition(vtType = ''): void {
  const hooks = requireTimerHooks();
  if (vtType) {
    hooks.runViewTransition((usedVt) => {
      hooks.onStageTransition(usedVt);
    }, vtType);
  } else {
    hooks.invalidateViews(['focus', 'plan', 'insights']);
  }
}

function enterPhaseIdle(nextPhase: TimerPhase, opts: EnterPhaseIdleOptions = {}): void {
  const phaseChanged = timerState.phase !== nextPhase;
  let nextRestIdx = timerState.selectedRestIdx;
  stopActiveClock(false);

  if (nextPhase === 'rest') {
    if (opts.rotateRest !== false) {
      nextRestIdx = pickNextRestIdx(timerState.selectedRestIdx);
      if (storage.getMode() !== 'readonly') {
        storage.mutateLocal((draft) => { draft.local.lastRestIdx = nextRestIdx; });
      }
    }
    patchTimerState({
      phase: 'rest', status: 'idle', targetSec: state.config.restMin * 60,
      selectedRestIdx: nextRestIdx, restDone: false,
      ...(opts.statusMsg !== undefined ? { statusMsg: opts.statusMsg } : {})
    });
  } else {
    patchTimerState({
      phase: 'focus', status: 'idle', targetSec: state.config.focusMin * 60,
      activeBlockId: null, overrideFocusMin: null,
      ...(opts.statusMsg !== undefined ? { statusMsg: opts.statusMsg } : {})
    });
  }

  if (opts.autoStart) {
    dispatchTimer('START', {
      ...(opts.statusMsg !== undefined ? { statusMsg: opts.statusMsg } : {}),
      fullRender: true,
      vtType: phaseChanged ? 'phase' : ''
    });
  } else {
    invalidateWithTransition(phaseChanged ? 'phase' : '');
  }
}

export function logFocusBlock(
  dateKey: IsoDateKey | null | undefined,
  mins: number,
  isRecovery = false,
  snapOverride?: LogFocusBlockOverride | null
): number {
  const key = isValidIsoDate(dateKey) ? dateKey : getActiveDateKey();
  const cleanMins = clampInt(mins, 1, 240, state.config.focusMin);
  const goal = (snapOverride?.goalId && findGoalById(snapOverride.goalId)) || getActiveGoal();
  const domain = (snapOverride?.domainId && findDomainById(goal.id, snapOverride.domainId))
    || (goal.id === state.workspace.activeGoalContextId ? getActiveDomain() : null)
    || getActiveDomains(goal)[0]
    || goal.domains[0]
    || getActiveDomain();
  const intent = typeof snapOverride?.intent === 'string' ? snapOverride.intent.trim().slice(0, 100) : state.local.intentText.trim().slice(0, 100);
  const posture: Posture = snapOverride?.posture === 'standing'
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
  const findInscribeTargetIdx = (blocks: readonly Block[] | undefined): number => {
    if (!targetBlockId || !Array.isArray(blocks)) return -1;
    return blocks.findIndex((b) => {
      if (!b || b.kind !== 'focus' || b.id !== targetBlockId || b.state === 'inscribed') return false;
      if (b.goalId === goal.id) return true;
      const blkGoal = b.goalId ? findGoalById(b.goalId) : null;
      return !blkGoal || isGoalTerminal(blkGoal);
    });
  };
  const preBlocks = state.days[key]?.blocks;
  if (Array.isArray(preBlocks) && preBlocks.length >= MAX_BLOCKS_PER_DAY && findInscribeTargetIdx(preBlocks) < 0) {
    return 0;
  }

  const res = storage.mutateDayWith<InscribedFocusBlock | null>(key, (day) => {
    const existingIdx = findInscribeTargetIdx(day.blocks);
    if (existingIdx < 0 && day.blocks.length >= MAX_BLOCKS_PER_DAY) return null;
    if (!day.floorLocked) {
      const r = resolveDayRhythm(state, key, day);
      day.floorLocked = { value: r.floor, unit: r.unit };
    }
    if (existingIdx >= 0) {
      const existing = day.blocks[existingIdx];
      if (!existing || existing.kind !== 'focus' || existing.state === 'inscribed') return null;
      const inscribed: InscribedFocusBlock = {
        id: existing.id,
        kind: 'focus',
        state: 'inscribed',
        goalId: goal.id,
        domainId: domain.id,
        intent,
        posture,
        bucket: null,
        plannedStartMin: existing.plannedStartMin,
        plannedMin: existing.plannedMin || plannedMin,
        startAt,
        endAt,
        actualMin: cleanMins,
        source,
        rating,
        ref: existing.ref
      };
      day.blocks[existingIdx] = inscribed;
      return inscribed;
    }
    const created: InscribedFocusBlock = {
      id: makeId('blk'), kind: 'focus', state: 'inscribed',
      goalId: goal.id, domainId: domain.id, intent, posture,
      bucket: null, plannedStartMin: null, plannedMin,
      startAt, endAt, actualMin: cleanMins, source, rating,
      ref: sanitizeBlockRef(snapOverride?.ref)
    };
    day.blocks.unshift(created);
    return created;
  }, { immediate: true, ...(snapOverride?.skipActiveViewRender ? { skipActiveViewRender: true } : {}) });
  if (res.mutated && res.value) {
    if (key === activeDateKey) {
      const r = resolveDayRhythm(state, key, state.days[key]);
      if (r.unit === 'minutes' || !isPartial) {
        requireTimerHooks().onFloorBlockIgnited(Math.max(0, getDaySummary(state.days[key]).blocks - 1));
      }
    }
    emitBlockLifecycle('block:inscribed', { dateKey: key, block: res.value, isPartial });
  }
  return res.mutated && res.value ? cleanMins : 0;
}

function getActiveRestTitle(): string {
  const restActivities = getRestActivities(state);
  const item = restActivities[clampInt(timerState.selectedRestIdx, 0, Math.max(0, restActivities.length - 1), 0)];
  return item?.title || 'Screen-free rest';
}

export function logRestBlock(
  dateKey: IsoDateKey | null | undefined,
  mins: number,
  opts: LogRestBlockOptions = {}
): number {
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
  const res = storage.mutateDayWith(key, (day) => {
    if (day.blocks.length >= MAX_BLOCKS_PER_DAY) return false;
    day.blocks.push({
      id: makeId('blk'), kind: 'rest', state: 'inscribed',
      intent, plannedMin, startAt, endAt, actualMin: cleanMins, source: 'timer'
    });
    return true;
  }, { immediate: true, ...(opts?.skipActiveViewRender ? { skipActiveViewRender: true } : {}) });
  return res.mutated && res.value ? cleanMins : 0;
}

function syncTimerUiAndRemote(invalidatePlan = false): void {
  const hooks = requireTimerHooks();
  hooks.syncFocusIfActive(() => { hooks.renderStageChrome(); });
  hooks.renderClockTick();
  hooks.renderDaylinePulse(true);
  if (invalidatePlan && shellUi.activeView !== 'plan') hooks.invalidateViews(['plan']);
  if (hooks.isRemoteSyncPending()) void hooks.maybeApplyRemoteSync();
}

const TIMER_TRANSITIONS: Record<TimerAction, (payload: TimerDispatchPayload, vc: VoiceCopy) => boolean> = {
  TOGGLE(payload) {
    return dispatchTimer(isTimerRunning() ? 'PAUSE' : 'START', payload);
  },

  START(payload, vc) {
    if (timerState.status === 'running' || timerState.status === 'overtime') return false;
    const idleStartDateKey = timerState.status === 'idle' ? getActiveDateKey() : null;
    const cur = timerState;
    disarmFocusDone();
    if (state.device.chime) ensureAudioCtx();
    let autoClaimedBead = false;
    const now = Date.now();

    if (cur.phase === 'focus') {
      let activeBlockId = cur.activeBlockId;
      let overrideFocusMin = cur.overrideFocusMin;
      let targetSec = cur.targetSec;
      let accumulatedMs: number = cur.accumulatedMs;
      let overtimeChimed: boolean = cur.overtimeChimed;
      let startedDateKey: IsoDateKey;
      const mode: TimerMode = cur.status === 'idle' ? 'standard' : cur.mode;

      if (cur.status === 'idle') {
        startedDateKey = idleStartDateKey ?? getActiveDateKey();
        if (!activeBlockId && !state.local.intentText.trim()) {
          const autoBead = findAutoStartBead(state, startedDateKey, now);
          if (autoBead) {
            activeBlockId = autoBead.id;
            overrideFocusMin = clampInt(autoBead.plannedMin, 1, 180, state.config.focusMin);
            autoClaimedBead = true;
            if (storage.getMode() !== 'readonly' && (autoBead.intent || autoBead.posture !== state.local.posture)) {
              const hasIntent = Boolean(autoBead.intent);
              const postureDiff = (autoBead.posture === 'standing' || autoBead.posture === 'seated') && autoBead.posture !== state.local.posture;
              if (hasIntent || postureDiff) {
                storage.mutateLocal((draft) => {
                  if (hasIntent) draft.local.intentText = autoBead.intent.slice(0, 100);
                  if (postureDiff) draft.local.posture = autoBead.posture;
                });
              }
            }
          }
        }
        targetSec = phaseMinutes('focus', overrideFocusMin) * 60;
        accumulatedMs = 0;
        overtimeChimed = false;
      } else {
        startedDateKey = cur.startedDateKey;
      }

      const alreadyOvertime = accumulatedMs >= targetSec * 1000;
      const nextMsg = payload.statusMsg || (alreadyOvertime
        ? vc.timerOvertimeFocus
        : buildActiveFocusStatus(mode, Math.max(1, Math.round(targetSec / 60))));

      patchTimerState({
        phase: 'focus', status: alreadyOvertime ? 'overtime' : 'running', mode, targetSec,
        accumulatedMs, segmentStartedAt: now, overtimeChimed: alreadyOvertime ? overtimeChimed : false,
        doneArmedUntil: 0, startedDateKey, activeBlockId, overrideFocusMin, statusMsg: nextMsg
      });
    } else {
      const targetSec = cur.status === 'idle' ? state.config.restMin * 60 : cur.targetSec;
      const accumulatedMs: number = cur.status === 'idle' ? 0 : cur.accumulatedMs;
      const overtimeChimed: boolean = cur.status === 'idle' ? false : cur.overtimeChimed;
      const startedDateKey: IsoDateKey = cur.status === 'idle' ? (idleStartDateKey ?? getActiveDateKey()) : cur.startedDateKey;
      const alreadyOvertime = accumulatedMs >= targetSec * 1000;
      const nextMsg = payload.statusMsg || (alreadyOvertime
        ? vc.timerOvertimeRest
        : 'Screen-free rest running. Step away from all screens.');

      patchTimerState({
        phase: 'rest', status: alreadyOvertime ? 'overtime' : 'running', targetSec,
        accumulatedMs, segmentStartedAt: now, overtimeChimed: alreadyOvertime ? overtimeChimed : false,
        startedDateKey, statusMsg: nextMsg
      });
    }

    ensureTimerInterval(true);
    writeLiveTimer();
    storage.broadcastTimerStart(timerState.phase);
    void acquireWakeLock(isTimerRunning);
    if (getDesignCraft(state).veil) {
      requireTimerHooks().onTimerStartVeil(timerState.phase, Boolean(payload.fullRender));
    }
    if (payload.fullRender) {
      invalidateWithTransition(payload.vtType || '');
    } else {
      const hooks = requireTimerHooks();
      hooks.syncFocusIfActive(() => {
        if (autoClaimedBead) { hooks.renderDomainAndIntent(); hooks.renderGuardrails(); }
        hooks.renderStageChrome();
      });
      hooks.renderClockTick();
      hooks.renderDaylinePulse(true);
      if ((timerState.phase === 'focus' || autoClaimedBead) && shellUi.activeView !== 'plan') {
        hooks.invalidateViews(['plan']);
      }
    }
    return true;
  },

  PAUSE(payload, vc) {
    const cur = timerState;
    if (cur.status !== 'running' && cur.status !== 'overtime') return false;
    const elapsedMs = getTimerElapsedMs();
    const nextMsg = payload.statusMsg || vc.timerPaused;
    stopActiveClock(Boolean(payload.keepLiveTimer));
    patchTimerState({ status: 'paused', accumulatedMs: elapsedMs, segmentStartedAt: 0, doneArmedUntil: 0, statusMsg: nextMsg });
    syncTimerUiAndRemote(cur.phase === 'focus' || Boolean(cur.activeBlockId));
    return true;
  },

  RESET(payload) {
    const cur = timerState;
    const hadPlanLive = cur.phase === 'focus' || Boolean(cur.activeBlockId);
    stopActiveClock(false);
    const nextMsg = payload.statusMsg || 'Timer reset.';
    if (payload.resetPhase || cur.phase === 'focus') {
      const nextRestIdx = payload.resetPhase
        ? clampInt(state.local.lastRestIdx, 0, Math.max(0, getRestActivities(state).length - 1), 0)
        : cur.selectedRestIdx;
      patchTimerState({
        phase: 'focus', status: 'idle', targetSec: state.config.focusMin * 60,
        selectedRestIdx: nextRestIdx,
        lastLoggedDayKey: payload.resetPhase ? null : cur.lastLoggedDayKey,
        activeBlockId: null, overrideFocusMin: null, statusMsg: nextMsg
      });
    } else {
      patchTimerState({ phase: 'rest', status: 'idle', targetSec: state.config.restMin * 60, statusMsg: nextMsg });
    }
    syncTimerUiAndRemote(hadPlanLive);
    return true;
  },

  TAKE_REST() {
    if (timerState.phase !== 'focus' || timerState.status !== 'idle') return false;
    enterPhaseIdle('rest', {
      rotateRest: true,
      autoStart: false,
      statusMsg: getRestCueText()
    });
    return true;
  },

  RETURN_TO_FOCUS(payload) {
    if (timerState.phase !== 'rest') return false;
    const wasActive = timerState.status !== 'idle';
    enterPhaseIdle('focus', {
      autoStart: false,
      statusMsg: payload.statusMsg || (wasActive ? 'Rest complete. Ready for your next focus block.' : 'Back in Focus. Ready when you are.')
    });
    const hooks = requireTimerHooks();
    if (hooks.isRemoteSyncPending()) void hooks.maybeApplyRemoteSync();
    return true;
  },

  LAUNCH_RECOVERY(payload, vc) {
    const mins = clampInt(payload.minutes, 1, 60, 10);
    const phaseChanged = timerState.phase !== 'focus';
    const launchMsg = vc.timerRecLaunch(mins, state.config.focusMin);
    stopActiveClock(false);
    patchTimerState({
      phase: 'focus', status: 'paused', mode: 'recovery', targetSec: mins * 60,
      accumulatedMs: 0, segmentStartedAt: 0, overtimeChimed: false, doneArmedUntil: 0,
      startedDateKey: getActiveDateKey(), activeBlockId: null, overrideFocusMin: mins,
      statusMsg: launchMsg
    });
    dispatchTimer('START', { statusMsg: launchMsg, fullRender: true, vtType: phaseChanged ? 'phase' : '' });
    return true;
  },

  FINISH(payload) {
    const cur = timerState;
    if (cur.status === 'idle') return false;
    disarmFocusDone();
    const now = Date.now();
    const elapsedSec = getTimerElapsedSec(now);
    const autoEnd = Boolean(payload.autoEnd);
    const attributionKey = cur.startedDateKey;

    switch (cur.phase) {
      case 'focus': {
        const evalRes = evaluateFocusFinish(elapsedSec, cur.targetSec);
        if (!evalRes.canLog) return false;
        const logMins = autoEnd ? evalRes.plannedMinutes : evalRes.minutes;
        const finishTs = autoEnd
          ? Math.min(now, Math.round(now - Math.max(0, elapsedSec - cur.targetSec) * 1000))
          : now;
        const logged = logFocusBlock(attributionKey, logMins, cur.mode === 'recovery', {
          ts: finishTs,
          startAt: Math.max(0, finishTs - Math.round((autoEnd ? cur.targetSec : elapsedSec) * 1000)),
          isPartial: autoEnd ? false : evalRes.isPartial,
          plannedMinutes: evalRes.plannedMinutes,
          blockId: cur.activeBlockId,
          skipActiveViewRender: true
        });
        if (!logged) {
          const failMsg = storage.getMode() === 'readonly'
            ? 'Storage is read-only — block could not be saved.'
            : `Daily limit of ${MAX_BLOCKS_PER_DAY} blocks reached — block could not be saved.`;
          if (cur.status === 'running' || cur.status === 'overtime') {
            dispatchTimer('PAUSE', { statusMsg: failMsg });
          } else {
            setTimerState({ ...cur, statusMsg: failMsg });
            const hooks = requireTimerHooks();
            hooks.syncFocusIfActive(() => { hooks.renderStageChrome(); });
          }
          return false;
        }
        setTimerState(buildTimerState(timerState, { lastLoggedDayKey: attributionKey }));
        const isPartialFinish = evalRes.isPartial && !autoEnd;
        const shouldAutoStartRest = state.config.autoRest && !isPartialFinish;
        if (!cur.overtimeChimed) playChime('focus-done');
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
      case 'rest': {
        const activeRestTitle = getActiveRestTitle();
        if (autoEnd || elapsedSec >= 60) {
          const restMins = autoEnd ? clampInt(Math.round(cur.targetSec / 60), 1, 240, state.config.restMin) : clampInt(Math.round(elapsedSec / 60), 1, 240, 1);
          const finishTs = autoEnd
            ? Math.min(now, Math.round(now - Math.max(0, elapsedSec - cur.targetSec) * 1000))
            : now;
          logRestBlock(attributionKey, restMins, {
            ts: finishTs,
            startAt: Math.max(0, finishTs - Math.round((autoEnd ? cur.targetSec : elapsedSec) * 1000)),
            plannedMinutes: clampInt(Math.round(cur.targetSec / 60), 1, 240, state.config.restMin),
            intent: activeRestTitle,
            skipActiveViewRender: true
          });
        }
        if (autoEnd && !cur.overtimeChimed) playChime('rest-done');
        showToast(autoEnd ? 'Rest complete. Ready for your next focus block.' : 'Rest done. Ready for your next focus block.');
        enterPhaseIdle('focus', {
          autoStart: false,
          statusMsg: autoEnd
            ? 'Rest finished. Welcome back — pick your next Domain or Intent.'
            : 'Rest done. Welcome back — ready when you are.'
        });
        const hooks = requireTimerHooks();
        if (hooks.isRemoteSyncPending()) void hooks.maybeApplyRemoteSync();
        return true;
      }
      default:
        return assertNever(cur, 'TimerState');
    }
  },

  TICK(_payload, vc) {
    checkMidnightRollover();
    const cur = timerState;
    if (cur.status !== 'running' && cur.status !== 'overtime') return false;
    const now = Date.now();
    if (cur.phase === 'focus' && cur.status === 'running' && cur.doneArmedUntil > 0 && now >= cur.doneArmedUntil) {
      disarmFocusDone();
      requireTimerHooks().syncFocusDoneButton(true);
    }
    const latest = timerState;
    if (latest.status !== 'running' && latest.status !== 'overtime') return false;
    const rem = getTimerRemainingSec(now);
    if (rem <= 0) {
      if (latest.status === 'running' && state.config.timerEndBehavior === 'auto') {
        requireTimerHooks().renderClockTick();
        return dispatchTimer('FINISH', { autoEnd: true });
      }
      if (latest.status === 'running') {
        disarmFocusDone();
        const fresh = timerState;
        if (fresh.status === 'running') {
          patchTimerState({
            status: 'overtime', overtimeChimed: true, doneArmedUntil: 0,
            statusMsg: fresh.phase === 'focus' ? vc.timerOvertimeFocus : vc.timerOvertimeRest
          });
          writeLiveTimer();
          playChime(fresh.phase === 'focus' ? 'focus-done' : 'rest-done');
          const hooks = requireTimerHooks();
          hooks.syncFocusIfActive(() => { hooks.renderStageChrome(); });
        }
      }
    }
    requireTimerHooks().renderClockTick();
    return true;
  }
};

export function dispatchTimer(event: TimerAction, payload: TimerDispatchPayload = {}): boolean {
  const vc = getVoiceCopy(state.config.voice);
  switch (event) {
    case 'START':
    case 'PAUSE':
    case 'TOGGLE':
    case 'RESET':
    case 'FINISH':
    case 'TAKE_REST':
    case 'RETURN_TO_FOCUS':
    case 'TICK':
    case 'LAUNCH_RECOVERY':
      return TIMER_TRANSITIONS[event](payload, vc);
    default:
      return assertNever(event, 'TimerAction');
  }
}

export const pauseTimer = (opts: TimerDispatchPayload = {}): boolean => dispatchTimer('PAUSE', opts);
export const toggleTimer = (): boolean => dispatchTimer('TOGGLE');
export const resetTimer = (opts: TimerDispatchPayload = {}): boolean => dispatchTimer('RESET', opts);
export const finishCurrentPhase = (): boolean => dispatchTimer('FINISH');
export const takeStandaloneRest = (): boolean => dispatchTimer('TAKE_REST');
export const returnToFocusView = (): boolean => dispatchTimer('RETURN_TO_FOCUS');
export const tickTimer = (): boolean => dispatchTimer('TICK');

export function handleFocusDoneClick(): boolean {
  const cur = timerState;
  if (cur.phase !== 'focus' || cur.status === 'idle') return false;
  const evalRes = evaluateFocusFinish();
  if (!evalRes.canLog) return false;
  if (cur.status === 'running') {
    const now = Date.now();
    if (cur.doneArmedUntil > now) {
      return dispatchTimer('FINISH');
    }
    disarmFocusDone();
    const armedCur = timerState;
    if (armedCur.phase !== 'focus' || armedCur.status !== 'running') return false;
    setTimerState({ ...armedCur, doneArmedUntil: now + TIMER_DONE_ARM_MS });
    doneArmTimerId = setTimeout(() => {
      doneArmTimerId = null;
      if (timerState.phase === 'focus' && timerState.status === 'running' && timerState.doneArmedUntil > 0) {
        setTimerState({ ...timerState, doneArmedUntil: 0 });
      }
      requireTimerHooks().syncFocusDoneButton(true);
    }, TIMER_DONE_ARM_MS);
    requireTimerHooks().syncFocusDoneButton(true);
    return false;
  }
  return dispatchTimer('FINISH');
}

export function restoreLiveTimer(): boolean {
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
  const isRec = live.phase === 'focus' && live.mode === 'recovery';
  const recoverCapMs = Math.max(targetSec * 2, OVERTIME_RECOVER_MIN_SEC) * 1000;

  if (overtimeMs < 0 || ((state.config.timerEndBehavior === 'overtime' || live.status === 'overtime') && overtimeMs <= recoverCapMs)) {
    const startedDateKey: IsoDateKey = isValidIsoDate(live.startedDateKey) ? live.startedDateKey : getActiveDateKey();
    const overtimeChimed = overtimeMs >= 0 || Boolean(live.overtimeChimed);
    let alignedRestIdx = false;
    let nextRestIdx = timerState.selectedRestIdx;
    if (live.phase === 'rest' && typeof live.restTitle === 'string' && live.restTitle.trim()) {
      const targetTitle = live.restTitle.trim().toLowerCase();
      const matchedIdx = getRestActivities(state).findIndex((a) => String(a.title || '').trim().toLowerCase() === targetTitle);
      if (matchedIdx >= 0) {
        nextRestIdx = matchedIdx;
        alignedRestIdx = true;
      }
    }
    const overrideFocusMin = (live.phase === 'focus' && typeof live.overrideFocusMin === 'number' && Number.isFinite(live.overrideFocusMin))
      ? clampInt(live.overrideFocusMin, 1, 180, isRec ? 10 : state.config.focusMin)
      : null;
    patchTimerState({
      phase: live.phase, status: 'paused', mode: isRec ? 'recovery' : 'standard', targetSec,
      accumulatedMs: Math.max(0, elapsedMs), segmentStartedAt: 0, overtimeChimed, doneArmedUntil: 0,
      startedDateKey, selectedRestIdx: nextRestIdx, restDone: false,
      activeBlockId: live.phase === 'focus' && typeof live.activeBlockId === 'string' && live.activeBlockId ? live.activeBlockId : null,
      overrideFocusMin
    });
    dispatchTimer('START');
    if (alignedRestIdx) { const hooks = requireTimerHooks(); hooks.syncFocusIfActive(() => { hooks.renderRestView(); }); }
    showToast(overtimeMs >= 0
      ? `Resumed ${timerState.phase} overtime after reload.`
      : `Resumed active ${timerState.phase} timer after reload.`);
    return true;
  }

  const finishTs = Number.isFinite(live.endsAt) && live.endsAt > 0
    ? Math.min(now, live.endsAt)
    : Math.min(now, live.segmentStartedAt + Math.max(0, targetMs - live.accumulatedMs));
  if (live.phase === 'focus') {
    const attrKey = isValidIsoDate(live.startedDateKey) ? live.startedDateKey : getActiveDateKey();
    const mins = logFocusBlock(attrKey, plannedMins, isRec, {
      goalId: live.goalId,
      domainId: live.domainId,
      ...(live.posture !== undefined ? { posture: live.posture } : {}),
      ...(live.intent !== undefined ? { intent: live.intent } : {}),
      ts: finishTs,
      plannedMinutes: plannedMins,
      blockId: live.activeBlockId || null
    });
    if (!mins) {
      if (storage.getMode() === 'readonly') return false;
      clearLiveTimer();
      const capMsg = `Daily limit of ${MAX_BLOCKS_PER_DAY} blocks reached — completed session could not be saved.`;
      enterPhaseIdle('focus', { autoStart: false, statusMsg: capMsg });
      showToast(capMsg);
      return false;
    }
    clearLiveTimer();
    setTimerState(buildTimerState(timerState, { lastLoggedDayKey: attrKey }));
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

export async function restoreLiveTimerIfUnowned(): Promise<boolean> {
  if (isTimerRunning() || !isTimerIdle() || isRecoveryMode()) return false;
  const live = readLiveTimer();
  if (!live) return false;
  if (live.tabId && live.tabId !== storage.getTabId()) {
    const ownedElsewhere = await storage.probeRemoteActiveTimer(live.tabId);
    if (ownedElsewhere) return false;
  }
  return restoreLiveTimer();
}

export function detachTimerForProfileSwitch(): void {
  if (isTimerRunning()) writeLiveTimer();
  stopActiveClock(true);
  patchTimerState({
    phase: 'focus', status: 'idle', targetSec: state.config.focusMin * 60,
    selectedRestIdx: 0, lastLoggedDayKey: null, activeBlockId: null, overrideFocusMin: null,
    statusMsg: getVoiceCopy(state.config.voice).timerInit
  });
}

export async function syncOrRestoreTimerAfterHydrate(): Promise<void> {
  if (isTimerRunning() || !isTimerIdle() || isRecoveryMode()) return;
  syncIdleTimerFromState(false);
  try {
    if (!(await restoreLiveTimerIfUnowned())) syncTimerClock();
  } catch (_err) {
    stopActiveClock(true);
    syncTimerClock();
  }
}

export function setDurations(focusMin: number, restMin: number, opts: SetDurationsOptions = {}): boolean {
  const idle = isTimerIdle() && !isRecoveryMode();
  const detachStaged = idle && !opts?.preserveStaged;
  const prevR = state.config.restMin;
  const nextF = clampInt(focusMin, 1, 180, state.config.focusMin);
  const nextR = clampInt(restMin, 1, 60, state.config.restMin);
  const focusChanged = nextF !== state.config.focusMin;
  if (!focusChanged && nextR === state.config.restMin) {
    if (detachStaged && (timerState.overrideFocusMin !== null || timerState.activeBlockId !== null)) {
      const hadBlock = Boolean(timerState.activeBlockId);
      clearStagedPlannedBlock();
      const hooks = requireTimerHooks();
      if (hadBlock) hooks.invalidateViews(['focus', 'plan']);
      else {
        hooks.syncFocusIfActive(() => {
          hooks.renderDurations();
          hooks.renderStageChrome();
          hooks.renderClockTick();
        });
      }
      return true;
    }
    if (shellUi.activeView === 'focus') requireTimerHooks().renderDurations();
    return false;
  }
  if (!storage.mutateConfig((draft) => { draft.config.focusMin = nextF; draft.config.restMin = nextR; })) {
    if (shellUi.activeView === 'focus') requireTimerHooks().renderDurations();
    return false;
  }

  const hadBlock = detachStaged && Boolean(timerState.activeBlockId);
  if (idle) {
    if (detachStaged) {
      if (!clearStagedPlannedBlock()) syncTimerClock();
    } else if (timerState.phase === 'rest') {
      syncTimerClock();
    }
    if (timerState.phase === 'rest' && (timerState.statusMsg === getRestCueText('calm', prevR) || timerState.statusMsg === getRestCueText('direct', prevR))) {
      setTimerState(buildTimerState(timerState, { statusMsg: getRestCueText(state.config.voice, nextR) }));
    }
  }
  const hooks = requireTimerHooks();
  if (hadBlock) {
    hooks.invalidateViews(['focus', 'plan']);
  } else {
    hooks.syncFocusIfActive(() => {
      hooks.renderDurations();
      hooks.renderStageChrome();
      hooks.renderRestView();
      hooks.renderClockTick();
      hooks.renderTodayDaylineIfStream();
    });
    hooks.invalidateViews(['plan']);
  }
  return true;
}

export function setTimerEndBehavior(nextBehavior: TimerEndBehavior): void {
  const clean = sanitizeTimerEndBehavior(nextBehavior);
  if (state.config.timerEndBehavior === clean) return;
  const hooks = requireTimerHooks();
  if (!hooks.ensureWritable()) return;
  storage.mutateConfig((draft) => { draft.config.timerEndBehavior = clean; });
  hooks.syncFocusIfActive(() => hooks.renderDurations());
}

export const stepDefaultFocus = (dir: number): boolean => {
  const base = state.config.focusMin;
  return setDurations(base + dir * getFocusStep(base, dir), state.config.restMin);
};

export const stepFocus = (dir: number): boolean => {
  if (timerState.phase === 'focus' && timerState.status === 'idle' && timerState.overrideFocusMin !== null) {
    const base = timerState.overrideFocusMin;
    const nextMin = clampInt(base + dir * getFocusStep(base, dir), 1, 180, base);
    if (nextMin === base) return false;
    setTimerState({ ...timerState, overrideFocusMin: nextMin, targetSec: nextMin * 60 });
    const hooks = requireTimerHooks();
    hooks.syncFocusIfActive(() => {
      hooks.renderStageChrome();
      hooks.renderClockTick();
    });
    return true;
  }
  return stepDefaultFocus(dir);
};

export const stepRest = (dir: number): boolean => setDurations(state.config.focusMin, state.config.restMin + dir, { preserveStaged: true });

export function launchRecoverySprint(minutes: number, restartIntent?: string): void {
  const hooks = requireTimerHooks();
  if (!hooks.ensureWritable()) return;
  const cleanIntent = typeof restartIntent === 'string' ? restartIntent.trim().slice(0, 100) : '';
  if (cleanIntent) {
    storage.mutateLocal((draft) => {
      draft.local.intentText = cleanIntent;
    }, { immediate: true });
  }
  hooks.closeModal('recovery-modal');
  hooks.setWorkspaceView('focus');
  dispatchTimer('LAUNCH_RECOVERY', { minutes });
  showToast(getVoiceCopy(state.config.voice).timerRecToast(timerState.overrideFocusMin ?? clampInt(minutes, 1, 60, 10)));
}
