/* =========================================================================
 * STORAGE SCOPE, NOTE REPO, STORAGE ENGINE, TIMER & HOOK CONTRACTS
 * ========================================================================= */
import type {
  BlockId,
  DomainId,
  EventId,
  GoalId,
  InvalidateScope,
  IsoDateKey,
  ModalId,
  NoteKey,
  StoreRevName,
  WorkspaceViewId
} from './ids';
import type {
  AccentToken,
  Block,
  BlockRating,
  GoalKind,
  GoalRecord,
  GoalStatus,
  InscribedFocusBlock,
  NoteRecord,
  Posture,
  WorkspaceState
} from './schema';

export interface StorageScope {
  readonly profileId: string;
  readonly dbName: string;
  readonly dbVersion: number;
  readonly liveKey: string;
  readonly devicePrefsKey: string;
  readonly lockName: string;
  readonly syncChannelName: string;
}

export type StorageMode = 'init' | 'idb' | 'readonly' | 'unavailable';

export interface StorageStatus {
  label: string;
  warn: boolean;
}

export interface WorkspaceReplacedPayload {
  source: 'replaceAll' | 'remote-replaceAll' | 'remote-full';
  committed: boolean;
  hasNotes: boolean;
}

export interface SyncChangedSummary {
  device?: boolean;
  config?: boolean;
  workspace?: boolean;
  local?: boolean;
  goals?: GoalId[];
  deletedGoals?: GoalId[];
  days?: IsoDateKey[];
  deletedDays?: IsoDateKey[];
  calendar?: EventId[];
  deletedCalendar?: EventId[];
  notes?: NoteKey[];
  replaceAll?: boolean;
}

export type SyncCommitKind = 'state' | 'local' | 'notes' | 'device';

export interface SyncHint {
  type?: 'committed';
  tabId?: string;
  kind: SyncCommitKind;
  prevSeq?: number;
  seq?: number;
  ts?: number;
  changed?: SyncChangedSummary;
}

export interface TimerStartedMessage {
  type: 'timer-started';
  tabId: string;
  phase: 'focus' | 'rest';
  ts: number;
}

export interface NoteSearchHit {
  key: NoteKey;
  snip: string;
  updatedAt: number;
}

export interface NoteRepo {
  hasKey(key: string): boolean;
  listKeys(): NoteKey[];
  isIndexHydrated(): boolean;
  isLoaded(key: string): boolean;
  getCached(key: string): NoteRecord | null;
  getCacheSize(): number;
  getRev(): number;
  ensureIndex(): Promise<boolean>;
  load(key: string): Promise<NoteRecord | null>;
  save(key: string, body: string, immediate?: boolean): boolean;
  deleteMany(keys: string[]): void;
  flush(): Promise<boolean>;
  search(
    rawQuery: string,
    limit?: number,
    shouldContinue?: (() => boolean) | null
  ): Promise<NoteSearchHit[]>;
  exportAll(): Promise<Record<string, NoteRecord>>;
  reset(rawNotes?: unknown, markIndexHydrated?: boolean): Record<string, NoteRecord>;
  isPending(key: string): boolean;
  isWriteFailed(): boolean;
  setCommitListener(fn: ((keys: NoteKey[], ok: boolean) => void) | null): void;
  setChangeListener(fn: (() => void) | null): void;
}

export interface MutateConfigOptions {
  local?: boolean;
  dayKey?: IsoDateKey | null;
  immediate?: boolean;
}

export interface MutateWorkspaceOptions {
  local?: boolean;
  goalIds?: GoalId[];
  immediate?: boolean;
}

export interface MutateDayOptions {
  immediate?: boolean;
}

export interface MutateGoalsOptions {
  goalId?: GoalId;
  goalIds?: GoalId[];
  deletedGoalId?: GoalId;
  workspace?: boolean;
  local?: boolean;
  calendarIds?: EventId[];
  immediate?: boolean;
}

export interface MutateCalendarOptions {
  calendarId?: EventId;
  calendarIds?: EventId[];
  deletedCalendarId?: EventId;
  deletedCalendarIds?: EventId[];
  immediate?: boolean;
}

export interface MutateLocalOptions {
  immediate?: boolean;
}

export type Unsubscribe = () => void;

export type MutateResult<R> =
  | { readonly mutated: true; readonly value: R }
  | { readonly mutated: false; readonly value: undefined };

