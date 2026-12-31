/* =========================================================================
 * 4C. APP RUNTIME CONTAINER (L3 RUNTIME, 100% DOM-FREE, ZERO UPWARD EDGES)
 * ========================================================================= */
import { localDateKey } from '../core/utils';
import { createDefaultState } from '../core/schema';
import {
  getMutableState,
  setActiveDateKey,
  setState,
  state
} from '../core/store';
import { recordDiagnostic } from '../storage/diagnostics';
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
  CreateIsolatedAppRuntimeOptions,
  IsoDateKey,
  RuntimeResetPhase,
  StorageScope,
  StorageStoreBinding,
  TimerRuntimeAdapter,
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
    } catch (err) {
      recordDiagnostic('runtime', 'reset-hook-failed', err);
    }
  }
}

function requireTimerAdapter(): TimerRuntimeAdapter {
  if (!timerAdapter) {
    throw new Error('TimerRuntimeAdapter not wired — wireAppHooks() must register timer runtime before access.');
  }
  return timerAdapter;
}

function resolveIsolatedTimer(
  opts: CreateIsolatedAppRuntimeOptions,
  readState: () => WorkspaceState,
  readActiveDateKey: () => IsoDateKey
): TimerRuntimeAdapter {
  if (opts.timer) return opts.timer;
  if (!opts.isolatedTimerFactory) {
    throw new Error('IsolatedTimerFactory required — pass { isolatedTimerFactory } or { timer }.');
  }
  return opts.isolatedTimerFactory(readState, readActiveDateKey);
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

export function createIsolatedAppRuntime(
  scope: StorageScope,
  opts: CreateIsolatedAppRuntimeOptions = {}
): AppRuntime {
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
  const isolatedTimer = resolveIsolatedTimer(opts, () => isolatedState, () => isolatedDateKey);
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
        try { fn(); } catch (err) { recordDiagnostic('runtime', 'isolated-cache-reset-failed', err); }
      }
    }
  };

  const isolatedRuntime: AppRuntime = {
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
      if (activeRuntime === isolatedRuntime) activeRuntime = null;
    }
  };
  return isolatedRuntime;
}

export function createAppRuntime(
  scope: StorageScope = storage.getScope(),
  opts: CreateAppRuntimeOptions = {}
): AppRuntime {
  const liveScope = storage.getScope();
  if (scope.profileId !== liveScope.profileId || scope.dbName !== liveScope.dbName || scope.dbVersion !== liveScope.dbVersion || scope.liveKey !== liveScope.liveKey || scope.lockName !== liveScope.lockName || scope.syncChannelName !== liveScope.syncChannelName) {
    throw new RangeError(
      `createAppRuntime(scope) in bound mode requires the live storage scope ("${liveScope.profileId}"); use createIsolatedAppRuntime() for standalone runtimes.`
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
