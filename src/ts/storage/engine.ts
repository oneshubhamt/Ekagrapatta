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

const ALL_SYNC_REVS: readonly StoreRevName[] = ['days', 'goals', 'calendar', 'config', 'workspace', 'local'];

interface SingleListenerSlot<F> {
  current: F | null;
}

function setSingleListener<F>(
  slot: SingleListenerSlot<F>,
  fn: F | null | undefined,
  onChange?: (next: F | null) => void
): Unsubscribe {
  const prev = slot.current;
  const next = typeof fn === 'function' ? fn : null;
  slot.current = next;
  onChange?.(next);
  return () => {
    if (slot.current === next) {
      slot.current = prev;
      onChange?.(prev);
    }
  };
}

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

interface EngineMutableState {
  readonly boundStore: StorageStoreBinding;
  readonly engineTabId: string;
  scopeEpoch: number;
  activeScope: StorageScope;
  transport: IdbTransport;
  mode: StorageMode;
  hydrated: boolean;
  rebindInFlight: boolean;
  unavailableNotified: boolean;
  storagePersisted: boolean;
  persistAttempted: boolean;
  lastStatus: StorageStatus;
  lastReadOnlyNotifyAt: number;
  lastBroadcastSeq: number;
  readonly revs: Record<StoreRevName, number>;
}

interface EngineLifecycleDeps {
  readonly st: EngineMutableState;
  readonly flushCtrl: ReturnType<typeof createDirtyFlushController>;
  readonly notesApi: NoteRepo;
  readonly notesInt: ReturnType<typeof createNoteRepo>['internal'];
  readonly daysHydrator: ReturnType<typeof createWindowedDaysHydrator>;
  readonly remoteSync: ReturnType<typeof createRemoteSyncCoordinator>;
  readonly apiMode: () => StorageMode;
  readonly setStatus: (label: string, warn: boolean) => void;
  readonly emitNotice: (msg: string) => void;
  readonly emitWorkspaceReplaced: (payload: WorkspaceReplacedPayload) => void;
  readonly emitStateCommitted: () => void;
  readonly emitSliceChange: (slices: readonly StoreRevName[], source: SliceChangeSource, meta?: SliceChangeMeta) => void;
  readonly bumpAllRevs: (includeDevice?: boolean) => void;
  readonly isReadOnlyMode: () => boolean;
  readonly isInitMode: () => boolean;
  readonly notifyReadOnly: () => void;
  readonly idleIdbStatus: () => string;
  readonly attachTransportListeners: (tr: IdbTransport) => void;
}

function applyReplaceAllSwap(
  d: EngineLifecycleDeps,
  nextState: WorkspaceState,
  nextNotes: unknown,
  diskNotesUpdatedAt = 0
): void {
  const readMutableState = d.st.boundStore.getMutableState;
  const prevSeq = Number(readMutableState()?.clock?.seq) || 0;
  const prevNotesUpdatedAt = Number(readMutableState()?.clock?.notesUpdatedAt) || 0;
  if (nextState && nextState !== readMutableState()) d.st.boundStore.setState(nextState);
  const baseNotesTs = Math.max(prevNotesUpdatedAt, Number(readMutableState().clock.notesUpdatedAt) || 0, clampInt(diskNotesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0));
  readMutableState().clock.seq = Math.max(prevSeq, Number(readMutableState().clock.seq) || 0) + 1;
  readMutableState().clock.updatedAt = Date.now();
  d.bumpAllRevs(false);
  d.daysHydrator.reset(true);
  d.flushCtrl.clearPendingAndTimers();
  if (nextNotes !== undefined) {
    const cleanNotes = d.notesApi.reset(nextNotes, true);
    let maxNoteTs = 0;
    for (const rec of typedValues(cleanNotes)) {
      if (rec && rec.body) maxNoteTs = Math.max(maxNoteTs, Number(rec.updatedAt) || 0);
    }
    readMutableState().clock.notesUpdatedAt = Math.max(baseNotesTs + 1, maxNoteTs, readMutableState().clock.updatedAt);
    if (d.st.mode === 'idb') d.notesInt.stageReplaceNotes(extractNotesList(cleanNotes));
  } else {
    readMutableState().clock.notesUpdatedAt = baseNotesTs;
  }
  if (d.st.mode === 'idb') d.flushCtrl.markReplaceAllDirty();
}

