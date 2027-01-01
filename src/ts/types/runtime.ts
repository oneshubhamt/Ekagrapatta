/* =========================================================================
 * LIFECYCLE EVENTS, IOC HOOK REGISTRIES & APP RUNTIME CONTAINER CONTRACTS
 * ========================================================================= */
import type {
  BlockId,
  IsoDateKey,
  NoteKey,
  StoreRevName
} from './ids';
import type {
  AccentToken,
  Block,
  BlockRating,
  GoalKind,
  GoalStatus,
  InscribedFocusBlock,
  ReadonlyGoalRecord,
  ReadonlyWorkspaceState,
  WorkspaceState
} from './schema';
import type {
  NoteRepo,
  StorageEngine,
  StorageScope,
  Unsubscribe,
  WorkspaceReplacedPayload
} from './storage';
import type {
  TimerState,
  TimerStatePatch
} from './timer';
import type {
  DataUi,
  FocusUi,
  GmUi,
  InsightsUi,
  MlUi,
  NotesUi,
  PlanUi,
  ReactiveModalSurfaceId,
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
  onUiSurfaceDirty: (surfaceId: ReactiveModalSurfaceId, syncInputs?: boolean) => void;
}

export interface GoalLookupResult {
  liveGoal: ReadonlyGoalRecord | null;
  goalName: string;
  goalKind: GoalKind;
  goalStatus: GoalStatus;
  accentToken: AccentToken;
  domainName: string;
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

export type IsolatedTimerFactory = (
  readState: () => ReadonlyWorkspaceState,
  readActiveDateKey: () => IsoDateKey
) => TimerRuntimeAdapter;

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
  readonly timer?: TimerRuntimeAdapter;
}

export interface CreateIsolatedAppRuntimeOptions {
  readonly initialState?: WorkspaceState;
  readonly activeDateKey?: IsoDateKey;
  readonly timer?: TimerRuntimeAdapter;
  readonly isolatedTimerFactory?: IsolatedTimerFactory;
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
