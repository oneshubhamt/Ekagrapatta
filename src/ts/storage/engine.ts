/* =========================================================================
 * 3C. STORAGE ENGINE (TYPED LANES, PER-STORE REVS, WINDOWED BOOT & SYNC)
 * ========================================================================= */
import {
  DAYS_BOOT_WINDOW_DAYS,
  SCHEMA_VERSION
} from '../core/constants';

import {
  clampInt,
  dateKeyOffset,
  localDateKey,
  makeId,
  typedValues
} from '../core/utils';
import {
  cloneCalendarEvent,
  createDefaultState,
  createEmptyDay,
  sanitizeDevicePrefs,
  sanitizeState
} from '../core/schema';
import {
  getMutableState,
  setState
} from '../core/store';

import { isDayRecordPristine } from '../core/selectors';

import {
  clearDiagnostics,
  getDiagnostics,
  recordDiagnostic
} from './diagnostics';
import {
  createStorageScope,
  readProfileRegistry,
  storageScope
} from './scope';
import {
  createIdbTransport,
  extractDevicePrefs,
  extractNotesList,
  readDevicePrefs,
  writeDevicePrefs
} from './idb';

import { createNoteRepo } from './note-repo';

import { createSliceRollback } from './rollback';

import { createDirtyFlushController } from './dirty-flush';

import { createWindowedDaysHydrator } from './windowed-hydrator';

import {
  ALL_STORE_REVS,
  assembleSnapshotRaw,
  createRemoteSyncCoordinator
} from './remote-sync';

import type {
  CalendarEvent,
  ConfigMutateOpts,
  DayRecord,
  EventId,
  GoalId,
  GoalRecord,
  GoalsMutateOpts,
  IdbTransport,
  IsoDateKey,
  MetaLocal,
  MutateCalendarEventOptions,
  MutateCalendarOptions,
  MutateConfigOptions,
  MutateDayOptions,
  MutateDeviceOptions,
  MutateGoalOptions,
  MutateGoalsOptions,
  MutateLocalOptions,
  MutateResult,
  MutateWorkspaceOptions,
  NoteRepo,
  ReplaceAllOptions,
  ReadonlyWorkspaceState,
  ScopedDraft,
  SliceChangeListener,
  SliceChangeMeta,
  SliceChangeSource,
  StorageEngine,
  StorageMode,
  StorageScope,
  StorageStatus,
  StorageStoreBinding,
  StoreRevName,
  SyncHint,
  SyncMutationSpec,
  TimerStartedMessage,
  Unsubscribe,
  WorkspaceMutateOpts,
  WorkspaceReplacedPayload,
  WorkspaceState
} from '../types/index';

const ALL_SYNC_REVS: readonly StoreRevName[] = ['days', 'goals', 'calendar', 'config', 'workspace'];

function registerKeyedListener<F>(
  map: Map<string | F, F>,
  keyOrFn: string | F,
  maybeFn?: F | null
): Unsubscribe {
  const hasSlot = typeof keyOrFn === 'string' && keyOrFn.length > 0;
  const slotKey = keyOrFn;
  const fn = hasSlot ? maybeFn : keyOrFn;
  if (fn === null) {
    if (hasSlot) map.delete(slotKey);
    return () => {};
  }
  if (typeof fn !== 'function') return () => {};
  map.set(slotKey, fn);
  return () => { if (map.get(slotKey) === fn) map.delete(slotKey); };
}

