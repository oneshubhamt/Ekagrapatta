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
} from './01-constants';
import type { VoiceCopy } from './01-constants';
import {
  brandId,
  clampInt,
  isRecord,
  isValidIsoDate,
  isValidRating,
  lsDel,
  lsGet,
  lsSet,
  makeId,
  timestampToLocalDayMin
} from './02a-utils-pure';
import { byId, byInput } from './02b-dom';
import {
  getDesignCraft,
  getRestActivities,
  isGoalTerminal,
  sanitizeAccentToken,
  sanitizeBlockRef,
  sanitizeDayCutoff,
  sanitizeTimerEndBehavior
} from './03-schema';
import {
  activeDateKey,
  findDomainById,
  findGoalById,
  state
} from './03a-store';
import {
  ensureDay,
  getActiveDomain,
  getActiveDomains,
  getActiveGoal,
  getCurrentDayBucket,
  getDaySummary,
  getInscribedFocusBlocks,
  getUnscheduledBeads,
  pickNextRestIdx,
  resolveDayRhythm
} from './03c-selectors';
import { storageScope } from './05a-storage-idb';
import { storage } from './05c-storage-engine';
import {
  checkMidnightRollover,
  emitBlockLifecycle,
  focusUi,
  getActiveDateKey,
  registerRuntimeHooks,
  shellUi,
  showToast
} from './06-runtime';
import {
  acquireWakeLock,
  ensureAudioCtx,
  playChime,
  releaseWakeLock
} from './06b-platform-cues';
import type {
  AccentToken,
  AppVoice,
  BeadFocusBlock,
  Block,
  BlockId,
  BlockRef,
  DomainId,
  GoalId,
  InscribedFocusBlock,
  IsoDateKey,
  LiveTimerSnapshot,
  NullableSlots,
  PlannedFocusBlock,
  Posture,
  RestActivityId,
  SetDurationsOptions,
  TimerAction,
  TimerHookGroup,
  TimerHooks,
  TimerPhase,
  TimerState,
  TimerStatus,
  WorkspaceState
} from './types/index';

export interface LiveFocusTimelineSegment {
  blockId: BlockId | null;
  startMin: number;
  endMin: number;
  elapsedMin: number;
  goalId: GoalId;
  domainId: DomainId;
  accentToken: AccentToken;
  intent: string;
  posture: Posture;
  isRecovery: boolean;
  isOvertime: boolean;
  isPaused: boolean;
}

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
  goalId?: GoalId | '';
  domainId?: DomainId | '';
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
}

export interface LogRestBlockOptions {
  ts?: number;
  startAt?: number;
  plannedMinutes?: number;
  intent?: string;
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
  keepRecovery?: boolean;
  rotateRest?: boolean;
  autoStart?: boolean;
  statusMsg?: string;
}

