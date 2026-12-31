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
import type {
  DataUi,
  FocusUi,
  GmUi,
  InsightsUi,
  MlUi,
  NotesUi,
  PlanUi,
  ReadonlyDataUi,
  ReadonlyFocusUi,
  ReadonlyGmUi,
  ReadonlyInsightsUi,
  ReadonlyMlUi,
  ReadonlyNotesUi,
  ReadonlyPlanUi,
  ReadonlySettingsUi,
  ReadonlyShellUi,
  SettingsUi,
  ShellUi
} from './ui';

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

export type DiagnosticArea = 'storage' | 'idb' | 'notes' | 'platform';

export interface DiagnosticEntry {
  readonly ts: number;
  readonly area: DiagnosticArea;
  readonly code: string;
  readonly detail: string;
}

export interface DiagnosticsSnapshot {
  readonly app: 'ekagrapatta';
  readonly appVersion: string;
  readonly schemaVersion: number;
  readonly capturedAt: number;
  readonly storage: {
    readonly mode: StorageMode;
    readonly status: string;
    readonly warn: boolean;
    readonly persisted: boolean;
    readonly allDaysHydrated: boolean;
    readonly notesIndexHydrated: boolean;
    readonly customProfile: boolean;
  };
  readonly counts: {
    readonly goals: number;
    readonly days: number;
    readonly calendar: number;
    readonly notes: number;
  };
  readonly diagnostics: readonly DiagnosticEntry[];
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

export interface NoteRepoInternal {
  hasUncommitted: () => boolean;
  isBusy: () => boolean;
  getEpoch: () => number;
  isWriteFailed: () => boolean;
  clearDebounceTimer: () => void;
  clearInFlightForDispose: () => void;
  scheduleRetryFlush: () => void;
  markUnavailable: () => void;
  stageReplaceNotes: (list: NoteRecord[] | null) => void;
  takeInFlightReplaceNotes: (isReplaceAll: boolean) => NoteRecord[] | null;
  completeInFlightReplaceNotes: (committedReplaceAll: boolean, targetNoteEpoch: number) => void;
  failInFlightReplaceNotes: (failedReplaceAll: boolean) => void;
  applyRemoteNotePatch: (notePairs: ReadonlyArray<[string, unknown]>) => void;
  reconcileRemoteFullNotes: (opened: IDBDatabase | null) => Promise<boolean>;
  resetForScopeSwitch: () => void;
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
  skipActiveViewRender?: boolean;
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

export interface MutateDeviceOptions {
  affectsViews?: boolean;
}

export interface SliceChangeMeta {
  readonly affectsViews?: boolean;
  readonly skipActiveViewRender?: boolean;
}

export type Unsubscribe = () => void;

export type SliceChangeSource = 'mutate' | 'hydrate-older' | 'remote' | 'replaceAll' | 'hydrate';
export type SliceChangeListener = (
  slices: readonly StoreRevName[],
  source: SliceChangeSource,
  meta?: SliceChangeMeta
) => void;

export type MutateResult<R> =
  | { readonly mutated: true; readonly value: R }
  | { readonly mutated: false; readonly value: undefined };

/* Explicit per-combination overloads on StorageEngine below are retained intentionally over a
 * single deferred conditional ScopedDraft<Cond<O>> signature: under TS 7.1 strict rules, deferred
 * conditional drafts trigger TS2394 against WorkspaceState inside storage/engine.ts and degrade
 * contextual `draft` parameter inference when callers pass boolean/nullable option variables. */
export type ConfigMutateOpts<L extends boolean = false, D extends boolean = false> =
  { immediate?: boolean }
  & (L extends true ? { local: boolean } : { local?: false })
  & (D extends true ? { dayKey: IsoDateKey | null } : { dayKey?: null });

export type WorkspaceMutateOpts<L extends boolean = false, G extends boolean = false> =
  { immediate?: boolean }
  & (L extends true ? { local: boolean } : { local?: false })
  & (G extends true ? { goalIds: GoalId[] } : { goalIds?: never });

export type GoalsMutateOpts<W extends boolean = false, L extends boolean = false, C extends boolean = false> =
  { goalId?: GoalId; goalIds?: GoalId[]; deletedGoalId?: GoalId; immediate?: boolean }
  & (W extends true ? { workspace: boolean } : { workspace?: false })
  & (L extends true ? { local: boolean } : { local?: false })
  & (C extends true ? { calendarIds: EventId[] } : { calendarIds?: never });

export interface StorageEngine {
  hydrate(): Promise<void>;
  rebindScope(nextScope: StorageScope, opts?: { onBeforeSwap?: () => void }): Promise<boolean>;
  dispose(): void;
  ensureAllDaysHydrated(opts?: { urgent?: boolean }): Promise<boolean>;
  mutateDevice(fn: (draft: ScopedDraft<'device'>) => void, opts?: MutateDeviceOptions): boolean;
  mutateDeviceWith<R>(fn: (draft: ScopedDraft<'device'>) => R, opts?: MutateDeviceOptions): MutateResult<R>;
  mutateLocal(fn: (draft: ScopedDraft<'local'>) => void, opts?: MutateLocalOptions): boolean;
  mutateLocalWith<R>(fn: (draft: ScopedDraft<'local'>) => R, opts?: MutateLocalOptions): MutateResult<R>;
  mutateConfig(fn: (draft: ScopedDraft<'config'>) => void, opts?: ConfigMutateOpts): boolean;
  mutateConfig(fn: (draft: ScopedDraft<'config' | 'local'>) => void, opts: ConfigMutateOpts<true>): boolean;
  mutateConfig(fn: (draft: ScopedDraft<'config' | 'days'>) => void, opts: ConfigMutateOpts<false, true>): boolean;
  mutateConfig(fn: (draft: ScopedDraft<'config' | 'local' | 'days'>) => void, opts: ConfigMutateOpts<true, true>): boolean;
  mutateConfigWith<R>(fn: (draft: ScopedDraft<'config'>) => R, opts?: ConfigMutateOpts): MutateResult<R>;
  mutateConfigWith<R>(fn: (draft: ScopedDraft<'config' | 'local'>) => R, opts: ConfigMutateOpts<true>): MutateResult<R>;
  mutateConfigWith<R>(fn: (draft: ScopedDraft<'config' | 'days'>) => R, opts: ConfigMutateOpts<false, true>): MutateResult<R>;
  mutateConfigWith<R>(fn: (draft: ScopedDraft<'config' | 'local' | 'days'>) => R, opts: ConfigMutateOpts<true, true>): MutateResult<R>;
  mutateWorkspace(fn: (draft: ScopedDraft<'workspace'>) => void, opts?: WorkspaceMutateOpts): boolean;
  mutateWorkspace(fn: (draft: ScopedDraft<'workspace' | 'local'>) => void, opts: WorkspaceMutateOpts<true>): boolean;
  mutateWorkspace(fn: (draft: ScopedDraft<'workspace' | 'goals'>) => void, opts: WorkspaceMutateOpts<false, true>): boolean;
  mutateWorkspace(fn: (draft: ScopedDraft<'workspace' | 'local' | 'goals'>) => void, opts: WorkspaceMutateOpts<true, true>): boolean;
  mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace'>) => R, opts?: WorkspaceMutateOpts): MutateResult<R>;
  mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace' | 'local'>) => R, opts: WorkspaceMutateOpts<true>): MutateResult<R>;
  mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace' | 'goals'>) => R, opts: WorkspaceMutateOpts<false, true>): MutateResult<R>;
  mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace' | 'local' | 'goals'>) => R, opts: WorkspaceMutateOpts<true, true>): MutateResult<R>;
  mutateDay(dayKey: IsoDateKey, fn: (day: DayRecord, read: ReadonlyWorkspaceState) => void, opts?: MutateDayOptions): boolean;
  mutateDayWith<R>(dayKey: IsoDateKey, fn: (day: DayRecord, read: ReadonlyWorkspaceState) => R, opts?: MutateDayOptions): MutateResult<R>;
  mutateGoal(goalId: GoalId, fn: (goal: GoalRecord, read: ReadonlyWorkspaceState) => void, opts?: MutateGoalOptions): boolean;
  mutateGoalWith<R>(goalId: GoalId, fn: (goal: GoalRecord, read: ReadonlyWorkspaceState) => R, opts?: MutateGoalOptions): MutateResult<R>;
  mutateGoals(fn: (draft: ScopedDraft<'goals'>) => void, opts?: GoalsMutateOpts): boolean;
  mutateGoals(fn: (draft: ScopedDraft<'goals' | 'local'>) => void, opts: GoalsMutateOpts<false, true>): boolean;
  mutateGoals(fn: (draft: ScopedDraft<'goals' | 'workspace'>) => void, opts: GoalsMutateOpts<true>): boolean;
  mutateGoals(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local'>) => void, opts: GoalsMutateOpts<true, true>): boolean;
  mutateGoals(fn: (draft: ScopedDraft<'goals' | 'calendar'>) => void, opts: GoalsMutateOpts<false, false, true>): boolean;
  mutateGoals(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local' | 'calendar'>) => void, opts: GoalsMutateOpts<true, true, true>): boolean;
  mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals'>) => R, opts?: GoalsMutateOpts): MutateResult<R>;
  mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'local'>) => R, opts: GoalsMutateOpts<false, true>): MutateResult<R>;
  mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'workspace'>) => R, opts: GoalsMutateOpts<true>): MutateResult<R>;
  mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local'>) => R, opts: GoalsMutateOpts<true, true>): MutateResult<R>;
  mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'calendar'>) => R, opts: GoalsMutateOpts<false, false, true>): MutateResult<R>;
  mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local' | 'calendar'>) => R, opts: GoalsMutateOpts<true, true, true>): MutateResult<R>;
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
  recordDiagnostic(area: DiagnosticArea, code: string, err?: unknown): void;
  getDiagnostics(): readonly DiagnosticEntry[];
  clearDiagnostics(): void;
  setStatusListener(fn: ((label: string, warn: boolean) => void) | null): Unsubscribe;
  setNoticeListener(fn: ((msg: string) => void) | null): Unsubscribe;
  setWorkspaceReplacedListener(fn: ((payload: WorkspaceReplacedPayload) => void) | null): Unsubscribe;
  setDaysHydratedListener(fn: ((addedCount: number) => void) | null): Unsubscribe;
  onStateCommit(keyOrFn: string | (() => void), maybeFn?: (() => void) | null): Unsubscribe;
  onWriteIdle(keyOrFn: string | (() => void), maybeFn?: (() => void) | null): Unsubscribe;
  onSliceChange(keyOrFn: string | SliceChangeListener, maybeFn?: SliceChangeListener | null): Unsubscribe;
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

