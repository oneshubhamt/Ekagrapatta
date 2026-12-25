/* =========================================================================
 * 3A. STORAGE SCOPE, ENTITY EXTRACTORS, RAW INDEXEDDB, LOCKS & SYNC CHANNEL
 * ========================================================================= */
function createStorageScope(profileId = '') {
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

const storageScope = createStorageScope();

function extractMetaClock(s) {
  const c = s?.clock || {};
  return {
    key: META_CLOCK_KEY,
    version: SCHEMA_VERSION,
    seq: clampInt(c.seq, 0, Number.MAX_SAFE_INTEGER, 0),
    updatedAt: clampInt(c.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0),
    notesUpdatedAt: clampInt(c.notesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0)
  };
}

function extractMetaConfig(s) {
  const cfg = s?.config || {};
  const dayCutoffMin = sanitizeDayCutoff(cfg.dayCutoffMin);
  return {
    key: META_CONFIG_KEY,
    dayWindow: sanitizeDayWindow(cfg.dayWindow, dayCutoffMin),
    dayCutoffMin,
    focusMin: cfg.focusMin,
    restMin: cfg.restMin,
    autoRest: cfg.autoRest,
    timerEndBehavior: sanitizeTimerEndBehavior(cfg.timerEndBehavior),
    floorUnit: sanitizeFloorUnit(cfg.floorUnit),
    defaultRhythm: cloneRhythmProfile(cfg.defaultRhythm),
    seasons: cloneRhythmSeasons(cfg.seasons),
    restActivities: Array.isArray(cfg.restActivities) ? cloneRestActivities(cfg.restActivities) : null,
    restRatingPrompt: cfg.restRatingPrompt !== false,
    voice: cfg.voice === 'direct' ? 'direct' : 'calm',
    frictionRules: Array.isArray(cfg.frictionRules) ? cloneFrictionRules(cfg.frictionRules) : null
  };
}

function extractMetaWorkspace(s) {
  const ws = s?.workspace || {};
  return {
    key: META_WORKSPACE_KEY,
    activeGoalContextId: ws.activeGoalContextId,
    activeDomainId: ws.activeDomainId
  };
}

function extractMetaLocal(s) {
  const loc = s?.local || {};
  return {
    key: META_LOCAL_KEY,
    lastBackupAt: clampInt(loc.lastBackupAt, 0, Number.MAX_SAFE_INTEGER, 0),
    intentText: typeof loc.intentText === 'string' ? loc.intentText.slice(0, 100) : '',
    posture: loc.posture === 'standing' ? 'standing' : 'seated',
    lastRestIdx: clampInt(loc.lastRestIdx, 0, 24, 0)
  };
}

function extractDevicePrefs(s) {
  const dev = s?.device || {};
  return {
    theme: dev.theme === 'dark' ? 'dark' : 'light',
    grayscale: Boolean(dev.grayscale),
    textScale: sanitizeTextScale(dev.textScale),
    chime: dev.chime !== false,
    railState: sanitizeRailState(dev.railState),
    railModules: sanitizeRailModules(dev.railModules),
    designCraft: sanitizeDesignCraft(dev.designCraft)
  };
}

function readDevicePrefs() {
  try {
    const raw = lsGet(storageScope.devicePrefsKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
  } catch (_err) {
    return null;
  }
}

function writeDevicePrefs(prefs) {
  const payload = JSON.stringify(sanitizeDevicePrefs(prefs));
  if (lsGet(storageScope.devicePrefsKey) === payload) return true;
  return lsSet(storageScope.devicePrefsKey, payload);
}

function extractBlock(b) {
  const isRest = b.kind === 'rest';
  const blkState = BLOCK_STATES.includes(b.state) ? b.state : 'inscribed';
  const rec = {
    id: b.id,
    kind: isRest ? 'rest' : 'focus',
    state: blkState,
    plannedMin: clampInt(b.plannedMin, 1, 240, isRest ? 5 : 25)
  };
  if (!isRest) {
    rec.goalId = String(b.goalId || '').slice(0, 48);
    rec.domainId = String(b.domainId || '').slice(0, 48);
    rec.posture = b.posture === 'standing' ? 'standing' : 'seated';
  }
  if (typeof b.intent === 'string' && b.intent) rec.intent = b.intent;
  if (!isRest) {
    if (blkState === 'bead') {
      rec.bucket = BLOCK_BUCKETS.includes(b.bucket) ? b.bucket : 'anytime';
    } else if (BLOCK_BUCKETS.includes(b.bucket)) {
      rec.bucket = b.bucket;
    }
    if (Number.isInteger(b.plannedStartMin)) rec.plannedStartMin = b.plannedStartMin;
  }
  if (blkState === 'inscribed') {
    if (b.startAt !== null && b.startAt !== undefined) rec.startAt = b.startAt;
    if (b.endAt !== null && b.endAt !== undefined) rec.endAt = b.endAt;
    if (b.actualMin !== null && b.actualMin !== undefined) rec.actualMin = b.actualMin;
    if (BLOCK_SOURCES.includes(b.source)) rec.source = b.source;
    if (!isRest && isValidRating(b.rating)) rec.rating = b.rating;
  }
  if (!isRest && b.ref && typeof b.ref === 'object') rec.ref = { ...b.ref };
  return rec;
}

function extractDay(date, d) {
  const rec = {
    date,
    updatedAt: clampInt(d.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0)
  };
  if (DAY_MODES.includes(d.dayMode)) rec.dayMode = d.dayMode;
  const floorLocked = sanitizeFloorLocked(d.floorLocked);
  if (floorLocked) {
    rec.floorLocked = floorLocked;
    if (d.floorPinned) rec.floorPinned = true;
  }
  if (d.napFree === false) rec.napFree = false;
  const headline = typeof d.headline === 'string' ? d.headline.trim().slice(0, 300) : '';
  if (headline) rec.headline = headline;
  const friction = {};
  for (const [k, v] of Object.entries(d.friction || {})) {
    if (v === true) friction[k] = true;
  }
  if (Object.keys(friction).length > 0) rec.friction = friction;
  const blocks = Array.isArray(d.blocks) ? d.blocks.map(extractBlock) : [];
  if (blocks.length > 0) rec.blocks = blocks;
  return rec;
}

function extractNotesList(notesMap) {
  const out = [];
  for (const rec of Object.values(notesMap || {})) {
    if (rec && rec.key && rec.body && rec.body.trim()) {
      out.push({ key: rec.key, body: rec.body, updatedAt: clampInt(rec.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0) });
    }
  }
  return out;
}

function createIdbTransport(scope = storageScope) {
  let db = null;
  let openingDbPromise = null;
  let localLockChain = Promise.resolve();
  const tabId = makeId('tab');
  let syncChannel = null;
  const pendingTimerProbes = new Map();
  let onRemoteSync = null;
  let onRemoteTimerStart = null;
  let isLocalTimerRunning = () => false;

  function ensureSyncChannel() {
    if (syncChannel || typeof BroadcastChannel !== 'function') return syncChannel;
    try {
      syncChannel = new BroadcastChannel(scope.syncChannelName);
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

  function broadcastCommit(kind, changed, prevSeq, commitSeq) {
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

  async function withStorageLock(fn) {
    const run = async () => {
      const locks = typeof navigator !== 'undefined' ? navigator.locks : null;
      if (locks && typeof locks.request === 'function') {
        let entered = false;
        try {
          return await locks.request(scope.lockName, async () => {
            entered = true;
            return fn();
          });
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

  function closeDbSafe(conn = db) {
    if (!conn) return;
    try { conn.close(); } catch (_err) { /* ignore */ }
    if (db === conn) db = null;
  }

  function resetDbIfClosed(conn, err) {
    const name = err?.name;
    const isLostConnAbort = (name === 'AbortError' || name === 'UnknownError')
      && /connection|closed|lost/i.test(String(err?.message || ''));
    if (name === 'InvalidStateError' || name === 'TransactionInactiveError' || isLostConnAbort) {
      closeDbSafe(conn);
      return true;
    }
    return false;
  }

  async function runWithDbRetry(fn, initialDb = null) {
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

  function openDb() {
    return new Promise((resolve, reject) => {
      const idb = typeof globalThis !== 'undefined'
        ? globalThis.indexedDB
        : (typeof window !== 'undefined' ? window.indexedDB : null);
      if (!idb) return reject(new Error('No IndexedDB'));
      let req;
      try { req = idb.open(scope.dbName, scope.dbVersion); } catch (e) { return reject(e); }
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

  function makeDaysKeyRange(kind, bound, open = false) {
    if (typeof IDBKeyRange === 'undefined' || !bound) return null;
    try {
      return kind === 'lower' ? IDBKeyRange.lowerBound(bound, open) : IDBKeyRange.upperBound(bound, open);
    } catch (_err) {
      return null;
    }
  }

  function readIdbCore(d, daysCutoff = null) {
    return new Promise((resolve, reject) => {
      const tx = d.transaction([STORE_META, STORE_GOALS, STORE_DAYS, STORE_CALENDAR], 'readonly');
      const ms = tx.objectStore(STORE_META);
      const ckReq = ms.get(META_CLOCK_KEY);
      const cfReq = ms.get(META_CONFIG_KEY);
      const wsReq = ms.get(META_WORKSPACE_KEY);
      const lcReq = ms.get(META_LOCAL_KEY);
      const gReq = tx.objectStore(STORE_GOALS).getAll();
      const dayRange = daysCutoff ? makeDaysKeyRange('lower', daysCutoff, false) : null;
      const ds = tx.objectStore(STORE_DAYS);
      const dReq = dayRange ? ds.getAll(dayRange) : ds.getAll();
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
          clock: ckReq.result || null,
          config: cfReq.result || null,
          workspace: wsReq.result || null,
          local: lcReq.result || null,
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

  function readOlderDaysIdb(d, cutoffDate) {
    return new Promise((resolve, reject) => {
      const tx = d.transaction([STORE_DAYS], 'readonly');
      const ds = tx.objectStore(STORE_DAYS);
      const range = makeDaysKeyRange('upper', cutoffDate, true);
      const dReq = range ? ds.getAll(range) : ds.getAll();
      tx.oncomplete = () => {
        const days = {};
        for (const row of (Array.isArray(dReq.result) ? dReq.result : [])) {
          if (row && typeof row.date === 'string' && (!cutoffDate || row.date < cutoffDate)) {
            days[row.date] = row;
          }
        }
        resolve(days);
      };
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB older days read failed'));
    });
  }

  function iterateNotesIdb(d, onRecord, shouldContinue = null) {
    return new Promise((resolve, reject) => {
      const tx = d.transaction([STORE_NOTES], 'readonly');
      const store = tx.objectStore(STORE_NOTES);
      let fallbackReq = null;
      if (typeof store.openCursor === 'function') {
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor || (shouldContinue && !shouldContinue())) return;
          const row = cursor.value;
          if (row && typeof row.key === 'string') onRecord(row);
          if (!shouldContinue || shouldContinue()) cursor.continue();
        };
      } else {
        fallbackReq = store.getAll();
      }
      tx.oncomplete = () => {
        if (fallbackReq) {
          for (const row of (Array.isArray(fallbackReq.result) ? fallbackReq.result : [])) {
            if (shouldContinue && !shouldContinue()) break;
            if (row && typeof row.key === 'string') onRecord(row);
          }
        }
        resolve();
      };
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB notes cursor failed'));
    });
  }

  async function readNotesIdb(d) {
    const notes = {};
    await iterateNotesIdb(d, (row) => { notes[row.key] = row; });
    return notes;
  }

  function readNoteKeysIdb(d) {
    return new Promise((resolve, reject) => {
      const tx = d.transaction([STORE_NOTES], 'readonly');
      const store = tx.objectStore(STORE_NOTES);
      const useGetAllKeys = typeof store.getAllKeys === 'function';
      const req = useGetAllKeys ? store.getAllKeys() : store.getAll();
      tx.oncomplete = () => {
        const keys = [];
        for (const item of (Array.isArray(req.result) ? req.result : [])) {
          const k = useGetAllKeys ? item : item?.key;
          if (typeof k === 'string' && isValidNoteKey(k)) keys.push(k);
        }
        resolve(keys);
      };
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB note keys read failed'));
    });
  }

  function readNoteIdb(d, key) {
    return new Promise((resolve, reject) => {
      const tx = d.transaction([STORE_NOTES], 'readonly');
      const req = tx.objectStore(STORE_NOTES).get(key);
      tx.oncomplete = () => resolve(req.result || null);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB note read failed'));
    });
  }

  function readIdbKeys(d, changed, includeNotes = false) {
    return new Promise((resolve, reject) => {
      const stores = [STORE_META];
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
      const ckReq = ms.get(META_CLOCK_KEY);
      const cfReq = changed.config ? ms.get(META_CONFIG_KEY) : null;
      const wsReq = changed.workspace ? ms.get(META_WORKSPACE_KEY) : null;
      const lcReq = changed.local ? ms.get(META_LOCAL_KEY) : null;
      const gReqs = goalKeys.map((id) => [id, tx.objectStore(STORE_GOALS).get(id)]);
      const dReqs = dayKeys.map((k) => [k, tx.objectStore(STORE_DAYS).get(k)]);
      const cReqs = calKeys.map((id) => [id, tx.objectStore(STORE_CALENDAR).get(id)]);
      const nReqs = (fetchNotes ? noteKeys : []).map((k) => [k, tx.objectStore(STORE_NOTES).get(k)]);
      tx.oncomplete = () => {
        resolve({
          clock: ckReq.result || null,
          config: cfReq ? (cfReq.result || null) : null,
          workspace: wsReq ? (wsReq.result || null) : null,
          local: lcReq ? (lcReq.result || null) : null,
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
      const ms = tx.objectStore(STORE_META);
      let resolvedNotesUpdatedAt = batch.clock ? clampInt(batch.clock.notesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0) : 0;
      if (batch.replaceAll) {
        ms.clear();
        if (batch.clock) ms.put(batch.clock);
      } else if (batch.clock) {
        const ckReq = ms.get(META_CLOCK_KEY);
        ckReq.onsuccess = () => {
          const cur = (ckReq.result && typeof ckReq.result === 'object') ? ckReq.result : null;
          const diskNotesUpd = cur ? clampInt(cur.notesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0) : 0;
          resolvedNotesUpdatedAt = Math.max(diskNotesUpd, resolvedNotesUpdatedAt);
          ms.put({ ...batch.clock, notesUpdatedAt: resolvedNotesUpdatedAt });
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

  function commitNotesIdb(d, ops, minNotesUpdatedAt = 0, fallbackSeq = 0) {
    return new Promise((resolve, reject) => {
      const tx = d.transaction([STORE_NOTES, STORE_META], 'readwrite');
      const puts = ops.filter((op) => Boolean(op.rec)).map((op) => op.rec);
      const deletes = ops.filter((op) => !op.rec).map((op) => op.key);
      applyStorePatch(tx, STORE_NOTES, puts, deletes, false);
      const ms = tx.objectStore(STORE_META);
      let finalNotesUpdatedAt = clampInt(minNotesUpdatedAt, 0, Number.MAX_SAFE_INTEGER, 0);
      const ckReq = ms.get(META_CLOCK_KEY);
      ckReq.onsuccess = () => {
        const cur = (ckReq.result && typeof ckReq.result === 'object') ? ckReq.result : null;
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

  function readClockMetaIdb(d) {
    return new Promise((resolve, reject) => {
      const tx = d.transaction([STORE_META], 'readonly');
      const req = tx.objectStore(STORE_META).get(META_CLOCK_KEY);
      tx.oncomplete = () => resolve(req.result || null);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB clock read failed'));
    });
  }

  function readLocalMetaIdb(d) {
    return new Promise((resolve, reject) => {
      const tx = d.transaction([STORE_META], 'readonly');
      const req = tx.objectStore(STORE_META).get(META_LOCAL_KEY);
      tx.oncomplete = () => resolve(req.result || null);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IDB local read failed'));
    });
  }

  function commitLocalIdb(d, localRec) {
    return new Promise((resolve, reject) => {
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
