/* =========================================================================
 * 4C. APP RUNTIME CONTAINER (L3 RUNTIME, 100% DOM-FREE, ZERO UPWARD EDGES)
 * ========================================================================= */
import { assertNever, isValidIsoDate, localDateKey } from '../core/utils';
import { createDefaultState } from '../core/schema';
import {
  getMutableState,
  setActiveDateKey,
  setState,
  state
} from '../core/store';
import { createStorageEngine, noteRepo, storage } from '../storage/engine';
import {
  clearAllDirtyViews,
  clearPendingMidnightInvalidate,
  clearSessionDeleteArm,
  createIsolatedUiStores,
  dataUi,
  focusUi,
  getActiveDateKey,
  gm,
  insightsUi,
  mlUi,
  notesUi,
  planUi,
  registerCacheReset,
  resetAllUiStores,
  resetEphemeralUiForBackup,
  resetRegisteredCaches,
  setDataUiState,
  setFocusUiState,
  setGoalManagerState,
  setInsightsFilters,
  setManualLogTarget,
  setNotesDrawerState,
  setPlanUiState,
  setSettingsUiState,
  setShellState,
  settingsUi,
  shellUi,
  stopCalendarGuard
} from './state';
import type {
  AppRuntime,
  AppRuntimeCaches,
  AppRuntimeStore,
  AppRuntimeTimer,
  AppRuntimeUi,
  CreateAppRuntimeOptions,
  IsoDateKey,
  RuntimeResetPhase,
  StorageScope,
  StorageStoreBinding,
  TimerMode,
  TimerPhase,
  TimerRuntimeAdapter,
  TimerState,
  TimerStatePatch,
  TimerStatus,
  Unsubscribe,
  WorkspaceState
} from '../types/index';

interface ResetHookEntry {
  readonly fn: () => void;
  readonly phase: RuntimeResetPhase;
}

let timerAdapter: TimerRuntimeAdapter | null = null;
const runtimeResetHooks = new Map<string, ResetHookEntry>();
let activeRuntime: AppRuntime | null = null;

export function registerTimerRuntime(adapter: TimerRuntimeAdapter): void {
  timerAdapter = adapter;
}

export function registerRuntimeResetHook(
  key: string,
  fn: () => void,
  phase: RuntimeResetPhase = 'both'
): Unsubscribe {
  if (!key || typeof fn !== 'function') return () => {};
  const entry: ResetHookEntry = { fn, phase };
  runtimeResetHooks.set(key, entry);
  return () => {
    if (runtimeResetHooks.get(key) === entry) runtimeResetHooks.delete(key);
  };
}

function invokeRegisteredResetHooks(target: 'profile-switch' | 'dispose'): void {
  for (const entry of runtimeResetHooks.values()) {
    if (entry.phase !== 'both' && entry.phase !== target) continue;
    try {
      entry.fn();
    } catch (_err) {
      /* isolate reset hook failure */
    }
  }
}

function requireTimerAdapter(): TimerRuntimeAdapter {
  if (!timerAdapter) {
    throw new Error('TimerRuntimeAdapter not wired — wireAppHooks() must register timer runtime before access.');
  }
  return timerAdapter;
}

