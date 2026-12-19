/* =========================================================================
 * 6. SHARED MODAL CONTROLLER, GOAL MANAGER ACTIONS, BACKUP & EVENT WIRING
 * ========================================================================= */
const MODAL_IDS = ['notes-drawer', 'goal-manager-modal', 'manual-log-modal', 'paste-backup-modal', 'recovery-modal'];
const getOpenModal = () => MODAL_IDS.map(byId).find((m) => m && !m.hidden) || null;

function openModal(id, focusSelector) {
  lastFocusedModalTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const modal = byId(id);
  modal.hidden = false;
  document.body.classList.add('modal-open');
  const preferred = focusSelector ? modal.querySelector(focusSelector) : null;
  const target = (preferred && !preferred.disabled && !preferred.hidden && preferred.offsetParent !== null)
    ? preferred
    : getVisibleFocusables(modal)[0];
  target?.focus();
}

function closeModal(id, opts = {}) {
  const modal = byId(id);
  if (!modal || modal.hidden) return;
  if (id === 'notes-drawer' && !opts.skipFlush) void storage.flushNotesNow();
  modal.hidden = true;
  if (id === 'notes-drawer') {
    notesUi.searchOpen = false;
    notesUi.searchQuery = '';
    byId('notes-search-input').value = '';
    renderNotesSearch();
    const btn = byId('btn-open-notes');
    btn.setAttribute('aria-expanded', 'false');
    btn.classList.remove('is-on');
  }
  if (!getOpenModal()) document.body.classList.remove('modal-open');
  lastFocusedModalTrigger?.focus();
  lastFocusedModalTrigger = null;
}

function openNotesDrawer(tab) {
  if (tab === 'scratch' || tab === 'domain') notesUi.tab = tab;
  notesUi.pinnedDomainId = null;
  openModal('notes-drawer', '#notes-textarea');
  renderNotesDrawer(true);
  byId('notes-textarea').focus();
}

function appendToActiveDomainNote(chunk) {
  const clean = String(chunk || '').trim();
  if (!clean) return { ok: false, reason: 'empty' };
  const goal = getActiveGoal();
  const dom = getActiveDomain();
  const destKey = domainNoteKey(dom.id);
  const existing = state.notes[destKey]?.body || '';
  const stamp = `[${localDateKey()} ${formatTimeNow()}]`;
  const appended = existing
    ? `${existing.trimEnd()}\n\n${stamp}\n${clean}`
    : `${stamp}\n${clean}`;
  if (appended.length > NOTE_MAX_CHARS) {
    showToast(`Target Domain Note is full (max ${NOTE_MAX_CHARS.toLocaleString()} chars).`);
    return { ok: false, reason: 'full' };
  }
  return { ok: true, destKey, goalId: goal.id, domName: dom.name, appended };
}

function saveRestTakeaway() {
  const inp = byId('input-rest-takeaway');
  const text = inp.value.trim();
  if (!text) return;
  const res = appendToActiveDomainNote(text);
  if (!res.ok) return;
  storage.saveNote(res.destKey, res.appended, { goalId: res.goalId }, true);
  inp.value = '';
  renderNotesDrawer(true);
  showToast(`Saved takeaway to ${res.domName} Note.`);
}

function insertScratchStamp() {
  if (notesUi.tab !== 'scratch') return;
  const ta = byId('notes-textarea');
  const val = ta.value;
  const start = typeof ta.selectionStart === 'number' ? ta.selectionStart : val.length;
  const end = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : val.length;
  const prefix = (start > 0 && val[start - 1] !== '\n') ? '\n' : '';
  const stamp = `${prefix}[${formatTimeNow()}] `;
  if (val.length - (end - start) + stamp.length > NOTE_MAX_CHARS) {
    showToast('Scratchpad is at the 50,000-character limit.');
    return;
  }
  const next = val.slice(0, start) + stamp + val.slice(end);
  ta.value = next;
  const pos = Math.min(next.length, start + stamp.length);
  ta.setSelectionRange(pos, pos);
  storage.saveNote(SCRATCH_KEY, next, {}, false);
  renderNotesStatus();
  ta.focus();
}

