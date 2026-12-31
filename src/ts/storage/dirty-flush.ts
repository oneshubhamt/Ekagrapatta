/* =========================================================================
 * 3C-2. DIRTY-SLICE BATCHING & DEBOUNCED IDB FLUSH CONTROLLER (DOM-FREE)
 * ========================================================================= */
import {
  isValidIsoDate,
  typedKeys,
  typedValues
} from '../core/utils';
import { cloneCalendarEvent, cloneGoal } from '../core/schema';

import { getMutableState } from '../core/store';

import { recordDiagnostic } from './diagnostics';
import {
  extractDay,
  extractMetaClock,
  extractMetaConfig,
  extractMetaLocal,
  extractMetaWorkspace
} from './idb';
import type {
  CalendarEvent,
  DirtyBag,
  DirtyFlushContext,
  DirtyFlushController,
  EventId,
  GoalId,
  GoalRecord,
  IdbCommitBatch,
  IsoDateKey,
  NoteRecord,
  PersistedDayRecord,
  SyncChangedSummary,
  SyncMutationSpec,
  WorkspaceState
} from '../types/index';


export function buildIdbCommitBatch(
  curState: WorkspaceState,
  inFlight: DirtyBag,
  replaceNotes: NoteRecord[] | null
): { batch: IdbCommitBatch; changedSummary: SyncChangedSummary } {
  const goalById = new Map<GoalId, GoalRecord>(curState.goals.map((g) => [g.id, g]));
  const goalIds = inFlight.replaceAll ? curState.goals.map((g) => g.id) : Array.from(inFlight.goals);
  const delGoalIds = inFlight.replaceAll ? [] : Array.from(inFlight.deletedGoals).filter((id) => !goalById.has(id));
  const dayKeys: IsoDateKey[] = inFlight.replaceAll ? typedKeys(curState.days).filter(isValidIsoDate) : Array.from(inFlight.days);
  const delDayKeys = inFlight.replaceAll ? [] : Array.from(inFlight.deletedDays).filter((k) => !curState.days[k]);
  const calIds: EventId[] = inFlight.replaceAll ? typedValues(curState.calendar).map((evt) => evt.id) : Array.from(inFlight.calendar);
  const delCalIds = inFlight.replaceAll ? [] : Array.from(inFlight.deletedCalendar).filter((id) => !curState.calendar[id]);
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
    const d = curState.days[k];
    if (d) batchDays.push(extractDay(k, d));
  }
  const batchCal: CalendarEvent[] = [];
  for (const id of calIds) {
    const evt = curState.calendar[id];
    if (evt) batchCal.push(cloneCalendarEvent(evt));
  }

  return {
    batch: {
      replaceAll: inFlight.replaceAll,
      clock: extractMetaClock(curState),
      config: writeConfig ? extractMetaConfig(curState) : null,
      workspace: writeWorkspace ? extractMetaWorkspace(curState) : null,
      local: writeLocal ? extractMetaLocal(curState) : null,
      goals: batchGoals,
      deletedGoals: delGoalIds,
      days: batchDays,
      deletedDays: delDayKeys,
      calendar: batchCal,
      deletedCalendar: delCalIds,
      notes: inFlight.replaceAll ? replaceNotes : null
    },
    changedSummary: {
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
    }
  };
}

export function createEmptyDirtyBag(): DirtyBag {
  return {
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
  };
}

export function hasDirtyBag(bag: DirtyBag): boolean {
  return bag.config || bag.workspace || bag.local || bag.replaceAll
    || bag.goals.size > 0 || bag.deletedGoals.size > 0
    || bag.days.size > 0 || bag.deletedDays.size > 0
    || bag.calendar.size > 0 || bag.deletedCalendar.size > 0;
}

export function clearDirtyBag(bag: DirtyBag): void {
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
}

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