function createInitialTimerState(focusMin: number): TimerState {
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
    statusMsg: ''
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

function createIsolatedTimerAdapter(
  readState: () => WorkspaceState,
  readActiveDateKey: () => IsoDateKey
): TimerRuntimeAdapter {
  let localTimer: TimerState = createInitialTimerState(readState().config.focusMin);

  return {
    getState: () => localTimer,
    patch: (patch) => {
      localTimer = buildTimerState(localTimer, patch, readActiveDateKey);
      return localTimer;
    },
    reset: (opts) => {
      const resetPhase = Boolean(opts?.resetPhase);
      const nextPhase = resetPhase ? 'focus' : localTimer.phase;
      const targetMin = nextPhase === 'rest' ? readState().config.restMin : readState().config.focusMin;
      localTimer = buildTimerState(localTimer, {
        phase: nextPhase,
        status: 'idle',
        mode: 'standard',
        targetSec: Math.max(1, targetMin) * 60,
        activeBlockId: null,
        overrideFocusMin: null,
        ...(resetPhase ? { selectedRestIdx: 0, lastLoggedDayKey: null, restDone: false } : {}),
        statusMsg: opts?.statusMsg ?? ''
      }, readActiveDateKey);
      return true;
    },
    detachForProfileSwitch: () => {
      localTimer = createInitialTimerState(readState().config.focusMin);
    },
    isRunning: () => localTimer.status === 'running' || localTimer.status === 'overtime',
    isIdle: () => localTimer.status === 'idle',
    isOvertime: () => localTimer.status === 'overtime',
    isRecovery: () => localTimer.mode === 'recovery'
  };
}

function createBoundTimerProxy(): AppRuntimeTimer {
  return {
    getState: () => requireTimerAdapter().getState(),
    patch: (patch) => requireTimerAdapter().patch(patch),
    reset: (opts) => requireTimerAdapter().reset(opts),
    detachForProfileSwitch: () => { requireTimerAdapter().detachForProfileSwitch(); },
    isRunning: () => requireTimerAdapter().isRunning(),
    isIdle: () => requireTimerAdapter().isIdle(),
    isOvertime: () => requireTimerAdapter().isOvertime(),
    isRecovery: () => requireTimerAdapter().isRecovery()
  };
}

export function createAppRuntime(
  scope: StorageScope = storage.getScope(),
  opts: CreateAppRuntimeOptions = {}
): AppRuntime {
  if (opts.isolated) {
    const targetScope: StorageScope = scope;
    let isolatedState: WorkspaceState = opts.initialState ?? createDefaultState();
    let isolatedDateKey: IsoDateKey = opts.activeDateKey ?? localDateKey();

    const storeBinding: StorageStoreBinding = {
      getMutableState: () => isolatedState,
      setState: (next) => { isolatedState = next; }
    };
    const isolatedStorage = createStorageEngine(targetScope, storeBinding);
    const isolatedNoteRepo = isolatedStorage.notes;
    const localCaches = new Set<() => void>();
    const isolatedTimer = opts.timer ?? createIsolatedTimerAdapter(() => isolatedState, () => isolatedDateKey);
    const isolatedUi = createIsolatedUiStores();

    const isolatedStore: AppRuntimeStore = {
      getState: () => isolatedState,
      getMutableState: () => isolatedState,
      setState: (next) => { isolatedState = next; },
      getActiveDateKey: () => isolatedDateKey,
      setActiveDateKey: (next) => { isolatedDateKey = next; }
    };
    const isolatedCaches: AppRuntimeCaches = {
      register: (fn) => {
        localCaches.add(fn);
        return () => { localCaches.delete(fn); };
      },
      resetAll: () => {
        for (const fn of localCaches) {
          try { fn(); } catch (_err) { /* isolate cache reset failure */ }
        }
      }
    };

    return {
      get scope(): StorageScope { return isolatedStorage.getScope(); },
      isolated: true,
      store: isolatedStore,
      storage: isolatedStorage,
      noteRepo: isolatedNoteRepo,
      timer: isolatedTimer,
      ui: isolatedUi,
      caches: isolatedCaches,
      resetForProfileSwitch: () => {
        isolatedCaches.resetAll();
        isolatedUi.resetEphemeralForBackup();
        isolatedTimer.detachForProfileSwitch();
      },
      dispose: () => {
        isolatedCaches.resetAll();
        isolatedUi.resetAll();
        isolatedTimer.detachForProfileSwitch();
        isolatedStorage.dispose();
        localCaches.clear();
      }
    };
  }

  const liveScope = storage.getScope();
  if (scope.profileId !== liveScope.profileId || scope.dbName !== liveScope.dbName) {
    throw new RangeError(
      `createAppRuntime(scope) in bound mode requires the live storage scope ("${liveScope.profileId}"); pass { isolated: true } for standalone runtimes.`
    );
  }

  const boundStore: AppRuntimeStore = {
    getState: () => state,
    getMutableState,
    setState,
    getActiveDateKey,
    setActiveDateKey
  };
  const boundUi: AppRuntimeUi = {
    shellUi,
    focusUi,
    insightsUi,
    planUi,
    gm,
    notesUi,
    settingsUi,
    dataUi,
    mlUi,
    setShellState,
    setFocusUiState,
    setPlanUiState,
    setGoalManagerState,
    setNotesDrawerState,
    setSettingsUiState,
    setInsightsFilters,
    setManualLogTarget,
    setDataUiState,
    clearAllDirtyViews,
    resetEphemeralForBackup: resetEphemeralUiForBackup,
    resetAll: resetAllUiStores
  };
  const boundTimer: AppRuntimeTimer = opts.timer ?? createBoundTimerProxy();
  const boundCaches: AppRuntimeCaches = {
    register: registerCacheReset,
    resetAll: resetRegisteredCaches
  };

  const boundRuntime: AppRuntime = {
    get scope(): StorageScope { return storage.getScope(); },
    isolated: false,
    store: boundStore,
    storage,
    noteRepo,
    timer: boundTimer,
    ui: boundUi,
    caches: boundCaches,
    resetForProfileSwitch: () => {
      clearPendingMidnightInvalidate();
      boundCaches.resetAll();
      boundUi.resetEphemeralForBackup();
      if (timerAdapter || opts.timer) boundTimer.detachForProfileSwitch();
      invokeRegisteredResetHooks('profile-switch');
    },
    dispose: () => {
      stopCalendarGuard();
      clearSessionDeleteArm();
      clearPendingMidnightInvalidate();
      boundCaches.resetAll();
      boundUi.resetAll();
      if (timerAdapter || opts.timer) boundTimer.detachForProfileSwitch();
      invokeRegisteredResetHooks('dispose');
      storage.dispose();
      if (activeRuntime === boundRuntime) activeRuntime = null;
    }
  };
  return boundRuntime;
}

export function bindAppRuntime(rt: AppRuntime): AppRuntime {
  activeRuntime = rt;
  return rt;
}

export function getAppRuntime(): AppRuntime {
  if (!activeRuntime) {
    activeRuntime = createAppRuntime(storage.getScope());
  }
  return activeRuntime;
}
