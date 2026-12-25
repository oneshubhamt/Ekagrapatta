/* =========================================================================
 * 5B. NOTES & DAILY DIARY DRAWER + ON-DEMAND SEARCH RENDERER
 * ========================================================================= */
function getNotesDiaryDateKey() {
  return isValidIsoDate(notesUi.diaryDateKey) ? notesUi.diaryDateKey : activeDateKey;
}

function getEffectiveNoteTarget() {
  if (notesUi.tab === 'scratch') {
    return { key: SCRATCH_KEY, goal: null, domain: null, dateKey: null, isActiveDomain: true };
  }
  if (notesUi.tab === 'diary') {
    const dk = getNotesDiaryDateKey();
    return { key: diaryNoteKey(dk), goal: null, domain: null, dateKey: dk, isActiveDomain: dk === activeDateKey };
  }
  const activeGoal = getActiveGoal();
  const activeDom = getActiveDomain();
  if (notesUi.pinnedDomainId) {
    const ctx = findDomainContext(notesUi.pinnedDomainId);
    if (ctx) {
      return {
        key: domainNoteKey(ctx.domain.id),
        goal: ctx.goal,
        domain: ctx.domain,
        dateKey: null,
        isActiveDomain: ctx.domain.id === activeDom.id
      };
    }
    notesUi.pinnedDomainId = null;
  }
  return {
    key: domainNoteKey(activeDom.id),
    goal: activeGoal,
    domain: activeDom,
    dateKey: null,
    isActiveDomain: true
  };
}

let notesSearchSeq = 0;
let notesSearchDebounceId = null;
let notesSearchStateRef = null;
let notesSearchRenderedSig = '';
let notesSearchPendingSig = '';

function clearNotesSearchTracking() {
  notesSearchStateRef = null;
  notesSearchRenderedSig = '';
  notesSearchPendingSig = '';
}

function resetNotesSearch() {
  if (notesSearchDebounceId) {
    clearTimeout(notesSearchDebounceId);
    notesSearchDebounceId = null;
  }
  notesSearchSeq += 1;
  clearNotesSearchTracking();
  notesUi.searchOpen = false;
  notesUi.searchQuery = '';
  byId('notes-search-input').value = '';
}

function renderNotesStatus() {
  const drawer = byId('notes-drawer');
  if (drawer.hidden) return;
  const target = getEffectiveNoteTarget();
  const rec = noteRepo.getCached(target.key);
  const len = rec ? rec.body.length : 0;
  const statusEl = byId('notes-meta-status');

  const readOnly = storage.getMode() === 'readonly';
  const noteLoading = storage.getMode() === 'idb' && !noteRepo.isLoaded(target.key);
  const nearCap = len >= Math.floor(NOTE_MAX_CHARS * 0.9);
  const savedAt = rec ? formatTimeFromTs(rec.updatedAt) : '';
  const savedTip = savedAt ? `Saved ${savedAt}` : 'Saved';
  statusEl.className = 'notes-status';

  if (readOnly) {
    statusEl.hidden = false;
    statusEl.classList.add('is-warn');
    statusEl.textContent = 'Read-only';
    statusEl.title = 'Storage is read-only — notes cannot be edited in an older app version.';
    statusEl.setAttribute('aria-label', 'Read-only');
  } else if (noteLoading) {
    statusEl.hidden = false;
    statusEl.textContent = '…';
    statusEl.title = 'Loading note…';
    statusEl.setAttribute('aria-label', 'Loading note…');
  } else if (noteRepo.isWriteFailed()) {
    statusEl.hidden = false;
    statusEl.classList.add('is-warn');
    statusEl.textContent = 'Retry';
    statusEl.title = 'Note save failed — retry or export Markdown/JSON backup.';
    statusEl.setAttribute('aria-label', 'Note save failed — export backup');
  } else if (noteRepo.isPending(target.key)) {
    statusEl.hidden = false;
    const tip = len > 0 ? 'Saving…' : 'Clearing…';
    statusEl.textContent = '…';
    statusEl.title = tip;
    statusEl.setAttribute('aria-label', tip);
  } else if (nearCap) {
    const pct = Math.min(100, Math.round((len / NOTE_MAX_CHARS) * 100));
    statusEl.hidden = false;
    statusEl.classList.add('is-warn');
    statusEl.textContent = `${pct}%`;
    statusEl.title = `${len.toLocaleString()} / ${NOTE_MAX_CHARS.toLocaleString()} chars · ${savedTip}`;
    statusEl.setAttribute('aria-label', statusEl.title);
  } else if (len > 0) {
    statusEl.hidden = false;
    statusEl.classList.add('is-saved');
    statusEl.textContent = '✓';
    statusEl.title = savedTip;
    statusEl.setAttribute('aria-label', savedTip);
  } else {
    statusEl.hidden = true;
    statusEl.textContent = '';
    statusEl.title = '';
    statusEl.removeAttribute('aria-label');
  }

  const hasText = Boolean(rec && rec.body.trim().length > 0);
  const knownCount = noteRepo.listKeys().length;
  byId('btn-notes-stamp').hidden = notesUi.tab === 'domain';
  byId('btn-notes-stamp').disabled = readOnly || noteLoading;
  byId('btn-notes-move').hidden = notesUi.tab !== 'scratch';
  byId('btn-notes-move').disabled = readOnly || noteLoading || !hasText;
  byId('btn-notes-export-md').disabled = noteLoading || !hasText;
  byId('btn-notes-export-all-md').hidden = knownCount < 2;
}