export interface StorageEngine {
  hydrate(): Promise<void>;
  ensureAllDaysHydrated(opts?: { urgent?: boolean }): Promise<boolean>;
  mutateDevice(fn: () => void): boolean;
  mutateLocal(fn: () => void, opts?: MutateLocalOptions): boolean;
  mutateConfig(fn: () => void, opts?: MutateConfigOptions): boolean;
  mutateWorkspace(fn: () => void, opts?: MutateWorkspaceOptions): boolean;
  mutateDay(dayKey: IsoDateKey, fn: () => void, opts?: MutateDayOptions): boolean;
  mutateDayWith<R>(dayKey: IsoDateKey, fn: () => R, opts?: MutateDayOptions): MutateResult<R>;
  mutateGoals(fn: () => void, opts?: MutateGoalsOptions): boolean;
  mutateGoalsWith<R>(fn: () => R, opts?: MutateGoalsOptions): MutateResult<R>;
  mutateCalendar(fn: () => void, opts?: MutateCalendarOptions): boolean;
  replaceAll(nextState?: WorkspaceState, nextNotes?: unknown): Promise<boolean>;
  flushPending(): Promise<boolean>;
  readonly notes: NoteRepo;
  requestPersistence(force?: boolean): Promise<boolean>;
  syncFromRemote(hint?: SyncHint | null): Promise<boolean>;
  broadcastTimerStart(phase: 'focus' | 'rest'): void;
  probeRemoteActiveTimer(targetTabId?: string, timeoutMs?: number): Promise<boolean>;
  getScope(): StorageScope;
  getStatus(): StorageStatus;
  getMode(): StorageMode;
  getTabId(): string;
  getRev(store: StoreRevName): number;
  isPersisted(): boolean;
  isAllDaysHydrated(): boolean;
  isSyncBusyOrDirty(hint?: SyncHint | null): boolean;
  getDaysWindowCutoff(): IsoDateKey | null;
  setStatusListener(fn: ((label: string, warn: boolean) => void) | null): Unsubscribe;
  setNoticeListener(fn: ((msg: string) => void) | null): Unsubscribe;
  setWorkspaceReplacedListener(fn: ((payload: WorkspaceReplacedPayload) => void) | null): Unsubscribe;
  setDaysHydratedListener(fn: ((addedCount: number) => void) | null): void;
  onStateCommit(keyOrFn: string | (() => void), maybeFn?: (() => void) | null): Unsubscribe;
  onWriteIdle(keyOrFn: string | (() => void), maybeFn?: (() => void) | null): Unsubscribe;
  setRemoteSyncListener(fn: ((hint: SyncHint) => void) | null): void;
  setRemoteTimerListener(fn: ((msg: TimerStartedMessage) => void) | null): void;
  setReadOnlyListener(fn: (() => void) | null): void;
  setTimerActiveProvider(fn: (() => boolean) | null): void;
}

/* --- Timer & Live Snapshot Contracts --- */

export type TimerPhase = 'focus' | 'rest';
export type TimerStatus = 'idle' | 'running' | 'paused' | 'overtime';
type TimerMode = 'standard' | 'recovery';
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

export interface TimerState {
  phase: TimerPhase;
  status: TimerStatus;
  mode: TimerMode;
  targetSec: number;
  accumulatedMs: number;
  segmentStartedAt: number;
  overtimeChimed: boolean;
  doneArmedUntil: number;
  doneArmTimerId: ReturnType<typeof setTimeout> | null;
  startedDateKey: IsoDateKey | null;
  lastLoggedDayKey: IsoDateKey | null;
  activeBlockId: BlockId | null;
  intervalId: ReturnType<typeof setInterval> | null;
  overrideFocusMin: number | null;
  selectedRestIdx: number;
  restDone: boolean;
  statusMsg: string;
}

export interface LiveTimerSnapshot {
  v: number;
  tabId: string;
  phase: TimerPhase;
  mode: TimerMode;
  status: TimerStatus;
  targetSec: number;
  accumulatedMs: number;
  segmentStartedAt: number;
  endsAt: number;
  overtimeChimed: boolean;
  overrideFocusMin: number | null;
  startedDateKey: IsoDateKey | '';
  activeBlockId: BlockId | null;
  goalId: GoalId | '';
  domainId: DomainId | '';
  posture?: Posture;
  intent?: string;
  restTitle?: string;
}

export interface SetDurationsOptions {
  preserveStaged?: boolean;
}

