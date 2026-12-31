/* =========================================================================
 * 4B-FSM. PURE TIMER STATE MACHINE, ELAPSED MATH & EVALUATION (DOM-FREE)
 * ========================================================================= */
import {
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
  localDateKey,
  parseEntityId,
  timestampToLocalDayMin
} from '../core/utils';
import {
  getDesignCraft,
  getRestActivities,
  sanitizeAccentToken,
  sanitizeDayCutoff
} from '../core/schema';
import {
  getActiveDomain,
  getActiveGoal,
  getCurrentDayBucket,
  getUnscheduledBeads
} from '../core/selectors';
import type {
  AppVoice,
  BlockId,
  DomainId,
  FocusFinishEvaluation,
  GoalId,
  IsoDateKey,
  LiveFocusTimelineSegment,
  LiveTimerSnapshot,
  ReadonlyBeadFocusBlock,
  ReadonlyWorkspaceState,
  RestActivityId,
  TimerEndBehavior,
  TimerMode,
  TimerPhase,
  TimerRuntimeAdapter,
  TimerState,
  TimerStatePatch,
  TimerStatus
} from '../types/index';

export function createInitialTimerState(focusMin: number, statusMsg = ''): TimerState {
  return {
    phase: 'focus',
    status: 'idle',
    mode: 'standard',
    targetSec: Math.max(1, focusMin) * 60,
    accumulatedMs: 0,
    segmentStartedAt: 0,
    overtimeChimed: false,
    doneArmedUntil: 0,
    startedDateKey: null,
    lastLoggedDayKey: null,
    activeBlockId: null,
    overrideFocusMin: null,
    selectedRestIdx: 0,
    restDone: false,
    statusMsg
  };
}

