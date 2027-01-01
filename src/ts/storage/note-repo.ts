/* =========================================================================
 * 3B. NOTE REPOSITORY (BOUNDED 32-ENTRY LRU CACHE + STREAMING CURSOR)
 * ========================================================================= */
import {
  MAX_NOTES,
  NOTE_CACHE_MAX,
  NOTE_DEBOUNCE_MS,
  NOTE_MAX_CHARS
} from '../core/constants';
import { clampInt, typedKeys, typedValues } from '../core/utils';
import {
  isValidNoteKey,
  sanitizeNote,
  sanitizeNotes
} from '../core/schema';
import { recordDiagnostic } from './diagnostics';
import type {
  IdbTransport,
  NoteKey,
  NoteRecord,
  NoteRepo,
  NoteRepoInternal,
  NoteSearchHit,
  NoteWriteOp,
  NotesMap,
  StorageMode,
  SyncChangedSummary,
  SyncCommitKind
} from '../types/index';

interface NoteRepoContext {
  getTransport: () => IdbTransport;
  getMode: () => StorageMode;
  isHydrated: () => boolean;
  isReadOnlyMode: () => boolean;
  notifyReadOnly: () => void;
  flushCorePendingUnlocked: () => Promise<boolean>;
  getIdleStatus: () => string;
  setStatus: (label: string, warn: boolean) => void;
  emitNotice: (msg: string) => void;
  hasUncommittedCore: () => boolean;
  getLastBroadcastSeq: () => number;
  broadcastCommit: (kind: SyncCommitKind, changed: SyncChangedSummary, prevSeq: number, seq: number) => void;
  getNotesUpdatedAt: () => number;
  setNotesUpdatedAt: (ts: number) => void;
  onNotesWriteIdle: () => void;
}


const MAX_NOTE_AUTO_RETRIES = 3;

interface NoteRepoState {
  readonly ctx: NoteRepoContext;
  noteIndexHydrated: boolean;
  noteIndexPromise: Promise<boolean> | null;
  readonly noteCache: Map<NoteKey, NoteRecord>;
  readonly noteKeysIndex: Set<NoteKey>;
  readonly loadedNoteKeys: Set<NoteKey>;
  readonly noteLoadPromises: Map<NoteKey, Promise<NoteRecord | null>>;
  pendingReplaceNotes: NoteRecord[] | null;
  inFlightReplaceNotes: NoteRecord[] | null;
  noteDebounceId: ReturnType<typeof setTimeout> | null;
  noteInFlightBusy: boolean;
  noteRetryCount: number;
  nextFlushToken: number;
  activeFlushToken: number;
  noteEpoch: number;
  noteDataRev: number;
  noteWriteFailed: boolean;
  readonly notePending: Set<NoteKey>;
  readonly noteInFlight: Set<NoteKey>;
  readonly pendingPreIndexDeletes: Set<NoteKey>;
  onNoteIndexChange: (() => void) | null;
  onNoteCommitted: ((keys: NoteKey[], ok: boolean) => void) | null;
}

function createInitialNoteRepoState(ctx: NoteRepoContext): NoteRepoState {
  return {
    ctx,
    noteIndexHydrated: false,
    noteIndexPromise: null,
    noteCache: new Map<NoteKey, NoteRecord>(),
    noteKeysIndex: new Set<NoteKey>(),
    loadedNoteKeys: new Set<NoteKey>(),
    noteLoadPromises: new Map<NoteKey, Promise<NoteRecord | null>>(),
    pendingReplaceNotes: null,
    inFlightReplaceNotes: null,
    noteDebounceId: null,
    noteInFlightBusy: false,
    noteRetryCount: 0,
    nextFlushToken: 0,
    activeFlushToken: 0,
    noteEpoch: 0,
    noteDataRev: 0,
    noteWriteFailed: false,
    notePending: new Set<NoteKey>(),
    noteInFlight: new Set<NoteKey>(),
    pendingPreIndexDeletes: new Set<NoteKey>(),
    onNoteIndexChange: null,
    onNoteCommitted: null
  };
}

function hasUncommittedNotes(st: NoteRepoState): boolean {
  return st.notePending.size > 0 || st.noteInFlight.size > 0 || st.pendingPreIndexDeletes.size > 0;
}

function evictNoteCacheIfNeeded(st: NoteRepoState): void {
  if (st.ctx.getMode() !== 'idb' || st.noteCache.size <= NOTE_CACHE_MAX) return;
  for (const k of st.noteCache.keys()) {
    if (st.noteCache.size <= NOTE_CACHE_MAX) break;
    if (st.notePending.has(k) || st.noteInFlight.has(k)) continue;
    st.noteCache.delete(k);
    st.loadedNoteKeys.delete(k);
  }
}

