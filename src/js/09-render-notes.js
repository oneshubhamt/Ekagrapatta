function getEffectiveNoteTarget() {
  if (notesUi.tab === 'scratch') {
    return { key: SCRATCH_KEY, goal: null, domain: null, isActiveDomain: true };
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
        isActiveDomain: ctx.domain.id === activeDom.id
      };
    }
    notesUi.pinnedDomainId = null;
  }
  return {
    key: domainNoteKey(activeDom.id),
    goal: activeGoal,
    domain: activeDom,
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

  if (storage.isNoteWriteFailed()) {
    statusEl.textContent = len > 0 ? `${len.toLocaleString()} chars · Journal full — Export` : 'Journal full — Export';
  } else if (storage.isNotePending(target.key)) {
    statusEl.textContent = len > 0 ? `${len.toLocaleString()} chars · Saving…` : 'Clearing…';
  } else if (len > 0) {
    const savedAt = formatTimeFromTs(rec.updatedAt);
    statusEl.textContent = `${len.toLocaleString()} chars${savedAt ? ` · Saved ${savedAt}` : ''}`;
  } else {
    statusEl.textContent = 'Empty';
  }

  const hasText = Boolean(rec && rec.body.trim().length > 0);
  let nonEmptyCount = 0;
  for (const n of Object.values(state.notes)) {
    if (n && n.body.trim().length > 0) {
      nonEmptyCount += 1;
      if (nonEmptyCount >= 2) break;
    }
  }
  byId('btn-notes-stamp').hidden = notesUi.tab !== 'scratch';
  byId('btn-notes-move').hidden = notesUi.tab !== 'scratch';
  byId('btn-notes-move').disabled = !hasText;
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
    if (key !== SCRATCH_KEY) {
      domainId = key.slice(7);
      const ctx = findDomainContext(domainId);
      title = ctx ? `${ctx.goal.name} · ${ctx.domain.name}` : key;
    }
    const start = Math.max(0, idx - 24);
    const rawSnip = rec.body.slice(start, start + 96).replace(/\s+/g, ' ').trim();
    const snip = `${start > 0 ? '…' : ''}${rawSnip}${start + 96 < rec.body.length ? '…' : ''}`;
    hits.push({ key, domainId, title, snip });
  }

  resultsEl.hidden = false;
  if (hits.length === 0) {
    resultsEl.replaceChildren(el('div', { className: 'txt-xs muted' }, `No matches for "${notesUi.searchQuery.trim()}".`));
    return;
  }
  resultsEl.replaceChildren(...hits.slice(0, 12).map((h) =>
    el('button', {
      type: 'button',
      className: 'notes-hit-btn col',
      dataset: { noteHitKey: h.key, noteHitDomain: h.domainId }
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
  const target = getEffectiveNoteTarget();
  const activeDom = getActiveDomain();

  setActiveTab('tab-notes-scratch', isScratch);
  setActiveTab('tab-notes-domain', !isScratch);

  byId('notes-domain-bar').hidden = isScratch;
  byId('btn-notes-jump-active').hidden = isScratch || target.isActiveDomain;

  byId('notes-drawer-sub').textContent = isScratch
    ? 'Global cognitive parking lot · cleared or moved when ready'
    : `${target.goal.name} · ${target.domain.name}${target.isActiveDomain ? ' (Active)' : ' (Peek)'}`;

  if (!isScratch) {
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
      const grpLabel = `${g.name}${g.status === 'active' ? ' (Active)' : (g.status === 'archived' ? ' (Archived)' : '')}`;
      groups.push(el('optgroup', { label: grpLabel }, ...domOpts));
    }
    sel.replaceChildren(...groups);
    sel.value = target.domain.id;
  }

  const ta = byId('notes-textarea');
  ta.placeholder = isScratch
    ? 'Park stray thoughts, urges, formulas, or to-dos here — stay in your block.'
    : `Notes, mistake log, or breadcrumbs for ${target.domain.name}…`;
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
