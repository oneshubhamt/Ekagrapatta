/* =========================================================================
 * 6A. MODAL CONTROLLER, NOTES, FOCUS, DAY & GUARDRAIL ACTIONS
 * ========================================================================= */
const MODAL_IDS = ['notes-drawer', 'goal-manager-modal', 'manual-log-modal', 'paste-backup-modal', 'recovery-modal', 'settings-modal'];
const getOpenModal = () => MODAL_IDS.map(byId).find((m) => m && !m.hidden) || null;

function openModal(id, focusSelector, onBeforeFocus) {
  lastFocusedModalTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const modal = byId(id);
  modal.hidden = false;
  document.body.classList.add('modal-open');
  if (typeof onBeforeFocus === 'function') onBeforeFocus();
  const preferred = focusSelector ? modal.querySelector(focusSelector) : null;
  const target = (preferred && !preferred.disabled && !preferred.hidden && preferred.offsetParent !== null)
    ? preferred
    : getVisibleFocusables(modal)[0];
  target?.focus();
}

function renderDayViews() {
  renderFloorAndStats();
  renderSessionLog();
  renderRestView();
  renderLedger();
  invalidateViews(['plan', 'insights']);
}

function closeModal(id, opts = {}) {
  const modal = byId(id);
  if (!modal || modal.hidden) return;
  if (id === 'notes-drawer' && !opts.skipFlush) void storage.flushNotesNow();
  modal.hidden = true;
  if (id === 'settings-modal') { settingsUi.editingRuleId = null; settingsUi.editingRestId = null; settingsUi.ritualsOpen = false; settingsUi.cuesOpen = false; }
  if (id === 'goal-manager-modal') { resetGmSubpanels(); gm.renamingDomainId = null; gm.confirmDeleteId = null; }
  if (id === 'manual-log-modal') { mlUi.dateKey = null; }
  if (id === 'notes-drawer') {
    resetNotesSearch();
    renderNotesSearch();
    const btn = byId('btn-open-notes');
    btn.setAttribute('aria-expanded', 'false');
    btn.classList.remove('is-on');
  }
  if (!getOpenModal()) {
    document.body.classList.remove('modal-open');
    if (remoteSyncPending) void maybeApplyRemoteSync();
  }
  lastFocusedModalTrigger?.focus();
  lastFocusedModalTrigger = null;
}

function saveActiveNoteDraft(rawBody) {
  const target = getEffectiveNoteTarget();
  const hadDiary = target.dateKey ? Boolean(state.notes[target.key]?.body?.trim()) : false;
  const ok = storage.saveNote(target.key, rawBody, { goalId: target.goal?.id }, false);
  renderNotesStatus();
  if (ok && target.dateKey) {
    const hasDiaryNow = Boolean(String(rawBody || '').trim());
    if (hadDiary !== hasDiaryNow) invalidateViews(['plan']);
  }
  return ok;
}

function openNotesDrawer(tab, dateKey = null, pinnedDomainId = null) {
  if (tab === 'scratch' || tab === 'domain' || tab === 'diary') notesUi.tab = tab;
  if (parseIsoDate(dateKey)) notesUi.diaryDateKey = dateKey === activeDateKey ? null : dateKey;
  notesUi.pinnedDomainId = (notesUi.tab === 'domain' && pinnedDomainId) ? pinnedDomainId : null;
  if (!byId('notes-drawer').hidden) {
    renderNotesDrawer(true);
    byId('notes-textarea')?.focus();
  } else {
    openModal('notes-drawer', '#notes-textarea', () => renderNotesDrawer(true));
  }
  if (storage.getMode() === 'idb' && !storage.isNotesHydrated()) {
    void storage.ensureNotesHydrated();
  }
}

function setNotesTab(nextTab) {
  const clean = (nextTab === 'domain' || nextTab === 'diary') ? nextTab : 'scratch';
  if (notesUi.tab === clean) return false;
  void storage.flushNotesNow();
  notesUi.tab = clean;
  renderNotesDrawer(true);
  byId('notes-textarea')?.focus();
  return true;
}

function setDiaryDate(dateKey) {
  if (!parseIsoDate(dateKey)) return false;
  void storage.flushNotesNow();
  notesUi.tab = 'diary';
  notesUi.diaryDateKey = dateKey === activeDateKey ? null : dateKey;
  renderNotesDrawer(true);
  return true;
}

