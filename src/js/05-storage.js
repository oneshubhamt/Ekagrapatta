/* =========================================================================
 * 3. STORAGE ENGINE (INDEXEDDB v2 + LEAN LOCALSTORAGE WAL), AUDIO & WAKELOCK
 * ========================================================================= */
function extractMeta(s) {
  return {
    key: META_KEY, version: SCHEMA_VERSION, seq: s.seq, updatedAt: s.updatedAt,
    activeGoalId: s.activeGoalId, activeDomainId: s.activeDomainId,
    focusMin: s.focusMin, restMin: s.restMin, autoRest: s.autoRest,
    dailyFloor: s.dailyFloor, weekdayFloors: { ...(s.weekdayFloors || {}) }, posture: s.posture, intentText: s.intentText,
    theme: s.theme, grayscale: s.grayscale, chime: s.chime, lastRestIdx: s.lastRestIdx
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
  let mode = 'init';
  let hydrated = false;
  let debounceId = null;
  let inFlightBusy = false;
  let fallbackNotified = false;
  let preHydrateReplaced = false;
  const preHydrateOps = [];

  const pending = { meta: false, goals: false, days: new Set(), replaceAll: false };
  const inFlight = { meta: false, goals: false, days: new Set(), replaceAll: false };

  // Strictly isolated Notes persistence pipeline (never touches meta/goals/days or JOURNAL_KEY)
  let noteDebounceId = null;
  let noteInFlightBusy = false;
  let noteReplaceAllPending = false;
  let onNoteCommitted = null;
  const notePending = new Set();
  const noteInFlight = new Set();
  const preHydrateNotes = new Map(); // key -> record | null (null = deleted)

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

  function readNoteWal() {
    const p = readJsonLs(NOTE_WAL_KEY);
    return p && typeof p === 'object' && p.v === SCHEMA_VERSION && p.entries && typeof p.entries === 'object' ? p : null;
  }
  const clearNoteWal = () => lsDel(NOTE_WAL_KEY);

  function writeNoteWal(fullSnapshot, isReplaceAll = false) {
    try {
      const entries = {};
      if (fullSnapshot) {
        for (const [k, rec] of Object.entries(state.notes)) {
          if (rec && rec.body) entries[k] = { ...rec };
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
      if (json.length <= NOTE_WAL_MAX_BYTES) return lsSet(NOTE_WAL_KEY, json);
      return false;
    } catch (_err) { return false; }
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

  function writeJournal(fullFallback) {
    try {
      const payload = { v: SCHEMA_VERSION, seq: state.seq, ts: state.updatedAt || Date.now(), fallback: Boolean(fullFallback) };
      if (fullFallback) {
        payload.meta = extractMeta(state);
        payload.goals = cloneGoals(state.goals);
        payload.days = slimRecentDays();
        return lsSet(JOURNAL_KEY, JSON.stringify(payload));
      }

      const replaceAll = inFlight.replaceAll || pending.replaceAll;
      const unionDays = new Set([...inFlight.days, ...pending.days]);
      if (inFlight.meta || pending.meta || replaceAll) payload.meta = extractMeta(state);
      if (inFlight.goals || pending.goals || replaceAll) payload.goals = cloneGoals(state.goals);

      if (replaceAll) {
        const allDays = {};
        for (const k of Object.keys(state.days)) allDays[k] = extractDay(k, state.days[k]);
        const fullJson = JSON.stringify({ ...payload, replaceAll: true, days: allDays });
        if (fullJson.length <= WAL_MAX_BYTES) {
          return lsSet(JOURNAL_KEY, fullJson);
        }
        payload.replaceAll = false;
        payload.days = slimRecentDays();
      } else if (unionDays.size > 0) {
        payload.days = {};
        for (const k of unionDays) {
          if (state.days[k]) payload.days[k] = extractDay(k, state.days[k]);
        }
      }

      return lsSet(JOURNAL_KEY, JSON.stringify(payload));
    } catch (_err) { return false; }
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
        d.onversionchange = () => { d.close(); db = null; };
        resolve(d);
      };
      req.onerror = () => reject(req.error || new Error('IDB open failed'));
      req.onblocked = () => reject(new Error('IDB open blocked'));
    });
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

  async function flushNow() {
    if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
    if (!pending.meta && !pending.goals && pending.days.size === 0 && !pending.replaceAll) return true;

    if (mode === 'fallback') {
      pending.meta = pending.goals = pending.replaceAll = false;
      pending.days.clear();
      return writeJournal(true);
    }

    if (inFlightBusy) return false;
    if (!db) {
      try { db = await openDb(); } catch (_err) {
        writeJournal(false);
        setStatus('Storage: IDB Reopen Queued · Journal Armed', true);
        return false;
      }
    }

    inFlightBusy = true;
    const targetSeq = state.seq;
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
      await commitIdb(db, batch);
      const committedReplaceAll = inFlight.replaceAll;
      inFlight.meta = inFlight.goals = inFlight.replaceAll = false;
      inFlight.days.clear();
      inFlightBusy = false;

      if (committedReplaceAll && !hasUncommittedNotes()) {
        noteReplaceAllPending = false;
        clearNoteWal();
      }
      if (pending.meta || pending.goals || pending.days.size > 0 || pending.replaceAll) return flushNow();
      if (state.seq === targetSeq) clearJournal();
      if (!hasUncommittedNotes()) setStatus('Storage: IndexedDB · Journal Standby', false);
      return true;
    } catch (_err) {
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

  async function flushNotesNow() {
    if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; }
    if (notePending.size === 0 && !noteReplaceAllPending) return true;

    if (mode === 'fallback') {
      const committed = Array.from(notePending);
      notePending.clear();
      noteReplaceAllPending = false;
      writeNoteWal(true);
      if (onNoteCommitted) onNoteCommitted(committed);
      return true;
    }

    if (noteInFlightBusy) return false;
    if (!db) {
      try { db = await openDb(); } catch (_err) {
        writeNoteWal(noteReplaceAllPending, noteReplaceAllPending);
        return false;
      }
    }

    noteInFlightBusy = true;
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
      await commitNotesIdb(db, ops, clearFirst);
      noteInFlight.clear();
      noteInFlightBusy = false;

      if (notePending.size > 0 || noteReplaceAllPending) return flushNotesNow();
      clearNoteWal();
      if (onNoteCommitted) onNoteCommitted(keys);
      return true;
    } catch (_err) {
      if (clearFirst) noteReplaceAllPending = true;
      keys.forEach((k) => notePending.add(k));
      noteInFlight.clear();
      noteInFlightBusy = false;
      writeNoteWal(clearFirst, clearFirst);
      return false;
    }
  }

  function saveNote(key, body, meta = {}, immediate = false) {
    if (!isValidNoteKey(key)) return;
    const cleanBody = String(body || '').slice(0, NOTE_MAX_CHARS);
    const now = Date.now();

    if (cleanBody) {
      const rec = { key, body: cleanBody, updatedAt: now };
      if (key !== SCRATCH_KEY) {
        rec.domainId = key.slice(7);
        if (meta.goalId) rec.goalId = String(meta.goalId).slice(0, 48);
      }
      state.notes[key] = rec;
      if (!hydrated) preHydrateNotes.set(key, { ...rec });
    } else {
      delete state.notes[key];
      if (!hydrated) preHydrateNotes.set(key, null);
    }

    notePending.add(key);

    if (mode === 'fallback') {
      notePending.clear();
      writeNoteWal(true);
      if (onNoteCommitted) onNoteCommitted([key]);
      return;
    }

    if (immediate) {
      writeNoteWal(false);
      if (hydrated && db) void flushNotesNow();
    } else {
      if (noteDebounceId !== null) clearTimeout(noteDebounceId);
      noteDebounceId = setTimeout(() => {
        noteDebounceId = null;
        if (notePending.size > 0) {
          writeNoteWal(false);
          if (hydrated && db) void flushNotesNow();
        }
      }, NOTE_DEBOUNCE_MS);
    }
  }

  function deleteNotes(keys) {
    for (const k of keys) {
      if (isValidNoteKey(k) && state.notes[k]) saveNote(k, '', {}, true);
    }
  }

  function mutate(fn, opts = {}) {
    if (fn) fn();
    state.seq += 1;
    state.updatedAt = Date.now();

    if (!hydrated) {
      if (opts.replaceAll) preHydrateReplaced = true;
      else if (fn) preHydrateOps.push(fn);
    }

    if (opts.replaceAll) {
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
      writeJournal(true);
      if (opts.replaceAll) writeNoteWal(true);
      pending.meta = pending.goals = pending.replaceAll = false;
      pending.days.clear();
      return;
    }

    if (opts.immediate) {
      writeJournal(false);
      if (hydrated && db) void flushNow();
    } else {
      if (debounceId !== null) clearTimeout(debounceId);
      debounceId = setTimeout(() => {
        debounceId = null;
        if (pending.meta || pending.goals || pending.days.size > 0 || pending.replaceAll) {
          writeJournal(false);
          if (hydrated && db) void flushNow();
        }
      }, 180);
    }
  }

  function flushEmergencySync() {
    if (debounceId !== null) { clearTimeout(debounceId); debounceId = null; }
    if (noteDebounceId !== null) { clearTimeout(noteDebounceId); noteDebounceId = null; }
    if (hasUncommitted()) {
      writeJournal(mode === 'fallback');
      if (mode === 'idb' && db && !inFlightBusy) void flushNow();
    }
    if (pending.replaceAll || inFlight.replaceAll) {
      writeNoteWal(true, true);
    } else if (hasUncommittedNotes() || noteReplaceAllPending) {
      writeNoteWal(mode === 'fallback' || noteReplaceAllPending, noteReplaceAllPending);
      if (mode === 'idb' && db && !noteInFlightBusy) void flushNotesNow();
    }
  }

  async function hydrate() {
    const journal = readJournal();
    const noteWal = readNoteWal();
    try {
      db = await openDb();
      mode = 'idb';

      const snap = await readIdb(db);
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
          clearJournal();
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
        if (!notesRecovered) clearNoteWal();
      }

      if (!preHydrateReplaced) {
        const prevSeq = state.seq;
        state = base;
        for (const op of preHydrateOps) op();
        if (preHydrateOps.length > 0) {
          state.seq = Math.max(prevSeq, state.seq) + 1;
          state.updatedAt = Date.now();
        }
        for (const [k, rec] of preHydrateNotes.entries()) {
          if (rec) state.notes[k] = rec;
          else delete state.notes[k];
          notePending.add(k);
        }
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
        committed = await flushNow();
      } else {
        clearJournal();
      }

      let notesCommitted = true;
      if (notePending.size > 0 || noteReplaceAllPending) notesCommitted = await flushNotesNow();
      else clearNoteWal();

      if (committed && notesCommitted) {
        const anyRec = recovered || notesRecovered;
        setStatus(anyRec ? 'Storage: IndexedDB · Journal Recovered' : 'Storage: IndexedDB · Journal Standby', false);
        if (anyRec) showToast('Recovered unsaved changes from emergency journal into IndexedDB.');
      }
    } catch (_err) {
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
        for (const op of preHydrateOps) op();
        for (const [k, rec] of preHydrateNotes.entries()) {
          if (rec) state.notes[k] = rec;
          else delete state.notes[k];
        }
      }
      preHydrateOps.length = 0;
      preHydrateNotes.clear();
      hydrated = true;
      mode = 'fallback';
      setStatus('Storage: Emergency Journal Only (IDB unavailable)', true);
      writeJournal(true);
      writeNoteWal(true);
      if (!fallbackNotified) {
        fallbackNotified = true;
        showToast('IndexedDB unavailable — using lean emergency journal. Export backups regularly.');
      }
    }
  }

  return {
    hydrate, mutate, saveNote, deleteNotes, flushNotesNow, flushEmergencySync,
    isNotePending: (k) => notePending.has(k) || noteInFlight.has(k),
    setNoteCommitListener: (fn) => { onNoteCommitted = fn; }
  };
})();