function setCachedNote(st: NoteRepoState, key: NoteKey, rec: NoteRecord | null): void {
  if (rec && rec.body && rec.body.trim()) {
    st.noteCache.delete(key);
    st.noteCache.set(key, rec);
    st.noteKeysIndex.add(key);
    st.loadedNoteKeys.add(key);
    evictNoteCacheIfNeeded(st);
  } else {
    st.noteCache.delete(key);
    st.noteKeysIndex.delete(key);
    if (st.notePending.has(key) || st.noteInFlight.has(key) || !st.noteIndexHydrated) st.loadedNoteKeys.add(key);
    else st.loadedNoteKeys.delete(key);
  }
}

function getCachedNote(st: NoteRepoState, key: NoteKey): NoteRecord | null {
  if (!isValidNoteKey(key)) return null;
  const rec = st.noteCache.get(key);
  if (!rec) return null;
  st.noteCache.delete(key);
  st.noteCache.set(key, rec);
  return rec;
}

function hasNoteKeyInState(st: NoteRepoState, key: NoteKey): boolean {
  if (!isValidNoteKey(key)) return false;
  if (st.noteCache.get(key)?.body?.trim()) return true;
  return st.ctx.getMode() === 'idb' && st.noteIndexHydrated && st.noteKeysIndex.has(key) && !st.loadedNoteKeys.has(key);
}

function getKnownNoteKeysInState(st: NoteRepoState): NoteKey[] {
  const out = new Set<NoteKey>();
  for (const [k, rec] of st.noteCache.entries()) {
    if (rec && rec.body && rec.body.trim()) out.add(k);
  }
  if (st.ctx.getMode() === 'idb' && st.noteIndexHydrated) {
    for (const k of st.noteKeysIndex) {
      if (!st.loadedNoteKeys.has(k)) out.add(k);
    }
  }
  return Array.from(out);
}

function isNoteLoadedInState(st: NoteRepoState, key: NoteKey): boolean {
  if (!isValidNoteKey(key)) return true;
  if (st.ctx.getMode() !== 'idb') return true;
  if (st.loadedNoteKeys.has(key) || st.notePending.has(key) || st.noteInFlight.has(key)) return true;
  if (st.noteCache.get(key)?.body?.trim()) return true;
  return st.noteIndexHydrated && !st.noteKeysIndex.has(key);
}

function resetNotesStoreState(st: NoteRepoState, rawNotes: unknown = null, markIndexHydrated = true): NotesMap {
  if (st.noteDebounceId !== null) { clearTimeout(st.noteDebounceId); st.noteDebounceId = null; }
  st.noteEpoch += 1;
  st.noteDataRev += 1;
  st.noteWriteFailed = false;
  st.noteRetryCount = 0;
  st.noteIndexPromise = null;
  st.noteInFlight.clear();
  st.noteInFlightBusy = false;
  st.activeFlushToken = 0;
  st.noteCache.clear();
  st.noteKeysIndex.clear();
  st.loadedNoteKeys.clear();
  st.noteLoadPromises.clear();
  st.notePending.clear();
  st.pendingPreIndexDeletes.clear();
  st.pendingReplaceNotes = null;
  st.noteIndexHydrated = Boolean(markIndexHydrated);
  if (rawNotes && typeof rawNotes === 'object') {
    const cleanMap = sanitizeNotes(rawNotes);
    const entries = typedValues(cleanMap);
    for (const rec of entries) st.noteKeysIndex.add(rec.key);
    const toCache = st.ctx.getMode() === 'idb'
      ? entries.slice().sort((a, b) => (b.updatedAt - a.updatedAt)).slice(0, NOTE_CACHE_MAX)
      : entries;
    for (const rec of toCache) {
      st.noteCache.set(rec.key, rec);
      st.loadedNoteKeys.add(rec.key);
    }
    return cleanMap;
  }
  return {};
}

function scheduleBoundedNoteRetryInState(st: NoteRepoState): void {
  if (st.noteDebounceId !== null || st.noteInFlightBusy || st.noteRetryCount >= MAX_NOTE_AUTO_RETRIES
    || !st.ctx.isHydrated() || st.ctx.getMode() !== 'idb' || st.ctx.isReadOnlyMode() || !hasUncommittedNotes(st)) return;
  const delayMs = 1500 * (2 ** st.noteRetryCount);
  st.noteRetryCount += 1;
  st.noteDebounceId = setTimeout(() => {
    st.noteDebounceId = null;
    if (!st.ctx.isHydrated() || st.ctx.getMode() !== 'idb' || st.ctx.isReadOnlyMode() || !hasUncommittedNotes(st)) return;
    if (st.noteIndexHydrated) void st.ctx.getTransport().withStorageLock(() => flushNotesNowUnlockedInState(st));
    else void ensureNoteIndexInState(st);
  }, delayMs);
}