function moveScratchToActiveDomain() {
  if (notesUi.tab !== 'scratch') return;
  const ta = byId('notes-textarea');
  const fullText = state.notes[SCRATCH_KEY]?.body || '';
  if (!fullText.trim()) return;

  const selStart = ta.selectionStart;
  const selEnd = ta.selectionEnd;
  const hasSelection = typeof selStart === 'number' && typeof selEnd === 'number' && selEnd > selStart && fullText.slice(selStart, selEnd).trim().length > 0;
  const chunk = (hasSelection ? fullText.slice(selStart, selEnd) : fullText).trim();
  const remaining = hasSelection
    ? (fullText.slice(0, selStart) + fullText.slice(selEnd)).replace(/\n{3,}/g, '\n\n').trim()
    : '';

  const res = appendToActiveDomainNote(chunk);
  if (!res.ok) return;

  storage.saveNote(res.destKey, res.appended, { goalId: res.goalId }, false);
  storage.saveNote(SCRATCH_KEY, remaining, {}, true);
  renderNotesDrawer(true);
  showToast(`Appended to ${res.domName} Note.`);
}

function exportCurrentNoteMd() {
  const target = getEffectiveNoteTarget();
  const rec = state.notes[target.key];
  if (!rec || !rec.body.trim()) return;
  const dateKey = localDateKey();
  const title = target.key === SCRATCH_KEY
    ? 'Anchor Scratchpad'
    : `${target.goal.name} — ${target.domain.name}`;
  const fname = target.key === SCRATCH_KEY
    ? `anchor-scratchpad-${dateKey}.md`
    : `anchor-${slugifyName(target.goal.name)}-${slugifyName(target.domain.name)}-${dateKey}.md`;
  const md = `# ${title}\n\n_Exported ${dateKey} ${formatTimeNow()}_\n\n${rec.body}\n`;
  downloadFile(fname, md, 'text/markdown;charset=utf-8');
  showToast(`Exported ${fname}`);
}

function exportAllNotesMd() {
  const dateKey = localDateKey();
  const parts = [`# Anchor Notes Export (${dateKey})\n`];
  const scratch = state.notes[SCRATCH_KEY];
  if (scratch && scratch.body.trim()) {
    parts.push(`## Scratchpad\n\n${scratch.body}\n`);
  }
  const exportedKeys = new Set([SCRATCH_KEY]);
  for (const g of state.goals) {
    const domBlocks = [];
    for (const d of g.domains) {
      const k = domainNoteKey(d.id);
      exportedKeys.add(k);
      const rec = state.notes[k];
      if (rec && rec.body.trim()) {
        domBlocks.push(`### ${d.name}${d.archived ? ' (Archived)' : ''}\n\n${rec.body}\n`);
      }
    }
    if (domBlocks.length > 0) {
      parts.push(`## ${g.name}\n\n${domBlocks.join('\n')}`);
    }
  }
  const extraBlocks = [];
  for (const [k, rec] of Object.entries(state.notes)) {
    if (!exportedKeys.has(k) && rec && rec.body.trim()) {
      extraBlocks.push(`### ${k}\n\n${rec.body}\n`);
    }
  }
  if (extraBlocks.length > 0) {
    parts.push(`## Other Notes\n\n${extraBlocks.join('\n')}`);
  }
  const fname = `anchor-all-notes-${dateKey}.md`;
  downloadFile(fname, parts.join('\n---\n\n'), 'text/markdown;charset=utf-8');
  showToast(`Exported ${fname}`);
}

function openRecoveryModal() {
  document.querySelectorAll('.recovery-check').forEach((cb) => { cb.checked = false; });
  byId('input-recovery-intent').value = '';
  openModal('recovery-modal');
}

