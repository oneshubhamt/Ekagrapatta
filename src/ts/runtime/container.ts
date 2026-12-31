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
  TimerRuntimeAdapter,
  TimerState,
  TimerStatePatch,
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

function createIsolatedTimerAdapter(readState: () => WorkspaceState): TimerRuntimeAdapter {
  let localTimer: TimerState = createInitialTimerState(readState().config.focusMin);

  const applyPatch = (patch: TimerStatePatch): TimerState => {
    const phase = patch.phase ?? localTimer.phase;
    const status = patch.status ?? localTimer.status;
    const common = {
      targetSec: patch.targetSec ?? localTimer.targetSec,
      lastLoggedDayKey: patch.lastLoggedDayKey !== undefined ? patch.lastLoggedDayKey : localTimer.lastLoggedDayKey,
      selectedRestIdx: patch.selectedRestIdx ?? localTimer.selectedRestIdx,
      statusMsg: patch.statusMsg ?? localTimer.statusMsg
    };
    const startedDateKey = (patch.startedDateKey !== undefined ? patch.startedDateKey : localTimer.startedDateKey) ?? localDateKey();
    const accumulatedMs = patch.accumulatedMs ?? localTimer.accumulatedMs;
    const segmentStartedAt = patch.segmentStartedAt ?? (localTimer.segmentStartedAt || Date.now());
    const overtimeChimed = patch.overtimeChimed ?? localTimer.overtimeChimed;

    if (phase === 'focus') {
      const mode = patch.mode ?? localTimer.mode;
      const activeBlockId = patch.activeBlockId !== undefined ? patch.activeBlockId : localTimer.activeBlockId;
      const overrideFocusMin = patch.overrideFocusMin !== undefined ? patch.overrideFocusMin : localTimer.overrideFocusMin;
      const focusBase = { ...common, phase: 'focus' as const, activeBlockId, overrideFocusMin, restDone: false as const };
      if (status === 'idle') {
        return { ...focusBase, status: 'idle', mode: 'standard', accumulatedMs: 0, segmentStartedAt: 0, overtimeChimed: false, doneArmedUntil: 0, startedDateKey: null };
      }
      if (status === 'running') {
        return { ...focusBase, status: 'running', mode, accumulatedMs, segmentStartedAt, overtimeChimed: false, doneArmedUntil: patch.doneArmedUntil ?? localTimer.doneArmedUntil, startedDateKey };
      }
      if (status === 'paused') {
        return { ...focusBase, status: 'paused', mode, accumulatedMs, segmentStartedAt: 0, overtimeChimed, doneArmedUntil: 0, startedDateKey };
      }
      return { ...focusBase, status: 'overtime', mode, accumulatedMs, segmentStartedAt, overtimeChimed, doneArmedUntil: 0, startedDateKey };
    }

    const restBase = {
      ...common,
      phase: 'rest' as const,
      mode: 'standard' as const,
      activeBlockId: null,
      overrideFocusMin: null,
      doneArmedUntil: 0 as const,
      restDone: patch.restDone ?? localTimer.restDone
    };
    if (status === 'idle') {
      return { ...restBase, status: 'idle', accumulatedMs: 0, segmentStartedAt: 0, overtimeChimed: false, startedDateKey: null };
    }
    if (status === 'running') {
      return { ...restBase, status: 'running', accumulatedMs, segmentStartedAt, overtimeChimed: false, startedDateKey };
    }
    if (status === 'paused') {
      return { ...restBase, status: 'paused', accumulatedMs, segmentStartedAt: 0, overtimeChimed, startedDateKey };
    }
    return { ...restBase, status: 'overtime', accumulatedMs, segmentStartedAt, overtimeChimed, startedDateKey };
  };

  return {
    getState: () => localTimer,
    patch: (patch) => {
      localTimer = applyPatch(patch);
      return localTimer;
    },
    reset: (opts) => {
      const nextPhase = opts?.resetPhase ? 'focus' : localTimer.phase;
      const targetMin = nextPhase === 'rest' ? readState().config.restMin : readState().config.focusMin;
      localTimer = applyPatch({
        phase: nextPhase,
        status: 'idle',
        mode: 'standard',
        targetSec: Math.max(1, targetMin) * 60,
        activeBlockId: null,
        overrideFocusMin: null,
        restDone: false,
        statusMsg: opts?.statusMsg ?? ''
      });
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
    const isolatedTimer = opts.timer ?? createIsolatedTimerAdapter(() => isolatedState);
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

  return {
    get scope(): StorageScope { return storage.getScope(); },
    isolated: false,
    store: boundStore,
    storage,
    noteRepo,
    timer: boundTimer,
    ui: boundUi,
    caches: boundCaches,
    resetForProfileSwitch: () => {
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
    }
  };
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
