/* =========================================================================
 * 3A. STORAGE SCOPE, ENTITY EXTRACTORS, RAW INDEXEDDB, LOCKS & SYNC CHANNEL
 * ========================================================================= */
import {
  BLOCK_BUCKETS,
  BLOCK_SOURCES,
  BLOCK_STATES,
  DAY_MODES,
  DEVICE_PREFS_KEY,
  IDB_NAME,
  IDB_VERSION,
  LIVE_KEY,
  META_CLOCK_KEY,
  META_CONFIG_KEY,
  META_LOCAL_KEY,
  META_WORKSPACE_KEY,
  SCHEMA_VERSION,
  STORAGE_LOCK_NAME,
  STORE_CALENDAR,
  STORE_DAYS,
  STORE_GOALS,
  STORE_META,
  STORE_NOTES,
  SYNC_CHANNEL_NAME,
  TIMER_PROBE_MS
} from './01-constants';
import {
  brandId,
  clampInt,
  isOneOf,
  isRecord,
  isValidIsoDate,
  isValidRating,
  lsGet,
  lsSet,
  makeId
} from './02a-utils-pure';
import {
  cloneFrictionRules,
  cloneRestActivities,
  cloneRhythmProfile,
  cloneRhythmSeasons,
  isValidNoteKey,
  sanitizeDayCutoff,
  sanitizeDayWindow,
  sanitizeDesignCraft,
  sanitizeDevicePrefs,
  sanitizeFloorLocked,
  sanitizeFloorUnit,
  sanitizeRailModules,
  sanitizeRailState,
  sanitizeTextScale,
  sanitizeTimerEndBehavior
} from './03-schema';
import type {
  Block,
  CalendarEvent,
  DayRecord,
  DevicePrefs,
  DomainId,
  EventId,
  GoalId,
  GoalRecord,
  IsoDateKey,
  NoteKey,
  NoteRecord,
  PersistedBlock,
  PersistedDayRecord,
  PersistedMetaClock,
  PersistedMetaConfig,
  PersistedMetaLocal,
  PersistedMetaWorkspace,
  StorageScope,
  SyncChangedSummary,
  SyncCommitKind,
  SyncHint,
  TimerStartedMessage,
  WorkspaceState
} from './types/index';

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
  goals: Array<[string, unknown]>;
  days: Array<[string, unknown]>;
  calendar: Array<[string, unknown]>;
  notes: Array<[string, unknown]>;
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
  setRemoteSyncListener(fn: ((hint: SyncHint) => void) | null): void;
  setRemoteTimerListener(fn: ((msg: TimerStartedMessage) => void) | null): void;
  setTimerActiveProvider(fn: (() => boolean) | null): void;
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
}

