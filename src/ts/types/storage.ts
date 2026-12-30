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
  CalendarEvent,
  DayRecord,
  GoalKind,
  GoalRecord,
  GoalStatus,
  InscribedFocusBlock,
  NoteRecord,
  NotesMap,
  PersistedDayRecord,
  PersistedMetaClock,
  PersistedMetaConfig,
  PersistedMetaLocal,
  PersistedMetaWorkspace,
  Posture,
  ReadonlyGoalRecord,
  ReadonlyWorkspaceState,
  ScopedDraft,
  WorkspaceState
} from './schema';

export interface StorageScope {
  readonly profileId: string;
  readonly dbName: string;
  readonly dbVersion: number;
  readonly liveKey: string;
  readonly devicePrefsKey: string;
  readonly profilesKey: string;
  readonly lockName: string;
  readonly syncChannelName: string;
}

export interface ProfileEntry {
  id: string;
  label: string;
  email: string | null;
  createdAt: number;
  lastActiveAt: number;
}

export interface ProfileRegistry {
  activeProfileId: string;
  profiles: ProfileEntry[];
}

export interface AppProfileContainer {
  getActiveProfileId(): string;
  getScope(): StorageScope;
  listProfiles(): readonly ProfileEntry[];
  createProfile(label: string, email?: string | null, preferredId?: string): ProfileEntry | null;
  renameProfile(profileId: string, label: string): boolean;
  deleteProfile(profileId: string): boolean;
  switchProfile(profileId: string): Promise<boolean>;
}

export type StorageMode = 'init' | 'idb' | 'readonly' | 'unavailable';

export interface StorageStatus {
  label: string;
  warn: boolean;
}