function openGoalManager(focusAddDomain = false) {
  gm.creating = false;
  gm.selectedGoalId = getActiveGoal().id;
  gm.renamingDomainId = null;
  gm.confirmDeleteId = null;
  byId('gm-add-domain-input').value = '';
  const modal = byId('goal-manager-modal');
  modal.hidden = false;
  renderGoalManager();
  modal.hidden = true;
  openModal('goal-manager-modal', focusAddDomain ? '#gm-add-domain-input' : '#gm-edit-name');
}

function syncActiveDomainPosture(goal) {
  if (goal.id !== state.activeGoalId) return;
  const open = getActiveDomains(goal);
  if (!open.some((d) => d.id === state.activeDomainId) && open[0]) {
    state.activeDomainId = open[0].id;
    state.posture = open[0].defaultPosture;
  }
}

function addDomainToSelectedGoal() {
  const inp = byId('gm-add-domain-input');
  const name = inp.value.trim().slice(0, 40);
  if (!name) { showToast('Enter a Focus Domain name.'); inp.focus(); return; }
  const g = findGoalById(gm.selectedGoalId);
  if (!g) return;
  if (g.domains.some((d) => !d.archived && d.name.toLowerCase() === name.toLowerCase())) {
    showToast('That Focus Domain already exists here.');
    return;
  }
  const newDom = { id: makeId('dom'), name, defaultPosture: gm.addDomainPosture, archived: false };
  const goalId = g.id;
  storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (tgt) tgt.domains.push(newDom);
  }, { meta: false, goals: true, immediate: true });
  inp.value = '';
  renderGoalManager(false);
  renderDomainAndIntent();
  showToast(`Added domain "${name}".`);
}

function saveDomainRename(domainId) {
  const g = findGoalById(gm.selectedGoalId);
  const inp = byId('gm-domain-list').querySelector(`[data-gm-rename-input="${domainId}"]`);
  const nextName = inp ? inp.value.trim().slice(0, 40) : '';
  if (!g || !nextName) {
    if (g && !nextName) showToast('Domain name cannot be empty — rename cancelled.');
    gm.renamingDomainId = null;
    renderGoalManager(false);
    return;
  }
  if (g.domains.some((d) => !d.archived && d.id !== domainId && d.name.toLowerCase() === nextName.toLowerCase())) {
    showToast('Another active Focus Domain already has that name.');
    inp?.focus();
    return;
  }
  const goalId = g.id;
  if (g.domains.some((d) => d.id === domainId)) {
    storage.mutate(() => {
      const tgt = findDomainById(goalId, domainId);
      if (tgt) tgt.name = nextName;
    }, { meta: false, goals: true, immediate: true });
  }
  gm.renamingDomainId = null;
  renderGoalManager(false);
  renderDomainAndIntent();
  renderStageChrome();
  renderRestView();
  renderSessionLog();
}

function setFocusMode(next) {
  const on = Boolean(next);
  if (on && viewUi.activeView !== 'focus') setWorkspaceView('focus');
  viewUi.focusMode = on;
  renderFocusMode();
}

function setSessionRating(idx, nextVal) {
  const key = getActiveDateKey();
  const day = state.days[key];
  if (!day || !Array.isArray(day.sessions) || !day.sessions[idx]) return;
  const clean = clampInt(nextVal, 1, 5, 0);
  if (clean < 1 || clean > 5) return;
  const current = day.sessions[idx].rating;
  const finalRating = current === clean ? null : clean;
  storage.mutate(() => {
    const rec = ensureDay(state, key);
    if (rec.sessions[idx]) rec.sessions[idx].rating = finalRating;
  }, { meta: false, dayKey: key, immediate: true });
  viewUi.ratingSessionKey = null;
  renderRestView();
  renderSessionLog();
  renderInsightsView();
}

