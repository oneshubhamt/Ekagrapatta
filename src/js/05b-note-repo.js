/* =========================================================================
 * 3B. NOTE REPOSITORY (BOUNDED 32-ENTRY LRU CACHE + STREAMING CURSOR)
 * ========================================================================= */
function createNoteRepo(ctx) {
  const {
    transport,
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
  let noteIndexPromise = null;
  const noteCache = new Map();
  const noteKeysIndex = new Set();
  const loadedNoteKeys = new Set();
  const noteLoadPromises = new Map();
  let pendingReplaceNotes = null;
  let inFlightReplaceNotes = null;

  let noteDebounceId = null;
  let noteInFlightBusy = false;
  let noteEpoch = 0;
  let noteDataRev = 0;
  let noteWriteFailed = false;
  const notePending = new Set();
  const noteInFlight = new Set();
  const pendingPreIndexDeletes = new Set();
  let onNoteIndexChange = null;
  let onNoteCommitted = null;

  const hasUncommittedNotes = () => notePending.size > 0 || noteInFlight.size > 0 || pendingPreIndexDeletes.size > 0;

  function evictNoteCacheIfNeeded() {
    if (getMode() !== 'idb' || noteCache.size <= NOTE_CACHE_MAX) return;
    for (const k of noteCache.keys()) {
      if (noteCache.size <= NOTE_CACHE_MAX) break;
      if (notePending.has(k) || noteInFlight.has(k)) continue;
      noteCache.delete(k);
      loadedNoteKeys.delete(k);
    }
  }

  function setCachedNote(key, rec) {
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

  function getCachedNote(key) {
    if (!isValidNoteKey(key)) return null;
    const rec = noteCache.get(key);
    if (!rec) return null;
    noteCache.delete(key);
    noteCache.set(key, rec);
    return rec;
  }

  function resetNotesStore(rawNotes = null, markIndexHydrated = true) {
    if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; }
    noteEpoch += 1;
    noteDataRev += 1;
    noteWriteFailed = false;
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
      const entries = Object.values(cleanMap);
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

  async function flushNotesNowUnlocked() {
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
        return false;
      }
      if (!isHydrated() || getMode() !== 'idb' || !noteIndexHydrated || notePending.size === 0) return true;
    }

    noteInFlightBusy = true;
    let activeDb = null;
    try {
      activeDb = await transport.ensureDb();
    } catch (_err) {
      noteInFlightBusy = false;
      noteWriteFailed = true;
      setStatus('Storage: IndexedDB Note Save Retry Queued', true);
      if (onNoteCommitted) onNoteCommitted(Array.from(notePending), false);
      return false;
    }

    if (startEpoch !== noteEpoch) {
      noteInFlightBusy = false;
      return false;
    }

    const keys = Array.from(notePending);
    keys.forEach((k) => noteInFlight.add(k));
    notePending.clear();

    const ops = keys.map((k) => {
      const rec = noteCache.get(k);
      return { key: k, rec: (rec && rec.body && rec.body.trim()) ? { key: rec.key, body: rec.body, updatedAt: rec.updatedAt } : null };
    });

    const maxOpTs = ops.reduce((m, op) => Math.max(m, Number(op.rec?.updatedAt) || 0), 0);
    const minNotesUpdatedAt = Math.max(Date.now(), maxOpTs, (Number(getNotesUpdatedAt()) || 0) + 1);
    try {
      const committedNotesTs = await transport.runWithDbRetry(
        (conn) => transport.commitNotesIdb(conn, ops, minNotesUpdatedAt, getLastBroadcastSeq()),
        activeDb
      );
      noteInFlight.clear();
      noteInFlightBusy = false;

      if (startEpoch !== noteEpoch) {
        if (notePending.size > 0) return flushNotesNowUnlocked();
        return false;
      }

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
      transport.resetDbIfClosed(activeDb, err);
      noteInFlight.clear();
      noteInFlightBusy = false;
      if (startEpoch !== noteEpoch) return false;
      keys.forEach((k) => notePending.add(k));
      noteWriteFailed = true;
      setStatus('Storage: IndexedDB Note Save Retry Queued', true);
      if (onNoteCommitted) onNoteCommitted(keys, false);
      return false;
    }
  }
  const flushNotesNow = () => transport.withStorageLock(() => flushNotesNowUnlocked());

  async function hydrateNoteIndexUnlocked() {
    if (noteIndexHydrated || getMode() !== 'idb') {
      if (getMode() !== 'init') noteIndexHydrated = true;
      return true;
    }
    const startEpoch = noteEpoch;
    try {
      const keys = await transport.runWithDbRetry((conn) => transport.readNoteKeysIdb(conn));
      if (startEpoch !== noteEpoch || noteIndexHydrated) return true;

      const diskKeySet = new Set(keys);
      noteKeysIndex.clear();
      for (const k of keys) {
        if (!notePending.has(k) && !noteInFlight.has(k)) noteKeysIndex.add(k);
      }
      const absentPreIndexDeletes = [];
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
      const droppedOverCap = [];
      const pendingKeys = Array.from(new Set([...notePending, ...noteInFlight]));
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

      if (notePending.size > 0) await flushNotesNowUnlocked();
      else if ((absentPreIndexDeletes.length > 0 || droppedOverCap.length > 0) && !hasUncommittedNotes() && onNotesWriteIdle) {
        onNotesWriteIdle();
      }
      if (onNoteIndexChange) onNoteIndexChange();
      return true;
    } catch (_err) {
      return false;
    }
  }

  function ensureNoteIndex() {
    if (noteIndexHydrated || getMode() !== 'idb') {
      if (getMode() !== 'init') noteIndexHydrated = true;
      return Promise.resolve(true);
    }
    if (!noteIndexPromise) {
      noteIndexPromise = transport.withStorageLock(hydrateNoteIndexUnlocked).finally(() => {
        noteIndexPromise = null;
      });
    }
    return noteIndexPromise;
  }

  function saveNote(key, body, immediate = false) {
    if (!isValidNoteKey(key)) return false;
    if (isReadOnlyMode()) { notifyReadOnly(); return false; }
    const cleanBody = String(body || '').slice(0, NOTE_MAX_CHARS);
    const hasContent = Boolean(cleanBody.trim());
    const now = Date.now();
    const curMode = getMode();

    if (!hasContent && curMode === 'idb') {
      if (noteIndexHydrated) {
        if (!noteKeysIndex.has(key) && !noteCache.has(key) && !notePending.has(key) && !noteInFlight.has(key)) {
          if (onNoteCommitted) onNoteCommitted([key], true);
          return true;
        }
      } else if (!noteCache.has(key) && !notePending.has(key) && !noteInFlight.has(key)) {
        pendingPreIndexDeletes.add(key);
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
    if (curMode === 'idb') notePending.add(key);
    setCachedNote(key, hasContent ? { key, body: cleanBody, updatedAt: now } : null);
    noteDataRev += 1;

    if (curMode !== 'idb') {
      setNotesUpdatedAt(Math.max(now, (Number(getNotesUpdatedAt()) || 0) + 1));
      if (onNoteCommitted) onNoteCommitted([key], true);
      return true;
    }

    const kickNotesFlush = () => {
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

  function hasNoteKey(key) {
    if (!isValidNoteKey(key)) return false;
    if (noteCache.get(key)?.body?.trim()) return true;
    return getMode() === 'idb' && noteIndexHydrated && noteKeysIndex.has(key) && !loadedNoteKeys.has(key);
  }

  function getKnownNoteKeys() {
    const out = new Set();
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

  function isNoteLoaded(key) {
    if (!isValidNoteKey(key)) return true;
    if (getMode() !== 'idb') return true;
    if (loadedNoteKeys.has(key) || notePending.has(key) || noteInFlight.has(key)) return true;
    if (noteCache.get(key)?.body?.trim()) return true;
    return noteIndexHydrated && !noteKeysIndex.has(key);
  }

  function deleteNotes(keys) {
    if (isReadOnlyMode()) { notifyReadOnly(); return; }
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

  async function loadSingleNoteUnlocked(key) {
    if (isNoteLoaded(key)) return getCachedNote(key);
    if (pendingReplaceNotes !== null) {
      await flushCorePendingUnlocked();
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
      if (isNoteLoaded(key)) return getCachedNote(key);
    }
    const startEpoch = noteEpoch;
    try {
      const raw = await transport.runWithDbRetry((conn) => transport.readNoteIdb(conn, key));
      if (startEpoch !== noteEpoch || isNoteLoaded(key)) return getCachedNote(key);
      const clean = raw ? sanitizeNote(key, raw) : null;
      setCachedNote(key, clean);
      if (onNoteIndexChange) onNoteIndexChange();
      return clean;
    } catch (_err) {
      return null;
    }
  }

  function ensureNoteLoaded(key) {
    if (!isValidNoteKey(key)) return Promise.resolve(null);
    if (isNoteLoaded(key)) return Promise.resolve(getCachedNote(key));
    if (!noteLoadPromises.has(key)) {
      const p = transport.withStorageLock(() => loadSingleNoteUnlocked(key)).finally(() => {
        noteLoadPromises.delete(key);
      });
      noteLoadPromises.set(key, p);
    }
    return noteLoadPromises.get(key);
  }

  async function searchNotesUnlocked(rawQuery, limit = 12, shouldContinue = null) {
    const q = String(rawQuery || '').trim().toLowerCase();
    if (!q || (shouldContinue && !shouldContinue())) return [];
    const maxHits = clampInt(limit, 1, 100, 12);
    const hits = [];
    const pushIfMatch = (key, rawRec) => {
      const rec = sanitizeNote(key, rawRec);
      if (!rec || !rec.body) return;
      const idx = rec.body.toLowerCase().indexOf(q);
      if (idx === -1) return;
      const start = Math.max(0, idx - 24);
      const rawSnip = rec.body.slice(start, start + 96).replace(/\s+/g, ' ').trim();
      const snip = `${start > 0 ? '…' : ''}${rawSnip}${start + 96 < rec.body.length ? '…' : ''}`;
      hits.push({ key: rec.key, snip, updatedAt: Number(rec.updatedAt) || 0 });
    };

    if (getMode() !== 'idb') {
      for (const [k, rec] of noteCache.entries()) {
        if (shouldContinue && !shouldContinue()) return [];
        pushIfMatch(k, rec);
      }
    } else {
      if (pendingReplaceNotes !== null) await flushCorePendingUnlocked();
      if (!noteIndexHydrated && pendingPreIndexDeletes.size > 0) await hydrateNoteIndexUnlocked();
      if (shouldContinue && !shouldContinue()) return [];
      const dirtyKeys = new Set([...notePending, ...noteInFlight]);
      for (const k of dirtyKeys) {
        if (shouldContinue && !shouldContinue()) return [];
        const rec = noteCache.get(k);
        if (rec) pushIfMatch(k, rec);
      }
      if (pendingReplaceNotes !== null) {
        for (const row of pendingReplaceNotes) {
          if (shouldContinue && !shouldContinue()) return [];
          if (!dirtyKeys.has(row.key) && !pendingPreIndexDeletes.has(row.key)) pushIfMatch(row.key, row);
        }
      } else {
        const baseHitsLen = hits.length;
        await transport.runWithDbRetry(async (conn) => {
          hits.length = baseHitsLen;
          if (shouldContinue && !shouldContinue()) return;
          await transport.iterateNotesIdb(conn, (row) => {
            if (dirtyKeys.has(row.key) || pendingPreIndexDeletes.has(row.key)) return;
            pushIfMatch(row.key, row);
          }, shouldContinue);
        });
      }
    }
    if (shouldContinue && !shouldContinue()) return [];
    hits.sort((a, b) => b.updatedAt - a.updatedAt);
    return hits.slice(0, maxHits);
  }
  const searchNotes = (rawQuery, limit = 12, shouldContinue = null) => transport.withStorageLock(() => searchNotesUnlocked(rawQuery, limit, shouldContinue));

  async function exportAllNotesUnlocked() {
    if (getMode() === 'idb') {
      if (pendingReplaceNotes !== null) await flushCorePendingUnlocked();
      if (!noteIndexHydrated && pendingPreIndexDeletes.size > 0) await hydrateNoteIndexUnlocked();
      if (notePending.size > 0) await flushNotesNowUnlocked();
    }
    const out = {};
    if (getMode() !== 'idb') {
      for (const [k, rec] of noteCache.entries()) {
        const clean = sanitizeNote(k, rec);
        if (clean) out[clean.key] = clean;
      }
      return out;
    }
    const dirtyKeys = new Set([...notePending, ...noteInFlight]);
    if (pendingReplaceNotes !== null) {
      for (const row of pendingReplaceNotes) {
        if (dirtyKeys.has(row.key) || pendingPreIndexDeletes.has(row.key)) continue;
        const clean = sanitizeNote(row.key, row);
        if (clean) out[clean.key] = clean;
      }
    } else {
      await transport.runWithDbRetry(async (conn) => {
        for (const k of Object.keys(out)) delete out[k];
        await transport.iterateNotesIdb(conn, (row) => {
          if (dirtyKeys.has(row.key) || pendingPreIndexDeletes.has(row.key)) return;
          const clean = sanitizeNote(row.key, row);
          if (clean) out[clean.key] = clean;
        });
      });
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
  const exportAllNotes = () => transport.withStorageLock(() => exportAllNotesUnlocked());

  async function reconcileRemoteFullNotes(opened) {
    let notesChanged = false;
    let activeDb = opened || null;
    if (noteIndexHydrated) {
      try {
        const freshKeys = await transport.runWithDbRetry((conn) => {
          activeDb = conn;
          return transport.readNoteKeysIdb(conn);
        }, activeDb);
        if (freshKeys) {
          if (freshKeys.length !== noteKeysIndex.size || freshKeys.some((k) => !noteKeysIndex.has(k))) notesChanged = true;
          noteKeysIndex.clear();
          for (const k of freshKeys) noteKeysIndex.add(k);
        }
      } catch (_err) { /* keep existing note index on transient read failure */ }
    }
    for (const k of Array.from(noteCache.keys())) {
      const prev = noteCache.get(k);
      let raw;
      try {
        raw = await transport.runWithDbRetry((conn) => {
          activeDb = conn;
          return transport.readNoteIdb(conn, k);
        }, activeDb);
      } catch (_err) {
        continue;
      }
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

  const api = {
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
    isPending: (k) => notePending.has(k) || noteInFlight.has(k) || pendingPreIndexDeletes.has(k),
    isWriteFailed: () => noteWriteFailed,
    setCommitListener: (fn) => { onNoteCommitted = fn; },
    setChangeListener: (fn) => { onNoteIndexChange = fn; }
  };

  const internal = {
    hasUncommitted: hasUncommittedNotes,
    isBusy: () => noteInFlightBusy,
    getEpoch: () => noteEpoch,
    isWriteFailed: () => noteWriteFailed,
    clearDebounceTimer: () => { if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; } },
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
        const cleanNote = rec ? sanitizeNote(k, rec) : null;
        setCachedNote(k, cleanNote);
      }
    },
    reconcileRemoteFullNotes
  };

  return { api, internal };
}
