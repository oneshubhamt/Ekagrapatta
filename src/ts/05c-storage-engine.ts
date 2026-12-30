/* =========================================================================
 * 3C. STORAGE ENGINE (TYPED LANES, PER-STORE REVS, WINDOWED BOOT & SYNC)
 * ========================================================================= */
import {
  DAYS_BOOT_WINDOW_DAYS,
  OLDER_DAYS_CHUNK_SIZE,
  SCHEMA_VERSION,
  STARTER_GOALS
} from './01-constants';
import { clampInt, dateKeyOffset, isValidIsoDate, localDateKey, parseEntityId, typedKeys, typedValues,
  makeId
} from './02a-utils-pure';
import {
  cloneCalendarEvent,
  cloneFrictionRules,
  cloneGoal,
  cloneGoals,
  cloneRestActivities,
  cloneRhythmProfile,
  cloneRhythmSeasons,
  createDefaultState,
  createEmptyDay,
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
  getMutableState,
  setState
} from './03a-store';
import {
  getActiveDomain,
  isDayRecordPristine
} from './03c-selectors';
import {
  createIdbTransport,
  createStorageScope,
  extractDay,
  extractDevicePrefs,
  extractMetaClock,
  extractMetaConfig,
  extractMetaLocal,
  extractMetaWorkspace,
  extractNotesList,
  readDevicePrefs,
  readProfileRegistry,
  storageScope,
  writeDevicePrefs
} from './05a-storage-idb';
import { createNoteRepo } from './05b-note-repo';
import type {
  Block,
  CalendarEvent,
  CalendarMap,
  DayRecord,
  EventId,
  GoalId,
  GoalRecord,
  IdbCommitBatch,
  IdbCoreSnapshot,
  IdbKeyPatch,
  IdbTransport,
  IsoDateKey,
  MetaConfig,
  MetaLocal,
  MetaWorkspace,
  MutateCalendarEventOptions,
  MutateCalendarOptions,
  MutateConfigBaseOptions,
  MutateConfigDayOptions,
  MutateConfigLocalDayOptions,
  MutateConfigLocalOptions,
  MutateConfigOptions,
  MutateDayOptions,
  MutateGoalOptions,
  MutateGoalsBaseOptions,
  MutateGoalsCalendarOptions,
  MutateGoalsFullOptions,
  MutateGoalsLocalOptions,
  MutateGoalsOptions,
  MutateGoalsWorkspaceLocalOptions,
  MutateGoalsWorkspaceOptions,
  MutateLocalOptions,
  MutateResult,
  MutateWorkspaceBaseOptions,
  MutateWorkspaceGoalsOptions,
  MutateWorkspaceLocalGoalsOptions,
  MutateWorkspaceLocalOptions,
  MutateWorkspaceOptions,
  NoteKey,
  NoteRecord,
  NoteRepo,
  PersistedDayRecord,
  ReadonlyWorkspaceState,
  ScopedDraft,
  StorageEngine,
  StorageMode,
  StorageScope,
  StorageStatus,
  StoreRevName,
  SyncChangedSummary,
  SyncHint,
  TimerStartedMessage,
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
  snapGoals?: boolean;
  calendarId?: EventId;
  calendarIds?: EventId[];
  deletedCalendarId?: EventId;
  deletedCalendarIds?: EventId[];
  snapCalendar?: boolean;
  immediate?: boolean;
}

function cloneBlockSnapshot(b: Block): Block {
  if (b.kind === 'rest') return { ...b };
  return { ...b, ref: b.ref ? { ...b.ref } : null };
}

function cloneDaySnapshot(d: DayRecord): DayRecord {
  return {
    dayMode: d.dayMode,
    floorLocked: d.floorLocked ? { ...d.floorLocked } : null,
    floorPinned: d.floorPinned,
    napFree: d.napFree,
    headline: d.headline,
    friction: { ...d.friction },
    blocks: d.blocks.map(cloneBlockSnapshot),
    updatedAt: d.updatedAt
  };
}

function cloneConfigSnapshot(c: MetaConfig): MetaConfig {
  return {
    dayWindow: { ...c.dayWindow },
    dayCutoffMin: c.dayCutoffMin,
    focusMin: c.focusMin,
    restMin: c.restMin,
    autoRest: c.autoRest,
    timerEndBehavior: c.timerEndBehavior,
    floorUnit: c.floorUnit,
    defaultRhythm: cloneRhythmProfile(c.defaultRhythm, true),
    seasons: cloneRhythmSeasons(c.seasons),
    restActivities: c.restActivities ? cloneRestActivities(c.restActivities) : null,
    restRatingPrompt: c.restRatingPrompt,
    voice: c.voice,
    frictionRules: c.frictionRules ? cloneFrictionRules(c.frictionRules) : null
  };
}