function renderManualLogModal() {
  const selectableGoals = [
    ...state.goals.filter((g) => g.status === 'active'),
    ...state.goals.filter((g) => g.status === 'parked')
  ];
  const chosenGoal = selectableGoals.find((g) => g.id === mlUi.goalId) || getActiveGoal();
  mlUi.goalId = chosenGoal.id;
  const openDomains = getActiveDomains(chosenGoal);
  const chosenDom = openDomains.find((d) => d.id === mlUi.domainId) || openDomains[0];
  mlUi.domainId = chosenDom.id;

  const sel = byId('ml-goal-select');
  sel.replaceChildren(...selectableGoals.map((g) =>
    el('option', { value: g.id, selected: g.id === chosenGoal.id },
      `${g.name}${g.status === 'active' ? ' (Active)' : ' (Parked)'}`
    )
  ));
  sel.value = chosenGoal.id;

  byId('ml-domain-chips').replaceChildren(...openDomains.map((d) => {
    const active = d.id === chosenDom.id;
    return el('button', {
      type: 'button',
      className: 'chip' + (active ? ' is-active' : ''),
      dataset: { mlDomainId: d.id },
      'aria-pressed': String(active)
    }, d.name);
  }));

  byId('ml-dur-presets').replaceChildren(...MANUAL_DUR_PRESETS.map((m) =>
    el('button', {
      type: 'button',
      className: 'preset-btn' + (mlUi.minutes === m ? ' is-active' : ''),
      dataset: { mlPresetMin: String(m) }
    }, `${m}m`)
  ));

  const minInp = byId('ml-minutes');
  if (document.activeElement !== minInp) minInp.value = String(mlUi.minutes);

  const seated = mlUi.posture === 'seated';
  setActiveTab('ml-posture-seated', seated, 'aria-pressed');
  setActiveTab('ml-posture-standing', !seated, 'aria-pressed');
  byId('ml-rating-pills').replaceChildren(...buildRatingPills(mlUi.rating, 'mlRating'));
}

function openManualLogModal() {
  const activeGoal = getActiveGoal();
  const activeDom = getActiveDomain();
  mlUi.goalId = activeGoal.id;
  mlUi.domainId = activeDom.id;
  mlUi.minutes = state.focusMin;
  mlUi.posture = state.posture;
  mlUi.rating = null;
  byId('ml-intent').value = '';
  byId('ml-time').value = formatTimeNow();
  openModal('manual-log-modal', '#ml-intent');
  renderManualLogModal();
}

function saveManualLog() {
  const todayKey = getActiveDateKey();
  const minInp = byId('ml-minutes');
  const rawMin = minInp.value.trim();
  const parsedMin = Number(rawMin);
  if (!rawMin || !Number.isInteger(parsedMin) || parsedMin < 1 || parsedMin > 180) {
    showToast('Enter a whole number of minutes between 1 and 180.');
    minInp.focus();
    return;
  }
  const mins = parsedMin;
  const intent = byId('ml-intent').value.trim().slice(0, 100);
  const timeInp = byId('ml-time');
  const timeStr = timeInp.value.trim();
  const nowMs = Date.now();
  let ts = nowMs;
  if (timeStr) {
    const m = /^(\d{2}):(\d{2})$/.exec(timeStr);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) {
      showToast('Enter a valid time (HH:MM).');
      timeInp.focus();
      return;
    }
    const dt = parseIsoDate(todayKey) || new Date();
    dt.setHours(Number(m[1]), Number(m[2]), 0, 0);
    if (dt.getTime() > nowMs + 60000) {
      showToast('Finish time cannot be in the future.');
      timeInp.focus();
      return;
    }
    ts = Math.min(nowMs, dt.getTime());
  }
  const goal = findGoalById(mlUi.goalId) || getActiveGoal();
  const dom = findDomainById(goal.id, mlUi.domainId) || getActiveDomains(goal)[0] || getActiveDomain();
  const logged = logFocusBlock(todayKey, mins, false, {
    goalId: goal.id,
    domainId: dom.id,
    intent,
    posture: mlUi.posture,
    ts,
    isManual: true,
    rating: mlUi.rating
  });
  closeModal('manual-log-modal');
  renderFloorAndStats();
  renderSessionLog();
  renderRestView();
  renderLedger();
  renderInsightsView();
  showToast(`Logged ${logged}m ${dom.name} session.`);
}

