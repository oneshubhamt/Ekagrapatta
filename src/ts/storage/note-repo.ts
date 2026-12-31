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


export function createNoteRepo(ctx: NoteRepoContext): { api: NoteRepo; internal: NoteRepoInternal } {
  const {
    getTransport,
    getMode,
    isHydrated,
    isReadOnlyMode,
    notifyReadOnly,
    flushCorePendingUnlocked,
    getIdleStatus,
    setStatus,
    emitNotice,
    hasUncommittedCore,
    getLastBroadcastSeq,
    broadcastCommit,
    getNotesUpdatedAt,
    setNotesUpdatedAt,
    onNotesWriteIdle
  } = ctx;

  let noteIndexHydrated = false;
  let noteIndexPromise: Promise<boolean> | null = null;
  const noteCache = new Map<NoteKey, NoteRecord>();
  const noteKeysIndex = new Set<NoteKey>();
  const loadedNoteKeys = new Set<NoteKey>();
  const noteLoadPromises = new Map<NoteKey, Promise<NoteRecord | null>>();
  let pendingReplaceNotes: NoteRecord[] | null = null;
  let inFlightReplaceNotes: NoteRecord[] | null = null;

  const MAX_NOTE_AUTO_RETRIES = 3;
  let noteDebounceId: ReturnType<typeof setTimeout> | null = null;
  let noteInFlightBusy = false;
  let noteRetryCount = 0;
  let nextFlushToken = 0;
  let activeFlushToken = 0;
  let noteEpoch = 0;
  let noteDataRev = 0;
  let noteWriteFailed = false;
  const notePending = new Set<NoteKey>();
  const noteInFlight = new Set<NoteKey>();
  const pendingPreIndexDeletes = new Set<NoteKey>();
  let onNoteIndexChange: (() => void) | null = null;
  let onNoteCommitted: ((keys: NoteKey[], ok: boolean) => void) | null = null;

  const hasUncommittedNotes = (): boolean =>
    notePending.size > 0 || noteInFlight.size > 0 || pendingPreIndexDeletes.size > 0;

  function evictNoteCacheIfNeeded(): void {
    if (getMode() !== 'idb' || noteCache.size <= NOTE_CACHE_MAX) return;
    for (const k of noteCache.keys()) {
      if (noteCache.size <= NOTE_CACHE_MAX) break;
      if (notePending.has(k) || noteInFlight.has(k)) continue;
      noteCache.delete(k);
      loadedNoteKeys.delete(k);
    }
  }

  function setCachedNote(key: NoteKey, rec: NoteRecord | null): void {
    if (rec && rec.body && rec.body.trim()) {
      noteCache.delete(key);
      noteCache.set(key, rec);
      noteKeysIndex.add(key);
      loadedNoteKeys.add(key);
      evictNoteCacheIfNeeded();
    } else {
      noteCache.delete(key);
      noteKeysIndex.delete(key);
      if (notePending.has(key) || noteInFlight.has(key) || !noteIndexHydrated) loadedNoteKeys.add(key);
      else loadedNoteKeys.delete(key);
    }
  }

  function getCachedNote(key: NoteKey): NoteRecord | null {
    if (!isValidNoteKey(key)) return null;
    const rec = noteCache.get(key);
    if (!rec) return null;
    noteCache.delete(key);
    noteCache.set(key, rec);
    return rec;
  }

  function resetNotesStore(rawNotes: unknown = null, markIndexHydrated = true): NotesMap {
    if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; }
    noteEpoch += 1;
    noteDataRev += 1;
    noteWriteFailed = false;
    noteRetryCount = 0;
    noteIndexPromise = null;
    noteInFlight.clear();
    noteInFlightBusy = false;
    activeFlushToken = 0;
    noteCache.clear();
    noteKeysIndex.clear();
    loadedNoteKeys.clear();
    noteLoadPromises.clear();
    notePending.clear();
    pendingPreIndexDeletes.clear();
    pendingReplaceNotes = null;
    noteIndexHydrated = Boolean(markIndexHydrated);
    if (rawNotes && typeof rawNotes === 'object') {
      const cleanMap = sanitizeNotes(rawNotes);
      const entries = typedValues(cleanMap);
      for (const rec of entries) noteKeysIndex.add(rec.key);
      const toCache = getMode() === 'idb'
        ? entries.slice().sort((a, b) => (b.updatedAt - a.updatedAt)).slice(0, NOTE_CACHE_MAX)
        : entries;
      for (const rec of toCache) {
        noteCache.set(rec.key, rec);
        loadedNoteKeys.add(rec.key);
      }
      return cleanMap;
    }
    return {};
  }

  async function flushNotesNowUnlocked(): Promise<boolean> {
    if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; }
    if (!isHydrated() || getMode() !== 'idb' || !noteIndexHydrated) return false;
    if (notePending.size === 0) return true;
    if (noteInFlightBusy) return false;

    const startEpoch = noteEpoch;
    if (pendingReplaceNotes !== null) {
      const coreOk = await flushCorePendingUnlocked();
      if (startEpoch !== noteEpoch) return false;
      if (!coreOk || pendingReplaceNotes !== null) {
        noteWriteFailed = true;
        setStatus('Storage: IndexedDB Note Save Retry Queued', true);
        if (onNoteCommitted) onNoteCommitted(Array.from(notePending), false);
        scheduleBoundedNoteRetry();
        return false;
      }
      if (!isHydrated() || getMode() !== 'idb' || !noteIndexHydrated || notePending.size === 0) return true;
    }

    const startTransport = getTransport();
    const myFlushToken = ++nextFlushToken;
    const releaseStaleFlush = (): false => {
      if (getTransport() === startTransport && activeFlushToken === myFlushToken) {
        noteInFlight.clear();
        noteInFlightBusy = false;
        activeFlushToken = 0;
      }
      return false;
    };
    noteInFlightBusy = true;
    activeFlushToken = myFlushToken;
    let activeDb: IDBDatabase | null = null;
    try {
      activeDb = await startTransport.ensureDb();
    } catch (err) {
      if (startEpoch !== noteEpoch || getTransport() !== startTransport) return releaseStaleFlush();
      recordDiagnostic('notes', 'note-ensure-db', err);
      noteInFlightBusy = false;
      activeFlushToken = 0;
      noteWriteFailed = true;
      setStatus('Storage: IndexedDB Note Save Retry Queued', true);
      if (onNoteCommitted) onNoteCommitted(Array.from(notePending), false);
      scheduleBoundedNoteRetry();
      return false;
    }

    if (startEpoch !== noteEpoch || getTransport() !== startTransport) {
      return releaseStaleFlush();
    }

    const keys = Array.from(notePending);
    keys.forEach((k) => noteInFlight.add(k));
    notePending.clear();

    const ops: NoteWriteOp[] = keys.map((k) => {
      const rec = noteCache.get(k);
      return { key: k, rec: (rec && rec.body && rec.body.trim()) ? { key: rec.key, body: rec.body, updatedAt: rec.updatedAt } : null };
    });

    const maxOpTs = ops.reduce((m, op) => Math.max(m, Number(op.rec?.updatedAt) || 0), 0);
    const minNotesUpdatedAt = Math.max(Date.now(), maxOpTs, (Number(getNotesUpdatedAt()) || 0) + 1);
    try {
      const committedNotesTs = await startTransport.runWithDbRetry(
        (conn) => startTransport.commitNotesIdb(conn, ops, minNotesUpdatedAt, getLastBroadcastSeq()),
        activeDb
      );
      if (startEpoch !== noteEpoch || getTransport() !== startTransport) {
        return releaseStaleFlush();
      }
      noteInFlight.clear();
      noteInFlightBusy = false;
      activeFlushToken = 0;
      noteRetryCount = 0;

      setNotesUpdatedAt(Math.max(Number(getNotesUpdatedAt()) || 0, committedNotesTs));
      noteWriteFailed = false;
      for (const k of keys) {
        if (!noteCache.has(k) && !notePending.has(k) && noteIndexHydrated) loadedNoteKeys.delete(k);
      }
      evictNoteCacheIfNeeded();
      const seq = getLastBroadcastSeq();
      broadcastCommit('notes', { replaceAll: false, config: false, workspace: false, local: false, notes: keys }, seq, seq);
      if (onNoteCommitted) onNoteCommitted(keys, true);
      if (notePending.size > 0) return flushNotesNowUnlocked();
      if (!hasUncommittedCore()) setStatus(getIdleStatus(), false);
      if (onNotesWriteIdle) onNotesWriteIdle();
      return true;
    } catch (err) {
      startTransport.resetDbIfClosed(activeDb, err);
      if (startEpoch !== noteEpoch || getTransport() !== startTransport) return releaseStaleFlush();
      recordDiagnostic('notes', 'note-commit-failed', err);
      noteInFlight.clear();
      noteInFlightBusy = false;
      activeFlushToken = 0;
      keys.forEach((k) => notePending.add(k));
      noteWriteFailed = true;
      setStatus('Storage: IndexedDB Note Save Retry Queued', true);
      if (onNoteCommitted) onNoteCommitted(keys, false);
      scheduleBoundedNoteRetry();
      return false;
    }
  }
  const flushNotesNow = (): Promise<boolean> => getTransport().withStorageLock(() => flushNotesNowUnlocked());

  function scheduleBoundedNoteRetry(): void {
    if (noteDebounceId !== null || noteInFlightBusy || noteRetryCount >= MAX_NOTE_AUTO_RETRIES || !isHydrated() || getMode() !== 'idb' || isReadOnlyMode() || !hasUncommittedNotes()) return;
    const delayMs = 1500 * (2 ** noteRetryCount);
    noteRetryCount += 1;
    noteDebounceId = setTimeout(() => {
      noteDebounceId = null;
      if (!isHydrated() || getMode() !== 'idb' || isReadOnlyMode() || !hasUncommittedNotes()) return;
      if (noteIndexHydrated) void flushNotesNow();
      else void ensureNoteIndex();
    }, delayMs);
  }

  async function hydrateNoteIndexUnlocked(): Promise<boolean> {
    if (noteIndexHydrated || getMode() !== 'idb') {
      if (getMode() !== 'init') noteIndexHydrated = true;
      return true;
    }
    const startEpoch = noteEpoch;
    const startTransport = getTransport();
    try {
      const keys = await startTransport.runWithDbRetry((conn) => startTransport.readNoteKeysIdb(conn));
      if (startEpoch !== noteEpoch || getTransport() !== startTransport || noteIndexHydrated) return true;

      const diskKeySet = new Set<NoteKey>(keys);
      noteKeysIndex.clear();
      for (const k of keys) {
        if (!notePending.has(k) && !noteInFlight.has(k)) noteKeysIndex.add(k);
      }
      const absentPreIndexDeletes: NoteKey[] = [];
      if (pendingPreIndexDeletes.size > 0) {
        for (const k of pendingPreIndexDeletes) {
          if (diskKeySet.has(k)) {
            noteKeysIndex.delete(k);
            noteCache.delete(k);
            loadedNoteKeys.add(k);
            notePending.add(k);
          } else {
            absentPreIndexDeletes.push(k);
          }
        }
        pendingPreIndexDeletes.clear();
      }
      const droppedOverCap: NoteKey[] = [];
      const pendingKeys = Array.from(new Set<NoteKey>([...notePending, ...noteInFlight]));
      let liveCount = noteKeysIndex.size;
      // Reserve slots for edits/deletes of keys that already exist on disk before admitting brand-new keys.
      for (const k of pendingKeys) {
        if (!diskKeySet.has(k)) continue;
        if (noteCache.get(k)?.body?.trim()) {
          if (!noteKeysIndex.has(k)) liveCount += 1;
          noteKeysIndex.add(k);
        } else if (noteKeysIndex.delete(k)) {
          liveCount = Math.max(0, liveCount - 1);
        }
      }
      for (const k of pendingKeys) {
        if (diskKeySet.has(k)) continue;
        if (noteCache.get(k)?.body?.trim()) {
          if (!noteKeysIndex.has(k) && liveCount >= MAX_NOTES && notePending.has(k) && !noteInFlight.has(k)) {
            notePending.delete(k);
            noteCache.delete(k);
            loadedNoteKeys.delete(k);
            droppedOverCap.push(k);
          } else {
            if (!noteKeysIndex.has(k)) liveCount += 1;
            noteKeysIndex.add(k);
          }
        } else if (noteKeysIndex.delete(k)) {
          liveCount = Math.max(0, liveCount - 1);
        }
      }
      noteIndexHydrated = true;
      if (absentPreIndexDeletes.length > 0 && onNoteCommitted) {
        onNoteCommitted(absentPreIndexDeletes, true);
      }
      if (droppedOverCap.length > 0) {
        noteDataRev += 1;
        if (emitNotice) emitNotice(`Note limit of ${MAX_NOTES} reached — delete an older note before creating a new one.`);
        if (onNoteCommitted) onNoteCommitted(droppedOverCap, false);
      }

      let flushOk = true;
      if (notePending.size > 0) flushOk = await flushNotesNowUnlocked();
      else if ((absentPreIndexDeletes.length > 0 || droppedOverCap.length > 0) && !hasUncommittedNotes() && onNotesWriteIdle) {
        onNotesWriteIdle();
      }
      if (onNoteIndexChange) onNoteIndexChange();
      return flushOk;
    } catch (err) {
      if (startEpoch === noteEpoch && getTransport() === startTransport) {
        recordDiagnostic('notes', 'note-index-hydrate', err);
        if (notePending.size > 0 || pendingPreIndexDeletes.size > 0) {
          noteWriteFailed = true;
          setStatus('Storage: IndexedDB Note Save Retry Queued', true);
          if (onNoteCommitted && notePending.size > 0) onNoteCommitted(Array.from(notePending), false);
          scheduleBoundedNoteRetry();
        }
      }
      return false;
    }
  }

  function ensureNoteIndex(): Promise<boolean> {
    if (noteIndexHydrated || getMode() !== 'idb') {
      if (getMode() !== 'init') noteIndexHydrated = true;
      return Promise.resolve(true);
    }
    if (!noteIndexPromise) {
      const created = getTransport().withStorageLock(hydrateNoteIndexUnlocked).finally(() => {
        if (noteIndexPromise === created) noteIndexPromise = null;
      });
      noteIndexPromise = created;
    }
    return noteIndexPromise;
  }

  function saveNote(key: NoteKey, body: string, immediate = false): boolean {
    if (!isValidNoteKey(key)) return false;
    if (isReadOnlyMode()) { notifyReadOnly(); return false; }
    const curMode = getMode();
    if (curMode === 'init') return false;
    const cleanBody = String(body || '').slice(0, NOTE_MAX_CHARS);
    const hasContent = Boolean(cleanBody.trim());
    const now = Date.now();

    if (!hasContent && curMode === 'idb') {
      if (noteIndexHydrated) {
        if (!noteKeysIndex.has(key) && !noteCache.has(key) && !notePending.has(key) && !noteInFlight.has(key)) {
          if (onNoteCommitted) onNoteCommitted([key], true);
          return true;
        }
      } else if (!noteCache.has(key) && !notePending.has(key) && !noteInFlight.has(key)) {
        pendingPreIndexDeletes.add(key);
        noteRetryCount = 0;
        noteDataRev += 1;
        if (isHydrated()) void ensureNoteIndex();
        return true;
      }
    }

    if (hasContent && !hasNoteKey(key) && (noteIndexHydrated || curMode !== 'idb') && noteKeysIndex.size >= MAX_NOTES) {
      if (emitNotice) emitNotice(`Note limit of ${MAX_NOTES} reached — delete an older note before creating a new one.`);
      return false;
    }

    pendingPreIndexDeletes.delete(key);
    if (curMode === 'idb') {
      notePending.add(key);
      noteRetryCount = 0;
    }
    setCachedNote(key, hasContent ? { key, body: cleanBody, updatedAt: now } : null);
    noteDataRev += 1;

    if (curMode !== 'idb') {
      setNotesUpdatedAt(Math.max(now, (Number(getNotesUpdatedAt()) || 0) + 1));
      if (onNoteCommitted) onNoteCommitted([key], true);
      return true;
    }

    const kickNotesFlush = (): void => {
      if (!isHydrated() || getMode() !== 'idb') return;
      if (noteIndexHydrated) void flushNotesNow();
      else void ensureNoteIndex();
    };
    if (immediate) {
      kickNotesFlush();
    } else {
      if (noteDebounceId !== null) clearTimeout(noteDebounceId);
      noteDebounceId = setTimeout(() => {
        noteDebounceId = null;
        if (notePending.size > 0) kickNotesFlush();
      }, NOTE_DEBOUNCE_MS);
    }
    return true;
  }

  function hasNoteKey(key: NoteKey): boolean {
    if (!isValidNoteKey(key)) return false;
    if (noteCache.get(key)?.body?.trim()) return true;
    return getMode() === 'idb' && noteIndexHydrated && noteKeysIndex.has(key) && !loadedNoteKeys.has(key);
  }

  function getKnownNoteKeys(): NoteKey[] {
    const out = new Set<NoteKey>();
    for (const [k, rec] of noteCache.entries()) {
      if (rec && rec.body && rec.body.trim()) out.add(k);
    }
    if (getMode() === 'idb' && noteIndexHydrated) {
      for (const k of noteKeysIndex) {
        if (!loadedNoteKeys.has(k)) out.add(k);
      }
    }
    return Array.from(out);
  }

  function isNoteLoaded(key: NoteKey): boolean {
    if (!isValidNoteKey(key)) return true;
    if (getMode() !== 'idb') return true;
    if (loadedNoteKeys.has(key) || notePending.has(key) || noteInFlight.has(key)) return true;
    if (noteCache.get(key)?.body?.trim()) return true;
    return noteIndexHydrated && !noteKeysIndex.has(key);
  }

  function deleteNotes(keys: readonly NoteKey[]): void {
    if (isReadOnlyMode()) { notifyReadOnly(); return; }
    if (getMode() === 'init') return;
    if (getMode() === 'idb' && !noteIndexHydrated) {
      let queued = false;
      for (const k of keys) {
        if (!isValidNoteKey(k)) continue;
        if (noteCache.has(k) || notePending.has(k) || noteInFlight.has(k)) {
          saveNote(k, '', true);
        } else {
          pendingPreIndexDeletes.add(k);
          queued = true;
        }
      }
      if (queued) {
        noteDataRev += 1;
        if (isHydrated()) void ensureNoteIndex();
      }
      return;
    }
    for (const k of keys) {
      if (isValidNoteKey(k) && hasNoteKey(k)) saveNote(k, '', true);
    }
  }

  async function loadSingleNoteUnlocked(key: NoteKey): Promise<NoteRecord | null> {
    if (isNoteLoaded(key)) return getCachedNote(key);
    const startEpoch = noteEpoch;
    const startTransport = getTransport();
    if (pendingReplaceNotes !== null) {
      await flushCorePendingUnlocked();
      if (startEpoch !== noteEpoch || getTransport() !== startTransport) return null;
      if (isNoteLoaded(key)) return getCachedNote(key);
      if (pendingReplaceNotes !== null) {
        const queued = pendingReplaceNotes.find((r) => r && r.key === key) || null;
        const cleanQueued = queued ? sanitizeNote(key, queued) : null;
        setCachedNote(key, cleanQueued);
        if (onNoteIndexChange) onNoteIndexChange();
        return cleanQueued;
      }
    }
    if (!noteIndexHydrated) {
      await hydrateNoteIndexUnlocked();
      if (startEpoch !== noteEpoch || getTransport() !== startTransport) return null;
      if (isNoteLoaded(key)) return getCachedNote(key);
    }
    try {
      const raw = await startTransport.runWithDbRetry((conn) => startTransport.readNoteIdb(conn, key));
      if (startEpoch !== noteEpoch || getTransport() !== startTransport) return null;
      if (isNoteLoaded(key)) return getCachedNote(key);
      const clean = raw ? sanitizeNote(key, raw) : null;
      setCachedNote(key, clean);
      if (onNoteIndexChange) onNoteIndexChange();
      return clean;
    } catch (err) {
      if (startEpoch === noteEpoch && getTransport() === startTransport) {
        recordDiagnostic('notes', 'note-load-failed', err);
      }
      return null;
    }
  }

  function ensureNoteLoaded(key: NoteKey): Promise<NoteRecord | null> {
    if (!isValidNoteKey(key)) return Promise.resolve(null);
    if (isNoteLoaded(key)) return Promise.resolve(getCachedNote(key));
    let p = noteLoadPromises.get(key);
    if (!p) {
      const created = getTransport().withStorageLock(() => loadSingleNoteUnlocked(key)).finally(() => {
        if (noteLoadPromises.get(key) === created) noteLoadPromises.delete(key);
      });
      noteLoadPromises.set(key, created);
      p = created;
    }
    return p;
  }

  async function searchNotesUnlocked(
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

    const startEpoch = noteEpoch;
    const startTransport = getTransport();
    const isStale = (): boolean =>
      startEpoch !== noteEpoch || getTransport() !== startTransport || Boolean(shouldContinue && !shouldContinue());

    if (getMode() !== 'idb') {
      for (const [k, rec] of noteCache.entries()) {
        if (isStale()) return [];
        pushIfMatch(k, rec);
      }
    } else {
      if (pendingReplaceNotes !== null) await flushCorePendingUnlocked();
      if (isStale()) return [];
      if (!noteIndexHydrated && pendingPreIndexDeletes.size > 0) await hydrateNoteIndexUnlocked();
      if (isStale()) return [];
      const dirtyKeys = new Set<string>([...notePending, ...noteInFlight]);
      for (const k of dirtyKeys) {
        if (isStale()) return [];
        const rec = isValidNoteKey(k) ? noteCache.get(k) : undefined;
        if (rec) pushIfMatch(k, rec);
      }
      if (pendingReplaceNotes !== null) {
        for (const row of pendingReplaceNotes) {
          if (isStale()) return [];
          if (!dirtyKeys.has(row.key) && !pendingPreIndexDeletes.has(row.key)) pushIfMatch(row.key, row);
        }
      } else {
        const baseHitsLen = hits.length;
        await startTransport.runWithDbRetry(async (conn) => {
          hits.length = baseHitsLen;
          if (isStale()) return;
          await startTransport.iterateNotesIdb(conn, (row) => {
            if (!isValidNoteKey(row.key) || dirtyKeys.has(row.key) || pendingPreIndexDeletes.has(row.key)) return;
            pushIfMatch(row.key, row);
          }, () => !isStale());
        });
      }
    }
    if (isStale()) return [];
    hits.sort((a, b) => b.updatedAt - a.updatedAt);
    return hits.slice(0, maxHits);
  }
  const searchNotes = (
    rawQuery: string,
    limit = 12,
    shouldContinue: (() => boolean) | null = null
  ): Promise<NoteSearchHit[]> => getTransport().withStorageLock(() => searchNotesUnlocked(rawQuery, limit, shouldContinue));

  async function exportAllNotesUnlocked(): Promise<NotesMap> {
    const startEpoch = noteEpoch;
    const startTransport = getTransport();
    const isStale = (): boolean => startEpoch !== noteEpoch || getTransport() !== startTransport;
    if (getMode() === 'idb') {
      if (pendingReplaceNotes !== null) await flushCorePendingUnlocked();
      if (isStale()) return {};
      if (!noteIndexHydrated && pendingPreIndexDeletes.size > 0) await hydrateNoteIndexUnlocked();
      if (isStale()) return {};
      if (notePending.size > 0) await flushNotesNowUnlocked();
      if (isStale()) return {};
    }
    const out: NotesMap = {};
    if (getMode() !== 'idb') {
      for (const [k, rec] of noteCache.entries()) {
        const clean = sanitizeNote(k, rec);
        if (clean) out[clean.key] = clean;
      }
      return out;
    }
    const dirtyKeys = new Set<NoteKey>([...notePending, ...noteInFlight]);
    if (pendingReplaceNotes !== null) {
      for (const row of pendingReplaceNotes) {
        if (dirtyKeys.has(row.key) || pendingPreIndexDeletes.has(row.key)) continue;
        const clean = sanitizeNote(row.key, row);
        if (clean) out[clean.key] = clean;
      }
    } else {
      await startTransport.runWithDbRetry(async (conn) => {
        for (const k of typedKeys(out)) delete out[k];
        if (isStale()) return;
        await startTransport.iterateNotesIdb(conn, (row) => {
          if (!isValidNoteKey(row.key) || dirtyKeys.has(row.key) || pendingPreIndexDeletes.has(row.key)) return;
          const clean = sanitizeNote(row.key, row);
          if (clean) out[clean.key] = clean;
        }, () => !isStale());
      });
      if (isStale()) return {};
    }
    for (const k of dirtyKeys) {
      const rec = noteCache.get(k);
      const clean = rec ? sanitizeNote(k, rec) : null;
      if (clean) out[clean.key] = clean;
      else delete out[k];
    }
    for (const k of pendingPreIndexDeletes) delete out[k];
    return out;
  }
  const exportAllNotes = (): Promise<NotesMap> =>
    getTransport().withStorageLock(() => exportAllNotesUnlocked());

  async function reconcileRemoteFullNotes(opened: IDBDatabase | null): Promise<boolean> {
    const startEpoch = noteEpoch;
    const startTransport = getTransport();
    let notesChanged = false;
    let activeDb: IDBDatabase | null = opened || null;
    if (noteIndexHydrated) {
      try {
        const freshKeys = await startTransport.runWithDbRetry((conn) => {
          activeDb = conn;
          return startTransport.readNoteKeysIdb(conn);
        }, activeDb);
        if (startEpoch !== noteEpoch || getTransport() !== startTransport) return false;
        if (freshKeys) {
          if (freshKeys.length !== noteKeysIndex.size || freshKeys.some((k) => !noteKeysIndex.has(k))) notesChanged = true;
          noteKeysIndex.clear();
          for (const k of freshKeys) noteKeysIndex.add(k);
        }
      } catch (_err) {
        if (startEpoch !== noteEpoch || getTransport() !== startTransport) return false;
      }
    }
    for (const k of Array.from(noteCache.keys())) {
      if (startEpoch !== noteEpoch || getTransport() !== startTransport) return false;
      const prev = noteCache.get(k);
      let raw: unknown;
      try {
        raw = await startTransport.runWithDbRetry((conn) => {
          activeDb = conn;
          return startTransport.readNoteIdb(conn, k);
        }, activeDb);
      } catch (_err) {
        if (startEpoch !== noteEpoch || getTransport() !== startTransport) return false;
        continue;
      }
      if (startEpoch !== noteEpoch || getTransport() !== startTransport) return false;
      const clean = raw ? sanitizeNote(k, raw) : null;
      if (clean) {
        if (!prev || prev.updatedAt !== clean.updatedAt || prev.body !== clean.body) {
          noteCache.set(k, clean);
          notesChanged = true;
        }
      } else {
        noteCache.delete(k);
        noteKeysIndex.delete(k);
        notesChanged = true;
      }
    }
    loadedNoteKeys.clear();
    for (const k of noteCache.keys()) loadedNoteKeys.add(k);
    if (notesChanged) noteDataRev += 1;
    return notesChanged;
  }

  const api: NoteRepo = {
    hasKey: hasNoteKey,
    listKeys: getKnownNoteKeys,
    isIndexHydrated: () => noteIndexHydrated,
    isLoaded: isNoteLoaded,
    getCached: getCachedNote,
    getCacheSize: () => noteCache.size,
    getRev: () => noteDataRev,
    ensureIndex: ensureNoteIndex,
    load: ensureNoteLoaded,
    save: saveNote,
    deleteMany: deleteNotes,
    flush: flushNotesNow,
    search: searchNotes,
    exportAll: exportAllNotes,
    reset: resetNotesStore,
    isPending: (k) => isValidNoteKey(k) && (notePending.has(k) || noteInFlight.has(k) || pendingPreIndexDeletes.has(k)),
    isWriteFailed: () => noteWriteFailed,
    setCommitListener: (fn) => {
      const prev = onNoteCommitted;
      const next = typeof fn === 'function' ? fn : null;
      onNoteCommitted = next;
      return () => { if (onNoteCommitted === next) onNoteCommitted = prev; };
    },
    setChangeListener: (fn) => {
      const prev = onNoteIndexChange;
      const next = typeof fn === 'function' ? fn : null;
      onNoteIndexChange = next;
      return () => { if (onNoteIndexChange === next) onNoteIndexChange = prev; };
    }
  };

  const internal: NoteRepoInternal = {
    hasUncommitted: hasUncommittedNotes,
    isBusy: () => noteInFlightBusy,
    getEpoch: () => noteEpoch,
    isWriteFailed: () => noteWriteFailed,
    clearDebounceTimer: () => { if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; } },
    clearInFlightForDispose: () => {
      if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; }
      noteEpoch += 1;
      noteIndexPromise = null;
      noteLoadPromises.clear();
      noteInFlight.clear();
      noteInFlightBusy = false;
      activeFlushToken = 0;
      noteRetryCount = 0;
    },
    scheduleRetryFlush: scheduleBoundedNoteRetry,
    markUnavailable: () => { notePending.clear(); pendingPreIndexDeletes.clear(); noteIndexHydrated = true; },
    stageReplaceNotes: (list) => { pendingReplaceNotes = list; },
    takeInFlightReplaceNotes: (isReplaceAll) => {
      inFlightReplaceNotes = isReplaceAll ? pendingReplaceNotes : null;
      if (isReplaceAll) pendingReplaceNotes = null;
      return inFlightReplaceNotes;
    },
    completeInFlightReplaceNotes: (committedReplaceAll, targetNoteEpoch) => {
      const committedWithNotes = committedReplaceAll && inFlightReplaceNotes !== null;
      inFlightReplaceNotes = null;
      if (committedWithNotes && targetNoteEpoch === noteEpoch && !hasUncommittedNotes()) {
        noteWriteFailed = false;
      }
    },
    failInFlightReplaceNotes: (failedReplaceAll) => {
      if (failedReplaceAll && inFlightReplaceNotes !== null && pendingReplaceNotes === null) {
        pendingReplaceNotes = inFlightReplaceNotes;
      }
      inFlightReplaceNotes = null;
    },
    applyRemoteNotePatch: (notePairs) => {
      if (notePairs.length > 0) noteDataRev += 1;
      for (const [k, rec] of notePairs) {
        if (!isValidNoteKey(k)) continue;
        const cleanNote = rec ? sanitizeNote(k, rec) : null;
        setCachedNote(k, cleanNote);
      }
    },
    reconcileRemoteFullNotes,
    resetForScopeSwitch: () => {
      noteInFlight.clear();
      inFlightReplaceNotes = null;
      noteIndexPromise = null;
      noteInFlightBusy = false;
      activeFlushToken = 0;
      resetNotesStore(null, false);
    }
  };

  return { api, internal };
}