async function executeReplaceAll(
  d: EngineLifecycleDeps,
  nextState: WorkspaceState,
  nextNotes: unknown,
  opts?: ReplaceAllOptions
): Promise<boolean> {
  if (d.isReadOnlyMode()) { d.notifyReadOnly(); return false; }
  if (d.isInitMode()) return false;
  const sliceMeta = opts?.skipReactiveRender ? { skipReactiveRender: true } : undefined;
  if (d.st.mode !== 'idb') {
    applyReplaceAllSwap(d, nextState, nextNotes, 0);
    d.emitStateCommitted();
    d.emitSliceChange(ALL_SYNC_REVS, 'replaceAll', sliceMeta);
    d.emitWorkspaceReplaced({ source: 'replaceAll', committed: true, hasNotes: nextNotes !== undefined });
    return true;
  }
  const startEpoch = d.st.scopeEpoch;
  const opTransport = d.st.transport;
  let swapped = false;
  const committed = await opTransport.withStorageLock(async () => {
    if (startEpoch !== d.st.scopeEpoch || opTransport !== d.st.transport) return false;
    if (d.isReadOnlyMode()) { d.notifyReadOnly(); return false; }
    if (d.isInitMode()) return false;
    let diskNotesUpdatedAt = 0;
    if (d.st.hydrated) {
      try {
        const diskClock = await opTransport.runWithDbRetry((conn) => opTransport.readClockMetaIdb(conn));
        diskNotesUpdatedAt = clampInt(diskClock?.['notesUpdatedAt'], 0, Number.MAX_SAFE_INTEGER, 0);
      } catch (err) {
        recordDiagnostic('storage', 'replaceall-clock-read', err);
      }
    }
    if (startEpoch !== d.st.scopeEpoch || opTransport !== d.st.transport) return false;
    applyReplaceAllSwap(d, nextState, nextNotes, diskNotesUpdatedAt);
    swapped = true;
    return d.st.hydrated ? d.flushCtrl.flushNowUnlocked() : true;
  });
  if (swapped && startEpoch === d.st.scopeEpoch && opTransport === d.st.transport) {
    d.emitSliceChange(ALL_SYNC_REVS, 'replaceAll', sliceMeta);
    d.emitWorkspaceReplaced({ source: 'replaceAll', committed: Boolean(committed), hasNotes: nextNotes !== undefined });
  }
  return committed;
}

async function requestStoragePersistence(d: EngineLifecycleDeps, force = false): Promise<boolean> {
  const sm = typeof navigator !== 'undefined' ? navigator.storage : null;
  if (!sm || typeof sm.persist !== 'function') return false;
  if (d.st.storagePersisted) return true;
  if (d.st.persistAttempted && !force) return false;
  d.st.persistAttempted = true;
  try {
    const already = typeof sm.persisted === 'function' ? Boolean(await sm.persisted()) : false;
    const granted = already || Boolean(await sm.persist());
    d.st.storagePersisted = granted;
    if (granted && d.st.mode === 'idb' && d.st.hydrated && !d.flushCtrl.isCoreBusy() && !d.flushCtrl.hasUncommitted() && !d.notesInt.hasUncommitted() && !d.notesInt.isWriteFailed()) {
      d.setStatus(d.idleIdbStatus(), false);
    }
    return granted;
  } catch (err) {
    recordDiagnostic('storage', 'persist-request-failed', err);
    return false;
  }
}

