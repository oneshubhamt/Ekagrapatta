/* =========================================================================
 * TIMER FSM, LIVE SNAPSHOT & TIMER IOC HOOK CONTRACTS
 * ========================================================================= */
import type {
  BlockId,
  DomainId,
  GoalId,
  InvalidateScope,
  IsoDateKey,
  ModalId,
  WorkspaceViewId
} from './ids';
import type {
  AccentToken,
  Posture
} from './schema';
import type { SyncHint } from './storage';

/* --- Timer & Live Snapshot Contracts --- */

export type TimerPhase = 'focus' | 'rest';
export type TimerStatus = 'idle' | 'running' | 'paused' | 'overtime';
export type TimerMode = 'standard' | 'recovery';
export type TimerAction =
  | 'START'
  | 'PAUSE'
  | 'TOGGLE'
  | 'RESET'
  | 'FINISH'
  | 'TAKE_REST'
  | 'RETURN_TO_FOCUS'
  | 'TICK'
  | 'LAUNCH_RECOVERY';

interface TimerStateCommon {
  readonly targetSec: number;
  readonly selectedRestIdx: number;
  readonly lastLoggedDayKey: IsoDateKey | null;
  readonly statusMsg: string;
}

export interface FocusIdleTimerState extends TimerStateCommon {
  readonly phase: 'focus';
  readonly status: 'idle';
  readonly mode: 'standard';
  readonly accumulatedMs: 0;
  readonly segmentStartedAt: 0;
  readonly overtimeChimed: false;
  readonly doneArmedUntil: 0;
  readonly startedDateKey: null;
  readonly activeBlockId: BlockId | null;
  readonly overrideFocusMin: number | null;
  readonly restDone: false;
}

export interface FocusRunningTimerState extends TimerStateCommon {
  readonly phase: 'focus';
  readonly status: 'running';
  readonly mode: TimerMode;
  readonly accumulatedMs: number;
  readonly segmentStartedAt: number;
  readonly overtimeChimed: false;
  readonly doneArmedUntil: number;
  readonly startedDateKey: IsoDateKey;
  readonly activeBlockId: BlockId | null;
  readonly overrideFocusMin: number | null;
  readonly restDone: false;
}

interface FocusPausedTimerState extends TimerStateCommon {
  readonly phase: 'focus';
  readonly status: 'paused';
  readonly mode: TimerMode;
  readonly accumulatedMs: number;
  readonly segmentStartedAt: 0;
  readonly overtimeChimed: boolean;
  readonly doneArmedUntil: 0;
  readonly startedDateKey: IsoDateKey;
  readonly activeBlockId: BlockId | null;
  readonly overrideFocusMin: number | null;
  readonly restDone: false;
}

interface FocusOvertimeTimerState extends TimerStateCommon {
  readonly phase: 'focus';
  readonly status: 'overtime';
  readonly mode: TimerMode;
  readonly accumulatedMs: number;
  readonly segmentStartedAt: number;
  readonly overtimeChimed: boolean;
  readonly doneArmedUntil: 0;
  readonly startedDateKey: IsoDateKey;
  readonly activeBlockId: BlockId | null;
  readonly overrideFocusMin: number | null;
  readonly restDone: false;
}

interface RestIdleTimerState extends TimerStateCommon {
  readonly phase: 'rest';
  readonly status: 'idle';
  readonly mode: 'standard';
  readonly accumulatedMs: 0;
  readonly segmentStartedAt: 0;
  readonly overtimeChimed: false;
  readonly doneArmedUntil: 0;
  readonly startedDateKey: null;
  readonly activeBlockId: null;
  readonly overrideFocusMin: null;
  readonly restDone: boolean;
}

interface RestRunningTimerState extends TimerStateCommon {
  readonly phase: 'rest';
  readonly status: 'running';
  readonly mode: 'standard';
  readonly accumulatedMs: number;
  readonly segmentStartedAt: number;
  readonly overtimeChimed: false;
  readonly doneArmedUntil: 0;
  readonly startedDateKey: IsoDateKey;
  readonly activeBlockId: null;
  readonly overrideFocusMin: null;
  readonly restDone: boolean;
}

