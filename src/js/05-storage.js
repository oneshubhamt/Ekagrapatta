/* =========================================================================
 * 3. STORAGE ENGINE (INDEXEDDB v1 + WEB LOCKS + LEAN WAL + CROSS-TAB SYNC)
 * ========================================================================= */
function extractMeta(s) {
  return {
    key: META_KEY, version: SCHEMA_VERSION, seq: s.seq, updatedAt: s.updatedAt,
    activeGoalId: s.activeGoalId, activeDomainId: s.activeDomainId,
    focusMin: s.focusMin, restMin: s.restMin, autoRest: s.autoRest,
    dailyFloor: s.dailyFloor, weekdayFloors: { ...(s.weekdayFloors || {}) }, posture: s.posture, intentText: s.intentText,
    theme: s.theme, grayscale: s.grayscale, chime: s.chime, lastRestIdx: s.lastRestIdx,
    voice: s.voice === 'direct' ? 'direct' : 'calm',
    frictionRules: Array.isArray(s.frictionRules) ? cloneFrictionRules(s.frictionRules) : null,
    lastBackupAt: clampInt(s.lastBackupAt, 0, Number.MAX_SAFE_INTEGER, 0),
    railState: sanitizeRailState(s.railState),
    railModules: sanitizeRailModules(s.railModules)
  };
}

function extractDay(date, d) {
  return {
    date, blocks: d.blocks, focusMinutes: d.focusMinutes, standingBlocks: d.standingBlocks,
    floor: d.floor, napFree: d.napFree, recoveryWins: d.recoveryWins, review: d.review || '',
    friction: { ...d.friction }, sessions: d.sessions.map((s) => ({ ...s }))
  };
}

function extractNotesList(notesMap) {
  const out = [];
  for (const rec of Object.values(notesMap || {})) {
    if (rec && rec.key && rec.body) out.push({ ...rec });
  }
  return out;
}