async function executeHydrateUnlocked(d: EngineLifecycleDeps, epoch: number, opTransport: IdbTransport): Promise<void> {
  if (epoch !== d.st.scopeEpoch) return;
  const localDev = readDevicePrefs();
  try {
    const bootCutoff = dateKeyOffset(localDateKey(), -(DAYS_BOOT_WINDOW_DAYS + 1));
    const { conn: opened, value: snap } = await opTransport.runWithDbRetry(
      async (conn) => ({ conn, value: await opTransport.readIdbCore(conn, bootCutoff) }),
      null
    );
    if (epoch !== d.st.scopeEpoch) { opTransport.closeDbSafe(opened); return; }

    if (snap.clock && typeof snap.clock['version'] === 'number' && snap.clock['version'] > SCHEMA_VERSION) {
      await d.remoteSync.enterReadOnlyFromCoreSnapshot(opened, snap, epoch, opTransport);
      return;
    }

    d.st.mode = 'idb';
    d.flushCtrl.clearPendingAndTimers();
    d.notesApi.reset(null, false);

    const hasStore = Boolean(snap.clock && snap.clock['version'] === SCHEMA_VERSION);
    const baseDev = extractDevicePrefs(d.st.boundStore.getMutableState());
    const effectiveDev = localDev ? sanitizeDevicePrefs(localDev, baseDev) : baseDev;
    d.st.boundStore.setState(hasStore
      ? sanitizeState(assembleSnapshotRaw(snap, effectiveDev))
      : sanitizeState({ ...createDefaultState(), device: effectiveDev }));
    d.bumpAllRevs(true);
    d.st.hydrated = true;
    const hydratedAllNow = !hasStore || !snap.windowedDays;
    d.daysHydrator.reset(hydratedAllNow, (!hydratedAllNow && snap.daysCutoff) ? snap.daysCutoff : null);
    d.st.lastBroadcastSeq = hasStore ? (Number(snap.clock?.['seq']) || 0) : 0;

    let committed = true;
    if (!hasStore) {
      d.flushCtrl.markReplaceAllDirty();
      committed = await d.flushCtrl.flushNowUnlocked();
    } else {
      d.st.lastBroadcastSeq = d.st.boundStore.getMutableState().clock.seq;
    }

    if (epoch !== d.st.scopeEpoch) return;
    if (committed) d.setStatus(d.idleIdbStatus(), false);
    opTransport.ensureSyncChannel();
    void requestStoragePersistence(d);
    d.daysHydrator.scheduleDeferredHydration();
    d.emitSliceChange(ALL_STORE_REVS, 'hydrate');
  } catch (err) {
    opTransport.closeDbSafe();
    if (epoch !== d.st.scopeEpoch) return;
    recordDiagnostic('storage', 'hydrate-unavailable', err);
    if (localDev) d.st.boundStore.getMutableState().device = sanitizeDevicePrefs(localDev, d.st.boundStore.getMutableState().device);
    d.flushCtrl.clearPendingAndTimers();
    d.notesInt.markUnavailable();
    d.st.hydrated = true;
    d.daysHydrator.reset(true);
    d.st.mode = 'unavailable';
    d.setStatus('Storage: In-Memory Only (IndexedDB unavailable)', true);
    if (!d.st.unavailableNotified) {
      d.st.unavailableNotified = true;
      d.emitNotice('IndexedDB unavailable — session is in-memory only. Export JSON backups to save your data.');
    }
    d.emitSliceChange(ALL_STORE_REVS, 'hydrate');
  }
}

function disposeEngineDeps(d: EngineLifecycleDeps): void {
  d.st.scopeEpoch += 1;
  d.flushCtrl.clearInFlightForDispose();
  d.notesInt.clearInFlightForDispose();
  d.daysHydrator.reset(true, null);
  d.st.transport.dispose();
}