async function flushNotesNowUnlockedInState(st: NoteRepoState): Promise<boolean> {
  if (st.noteDebounceId !== null) { clearTimeout(st.noteDebounceId); st.noteDebounceId = null; }
  if (!st.ctx.isHydrated() || st.ctx.getMode() !== 'idb' || !st.noteIndexHydrated) return false;
  if (st.notePending.size === 0) return true;
  if (st.noteInFlightBusy) return false;

  const startEpoch = st.noteEpoch;
  if (st.pendingReplaceNotes !== null) {
    const coreOk = await st.ctx.flushCorePendingUnlocked();
    if (startEpoch !== st.noteEpoch) return false;
    if (!coreOk || st.pendingReplaceNotes !== null) {
      st.noteWriteFailed = true;
      st.ctx.setStatus('Storage: IndexedDB Note Save Retry Queued', true);
      if (st.onNoteCommitted) st.onNoteCommitted(Array.from(st.notePending), false);
      scheduleBoundedNoteRetryInState(st);
      return false;
    }
    if (!st.ctx.isHydrated() || st.ctx.getMode() !== 'idb' || !st.noteIndexHydrated || st.notePending.size === 0) return true;
  }

  const startTransport = st.ctx.getTransport();
  const myFlushToken = ++st.nextFlushToken;
  const releaseStaleFlush = (): false => {
    if (st.ctx.getTransport() === startTransport && st.activeFlushToken === myFlushToken) {
      st.noteInFlight.clear();
      st.noteInFlightBusy = false;
      st.activeFlushToken = 0;
    }
    return false;
  };
  st.noteInFlightBusy = true;
  st.activeFlushToken = myFlushToken;
  let activeDb: IDBDatabase | null = null;
  try {
    activeDb = await startTransport.ensureDb();
  } catch (err) {
    if (startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport) return releaseStaleFlush();
    recordDiagnostic('notes', 'note-ensure-db', err);
    st.noteInFlightBusy = false;
    st.activeFlushToken = 0;
    st.noteWriteFailed = true;
    st.ctx.setStatus('Storage: IndexedDB Note Save Retry Queued', true);
    if (st.onNoteCommitted) st.onNoteCommitted(Array.from(st.notePending), false);
    scheduleBoundedNoteRetryInState(st);
    return false;
  }

  if (startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport) {
    return releaseStaleFlush();
  }

  const keys = Array.from(st.notePending);
  keys.forEach((k) => st.noteInFlight.add(k));
  st.notePending.clear();

  const ops: NoteWriteOp[] = keys.map((k) => {
    const rec = st.noteCache.get(k);
    return { key: k, rec: (rec && rec.body && rec.body.trim()) ? { key: rec.key, body: rec.body, updatedAt: rec.updatedAt } : null };
  });

  const maxOpTs = ops.reduce((m, op) => Math.max(m, Number(op.rec?.updatedAt) || 0), 0);
  const minNotesUpdatedAt = Math.max(Date.now(), maxOpTs, (Number(st.ctx.getNotesUpdatedAt()) || 0) + 1);
  try {
    const committedNotesTs = await startTransport.runWithDbRetry(
      (conn) => startTransport.commitNotesIdb(conn, ops, minNotesUpdatedAt, st.ctx.getLastBroadcastSeq()),
      activeDb
    );
    if (startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport) {
      return releaseStaleFlush();
    }
    st.noteInFlight.clear();
    st.noteInFlightBusy = false;
    st.activeFlushToken = 0;
    st.noteRetryCount = 0;

    st.ctx.setNotesUpdatedAt(Math.max(Number(st.ctx.getNotesUpdatedAt()) || 0, committedNotesTs));
    st.noteWriteFailed = false;
    for (const k of keys) {
      if (!st.noteCache.has(k) && !st.notePending.has(k) && st.noteIndexHydrated) st.loadedNoteKeys.delete(k);
    }
    evictNoteCacheIfNeeded(st);
    const seq = st.ctx.getLastBroadcastSeq();
    st.ctx.broadcastCommit('notes', { replaceAll: false, config: false, workspace: false, local: false, notes: keys }, seq, seq);
    if (st.onNoteCommitted) st.onNoteCommitted(keys, true);
    if (st.notePending.size > 0) return flushNotesNowUnlockedInState(st);
    if (!st.ctx.hasUncommittedCore()) st.ctx.setStatus(st.ctx.getIdleStatus(), false);
    if (st.ctx.onNotesWriteIdle) st.ctx.onNotesWriteIdle();
    return true;
  } catch (err) {
    startTransport.resetDbIfClosed(activeDb, err);
    if (startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport) return releaseStaleFlush();
    recordDiagnostic('notes', 'note-commit-failed', err);
    st.noteInFlight.clear();
    st.noteInFlightBusy = false;
    st.activeFlushToken = 0;
    keys.forEach((k) => st.notePending.add(k));
    st.noteWriteFailed = true;
    st.ctx.setStatus('Storage: IndexedDB Note Save Retry Queued', true);
    if (st.onNoteCommitted) st.onNoteCommitted(keys, false);
    scheduleBoundedNoteRetryInState(st);
    return false;
  }
}

