/* =========================================================================
 * 6. SHARED MODAL CONTROLLER, UI ACTIONS & BACKUP / EXPORTS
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
  renderInsightsView();
}

function closeModal(id, opts = {}) {
  const modal = byId(id);
  if (!modal || modal.hidden) return;
  if (id === 'notes-drawer' && !opts.skipFlush) void storage.flushNotesNow();
  modal.hidden = true;
  if (id === 'settings-modal') { settingsUi.editingRuleId = null; settingsUi.editingRestId = null; settingsUi.ritualsOpen = false; settingsUi.cuesOpen = false; }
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

function openNotesDrawer(tab) {
  if (tab === 'scratch' || tab === 'domain') notesUi.tab = tab;
  notesUi.pinnedDomainId = null;
  openModal('notes-drawer', '#notes-textarea', () => renderNotesDrawer(true));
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
  if (notesUi.tab !== 'scratch') return;
  if (!ensureWritable()) return;
  const ta = byId('notes-textarea');
  const val = ta.value;
  const start = typeof ta.selectionStart === 'number' ? ta.selectionStart : val.length;
  const end = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : val.length;
  const prefix = (start > 0 && val[start - 1] !== '\n') ? '\n' : '';
  const stamp = `${prefix}[${formatTimeNow()}] `;
  if (val.length - (end - start) + stamp.length > NOTE_MAX_CHARS) {
    showToast(`Scratchpad is at the ${NOTE_MAX_CHARS.toLocaleString()}-character limit.`);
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

function exportCurrentNoteMd() {
  const target = getEffectiveNoteTarget();
  const rec = state.notes[target.key];
  if (!rec || !rec.body.trim()) return;
  const dateKey = localDateKey();
  const title = target.key === SCRATCH_KEY
    ? 'Ekagra Patta Scratchpad'
    : `${target.goal.name} — ${target.domain.name}`;
  const fname = target.key === SCRATCH_KEY
    ? `ekagrapatta-scratchpad-${dateKey}.md`
    : `ekagrapatta-${slugifyName(target.goal.name)}-${slugifyName(target.domain.name)}-${dateKey}.md`;
  const md = `# ${title}\n\n_Exported ${dateKey} ${formatTimeNow()}_\n\n${rec.body}\n`;
  downloadFile(fname, md, 'text/markdown;charset=utf-8');
  showToast(`Exported ${fname}`);
}

function exportAllNotesMd() {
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

function openSettingsModal(tab = 'prefs', focusSelector = null) {
  settingsUi.tab = tab === 'guide' ? 'guide' : 'prefs';
  settingsUi.editingRuleId = null;
  settingsUi.editingRestId = null;
  settingsUi.ritualsOpen = focusSelector === '#settings-ritual-add-title';
  settingsUi.cuesOpen = false;
  openModal('settings-modal', focusSelector, () => {
    renderSettingsModal();
    if (settingsUi.ritualsOpen) {
      byId('settings-rituals-panel')?.scrollIntoView?.({ block: 'nearest' });
    }
  });
}

let remoteSyncPending = false;
async function maybeApplyRemoteSync() {
  const tag = document.activeElement?.tagName || '';
  if (document.hidden || isTimerRunning() || getOpenModal() || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    remoteSyncPending = true;
    return false;
  }
  remoteSyncPending = false;
  const updated = await storage.syncFromRemote();
  if (updated) {
    syncIdleTimerFromState();
    renderAll();
  }
  return updated;
}

function ensureWritable(msg = 'Storage is read-only — changes cannot be saved in an older app version.') {
  if (storage.getMode() !== 'readonly') return true;
  showToast(msg);
  return false;
}

function findTodayOrphanFrictionKeys(todayKey, validIds) {
  const fric = state.days[todayKey]?.friction;
  if (!fric) return [];
  return Object.keys(fric).filter((k) => !validIds.has(k));
}

function setAppVoice(nextVoice) {
  const v = nextVoice === 'direct' ? 'direct' : 'calm';
  if (state.voice === v) return;
  if (!ensureWritable()) return;
  storage.mutate(() => { state.voice = v; }, { meta: true, immediate: true });
  renderAll();
  showToast(`Voice switched to ${v === 'direct' ? 'Direct' : 'Calm'}.`);
}

function setRailState(nextState) {
  const rs = sanitizeRailState(nextState);
  if (state.railState === rs) return;
  if (!ensureWritable()) return;
  storage.mutate(() => { state.railState = rs; }, { meta: true, immediate: true });
  renderGuardrails();
  renderSettingsModal();
}

function toggleRailExpanded() {
  if (!hasAnyRailModule(state)) return;
  if (!ensureWritable()) return;
  const next = isRailExpanded(state) ? 'collapsed' : 'open';
  storage.mutate(() => { state.railState = next; }, { meta: true, immediate: true });
  runViewTransition(() => {
    renderGuardrails();
    renderSettingsModal();
  }, 'layout');
}

function setRailModule(modKey, enabled) {
  if (modKey !== 'posture' && modKey !== 'cues' && modKey !== 'sleep') return;
  if (!ensureWritable()) {
    renderSettingsModal();
    return;
  }
  const next = Boolean(enabled);
  storage.mutate(() => {
    state.railModules = { ...getRailModules(state), [modKey]: next };
  }, { meta: true, immediate: true });
  renderAll();
}

function setRestRatingPrompt(enabled) {
  if (!ensureWritable()) {
    renderSettingsModal();
    return false;
  }
  const next = Boolean(enabled);
  if (state.restRatingPrompt === next) return false;
  storage.mutate(() => { state.restRatingPrompt = next; }, { meta: true, immediate: true });
  renderRestView();
  renderSettingsModal();
  return true;
}

function setTextScale(nextScale) {
  const clean = sanitizeTextScale(nextScale);
  if (sanitizeTextScale(state.textScale) === clean) return false;
  if (!ensureWritable()) {
    renderSettingsModal();
    return false;
  }
  storage.mutate(() => { state.textScale = clean; }, { meta: true, immediate: true });
  applyThemeSurface(state.theme, state.grayscale, state.textScale);
  renderSettingsModal();
  return true;
}

function stepTextScale(delta) {
  const cur = sanitizeTextScale(state.textScale);
  const idx = TEXT_SCALES.indexOf(cur);
  const nextIdx = clampInt(idx + delta, 0, TEXT_SCALES.length - 1, idx);
  return setTextScale(TEXT_SCALES[nextIdx]);
}

function setDesignCraft(key, enabled) {
  if (!DESIGN_CRAFT_KEYS.includes(key)) return false;
  if (!ensureWritable()) {
    renderSettingsModal();
    return false;
  }
  const next = Boolean(enabled);
  const cur = getDesignCraft(state);
  if (cur[key] === next) return false;
  storage.mutate(() => {
    state.designCraft = { ...cur, [key]: next };
  }, { meta: true, immediate: true });
  applyDesignCraft();
  syncActiveFocusContext(false);
  renderStageChrome();
  renderRestView();
  renderSettingsModal();
  return true;
}

function swapListItem(list, id, dir) {
  const i = list.findIndex((r) => r.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const copy = list.slice();
  [copy[i], copy[j]] = [copy[j], copy[i]];
  return copy;
}

function toggleSettingsAccordion(section) {
  if (section === 'rituals') {
    settingsUi.ritualsOpen = !settingsUi.ritualsOpen;
    if (!settingsUi.ritualsOpen) settingsUi.editingRestId = null;
  } else if (section === 'cues') {
    if (!getRailModules(state).cues) return false;
    settingsUi.cuesOpen = !settingsUi.cuesOpen;
    if (!settingsUi.cuesOpen) settingsUi.editingRuleId = null;
  } else return false;
  renderSettingsModal();
  return true;
}

function startSettingsRowEdit(uiKey, id, listId, inputAttr) {
  settingsUi[uiKey] = id;
  renderSettingsModal();
  const inp = byId(listId).querySelector(`[${inputAttr}="${id}"]`);
  if (inp) { inp.focus(); inp.select(); }
}

function cancelSettingsRowEdit(uiKey, id, listId, editAttr) {
  settingsUi[uiKey] = null;
  renderSettingsModal();
  byId(listId).querySelector(`[${editAttr}="${id}"]`)?.focus();
}

function deleteSettingsRowAndFocus(id, getListFn, deleteFn, listId, editAttr, fallbackId) {
  const delIdx = getListFn().findIndex((r) => r.id === id);
  if (!deleteFn(id)) return;
  const next = getListFn();
  const row = next[Math.min(Math.max(0, delIdx), next.length - 1)];
  (row ? byId(listId).querySelector(`[${editAttr}="${row.id}"]`) : byId(fallbackId))?.focus();
}

function focusMovedRowControl(listId, moveAttr, dirAttr, editAttr, id, dir) {
  const listEl = byId(listId);
  const sameBtn = listEl.querySelector(`[${moveAttr}="${id}"][${dirAttr}="${dir}"]`);
  const oppBtn = listEl.querySelector(`[${moveAttr}="${id}"][${dirAttr}="${-dir}"]`);
  const tgt = (sameBtn && !sameBtn.disabled) ? sameBtn : ((oppBtn && !oppBtn.disabled) ? oppBtn : null);
  (tgt || listEl.querySelector(`[${editAttr}="${id}"]`))?.focus();
}

function mutateRestActivities(updater, toastMsg) {
  if (!ensureWritable()) return false;
  const curList = getRestActivities(state);
  const activeId = curList[clampInt(timer.selectedRestIdx, 0, Math.max(0, curList.length - 1), 0)]?.id || null;
  storage.mutate(() => {
    const base = cloneRestActivities(getRestActivities(state));
    const next = updater(base);
    state.restActivities = sanitizeRestActivities(next);
    syncRestSelectionBounds(activeId);
  }, { meta: true, immediate: true });
  renderRestView();
  renderSettingsModal();
  if (toastMsg) showToast(toastMsg);
  return true;
}

function addRestRitualFromSettings() {
  const titleInp = byId('settings-ritual-add-title');
  const descInp = byId('settings-ritual-add-desc');
  const title = titleInp.value.trim().slice(0, 64);
  const desc = descInp.value.trim().slice(0, 160);
  if (!title) { showToast('Enter a rest ritual title first.'); titleInp.focus(); return; }
  if (getRestActivities(state).length >= MAX_REST_ACTIVITIES) { showToast(`Limit of ${MAX_REST_ACTIVITIES} rest rituals reached.`); return; }
  if (mutateRestActivities((list) => [...list, { id: makeId('rest'), title, desc }], 'Added rest ritual.')) {
    titleInp.value = '';
    descInp.value = '';
  }
}

function saveRestRitualEdit(id) {
  const listEl = byId('settings-rituals-list');
  const tInp = listEl.querySelector(`[data-ritual-title-input="${id}"]`);
  const dInp = listEl.querySelector(`[data-ritual-desc-input="${id}"]`);
  const nextTitle = tInp ? tInp.value.trim().slice(0, 64) : '';
  const nextDesc = dInp ? dInp.value.trim().slice(0, 160) : '';
  settingsUi.editingRestId = null;
  if (!nextTitle) {
    renderSettingsModal();
    listEl.querySelector(`[data-ritual-edit="${id}"]`)?.focus();
    showToast('Rest ritual title cannot be empty.');
    return;
  }
  if (!mutateRestActivities((list) => list.map((r) => (r.id === id ? { ...r, title: nextTitle, desc: nextDesc } : r)), 'Updated rest ritual.')) {
    renderSettingsModal();
  }
  listEl.querySelector(`[data-ritual-edit="${id}"]`)?.focus();
}

function deleteRestActivity(id) {
  if (!ensureWritable()) return false;
  const curList = getRestActivities(state);
  if (curList.length <= 1) return false;
  const activeId = curList[clampInt(timer.selectedRestIdx, 0, Math.max(0, curList.length - 1), 0)]?.id || null;
  const next = cloneRestActivities(curList).filter((r) => r.id !== id);
  storage.mutate(() => {
    state.restActivities = sanitizeRestActivities(next);
    syncRestSelectionBounds(activeId === id ? null : activeId);
  }, { meta: true, immediate: true });
  renderRestView();
  renderSettingsModal();
  showToast('Removed rest ritual.');
  return true;
}

function resetRestActivitiesToDefault() {
  if (!ensureWritable()) return false;
  settingsUi.editingRestId = null;
  storage.mutate(() => {
    state.restActivities = null;
    syncRestSelectionBounds();
  }, { meta: true, immediate: true });
  renderRestView();
  renderSettingsModal();
  showToast('Rest rituals linked to active voice default.');
  return true;
}

function mutateFrictionRules(updater, toastMsg) {
  if (!ensureWritable()) return false;
  storage.mutate(() => {
    const base = cloneFrictionRules(getFrictionRules(state));
    const next = updater(base);
    state.frictionRules = sanitizeFrictionRules(next);
  }, { meta: true, immediate: true });
  renderGuardrails();
  renderSettingsModal();
  renderInsightsView();
  if (toastMsg) showToast(toastMsg);
  return true;
}

function addCueItemFromSettings() {
  const inp = byId('settings-cue-add-input');
  const text = inp.value.trim().slice(0, 96);
  if (!text) { showToast('Enter a checklist cue first.'); inp.focus(); return; }
  if (getFrictionRules(state).length >= MAX_FRICTION_RULES) { showToast(`Limit of ${MAX_FRICTION_RULES} cues reached.`); return; }
  if (mutateFrictionRules((list) => [...list, { id: makeId('cue'), text }], 'Added checklist item.')) inp.value = '';
}

function saveCueEdit(id) {
  const listEl = byId('settings-cues-list');
  const inp = listEl.querySelector(`[data-cue-input="${id}"]`);
  const nextText = inp ? inp.value.trim().slice(0, 96) : '';
  settingsUi.editingRuleId = null;
  if (!nextText) {
    renderSettingsModal();
    listEl.querySelector(`[data-cue-edit="${id}"]`)?.focus();
    showToast('Checklist text cannot be empty.');
    return;
  }
  if (!mutateFrictionRules((list) => list.map((r) => (r.id === id ? { ...r, text: nextText } : r)), 'Updated checklist item.')) {
    renderSettingsModal();
  }
  listEl.querySelector(`[data-cue-edit="${id}"]`)?.focus();
}

function deleteFrictionRule(id) {
  if (!ensureWritable()) return false;
  if (getFrictionRules(state).length <= 1) return false;
  const todayKey = getActiveDateKey();
  const next = cloneFrictionRules(getFrictionRules(state)).filter((r) => r.id !== id);
  const orphanKeys = findTodayOrphanFrictionKeys(todayKey, new Set(next.map((r) => r.id)));
  storage.mutate(() => {
    state.frictionRules = sanitizeFrictionRules(next);
    orphanKeys.forEach((k) => { delete state.days[todayKey].friction[k]; });
  }, { meta: true, dayKey: orphanKeys.length > 0 ? todayKey : null, immediate: true });
  renderGuardrails();
  renderSettingsModal();
  renderInsightsView();
  showToast('Removed checklist item.');
  return true;
}

function applyFrictionPreset(preset) {
  if (!ensureWritable()) return false;
  settingsUi.editingRuleId = null;
  const linkToVoice = preset === 'default' || preset === state.voice;
  const nextRules = linkToVoice
    ? null
    : cloneFrictionRules(preset === 'direct' ? DIRECT_FRICTION_RULES : CALM_FRICTION_RULES);
  const effectiveRules = nextRules || (state.voice === 'direct' ? DIRECT_FRICTION_RULES : CALM_FRICTION_RULES);
  const todayKey = getActiveDateKey();
  const orphanKeys = findTodayOrphanFrictionKeys(todayKey, new Set(effectiveRules.map((r) => r.id)));
  storage.mutate(() => {
    state.frictionRules = nextRules;
    orphanKeys.forEach((k) => { delete state.days[todayKey].friction[k]; });
  }, { meta: true, dayKey: orphanKeys.length > 0 ? todayKey : null, immediate: true });
  renderGuardrails();
  renderSettingsModal();
  renderInsightsView();
  const msg = preset === 'default'
    ? 'Checklist linked to active voice default.'
    : (preset === 'direct' ? 'Loaded Bed-Rule Guardrails (7).' : 'Loaded Calm Workspace Cues (7).');
  showToast(msg);
  return true;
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
  openModal('goal-manager-modal', focusAddDomain ? '#gm-add-domain-input' : '#gm-edit-name', renderGoalManager);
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
  if (!ensureWritable()) return;
  const inp = byId('gm-add-domain-input');
  const name = inp.value.trim().slice(0, 40);
  if (!name) { showToast('Enter a Focus Domain name.'); inp.focus(); return; }
  const g = findGoalById(gm.selectedGoalId);
  if (!g) return;
  if (g.domains.length >= MAX_DOMAINS_PER_GOAL) {
    showToast(`Limit of ${MAX_DOMAINS_PER_GOAL} domains per Goal/Track reached.`);
    return;
  }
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
  renderNotesDrawer();
  renderInsightsView();
  showToast(`Added domain "${name}".`);
}

function focusDomainRenameBtn(domainId) {
  byId('gm-domain-list').querySelector(`[data-gm-start-rename="${domainId}"]`)?.focus();
}

function saveDomainRename(domainId) {
  if (!ensureWritable()) { gm.renamingDomainId = null; renderGoalManager(false); focusDomainRenameBtn(domainId); return; }
  const g = findGoalById(gm.selectedGoalId);
  const inp = byId('gm-domain-list').querySelector(`[data-gm-rename-input="${domainId}"]`);
  const nextName = inp ? inp.value.trim().slice(0, 40) : '';
  if (!g || !nextName) {
    if (g && !nextName) showToast('Domain name cannot be empty — rename cancelled.');
    gm.renamingDomainId = null;
    renderGoalManager(false);
    focusDomainRenameBtn(domainId);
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
  if (goalId === state.activeGoalId && domainId === state.activeDomainId) syncActiveFocusContext();
  gm.renamingDomainId = null;
  renderGoalManager(false);
  renderDomainAndIntent();
  renderStageChrome();
  renderRestView();
  renderSessionLog();
  renderNotesDrawer();
  renderInsightsView();
  focusDomainRenameBtn(domainId);
}

function setFocusMode(next) {
  const on = Boolean(next);
  const needsFocusView = on && viewUi.activeView !== 'focus';
  if (!needsFocusView && on === viewUi.focusMode) return;
  viewUi.focusMode = on;
  if (needsFocusView) {
    viewUi.activeView = 'focus';
    runViewTransition(() => {
      byId('main-view-focus').hidden = false;
      byId('main-view-insights').hidden = true;
      setActiveTab('nav-tab-focus', true);
      setActiveTab('nav-tab-insights', false);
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
  openModal('manual-log-modal', '#ml-intent', renderManualLogModal);
}

function saveManualLog() {
  if (!ensureWritable()) return;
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
  if (!logged) return;
  closeModal('manual-log-modal');
  renderDayViews();
  showToast(`Logged ${logged}m ${dom.name} session.`);
}

function openPasteBackupModal(fromSettings = false) {
  if (!ensureWritable('Storage is read-only — cannot import backup into an older app version.')) return;
  if (fromSettings) closeModal('settings-modal');
  byId('input-paste-backup').value = '';
  openModal('paste-backup-modal', '#input-paste-backup');
}

function triggerBackupImportFile(fromSettings = false) {
  if (!ensureWritable('Storage is read-only — cannot import backup into an older app version.')) return;
  if (fromSettings) closeModal('settings-modal');
  byId('input-import-file').click();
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
      getDayFloor(s, k, d),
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
        const labels = resolveSessionLabels(sess, s);
        const src = sess.isRecovery ? (sess.isPartial ? 'recovery-partial' : 'recovery') : (sess.isManual ? 'manual' : (sess.isPartial ? 'timer-partial' : 'timer'));
        rows.push([
          k,
          sess.time || formatTimeFromTs(sess.ts),
          labels.goalName,
          labels.goalKind,
          labels.domainName,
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
  const fname = `ekagrapatta-v${APP_VERSION}-sessions-${localDateKey()}.csv`;
  downloadFile(fname, csv, 'text/csv;charset=utf-8');
  showToast(`Exported CSV (${count} ${count === 1 ? 'row' : 'rows'}).`);
}

function recordBackupTimestamp(ts = Date.now()) {
  if (storage.getMode() === 'readonly') return false;
  const cleanTs = clampInt(ts, 0, Number.MAX_SAFE_INTEGER, Date.now());
  storage.mutate(() => { state.lastBackupAt = cleanTs; }, { meta: true });
  renderSettingsModal();
  return true;
}

function exportBackup() {
  void storage.flushNotesNow();
  recordBackupTimestamp();
  downloadFile(`ekagrapatta-v${APP_VERSION}-backup-${localDateKey()}.json`, JSON.stringify(state, null, 2), 'application/json');
  showToast('Backup JSON exported (includes Goals, Settings, Days & Notes).');
}

async function copyBackupJson() {
  void storage.flushNotesNow();
  const snapTs = Date.now();
  const payload = storage.getMode() === 'readonly' ? state : { ...state, lastBackupAt: snapTs };
  const ok = await copyTextToClipboard(JSON.stringify(payload));
  if (ok) recordBackupTimestamp(snapTs);
  showToast(ok ? 'Copied full JSON backup to clipboard.' : 'Clipboard blocked — use Export JSON instead.');
}

function hasEkagraBackupSignature(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const hasVersion = typeof parsed.version === 'number' && Number.isInteger(parsed.version) && parsed.version >= 1;
  const hasGoals = Array.isArray(parsed.goals);
  const hasDays = Boolean(parsed.days && typeof parsed.days === 'object' && !Array.isArray(parsed.days));
  const hasNotes = Boolean(parsed.notes && typeof parsed.notes === 'object' && !Array.isArray(parsed.notes));
  return hasVersion || hasGoals || hasDays || hasNotes;
}

function applyBackupJsonText(rawText) {
  if (!ensureWritable('Storage is read-only — cannot import backup into an older app version.')) return false;
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    showToast('Paste a JSON backup first.');
    return false;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (!hasEkagraBackupSignature(parsed)) {
      showToast('Not a valid Ekagra Patta backup JSON.');
      return false;
    }
    const nextState = sanitizeState(parsed);
    if (parsed.voice !== 'calm' && parsed.voice !== 'direct') nextState.voice = state.voice;
    if (parsed.railState !== 'auto' && parsed.railState !== 'open' && parsed.railState !== 'collapsed') nextState.railState = state.railState;
    if (parsed.timerEndBehavior !== 'overtime' && parsed.timerEndBehavior !== 'auto') nextState.timerEndBehavior = state.timerEndBehavior;
    if (!parsed.railModules || typeof parsed.railModules !== 'object') nextState.railModules = { ...getRailModules(state) };
    if (typeof parsed.restRatingPrompt !== 'boolean') nextState.restRatingPrompt = state.restRatingPrompt !== false;
    if (!parsed.designCraft || typeof parsed.designCraft !== 'object' || Array.isArray(parsed.designCraft)) nextState.designCraft = { ...getDesignCraft(state) };
    if (typeof parsed.textScale !== 'number' || !Number.isFinite(parsed.textScale)) nextState.textScale = sanitizeTextScale(state.textScale);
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
    resetNotesSearch();
    viewUi.selectedHeatKey = null;
    viewUi.pinnedBaseKey = null;
    viewUi.pinnedRhythmKey = null;
    viewUi.inspTab = 'day';
    viewUi.rhythmTab = 'hour';
    viewUi.frictionExpanded = false;
    viewUi.confirmDeleteSessionKey = null;
    viewUi.ratingSessionKey = null;
    viewUi.focusMode = false;
    viewUi.intervalsOpen = false;
    viewUi.weekdayFloorsOpen = false;
    viewUi.restListOpen = false;
    viewUi.igniteFloorIdx = null;
    gm.creating = false;
    gm.renamingDomainId = null;
    gm.confirmDeleteId = null;
    settingsUi.tab = 'prefs';
    settingsUi.editingRuleId = null;
    settingsUi.editingRestId = null;
    settingsUi.ritualsOpen = false;
    settingsUi.cuesOpen = false;
    clearLiveTimer();
    storage.mutate(null, { replaceAll: true, immediate: true });
    resetTimer({ resetPhase: true, statusMsg: getVoiceCopy(state.voice).timerInit });
    renderAll();
    const storageMode = storage.getMode();
    showToast(storageMode === 'idb'
      ? 'Backup imported into IndexedDB.'
      : 'Backup imported into emergency journal.');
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

function createGoalFromModal() {
  if (!ensureWritable()) return false;
  if (state.goals.length >= MAX_GOALS) { showToast(`Limit of ${MAX_GOALS} Goals/Tracks reached.`); return false; }
  const name = byId('gm-new-name').value.trim().slice(0, 48);
  if (!name) { showToast('Enter a Goal or Track name.'); byId('gm-new-name').focus(); return false; }
  const rawDate = byId('gm-new-date').value;
  const targetDate = parseIsoDate(rawDate) ? rawDate : '';
  const firstDomName = byId('gm-new-domain').value.trim().slice(0, 40) || 'Core Focus';
  const tentative = byId('gm-new-tentative').value.trim().slice(0, 40);

  const created = {
    id: makeId(gm.newKind),
    kind: gm.newKind,
    name,
    targetDate,
    tentative,
    status: 'parked',
    domains: [{ id: makeId('dom'), name: firstDomName, defaultPosture: 'seated', archived: false }]
  };
  if (!storage.mutate(() => { state.goals.push(created); }, { meta: false, goals: true, immediate: true })) return false;
  gm.creating = false;
  gm.selectedGoalId = created.id;
  renderGoalManager();
  renderGoalStrip();
  showToast(`Created ${gm.newKind === 'track' ? 'Track' : 'Goal'} "${name}" (Parked).`);
  return true;
}

function setSelectedGoalKind(kind) {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g) return false;
  const goalId = g.id;
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (tgt) tgt.kind = kind;
  }, { meta: false, goals: true, immediate: true })) return false;
  renderGoalManager(false);
  renderGoalStrip();
  renderStageChrome();
  renderSessionLog();
  renderInsightsView();
  return true;
}

function saveSelectedGoalDetails() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g) return false;
  const goalId = g.id;
  const name = byId('gm-edit-name').value.trim().slice(0, 48);
  if (!name) { showToast('Name cannot be empty.'); byId('gm-edit-name').focus(); return false; }
  const rawDate = byId('gm-edit-date').value;
  const targetDate = parseIsoDate(rawDate) ? rawDate : '';
  const tentative = byId('gm-edit-tentative').value.trim().slice(0, 40);
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (!tgt) return;
    tgt.name = name;
    tgt.targetDate = targetDate;
    tgt.tentative = tentative;
  }, { meta: false, goals: true, immediate: true })) return false;
  renderGoalManager();
  renderGoalStrip();
  renderStageChrome();
  renderSessionLog();
  renderInsightsView();
  showToast('Saved details.');
  return true;
}

function archiveSelectedGoal() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.status === 'active') return false;
  const goalId = g.id;
  gm.confirmDeleteId = null;
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (tgt && tgt.status !== 'active') tgt.status = 'archived';
  }, { meta: false, goals: true, immediate: true })) return false;
  renderGoalManager(false);
  renderGoalStrip();
  showToast(`Archived "${g.name}".`);
  return true;
}

function restoreSelectedGoal() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.status !== 'archived') return false;
  const goalId = g.id;
  gm.confirmDeleteId = null;
  if (!storage.mutate(() => {
    const tgt = findGoalById(goalId);
    if (tgt && tgt.status === 'archived') tgt.status = 'parked';
  }, { meta: false, goals: true, immediate: true })) return false;
  renderGoalManager(false);
  renderGoalStrip();
  showToast(`Restored "${g.name}" to Parked.`);
  return true;
}

function deleteSelectedGoal() {
  if (!ensureWritable()) return false;
  const g = findGoalById(gm.selectedGoalId);
  if (!g || g.status !== 'archived' || state.goals.length <= 1) return false;
  if (gm.confirmDeleteId !== g.id) {
    gm.confirmDeleteId = g.id;
    const noteCnt = g.domains.filter((d) => state.notes[domainNoteKey(d.id)]?.body?.trim()).length;
    renderGoalManager(false);
    showToast(noteCnt > 0
      ? `Tap "Confirm Delete" again to permanently remove this item and its ${noteCnt} domain ${noteCnt === 1 ? 'note' : 'notes'}.`
      : 'Tap "Confirm Delete" again to permanently remove this archived item.');
    return false;
  }
  const goalId = g.id;
  const name = g.name;
  const orphanNoteKeys = g.domains.map((d) => domainNoteKey(d.id));
  gm.confirmDeleteId = null;
  if (!storage.mutate(() => {
    state.goals = state.goals.filter((item) => item.id !== goalId);
  }, { meta: false, goals: true, immediate: true })) return false;
  storage.deleteNotes(orphanNoteKeys);
  gm.selectedGoalId = getActiveGoal().id;
  renderGoalManager(true);
  renderGoalStrip();
  renderNotesDrawer();
  showToast(`Deleted "${name}". Historical session logs remain intact.`);
  return true;
}

function toggleDomainPosture(goalId, domId) {
  if (!ensureWritable()) return false;
  const dom = findDomainById(goalId, domId);
  if (!dom) return false;
  const nextPosture = dom.defaultPosture === 'standing' ? 'seated' : 'standing';
  if (!storage.mutate(() => {
    const tgt = findDomainById(goalId, domId);
    if (!tgt) return;
    tgt.defaultPosture = nextPosture;
    if (goalId === state.activeGoalId && domId === state.activeDomainId) state.posture = nextPosture;
  }, { meta: true, goals: true, immediate: true })) return false;
  if (isTimerRunning() && goalId === state.activeGoalId && domId === state.activeDomainId) writeLiveTimer();
  renderGoalManager(false);
  renderDomainAndIntent();
  renderStageChrome();
  renderGuardrails();
  return true;
}

function archiveDomain(goalId, domId) {
  const g = findGoalById(goalId);
  if (!g || !ensureWritable() || getActiveDomains(g).length <= 1) return false;
  const dom = findDomainById(goalId, domId);
  if (!dom) return false;
  const domName = dom.name;
  const wasActiveDom = goalId === state.activeGoalId && domId === state.activeDomainId;
  if (!storage.mutate(() => {
    const tgtGoal = findGoalById(goalId);
    const tgtDom = findDomainById(goalId, domId);
    if (!tgtGoal || !tgtDom || getActiveDomains(tgtGoal).length <= 1) return;
    tgtDom.archived = true;
    syncActiveDomainPosture(tgtGoal);
  }, { meta: true, goals: true, immediate: true })) return false;
  if (wasActiveDom) syncActiveFocusContext();
  renderGoalManager(false);
  renderDomainAndIntent();
  renderStageChrome();
  renderRestView();
  renderNotesDrawer();
  renderInsightsView();
  showToast(`Archived domain "${domName}".`);
  return true;
}

function restoreDomain(goalId, domId) {
  if (!ensureWritable()) return false;
  const dom = findDomainById(goalId, domId);
  if (!dom) return false;
  const domName = dom.name;
  if (!storage.mutate(() => {
    const tgtDom = findDomainById(goalId, domId);
    if (tgtDom) tgtDom.archived = false;
  }, { meta: false, goals: true, immediate: true })) return false;
  renderGoalManager(false);
  renderDomainAndIntent();
  renderNotesDrawer();
  renderInsightsView();
  showToast(`Restored domain "${domName}".`);
  return true;
}

function activateGoal(goalId, scrollIntoView = false) {
  const target = findGoalById(goalId);
  if (!target) return false;
  const openDomains = getActiveDomains(target);
  const nextDom = openDomains[0];

  if (!storage.mutate(() => {
    for (const g of state.goals) {
      if (g.id === target.id) g.status = 'active';
      else if (g.status === 'active') g.status = 'parked';
    }
    state.activeGoalId = target.id;
    if (nextDom) {
      state.activeDomainId = nextDom.id;
      state.posture = nextDom.defaultPosture;
    }
  }, { meta: true, goals: true, immediate: true })) return false;

  syncActiveFocusContext();
  renderGoalStrip(scrollIntoView);
  renderStageChrome();
  renderDomainAndIntent();
  renderGuardrails();
  renderRestView();
  renderNotesDrawer();
  return true;
}

function selectDomain(domainId) {
  const goal = getActiveGoal();
  const dom = getActiveDomains(goal).find((d) => d.id === domainId);
  if (!dom) return false;
  if (!storage.mutate(() => {
    state.activeDomainId = dom.id;
    state.posture = dom.defaultPosture;
  }, { meta: true })) return false;
  syncActiveFocusContext();
  renderDomainAndIntent();
  renderStageChrome();
  renderGuardrails();
  renderRestView();
  renderNotesDrawer();
  return true;
}

function setPosture(next) {
  if (!storage.mutate(() => { state.posture = next; }, { meta: true })) return false;
  if (isTimerRunning()) writeLiveTimer();
  renderGuardrails();
  return true;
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
  if (!ensureWritable()) { renderSessionLog(); return; }
  let removed = null;
  storage.mutate(() => {
    const rec = ensureDay(state, key);
    if (!rec.sessions[idx]) return;
    removed = rec.sessions.splice(idx, 1)[0];
    if (!removed.isPartial) {
      rec.blocks = Math.max(0, rec.blocks - 1);
      if (removed.posture === 'standing') rec.standingBlocks = Math.max(0, rec.standingBlocks - 1);
    }
    rec.focusMinutes = Math.max(0, rec.focusMinutes - (Number(removed.minutes) || 0));
  }, { meta: true, dayKey: key, immediate: true });

  renderDayViews();
  if (removed) showToast(`Removed ${removed.minutes}m session from today's log.`);
}

function adjustFloor(delta) {
  const todayKey = getActiveDateKey();
  const todayDt = parseIsoDate(todayKey) || new Date();
  const dowKey = String(todayDt.getDay());
  const hasTodayTpl = Number.isInteger(state.weekdayFloors?.[dowKey]);
  const baseFloor = hasTodayTpl ? state.weekdayFloors[dowKey] : state.dailyFloor;
  const nextFloor = clampInt(baseFloor + delta, 1, 16, 4);
  if (nextFloor === baseFloor) return false;
  if (!storage.mutate(() => {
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
  }, { meta: true, dayKey: todayKey })) return false;
  renderFloorAndStats();
  renderLedger();
  renderInsightsView();
  return true;
}

function stepWeekdayFloor(dowKey, delta) {
  if (!WEEKDAYS.some((w) => w.key === dowKey)) return false;
  const todayKey = getActiveDateKey();
  const todayDt = parseIsoDate(todayKey) || new Date();
  const isToday = String(todayDt.getDay()) === dowKey;
  const cur = Number.isInteger(state.weekdayFloors?.[dowKey]) ? state.weekdayFloors[dowKey] : state.dailyFloor;
  const nextVal = clampInt(cur + delta, 1, 16, state.dailyFloor);
  if (nextVal === cur) return false;
  if (!storage.mutate(() => {
    state.weekdayFloors ||= {};
    if (nextVal === state.dailyFloor) delete state.weekdayFloors[dowKey];
    else state.weekdayFloors[dowKey] = nextVal;
    if (isToday) ensureDay(state, todayKey).floor = nextVal;
  }, { meta: true, dayKey: isToday ? todayKey : null, immediate: true })) return false;
  renderFloorAndStats();
  renderLedger();
  renderInsightsView();
  return true;
}

function resetWeekdayFloors() {
  if (!ensureWritable()) return;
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