function openPasteBackupModal() {
  byId('input-paste-backup').value = '';
  openModal('paste-backup-modal', '#input-paste-backup');
}

function buildCsvExport(s) {
  const rows = [[
    'date', 'time', 'goal', 'kind', 'domain', 'intent', 'minutes',
    'posture', 'source', 'rating_1to5', 'day_blocks', 'day_floor',
    'day_minutes', 'nap_free', 'recovery_wins', 'day_review'
  ]];
  const dayKeys = Object.keys(s.days).filter((k) => parseIsoDate(k)).sort();
  for (const k of dayKeys) {
    const d = s.days[k];
    if (!d) continue;
    const base = [
      d.blocks || 0,
      d.floor || getFloorForDate(s, k),
      d.focusMinutes || 0,
      d.napFree === false ? 'no' : 'yes',
      d.recoveryWins || 0,
      d.review || ''
    ];
    const sessions = Array.isArray(d.sessions)
      ? [...d.sessions].sort((a, b) => (a.ts || 0) - (b.ts || 0))
      : [];
    if (sessions.length === 0) {
      if (isDayEngaged(d)) rows.push([k, '', '', '', '', '', '', '', '', '', ...base]);
    } else {
      for (const sess of sessions) {
        const liveGoal = sess.goalId ? findGoalById(sess.goalId, s) : null;
        const liveDom = (sess.goalId && sess.domainId) ? findDomainById(sess.goalId, sess.domainId, s) : null;
        const src = sess.isRecovery ? 'recovery' : (sess.isManual ? 'manual' : 'timer');
        rows.push([
          k,
          sess.time || formatTimeFromTs(sess.ts),
          liveGoal ? liveGoal.name : (sess.goalName || 'Focus'),
          liveGoal ? liveGoal.kind : 'goal',
          liveDom ? liveDom.name : (sess.domainName || 'Core Focus'),
          sess.intent || '',
          sess.minutes || 0,
          sess.posture || 'seated',
          src,
          sess.rating ?? '',
          ...base
        ]);
      }
    }
  }
  return { csv: rows.map((r) => r.map(formatCsvCell).join(',')).join('\n'), count: rows.length - 1 };
}

function exportCsv() {
  const { csv, count } = buildCsvExport(state);
  const fname = `anchor-v${APP_VERSION}-sessions-${localDateKey()}.csv`;
  downloadFile(fname, csv, 'text/csv;charset=utf-8');
  showToast(`Exported CSV (${count} ${count === 1 ? 'row' : 'rows'}).`);
}

function exportBackup() {
  void storage.flushNotesNow();
  downloadFile(`anchor-v${APP_VERSION}-backup-${localDateKey()}.json`, JSON.stringify(state, null, 2), 'application/json');
  showToast('Backup JSON exported (includes Goals, Days & Notes).');
}

async function copyBackupJson() {
  void storage.flushNotesNow();
  const ok = await copyTextToClipboard(JSON.stringify(state));
  showToast(ok ? 'Copied full JSON backup to clipboard.' : 'Clipboard blocked — use Export JSON instead.');
}

function hasAnchorBackupSignature(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const hasVersion = typeof parsed.version === 'number' && Number.isInteger(parsed.version) && parsed.version >= 1;
  const hasGoals = Array.isArray(parsed.goals);
  const hasDays = Boolean(parsed.days && typeof parsed.days === 'object' && !Array.isArray(parsed.days));
  const hasNotes = Boolean(parsed.notes && typeof parsed.notes === 'object' && !Array.isArray(parsed.notes));
  return hasVersion || hasGoals || hasDays || hasNotes;
}