async function hydrateNoteIndexUnlockedInState(st: NoteRepoState): Promise<boolean> {
  if (st.noteIndexHydrated || st.ctx.getMode() !== 'idb') {
    if (st.ctx.getMode() !== 'init') st.noteIndexHydrated = true;
    return true;
  }
  const startEpoch = st.noteEpoch;
  const startTransport = st.ctx.getTransport();
  try {
    const keys = await startTransport.runWithDbRetry((conn) => startTransport.readNoteKeysIdb(conn));
    if (startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport || st.noteIndexHydrated) return true;

    const diskKeySet = new Set<NoteKey>(keys);
    st.noteKeysIndex.clear();
    for (const k of keys) {
      if (!st.notePending.has(k) && !st.noteInFlight.has(k)) st.noteKeysIndex.add(k);
    }
    const absentPreIndexDeletes: NoteKey[] = [];
    if (st.pendingPreIndexDeletes.size > 0) {
      for (const k of st.pendingPreIndexDeletes) {
        if (diskKeySet.has(k)) {
          st.noteKeysIndex.delete(k);
          st.noteCache.delete(k);
          st.loadedNoteKeys.add(k);
          st.notePending.add(k);
        } else {
          absentPreIndexDeletes.push(k);
        }
      }
      st.pendingPreIndexDeletes.clear();
    }
    const droppedOverCap: NoteKey[] = [];
    const pendingKeys = Array.from(new Set<NoteKey>([...st.notePending, ...st.noteInFlight]));
    let liveCount = st.noteKeysIndex.size;
    for (const k of pendingKeys) {
      if (!diskKeySet.has(k)) continue;
      if (st.noteCache.get(k)?.body?.trim()) {
        if (!st.noteKeysIndex.has(k)) liveCount += 1;
        st.noteKeysIndex.add(k);
      } else if (st.noteKeysIndex.delete(k)) {
        liveCount = Math.max(0, liveCount - 1);
      }
    }
    for (const k of pendingKeys) {
      if (diskKeySet.has(k)) continue;
      if (st.noteCache.get(k)?.body?.trim()) {
        if (!st.noteKeysIndex.has(k) && liveCount >= MAX_NOTES && st.notePending.has(k) && !st.noteInFlight.has(k)) {
          st.notePending.delete(k);
          st.noteCache.delete(k);
          st.loadedNoteKeys.delete(k);
          droppedOverCap.push(k);
        } else {
          if (!st.noteKeysIndex.has(k)) liveCount += 1;
          st.noteKeysIndex.add(k);
        }
      } else if (st.noteKeysIndex.delete(k)) {
        liveCount = Math.max(0, liveCount - 1);
      }
    }
    st.noteIndexHydrated = true;
    if (absentPreIndexDeletes.length > 0 && st.onNoteCommitted) {
      st.onNoteCommitted(absentPreIndexDeletes, true);
    }
    if (droppedOverCap.length > 0) {
      st.noteDataRev += 1;
      if (st.ctx.emitNotice) st.ctx.emitNotice(`Note limit of ${MAX_NOTES} reached — delete an older note before creating a new one.`);
      if (st.onNoteCommitted) st.onNoteCommitted(droppedOverCap, false);
    }

    let flushOk = true;
    if (st.notePending.size > 0) flushOk = await flushNotesNowUnlockedInState(st);
    else if ((absentPreIndexDeletes.length > 0 || droppedOverCap.length > 0) && !hasUncommittedNotes(st) && st.ctx.onNotesWriteIdle) {
      st.ctx.onNotesWriteIdle();
    }
    if (st.onNoteIndexChange) st.onNoteIndexChange();
    return flushOk;
  } catch (err) {
    if (startEpoch === st.noteEpoch && st.ctx.getTransport() === startTransport) {
      recordDiagnostic('notes', 'note-index-hydrate', err);
      if (st.notePending.size > 0 || st.pendingPreIndexDeletes.size > 0) {
        st.noteWriteFailed = true;
        st.ctx.setStatus('Storage: IndexedDB Note Save Retry Queued', true);
        if (st.onNoteCommitted && st.notePending.size > 0) st.onNoteCommitted(Array.from(st.notePending), false);
        scheduleBoundedNoteRetryInState(st);
      }
    }
    return false;
  }
}