export interface DirtyBag {
  config: boolean;
  workspace: boolean;
  local: boolean;
  goals: Set<GoalId>;
  deletedGoals: Set<GoalId>;
  days: Set<IsoDateKey>;
  deletedDays: Set<IsoDateKey>;
  calendar: Set<EventId>;
  deletedCalendar: Set<EventId>;
  replaceAll: boolean;
}

export interface SyncMutationSpec {
  config?: boolean;
  workspace?: boolean;
  local?: boolean;
  dayKey?: IsoDateKey | null;
  goalId?: GoalId;
  goalIds?: GoalId[];
  deletedGoalId?: GoalId;
  snapGoals?: boolean;
  calendarId?: EventId;
  calendarIds?: EventId[];
  deletedCalendarId?: EventId;
  deletedCalendarIds?: EventId[];
  snapCalendar?: boolean;
  immediate?: boolean;
  skipActiveViewRender?: boolean;
}

export interface StorageStoreBinding {
  readonly getMutableState: () => WorkspaceState;
  readonly setState: (next: WorkspaceState) => void;
}

export interface DirtyFlushContext {
  store?: StorageStoreBinding;
  getScopeEpoch: () => number;
  getTransport: () => IdbTransport;
  getMode: () => StorageMode;
  isHydrated: () => boolean;
  isReadOnlyMode: () => boolean;
  getIdleStatus: () => string;
  setStatus: (label: string, warn: boolean) => void;
  getLastBroadcastSeq: () => number;
  setLastBroadcastSeq: (seq: number) => void;
  getNotesApi: () => NoteRepo;
  getNotesInt: () => NoteRepoInternal;
  emitStateCommitted: () => void;
  emitWriteIdle: () => void;
}