export function createDirtyFlushController(ctx: DirtyFlushContext): DirtyFlushController {
  const readMutableState = ctx.store?.getMutableState ?? getMutableState;
  const pending = createEmptyDirtyBag();
  const inFlight = createEmptyDirtyBag();
  const MAX_AUTO_RETRIES = 3;
  let debounceId: ReturnType<typeof setTimeout> | null = null;
  let inFlightBusy = false;
  let coreRetryCount = 0;
  let localDebounceId: ReturnType<typeof setTimeout> | null = null;
  let localPending = false;
  let localInFlightBusy = false;
  let localRetryCount = 0;

  const hasUncommitted = (): boolean => hasDirtyBag(pending) || hasDirtyBag(inFlight);
  const isLocalBusyOrPending = (): boolean => Boolean(localInFlightBusy || localPending);

  function clearTimersOnly(): void {
    if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
    if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
  }

  function clearPendingAndTimers(): void {
    clearTimersOnly();
    clearDirtyBag(pending);
    localPending = false;
    coreRetryCount = 0;
    localRetryCount = 0;
  }

  function clearInFlightForDispose(): void {
    clearTimersOnly();
    clearDirtyBag(inFlight);
    inFlightBusy = false;
    localInFlightBusy = false;
    coreRetryCount = 0;
    localRetryCount = 0;
  }

  function resetForScopeSwitch(): void {
    clearPendingAndTimers();
    clearDirtyBag(inFlight);
    inFlightBusy = false;
    localInFlightBusy = false;
  }

  function scheduleBoundedCoreRetry(): void {
    if (debounceId !== null || coreRetryCount >= MAX_AUTO_RETRIES || !ctx.isHydrated() || ctx.getMode() !== 'idb' || ctx.isReadOnlyMode()) return;
    const delayMs = 1500 * (2 ** coreRetryCount);
    coreRetryCount += 1;
    debounceId = setTimeout(() => {
      debounceId = null;
      if (ctx.isHydrated() && ctx.getMode() === 'idb' && !ctx.isReadOnlyMode() && hasDirtyBag(pending)) void flushNow();
    }, delayMs);
  }

  function scheduleBoundedLocalRetry(): void {
    if (localDebounceId !== null || localRetryCount >= MAX_AUTO_RETRIES || !ctx.isHydrated() || ctx.getMode() !== 'idb' || ctx.isReadOnlyMode()) return;
    const delayMs = 1500 * (2 ** localRetryCount);
    localRetryCount += 1;
    localDebounceId = setTimeout(() => {
      localDebounceId = null;
      if (ctx.isHydrated() && ctx.getMode() === 'idb' && !ctx.isReadOnlyMode() && localPending) void flushLocalNow();
    }, delayMs);
  }

  async function flushNowUnlocked(): Promise<boolean> {
    if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
    if (!ctx.isHydrated() || ctx.getMode() !== 'idb') return false;
    if (!hasDirtyBag(pending)) return true;
    if (inFlightBusy) return false;

    const epoch = ctx.getScopeEpoch();
    const opTransport = ctx.getTransport();
    const notesInt = ctx.getNotesInt();
    inFlightBusy = true;
    let activeDb: IDBDatabase | null = null;
    try {
      activeDb = await opTransport.ensureDb();
      if (epoch !== ctx.getScopeEpoch()) return false;
    } catch (err) {
      if (epoch !== ctx.getScopeEpoch()) return false;
      recordDiagnostic('storage', 'flush-ensure-db', err);
      inFlightBusy = false;
      ctx.setStatus('Storage: IndexedDB Reopen Queued', true);
      scheduleBoundedCoreRetry();
      return false;
    }

    const prevSeq = ctx.getLastBroadcastSeq();
    const targetSeq = readMutableState().clock.seq;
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

    const { batch, changedSummary } = buildIdbCommitBatch(readMutableState(), inFlight, replaceNotes);

    ctx.setStatus('Storage: IndexedDB · Syncing…', false);
    try {
      const committedNotesTs = await opTransport.runWithDbRetry(
        (conn) => opTransport.commitIdb(conn, batch),
        activeDb
      );
      if (epoch !== ctx.getScopeEpoch()) return false;
      const committedReplaceAll = inFlight.replaceAll;
      clearDirtyBag(inFlight);
      inFlightBusy = false;
      coreRetryCount = 0;

      if (targetNoteEpoch === notesInt.getEpoch() && Number.isFinite(committedNotesTs)) {
        readMutableState().clock.notesUpdatedAt = Math.max(Number(readMutableState().clock.notesUpdatedAt) || 0, committedNotesTs);
      }
      notesInt.completeInFlightReplaceNotes(committedReplaceAll, targetNoteEpoch);
      opTransport.broadcastCommit('state', changedSummary, prevSeq, targetSeq);
      ctx.setLastBroadcastSeq(targetSeq);
      if (hasDirtyBag(pending)) return flushNowUnlocked();
      if (!notesInt.hasUncommitted() && !notesInt.isWriteFailed()) ctx.setStatus(ctx.getIdleStatus(), false);
      ctx.emitStateCommitted();
      ctx.emitWriteIdle();
      if (committedReplaceAll && notesInt.hasUncommitted()) {
        const notesApi = ctx.getNotesApi();
        void (notesApi.isIndexHydrated() ? notesApi.flush() : notesApi.ensureIndex());
      }
      return true;
    } catch (err) {
      opTransport.resetDbIfClosed(activeDb, err);
      if (epoch !== ctx.getScopeEpoch()) return false;
      recordDiagnostic('storage', 'flush-commit-failed', err);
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
      ctx.setStatus('Storage: IndexedDB Retry Queued', true);
      scheduleBoundedCoreRetry();
      return false;
    }
  }
  const flushNow = (): Promise<boolean> => ctx.getTransport().withStorageLock(() => flushNowUnlocked());

  async function flushLocalNowUnlocked(): Promise<boolean> {
    if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
    if (!ctx.isHydrated() || ctx.getMode() !== 'idb') return false;
    if (!localPending) return true;
    if (localInFlightBusy) return false;

    const epoch = ctx.getScopeEpoch();
    const opTransport = ctx.getTransport();
    localInFlightBusy = true;
    localPending = false;
    const localRec = extractMetaLocal(readMutableState());
    try {
      await opTransport.runWithDbRetry((conn) => opTransport.commitLocalIdb(conn, localRec));
      if (epoch !== ctx.getScopeEpoch()) return false;
      localInFlightBusy = false;
      localRetryCount = 0;
      const seq = ctx.getLastBroadcastSeq();
      opTransport.broadcastCommit('local', { local: true }, seq, seq);
      if (localPending) return flushLocalNowUnlocked();
      ctx.emitWriteIdle();
      return true;
    } catch (err) {
      if (epoch !== ctx.getScopeEpoch()) return false;
      recordDiagnostic('storage', 'flush-local-failed', err);
      localPending = true;
      localInFlightBusy = false;
      scheduleBoundedLocalRetry();
      return false;
    }
  }
  const flushLocalNow = (): Promise<boolean> => ctx.getTransport().withStorageLock(() => flushLocalNowUnlocked());

  function markReplaceAllDirty(): void {
    pending.replaceAll = true;
    pending.config = true;
    pending.workspace = true;
    pending.local = true;
    coreRetryCount = 0;
    localRetryCount = 0;
  }

  function markMutationDirty(
    spec: SyncMutationSpec,
    prunedDays: readonly IsoDateKey[],
    keptDays: readonly IsoDateKey[]
  ): void {
    coreRetryCount = 0;
    if (spec.config) pending.config = true;
    if (spec.workspace) pending.workspace = true;
    if (spec.local) {
      pending.local = true;
      localPending = false;
      localRetryCount = 0;
      if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
    }
    addKeysToSet(pending.goals, pending.deletedGoals, spec.goalIds, spec.goalId);
    addKeysToSet(pending.deletedGoals, pending.goals, null, spec.deletedGoalId);
    addKeysToSet(pending.deletedDays, pending.days, prunedDays, null);
    addKeysToSet(pending.days, pending.deletedDays, keptDays, null);
    addKeysToSet(pending.calendar, pending.deletedCalendar, spec.calendarIds, spec.calendarId);
    addKeysToSet(pending.deletedCalendar, pending.calendar, spec.deletedCalendarIds, spec.deletedCalendarId);
  }

  function scheduleCoreFlush(immediate: boolean): void {
    if (immediate) {
      if (ctx.isHydrated()) void flushNow();
      return;
    }
    if (debounceId !== null) clearTimeout(debounceId);
    debounceId = setTimeout(() => {
      debounceId = null;
      if (ctx.isHydrated() && hasDirtyBag(pending)) void flushNow();
    }, 180);
  }

  function markLocalDirtyAndSchedule(immediate: boolean): void {
    localPending = true;
    localRetryCount = 0;
    if (immediate) {
      if (ctx.isHydrated()) void flushLocalNow();
      return;
    }
    if (localDebounceId !== null) clearTimeout(localDebounceId);
    localDebounceId = setTimeout(() => {
      localDebounceId = null;
      if (ctx.isHydrated() && localPending) void flushLocalNow();
    }, 180);
  }

  function flushPending(): Promise<boolean> {
    clearTimersOnly();
    const notesInt = ctx.getNotesInt();
    const notesApi = ctx.getNotesApi();
    notesInt.clearDebounceTimer();
    if (ctx.isReadOnlyMode() || !ctx.isHydrated() || ctx.getMode() !== 'idb') return Promise.resolve(false);
    const startEpoch = ctx.getScopeEpoch();
    const jobs: Promise<boolean>[] = [];
    if (hasUncommitted()) jobs.push(flushNow());
    if (isLocalBusyOrPending()) jobs.push(flushLocalNow());
    if (notesInt.hasUncommitted()) jobs.push(notesApi.isIndexHydrated() ? notesApi.flush() : notesApi.ensureIndex());
    if (jobs.length === 0) return Promise.resolve(true);
    return Promise.all(jobs).then((res) => {
      const ok = res.every(Boolean);
      if (!ok && startEpoch === ctx.getScopeEpoch() && ctx.isHydrated() && ctx.getMode() === 'idb' && !ctx.isReadOnlyMode()) {
        if (hasUncommitted() && !inFlightBusy && debounceId === null) scheduleBoundedCoreRetry();
        if (localPending && !localInFlightBusy && localDebounceId === null) scheduleBoundedLocalRetry();
        if (notesInt.hasUncommitted() && !notesInt.isBusy()) notesInt.scheduleRetryFlush();
      }
      return ok;
    });
  }

  return {
    hasUncommitted,
    isCoreBusy: () => inFlightBusy,
    isLocalBusyOrPending,
    isAnyBusyOrDirty: () => Boolean(
      inFlightBusy || ctx.getNotesInt().isBusy() || localInFlightBusy
      || hasUncommitted() || ctx.getNotesInt().hasUncommitted() || localPending
    ),
    isDayDirty: (k) => pending.days.has(k) || pending.deletedDays.has(k) || inFlight.days.has(k) || inFlight.deletedDays.has(k),
    markReplaceAllDirty,
    markMutationDirty,
    scheduleCoreFlush,
    markLocalDirtyAndSchedule,
    clearPendingAndTimers,
    clearTimersOnly,
    clearInFlightForDispose,
    resetForScopeSwitch,
    flushNowUnlocked,
    flushNow,
    flushLocalNowUnlocked,
    flushLocalNow,
    flushPending
  };
}