function ensureNoteIndexInState(st: NoteRepoState): Promise<boolean> {
  if (st.noteIndexHydrated || st.ctx.getMode() !== 'idb') {
    if (st.ctx.getMode() !== 'init') st.noteIndexHydrated = true;
    return Promise.resolve(true);
  }
  if (!st.noteIndexPromise) {
    const created = st.ctx.getTransport().withStorageLock(() => hydrateNoteIndexUnlockedInState(st)).finally(() => {
      if (st.noteIndexPromise === created) st.noteIndexPromise = null;
    });
    st.noteIndexPromise = created;
  }
  return st.noteIndexPromise;
}

function saveNoteInState(st: NoteRepoState, key: NoteKey, body: string, immediate = false): boolean {
  if (!isValidNoteKey(key)) return false;
  if (st.ctx.isReadOnlyMode()) { st.ctx.notifyReadOnly(); return false; }
  const curMode = st.ctx.getMode();
  if (curMode === 'init') return false;
  const cleanBody = String(body || '').slice(0, NOTE_MAX_CHARS);
  const hasContent = Boolean(cleanBody.trim());
  const now = Date.now();

  if (!hasContent && curMode === 'idb') {
    if (st.noteIndexHydrated) {
      if (!st.noteKeysIndex.has(key) && !st.noteCache.has(key) && !st.notePending.has(key) && !st.noteInFlight.has(key)) {
        if (st.onNoteCommitted) st.onNoteCommitted([key], true);
        return true;
      }
    } else if (!st.noteCache.has(key) && !st.notePending.has(key) && !st.noteInFlight.has(key)) {
      st.pendingPreIndexDeletes.add(key);
      st.noteRetryCount = 0;
      st.noteDataRev += 1;
      if (st.ctx.isHydrated()) void ensureNoteIndexInState(st);
      return true;
    }
  }

  if (hasContent && !hasNoteKeyInState(st, key) && (st.noteIndexHydrated || curMode !== 'idb') && st.noteKeysIndex.size >= MAX_NOTES) {
    if (st.ctx.emitNotice) st.ctx.emitNotice(`Note limit of ${MAX_NOTES} reached — delete an older note before creating a new one.`);
    return false;
  }

  st.pendingPreIndexDeletes.delete(key);
  if (curMode === 'idb') {
    st.notePending.add(key);
    st.noteRetryCount = 0;
  }
  setCachedNote(st, key, hasContent ? { key, body: cleanBody, updatedAt: now } : null);
  st.noteDataRev += 1;

  if (curMode !== 'idb') {
    st.ctx.setNotesUpdatedAt(Math.max(now, (Number(st.ctx.getNotesUpdatedAt()) || 0) + 1));
    if (st.onNoteCommitted) st.onNoteCommitted([key], true);
    return true;
  }

  const kickNotesFlush = (): void => {
    if (!st.ctx.isHydrated() || st.ctx.getMode() !== 'idb') return;
    if (st.noteIndexHydrated) void st.ctx.getTransport().withStorageLock(() => flushNotesNowUnlockedInState(st));
    else void ensureNoteIndexInState(st);
  };
  if (immediate) {
    kickNotesFlush();
  } else {
    if (st.noteDebounceId !== null) clearTimeout(st.noteDebounceId);
    st.noteDebounceId = setTimeout(() => {
      st.noteDebounceId = null;
      if (st.notePending.size > 0) kickNotesFlush();
    }, NOTE_DEBOUNCE_MS);
  }
  return true;
}

function deleteNotesInState(st: NoteRepoState, keys: readonly NoteKey[]): void {
  if (st.ctx.isReadOnlyMode()) { st.ctx.notifyReadOnly(); return; }
  if (st.ctx.getMode() === 'init') return;
  if (st.ctx.getMode() === 'idb' && !st.noteIndexHydrated) {
    let queued = false;
    for (const k of keys) {
      if (!isValidNoteKey(k)) continue;
      if (st.noteCache.has(k) || st.notePending.has(k) || st.noteInFlight.has(k)) {
        saveNoteInState(st, k, '', true);
      } else {
        st.pendingPreIndexDeletes.add(k);
        queued = true;
      }
    }
    if (queued) {
      st.noteDataRev += 1;
      if (st.ctx.isHydrated()) void ensureNoteIndexInState(st);
    }
    return;
  }
  for (const k of keys) {
    if (isValidNoteKey(k) && hasNoteKeyInState(st, k)) saveNoteInState(st, k, '', true);
  }
}