function renderNotesSearchHits(rawHits, rawQuery) {
  const resultsEl = byId('notes-search-results');
  resultsEl.hidden = false;
  if (!rawHits || rawHits.length === 0) {
    resultsEl.replaceChildren(el('div', { className: 'txt-xs muted' }, `No matches for "${rawQuery}".`));
    return;
  }
  resultsEl.replaceChildren(...rawHits.slice(0, 12).map((h) => {
    const key = h.key;
    let title = 'Scratchpad';
    let domainId = '';
    let diaryDate = '';
    if (key.startsWith('domain:')) {
      domainId = key.slice(7);
      const ctx = findDomainContext(domainId);
      title = ctx ? `${ctx.goal.name} · ${ctx.domain.name}` : key;
    } else if (key.startsWith('goal:')) {
      const g = findGoalById(key.slice(5));
      title = g ? `${g.name} · Strategy Note` : key;
    } else if (key.startsWith('diary:')) {
      diaryDate = key.slice(6);
      title = `Diary · ${formatDateNice(diaryDate, true)}`;
    }
    return el('button', {
      type: 'button',
      className: 'notes-hit-btn col',
      dataset: { noteHitKey: key, noteHitDomain: domainId, noteHitDate: diaryDate }
    },
      el('span', { className: 'notes-hit-title' }, title),
      el('span', { className: 'notes-hit-snip' }, h.snip)
    );
  }));
}

function renderNotesSearch(immediate = true, force = false) {
  const wrap = byId('notes-search-wrap');
  const btn = byId('btn-notes-search');
  const resultsEl = byId('notes-search-results');
  wrap.hidden = !notesUi.searchOpen;
  btn.setAttribute('aria-expanded', String(notesUi.searchOpen));
  btn.classList.toggle('is-on', notesUi.searchOpen);
  if (!notesUi.searchOpen) {
    if (notesSearchDebounceId) {
      clearTimeout(notesSearchDebounceId);
      notesSearchDebounceId = null;
    }
    notesSearchSeq += 1;
    clearNotesSearchTracking();
    resultsEl.hidden = true;
    return;
  }

  const rawQuery = notesUi.searchQuery.trim();
  const q = rawQuery.toLowerCase();
  if (!q) {
    if (notesSearchDebounceId) {
      clearTimeout(notesSearchDebounceId);
      notesSearchDebounceId = null;
    }
    notesSearchSeq += 1;
    clearNotesSearchTracking();
    resultsEl.hidden = true;
    resultsEl.replaceChildren();
    return;
  }

  const searchSig = `${storage.getMode()}|${noteRepo.getRev()}|${getStoreRevForState(state, 'goals')}|${q}`;
  const hasRenderedMatch = notesSearchStateRef === state
    && notesSearchRenderedSig === searchSig
    && !resultsEl.hidden
    && resultsEl.childElementCount > 0;
  const hasPendingMatch = notesSearchStateRef === state && notesSearchPendingSig === searchSig;
  if (!force && (hasRenderedMatch || hasPendingMatch)) return;

  if (notesSearchDebounceId) {
    clearTimeout(notesSearchDebounceId);
    notesSearchDebounceId = null;
  }
  const seq = ++notesSearchSeq;
  notesSearchStateRef = state;
  notesSearchRenderedSig = '';
  notesSearchPendingSig = searchSig;
  const isFresh = () => seq === notesSearchSeq && notesUi.searchOpen && notesUi.searchQuery.trim().toLowerCase() === q;
  if (storage.getMode() === 'idb') {
    resultsEl.hidden = false;
    resultsEl.replaceChildren(el('div', { className: 'txt-xs muted' }, 'Searching notes…'));
  }
  const runSearch = () => {
    notesSearchDebounceId = null;
    if (!isFresh()) return;
    void noteRepo.search(q, 12, isFresh).then((hits) => {
      if (!isFresh()) return;
      notesSearchPendingSig = '';
      notesSearchRenderedSig = searchSig;
      renderNotesSearchHits(hits, rawQuery);
    }).catch(() => {
      if (seq !== notesSearchSeq || !notesUi.searchOpen) return;
      notesSearchPendingSig = '';
      notesSearchRenderedSig = '';
      resultsEl.hidden = false;
      resultsEl.replaceChildren(el('div', { className: 'txt-xs muted' }, 'Unable to search notes right now.'));
    });
  };
  if (immediate || storage.getMode() !== 'idb') runSearch();
  else notesSearchDebounceId = setTimeout(runSearch, 150);
}