async function executeRebindScope(
  d: EngineLifecycleDeps,
  nextScope: StorageScope,
  hydrateFn: () => Promise<void>,
  opts?: { onBeforeSwap?: () => void }
): Promise<boolean> {
  if (d.st.rebindInFlight) return false;
  d.st.rebindInFlight = true;
  try {
    if (d.st.hydrated && d.st.mode === 'idb') {
      let flushed = true;
      try {
        flushed = await d.flushCtrl.flushPending();
      } catch (err) {
        recordDiagnostic('storage', 'rebind-flush-failed', err);
        flushed = false;
      }
      const stillDirty = d.flushCtrl.hasUncommitted() || d.flushCtrl.isLocalBusyOrPending() || d.notesInt.hasUncommitted();
      if (!flushed || stillDirty) return false;
    }
    if (typeof opts?.onBeforeSwap === 'function') opts.onBeforeSwap();
    if (d.st.hydrated && d.st.mode === 'idb' && (d.flushCtrl.hasUncommitted() || d.flushCtrl.isLocalBusyOrPending() || d.notesInt.hasUncommitted())) {
      try { await d.flushCtrl.flushPending(); } catch (err) { recordDiagnostic('storage', 'rebind-post-hook-flush-failed', err); }
    }
    const curDev = extractDevicePrefs(d.st.boundStore.getMutableState());
    const storedDev = readDevicePrefs();
    const preservedDevice = storedDev ? sanitizeDevicePrefs(storedDev, curDev) : curDev;
    disposeEngineDeps(d);
    d.flushCtrl.resetForScopeSwitch();
    d.st.unavailableNotified = false;
    d.st.storagePersisted = false;
    d.st.persistAttempted = false;
    d.st.lastReadOnlyNotifyAt = 0;
    d.st.lastBroadcastSeq = 0;
    d.st.mode = 'init';
    d.st.hydrated = false;

    d.st.activeScope = nextScope;
    d.st.transport = createIdbTransport(d.st.activeScope, d.st.engineTabId);
    d.attachTransportListeners(d.st.transport);
    d.notesInt.resetForScopeSwitch();
    d.st.boundStore.setState(createDefaultState(preservedDevice));
    d.bumpAllRevs(true);

    await hydrateFn();
    const ok = d.apiMode() === 'idb';
    d.emitWorkspaceReplaced({ source: 'profile-switch', committed: ok, hasNotes: true });
    return ok;
  } finally {
    d.st.rebindInFlight = false;
  }
}

function createStorageMutations(d: EngineLifecycleDeps): Pick<
  StorageEngine,
  | 'mutateDevice' | 'mutateDeviceWith'
  | 'mutateLocal' | 'mutateLocalWith'
  | 'mutateConfig' | 'mutateConfigWith'
  | 'mutateWorkspace' | 'mutateWorkspaceWith'
  | 'mutateDay' | 'mutateDayWith'
  | 'mutateGoal' | 'mutateGoalWith'
  | 'mutateGoals' | 'mutateGoalsWith'
  | 'mutateCalendarEvent' | 'mutateCalendar' | 'mutateCalendarWith'