export function createStorageScope(profileId = ''): StorageScope {
  const clean = String(profileId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  return Object.freeze({
    profileId: clean,
    dbName: clean ? `${IDB_NAME}_${clean}` : IDB_NAME,
    dbVersion: IDB_VERSION,
    liveKey: clean ? `ekagrapatta.v${SCHEMA_VERSION}.${clean}.live` : LIVE_KEY,
    devicePrefsKey: DEVICE_PREFS_KEY,
    lockName: clean ? `ekagrapatta.v${SCHEMA_VERSION}.${clean}.storage` : STORAGE_LOCK_NAME,
    syncChannelName: clean ? `ekagrapatta.v${SCHEMA_VERSION}.${clean}.sync` : SYNC_CHANNEL_NAME
  });
}

export const storageScope: StorageScope = createStorageScope();

export function extractMetaClock(s: WorkspaceState | null | undefined): PersistedMetaClock {
  const c = s?.clock;
  return {
    key: META_CLOCK_KEY,
    version: SCHEMA_VERSION,
    seq: clampInt(c?.seq, 0, Number.MAX_SAFE_INTEGER, 0),
    updatedAt: clampInt(c?.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0),
    notesUpdatedAt: clampInt(c?.notesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0)
  };
}

export function extractMetaConfig(s: WorkspaceState | null | undefined): PersistedMetaConfig {
  const cfg = s?.config;
  const dayCutoffMin = sanitizeDayCutoff(cfg?.dayCutoffMin);
  return {
    key: META_CONFIG_KEY,
    dayWindow: sanitizeDayWindow(cfg?.dayWindow, dayCutoffMin),
    dayCutoffMin,
    focusMin: cfg?.focusMin ?? 25,
    restMin: cfg?.restMin ?? 5,
    autoRest: cfg?.autoRest ?? true,
    timerEndBehavior: sanitizeTimerEndBehavior(cfg?.timerEndBehavior),
    floorUnit: sanitizeFloorUnit(cfg?.floorUnit),
    defaultRhythm: cloneRhythmProfile(cfg?.defaultRhythm, true),
    seasons: cloneRhythmSeasons(cfg?.seasons),
    restActivities: Array.isArray(cfg?.restActivities) ? cloneRestActivities(cfg.restActivities) : null,
    restRatingPrompt: cfg?.restRatingPrompt !== false,
    voice: cfg?.voice === 'direct' ? 'direct' : 'calm',
    frictionRules: Array.isArray(cfg?.frictionRules) ? cloneFrictionRules(cfg.frictionRules) : null
  };
}

export function extractMetaWorkspace(s: WorkspaceState | null | undefined): PersistedMetaWorkspace {
  const ws = s?.workspace;
  return {
    key: META_WORKSPACE_KEY,
    activeGoalContextId: ws?.activeGoalContextId ?? '',
    activeDomainId: ws?.activeDomainId ?? ''
  };
}

export function extractMetaLocal(s: WorkspaceState | null | undefined): PersistedMetaLocal {
  const loc = s?.local;
  return {
    key: META_LOCAL_KEY,
    lastBackupAt: clampInt(loc?.lastBackupAt, 0, Number.MAX_SAFE_INTEGER, 0),
    intentText: typeof loc?.intentText === 'string' ? loc.intentText.slice(0, 100) : '',
    posture: loc?.posture === 'standing' ? 'standing' : 'seated',
    lastRestIdx: clampInt(loc?.lastRestIdx, 0, 24, 0)
  };
}

export function extractDevicePrefs(s: WorkspaceState | null | undefined): DevicePrefs {
  const dev = s?.device;
  return {
    theme: dev?.theme === 'dark' ? 'dark' : 'light',
    grayscale: Boolean(dev?.grayscale),
    textScale: sanitizeTextScale(dev?.textScale),
    chime: dev?.chime !== false,
    railState: sanitizeRailState(dev?.railState),
    railModules: sanitizeRailModules(dev?.railModules),
    designCraft: sanitizeDesignCraft(dev?.designCraft)
  };
}

export function readDevicePrefs(): Record<string, unknown> | null {
  try {
    const raw = lsGet(storageScope.devicePrefsKey);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch (_err) {
    return null;
  }
}

export function writeDevicePrefs(prefs: unknown): boolean {
  const payload = JSON.stringify(sanitizeDevicePrefs(prefs));
  if (lsGet(storageScope.devicePrefsKey) === payload) return true;
  return lsSet(storageScope.devicePrefsKey, payload);
}

export function extractBlock(b: Block): PersistedBlock {
  const isRest = b.kind === 'rest';
  const blkState = isOneOf(BLOCK_STATES, b.state) ? b.state : 'inscribed';
  const rec: PersistedBlock = {
    id: b.id,
    kind: isRest ? 'rest' : 'focus',
    state: blkState,
    plannedMin: clampInt(b.plannedMin, 1, 240, isRest ? 5 : 25)
  };
  if (b.kind === 'focus') {
    const gId = String(b.goalId || '').slice(0, 48);
    const dId = String(b.domainId || '').slice(0, 48);
    rec.goalId = gId ? brandId<GoalId>(gId) : '';
    rec.domainId = dId ? brandId<DomainId>(dId) : '';
    rec.posture = b.posture === 'standing' ? 'standing' : 'seated';
  }
  if (typeof b.intent === 'string' && b.intent) rec.intent = b.intent;
  if (b.kind === 'focus') {
    if (blkState === 'bead') {
      rec.bucket = isOneOf(BLOCK_BUCKETS, b.bucket) ? b.bucket : 'anytime';
    } else if (isOneOf(BLOCK_BUCKETS, b.bucket)) {
      rec.bucket = b.bucket;
    }
    if (b.plannedStartMin !== null && Number.isInteger(b.plannedStartMin)) rec.plannedStartMin = b.plannedStartMin;
  }
  if (b.state === 'inscribed') {
    if (b.startAt !== null && b.startAt !== undefined) rec.startAt = b.startAt;
    if (b.endAt !== null && b.endAt !== undefined) rec.endAt = b.endAt;
    if (typeof b.actualMin === 'number') rec.actualMin = b.actualMin;
    if (isOneOf(BLOCK_SOURCES, b.source)) rec.source = b.source;
    if (b.kind === 'focus' && isValidRating(b.rating)) rec.rating = b.rating;
  }
  if (b.kind === 'focus' && b.ref && typeof b.ref === 'object') rec.ref = { ...b.ref };
  return rec;
}

export function extractDay(date: IsoDateKey, d: DayRecord): PersistedDayRecord {
  const rec: PersistedDayRecord = {
    date,
    updatedAt: clampInt(d.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0)
  };
  if (isOneOf(DAY_MODES, d.dayMode)) rec.dayMode = d.dayMode;
  const floorLocked = sanitizeFloorLocked(d.floorLocked);
  if (floorLocked) {
    rec.floorLocked = floorLocked;
    if (d.floorPinned) rec.floorPinned = true;
  }
  if (d.napFree === false) rec.napFree = false;
  const headline = typeof d.headline === 'string' ? d.headline.trim().slice(0, 300) : '';
  if (headline) rec.headline = headline;
  const friction: Record<string, true> = {};
  for (const [k, v] of Object.entries(d.friction || {})) {
    if (v === true) friction[k] = true;
  }
  if (Object.keys(friction).length > 0) rec.friction = friction;
  const blocks = Array.isArray(d.blocks) ? d.blocks.map(extractBlock) : [];
  if (blocks.length > 0) rec.blocks = blocks;
  return rec;
}

export function extractNotesList(notesMap: Record<string, NoteRecord> | null | undefined): NoteRecord[] {
  const out: NoteRecord[] = [];
  for (const rec of Object.values(notesMap || {})) {
    if (rec && rec.key && rec.body && rec.body.trim()) {
      out.push({ key: rec.key, body: rec.body, updatedAt: clampInt(rec.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0) });
    }
  }
  return out;
}

const SYNC_COMMIT_KINDS: readonly SyncCommitKind[] = ['state', 'local', 'notes', 'device'];

function readStringArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.filter((item): item is string => typeof item === 'string');
}

function parseSyncChangedSummary(raw: unknown): SyncChangedSummary | undefined {
  if (!isRecord(raw)) return undefined;
  const out: SyncChangedSummary = {};
  if (typeof raw.device === 'boolean') out.device = raw.device;
  if (typeof raw.config === 'boolean') out.config = raw.config;
  if (typeof raw.workspace === 'boolean') out.workspace = raw.workspace;
  if (typeof raw.local === 'boolean') out.local = raw.local;
  if (typeof raw.replaceAll === 'boolean') out.replaceAll = raw.replaceAll;
  const goals = readStringArray(raw.goals)?.map((id) => brandId<GoalId>(id));
  if (goals) out.goals = goals;
  const deletedGoals = readStringArray(raw.deletedGoals)?.map((id) => brandId<GoalId>(id));
  if (deletedGoals) out.deletedGoals = deletedGoals;
  const days = readStringArray(raw.days)?.filter(isValidIsoDate);
  if (days) out.days = days;
  const deletedDays = readStringArray(raw.deletedDays)?.filter(isValidIsoDate);
  if (deletedDays) out.deletedDays = deletedDays;
  const calendar = readStringArray(raw.calendar)?.map((id) => brandId<EventId>(id));
  if (calendar) out.calendar = calendar;
  const deletedCalendar = readStringArray(raw.deletedCalendar)?.map((id) => brandId<EventId>(id));
  if (deletedCalendar) out.deletedCalendar = deletedCalendar;
  const notes = readStringArray(raw.notes)?.filter(isValidNoteKey);
  if (notes) out.notes = notes;
  return out;
}

function parseSyncHint(msg: Record<string, unknown>): SyncHint | null {
  if (msg.type !== 'committed') return null;
  const kind: SyncCommitKind = isOneOf(SYNC_COMMIT_KINDS, msg.kind) ? msg.kind : 'state';
  const hint: SyncHint = { type: 'committed', kind };
  if (typeof msg.tabId === 'string') hint.tabId = msg.tabId;
  if (typeof msg.prevSeq === 'number') hint.prevSeq = msg.prevSeq;
  if (typeof msg.seq === 'number') hint.seq = msg.seq;
  if (typeof msg.ts === 'number') hint.ts = msg.ts;
  const changed = parseSyncChangedSummary(msg.changed);
  if (changed) hint.changed = changed;
  return hint;
}

function parseTimerStartedMessage(msg: Record<string, unknown>): TimerStartedMessage | null {
  if (msg.type !== 'timer-started') return null;
  return {
    type: 'timer-started',
    tabId: typeof msg.tabId === 'string' ? msg.tabId : '',
    phase: msg.phase === 'rest' ? 'rest' : 'focus',
    ts: typeof msg.ts === 'number' ? msg.ts : 0
  };
}

function idbGet(store: IDBObjectStore, key: IDBValidKey): IDBRequest<unknown> {
  return store.get(key) as IDBRequest<unknown>;
}

function idbGetAll(store: IDBObjectStore, query?: IDBValidKey | IDBKeyRange | null): IDBRequest<unknown[]> {
  return (query !== undefined && query !== null ? store.getAll(query) : store.getAll()) as IDBRequest<unknown[]>;
}

function idbGetAllKeys(store: IDBObjectStore): IDBRequest<unknown[]> {
  return store.getAllKeys() as IDBRequest<unknown[]>;
}

export function createIdbTransport(scope: StorageScope = storageScope): IdbTransport {
  let db: IDBDatabase | null = null;
  let openingDbPromise: Promise<IDBDatabase> | null = null;
  let localLockChain: Promise<unknown> = Promise.resolve();
  const tabId = makeId('tab');
  let syncChannel: BroadcastChannel | null = null;
  const pendingTimerProbes = new Map<string, (alive: boolean) => void>();
  let onRemoteSync: ((hint: SyncHint) => void) | null = null;
  let onRemoteTimerStart: ((msg: TimerStartedMessage) => void) | null = null;
  let isLocalTimerRunning: () => boolean = () => false;

  function ensureSyncChannel(): BroadcastChannel | null {
    if (syncChannel || typeof BroadcastChannel !== 'function') return syncChannel;
    try {
      const ch = new BroadcastChannel(scope.syncChannelName);
      syncChannel = ch;
      ch.onmessage = (ev: unknown) => {
        const msg = isRecord(ev) ? ev.data : null;
        if (!isRecord(msg) || msg.tabId === tabId) return;
        if (msg.type === 'committed') {
          const hint = parseSyncHint(msg);
          if (hint && onRemoteSync) onRemoteSync(hint);
        } else if (msg.type === 'timer-started') {
          const timerMsg = parseTimerStartedMessage(msg);
          if (timerMsg && onRemoteTimerStart) onRemoteTimerStart(timerMsg);
        } else if (msg.type === 'timer-ping') {
          const targetTabId = typeof msg.targetTabId === 'string' ? msg.targetTabId : '';
          if (isLocalTimerRunning() && (!targetTabId || targetTabId === tabId)) {
            const probeId = typeof msg.probeId === 'string' ? msg.probeId : '';
            try { ch.postMessage({ type: 'timer-alive', tabId, probeId }); } catch (_err) { /* ignore */ }
          }
        } else if (msg.type === 'timer-alive') {
          const probeId = typeof msg.probeId === 'string' ? msg.probeId : '';
          const finish = probeId ? pendingTimerProbes.get(probeId) : null;
          if (finish) finish(true);
        }
      };
    } catch (_err) { syncChannel = null; }
    return syncChannel;
  }

  function broadcastCommit(kind: SyncCommitKind, changed: SyncChangedSummary, prevSeq: number, commitSeq: number): void {
    const ch = ensureSyncChannel();
    if (!ch) return;
    try { ch.postMessage({ type: 'committed', tabId, kind, prevSeq, seq: commitSeq, ts: Date.now(), changed }); } catch (_err) { /* ignore closed channel */ }
  }

  function broadcastTimerStart(phase: 'focus' | 'rest'): void {
    const ch = ensureSyncChannel();
    if (!ch) return;
    try { ch.postMessage({ type: 'timer-started', tabId, phase: phase === 'rest' ? 'rest' : 'focus', ts: Date.now() }); } catch (_err) { /* ignore closed channel */ }
  }

  function probeRemoteActiveTimer(targetTabId = '', timeoutMs = TIMER_PROBE_MS): Promise<boolean> {
    const ch = ensureSyncChannel();
    if (!ch) return Promise.resolve(false);
    const probeId = makeId('probe');
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timerId: ReturnType<typeof setTimeout> | null = null;
      const finish = (alive: boolean): void => {
        if (settled) return;
        settled = true;
        pendingTimerProbes.delete(probeId);
        if (timerId !== null) clearTimeout(timerId);
        resolve(Boolean(alive));
      };
      pendingTimerProbes.set(probeId, finish);
      timerId = setTimeout(() => finish(false), timeoutMs);
      try {
        ch.postMessage({ type: 'timer-ping', tabId, targetTabId: String(targetTabId || ''), probeId });
      } catch (_err) {
        finish(false);
      }
    });
  }

  async function withStorageLock<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = async (): Promise<T> => {
      const locks = typeof navigator !== 'undefined' ? navigator.locks : null;
      if (locks && typeof locks.request === 'function') {
        let entered = false;
        try {
          return (await locks.request(scope.lockName, async () => {
            entered = true;
            return fn();
          })) as T;
        } catch (err) {
          if (entered) throw err;
          return await fn();
        }
      }
      return await fn();
    };
    const next = localLockChain.then(run, run);
    localLockChain = next.catch(() => {});
    return next;
  }

  function closeDbSafe(conn: IDBDatabase | null = db): void {
    if (!conn) return;
    try { conn.close(); } catch (_err) { /* ignore */ }
    if (db === conn) db = null;
  }

  function resetDbIfClosed(conn: IDBDatabase | null, err: unknown): boolean {
    const errObj = isRecord(err) ? err : null;
    const name = typeof errObj?.name === 'string' ? errObj.name : '';
    const isLostConnAbort = (name === 'AbortError' || name === 'UnknownError')
      && /connection|closed|lost/i.test(String(errObj?.message || ''));
    if (name === 'InvalidStateError' || name === 'TransactionInactiveError' || isLostConnAbort) {
      closeDbSafe(conn);
      return true;
    }
    return false;
  }

  async function runWithDbRetry<T>(fn: (conn: IDBDatabase) => Promise<T>, initialDb: IDBDatabase | null = null): Promise<T> {
    const conn = initialDb || await ensureDb();
    try {
      return await fn(conn);
    } catch (err) {
      if (!resetDbIfClosed(conn, err)) throw err;
      const fresh = await ensureDb();
      try {
        return await fn(fresh);
      } catch (retryErr) {
        resetDbIfClosed(fresh, retryErr);
        throw retryErr;
      }
    }
  }

  function openDb(): Promise<IDBDatabase> {
    return new Promise<IDBDatabase>((resolve, reject) => {
      const idb = typeof globalThis !== 'undefined'
        ? globalThis.indexedDB
        : (typeof window !== 'undefined' ? window.indexedDB : null);
      if (!idb) { reject(new Error('No IndexedDB')); return; }
      let req: IDBOpenDBRequest;
      try { req = idb.open(scope.dbName, scope.dbVersion); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(STORE_META)) d.createObjectStore(STORE_META, { keyPath: 'key' });
        if (!d.objectStoreNames.contains(STORE_GOALS)) d.createObjectStore(STORE_GOALS, { keyPath: 'id' });
        if (!d.objectStoreNames.contains(STORE_DAYS)) d.createObjectStore(STORE_DAYS, { keyPath: 'date' });
        if (!d.objectStoreNames.contains(STORE_CALENDAR)) d.createObjectStore(STORE_CALENDAR, { keyPath: 'id' });
        if (!d.objectStoreNames.contains(STORE_NOTES)) d.createObjectStore(STORE_NOTES, { keyPath: 'key' });
      };
      req.onsuccess = () => {
        const d = req.result;
        d.onversionchange = () => { closeDbSafe(d); };
        d.onclose = () => { if (db === d) db = null; };
        resolve(d);
      };
      req.onerror = () => reject(req.error || new Error('IDB open failed'));
      req.onblocked = () => reject(new Error('IDB open blocked'));
    });
  }

  async function ensureDb(): Promise<IDBDatabase> {
    if (db) return db;
    if (!openingDbPromise) {
      openingDbPromise = openDb().then((d) => {
        db = d;
        return d;
      }).finally(() => {
        openingDbPromise = null;
      });
    }
    return openingDbPromise;
  }

  function makeDaysKeyRange(kind: 'lower' | 'upper', bound: IsoDateKey | null, open = false): IDBKeyRange | null {
    if (typeof IDBKeyRange === 'undefined' || !bound) return null;
    try {
      return kind === 'lower' ? IDBKeyRange.lowerBound(bound, open) : IDBKeyRange.upperBound(bound, open);
    } catch (_err) {
      return null;
    }
  }

  function readIdbCore(d: IDBDatabase, daysCutoff: IsoDateKey | null = null): Promise<IdbCoreSnapshot> {
    return new Promise<IdbCoreSnapshot>((resolve, reject) => {
      const tx = d.transaction([STORE_META, STORE_GOALS, STORE_DAYS, STORE_CALENDAR], 'readonly');
      const ms = tx.objectStore(STORE_META);
      const ckReq = idbGet(ms, META_CLOCK_KEY);
      const cfReq = idbGet(ms, META_CONFIG_KEY);
      const wsReq = idbGet(ms, META_WORKSPACE_KEY);
      const lcReq = idbGet(ms, META_LOCAL_KEY);
      const gReq = idbGetAll(tx.objectStore(STORE_GOALS));
      const dayRange = daysCutoff ? makeDaysKeyRange('lower', daysCutoff, false) : null;
      const ds = tx.objectStore(STORE_DAYS);
      const dReq = idbGetAll(ds, dayRange);
      const cReq = idbGetAll(tx.objectStore(STORE_CALENDAR));
      tx.oncomplete = () => {
        const days: Record<string, unknown> = {};
        for (const row of (Array.isArray(dReq.result) ? dReq.result : [])) {
          if (isRecord(row) && typeof row.date === 'string') days[row.date] = row;
        }
        const calendar: Record<string, unknown> = {};
        for (const row of (Array.isArray(cReq.result) ? cReq.result : [])) {
          if (isRecord(row) && typeof row.id === 'string') calendar[row.id] = row;
        }
        resolve({
          clock: isRecord(ckReq.result) ? ckReq.result : null,
          config: isRecord(cfReq.result) ? cfReq.result : null,
          workspace: isRecord(wsReq.result) ? wsReq.result : null,
          local: isRecord(lcReq.result) ? lcReq.result : null,
          goals: Array.isArray(gReq.result) ? gReq.result : [],
          days,
          calendar,
          windowedDays: Boolean(dayRange),
          daysCutoff: dayRange ? daysCutoff : null
        });
      };
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB core read failed'));
    });
  }

  function readOlderDaysIdb(d: IDBDatabase, cutoffDate: IsoDateKey): Promise<Record<string, unknown>> {
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const tx = d.transaction([STORE_DAYS], 'readonly');
      const ds = tx.objectStore(STORE_DAYS);
      const range = makeDaysKeyRange('upper', cutoffDate, true);
      const dReq = idbGetAll(ds, range);
      tx.oncomplete = () => {
        const days: Record<string, unknown> = {};
        for (const row of (Array.isArray(dReq.result) ? dReq.result : [])) {
          if (isRecord(row) && typeof row.date === 'string' && (!cutoffDate || row.date < cutoffDate)) {
            days[row.date] = row;
          }
        }
        resolve(days);
      };
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB older days read failed'));
    });
  }

  function isRawNoteRow(v: unknown): v is { key: string; body?: unknown; updatedAt?: unknown } {
    return isRecord(v) && typeof v.key === 'string';
  }

  function iterateNotesIdb(
    d: IDBDatabase,
    onRecord: (row: { key: string; body?: unknown; updatedAt?: unknown }) => void,
    shouldContinue: (() => boolean) | null = null
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const tx = d.transaction([STORE_NOTES], 'readonly');
      const store = tx.objectStore(STORE_NOTES);
      let fallbackReq: IDBRequest<unknown[]> | null = null;
      if (typeof store.openCursor === 'function') {
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor || (shouldContinue && !shouldContinue())) return;
          const row: unknown = cursor.value;
          if (isRawNoteRow(row)) onRecord(row);
          if (!shouldContinue || shouldContinue()) cursor.continue();
        };
      } else {
        fallbackReq = idbGetAll(store);
      }
      tx.oncomplete = () => {
        if (fallbackReq) {
          for (const row of (Array.isArray(fallbackReq.result) ? fallbackReq.result : [])) {
            if (shouldContinue && !shouldContinue()) break;
            if (isRawNoteRow(row)) onRecord(row);
          }
        }
        resolve();
      };
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB notes cursor failed'));
    });
  }

  async function readNotesIdb(d: IDBDatabase): Promise<Record<string, unknown>> {
    const notes: Record<string, unknown> = {};
    await iterateNotesIdb(d, (row) => { notes[row.key] = row; });
    return notes;
  }

  function readNoteKeysIdb(d: IDBDatabase): Promise<NoteKey[]> {
    return new Promise<NoteKey[]>((resolve, reject) => {
      const tx = d.transaction([STORE_NOTES], 'readonly');
      const store = tx.objectStore(STORE_NOTES);
      const useGetAllKeys = typeof store.getAllKeys === 'function';
      const req = useGetAllKeys ? idbGetAllKeys(store) : idbGetAll(store);
      tx.oncomplete = () => {
        const keys: NoteKey[] = [];
        for (const item of (Array.isArray(req.result) ? req.result : [])) {
          const k = useGetAllKeys ? item : (isRecord(item) ? item.key : null);
          if (isValidNoteKey(k)) keys.push(k);
        }
        resolve(keys);
      };
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB note keys read failed'));
    });
  }

  function readNoteIdb(d: IDBDatabase, key: string): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      const tx = d.transaction([STORE_NOTES], 'readonly');
      const req = idbGet(tx.objectStore(STORE_NOTES), key);
      tx.oncomplete = () => resolve(req.result || null);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB note read failed'));
    });
  }

  function readIdbKeys(d: IDBDatabase, changed: SyncChangedSummary, includeNotes = false): Promise<IdbKeyPatch> {
    return new Promise<IdbKeyPatch>((resolve, reject) => {
      const stores: string[] = [STORE_META];
      const goalKeys = Array.isArray(changed.goals) ? changed.goals : [];
      const dayKeys = Array.isArray(changed.days) ? changed.days : [];
      const calKeys = Array.isArray(changed.calendar) ? changed.calendar : [];
      const noteKeys = Array.isArray(changed.notes) ? changed.notes : [];
      const fetchNotes = noteKeys.length > 0 && includeNotes;
      if (goalKeys.length > 0) stores.push(STORE_GOALS);
      if (dayKeys.length > 0) stores.push(STORE_DAYS);
      if (calKeys.length > 0) stores.push(STORE_CALENDAR);
      if (fetchNotes) stores.push(STORE_NOTES);

      const tx = d.transaction(stores, 'readonly');
      const ms = tx.objectStore(STORE_META);
      const ckReq = idbGet(ms, META_CLOCK_KEY);
      const cfReq = changed.config ? idbGet(ms, META_CONFIG_KEY) : null;
      const wsReq = changed.workspace ? idbGet(ms, META_WORKSPACE_KEY) : null;
      const lcReq = changed.local ? idbGet(ms, META_LOCAL_KEY) : null;
      const gReqs: Array<[string, IDBRequest<unknown>]> = goalKeys.map((id) => [id, idbGet(tx.objectStore(STORE_GOALS), id)]);
      const dReqs: Array<[string, IDBRequest<unknown>]> = dayKeys.map((k) => [k, idbGet(tx.objectStore(STORE_DAYS), k)]);
      const cReqs: Array<[string, IDBRequest<unknown>]> = calKeys.map((id) => [id, idbGet(tx.objectStore(STORE_CALENDAR), id)]);
      const nReqs: Array<[string, IDBRequest<unknown>]> = (fetchNotes ? noteKeys : []).map((k) => [k, idbGet(tx.objectStore(STORE_NOTES), k)]);
      tx.oncomplete = () => {
        resolve({
          clock: isRecord(ckReq.result) ? ckReq.result : null,
          config: (cfReq && isRecord(cfReq.result)) ? cfReq.result : null,
          workspace: (wsReq && isRecord(wsReq.result)) ? wsReq.result : null,
          local: (lcReq && isRecord(lcReq.result)) ? lcReq.result : null,
          goals: gReqs.map(([id, r]) => [id, r.result || null]),
          days: dReqs.map(([k, r]) => [k, r.result || null]),
          calendar: cReqs.map(([id, r]) => [id, r.result || null]),
          notes: nReqs.map(([k, r]) => [k, r.result || null])
        });
      };
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB targeted read failed'));
    });
  }

  function applyStorePatch(
    tx: IDBTransaction,
    storeName: string,
    puts: readonly unknown[] | null,
    deletes: readonly IDBValidKey[] | null,
    clearFirst = false
  ): void {
    const store = tx.objectStore(storeName);
    if (clearFirst) store.clear();
    if (Array.isArray(puts)) {
      for (const rec of puts) {
        if (rec) store.put(rec);
      }
    }
    if (!clearFirst && Array.isArray(deletes)) {
      for (const id of deletes) store.delete(id);
    }
  }

  function commitIdb(d: IDBDatabase, batch: IdbCommitBatch): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      const stores: string[] = [STORE_META];
      const touchGoals = batch.replaceAll || batch.goals.length > 0 || batch.deletedGoals.length > 0;
      const touchDays = batch.replaceAll || batch.days.length > 0 || batch.deletedDays.length > 0;
      const touchCal = batch.replaceAll || batch.calendar.length > 0 || batch.deletedCalendar.length > 0;
      const touchNotes = batch.replaceAll && batch.notes !== null;
      if (touchGoals) stores.push(STORE_GOALS);
      if (touchDays) stores.push(STORE_DAYS);
      if (touchCal) stores.push(STORE_CALENDAR);
      if (touchNotes) stores.push(STORE_NOTES);

      const tx = d.transaction(stores, 'readwrite');
      const ms = tx.objectStore(STORE_META);
      let resolvedNotesUpdatedAt = batch.clock ? clampInt(batch.clock.notesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0) : 0;
      if (batch.replaceAll) {
        ms.clear();
        if (batch.clock) ms.put(batch.clock);
      } else if (batch.clock) {
        const batchClock = batch.clock;
        const ckReq = idbGet(ms, META_CLOCK_KEY);
        ckReq.onsuccess = () => {
          const cur = isRecord(ckReq.result) ? ckReq.result : null;
          const diskNotesUpd = cur ? clampInt(cur.notesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0) : 0;
          resolvedNotesUpdatedAt = Math.max(diskNotesUpd, resolvedNotesUpdatedAt);
          ms.put({ ...batchClock, notesUpdatedAt: resolvedNotesUpdatedAt });
        };
      }
      if (batch.config) ms.put(batch.config);
      if (batch.workspace) ms.put(batch.workspace);
      if (batch.local) ms.put(batch.local);
      if (touchGoals) applyStorePatch(tx, STORE_GOALS, batch.goals, batch.deletedGoals, batch.replaceAll);
      if (touchDays) applyStorePatch(tx, STORE_DAYS, batch.days, batch.deletedDays, batch.replaceAll);
      if (touchCal) applyStorePatch(tx, STORE_CALENDAR, batch.calendar, batch.deletedCalendar, batch.replaceAll);
      if (touchNotes) applyStorePatch(tx, STORE_NOTES, batch.notes, [], true);
      tx.oncomplete = () => resolve(resolvedNotesUpdatedAt);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB commit failed'));
    });
  }

  function commitNotesIdb(
    d: IDBDatabase,
    ops: readonly NoteWriteOp[],
    minNotesUpdatedAt = 0,
    fallbackSeq = 0
  ): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      const tx = d.transaction([STORE_NOTES, STORE_META], 'readwrite');
      const puts = ops.filter((op): op is { key: NoteKey; rec: NoteRecord } => Boolean(op.rec)).map((op) => op.rec);
      const deletes = ops.filter((op) => !op.rec).map((op) => op.key);
      applyStorePatch(tx, STORE_NOTES, puts, deletes, false);
      const ms = tx.objectStore(STORE_META);
      let finalNotesUpdatedAt = clampInt(minNotesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0);
      const ckReq = idbGet(ms, META_CLOCK_KEY);
      ckReq.onsuccess = () => {
        const cur = isRecord(ckReq.result) ? ckReq.result : null;
        const baseSeq = cur ? clampInt(cur.seq, 0, Number.MAX_SAFE_INTEGER, 0) : fallbackSeq;
        const baseUpd = cur ? clampInt(cur.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0) : 0;
        const baseNotesUpd = cur ? clampInt(cur.notesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0) : 0;
        finalNotesUpdatedAt = Math.max(baseNotesUpd + 1, finalNotesUpdatedAt, Date.now());
        ms.put({
          key: META_CLOCK_KEY,
          version: SCHEMA_VERSION,
          seq: baseSeq,
          updatedAt: baseUpd,
          notesUpdatedAt: finalNotesUpdatedAt
        });
      };
      tx.oncomplete = () => resolve(finalNotesUpdatedAt);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB notes commit failed'));
    });
  }

  function readClockMetaIdb(d: IDBDatabase): Promise<Record<string, unknown> | null> {
    return new Promise<Record<string, unknown> | null>((resolve, reject) => {
      const tx = d.transaction([STORE_META], 'readonly');
      const req = idbGet(tx.objectStore(STORE_META), META_CLOCK_KEY);
      tx.oncomplete = () => resolve(isRecord(req.result) ? req.result : null);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB clock read failed'));
    });
  }

  function readLocalMetaIdb(d: IDBDatabase): Promise<Record<string, unknown> | null> {
    return new Promise<Record<string, unknown> | null>((resolve, reject) => {
      const tx = d.transaction([STORE_META], 'readonly');
      const req = idbGet(tx.objectStore(STORE_META), META_LOCAL_KEY);
      tx.oncomplete = () => resolve(isRecord(req.result) ? req.result : null);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB local read failed'));
    });
  }

  function commitLocalIdb(d: IDBDatabase, localRec: PersistedMetaLocal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const tx = d.transaction([STORE_META], 'readwrite');
      tx.objectStore(STORE_META).put(localRec);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB local commit failed'));
    });
  }

  return {
    scope,
    getTabId: () => tabId,
    ensureSyncChannel,
    broadcastCommit,
    broadcastTimerStart,
    probeRemoteActiveTimer,
    setRemoteSyncListener: (fn) => { onRemoteSync = fn; ensureSyncChannel(); },
    setRemoteTimerListener: (fn) => { onRemoteTimerStart = fn; ensureSyncChannel(); },
    setTimerActiveProvider: (fn) => { isLocalTimerRunning = typeof fn === 'function' ? fn : () => false; ensureSyncChannel(); },
    withStorageLock,
    closeDbSafe,
    resetDbIfClosed,
    runWithDbRetry,
    ensureDb,
    readIdbCore,
    readOlderDaysIdb,
    iterateNotesIdb,
    readNotesIdb,
    readNoteKeysIdb,
    readNoteIdb,
    readIdbKeys,
    commitIdb,
    commitNotesIdb,
    readClockMetaIdb,
    readLocalMetaIdb,
    commitLocalIdb
  };
}