async function loadSingleNoteUnlockedInState(st: NoteRepoState, key: NoteKey): Promise<NoteRecord | null> {
  if (isNoteLoadedInState(st, key)) return getCachedNote(st, key);
  const startEpoch = st.noteEpoch;
  const startTransport = st.ctx.getTransport();
  if (st.pendingReplaceNotes !== null) {
    await st.ctx.flushCorePendingUnlocked();
    if (startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport) return null;
    if (isNoteLoadedInState(st, key)) return getCachedNote(st, key);
    if (st.pendingReplaceNotes !== null) {
      const queued = st.pendingReplaceNotes.find((r) => r && r.key === key) || null;
      const cleanQueued = queued ? sanitizeNote(key, queued) : null;
      setCachedNote(st, key, cleanQueued);
      if (st.onNoteIndexChange) st.onNoteIndexChange();
      return cleanQueued;
    }
  }
  if (!st.noteIndexHydrated) {
    await hydrateNoteIndexUnlockedInState(st);
    if (startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport) return null;
    if (isNoteLoadedInState(st, key)) return getCachedNote(st, key);
  }
  try {
    const raw = await startTransport.runWithDbRetry((conn) => startTransport.readNoteIdb(conn, key));
    if (startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport) return null;
    if (isNoteLoadedInState(st, key)) return getCachedNote(st, key);
    const clean = raw ? sanitizeNote(key, raw) : null;
    setCachedNote(st, key, clean);
    if (st.onNoteIndexChange) st.onNoteIndexChange();
    return clean;
  } catch (err) {
    if (startEpoch === st.noteEpoch && st.ctx.getTransport() === startTransport) {
      recordDiagnostic('notes', 'note-load-failed', err);
    }
    return null;
  }
}

async function searchNotesUnlockedInState(
  st: NoteRepoState,
  rawQuery: string,
  limit = 12,
  shouldContinue: (() => boolean) | null = null
): Promise<NoteSearchHit[]> {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q || (shouldContinue && !shouldContinue())) return [];
  const maxHits = clampInt(limit, 1, 100, 12);
  const hits: NoteSearchHit[] = [];
  const pushIfMatch = (key: string, rawRec: unknown): void => {
    const rec = sanitizeNote(key, rawRec);
    if (!rec || !rec.body) return;
    const idx = rec.body.toLowerCase().indexOf(q);
    if (idx === -1) return;
    const start = Math.max(0, idx - 24);
    const rawSnip = rec.body.slice(start, start + 96).replace(/\s+/g, ' ').trim();
    const snip = `${start > 0 ? '…' : ''}${rawSnip}${start + 96 < rec.body.length ? '…' : ''}`;
    hits.push({ key: rec.key, snip, updatedAt: Number(rec.updatedAt) || 0 });
  };

  const startEpoch = st.noteEpoch;
  const startTransport = st.ctx.getTransport();
  const isStale = (): boolean =>
    startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport || Boolean(shouldContinue && !shouldContinue());

  if (st.ctx.getMode() !== 'idb') {
    for (const [k, rec] of st.noteCache.entries()) {
      if (isStale()) return [];
      pushIfMatch(k, rec);
    }
  } else {
    if (st.pendingReplaceNotes !== null) await st.ctx.flushCorePendingUnlocked();
    if (isStale()) return [];
    if (!st.noteIndexHydrated && st.pendingPreIndexDeletes.size > 0) await hydrateNoteIndexUnlockedInState(st);
    if (isStale()) return [];
    const dirtyKeys = new Set<string>([...st.notePending, ...st.noteInFlight]);
    for (const k of dirtyKeys) {
      if (isStale()) return [];
      const rec = isValidNoteKey(k) ? st.noteCache.get(k) : undefined;
      if (rec) pushIfMatch(k, rec);
    }
    if (st.pendingReplaceNotes !== null) {
      for (const row of st.pendingReplaceNotes) {
        if (isStale()) return [];
        if (!dirtyKeys.has(row.key) && !st.pendingPreIndexDeletes.has(row.key)) pushIfMatch(row.key, row);
      }
    } else {
      const baseHitsLen = hits.length;
      await startTransport.runWithDbRetry(async (conn) => {
        hits.length = baseHitsLen;
        if (isStale()) return;
        await startTransport.iterateNotesIdb(conn, (row) => {
          if (!isValidNoteKey(row.key) || dirtyKeys.has(row.key) || st.pendingPreIndexDeletes.has(row.key)) return;
          pushIfMatch(row.key, row);
        }, () => !isStale());
      });
    }
  }
  if (isStale()) return [];
  hits.sort((a, b) => b.updatedAt - a.updatedAt);
  return hits.slice(0, maxHits);
}