/* --- Block & Workspace Lifecycle Events --- */

interface BlockInscribedPayload {
  dateKey: IsoDateKey;
  block: InscribedFocusBlock;
  isPartial: boolean;
}

interface BlockRatedPayload {
  dateKey: IsoDateKey;
  blockId: BlockId;
  rating: BlockRating | null;
}

interface BlockDeletedPayload {
  dateKey: IsoDateKey;
  block: Block;
}

export type BlockLifecycleEvent =
  | { type: 'block:inscribed'; payload: BlockInscribedPayload }
  | { type: 'block:rated'; payload: BlockRatedPayload }
  | { type: 'block:deleted'; payload: BlockDeletedPayload }
  | { type: 'workspace:replaced'; payload: WorkspaceReplacedPayload };

export type BlockLifecycleEventType = BlockLifecycleEvent['type'];

export type BlockLifecycleArgs = {
  [K in BlockLifecycleEventType]: [
    type: K,
    payload: Extract<BlockLifecycleEvent, { type: K }>['payload']
  ];
}[BlockLifecycleEventType];

export type BlockLifecycleListener = (...args: BlockLifecycleArgs) => void;

/* --- Inversion-of-Control Hook Registries --- */

export type NullableSlots<T> = { [K in keyof T]: T[K] | null };

export interface StoreHooks {
  getRev: (storeName: StoreRevName) => number;
  listNoteKeys: () => NoteKey[];
  hasNoteKey: (key: string) => boolean;
}

interface RuntimeTimerHooks {
  onMidnightResetTimer: () => void;
}
interface RuntimeDaylineHooks {
  onCalendarGuardTick: (isResume: boolean) => void;
}
interface RuntimeNotesHooks {
  onResetNotesSearch: () => void;
}
interface RuntimeShellHooks {
  onMidnightInvalidate: () => void;
}
interface RuntimeActionHooks {
  onInlineEditorClosed: () => void;
}
interface RuntimeNavHooks {
  syncNav: (intent?: 'push' | 'replace' | 'pop-if-match') => void;
  isNavVtSuppressed: () => boolean;
}
export type RuntimeHookGroup =
  | RuntimeTimerHooks
  | RuntimeDaylineHooks
  | RuntimeNotesHooks
  | RuntimeShellHooks
  | RuntimeActionHooks
  | RuntimeNavHooks;

export interface RuntimeHooks
  extends RuntimeTimerHooks,
    RuntimeDaylineHooks,
    RuntimeNotesHooks,
    RuntimeShellHooks,
    RuntimeActionHooks,
    RuntimeNavHooks {}

interface TimerDaylineHooks {
  renderDaylinePulse: (force?: boolean) => void;
  renderTodayDayline: () => void;
}
interface TimerFocusRendererHooks {
  renderClockTick: () => void;
  renderDomainAndIntent: () => void;
  renderDurations: () => void;
  renderGuardrails: () => void;
  renderRestView: () => void;
  renderStageChrome: () => void;
  syncFocusDoneButton: (force?: boolean) => void;
  syncIntentPin: () => void;
}
interface TimerShellHooks {
  invalidateViews: (scopes?: InvalidateScope[]) => void;
  syncFocusIfActive: (renderFn?: (() => void) | null) => void;
  runViewTransition: (updateFn: (withVt: boolean) => void, vtType?: string, onSettled?: (() => void) | null) => boolean;
  setWorkspaceView: (nextView: WorkspaceViewId, onAfterDom?: (() => void) | null) => void;
}
interface TimerActionHooks {
  closeModal: (id: ModalId, opts?: { skipNavSync?: boolean; skipFocusRestore?: boolean }) => void;
  ensureWritable: () => boolean;
  maybeApplyRemoteSync: (hint?: SyncHint | null) => void;
  isRemoteSyncPending: () => boolean;
}
export type TimerHookGroup =
  | TimerDaylineHooks
  | TimerFocusRendererHooks
  | TimerShellHooks
  | TimerActionHooks;

export interface TimerHooks
  extends TimerDaylineHooks,
    TimerFocusRendererHooks,
    TimerShellHooks,
    TimerActionHooks {}

export interface GoalLookupResult {
  liveGoal: GoalRecord | null;
  goalName: string;
  goalKind: GoalKind;
  goalStatus: GoalStatus;
  accentToken: AccentToken;
  domainName: string;
}
