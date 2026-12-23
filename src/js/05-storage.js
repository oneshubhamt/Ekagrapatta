/* =========================================================================
 * 3. STORAGE ENGINE (INDEXEDDB v2 · 5 STORES · DELTA-PATCH · 2-STAGE HYDRATE)
 * ========================================================================= */
function extractMeta(s) {
  return {
    key: META_KEY, version: SCHEMA_VERSION, seq: s.seq, updatedAt: s.updatedAt,
    primaryGoalId: s.primaryGoalId || null,
    activeTrackIds: Array.isArray(s.activeTrackIds) ? [...s.activeTrackIds] : [],
    activeGoalContextId: s.activeGoalContextId,
    activeDomainId: s.activeDomainId,
    dayWindow: sanitizeDayWindow(s.dayWindow, s.dayCutoffMin),
    dayCutoffMin: sanitizeDayCutoff(s.dayCutoffMin),
    focusMin: s.focusMin, restMin: s.restMin, autoRest: s.autoRest, timerEndBehavior: sanitizeTimerEndBehavior(s.timerEndBehavior),
    floorUnit: sanitizeFloorUnit(s.floorUnit),
    defaultRhythm: cloneRhythmProfile(s.defaultRhythm),
    seasons: cloneRhythmSeasons(s.seasons),
    posture: s.posture, intentText: s.intentText,
    theme: s.theme, grayscale: s.grayscale, textScale: sanitizeTextScale(s.textScale), chime: s.chime, lastRestIdx: s.lastRestIdx,
    restActivities: Array.isArray(s.restActivities) ? cloneRestActivities(s.restActivities) : null,
    restRatingPrompt: s.restRatingPrompt !== false,
    voice: s.voice === 'direct' ? 'direct' : 'calm',
    frictionRules: Array.isArray(s.frictionRules) ? cloneFrictionRules(s.frictionRules) : null,
    lastBackupAt: clampInt(s.lastBackupAt, 0, Number.MAX_SAFE_INTEGER, 0),
    railState: sanitizeRailState(s.railState),
    railModules: sanitizeRailModules(s.railModules),
    designCraft: sanitizeDesignCraft(s.designCraft)
  };
}

function extractDay(date, d) {
  const floorLocked = sanitizeFloorLocked(d.floorLocked);
  return {
    date,
    dayMode: DAY_MODES.includes(d.dayMode) ? d.dayMode : null,
    floorLocked,
    floorPinned: Boolean(d.floorPinned && floorLocked !== null),
    napFree: d.napFree !== false,
    recoveryWins: clampInt(d.recoveryWins, 0, 50, 0),
    review: d.review || '',
    friction: { ...(d.friction || {}) },
    blocks: Array.isArray(d.blocks) ? d.blocks.map((b) => ({ ...b, ref: b.ref ? { ...b.ref } : null })) : [],
    updatedAt: clampInt(d.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0)
  };
}