interface RestPausedTimerState extends TimerStateCommon {
  readonly phase: 'rest';
  readonly status: 'paused';
  readonly mode: 'standard';
  readonly accumulatedMs: number;
  readonly segmentStartedAt: 0;
  readonly overtimeChimed: boolean;
  readonly doneArmedUntil: 0;
  readonly startedDateKey: IsoDateKey;
  readonly activeBlockId: null;
  readonly overrideFocusMin: null;
  readonly restDone: boolean;
}

interface RestOvertimeTimerState extends TimerStateCommon {
  readonly phase: 'rest';
  readonly status: 'overtime';
  readonly mode: 'standard';
  readonly accumulatedMs: number;
  readonly segmentStartedAt: number;
  readonly overtimeChimed: boolean;
  readonly doneArmedUntil: 0;
  readonly startedDateKey: IsoDateKey;
  readonly activeBlockId: null;
  readonly overrideFocusMin: null;
  readonly restDone: boolean;
}

export type FocusTimerState =
  | FocusIdleTimerState
  | FocusRunningTimerState
  | FocusPausedTimerState
  | FocusOvertimeTimerState;

export type RestTimerState =
  | RestIdleTimerState
  | RestRunningTimerState
  | RestPausedTimerState
  | RestOvertimeTimerState;

export type TimerState = FocusTimerState | RestTimerState;

export interface TimerStatePatch {
  phase?: TimerPhase;
  status?: TimerStatus;
  mode?: TimerMode;
  targetSec?: number;
  accumulatedMs?: number;
  segmentStartedAt?: number;
  overtimeChimed?: boolean;
  doneArmedUntil?: number;
  startedDateKey?: IsoDateKey | null;
  lastLoggedDayKey?: IsoDateKey | null;
  activeBlockId?: BlockId | null;
  overrideFocusMin?: number | null;
  selectedRestIdx?: number;
  restDone?: boolean;
  statusMsg?: string;
}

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

export interface LiveTimerSnapshot {
  v: number;
  tabId: string;
  phase: TimerPhase;
  mode: TimerMode;
  status: 'running' | 'overtime' | 'paused';
  targetSec: number;
  accumulatedMs: number;
  segmentStartedAt: number;
  endsAt: number;
  pausedAt?: number;
  overtimeChimed: boolean;
  overrideFocusMin: number | null;
  startedDateKey: IsoDateKey | null;
  activeBlockId: BlockId | null;
  goalId: GoalId | null;
  domainId: DomainId | null;
  posture?: Posture;
  intent?: string;
  restTitle?: string;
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

export interface SetDurationsOptions {
  preserveStaged?: boolean;
}

export interface TimerHooks {
  renderDaylinePulse: (force?: boolean) => void;
  renderTodayDayline: () => void;
  renderTodayDaylineIfStream: () => void;
  onStageTransition: (usedVt: boolean) => void;
  onFloorBlockIgnited: (blockIdx: number) => void;
  onTimerStartVeil: (phase: TimerPhase, fullRender: boolean) => void;
  renderClockTick: () => void;
  renderDomainAndIntent: () => void;
  renderDurations: () => void;
  renderGuardrails: () => void;
  renderRestDoneState: () => void;
  renderRestView: () => void;
  renderStageChrome: () => void;
  renderStatusLine: () => void;
  syncFocusDoneButton: (force?: boolean) => void;
  syncIntentPin: () => void;
  invalidateViews: (scopes?: InvalidateScope[]) => void;
  syncFocusIfActive: (renderFn?: (() => void) | null) => void;
  runViewTransition: (updateFn: (withVt: boolean) => void, vtType?: string, onSettled?: (() => void) | null) => boolean;
  setWorkspaceView: (nextView: WorkspaceViewId, onAfterDom?: (() => void) | null) => void;
  closeModal: (id: ModalId, opts?: { skipNavSync?: boolean; skipFocusRestore?: boolean }) => void;
  ensureWritable: () => boolean;
  maybeApplyRemoteSync: (hint?: SyncHint | null) => void;
  isRemoteSyncPending: () => boolean;
}