function createSliceRollback(draft: WorkspaceState, spec: SyncMutationSpec, dayKey: IsoDateKey | null): () => void {
  const prevConfig: MetaConfig | null = spec.config ? cloneConfigSnapshot(draft.config) : null;
  const prevWorkspace: MetaWorkspace | null = spec.workspace ? { ...draft.workspace } : null;
  const prevLocal: MetaLocal | null = spec.local ? { ...draft.local } : null;
  const hasPrevDay = Boolean(dayKey && Object.prototype.hasOwnProperty.call(draft.days, dayKey));
  const curDay = dayKey ? draft.days[dayKey] : undefined;
  const prevDay: DayRecord | undefined = curDay ? cloneDaySnapshot(curDay) : undefined;
  const singleGoalId = (!spec.snapGoals && spec.goalId && spec.goalIds === undefined && !spec.deletedGoalId) ? spec.goalId : null;
  const singleGoalIdx = singleGoalId ? draft.goals.findIndex((g) => g.id === singleGoalId) : -1;
  const singleGoalCur = singleGoalIdx >= 0 ? draft.goals[singleGoalIdx] : undefined;
  const prevSingleGoal: { idx: number; rec: GoalRecord } | null = singleGoalCur ? { idx: singleGoalIdx, rec: cloneGoal(singleGoalCur) } : null;
  const snapGoals = Boolean(!prevSingleGoal && (spec.snapGoals || spec.goalId || spec.goalIds !== undefined || spec.deletedGoalId));
  const prevGoals: GoalRecord[] | null = snapGoals ? cloneGoals(draft.goals) : null;
  const calKeys = new Set<EventId>();
  if (spec.calendarId) calKeys.add(spec.calendarId);
  if (spec.deletedCalendarId) calKeys.add(spec.deletedCalendarId);
  if (Array.isArray(spec.calendarIds)) for (const id of spec.calendarIds) calKeys.add(id);
  if (Array.isArray(spec.deletedCalendarIds)) for (const id of spec.deletedCalendarIds) calKeys.add(id);
  let prevCalEntries: Map<EventId, CalendarEvent | undefined> | null = null;
  let prevCalFull: CalendarMap | null = null;
  if (calKeys.size > 0) {
    prevCalEntries = new Map<EventId, CalendarEvent | undefined>();
    for (const id of calKeys) {
      const cur = draft.calendar[id];
      prevCalEntries.set(id, cur ? cloneCalendarEvent(cur) : undefined);
    }
  } else if (spec.snapCalendar || spec.calendarIds !== undefined || spec.deletedCalendarIds !== undefined) {
    const fullCopy: CalendarMap = {};
    for (const id of typedKeys(draft.calendar)) {
      const cur = draft.calendar[id];
      if (cur) fullCopy[id] = cloneCalendarEvent(cur);
    }
    prevCalFull = fullCopy;
  }

  return (): void => {
    if (prevConfig) draft.config = prevConfig;
    if (prevWorkspace) draft.workspace = prevWorkspace;
    if (prevLocal) draft.local = prevLocal;
    if (dayKey) {
      if (hasPrevDay && prevDay) draft.days[dayKey] = prevDay;
      else delete draft.days[dayKey];
    }
    if (prevSingleGoal) draft.goals[prevSingleGoal.idx] = prevSingleGoal.rec;
    else if (prevGoals) draft.goals = prevGoals;
    if (prevCalFull) {
      draft.calendar = prevCalFull;
    } else if (prevCalEntries) {
      for (const [id, evt] of prevCalEntries) {
        if (evt) draft.calendar[id] = evt;
        else delete draft.calendar[id];
      }
    }
  };
}