export function createStorageEngine(
  initialScope: StorageScope = storageScope,
  storeBinding?: StorageStoreBinding
): StorageEngine {
  const readMutableState = storeBinding?.getMutableState ?? getMutableState;
  const writeState = storeBinding?.setState ?? setState;
  const boundStore: StorageStoreBinding = { getMutableState: readMutableState, setState: writeState };
  let scopeEpoch = 0;
  const engineTabId = makeId('tab');
  let activeScope: StorageScope = initialScope;
  let transport: IdbTransport = createIdbTransport(activeScope, engineTabId);
  let remoteSyncCb: ((hint: SyncHint) => void) | null = null;
  let remoteTimerCb: ((msg: TimerStartedMessage) => void) | null = null;
  let timerActiveProviderCb: (() => boolean) | null = null;
  const attachTransportListeners = (tr: IdbTransport): void => {
    if (remoteSyncCb) tr.setRemoteSyncListener(remoteSyncCb);
    if (remoteTimerCb) tr.setRemoteTimerListener(remoteTimerCb);
    if (timerActiveProviderCb) tr.setTimerActiveProvider(timerActiveProviderCb);
  };

  let mode: StorageMode = 'init';
  let hydrated = false;
  let rebindInFlight = false;
  let unavailableNotified = false;
  let storagePersisted = false;
  let persistAttempted = false;
  let lastStatus: StorageStatus = { label: 'Storage: Connecting IndexedDB…', warn: false };
  let lastReadOnlyNotifyAt = 0;
  let lastBroadcastSeq = 0;

  const revs: Record<StoreRevName, number> = { days: 0, goals: 0, calendar: 0, config: 0, workspace: 0, device: 0 };
  const bumpAllRevs = (includeDevice = false): void => {
    revs.days += 1;
    revs.goals += 1;
    revs.calendar += 1;
    revs.config += 1;
    revs.workspace += 1;
    if (includeDevice) revs.device += 1;
  };

  let onReadOnlyBlocked: (() => void) | null = null;
  let onStatusChange: ((label: string, warn: boolean) => void) | null = null;
  let onNotice: ((msg: string) => void) | null = null;
  let onWorkspaceReplaced: ((payload: WorkspaceReplacedPayload) => void) | null = null;
  const stateCommitListeners = new Map<string | (() => void), () => void>();
  const writeIdleListeners = new Map<string | (() => void), () => void>();
  const sliceChangeListeners = new Map<string | SliceChangeListener, SliceChangeListener>();

  const emitVoidListeners = (map: Map<string | (() => void), () => void>, diagCode: string): void => {
    for (const fn of map.values()) {
      try { fn(); } catch (err) { recordDiagnostic('storage', diagCode, err); }
    }
  };
  const emitStateCommitted = (): void => emitVoidListeners(stateCommitListeners, 'commit-listener-failed');
  const emitWriteIdle = (): void => emitVoidListeners(writeIdleListeners, 'write-idle-listener-failed');
  const emitSliceChange = (
    slices: readonly StoreRevName[],
    source: SliceChangeSource,
    meta?: SliceChangeMeta
  ): void => {
    if (slices.length === 0 || sliceChangeListeners.size === 0) return;
    for (const fn of sliceChangeListeners.values()) {
      try { fn(slices, source, meta); } catch (err) { recordDiagnostic('storage', 'slice-listener-failed', err); }
    }
  };

  const idleIdbStatus = (): string => storagePersisted ? 'Storage: IndexedDB (Persistent)' : 'Storage: IndexedDB';

  function setStatus(label: string, warn: boolean): void {
    lastStatus = { label: String(label || ''), warn: Boolean(warn) };
    if (onStatusChange) {
      try { onStatusChange(lastStatus.label, lastStatus.warn); } catch (err) { recordDiagnostic('storage', 'status-listener-failed', err); }
    }
  }

  function emitNotice(msg: string): void {
    if (onNotice && msg) {
      try { onNotice(String(msg)); } catch (err) { recordDiagnostic('storage', 'notice-listener-failed', err); }
    }
  }

  function emitWorkspaceReplaced(payload: WorkspaceReplacedPayload): void {
    if (!onWorkspaceReplaced) return;
    try { onWorkspaceReplaced(payload); } catch (err) { recordDiagnostic('storage', 'workspace-replaced-listener-failed', err); }
  }

  function isReadOnlyMode(): boolean {
    return mode === 'readonly' || api.getMode() === 'readonly';
  }

  function isInitMode(): boolean {
    return mode === 'init' || api.getMode() === 'init';
  }

  function notifyReadOnly(): void {
    const now = Date.now();
    if (onReadOnlyBlocked && now - lastReadOnlyNotifyAt >= 1200) {
      lastReadOnlyNotifyAt = now;
      onReadOnlyBlocked();
    }
  }

  const flushCtrl = createDirtyFlushController({
    store: boundStore,
    getScopeEpoch: () => scopeEpoch,
    getTransport: () => transport,
    getMode: () => mode,
    isHydrated: () => hydrated,
    isReadOnlyMode,
    getIdleStatus: idleIdbStatus,
    setStatus,
    getLastBroadcastSeq: () => lastBroadcastSeq,
    setLastBroadcastSeq: (seq) => { lastBroadcastSeq = seq; },
    getNotesApi: () => notesApi,
    getNotesInt: () => notesInt,
    emitStateCommitted,
    emitWriteIdle
  });

  const { api: notesApi, internal: notesInt } = createNoteRepo({
    getTransport: () => transport,
    getMode: () => api.getMode(),
    isHydrated: () => hydrated,
    isReadOnlyMode,
    notifyReadOnly,
    flushCorePendingUnlocked: () => flushCtrl.flushNowUnlocked(),
    getIdleStatus: idleIdbStatus,
    setStatus,
    emitNotice,
    hasUncommittedCore: flushCtrl.hasUncommitted,
    getLastBroadcastSeq: () => lastBroadcastSeq,
    broadcastCommit: (kind, changed, prevSeq, seq) => transport.broadcastCommit(kind, changed, prevSeq, seq),
    getNotesUpdatedAt: () => readMutableState().clock.notesUpdatedAt,
    setNotesUpdatedAt: (ts) => { readMutableState().clock.notesUpdatedAt = ts; },
    onNotesWriteIdle: emitWriteIdle
  });

  const daysHydrator = createWindowedDaysHydrator({
    store: boundStore,
    getScopeEpoch: () => scopeEpoch,
    getTransport: () => transport,
    getMode: () => mode,
    isDayDirty: flushCtrl.isDayDirty,
    getNotesApi: () => notesApi,
    onOlderDaysMerged: () => {
      revs.days += 1;
      emitSliceChange(['days'], 'hydrate-older');
    }
  });

  const remoteSync = createRemoteSyncCoordinator({
    store: boundStore,
    getScopeEpoch: () => scopeEpoch,
    getTransport: () => transport,
    getMode: () => mode,
    setMode: (next) => { mode = next; },
    isHydrated: () => hydrated,
    setHydrated: (next) => { hydrated = next; },
    revs,
    bumpAllRevs,
    emitSliceChange,
    setLastBroadcastSeq: (seq) => { lastBroadcastSeq = seq; },
    flushCtrl,
    daysHydrator,
    getNotesApi: () => notesApi,
    getNotesInt: () => notesInt,
    setStatus,
    emitNotice,
    emitWorkspaceReplaced
  });

  function mutateDeviceWith<R>(
    fn: (draft: ScopedDraft<'device'>) => R,
    opts: MutateDeviceOptions = {}
  ): MutateResult<R> {
    if (isReadOnlyMode()) { notifyReadOnly(); return { mutated: false, value: undefined }; }
    if (isInitMode()) return { mutated: false, value: undefined };
    const draft = readMutableState();
    const prevDevice = extractDevicePrefs(draft);
    let value: R;
    try {
      value = fn(draft);
    } catch (err) {
      draft.device = prevDevice;
      throw err;
    }
    revs.device += 1;
    if (!opts.fromStorageEvent) {
      writeDevicePrefs(extractDevicePrefs(draft));
      transport.broadcastCommit('device', { device: true }, lastBroadcastSeq, lastBroadcastSeq);
    }
    if (opts.affectsViews === false) emitSliceChange(['device'], 'mutate', { affectsViews: false });
    else emitSliceChange(['device'], 'mutate');
    return { mutated: true, value };
  }

  function mutateDevice(fn: (draft: ScopedDraft<'device'>) => void, opts?: MutateDeviceOptions): boolean {
    return mutateDeviceWith(fn, opts).mutated;
  }

  function mutateLocalWith<R>(fn: (draft: ScopedDraft<'local'>) => R, opts: MutateLocalOptions = {}): MutateResult<R> {
    if (isReadOnlyMode()) { notifyReadOnly(); return { mutated: false, value: undefined }; }
    if (isInitMode()) return { mutated: false, value: undefined };
    const draft = readMutableState();
    const prevLocal: MetaLocal = { ...draft.local };
    let value: R;
    try {
      value = fn(draft);
    } catch (err) {
      draft.local = prevLocal;
      throw err;
    }
    if (mode !== 'idb') return { mutated: true, value };
    flushCtrl.markLocalDirtyAndSchedule(Boolean(opts.immediate));
    return { mutated: true, value };
  }

  function mutateLocal(fn: (draft: ScopedDraft<'local'>) => void, opts: MutateLocalOptions = {}): boolean {
    return mutateLocalWith(fn, opts).mutated;
  }

  function commitSyncMutation<R>(fn: (draft: WorkspaceState) => R, spec: SyncMutationSpec = {}): MutateResult<R> {
    if (isReadOnlyMode()) { notifyReadOnly(); return { mutated: false, value: undefined }; }
    if (isInitMode()) return { mutated: false, value: undefined };
    const dayKey = spec.dayKey || null;
    const cutoff = daysHydrator.getCutoff();
    if (mode === 'idb' && !daysHydrator.isAllHydrated() && cutoff && dayKey && dayKey < cutoff) {
      void daysHydrator.ensureAllDaysHydrated();
      emitNotice('Loading full history for older dates — try again in a moment.');
      return { mutated: false, value: undefined };
    }

    const draft = readMutableState();
    const hadPrevDay = Boolean(dayKey && Object.prototype.hasOwnProperty.call(draft.days, dayKey));
    const rollbackDraft = createSliceRollback(draft, spec, dayKey);

    let value: R;
    try {
      value = fn(draft);
    } catch (err) {
      rollbackDraft();
      throw err;
    }

    const hasGoalOps = Boolean(spec.goalId || (Array.isArray(spec.goalIds) && spec.goalIds.length > 0) || spec.deletedGoalId);
    const hasCalOps = Boolean(
      spec.calendarId || (Array.isArray(spec.calendarIds) && spec.calendarIds.length > 0)
      || spec.deletedCalendarId || (Array.isArray(spec.deletedCalendarIds) && spec.deletedCalendarIds.length > 0)
    );
    const hasAnyTarget = Boolean(spec.config || spec.workspace || spec.local || dayKey || hasGoalOps || hasCalOps);
    if (!hasAnyTarget) {
      rollbackDraft();
      return { mutated: false, value: undefined };
    }

    readMutableState().clock.seq += 1;
    readMutableState().clock.updatedAt = Date.now();
    const changedSlices: StoreRevName[] = [];
    if (spec.config) { revs.config += 1; changedSlices.push('config'); }
    if (spec.workspace) { revs.workspace += 1; changedSlices.push('workspace'); }
    if (dayKey) { revs.days += 1; changedSlices.push('days'); }
    if (hasGoalOps) { revs.goals += 1; changedSlices.push('goals'); }
    if (hasCalOps) { revs.calendar += 1; changedSlices.push('calendar'); }

    const prunedDays: IsoDateKey[] = [];
    const keptDays: IsoDateKey[] = [];
    if (dayKey) {
      const rec = readMutableState().days[dayKey];
      if (!rec || isDayRecordPristine(rec)) {
        delete readMutableState().days[dayKey];
        if (hadPrevDay) prunedDays.push(dayKey);
      } else {
        rec.updatedAt = readMutableState().clock.updatedAt;
        keptDays.push(dayKey);
      }
    }

    if (mode === 'idb') {
      flushCtrl.markMutationDirty(spec, prunedDays, keptDays);
      flushCtrl.scheduleCoreFlush(Boolean(spec.immediate));
    } else {
      emitStateCommitted();
    }
    if (changedSlices.length > 0) {
      if (spec.skipActiveViewRender) emitSliceChange(changedSlices, 'mutate', { skipActiveViewRender: true });
      else emitSliceChange(changedSlices, 'mutate');
    }
    return { mutated: true, value };
  }

  function runConfigMutation<R>(fn: (draft: WorkspaceState) => R, opts: MutateConfigOptions = {}): MutateResult<R> {
    return commitSyncMutation(fn, {
      config: true,
      local: Boolean(opts.local),
      dayKey: opts.dayKey || null,
      immediate: Boolean(opts.immediate)
    });
  }

  function mutateConfigWith<R>(fn: (draft: ScopedDraft<'config'>) => R, opts?: ConfigMutateOpts): MutateResult<R>;
  function mutateConfigWith<R>(fn: (draft: ScopedDraft<'config' | 'local'>) => R, opts: ConfigMutateOpts<true>): MutateResult<R>;
  function mutateConfigWith<R>(fn: (draft: ScopedDraft<'config' | 'days'>) => R, opts: ConfigMutateOpts<false, true>): MutateResult<R>;
  function mutateConfigWith<R>(fn: (draft: ScopedDraft<'config' | 'local' | 'days'>) => R, opts: ConfigMutateOpts<true, true>): MutateResult<R>;
  function mutateConfigWith<R>(fn: (draft: WorkspaceState) => R, opts: MutateConfigOptions = {}): MutateResult<R> {
    return runConfigMutation(fn, opts);
  }

  function mutateConfig(fn: (draft: ScopedDraft<'config'>) => void, opts?: ConfigMutateOpts): boolean;
  function mutateConfig(fn: (draft: ScopedDraft<'config' | 'local'>) => void, opts: ConfigMutateOpts<true>): boolean;
  function mutateConfig(fn: (draft: ScopedDraft<'config' | 'days'>) => void, opts: ConfigMutateOpts<false, true>): boolean;
  function mutateConfig(fn: (draft: ScopedDraft<'config' | 'local' | 'days'>) => void, opts: ConfigMutateOpts<true, true>): boolean;
  function mutateConfig(fn: (draft: WorkspaceState) => void, opts: MutateConfigOptions = {}): boolean {
    return runConfigMutation(fn, opts).mutated;
  }

  function runWorkspaceMutation<R>(fn: (draft: WorkspaceState) => R, opts: MutateWorkspaceOptions = {}): MutateResult<R> {
    return commitSyncMutation(fn, {
      workspace: true,
      local: Boolean(opts.local),
      ...(opts.goalIds !== undefined ? { goalIds: opts.goalIds } : {}),
      immediate: Boolean(opts.immediate)
    });
  }

  function mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace'>) => R, opts?: WorkspaceMutateOpts): MutateResult<R>;
  function mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace' | 'local'>) => R, opts: WorkspaceMutateOpts<true>): MutateResult<R>;
  function mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace' | 'goals'>) => R, opts: WorkspaceMutateOpts<false, true>): MutateResult<R>;
  function mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace' | 'local' | 'goals'>) => R, opts: WorkspaceMutateOpts<true, true>): MutateResult<R>;
  function mutateWorkspaceWith<R>(fn: (draft: WorkspaceState) => R, opts: MutateWorkspaceOptions = {}): MutateResult<R> {
    return runWorkspaceMutation(fn, opts);
  }

  function mutateWorkspace(fn: (draft: ScopedDraft<'workspace'>) => void, opts?: WorkspaceMutateOpts): boolean;
  function mutateWorkspace(fn: (draft: ScopedDraft<'workspace' | 'local'>) => void, opts: WorkspaceMutateOpts<true>): boolean;
  function mutateWorkspace(fn: (draft: ScopedDraft<'workspace' | 'goals'>) => void, opts: WorkspaceMutateOpts<false, true>): boolean;
  function mutateWorkspace(fn: (draft: ScopedDraft<'workspace' | 'local' | 'goals'>) => void, opts: WorkspaceMutateOpts<true, true>): boolean;
  function mutateWorkspace(fn: (draft: WorkspaceState) => void, opts: MutateWorkspaceOptions = {}): boolean {
    return runWorkspaceMutation(fn, opts).mutated;
  }

  function mutateDayWith<R>(
    dayKey: IsoDateKey,
    fn: (day: DayRecord, read: ReadonlyWorkspaceState) => R,
    opts: MutateDayOptions = {}
  ): MutateResult<R> {
    if (!dayKey) return { mutated: false, value: undefined };
    return commitSyncMutation((draft) => {
      const day = (draft.days[dayKey] ||= createEmptyDay());
      return fn(day, draft);
    }, {
      dayKey,
      immediate: Boolean(opts.immediate),
      ...(opts.skipActiveViewRender ? { skipActiveViewRender: true } : {})
    });
  }

  function mutateDay(
    dayKey: IsoDateKey,
    fn: (day: DayRecord, read: ReadonlyWorkspaceState) => void,
    opts: MutateDayOptions = {}
  ): boolean {
    return mutateDayWith(dayKey, fn, opts).mutated;
  }

  function mutateGoalWith<R>(
    goalId: GoalId,
    fn: (goal: GoalRecord, read: ReadonlyWorkspaceState) => R,
    opts: MutateGoalOptions = {}
  ): MutateResult<R> {
    if (!goalId) return { mutated: false, value: undefined };
    const idx = readMutableState().goals.findIndex((g) => g.id === goalId);
    if (idx < 0) return { mutated: false, value: undefined };
    return commitSyncMutation((draft) => {
      const tgt = draft.goals.find((g) => g.id === goalId);
      if (!tgt) throw new Error(`Goal ${goalId} missing during mutation`);
      return fn(tgt, draft);
    }, {
      goalId,
      immediate: Boolean(opts.immediate)
    });
  }

  function mutateGoal(
    goalId: GoalId,
    fn: (goal: GoalRecord, read: ReadonlyWorkspaceState) => void,
    opts: MutateGoalOptions = {}
  ): boolean {
    return mutateGoalWith(goalId, fn, opts).mutated;
  }

  function runGoalsMutation<R>(fn: (draft: WorkspaceState) => R, opts: MutateGoalsOptions = {}): MutateResult<R> {
    return commitSyncMutation(fn, {
      ...(opts.goalId !== undefined ? { goalId: opts.goalId } : {}),
      ...(opts.goalIds !== undefined ? { goalIds: opts.goalIds } : {}),
      ...(opts.deletedGoalId !== undefined ? { deletedGoalId: opts.deletedGoalId } : {}),
      snapGoals: true,
      workspace: Boolean(opts.workspace),
      local: Boolean(opts.local),
      ...(opts.calendarIds !== undefined ? { calendarIds: opts.calendarIds } : {}),
      immediate: Boolean(opts.immediate)
    });
  }

  function mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals'>) => R, opts?: GoalsMutateOpts): MutateResult<R>;
  function mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'local'>) => R, opts: GoalsMutateOpts<false, true>): MutateResult<R>;
  function mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'workspace'>) => R, opts: GoalsMutateOpts<true>): MutateResult<R>;
  function mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local'>) => R, opts: GoalsMutateOpts<true, true>): MutateResult<R>;
  function mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'calendar'>) => R, opts: GoalsMutateOpts<false, false, true>): MutateResult<R>;
  function mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local' | 'calendar'>) => R, opts: GoalsMutateOpts<true, true, true>): MutateResult<R>;
  function mutateGoalsWith<R>(fn: (draft: WorkspaceState) => R, opts: MutateGoalsOptions = {}): MutateResult<R> {
    return runGoalsMutation(fn, opts);
  }

  function mutateGoals(fn: (draft: ScopedDraft<'goals'>) => void, opts?: GoalsMutateOpts): boolean;
  function mutateGoals(fn: (draft: ScopedDraft<'goals' | 'local'>) => void, opts: GoalsMutateOpts<false, true>): boolean;
  function mutateGoals(fn: (draft: ScopedDraft<'goals' | 'workspace'>) => void, opts: GoalsMutateOpts<true>): boolean;
  function mutateGoals(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local'>) => void, opts: GoalsMutateOpts<true, true>): boolean;
  function mutateGoals(fn: (draft: ScopedDraft<'goals' | 'calendar'>) => void, opts: GoalsMutateOpts<false, false, true>): boolean;
  function mutateGoals(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local' | 'calendar'>) => void, opts: GoalsMutateOpts<true, true, true>): boolean;
  function mutateGoals(fn: (draft: WorkspaceState) => void, opts: MutateGoalsOptions = {}): boolean {
    return runGoalsMutation(fn, opts).mutated;
  }

  function mutateCalendarEvent(
    evtId: EventId,
    fn: (evt: CalendarEvent | null, read: ReadonlyWorkspaceState) => CalendarEvent | null | undefined,
    opts: MutateCalendarEventOptions = {}
  ): boolean {
    if (!evtId) return false;
    if (isReadOnlyMode()) { notifyReadOnly(); return false; }
    if (isInitMode()) return false;
    const cur = readMutableState().calendar[evtId];
    const next = fn(cur ? cloneCalendarEvent(cur) : null, readMutableState());
    if (next === undefined) return false;
    if (next === null) {
      if (!cur) return false;
      return commitSyncMutation((draft) => {
        delete draft.calendar[evtId];
      }, { deletedCalendarId: evtId, immediate: Boolean(opts.immediate) }).mutated;
    }
    if (next.id !== evtId) return false;
    return commitSyncMutation((draft) => {
      draft.calendar[evtId] = next;
    }, { calendarId: evtId, immediate: Boolean(opts.immediate) }).mutated;
  }

  function mutateCalendarWith<R>(fn: (draft: ScopedDraft<'calendar'>) => R, opts: MutateCalendarOptions = {}): MutateResult<R> {
    return commitSyncMutation(fn, {
      ...(opts.calendarId !== undefined ? { calendarId: opts.calendarId } : {}),
      ...(opts.calendarIds !== undefined ? { calendarIds: opts.calendarIds } : {}),
      ...(opts.deletedCalendarId !== undefined ? { deletedCalendarId: opts.deletedCalendarId } : {}),
      ...(opts.deletedCalendarIds !== undefined ? { deletedCalendarIds: opts.deletedCalendarIds } : {}),
      snapCalendar: true,
      immediate: Boolean(opts.immediate)
    });
  }

  function mutateCalendar(fn: (draft: ScopedDraft<'calendar'>) => void, opts: MutateCalendarOptions = {}): boolean {
    return mutateCalendarWith(fn, opts).mutated;
  }

  async function replaceAll(nextState: WorkspaceState = readMutableState(), nextNotes: unknown = undefined, opts?: ReplaceAllOptions): Promise<boolean> {
    if (isReadOnlyMode()) { notifyReadOnly(); return false; }
    if (isInitMode()) return false;
    const applySwap = (diskNotesUpdatedAt = 0): void => {
      const prevSeq = Number(readMutableState()?.clock?.seq) || 0;
      const prevNotesUpdatedAt = Number(readMutableState()?.clock?.notesUpdatedAt) || 0;
      if (nextState && nextState !== readMutableState()) writeState(nextState);
      const baseNotesTs = Math.max(prevNotesUpdatedAt, Number(readMutableState().clock.notesUpdatedAt) || 0, clampInt(diskNotesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0));
      readMutableState().clock.seq = Math.max(prevSeq, Number(readMutableState().clock.seq) || 0) + 1;
      readMutableState().clock.updatedAt = Date.now();
      bumpAllRevs(false);
      daysHydrator.reset(true);
      flushCtrl.clearPendingAndTimers();
      if (nextNotes !== undefined) {
        const cleanNotes = notesApi.reset(nextNotes, true);
        let maxNoteTs = 0;
        for (const rec of typedValues(cleanNotes)) {
          if (rec && rec.body) maxNoteTs = Math.max(maxNoteTs, Number(rec.updatedAt) || 0);
        }
        readMutableState().clock.notesUpdatedAt = Math.max(baseNotesTs + 1, maxNoteTs, readMutableState().clock.updatedAt);
        if (mode === 'idb') notesInt.stageReplaceNotes(extractNotesList(cleanNotes));
      } else {
        readMutableState().clock.notesUpdatedAt = baseNotesTs;
      }
      if (mode === 'idb') flushCtrl.markReplaceAllDirty();
    };
    const sliceMeta = opts?.skipReactiveRender ? { skipReactiveRender: true } : undefined;
    if (mode !== 'idb') {
      applySwap(0);
      emitStateCommitted();
      emitSliceChange(ALL_SYNC_REVS, 'replaceAll', sliceMeta);
      emitWorkspaceReplaced({ source: 'replaceAll', committed: true, hasNotes: nextNotes !== undefined });
      return true;
    }
    const startEpoch = scopeEpoch;
    const opTransport = transport;
    let swapped = false;
    const committed = await opTransport.withStorageLock(async () => {
      if (startEpoch !== scopeEpoch || opTransport !== transport) return false;
      if (isReadOnlyMode()) { notifyReadOnly(); return false; }
      if (isInitMode()) return false;
      let diskNotesUpdatedAt = 0;
      if (hydrated) {
        try {
          const diskClock = await opTransport.runWithDbRetry((conn) => opTransport.readClockMetaIdb(conn));
          diskNotesUpdatedAt = clampInt(diskClock?.['notesUpdatedAt'], 0, Number.MAX_SAFE_INTEGER, 0);
        } catch (_err) { /* ignore — flushNowUnlocked handles DB reopen */ }
      }
      if (startEpoch !== scopeEpoch || opTransport !== transport) return false;
      applySwap(diskNotesUpdatedAt);
      swapped = true;
      return hydrated ? flushCtrl.flushNowUnlocked() : true;
    });
    if (swapped && startEpoch === scopeEpoch && opTransport === transport) {
      emitSliceChange(ALL_SYNC_REVS, 'replaceAll', sliceMeta);
      emitWorkspaceReplaced({ source: 'replaceAll', committed: Boolean(committed), hasNotes: nextNotes !== undefined });
    }
    return committed;
  }

  async function hydrateUnlocked(epoch: number, opTransport: IdbTransport): Promise<void> {
    if (epoch !== scopeEpoch) return;
    const localDev = readDevicePrefs();
    try {
      const bootCutoff = dateKeyOffset(localDateKey(), -(DAYS_BOOT_WINDOW_DAYS + 1));
      const { conn: opened, value: snap } = await opTransport.runWithDbRetry(
        async (conn) => ({ conn, value: await opTransport.readIdbCore(conn, bootCutoff) }),
        null
      );
      if (epoch !== scopeEpoch) { opTransport.closeDbSafe(opened); return; }

      if (snap.clock && typeof snap.clock['version'] === 'number' && snap.clock['version'] > SCHEMA_VERSION) {
        await remoteSync.enterReadOnlyFromCoreSnapshot(opened, snap, epoch, opTransport);
        return;
      }

      mode = 'idb';
      flushCtrl.clearPendingAndTimers();
      notesApi.reset(null, false);

      const hasStore = Boolean(snap.clock && snap.clock['version'] === SCHEMA_VERSION);
      const baseDev = extractDevicePrefs(readMutableState());
      const effectiveDev = localDev ? sanitizeDevicePrefs(localDev, baseDev) : baseDev;
      writeState(hasStore
        ? sanitizeState(assembleSnapshotRaw(snap, effectiveDev))
        : sanitizeState({ ...createDefaultState(), device: effectiveDev }));
      bumpAllRevs(true);
      hydrated = true;
      const hydratedAllNow = !hasStore || !snap.windowedDays;
      daysHydrator.reset(hydratedAllNow, (!hydratedAllNow && snap.daysCutoff) ? snap.daysCutoff : null);
      lastBroadcastSeq = hasStore ? (Number(snap.clock?.['seq']) || 0) : 0;

      let committed = true;
      if (!hasStore) {
        flushCtrl.markReplaceAllDirty();
        committed = await flushCtrl.flushNowUnlocked();
      } else {
        lastBroadcastSeq = readMutableState().clock.seq;
      }

      if (epoch !== scopeEpoch) return;
      if (committed) setStatus(idleIdbStatus(), false);
      opTransport.ensureSyncChannel();
      void requestPersistence();
      daysHydrator.scheduleDeferredHydration();
      emitSliceChange(ALL_STORE_REVS, 'hydrate');
    } catch (err) {
      opTransport.closeDbSafe();
      if (epoch !== scopeEpoch) return;
      recordDiagnostic('storage', 'hydrate-unavailable', err);
      if (localDev) readMutableState().device = sanitizeDevicePrefs(localDev, readMutableState().device);
      flushCtrl.clearPendingAndTimers();
      notesInt.markUnavailable();
      hydrated = true;
      daysHydrator.reset(true);
      mode = 'unavailable';
      setStatus('Storage: In-Memory Only (IndexedDB unavailable)', true);
      if (!unavailableNotified) {
        unavailableNotified = true;
        emitNotice('IndexedDB unavailable — session is in-memory only. Export JSON backups to save your data.');
      }
      emitSliceChange(ALL_STORE_REVS, 'hydrate');
    }
  }
  const hydrate = (): Promise<void> => {
    const epoch = scopeEpoch;
    const opTransport = transport;
    return opTransport.withStorageLock(() => hydrateUnlocked(epoch, opTransport));
  };

  async function requestPersistence(force = false): Promise<boolean> {
    const sm = typeof navigator !== 'undefined' ? navigator.storage : null;
    if (!sm || typeof sm.persist !== 'function') return false;
    if (storagePersisted) return true;
    if (persistAttempted && !force) return false;
    persistAttempted = true;
    try {
      const already = typeof sm.persisted === 'function' ? Boolean(await sm.persisted()) : false;
      const granted = already || Boolean(await sm.persist());
      storagePersisted = granted;
      if (granted && mode === 'idb' && hydrated && !flushCtrl.isCoreBusy() && !flushCtrl.hasUncommitted() && !notesInt.hasUncommitted() && !notesInt.isWriteFailed()) {
        setStatus(idleIdbStatus(), false);
      }
      return granted;
    } catch (_err) {
      return false;
    }
  }

  function dispose(): void {
    scopeEpoch += 1;
    flushCtrl.clearInFlightForDispose();
    notesInt.clearInFlightForDispose();
    daysHydrator.reset(true, null);
    transport.dispose();
  }

  async function rebindScope(
    nextScope: StorageScope,
    opts?: { onBeforeSwap?: () => void }
  ): Promise<boolean> {
    if (rebindInFlight) return false;
    rebindInFlight = true;
    try {
      if (hydrated && mode === 'idb') {
        let flushed = true;
        try {
          flushed = await flushCtrl.flushPending();
        } catch (err) {
          recordDiagnostic('storage', 'rebind-flush-failed', err);
          flushed = false;
        }
        const stillDirty = flushCtrl.hasUncommitted() || flushCtrl.isLocalBusyOrPending() || notesInt.hasUncommitted();
        if (!flushed || stillDirty) return false;
      }
      if (typeof opts?.onBeforeSwap === 'function') opts.onBeforeSwap();
      if (hydrated && mode === 'idb' && (flushCtrl.hasUncommitted() || flushCtrl.isLocalBusyOrPending() || notesInt.hasUncommitted())) {
        try { await flushCtrl.flushPending(); } catch (err) { recordDiagnostic('storage', 'rebind-post-hook-flush-failed', err); }
      }
      const curDev = extractDevicePrefs(readMutableState());
      const storedDev = readDevicePrefs();
      const preservedDevice = storedDev ? sanitizeDevicePrefs(storedDev, curDev) : curDev;
      dispose();
      flushCtrl.resetForScopeSwitch();
      unavailableNotified = false;
      storagePersisted = false;
      persistAttempted = false;
      lastReadOnlyNotifyAt = 0;
      lastBroadcastSeq = 0;
      mode = 'init';
      hydrated = false;

      activeScope = nextScope;
      transport = createIdbTransport(activeScope, engineTabId);
      attachTransportListeners(transport);
      notesInt.resetForScopeSwitch();
      writeState(createDefaultState(preservedDevice));
      bumpAllRevs(true);

      await hydrate();
      const ok = api.getMode() === 'idb';
      emitWorkspaceReplaced({ source: 'profile-switch', committed: ok, hasNotes: true });
      return ok;
    } finally {
      rebindInFlight = false;
    }
  }

  const api: StorageEngine = {
    hydrate, rebindScope, dispose,
    ensureAllDaysHydrated: daysHydrator.ensureAllDaysHydrated,
    mutateDevice, mutateDeviceWith, mutateLocal, mutateLocalWith,
    mutateConfig, mutateConfigWith, mutateWorkspace, mutateWorkspaceWith,
    mutateDay, mutateDayWith, mutateGoal, mutateGoalWith, mutateGoals, mutateGoalsWith,
    mutateCalendarEvent, mutateCalendar, mutateCalendarWith, replaceAll,
    flushPending: flushCtrl.flushPending, notes: notesApi,
    requestPersistence,
    syncFromRemote: remoteSync.syncFromRemote,
    broadcastTimerStart: (phase) => transport.broadcastTimerStart(phase),
    probeRemoteActiveTimer: (targetTabId, timeoutMs) => transport.probeRemoteActiveTimer(targetTabId, timeoutMs),
    getScope: () => activeScope,
    getStatus: () => ({ ...lastStatus }),
    getMode: () => mode,
    getTabId: () => transport.getTabId(),
    getRev: (store) => revs[store] || 0,
    isPersisted: () => storagePersisted,
    isAllDaysHydrated: daysHydrator.isAllHydrated,
    isSyncBusyOrDirty: remoteSync.isBlocked,
    getDaysWindowCutoff: daysHydrator.getCutoff,
    recordDiagnostic,
    getDiagnostics,
    clearDiagnostics,
    setStatusListener: (fn) => {
      const prev = onStatusChange;
      const next = typeof fn === 'function' ? fn : null;
      onStatusChange = next;
      return () => { if (onStatusChange === next) onStatusChange = prev; };
    },
    setNoticeListener: (fn) => {
      const prev = onNotice;
      const next = typeof fn === 'function' ? fn : null;
      onNotice = next;
      return () => { if (onNotice === next) onNotice = prev; };
    },
    setWorkspaceReplacedListener: (fn) => {
      const prev = onWorkspaceReplaced;
      const next = typeof fn === 'function' ? fn : null;
      onWorkspaceReplaced = next;
      return () => { if (onWorkspaceReplaced === next) onWorkspaceReplaced = prev; };
    },
    setDaysHydratedListener: daysHydrator.setDaysHydratedListener,
    onStateCommit: (keyOrFn, maybeFn) => registerKeyedListener(stateCommitListeners, keyOrFn, maybeFn),
    onWriteIdle: (keyOrFn, maybeFn) => registerKeyedListener(writeIdleListeners, keyOrFn, maybeFn),
    onSliceChange: (keyOrFn, maybeFn) => registerKeyedListener(sliceChangeListeners, keyOrFn, maybeFn),
    setRemoteSyncListener: (fn) => {
      const prev = remoteSyncCb;
      const next = typeof fn === 'function' ? fn : null;
      remoteSyncCb = next;
      transport.setRemoteSyncListener(remoteSyncCb);
      return () => { if (remoteSyncCb === next) { remoteSyncCb = prev; transport.setRemoteSyncListener(prev); } };
    },
    setRemoteTimerListener: (fn) => {
      const prev = remoteTimerCb;
      const next = typeof fn === 'function' ? fn : null;
      remoteTimerCb = next;
      transport.setRemoteTimerListener(remoteTimerCb);
      return () => { if (remoteTimerCb === next) { remoteTimerCb = prev; transport.setRemoteTimerListener(prev); } };
    },
    setReadOnlyListener: (fn) => {
      const prev = onReadOnlyBlocked;
      const next = typeof fn === 'function' ? fn : null;
      onReadOnlyBlocked = next;
      lastReadOnlyNotifyAt = 0;
      return () => { if (onReadOnlyBlocked === next) { onReadOnlyBlocked = prev; lastReadOnlyNotifyAt = 0; } };
    },
    setTimerActiveProvider: (fn) => {
      const prev = timerActiveProviderCb;
      const next = typeof fn === 'function' ? fn : null;
      timerActiveProviderCb = next;
      transport.setTimerActiveProvider(timerActiveProviderCb);
      return () => { if (timerActiveProviderCb === next) { timerActiveProviderCb = prev; transport.setTimerActiveProvider(prev); } };
    }
  };
  return api;
}

const bootProfileId = readProfileRegistry().activeProfileId;
export const storage: StorageEngine = createStorageEngine(bootProfileId ? createStorageScope(bootProfileId) : storageScope);
export const noteRepo: NoteRepo = storage.notes;