async function exportAllNotesUnlockedInState(st: NoteRepoState): Promise<NotesMap> {
  const startEpoch = st.noteEpoch;
  const startTransport = st.ctx.getTransport();
  const isStale = (): boolean => startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport;
  if (st.ctx.getMode() === 'idb') {
    if (st.pendingReplaceNotes !== null) await st.ctx.flushCorePendingUnlocked();
    if (isStale()) return {};
    if (!st.noteIndexHydrated && st.pendingPreIndexDeletes.size > 0) await hydrateNoteIndexUnlockedInState(st);
    if (isStale()) return {};
    if (st.notePending.size > 0) await flushNotesNowUnlockedInState(st);
    if (isStale()) return {};
  }
  const out: NotesMap = {};
  if (st.ctx.getMode() !== 'idb') {
    for (const [k, rec] of st.noteCache.entries()) {
      const clean = sanitizeNote(k, rec);
      if (clean) out[clean.key] = clean;
    }
    return out;
  }
  const dirtyKeys = new Set<NoteKey>([...st.notePending, ...st.noteInFlight]);
  if (st.pendingReplaceNotes !== null) {
    for (const row of st.pendingReplaceNotes) {
      if (dirtyKeys.has(row.key) || st.pendingPreIndexDeletes.has(row.key)) continue;
      const clean = sanitizeNote(row.key, row);
      if (clean) out[clean.key] = clean;
    }
  } else {
    await startTransport.runWithDbRetry(async (conn) => {
      for (const k of typedKeys(out)) delete out[k];
      if (isStale()) return;
      await startTransport.iterateNotesIdb(conn, (row) => {
        if (!isValidNoteKey(row.key) || dirtyKeys.has(row.key) || st.pendingPreIndexDeletes.has(row.key)) return;
        const clean = sanitizeNote(row.key, row);
        if (clean) out[clean.key] = clean;
      }, () => !isStale());
    });
    if (isStale()) return {};
  }
  for (const k of dirtyKeys) {
    const rec = st.noteCache.get(k);
    const clean = rec ? sanitizeNote(k, rec) : null;
    if (clean) out[clean.key] = clean;
    else delete out[k];
  }
  for (const k of st.pendingPreIndexDeletes) delete out[k];
  return out;
}

async function reconcileRemoteFullNotesInState(st: NoteRepoState, opened: IDBDatabase | null): Promise<boolean> {
  const startEpoch = st.noteEpoch;
  const startTransport = st.ctx.getTransport();
  let notesChanged = false;
  let activeDb: IDBDatabase | null = opened || null;
  if (st.noteIndexHydrated) {
    try {
      const freshKeys = await startTransport.runWithDbRetry((conn) => {
        activeDb = conn;
        return startTransport.readNoteKeysIdb(conn);
      }, activeDb);
      if (startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport) return false;
      if (freshKeys) {
        if (freshKeys.length !== st.noteKeysIndex.size || freshKeys.some((k) => !st.noteKeysIndex.has(k))) notesChanged = true;
        st.noteKeysIndex.clear();
        for (const k of freshKeys) st.noteKeysIndex.add(k);
      }
    } catch (_err) {
      if (startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport) return false;
    }
  }
  for (const k of Array.from(st.noteCache.keys())) {
    if (startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport) return false;
    const prev = st.noteCache.get(k);
    let raw: unknown;
    try {
      raw = await startTransport.runWithDbRetry((conn) => {
        activeDb = conn;
        return startTransport.readNoteIdb(conn, k);
      }, activeDb);
    } catch (_err) {
      if (startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport) return false;
      continue;
    }
    if (startEpoch !== st.noteEpoch || st.ctx.getTransport() !== startTransport) return false;
    const clean = raw ? sanitizeNote(k, raw) : null;
    if (clean) {
      if (!prev || prev.updatedAt !== clean.updatedAt || prev.body !== clean.body) {
        st.noteCache.set(k, clean);
        notesChanged = true;
      }
    } else {
      st.noteCache.delete(k);
      st.noteKeysIndex.delete(k);
      notesChanged = true;
    }
  }
  st.loadedNoteKeys.clear();
  for (const k of st.noteCache.keys()) st.loadedNoteKeys.add(k);
  if (notesChanged) st.noteDataRev += 1;
  return notesChanged;
}