export interface WorkspaceReplacedPayload {
  source: 'replaceAll' | 'remote-replaceAll' | 'remote-full' | 'profile-switch';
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

/* --- IndexedDB Transport Contracts --- */

export interface IdbCoreSnapshot {
  clock: Record<string, unknown> | null;
  config: Record<string, unknown> | null;
  workspace: Record<string, unknown> | null;
  local: Record<string, unknown> | null;
  goals: unknown[];
  days: Record<string, unknown>;
  calendar: Record<string, unknown>;
  windowedDays: boolean;
  daysCutoff: IsoDateKey | null;
}

export interface IdbKeyPatch {
  clock: Record<string, unknown> | null;
  config: Record<string, unknown> | null;
  workspace: Record<string, unknown> | null;
  local: Record<string, unknown> | null;
  goals: Array<[GoalId, unknown]>;
  days: Array<[IsoDateKey, unknown]>;
  calendar: Array<[EventId, unknown]>;
  notes: Array<[NoteKey, unknown]>;
}

export interface IdbCommitBatch {
  replaceAll: boolean;
  clock: PersistedMetaClock | null;
  config: PersistedMetaConfig | null;
  workspace: PersistedMetaWorkspace | null;
  local: PersistedMetaLocal | null;
  goals: GoalRecord[];
  deletedGoals: string[];
  days: PersistedDayRecord[];
  deletedDays: IsoDateKey[];
  calendar: CalendarEvent[];
  deletedCalendar: string[];
  notes: NoteRecord[] | null;
}

export interface NoteWriteOp {
  key: NoteKey;
  rec: NoteRecord | null;
}

export interface IdbTransport {
  readonly scope: StorageScope;
  getTabId(): string;
  ensureSyncChannel(): BroadcastChannel | null;
  broadcastCommit(kind: SyncCommitKind, changed: SyncChangedSummary, prevSeq: number, commitSeq: number): void;
  broadcastTimerStart(phase: 'focus' | 'rest'): void;
  probeRemoteActiveTimer(targetTabId?: string, timeoutMs?: number): Promise<boolean>;
  setRemoteSyncListener(fn: ((hint: SyncHint) => void) | null): Unsubscribe;
  setRemoteTimerListener(fn: ((msg: TimerStartedMessage) => void) | null): Unsubscribe;
  setTimerActiveProvider(fn: (() => boolean) | null): Unsubscribe;
  withStorageLock<T>(fn: () => Promise<T> | T): Promise<T>;
  closeDbSafe(conn?: IDBDatabase | null): void;
  resetDbIfClosed(conn: IDBDatabase | null, err: unknown): boolean;
  runWithDbRetry<T>(fn: (conn: IDBDatabase) => Promise<T>, initialDb?: IDBDatabase | null): Promise<T>;
  ensureDb(): Promise<IDBDatabase>;
  readIdbCore(d: IDBDatabase, daysCutoff?: IsoDateKey | null): Promise<IdbCoreSnapshot>;
  readOlderDaysIdb(d: IDBDatabase, cutoffDate: IsoDateKey): Promise<Record<string, unknown>>;
  iterateNotesIdb(
    d: IDBDatabase,
    onRecord: (row: { key: string; body?: unknown; updatedAt?: unknown }) => void,
    shouldContinue?: (() => boolean) | null
  ): Promise<void>;
  readNotesIdb(d: IDBDatabase): Promise<Record<string, unknown>>;
  readNoteKeysIdb(d: IDBDatabase): Promise<NoteKey[]>;
  readNoteIdb(d: IDBDatabase, key: string): Promise<unknown>;
  readIdbKeys(d: IDBDatabase, changed: SyncChangedSummary, includeNotes?: boolean): Promise<IdbKeyPatch>;
  commitIdb(d: IDBDatabase, batch: IdbCommitBatch): Promise<number>;
  commitNotesIdb(d: IDBDatabase, ops: readonly NoteWriteOp[], minNotesUpdatedAt?: number, fallbackSeq?: number): Promise<number>;
  readClockMetaIdb(d: IDBDatabase): Promise<Record<string, unknown> | null>;
  readLocalMetaIdb(d: IDBDatabase): Promise<Record<string, unknown> | null>;
  commitLocalIdb(d: IDBDatabase, localRec: PersistedMetaLocal): Promise<void>;
  dispose(): void;
}

export interface NoteRepo {
  hasKey(key: NoteKey): boolean;
  listKeys(): NoteKey[];
  isIndexHydrated(): boolean;
  isLoaded(key: NoteKey): boolean;
  getCached(key: NoteKey): NoteRecord | null;
  getCacheSize(): number;
  getRev(): number;
  ensureIndex(): Promise<boolean>;
  load(key: NoteKey): Promise<NoteRecord | null>;
  save(key: NoteKey, body: string, immediate?: boolean): boolean;
  deleteMany(keys: readonly NoteKey[]): void;
  flush(): Promise<boolean>;
  search(
    rawQuery: string,
    limit?: number,
    shouldContinue?: (() => boolean) | null
  ): Promise<NoteSearchHit[]>;
  exportAll(): Promise<NotesMap>;
  reset(rawNotes?: unknown, markIndexHydrated?: boolean): NotesMap;
  isPending(key: NoteKey): boolean;
  isWriteFailed(): boolean;
  setCommitListener(fn: ((keys: NoteKey[], ok: boolean) => void) | null): Unsubscribe;
  setChangeListener(fn: (() => void) | null): Unsubscribe;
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

export interface MutateGoalOptions {
  immediate?: boolean;
}

export interface MutateCalendarEventOptions {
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

export interface MutateConfigBaseOptions {
  local?: false;
  dayKey?: null;
  immediate?: boolean;
}

export interface MutateConfigLocalOptions {
  local: boolean;
  dayKey?: null;
  immediate?: boolean;
}

export interface MutateConfigDayOptions {
  local?: false;
  dayKey: IsoDateKey | null;
  immediate?: boolean;
}

export interface MutateConfigLocalDayOptions {
  local: boolean;
  dayKey: IsoDateKey | null;
  immediate?: boolean;
}

export interface MutateWorkspaceBaseOptions {
  local?: false;
  goalIds?: never;
  immediate?: boolean;
}

export interface MutateWorkspaceLocalOptions {
  local: boolean;
  goalIds?: never;
  immediate?: boolean;
}

export interface MutateWorkspaceGoalsOptions {
  local?: false;
  goalIds: GoalId[];
  immediate?: boolean;
}

export interface MutateWorkspaceLocalGoalsOptions {
  local: boolean;
  goalIds: GoalId[];
  immediate?: boolean;
}

export interface MutateGoalsBaseOptions {
  goalId?: GoalId;
  goalIds?: GoalId[];
  deletedGoalId?: GoalId;
  workspace?: false;
  local?: false;
  calendarIds?: never;
  immediate?: boolean;
}

export interface MutateGoalsLocalOptions {
  goalId?: GoalId;
  goalIds?: GoalId[];
  deletedGoalId?: GoalId;
  workspace?: false;
  local: boolean;
  calendarIds?: never;
  immediate?: boolean;
}

export interface MutateGoalsWorkspaceOptions {
  goalId?: GoalId;
  goalIds?: GoalId[];
  deletedGoalId?: GoalId;
  workspace: boolean;
  local?: false;
  calendarIds?: never;
  immediate?: boolean;
}

export interface MutateGoalsWorkspaceLocalOptions {
  goalId?: GoalId;
  goalIds?: GoalId[];
  deletedGoalId?: GoalId;
  workspace: boolean;
  local: boolean;
  calendarIds?: never;
  immediate?: boolean;
}

export interface MutateGoalsCalendarOptions {
  goalId?: GoalId;
  goalIds?: GoalId[];
  deletedGoalId?: GoalId;
  workspace?: false;
  local?: false;
  calendarIds: EventId[];
  immediate?: boolean;
}

export interface MutateGoalsFullOptions {
  goalId?: GoalId;
  goalIds?: GoalId[];
  deletedGoalId?: GoalId;
  workspace: boolean;
  local: boolean;
  calendarIds: EventId[];
  immediate?: boolean;
}

export interface StorageEngine {
  hydrate(): Promise<void>;
  rebindScope(nextScope: StorageScope): Promise<boolean>;
  dispose(): void;
  ensureAllDaysHydrated(opts?: { urgent?: boolean }): Promise<boolean>;
  mutateDevice(fn: (draft: ScopedDraft<'device'>) => void): boolean;
  mutateDeviceWith<R>(fn: (draft: ScopedDraft<'device'>) => R): MutateResult<R>;
  mutateLocal(fn: (draft: ScopedDraft<'local'>) => void, opts?: MutateLocalOptions): boolean;
  mutateLocalWith<R>(fn: (draft: ScopedDraft<'local'>) => R, opts?: MutateLocalOptions): MutateResult<R>;
  mutateConfig(fn: (draft: ScopedDraft<'config'>) => void, opts?: MutateConfigBaseOptions): boolean;
  mutateConfig(fn: (draft: ScopedDraft<'config' | 'local'>) => void, opts: MutateConfigLocalOptions): boolean;
  mutateConfig(fn: (draft: ScopedDraft<'config' | 'days'>) => void, opts: MutateConfigDayOptions): boolean;
  mutateConfig(fn: (draft: ScopedDraft<'config' | 'local' | 'days'>) => void, opts: MutateConfigLocalDayOptions): boolean;
  mutateConfigWith<R>(fn: (draft: ScopedDraft<'config'>) => R, opts?: MutateConfigBaseOptions): MutateResult<R>;
  mutateConfigWith<R>(fn: (draft: ScopedDraft<'config' | 'local'>) => R, opts: MutateConfigLocalOptions): MutateResult<R>;
  mutateConfigWith<R>(fn: (draft: ScopedDraft<'config' | 'days'>) => R, opts: MutateConfigDayOptions): MutateResult<R>;
  mutateConfigWith<R>(fn: (draft: ScopedDraft<'config' | 'local' | 'days'>) => R, opts: MutateConfigLocalDayOptions): MutateResult<R>;
  mutateWorkspace(fn: (draft: ScopedDraft<'workspace'>) => void, opts?: MutateWorkspaceBaseOptions): boolean;
  mutateWorkspace(fn: (draft: ScopedDraft<'workspace' | 'local'>) => void, opts: MutateWorkspaceLocalOptions): boolean;
  mutateWorkspace(fn: (draft: ScopedDraft<'workspace' | 'goals'>) => void, opts: MutateWorkspaceGoalsOptions): boolean;
  mutateWorkspace(fn: (draft: ScopedDraft<'workspace' | 'local' | 'goals'>) => void, opts: MutateWorkspaceLocalGoalsOptions): boolean;
  mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace'>) => R, opts?: MutateWorkspaceBaseOptions): MutateResult<R>;
  mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace' | 'local'>) => R, opts: MutateWorkspaceLocalOptions): MutateResult<R>;
  mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace' | 'goals'>) => R, opts: MutateWorkspaceGoalsOptions): MutateResult<R>;
  mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace' | 'local' | 'goals'>) => R, opts: MutateWorkspaceLocalGoalsOptions): MutateResult<R>;
  mutateDay(dayKey: IsoDateKey, fn: (day: DayRecord, read: ReadonlyWorkspaceState) => void, opts?: MutateDayOptions): boolean;
  mutateDayWith<R>(dayKey: IsoDateKey, fn: (day: DayRecord, read: ReadonlyWorkspaceState) => R, opts?: MutateDayOptions): MutateResult<R>;
  mutateGoal(goalId: GoalId, fn: (goal: GoalRecord, read: ReadonlyWorkspaceState) => void, opts?: MutateGoalOptions): boolean;
  mutateGoalWith<R>(goalId: GoalId, fn: (goal: GoalRecord, read: ReadonlyWorkspaceState) => R, opts?: MutateGoalOptions): MutateResult<R>;
  mutateGoals(fn: (draft: ScopedDraft<'goals'>) => void, opts?: MutateGoalsBaseOptions): boolean;
  mutateGoals(fn: (draft: ScopedDraft<'goals' | 'local'>) => void, opts: MutateGoalsLocalOptions): boolean;
  mutateGoals(fn: (draft: ScopedDraft<'goals' | 'workspace'>) => void, opts: MutateGoalsWorkspaceOptions): boolean;
  mutateGoals(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local'>) => void, opts: MutateGoalsWorkspaceLocalOptions): boolean;
  mutateGoals(fn: (draft: ScopedDraft<'goals' | 'calendar'>) => void, opts: MutateGoalsCalendarOptions): boolean;
  mutateGoals(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local' | 'calendar'>) => void, opts: MutateGoalsFullOptions): boolean;
  mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals'>) => R, opts?: MutateGoalsBaseOptions): MutateResult<R>;
  mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'local'>) => R, opts: MutateGoalsLocalOptions): MutateResult<R>;
  mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'workspace'>) => R, opts: MutateGoalsWorkspaceOptions): MutateResult<R>;
  mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local'>) => R, opts: MutateGoalsWorkspaceLocalOptions): MutateResult<R>;
  mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'calendar'>) => R, opts: MutateGoalsCalendarOptions): MutateResult<R>;
  mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local' | 'calendar'>) => R, opts: MutateGoalsFullOptions): MutateResult<R>;
  mutateCalendarEvent(
    evtId: EventId,
    fn: (evt: CalendarEvent | null, read: ReadonlyWorkspaceState) => CalendarEvent | null | undefined,
    opts?: MutateCalendarEventOptions
  ): boolean;
  mutateCalendar(fn: (draft: ScopedDraft<'calendar'>) => void, opts?: MutateCalendarOptions): boolean;
  mutateCalendarWith<R>(fn: (draft: ScopedDraft<'calendar'>) => R, opts?: MutateCalendarOptions): MutateResult<R>;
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
  setDaysHydratedListener(fn: ((addedCount: number) => void) | null): Unsubscribe;
  onStateCommit(keyOrFn: string | (() => void), maybeFn?: (() => void) | null): Unsubscribe;
  onWriteIdle(keyOrFn: string | (() => void), maybeFn?: (() => void) | null): Unsubscribe;
  setRemoteSyncListener(fn: ((hint: SyncHint) => void) | null): Unsubscribe;
  setRemoteTimerListener(fn: ((msg: TimerStartedMessage) => void) | null): Unsubscribe;
  setReadOnlyListener(fn: (() => void) | null): Unsubscribe;
  setTimerActiveProvider(fn: (() => boolean) | null): Unsubscribe;
}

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
  status: TimerStatus;
  targetSec: number;
  accumulatedMs: number;
  segmentStartedAt: number;
  endsAt: number;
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

export interface StoreHooks {
  getRev: (storeName: StoreRevName) => number;
  listNoteKeys: () => NoteKey[];
  hasNoteKey: (key: NoteKey) => boolean;
}

export interface RuntimeHooks {
  onMidnightResetTimer: () => void;
  onCalendarGuardTick: (isResume: boolean) => void;
  onResetNotesSearch: () => void;
  onMidnightInvalidate: () => void;
  onInlineEditorClosed: () => void;
  showToast: (msg: string) => void;
  getActiveFocusedDiaryNoteKey: () => string;
  syncNav: (intent?: 'push' | 'replace' | 'pop-if-match') => void;
  isNavVtSuppressed: () => boolean;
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

export interface GoalLookupResult {
  liveGoal: ReadonlyGoalRecord | null;
  goalName: string;
  goalKind: GoalKind;
  goalStatus: GoalStatus;
  accentToken: AccentToken;
  domainName: string;
}