export interface DirtyFlushController {
  hasUncommitted: () => boolean;
  isCoreBusy: () => boolean;
  isLocalBusyOrPending: () => boolean;
  isAnyBusyOrDirty: () => boolean;
  isDayDirty: (dayKey: IsoDateKey) => boolean;
  markReplaceAllDirty: () => void;
  markMutationDirty: (spec: SyncMutationSpec, prunedDays: readonly IsoDateKey[], keptDays: readonly IsoDateKey[]) => void;
  scheduleCoreFlush: (immediate: boolean) => void;
  markLocalDirtyAndSchedule: (immediate: boolean) => void;
  clearPendingAndTimers: () => void;
  clearTimersOnly: () => void;
  clearInFlightForDispose: () => void;
  resetForScopeSwitch: () => void;
  flushNowUnlocked: () => Promise<boolean>;
  flushNow: () => Promise<boolean>;
  flushLocalNowUnlocked: () => Promise<boolean>;
  flushLocalNow: () => Promise<boolean>;
  flushPending: () => Promise<boolean>;
}

export interface WindowedDaysContext {
  store?: StorageStoreBinding;
  getScopeEpoch: () => number;
  getTransport: () => IdbTransport;
  getMode: () => StorageMode;
  isDayDirty: (k: IsoDateKey) => boolean;
  getNotesApi: () => NoteRepo;
  onOlderDaysMerged: () => void;
}