export function createNoteRepo(ctx: NoteRepoContext): { api: NoteRepo; internal: NoteRepoInternal } {
  const st = createInitialNoteRepoState(ctx);
  const ensureNoteLoaded = (key: NoteKey): Promise<NoteRecord | null> => {
    if (!isValidNoteKey(key)) return Promise.resolve(null);
    if (isNoteLoadedInState(st, key)) return Promise.resolve(getCachedNote(st, key));
    let p = st.noteLoadPromises.get(key);
    if (!p) {
      const created = ctx.getTransport().withStorageLock(() => loadSingleNoteUnlockedInState(st, key)).finally(() => {
        if (st.noteLoadPromises.get(key) === created) st.noteLoadPromises.delete(key);
      });
      st.noteLoadPromises.set(key, created);
      p = created;
    }
    return p;
  };

  const api: NoteRepo = {
    hasKey: (key) => hasNoteKeyInState(st, key),
    listKeys: () => getKnownNoteKeysInState(st),
    isIndexHydrated: () => st.noteIndexHydrated,
    isLoaded: (key) => isNoteLoadedInState(st, key),
    getCached: (key) => getCachedNote(st, key),
    getCacheSize: () => st.noteCache.size,
    getRev: () => st.noteDataRev,
    ensureIndex: () => ensureNoteIndexInState(st),
    load: ensureNoteLoaded,
    save: (key, body, immediate = false) => saveNoteInState(st, key, body, immediate),
    deleteMany: (keys) => deleteNotesInState(st, keys),
    flush: () => ctx.getTransport().withStorageLock(() => flushNotesNowUnlockedInState(st)),
    search: (rawQuery, limit = 12, shouldContinue = null) =>
      ctx.getTransport().withStorageLock(() => searchNotesUnlockedInState(st, rawQuery, limit, shouldContinue)),
    exportAll: () => ctx.getTransport().withStorageLock(() => exportAllNotesUnlockedInState(st)),
    reset: (rawNotes = null, markIndexHydrated = true) => resetNotesStoreState(st, rawNotes, markIndexHydrated),
    isPending: (k) => isValidNoteKey(k) && (st.notePending.has(k) || st.noteInFlight.has(k) || st.pendingPreIndexDeletes.has(k)),
    isWriteFailed: () => st.noteWriteFailed,
    setCommitListener: (fn) => {
      const prev = st.onNoteCommitted;
      const next = typeof fn === 'function' ? fn : null;
      st.onNoteCommitted = next;
      return () => { if (st.onNoteCommitted === next) st.onNoteCommitted = prev; };
    },
    setChangeListener: (fn) => {
      const prev = st.onNoteIndexChange;
      const next = typeof fn === 'function' ? fn : null;
      st.onNoteIndexChange = next;
      return () => { if (st.onNoteIndexChange === next) st.onNoteIndexChange = prev; };
    }
  };

  const internal: NoteRepoInternal = {
    hasUncommitted: () => hasUncommittedNotes(st),
    isBusy: () => st.noteInFlightBusy,
    getEpoch: () => st.noteEpoch,
    isWriteFailed: () => st.noteWriteFailed,
    clearDebounceTimer: () => { if (st.noteDebounceId !== null) { clearTimeout(st.noteDebounceId); st.noteDebounceId = null; } },
    clearInFlightForDispose: () => {
      if (st.noteDebounceId !== null) { clearTimeout(st.noteDebounceId); st.noteDebounceId = null; }
      st.noteEpoch += 1;
      st.noteIndexPromise = null;
      st.noteLoadPromises.clear();
      st.noteInFlight.clear();
      st.noteInFlightBusy = false;
      st.activeFlushToken = 0;
      st.noteRetryCount = 0;
    },
    scheduleRetryFlush: () => scheduleBoundedNoteRetryInState(st),
    markUnavailable: () => { st.notePending.clear(); st.pendingPreIndexDeletes.clear(); st.noteIndexHydrated = true; },
    stageReplaceNotes: (list) => { st.pendingReplaceNotes = list; },
    takeInFlightReplaceNotes: (isReplaceAll) => {
      st.inFlightReplaceNotes = isReplaceAll ? st.pendingReplaceNotes : null;
      if (isReplaceAll) st.pendingReplaceNotes = null;
      return st.inFlightReplaceNotes;
    },
    completeInFlightReplaceNotes: (committedReplaceAll, targetNoteEpoch) => {
      const committedWithNotes = committedReplaceAll && st.inFlightReplaceNotes !== null;
      st.inFlightReplaceNotes = null;
      if (committedWithNotes && targetNoteEpoch === st.noteEpoch && !hasUncommittedNotes(st)) {
        st.noteWriteFailed = false;
      }
    },
    failInFlightReplaceNotes: (failedReplaceAll) => {
      if (failedReplaceAll && st.inFlightReplaceNotes !== null && st.pendingReplaceNotes === null) {
        st.pendingReplaceNotes = st.inFlightReplaceNotes;
      }
      st.inFlightReplaceNotes = null;
    },
    applyRemoteNotePatch: (notePairs) => {
      if (notePairs.length > 0) st.noteDataRev += 1;
      for (const [k, rec] of notePairs) {
        if (!isValidNoteKey(k)) continue;
        setCachedNote(st, k, rec ? sanitizeNote(k, rec) : null);
      }
    },
    reconcileRemoteFullNotes: (opened) => reconcileRemoteFullNotesInState(st, opened),
    resetForScopeSwitch: () => {
      st.noteInFlight.clear();
      st.inFlightReplaceNotes = null;
      st.noteIndexPromise = null;
      st.noteInFlightBusy = false;
      st.activeFlushToken = 0;
      resetNotesStoreState(st, null, false);
    }
  };

  return { api, internal };
}