export function buildTimerState(
  base: TimerState,
  patch: TimerStatePatch,
  resolveDefaultDateKey: () => IsoDateKey = localDateKey
): TimerState {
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
    : (base.startedDateKey ?? resolveDefaultDateKey());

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

export function createIsolatedTimerAdapter(
  readState: () => ReadonlyWorkspaceState,
  readActiveDateKey: () => IsoDateKey
): TimerRuntimeAdapter {
  const initFromState = (): TimerState => {
    const cur = readState();
    return createInitialTimerState(cur.config.focusMin, getVoiceCopy(cur.config.voice).timerInit);
  };
  let localTimer: TimerState = initFromState();

  return {
    getState: () => localTimer,
    patch: (patch) => {
      localTimer = buildTimerState(localTimer, patch, readActiveDateKey);
      return localTimer;
    },
    reset: (opts) => {
      const resetPatch = computeResetPatch(localTimer, readState(), opts);
      localTimer = buildTimerState(localTimer, {
        ...resetPatch,
        targetSec: Math.max(1, Math.round((resetPatch.targetSec ?? localTimer.targetSec) / 60)) * 60,
        ...(opts?.resetPhase ? { restDone: false } : {})
      }, readActiveDateKey);
      return true;
    },
    detachForProfileSwitch: () => {
      localTimer = initFromState();
    },
    isRunning: () => isTimerStateRunning(localTimer),
    isIdle: () => isTimerStateIdle(localTimer),
    isOvertime: () => isTimerStateOvertime(localTimer),
    isRecovery: () => isTimerStateRecovery(localTimer)
  };
}

export const isTimerStateRunning = (t: TimerState): boolean => t.status === 'running' || t.status === 'overtime';
export const isTimerStateIdle = (t: TimerState): boolean => t.status === 'idle';
export const isTimerStateOvertime = (t: TimerState): boolean => t.status === 'overtime';
export const isTimerStateRecovery = (t: TimerState): boolean => t.mode === 'recovery';
export const getTimerTargetMinutes = (t: TimerState): number => Math.max(1, Math.round(t.targetSec / 60));
export const getFocusStep = (mins: number, dir: number): number => (dir < 0 ? (mins > 10 ? 5 : 1) : (mins >= 10 ? 5 : 1));

export function computeTimerElapsedMs(t: TimerState, now = Date.now()): number {
  switch (t.status) {
    case 'idle':
      return 0;
    case 'paused':
      return t.accumulatedMs;
    case 'running':
    case 'overtime': {
      const liveDelta = t.segmentStartedAt > 0 ? Math.max(0, now - t.segmentStartedAt) : 0;
      return t.accumulatedMs + liveDelta;
    }
    default:
      return assertNever(t, 'TimerState');
  }
}

export const computeTimerElapsedSec = (t: TimerState, now = Date.now()): number => computeTimerElapsedMs(t, now) / 1000;
export const computeTimerRemainingSec = (t: TimerState, now = Date.now()): number => t.targetSec - computeTimerElapsedSec(t, now);

export function evaluateFocusFinishPure(
  elapsedSec: number,
  targetSec: number,
  fallbackFocusMin = 25
): FocusFinishEvaluation {
  const safeTarget = Math.max(TIMER_MIN_LOG_SEC, Number(targetSec) || fallbackFocusMin * 60);
  const safeElapsed = Math.max(0, Number(elapsedSec) || 0);
  const minLogSec = Math.max(TIMER_MIN_LOG_SEC, Math.ceil(safeTarget * TIMER_MIN_RATIO));
  const ratio = safeElapsed / safeTarget;
  const canLog = safeElapsed >= minLogSec;
  const isFull = ratio >= TIMER_FULL_RATIO;
  const minutes = canLog ? clampInt(Math.round(safeElapsed / 60), 1, 240, 1) : 0;
  const plannedMinutes = clampInt(Math.round(safeTarget / 60), 1, 180, fallbackFocusMin);
  return { canLog, isFull, isPartial: canLog && !isFull, minutes, plannedMinutes, ratio, minLogSec };
}

export function getRestCueTextPure(voice: AppVoice, mins: number): string {
  const minWord = mins === 1 ? '1 quiet minute' : `${mins} quiet minutes`;
  return getVoiceCopy(voice).restCue(minWord);
}

export function buildActiveFocusStatusText(
  mode: TimerMode,
  targetMins: number,
  s: ReadonlyWorkspaceState
): string {
  if (mode === 'recovery') return getVoiceCopy(s.config.voice).timerRecRunning(targetMins);
  const dom = getActiveDomain(s);
  const intent = s.local.intentText.trim();
  if (intent && !getDesignCraft(s).veil) return `Active: ${dom.name} — ${intent}`;
  return `Active: ${dom.name} · ${getVoiceCopy(s.config.voice).timerActiveSub}`;
}

const TIMER_VOICE_STATUS_KEYS = ['timerInit', 'timerPaused', 'timerOvertimeFocus', 'timerOvertimeRest'] as const;

export function resolveTimerVoiceSyncPatch(
  t: TimerState,
  s: ReadonlyWorkspaceState
): TimerStatePatch | null {
  const vc = getVoiceCopy(s.config.voice);
  for (const key of TIMER_VOICE_STATUS_KEYS) {
    if (t.statusMsg === VOICE_COPY.calm[key] || t.statusMsg === VOICE_COPY.direct[key]) {
      return { statusMsg: vc[key] };
    }
  }
  if (
    t.phase === 'rest'
    && t.status === 'idle'
    && (t.statusMsg === getRestCueTextPure('calm', s.config.restMin) || t.statusMsg === getRestCueTextPure('direct', s.config.restMin))
  ) {
    return { statusMsg: getRestCueTextPure(s.config.voice, s.config.restMin) };
  }
  const recMins = getTimerTargetMinutes(t);
  if (
    t.statusMsg === VOICE_COPY.calm.timerRecLaunch(recMins, s.config.focusMin)
    || t.statusMsg === VOICE_COPY.direct.timerRecLaunch(recMins, s.config.focusMin)
  ) {
    return { statusMsg: vc.timerRecLaunch(recMins, s.config.focusMin) };
  }
  if (t.phase === 'focus' && t.status === 'running') {
    return { statusMsg: buildActiveFocusStatusText(t.mode, recMins, s) };
  }
  return null;
}

export function resolveRestSelectionIndex(
  selectedRestIdx: number,
  preferredId: RestActivityId | null,
  s: ReadonlyWorkspaceState
): number {
  const list = getRestActivities(s);
  let nextIdx = clampInt(selectedRestIdx, 0, list.length - 1, 0);
  if (preferredId) {
    const found = list.findIndex((a) => a.id === preferredId);
    if (found >= 0) nextIdx = found;
  }
  return clampInt(nextIdx, 0, list.length - 1, 0);
}

export function findAutoStartBeadPure(
  s: ReadonlyWorkspaceState,
  dateKey: IsoDateKey,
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

export function buildLiveFocusTimelineSegment(
  t: TimerState,
  s: ReadonlyWorkspaceState,
  dateKey: IsoDateKey,
  now = Date.now()
): LiveFocusTimelineSegment | null {
  if (t.phase !== 'focus' || t.status === 'idle') return null;
  if (t.startedDateKey !== dateKey) return null;
  if (!isValidIsoDate(dateKey)) return null;
  const elapsedMs = computeTimerElapsedMs(t, now);
  const startTs = Math.max(0, now - elapsedMs);
  const cut = sanitizeDayCutoff(s.config.dayCutoffMin);
  const maxEnd = 1440 + cut;
  const rawStart = timestampToLocalDayMin(startTs, dateKey, cut);
  const rawEnd = timestampToLocalDayMin(now, dateKey, cut);
  if (rawStart === null || rawEnd === null) return null;
  const startMin = Math.max(0, Math.min(maxEnd - 2, rawStart));
  const endMin = Math.max(startMin + 1, Math.min(maxEnd, rawEnd));
  const goal = getActiveGoal(s);
  const dom = getActiveDomain(s);
  return {
    blockId: t.activeBlockId,
    startMin,
    endMin,
    elapsedMin: Math.max(1, Math.round(elapsedMs / 60000)),
    goalId: goal.id,
    domainId: dom.id,
    accentToken: sanitizeAccentToken(goal.accentToken, goal.kind),
    intent: s.local.intentText.trim().slice(0, 100),
    posture: s.local.posture,
    isRecovery: t.mode === 'recovery',
    isOvertime: t.status === 'overtime',
    isPaused: t.status === 'paused'
  };
}

const hasElapsedSnapshot = (
  p: Record<string, unknown>
): p is Record<string, unknown> & { segmentStartedAt: number; accumulatedMs: number } =>
  typeof p['segmentStartedAt'] === 'number' && Number.isFinite(p['segmentStartedAt']) && p['segmentStartedAt'] > 0
  && typeof p['accumulatedMs'] === 'number' && Number.isFinite(p['accumulatedMs']) && p['accumulatedMs'] >= 0;

export function parseLiveTimerSnapshot(raw: unknown, schemaVersion: number): LiveTimerSnapshot | null {
  if (!isRecord(raw) || raw['v'] !== schemaVersion || (raw['phase'] !== 'focus' && raw['phase'] !== 'rest')) return null;
  const rawTargetSec = Number(raw['targetSec']);
  if (!Number.isFinite(rawTargetSec) || rawTargetSec <= 0) return null;
  const targetSec = Math.min(240 * 60, rawTargetSec);
  const rawStatus = raw['status'];
  if (rawStatus !== undefined && rawStatus !== 'running' && rawStatus !== 'overtime' && rawStatus !== 'paused') return null;
  const status: 'running' | 'overtime' | 'paused' = rawStatus === 'paused' ? 'paused' : (rawStatus === 'overtime' ? 'overtime' : 'running');
  let accumulatedMs = 0;
  let segmentStartedAt = 0;
  if (status === 'paused') {
    if (typeof raw['accumulatedMs'] !== 'number' || !Number.isFinite(raw['accumulatedMs']) || raw['accumulatedMs'] < 0) return null;
    if (raw['segmentStartedAt'] !== undefined && (typeof raw['segmentStartedAt'] !== 'number' || !Number.isFinite(raw['segmentStartedAt']) || raw['segmentStartedAt'] < 0)) return null;
    accumulatedMs = raw['accumulatedMs'];
    segmentStartedAt = 0;
  } else {
    if (!hasElapsedSnapshot(raw)) return null;
    accumulatedMs = raw['accumulatedMs'];
    segmentStartedAt = raw['segmentStartedAt'];
  }
  const snap: LiveTimerSnapshot = {
    v: schemaVersion,
    tabId: typeof raw['tabId'] === 'string' ? raw['tabId'] : '',
    phase: raw['phase'],
    mode: raw['phase'] === 'focus' && raw['mode'] === 'recovery' ? 'recovery' : 'standard',
    status,
    targetSec,
    accumulatedMs,
    segmentStartedAt,
    endsAt: (typeof raw['endsAt'] === 'number' && Number.isFinite(raw['endsAt'])) ? raw['endsAt'] : 0,
    overtimeChimed: Boolean(raw['overtimeChimed']),
    overrideFocusMin: (raw['phase'] === 'focus' && typeof raw['overrideFocusMin'] === 'number' && Number.isFinite(raw['overrideFocusMin'])) ? raw['overrideFocusMin'] : null,
    startedDateKey: isValidIsoDate(raw['startedDateKey']) ? raw['startedDateKey'] : null,
    activeBlockId: raw['phase'] === 'focus' ? parseEntityId<BlockId>(raw['activeBlockId']) : null,
    goalId: parseEntityId<GoalId>(raw['goalId']),
    domainId: parseEntityId<DomainId>(raw['domainId'])
  };
  if (status === 'paused' && typeof raw['pausedAt'] === 'number' && Number.isFinite(raw['pausedAt']) && raw['pausedAt'] > 0) {
    snap.pausedAt = raw['pausedAt'];
  }
  if (raw['posture'] === 'standing' || raw['posture'] === 'seated') snap.posture = raw['posture'];
  if (typeof raw['intent'] === 'string') snap.intent = raw['intent'];
  if (typeof raw['restTitle'] === 'string') snap.restTitle = raw['restTitle'];
  return snap;
}

export function computePausePatch(t: TimerState, now: number, statusMsg: string): TimerStatePatch | null {
  if (!isTimerStateRunning(t)) return null;
  return {
    status: 'paused',
    accumulatedMs: computeTimerElapsedMs(t, now),
    segmentStartedAt: 0,
    doneArmedUntil: 0,
    statusMsg
  };
}

export function computeResetPatch(
  t: TimerState,
  s: ReadonlyWorkspaceState,
  opts: { resetPhase?: boolean; statusMsg?: string } = {}
): TimerStatePatch {
  const nextMsg = opts.statusMsg || 'Timer reset.';
  if (opts.resetPhase || t.phase === 'focus') {
    const nextRestIdx = opts.resetPhase
      ? clampInt(s.local.lastRestIdx, 0, Math.max(0, getRestActivities(s).length - 1), 0)
      : t.selectedRestIdx;
    return {
      phase: 'focus',
      status: 'idle',
      targetSec: s.config.focusMin * 60,
      selectedRestIdx: nextRestIdx,
      lastLoggedDayKey: opts.resetPhase ? null : t.lastLoggedDayKey,
      activeBlockId: null,
      overrideFocusMin: null,
      statusMsg: nextMsg
    };
  }
  return {
    phase: 'rest',
    status: 'idle',
    targetSec: s.config.restMin * 60,
    statusMsg: nextMsg
  };
}

export function computeRecoveryLaunchPatch(
  mins: number,
  startedDateKey: IsoDateKey,
  statusMsg: string
): TimerStatePatch {
  const cleanMins = clampInt(mins, 1, 60, 10);
  return {
    phase: 'focus',
    status: 'paused',
    mode: 'recovery',
    targetSec: cleanMins * 60,
    accumulatedMs: 0,
    segmentStartedAt: 0,
    overtimeChimed: false,
    doneArmedUntil: 0,
    startedDateKey,
    activeBlockId: null,
    overrideFocusMin: cleanMins,
    statusMsg
  };
}

export function classifyTimerTick(
  t: TimerState,
  now: number,
  endBehavior: TimerEndBehavior
): 'idle' | 'auto-finish' | 'enter-overtime' | 'tick' {
  if (!isTimerStateRunning(t)) return 'idle';
  if (computeTimerRemainingSec(t, now) <= 0 && t.status === 'running') {
    return endBehavior === 'auto' ? 'auto-finish' : 'enter-overtime';
  }
  return 'tick';
}