export interface WindowedDaysHydrator {
  isAllHydrated: () => boolean;
  getCutoff: () => IsoDateKey | null;
  hasInFlight: () => boolean;
  isUrgent: () => boolean;
  reset: (markHydrated?: boolean, cutoff?: IsoDateKey | null) => void;
  ensureAllDaysHydrated: (opts?: { urgent?: boolean }) => Promise<boolean>;
  scheduleDeferredHydration: () => void;
  setDaysHydratedListener: (fn: ((addedCount: number) => void) | null) => Unsubscribe;
}

export interface RemoteSyncOutcome {
  updated: boolean;
  replaced: WorkspaceReplacedPayload | null;
}

export interface RemoteSyncContext {
  store?: StorageStoreBinding;
  getScopeEpoch: () => number;
  getTransport: () => IdbTransport;
  getMode: () => StorageMode;
  setMode: (next: StorageMode) => void;
  isHydrated: () => boolean;
  setHydrated: (next: boolean) => void;
  revs: Record<StoreRevName, number>;
  bumpAllRevs: (includeDevice?: boolean) => void;
  emitSliceChange: (slices: readonly StoreRevName[], source: SliceChangeSource) => void;
  setLastBroadcastSeq: (seq: number) => void;
  flushCtrl: DirtyFlushController;
  daysHydrator: WindowedDaysHydrator;
  getNotesApi: () => NoteRepo;
  getNotesInt: () => NoteRepoInternal;
  setStatus: (label: string, warn: boolean) => void;
  emitNotice: (msg: string) => void;
  emitWorkspaceReplaced: (payload: WorkspaceReplacedPayload) => void;
}