function renderNotesDrawer(syncTextarea = true) {
  const drawer = byId('notes-drawer');
  const openBtn = byId('btn-open-notes');
  const isOpen = !drawer.hidden;
  openBtn.setAttribute('aria-expanded', String(isOpen));
  openBtn.classList.toggle('is-on', isOpen);
  if (!isOpen) return;

  const isScratch = notesUi.tab === 'scratch';
  const isDiary = notesUi.tab === 'diary';
  const isDomain = !isScratch && !isDiary;
  const target = getEffectiveNoteTarget();
  const activeDom = getActiveDomain();

  setActiveTab('tab-notes-scratch', isScratch);
  setActiveTab('tab-notes-domain', isDomain);
  setActiveTab('tab-notes-diary', isDiary);

  byId('notes-domain-bar').hidden = !isDomain;
  byId('notes-diary-bar').hidden = !isDiary;
  byId('btn-notes-jump-active').hidden = !isDomain || target.isActiveDomain;

  let diaryCount = 0;
  if (isDiary) {
    byId('notes-diary-date').value = target.dateKey;
    byId('btn-notes-diary-today').hidden = target.dateKey === activeDateKey;
    for (const k of noteRepo.listKeys()) {
      if (k.startsWith('diary:')) diaryCount += 1;
    }
  }
  const diaryCountBit = diaryCount > 0 ? ` · ${diaryCount} ${diaryCount === 1 ? 'entry' : 'entries'}` : '';

  byId('notes-drawer-sub').textContent = isScratch
    ? 'Global cognitive parking lot · cleared or moved when ready'
    : (isDiary
        ? `Daily Diary · ${formatDateNice(target.dateKey, true)}${target.dateKey === activeDateKey ? ' (Today)' : ''}${diaryCountBit}`
        : `${target.goal.name} · ${target.domain.name}${target.isActiveDomain ? ' (Active)' : ' (Peek)'}`);

  if (isDomain) {
    const sel = byId('notes-domain-select');
    const orderedGoals = orderedGoalsList();
    const groupSpecs = [];
    const sigParts = [];
    for (const g of orderedGoals) {
      const domItems = g.domains.filter((d) => !d.archived || d.id === target.domain.id || noteRepo.hasKey(domainNoteKey(d.id))).map((d) => {
        const hasNote = noteRepo.hasKey(domainNoteKey(d.id));
        const label = `${d.name}${d.archived ? ' [Archived]' : ''}${hasNote ? ' •' : ''}`;
        return { id: d.id, label };
      });
      if (domItems.length === 0) continue;
      const grpLabel = `${g.name}${g.status === 'active' ? ' (Active)' : (g.status === 'completed' ? ' (Completed)' : (g.status === 'retired' ? ' (Retired)' : ''))}`;
      groupSpecs.push({ grpLabel, domItems });
      sigParts.push(`${grpLabel}=[${domItems.map((d) => `${d.id}:${d.label}`).join(',')}]`);
    }
    const domSig = sigParts.join('|');
    if (sel.childElementCount === 0 || (document.activeElement !== sel && sel.dataset.domSig !== domSig)) {
      sel.replaceChildren(...groupSpecs.map(({ grpLabel, domItems }) =>
        el('optgroup', { label: grpLabel }, ...domItems.map((d) => el('option', { value: d.id }, d.label)))
      ));
      sel.dataset.domSig = domSig;
    }
    if (sel.value !== target.domain.id) sel.value = target.domain.id;
  }

  const ta = byId('notes-textarea');
  const noteLoading = storage.getMode() === 'idb' && !noteRepo.isLoaded(target.key);
  ta.maxLength = NOTE_MAX_CHARS;
  ta.readOnly = storage.getMode() === 'readonly' || noteLoading;
  ta.placeholder = noteLoading
    ? 'Loading note…'
    : (isScratch
        ? getVoiceCopy(state.config.voice).scratchPlaceholder
        : (isDiary
            ? getVoiceCopy(state.config.voice).diaryPlaceholder(formatDateNice(target.dateKey, true))
            : getVoiceCopy(state.config.voice).domainNotePlaceholder(target.domain.name)));
  if (syncTextarea) {
    const nextBody = noteLoading ? '' : (noteRepo.getCached(target.key)?.body || '');
    const sameFocusedKey = document.activeElement === ta && ta.dataset.noteKey === target.key && !noteLoading;
    if (!sameFocusedKey && ta.value !== nextBody) ta.value = nextBody;
    ta.dataset.noteKey = noteLoading ? '' : target.key;
  }
  if (noteLoading) {
    void noteRepo.load(target.key);
  }

  const shortDom = activeDom.name.length > 16 ? `${activeDom.name.slice(0, 15)}…` : activeDom.name;
  const moveBtn = byId('btn-notes-move');
  moveBtn.textContent = `→ ${shortDom}`;
  moveBtn.title = `Append highlighted text (or entire Scratchpad) to ${activeDom.name} Note`;
  renderNotesSearch();
  renderNotesStatus();
  renderClockTick();
}

registerRuntimeHooks({ onResetNotesSearch: resetNotesSearch });