function writeLiveAnchor() {
  if (!timer.running) return;
  const g = getActiveGoal();
  const d = getActiveDomain();
  lsSet(LIVE_KEY, JSON.stringify({
    v: SCHEMA_VERSION, phase: timer.phase, endsAt: timer.endsAt, totalSec: timer.totalSec,
    activeBlockMinutes: timer.activeBlockMinutes, isRecoverySprint: timer.isRecoverySprint,
    overrideFocusMin: timer.overrideFocusMin, startedDateKey: getActiveDateKey(),
    goalId: g.id, domainId: d.id, posture: state.posture,
    intent: state.intentText.trim().slice(0, 100)
  }));
}
const clearLiveAnchor = () => lsDel(LIVE_KEY);
function readLiveAnchor() {
  try {
    const raw = lsGet(LIVE_KEY);
    const p = raw ? JSON.parse(raw) : null;
    if (!p || p.v !== SCHEMA_VERSION || (p.phase !== 'focus' && p.phase !== 'rest')) return null;
    return (Number.isFinite(p.endsAt) && Number.isFinite(p.totalSec)) ? p : null;
  } catch (_err) { return null; }
}

let wakeLock = null;
async function acquireWakeLock() {
  if (!timer.running || document.hidden || wakeLock || !navigator.wakeLock?.request) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch (_err) { wakeLock = null; }
}
function releaseWakeLock() {
  if (!wakeLock) return;
  const ref = wakeLock;
  wakeLock = null;
  ref.release().catch(() => {});
}

let audioCtx = null;
function playChime(kind) {
  if (!state.chime) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    (kind === 'focus-done' ? [523.25, 659.25] : [440]).forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.22);
      gain.gain.setValueAtTime(0.0001, now + i * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.13, now + i * 0.22 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.22 + 1.25);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + i * 0.22);
      osc.stop(now + i * 0.22 + 1.3);
    });
  } catch (_err) { /* ignore */ }
}