> {
  function mutateDeviceWith<R>(
    fn: (draft: ScopedDraft<'device'>) => R,
    opts: MutateDeviceOptions = {}
  ): MutateResult<R> {
    if (d.isReadOnlyMode()) { d.notifyReadOnly(); return { mutated: false, value: undefined }; }
    if (d.isInitMode()) return { mutated: false, value: undefined };
    const draft = d.st.boundStore.getMutableState();
    const prevDevice = extractDevicePrefs(draft);
    let value: R;
    try {
      value = fn(draft);
    } catch (err) {
      draft.device = prevDevice;
      throw err;
    }
    d.st.revs.device += 1;
    if (!opts.fromStorageEvent) {
      writeDevicePrefs(extractDevicePrefs(draft));
      d.st.transport.broadcastCommit('device', { device: true }, d.st.lastBroadcastSeq, d.st.lastBroadcastSeq);
    }
    if (opts.affectsViews === false) d.emitSliceChange(['device'], 'mutate', { affectsViews: false });
    else d.emitSliceChange(['device'], 'mutate');
    return { mutated: true, value };
  }

  function mutateDevice(fn: (draft: ScopedDraft<'device'>) => void, opts?: MutateDeviceOptions): boolean {
    return mutateDeviceWith(fn, opts).mutated;
  }

  function mutateLocalWith<R>(fn: (draft: ScopedDraft<'local'>) => R, opts: MutateLocalOptions = {}): MutateResult<R> {
    if (d.isReadOnlyMode()) { d.notifyReadOnly(); return { mutated: false, value: undefined }; }
    if (d.isInitMode()) return { mutated: false, value: undefined };
    const draft = d.st.boundStore.getMutableState();
    const prevLocal: MetaLocal = { ...draft.local };
    let value: R;
    try {
      value = fn(draft);
    } catch (err) {
      draft.local = prevLocal;
      throw err;
    }
    d.st.revs.local += 1;
    if (d.st.mode === 'idb') d.flushCtrl.markLocalDirtyAndSchedule(Boolean(opts.immediate));
    d.emitSliceChange(['local'], 'mutate', opts);
    return { mutated: true, value };
  }

  function mutateLocal(fn: (draft: ScopedDraft<'local'>) => void, opts: MutateLocalOptions = {}): boolean {
    return mutateLocalWith(fn, opts).mutated;
  }

  function commitSyncMutation<R>(fn: (draft: WorkspaceState) => R, spec: SyncMutationSpec = {}): MutateResult<R> {
    if (d.isReadOnlyMode()) { d.notifyReadOnly(); return { mutated: false, value: undefined }; }
    if (d.isInitMode()) return { mutated: false, value: undefined };
    const dayKey = spec.dayKey || null;
    const cutoff = d.daysHydrator.getCutoff();
    if (d.st.mode === 'idb' && !d.daysHydrator.isAllHydrated() && cutoff && dayKey && dayKey < cutoff) {
      void d.daysHydrator.ensureAllDaysHydrated();
      d.emitNotice('Loading full history for older dates — try again in a moment.');
      return { mutated: false, value: undefined };
    }

    const draft = d.st.boundStore.getMutableState();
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

    d.st.boundStore.getMutableState().clock.seq += 1;
    d.st.boundStore.getMutableState().clock.updatedAt = Date.now();
    const changedSlices: StoreRevName[] = [];
    if (spec.config) { d.st.revs.config += 1; changedSlices.push('config'); }
    if (spec.workspace) { d.st.revs.workspace += 1; changedSlices.push('workspace'); }
    if (dayKey) { d.st.revs.days += 1; changedSlices.push('days'); }
    if (hasGoalOps) { d.st.revs.goals += 1; changedSlices.push('goals'); }
    if (hasCalOps) { d.st.revs.calendar += 1; changedSlices.push('calendar'); }
    if (spec.local) { d.st.revs.local += 1; changedSlices.push('local'); }

    const prunedDays: IsoDateKey[] = [];
    const keptDays: IsoDateKey[] = [];
    if (dayKey) {
      const rec = d.st.boundStore.getMutableState().days[dayKey];
      if (!rec || isDayRecordPristine(rec)) {
        delete d.st.boundStore.getMutableState().days[dayKey];
        if (hadPrevDay) prunedDays.push(dayKey);
      } else {
        rec.updatedAt = d.st.boundStore.getMutableState().clock.updatedAt;
        keptDays.push(dayKey);
      }
    }

    if (d.st.mode === 'idb') {
      d.flushCtrl.markMutationDirty(spec, prunedDays, keptDays);
      d.flushCtrl.scheduleCoreFlush(Boolean(spec.immediate));
    } else {
      d.emitStateCommitted();
    }
    if (changedSlices.length > 0) {
      if (spec.skipActiveViewRender) d.emitSliceChange(changedSlices, 'mutate', { skipActiveViewRender: true });
      else d.emitSliceChange(changedSlices, 'mutate');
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
    const idx = d.st.boundStore.getMutableState().goals.findIndex((g) => g.id === goalId);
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
    if (d.isReadOnlyMode()) { d.notifyReadOnly(); return false; }
    if (d.isInitMode()) return false;
    const cur = d.st.boundStore.getMutableState().calendar[evtId];
    const next = fn(cur ? cloneCalendarEvent(cur) : null, d.st.boundStore.getMutableState());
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

  return {
    mutateDevice, mutateDeviceWith, mutateLocal, mutateLocalWith,
    mutateConfig, mutateConfigWith, mutateWorkspace, mutateWorkspaceWith,
    mutateDay, mutateDayWith, mutateGoal, mutateGoalWith, mutateGoals, mutateGoalsWith,
    mutateCalendarEvent, mutateCalendar, mutateCalendarWith
  };
}

export function createStorageEngine(
  initialScope: StorageScope = storageScope,
  storeBinding?: StorageStoreBinding
): StorageEngine {
  const readMutableState = storeBinding?.getMutableState ?? getMutableState;
  const writeState = storeBinding?.setState ?? setState;
  const boundStore: StorageStoreBinding = { getMutableState: readMutableState, setState: writeState };
  const engineTabId = makeId('tab');
  const revs: Record<StoreRevName, number> = { days: 0, goals: 0, calendar: 0, config: 0, workspace: 0, device: 0, local: 0 };
  const st: EngineMutableState = {
    boundStore,
    engineTabId,
    scopeEpoch: 0,
    activeScope: initialScope,
    transport: createIdbTransport(initialScope, engineTabId),
    mode: 'init',
    hydrated: false,
    rebindInFlight: false,
    unavailableNotified: false,
    storagePersisted: false,
    persistAttempted: false,
    lastStatus: { label: 'Storage: Connecting IndexedDB…', warn: false },
    lastReadOnlyNotifyAt: 0,
    lastBroadcastSeq: 0,
    revs
  };

  const remoteSyncSlot: SingleListenerSlot<(hint: SyncHint) => void> = { current: null };
  const remoteTimerSlot: SingleListenerSlot<(msg: TimerStartedMessage) => void> = { current: null };
  const timerActiveSlot: SingleListenerSlot<() => boolean> = { current: null };
  const readOnlySlot: SingleListenerSlot<() => void> = { current: null };
  const statusSlot: SingleListenerSlot<(label: string, warn: boolean) => void> = { current: null };
  const noticeSlot: SingleListenerSlot<(msg: string) => void> = { current: null };
  const workspaceReplacedSlot: SingleListenerSlot<(payload: WorkspaceReplacedPayload) => void> = { current: null };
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
  const emitSliceChange = (slices: readonly StoreRevName[], source: SliceChangeSource, meta?: SliceChangeMeta): void => {
    if (slices.length === 0 || sliceChangeListeners.size === 0) return;
    for (const fn of sliceChangeListeners.values()) {
      try { fn(slices, source, meta); } catch (err) { recordDiagnostic('storage', 'slice-listener-failed', err); }
    }
  };
  const bumpAllRevs = (includeDevice = false): void => {
    revs.days += 1;
    revs.goals += 1;
    revs.calendar += 1;
    revs.config += 1;
    revs.workspace += 1;
    revs.local += 1;
    if (includeDevice) revs.device += 1;
  };
  const attachTransportListeners = (tr: IdbTransport): void => {
    if (remoteSyncSlot.current) tr.setRemoteSyncListener(remoteSyncSlot.current);
    if (remoteTimerSlot.current) tr.setRemoteTimerListener(remoteTimerSlot.current);
    if (timerActiveSlot.current) tr.setTimerActiveProvider(timerActiveSlot.current);
  };
  const idleIdbStatus = (): string => st.storagePersisted ? 'Storage: IndexedDB (Persistent)' : 'Storage: IndexedDB';
  const setStatus = (label: string, warn: boolean): void => {
    st.lastStatus = { label: String(label || ''), warn: Boolean(warn) };
    if (statusSlot.current) {
      try { statusSlot.current(st.lastStatus.label, st.lastStatus.warn); } catch (err) { recordDiagnostic('storage', 'status-listener-failed', err); }
    }
  };
  const emitNotice = (msg: string): void => {
    if (noticeSlot.current && msg) {
      try { noticeSlot.current(String(msg)); } catch (err) { recordDiagnostic('storage', 'notice-listener-failed', err); }
    }
  };
  const emitWorkspaceReplaced = (payload: WorkspaceReplacedPayload): void => {
    if (!workspaceReplacedSlot.current) return;
    try { workspaceReplacedSlot.current(payload); } catch (err) { recordDiagnostic('storage', 'workspace-replaced-listener-failed', err); }
  };
  const isReadOnlyMode = (): boolean => st.mode === 'readonly' || api.getMode() === 'readonly';
  const isInitMode = (): boolean => st.mode === 'init' || api.getMode() === 'init';
  const notifyReadOnly = (): void => {
    const now = Date.now();
    if (readOnlySlot.current && now - st.lastReadOnlyNotifyAt >= 1200) {
      st.lastReadOnlyNotifyAt = now;
      readOnlySlot.current();
    }
  };

  const flushCtrl = createDirtyFlushController({
    store: boundStore,
    getScopeEpoch: () => st.scopeEpoch,
    getTransport: () => st.transport,
    getMode: () => st.mode,
    isHydrated: () => st.hydrated,
    isReadOnlyMode,
    getIdleStatus: idleIdbStatus,
    setStatus,
    getLastBroadcastSeq: () => st.lastBroadcastSeq,
    setLastBroadcastSeq: (seq) => { st.lastBroadcastSeq = seq; },
    getNotesApi: () => notesApi,
    getNotesInt: () => notesInt,
    emitStateCommitted,
    emitWriteIdle
  });
  const { api: notesApi, internal: notesInt } = createNoteRepo({
    getTransport: () => st.transport,
    getMode: () => api.getMode(),
    isHydrated: () => st.hydrated,
    isReadOnlyMode,
    notifyReadOnly,
    flushCorePendingUnlocked: () => flushCtrl.flushNowUnlocked(),
    getIdleStatus: idleIdbStatus,
    setStatus,
    emitNotice,
    hasUncommittedCore: flushCtrl.hasUncommitted,
    getLastBroadcastSeq: () => st.lastBroadcastSeq,
    broadcastCommit: (kind, changed, prevSeq, seq) => st.transport.broadcastCommit(kind, changed, prevSeq, seq),
    getNotesUpdatedAt: () => readMutableState().clock.notesUpdatedAt,
    setNotesUpdatedAt: (ts) => { readMutableState().clock.notesUpdatedAt = ts; },
    onNotesWriteIdle: emitWriteIdle
  });
  const daysHydrator = createWindowedDaysHydrator({
    store: boundStore,
    getScopeEpoch: () => st.scopeEpoch,
    getTransport: () => st.transport,
    getMode: () => st.mode,
    isDayDirty: flushCtrl.isDayDirty,
    getNotesApi: () => notesApi,
    onOlderDaysMerged: () => {
      revs.days += 1;
      emitSliceChange(['days'], 'hydrate-older');
    }
  });
  const remoteSync = createRemoteSyncCoordinator({
    store: boundStore,
    getScopeEpoch: () => st.scopeEpoch,
    getTransport: () => st.transport,
    getMode: () => st.mode,
    setMode: (next) => { st.mode = next; },
    isHydrated: () => st.hydrated,
    setHydrated: (next) => { st.hydrated = next; },
    revs,
    bumpAllRevs,
    emitSliceChange,
    setLastBroadcastSeq: (seq) => { st.lastBroadcastSeq = seq; },
    flushCtrl,
    daysHydrator,
    getNotesApi: () => notesApi,
    getNotesInt: () => notesInt,
    setStatus,
    emitNotice,
    emitWorkspaceReplaced
  });

  const lifecycleDeps: EngineLifecycleDeps = {
    st, flushCtrl, notesApi, notesInt, daysHydrator, remoteSync,
    apiMode: () => api.getMode(),
    setStatus, emitNotice, emitWorkspaceReplaced, emitStateCommitted,
    emitSliceChange, bumpAllRevs, isReadOnlyMode, isInitMode,
    notifyReadOnly, idleIdbStatus, attachTransportListeners
  };

  const mutations = createStorageMutations(lifecycleDeps);

  const hydrate = (): Promise<void> => {
    const epoch = st.scopeEpoch;
    const opTransport = st.transport;
    return opTransport.withStorageLock(() => executeHydrateUnlocked(lifecycleDeps, epoch, opTransport));
  };
  const replaceAll = (
    nextState: WorkspaceState = readMutableState(),
    nextNotes: unknown = undefined,
    opts?: ReplaceAllOptions
  ): Promise<boolean> => executeReplaceAll(lifecycleDeps, nextState, nextNotes, opts);
  const rebindScope = (
    nextScope: StorageScope,
    opts?: { onBeforeSwap?: () => void }
  ): Promise<boolean> => executeRebindScope(lifecycleDeps, nextScope, hydrate, opts);

  const api: StorageEngine = {
    hydrate, rebindScope,
    dispose: () => disposeEngineDeps(lifecycleDeps),
    ensureAllDaysHydrated: daysHydrator.ensureAllDaysHydrated,
    ...mutations,
    replaceAll,
    flushPending: flushCtrl.flushPending, notes: notesApi,
    requestPersistence: (force = false) => requestStoragePersistence(lifecycleDeps, force),
    syncFromRemote: remoteSync.syncFromRemote,
    broadcastTimerStart: (phase) => st.transport.broadcastTimerStart(phase),
    probeRemoteActiveTimer: (targetTabId, timeoutMs) => st.transport.probeRemoteActiveTimer(targetTabId, timeoutMs),
    getScope: () => st.activeScope,
    getStatus: () => ({ ...st.lastStatus }),
    getMode: () => st.mode,
    getTabId: () => st.transport.getTabId(),
    getRev: (store) => revs[store] || 0,
    isPersisted: () => st.storagePersisted,
    isAllDaysHydrated: daysHydrator.isAllHydrated,
    isSyncBusyOrDirty: remoteSync.isBlocked,
    getDaysWindowCutoff: daysHydrator.getCutoff,
    recordDiagnostic,
    getDiagnostics,
    clearDiagnostics,
    setStatusListener: (fn) => setSingleListener(statusSlot, fn),
    setNoticeListener: (fn) => setSingleListener(noticeSlot, fn),
    setWorkspaceReplacedListener: (fn) => setSingleListener(workspaceReplacedSlot, fn),
    setDaysHydratedListener: daysHydrator.setDaysHydratedListener,
    onStateCommit: (keyOrFn, maybeFn) => registerKeyedListener(stateCommitListeners, keyOrFn, maybeFn),
    onWriteIdle: (keyOrFn, maybeFn) => registerKeyedListener(writeIdleListeners, keyOrFn, maybeFn),
    onSliceChange: (keyOrFn, maybeFn) => registerKeyedListener(sliceChangeListeners, keyOrFn, maybeFn),
    setRemoteSyncListener: (fn) => setSingleListener(remoteSyncSlot, fn, (next) => st.transport.setRemoteSyncListener(next)),
    setRemoteTimerListener: (fn) => setSingleListener(remoteTimerSlot, fn, (next) => st.transport.setRemoteTimerListener(next)),
    setReadOnlyListener: (fn) => setSingleListener(readOnlySlot, fn, () => { st.lastReadOnlyNotifyAt = 0; }),
    setTimerActiveProvider: (fn) => setSingleListener(timerActiveSlot, fn, (next) => st.transport.setTimerActiveProvider(next))
  };
  return api;
}

const bootProfileId = readProfileRegistry().activeProfileId;
export const storage: StorageEngine = createStorageEngine(bootProfileId ? createStorageScope(bootProfileId) : storageScope);
export const noteRepo: NoteRepo = storage.notes;