const timerHooks: NullableSlots<TimerHooks> = {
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

export function registerTimerHooks(group: TimerHookGroup): void {
  if (!group || typeof group !== 'object') return;
  if ('renderDaylinePulse' in group) {
    if (typeof group.renderDaylinePulse === 'function') timerHooks.renderDaylinePulse = group.renderDaylinePulse;
    if (typeof group.renderTodayDayline === 'function') timerHooks.renderTodayDayline = group.renderTodayDayline;
  } else if ('renderClockTick' in group) {
    if (typeof group.renderClockTick === 'function') timerHooks.renderClockTick = group.renderClockTick;
    if (typeof group.renderDomainAndIntent === 'function') timerHooks.renderDomainAndIntent = group.renderDomainAndIntent;
    if (typeof group.renderDurations === 'function') timerHooks.renderDurations = group.renderDurations;
    if (typeof group.renderGuardrails === 'function') timerHooks.renderGuardrails = group.renderGuardrails;
    if (typeof group.renderRestView === 'function') timerHooks.renderRestView = group.renderRestView;
    if (typeof group.renderStageChrome === 'function') timerHooks.renderStageChrome = group.renderStageChrome;
    if (typeof group.syncFocusDoneButton === 'function') timerHooks.syncFocusDoneButton = group.syncFocusDoneButton;
    if (typeof group.syncIntentPin === 'function') timerHooks.syncIntentPin = group.syncIntentPin;
  } else if ('invalidateViews' in group) {
    if (typeof group.invalidateViews === 'function') timerHooks.invalidateViews = group.invalidateViews;
    if (typeof group.syncFocusIfActive === 'function') timerHooks.syncFocusIfActive = group.syncFocusIfActive;
    if (typeof group.runViewTransition === 'function') timerHooks.runViewTransition = group.runViewTransition;
    if (typeof group.setWorkspaceView === 'function') timerHooks.setWorkspaceView = group.setWorkspaceView;
  } else {
    if (typeof group.closeModal === 'function') timerHooks.closeModal = group.closeModal;
    if (typeof group.ensureWritable === 'function') timerHooks.ensureWritable = group.ensureWritable;
    if (typeof group.maybeApplyRemoteSync === 'function') timerHooks.maybeApplyRemoteSync = group.maybeApplyRemoteSync;
    if (typeof group.isRemoteSyncPending === 'function') timerHooks.isRemoteSyncPending = group.isRemoteSyncPending;
  }
}

const timerState: TimerState = {
  phase: 'focus',
  status: 'idle',
  mode: 'standard',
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
export const timer: Readonly<TimerState> = timerState;

const phaseMinutes = (phase: TimerPhase): number =>
  phase === 'focus' ? (timerState.overrideFocusMin ?? state.config.focusMin) : state.config.restMin;
export const getTargetMinutes = (): number => Math.max(1, Math.round(timerState.targetSec / 60));
export const getFocusStep = (mins: number, dir: number): number => (dir < 0 ? (mins > 10 ? 5 : 1) : (mins >= 10 ? 5 : 1));
export const isTimerRunning = (): boolean => timerState.status === 'running' || timerState.status === 'overtime';
export const isTimerIdle = (): boolean => timerState.status === 'idle';
export const isTimerOvertime = (): boolean => timerState.status === 'overtime';
export const isRecoveryMode = (): boolean => timerState.mode === 'recovery';
function stopInterval(): void {
  if (timerState.intervalId !== null) {
    clearInterval(timerState.intervalId);
    timerState.intervalId = null;
  }
}

export function ensureTimerInterval(restart = false): boolean {
  if (!isTimerRunning()) return false;
  if (restart && timerState.intervalId !== null) stopInterval();
  if (timerState.intervalId === null) timerState.intervalId = setInterval(tickTimer, 250);
  return true;
}

const hasElapsedSnapshot = (
  p: Record<string, unknown>
): p is Record<string, unknown> & { segmentStartedAt: number; accumulatedMs: number } =>
  typeof p.segmentStartedAt === 'number' && Number.isFinite(p.segmentStartedAt) && p.segmentStartedAt > 0
  && typeof p.accumulatedMs === 'number' && Number.isFinite(p.accumulatedMs) && p.accumulatedMs >= 0;

export const getRestRatingDayKey = (): IsoDateKey =>
  (timerState.lastLoggedDayKey && getInscribedFocusBlocks(state.days[timerState.lastLoggedDayKey]).length > 0)
    ? timerState.lastLoggedDayKey
    : activeDateKey;

function disarmFocusDone(): void {
  if (timerState.doneArmTimerId !== null) {
    clearTimeout(timerState.doneArmTimerId);
    timerState.doneArmTimerId = null;
  }
  timerState.doneArmedUntil = 0;
}

function getTimerElapsedMs(now = Date.now()): number {
  const liveDelta = timerState.segmentStartedAt > 0 ? Math.max(0, now - timerState.segmentStartedAt) : 0;
  return timerState.accumulatedMs + liveDelta;
}
export const getTimerElapsedSec = (now = Date.now()): number => getTimerElapsedMs(now) / 1000;
export const getTimerRemainingSec = (now = Date.now()): number => timerState.targetSec - getTimerElapsedSec(now);

export function setTimerActiveBlock(blockId: BlockId | null | undefined): void {
  timerState.activeBlockId = (typeof blockId === 'string' && blockId) ? blockId : null;
  if (isTimerRunning()) writeLiveTimer();
}

export function stageTimerForBlock(blockId: BlockId | null | undefined, plannedMin: number): boolean {
  if (!isTimerIdle() || isRecoveryMode()) return false;
  timerState.activeBlockId = (typeof blockId === 'string' && blockId) ? blockId : null;
  timerState.overrideFocusMin = clampInt(plannedMin, 1, 180, state.config.focusMin);
  timerState.phase = 'focus';
  syncTimerClock();
  return true;
}

export function syncStagedPlannedBlockDuration(blockId: BlockId | null | undefined, plannedMin: number): boolean {
  if (!isTimerIdle() || isRecoveryMode() || !blockId || timerState.activeBlockId !== blockId) return false;
  const nextMin = clampInt(plannedMin, 1, 180, state.config.focusMin);
  if (timerState.overrideFocusMin === nextMin) return false;
  timerState.overrideFocusMin = nextMin;
  syncTimerClock();
  return true;
}

export function clearStagedPlannedBlock(goalId: GoalId | null = null, domainId: DomainId | null = null): boolean {
  if (!isTimerIdle() || isRecoveryMode()) return false;
  if (!timerState.activeBlockId && timerState.overrideFocusMin === null) return false;
  if (goalId && timerState.activeBlockId) {
    const blk = (state.days[activeDateKey]?.blocks || []).find(
      (b): b is PlannedFocusBlock => b.kind === 'focus' && b.id === timerState.activeBlockId && (b.state === 'anchored' || b.state === 'bead')
    );
    if (blk && blk.goalId === goalId && (!domainId || blk.domainId === domainId)) return false;
  }
  timerState.activeBlockId = null;
  timerState.overrideFocusMin = null;
  syncTimerClock();
  return true;
}

export function detachActiveBlockIfGoalMismatch(nextGoalId: GoalId | null | undefined): boolean {
  if (isTimerIdle() || !timerState.activeBlockId || !nextGoalId) return false;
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
  return Boolean(blockId && timerState.activeBlockId === blockId && !isTimerIdle());
}

export function findAutoStartBead(
  s: WorkspaceState = state,
  dateKey: IsoDateKey = activeDateKey,
  nowMs = Date.now()
): BeadFocusBlock | null {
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
  if (timerState.phase !== 'focus' || isTimerIdle()) return null;
  const attrKey = isValidIsoDate(timerState.startedDateKey) ? timerState.startedDateKey : activeDateKey;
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
    blockId: timerState.activeBlockId || null,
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
    isPaused: timerState.status === 'paused'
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
    timerHooks.renderDaylinePulse?.(true);
  }
}

export function writeLiveTimer(): void {
  clearLiveContextDebounce();
  if (!isTimerRunning()) return;
  const g = getActiveGoal();
  const d = getActiveDomain();
  const now = Date.now();
  const targetMs = timerState.targetSec * 1000;
  const endsAt = now + (targetMs - getTimerElapsedMs(now));
  const snap: LiveTimerSnapshot = {
    v: SCHEMA_VERSION, tabId: storage.getTabId(),
    phase: timerState.phase, mode: timerState.mode, status: timerState.status,
    targetSec: timerState.targetSec,
    accumulatedMs: timerState.accumulatedMs, segmentStartedAt: timerState.segmentStartedAt,
    endsAt, overtimeChimed: timerState.overtimeChimed,
    overrideFocusMin: timerState.overrideFocusMin, startedDateKey: timerState.startedDateKey || getActiveDateKey(),
    activeBlockId: timerState.activeBlockId || null,
    goalId: g.id, domainId: d.id, posture: state.local.posture,
    intent: state.local.intentText.trim().slice(0, 100),
    restTitle: timerState.phase === 'rest' ? getActiveRestTitle() : ''
  };
  lsSet(storageScope.liveKey, JSON.stringify(snap));
}

export const clearLiveTimer = (): void => lsDel(storageScope.liveKey);

export function readLiveTimer(): LiveTimerSnapshot | null {
  try {
    const raw = lsGet(storageScope.liveKey);
    const p: unknown = raw ? JSON.parse(raw) : null;
    if (!isRecord(p) || p.v !== SCHEMA_VERSION || (p.phase !== 'focus' && p.phase !== 'rest')) return null;
    const targetSec = Number(p.targetSec);
    if (!Number.isFinite(targetSec) || targetSec <= 0) return null;
    if (!hasElapsedSnapshot(p)) return null;
    const status: TimerStatus = (p.status === 'idle' || p.status === 'running' || p.status === 'paused' || p.status === 'overtime')
      ? p.status
      : 'running';
    const snap: LiveTimerSnapshot = {
      v: SCHEMA_VERSION,
      tabId: typeof p.tabId === 'string' ? p.tabId : '',
      phase: p.phase,
      mode: p.mode === 'recovery' ? 'recovery' : 'standard',
      status,
      targetSec,
      accumulatedMs: p.accumulatedMs,
      segmentStartedAt: p.segmentStartedAt,
      endsAt: (typeof p.endsAt === 'number' && Number.isFinite(p.endsAt)) ? p.endsAt : 0,
      overtimeChimed: Boolean(p.overtimeChimed),
      overrideFocusMin: (typeof p.overrideFocusMin === 'number' && Number.isFinite(p.overrideFocusMin)) ? p.overrideFocusMin : null,
      startedDateKey: isValidIsoDate(p.startedDateKey) ? p.startedDateKey : '',
      activeBlockId: (typeof p.activeBlockId === 'string' && p.activeBlockId) ? brandId<BlockId>(p.activeBlockId) : null,
      goalId: (typeof p.goalId === 'string' && p.goalId) ? brandId<GoalId>(p.goalId) : '',
      domainId: (typeof p.domainId === 'string' && p.domainId) ? brandId<DomainId>(p.domainId) : ''
    };
    if (p.posture === 'standing' || p.posture === 'seated') snap.posture = p.posture;
    if (typeof p.intent === 'string') snap.intent = p.intent;
    if (typeof p.restTitle === 'string') snap.restTitle = p.restTitle;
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

export function syncTimerClock(): void {
  timerState.targetSec = phaseMinutes(timerState.phase) * 60;
  timerState.accumulatedMs = 0;
  timerState.segmentStartedAt = 0;
  timerState.overtimeChimed = false;
}

export function resolveRestSelectionIdx(preferredId: RestActivityId | null = null, s: WorkspaceState = state): number {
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
  timerState.selectedRestIdx = clampInt(nextIdx, 0, maxIdx, 0);
  return timerState.selectedRestIdx;
}

export function syncIdleTimerFromState(syncClock = true): void {
  if (!isTimerIdle() || isRecoveryMode()) return;
  const maxIdx = Math.max(0, getRestActivities(state).length - 1);
  timerState.selectedRestIdx = clampInt(state.local.lastRestIdx, 0, maxIdx, 0);
  if (syncClock) syncTimerClock();
}

export function selectRestActivity(nextIdx: number): void {
  const maxIdx = Math.max(0, getRestActivities(state).length - 1);
  const idx = clampInt(nextIdx, 0, maxIdx, 0);
  timerState.selectedRestIdx = idx;
  timerState.restDone = false;
  if (storage.getMode() !== 'readonly') {
    storage.mutateLocal(() => { state.local.lastRestIdx = idx; });
  }
  if (timerState.phase === 'rest' && isTimerRunning()) writeLiveTimer();
  timerHooks.renderRestView?.();
}

export const shuffleRestActivity = (): void => selectRestActivity(pickNextRestIdx(timerState.selectedRestIdx, state));

export function setRestActivityDone(done: boolean): void {
  timerState.restDone = Boolean(done);
  byId('rest-featured-box').classList.toggle('is-done', timerState.restDone);
}

function buildActiveFocusStatus(): string {
  if (isRecoveryMode()) return getVoiceCopy(state.config.voice).timerRecRunning(getTargetMinutes());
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
      timerState.statusMsg = vc[key];
      return;
    }
  }
  if (
    timerState.phase === 'rest'
    && isTimerIdle()
    && (timerState.statusMsg === getRestCueText('calm', state.config.restMin) || timerState.statusMsg === getRestCueText('direct', state.config.restMin))
  ) {
    timerState.statusMsg = getRestCueText(state.config.voice, state.config.restMin);
    return;
  }
  const recMins = getTargetMinutes();
  if (
    timerState.statusMsg === VOICE_COPY.calm.timerRecLaunch(recMins, state.config.focusMin)
    || timerState.statusMsg === VOICE_COPY.direct.timerRecLaunch(recMins, state.config.focusMin)
  ) {
    timerState.statusMsg = vc.timerRecLaunch(recMins, state.config.focusMin);
  } else if (timerState.status === 'running' && timerState.phase === 'focus') {
    timerState.statusMsg = buildActiveFocusStatus();
  }
}

export function syncActiveFocusContext(updateStatusEl = false, debounceLive = false): void {
  if (timerState.phase === 'focus' && timerState.status === 'running' && !isRecoveryMode()) {
    timerState.statusMsg = buildActiveFocusStatus();
    if (updateStatusEl) byId('status-line').textContent = timerState.statusMsg;
  }
  if (updateStatusEl && timerState.phase === 'focus') timerHooks.syncIntentPin?.();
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

function invalidateWithTransition(vtType = ''): void {
  if (vtType) {
    (timerHooks.runViewTransition || ((fn: (usedVt: boolean) => void) => { fn(false); return false; }))((usedVt) => {
      focusUi.skipMorphOnce = usedVt;
      timerHooks.invalidateViews?.(['focus', 'plan', 'insights']);
    }, vtType);
  } else {
    timerHooks.invalidateViews?.(['focus', 'plan', 'insights']);
  }
}

function enterPhaseIdle(nextPhase: TimerPhase, opts: EnterPhaseIdleOptions = {}): void {
  const phaseChanged = timerState.phase !== nextPhase;
  stopActiveClock(false);

  timerState.phase = nextPhase;
  timerState.status = 'idle';
  timerState.startedDateKey = null;
  timerState.activeBlockId = null;

  if (nextPhase !== 'focus' || !opts.keepRecovery) {
    timerState.mode = 'standard';
    timerState.overrideFocusMin = null;
  }
  if (nextPhase === 'rest') {
    timerState.restDone = false;
    if (opts.rotateRest !== false) {
      const nextIdx = pickNextRestIdx(timerState.selectedRestIdx);
      timerState.selectedRestIdx = nextIdx;
      if (storage.getMode() !== 'readonly') {
        storage.mutateLocal(() => { state.local.lastRestIdx = nextIdx; });
      }
    }
  }
  syncTimerClock();
  if (opts.statusMsg) timerState.statusMsg = opts.statusMsg;
  if (opts.autoStart) {
    dispatchTimer('START', { statusMsg: opts.statusMsg, fullRender: true, vtType: phaseChanged ? 'phase' : '' });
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

  const res = storage.mutateDayWith<InscribedFocusBlock | null>(key, () => {
    const day = ensureDay(state, key);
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
  }, { immediate: true });
  if (res.mutated && res.value) {
    if (key === activeDateKey) {
      const r = resolveDayRhythm(state, key, state.days[key]);
      if (r.unit === 'minutes' || !isPartial) {
        focusUi.igniteFloorIdx = Math.max(0, getDaySummary(state.days[key]).blocks - 1);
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
  const res = storage.mutateDayWith(key, () => {
    const day = ensureDay(state, key);
    if (day.blocks.length >= MAX_BLOCKS_PER_DAY) return false;
    day.blocks.push({
      id: makeId('blk'), kind: 'rest', state: 'inscribed',
      intent, plannedMin, startAt, endAt, actualMin: cleanMins, source: 'timer'
    });
    return true;
  }, { immediate: true });
  return res.mutated && res.value ? cleanMins : 0;
}

function syncTimerUiAndRemote(invalidatePlan = false): void {
  timerHooks.syncFocusIfActive?.(() => { timerHooks.renderStageChrome?.(); });
  timerHooks.renderClockTick?.();
  timerHooks.renderDaylinePulse?.(true);
  if (invalidatePlan && shellUi.activeView !== 'plan') timerHooks.invalidateViews?.(['plan']);
  if (timerHooks.isRemoteSyncPending?.()) void timerHooks.maybeApplyRemoteSync?.();
}

const TIMER_TRANSITIONS: Record<TimerAction, (payload: TimerDispatchPayload, vc: VoiceCopy) => boolean> = {
  TOGGLE(payload) {
    return dispatchTimer(isTimerRunning() ? 'PAUSE' : 'START', payload);
  },

  START(payload, vc) {
    if (isTimerRunning()) return false;
    disarmFocusDone();
    if (state.device.chime) ensureAudioCtx();
    let autoClaimedBead = false;
    if (timerState.status === 'idle') {
      timerState.startedDateKey = getActiveDateKey();
      if (timerState.phase === 'focus' && !isRecoveryMode() && !timerState.activeBlockId && !state.local.intentText.trim()) {
        const autoBead = findAutoStartBead(state, timerState.startedDateKey, Date.now());
        if (autoBead) {
          timerState.activeBlockId = autoBead.id;
          timerState.overrideFocusMin = clampInt(autoBead.plannedMin, 1, 180, state.config.focusMin);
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
    } else if (!timerState.startedDateKey) {
      timerState.startedDateKey = getActiveDateKey();
    }
    const alreadyOvertime = timerState.accumulatedMs >= timerState.targetSec * 1000;
    timerState.status = alreadyOvertime ? 'overtime' : 'running';
    timerState.segmentStartedAt = Date.now();
    timerState.statusMsg = payload.statusMsg || (timerState.phase === 'focus'
      ? (alreadyOvertime ? vc.timerOvertimeFocus : buildActiveFocusStatus())
      : (alreadyOvertime ? vc.timerOvertimeRest : 'Screen-free rest running. Step away from all screens.'));
    ensureTimerInterval(true);
    writeLiveTimer();
    storage.broadcastTimerStart(timerState.phase);
    void acquireWakeLock(isTimerRunning);
    if (getDesignCraft(state).veil) {
      if (focusUi.intervalsOpen) {
        focusUi.intervalsOpen = false;
        if (!payload.fullRender) timerHooks.renderDurations?.();
      }
      if (timerState.phase === 'rest' && focusUi.restListOpen) {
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
      if ((timerState.phase === 'focus' || autoClaimedBead || timerState.activeBlockId) && shellUi.activeView !== 'plan') {
        timerHooks.invalidateViews?.(['plan']);
      }
    }
    return true;
  },

  PAUSE(payload, vc) {
    if (!isTimerRunning()) return false;
    timerState.accumulatedMs = getTimerElapsedMs();
    timerState.segmentStartedAt = 0;
    timerState.status = 'paused';
    timerState.statusMsg = payload.statusMsg || vc.timerPaused;
    stopActiveClock(Boolean(payload.keepLiveTimer));
    syncTimerUiAndRemote(timerState.phase === 'focus' || Boolean(timerState.activeBlockId));
    return true;
  },

  RESET(payload) {
    const hadPlanLive = timerState.phase === 'focus' || Boolean(timerState.activeBlockId);
    stopActiveClock(false);
    timerState.status = 'idle';
    timerState.startedDateKey = null;
    timerState.activeBlockId = null;
    timerState.mode = 'standard';
    timerState.overrideFocusMin = null;
    if (payload.resetPhase) {
      timerState.phase = 'focus';
      timerState.lastLoggedDayKey = null;
      timerState.restDone = false;
      timerState.selectedRestIdx = clampInt(state.local.lastRestIdx, 0, Math.max(0, getRestActivities(state).length - 1), 0);
    }
    syncTimerClock();
    timerState.statusMsg = payload.statusMsg || 'Timer reset.';
    syncTimerUiAndRemote(hadPlanLive);
    return true;
  },

  TAKE_REST() {
    if (timerState.phase !== 'focus' || !isTimerIdle() || isRecoveryMode()) return false;
    enterPhaseIdle('rest', {
      rotateRest: true,
      autoStart: false,
      statusMsg: getRestCueText()
    });
    return true;
  },

  RETURN_TO_FOCUS(payload) {
    if (timerState.phase !== 'rest') return false;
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
    timerState.mode = 'recovery';
    timerState.overrideFocusMin = mins;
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
    const attributionKey = isValidIsoDate(timerState.startedDateKey) ? timerState.startedDateKey : getActiveDateKey();

    if (timerState.phase === 'focus') {
      const evalRes = evaluateFocusFinish(elapsedSec, timerState.targetSec);
      if (!evalRes.canLog) return false;
      const logMins = autoEnd ? evalRes.plannedMinutes : evalRes.minutes;
      const finishTs = autoEnd
        ? Math.min(now, Math.round(now - Math.max(0, elapsedSec - timerState.targetSec) * 1000))
        : now;
      const logged = logFocusBlock(attributionKey, logMins, isRecoveryMode(), {
        ts: finishTs,
        startAt: Math.max(0, finishTs - Math.round((autoEnd ? timerState.targetSec : elapsedSec) * 1000)),
        isPartial: autoEnd ? false : evalRes.isPartial,
        plannedMinutes: evalRes.plannedMinutes,
        blockId: timerState.activeBlockId
      });
      if (!logged) {
        const failMsg = storage.getMode() === 'readonly'
          ? 'Storage is read-only — block could not be saved.'
          : `Daily limit of ${MAX_BLOCKS_PER_DAY} blocks reached — block could not be saved.`;
        if (isTimerRunning()) {
          dispatchTimer('PAUSE', { statusMsg: failMsg });
        } else {
          timerState.statusMsg = failMsg;
          timerHooks.syncFocusIfActive?.(() => { timerHooks.renderStageChrome?.(); });
        }
        return false;
      }
      timerState.lastLoggedDayKey = attributionKey;
      const isPartialFinish = evalRes.isPartial && !autoEnd;
      const shouldAutoStartRest = state.config.autoRest && !isPartialFinish;
      if (!timerState.overtimeChimed) playChime('focus-done');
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
      const restMins = autoEnd ? clampInt(Math.round(timerState.targetSec / 60), 1, 240, state.config.restMin) : clampInt(Math.round(elapsedSec / 60), 1, 240, 1);
      const finishTs = autoEnd
        ? Math.min(now, Math.round(now - Math.max(0, elapsedSec - timerState.targetSec) * 1000))
        : now;
      logRestBlock(attributionKey, restMins, {
        ts: finishTs,
        startAt: Math.max(0, finishTs - Math.round((autoEnd ? timerState.targetSec : elapsedSec) * 1000)),
        plannedMinutes: clampInt(Math.round(timerState.targetSec / 60), 1, 240, state.config.restMin),
        intent: activeRestTitle
      });
    }
    if (autoEnd && !timerState.overtimeChimed) playChime('rest-done');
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
    if (timerState.doneArmedUntil > 0 && now >= timerState.doneArmedUntil) {
      disarmFocusDone();
      timerHooks.syncFocusDoneButton?.(true);
    }
    const rem = getTimerRemainingSec(now);
    if (rem <= 0) {
      if (timerState.status === 'running' && state.config.timerEndBehavior === 'auto') {
        timerHooks.renderClockTick?.();
        return dispatchTimer('FINISH', { autoEnd: true });
      }
      if (timerState.status !== 'overtime') {
        disarmFocusDone();
        timerState.status = 'overtime';
        if (!timerState.overtimeChimed) {
          timerState.overtimeChimed = true;
          playChime(timerState.phase === 'focus' ? 'focus-done' : 'rest-done');
        }
        timerState.statusMsg = timerState.phase === 'focus' ? vc.timerOvertimeFocus : vc.timerOvertimeRest;
        writeLiveTimer();
        timerHooks.syncFocusIfActive?.(() => { timerHooks.renderStageChrome?.(); });
      }
    }
    timerHooks.renderClockTick?.();
    return true;
  }
};

export function dispatchTimer(event: TimerAction, payload: TimerDispatchPayload = {}): boolean {
  const handler = TIMER_TRANSITIONS[event];
  return handler ? handler(payload, getVoiceCopy(state.config.voice)) : false;
}

export const pauseTimer = (opts: TimerDispatchPayload = {}): boolean => dispatchTimer('PAUSE', opts);
export const toggleTimer = (): boolean => dispatchTimer('TOGGLE');
export const resetTimer = (opts: TimerDispatchPayload = {}): boolean => dispatchTimer('RESET', opts);
export const finishCurrentPhase = (): boolean => dispatchTimer('FINISH');
export const takeStandaloneRest = (): boolean => dispatchTimer('TAKE_REST');
export const returnToFocusView = (): boolean => dispatchTimer('RETURN_TO_FOCUS');
export const tickTimer = (): boolean => dispatchTimer('TICK');

export function handleFocusDoneClick(): boolean {
  if (timerState.phase !== 'focus' || isTimerIdle()) return false;
  const evalRes = evaluateFocusFinish();
  if (!evalRes.canLog) return false;
  if (timerState.status === 'running') {
    const now = Date.now();
    if (timerState.doneArmedUntil > now) {
      return dispatchTimer('FINISH');
    }
    disarmFocusDone();
    timerState.doneArmedUntil = now + TIMER_DONE_ARM_MS;
    timerState.doneArmTimerId = setTimeout(() => {
      timerState.doneArmTimerId = null;
      timerState.doneArmedUntil = 0;
      timerHooks.syncFocusDoneButton?.(true);
    }, TIMER_DONE_ARM_MS);
    timerHooks.syncFocusDoneButton?.(true);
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
  const isRec = live.mode === 'recovery';
  const recoverCapMs = Math.max(targetSec * 2, OVERTIME_RECOVER_MIN_SEC) * 1000;

  if (overtimeMs < 0 || ((state.config.timerEndBehavior === 'overtime' || live.status === 'overtime') && overtimeMs <= recoverCapMs)) {
    timerState.phase = live.phase;
    timerState.mode = isRec ? 'recovery' : 'standard';
    timerState.startedDateKey = isValidIsoDate(live.startedDateKey) ? live.startedDateKey : getActiveDateKey();
    timerState.activeBlockId = (typeof live.activeBlockId === 'string' && live.activeBlockId) ? live.activeBlockId : null;
    timerState.targetSec = targetSec;
    timerState.accumulatedMs = Math.max(0, elapsedMs);
    timerState.segmentStartedAt = 0;
    timerState.overtimeChimed = overtimeMs >= 0 || Boolean(live.overtimeChimed);
    timerState.overrideFocusMin = (typeof live.overrideFocusMin === 'number' && Number.isFinite(live.overrideFocusMin))
      ? clampInt(live.overrideFocusMin, 1, 180, isRec ? 10 : state.config.focusMin)
      : null;
    let alignedRestIdx = false;
    if (live.phase === 'rest' && typeof live.restTitle === 'string' && live.restTitle.trim()) {
      const targetTitle = live.restTitle.trim().toLowerCase();
      const matchedIdx = getRestActivities(state).findIndex((a) => String(a.title || '').trim().toLowerCase() === targetTitle);
      if (matchedIdx >= 0) {
        timerState.selectedRestIdx = matchedIdx;
        alignedRestIdx = true;
      }
    }
    timerState.status = 'paused';
    dispatchTimer('START');
    if (alignedRestIdx) timerHooks.syncFocusIfActive?.(() => { timerHooks.renderRestView?.(); });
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
      posture: live.posture,
      intent: live.intent,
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
    timerState.lastLoggedDayKey = attrKey;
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
      if (hadBlock) timerHooks.invalidateViews?.(['focus', 'plan']);
      else {
        timerHooks.syncFocusIfActive?.(() => {
          timerHooks.renderDurations?.();
          timerHooks.renderStageChrome?.();
          timerHooks.renderClockTick?.();
        });
      }
      return true;
    }
    if (shellUi.activeView === 'focus') timerHooks.renderDurations?.();
    return false;
  }
  if (!storage.mutateConfig(() => { state.config.focusMin = nextF; state.config.restMin = nextR; })) {
    if (shellUi.activeView === 'focus') timerHooks.renderDurations?.();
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
      timerState.statusMsg = getRestCueText(state.config.voice, nextR);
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

export function setTimerEndBehavior(nextBehavior: unknown): void {
  const clean = sanitizeTimerEndBehavior(nextBehavior);
  if (state.config.timerEndBehavior === clean) return;
  if (timerHooks.ensureWritable && !timerHooks.ensureWritable()) return;
  storage.mutateConfig(() => { state.config.timerEndBehavior = clean; });
  timerHooks.syncFocusIfActive?.(() => timerHooks.renderDurations?.());
}

export const stepDefaultFocus = (dir: number): boolean => {
  const base = state.config.focusMin;
  return setDurations(base + dir * getFocusStep(base, dir), state.config.restMin);
};

export const stepFocus = (dir: number): boolean => {
  if (isTimerIdle() && !isRecoveryMode() && timerState.overrideFocusMin !== null) {
    const base = timerState.overrideFocusMin;
    const nextMin = clampInt(base + dir * getFocusStep(base, dir), 1, 180, base);
    if (nextMin === base) return false;
    timerState.overrideFocusMin = nextMin;
    syncTimerClock();
    timerHooks.syncFocusIfActive?.(() => {
      timerHooks.renderStageChrome?.();
      timerHooks.renderClockTick?.();
    });
    return true;
  }
  return stepDefaultFocus(dir);
};

export const stepRest = (dir: number): boolean => setDurations(state.config.focusMin, state.config.restMin + dir, { preserveStaged: true });

export function launchRecoverySprint(minutes: number): void {
  if (timerHooks.ensureWritable && !timerHooks.ensureWritable()) return;
  const restartIntent = byInput('input-recovery-intent').value.trim().slice(0, 100);
  if (restartIntent) {
    storage.mutateLocal(() => {
      state.local.intentText = restartIntent;
    }, { immediate: true });
  }
  timerHooks.closeModal?.('recovery-modal');

  timerHooks.setWorkspaceView?.('focus');
  dispatchTimer('LAUNCH_RECOVERY', { minutes });
  showToast(getVoiceCopy(state.config.voice).timerRecToast(timerState.overrideFocusMin ?? clampInt(minutes, 1, 60, 10)));
}

registerRuntimeHooks({ onMidnightResetTimer: () => { clearStagedPlannedBlock(); } });
