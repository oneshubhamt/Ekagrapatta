/* =========================================================================
 * 5B. NOTES & DAILY DIARY DRAWER + ON-DEMAND SEARCH RENDERER
 * ========================================================================= */
function getNotesDiaryDateKey() {
  return parseIsoDate(notesUi.diaryDateKey) ? notesUi.diaryDateKey : activeDateKey;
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

function resetNotesSearch() {
  notesUi.searchOpen = false;
  notesUi.searchQuery = '';
  byId('notes-search-input').value = '';
}

function renderNotesStatus() {
  const drawer = byId('notes-drawer');
  if (drawer.hidden) return;
  const target = getEffectiveNoteTarget();
  const rec = state.notes[target.key];
  const len = rec ? rec.body.length : 0;
  const statusEl = byId('notes-meta-status');

  const readOnly = storage.getMode() === 'readonly';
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
  } else if (storage.isNoteWriteFailed()) {
    statusEl.hidden = false;
    statusEl.classList.add('is-warn');
    statusEl.textContent = 'Export';
    statusEl.title = 'Notes journal full — export Markdown or JSON backup.';
    statusEl.setAttribute('aria-label', 'Notes journal full — export backup');
  } else if (storage.isNotePending(target.key)) {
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
  let nonEmptyCount = 0;
  for (const n of Object.values(state.notes)) {
    if (n && n.body.trim().length > 0) {
      nonEmptyCount += 1;
      if (nonEmptyCount >= 2) break;
    }
  }
  byId('btn-notes-stamp').hidden = notesUi.tab === 'domain';
  byId('btn-notes-stamp').disabled = readOnly;
  byId('btn-notes-move').hidden = notesUi.tab !== 'scratch';
  byId('btn-notes-move').disabled = readOnly || !hasText;
  byId('btn-notes-export-md').disabled = !hasText;
  byId('btn-notes-export-all-md').hidden = nonEmptyCount < 2;
}

function renderNotesSearch() {
  const wrap = byId('notes-search-wrap');
  const btn = byId('btn-notes-search');
  const resultsEl = byId('notes-search-results');
  wrap.hidden = !notesUi.searchOpen;
  btn.setAttribute('aria-expanded', String(notesUi.searchOpen));
  btn.classList.toggle('is-on', notesUi.searchOpen);
  if (!notesUi.searchOpen) {
    resultsEl.hidden = true;
    return;
  }

  const q = notesUi.searchQuery.trim().toLowerCase();
  if (!q) {
    resultsEl.hidden = true;
    resultsEl.replaceChildren();
    return;
  }

  const hits = [];
  for (const [key, rec] of Object.entries(state.notes)) {
    if (!rec || !rec.body) continue;
    const idx = rec.body.toLowerCase().indexOf(q);
    if (idx === -1) continue;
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
    const start = Math.max(0, idx - 24);
    const rawSnip = rec.body.slice(start, start + 96).replace(/\s+/g, ' ').trim();
    const snip = `${start > 0 ? '…' : ''}${rawSnip}${start + 96 < rec.body.length ? '…' : ''}`;
    hits.push({ key, domainId, diaryDate, title, snip, updatedAt: Number(rec.updatedAt) || 0 });
  }
  hits.sort((a, b) => b.updatedAt - a.updatedAt);

  resultsEl.hidden = false;
  if (hits.length === 0) {
    resultsEl.replaceChildren(el('div', { className: 'txt-xs muted' }, `No matches for "${notesUi.searchQuery.trim()}".`));
    return;
  }
  resultsEl.replaceChildren(...hits.slice(0, 12).map((h) =>
    el('button', {
      type: 'button',
      className: 'notes-hit-btn col',
      dataset: { noteHitKey: h.key, noteHitDomain: h.domainId, noteHitDate: h.diaryDate }
    },
      el('span', { className: 'notes-hit-title' }, h.title),
      el('span', { className: 'notes-hit-snip' }, h.snip)
    )
  ));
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
    for (const [k, rec] of Object.entries(state.notes)) {
      if (k.startsWith('diary:') && rec && rec.body && rec.body.trim()) diaryCount += 1;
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
    const groups = [];
    for (const g of orderedGoals) {
      const domOpts = g.domains.filter((d) => !d.archived || d.id === target.domain.id || state.notes[domainNoteKey(d.id)]).map((d) => {
        const hasNote = Boolean(state.notes[domainNoteKey(d.id)]?.body?.trim());
        const label = `${d.name}${d.archived ? ' [Archived]' : ''}${hasNote ? ' •' : ''}`;
        return el('option', { value: d.id }, label);
      });
      if (domOpts.length === 0) continue;
      const grpLabel = `${g.name}${g.status === 'active' ? ' (Active)' : (g.status === 'completed' ? ' (Completed)' : (g.status === 'retired' ? ' (Retired)' : ''))}`;
      groups.push(el('optgroup', { label: grpLabel }, ...domOpts));
    }
    sel.replaceChildren(...groups);
    sel.value = target.domain.id;
  }

  const ta = byId('notes-textarea');
  ta.maxLength = NOTE_MAX_CHARS;
  ta.readOnly = storage.getMode() === 'readonly';
  ta.placeholder = isScratch
    ? getVoiceCopy(state.voice).scratchPlaceholder
    : (isDiary
        ? getVoiceCopy(state.voice).diaryPlaceholder(formatDateNice(target.dateKey, true))
        : getVoiceCopy(state.voice).domainNotePlaceholder(target.domain.name));
  if (syncTextarea) {
    const nextBody = state.notes[target.key]?.body || '';
    if (ta.value !== nextBody) ta.value = nextBody;
  }

  const shortDom = activeDom.name.length > 16 ? `${activeDom.name.slice(0, 15)}…` : activeDom.name;
  const moveBtn = byId('btn-notes-move');
  moveBtn.textContent = `→ ${shortDom}`;
  moveBtn.title = `Append highlighted text (or entire Scratchpad) to ${activeDom.name} Note`;
  renderNotesSearch();
  renderNotesStatus();
  renderClockTick();
}