function shiftDiaryDate(delta, savedOnly = false) {
  const dir = delta < 0 ? -1 : 1;
  const cur = getNotesDiaryDateKey();
  if (savedOnly) {
    const savedDates = Object.entries(state.notes)
      .filter(([k, rec]) => k.startsWith('diary:') && rec && rec.body && rec.body.trim())
      .map(([k]) => k.slice(6))
      .sort();
    const target = dir < 0
      ? savedDates.filter((d) => d < cur).pop()
      : savedDates.find((d) => d > cur);
    if (!target) {
      showToast(dir < 0 ? 'No earlier saved diary entries.' : 'No later saved diary entries.');
      return false;
    }
    return setDiaryDate(target);
  }
  return setDiaryDate(dateKeyOffset(cur, dir));
}

function openDiaryForDate(dateKey) {
  const cleanKey = parseIsoDate(dateKey) ? dateKey : getActiveDateKey();
  openNotesDrawer('diary', cleanKey);
  return true;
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


function insertScratchStamp() {
  if (notesUi.tab !== 'scratch' && notesUi.tab !== 'diary') return;
  if (!ensureWritable()) return;
  const ta = byId('notes-textarea');
  const val = ta.value;
  const start = typeof ta.selectionStart === 'number' ? ta.selectionStart : val.length;
  const end = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : val.length;
  const prefix = (start > 0 && val[start - 1] !== '\n') ? '\n' : '';
  const stamp = `${prefix}[${formatTimeNow()}] `;
  if (val.length - (end - start) + stamp.length > NOTE_MAX_CHARS) {
    showToast(`Note is at the ${NOTE_MAX_CHARS.toLocaleString()}-character limit.`);
    return;
  }
  const next = val.slice(0, start) + stamp + val.slice(end);
  ta.value = next;
  const pos = Math.min(next.length, start + stamp.length);
  ta.setSelectionRange?.(pos, pos);
  saveActiveNoteDraft(next);
  ta.focus();
}

function moveScratchToActiveDomain() {
  if (notesUi.tab !== 'scratch') return;
  if (!ensureWritable()) return;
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

async function exportCurrentNoteMd() {
  await storage.ensureNotesHydrated();
  const target = getEffectiveNoteTarget();
  const rec = state.notes[target.key];
  if (!rec || !rec.body.trim()) return;
  const dateKey = localDateKey();
  const title = target.key === SCRATCH_KEY
    ? 'Ekagra Patta Scratchpad'
    : (target.dateKey
        ? `Ekagra Patta Diary — ${formatDateNice(target.dateKey, true)}`
        : `${target.goal.name} — ${target.domain.name}`);
  const fname = target.key === SCRATCH_KEY
    ? `ekagrapatta-scratchpad-${dateKey}.md`
    : (target.dateKey
        ? `ekagrapatta-diary-${target.dateKey}.md`
        : `ekagrapatta-${slugifyName(target.goal.name)}-${slugifyName(target.domain.name)}-${dateKey}.md`);
  const md = `# ${title}\n\n_Exported ${dateKey} ${formatTimeNow()}_\n\n${rec.body}\n`;
  downloadFile(fname, md, 'text/markdown;charset=utf-8');
  showToast(`Exported ${fname}`);
}

async function exportAllNotesMd() {
  await storage.ensureNotesHydrated();
  const dateKey = localDateKey();
  const parts = [`# Ekagra Patta Notes Export (${dateKey})\n`];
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
  const diaryEntries = Object.entries(state.notes)
    .filter(([k, rec]) => k.startsWith('diary:') && rec && rec.body.trim())
    .sort((a, b) => b[0].localeCompare(a[0]));
  if (diaryEntries.length > 0) {
    const diaryBlocks = diaryEntries.map(([k, rec]) => {
      exportedKeys.add(k);
      const dk = k.slice(6);
      return `### ${formatDateNice(dk, true)} (${dk})\n\n${rec.body}\n`;
    });
    parts.push(`## Diary Entries\n\n${diaryBlocks.join('\n')}`);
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
  const fname = `ekagrapatta-all-notes-${dateKey}.md`;
  downloadFile(fname, parts.join('\n---\n\n'), 'text/markdown;charset=utf-8');
  showToast(`Exported ${fname}`);
}


let remoteSyncPending = false;
let remoteSyncHint = null;
let remoteSyncMulti = false;
async function maybeApplyRemoteSync(hint = null) {
  if (hint) {
    if (remoteSyncPending) remoteSyncMulti = true;
    else remoteSyncHint = hint;
  }
  const tag = document.activeElement?.tagName || '';
  if (document.hidden || isTimerRunning() || getOpenModal() || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    remoteSyncPending = true;
    return false;
  }
  const useHint = remoteSyncMulti ? null : (hint || remoteSyncHint);
  remoteSyncPending = false;
  remoteSyncHint = null;
  remoteSyncMulti = false;
  const updated = await storage.syncFromRemote(useHint);
  if (updated) {
    syncIdleTimerFromState();
    checkMidnightRollover();
  renderAll();
  }
  return updated;
}

function ensureWritable(msg = 'Storage is read-only — changes cannot be saved in an older app version.') {
  if (storage.getMode() !== 'readonly') return true;
  showToast(msg);
  return false;
}


function toggleTheme() {
  const next = state.theme === 'dark' ? 'light' : 'dark';
  if (!storage.mutate(() => { state.theme = next; }, { meta: true })) return false;
  renderHeaderControls();
  return true;
}

function toggleGrayscale() {
  const next = !state.grayscale;
  if (!storage.mutate(() => { state.grayscale = next; }, { meta: true })) return false;
  renderHeaderControls();
  return true;
}

function toggleChime() {
  const next = !state.chime;
  if (!storage.mutate(() => { state.chime = next; }, { meta: true })) return false;
  renderHeaderControls();
  if (next) playChime('rest-done');
  return true;
}

function setAutoRest(checked) {
  const next = Boolean(checked);
  if (!storage.mutate(() => { state.autoRest = next; }, { meta: true })) {
    byId('chk-auto-rest').checked = state.autoRest;
    return false;
  }
  return true;
}

function setIntentText(rawVal) {
  const val = String(rawVal || '').slice(0, 100);
  if (!storage.mutate(() => { state.intentText = val; }, { meta: true })) return false;
  syncActiveFocusContext(true);
  return true;
}

function toggleFrictionRule(ruleId, checked) {
  const key = getActiveDateKey();
  const next = Boolean(checked);
  const ok = storage.mutate(() => { ensureDay(state, key).friction[ruleId] = next; }, { meta: false, dayKey: key, immediate: true });
  if (ok) {
    const day = getDayReadOnly(state, key);
    if (next && getFrictionRules(state).every((r) => Boolean(day.friction[r.id]))) focusUi.frictionExpanded = false;
    invalidateViews(['insights']);
  }
  renderGuardrails();
  return ok;
}

function toggleNapFree() {
  const key = getActiveDateKey();
  const next = !getDayReadOnly(state, key).napFree;
  if (!storage.mutate(() => { ensureDay(state, key).napFree = next; }, { meta: false, dayKey: key, immediate: true })) return false;
  renderGuardrails();
  renderLedger();
  invalidateViews(['plan', 'insights']);
  return true;
}

function saveDayReviewText(key, rawVal, immediate = false) {
  if (storage.getMode() === 'readonly') return false;
  const cleanKey = parseIsoDate(key) ? key : getActiveDateKey();
  const val = String(rawVal || '').trim().slice(0, 300);
  const ok = storage.mutate(() => { ensureDay(state, cleanKey).review = val; }, { meta: false, dayKey: cleanKey, immediate });
  if (ok) invalidateViews(shellUi.activeView === 'focus' ? ['plan', 'insights'] : ['focus', 'plan', 'insights']);
  return ok;
}

function openRecoveryModal() {
  document.querySelectorAll('.recovery-check').forEach((cb) => { cb.checked = false; });
  byId('input-recovery-intent').value = '';
  openModal('recovery-modal');
}



function setFocusMode(next) {
  const on = Boolean(next);
  const needsFocusView = on && shellUi.activeView !== 'focus';
  if (!needsFocusView && on === shellUi.focusMode) return;
  shellUi.focusMode = on;
  if (needsFocusView) {
    shellUi.activeView = 'focus';
    runViewTransition(() => {
      syncWorkspaceDom('focus');
      if (shellUi.dirtyViews.has('focus')) renderFocusWorkspace();
      renderFocusMode();
      renderClockTick();
    }, 'layout');
    return;
  }
  runViewTransition(() => { renderFocusMode(); }, 'layout');
}

function setSessionRating(idx, nextVal, dayKeyOverride = null) {
  if (!ensureWritable()) return;
  const key = (dayKeyOverride && parseIsoDate(dayKeyOverride)) ? dayKeyOverride : getActiveDateKey();
  const day = state.days[key];
  const inscribed = getInscribedFocusBlocks(day);
  const target = inscribed[idx];
  if (!target) return;
  const clean = clampInt(nextVal, 1, 5, 0);
  if (clean < 1 || clean > 5) return;
  const targetId = target.id;
  const finalRating = target.rating === clean ? null : clean;
  storage.mutate(() => {
    const rec = ensureDay(state, key);
    const blk = rec.blocks.find((b) => b.id === targetId);
    if (blk) blk.rating = finalRating;
  }, { meta: false, dayKey: key, immediate: true });
  focusUi.ratingSessionKey = null;
  if (key === activeDateKey) {
    renderRestView();
    renderSessionLog();
  }
  emitBlockLifecycle('block:rated', { dateKey: key, blockId: targetId, rating: finalRating });
}

function openManualLogModal(dateKey = null) {
  const todayKey = getActiveDateKey();
  const targetDate = (typeof dateKey === 'string' && parseIsoDate(dateKey) && dateKey <= todayKey) ? dateKey : todayKey;
  const activeGoal = getActiveGoal();
  const activeDom = getActiveDomain();
  mlUi.dateKey = targetDate === todayKey ? null : targetDate;
  mlUi.goalId = activeGoal.id;
  mlUi.domainId = activeDom.id;
  mlUi.minutes = state.focusMin;
  mlUi.posture = state.posture;
  mlUi.rating = null;
  byId('ml-intent').value = '';
  byId('ml-time').value = targetDate === todayKey ? formatTimeNow() : '12:00';
  openModal('manual-log-modal', '#ml-intent', renderManualLogModal);
}

function saveManualLog() {
  if (!ensureWritable()) return;
  const todayKey = getActiveDateKey();
  const targetKey = (mlUi.dateKey && parseIsoDate(mlUi.dateKey) && mlUi.dateKey <= todayKey) ? mlUi.dateKey : todayKey;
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
  if ((state.days[targetKey]?.blocks?.length || 0) >= MAX_BLOCKS_PER_DAY) {
    showToast(`Daily limit of ${MAX_BLOCKS_PER_DAY} blocks reached.`);
    return;
  }
  const dt = parseIsoDate(targetKey) || new Date();
  dt.setHours(12, 0, 0, 0);
  let ts = targetKey === todayKey ? nowMs : dt.getTime();
  if (timeStr) {
    const parsedMinOfDay = parseClockToMin(timeStr);
    if (parsedMinOfDay === null) {
      showToast('Enter a valid time (HH:MM).');
      timeInp.focus();
      return;
    }
    const cut = sanitizeDayCutoff(state.dayCutoffMin);
    if (cut > 0 && parsedMinOfDay < cut) dt.setDate(dt.getDate() + 1);
    dt.setHours(Math.floor(parsedMinOfDay / 60), parsedMinOfDay % 60, 0, 0);
    if (targetKey === todayKey && dt.getTime() > nowMs + 60000) {
      showToast('Finish time cannot be in the future.');
      timeInp.focus();
      return;
    }
    ts = targetKey === todayKey ? Math.min(nowMs, dt.getTime()) : dt.getTime();
  }
  const goal = findGoalById(mlUi.goalId) || getActiveGoal();
  const dom = findDomainById(goal.id, mlUi.domainId) || getActiveDomains(goal)[0] || getActiveDomain();
  const logged = logFocusBlock(targetKey, mins, false, {
    goalId: goal.id,
    domainId: dom.id,
    intent,
    posture: mlUi.posture,
    ts,
    isManual: true,
    rating: mlUi.rating
  });
  if (!logged) return;
  closeModal('manual-log-modal');
  renderDayViews();
  showToast(targetKey === todayKey
    ? `Logged ${logged}m ${dom.name} session.`
    : `Logged ${logged}m ${dom.name} on ${formatDateNice(targetKey, false)}.`);
}


function selectDomain(domainId) {
  const goal = getActiveGoal();
  const dom = getActiveDomains(goal).find((d) => d.id === domainId);
  if (!dom) return false;
  if (!storage.mutate(() => {
    state.activeDomainId = dom.id;
    state.posture = dom.defaultPosture;
  }, { meta: true })) return false;
  const clearedStage = clearStagedPlannedBlock(goal.id, dom.id);
  syncActiveFocusContext();
  renderDomainAndIntent();
  if (clearedStage) renderClockTick();
  renderStageChrome();
  renderGuardrails();
  renderRestView();
  renderNotesDrawer();
  if (focusUi.daylineComposerOpen) renderDaylineComposer();
  return true;
}

function setPosture(next) {
  if (!storage.mutate(() => { state.posture = next; }, { meta: true })) return false;
  if (isTimerRunning()) writeLiveTimer();
  renderGuardrails();
  return true;
}

let deleteArmTimer = null;
function handleSessionDeleteClick(idx, rowKey, dayKeyOverride = null) {
  const todayKey = getActiveDateKey();
  const key = (dayKeyOverride && parseIsoDate(dayKeyOverride)) ? dayKeyOverride : todayKey;
  const day = state.days[key];
  const inscribed = getInscribedFocusBlocks(day);
  const target = inscribed[idx];
  if (!target) return;

  const refreshArmSurface = () => {
    if (shellUi.activeView === 'plan') renderPlanView();
    else renderSessionLog();
  };

  if (focusUi.confirmDeleteSessionKey !== rowKey) {
    focusUi.confirmDeleteSessionKey = rowKey;
    if (deleteArmTimer) clearTimeout(deleteArmTimer);
    deleteArmTimer = setTimeout(() => {
      deleteArmTimer = null;
      if (focusUi.confirmDeleteSessionKey === rowKey) {
        focusUi.confirmDeleteSessionKey = null;
        refreshArmSurface();
      }
    }, 4000);
    refreshArmSurface();
    return;
  }

  if (deleteArmTimer) { clearTimeout(deleteArmTimer); deleteArmTimer = null; }
  focusUi.confirmDeleteSessionKey = null;
  focusUi.ratingSessionKey = null;
  if (!ensureWritable()) { refreshArmSurface(); return; }
  const targetId = target.id;
  let removed = null;
  storage.mutate(() => {
    const rec = ensureDay(state, key);
    const pos = rec.blocks.findIndex((b) => b.id === targetId);
    if (pos < 0) return;
    removed = rec.blocks.splice(pos, 1)[0];
    if (!rec.floorPinned && getInscribedFocusBlocks(rec).length === 0) {
      rec.floorLocked = null;
    }
  }, { meta: true, dayKey: key, immediate: true });

  if (planUi.selectedBlockId === targetId) planUi.selectedBlockId = null;
  if (focusUi.daylineSelectedId === targetId) focusUi.daylineSelectedId = null;
  renderDayViews();
  if (removed) {
    showToast(key === todayKey
      ? `Removed ${removed.actualMin}m session from today's log.`
      : `Removed ${removed.actualMin}m session from ${formatDateNice(key, false)}.`);
  }
}

function adjustFloor(delta) {
  if (!ensureWritable()) return false;
  const todayKey = getActiveDateKey();
  const rhythm = resolveDayRhythm(state, todayKey);
  if (rhythm.isZeroRest) {
    showToast('Today is a Rest Day. Switch Day Rhythm in Plan or Settings to adjust floor.');
    return false;
  }
  const unit = rhythm.unit;
  const step = unit === 'minutes' ? 15 : 1;
  const minVal = unit === 'minutes' ? 15 : 1;
  const maxVal = unit === 'minutes' ? 720 : 16;
  const dir = delta < 0 ? -1 : (delta > 0 ? 1 : 0);
  if (dir === 0) return false;
  if (dir < 0 && rhythm.floor <= minVal) return false;
  if (dir > 0 && rhythm.floor >= maxVal) return false;
  const nextFloor = Math.min(maxVal, Math.max(minVal, rhythm.floor + dir * step));
  if (nextFloor === rhythm.floor) return false;
  if (!storage.mutate(() => {
    const day = ensureDay(state, todayKey);
    day.floorLocked = { value: nextFloor, unit };
    day.floorPinned = true;
  }, { meta: false, dayKey: todayKey, immediate: true })) return false;
  renderFloorAndStats();
  renderLedger();
  invalidateViews(['plan', 'insights']);
  return true;
}

function resetTodayFloorPin() {
  if (!ensureWritable()) return false;
  const todayKey = getActiveDateKey();
  const rec = state.days[todayKey];
  if (!rec || !rec.floorPinned) return false;
  const willPrune = isDayRecordPristine({ ...rec, floorPinned: false, floorLocked: null });
  const ok = storage.mutate(() => {
    const day = state.days[todayKey];
    if (!day) return;
    day.floorPinned = false;
    day.floorLocked = null;
    if (getInscribedFocusBlocks(day).length > 0) {
      const r = resolveDayRhythm(state, todayKey, day);
      day.floorLocked = { value: r.floor, unit: r.unit };
    } else if (isDayRecordPristine(day)) {
      delete state.days[todayKey];
    }
  }, willPrune ? { meta: false, deletedDayKey: todayKey, immediate: true } : { meta: false, dayKey: todayKey, immediate: true });
  if (!ok) return false;
  renderFloorAndStats();
  renderLedger();
  invalidateViews(['plan', 'insights']);
  showToast("Reset today's floor back to your schedule.");
  return true;
}