function applyBackupJsonText(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    showToast('Paste a JSON backup first.');
    return false;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (!hasAnchorBackupSignature(parsed)) {
      showToast('Not a valid Anchor Focus backup JSON.');
      return false;
    }
    const nextState = sanitizeState(parsed);
    const goalCount = nextState.goals.length;
    const dayCount = Object.keys(nextState.days).length;
    const noteCount = Object.values(nextState.notes).filter((n) => n && n.body.trim()).length;
    const ok = window.confirm(
      `Replace all current data with this backup?\n\n`
      + `• ${goalCount} Goal/Track ${goalCount === 1 ? 'item' : 'items'}\n`
      + `• ${dayCount} logged ${dayCount === 1 ? 'day' : 'days'}\n`
      + `• ${noteCount} ${noteCount === 1 ? 'note' : 'notes'}`
    );
    if (!ok) return false;

    MODAL_IDS.forEach((id) => closeModal(id, { skipFlush: true }));
    const prevSeq = state.seq;
    state = nextState;
    state.seq = Math.max(prevSeq, state.seq);
    notesUi.pinnedDomainId = null;
    notesUi.searchOpen = false;
    notesUi.searchQuery = '';
    byId('notes-search-input').value = '';
    viewUi.selectedHeatKey = null;
    viewUi.pinnedBaseKey = null;
    viewUi.pinnedRhythmKey = null;
    viewUi.inspTab = 'day';
    viewUi.rhythmTab = 'hour';
    viewUi.frictionExpanded = false;
    viewUi.confirmDeleteSessionKey = null;
    viewUi.ratingSessionKey = null;
    viewUi.focusMode = false;
    viewUi.weekdayFloorsOpen = false;
    gm.creating = false;
    gm.renamingDomainId = null;
    gm.confirmDeleteId = null;
    clearLiveAnchor();
    storage.mutate(null, { replaceAll: true, immediate: true });
    resetTimer({ resetPhase: true });
    renderAll();
    const storageMode = storage.getMode();
    showToast(storageMode === 'idb'
      ? 'Backup imported into IndexedDB.'
      : (storageMode === 'readonly'
          ? 'Storage is read-only — backup was not saved.'
          : 'Backup imported into emergency journal.'));
    return true;
  } catch (_err) {
    showToast('Invalid JSON backup payload.');
    return false;
  }
}

function importBackup(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onerror = () => { showToast('Could not read the selected backup file.'); };
  reader.onload = () => { applyBackupJsonText(String(reader.result || '')); };
  reader.readAsText(file);
}

function returnToFocusView() {
  if (timer.phase === 'rest') {
    switchPhase('focus', { autoStart: false, statusMsg: 'Back in Focus. Ready when you are.' });
  } else if (timer.restPreviewOpen) {
    timer.restPreviewOpen = false;
    renderStageChrome();
    renderClockTick();
  }
}

function setPosture(next) {
  storage.mutate(() => { state.posture = next; }, { meta: true });
  if (timer.running) writeLiveAnchor();
  renderDomainAndIntent();
  renderStageChrome();
}

let deleteArmTimer = null;
function handleSessionDeleteClick(idx, rowKey) {
  const key = getActiveDateKey();
  const day = state.days[key];
  if (!day || !Array.isArray(day.sessions) || !day.sessions[idx]) return;

  if (viewUi.confirmDeleteSessionKey !== rowKey) {
    viewUi.confirmDeleteSessionKey = rowKey;
    if (deleteArmTimer) clearTimeout(deleteArmTimer);
    deleteArmTimer = setTimeout(() => {
      deleteArmTimer = null;
      if (viewUi.confirmDeleteSessionKey === rowKey) {
        viewUi.confirmDeleteSessionKey = null;
        renderSessionLog();
      }
    }, 4000);
    renderSessionLog();
    return;
  }

  if (deleteArmTimer) { clearTimeout(deleteArmTimer); deleteArmTimer = null; }
  viewUi.confirmDeleteSessionKey = null;
  viewUi.ratingSessionKey = null;
  let removed = null;
  storage.mutate(() => {
    const rec = ensureDay(state, key);
    if (!rec.sessions[idx]) return;
    removed = rec.sessions.splice(idx, 1)[0];
    rec.blocks = Math.max(0, rec.blocks - 1);
    rec.focusMinutes = Math.max(0, rec.focusMinutes - (Number(removed.minutes) || 0));
    if (removed.posture === 'standing') rec.standingBlocks = Math.max(0, rec.standingBlocks - 1);
  }, { meta: true, dayKey: key, immediate: true });

  renderFloorAndStats();
  renderSessionLog();
  renderRestView();
  renderLedger();
  renderInsightsView();
  if (removed) showToast(`Removed ${removed.minutes}m session from today's log.`);
}

