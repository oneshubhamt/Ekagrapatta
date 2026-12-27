/* =========================================================================
 * 3C. STORAGE ENGINE (TYPED LANES, PER-STORE REVS, WINDOWED BOOT & SYNC)
 * ========================================================================= */
import {
  DAYS_BOOT_WINDOW_DAYS,
  OLDER_DAYS_CHUNK_SIZE,
  SCHEMA_VERSION,
  STARTER_GOALS
} from './01-constants';
import { brandId, clampInt, dateKeyOffset, isValidIsoDate, localDateKey } from './02a-utils-pure';
import {
  cloneCalendarEvent,
  cloneGoal,
  cloneGoals,
  createDefaultState,
  normalizeGoalActiveInvariants,
  sanitizeCalendarEvent,
  sanitizeConfigMeta,
  sanitizeDay,
  sanitizeDevicePrefs,
  sanitizeGoal,
  sanitizeLocalMeta,
  sanitizeState,
  sanitizeWorkspaceMeta
} from './03-schema';
import {
  registerStoreHooks,
  setState,
  state
} from './03a-store';
import {
  getActiveDomain,
  isDayRecordPristine
} from './03c-selectors';
import {
  createIdbTransport,
  extractDay,
  extractDevicePrefs,
  extractMetaClock,
  extractMetaConfig,
  extractMetaLocal,
  extractMetaWorkspace,
  extractNotesList,
  readDevicePrefs,
  storageScope,
  writeDevicePrefs
} from './05a-storage-idb';
import type { IdbCommitBatch, IdbCoreSnapshot } from './05a-storage-idb';
import { createNoteRepo } from './05b-note-repo';
import type {
  CalendarEvent,
  DayRecord,
  EventId,
  GoalId,
  GoalRecord,
  IsoDateKey,
  MutateCalendarOptions,
  MutateConfigOptions,
  MutateDayOptions,
  MutateGoalsOptions,
  MutateLocalOptions,
  MutateResult,
  MutateWorkspaceOptions,
  NoteRepo,
  PersistedDayRecord,
  StorageEngine,
  StorageMode,
  StorageScope,
  StorageStatus,
  StoreRevName,
  SyncChangedSummary,
  SyncHint,
  Unsubscribe,
  WorkspaceReplacedPayload,
  WorkspaceState
} from './types/index';