function buildIdbCommitBatch(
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

async function hydrateOlderDaysLoop(
  olderRaw: Record<string, unknown>,
  cutoff: IsoDateKey,
  isStale: () => boolean,
  isUrgent: () => boolean,
  yieldSlice: () => Promise<void>
): Promise<Array<[IsoDateKey, DayRecord]> | null> {
  const entries = Object.entries(olderRaw);
  const sanitized: Array<[IsoDateKey, DayRecord]> = [];
  for (let i = 0; i < entries.length; i += OLDER_DAYS_CHUNK_SIZE) {
    if (isStale()) return null;
    const end = Math.min(entries.length, i + OLDER_DAYS_CHUNK_SIZE);
    for (let j = i; j < end; j += 1) {
      const pair = entries[j];
      if (!pair) continue;
      const [k, raw] = pair;
      if (!isValidIsoDate(k) || k >= cutoff) continue;
      sanitized.push([k, sanitizeDay(raw)]);
    }
    if (!isUrgent() && end < entries.length) {
      await yieldSlice();
    }
  }
  return isStale() ? null : sanitized;
}

function applyRemoteTargetedPatch(
  curState: WorkspaceState,
  patch: IdbKeyPatch,
  ch: SyncChangedSummary,
  metaSeq: number,
  revs: Record<StoreRevName, number>,
  applyNotePatch: (notes: Array<[NoteKey, unknown]>) => void
): { delDays: IsoDateKey[] } {
  curState.clock.seq = metaSeq;
  curState.clock.updatedAt = Math.max(curState.clock.updatedAt, Number(patch.clock?.['updatedAt']) || 0);
  curState.clock.notesUpdatedAt = Math.max(curState.clock.notesUpdatedAt, Number(patch.clock?.['notesUpdatedAt']) || 0);

  if (patch.config) {
    curState.config = sanitizeConfigMeta(patch.config);
    revs.config += 1;
  }

  const delGoals = new Set<string>(Array.isArray(ch.deletedGoals) ? ch.deletedGoals : []);
  const goalsTouched = delGoals.size > 0 || patch.goals.length > 0;
  if (goalsTouched) {
    const nextGoals = delGoals.size > 0
      ? curState.goals.filter((g) => !delGoals.has(g.id))
      : curState.goals.slice();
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
    const patchCtx: GoalId | null = parseEntityId<GoalId>(patch.workspace?.['activeGoalContextId']);
    const prefCtx: GoalId | null = patchCtx ?? curState.workspace.activeGoalContextId;
    const norm = normalizeGoalActiveInvariants(nextGoals.length > 0 ? nextGoals : cloneGoals(STARTER_GOALS), prefCtx);
    curState.goals = norm.goals;
    curState.workspace.activeGoalContextId = norm.activeGoalContextId;
    revs.goals += 1;
  }

  if (patch.workspace || goalsTouched) {
    const wsRaw = patch.workspace || curState.workspace;
    curState.workspace = sanitizeWorkspaceMeta(wsRaw, curState.goals);
    revs.workspace += 1;
  }

  if (patch.local || patch.config) {
    const locRaw = patch.local || curState.local;
    const defPos = getActiveDomain(curState)?.defaultPosture || 'seated';
    curState.local = sanitizeLocalMeta(locRaw, curState.config.restActivities, defPos);
  }

  const delDays = Array.isArray(ch.deletedDays) ? ch.deletedDays : [];
  for (const k of delDays) delete curState.days[k];
  for (const [k, rec] of patch.days) {
    if (rec && isValidIsoDate(k)) curState.days[k] = sanitizeDay(rec);
    else delete curState.days[k];
  }
  if (delDays.length > 0 || patch.days.length > 0) revs.days += 1;

  const delCal = Array.isArray(ch.deletedCalendar) ? ch.deletedCalendar : [];
  for (const id of delCal) delete curState.calendar[id];
  for (const [id, rec] of patch.calendar) {
    const cleanEvt = rec ? sanitizeCalendarEvent(rec) : null;
    if (cleanEvt) curState.calendar[cleanEvt.id] = cleanEvt;
    else delete curState.calendar[id];
  }
  if (delCal.length > 0 || patch.calendar.length > 0) revs.calendar += 1;

  applyNotePatch(patch.notes);
  return { delDays };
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

function applyRemoteFullReload(
  curState: WorkspaceState,
  snap: IdbCoreSnapshot,
  isReplaceAllHint: boolean,
  notesChanged: boolean
): { next: WorkspaceState; notesTsNewer: boolean } | null {
  const localDev = sanitizeDevicePrefs(readDevicePrefs(), extractDevicePrefs(curState));
  const prevDevJson = JSON.stringify(extractDevicePrefs(curState));
  const prevLocalJson = JSON.stringify(extractMetaLocal(curState));
  const next = sanitizeState(assembleSnapshotRaw(snap, localDev));
  const deviceChanged = JSON.stringify(extractDevicePrefs(next)) !== prevDevJson;
  const localChanged = JSON.stringify(extractMetaLocal(next)) !== prevLocalJson;
  const seqNewer = next.clock.seq > curState.clock.seq || next.clock.updatedAt > curState.clock.updatedAt;
  const notesTsNewer = next.clock.notesUpdatedAt > curState.clock.notesUpdatedAt;
  if (!isReplaceAllHint && !seqNewer && !notesTsNewer && !notesChanged && !deviceChanged && !localChanged) return null;
  return { next, notesTsNewer };
}

function createStorageEngine(initialScope: StorageScope = storageScope): StorageEngine {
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
  const getCurrentMode = (): StorageMode => mode;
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
    initialDb: IDBDatabase | null = null,
    tr: IdbTransport = transport
  ): Promise<{ conn: IDBDatabase; value: T }> =>
    tr.runWithDbRetry(async (conn) => ({ conn, value: await fn(conn) }), initialDb);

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
    getTransport: () => transport,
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
    getNotesUpdatedAt: () => getMutableState().clock.notesUpdatedAt,
    setNotesUpdatedAt: (ts) => { getMutableState().clock.notesUpdatedAt = ts; },
    onNotesWriteIdle: emitWriteIdle
  });

  async function flushNowUnlocked(): Promise<boolean> {
    if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
    if (!hydrated || mode !== 'idb') return false;
    if (!hasDirtyBag(pending)) return true;
    if (inFlightBusy) return false;

    const epoch = scopeEpoch;
    const opTransport = transport;
    inFlightBusy = true;
    let activeDb: IDBDatabase | null = null;
    try {
      activeDb = await opTransport.ensureDb();
      if (epoch !== scopeEpoch) return false;
    } catch (_err) {
      if (epoch !== scopeEpoch) return false;
      inFlightBusy = false;
      setStatus('Storage: IndexedDB Reopen Queued', true);
      return false;
    }

    const prevSeq = lastBroadcastSeq;
    const targetSeq = getMutableState().clock.seq;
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

    const { batch, changedSummary } = buildIdbCommitBatch(getMutableState(), inFlight, replaceNotes);

    setStatus('Storage: IndexedDB · Syncing…', false);
    try {
      const committedNotesTs = await opTransport.runWithDbRetry(
        (conn) => opTransport.commitIdb(conn, batch),
        activeDb
      );
      if (epoch !== scopeEpoch) return false;
      const committedReplaceAll = inFlight.replaceAll;
      clearDirtyBag(inFlight);
      inFlightBusy = false;

      if (targetNoteEpoch === notesInt.getEpoch() && Number.isFinite(committedNotesTs)) {
        getMutableState().clock.notesUpdatedAt = Math.max(Number(getMutableState().clock.notesUpdatedAt) || 0, committedNotesTs);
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
      opTransport.resetDbIfClosed(activeDb, err);
      if (epoch !== scopeEpoch) return false;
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

    const epoch = scopeEpoch;
    const opTransport = transport;
    localInFlightBusy = true;
    localPending = false;
    const localRec = extractMetaLocal(getMutableState());
    try {
      await opTransport.runWithDbRetry((conn) => opTransport.commitLocalIdb(conn, localRec));
      if (epoch !== scopeEpoch) return false;
      localInFlightBusy = false;
      opTransport.broadcastCommit('local', { local: true }, lastBroadcastSeq, lastBroadcastSeq);
      if (localPending) return flushLocalNowUnlocked();
      emitWriteIdle();
      return true;
    } catch (_err) {
      if (epoch !== scopeEpoch) return false;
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

  function mutateDeviceWith<R>(fn: (draft: ScopedDraft<'device'>) => R): MutateResult<R> {
    if (isReadOnlyMode()) { notifyReadOnly(); return { mutated: false, value: undefined }; }
    const draft = getMutableState();
    const prevDevice = extractDevicePrefs(draft);
    let value: R;
    try {
      value = fn(draft);
    } catch (err) {
      draft.device = prevDevice;
      throw err;
    }
    revs.device += 1;
    writeDevicePrefs(extractDevicePrefs(draft));
    transport.broadcastCommit('device', { device: true }, lastBroadcastSeq, lastBroadcastSeq);
    return { mutated: true, value };
  }

  function mutateDevice(fn: (draft: ScopedDraft<'device'>) => void): boolean {
    return mutateDeviceWith(fn).mutated;
  }

  function mutateLocalWith<R>(fn: (draft: ScopedDraft<'local'>) => R, opts: MutateLocalOptions = {}): MutateResult<R> {
    if (isReadOnlyMode()) { notifyReadOnly(); return { mutated: false, value: undefined }; }
    const draft = getMutableState();
    const prevLocal: MetaLocal = { ...draft.local };
    let value: R;
    try {
      value = fn(draft);
    } catch (err) {
      draft.local = prevLocal;
      throw err;
    }
    if (mode !== 'idb') return { mutated: true, value };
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
    return { mutated: true, value };
  }

  function mutateLocal(fn: (draft: ScopedDraft<'local'>) => void, opts: MutateLocalOptions = {}): boolean {
    return mutateLocalWith(fn, opts).mutated;
  }

  function commitSyncMutation<R>(fn: (draft: WorkspaceState) => R, spec: SyncMutationSpec = {}): MutateResult<R> {
    if (isReadOnlyMode()) { notifyReadOnly(); return { mutated: false, value: undefined }; }
    const dayKey = spec.dayKey || null;
    if (mode === 'idb' && !allDaysHydrated && daysWindowCutoff && dayKey && dayKey < daysWindowCutoff) {
      void ensureAllDaysHydrated();
      emitNotice('Loading full history for older dates — try again in a moment.');
      return { mutated: false, value: undefined };
    }

    const draft = getMutableState();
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

    getMutableState().clock.seq += 1;
    getMutableState().clock.updatedAt = Date.now();
    if (spec.config) revs.config += 1;
    if (spec.workspace) revs.workspace += 1;
    if (dayKey) revs.days += 1;
    if (hasGoalOps) revs.goals += 1;
    if (hasCalOps) revs.calendar += 1;

    const prunedDays: IsoDateKey[] = [];
    const keptDays: IsoDateKey[] = [];
    if (dayKey) {
      const rec = getMutableState().days[dayKey];
      if (!rec || isDayRecordPristine(rec)) {
        delete getMutableState().days[dayKey];
        if (hadPrevDay) prunedDays.push(dayKey);
      } else {
        rec.updatedAt = getMutableState().clock.updatedAt;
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

  function runConfigMutation<R>(fn: (draft: WorkspaceState) => R, opts: MutateConfigOptions = {}): MutateResult<R> {
    return commitSyncMutation(fn, {
      config: true,
      local: Boolean(opts.local),
      dayKey: opts.dayKey || null,
      immediate: Boolean(opts.immediate)
    });
  }

  function mutateConfigWith<R>(fn: (draft: ScopedDraft<'config'>) => R, opts?: MutateConfigBaseOptions): MutateResult<R>;
  function mutateConfigWith<R>(fn: (draft: ScopedDraft<'config' | 'local'>) => R, opts: MutateConfigLocalOptions): MutateResult<R>;
  function mutateConfigWith<R>(fn: (draft: ScopedDraft<'config' | 'days'>) => R, opts: MutateConfigDayOptions): MutateResult<R>;
  function mutateConfigWith<R>(fn: (draft: ScopedDraft<'config' | 'local' | 'days'>) => R, opts: MutateConfigLocalDayOptions): MutateResult<R>;
  function mutateConfigWith<R>(fn: (draft: WorkspaceState) => R, opts: MutateConfigOptions = {}): MutateResult<R> {
    return runConfigMutation(fn, opts);
  }

  function mutateConfig(fn: (draft: ScopedDraft<'config'>) => void, opts?: MutateConfigBaseOptions): boolean;
  function mutateConfig(fn: (draft: ScopedDraft<'config' | 'local'>) => void, opts: MutateConfigLocalOptions): boolean;
  function mutateConfig(fn: (draft: ScopedDraft<'config' | 'days'>) => void, opts: MutateConfigDayOptions): boolean;
  function mutateConfig(fn: (draft: ScopedDraft<'config' | 'local' | 'days'>) => void, opts: MutateConfigLocalDayOptions): boolean;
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

  function mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace'>) => R, opts?: MutateWorkspaceBaseOptions): MutateResult<R>;
  function mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace' | 'local'>) => R, opts: MutateWorkspaceLocalOptions): MutateResult<R>;
  function mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace' | 'goals'>) => R, opts: MutateWorkspaceGoalsOptions): MutateResult<R>;
  function mutateWorkspaceWith<R>(fn: (draft: ScopedDraft<'workspace' | 'local' | 'goals'>) => R, opts: MutateWorkspaceLocalGoalsOptions): MutateResult<R>;
  function mutateWorkspaceWith<R>(fn: (draft: WorkspaceState) => R, opts: MutateWorkspaceOptions = {}): MutateResult<R> {
    return runWorkspaceMutation(fn, opts);
  }

  function mutateWorkspace(fn: (draft: ScopedDraft<'workspace'>) => void, opts?: MutateWorkspaceBaseOptions): boolean;
  function mutateWorkspace(fn: (draft: ScopedDraft<'workspace' | 'local'>) => void, opts: MutateWorkspaceLocalOptions): boolean;
  function mutateWorkspace(fn: (draft: ScopedDraft<'workspace' | 'goals'>) => void, opts: MutateWorkspaceGoalsOptions): boolean;
  function mutateWorkspace(fn: (draft: ScopedDraft<'workspace' | 'local' | 'goals'>) => void, opts: MutateWorkspaceLocalGoalsOptions): boolean;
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
      immediate: Boolean(opts.immediate)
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
    const idx = getMutableState().goals.findIndex((g) => g.id === goalId);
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

  function mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals'>) => R, opts?: MutateGoalsBaseOptions): MutateResult<R>;
  function mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'local'>) => R, opts: MutateGoalsLocalOptions): MutateResult<R>;
  function mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'workspace'>) => R, opts: MutateGoalsWorkspaceOptions): MutateResult<R>;
  function mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local'>) => R, opts: MutateGoalsWorkspaceLocalOptions): MutateResult<R>;
  function mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'calendar'>) => R, opts: MutateGoalsCalendarOptions): MutateResult<R>;
  function mutateGoalsWith<R>(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local' | 'calendar'>) => R, opts: MutateGoalsFullOptions): MutateResult<R>;
  function mutateGoalsWith<R>(fn: (draft: WorkspaceState) => R, opts: MutateGoalsOptions = {}): MutateResult<R> {
    return runGoalsMutation(fn, opts);
  }

  function mutateGoals(fn: (draft: ScopedDraft<'goals'>) => void, opts?: MutateGoalsBaseOptions): boolean;
  function mutateGoals(fn: (draft: ScopedDraft<'goals' | 'local'>) => void, opts: MutateGoalsLocalOptions): boolean;
  function mutateGoals(fn: (draft: ScopedDraft<'goals' | 'workspace'>) => void, opts: MutateGoalsWorkspaceOptions): boolean;
  function mutateGoals(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local'>) => void, opts: MutateGoalsWorkspaceLocalOptions): boolean;
  function mutateGoals(fn: (draft: ScopedDraft<'goals' | 'calendar'>) => void, opts: MutateGoalsCalendarOptions): boolean;
  function mutateGoals(fn: (draft: ScopedDraft<'goals' | 'workspace' | 'local' | 'calendar'>) => void, opts: MutateGoalsFullOptions): boolean;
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
    const cur = getMutableState().calendar[evtId];
    const next = fn(cur ? cloneCalendarEvent(cur) : null, getMutableState());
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

  async function replaceAll(nextState: WorkspaceState = getMutableState(), nextNotes: unknown = undefined): Promise<boolean> {
    if (isReadOnlyMode()) { notifyReadOnly(); return false; }
    const applySwap = (diskNotesUpdatedAt = 0): void => {
      const prevSeq = Number(getMutableState()?.clock?.seq) || 0;
      const prevNotesUpdatedAt = Number(getMutableState()?.clock?.notesUpdatedAt) || 0;
      if (nextState && nextState !== getMutableState()) setState(nextState);
      const baseNotesTs = Math.max(prevNotesUpdatedAt, Number(getMutableState().clock.notesUpdatedAt) || 0, clampInt(diskNotesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0));
      getMutableState().clock.seq = Math.max(prevSeq, Number(getMutableState().clock.seq) || 0) + 1;
      getMutableState().clock.updatedAt = Date.now();
      bumpAllRevs(false);
      resetDeferredDaysState(true);
      clearDirtyBag(pending);
      localPending = false;
      if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
      if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
      if (nextNotes !== undefined) {
        const cleanNotes = notesApi.reset(nextNotes, true);
        let maxNoteTs = 0;
        for (const rec of typedValues(cleanNotes)) {
          if (rec && rec.body) maxNoteTs = Math.max(maxNoteTs, Number(rec.updatedAt) || 0);
        }
        getMutableState().clock.notesUpdatedAt = Math.max(baseNotesTs + 1, maxNoteTs, getMutableState().clock.updatedAt);
        if (mode === 'idb') notesInt.stageReplaceNotes(extractNotesList(cleanNotes));
      } else {
        getMutableState().clock.notesUpdatedAt = baseNotesTs;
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
          diskNotesUpdatedAt = clampInt(diskClock?.['notesUpdatedAt'], 0, Number.MAX_SAFE_INTEGER, 0);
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

  function enterReadOnlyFromSnapshot(opened: IDBDatabase | null, snap: IdbCoreSnapshot, loadedNotes: Record<string, unknown> = {}): void {
    transport.closeDbSafe(opened);
    const localDev = sanitizeDevicePrefs(readDevicePrefs(), extractDevicePrefs(getMutableState()));
    setState(sanitizeState(assembleSnapshotRaw(snap, localDev)));
    bumpAllRevs(true);
    mode = 'readonly';
    hydrated = true;
    resetDeferredDaysState(true);
    notesApi.reset(loadedNotes, true);
    clearDirtyBag(pending);
    localPending = false;
    if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
    const dbVer = typeof snap.clock?.['version'] === 'number' ? snap.clock['version'] : '?';
    setStatus(`Storage: Read-Only (DB v${dbVer} > app v${SCHEMA_VERSION})`, true);
    emitNotice('Newer database version detected — opened read-only to protect your data.');
  }

  async function enterReadOnlyFromCoreSnapshot(
    opened: IDBDatabase | null,
    snap: IdbCoreSnapshot,
    epoch: number,
    opTransport: IdbTransport
  ): Promise<void> {
    if (opened && snap.windowedDays && snap.daysCutoff) {
      const olderDays = await opTransport.readOlderDaysIdb(opened, snap.daysCutoff).catch(emptyRecord);
      if (epoch !== scopeEpoch) { opTransport.closeDbSafe(opened); return; }
      snap.days = { ...olderDays, ...snap.days };
    }
    const roNotes = opened
      ? await opTransport.readNotesIdb(opened).catch(emptyRecord)
      : {};
    if (epoch !== scopeEpoch) { opTransport.closeDbSafe(opened); return; }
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
    const startScopeEpoch = scopeEpoch;
    const opTransport = transport;
    let olderRaw: Record<string, unknown> | null;
    try {
      olderRaw = await opTransport.withStorageLock(async () => {
        if (startScopeEpoch !== scopeEpoch || startEpoch !== daysHydrateEpoch || allDaysHydrated || daysWindowCutoff !== cutoff) return null;
        return opTransport.runWithDbRetry((conn) => opTransport.readOlderDaysIdb(conn, cutoff));
      });
    } catch (_err) {
      return false;
    }
    if (olderRaw === null || startScopeEpoch !== scopeEpoch || startEpoch !== daysHydrateEpoch || allDaysHydrated || daysWindowCutoff !== cutoff) {
      return Boolean(allDaysHydrated);
    }

    const isStale = (): boolean => startScopeEpoch !== scopeEpoch || startEpoch !== daysHydrateEpoch || allDaysHydrated || daysWindowCutoff !== cutoff;
    const sanitized = await hydrateOlderDaysLoop(olderRaw, cutoff, isStale, () => olderDaysUrgent, yieldBackgroundSlice);
    if (!sanitized) return Boolean(allDaysHydrated);
    let addedCount = 0;
    for (const [k, cleanDay] of sanitized) {
      if (getMutableState().days[k] || pending.days.has(k) || pending.deletedDays.has(k) || inFlight.days.has(k) || inFlight.deletedDays.has(k)) continue;
      getMutableState().days[k] = cleanDay;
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

  async function hydrateUnlocked(epoch: number, opTransport: IdbTransport): Promise<void> {
    if (epoch !== scopeEpoch) return;
    const localDev = readDevicePrefs();
    try {
      const bootCutoff = dateKeyOffset(localDateKey(), -(DAYS_BOOT_WINDOW_DAYS + 1));
      const { conn: opened, value: snap } = await runWithConn((c) => opTransport.readIdbCore(c, bootCutoff), null, opTransport);
      if (epoch !== scopeEpoch) { opTransport.closeDbSafe(opened); return; }

      if (snap.clock && typeof snap.clock['version'] === 'number' && snap.clock['version'] > SCHEMA_VERSION) {
        await enterReadOnlyFromCoreSnapshot(opened, snap, epoch, opTransport);
        return;
      }

      mode = 'idb';
      clearDirtyBag(pending);
      localPending = false;
      if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
      notesApi.reset(null, false);

      const hasStore = Boolean(snap.clock && snap.clock['version'] === SCHEMA_VERSION);
      const effectiveDev = localDev || extractDevicePrefs(getMutableState());
      setState(hasStore
        ? sanitizeState(assembleSnapshotRaw(snap, effectiveDev))
        : sanitizeState({ ...createDefaultState(), device: effectiveDev }));
      bumpAllRevs(true);
      hydrated = true;
      const hydratedAllNow = !hasStore || !snap.windowedDays;
      resetDeferredDaysState(hydratedAllNow, (!hydratedAllNow && snap.daysCutoff) ? snap.daysCutoff : null);
      lastBroadcastSeq = hasStore ? (Number(snap.clock?.['seq']) || 0) : 0;

      let committed = true;
      if (!hasStore) {
        pending.replaceAll = true;
        pending.config = true;
        pending.workspace = true;
        pending.local = true;
        committed = await flushNowUnlocked();
      } else {
        lastBroadcastSeq = getMutableState().clock.seq;
      }

      if (epoch !== scopeEpoch) return;
      if (committed) setStatus(idleIdbStatus(), false);
      opTransport.ensureSyncChannel();
      void requestPersistence();
      scheduleDeferredHydration();
    } catch (_err) {
      opTransport.closeDbSafe();
      if (epoch !== scopeEpoch) return;
      if (localDev) getMutableState().device = sanitizeDevicePrefs(localDev, getMutableState().device);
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

  async function syncFromRemoteUnlocked(
    hint: SyncHint | null,
    epoch: number,
    opTransport: IdbTransport
  ): Promise<RemoteSyncOutcome> {
    const unchanged: RemoteSyncOutcome = { updated: false, replaced: null };
    const changed: RemoteSyncOutcome = { updated: true, replaced: null };
    if (epoch !== scopeEpoch || !hydrated || mode === 'readonly') return unchanged;
    if (hint?.kind === 'device') {
      const dev = readDevicePrefs();
      if (!dev) return unchanged;
      getMutableState().device = sanitizeDevicePrefs(dev, getMutableState().device);
      revs.device += 1;
      return changed;
    }
    if (hint?.kind === 'local') {
      if (mode !== 'idb' || isRemoteSyncBlocked(hint)) return unchanged;
      try {
        const rawLocal = await opTransport.runWithDbRetry((conn) => opTransport.readLocalMetaIdb(conn));
        if (epoch !== scopeEpoch || !rawLocal) return unchanged;
        const prevJson = JSON.stringify(extractMetaLocal(getMutableState()));
        const defPos = getActiveDomain(getMutableState())?.defaultPosture || 'seated';
        getMutableState().local = sanitizeLocalMeta(rawLocal, getMutableState().config.restActivities, defPos);
        return JSON.stringify(extractMetaLocal(getMutableState())) !== prevJson ? changed : unchanged;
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
            ? hintSeq !== null && hintSeq === getMutableState().clock.seq
            : hintSeq !== null && hintPrevSeq !== null && hintPrevSeq <= getMutableState().clock.seq
        )
      );

      if (canUseTargeted && hint && ch) {
        const patchRes = await runWithConn((c) => opTransport.readIdbKeys(c, ch, notesApi.isIndexHydrated()), null, opTransport);
        opened = patchRes.conn;
        if (epoch !== scopeEpoch) { opTransport.closeDbSafe(opened); return unchanged; }
        const patch = patchRes.value;
        if (!patch.clock) return unchanged;
        if (typeof patch.clock['version'] === 'number' && patch.clock['version'] > SCHEMA_VERSION) {
          const fullRes = await runWithConn((c) => opTransport.readIdbCore(c), opened, opTransport);
          opened = fullRes.conn;
          if (epoch !== scopeEpoch) { opTransport.closeDbSafe(opened); return unchanged; }
          let roNotes: Record<string, unknown> = {};
          try {
            const notesRes = await runWithConn((c) => opTransport.readNotesIdb(c), opened, opTransport);
            opened = notesRes.conn;
            roNotes = notesRes.value;
          } catch (_err) {
            roNotes = emptyRecord();
          }
          if (epoch !== scopeEpoch) { opTransport.closeDbSafe(opened); return unchanged; }
          enterReadOnlyFromSnapshot(opened, fullRes.value, roNotes);
          return changed;
        }
        if (patch.clock['version'] !== SCHEMA_VERSION) return unchanged;

        const metaSeq = Number(patch.clock['seq']) || 0;
        const contiguous = isNotesHint
          ? metaSeq === getMutableState().clock.seq
          : (hintSeq !== null && hintPrevSeq !== null && metaSeq === hintSeq && hintPrevSeq <= getMutableState().clock.seq);

        if (contiguous) {
          const seqNewer = metaSeq > getMutableState().clock.seq || (Number(patch.clock['updatedAt']) || 0) > getMutableState().clock.updatedAt;
          const notesTsNewer = (Number(patch.clock['notesUpdatedAt']) || 0) > getMutableState().clock.notesUpdatedAt;
          const notesTouched = patch.notes.length > 0;
          if (!seqNewer && !notesTsNewer && !notesTouched) return unchanged;

          const { delDays } = applyRemoteTargetedPatch(
            getMutableState(), patch, ch, metaSeq, revs, (notes) => notesInt.applyRemoteNotePatch(notes)
          );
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

          lastBroadcastSeq = getMutableState().clock.seq;
          return changed;
        }
      }

      const isReplaceAllHint = Boolean(hint?.changed?.replaceAll);
      const forceFullDays = Boolean(allDaysHydrated || isReplaceAllHint || olderDaysPromise);
      const snapRes = await runWithConn((c) => opTransport.readIdbCore(c, forceFullDays ? null : daysWindowCutoff), opened, opTransport);
      opened = snapRes.conn;
      if (epoch !== scopeEpoch) { opTransport.closeDbSafe(opened); return unchanged; }
      const snap = snapRes.value;
      if (!snap.clock) return unchanged;
      if (typeof snap.clock['version'] === 'number' && snap.clock['version'] > SCHEMA_VERSION) {
        await enterReadOnlyFromCoreSnapshot(opened, snap, epoch, opTransport);
        return epoch === scopeEpoch ? changed : unchanged;
      }
      if (snap.clock['version'] !== SCHEMA_VERSION) return unchanged;
      const notesChanged = await notesInt.reconcileRemoteFullNotes(opened);
      if (epoch !== scopeEpoch) { opTransport.closeDbSafe(opened); return unchanged; }
      const reloaded = applyRemoteFullReload(getMutableState(), snap, isReplaceAllHint, notesChanged);
      if (!reloaded) return unchanged;
      const nextAllDays = forceFullDays || !snap.windowedDays;
      const nextCutoff = nextAllDays ? null : (snap.daysCutoff || daysWindowCutoff);
      resetDeferredDaysState(nextAllDays, nextCutoff);
      setState(reloaded.next);
      bumpAllRevs(true);
      lastBroadcastSeq = getMutableState().clock.seq;
      return {
        updated: true,
        replaced: {
          source: isReplaceAllHint ? 'remote-replaceAll' : 'remote-full',
          committed: true,
          hasNotes: Boolean(notesChanged || reloaded.notesTsNewer)
        }
      };
    } catch (_err) {
      return unchanged;
    }
  }
  const syncFromRemote = async (hint: SyncHint | null = null): Promise<boolean> => {
    const epoch = scopeEpoch;
    const opTransport = transport;
    const outcome = await opTransport.withStorageLock(() => syncFromRemoteUnlocked(hint, epoch, opTransport));
    if (epoch !== scopeEpoch) return false;
    if (outcome.updated && outcome.replaced) emitWorkspaceReplaced(outcome.replaced);
    return outcome.updated;
  };

  function dispose(): void {
    scopeEpoch += 1;
    if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
    if (localDebounceId !== null) { clearTimeout(localDebounceId); localDebounceId = null; }
    notesInt.clearDebounceTimer();
    resetDeferredDaysState(true, null);
    transport.dispose();
  }

  async function rebindScope(nextScope: StorageScope): Promise<boolean> {
    if (hydrated && mode === 'idb') {
      const hadPendingWrites = hasUncommitted() || localPending || localInFlightBusy || notesInt.hasUncommitted();
      let flushed = true;
      try {
        flushed = await flushPending();
      } catch (_err) {
        flushed = false;
      }
      if (hadPendingWrites && !flushed) return false;
    }
    const preservedDevice = readDevicePrefs() || extractDevicePrefs(getMutableState());
    dispose();
    clearDirtyBag(pending);
    clearDirtyBag(inFlight);
    inFlightBusy = false;
    localPending = false;
    localInFlightBusy = false;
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
    setState(createDefaultState(preservedDevice));
    bumpAllRevs(true);

    await hydrate();
    const ok = getCurrentMode() === 'idb';
    emitWorkspaceReplaced({ source: 'profile-switch', committed: ok, hasNotes: true });
    return ok;
  }

  const api: StorageEngine = {
    hydrate, rebindScope, dispose, ensureAllDaysHydrated,
    mutateDevice, mutateDeviceWith, mutateLocal, mutateLocalWith,
    mutateConfig, mutateConfigWith, mutateWorkspace, mutateWorkspaceWith,
    mutateDay, mutateDayWith, mutateGoal, mutateGoalWith, mutateGoals, mutateGoalsWith,
    mutateCalendarEvent, mutateCalendar, mutateCalendarWith, replaceAll,
    flushPending, notes: notesApi,
    requestPersistence, syncFromRemote,
    broadcastTimerStart: (phase) => transport.broadcastTimerStart(phase),
    probeRemoteActiveTimer: (targetTabId, timeoutMs) => transport.probeRemoteActiveTimer(targetTabId, timeoutMs),
    getScope: () => activeScope,
    getStatus: () => ({ ...lastStatus }),
    getMode: () => mode,
    getTabId: () => transport.getTabId(),
    getRev: (store) => revs[store] || 0,
    isPersisted: () => storagePersisted,
    isAllDaysHydrated: () => allDaysHydrated,
    isSyncBusyOrDirty: (hint = null) => isRemoteSyncBlocked(hint),
    getDaysWindowCutoff: () => daysWindowCutoff,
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
    setDaysHydratedListener: (fn) => {
      const prev = onAllDaysHydrated;
      const next = typeof fn === 'function' ? fn : null;
      onAllDaysHydrated = next;
      return () => { if (onAllDaysHydrated === next) onAllDaysHydrated = prev; };
    },
    onStateCommit: (keyOrFn, maybeFn) => registerSlotListener(stateCommitListeners, keyOrFn, maybeFn),
    onWriteIdle: (keyOrFn, maybeFn) => registerSlotListener(writeIdleListeners, keyOrFn, maybeFn),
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