function adjustFloor(delta) {
  const todayKey = getActiveDateKey();
  const todayDt = parseIsoDate(todayKey) || new Date();
  const dowKey = String(todayDt.getDay());
  const hasTodayTpl = Number.isInteger(state.weekdayFloors?.[dowKey]);
  const baseFloor = hasTodayTpl ? state.weekdayFloors[dowKey] : state.dailyFloor;
  const nextFloor = clampInt(baseFloor + delta, 1, 16, 4);
  storage.mutate(() => {
    if (hasTodayTpl) {
      if (nextFloor === state.dailyFloor) delete state.weekdayFloors[dowKey];
      else state.weekdayFloors[dowKey] = nextFloor;
    } else {
      state.dailyFloor = nextFloor;
      if (state.weekdayFloors) {
        for (const [k, v] of Object.entries(state.weekdayFloors)) {
          if (v === nextFloor) delete state.weekdayFloors[k];
        }
      }
    }
    ensureDay(state, todayKey).floor = nextFloor;
  }, { meta: true, dayKey: todayKey });
  renderFloorAndStats();
  renderLedger();
  renderInsightsView();
}

function stepWeekdayFloor(dowKey, delta) {
  if (!WEEKDAYS.some((w) => w.key === dowKey)) return;
  const todayKey = getActiveDateKey();
  const todayDt = parseIsoDate(todayKey) || new Date();
  const isToday = String(todayDt.getDay()) === dowKey;
  const cur = Number.isInteger(state.weekdayFloors?.[dowKey]) ? state.weekdayFloors[dowKey] : state.dailyFloor;
  const nextVal = clampInt(cur + delta, 1, 16, state.dailyFloor);
  storage.mutate(() => {
    state.weekdayFloors ||= {};
    if (nextVal === state.dailyFloor) delete state.weekdayFloors[dowKey];
    else state.weekdayFloors[dowKey] = nextVal;
    if (isToday) ensureDay(state, todayKey).floor = nextVal;
  }, { meta: true, dayKey: isToday ? todayKey : null, immediate: true });
  renderFloorAndStats();
  renderLedger();
  renderInsightsView();
}

function resetWeekdayFloors() {
  const todayKey = getActiveDateKey();
  const hasToday = Boolean(state.days[todayKey]);
  storage.mutate(() => {
    state.weekdayFloors = {};
    if (hasToday) state.days[todayKey].floor = state.dailyFloor;
  }, { meta: true, dayKey: hasToday ? todayKey : null, immediate: true });
  renderFloorAndStats();
  renderLedger();
  renderInsightsView();
  showToast(`All weekdays reset to default floor (${state.dailyFloor} blocks).`);
}

function bindDurationInput(id, min, max, isFocus) {
  const inp = byId(id);
  const apply = (val) => isFocus ? setDurations(val, state.restMin) : setDurations(state.focusMin, val);
  inp.addEventListener('input', (ev) => {
    const n = Number(ev.target.value);
    if (Number.isInteger(n) && n >= min && n <= max) apply(n);
  });
  inp.addEventListener('change', (ev) => {
    const raw = ev.target.value.trim();
    apply(raw === '' ? NaN : raw);
  });
  inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') ev.target.blur(); });
}