interface DirtyBag {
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

interface SyncMutationSpec {
  config?: boolean;
  workspace?: boolean;
  local?: boolean;
  dayKey?: IsoDateKey | null;
  goalId?: GoalId;
  goalIds?: GoalId[];
  deletedGoalId?: GoalId;
  calendarId?: EventId;
  calendarIds?: EventId[];
  deletedCalendarId?: EventId;
  deletedCalendarIds?: EventId[];
  immediate?: boolean;
}

function createStorageEngine(scope: StorageScope = storageScope): StorageEngine {
  const transport = createIdbTransport(scope);
  let mode: StorageMode = 'init';
  let hydrated = false;
  let allDaysHydrated = true;
  let daysWindowCutoff: IsoDateKey | null = null;
  let olderDaysPromise: Promise<boolean> | null = null;
  let daysHydrateEpoch = 0;
  let olderDaysUrgent = false;
  let wakeBackgroundSlice: (() => void) | null = null;
  let onAllDaysHydrated: ((addedCount: number) => void) | null = null;
  const revs: Record<StoreRevName, number> = { days: 0, goals: 0, calendar: 0, config: 0, workspace: 0, device: 0 };
  const bumpAllRevs = (includeDevice = false): void => {
    revs.days += 1;
    revs.goals += 1;
    revs.calendar += 1;
    revs.config += 1;
    revs.workspace += 1;
    if (includeDevice) revs.device += 1;
  };

  let debounceId: ReturnType<typeof setTimeout> | null = null;
  let inFlightBusy = false;
  let unavailableNotified = false;
  let storagePersisted = false;
  let persistAttempted = false;
  let onReadOnlyBlocked: (() => void) | null = null;
  const stateCommitListeners = new Map<string | (() => void), () => void>();
  const writeIdleListeners = new Map<string | (() => void), () => void>();
  const emitSlotListeners = (map: Map<string | (() => void), () => void>): void => {
    for (const fn of map.values()) {
      try { fn(); } catch (_err) { /* isolate listener failure */ }
    }
  };
  const registerSlotListener = (
    map: Map<string | (() => void), () => void>,
    keyOrFn: string | (() => void),
    maybeFn?: (() => void) | null
  ): Unsubscribe => {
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
  };
  const emitStateCommitted = (): void => emitSlotListeners(stateCommitListeners);
  const emitWriteIdle = (): void => emitSlotListeners(writeIdleListeners);
  let onStatusChange: ((label: string, warn: boolean) => void) | null = null;
  let onNotice: ((msg: string) => void) | null = null;
  let onWorkspaceReplaced: ((payload: WorkspaceReplacedPayload) => void) | null = null;
  const emptyRecord = (): Record<string, unknown> => ({});
  const runWithConn = <T>(
    fn: (conn: IDBDatabase) => Promise<T>,
    initialDb: IDBDatabase | null = null
  ): Promise<{ conn: IDBDatabase; value: T }> =>
    transport.runWithDbRetry(async (conn) => ({ conn, value: await fn(conn) }), initialDb);

  let lastStatus: StorageStatus = { label: 'Storage: Connecting IndexedDB…', warn: false };
  let lastReadOnlyNotifyAt = 0;
  let lastBroadcastSeq = 0;

  let localDebounceId: ReturnType<typeof setTimeout> | null = null;
  let localPending = false;
  let localInFlightBusy = false;

  const createDirty = (): DirtyBag => ({
    config: false,
    workspace: false,
    local: false,
    goals: new Set(),
    deletedGoals: new Set(),
    days: new Set(),
    deletedDays: new Set(),
    calendar: new Set(),
    deletedCalendar: new Set(),
    replaceAll: false
  });
  const pending = createDirty();
  const inFlight = createDirty();

  const idleIdbStatus = (): string => storagePersisted ? 'Storage: IndexedDB (Persistent)' : 'Storage: IndexedDB';

  const hasDirtyBag = (bag: DirtyBag): boolean => bag.config || bag.workspace || bag.local || bag.replaceAll
    || bag.goals.size > 0 || bag.deletedGoals.size > 0
    || bag.days.size > 0 || bag.deletedDays.size > 0
    || bag.calendar.size > 0 || bag.deletedCalendar.size > 0;

  const clearDirtyBag = (bag: DirtyBag): void => {
    bag.config = false;
    bag.workspace = false;
    bag.local = false;
    bag.replaceAll = false;
    bag.goals.clear();
    bag.deletedGoals.clear();
    bag.days.clear();
    bag.deletedDays.clear();
    bag.calendar.clear();
    bag.deletedCalendar.clear();
  };

  const hasUncommitted = (): boolean => hasDirtyBag(pending) || hasDirtyBag(inFlight);

  function setStatus(label: string, warn: boolean): void {
    lastStatus = { label: String(label || ''), warn: Boolean(warn) };
    if (onStatusChange) {
      try { onStatusChange(lastStatus.label, lastStatus.warn); } catch (_err) { /* isolate listener failure */ }
    }
  }

  function emitNotice(msg: string): void {
    if (onNotice && msg) {
      try { onNotice(String(msg)); } catch (_err) { /* isolate listener failure */ }
    }
  }

  function emitWorkspaceReplaced(payload: WorkspaceReplacedPayload): void {
    if (!onWorkspaceReplaced) return;
    try { onWorkspaceReplaced(payload); } catch (_err) { /* isolate listener failure */ }
  }

  function isReadOnlyMode(): boolean {
    return mode === 'readonly' || api.getMode() === 'readonly';
  }

  function notifyReadOnly(): void {
    const now = Date.now();
    if (onReadOnlyBlocked && now - lastReadOnlyNotifyAt >= 1200) {
      lastReadOnlyNotifyAt = now;
      onReadOnlyBlocked();
    }
  }

  const { api: notesApi, internal: notesInt } = createNoteRepo({
    transport,
    getMode: () => mode,
    isHydrated: () => hydrated,
    isReadOnlyMode,
    notifyReadOnly,
    flushCorePendingUnlocked: () => flushNowUnlocked(),
    getIdleStatus: idleIdbStatus,
    setStatus,
    emitNotice,
    hasUncommittedCore: hasUncommitted,
    getLastBroadcastSeq: () => lastBroadcastSeq,
    broadcastCommit: (kind, changed, prevSeq, seq) => transport.broadcastCommit(kind, changed, prevSeq, seq),
    getNotesUpdatedAt: () => state.clock.notesUpdatedAt,
    setNotesUpdatedAt: (ts) => { state.clock.notesUpdatedAt = ts; },
    onNotesWriteIdle: emitWriteIdle
  });

  async function flushNowUnlocked(): Promise<boolean> {
    if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
    if (!hydrated || mode !== 'idb') return false;
    if (!hasDirtyBag(pending)) return true;
    if (inFlightBusy) return false;

    inFlightBusy = true;
    let activeDb: IDBDatabase | null = null;
    try {
      activeDb = await transport.ensureDb();
    } catch (_err) {
      inFlightBusy = false;
      setStatus('Storage: IndexedDB Reopen Queued', true);
      return false;
    }

    const prevSeq = lastBroadcastSeq;
    const targetSeq = state.clock.seq;
    const targetNoteEpoch = notesInt.getEpoch();
    const replaceNotes = notesInt.takeInFlightReplaceNotes(pending.replaceAll);
    inFlight.config = pending.config;
    inFlight.workspace = pending.workspace;
    inFlight.local = pending.local;
    inFlight.replaceAll = pending.replaceAll;
    inFlight.goals = new Set(pending.goals);
    inFlight.deletedGoals = new Set(pending.deletedGoals);
    inFlight.days = new Set(pending.days);
    inFlight.deletedDays = new Set(pending.deletedDays);
    inFlight.calendar = new Set(pending.calendar);
    inFlight.deletedCalendar = new Set(pending.deletedCalendar);
    clearDirtyBag(pending);

    const goalById = new Map<GoalId, GoalRecord>(state.goals.map((g) => [g.id, g]));
    const goalIds = inFlight.replaceAll ? state.goals.map((g) => g.id) : Array.from(inFlight.goals);
    const delGoalIds = inFlight.replaceAll ? [] : Array.from(inFlight.deletedGoals).filter((id) => !goalById.has(id));
    const dayKeys: IsoDateKey[] = inFlight.replaceAll ? Object.keys(state.days).filter(isValidIsoDate) : Array.from(inFlight.days);
    const delDayKeys = inFlight.replaceAll ? [] : Array.from(inFlight.deletedDays).filter((k) => !state.days[k]);
    const calIds: EventId[] = inFlight.replaceAll ? Object.values(state.calendar).map((evt) => evt.id) : Array.from(inFlight.calendar);
    const delCalIds = inFlight.replaceAll ? [] : Array.from(inFlight.deletedCalendar).filter((id) => !state.calendar[id]);
    const writeConfig = inFlight.replaceAll || inFlight.config;
    const writeWorkspace = inFlight.replaceAll || inFlight.workspace;
    const writeLocal = inFlight.replaceAll || inFlight.local;

    const batchGoals: GoalRecord[] = [];
    for (const id of goalIds) {
      const g = goalById.get(id);
      if (g) batchGoals.push(cloneGoal(g));
    }
    const batchDays: PersistedDayRecord[] = [];
    for (const k of dayKeys) {
      const d = state.days[k];
      if (d) batchDays.push(extractDay(k, d));
    }
    const batchCal: CalendarEvent[] = [];
    for (const id of calIds) {
      const evt = state.calendar[id];
      if (evt) batchCal.push(cloneCalendarEvent(evt));
    }

    const batch: IdbCommitBatch = {
      replaceAll: inFlight.replaceAll,
      clock: extractMetaClock(state),
      config: writeConfig ? extractMetaConfig(state) : null,
      workspace: writeWorkspace ? extractMetaWorkspace(state) : null,
      local: writeLocal ? extractMetaLocal(state) : null,
      goals: batchGoals,
      deletedGoals: delGoalIds,
      days: batchDays,
      deletedDays: delDayKeys,
      calendar: batchCal,
      deletedCalendar: delCalIds,
      notes: inFlight.replaceAll ? replaceNotes : null
    };

    const changedSummary: SyncChangedSummary = {
      replaceAll: inFlight.replaceAll,
      config: writeConfig,
      workspace: writeWorkspace,
      local: writeLocal,
      goals: goalIds,
      deletedGoals: delGoalIds,
      days: dayKeys,
      deletedDays: delDayKeys,
      calendar: calIds,
      deletedCalendar: delCalIds
    };

    setStatus('Storage: IndexedDB · Syncing…', false);
    try {
      const committedNotesTs = await transport.runWithDbRetry(
        (conn) => transport.commitIdb(conn, batch),
        activeDb
      );
      const committedReplaceAll = inFlight.replaceAll;
      clearDirtyBag(inFlight);
      inFlightBusy = false;

      if (targetNoteEpoch === notesInt.getEpoch() && Number.isFinite(committedNotesTs)) {
        state.clock.notesUpdatedAt = Math.max(Number(state.clock.notesUpdatedAt) || 0, committedNotesTs);
      }
      notesInt.completeInFlightReplaceNotes(committedReplaceAll, targetNoteEpoch);
      transport.broadcastCommit('state', changedSummary, prevSeq, targetSeq);
      lastBroadcastSeq = targetSeq;
      if (hasDirtyBag(pending)) return flushNowUnlocked();
      if (!notesInt.hasUncommitted() && !notesInt.isWriteFailed()) setStatus(idleIdbStatus(), false);
      emitStateCommitted();
      emitWriteIdle();
      return true;
    } catch (err) {
      transport.resetDbIfClosed(activeDb, err);
      const failedReplaceAll = inFlight.replaceAll;
      notesInt.failInFlightReplaceNotes(failedReplaceAll);
      pending.config = pending.config || inFlight.config || failedReplaceAll;
      pending.workspace = pending.workspace || inFlight.workspace || failedReplaceAll;
      pending.local = pending.local || inFlight.local || failedReplaceAll;
      pending.replaceAll = pending.replaceAll || failedReplaceAll;
      inFlight.goals.forEach((id) => pending.goals.add(id));
      inFlight.deletedGoals.forEach((id) => pending.deletedGoals.add(id));
      inFlight.days.forEach((k) => pending.days.add(k));
      inFlight.deletedDays.forEach((k) => pending.deletedDays.add(k));
      inFlight.calendar.forEach((id) => pending.calendar.add(id));
      inFlight.deletedCalendar.forEach((id) => pending.deletedCalendar.add(id));
      clearDirtyBag(inFlight);
      inFlightBusy = false;
      setStatus('Storage: IndexedDB Retry Queued', true);
      return false;
    }
  }
  const flushNow = (): Promise<boolean> => transport.withStorageLock(() => flushNowUnlocked());

  async function flushLocalNowUnlocked(): Promise<boolean> {
    if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
    if (!hydrated || mode !== 'idb') return false;
    if (!localPending) return true;
    if (localInFlightBusy) return false;

    localInFlightBusy = true;
    localPending = false;
    const localRec = extractMetaLocal(state);
    try {
      await transport.runWithDbRetry((conn) => transport.commitLocalIdb(conn, localRec));
      localInFlightBusy = false;
      transport.broadcastCommit('local', { local: true }, lastBroadcastSeq, lastBroadcastSeq);
      if (localPending) return flushLocalNowUnlocked();
      emitWriteIdle();
      return true;
    } catch (_err) {
      localPending = true;
      localInFlightBusy = false;
      return false;
    }
  }
  const flushLocalNow = (): Promise<boolean> => transport.withStorageLock(() => flushLocalNowUnlocked());

  function addKeysToSet<T extends string>(
    target: Set<T>,
    opposite: Set<T> | null,
    rawList: readonly T[] | null | undefined,
    singleVal: T | null | undefined
  ): void {
    if (singleVal) {
      target.add(singleVal);
      if (opposite) opposite.delete(singleVal);
    }
    if (Array.isArray(rawList)) {
      for (const item of rawList) {
        if (!item) continue;
        target.add(item);
        if (opposite) opposite.delete(item);
      }
    }
  }

  function mutateDevice(fn: () => void): boolean {
    if (isReadOnlyMode()) { notifyReadOnly(); return false; }
    if (fn) fn();
    revs.device += 1;
    writeDevicePrefs(extractDevicePrefs(state));
    transport.broadcastCommit('device', { device: true }, lastBroadcastSeq, lastBroadcastSeq);
    return true;
  }

  function mutateLocal(fn: () => void, opts: MutateLocalOptions = {}): boolean {
    if (isReadOnlyMode()) { notifyReadOnly(); return false; }
    if (fn) fn();
    if (mode !== 'idb') return true;
    localPending = true;
    if (opts.immediate) {
      if (hydrated) void flushLocalNow();
    } else {
      if (localDebounceId !== null) clearTimeout(localDebounceId);
      localDebounceId = setTimeout(() => {
        localDebounceId = null;
        if (hydrated && localPending) void flushLocalNow();
      }, 180);
    }
    return true;
  }

  function commitSyncMutation<R>(fn: () => R, spec: SyncMutationSpec = {}): MutateResult<R> {
    if (isReadOnlyMode()) { notifyReadOnly(); return { mutated: false, value: undefined }; }
    const dayKey = spec.dayKey || null;
    if (mode === 'idb' && !allDaysHydrated && daysWindowCutoff && dayKey && dayKey < daysWindowCutoff) {
      void ensureAllDaysHydrated();
      emitNotice('Loading full history for older dates — try again in a moment.');
      return { mutated: false, value: undefined };
    }

    const value = fn();

    const hasGoalOps = Boolean(spec.goalId || (Array.isArray(spec.goalIds) && spec.goalIds.length > 0) || spec.deletedGoalId);
    const hasCalOps = Boolean(
      spec.calendarId || (Array.isArray(spec.calendarIds) && spec.calendarIds.length > 0)
      || spec.deletedCalendarId || (Array.isArray(spec.deletedCalendarIds) && spec.deletedCalendarIds.length > 0)
    );
    const hasAnyTarget = Boolean(spec.config || spec.workspace || spec.local || dayKey || hasGoalOps || hasCalOps);
    if (!hasAnyTarget) return { mutated: false, value: undefined };

    state.clock.seq += 1;
    state.clock.updatedAt = Date.now();
    if (spec.config) revs.config += 1;
    if (spec.workspace) revs.workspace += 1;
    if (dayKey) revs.days += 1;
    if (hasGoalOps) revs.goals += 1;
    if (hasCalOps) revs.calendar += 1;

    const prunedDays: IsoDateKey[] = [];
    const keptDays: IsoDateKey[] = [];
    if (dayKey) {
      const rec = state.days[dayKey];
      if (!rec || isDayRecordPristine(rec)) {
        delete state.days[dayKey];
        prunedDays.push(dayKey);
      } else {
        rec.updatedAt = state.clock.updatedAt;
        keptDays.push(dayKey);
      }
    }

    if (mode === 'idb') {
      if (spec.config) pending.config = true;
      if (spec.workspace) pending.workspace = true;
      if (spec.local) {
        pending.local = true;
        localPending = false;
        if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
      }
      addKeysToSet(pending.goals, pending.deletedGoals, spec.goalIds, spec.goalId);
      addKeysToSet(pending.deletedGoals, pending.goals, null, spec.deletedGoalId);
      addKeysToSet(pending.deletedDays, pending.days, prunedDays, null);
      addKeysToSet(pending.days, pending.deletedDays, keptDays, null);
      addKeysToSet(pending.calendar, pending.deletedCalendar, spec.calendarIds, spec.calendarId);
      addKeysToSet(pending.deletedCalendar, pending.calendar, spec.deletedCalendarIds, spec.deletedCalendarId);
    }

    if (mode !== 'idb') {
      emitStateCommitted();
      return { mutated: true, value };
    }

    if (spec.immediate) {
      if (hydrated) void flushNow();
    } else {
      if (debounceId !== null) clearTimeout(debounceId);
      debounceId = setTimeout(() => {
        debounceId = null;
        if (hydrated && hasDirtyBag(pending)) void flushNow();
      }, 180);
    }
    return { mutated: true, value };
  }

  function mutateConfig(fn: () => void, opts: MutateConfigOptions = {}): boolean {
    return commitSyncMutation(fn, {
      config: true,
      local: Boolean(opts.local),
      dayKey: opts.dayKey || null,
      immediate: Boolean(opts.immediate)
    }).mutated;
  }

  function mutateWorkspace(fn: () => void, opts: MutateWorkspaceOptions = {}): boolean {
    return commitSyncMutation(fn, {
      workspace: true,
      local: Boolean(opts.local),
      goalIds: opts.goalIds,
      immediate: Boolean(opts.immediate)
    }).mutated;
  }

  function mutateDayWith<R>(dayKey: IsoDateKey, fn: () => R, opts: MutateDayOptions = {}): MutateResult<R> {
    if (!dayKey) return { mutated: false, value: undefined };
    return commitSyncMutation(fn, {
      dayKey,
      immediate: Boolean(opts.immediate)
    });
  }

  function mutateDay(dayKey: IsoDateKey, fn: () => void, opts: MutateDayOptions = {}): boolean {
    return mutateDayWith(dayKey, fn, opts).mutated;
  }

  function mutateGoalsWith<R>(fn: () => R, opts: MutateGoalsOptions = {}): MutateResult<R> {
    return commitSyncMutation(fn, {
      goalId: opts.goalId,
      goalIds: opts.goalIds,
      deletedGoalId: opts.deletedGoalId,
      workspace: Boolean(opts.workspace),
      local: Boolean(opts.local),
      calendarIds: opts.calendarIds,
      immediate: Boolean(opts.immediate)
    });
  }

  function mutateGoals(fn: () => void, opts: MutateGoalsOptions = {}): boolean {
    return mutateGoalsWith(fn, opts).mutated;
  }

  function mutateCalendar(fn: () => void, opts: MutateCalendarOptions = {}): boolean {
    return commitSyncMutation(fn, {
      calendarId: opts.calendarId,
      calendarIds: opts.calendarIds,
      deletedCalendarId: opts.deletedCalendarId,
      deletedCalendarIds: opts.deletedCalendarIds,
      immediate: Boolean(opts.immediate)
    }).mutated;
  }

  async function replaceAll(nextState: WorkspaceState = state, nextNotes: unknown = undefined): Promise<boolean> {
    if (isReadOnlyMode()) { notifyReadOnly(); return false; }
    const applySwap = (diskNotesUpdatedAt = 0): void => {
      const prevSeq = Number(state?.clock?.seq) || 0;
      const prevNotesUpdatedAt = Number(state?.clock?.notesUpdatedAt) || 0;
      if (nextState && nextState !== state) setState(nextState);
      const baseNotesTs = Math.max(prevNotesUpdatedAt, Number(state.clock.notesUpdatedAt) || 0, clampInt(diskNotesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0));
      state.clock.seq = Math.max(prevSeq, Number(state.clock.seq) || 0) + 1;
      state.clock.updatedAt = Date.now();
      bumpAllRevs(false);
      resetDeferredDaysState(true);
      clearDirtyBag(pending);
      localPending = false;
      if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
      if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
      if (nextNotes !== undefined) {
        const cleanNotes = notesApi.reset(nextNotes, true);
        let maxNoteTs = 0;
        for (const rec of Object.values(cleanNotes)) {
          if (rec && rec.body) maxNoteTs = Math.max(maxNoteTs, Number(rec.updatedAt) || 0);
        }
        state.clock.notesUpdatedAt = Math.max(baseNotesTs + 1, maxNoteTs, state.clock.updatedAt);
        if (mode === 'idb') notesInt.stageReplaceNotes(extractNotesList(cleanNotes));
      } else {
        state.clock.notesUpdatedAt = baseNotesTs;
      }
      if (mode === 'idb') {
        pending.replaceAll = true;
        pending.config = true;
        pending.workspace = true;
        pending.local = true;
      }
    };
    if (mode !== 'idb') {
      applySwap(0);
      emitStateCommitted();
      emitWorkspaceReplaced({ source: 'replaceAll', committed: true, hasNotes: nextNotes !== undefined });
      return true;
    }
    const { swapped, committed } = await transport.withStorageLock(async () => {
      if (isReadOnlyMode()) { notifyReadOnly(); return { swapped: false, committed: false }; }
      let diskNotesUpdatedAt = 0;
      if (hydrated) {
        try {
          const diskClock = await transport.runWithDbRetry((conn) => transport.readClockMetaIdb(conn));
          diskNotesUpdatedAt = clampInt(diskClock?.notesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0);
        } catch (_err) { /* ignore — flushNowUnlocked handles DB reopen */ }
      }
      applySwap(diskNotesUpdatedAt);
      return { swapped: true, committed: hydrated ? await flushNowUnlocked() : true };
    });
    if (swapped) {
      emitWorkspaceReplaced({ source: 'replaceAll', committed: Boolean(committed), hasNotes: nextNotes !== undefined });
    }
    return committed;
  }

  function flushPending(): Promise<boolean> {
    if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
    if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
    notesInt.clearDebounceTimer();
    if (isReadOnlyMode() || !hydrated || mode !== 'idb') return Promise.resolve(false);
    const jobs: Promise<boolean>[] = [];
    if (hasUncommitted()) jobs.push(flushNow());
    if (localPending || localInFlightBusy) jobs.push(flushLocalNow());
    if (notesInt.hasUncommitted()) jobs.push(notesApi.isIndexHydrated() ? notesApi.flush() : notesApi.ensureIndex());
    return jobs.length > 0 ? Promise.all(jobs).then((res) => res.every(Boolean)) : Promise.resolve(true);
  }

  function assembleSnapshotRaw(snap: IdbCoreSnapshot, devicePrefs: unknown): Record<string, unknown> {
    return {
      clock: snap.clock || null,
      config: snap.config || null,
      workspace: snap.workspace || null,
      local: snap.local || null,
      device: devicePrefs || null,
      goals: snap.goals,
      days: snap.days,
      calendar: snap.calendar || {}
    };
  }

  function enterReadOnlyFromSnapshot(opened: IDBDatabase | null, snap: IdbCoreSnapshot, loadedNotes: Record<string, unknown> = {}): void {
    transport.closeDbSafe(opened);
    const localDev = sanitizeDevicePrefs(readDevicePrefs(), extractDevicePrefs(state));
    setState(sanitizeState(assembleSnapshotRaw(snap, localDev)));
    bumpAllRevs(true);
    mode = 'readonly';
    hydrated = true;
    resetDeferredDaysState(true);
    notesApi.reset(loadedNotes, true);
    clearDirtyBag(pending);
    localPending = false;
    if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
    const dbVer = typeof snap.clock?.version === 'number' ? snap.clock.version : '?';
    setStatus(`Storage: Read-Only (DB v${dbVer} > app v${SCHEMA_VERSION})`, true);
    emitNotice('Newer database version detected — opened read-only to protect your data.');
  }

  async function enterReadOnlyFromCoreSnapshot(opened: IDBDatabase | null, snap: IdbCoreSnapshot): Promise<void> {
    if (opened && snap.windowedDays && snap.daysCutoff) {
      const olderDays = await transport.readOlderDaysIdb(opened, snap.daysCutoff).catch(emptyRecord);
      snap.days = { ...olderDays, ...snap.days };
    }
    const roNotes = opened
      ? await transport.readNotesIdb(opened).catch(emptyRecord)
      : {};
    enterReadOnlyFromSnapshot(opened, snap, roNotes);
  }

  function resetDeferredDaysState(markHydrated = true, cutoff: IsoDateKey | null = null): void {
    daysHydrateEpoch += 1;
    allDaysHydrated = Boolean(markHydrated);
    daysWindowCutoff = allDaysHydrated ? null : cutoff;
    olderDaysPromise = null;
    olderDaysUrgent = false;
    if (wakeBackgroundSlice) {
      const wake = wakeBackgroundSlice;
      wakeBackgroundSlice = null;
      wake();
    }
  }

  function yieldBackgroundSlice(): Promise<void> {
    if (olderDaysUrgent) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let settled = false;
      let idleHandle: number | null = null;
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      const useIdle = typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function';
      const done = (): void => {
        if (settled) return;
        settled = true;
        if (wakeBackgroundSlice === wake) wakeBackgroundSlice = null;
        resolve();
      };
      const wake = (): void => {
        if (settled) return;
        if (idleHandle !== null && typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(idleHandle);
          idleHandle = null;
        }
        if (timeoutHandle !== null) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
        done();
      };
      wakeBackgroundSlice = wake;
      if (useIdle) idleHandle = window.requestIdleCallback(done, { timeout: 500 });
      else timeoutHandle = setTimeout(done, 0);
    });
  }

  async function hydrateOlderDays(): Promise<boolean> {
    if (allDaysHydrated || mode !== 'idb' || !daysWindowCutoff) {
      if (mode !== 'init') { allDaysHydrated = true; daysWindowCutoff = null; }
      return true;
    }
    const cutoff = daysWindowCutoff;
    const startEpoch = daysHydrateEpoch;
    let olderRaw: Record<string, unknown> | null;
    try {
      olderRaw = await transport.withStorageLock(async () => {
        if (startEpoch !== daysHydrateEpoch || allDaysHydrated || daysWindowCutoff !== cutoff) return null;
        return transport.runWithDbRetry((conn) => transport.readOlderDaysIdb(conn, cutoff));
      });
    } catch (_err) {
      return false;
    }
    if (olderRaw === null || startEpoch !== daysHydrateEpoch || allDaysHydrated || daysWindowCutoff !== cutoff) {
      return Boolean(allDaysHydrated);
    }

    const entries = Object.entries(olderRaw);
    const sanitized: Array<[IsoDateKey, DayRecord]> = [];
    for (let i = 0; i < entries.length; i += OLDER_DAYS_CHUNK_SIZE) {
      if (startEpoch !== daysHydrateEpoch || allDaysHydrated || daysWindowCutoff !== cutoff) return Boolean(allDaysHydrated);
      const end = Math.min(entries.length, i + OLDER_DAYS_CHUNK_SIZE);
      for (let j = i; j < end; j += 1) {
        const pair = entries[j];
        if (!pair) continue;
        const [k, raw] = pair;
        if (!isValidIsoDate(k) || k >= cutoff) continue;
        sanitized.push([k, sanitizeDay(raw)]);
      }
      if (!olderDaysUrgent && end < entries.length) {
        await yieldBackgroundSlice();
      }
    }

    if (startEpoch !== daysHydrateEpoch || allDaysHydrated || daysWindowCutoff !== cutoff) return Boolean(allDaysHydrated);
    let addedCount = 0;
    for (const [k, cleanDay] of sanitized) {
      if (state.days[k] || pending.days.has(k) || pending.deletedDays.has(k) || inFlight.days.has(k) || inFlight.deletedDays.has(k)) continue;
      state.days[k] = cleanDay;
      addedCount += 1;
    }
    if (addedCount > 0) revs.days += 1;
    allDaysHydrated = true;
    daysWindowCutoff = null;
    olderDaysUrgent = false;
    if (onAllDaysHydrated) onAllDaysHydrated(addedCount);
    return true;
  }

  function ensureAllDaysHydrated(opts: { urgent?: boolean } = {}): Promise<boolean> {
    const urgent = opts?.urgent !== false;
    if (urgent) {
      olderDaysUrgent = true;
      if (wakeBackgroundSlice) {
        const wake = wakeBackgroundSlice;
        wakeBackgroundSlice = null;
        wake();
      }
    }
    if (allDaysHydrated || mode !== 'idb' || !daysWindowCutoff) {
      if (mode !== 'init') { allDaysHydrated = true; daysWindowCutoff = null; }
      return Promise.resolve(true);
    }
    if (!olderDaysPromise) {
      olderDaysUrgent = urgent;
      const runPromise = hydrateOlderDays().finally(() => {
        if (olderDaysPromise === runPromise) {
          olderDaysPromise = null;
          olderDaysUrgent = false;
        }
      });
      olderDaysPromise = runPromise;
    }
    return olderDaysPromise;
  }

  function scheduleDeferredHydration(): void {
    if (mode !== 'idb') return;
    if (!notesApi.isIndexHydrated()) {
      const kickNotes = (): void => { if (!notesApi.isIndexHydrated()) void notesApi.ensureIndex(); };
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(kickNotes, { timeout: 600 });
      } else {
        setTimeout(kickNotes, 40);
      }
    }
  }

  async function hydrateUnlocked(): Promise<void> {
    const localDev = readDevicePrefs();
    try {
      const bootCutoff = dateKeyOffset(localDateKey(), -(DAYS_BOOT_WINDOW_DAYS + 1));
      const { conn: opened, value: snap } = await runWithConn((c) => transport.readIdbCore(c, bootCutoff));

      if (snap.clock && typeof snap.clock.version === 'number' && snap.clock.version > SCHEMA_VERSION) {
        await enterReadOnlyFromCoreSnapshot(opened, snap);
        return;
      }

      mode = 'idb';
      clearDirtyBag(pending);
      localPending = false;
      if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
      notesApi.reset(null, false);

      const hasStore = Boolean(snap.clock && snap.clock.version === SCHEMA_VERSION);
      setState(hasStore
        ? sanitizeState(assembleSnapshotRaw(snap, localDev))
        : sanitizeState({ ...createDefaultState(), device: localDev || undefined }));
      bumpAllRevs(true);
      hydrated = true;
      const hydratedAllNow = !hasStore || !snap.windowedDays;
      resetDeferredDaysState(hydratedAllNow, (!hydratedAllNow && snap.daysCutoff) ? snap.daysCutoff : null);
      lastBroadcastSeq = hasStore ? (Number(snap.clock?.seq) || 0) : 0;

      let committed = true;
      if (!hasStore) {
        pending.replaceAll = true;
        pending.config = true;
        pending.workspace = true;
        pending.local = true;
        committed = await flushNowUnlocked();
      } else {
        lastBroadcastSeq = state.clock.seq;
      }

      if (committed) setStatus(idleIdbStatus(), false);
      transport.ensureSyncChannel();
      void requestPersistence();
      scheduleDeferredHydration();
    } catch (_err) {
      transport.closeDbSafe();
      if (localDev) state.device = sanitizeDevicePrefs(localDev, state.device);
      clearDirtyBag(pending);
      notesInt.markUnavailable();
      localPending = false;
      if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
      hydrated = true;
      resetDeferredDaysState(true);
      mode = 'unavailable';
      setStatus('Storage: In-Memory Only (IndexedDB unavailable)', true);
      if (!unavailableNotified) {
        unavailableNotified = true;
        emitNotice('IndexedDB unavailable — session is in-memory only. Export JSON backups to save your data.');
      }
    }
  }
  const hydrate = (): Promise<void> => transport.withStorageLock(hydrateUnlocked);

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
      if (granted && mode === 'idb' && hydrated && !inFlightBusy && !hasUncommitted() && !notesInt.hasUncommitted() && !notesInt.isWriteFailed()) {
        setStatus(idleIdbStatus(), false);
      }
      return granted;
    } catch (_err) {
      return false;
    }
  }

  function isRemoteSyncBlocked(hint: SyncHint | null = null): boolean {
    if (!hydrated || mode !== 'idb' || hint?.kind === 'device') return false;
    if (hint?.kind === 'local') return Boolean(localInFlightBusy || localPending);
    return Boolean(
      inFlightBusy || notesInt.isBusy() || localInFlightBusy
      || hasUncommitted() || notesInt.hasUncommitted() || localPending
    );
  }

  interface RemoteSyncOutcome {
    updated: boolean;
    replaced: WorkspaceReplacedPayload | null;
  }

  async function syncFromRemoteUnlocked(hint: SyncHint | null = null): Promise<RemoteSyncOutcome> {
    const unchanged: RemoteSyncOutcome = { updated: false, replaced: null };
    const changed: RemoteSyncOutcome = { updated: true, replaced: null };
    if (!hydrated || mode === 'readonly') return unchanged;
    if (hint?.kind === 'device') {
      const dev = readDevicePrefs();
      if (!dev) return unchanged;
      state.device = sanitizeDevicePrefs(dev, state.device);
      revs.device += 1;
      return changed;
    }
    if (hint?.kind === 'local') {
      if (mode !== 'idb' || isRemoteSyncBlocked(hint)) return unchanged;
      try {
        const rawLocal = await transport.runWithDbRetry((conn) => transport.readLocalMetaIdb(conn));
        if (!rawLocal) return unchanged;
        const prevJson = JSON.stringify(extractMetaLocal(state));
        const defPos = getActiveDomain(state)?.defaultPosture || 'seated';
        state.local = sanitizeLocalMeta(rawLocal, state.config.restActivities, defPos);
        return JSON.stringify(extractMetaLocal(state)) !== prevJson ? changed : unchanged;
      } catch (_err) {
        return unchanged;
      }
    }
    if (mode !== 'idb' || isRemoteSyncBlocked(hint)) return unchanged;
    try {
      let opened: IDBDatabase | null = null;
      const ch = hint?.changed;
      const isNotesHint = hint?.kind === 'notes';
      const hintSeq = typeof hint?.seq === 'number' && Number.isInteger(hint.seq) ? hint.seq : null;
      const hintPrevSeq = typeof hint?.prevSeq === 'number' && Number.isInteger(hint.prevSeq) ? hint.prevSeq : null;
      const canUseTargeted = Boolean(
        hint && ch && !ch.replaceAll && (
          isNotesHint
            ? hintSeq !== null && hintSeq === state.clock.seq
            : hintSeq !== null && hintPrevSeq !== null && hintPrevSeq <= state.clock.seq
        )
      );

      if (canUseTargeted && hint && ch) {
        const patchRes = await runWithConn((c) => transport.readIdbKeys(c, ch, notesApi.isIndexHydrated()));
        opened = patchRes.conn;
        const patch = patchRes.value;
        if (!patch.clock) return unchanged;
        if (typeof patch.clock.version === 'number' && patch.clock.version > SCHEMA_VERSION) {
          const fullRes = await runWithConn((c) => transport.readIdbCore(c), opened);
          opened = fullRes.conn;
          let roNotes: Record<string, unknown> = {};
          try {
            const notesRes = await runWithConn((c) => transport.readNotesIdb(c), opened);
            opened = notesRes.conn;
            roNotes = notesRes.value;
          } catch (_err) {
            roNotes = emptyRecord();
          }
          enterReadOnlyFromSnapshot(opened, fullRes.value, roNotes);
          return changed;
        }
        if (patch.clock.version !== SCHEMA_VERSION) return unchanged;

        const metaSeq = Number(patch.clock.seq) || 0;
        const contiguous = isNotesHint
          ? metaSeq === state.clock.seq
          : (hintSeq !== null && hintPrevSeq !== null && metaSeq === hintSeq && hintPrevSeq <= state.clock.seq);

        if (contiguous) {
          const seqNewer = metaSeq > state.clock.seq || (Number(patch.clock.updatedAt) || 0) > state.clock.updatedAt;
          const notesTsNewer = (Number(patch.clock.notesUpdatedAt) || 0) > state.clock.notesUpdatedAt;
          const notesTouched = patch.notes.length > 0;
          if (!seqNewer && !notesTsNewer && !notesTouched) return unchanged;

          state.clock.seq = metaSeq;
          state.clock.updatedAt = Math.max(state.clock.updatedAt, Number(patch.clock.updatedAt) || 0);
          state.clock.notesUpdatedAt = Math.max(state.clock.notesUpdatedAt, Number(patch.clock.notesUpdatedAt) || 0);

          if (patch.config) {
            state.config = sanitizeConfigMeta(patch.config);
            revs.config += 1;
          }

          const delGoals = new Set<string>(Array.isArray(ch.deletedGoals) ? ch.deletedGoals : []);
          const goalsTouched = delGoals.size > 0 || patch.goals.length > 0;
          if (goalsTouched) {
            const nextGoals = delGoals.size > 0
              ? state.goals.filter((g) => !delGoals.has(g.id))
              : state.goals.slice();
            const seenDomIds = new Set<string>();
            const patchedIds = new Set<string>(patch.goals.map(([id]) => id));
            for (const g of nextGoals) {
              if (!patchedIds.has(g.id)) g.domains.forEach((d) => seenDomIds.add(d.id));
            }
            for (const [id, rec] of patch.goals) {
              const idx = nextGoals.findIndex((g) => g.id === id);
              if (rec) {
                const cleanG = sanitizeGoal(rec, idx >= 0 ? idx : nextGoals.length, null, seenDomIds);
                if (cleanG) {
                  if (idx >= 0) nextGoals[idx] = cleanG;
                  else nextGoals.push(cleanG);
                }
              } else if (idx >= 0) {
                nextGoals.splice(idx, 1);
              }
            }
            const rawPatchCtx = typeof patch.workspace?.activeGoalContextId === 'string' ? patch.workspace.activeGoalContextId : '';
            const patchCtx: GoalId | '' = rawPatchCtx ? brandId<GoalId>(rawPatchCtx) : '';
            const prefCtx: GoalId | '' = patchCtx || state.workspace.activeGoalContextId;
            const norm = normalizeGoalActiveInvariants(nextGoals.length > 0 ? nextGoals : cloneGoals(STARTER_GOALS), prefCtx);
            state.goals = norm.goals;
            state.workspace.activeGoalContextId = norm.activeGoalContextId;
            revs.goals += 1;
          }

          if (patch.workspace || goalsTouched) {
            const wsRaw = patch.workspace || state.workspace;
            state.workspace = sanitizeWorkspaceMeta(wsRaw, state.goals);
            revs.workspace += 1;
          }

          if (patch.local || patch.config) {
            const locRaw = patch.local || state.local;
            const defPos = getActiveDomain(state)?.defaultPosture || 'seated';
            state.local = sanitizeLocalMeta(locRaw, state.config.restActivities, defPos);
          }

          const delDays = Array.isArray(ch.deletedDays) ? ch.deletedDays : [];
          for (const k of delDays) delete state.days[k];
          for (const [k, rec] of patch.days) {
            if (rec && isValidIsoDate(k)) state.days[k] = sanitizeDay(rec);
            else delete state.days[k];
          }
          if (delDays.length > 0 || patch.days.length > 0) revs.days += 1;
          const activeCutoff = daysWindowCutoff;
          if (!allDaysHydrated && activeCutoff && olderDaysPromise) {
            const touchedOlder = delDays.some((k) => k < activeCutoff)
              || patch.days.some(([k]) => k < activeCutoff);
            if (touchedOlder) {
              const wasUrgent = olderDaysUrgent;
              const prevCutoff = activeCutoff;
              resetDeferredDaysState(false, prevCutoff);
              void ensureAllDaysHydrated({ urgent: wasUrgent });
            }
          }

          const delCal = Array.isArray(ch.deletedCalendar) ? ch.deletedCalendar : [];
          for (const id of delCal) delete state.calendar[id];
          for (const [id, rec] of patch.calendar) {
            const cleanEvt = rec ? sanitizeCalendarEvent(rec) : null;
            if (cleanEvt) state.calendar[cleanEvt.id] = cleanEvt;
            else delete state.calendar[id];
          }
          if (delCal.length > 0 || patch.calendar.length > 0) revs.calendar += 1;

          notesInt.applyRemoteNotePatch(patch.notes);

          lastBroadcastSeq = state.clock.seq;
          return changed;
        }
      }

      const isReplaceAllHint = Boolean(hint?.changed?.replaceAll);
      const forceFullDays = Boolean(allDaysHydrated || isReplaceAllHint || olderDaysPromise);
      const snapRes = await runWithConn((c) => transport.readIdbCore(c, forceFullDays ? null : daysWindowCutoff), opened);
      opened = snapRes.conn;
      const snap = snapRes.value;
      if (!snap.clock) return unchanged;
      if (typeof snap.clock.version === 'number' && snap.clock.version > SCHEMA_VERSION) {
        await enterReadOnlyFromCoreSnapshot(opened, snap);
        return changed;
      }
      if (snap.clock.version !== SCHEMA_VERSION) return unchanged;
      const notesChanged = await notesInt.reconcileRemoteFullNotes(opened);
      const localDev = sanitizeDevicePrefs(readDevicePrefs(), extractDevicePrefs(state));
      const prevDevJson = JSON.stringify(extractDevicePrefs(state));
      const prevLocalJson = JSON.stringify(extractMetaLocal(state));
      const next = sanitizeState(assembleSnapshotRaw(snap, localDev));
      const deviceChanged = JSON.stringify(extractDevicePrefs(next)) !== prevDevJson;
      const localChanged = JSON.stringify(extractMetaLocal(next)) !== prevLocalJson;
      const seqNewer = next.clock.seq > state.clock.seq || next.clock.updatedAt > state.clock.updatedAt;
      const notesTsNewer = next.clock.notesUpdatedAt > state.clock.notesUpdatedAt;
      if (!isReplaceAllHint && !seqNewer && !notesTsNewer && !notesChanged && !deviceChanged && !localChanged) return unchanged;
      const nextAllDays = forceFullDays || !snap.windowedDays;
      const nextCutoff = nextAllDays ? null : (snap.daysCutoff || daysWindowCutoff);
      resetDeferredDaysState(nextAllDays, nextCutoff);
      setState(next);
      bumpAllRevs(true);
      lastBroadcastSeq = state.clock.seq;
      return {
        updated: true,
        replaced: {
          source: isReplaceAllHint ? 'remote-replaceAll' : 'remote-full',
          committed: true,
          hasNotes: Boolean(notesChanged || notesTsNewer)
        }
      };
    } catch (_err) {
      return unchanged;
    }
  }
  const syncFromRemote = async (hint: SyncHint | null = null): Promise<boolean> => {
    const outcome = await transport.withStorageLock(() => syncFromRemoteUnlocked(hint));
    if (outcome.updated && outcome.replaced) emitWorkspaceReplaced(outcome.replaced);
    return outcome.updated;
  };

  const api: StorageEngine = {
    hydrate, ensureAllDaysHydrated,
    mutateDevice, mutateLocal, mutateConfig, mutateWorkspace,
    mutateDay, mutateDayWith, mutateGoals, mutateGoalsWith, mutateCalendar, replaceAll,
    flushPending, notes: notesApi,
    requestPersistence, syncFromRemote,
    broadcastTimerStart: transport.broadcastTimerStart,
    probeRemoteActiveTimer: transport.probeRemoteActiveTimer,
    getScope: () => scope,
    getStatus: () => ({ ...lastStatus }),
    getMode: () => mode,
    getTabId: transport.getTabId,
    getRev: (store) => revs[store] || 0,
    isPersisted: () => storagePersisted,
    isAllDaysHydrated: () => allDaysHydrated,
    isSyncBusyOrDirty: (hint = null) => isRemoteSyncBlocked(hint),
    getDaysWindowCutoff: () => daysWindowCutoff,
    setStatusListener: (fn) => {
      const prev = onStatusChange;
      onStatusChange = typeof fn === 'function' ? fn : null;
      return () => { onStatusChange = prev; };
    },
    setNoticeListener: (fn) => {
      const prev = onNotice;
      onNotice = typeof fn === 'function' ? fn : null;
      return () => { onNotice = prev; };
    },
    setWorkspaceReplacedListener: (fn) => {
      const prev = onWorkspaceReplaced;
      onWorkspaceReplaced = typeof fn === 'function' ? fn : null;
      return () => { onWorkspaceReplaced = prev; };
    },
    setDaysHydratedListener: (fn) => { onAllDaysHydrated = fn; },
    onStateCommit: (keyOrFn, maybeFn) => registerSlotListener(stateCommitListeners, keyOrFn, maybeFn),
    onWriteIdle: (keyOrFn, maybeFn) => registerSlotListener(writeIdleListeners, keyOrFn, maybeFn),
    setRemoteSyncListener: transport.setRemoteSyncListener,
    setRemoteTimerListener: transport.setRemoteTimerListener,
    setReadOnlyListener: (fn) => { onReadOnlyBlocked = typeof fn === 'function' ? fn : null; lastReadOnlyNotifyAt = 0; },
    setTimerActiveProvider: transport.setTimerActiveProvider
  };
  return api;
}

export const storage: StorageEngine = createStorageEngine(storageScope);
export const noteRepo: NoteRepo = storage.notes;
registerStoreHooks({
  getRev: (storeName) => storage.getRev(storeName),
  listNoteKeys: () => noteRepo.listKeys(),
  hasNoteKey: (key) => noteRepo.hasKey(key)
});