export interface RemoteSyncCoordinator {
  isBlocked: (hint?: SyncHint | null) => boolean;
  enterReadOnlyFromSnapshot: (opened: IDBDatabase | null, snap: IdbCoreSnapshot, loadedNotes?: Record<string, unknown>) => void;
  enterReadOnlyFromCoreSnapshot: (opened: IDBDatabase | null, snap: IdbCoreSnapshot, epoch: number, opTransport: IdbTransport) => Promise<void>;
  syncFromRemote: (hint?: SyncHint | null) => Promise<boolean>;
}

/* --- App Runtime Container Contracts (L3 Runtime, DOM-Free) --- */

export type RuntimeResetPhase = 'profile-switch' | 'dispose' | 'both';

export interface TimerRuntimeAdapter {
  readonly getState: () => TimerState;
  readonly patch: (patch: TimerStatePatch) => TimerState;
  readonly reset: (opts?: { resetPhase?: boolean; statusMsg?: string }) => boolean;
  readonly detachForProfileSwitch: () => void;
  readonly isRunning: () => boolean;
  readonly isIdle: () => boolean;
  readonly isOvertime: () => boolean;
  readonly isRecovery: () => boolean;
}

export interface AppRuntimeStore {
  readonly getState: () => ReadonlyWorkspaceState;
  readonly getMutableState: () => WorkspaceState;
  readonly setState: (next: WorkspaceState) => void;
  readonly getActiveDateKey: () => IsoDateKey;
  readonly setActiveDateKey: (next: IsoDateKey) => void;
}

export interface AppRuntimeUi {
  readonly shellUi: ReadonlyShellUi;
  readonly focusUi: ReadonlyFocusUi;
  readonly insightsUi: ReadonlyInsightsUi;
  readonly planUi: ReadonlyPlanUi;
  readonly gm: ReadonlyGmUi;
  readonly notesUi: ReadonlyNotesUi;
  readonly settingsUi: ReadonlySettingsUi;
  readonly dataUi: ReadonlyDataUi;
  readonly mlUi: ReadonlyMlUi;
  readonly setShellState: (patch: Partial<Pick<ShellUi, 'activeView' | 'focusMode'>>) => void;
  readonly setFocusUiState: (patch: Partial<Omit<FocusUi, 'confirmDeleteSessionKey'>>) => void;
  readonly setPlanUiState: (patch: Partial<PlanUi>) => void;
  readonly setGoalManagerState: (patch: Partial<GmUi>) => void;
  readonly setNotesDrawerState: (patch: Partial<NotesUi>) => void;
  readonly setSettingsUiState: (patch: Partial<SettingsUi>) => void;
  readonly setInsightsFilters: (patch: Partial<InsightsUi>) => void;
  readonly setManualLogTarget: (patch: Partial<MlUi>) => void;
  readonly setDataUiState: (patch: Partial<DataUi>) => void;
  readonly clearAllDirtyViews: () => void;
  readonly resetEphemeralForBackup: () => void;
  readonly resetAll: () => void;
}

export type AppRuntimeTimer = TimerRuntimeAdapter;

export interface AppRuntimeCaches {
  readonly register: (fn: () => void) => Unsubscribe;
  readonly resetAll: () => void;
}

export interface CreateAppRuntimeOptions {
  readonly isolated?: boolean;
  readonly initialState?: WorkspaceState;
  readonly activeDateKey?: IsoDateKey;
  readonly timer?: TimerRuntimeAdapter;
}

export interface AppRuntime {
  readonly scope: StorageScope;
  readonly isolated: boolean;
  readonly store: AppRuntimeStore;
  readonly storage: StorageEngine;
  readonly noteRepo: NoteRepo;
  readonly timer: AppRuntimeTimer;
  readonly ui: AppRuntimeUi;
  readonly caches: AppRuntimeCaches;
  readonly resetForProfileSwitch: () => void;
  readonly dispose: () => void;
}