function extractCalendarList(calMap) {
  const out = [];
  for (const evt of Object.values(calMap || {})) {
    if (evt && evt.id) out.push(cloneCalendarEvent(evt));
  }
  return out;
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
  let notesHydrated = false;
  let notesHydratePromise = null;
  let debounceId = null;
  let inFlightBusy = false;
  let fallbackNotified = false;
  let storagePersisted = false;
  let persistAttempted = false;
  let recoveredStatusActive = false;
  let onRemoteSync = null;
  let onRemoteTimerStart = null;
  let onReadOnlyBlocked = null;
  let onNotesHydrated = null;
  let lastReadOnlyNotifyAt = 0;
  let isLocalTimerRunning = () => false;
  const pendingTimerProbes = new Map();
  const tabId = makeId('tab');
  let syncChannel = null;
  let lastBroadcastSeq = 0;
  let preHydrateReplaced = false;
  const preHydrateOps = [];

  const createDirty = () => ({
    meta: false,
    goals: new Set(),
    deletedGoals: new Set(),
    days: new Set(),
    deletedDays: new Set(),
    calendar: new Set(),
    deletedCalendar: new Set(),
    replaceAll: false,
    skipWal: false
  });
  const pending = createDirty();
  const inFlight = createDirty();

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
  const preHydrateNotes = new Map();

  const idleIdbStatus = () => storagePersisted ? 'Storage: IndexedDB (Persistent) · Journal Standby' : 'Storage: IndexedDB · Journal Standby';

  const hasDirtyBag = (bag) => bag.meta || bag.replaceAll
    || bag.goals.size > 0 || bag.deletedGoals.size > 0
    || bag.days.size > 0 || bag.deletedDays.size > 0
    || bag.calendar.size > 0 || bag.deletedCalendar.size > 0;

  const clearDirtyBag = (bag) => {
    bag.meta = false;
    bag.replaceAll = false;
    bag.skipWal = false;
    bag.goals.clear();
    bag.deletedGoals.clear();
    bag.days.clear();
    bag.deletedDays.clear();
    bag.calendar.clear();
    bag.deletedCalendar.clear();
  };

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

  function broadcastCommit(kind, changed = null, prevSeq = lastBroadcastSeq, commitSeq = state.seq) {
    const ch = ensureSyncChannel();
    if (!ch) return;
    try { ch.postMessage({ type: 'committed', tabId, kind, prevSeq, seq: commitSeq, ts: Date.now(), changed }); } catch (_err) { /* ignore closed channel */ }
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
    const isWarn = Boolean(warn);
    const pill = byId('storage-pill');
    const txt = byId('storage-status-text');
    const settingsTxt = byId('settings-storage-status');
    if (txt) txt.textContent = label;
    if (settingsTxt) settingsTxt.textContent = label;
    if (pill) {
      pill.hidden = !isWarn;
      pill.classList.toggle('is-warn', isWarn);
    }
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
      let preserveFallback = false;
      let preserveReplaceAll = false;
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
        if (!notesHydrated) {
          const existingWal = readNoteWal();
          if (existingWal) {
            preserveFallback = Boolean(existingWal.fallback);
            preserveReplaceAll = Boolean(existingWal.replaceAll);
            for (const [k, rec] of Object.entries(existingWal.entries)) {
              if (isValidNoteKey(k) && rec && typeof rec === 'object') entries[k] = { ...rec };
            }
          }
        }
        for (const k of unionKeys) {
          const rec = state.notes[k];
          entries[k] = (rec && rec.body) ? { ...rec } : { key: k, deleted: true, updatedAt: Date.now() };
        }
      }
      const json = JSON.stringify({
        v: SCHEMA_VERSION,
        ts: Date.now(),
        fallback: Boolean((fullSnapshot && !isReplaceAll) || preserveFallback),
        replaceAll: Boolean(isReplaceAll || preserveReplaceAll),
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

  const hasUncommitted = () => hasDirtyBag(pending) || hasDirtyBag(inFlight);
  const hasUncommittedNotes = () => notePending.size > 0 || noteInFlight.size > 0;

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
        payload.calendar = Object.fromEntries(extractCalendarList(state.calendar).map((e) => [e.id, e]));
        return lsSet(JOURNAL_KEY, JSON.stringify(payload));
      }

      const replaceAll = isReplaceAll || inFlight.replaceAll || pending.replaceAll;
      if ((replaceAll || pending.skipWal || (inFlight.skipWal && !hasDirtyBag(pending))) && mode === 'idb') {
        return true;
      }

      const unionGoals = new Set([...inFlight.goals, ...pending.goals]);
      const unionDelGoals = new Set([...inFlight.deletedGoals, ...pending.deletedGoals]);
      const unionDays = new Set([...inFlight.days, ...pending.days]);
      const unionDelDays = new Set([...inFlight.deletedDays, ...pending.deletedDays]);
      const unionCal = new Set([...inFlight.calendar, ...pending.calendar]);
      const unionDelCal = new Set([...inFlight.deletedCalendar, ...pending.deletedCalendar]);

      if (replaceAll || inFlight.meta || pending.meta) payload.meta = extractMeta(state);
      if (replaceAll || unionGoals.size > 0 || unionDelGoals.size > 0) payload.goals = cloneGoals(state.goals);
      if (!replaceAll && unionDelGoals.size > 0) payload.deletedGoals = Array.from(unionDelGoals);

      if (replaceAll) {
        const allDays = {};
        for (const k of Object.keys(state.days)) allDays[k] = extractDay(k, state.days[k]);
        payload.replaceAll = true;
        payload.days = allDays;
        payload.calendar = Object.fromEntries(extractCalendarList(state.calendar).map((e) => [e.id, e]));
        const fullJson = JSON.stringify(payload);
        if (fullJson.length <= WAL_MAX_BYTES) return lsSet(JOURNAL_KEY, fullJson);
        payload.replaceAll = false;
        payload.days = slimRecentDays();
        setStatus('Storage: Backup Exceeds Journal Cap — Export Regularly', true);
      } else {
        if (unionDays.size > 0) {
          payload.days = {};
          for (const k of unionDays) {
            if (state.days[k]) payload.days[k] = extractDay(k, state.days[k]);
          }
        }
        if (unionDelDays.size > 0) payload.deletedDays = Array.from(unionDelDays);
        if (unionCal.size > 0) {
          payload.calendar = {};
          for (const id of unionCal) {
            if (state.calendar[id]) payload.calendar[id] = cloneCalendarEvent(state.calendar[id]);
          }
        }
        if (unionDelCal.size > 0) payload.deletedCalendar = Array.from(unionDelCal);
      }

      const raw = JSON.stringify(payload);
      return raw.length <= WAL_MAX_BYTES ? lsSet(JOURNAL_KEY, raw) : false;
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
      req.onupgradeneeded = (ev) => {
        const d = req.result;
        const tx = req.transaction;
        if (ev.oldVersion > 0 && ev.oldVersion < IDB_VERSION) {
          for (const name of Array.from(d.objectStoreNames)) d.deleteObjectStore(name);
        }
        if (!d.objectStoreNames.contains(STORE_META)) d.createObjectStore(STORE_META, { keyPath: 'key' });
        if (!d.objectStoreNames.contains(STORE_GOALS)) {
          const gs = d.createObjectStore(STORE_GOALS, { keyPath: 'id' });
          gs.createIndex('status', 'status', { unique: false });
          gs.createIndex('kind', 'kind', { unique: false });
        } else if (tx) {
          const gs = tx.objectStore(STORE_GOALS);
          if (!gs.indexNames.contains('status')) gs.createIndex('status', 'status', { unique: false });
          if (!gs.indexNames.contains('kind')) gs.createIndex('kind', 'kind', { unique: false });
        }
        if (!d.objectStoreNames.contains(STORE_DAYS)) d.createObjectStore(STORE_DAYS, { keyPath: 'date' });
        if (!d.objectStoreNames.contains(STORE_CALENDAR)) {
          const cs = d.createObjectStore(STORE_CALENDAR, { keyPath: 'id' });
          cs.createIndex('startDate', 'startDate', { unique: false });
          cs.createIndex('source', 'source', { unique: false });
          cs.createIndex('externalUid', 'externalUid', { unique: false });
        }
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

  function readIdbCore(d) {
    return new Promise((resolve, reject) => {
      const tx = d.transaction([STORE_META, STORE_GOALS, STORE_DAYS, STORE_CALENDAR], 'readonly');
      const mReq = tx.objectStore(STORE_META).get(META_KEY);
      const gReq = tx.objectStore(STORE_GOALS).getAll();
      const dReq = tx.objectStore(STORE_DAYS).getAll();
      const cReq = tx.objectStore(STORE_CALENDAR).getAll();
      tx.oncomplete = () => {
        const days = {};
        for (const row of (Array.isArray(dReq.result) ? dReq.result : [])) {
          if (row && typeof row.date === 'string') days[row.date] = row;
        }
        const calendar = {};
        for (const row of (Array.isArray(cReq.result) ? cReq.result : [])) {
          if (row && typeof row.id === 'string') calendar[row.id] = row;
        }
        resolve({
          meta: mReq.result || null,
          goals: Array.isArray(gReq.result) ? gReq.result : [],
          days,
          calendar
        });
      };
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB core read failed'));
    });
  }

  function readNotesIdb(d) {
    return new Promise((resolve, reject) => {
      const tx = d.transaction([STORE_NOTES], 'readonly');
      const nReq = tx.objectStore(STORE_NOTES).getAll();
      tx.oncomplete = () => {
        const notes = {};
        for (const row of (Array.isArray(nReq.result) ? nReq.result : [])) {
          if (row && typeof row.key === 'string') notes[row.key] = row;
        }
        resolve(notes);
      };
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB notes read failed'));
    });
  }

  function readIdbKeys(d, changed) {
    return new Promise((resolve, reject) => {
      const stores = [STORE_META];
      const goalKeys = Array.isArray(changed.goals) ? changed.goals : [];
      const dayKeys = Array.isArray(changed.days) ? changed.days : [];
      const calKeys = Array.isArray(changed.calendar) ? changed.calendar : [];
      const noteKeys = Array.isArray(changed.notes) ? changed.notes : [];
      if (goalKeys.length > 0) stores.push(STORE_GOALS);
      if (dayKeys.length > 0) stores.push(STORE_DAYS);
      if (calKeys.length > 0) stores.push(STORE_CALENDAR);
      if (noteKeys.length > 0 && notesHydrated) stores.push(STORE_NOTES);

      const tx = d.transaction(stores, 'readonly');
      const mReq = tx.objectStore(STORE_META).get(META_KEY);
      const gReqs = goalKeys.map((id) => [id, tx.objectStore(STORE_GOALS).get(id)]);
      const dReqs = dayKeys.map((k) => [k, tx.objectStore(STORE_DAYS).get(k)]);
      const cReqs = calKeys.map((id) => [id, tx.objectStore(STORE_CALENDAR).get(id)]);
      const nReqs = (notesHydrated ? noteKeys : []).map((k) => [k, tx.objectStore(STORE_NOTES).get(k)]);
      tx.oncomplete = () => {
        resolve({
          meta: mReq.result || null,
          goals: gReqs.map(([id, r]) => [id, r.result || null]),
          days: dReqs.map(([k, r]) => [k, r.result || null]),
          calendar: cReqs.map(([id, r]) => [id, r.result || null]),
          notes: nReqs.map(([k, r]) => [k, r.result || null])
        });
      };
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB targeted read failed'));
    });
  }

  function applyStorePatch(tx, storeName, puts, deletes, clearFirst = false) {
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

  function commitIdb(d, batch) {
    return new Promise((resolve, reject) => {
      const stores = [STORE_META];
      const touchGoals = batch.replaceAll || batch.goals.length > 0 || batch.deletedGoals.length > 0;
      const touchDays = batch.replaceAll || batch.days.length > 0 || batch.deletedDays.length > 0;
      const touchCal = batch.replaceAll || batch.calendar.length > 0 || batch.deletedCalendar.length > 0;
      const touchNotes = batch.replaceAll && batch.notes !== null;
      if (touchGoals) stores.push(STORE_GOALS);
      if (touchDays) stores.push(STORE_DAYS);
      if (touchCal) stores.push(STORE_CALENDAR);
      if (touchNotes) stores.push(STORE_NOTES);

      const tx = d.transaction(stores, 'readwrite');
      if (batch.meta) tx.objectStore(STORE_META).put(batch.meta);
      if (touchGoals) applyStorePatch(tx, STORE_GOALS, batch.goals, batch.deletedGoals, batch.replaceAll);
      if (touchDays) applyStorePatch(tx, STORE_DAYS, batch.days, batch.deletedDays, batch.replaceAll);
      if (touchCal) applyStorePatch(tx, STORE_CALENDAR, batch.calendar, batch.deletedCalendar, batch.replaceAll);
      if (touchNotes) applyStorePatch(tx, STORE_NOTES, batch.notes, [], true);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB commit failed'));
    });
  }

  function commitNotesIdb(d, ops, clearFirst = false) {
    return new Promise((resolve, reject) => {
      const tx = d.transaction([STORE_NOTES], 'readwrite');
      const puts = ops.filter((op) => Boolean(op.rec)).map((op) => op.rec);
      const deletes = ops.filter((op) => !op.rec).map((op) => op.key);
      applyStorePatch(tx, STORE_NOTES, puts, deletes, clearFirst);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB notes commit failed'));
    });
  }

  async function flushNowUnlocked(clearFallbackJournal = false) {
    if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
    if (!hydrated || mode === 'readonly') return false;
    if (!hasDirtyBag(pending)) return true;

    if (mode === 'fallback') {
      const wasReplace = pending.replaceAll;
      clearDirtyBag(pending);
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
      if (!pending.replaceAll && !pending.skipWal) writeJournal(false);
      setStatus('Storage: IDB Reopen Queued · Journal Armed', true);
      return false;
    }

    const prevSeq = lastBroadcastSeq;
    const targetSeq = state.seq;
    const targetJournalTs = Number(readJournal()?.ts) || 0;
    const targetNoteEpoch = noteEpoch;
    const includeNotesInReplace = Boolean(pending.replaceAll && notesHydrated);
    inFlight.meta = pending.meta;
    inFlight.replaceAll = pending.replaceAll;
    inFlight.skipWal = pending.skipWal;
    inFlight.goals = new Set(pending.goals);
    inFlight.deletedGoals = new Set(pending.deletedGoals);
    inFlight.days = new Set(pending.days);
    inFlight.deletedDays = new Set(pending.deletedDays);
    inFlight.calendar = new Set(pending.calendar);
    inFlight.deletedCalendar = new Set(pending.deletedCalendar);
    clearDirtyBag(pending);

    const goalById = new Map(state.goals.map((g) => [g.id, g]));
    const goalIds = inFlight.replaceAll ? state.goals.map((g) => g.id) : Array.from(inFlight.goals);
    const delGoalIds = inFlight.replaceAll ? [] : Array.from(inFlight.deletedGoals).filter((id) => !goalById.has(id));
    const dayKeys = inFlight.replaceAll ? Object.keys(state.days) : Array.from(inFlight.days);
    const delDayKeys = inFlight.replaceAll ? [] : Array.from(inFlight.deletedDays).filter((k) => !state.days[k]);
    const calIds = inFlight.replaceAll ? Object.keys(state.calendar) : Array.from(inFlight.calendar);
    const delCalIds = inFlight.replaceAll ? [] : Array.from(inFlight.deletedCalendar).filter((id) => !state.calendar[id]);

    const batch = {
      replaceAll: inFlight.replaceAll,
      meta: extractMeta(state),
      goals: goalIds.map((id) => goalById.get(id)).filter(Boolean).map(cloneGoal),
      deletedGoals: delGoalIds,
      days: dayKeys.filter((k) => Boolean(state.days[k])).map((k) => extractDay(k, state.days[k])),
      deletedDays: delDayKeys,
      calendar: calIds.filter((id) => Boolean(state.calendar[id])).map((id) => cloneCalendarEvent(state.calendar[id])),
      deletedCalendar: delCalIds,
      notes: includeNotesInReplace ? extractNotesList(state.notes) : null
    };

    const changedSummary = {
      replaceAll: inFlight.replaceAll,
      meta: true,
      goals: goalIds,
      deletedGoals: delGoalIds,
      days: dayKeys,
      deletedDays: delDayKeys,
      calendar: calIds,
      deletedCalendar: delCalIds
    };

    setStatus('Storage: IndexedDB · Syncing…', false);
    try {
      await commitIdb(activeDb, batch);
      const committedReplaceAll = inFlight.replaceAll;
      clearDirtyBag(inFlight);
      inFlightBusy = false;

      if (committedReplaceAll && includeNotesInReplace && targetNoteEpoch === noteEpoch && !hasUncommittedNotes()) {
        noteReplaceAllPending = false;
        noteWriteFailed = false;
        fallbackDeletedNotes.clear();
        clearNoteWalIfSafe(null, true);
      }
      broadcastCommit('state', changedSummary, prevSeq, targetSeq);
      lastBroadcastSeq = targetSeq;
      if (hasDirtyBag(pending)) return flushNowUnlocked(clearFallbackJournal);
      if (state.seq === targetSeq) clearJournalIfCommitted(targetSeq, targetJournalTs, clearFallbackJournal || committedReplaceAll);
      recoveredStatusActive = false;
      if (!hasUncommittedNotes() && !noteWriteFailed) setStatus(idleIdbStatus(), false);
      if (onStateCommitted) onStateCommitted();
      return true;
    } catch (err) {
      resetDbIfClosed(activeDb, err);
      const failedReplaceAll = inFlight.replaceAll;
      const failedSkipWal = inFlight.skipWal;
      pending.meta = true;
      pending.replaceAll = pending.replaceAll || failedReplaceAll;
      pending.skipWal = pending.skipWal || failedSkipWal;
      inFlight.goals.forEach((id) => pending.goals.add(id));
      inFlight.deletedGoals.forEach((id) => pending.deletedGoals.add(id));
      inFlight.days.forEach((k) => pending.days.add(k));
      inFlight.deletedDays.forEach((k) => pending.deletedDays.add(k));
      inFlight.calendar.forEach((id) => pending.calendar.add(id));
      inFlight.deletedCalendar.forEach((id) => pending.deletedCalendar.add(id));
      clearDirtyBag(inFlight);
      inFlightBusy = false;
      if (!failedReplaceAll && !failedSkipWal) writeJournal(false);
      setStatus('Storage: IDB Retry Queued · Journal Armed', true);
      return false;
    }
  }
  const flushNow = () => withStorageLock(() => flushNowUnlocked());

  async function flushNotesNowUnlocked(clearFallbackNoteWal = false) {
    if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; }
    if (!hydrated || mode === 'readonly' || (mode === 'idb' && !notesHydrated)) return false;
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
      broadcastCommit('notes', { replaceAll: clearFirst, meta: false, notes: keys }, state.seq, state.seq);
      if (onNoteCommitted) onNoteCommitted(keys, true);
      if (notePending.size > 0 || noteReplaceAllPending) return flushNotesNowUnlocked(clearFallbackNoteWal);
      clearNoteWalIfSafe(targetWalTs, clearFallbackNoteWal || clearFirst);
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
      if (key.startsWith('domain:')) {
        rec.domainId = key.slice(7);
        if (meta.goalId) rec.goalId = String(meta.goalId).slice(0, 48);
      } else if (key.startsWith('goal:')) {
        rec.goalId = key.slice(5);
      } else if (key.startsWith('diary:')) {
        rec.date = key.slice(6);
      }
      state.notes[key] = rec;
      fallbackDeletedNotes.delete(key);
      if (!notesHydrated) preHydrateNotes.set(key, { ...rec });
    } else {
      delete state.notes[key];
      fallbackDeletedNotes.add(key);
      if (!notesHydrated) preHydrateNotes.set(key, null);
    }

    notePending.add(key);

    if (mode === 'fallback') {
      notePending.clear();
      const ok = writeNoteWal(true, false);
      if (onNoteCommitted) onNoteCommitted([key], ok);
      return true;
    }

    const kickNotesFlush = () => {
      if (!hydrated || mode !== 'idb') return;
      if (notesHydrated) void flushNotesNow();
      else void ensureNotesHydrated();
    };
    if (immediate) {
      writeNoteWal(false);
      kickNotesFlush();
    } else {
      if (noteDebounceId !== null) clearTimeout(noteDebounceId);
      noteDebounceId = setTimeout(() => {
        noteDebounceId = null;
        if (notePending.size > 0) {
          writeNoteWal(false);
          kickNotesFlush();
        }
      }, NOTE_DEBOUNCE_MS);
    }
    return true;
  }

  function deleteNotes(keys) {
    for (const k of keys) {
      if (isValidNoteKey(k) && (!notesHydrated || state.notes[k])) saveNote(k, '', {}, true);
    }
  }

  function addKeysToSet(target, opposite, rawList, singleVal) {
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
      notesHydrated = true;
      preHydrateNotes.clear();
      clearDirtyBag(pending);
      pending.replaceAll = true;
      pending.meta = true;
      pending.skipWal = true;
      notePending.clear();
      noteReplaceAllPending = false;
      if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; }
      if (mode === 'fallback') writeNoteWal(true, true);
    } else {
      if (opts.meta !== false) pending.meta = true;
      if (opts.bulk) {
        if (!hasDirtyBag(pending)) pending.skipWal = true;
      } else {
        pending.skipWal = false;
      }
      if (opts.goals === true) {
        for (const g of state.goals) {
          pending.goals.add(g.id);
          pending.deletedGoals.delete(g.id);
        }
      }
      addKeysToSet(pending.goals, pending.deletedGoals, opts.goalIds, opts.goalId);
      addKeysToSet(pending.deletedGoals, pending.goals, opts.deletedGoalIds, opts.deletedGoalId);
      addKeysToSet(pending.days, pending.deletedDays, opts.dayKeys, opts.dayKey);
      addKeysToSet(pending.deletedDays, pending.days, opts.deletedDayKeys, opts.deletedDayKey);
      addKeysToSet(pending.calendar, pending.deletedCalendar, opts.calendarIds, opts.calendarId);
      addKeysToSet(pending.deletedCalendar, pending.calendar, opts.deletedCalendarIds, opts.deletedCalendarId);
      if (opts.dayKey && state.days[opts.dayKey]) state.days[opts.dayKey].updatedAt = state.updatedAt;
      if (Array.isArray(opts.dayKeys)) {
        for (const dk of opts.dayKeys) {
          if (dk && state.days[dk]) state.days[dk].updatedAt = state.updatedAt;
        }
      }
    }

    if (mode === 'fallback') {
      const ok = writeJournal(true, Boolean(opts.replaceAll));
      clearDirtyBag(pending);
      if (ok && onStateCommitted) onStateCommitted();
      return true;
    }

    const skipWalCommit = Boolean(opts.replaceAll || opts.bulk);
    if (opts.immediate || skipWalCommit) {
      if (!skipWalCommit) writeJournal(false);
      if (hydrated && mode === 'idb') void flushNow();
    } else {
      if (debounceId !== null) clearTimeout(debounceId);
      debounceId = setTimeout(() => {
        debounceId = null;
        if (hasDirtyBag(pending)) {
          if (!pending.skipWal && !pending.replaceAll) writeJournal(false);
          if (hydrated && mode === 'idb') void flushNow();
        }
      }, 180);
    }
    return true;
  }

  function flushEmergencySync() {
    if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
    if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; }
    if (isReadOnlyMode()) return;
    if (hasUncommitted()) {
      writeJournal(mode === 'fallback', Boolean(pending.replaceAll || inFlight.replaceAll));
      if (hydrated && mode === 'idb' && !inFlightBusy) void flushNow();
    }
    if (pending.replaceAll || inFlight.replaceAll) {
      if (mode === 'fallback') writeNoteWal(true, true);
    } else if (hasUncommittedNotes() || noteReplaceAllPending) {
      writeNoteWal(mode === 'fallback' || noteReplaceAllPending, noteReplaceAllPending);
      if (hydrated && mode === 'idb' && !noteInFlightBusy) void flushNotesNow();
    }
  }

  function replayPreHydrateNotes(isFallback) {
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
    preHydrateNotes.clear();
  }

  function replayPreHydrate(isFallback) {
    const prevSeq = state.seq;
    for (const op of preHydrateOps) op();
    if (preHydrateOps.length > 0) {
      state.seq = Math.max(prevSeq, state.seq) + 1;
      state.updatedAt = Date.now();
    }
    if (isFallback) replayPreHydrateNotes(true);
  }

  function enterReadOnlyFromSnapshot(opened, snap, loadedNotes = {}) {
    closeDbSafe(opened);
    state = sanitizeState({
      ...snap.meta,
      goals: snap.goals,
      days: snap.days,
      calendar: snap.calendar || {},
      notes: loadedNotes
    });
    mode = 'readonly';
    hydrated = true;
    notesHydrated = true;
    clearDirtyBag(pending);
    notePending.clear();
    preHydrateOps.length = 0;
    preHydrateNotes.clear();
    setStatus(`Storage: Read-Only (DB v${snap.meta.version} > app v${SCHEMA_VERSION})`, true);
    showToast('Newer database version detected — opened read-only to protect your data.');
  }

  async function hydrateNotesUnlocked() {
    if (notesHydrated || mode !== 'idb') {
      notesHydrated = true;
      return true;
    }
    const startEpoch = noteEpoch;
    const noteWal = readNoteWal();
    try {
      const opened = await ensureDb();
      const idbNotes = await readNotesIdb(opened);
      if (startEpoch !== noteEpoch || notesHydrated) return true;

      const merged = sanitizeNotes(idbNotes);
      let notesRecovered = false;
      if (noteWal) {
        const walNewer = (Number(noteWal.ts) || 0) >= state.updatedAt;
        if (noteWal.replaceAll && walNewer) {
          Object.keys(merged).forEach((k) => delete merged[k]);
          Object.assign(merged, sanitizeNotes(noteWal.entries));
          noteReplaceAllPending = true;
          notesRecovered = true;
        } else if (!noteWal.replaceAll) {
          for (const [k, entry] of Object.entries(noteWal.entries)) {
            if (!isValidNoteKey(k) || !entry || typeof entry !== 'object') continue;
            const existing = merged[k];
            const walTs = Number(entry.updatedAt) || 0;
            if (!existing || walTs >= (existing.updatedAt || 0)) {
              if (entry.deleted) {
                if (existing) { delete merged[k]; notePending.add(k); notesRecovered = true; }
              } else {
                const clean = sanitizeNote(k, entry);
                if (clean) { merged[k] = clean; notePending.add(k); notesRecovered = true; }
              }
            }
          }
        }
        if (!notesRecovered) clearNoteWalIfSafe(Number(noteWal.ts) || 0, true);
      }

      state.notes = merged;
      replayPreHydrateNotes(false);
      notesHydrated = true;

      if (notePending.size > 0 || noteReplaceAllPending) {
        await flushNotesNowUnlocked(notesRecovered);
      }
      if (onNotesHydrated) onNotesHydrated();
      return true;
    } catch (_err) {
      return false;
    }
  }

  function ensureNotesHydrated() {
    if (notesHydrated || mode !== 'idb') {
      if (mode !== 'init') notesHydrated = true;
      return Promise.resolve(true);
    }
    if (!notesHydratePromise) {
      notesHydratePromise = withStorageLock(hydrateNotesUnlocked).finally(() => {
        notesHydratePromise = null;
      });
    }
    return notesHydratePromise;
  }

  function scheduleDeferredNotesHydration() {
    if (notesHydrated || mode !== 'idb') return;
    const kick = () => { void ensureNotesHydrated(); };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(kick, { timeout: 600 });
    } else {
      setTimeout(kick, 40);
    }
  }

  async function hydrateUnlocked() {
    const journal = readJournal();
    const noteWal = readNoteWal();
    try {
      const opened = await ensureDb();
      const snap = await readIdbCore(opened);

      if (snap.meta && typeof snap.meta.version === 'number' && snap.meta.version > SCHEMA_VERSION) {
        const roNotes = await readNotesIdb(opened).catch(() => ({}));
        enterReadOnlyFromSnapshot(opened, snap, roNotes);
        return;
      }

      mode = 'idb';
      if (!preHydrateReplaced) notesHydrated = false;
      const hasStore = Boolean(snap.meta && snap.meta.version === SCHEMA_VERSION);
      let base = hasStore
        ? sanitizeState({ ...snap.meta, goals: snap.goals, days: snap.days, calendar: snap.calendar, notes: {} })
        : createDefaultState();
      let recovered = false;

      if (journal) {
        const newer = !hasStore || (Number(journal.seq) || 0) > base.seq || (Number(journal.ts) || 0) > base.updatedAt;
        if (newer) {
          const days = journal.replaceAll ? {} : { ...base.days };
          if (journal.days && typeof journal.days === 'object') {
            for (const [k, v] of Object.entries(journal.days)) {
              if (parseIsoDate(k)) days[k] = v;
            }
          }
          if (Array.isArray(journal.deletedDays)) {
            for (const k of journal.deletedDays) delete days[k];
          }
          const calendar = journal.replaceAll ? {} : { ...base.calendar };
          if (journal.calendar && typeof journal.calendar === 'object') {
            for (const [id, evt] of Object.entries(journal.calendar)) calendar[id] = evt;
          }
          if (Array.isArray(journal.deletedCalendar)) {
            for (const id of journal.deletedCalendar) delete calendar[id];
          }
          base = sanitizeState({
            ...base,
            ...(journal.meta && typeof journal.meta === 'object' ? journal.meta : {}),
            goals: Array.isArray(journal.goals) ? journal.goals : base.goals,
            days,
            calendar,
            notes: base.notes,
            seq: Math.max(base.seq, Number(journal.seq) || 0),
            updatedAt: Math.max(base.updatedAt, Number(journal.ts) || Date.now())
          });
          recovered = true;
        } else {
          clearJournalIfCommitted(base.seq, Math.max(base.updatedAt, Number(journal.ts) || 0), true);
        }
      }

      if (!preHydrateReplaced) {
        const prevSeq = state.seq;
        state = base;
        if (prevSeq > state.seq && preHydrateOps.length > 0) state.seq = prevSeq;
        replayPreHydrate(false);
      }
      preHydrateReplaced = false;
      preHydrateOps.length = 0;
      hydrated = true;
      lastBroadcastSeq = hasStore ? (Number(snap.meta.seq) || 0) : 0;

      let committed = true;
      if (!hasStore || recovered || hasDirtyBag(pending)) {
        if (!hasStore) {
          pending.replaceAll = true;
          pending.meta = true;
        } else if (recovered) {
          pending.replaceAll = Boolean(journal && journal.replaceAll);
          pending.meta = true;
          if (journal && Array.isArray(journal.goals)) {
            const survivingGoalIds = new Set(state.goals.map((g) => g.id));
            for (const g of state.goals) pending.goals.add(g.id);
            for (const oldG of (Array.isArray(snap.goals) ? snap.goals : [])) {
              if (oldG && oldG.id && !survivingGoalIds.has(oldG.id)) pending.deletedGoals.add(oldG.id);
            }
            if (Array.isArray(journal.deletedGoals)) {
              for (const id of journal.deletedGoals) {
                if (id && !survivingGoalIds.has(id)) pending.deletedGoals.add(id);
              }
            }
          }
          if (journal && journal.days) Object.keys(journal.days).forEach((k) => pending.days.add(k));
          if (journal && Array.isArray(journal.deletedDays)) journal.deletedDays.forEach((k) => pending.deletedDays.add(k));
          if (journal && journal.calendar) Object.keys(journal.calendar).forEach((id) => pending.calendar.add(id));
          if (journal && Array.isArray(journal.deletedCalendar)) journal.deletedCalendar.forEach((id) => pending.deletedCalendar.add(id));
        }
        committed = await flushNowUnlocked(recovered);
      } else {
        lastBroadcastSeq = state.seq;
        if (journal) clearJournalIfCommitted(base.seq, Math.max(base.updatedAt, Number(journal.ts) || 0), true);
      }

      if (committed) {
        recoveredStatusActive = recovered;
        setStatus(recovered ? 'Storage: IndexedDB · Journal Recovered' : idleIdbStatus(), false);
        if (recovered) showToast('Recovered unsaved changes from emergency journal into IndexedDB.');
      }
      ensureSyncChannel();
      void requestPersistence();
      scheduleDeferredNotesHydration();
    } catch (_err) {
      closeDbSafe(db);
      if (!preHydrateReplaced) {
        const fallbackNotes = noteWal ? sanitizeNotes(noteWal.entries) : {};
        if (journal) {
          state = sanitizeState({
            ...(journal.meta || {}),
            goals: journal.goals || undefined,
            days: journal.days || {},
            calendar: journal.calendar || {},
            notes: fallbackNotes,
            seq: Number(journal.seq) || 0,
            updatedAt: Number(journal.ts) || 0
          });
        } else if (Object.keys(fallbackNotes).length > 0) {
          state.notes = fallbackNotes;
        }
        replayPreHydrate(true);
      }
      clearDirtyBag(pending);
      notePending.clear();
      noteReplaceAllPending = false;
      preHydrateOps.length = 0;
      preHydrateNotes.clear();
      hydrated = true;
      notesHydrated = true;
      mode = 'fallback';
      setStatus('Storage: Emergency Journal Only (IDB unavailable)', true);
      const wasReplaced = preHydrateReplaced;
      preHydrateReplaced = false;
      writeJournal(true, wasReplaced);
      writeNoteWal(true, wasReplaced);
      if (!fallbackNotified) {
        fallbackNotified = true;
        showToast('IndexedDB unavailable — using lean emergency journal. Export backups regularly.');
      }
    }
  }
  const hydrate = () => withStorageLock(hydrateUnlocked);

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

  async function syncFromRemoteUnlocked(hint = null) {
    if (!hydrated || mode !== 'idb' || inFlightBusy || noteInFlightBusy || hasUncommitted() || hasUncommittedNotes()) return false;
    try {
      const opened = await ensureDb();
      const ch = hint?.changed;
      const isNotesHint = hint?.kind === 'notes';
      const canUseTargeted = Boolean(
        ch && !ch.replaceAll && (
          isNotesHint
            ? Number.isInteger(hint.seq) && hint.seq === state.seq
            : Number.isInteger(hint.seq) && Number.isInteger(hint.prevSeq) && hint.prevSeq <= state.seq
        )
      );

      if (canUseTargeted) {
        const patch = await readIdbKeys(opened, ch);
        if (!patch.meta) return false;
        if (typeof patch.meta.version === 'number' && patch.meta.version > SCHEMA_VERSION) {
          const fullSnap = await readIdbCore(opened);
          const roNotes = await readNotesIdb(opened).catch(() => ({}));
          enterReadOnlyFromSnapshot(opened, fullSnap, roNotes);
          return true;
        }
        if (patch.meta.version !== SCHEMA_VERSION) return false;

        const metaSeq = Number(patch.meta.seq) || 0;
        const contiguous = isNotesHint
          ? metaSeq === state.seq
          : (metaSeq === hint.seq && hint.prevSeq <= state.seq);

        if (contiguous) {
          const seqNewer = metaSeq > state.seq || (Number(patch.meta.updatedAt) || 0) > state.updatedAt;
          const notesTouched = patch.notes.length > 0;
          if (!seqNewer && !notesTouched) return false;

          const nextGoals = state.goals.map(cloneGoal);
          const delGoals = new Set(Array.isArray(ch.deletedGoals) ? ch.deletedGoals : []);
          const filteredGoals = delGoals.size > 0 ? nextGoals.filter((g) => !delGoals.has(g.id)) : nextGoals;
          for (const [id, rec] of patch.goals) {
            const idx = filteredGoals.findIndex((g) => g.id === id);
            if (rec) {
              if (idx >= 0) filteredGoals[idx] = rec;
              else filteredGoals.push(rec);
            } else if (idx >= 0) {
              filteredGoals.splice(idx, 1);
            }
          }

          const nextDays = { ...state.days };
          for (const k of (Array.isArray(ch.deletedDays) ? ch.deletedDays : [])) delete nextDays[k];
          for (const [k, rec] of patch.days) {
            if (rec) nextDays[k] = rec;
            else delete nextDays[k];
          }

          const nextCal = { ...state.calendar };
          for (const id of (Array.isArray(ch.deletedCalendar) ? ch.deletedCalendar : [])) delete nextCal[id];
          for (const [id, rec] of patch.calendar) {
            if (rec) nextCal[id] = rec;
            else delete nextCal[id];
          }

          const nextNotes = { ...state.notes };
          for (const [k, rec] of patch.notes) {
            if (rec && rec.body) nextNotes[k] = rec;
            else delete nextNotes[k];
          }

          state = sanitizeState({
            ...patch.meta,
            goals: filteredGoals,
            days: nextDays,
            calendar: nextCal,
            notes: nextNotes
          });
          lastBroadcastSeq = state.seq;
          return true;
        }
      }

      const snap = await readIdbCore(opened);
      if (!snap.meta) return false;
      if (typeof snap.meta.version === 'number' && snap.meta.version > SCHEMA_VERSION) {
        const roNotes = await readNotesIdb(opened).catch(() => ({}));
        enterReadOnlyFromSnapshot(opened, snap, roNotes);
        return true;
      }
      if (snap.meta.version !== SCHEMA_VERSION) return false;
      const loadedNotes = notesHydrated ? await readNotesIdb(opened) : state.notes;
      const next = sanitizeState({
        ...snap.meta,
        goals: snap.goals,
        days: snap.days,
        calendar: snap.calendar,
        notes: loadedNotes
      });
      const seqNewer = next.seq > state.seq || next.updatedAt > state.updatedAt;
      const curNoteKeys = Object.keys(state.notes);
      const nextNoteKeys = Object.keys(next.notes);
      const notesChanged = notesHydrated && (curNoteKeys.length !== nextNoteKeys.length || nextNoteKeys.some((k) => {
        const a = state.notes[k];
        const b = next.notes[k];
        return !a || a.updatedAt !== b.updatedAt || a.body !== b.body;
      }));
      if (!seqNewer && !notesChanged) return false;
      state = next;
      lastBroadcastSeq = state.seq;
      return true;
    } catch (_err) {
      return false;
    }
  }
  const syncFromRemote = (hint = null) => withStorageLock(() => syncFromRemoteUnlocked(hint));

  const api = {
    hydrate, ensureNotesHydrated, mutate, saveNote, deleteNotes, flushNotesNow, flushEmergencySync,
    requestPersistence, syncFromRemote, broadcastTimerStart, probeRemoteActiveTimer,
    getMode: () => mode,
    getTabId: () => tabId,
    isPersisted: () => storagePersisted,
    isNotesHydrated: () => notesHydrated,
    isNotePending: (k) => notePending.has(k) || noteInFlight.has(k),
    isNoteWriteFailed: () => noteWriteFailed,
    setNoteCommitListener: (fn) => { onNoteCommitted = fn; },
    setStateCommitListener: (fn) => { onStateCommitted = fn; },
    setNotesHydratedListener: (fn) => { onNotesHydrated = fn; },
    setRemoteSyncListener: (fn) => { onRemoteSync = fn; ensureSyncChannel(); },
    setRemoteTimerListener: (fn) => { onRemoteTimerStart = fn; ensureSyncChannel(); },
    setReadOnlyListener: (fn) => { onReadOnlyBlocked = typeof fn === 'function' ? fn : null; lastReadOnlyNotifyAt = 0; },
    setTimerActiveProvider: (fn) => { isLocalTimerRunning = typeof fn === 'function' ? fn : () => false; ensureSyncChannel(); }
  };
  return api;
})();