const storage = (() => {
  let db = null;
  let openingDbPromise = null;
  let mode = 'init';
  let hydrated = false;
  let debounceId = null;
  let inFlightBusy = false;
  let fallbackNotified = false;
  let storagePersisted = false;
  let persistAttempted = false;
  let recoveredStatusActive = false;
  let onRemoteSync = null;
  let onRemoteTimerStart = null;
  let onReadOnlyBlocked = null;
  let lastReadOnlyNotifyAt = 0;
  let isLocalTimerRunning = () => false;
  const pendingTimerProbes = new Map();
  const tabId = makeId('tab');
  let syncChannel = null;
  let preHydrateReplaced = false;
  const preHydrateOps = [];

  const pending = { meta: false, goals: false, days: new Set(), replaceAll: false };
  const inFlight = { meta: false, goals: false, days: new Set(), replaceAll: false };

  // Strictly isolated Notes persistence pipeline (never touches meta/goals/days or JOURNAL_KEY)
  let noteDebounceId = null;
  let noteInFlightBusy = false;
  let noteReplaceAllPending = false;
  let noteEpoch = 0;
  let noteWriteFailed = false;
  let onNoteCommitted = null;
  let onStateCommitted = null;
  const notePending = new Set();
  const noteInFlight = new Set();
  const fallbackDeletedNotes = new Set();
  const preHydrateNotes = new Map(); // key -> record | null (null = deleted)

  const idleIdbStatus = () => storagePersisted ? 'Storage: IndexedDB (Persistent) · Journal Standby' : 'Storage: IndexedDB · Journal Standby';

  function ensureSyncChannel() {
    if (syncChannel || typeof BroadcastChannel !== 'function') return syncChannel;
    try {
      syncChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      syncChannel.onmessage = (ev) => {
        const msg = ev?.data;
        if (!msg || msg.tabId === tabId) return;
        if (msg.type === 'committed') {
          if (onRemoteSync) onRemoteSync(msg);
        } else if (msg.type === 'timer-started') {
          if (onRemoteTimerStart) onRemoteTimerStart(msg);
        } else if (msg.type === 'timer-ping') {
          if (isLocalTimerRunning() && (!msg.targetTabId || msg.targetTabId === tabId)) {
            try { syncChannel.postMessage({ type: 'timer-alive', tabId, probeId: msg.probeId || '' }); } catch (_err) { /* ignore */ }
          }
        } else if (msg.type === 'timer-alive') {
          const finish = msg.probeId ? pendingTimerProbes.get(msg.probeId) : null;
          if (finish) finish(true);
        }
      };
    } catch (_err) { syncChannel = null; }
    return syncChannel;
  }

  function broadcastCommit(kind) {
    const ch = ensureSyncChannel();
    if (!ch) return;
    try { ch.postMessage({ type: 'committed', tabId, kind, seq: state.seq, ts: Date.now() }); } catch (_err) { /* ignore closed channel */ }
  }

  function broadcastTimerStart(phase) {
    const ch = ensureSyncChannel();
    if (!ch) return;
    try { ch.postMessage({ type: 'timer-started', tabId, phase: phase === 'rest' ? 'rest' : 'focus', ts: Date.now() }); } catch (_err) { /* ignore closed channel */ }
  }

  function probeRemoteActiveTimer(targetTabId = '', timeoutMs = TIMER_PROBE_MS) {
    const ch = ensureSyncChannel();
    if (!ch) return Promise.resolve(false);
    const probeId = makeId('probe');
    return new Promise((resolve) => {
      let settled = false;
      let timerId = null;
      const finish = (alive) => {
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

  function setStatus(label, warn) {
    const pill = byId('storage-pill');
    const txt = byId('storage-status-text');
    if (txt) txt.textContent = label;
    if (pill) pill.classList.toggle('is-warn', Boolean(warn));
  }

  function readJsonLs(key) {
    try {
      const raw = lsGet(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_err) { return null; }
  }

  function readJournal() {
    const p = readJsonLs(JOURNAL_KEY);
    return p && typeof p === 'object' && p.v === SCHEMA_VERSION ? p : null;
  }
  const clearJournal = () => lsDel(JOURNAL_KEY);
  function clearJournalIfCommitted(targetSeq, targetTs, allowFallback = false) {
    const j = readJournal();
    if (!j || (j.fallback && !allowFallback)) return;
    const jSeq = Number(j.seq) || 0;
    const jTs = Number(j.ts) || 0;
    if (jSeq < targetSeq || (jSeq === targetSeq && jTs <= targetTs)) clearJournal();
  }

  function readNoteWal() {
    const p = readJsonLs(NOTE_WAL_KEY);
    return p && typeof p === 'object' && p.v === SCHEMA_VERSION && p.entries && typeof p.entries === 'object' ? p : null;
  }
  const clearNoteWal = () => lsDel(NOTE_WAL_KEY);
  function clearNoteWalIfSafe(targetWalTs = null, allowFallback = false) {
    if (pending.replaceAll || inFlight.replaceAll || noteReplaceAllPending) return;
    if (targetWalTs === null) { clearNoteWal(); return; }
    const w = readNoteWal();
    if (!w || (w.fallback && !allowFallback)) return;
    if ((Number(w.ts) || 0) <= targetWalTs) clearNoteWal();
  }

  async function withStorageLock(fn) {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : null;
    if (!locks || typeof locks.request !== 'function') return fn();
    let started = false;
    try {
      return await locks.request(STORAGE_LOCK_NAME, () => {
        started = true;
        return fn();
      });
    } catch (err) {
      if (!started) return fn();
      throw err;
    }
  }

  function writeNoteWal(fullSnapshot, isReplaceAll = false, isCritical = (mode === 'fallback')) {
    try {
      const entries = {};
      if (fullSnapshot) {
        for (const [k, rec] of Object.entries(state.notes)) {
          if (rec && rec.body) entries[k] = { ...rec };
        }
        if (!isReplaceAll) {
          const ts = Date.now();
          for (const k of fallbackDeletedNotes) {
            if (!state.notes[k]) entries[k] = { key: k, deleted: true, updatedAt: ts };
          }
        }
      } else {
        const unionKeys = new Set([...noteInFlight, ...notePending]);
        if (unionKeys.size === 0) return true;
        for (const k of unionKeys) {
          const rec = state.notes[k];
          entries[k] = (rec && rec.body) ? { ...rec } : { key: k, deleted: true, updatedAt: Date.now() };
        }
      }
      const json = JSON.stringify({
        v: SCHEMA_VERSION,
        ts: Date.now(),
        fallback: Boolean(fullSnapshot && !isReplaceAll),
        replaceAll: Boolean(isReplaceAll),
        entries
      });
      if (json.length <= NOTE_WAL_MAX_BYTES) {
        const ok = lsSet(NOTE_WAL_KEY, json);
        if (!ok && isCritical) {
          noteWriteFailed = true;
          setStatus('Storage: Notes Journal Write Failed — Export Backups', true);
        } else if (ok) {
          noteWriteFailed = false;
        }
        return ok;
      }
      if (isReplaceAll) clearNoteWal();
      if (isCritical) {
        noteWriteFailed = true;
        setStatus('Storage: Notes Exceed Journal Cap — Export Backups', true);
      }
      return false;
    } catch (_err) {
      if (isReplaceAll) clearNoteWal();
      if (isCritical) noteWriteFailed = true;
      return false;
    }
  }

  function hasUncommitted() {
    return pending.meta || pending.goals || pending.days.size > 0 || pending.replaceAll
      || inFlight.meta || inFlight.goals || inFlight.days.size > 0 || inFlight.replaceAll;
  }

  function hasUncommittedNotes() {
    return notePending.size > 0 || noteInFlight.size > 0;
  }

  function slimRecentDays() {
    const out = {};
    for (const k of Object.keys(state.days).sort().slice(-FALLBACK_MAX_DAYS)) {
      out[k] = extractDay(k, state.days[k]);
    }
    return out;
  }

  function writeJournal(fullFallback, isReplaceAll = false) {
    try {
      const payload = { v: SCHEMA_VERSION, seq: state.seq, ts: state.updatedAt || Date.now(), fallback: Boolean(fullFallback) };
      if (fullFallback && !isReplaceAll) {
        payload.meta = extractMeta(state);
        payload.goals = cloneGoals(state.goals);
        payload.days = slimRecentDays();
        return lsSet(JOURNAL_KEY, JSON.stringify(payload));
      }

      const replaceAll = isReplaceAll || inFlight.replaceAll || pending.replaceAll;
      const unionDays = new Set([...inFlight.days, ...pending.days]);
      if (replaceAll || inFlight.meta || pending.meta) payload.meta = extractMeta(state);
      if (replaceAll || inFlight.goals || pending.goals) payload.goals = cloneGoals(state.goals);

      if (replaceAll) {
        const allDays = {};
        for (const k of Object.keys(state.days)) allDays[k] = extractDay(k, state.days[k]);
        payload.replaceAll = true;
        payload.days = allDays;
        const fullJson = JSON.stringify(payload);
        if (fullJson.length <= WAL_MAX_BYTES) {
          return lsSet(JOURNAL_KEY, fullJson);
        }
        payload.replaceAll = false;
        payload.days = slimRecentDays();
        setStatus('Storage: Backup Exceeds Journal Cap — Export Regularly', true);
      } else if (unionDays.size > 0) {
        payload.days = {};
        for (const k of unionDays) {
          if (state.days[k]) payload.days[k] = extractDay(k, state.days[k]);
        }
      }

      return lsSet(JOURNAL_KEY, JSON.stringify(payload));
    } catch (_err) { return false; }
  }

  function closeDbSafe(conn) {
    if (!conn) return;
    try { conn.close(); } catch (_err) { /* ignore */ }
    if (db === conn) db = null;
  }

  function resetDbIfClosed(conn, err) {
    const name = err?.name;
    if (name === 'InvalidStateError' || name === 'TransactionInactiveError') {
      closeDbSafe(conn);
    }
  }

  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof window.indexedDB === 'undefined') return reject(new Error('No IndexedDB'));
      let req;
      try { req = window.indexedDB.open(IDB_NAME, IDB_VERSION); } catch (e) { return reject(e); }
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(STORE_META)) d.createObjectStore(STORE_META, { keyPath: 'key' });
        if (!d.objectStoreNames.contains(STORE_GOALS)) {
          const gs = d.createObjectStore(STORE_GOALS, { keyPath: 'id' });
          gs.createIndex('status', 'status', { unique: false });
        }
        if (!d.objectStoreNames.contains(STORE_DAYS)) d.createObjectStore(STORE_DAYS, { keyPath: 'date' });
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

  async function ensureDb() {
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

  function readIdb(d) {
    return new Promise((resolve, reject) => {
      const tx = d.transaction([STORE_META, STORE_GOALS, STORE_DAYS, STORE_NOTES], 'readonly');
      const mReq = tx.objectStore(STORE_META).get(META_KEY);
      const gReq = tx.objectStore(STORE_GOALS).getAll();
      const dReq = tx.objectStore(STORE_DAYS).getAll();
      const nReq = tx.objectStore(STORE_NOTES).getAll();
      tx.oncomplete = () => {
        const days = {};
        for (const row of (Array.isArray(dReq.result) ? dReq.result : [])) {
          if (row && typeof row.date === 'string') days[row.date] = row;
        }
        const notes = {};
        for (const row of (Array.isArray(nReq.result) ? nReq.result : [])) {
          if (row && typeof row.key === 'string') notes[row.key] = row;
        }
        resolve({
          meta: mReq.result || null,
          goals: Array.isArray(gReq.result) ? gReq.result : [],
          days,
          notes
        });
      };
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB read failed'));
    });
  }

  function commitIdb(d, batch) {
    return new Promise((resolve, reject) => {
      const stores = [STORE_META];
      if (batch.goals !== null) stores.push(STORE_GOALS);
      if (batch.replaceAll || batch.days.length > 0) stores.push(STORE_DAYS);
      if (batch.replaceAll && batch.notes !== null) stores.push(STORE_NOTES);

      const tx = d.transaction(stores, 'readwrite');
      if (batch.meta) tx.objectStore(STORE_META).put(batch.meta);
      if (batch.goals !== null) {
        const gs = tx.objectStore(STORE_GOALS);
        gs.clear();
        for (const rec of batch.goals) gs.put(rec);
      }
      if (stores.includes(STORE_DAYS)) {
        const ds = tx.objectStore(STORE_DAYS);
        if (batch.replaceAll) ds.clear();
        for (const rec of batch.days) ds.put(rec);
      }
      if (stores.includes(STORE_NOTES)) {
        const ns = tx.objectStore(STORE_NOTES);
        ns.clear();
        for (const rec of batch.notes) ns.put(rec);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB commit failed'));
    });
  }

  function commitNotesIdb(d, ops, clearFirst = false) {
    return new Promise((resolve, reject) => {
      const tx = d.transaction([STORE_NOTES], 'readwrite');
      const ns = tx.objectStore(STORE_NOTES);
      if (clearFirst) ns.clear();
      for (const op of ops) {
        if (op.rec) ns.put(op.rec);
        else if (!clearFirst) ns.delete(op.key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB notes commit failed'));
    });
  }

  async function flushNowUnlocked(clearFallbackJournal = false) {
    if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
    if (!hydrated || mode === 'readonly') return false;
    if (!pending.meta && !pending.goals && pending.days.size === 0 && !pending.replaceAll) return true;

    if (mode === 'fallback') {
      const wasReplace = pending.replaceAll;
      pending.meta = pending.goals = pending.replaceAll = false;
      pending.days.clear();
      const ok = writeJournal(true, wasReplace);
      if (ok && onStateCommitted) onStateCommitted();
      return ok;
    }

    if (inFlightBusy) return false;
    inFlightBusy = true;
    let activeDb = null;
    try {
      activeDb = await ensureDb();
    } catch (_err) {
      inFlightBusy = false;
      writeJournal(false);
      setStatus('Storage: IDB Reopen Queued · Journal Armed', true);
      return false;
    }

    const targetSeq = state.seq;
    const targetJournalTs = Number(readJournal()?.ts) || 0;
    const targetNoteEpoch = noteEpoch;
    inFlight.meta = pending.meta;
    inFlight.goals = pending.goals;
    inFlight.replaceAll = pending.replaceAll;
    inFlight.days = new Set(pending.days);
    pending.meta = pending.goals = pending.replaceAll = false;
    pending.days.clear();

    const dayKeys = inFlight.replaceAll ? Object.keys(state.days) : Array.from(inFlight.days);
    const batch = {
      replaceAll: inFlight.replaceAll,
      meta: (inFlight.meta || inFlight.goals || inFlight.replaceAll || dayKeys.length > 0) ? extractMeta(state) : null,
      goals: (inFlight.goals || inFlight.replaceAll) ? cloneGoals(state.goals) : null,
      days: dayKeys.filter((k) => Boolean(state.days[k])).map((k) => extractDay(k, state.days[k])),
      notes: inFlight.replaceAll ? extractNotesList(state.notes) : null
    };

    setStatus('Storage: IndexedDB · Syncing…', false);
    try {
      await commitIdb(activeDb, batch);
      const committedReplaceAll = inFlight.replaceAll;
      inFlight.meta = inFlight.goals = inFlight.replaceAll = false;
      inFlight.days.clear();
      inFlightBusy = false;

      if (committedReplaceAll && targetNoteEpoch === noteEpoch && !hasUncommittedNotes()) {
        noteReplaceAllPending = false;
        noteWriteFailed = false;
        fallbackDeletedNotes.clear();
        clearNoteWalIfSafe(null, true);
      }
      if (pending.meta || pending.goals || pending.days.size > 0 || pending.replaceAll) return flushNowUnlocked(clearFallbackJournal);
      if (state.seq === targetSeq) clearJournalIfCommitted(targetSeq, targetJournalTs, clearFallbackJournal || committedReplaceAll);
      recoveredStatusActive = false;
      if (!hasUncommittedNotes() && !noteWriteFailed) setStatus(idleIdbStatus(), false);
      broadcastCommit('state');
      if (onStateCommitted) onStateCommitted();
      return true;
    } catch (err) {
      resetDbIfClosed(activeDb, err);
      const failedReplaceAll = inFlight.replaceAll;
      pending.meta = true;
      pending.goals = pending.goals || inFlight.goals;
      pending.replaceAll = pending.replaceAll || failedReplaceAll;
      inFlight.days.forEach((k) => pending.days.add(k));
      inFlight.meta = inFlight.goals = inFlight.replaceAll = false;
      inFlight.days.clear();
      inFlightBusy = false;
      writeJournal(false);
      if (failedReplaceAll) writeNoteWal(true, true);
      setStatus('Storage: IDB Retry Queued · Journal Armed', true);
      return false;
    }
  }
  const flushNow = () => withStorageLock(() => flushNowUnlocked());

  async function flushNotesNowUnlocked(clearFallbackNoteWal = false) {
    if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; }
    if (!hydrated || mode === 'readonly') return false;
    if (notePending.size === 0 && !noteReplaceAllPending) return true;

    if (mode === 'fallback') {
      const committed = Array.from(notePending);
      const wasReplace = noteReplaceAllPending;
      notePending.clear();
      noteReplaceAllPending = false;
      const ok = writeNoteWal(true, wasReplace);
      if (onNoteCommitted) onNoteCommitted(committed, ok);
      return ok;
    }

    if (noteInFlightBusy) return false;
    noteInFlightBusy = true;
    const startEpoch = noteEpoch;
    const targetWalTs = Number(readNoteWal()?.ts) || 0;
    let activeDb = null;
    try {
      activeDb = await ensureDb();
    } catch (_err) {
      noteInFlightBusy = false;
      if (startEpoch === noteEpoch) writeNoteWal(noteReplaceAllPending, noteReplaceAllPending, true);
      return false;
    }

    if (startEpoch !== noteEpoch) {
      noteInFlightBusy = false;
      return false;
    }

    const clearFirst = noteReplaceAllPending;
    noteReplaceAllPending = false;
    const keys = clearFirst ? Object.keys(state.notes) : Array.from(notePending);
    keys.forEach((k) => noteInFlight.add(k));
    notePending.clear();

    const ops = keys.map((k) => {
      const rec = state.notes[k];
      return { key: k, rec: (rec && rec.body) ? { ...rec } : null };
    });

    try {
      await commitNotesIdb(activeDb, ops, clearFirst);
      noteInFlight.clear();
      noteInFlightBusy = false;

      if (startEpoch !== noteEpoch) {
        if (notePending.size > 0 || noteReplaceAllPending) return flushNotesNowUnlocked(clearFallbackNoteWal);
        return false;
      }

      noteWriteFailed = false;
      for (const k of keys) fallbackDeletedNotes.delete(k);
      if (notePending.size > 0 || noteReplaceAllPending) return flushNotesNowUnlocked(clearFallbackNoteWal);
      clearNoteWalIfSafe(targetWalTs, clearFallbackNoteWal || clearFirst);
      broadcastCommit('notes');
      if (onNoteCommitted) onNoteCommitted(keys, true);
      return true;
    } catch (err) {
      resetDbIfClosed(activeDb, err);
      noteInFlight.clear();
      noteInFlightBusy = false;
      if (startEpoch !== noteEpoch) return false;
      if (clearFirst) noteReplaceAllPending = true;
      keys.forEach((k) => notePending.add(k));
      writeNoteWal(clearFirst, clearFirst, true);
      return false;
    }
  }
  const flushNotesNow = () => withStorageLock(() => flushNotesNowUnlocked());

  function isReadOnlyMode() {
    return mode === 'readonly' || api.getMode() === 'readonly';
  }

  function notifyReadOnly() {
    const now = Date.now();
    if (onReadOnlyBlocked && now - lastReadOnlyNotifyAt >= 1200) {
      lastReadOnlyNotifyAt = now;
      onReadOnlyBlocked();
    }
  }

  function saveNote(key, body, meta = {}, immediate = false) {
    if (!isValidNoteKey(key)) return false;
    if (isReadOnlyMode()) { notifyReadOnly(); return false; }
    const cleanBody = String(body || '').slice(0, NOTE_MAX_CHARS);
    const now = Date.now();

    if (cleanBody) {
      const rec = { key, body: cleanBody, updatedAt: now };
      if (key !== SCRATCH_KEY) {
        rec.domainId = key.slice(7);
        if (meta.goalId) rec.goalId = String(meta.goalId).slice(0, 48);
      }
      state.notes[key] = rec;
      fallbackDeletedNotes.delete(key);
      if (!hydrated) preHydrateNotes.set(key, { ...rec });
    } else {
      delete state.notes[key];
      fallbackDeletedNotes.add(key);
      if (!hydrated) preHydrateNotes.set(key, null);
    }

    notePending.add(key);

    if (mode === 'fallback') {
      notePending.clear();
      const ok = writeNoteWal(true, false);
      if (onNoteCommitted) onNoteCommitted([key], ok);
      return true;
    }

    if (immediate) {
      writeNoteWal(false);
      if (hydrated && mode === 'idb') void flushNotesNow();
    } else {
      if (noteDebounceId !== null) clearTimeout(noteDebounceId);
      noteDebounceId = setTimeout(() => {
        noteDebounceId = null;
        if (notePending.size > 0) {
          writeNoteWal(false);
          if (hydrated && mode === 'idb') void flushNotesNow();
        }
      }, NOTE_DEBOUNCE_MS);
    }
    return true;
  }

  function deleteNotes(keys) {
    for (const k of keys) {
      if (isValidNoteKey(k) && state.notes[k]) saveNote(k, '', {}, true);
    }
  }

  function mutate(fn, opts = {}) {
    if (isReadOnlyMode()) { notifyReadOnly(); return false; }
    if (fn) fn();
    state.seq += 1;
    state.updatedAt = Date.now();

    if (!hydrated) {
      if (opts.replaceAll) preHydrateReplaced = true;
      else if (fn) preHydrateOps.push(fn);
    }

    if (opts.replaceAll) {
      noteEpoch += 1;
      noteWriteFailed = false;
      fallbackDeletedNotes.clear();
      pending.replaceAll = pending.meta = pending.goals = true;
      notePending.clear();
      noteReplaceAllPending = false;
      if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; }
      writeNoteWal(true, true);
    } else {
      if (opts.meta !== false) pending.meta = true;
      if (opts.goals) pending.goals = true;
      if (opts.dayKey) pending.days.add(opts.dayKey);
    }

    if (mode === 'fallback') {
      const ok = writeJournal(true, Boolean(opts.replaceAll));
      pending.meta = pending.goals = pending.replaceAll = false;
      pending.days.clear();
      if (ok && onStateCommitted) onStateCommitted();
      return true;
    }

    if (opts.immediate) {
      writeJournal(false);
      if (hydrated && mode === 'idb') void flushNow();
    } else {
      if (debounceId !== null) clearTimeout(debounceId);
      debounceId = setTimeout(() => {
        debounceId = null;
        if (pending.meta || pending.goals || pending.days.size > 0 || pending.replaceAll) {
          writeJournal(false);
          if (hydrated && mode === 'idb') void flushNow();
        }
      }, 180);
    }
    return true;
  }

  function flushEmergencySync() {
    if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
    if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; }
    if (mode === 'readonly') return;
    if (hasUncommitted()) {
      writeJournal(mode === 'fallback', Boolean(pending.replaceAll || inFlight.replaceAll));
      if (hydrated && mode === 'idb' && !inFlightBusy) void flushNow();
    }
    if (pending.replaceAll || inFlight.replaceAll) {
      writeNoteWal(true, true);
    } else if (hasUncommittedNotes() || noteReplaceAllPending) {
      writeNoteWal(mode === 'fallback' || noteReplaceAllPending, noteReplaceAllPending);
      if (hydrated && mode === 'idb' && !noteInFlightBusy) void flushNotesNow();
    }
  }

  function hydrate() {
    return withStorageLock(hydrateUnlocked);
  }

  function replayPreHydrate(isFallback) {
    const prevSeq = state.seq;
    for (const op of preHydrateOps) op();
    if (preHydrateOps.length > 0) {
      state.seq = Math.max(prevSeq, state.seq) + 1;
      state.updatedAt = Date.now();
    }
    for (const [k, rec] of preHydrateNotes.entries()) {
      if (rec) {
        state.notes[k] = rec;
        if (isFallback) fallbackDeletedNotes.delete(k);
      } else {
        delete state.notes[k];
        if (isFallback) fallbackDeletedNotes.add(k);
      }
      if (!isFallback) notePending.add(k);
    }
  }

  async function hydrateUnlocked() {
    const journal = readJournal();
    const noteWal = readNoteWal();
    try {
      const opened = await ensureDb();
      const snap = await readIdb(opened);

      if (snap.meta && typeof snap.meta.version === 'number' && snap.meta.version > SCHEMA_VERSION) {
        closeDbSafe(opened);
        state = sanitizeState({ ...snap.meta, goals: snap.goals, days: snap.days, notes: snap.notes });
        mode = 'readonly';
        hydrated = true;
        pending.meta = pending.goals = pending.replaceAll = false;
        pending.days.clear();
        notePending.clear();
        preHydrateOps.length = 0;
        preHydrateNotes.clear();
        setStatus(`Storage: Read-Only (DB v${snap.meta.version} > app v${SCHEMA_VERSION})`, true);
        showToast('Newer database version detected — opened read-only to protect your data.');
        return;
      }

      mode = 'idb';
      const hasStore = Boolean(snap.meta && snap.meta.version === SCHEMA_VERSION);
      let base = hasStore
        ? sanitizeState({ ...snap.meta, goals: snap.goals, days: snap.days, notes: snap.notes })
        : createDefaultState();
      let recovered = false;
      let notesRecovered = false;

      if (journal) {
        const newer = !hasStore || (Number(journal.seq) || 0) > base.seq || (Number(journal.ts) || 0) > base.updatedAt;
        if (newer) {
          const days = journal.replaceAll ? {} : { ...base.days };
          if (journal.days && typeof journal.days === 'object') {
            for (const [k, v] of Object.entries(journal.days)) {
              if (parseIsoDate(k)) days[k] = v;
            }
          }
          base = sanitizeState({
            ...base,
            ...(journal.meta && typeof journal.meta === 'object' ? journal.meta : {}),
            goals: Array.isArray(journal.goals) ? journal.goals : base.goals,
            days,
            notes: base.notes,
            seq: Math.max(base.seq, Number(journal.seq) || 0),
            updatedAt: Math.max(base.updatedAt, Number(journal.ts) || Date.now())
          });
          recovered = true;
        } else {
          clearJournalIfCommitted(base.seq, Math.max(base.updatedAt, Number(journal.ts) || 0), true);
        }
      }

      if (noteWal) {
        const walNewer = !hasStore || (Number(noteWal.ts) || 0) >= base.updatedAt || Boolean(journal && journal.replaceAll);
        if (noteWal.replaceAll && walNewer) {
          base.notes = sanitizeNotes(noteWal.entries);
          noteReplaceAllPending = true;
          notesRecovered = true;
        } else if (!noteWal.replaceAll) {
          for (const [k, entry] of Object.entries(noteWal.entries)) {
            if (!isValidNoteKey(k) || !entry || typeof entry !== 'object') continue;
            const existing = base.notes[k];
            const walTs = Number(entry.updatedAt) || 0;
            if (!existing || walTs >= (existing.updatedAt || 0)) {
              if (entry.deleted) {
                if (existing) { delete base.notes[k]; notePending.add(k); notesRecovered = true; }
              } else {
                const clean = sanitizeNote(k, entry);
                if (clean) { base.notes[k] = clean; notePending.add(k); notesRecovered = true; }
              }
            }
          }
        }
        if (!notesRecovered) clearNoteWalIfSafe(Number(noteWal.ts) || 0, true);
      }

      if (!preHydrateReplaced) {
        const prevSeq = state.seq;
        state = base;
        if (prevSeq > state.seq && preHydrateOps.length > 0) state.seq = prevSeq;
        replayPreHydrate(false);
      }
      preHydrateOps.length = 0;
      preHydrateNotes.clear();
      hydrated = true;

      let committed = true;
      if (!hasStore || recovered || pending.meta || pending.goals || pending.days.size > 0 || pending.replaceAll) {
        if (!hasStore) {
          pending.replaceAll = pending.meta = pending.goals = true;
        } else if (recovered) {
          pending.replaceAll = Boolean(journal && journal.replaceAll);
          pending.meta = true;
          if (journal && Array.isArray(journal.goals)) pending.goals = true;
          if (journal && journal.days) Object.keys(journal.days).forEach((k) => pending.days.add(k));
        }
        committed = await flushNowUnlocked(recovered);
      } else if (journal) {
        clearJournalIfCommitted(base.seq, Math.max(base.updatedAt, Number(journal.ts) || 0), true);
      }

      let notesCommitted = true;
      if (notePending.size > 0 || noteReplaceAllPending) notesCommitted = await flushNotesNowUnlocked(notesRecovered);
      else if (committed && noteWal) clearNoteWalIfSafe(Number(noteWal.ts) || 0, true);

      if (committed && notesCommitted) {
        const anyRec = recovered || notesRecovered;
        recoveredStatusActive = anyRec;
        setStatus(anyRec ? 'Storage: IndexedDB · Journal Recovered' : idleIdbStatus(), false);
        if (anyRec) showToast('Recovered unsaved changes from emergency journal into IndexedDB.');
      }
      ensureSyncChannel();
      void requestPersistence();
    } catch (_err) {
      closeDbSafe(db);
      if (!preHydrateReplaced) {
        const fallbackNotes = noteWal ? sanitizeNotes(noteWal.entries) : {};
        if (journal) {
          state = sanitizeState({
            ...(journal.meta || {}),
            goals: journal.goals || undefined,
            days: journal.days || {},
            notes: fallbackNotes,
            seq: Number(journal.seq) || 0,
            updatedAt: Number(journal.ts) || 0
          });
        } else if (Object.keys(fallbackNotes).length > 0) {
          state.notes = fallbackNotes;
        }
        replayPreHydrate(true);
      }
      pending.meta = pending.goals = pending.replaceAll = false;
      pending.days.clear();
      notePending.clear();
      noteReplaceAllPending = false;
      preHydrateOps.length = 0;
      preHydrateNotes.clear();
      hydrated = true;
      mode = 'fallback';
      setStatus('Storage: Emergency Journal Only (IDB unavailable)', true);
      writeJournal(true, preHydrateReplaced);
      writeNoteWal(true, preHydrateReplaced);
      if (!fallbackNotified) {
        fallbackNotified = true;
        showToast('IndexedDB unavailable — using lean emergency journal. Export backups regularly.');
      }
    }
  }

  async function requestPersistence(force = false) {
    const sm = typeof navigator !== 'undefined' ? navigator.storage : null;
    if (!sm || typeof sm.persist !== 'function') return false;
    if (storagePersisted) return true;
    if (persistAttempted && !force) return false;
    persistAttempted = true;
    try {
      const already = typeof sm.persisted === 'function' ? Boolean(await sm.persisted()) : false;
      const granted = already || Boolean(await sm.persist());
      storagePersisted = granted;
      if (granted && mode === 'idb' && hydrated && !recoveredStatusActive && !inFlightBusy && !hasUncommitted() && !hasUncommittedNotes() && !noteWriteFailed) {
        setStatus(idleIdbStatus(), false);
      }
      return granted;
    } catch (_err) {
      return false;
    }
  }

  async function syncFromRemoteUnlocked() {
    if (!hydrated || mode !== 'idb' || inFlightBusy || noteInFlightBusy || hasUncommitted() || hasUncommittedNotes()) return false;
    try {
      const opened = await ensureDb();
      const snap = await readIdb(opened);
      if (!snap.meta || snap.meta.version !== SCHEMA_VERSION) return false;
      const next = sanitizeState({ ...snap.meta, goals: snap.goals, days: snap.days, notes: snap.notes });
      const seqNewer = next.seq > state.seq || next.updatedAt > state.updatedAt;
      const curNoteKeys = Object.keys(state.notes);
      const nextNoteKeys = Object.keys(next.notes);
      const notesChanged = curNoteKeys.length !== nextNoteKeys.length || nextNoteKeys.some((k) => {
        const a = state.notes[k];
        const b = next.notes[k];
        return !a || a.updatedAt !== b.updatedAt || a.body !== b.body;
      });
      if (!seqNewer && !notesChanged) return false;
      state = next;
      return true;
    } catch (_err) {
      return false;
    }
  }
  const syncFromRemote = () => withStorageLock(syncFromRemoteUnlocked);

  const api = {
    hydrate, mutate, saveNote, deleteNotes, flushNotesNow, flushEmergencySync, requestPersistence, syncFromRemote, broadcastTimerStart, probeRemoteActiveTimer,
    getMode: () => mode,
    getTabId: () => tabId,
    isPersisted: () => storagePersisted,
    isNotePending: (k) => notePending.has(k) || noteInFlight.has(k),
    isNoteWriteFailed: () => noteWriteFailed,
    setNoteCommitListener: (fn) => { onNoteCommitted = fn; },
    setStateCommitListener: (fn) => { onStateCommitted = fn; },
    setRemoteSyncListener: (fn) => { onRemoteSync = fn; ensureSyncChannel(); },
    setRemoteTimerListener: (fn) => { onRemoteTimerStart = fn; ensureSyncChannel(); },
    setReadOnlyListener: (fn) => { onReadOnlyBlocked = typeof fn === 'function' ? fn : null; },
    setTimerActiveProvider: (fn) => { isLocalTimerRunning = typeof fn === 'function' ? fn : () => false; ensureSyncChannel(); }
  };
  return api;
})();

function writeLiveTimer() {
  if (!timer.running) return;
  const g = getActiveGoal();
  const d = getActiveDomain();
  lsSet(LIVE_KEY, JSON.stringify({
    v: SCHEMA_VERSION, tabId: storage.getTabId(), phase: timer.phase, endsAt: timer.endsAt, totalSec: timer.totalSec,
    activeBlockMinutes: timer.activeBlockMinutes, isRecoverySprint: timer.isRecoverySprint,
    overrideFocusMin: timer.overrideFocusMin, startedDateKey: timer.startedDateKey || getActiveDateKey(),
    goalId: g.id, domainId: d.id, posture: state.posture,
    intent: state.intentText.trim().slice(0, 100)
  }));
}
const clearLiveTimer = () => lsDel(LIVE_KEY);
function readLiveTimer() {
  try {
    const raw = lsGet(LIVE_KEY);
    const p = raw ? JSON.parse(raw) : null;
    if (!p || p.v !== SCHEMA_VERSION || (p.phase !== 'focus' && p.phase !== 'rest')) return null;
    return (Number.isFinite(p.endsAt) && p.endsAt > 0 && Number.isFinite(p.totalSec) && p.totalSec > 0) ? p : null;
  } catch (_err) { return null; }
}
